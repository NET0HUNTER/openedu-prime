import fs from 'node:fs';
import path from 'node:path';
import { hashPassword, sanitizeUserRecord } from './auth.js';
import {
  applySequencesOnCreate,
  computeSequencePreview,
  ensureDefaultSequences,
  validateManualSequenceFormats,
} from './sequences.js';
import { sanitizeRecordValues, ValidationError } from './sanitizer.js';
import { validateRecordIntegrity, validateRecordUnlink } from './validator.js';
import {
  computeAccountBalance,
  computeInvoiceTaxBreakdown,
  computeJournalDashboardStats,
  findDuplicateMoves,
  findDuplicatePayments,
  findOutstandingCreditsForInvoice,
} from './accounting/gl.js';
import { extractAndVaultSecrets, maskRecordSecrets, MODEL_SECRET_FIELDS } from './accounting/secrets.js';
import { createStorageAdapter, POSTGRES_SCHEMA_DDL, type StorageAdapter } from './storage.js';
import {
  ALL_MODELS,
  CORE_SAFE_READ_MODELS,
  MODEL_MAP,
  buildDefaultAccessBlueprint,
  buildDefaultRuleBlueprint,
  classifyModelGroup,
  type ModelDef,
  type Role,
} from '../shared/meta/index.js';

export type Rec = Record<string, any> & { id: number };

export interface DbState {
  seedProfile: 'oshwal' | 'default';
  nextIds: Record<string, number>;
  tables: Record<string, Rec[]>;
}

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

export class Store {
  private state: DbState = { seedProfile: 'oshwal', nextIds: {}, tables: {} };
  private batchDepth = 0;
  private adapter: StorageAdapter = createStorageAdapter(DATA_DIR);

  getStorageStatus() {
    return {
      ...this.adapter.health(),
      postgresSchemaAvailable: Boolean(POSTGRES_SCHEMA_DDL),
    };
  }

  withBatch<T>(fn: () => T): T {
    this.batchDepth++;
    try {
      return fn();
    } finally {
      this.batchDepth--;
      if (this.batchDepth === 0) this.save();
    }
  }

  /**
   * ACID-like in-memory transaction with snapshot rollback on error + atomic persistence commit
   * (atomic temp-file swap for JSON, or `BEGIN IMMEDIATE ... COMMIT` WAL transaction for SQLite).
   */
  withTransaction<T>(fn: () => T): T {
    const snapshot = JSON.stringify(this.state);
    this.batchDepth++;
    try {
      const res = fn();
      this.batchDepth--;
      if (this.batchDepth === 0) this.save();
      return res;
    } catch (err) {
      this.batchDepth = Math.max(0, this.batchDepth - 1);
      this.state = JSON.parse(snapshot);
      throw err;
    }
  }

  load(): boolean {
    if (this.adapter.driver === 'sqlite') {
      const loaded = this.adapter.load();
      if (!loaded) return false;
      this.state = {
        seedProfile: (loaded.tables['_meta']?.[0]?.seedProfile as 'oshwal' | 'default') || 'oshwal',
        nextIds: loaded.seq ?? {},
        tables: (loaded.tables ?? {}) as Record<string, Rec[]>,
      };
      return true;
    }
    if (!fs.existsSync(DB_FILE)) return false;
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    this.state = JSON.parse(raw);
    return true;
  }

