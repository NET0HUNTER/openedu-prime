import {
  MODEL_MAP,
  PAIRED_NUMERIC_BOUNDS,
  UNIVERSAL_DATE_PAIRS,
  type FieldDef,
} from '../shared/meta/index.js';

/** Structured validation error returning both a plain summary message and per-field errors. */
export class ValidationError extends Error {
  readonly status = 400;
  readonly fieldErrors: Record<string, string>;

  constructor(fieldErrors: Record<string, string>, prefix?: string) {
    const entries = Object.entries(fieldErrors);
    const summary = prefix
      ? `${prefix}: ${entries.map(([, msg]) => msg).join(' ')}`
      : entries.map(([, msg]) => msg).join(' ');
    super(summary || 'Validation failed.');
    this.name = 'ValidationError';
    this.fieldErrors = fieldErrors;
  }
}

const TRUSTED_IFRAME_HOSTS = [
  'www.youtube.com',
  'youtube.com',
  'www.youtube-nocookie.com',
  'player.vimeo.com',
  'docs.google.com',
  'drive.google.com',
];

/**
 * Strip stored XSS vectors from rich HTML fields across all 21 HTML-bearing models
 * while preserving safe formatting tags and trusted educational video/document embeds.
 */
export function sanitizeHtml(raw: string): string {
  let clean = raw.replace(/\u0000/g, '');
  // Remove dangerous executable / container blocks completely
  clean = clean.replace(/<(script|style|object|embed|applet|form|meta|link|base)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  clean = clean.replace(/<(script|style|object|embed|applet|form|meta|link|base)\b[^>]*\/?>/gi, '');
  // Strip untrusted iframes (keep only allowlisted educational video/doc embeds)
  clean = clean.replace(/<iframe\b([^>]*)>[\s\S]*?<\/iframe>/gi, (full, attrs) => {
    const srcMatch = String(attrs).match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (!srcMatch) return '';
    try {
      const parsed = new URL(srcMatch[1]);
      if (parsed.protocol === 'https:' && TRUSTED_IFRAME_HOSTS.includes(parsed.hostname.toLowerCase())) {
        return full;
      }
    } catch {
      return '';
    }
    return '';
  });
  // Strip inline event handlers (onclick=, onerror=, onload=, etc.)
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Neutralize javascript:, vbscript:, and data:text/html URIs in href/src
  clean = clean.replace(
    /\b(href|src)\s*=\s*(["'])\s*(?:javascript:|vbscript:|data:text\/html)[^"']*\2/gi,
    '$1=$2#$2',
  );
  return clean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[+\d][\d\s().-]{5,24}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const NON_NEGATIVE_FIELD_RE =
  /^(fees|amount|amount_total|price|price_unit|list_price|standard_price|qty|quantity|marks|total_marks|min_marks|score|capacity|max_students|max_count|min_count|duration|wage|net_wage|salary|fine|credit|cost|discount|pass_percentage|percentage|min_pct|max_pct|from_per|to_per|min_unit_load|max_unit_load|periods_per_week|withdrawal_notice_days|compliance_warning_days|guardian_minor_max_age|attendance_chronic_consecutive_days|attendance_min_term_percentage|odometer|seats|probability)$/i;

const PERCENTAGE_FIELD_RE =
  /^(discount|pass_percentage|min_pct|max_pct|from_per|to_per|probability|attendance_min_term_percentage|assessment_score)$/i;

/**
 * Sanitize input values in-place (returns cleaned shallow copy) and perform universal
 * field-type, format, date-pair, DOB, and numeric bound checks for any of the 416 models.
 */
export function sanitizeRecordValues(
  model: string,
  vals: Record<string, unknown>,
  existingRec?: Record<string, any>,
  opts: { strictFormat?: boolean } = {},
): { cleaned: Record<string, unknown>; fieldErrors: Record<string, string> } {
  const def = MODEL_MAP[model];
  const cleaned: Record<string, unknown> = { ...vals };
  const fieldErrors: Record<string, string> = {};
  if (!def) return { cleaned, fieldErrors };

  const strictFormat = opts.strictFormat !== false;

  for (const [key, rawVal] of Object.entries(cleaned)) {
    const f: FieldDef | undefined = def.fields[key];
    if (!f) continue;
    if (rawVal === undefined || rawVal === null) continue;

    // 1. String trimming, control-character removal & HTML XSS sanitization
    if (f.type === 'char' || f.type === 'text') {
      if (typeof rawVal === 'string') {
        const noCtrl = rawVal.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
        const trimmed = f.type === 'char' ? noCtrl.trim() : noCtrl.trimEnd();
        cleaned[key] = trimmed;

        if (strictFormat && trimmed !== '') {
          // Email hygiene
          if (/email/i.test(key) && !key.includes('provider') && !key.includes('template') && !key.includes('subject')) {
            const lower = trimmed.toLowerCase();
            cleaned[key] = lower;
            if (!EMAIL_RE.test(lower)) {
              fieldErrors[key] = `${f.string} must be a valid email address (e.g. name@domain.com).`;
            }
          }
          // Phone / mobile hygiene (internationally tolerant)
          if (/(^phone|mobile|_phone)$/i.test(key) && !key.includes('number_id')) {
            if (!PHONE_RE.test(trimmed)) {
              fieldErrors[key] = `${f.string} contains invalid phone characters or length.`;
            }
          }
          // URL / Website hygiene (block javascript: injection)
          if (/(url|website)$/i.test(key) && !key.includes('google_url')) {
            if (/^\s*(javascript:|vbscript:|data:text\/html)/i.test(trimmed)) {
              fieldErrors[key] = `${f.string} contains an unsafe URL protocol.`;
            }
          }
          // HH:MM time fields
          if (key === 'attendance_late_cutoff_time' || key === 'start_time' || key === 'late_after') {
            if (f.type === 'char' && !HHMM_RE.test(trimmed)) {
              fieldErrors[key] = `${f.string} must be in 24-hour HH:MM format (e.g. 08:00).`;
            }
          }
        }
      }
    } else if (f.type === 'html') {
      if (typeof rawVal === 'string') {
        cleaned[key] = sanitizeHtml(rawVal);
      }
    } else if (f.type === 'integer' || f.type === 'float' || f.type === 'monetary') {
      if (rawVal === '') {
        cleaned[key] = null;
      } else {
        const num = Number(rawVal);
        if (!Number.isFinite(num)) {
          fieldErrors[key] = `${f.string} must be a valid number.`;
        } else {
          cleaned[key] = f.type === 'integer' ? Math.trunc(num) : num;
          if (strictFormat) {
            if (NON_NEGATIVE_FIELD_RE.test(key) && num < 0) {
              // Allow negative amounts on credit notes / journal adjustments
              const isCreditNote = model === 'account.move' && (existingRec?.move_type === 'out_refund' || cleaned.move_type === 'out_refund');
              if (!isCreditNote) {
                fieldErrors[key] = `${f.string} cannot be negative.`;
              }
            }
            if (PERCENTAGE_FIELD_RE.test(key) && (num < 0 || num > 100)) {
              fieldErrors[key] = `${f.string} must be between 0 and 100.`;
            }
            if (key === 'attendance_chronic_consecutive_days' && num < 1) {
              fieldErrors[key] = `${f.string} must be at least 1 day.`;
            }
          }
        }
      }
    } else if (f.type === 'selection' && strictFormat) {
      const strVal = String(rawVal);
      if (strVal !== '' && Array.isArray(f.selection) && f.selection.length > 0) {
        const allowed = new Set(f.selection.map(([k]) => k));
        // Allow known extended workflow states not listed in UI dropdown (e.g., esign_pending, refunded)
        if (!allowed.has(strVal) && key !== def.stageField) {
          fieldErrors[key] = `Invalid value '${strVal}' for ${f.string}.`;
        }
      }
    } else if (f.type === 'many2one') {
      if (rawVal === '' || rawVal === 0) {
        cleaned[key] = null;
      } else if (typeof rawVal === 'string' && /^\d+$/.test(rawVal)) {
        cleaned[key] = Number(rawVal);
      }
    }
  }

  // Merge with existing record to validate cross-field date pairs & paired numeric bounds
  const merged = { ...(existingRec ?? {}), ...cleaned };

  if (strictFormat) {
    // 2. Universal date-pair ordering (`start <= end`)
    for (const [startKey, endKey, msg] of UNIVERSAL_DATE_PAIRS) {
      if (!(startKey in cleaned) && !(endKey in cleaned)) continue;
      if (!def.fields[startKey] || !def.fields[endKey]) continue;
      const sv = merged[startKey];
      const ev = merged[endKey];
      if (!sv || !ev) continue;
      const sStr = String(sv).trim();
      const eStr = String(ev).trim();
      if (!sStr || !eStr) continue;
      const isDateTime = def.fields[startKey].type === 'datetime' || sStr.includes(' ') || sStr.includes('T');
      const sTime = new Date(sStr.replace(' ', 'T')).getTime();
      const eTime = new Date(eStr.replace(' ', 'T')).getTime();
      if (Number.isNaN(sTime) || Number.isNaN(eTime)) continue;
      const invalid = isDateTime && (startKey === 'start_datetime' || startKey === 'start_time')
        ? eTime <= sTime
        : eTime < sTime;
      if (invalid) {
        fieldErrors[endKey] = msg;
      }
    }

    // 3. Slot HH:MM ordering (`op.attendance.slot`: start_time <= late_after)
    if (model === 'op.attendance.slot' && merged.start_time && merged.late_after) {
      const s = String(merged.start_time);
      const l = String(merged.late_after);
      if (HHMM_RE.test(s) && HHMM_RE.test(l) && l < s) {
        fieldErrors.late_after = 'Late After time cannot be earlier than Slot Start Time.';
      }
    }

    // 4. Sane Date of Birth validation (`birth_date` / `birthday`)
    for (const dobKey of ['birth_date', 'birthday']) {
      if (!(dobKey in cleaned) || !def.fields[dobKey]) continue;
      const rawDob = merged[dobKey];
      if (!rawDob) continue;
      const dob = new Date(String(rawDob));
      if (Number.isNaN(dob.getTime())) {
        fieldErrors[dobKey] = 'Date of Birth is not a valid date.';
      } else {
        const now = new Date();
        if (dob.getTime() > now.getTime() + 86400000) {
          fieldErrors[dobKey] = 'Date of Birth cannot be in the future.';
        } else {
          const ageYears = (now.getTime() - dob.getTime()) / (365.25 * 86400000);
          if (ageYears > 125) {
            fieldErrors[dobKey] = 'Date of Birth is outside a valid human age range.';
          }
        }
      }
    }

    // 5. Paired numeric bounds (`min <= max`)
    for (const [minKey, maxKey, msg] of PAIRED_NUMERIC_BOUNDS) {
      if (!(minKey in cleaned) && !(maxKey in cleaned)) continue;
      if (!def.fields[minKey] || !def.fields[maxKey]) continue;
      const mn = merged[minKey];
      const mx = merged[maxKey];
      if (mn === undefined || mn === null || mn === '' || mx === undefined || mx === null || mx === '') continue;
      const nMin = Number(mn);
      const nMax = Number(mx);
      if (Number.isFinite(nMin) && Number.isFinite(nMax) && nMax > 0 && nMin > nMax) {
        fieldErrors[maxKey] = msg;
      }
    }
  }

  return { cleaned, fieldErrors };
}
