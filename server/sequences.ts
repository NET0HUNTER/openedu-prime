/**
 * Configurable Document Numbering & Code Format Engine (`ir.sequence`).
 *
 * Replaces all hardcoded school prefixes (like `OAN/`, `INV/`, `AD`, `LCB`) with
 * database-driven sequences configurable per institution and optionally per campus.
 */

export interface SequenceStoreLike {
  all(model: string): Record<string, any>[];
  byId(model: string, id: number): Record<string, any> | undefined;
  nextId(model: string): number;
  getSettings(): Record<string, any>;
}

export interface DefaultSequenceSpec {
  name: string;
  code: string;
  model_name: string;
  target_field: string;
  pattern: string;
  padding: number;
  number_next: number;
  reset_period: 'never' | 'yearly' | 'monthly' | 'academic_year';
  allow_manual_override: boolean;
  auto_uppercase: boolean;
  format_regex?: string;
}

export const DEFAULT_SEQUENCES: DefaultSequenceSpec[] = [
  { name: 'Student Admission / GR Number', code: 'op.student.gr_no', model_name: 'op.student', target_field: 'gr_no', pattern: '%(campus)s/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: true, auto_uppercase: true },
  { name: 'Student Kiosk PIN', code: 'op.student.pin', model_name: 'op.student', target_field: 'pin', pattern: '%(seq)s', padding: 4, number_next: 1001, reset_period: 'never', allow_manual_override: true, auto_uppercase: false },
  { name: 'Student Badge Barcode', code: 'op.student.barcode', model_name: 'op.student', target_field: 'barcode', pattern: 'STD-%(campus)s-%(seq)s', padding: 5, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Admission Application Number', code: 'op.admission.application_number', model_name: 'op.admission', target_field: 'application_number', pattern: 'ADM/%(campus)s/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Student Course Roll Number', code: 'op.student.course.roll_number', model_name: 'op.student.course', target_field: 'roll_number', pattern: '%(batch)s-%(seq)s', padding: 3, number_next: 1, reset_period: 'academic_year', allow_manual_override: true, auto_uppercase: true },
  { name: 'Course / Year Group Code', code: 'op.course.code', model_name: 'op.course', target_field: 'code', pattern: 'CRS-%(campus)s-%(seq)s', padding: 3, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Stream / Batch Code', code: 'op.batch.code', model_name: 'op.batch', target_field: 'code', pattern: '%(course)s-S%(seq)s', padding: 2, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Subject Code', code: 'op.subject.code', model_name: 'op.subject', target_field: 'code', pattern: 'SUB-%(seq)s', padding: 3, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Department Code', code: 'op.department.code', model_name: 'op.department', target_field: 'code', pattern: 'DEPT-%(seq)s', padding: 2, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Classroom Code', code: 'op.classroom.code', model_name: 'op.classroom', target_field: 'code', pattern: 'RM-%(campus)s-%(seq)s', padding: 3, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Boarding House Code', code: 'op.house.code', model_name: 'op.house', target_field: 'code', pattern: 'HSE-%(seq)s', padding: 2, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Attendance Register Code', code: 'op.attendance.register.code', model_name: 'op.attendance.register', target_field: 'code', pattern: '%(batch)s-REG-%(seq)s', padding: 2, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Customer Fee Invoice', code: 'account.move.name', model_name: 'account.move', target_field: 'name', pattern: 'INV/%(campus)s/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Payment Receipt Reference', code: 'account.payment.name', model_name: 'account.payment', target_field: 'name', pattern: 'PAY/%(campus)s/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Batch Payment Reference', code: 'account.batch.payment.name', model_name: 'account.batch.payment', target_field: 'name', pattern: 'BPAY/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Bank Statement Reference', code: 'account.bank.statement.name', model_name: 'account.bank.statement', target_field: 'name', pattern: 'BNKST/%(year)s/%(month)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'monthly', allow_manual_override: true, auto_uppercase: true },
  { name: 'Full Reconciliation Matching Code', code: 'account.full.reconcile.name', model_name: 'account.full.reconcile', target_field: 'name', pattern: 'A%(seq)s', padding: 4, number_next: 1, reset_period: 'never', allow_manual_override: false, auto_uppercase: true },
  { name: 'Fees Plan Reference', code: 'op.fees.plan.name', model_name: 'op.fees.plan', target_field: 'name', pattern: 'FP/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Employee Payslip Number', code: 'hr.payslip.number', model_name: 'hr.payslip', target_field: 'number', pattern: 'SLIP/%(year)s/%(month)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'monthly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Employee Kiosk PIN', code: 'hr.employee.pin', model_name: 'hr.employee', target_field: 'pin', pattern: 'EMP%(seq)s', padding: 4, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Library Card Number', code: 'op.library.card.number', model_name: 'op.library.card', target_field: 'number', pattern: 'LCB%(seq)s', padding: 7, number_next: 1, reset_period: 'never', allow_manual_override: false, auto_uppercase: true },
  { name: 'Library Media Unit Barcode', code: 'op.media.unit.barcode', model_name: 'op.media.unit', target_field: 'barcode', pattern: 'LIB-%(campus)s-%(seq)s', padding: 6, number_next: 1, reset_period: 'never', allow_manual_override: true, auto_uppercase: true },
  { name: 'Campus Notice Number', code: 'op.notice.notice_number', model_name: 'op.notice', target_field: 'notice_number', pattern: 'NTC/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Official Circular Number', code: 'op.circular.circular_number', model_name: 'op.circular', target_field: 'circular_number', pattern: 'CIR/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Helpdesk Ticket Number', code: 'helpdesk.ticket.ticket_seq', model_name: 'helpdesk.ticket', target_field: 'ticket_seq', pattern: 'TKT/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Assignment Sequence', code: 'op.assignment.sequence', model_name: 'op.assignment', target_field: 'sequence', pattern: 'ASG/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Grading Assignment Sequence', code: 'grading.assignment.sequence', model_name: 'grading.assignment', target_field: 'sequence', pattern: 'GA/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Subject Registration Ref', code: 'op.subject.registration.name', model_name: 'op.subject.registration', target_field: 'name', pattern: 'SUBREG/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Student Withdrawal Ref', code: 'op.student.withdrawal.name', model_name: 'op.student.withdrawal', target_field: 'name', pattern: 'WD/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Student Progression Ref', code: 'op.student.progression.name', model_name: 'op.student.progression', target_field: 'name', pattern: 'PROG/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Course Change Request Ref', code: 'op.student.course.change.req.name', model_name: 'op.student.course.change.req', target_field: 'name', pattern: 'CCHG/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Thesis Registration Code', code: 'op.thesis.registration.code', model_name: 'op.thesis.registration', target_field: 'code', pattern: 'THS/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'E-Sign Request Reference', code: 'e.sign.request.name', model_name: 'e.sign.request', target_field: 'name', pattern: 'ESIGN/%(year)s/%(seq)s', padding: 4, number_next: 1, reset_period: 'yearly', allow_manual_override: false, auto_uppercase: true },
  { name: 'Sales Order Number', code: 'sale.order.name', model_name: 'sale.order', target_field: 'name', pattern: 'S%(seq)s', padding: 5, number_next: 1, reset_period: 'never', allow_manual_override: false, auto_uppercase: true },
  { name: 'Purchase Order Number', code: 'purchase.order.name', model_name: 'purchase.order', target_field: 'name', pattern: 'P%(seq)s', padding: 5, number_next: 1, reset_period: 'never', allow_manual_override: false, auto_uppercase: true },
  { name: 'Stock Transfer Reference', code: 'stock.picking.name', model_name: 'stock.picking', target_field: 'name', pattern: 'WH/%(campus)s/%(seq)s', padding: 5, number_next: 1, reset_period: 'never', allow_manual_override: false, auto_uppercase: true },
];

function computeResetKey(resetPeriod: string, now: Date, academicStartMonth = 9): string {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (resetPeriod === 'yearly') return String(y);
  if (resetPeriod === 'monthly') return `${y}-${String(m).padStart(2, '0')}`;
  if (resetPeriod === 'academic_year') {
    const startYear = m >= academicStartMonth ? y : y - 1;
    return `AY${startYear}`;
  }
  return '';
}

function sanitizeToken(raw: unknown, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '')
    .slice(0, 16);
  return cleaned || fallback;
}

export function renderSequencePattern(
  seq: Record<string, any>,
  num: number,
  store: SequenceStoreLike,
  rec?: Record<string, any>,
): string {
  const now = new Date();
  const year = String(now.getFullYear());
  const yy = year.slice(-2);
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const padding = Math.max(1, Math.min(12, Number(seq.padding ?? 4)));
  const seqStr = String(num).padStart(padding, '0');

  const companyId = Number(rec?.company_id || seq.company_id || 0);
  const company = companyId ? store.byId('res.company', companyId) : store.all('res.company')[0];
  const campusToken = sanitizeToken(company?.code || company?.name?.slice(0, 4), 'SCH');

  const courseId = Number(rec?.course_id || 0);
  const course = courseId ? store.byId('op.course', courseId) : undefined;
  const courseToken = sanitizeToken(course?.code, 'CRS');

  const batchId = Number(rec?.batch_id || 0);
  const batch = batchId ? store.byId('op.batch', batchId) : undefined;
  const batchToken = sanitizeToken(batch?.code, 'STR');

  const deptId = Number(rec?.department_id || rec?.main_department_id || 0);
  const dept = deptId ? store.byId('op.department', deptId) : undefined;
  const deptToken = sanitizeToken(dept?.code, 'DPT');

  const pattern = String(seq.pattern || '%(campus)s/%(year)s/%(seq)s');
  let rendered = pattern
    .replace(/%\(campus\)s/g, campusToken)
    .replace(/%\(year\)s/g, year)
    .replace(/%\(yy\)s/g, yy)
    .replace(/%\(month\)s/g, month)
    .replace(/%\(course\)s/g, courseToken)
    .replace(/%\(batch\)s/g, batchToken)
    .replace(/%\(dept\)s/g, deptToken)
    .replace(/%\(seq\)s/g, seqStr);

  if (!pattern.includes('%(seq)s')) {
    rendered = `${rendered}${seqStr}`;
  }
  return seq.auto_uppercase ? rendered.toUpperCase() : rendered;
}

export function computeSequencePreview(seq: Record<string, any>, store: SequenceStoreLike): string {
  const nextNum = Math.max(1, Number(seq.number_next ?? 1));
  return renderSequencePattern(seq, nextNum, store);
}

/** Ensure all default institution-agnostic sequences exist in `ir.sequence`. */
export function ensureDefaultSequences(store: SequenceStoreLike): number {
  const table = store.all('ir.sequence');
  const existingKeys = new Set(table.map((s) => `${s.code}::${s.company_id || ''}`));
  let added = 0;
  const nowIso = new Date().toISOString();
  for (const spec of DEFAULT_SEQUENCES) {
    if (existingKeys.has(`${spec.code}::`)) continue;
    const rec: Record<string, any> = {
      id: store.nextId('ir.sequence'),
      name: spec.name,
      code: spec.code,
      model_name: spec.model_name,
      target_field: spec.target_field,
      pattern: spec.pattern,
      padding: spec.padding,
      number_next: spec.number_next,
      number_increment: 1,
      reset_period: spec.reset_period,
      last_reset_key: '',
      allow_manual_override: spec.allow_manual_override,
      auto_uppercase: spec.auto_uppercase,
      format_regex: spec.format_regex || '',
      active: true,
      create_date: nowIso,
      write_date: nowIso,
    };
    rec.preview = computeSequencePreview(rec, store);
    table.push(rec);
    added++;
  }
  return added;
}

/** Resolve active sequence for (model, field, optional company_id override). */
export function findSequenceForField(
  store: SequenceStoreLike,
  model: string,
  field: string,
  companyId?: number,
): Record<string, any> | undefined {
  const all = store.all('ir.sequence').filter(
    (s) => s.active !== false && s.model_name === model && s.target_field === field,
  );
  if (all.length === 0) return undefined;
  if (companyId) {
    const exact = all.find((s) => Number(s.company_id) === Number(companyId));
    if (exact) return exact;
  }
  return all.find((s) => !s.company_id) ?? all[0];
}

/**
 * Allocate the next guaranteed-unique sequence code for `(model, field)` using `ir.sequence`.
 * Automatically handles period resets and skips any pre-existing values in the target table.
 */
export function allocateNextSequence(
  store: SequenceStoreLike,
  model: string,
  field: string,
  rec: Record<string, any>,
): string | null {
  const seq = findSequenceForField(store, model, field, Number(rec.company_id || 0) || undefined);
  if (!seq) return null;

  const settings = store.getSettings();
  const academicStart = Number(settings.academic_year_start_month ?? 9);
  const now = new Date();
  const resetKey = computeResetKey(String(seq.reset_period || 'never'), now, academicStart);
  if (resetKey && seq.last_reset_key && seq.last_reset_key !== resetKey) {
    seq.number_next = 1;
  }
  if (resetKey) {
    seq.last_reset_key = resetKey;
  }

  const existingValues = new Set(
    store
      .all(model)
      .map((r) => String(r[field] ?? '').trim().toUpperCase())
      .filter(Boolean),
  );

  const step = Math.max(1, Number(seq.number_increment ?? 1));
  let counter = Math.max(1, Number(seq.number_next ?? 1));
  let candidate = renderSequencePattern(seq, counter, store, rec);
  let guard = 0;
  while (existingValues.has(candidate.toUpperCase()) && guard < 10000) {
    counter += step;
    candidate = renderSequencePattern(seq, counter, store, rec);
    guard++;
  }

  seq.number_next = counter + step;
  seq.preview = computeSequencePreview(seq, store);
  seq.write_date = now.toISOString();
  return candidate;
}

/** Validate manually entered values against `ir.sequence` format_regex WITHOUT incrementing counters. */
export function validateManualSequenceFormats(
  store: SequenceStoreLike,
  model: string,
  rec: Record<string, any>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const seqs = store
    .all('ir.sequence')
    .filter((s) => s.active !== false && s.model_name === model);
  const fields = Array.from(new Set(seqs.map((s) => String(s.target_field))));
  for (const field of fields) {
    const seq = findSequenceForField(store, model, field, Number(rec.company_id || 0) || undefined);
    if (!seq) continue;
    const raw = rec[field];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const val = seq.auto_uppercase ? String(raw).trim().toUpperCase() : String(raw).trim();
    if (seq.format_regex && String(seq.format_regex).trim()) {
      try {
        const re = new RegExp(String(seq.format_regex).trim());
        if (!re.test(val)) {
          errors[field] = `Value '${val}' does not match required format (${seq.pattern || seq.format_regex}).`;
        }
      } catch {
        // Ignore invalid admin regex
      }
    }
  }
  return errors;
}

/**
 * Apply all configured sequences for `model` on record creation:
 * - Auto-generates blank fields from `ir.sequence`
 * - Enforces `auto_uppercase` & optional `format_regex` on manually entered codes
 */
export function applySequencesOnCreate(
  store: SequenceStoreLike,
  model: string,
  rec: Record<string, any>,
): { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const seqs = store
    .all('ir.sequence')
    .filter((s) => s.active !== false && s.model_name === model);

  // Deduplicate by target_field (preferring campus-specific override)
  const fields = Array.from(new Set(seqs.map((s) => String(s.target_field))));
  for (const field of fields) {
    const seq = findSequenceForField(store, model, field, Number(rec.company_id || 0) || undefined);
    if (!seq) continue;
    const raw = rec[field];
    const isEmpty = raw === undefined || raw === null || String(raw).trim() === '';

    if (isEmpty) {
      const nextVal = allocateNextSequence(store, model, field, rec);
      if (nextVal) rec[field] = nextVal;
      continue;
    }

    let val = String(raw).trim();
    if (seq.auto_uppercase) val = val.toUpperCase();
    rec[field] = val;

    if (seq.format_regex && String(seq.format_regex).trim()) {
      try {
        const re = new RegExp(String(seq.format_regex).trim());
        if (!re.test(val)) {
          errors[field] = `Value '${val}' does not match required format (${seq.pattern || seq.format_regex}).`;
        }
      } catch {
        // Ignore invalid admin regex so misconfiguration cannot brick saves
      }
    }
  }
  return { errors };
}