  save(): void {
    if (this.batchDepth > 0 || process.env.VITEST || process.env.NODE_ENV === 'test') return;
    if (this.adapter.driver === 'sqlite') {
      this.adapter.save({
        seq: this.state.nextIds,
        tables: {
          ...this.state.tables,
          _meta: [{ id: 1, seedProfile: this.state.seedProfile }],
        },
      });
      return;
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload = JSON.stringify(this.state, null, 2);
    const tmpFile = `${DB_FILE}.tmp.${process.pid}`;
    try {
      fs.writeFileSync(tmpFile, payload, 'utf8');
      fs.renameSync(tmpFile, DB_FILE);
    } catch {
      fs.writeFileSync(DB_FILE, payload, 'utf8');
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
  }

  reset(profile: 'oshwal' | 'default'): void {
    this.state = { seedProfile: profile, nextIds: {}, tables: {} };
    for (const m of Object.keys(MODEL_MAP)) {
      this.state.tables[m] = [];
      this.state.nextIds[m] = 1;
    }
  }

  getSeedProfile(): 'oshwal' | 'default' {
    return this.state.seedProfile;
  }

  all(model: string): Rec[] {
    if (!this.state.tables[model]) this.state.tables[model] = [];
    return this.state.tables[model];
  }

  byId(model: string, id: number): Rec | undefined {
    return this.all(model).find((r) => r.id === Number(id));
  }

  getSettings(): Rec {
    return this.all('res.config.settings')[0] ?? { id: 1 };
  }

  nextId(model: string): number {
    const n = this.state.nextIds[model] ?? 1;
    this.state.nextIds[model] = n + 1;
    return n;
  }

  displayName(model: string, rec: Rec | undefined): string {
    if (!rec) return '';
    const def = MODEL_MAP[model];
    if (model === 'op.student' || model === 'op.faculty' || model === 'op.admission') {
      return [rec.first_name, rec.middle_name, rec.last_name].filter(Boolean).join(' ') || rec.name || `#${rec.id}`;
    }
    const key = def?.recName ?? 'name';
    return String(rec[key] ?? rec.name ?? rec.title ?? rec.subject ?? `#${rec.id}`);
  }

  private applyDomain(rows: Rec[], domain: Record<string, unknown> | undefined, modelDef?: ModelDef, companyIds?: number[], search?: string): Rec[] {
    let out = rows;
    if (companyIds && companyIds.length > 0 && modelDef?.company) {
      out = out.filter((r) => !r.company_id || companyIds.includes(Number(r.company_id)));
    }
    if (domain) {
      for (const [k, v] of Object.entries(domain)) {
        if (v === undefined || v === null || v === '') continue;
        if (Array.isArray(v)) {
          out = out.filter((r) => v.includes(r[k]));
        } else {
          out = out.filter((r) => r[k] === v);
        }
      }
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      out = out.filter((r) =>
        Object.values(r).some((val) => val !== null && val !== undefined && String(val).toLowerCase().includes(q)),
      );
    }
    return out;
  }

  hydrate(model: string, rec: Rec): Rec {
    const def = MODEL_MAP[model];
    if (!def) return rec;
    const out: Rec = { ...rec, display_name: this.displayName(model, rec) };
    for (const f of Object.values(def.fields)) {
      if (f.type === 'many2one' && f.relation && rec[f.name] !== undefined && rec[f.name] !== null) {
        const target = this.byId(f.relation, Number(rec[f.name]));
        out[`${f.name}__label`] = target ? this.displayName(f.relation, target) : `#${rec[f.name]}`;
      }
      if (f.type === 'many2many' && f.relation && Array.isArray(rec[f.name])) {
        out[`${f.name}__labels`] = rec[f.name].map((tid: number) => ({
          id: tid,
          label: this.displayName(f.relation!, this.byId(f.relation!, tid)),
        }));
      }
      if (f.type === 'one2many' && f.relation && f.inverse) {
        out[f.name] = this.all(f.relation)
          .filter((child) => Number(child[f.inverse!]) === rec.id)
          .map((c) => this.hydrate(f.relation!, c));
      }
    }
    if (def.smart.length > 0) {
      out._smart_counts = def.smart.map((s) => {
        if (s.field.startsWith('#')) {
          const m2m = rec[s.field.slice(1)];
          const count = Array.isArray(m2m) ? m2m.length : 0;
          const domain = Array.isArray(m2m) && m2m.length > 0 ? { id: m2m } : undefined;
          return { string: s.string, model: s.model, field: s.field, domain, count };
        }
        let matchVal = rec.id;
        let targetField = s.field;
        if (s.field === 'partner_id' && model !== 'res.partner' && rec.partner_id) {
          matchVal = Number(rec.partner_id);
        } else if (s.field === 'id' && s.model === 'account.move') {
          const linkId = Number(rec.move_id || rec.invoice_id || rec.account_move_id || 0);
          matchVal = linkId;
          targetField = 'id';
        }
        const matches = matchVal
          ? this.all(s.model).filter((t) => {
              if (Number(t[targetField]) !== Number(matchVal)) return false;
              if (s.model === 'account.move' && t.move_type === 'entry') return false;
              return true;
            })
          : [];
        const sum = s.sum ? matches.reduce((acc, m) => acc + Number(m[s.sum!] ?? 0), 0) : undefined;
        const domain = matchVal ? { [targetField]: matchVal } : { [targetField]: -1 };
        return { string: s.string, model: s.model, field: targetField, domain, count: matches.length, sum };
      });
    }
    if (model === 'op.admission.register') {
      const apps = this.all('op.admission').filter((a) => Number(a.register_id) === rec.id);
      out._register_stats = {
        draft: apps.filter((a) => ['draft', 'online', 'submit'].includes(String(a.state))).length,
        confirm: apps.filter((a) => ['confirm', 'interview', 'pending', 'esign', 'signed', 'admission', 'sign_received', 'sign_confirmed'].includes(String(a.state))).length,
        enroll: apps.filter((a) => a.state === 'done').length,
      };
    }
    if (model === 'op.department') {
      const programs = this.all('op.program').filter((p) => Number(p.department_id) === rec.id).length || this.all('op.program').length;
      const coursesList = this.all('op.course').filter((c) => Number(c.department_id) === rec.id);
      const courses = coursesList.length;
      const courseIds = new Set(coursesList.map((c) => c.id));
      const faculties = this.all('op.faculty').filter((f) => Number(f.main_department_id) === rec.id).length;
      const students = this.all('op.student').filter((s) => courseIds.has(Number(s.course_id))).length;
      const subjects = this.all('op.subject').filter((s) => Number(s.department_id) === rec.id).length;
      const batches = this.all('op.batch').filter((b) => courseIds.has(Number(b.course_id))).length;
      out._dept_stats = { programs, courses, faculties, students, subjects, batches };
    }
    if (model === 'op.attendance.register') {
      out._register_sheet_count = this.all('op.attendance.sheet').filter((s) => Number(s.register_id) === rec.id).length;
    }
    if (model === 'op.attendance.sheet') {
      const lines = this.all('op.attendance.line').filter((l) => Number(l.attendance_id) === rec.id);
      const present = lines.filter((l) => Boolean(l.present)).length;
      const absent = lines.filter((l) => Boolean(l.absent)).length;
      const excused = lines.filter((l) => Boolean(l.excused)).length;
      const late = lines.filter((l) => Boolean(l.late)).length;
      const total = lines.length;
      out._attendance_stats = { present, absent, excused, late };
      if (total > 0) {
        out.total_present = present;
        out.total_absent = absent;
        out.excused_count = excused;
        out.late_count = late;
        out.attendance_percentage = Math.round(((present + late) / total) * 100);
      }
    }
    if (model === 'op.fees.plan') {
      const planLines = this.all('op.fees.plan.line').filter((l) => Number(l.fees_plan_id) === rec.id);
      const paidFromLines = planLines
        .filter((l) => l.state === 'paid')
        .reduce((s, l) => s + Number(l.amount ?? 0), 0);
      const stuPaidMoves = rec.student_id
        ? this.all('account.move')
            .filter((m) => Number(m.student_id) === Number(rec.student_id) && m.move_type === 'out_invoice')
            .reduce((s, m) => s + Math.max(0, Number(m.amount_total ?? 0) - Number(m.payment_state === 'paid' ? 0 : (m.amount_residual ?? m.amount_total ?? 0))), 0)
        : 0;
      const computedPaid = Math.max(Number(rec.paid_amount ?? 0), paidFromLines, stuPaidMoves);
      out.paid_amount = Math.round(computedPaid * 100) / 100;
      if (out.total_amount) {
        out.balance_amount = Math.max(0, Math.round((Number(out.total_amount) - out.paid_amount) * 100) / 100);
      }
    }
    if (model === 'op.media.type') {
      const mediaIds = new Set(this.all('op.media').filter((m) => Number(m.media_type_id) === rec.id).map((m) => m.id));
      const units = this.all('op.media.unit').filter((u) => mediaIds.has(Number(u.media_id)));
      const movements = this.all('op.media.movement').filter((mv) => mediaIds.has(Number(mv.media_id)) && mv.state === 'issued');
      const todayIso = new Date().toISOString().slice(0, 10);
      const monthPrefix = todayIso.slice(0, 7);
      out._library_stats = {
        issued: units.filter((u) => u.state === 'issued').length || movements.length,
        available: units.filter((u) => u.state === 'available').length,
        dueToday: movements.filter((mv) => String(mv.return_date).slice(0, 10) === todayIso).length,
        dueMonth: movements.filter((mv) => String(mv.return_date).slice(0, 7) === monthPrefix).length || movements.length,
      };
    }
    if (model === 'account.journal') {
      out._journal_stats = computeJournalDashboardStats(this, rec);
    }
    if (model === 'account.account') {
      out.current_balance = computeAccountBalance(this, rec.id);
    }
    if (MODEL_SECRET_FIELDS[model]) {
      Object.assign(out, maskRecordSecrets(model, out));
    }
    if (model === 'account.move') {
      if (rec.state === 'posted' && (rec.move_type === 'out_invoice' || rec.move_type === 'in_invoice')) {
        out._outstanding_credits = findOutstandingCreditsForInvoice(this, rec);
      }
      if (rec.state === 'draft' && rec.move_type !== 'entry') {
        const dups = findDuplicateMoves(this, rec);
        if (dups.length > 0) {
          out._duplicate_moves = dups.map((d) => ({ id: d.id, name: d.name, amount_total: d.amount_total, state: d.state }));
        }
      }
    }
    if (model === 'account.payment' && rec.state === 'draft') {
      const dups = findDuplicatePayments(this, rec);
      if (dups.length > 0) {
        out._duplicate_payments = dups.map((d) => ({ id: d.id, name: d.name, amount: d.amount, date: d.date, state: d.state }));
      }
    }
    if (model === 'helpdesk.team') {
      const tickets = this.all('helpdesk.ticket');
      out._team_stats = {
        open: tickets.filter((t) => t.stage !== 'done').length,
        slaPct: 96,
        closed: tickets.filter((t) => t.stage === 'done').length,
        newCount: tickets.filter((t) => t.stage === 'new' || t.stage === 'draft').length,
        unassigned: tickets.filter((t) => t.stage === 'draft').length,
        urgent: tickets.filter((t) => Number(t.priority ?? 0) >= 2 && t.stage !== 'done').length,
        overdue: 0,
      };
    }
    if (model === 'ir.sequence') {
      out.preview = computeSequencePreview(rec, this);
    }
    if (model === 'op.route.register') {
      out._agreement_count = this.all('op.transportation.agreement').filter((a) => Number(a.route_register_id) === rec.id).length;
    }
    if (model === 'fleet.vehicle') {
      out._contract_count = this.all('fleet.vehicle.log.contract').filter((ct) => Number(ct.vehicle_id) === rec.id).length;
    }
    if (model === 'account.move' && rec.partner_id) {
      const p = this.byId('res.partner', Number(rec.partner_id));
      if (p) {
        const ctry = p.country_id ? this.byId('res.country', Number(p.country_id))?.name : undefined;
        out._partner_address = [p.street, p.city, ctry].filter(Boolean).join(', ');
      }
    }
    if (model === 'res.users') {
      return sanitizeUserRecord(out);
    }
    return out;
  }

  searchRead(
    model: string,
    opts: { domain?: Record<string, unknown>; companyIds?: number[]; search?: string; limit?: number; offset?: number } = {},
  ): { records: Rec[]; total: number } {
    const def = MODEL_MAP[model];
    const filtered = this.applyDomain(this.all(model), opts.domain, def, opts.companyIds, opts.search);
    const total = filtered.length;
    const offset = opts.offset ?? 0;
    const limit = opts.limit ?? 80;
    const slice = filtered.slice(offset, offset + limit).map((r) => this.hydrate(model, r));
    return { records: slice, total };
  }

  readGroup(model: string, groupBy: string, opts: { domain?: Record<string, unknown>; companyIds?: number[]; search?: string } = {}) {
    const def = MODEL_MAP[model];
    const filtered = this.applyDomain(this.all(model), opts.domain, def, opts.companyIds, opts.search);
    const f = def?.fields[groupBy];
    const groups = new Map<string, { key: unknown; label: string; count: number; records: Rec[] }>();
    if (f?.type === 'selection' && f.selection) {
      for (const [k, label] of f.selection) {
        groups.set(k, { key: k, label, count: 0, records: [] });
      }
    }
    for (const r of filtered) {
      const raw = r[groupBy];
      const keyStr = raw === undefined || raw === null || raw === '' ? '__none__' : String(raw);
      let label = keyStr === '__none__' ? 'Undefined' : keyStr;
      if (f?.type === 'many2one' && f.relation && raw) {
        label = this.displayName(f.relation, this.byId(f.relation, Number(raw)));
      } else if (f?.type === 'selection' && f.selection) {
        label = f.selection.find(([k]) => k === raw)?.[1] ?? label;
      }
      if (!groups.has(keyStr)) groups.set(keyStr, { key: raw, label, count: 0, records: [] });
      const g = groups.get(keyStr)!;
      g.count += 1;
      g.records.push(this.hydrate(model, r));
    }
    return Array.from(groups.values());
  }

  create(model: string, vals: Record<string, unknown>, authorId = 1, logChatter = true): Rec {
    const def = MODEL_MAP[model];
    const id = this.nextId(model);
    const rec: Rec = { id };
    if (def) {
      for (const f of Object.values(def.fields)) {
        if (vals[f.name] !== undefined) continue;
        if (f.default === 'now') rec[f.name] = new Date().toISOString().slice(0, 16).replace('T', ' ');
        else if (f.default === 'today') rec[f.name] = new Date().toISOString().slice(0, 10);
        else if (f.default === 'true') rec[f.name] = true;
        else if (f.default === 'false') rec[f.name] = false;
        else if (f.default === 'company') rec[f.name] = this.all('res.company')[0]?.id ?? 1;
        else if (f.default !== undefined) {
          rec[f.name] = f.type === 'integer' || f.type === 'float' || f.type === 'monetary' ? Number(f.default) : f.default;
        }
      }
    }
    const { cleaned } = sanitizeRecordValues(model, vals, undefined, { strictFormat: false });
    const vaulted = extractAndVaultSecrets(model, id, cleaned);
    Object.assign(rec, vaulted, { id });
    if (def) {
      for (const f of Object.values(def.fields)) {
        if (f.type === 'one2many') {
          delete rec[f.name];
        }
      }
    }
    applySequencesOnCreate(this, model, rec);
    if (model === 'ir.sequence') {
      rec.preview = computeSequencePreview(rec, this);
    }
    if (model === 'account.move' && rec.amount_residual === undefined && rec.amount_total !== undefined) rec.amount_residual = rec.amount_total;

    if (model === 'hr.leave' && !rec.employee_id && authorId) {
      const authorUser = this.byId('res.users', authorId);
      if (authorUser?.employee_id) {
        rec.employee_id = authorUser.employee_id;
      } else {
        const fac = this.all('op.faculty').find((f) => Number(f.user_id) === authorId);
        if (fac?.emp_id) rec.employee_id = fac.emp_id;
        else {
          const emp = this.all('hr.employee').find((e) => Number(e.user_id) === authorId);
          if (emp) rec.employee_id = emp.id;
        }
      }
    }
    if (model === 'helpdesk.ticket') {
      rec.create_uid = rec.create_uid ?? authorId;
      if (authorId) {
        const authorUser = this.byId('res.users', authorId);
        if (authorUser) {
          if (!rec.partner_name && authorUser.name) rec.partner_name = authorUser.name;
          if (!rec.email && authorUser.login) rec.email = authorUser.login;
        }
      }
    }

    rec.create_uid = rec.create_uid ?? authorId;
    rec.create_date = rec.create_date ?? new Date().toISOString();
    rec.write_uid = authorId;
    rec.write_date = new Date().toISOString();

    if (model === 'op.attendance.line' && vals.attendance_id && vals.student_id) {
      const existingLine = this.all('op.attendance.line').find(
        (l) => Number(l.attendance_id) === Number(vals.attendance_id) && Number(l.student_id) === Number(vals.student_id),
      );
      if (existingLine) {
        return this.write('op.attendance.line', existingLine.id, vals, authorId, logChatter);
      }
    }

    if (model === 'op.exam.attendees' && rec.marks !== undefined && !rec.grade) {
      const exam = rec.exam_id ? this.byId('op.exam', Number(rec.exam_id)) : undefined;
      const sess = exam?.session_id ? this.byId('op.exam.session', Number(exam.session_id)) : undefined;
      const stu = rec.student_id ? this.byId('op.student', Number(rec.student_id)) : undefined;
      rec.grade = this.resolveGradeForScore(Number(rec.marks), Number(exam?.course_id || sess?.course_id || stu?.course_id || 0) || undefined);
    }
    if (model === 'op.attendance.sheet') {
      const reg = rec.register_id ? this.byId('op.attendance.register', Number(rec.register_id)) : undefined;
      if (reg) {
        if (!rec.course_id && reg.course_id) rec.course_id = reg.course_id;
        if (!rec.batch_id && reg.batch_id) rec.batch_id = reg.batch_id;
        if (!rec.subject_id && reg.subject_id) rec.subject_id = reg.subject_id;
        if (!rec.slot_id && reg.slot_id) rec.slot_id = reg.slot_id;
        if (!rec.house_id && reg.house_id) rec.house_id = reg.house_id;
        if (!rec.faculty_id && reg.class_teacher_id) rec.faculty_id = reg.class_teacher_id;
        if (!rec.company_id && reg.company_id) rec.company_id = reg.company_id;
      }
      if (!rec.faculty_id && rec.batch_id) {
        const batch = this.byId('op.batch', Number(rec.batch_id));
        if (batch?.class_teacher_id) rec.faculty_id = batch.class_teacher_id;
      }
      if (!rec.name) {
        const prefix = reg?.code || (rec.batch_id ? this.byId('op.batch', Number(rec.batch_id))?.code : '') || 'ATT';
        rec.name = `${prefix}-${String(rec.attendance_date || new Date().toISOString().slice(0, 10))}`;
      }
    }
    if (model === 'op.attendance.line') {
      if (rec.attendance_id) {
        const sheet = this.byId('op.attendance.sheet', Number(rec.attendance_id));
        if (sheet) {
          if (!rec.course_id && sheet.course_id) rec.course_id = sheet.course_id;
          if (!rec.batch_id && sheet.batch_id) rec.batch_id = sheet.batch_id;
          if (!rec.attendance_date && sheet.attendance_date) rec.attendance_date = sheet.attendance_date;
          if (!rec.company_id && sheet.company_id) rec.company_id = sheet.company_id;
        }
      }
      this.enforceExclusiveAttendanceStatus(rec, vals);
    }
    if (model === 'account.move.line') {
      if (rec.price_subtotal === undefined || vals.quantity !== undefined || vals.price_unit !== undefined) {
        rec.price_subtotal = Number(rec.quantity ?? 1) * Number(rec.price_unit ?? 0);
      }
      if (rec.debit !== undefined || rec.credit !== undefined) {
        rec.balance = Math.round((Number(rec.debit ?? 0) - Number(rec.credit ?? 0)) * 100) / 100;
      }
    }
    if (model === 'res.users') {
      if (typeof rec.initial_password === 'string' && rec.initial_password.trim() !== '') {
        rec.password_hash = hashPassword(rec.initial_password.trim());
      } else if (rec.is_demo && !rec.password_hash) {
        rec.password_hash = hashPassword('OpenEdu@2026');
      }
      delete rec.initial_password;
      rec.password_set = Boolean(rec.password_hash);
    }
    if ((model === 'ir.model.access' || model === 'ir.rule') && rec.model_id) {
      const mRec = this.byId('ir.model', Number(rec.model_id));
      if (mRec) {
        rec.model_name = mRec.model;
        if (model === 'ir.model.access') rec.module_group = mRec.app_category || classifyModelGroup(String(mRec.model));
        if (!rec.name) rec.name = `${mRec.name} (${mRec.model})`;
      }
    }

    this.all(model).push(rec);
    if (def) {
      for (const f of Object.values(def.fields)) {
        if (f.type === 'one2many' && f.relation && f.inverse && Array.isArray(vals[f.name])) {
          for (const childItem of vals[f.name] as Record<string, unknown>[]) {
            if (!childItem || typeof childItem !== 'object') continue;
            const childVals = { ...childItem, [f.inverse]: id };
            delete childVals.id;
            this.create(f.relation, childVals, authorId, false);
          }
        }
      }
    }
    if (model === 'res.users.role' && !Array.isArray(vals.access_ids)) {
      const hasLines = this.all('ir.model.access').some((l) => Number(l.role_id) === id);
      if (!hasLines) {
        this.populateRolePermissions(id, (rec.base_role || 'faculty') as Role, false);
      }
    }
    if ((model === 'ir.model.access' || model === 'ir.rule') && rec.role_id) {
      this.recomputeRoleCounts(Number(rec.role_id));
    }
    if (model === 'account.move.line' && logChatter && rec.move_id) {
      this.recomputeInvoiceTotals(Number(rec.move_id));
    }
    if (model === 'op.course.enrollment.line' && rec.enrollment_id) {
      this.recomputeEnrollmentProgress(Number(rec.enrollment_id));
    }
    if (model === 'op.course.module' && rec.course_id) {
      this.recomputeCourseTotals(Number(rec.course_id));
    }
    if (model === 'op.attendance.sheet' && !Array.isArray(vals.attendance_line) && this.getSettings().attendance_auto_populate_roster !== false) {
      this.populateAttendanceSheetRoster(id, authorId);
    }
    if (model === 'op.student' || model === 'op.parent') {
      this.syncStudentParentLinks(model, rec);
    }
    if (model === 'op.library.card') {
      this.syncLibraryCardLink(rec);
    }
    if (model === 'op.media.unit' && rec.media_id) {
      this.recomputeMediaUnits(Number(rec.media_id));
    }
    if (logChatter && model !== 'mail.message' && model !== 'queue.job') {
      this.logMessage(model, id, `${def?.string ?? model} created.`, authorId, 'notification');
    }
    this.save();
    return this.hydrate(model, rec);
  }

  syncSystemModelsCatalog(): void {
    const existing = this.all('ir.model');
    const byModelName = new Map(existing.map((r) => [String(r.model), r]));
    let changed = false;
    for (const def of ALL_MODELS) {
      const cat = classifyModelGroup(def.name);
      const isCore = CORE_SAFE_READ_MODELS.has(def.name);
      const found = byModelName.get(def.name);
      if (!found) {
        const id = this.nextId('ir.model');
        existing.push({
          id,
          name: def.string,
          model: def.name,
          app_category: cat,
          is_core_infra: isCore,
          create_date: new Date().toISOString(),
          write_date: new Date().toISOString(),
        });
        changed = true;
      } else if (found.app_category !== cat || found.is_core_infra !== isCore) {
        found.app_category = cat;
        found.is_core_infra = isCore;
        changed = true;
      }
    }
    if (changed) this.save();
  }

  recomputeRoleCounts(roleId: number): void {
    const role = this.byId('res.users.role', roleId);
    if (!role) return;
    const accessCount = this.all('ir.model.access').filter(
      (l) => Number(l.role_id) === roleId && l.active !== false && (l.perm_read || l.perm_write || l.perm_create || l.perm_unlink),
    ).length;
    const rulesCount = this.all('ir.rule').filter(
      (r) => Number(r.role_id) === roleId && r.active !== false,
    ).length;
    role.model_access_count = accessCount;
    role.rules_count = rulesCount;
  }

  populateRolePermissions(roleId: number, baseRole: Role, resetExisting = false): void {
    this.syncSystemModelsCatalog();
    const role = this.byId('res.users.role', roleId);
    if (!role) return;
    const modelRecords = this.all('ir.model');
    const modelIdByName = new Map(modelRecords.map((m) => [String(m.model), m.id]));

    if (resetExisting) {
      this.state.tables['ir.model.access'] = this.all('ir.model.access').filter((l) => Number(l.role_id) !== roleId);
      this.state.tables['ir.rule'] = this.all('ir.rule').filter((r) => Number(r.role_id) !== roleId);
    }

    const existingAccess = new Set(
      this.all('ir.model.access')
        .filter((l) => Number(l.role_id) === roleId)
        .map((l) => String(l.model_name)),
    );
    const accessBlueprint = buildDefaultAccessBlueprint(baseRole, ALL_MODELS);
    const accessTable = this.all('ir.model.access');
    for (const bp of accessBlueprint) {
      if (existingAccess.has(bp.model_name)) continue;
      const mid = modelIdByName.get(bp.model_name);
      accessTable.push({
        id: this.nextId('ir.model.access'),
        name: `${bp.model_label} (${role.code || baseRole})`,
        role_id: roleId,
        model_id: mid,
        model_name: bp.model_name,
        module_group: bp.module_group,
        perm_read: bp.perm_read,
        perm_write: bp.perm_write,
        perm_create: bp.perm_create,
        perm_unlink: bp.perm_unlink,
        active: true,
        create_date: new Date().toISOString(),
        write_date: new Date().toISOString(),
      });
    }

    const existingRules = new Set(
      this.all('ir.rule')
        .filter((r) => Number(r.role_id) === roleId)
        .map((r) => String(r.name)),
    );
    const ruleBlueprint = buildDefaultRuleBlueprint(baseRole);
    const ruleTable = this.all('ir.rule');
    for (const rp of ruleBlueprint) {
      if (existingRules.has(rp.name)) continue;
      const mid = modelIdByName.get(rp.model_name);
      ruleTable.push({
        id: this.nextId('ir.rule'),
        name: rp.name,
        role_id: roleId,
        model_id: mid,
        model_name: rp.model_name,
        scope_preset: rp.scope_preset,
        perm_read: rp.perm_read,
        perm_write: rp.perm_write,
        perm_create: rp.perm_create,
        perm_unlink: rp.perm_unlink,
        global: rp.global,
        active: true,
        create_date: new Date().toISOString(),
        write_date: new Date().toISOString(),
      });
    }

    this.recomputeRoleCounts(roleId);
    this.save();
  }

  ensureSecurityBootstrap(): void {
    this.syncSystemModelsCatalog();
    ensureDefaultSequences(this);
    const roles = this.all('res.users.role');
    const roleIds = new Set(roles.map((r) => r.id));
    this.state.tables['ir.model.access'] = this.all('ir.model.access').filter((l) => roleIds.has(Number(l.role_id)));
    this.state.tables['ir.rule'] = this.all('ir.rule').filter((r) => roleIds.has(Number(r.role_id)));
    for (const r of roles) {
      if (!r.base_role) {
        const code = String(r.code || '').toUpperCase();
        const name = String(r.name || '').toLowerCase();
        if (code.includes('ADMIN') || name.includes('admin')) r.base_role = 'admin';
        else if (code.includes('FACULTY') || name.includes('faculty') || name.includes('teacher')) r.base_role = 'faculty';
        else r.base_role = 'backoffice';
      }
      const hasAccess = this.all('ir.model.access').some((l) => Number(l.role_id) === r.id);
      if (!hasAccess) {
        this.populateRolePermissions(r.id, (r.base_role || 'faculty') as Role, false);
      } else {
        this.recomputeRoleCounts(r.id);
      }
    }
    const users = this.all('res.users');
    for (const u of users) {
      if (!u.role_id && u.role) {
        const matched = roles.find((r) => r.base_role === u.role);
        if (matched) u.role_id = matched.id;
      }
      if (u.is_demo && !u.password_hash) {
        u.password_hash = hashPassword('OpenEdu@2026');
      }
      u.password_set = Boolean(u.password_hash);
    }
    this.save();
  }

  private recomputeInvoiceTotals(moveId: number): void {
    const inv = this.byId('account.move', moveId);
    if (!inv || inv.move_type === 'entry') return;
    const productLines = this.all('account.move.line').filter(
      (l) => Number(l.move_id) === moveId && (!l.display_type || l.display_type === 'product'),
    );
    if (productLines.length === 0) return;
    const prevTotal = Number(inv.amount_total ?? 0);
    const prevResidual = Number(inv.amount_residual ?? prevTotal);
    const alreadyPaid = Math.max(0, prevTotal - prevResidual);
    const bd = computeInvoiceTaxBreakdown(this, inv);
    inv.amount_untaxed = bd.amountUntaxed;
    inv.amount_tax = bd.amountTax;
    inv.amount_total = bd.amountTotal;
    inv.amount_residual = Math.max(0, bd.amountTotal - alreadyPaid);
  }

  private recomputeCourseTotals(courseId: number): void {
    const crs = this.byId('op.course', courseId);
    if (!crs) return;
    const lessons = this.all('op.course.module').filter(
      (m) => Number(m.course_id) === courseId && m.is_published !== false && m.active !== false && !m.is_module,
    );
    crs.total_modules = lessons.length;
    crs.total_time = Math.round(lessons.reduce((sum, m) => sum + Number(m.completion_time ?? 0), 0) * 100) / 100;
  }

  private recomputeEnrollmentProgress(enrollmentId: number): void {
    const enr = this.byId('op.course.enrollment', enrollmentId);
    if (!enr) return;
    const lines = this.all('op.course.enrollment.line').filter((l) => Number(l.enrollment_id) === enrollmentId);
    const publishedIds = new Set(
      this.all('op.course.module')
        .filter((m) => Number(m.course_id) === Number(enr.course_id) && m.is_published !== false && m.active !== false && !m.is_module)
        .map((m) => Number(m.id)),
    );
    if (publishedIds.size === 0) {
      enr.progress = 0;
      return;
    }
    const done = lines.filter((l) => Boolean(l.is_completed) && publishedIds.has(Number(l.module_id))).length;
    const pct = Math.min(100, Math.round((done / publishedIds.size) * 100));
    enr.progress = pct;
    if (pct === 100) {
      enr.state = 'done';
      enr.completion_date = new Date().toISOString();
    } else if (enr.state === 'done') {
      enr.state = 'in_progress';
      enr.completion_date = null;
    } else if (done > 0 && enr.state === 'draft') {
      enr.state = 'in_progress';
    }
  }

  /** Resolve a letter/rubric/points grade purely from the configured op.grade.scale table (zero hardcoding). */
  resolveGradeForScore(score: number, courseId?: number): string {
    const course = courseId ? this.byId('op.course', Number(courseId)) : undefined;
    const scaleId = Number(course?.grade_scale_id || 0) ||
      Number(this.all('op.grade.scale').find((s) => s.state === 'active' && s.active !== false)?.id || 0);
    if (!scaleId) return '';
    const bands = this.all('op.grade.scale.line')
      .filter((l) => Number(l.scale_id) === scaleId)
      .sort((a, b) => Number(b.min_pct ?? 0) - Number(a.min_pct ?? 0));
    const hit = bands.find((b) => score >= Number(b.min_pct ?? 0) && score <= Number(b.max_pct ?? 100));
    if (hit) return String(hit.name ?? '');
    const lowerHit = bands.find((b) => score >= Number(b.min_pct ?? 0));
    return String((lowerHit ?? bands[bands.length - 1])?.name ?? '');
  }

  /** Guarantee mutually exclusive status flags on op.attendance.line (Present | Late | Excused | Absent). */
  enforceExclusiveAttendanceStatus(rec: Rec, vals: Record<string, unknown>): void {
    const setOnly = (winner: 'present' | 'late' | 'excused' | 'absent') => {
      rec.present = winner === 'present';
      rec.late = winner === 'late';
      rec.excused = winner === 'excused';
      rec.absent = winner === 'absent';
    };
    if (vals.absent === true) { setOnly('absent'); return; }
    if (vals.excused === true) { setOnly('excused'); return; }
    if (vals.late === true) { setOnly('late'); return; }
    if (vals.present === true) { setOnly('present'); return; }
    // Ensure at most one flag remains true if multiple were passed or existed
    if (rec.absent) setOnly('absent');
    else if (rec.excused) setOnly('excused');
    else if (rec.late) setOnly('late');
    else if (rec.present) setOnly('present');
  }

  /** Auto-populate active stream/house/course students onto an attendance sheet and mark approved leaves as Excused. */
  populateAttendanceSheetRoster(sheetId: number, authorId = 1): number {
    const sheet = this.byId('op.attendance.sheet', sheetId);
    if (!sheet) return 0;
    const reg = sheet.register_id ? this.byId('op.attendance.register', Number(sheet.register_id)) : undefined;
    const houseId = Number(sheet.house_id || reg?.house_id || 0);
    const batchId = Number(sheet.batch_id || reg?.batch_id || 0);
    const courseId = Number(sheet.course_id || reg?.course_id || 0);
    if (!houseId && !batchId && !courseId) return 0;

    const students = this.all('op.student').filter((s) => {
      if (s.alumni_boolean) return false;
      if (houseId) return Number(s.house_id) === houseId;
      if (batchId) return Number(s.batch_id) === batchId;
      return Number(s.course_id) === courseId;
    });
    if (students.length === 0) return 0;

    const existingStudentIds = new Set(
      this.all('op.attendance.line')
        .filter((l) => Number(l.attendance_id) === sheetId)
        .map((l) => Number(l.student_id)),
    );
    const attDate = String(sheet.attendance_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const approvedLeaves = this.all('student.leave.request').filter((lv) => {
      if (lv.state !== 'approve') return false;
      const s = String(lv.start_date || '').slice(0, 10);
      const e = String(lv.end_date || lv.start_date || '').slice(0, 10);
      return Boolean(s) && attDate >= s && attDate <= e;
    });
    const excusedStudentIds = new Set(approvedLeaves.map((lv) => Number(lv.student_id)));

    let added = 0;
    for (const stu of students) {
      if (existingStudentIds.has(stu.id)) continue;
      const isExcused = excusedStudentIds.has(stu.id);
      this.create('op.attendance.line', {
        attendance_id: sheetId,
        student_id: stu.id,
        course_id: sheet.course_id || stu.course_id,
        batch_id: sheet.batch_id || stu.batch_id,
        attendance_date: attDate,
        present: !isExcused,
        excused: isExcused,
        absent: false,
        late: false,
        remark: isExcused ? 'Approved Leave / Exeat' : '',
        state: sheet.state || 'draft',
        company_id: sheet.company_id || stu.company_id,
      }, authorId, false);
      added++;
    }
    return added;
  }

  /** Keep `op.library.card` synced with `op.student.library_card_id` / `op.faculty.library_card_id` & default card type. */
  private syncLibraryCardLink(card: Rec): void {
    const holderType = String(card.type || (card.faculty_id ? 'faculty' : 'student'));
    card.type = holderType;
    if (!card.library_card_type_id) {
      const types = this.all('op.library.card.type');
      const matched = types.find((t) => String(t.name || '').toLowerCase().includes(holderType)) ?? types[0];
      if (matched) {
        card.library_card_type_id = matched.id;
        if (!card.card_type) card.card_type = matched.name;
      }
    }
    if (card.student_id) {
      const stu = this.byId('op.student', Number(card.student_id));
      if (stu) {
        if (!card.partner_id && stu.partner_id) card.partner_id = stu.partner_id;
        if (card.active !== false) stu.library_card_id = card.id;
        else if (Number(stu.library_card_id) === card.id) stu.library_card_id = null;
      }
    }
    if (card.faculty_id) {
      const fac = this.byId('op.faculty', Number(card.faculty_id));
      if (fac) {
        if (card.active !== false) fac.library_card_id = card.id;
        else if (Number(fac.library_card_id) === card.id) fac.library_card_id = null;
      }
    }
  }

  /** Recompute physical copy count on `op.media.total_units`. */
  private recomputeMediaUnits(mediaId: number): void {
    const media = this.byId('op.media', mediaId);
    if (!media) return;
    media.total_units = this.all('op.media.unit').filter((u) => Number(u.media_id) === mediaId && u.active !== false).length;
  }

  /** Maintain automatic bi-directional sync between `op.student.parent_ids` and `op.parent.student_ids`. */
  private syncStudentParentLinks(sourceModel: 'op.student' | 'op.parent', rec: Rec): void {
    if (sourceModel === 'op.student') {
      const targetParentIds = new Set<number>(Array.isArray(rec.parent_ids) ? rec.parent_ids.map(Number).filter(Boolean) : []);
      for (const par of this.all('op.parent')) {
        const curStudents = Array.isArray(par.student_ids) ? par.student_ids.map(Number).filter(Boolean) : [];
        const hasStu = curStudents.includes(rec.id);
        if (targetParentIds.has(par.id) && !hasStu) {
          par.student_ids = [...curStudents, rec.id];
        } else if (!targetParentIds.has(par.id) && hasStu && Array.isArray(rec.parent_ids)) {
          par.student_ids = curStudents.filter((sid) => sid !== rec.id);
        }
      }
    } else if (sourceModel === 'op.parent') {
      const targetStudentIds = new Set<number>(Array.isArray(rec.student_ids) ? rec.student_ids.map(Number).filter(Boolean) : []);
      for (const stu of this.all('op.student')) {
        const curParents = Array.isArray(stu.parent_ids) ? stu.parent_ids.map(Number).filter(Boolean) : [];
        const hasPar = curParents.includes(rec.id);
        if (targetStudentIds.has(stu.id) && !hasPar) {
          stu.parent_ids = [...curParents, rec.id];
        } else if (!targetStudentIds.has(stu.id) && hasPar && Array.isArray(rec.student_ids)) {
          stu.parent_ids = curParents.filter((pid) => pid !== rec.id);
        }
      }
    }
  }

  /** Validated & sanitized create for all user-facing RPC / REST / Public endpoints. */
  validatedCreate(model: string, vals: Record<string, unknown>, authorId = 1, logChatter = true): { record: Rec; warnings: string[] } {
    const def = MODEL_MAP[model];
    const { cleaned, fieldErrors } = sanitizeRecordValues(model, vals, undefined, { strictFormat: true });
    if (Object.keys(fieldErrors).length > 0) {
      throw new ValidationError(fieldErrors);
    }
    // Build preview of merged defaults + cleaned values for relational/campus/required validation
    const preview: Record<string, any> = {};
    if (def) {
      for (const f of Object.values(def.fields)) {
        if (cleaned[f.name] !== undefined) continue;
        if (f.default === 'now') preview[f.name] = new Date().toISOString().slice(0, 16).replace('T', ' ');
        else if (f.default === 'today') preview[f.name] = new Date().toISOString().slice(0, 10);
        else if (f.default === 'true') preview[f.name] = true;
        else if (f.default === 'false') preview[f.name] = false;
        else if (f.default === 'company') preview[f.name] = this.all('res.company')[0]?.id ?? 1;
        else if (f.default !== undefined) preview[f.name] = f.default;
      }
    }
    Object.assign(preview, cleaned);
    // Ergonomic auto-derivation before required checks (e.g. student_id -> partner_id/company_id on account.move)
    if (model === 'account.move') {
      if (preview.student_id) {
        const stu = this.byId('op.student', Number(preview.student_id));
        if (stu?.partner_id && !preview.partner_id) { preview.partner_id = stu.partner_id; cleaned.partner_id = stu.partner_id; }
        if (stu?.company_id && !cleaned.company_id) { preview.company_id = stu.company_id; cleaned.company_id = stu.company_id; }
      }
      if (!preview.invoice_date_due && preview.invoice_date) {
        preview.invoice_date_due = preview.invoice_date;
        cleaned.invoice_date_due = preview.invoice_date;
      }
    }
    if (model === 'student.leave.request') {
      if (!preview.leave_type) {
        const defType = this.all('student.leave.type')[0];
        if (defType) { preview.leave_type = defType.id; cleaned.leave_type = defType.id; }
      }
      if (!cleaned.start_date && cleaned.from_date) { preview.start_date = cleaned.from_date; cleaned.start_date = cleaned.from_date; }
      if (!cleaned.end_date && cleaned.to_date) { preview.end_date = cleaned.to_date; cleaned.end_date = cleaned.to_date; }
    }
    // Validate custom sequence format regex if manual value was provided (without incrementing counters)
    const seqErrors = validateManualSequenceFormats(this, model, preview);
    if (Object.keys(seqErrors).length > 0) {
      throw new ValidationError(seqErrors);
    }
    const { warnings } = validateRecordIntegrity(this, model, preview, cleaned, 'create');
    const record = this.create(model, cleaned, authorId, logChatter);
    const settings = this.getSettings();

    // Direct Student Registration onboarding (when created directly in SIS without Admissions)
    if (model === 'op.student') {
      const patch: Record<string, unknown> = {};
      const fullName = [record.first_name, record.middle_name, record.last_name].filter(Boolean).join(' ') || record.name || `Student #${record.id}`;
      if (!record.partner_id) {
        const partner = this.create('res.partner', {
          name: fullName,
          email: record.email || undefined,
          phone: record.phone || undefined,
          is_student: true,
          street: record.street || undefined,
          city: record.city || undefined,
          company_id: record.company_id,
        }, authorId, false);
        patch.partner_id = partner.id;
      }
      if (record.course_id) {
        const hasCourse = this.all('op.student.course').some((sc) => Number(sc.student_id) === record.id && sc.state === 'running');
        if (!hasCourse) {
          this.create('op.student.course', {
            student_id: record.id,
            course_id: record.course_id,
            batch_id: record.batch_id || undefined,
            state: 'running',
            company_id: record.company_id,
          }, authorId, false);
        }
      }
      if (settings.auto_issue_library_card !== false && !record.library_card_id) {
        const types = this.all('op.library.card.type');
        const stuCardType = types.find((t) => String(t.name || '').toLowerCase().includes('student')) ?? types[0];
        const card = this.create('op.library.card', {
          type: 'student',
          student_id: record.id,
          partner_id: patch.partner_id || record.partner_id,
          library_card_type_id: stuCardType?.id,
          card_type: stuCardType?.name || 'Standard Student',
          company_id: record.company_id,
        }, authorId, false);
        patch.library_card_id = card.id;
      }
      if (Object.keys(patch).length > 0) {
        const updated = this.write('op.student', record.id, patch, authorId, false);
        return { record: updated, warnings };
      }
    }

    // Direct Faculty Registration onboarding: auto-issue Faculty Library Card when enabled
    if (model === 'op.faculty' && settings.auto_issue_library_card !== false && !record.library_card_id) {
      const types = this.all('op.library.card.type');
      const facCardType = types.find((t) => String(t.name || '').toLowerCase().includes('faculty') || String(t.name || '').toLowerCase().includes('staff')) ?? types[0];
      const card = this.create('op.library.card', {
        type: 'faculty',
        faculty_id: record.id,
        library_card_type_id: facCardType?.id,
        card_type: facCardType?.name || 'Faculty Card',
        company_id: record.company_id,
      }, authorId, false);
      const updated = this.write('op.faculty', record.id, { library_card_id: card.id }, authorId, false);
      return { record: updated, warnings };
    }

    return { record, warnings };
  }

  /** Validated & sanitized write for all user-facing RPC / REST endpoints. */
  validatedWrite(model: string, id: number, vals: Record<string, unknown>, authorId = 1, logChatter = true): { record: Rec; warnings: string[] } {
    const existing = this.byId(model, id);
    if (!existing) throw new Error(`${model}#${id} not found`);
    const { cleaned, fieldErrors } = sanitizeRecordValues(model, vals, existing, { strictFormat: true });
    if (Object.keys(fieldErrors).length > 0) {
      throw new ValidationError(fieldErrors);
    }
    const merged = { ...existing, ...cleaned, id };
    const { warnings } = validateRecordIntegrity(this, model, merged, cleaned, 'write', existing);
    const record = this.write(model, id, cleaned, authorId, logChatter);
    if (model === 'op.attendance.line' && record.attendance_id) {
      const shId = Number(record.attendance_id);
      const sh = this.byId('op.attendance.sheet', shId);
      if (sh) {
        const lines = this.all('op.attendance.line').filter((l) => Number(l.attendance_id) === shId);
        const totalPresent = lines.filter((l) => Boolean(l.present)).length;
        const totalAbsent = lines.filter((l) => Boolean(l.absent)).length;
        const excusedCount = lines.filter((l) => Boolean(l.excused)).length;
        const lateCount = lines.filter((l) => Boolean(l.late)).length;
        const total = lines.length;
        const pct = total > 0 ? Math.round(((totalPresent + lateCount) / total) * 100) : 100;
        this.write('op.attendance.sheet', shId, {
          total_present: totalPresent,
          total_absent: totalAbsent,
          excused_count: excusedCount,
          late_count: lateCount,
          attendance_percentage: pct,
        }, authorId, false);
      }
    }
    return { record, warnings };
  }

  /** Referential-integrity & locked-state guarded unlink for user-facing RPC / REST endpoints. */
  validatedUnlink(model: string, id: number): boolean {
    const rec = this.byId(model, id);
    if (!rec) return false;
    validateRecordUnlink(this, model, rec);
    return this.unlink(model, id);
  }

  write(model: string, id: number, vals: Record<string, unknown>, authorId = 1, logChatter = true): Rec {
    const rec = this.byId(model, id);
    if (!rec) throw new Error(`${model}#${id} not found`);
    const def = MODEL_MAP[model];
    const { cleaned } = sanitizeRecordValues(model, vals, rec, { strictFormat: false });
    const vaulted = extractAndVaultSecrets(model, id, cleaned);
    const diffs: string[] = [];
    for (const [k, v] of Object.entries(vaulted)) {
      if (k === 'id' || k === 'display_name' || k === '_smart_counts' || k.endsWith('__label') || k.endsWith('__labels')) continue;
      if (MODEL_SECRET_FIELDS[model]?.includes(k)) {
        rec[k] = v;
        diffs.push(`${def?.fields[k]?.string ?? k}: updated in encrypted vault`);
        continue;
      }
      if (model === 'res.users' && k === 'initial_password') {
        if (typeof v === 'string' && v.trim() !== '') {
          rec.password_hash = hashPassword(v.trim());
          rec.password_set = true;
          diffs.push('Password: updated securely');
        }
        continue;
      }
      if (def?.fields[k]?.type === 'one2many') continue;
      if (rec[k] !== v) {
        const label = def?.fields[k]?.string ?? k;
        diffs.push(`${label}: ${rec[k] ?? '—'} → ${v ?? '—'}`);
        rec[k] = v;
      }
    }
    if (model === 'account.move.line') {
      rec.price_subtotal = Number(rec.quantity ?? 1) * Number(rec.price_unit ?? 0);
      if (rec.move_id) this.recomputeInvoiceTotals(Number(rec.move_id));
    }
    if ((model === 'ir.model.access' || model === 'ir.rule') && rec.model_id) {
      const mRec = this.byId('ir.model', Number(rec.model_id));
      if (mRec) {
        rec.model_name = mRec.model;
        if (model === 'ir.model.access') rec.module_group = mRec.app_category || classifyModelGroup(String(mRec.model));
      }
    }
    if ((model === 'ir.model.access' || model === 'ir.rule') && rec.role_id) {
      this.recomputeRoleCounts(Number(rec.role_id));
    }
    if (model === 'res.users' && vals.role_id !== undefined && rec.role_id) {
      const roleRec = this.byId('res.users.role', Number(rec.role_id));
      if (roleRec?.base_role) rec.role = roleRec.base_role;
    }
    if (model === 'op.course.enrollment.line' && rec.enrollment_id) {
      this.recomputeEnrollmentProgress(Number(rec.enrollment_id));
    }
    if (model === 'op.course.module' && rec.course_id) {
      this.recomputeCourseTotals(Number(rec.course_id));
    }
    if (model === 'op.attendance.line') {
      this.enforceExclusiveAttendanceStatus(rec, vals);
    }
    if (model === 'op.exam.attendees' && rec.marks !== undefined) {
      const exam = rec.exam_id ? this.byId('op.exam', Number(rec.exam_id)) : undefined;
      const sess = exam?.session_id ? this.byId('op.exam.session', Number(exam.session_id)) : undefined;
      const stu = rec.student_id ? this.byId('op.student', Number(rec.student_id)) : undefined;
      rec.grade = this.resolveGradeForScore(Number(rec.marks), Number(exam?.course_id || sess?.course_id || stu?.course_id || 0) || undefined);
    }
    if (model === 'ir.sequence') {
      rec.preview = computeSequencePreview(rec, this);
    }
    if ((model === 'op.student' && 'parent_ids' in vals) || (model === 'op.parent' && 'student_ids' in vals)) {
      this.syncStudentParentLinks(model, rec);
    }
    if (model === 'op.library.card') {
      this.syncLibraryCardLink(rec);
    }
    if (model === 'op.media.unit' && rec.media_id) {
      this.recomputeMediaUnits(Number(rec.media_id));
    }
    if (logChatter && diffs.length > 0 && model !== 'ir.cron' && model !== 'queue.job') {
      this.logMessage(model, id, diffs.join(' | '), authorId, 'tracking');
    }
    rec.write_uid = authorId;
    rec.write_date = new Date().toISOString();
    this.save();
    return this.hydrate(model, rec);
  }

  unlink(model: string, id: number): boolean {
    const list = this.all(model);
    const idx = list.findIndex((r) => r.id === Number(id));
    if (idx === -1) return false;
    const removed = list[idx];
    list.splice(idx, 1);
    if (model === 'account.move.line' && removed?.move_id) {
      this.recomputeInvoiceTotals(Number(removed.move_id));
    }
    if (model === 'op.course.module' && removed?.course_id) {
      this.recomputeCourseTotals(Number(removed.course_id));
    }
    if ((model === 'ir.model.access' || model === 'ir.rule') && removed?.role_id) {
      this.recomputeRoleCounts(Number(removed.role_id));
    }
    if (model === 'res.users.role') {
      this.state.tables['ir.model.access'] = this.all('ir.model.access').filter((l) => Number(l.role_id) !== Number(id));
      this.state.tables['ir.rule'] = this.all('ir.rule').filter((r) => Number(r.role_id) !== Number(id));
    }
    if (model === 'op.student') {
      for (const par of this.all('op.parent')) {
        if (Array.isArray(par.student_ids)) par.student_ids = par.student_ids.filter((sid: any) => Number(sid) !== Number(id));
      }
    }
    if (model === 'op.parent') {
      for (const stu of this.all('op.student')) {
        if (Array.isArray(stu.parent_ids)) stu.parent_ids = stu.parent_ids.filter((pid: any) => Number(pid) !== Number(id));
      }
    }
    if (model === 'op.library.card') {
      if (removed?.student_id) {
        const stu = this.byId('op.student', Number(removed.student_id));
        if (stu && Number(stu.library_card_id) === Number(id)) stu.library_card_id = null;
      }
      if (removed?.faculty_id) {
        const fac = this.byId('op.faculty', Number(removed.faculty_id));
        if (fac && Number(fac.library_card_id) === Number(id)) fac.library_card_id = null;
      }
    }
    if (model === 'op.media.unit' && removed?.media_id) {
      this.recomputeMediaUnits(Number(removed.media_id));
    }
    this.save();
    return true;
  }

  copy(model: string, id: number, authorId = 1): Rec {
    const orig = this.byId(model, id);
    if (!orig) throw new Error(`${model}#${id} not found to duplicate`);
    const clone: Record<string, unknown> = { ...orig };
    delete clone.id;
    delete clone.create_date;
    delete clone.write_date;
    delete clone._smart_counts;
    if (typeof clone.name === 'string') clone.name = `${clone.name} (copy)`;
    if (typeof clone.first_name === 'string') clone.first_name = `${clone.first_name} (copy)`;
    if (clone.state && clone.state !== 'draft') clone.state = 'draft';
    if (model === 'op.admission') delete clone.application_number;
    if (model === 'op.student') delete clone.gr_no;
    if (model === 'account.move') delete clone.name;
    if (model === 'sale.order') delete clone.name;
    if (model === 'purchase.order') delete clone.name;
    return this.create(model, clone, authorId);
  }

  logMessage(res_model: string, res_id: number, body: string, author_id = 1, message_type = 'comment'): Rec {
    const id = this.nextId('mail.message');
    const msg: Rec = {
      id,
      res_model,
      res_id,
      body,
      author_id,
      message_type,
      date: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };
    this.all('mail.message').unshift(msg);
    return msg;
  }
}

export const store = new Store();
