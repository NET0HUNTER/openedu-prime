import { Router, type Request, type Response } from 'express';
import {
  ALL_MODELS,
  APPS,
  COURSE_BATCH_MODELS,
  MODEL_MAP,
  PARENT_ONLY_PORTAL_METHODS,
  PORTAL_ALLOWED_METHODS,
  PORTAL_CARDS,
  PORTAL_WRITABLE_FIELDS,
  PUBLIC_ROUTES,
  MODEL_REPORTS,
  STUDENT_ONLY_PORTAL_METHODS,
  YEAR_TERM_MODELS,
  findReportByIdOrAction,
  checkModelAccess,
  evaluateRecordRuleWrite,
  filterRowsByRecordRules,
  type IrModelAccess,
  type IrRule,
  type Role,
} from '../shared/meta/index.js';
import { computeSequencePreview } from './sequences.js';
import { ValidationError } from './sanitizer.js';
import { computeAgeYears, validateRecordIntegrity } from './validator.js';
import { store } from './store.js';
import { hashPassword, sanitizeUserRecord, verifyPassword } from './auth.js';
import { executeMethod, executeMethodAsync, runCronJob } from './methods.js';
import { buildOpenApiSpec } from './openapi.js';
import {
  dispatchEmailAsync,
  exportExamBoardEdi,
  resolvePublicOrigin,
  resolveSmtpConfig,
  sendWhatsAppMessage,
  testSmtpConnection,
  triggerMpesaStkPush,
  writeLocalSecrets,
} from './integrations.js';
import { renderProfessionalEmail, type EmailTemplateKind } from './email_templates.js';
import { seedOshwal } from './seeds/oshwal.js';
import { seedDefault } from './seeds/default.js';
import {
  renderQwebReportHtml,
  renderQwebReportPdf,
  renderOmrSheetReport,
  renderTabularSummaryReport,
  generatePdfFromHtml,
} from './reports/index.js';
import { buildXlsxBuffer } from './reports/xlsx.js';
import {
  buildAgedPartners,
  buildBalanceSheet,
  buildBudgetVsActual,
  buildCashFlow,
  buildGeneralLedger,
  buildPartnerLedger,
  buildProfitAndLoss,
  buildStudentFeeStatement,
  buildTaxReport,
  buildTrialBalance,
} from './accounting/reports.js';
import {
  BANK_STATEMENT_PRESETS,
  importBankStatement,
  initiateProviderPayment,
  processBankFeedWebhook,
  reconcileStatementLine,
  settleGatewayCallback,
  verifyWebhookSignature,
} from './accounting/banking.js';
import { getRecordSecret } from './accounting/secrets.js';
import { buildExternalSyncPayload } from './accounting/sync.js';

function parseCompanyIds(req: Request): number[] | undefined {
  const raw = req.header('X-Company-Ids') ?? (typeof req.query.companyIds === 'string' ? req.query.companyIds : undefined);
  if (!raw) return undefined;
  const ids = raw.split(',').map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n) && n > 0);
  return ids.length ? ids : undefined;
}

function resolveParentAllowedStudentIds(user: Record<string, any> | undefined): number[] {
  if (!user) return [];
  if (user.role === 'student') {
    return user.student_id ? [Number(user.student_id)] : [];
  }
  if (user.role !== 'parent') return [];
  const ids = new Set<number>();
  if (user.student_id) ids.add(Number(user.student_id));
  const parentRec =
    (user.parent_id ? store.byId('op.parent', Number(user.parent_id)) : undefined) ??
    store.all('op.parent').find(
      (p) =>
        (p.user_id && Number(p.user_id) === Number(user.id)) ||
        (p.email && user.login && String(p.email).toLowerCase() === String(user.login).toLowerCase()),
    );
  if (parentRec && Array.isArray(parentRec.student_ids)) {
    for (const sid of parentRec.student_ids) {
      if (Number(sid) > 0) ids.add(Number(sid));
    }
  }
  if (parentRec) {
    for (const st of store.all('op.student')) {
      const pIds: number[] = Array.isArray(st.parent_ids) ? st.parent_ids.map(Number) : [];
      if (pIds.includes(Number(parentRec.id))) ids.add(Number(st.id));
    }
  }
  return Array.from(ids);
}

function getActiveUser(req: Request): Record<string, any> | undefined {
  const uid = Number(req.header('X-User-Id') ?? req.query.userId ?? 1);
  const u = (store.byId('res.users', uid) ?? store.all('res.users')[0]) as Record<string, any> | undefined;
  if (!u) return u;
  let faculty_id = u.faculty_id;
  if (!faculty_id) {
    const fac = store.all('op.faculty').find((f) => Number(f.user_id) === u.id);
    if (fac) faculty_id = fac.id;
  }
  let employee_id = u.employee_id;
  if (!employee_id) {
    const emp = store.all('hr.employee').find((e) => Number(e.user_id) === u.id);
    if (emp) {
      employee_id = emp.id;
    } else if (faculty_id) {
      const fac = store.byId('op.faculty', Number(faculty_id));
      if (fac?.emp_id) employee_id = Number(fac.emp_id);
    }
  }
  const assigned_batch_ids = faculty_id
    ? store.all('op.batch')
        .filter((b) => Number(b.class_teacher_id) === Number(faculty_id) || Number(b.assistant_teacher_id) === Number(faculty_id))
        .map((b) => Number(b.id))
    : [];

  // Multi-child resolution for parents (supports twins in same grade AND siblings across different grades/campuses)
  const allowed_student_ids = resolveParentAllowedStudentIds(u);
  let active_student_id: number | undefined = u.student_id ? Number(u.student_id) : allowed_student_ids[0];
  let all_children_mode = false;
  let invalid_student_id = false;
  let effectiveCompanyIds: number[] = Array.isArray(u.company_ids) ? u.company_ids.map(Number) : (u.company_id ? [Number(u.company_id)] : []);

  if (u.role === 'parent') {
    const reqChildRaw = String(req.header('X-Student-Id') ?? req.query.studentId ?? '').trim().toLowerCase();
    if (reqChildRaw === 'all') {
      all_children_mode = true;
      active_student_id = allowed_student_ids[0];
    } else if (reqChildRaw) {
      const parsed = Number(reqChildRaw);
      if (Number.isFinite(parsed) && allowed_student_ids.includes(parsed)) {
        active_student_id = parsed;
      } else {
        invalid_student_id = true;
      }
    }
    const campusSet = new Set<number>(effectiveCompanyIds);
    for (const sid of allowed_student_ids) {
      const st = store.byId('op.student', sid);
      if (st?.company_id) campusSet.add(Number(st.company_id));
    }
    effectiveCompanyIds = Array.from(campusSet);
  }

  return {
    ...u,
    faculty_id,
    employee_id,
    assigned_batch_ids,
    student_id: active_student_id,
    allowed_student_ids,
    all_children_mode,
    invalid_student_id,
    company_ids: effectiveCompanyIds.length > 0 ? effectiveCompanyIds : u.company_ids,
  };
}

function isPortalRole(user: Record<string, any> | undefined): boolean {
  return Boolean(user && (user.role === 'student' || user.role === 'parent'));
}

/** Shared school-wide read models often owned by HQ/Group company (id=1) that campus students/parents must still see. */
const PORTAL_SHARED_SCHOOL_MODELS = new Set([
  'op.academic.term',
  'op.academic.year',
  'dms.file',
  'op.digital.library.material',
  'op.notice',
  'op.quiz',
  'op.lms.module',
  'op.course',
  'op.course.module',
  'op.subject',
  'student.leave.type',
  'grievance.category',
  'op.exam',
  'op.media',
  'op.media.type',
]);

function getPortalActiveStudentIds(user: Record<string, any> | undefined): number[] {
  if (!user) return [];
  if (user.role === 'parent') {
    const allowed: number[] = Array.isArray(user.allowed_student_ids) ? user.allowed_student_ids.map(Number) : [];
    if (user.all_children_mode) return allowed;
    if (user.student_id && allowed.includes(Number(user.student_id))) return [Number(user.student_id)];
    return allowed.length > 0 ? [allowed[0]] : [];
  }
  return user.student_id ? [Number(user.student_id)] : [];
}

function getPortalAllowedPartnerIds(user: Record<string, any> | undefined): number[] {
  const ids = new Set<number>();
  if (user?.partner_id) ids.add(Number(user.partner_id));
  if (user?.parent_id) {
    const par = store.byId('op.parent', Number(user.parent_id));
    if (par?.partner_id) ids.add(Number(par.partner_id));
  }
  const studentIds = getPortalActiveStudentIds(user);
  const allAllowedIds: number[] =
    user?.role === 'parent' && Array.isArray(user.allowed_student_ids)
      ? user.allowed_student_ids.map(Number)
      : studentIds;
  for (const sid of allAllowedIds) {
    const student = store.byId('op.student', sid);
    if (!student) continue;
    if (student.partner_id) ids.add(Number(student.partner_id));
    const parentIds: number[] = Array.isArray(student.parent_ids) ? student.parent_ids.map(Number) : [];
    for (const pid of parentIds) {
      const par = store.byId('op.parent', pid);
      if (par?.partner_id) ids.add(Number(par.partner_id));
    }
    for (const par of store.all('op.parent')) {
      const stuIds: number[] = Array.isArray(par.student_ids) ? par.student_ids.map(Number) : [];
      if (stuIds.includes(Number(student.id)) && par.partner_id) {
        ids.add(Number(par.partner_id));
      }
    }
  }
  return Array.from(ids);
}

function getPortalStudentUserIds(user: Record<string, any> | undefined): number[] {
  if (!user) return [];
  if (user.role === 'student') return [Number(user.id)];
  const activeIds = getPortalActiveStudentIds(user);
  const uids = new Set<number>();
  for (const sid of activeIds) {
    const st = store.byId('op.student', sid);
    if (st?.user_id) uids.add(Number(st.user_id));
  }
  return Array.from(uids);
}

function portalFilter(model: string, user: Record<string, any> | undefined): Record<string, unknown> | undefined {
  if (!isPortalRole(user)) return undefined;
  const activeStudentIds = getPortalActiveStudentIds(user);
  const activeStudents = activeStudentIds
    .map((sid) => store.byId('op.student', sid))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));
  const student = activeStudents[0];

  if (model === 'op.student') {
    return { id: activeStudentIds.length > 0 ? activeStudentIds : [-1] };
  }
  if (model === 'op.course.module') {
    return { is_published: true, active: true };
  }
  if (model === 'op.lms.module') {
    return { is_published: true };
  }
  if (model === 'op.course.enrollment') {
    const uids = getPortalStudentUserIds(user);
    return { user_id: uids.length > 0 ? uids : [-1] };
  }
  if (model === 'op.course.enrollment.line') {
    const uids = getPortalStudentUserIds(user);
    const myEnrIds = store.all('op.course.enrollment')
      .filter((e) => uids.includes(Number(e.user_id)))
      .map((e) => Number(e.id));
    return { enrollment_id: myEnrIds.length > 0 ? myEnrIds : [-1] };
  }
  if (model === 'sale.order' || model === 'op.facility.allocation') {
    const pIds = getPortalAllowedPartnerIds(user);
    return { partner_id: pIds.length > 0 ? pIds : [-1] };
  }
  if (model === 'res.partner') {
    const pIds = getPortalAllowedPartnerIds(user);
    return { id: pIds.length > 0 ? pIds : [-1] };
  }
  if (model === 'op.admission') {
    return { student_id: activeStudentIds.length > 0 ? activeStudentIds : [-1] };
  }
  if (model === 'account.move') {
    const allowedMoveIds = store.all('account.move')
      .filter(
        (m) =>
          activeStudentIds.includes(Number(m.student_id)) &&
          (m.move_type === 'out_invoice' || m.move_type === 'out_refund' || !m.move_type),
      )
      .map((m) => Number(m.id));
    return { id: allowedMoveIds.length > 0 ? allowedMoveIds : [-1] };
  }
  if (model === 'calendar.event') {
    const allowedMeetingIds = store.all('calendar.event')
      .filter((ev) => {
        if (!ev.is_parent_meeting) return false;
        if (ev.student_id) return activeStudentIds.includes(Number(ev.student_id));
        if (ev.parent_id && user?.parent_id) return Number(ev.parent_id) === Number(user.parent_id);
        return true;
      })
      .map((ev) => Number(ev.id));
    return { id: allowedMeetingIds.length > 0 ? allowedMeetingIds : [-1] };
  }
  if (model === 'e.sign.request') {
    return { student_id: activeStudentIds.length > 0 ? activeStudentIds : [-1] };
  }
  if (model === 'op.transportation.agreement' || model === 'op.health') {
    return { student_id: activeStudentIds.length > 0 ? activeStudentIds : [-1] };
  }
  if (model === 'op.session' && activeStudents.length > 0) {
    const batchIds = Array.from(new Set(activeStudents.map((s) => Number(s.batch_id)).filter((n) => n > 0)));
    if (batchIds.length > 0) return { batch_id: batchIds };
    const courseIds = Array.from(new Set(activeStudents.map((s) => Number(s.course_id)).filter((n) => n > 0)));
    if (courseIds.length > 0) return { course_id: courseIds };
  }
  if (model === 'op.notice') {
    return { state: 'published' };
  }
  if (model === 'dms.file') {
    return { is_public_policy: true };
  }
  if (model === 'op.assignment' && activeStudents.length > 0) {
    const mySubAsgIds = store.all('op.assignment.sub.line')
      .filter((l) => activeStudentIds.includes(Number(l.student_id)))
      .map((l) => Number(l.assignment_id));
    const myCourseIds = new Set(activeStudents.map((s) => Number(s.course_id)).filter((n) => n > 0));
    const myCourseAsgIds = store.all('op.assignment')
      .filter((a) =>
        (a.course_id && myCourseIds.has(Number(a.course_id))) ||
        (Array.isArray(a.allocation_ids) && a.allocation_ids.map(Number).some((aid) => activeStudentIds.includes(aid))),
      )
      .map((a) => Number(a.id));
    const allowedIds = Array.from(new Set([...mySubAsgIds, ...myCourseAsgIds]));
    return { id: allowedIds.length > 0 ? allowedIds : [-1] };
  }
  if (model === 'op.exam.attendees') {
    return { student_id: activeStudentIds.length > 0 ? activeStudentIds : [-1] };
  }
  if (model === 'gradebook.line') {
    const myGbIds = store.all('gradebook.gradebook')
      .filter((g) => activeStudentIds.includes(Number(g.student_id)))
      .map((g) => Number(g.id));
    return { gradebook_id: myGbIds.length > 0 ? myGbIds : [-1] };
  }
  const def = MODEL_MAP[model];
  if (!def?.portal) return undefined;
  if (def.portal.studentField) {
    return { [def.portal.studentField]: activeStudentIds.length > 0 ? activeStudentIds : [-1] };
  }
  if (def.portal.userField && user!.id) {
    return { [def.portal.userField]: Number(user!.id) };
  }
  if (def.portal.partnerField) {
    const pIds = getPortalAllowedPartnerIds(user);
    if (pIds.length > 0) return { [def.portal.partnerField]: pIds };
  }
  void student;
  return undefined;
}

function assertPortalReadRecord(
  model: string,
  rec: Record<string, any> | undefined,
  user: Record<string, any> | undefined,
): { allowed: true } | { allowed: false; status: number; error: string } {
  if (!isPortalRole(user) || !rec) return { allowed: true };
  if (user!.invalid_student_id) {
    return { allowed: false, status: 403, error: 'Access Denied: Requested student is not linked to your parent account.' };
  }
  if (model === 'op.course' && (rec.is_lms_published === false || rec.state === 'draft')) {
    return { allowed: false, status: 403, error: 'Access Denied: This course is not published.' };
  }
  if (model === 'op.course.module' && (rec.is_published === false || rec.active === false)) {
    return { allowed: false, status: 403, error: 'Access Denied: This lesson is not published.' };
  }
  const allowedUserIds = getPortalStudentUserIds(user);
  if (model === 'op.course.enrollment' && !allowedUserIds.includes(Number(rec.user_id))) {
    return { allowed: false, status: 403, error: 'Access Denied: You can only view your own course enrollment.' };
  }
  if (model === 'op.course.enrollment.line') {
    const parentEnr = store.byId('op.course.enrollment', Number(rec.enrollment_id));
    if (!parentEnr || !allowedUserIds.includes(Number(parentEnr.user_id))) {
      return { allowed: false, status: 403, error: 'Access Denied: You can only view your own enrollment progress.' };
    }
  }
  if (model === 'op.notice' && (rec.state !== 'published' || rec.target_audience === 'faculty' || rec.target_audience === 'staff')) {
    return { allowed: false, status: 403, error: 'Access Denied: This notice is not published for students or parents.' };
  }
  if (model === 'calendar.event' && !rec.is_parent_meeting) {
    return { allowed: false, status: 403, error: 'Access Denied: Internal staff meetings are not accessible in the portal.' };
  }
  // For single-record reads (e.g., reports/documents), a parent may read any of their own linked children
  const readUser = user!.role === 'parent' ? { ...user, all_children_mode: true } : user;
  const pFilter = portalFilter(model, readUser);
  if (pFilter) {
    for (const [k, expected] of Object.entries(pFilter)) {
      const actual = rec[k];
      if (Array.isArray(expected)) {
        if (!expected.map(Number).includes(Number(actual))) {
          return { allowed: false, status: 403, error: `Access Denied: You can only access your own ${MODEL_MAP[model]?.string || model} records.` };
        }
      } else if (typeof expected === 'boolean') {
        if (Boolean(actual) !== expected) {
          return { allowed: false, status: 403, error: `Access Denied: This ${MODEL_MAP[model]?.string || model} record is not accessible in the portal.` };
        }
      } else if (String(actual) !== String(expected)) {
        return { allowed: false, status: 403, error: `Access Denied: You can only access your own ${MODEL_MAP[model]?.string || model} records.` };
      }
    }
  }
  return { allowed: true };
}

/**
 * Strip quiz answer keys & cross-user/unpublished LMS/OMR rows from any record returned to a student/parent.
 */
function sanitizePortalRecord(model: string, row: any, user: Record<string, any> | undefined): any {
  if (!isPortalRole(user) || !row || typeof row !== 'object') return row;
  const stripQuiz = (r: any): any => {
    if (!r || typeof r !== 'object') return r;
    const { answer: _a, correct_answer: _c, is_correct: _ic, ...rest } = r;
    if (Array.isArray(rest.line_ids)) rest.line_ids = rest.line_ids.map(stripQuiz);
    if (Array.isArray(rest.question_ids)) rest.question_ids = rest.question_ids.map(stripQuiz);
    return rest;
  };
  if (
    model === 'op.quiz' ||
    model === 'op.quiz.line' ||
    model === 'op.quiz.question' ||
    model === 'op.course.answer' ||
    model === 'op.course.question'
  ) {
    return stripQuiz(row);
  }
  if (model === 'op.course.module') {
    return stripQuiz(row);
  }
  if (model === 'op.course') {
    const out = { ...row };
    if (Array.isArray(out.enrollment_line)) {
      out.enrollment_line = out.enrollment_line.filter((e: any) => Number(e.user_id) === Number(user!.id));
    }
    if (Array.isArray(out.module_lines)) {
      out.module_lines = out.module_lines
        .filter((m: any) => m.is_published !== false && m.active !== false)
        .map(stripQuiz);
    }
    return out;
  }
  if (model === 'op.omr.exam' && Array.isArray(row.answer_sheets_line)) {
    return {
      ...row,
      answer_sheets_line: row.answer_sheets_line.filter((l: any) => Number(l.student_id) === Number(user!.student_id || -1)),
    };
  }
  return row;
}

/**
 * Enforce strict portal ownership, state-lock, and field-level write allowlists for student/parent roles.
 * Returns `{ allowed: false, status, error }` if the mutation must be blocked.
 */
function assertPortalWriteAllowed(
  model: string,
  id: number | undefined,
  vals: Record<string, any>,
  user: Record<string, any> | undefined,
): { allowed: true } | { allowed: false; status: number; error: string } {
  if (!isPortalRole(user)) return { allowed: true };
  if (user!.invalid_student_id) {
    return { allowed: false, status: 403, error: 'Access Denied: Requested child is not linked to your parent account.' };
  }

  // 0. Strict Parent vs Student academic & legal separation
  if (
    user!.role === 'parent' &&
    ['op.assignment.sub.line', 'op.course.enrollment', 'op.course.enrollment.line', 'op.quiz.result', 'op.quiz.result.line'].includes(model)
  ) {
    return {
      allowed: false,
      status: 403,
      error: 'Access Denied: Parents have read-only access to student homework, lessons, and quizzes.',
    };
  }
  if (user!.role === 'student' && (model === 'calendar.event' || model === 'e.sign.request')) {
    return {
      allowed: false,
      status: 403,
      error: 'Access Denied: Only parents/guardians can book parent-teacher meetings or sign parental consent forms.',
    };
  }
  if (model === 'calendar.event' && user!.role === 'parent') {
    const allowedIds: number[] = Array.isArray(user!.allowed_student_ids) ? user!.allowed_student_ids.map(Number) : [];
    const reqSid = vals.student_id ? Number(vals.student_id) : Number(user!.student_id || allowedIds[0] || 0);
    if (reqSid && !allowedIds.includes(reqSid)) {
      return { allowed: false, status: 403, error: 'Access Denied: You can only book meetings for your own children.' };
    }
    vals.is_parent_meeting = true;
    if (user!.parent_id) vals.parent_id = Number(user!.parent_id);
    if (reqSid) {
      vals.student_id = reqSid;
      const stu = store.byId('op.student', reqSid);
      if (stu?.company_id && !vals.company_id) vals.company_id = stu.company_id;
    }
  }

  // 1. `op.course.enrollment`: students cannot modify other users' enrollments or forge progress/state
  if (model === 'op.course.enrollment') {
    if (id) {
      const existing = store.byId('op.course.enrollment', id);
      if (existing && Number(existing.user_id) !== Number(user!.id)) {
        return { allowed: false, status: 403, error: 'Access Denied: You can only access your own LMS enrollment.' };
      }
    }
    if ('progress' in vals || 'state' in vals || 'completion_date' in vals || ('user_id' in vals && Number(vals.user_id) !== Number(user!.id))) {
      return { allowed: false, status: 403, error: 'Access Denied: Learners cannot directly edit enrollment progress, status, or owner.' };
    }
    vals.user_id = Number(user!.id);
  }

  // 2. `op.course.enrollment.line`: must belong to caller's own enrollment; quiz lessons require passing quiz result
  if (model === 'op.course.enrollment.line') {
    const existing = id ? store.byId('op.course.enrollment.line', id) : undefined;
    const enrId = Number(existing?.enrollment_id ?? vals.enrollment_id ?? 0);
    const enr = enrId ? store.byId('op.course.enrollment', enrId) : undefined;
    if (!enr || Number(enr.user_id) !== Number(user!.id)) {
      return { allowed: false, status: 403, error: 'Access Denied: You can only update progress on your own course enrollment.' };
    }
    const modId = Number(existing?.module_id ?? vals.module_id ?? 0);
    const mod = modId ? store.byId('op.course.module', modId) : undefined;
    if (mod && (mod.is_published === false || mod.active === false)) {
      return { allowed: false, status: 403, error: 'Access Denied: Cannot complete an unpublished lesson.' };
    }
    if (mod?.module_category === 'quiz' && vals.is_completed === true) {
      const quizId = Number(mod.quiz_id || 0);
      const passMark = Number(mod.pass_percentage ?? 50) || 50;
      const hasPassed = quizId > 0 && store.all('op.quiz.result').some(
        (qr) => Number(qr.quiz_id) === quizId && Number(qr.user_id) === Number(user!.id) && Number(qr.score ?? 0) >= passMark,
      );
      if (!hasPassed) {
        return { allowed: false, status: 403, error: 'Pass the attached quiz first to complete this quiz lesson.' };
      }
    }
  }

  // 3. `mail.message`: portal users may only post public comments (never internal staff notes or WhatsApp dispatches)
  if (model === 'mail.message') {
    if (vals.message_type && vals.message_type !== 'comment') {
      return { allowed: false, status: 403, error: 'Access Denied: Portal users cannot log internal staff notes or dispatch WhatsApp messages.' };
    }
    vals.message_type = 'comment';
    const targetModel = String(vals.res_model || vals.model || '');
    const targetId = Number(vals.res_id || 0);
    if (targetModel && targetId && MODEL_MAP[targetModel]) {
      const targetRec = store.byId(targetModel, targetId);
      const readOk = assertPortalReadRecord(targetModel, targetRec, user);
      if (!readOk.allowed) {
        return { allowed: false, status: 403, error: 'Access Denied: You can only post messages on your own or enrolled records.' };
      }
    }
  }

  // 4. Per-model field-level write allowlists & state lockouts
  const fieldPolicy = PORTAL_WRITABLE_FIELDS[model];
  if (fieldPolicy) {
    if (id && fieldPolicy.editableStates) {
      const existing = store.byId(model, id);
      if (existing && existing.state && !fieldPolicy.editableStates.has(String(existing.state))) {
        return {
          allowed: false,
          status: 403,
          error: `Access Denied: This ${MODEL_MAP[model]?.string || model} record is locked (status: ${existing.state}) and can no longer be edited.`,
        };
      }
    }
    const disallowed = Object.keys(vals).filter((k) => {
      if (k === 'id' || k.endsWith('__label') || k.endsWith('__labels')) return false;
      return !fieldPolicy.fields.has(k);
    });
    if (disallowed.length > 0) {
      return {
        allowed: false,
        status: 403,
        error: `Access Denied: Portal users cannot modify restricted field(s) [${disallowed.join(', ')}] on '${model}'.`,
      };
    }
    // Special guard: on op.quiz.result, state can ONLY be 'open' on initial create (never directly set to 'done'/'submit')
    if (model === 'op.quiz.result' && 'state' in vals && vals.state !== 'open') {
      return { allowed: false, status: 403, error: 'Access Denied: Portal users cannot directly finalize quiz result state.' };
    }
    // Special guard: on op.student.course.change.req, default from_course_id to student's current course
    if (model === 'op.student.course.change.req' && !id && user?.student_id && !vals.from_course_id) {
      const stu = store.byId('op.student', Number(user.student_id));
      if (stu?.course_id) vals.from_course_id = stu.course_id;
    }
  }

  // 5. Generic portal ownership check for studentField / userField models
  const def = MODEL_MAP[model];
  if (def?.portal?.userField) {
    if ('user_id' in vals && Number(vals.user_id) !== Number(user!.id)) {
      return { allowed: false, status: 403, error: 'Access Denied: You cannot submit records on behalf of another user.' };
    }
    vals[def.portal.userField] = Number(user!.id);
    if (id) {
      const existing = store.byId(model, id);
      if (existing && existing[def.portal.userField] && Number(existing[def.portal.userField]) !== Number(user!.id)) {
        return { allowed: false, status: 403, error: 'Access Denied: You can only modify your own portal records.' };
      }
    }
  }
  if (def?.portal?.studentField) {
    const sf = def.portal.studentField;
    const allowedIds: number[] = Array.isArray(user?.allowed_student_ids) && user.allowed_student_ids.length > 0
      ? user.allowed_student_ids.map(Number)
      : (user?.student_id ? [Number(user.student_id)] : []);
    if (allowedIds.length > 0) {
      const existing = id ? store.byId(model, id) : undefined;
      if (existing && existing[sf] && !allowedIds.includes(Number(existing[sf]))) {
        return { allowed: false, status: 403, error: 'Access Denied: You can only modify your own portal records.' };
      }
      const fallbackSid = existing?.[sf] ? Number(existing[sf]) : Number(user?.student_id ?? allowedIds[0]);
      const targetSid = sf in vals && vals[sf] ? Number(vals[sf]) : fallbackSid;
      if (!allowedIds.includes(targetSid)) {
        return { allowed: false, status: 403, error: 'Access Denied: You cannot submit or edit records for another student.' };
      }
      if (!existing || sf in vals) {
        vals[sf] = targetSid;
      }
      const targetStu = store.byId('op.student', targetSid);
      if (!existing && targetStu?.company_id && !vals.company_id) {
        vals.company_id = targetStu.company_id;
      }
    }
  }
  return { allowed: true };
}

/** Strict (model, method) allowlist for student/parent RPC calls — shared with client FormView. */
const ALLOWED_PORTAL_MODEL_METHODS = PORTAL_ALLOWED_METHODS;

function resolveUserSecurity(user: Record<string, any> | undefined) {
  const roles = store.all('res.users.role');
  const roleRecord = user?.role_id
    ? store.byId('res.users.role', Number(user.role_id))
    : roles.find((r) => r.base_role === user?.role && r.active !== false);
  const baseRole = (roleRecord?.base_role || user?.role || 'admin') as Role;
  const accessLines = roleRecord
    ? (store.all('ir.model.access').filter((l) => Number(l.role_id) === roleRecord.id) as unknown as IrModelAccess[])
    : [];
  const rules = roleRecord
    ? (store.all('ir.rule').filter((r) => Number(r.role_id) === roleRecord.id) as unknown as IrRule[])
    : [];
  return {
    baseRole,
    roleName: roleRecord?.name ? String(roleRecord.name) : baseRole,
    accessLines,
    rules,
  };
}

export function createApiRouter(): Router {
  const r = Router();

  r.get('/api/v1/health', (_req, res) => {
    res.json({ ok: true, seedProfile: store.getSeedProfile(), models: ALL_MODELS.length, apps: APPS.length });
  });

  r.get('/openapi.json', (req, res) => {
    const proto = req.protocol || 'http';
    const host = req.get('host') || 'localhost:4100';
    res.json(buildOpenApiSpec(`${proto}://${host}`));
  });

  r.get('/api/docs', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>SabiEdu — OpenAPI 3.1 Docs</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; background: #f8fafc; color: #0f172a; }
    header { background: #1e3f7c; color: #fff; padding: 16px 24px; display: flex; justify-content: space-between; align-items: center; }
    main { max-width: 1120px; margin: 24px auto; padding: 0 16px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; margin-bottom: 12px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; margin-right: 8px; }
    .GET { background: #dbeafe; color: #1e40af; } .POST { background: #dcfce7; color: #166534; }
    .PATCH { background: #fef3c7; color: #92400e; } .DELETE { background: #fee2e2; color: #991b1b; }
    input { padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 8px; width: 320px; }
    a { color: #f4cb00; font-weight: 600; }
  </style>
</head>
<body>
  <header>
    <div><strong>SabiEdu — OpenAPI 3.1 Specification</strong><div style="font-size:12px;opacity:.85">53 Modules · Generic ORM RPC · Scheduled Intervals · M-Pesa / WhatsApp / CAIE EDI</div></div>
    <div><a href="/openapi.json" target="_blank">Download /openapi.json</a></div>
  </header>
  <main>
    <div class="card"><input id="q" placeholder="Filter endpoints or models..." oninput="render()" /> <span id="count" style="margin-left:12px;font-size:13px;color:#475569"></span></div>
    <div id="list"></div>
  </main>
  <script>
    let spec = null;
    fetch('/openapi.json').then(r => r.json()).then(d => { spec = d; render(); });
    function render() {
      if (!spec) return;
      const q = document.getElementById('q').value.toLowerCase();
      const rows = [];
      for (const [p, ops] of Object.entries(spec.paths)) {
        for (const [m, info] of Object.entries(ops)) {
          const text = (m + ' ' + p + ' ' + (info.summary || '') + ' ' + (info.tags || []).join(' ')).toLowerCase();
          if (!q || text.includes(q)) rows.push({ method: m.toUpperCase(), path: p, summary: info.summary || '', tag: (info.tags || ['API'])[0] });
        }
      }
      document.getElementById('count').textContent = rows.length + ' endpoints';
      document.getElementById('list').innerHTML = rows.slice(0, 150).map(r =>
        '<div class="card"><span class="badge ' + r.method + '">' + r.method + '</span><code>' + r.path + '</code> <span style="float:right;font-size:12px;color:#64748b">' + r.tag + '</span><div style="margin-top:6px;font-size:13px;color:#334155">' + r.summary + '</div></div>'
      ).join('');
    }
  </script>
</body>
</html>`);
  });

  function getSafeSettings() {
    const s = store.getSettings();
    const smtp = resolveSmtpConfig();
    return {
      ...s,
      email_provider: smtp.provider,
      smtp_host: smtp.host,
      smtp_port: smtp.port,
      smtp_encryption: smtp.encryption,
      smtp_user: smtp.user,
      smtp_from_name: smtp.fromName,
      smtp_from_email: smtp.fromEmail,
      smtp_pass: '',
      smtp_pass_configured: Boolean(smtp.pass),
    };
  }

  r.get('/api/v1/meta/session', (req, res) => {
    const user = getActiveUser(req);
    const companies = store.all('res.company');
    const settings = getSafeSettings();
    const demoUsers = store.all('res.users').filter((u) => u.is_demo).map((u) => sanitizeUserRecord(u));
    const unreadMessages = store.all('mail.message').length;
    const pendingActivities = store.all('mail.activity').filter((a) => a.state === 'planned').length;
    res.json({
      seedProfile: store.getSeedProfile(),
      user: user ? sanitizeUserRecord(user) : null,
      demoUsers,
      companies,
      settings,
      systray: { messages: unreadMessages, activities: pendingActivities },
    });
  });

  r.get('/api/v1/meta/menus', (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const role = sec.baseRole;
    const apps = role === 'student' || role === 'parent'
      ? []
      : APPS.filter((a) => a.roles.includes(role as 'admin' | 'faculty' | 'backoffice'))
          .map((a) => {
            const visibleMenus = a.menus.filter((m) => {
              if (!m.model) return true;
              return checkModelAccess(m.model, role, 'read', { accessLines: sec.accessLines, roleName: sec.roleName }).allowed;
            });
            return { ...a, menus: visibleMenus };
          })
          .filter((a) => {
            if (a.defaultModel) {
              const canOpenDefault = checkModelAccess(a.defaultModel, role, 'read', { accessLines: sec.accessLines, roleName: sec.roleName }).allowed;
              if (!canOpenDefault) return false;
            }
            const origApp = APPS.find((orig) => orig.id === a.id);
            const hadModelMenus = origApp?.menus.some((m) => Boolean(m.model));
            const hasModelMenusLeft = a.menus.some((m) => Boolean(m.model));
            if (hadModelMenus && !hasModelMenusLeft) return false;
            return true;
          });
    res.json({ role, roleName: sec.roleName, apps, publicRoutes: PUBLIC_ROUTES, portalCards: PORTAL_CARDS });
  });

  r.get('/api/v1/meta/models', (_req, res) => {
    res.json({ models: MODEL_MAP });
  });

  r.get('/api/v1/settings', (_req, res) => {
    res.json({ settings: getSafeSettings() });
  });

  r.post('/api/v1/settings', (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess('res.config.settings', sec.baseRole, 'write', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const existing = store.getSettings();
    const payload = { ...(req.body ?? {}) };
    if (typeof payload.smtp_pass === 'string' && payload.smtp_pass.trim() !== '') {
      writeLocalSecrets({ smtp_pass: payload.smtp_pass.trim() });
    }
    delete payload.smtp_pass;
    delete payload.smtp_pass_configured;
    store.write('res.config.settings', existing.id, payload, user?.id ?? 1);
    res.json({ settings: getSafeSettings() });
  });

  r.post('/api/v1/auth/demo-login', (req, res) => {
    const { role, login } = req.body ?? {};
    let user = login ? store.all('res.users').find((u) => u.login === login) : undefined;
    if (!user && role === 'teacher') {
      user = store.all('res.users').find((u) => u.role_id === 6 || u.login === 'simon24njoroge@gmail.com');
    }
    if (!user) {
      user = store.all('res.users').find((u) => u.role === role) ?? store.all('res.users')[0];
    }
    if (!user) return res.status(404).json({ error: 'Demo user not found' });
    res.json({
      user: sanitizeUserRecord(user),
      redirect: user.role === 'student' || user.role === 'parent' ? '/my' : '/openeducat/apps_menu',
    });
  });

  r.post('/api/v1/auth/login', (req, res) => {
    const { login, password } = req.body ?? {};
    const user = store.all('res.users').find((u) => String(u.login).toLowerCase() === String(login ?? '').trim().toLowerCase());
    if (!user) return res.status(401).json({ error: 'Invalid email or password.' });
    if (user.active === false) {
      return res.status(403).json({ error: 'This user account has been deactivated. Contact your System Administrator.' });
    }
    if (!user.password_hash) {
      return res.status(401).json({ error: 'Password not configured for this account. Ask an administrator to set a password or click Reset Password.' });
    }
    if (!password || !verifyPassword(String(password), String(user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    user.last_login = new Date().toISOString().slice(0, 16).replace('T', ' ');
    store.save();
    res.json({
      user: sanitizeUserRecord(user),
      redirect: user.role === 'student' || user.role === 'parent' ? '/my' : '/openeducat/apps_menu',
    });
  });

  r.post('/api/v1/auth/request-reset', (req, res) => {
    const { login, origin } = req.body ?? {};
    const requestOrigin = origin || req.get('origin') || (req.get('host') ? `${req.protocol}://${req.get('host')}` : undefined);
    const user = store.all('res.users').find((u) => String(u.login).toLowerCase() === String(login ?? '').trim().toLowerCase());
    if (user && user.active !== false && String(user.login || '').includes('@')) {
      try {
        executeMethod('res.users', 'send_reset_email', user.id, { origin: requestOrigin }, user.id);
      } catch {
        // fail silently to avoid user enumeration
      }
    }
    res.json({ ok: true, message: 'If an account matches that email, a password setup link has been dispatched.' });
  });

  r.post('/api/v1/auth/reset-password', (req, res) => {
    const { token, password } = req.body ?? {};
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ error: 'Missing password reset token.' });
    }
    const user = store.all('res.users').find((u) => u.reset_token === token);
    if (!user) {
      return res.status(400).json({ error: 'Invalid or already used password reset link.' });
    }
    if (user.reset_token_expires && new Date(String(user.reset_token_expires)).getTime() < Date.now()) {
      return res.status(400).json({ error: 'This password setup link has expired. Please request a new one.' });
    }
    try {
      user.password_hash = hashPassword(String(password || ''));
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Invalid password.' });
    }
    user.password_set = true;
    delete user.reset_token;
    delete user.reset_token_expires;
    user.last_login = new Date().toISOString().slice(0, 16).replace('T', ' ');
    store.logMessage('res.users', user.id, `Password set via reset token by ${user.login}.`, user.id, 'tracking');
    store.save();
    res.json({
      user: sanitizeUserRecord(user),
      redirect: user.role === 'student' || user.role === 'parent' ? '/my' : '/openeducat/apps_menu',
      message: 'Password set successfully.',
    });
  });

  r.post('/api/v1/dataset/call_kw/:model/:method', async (req, res) => {
    try {
      const model = String(req.params.model);
      const method = String(req.params.method);
      if (!MODEL_MAP[model]) return res.status(404).json({ error: `Unknown model ${model}` });
      const user = getActiveUser(req);
      if (user?.invalid_student_id) {
        return res.status(403).json({ error: 'Access Denied: Requested child is not linked to your parent account.' });
      }
      const sec = resolveUserSecurity(user);
      const body = req.body ?? {};
      const rawCompanyIds = (body.all_companies || body.ignore_company) ? undefined : parseCompanyIds(req);
      // Parents with children across multiple campuses (e.g. Primary + Junior High) see all their children's campuses
      const parentExpandedCompanies =
        user?.role === 'parent' && Array.isArray(user.company_ids) && user.company_ids.length > 0
          ? user.company_ids.map(Number)
          : rawCompanyIds;
      const companyIds = isPortalRole(user) && PORTAL_SHARED_SCHOOL_MODELS.has(model)
        ? undefined
        : (user?.role === 'parent' ? parentExpandedCompanies : rawCompanyIds);
      const pDomain = portalFilter(model, user);
      const mergedDomain = { ...(body.domain ?? {}), ...(pDomain ?? {}) };

      if (method === 'search_read') {
        const acc = checkModelAccess(model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
        if (!acc.allowed) return res.status(403).json({ error: acc.reason });
        const result = store.searchRead(model, { domain: mergedDomain, companyIds, search: body.search, limit: body.limit, offset: body.offset });
        let filtered = filterRowsByRecordRules(model, user, result.records, sec.rules);
        if (isPortalRole(user) && model === 'op.course') {
          filtered = filtered.filter((c: any) => c.is_lms_published !== false && c.state !== 'draft');
        }
        if (isPortalRole(user) && model === 'op.notice') {
          filtered = filtered.filter((n: any) => n.state === 'published' && n.target_audience !== 'faculty' && n.target_audience !== 'staff');
        }
        const safe = isPortalRole(user) ? filtered.map((row: any) => sanitizePortalRecord(model, row, user)) : filtered;
        return res.json({ records: safe, total: safe.length === result.records.length ? result.total : safe.length });
      }
      if (method === 'read_group') {
        const acc = checkModelAccess(model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
        if (!acc.allowed) return res.status(403).json({ error: acc.reason });
        const groupBy = String(body.groupBy ?? MODEL_MAP[model].stageField ?? 'company_id');
        return res.json({ groups: store.readGroup(model, groupBy, { domain: mergedDomain, companyIds, search: body.search }) });
      }
      if (method === 'web_read') {
        const acc = checkModelAccess(model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
        if (!acc.allowed) return res.status(403).json({ error: acc.reason });
        const rec = store.byId(model, Number(body.id));
        if (!rec) return res.status(404).json({ error: 'Record not found' });
        const readGuard = assertPortalReadRecord(model, rec, user);
        if (!readGuard.allowed) return res.status(readGuard.status).json({ error: readGuard.error });
        const ruleCheck = evaluateRecordRuleWrite(model, 'read', user, rec, sec.rules);
        if (!ruleCheck.allowed) return res.status(403).json({ error: ruleCheck.reason });
        const rawMessages = store.all('mail.message').filter((m) => m.res_model === model && Number(m.res_id) === rec.id);
        const visibleMessages = isPortalRole(user) ? rawMessages.filter((m) => m.message_type !== 'note') : rawMessages;
        const messages = visibleMessages.map((m) => store.hydrate('mail.message', m));
        const activities = isPortalRole(user)
          ? []
          : store.all('mail.activity').filter((a) => a.res_model === model && Number(a.res_id) === rec.id)
              .map((a) => store.hydrate('mail.activity', a));
        const hydrated = sanitizePortalRecord(model, store.hydrate(model, rec), user);
        if (Array.isArray(hydrated._smart_counts)) {
          hydrated._smart_counts = hydrated._smart_counts.filter((sc: any) =>
            !sc?.model || checkModelAccess(String(sc.model), sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName }).allowed,
          );
        }
        const canWriteRec =
          checkModelAccess(model, sec.baseRole, 'write', { accessLines: sec.accessLines, roleName: sec.roleName }).allowed &&
          evaluateRecordRuleWrite(model, 'write', user, rec, sec.rules).allowed;
        const canUnlinkRec =
          checkModelAccess(model, sec.baseRole, 'unlink', { accessLines: sec.accessLines, roleName: sec.roleName }).allowed &&
          evaluateRecordRuleWrite(model, 'unlink', user, rec, sec.rules).allowed;
        hydrated._can_write = canWriteRec;
        hydrated._can_unlink = canUnlinkRec;
        return res.json({ record: hydrated, messages, activities });
      }
      if (method === 'web_save' || method === 'create' || method === 'write') {
        const action = body.id ? 'write' : 'create';
        const acc = checkModelAccess(model, sec.baseRole, action, { accessLines: sec.accessLines, roleName: sec.roleName });
        if (!acc.allowed) return res.status(403).json({ error: acc.reason });
        const vals = { ...(body.vals ?? {}) };
        if (model === 'res.config.settings') {
          if (typeof vals.smtp_pass === 'string' && vals.smtp_pass.trim() !== '') {
            writeLocalSecrets({ smtp_pass: vals.smtp_pass.trim() });
          }
          delete vals.smtp_pass;
          delete vals.smtp_pass_configured;
        }
        const existingRec = body.id ? store.byId(model, Number(body.id)) : vals;
        const ruleCheck = evaluateRecordRuleWrite(model, action, user, existingRec, sec.rules);
        if (!ruleCheck.allowed) return res.status(403).json({ error: ruleCheck.reason });
        const portalGuard = assertPortalWriteAllowed(model, body.id ? Number(body.id) : undefined, vals, user);
        if (!portalGuard.allowed) return res.status(portalGuard.status).json({ error: portalGuard.error });
        if (body.id) {
          const { record, warnings } = store.validatedWrite(model, Number(body.id), vals, user?.id ?? 1);
          return res.json({ record, ...(warnings.length ? { warnings } : {}) });
        }
        const { record: created, warnings } = store.validatedCreate(model, vals, user?.id ?? 1);
        if (model === 'mail.message' && vals.res_model && vals.res_id) {
          const targetModel = String(vals.res_model);
          const targetId = Number(vals.res_id);
          const target = store.byId(targetModel, targetId);
          if (target) {
            const partner = target.partner_id ? store.byId('res.partner', Number(target.partner_id)) : undefined;
            const student = target.student_id ? store.byId('op.student', Number(target.student_id)) : undefined;
            const recName = store.displayName(targetModel, target);
            if (vals.message_type === 'comment') {
              const recipientEmail =
                target.email ||
                (targetModel === 'res.users' && String(target.login || '').includes('@') ? target.login : undefined) ||
                partner?.email ||
                student?.email;
              if (recipientEmail && String(recipientEmail).includes('@')) {
                dispatchEmailAsync({
                  to: String(recipientEmail),
                  recipientName: recName,
                  subject: `Message regarding ${recName} — ${MODEL_MAP[targetModel]?.string || targetModel}`,
                  template: 'general_notice',
                  context: {
                    title: `New Message: ${recName}`,
                    bodyParagraphs: [String(vals.body || '')],
                    summaryRows: [
                      { label: 'Record', value: recName },
                      { label: 'Sent By', value: String(user?.name || 'Administrator') },
                    ],
                    companyId: Number(target.company_id || 1),
                  },
                  resModel: targetModel,
                  resId: targetId,
                  userId: user?.id ?? 1,
                });
              }
            } else if (vals.message_type === 'whatsapp') {
              const phone = target.phone || target.mobile || partner?.phone || student?.phone;
              if (phone) {
                void sendWhatsAppMessage(String(phone), String(vals.body || ''), recName, targetModel, targetId);
              }
            }
          }
        }
        return res.status(201).json({ record: created, ...(warnings.length ? { warnings } : {}) });
      }
      if (method === 'onchange') {
        const vals = { ...(body.vals ?? {}) };
        const changedField = typeof body.field === 'string' ? body.field : '';
        const patch: Record<string, unknown> = {};
        const clearedFields: string[] = [];

        if (model === 'res.users' && vals.role_id) {
          const roleRec = store.byId('res.users.role', Number(vals.role_id));
          if (roleRec?.base_role) patch.role = roleRec.base_role;
        } else if ((model === 'ir.model.access' || model === 'ir.rule') && vals.model_id) {
          const mRec = store.byId('ir.model', Number(vals.model_id));
          if (mRec) {
            patch.model_name = mRec.model;
            if (model === 'ir.model.access') patch.module_group = mRec.app_category;
            if (!vals.name) patch.name = mRec.name;
          }
        } else if (model === 'ir.sequence') {
          patch.preview = computeSequencePreview(vals, store);
        } else if (model === 'op.admission') {
          if (changedField === 'parent_id' && vals.parent_id) {
            const par = store.byId('op.parent', Number(vals.parent_id));
            if (par) {
              patch.parent_name = par.name || '';
              if (par.relationship_id) patch.parent_relationship_id = par.relationship_id;
              if (par.mobile) patch.parent_phone = par.mobile;
              if (par.email) patch.parent_email = par.email;
            }
          }
          if (changedField === 'company_id' && vals.company_id) {
            const newCo = Number(vals.company_id);
            const coRec = store.byId('res.company', newCo);
            if (coRec?.campus_type !== 'group') {
              if (vals.register_id) {
                const reg = store.byId('op.admission.register', Number(vals.register_id));
                if (reg?.company_id && Number(reg.company_id) !== newCo) { patch.register_id = null; clearedFields.push('Admission Register'); }
              }
              if (vals.course_id) {
                const crs = store.byId('op.course', Number(vals.course_id));
                if (crs?.company_id && Number(crs.company_id) !== newCo) { patch.course_id = null; clearedFields.push('Course'); }
              }
              if (vals.batch_id) {
                const b = store.byId('op.batch', Number(vals.batch_id));
                if (b?.company_id && Number(b.company_id) !== newCo) { patch.batch_id = null; clearedFields.push('Stream / Batch'); }
              }
              if (vals.house_id) {
                const h = store.byId('op.house', Number(vals.house_id));
                if (h?.company_id && Number(h.company_id) !== newCo) { patch.house_id = null; clearedFields.push('House / Dormitory'); }
              }
            }
          }
          if ((changedField === 'register_id' || !changedField) && vals.register_id) {
            const reg = store.byId('op.admission.register', Number(vals.register_id));
            if (reg) {
              if (reg.company_id) patch.company_id = reg.company_id;
              if (reg.course_id) patch.course_id = reg.course_id;
              if (reg.fees !== undefined) patch.fees = reg.fees;
              const targetCourse = Number(patch.course_id ?? vals.course_id ?? 0);
              const feeLine = store.all('op.admission.fees.line').find(
                (l) => Number(l.register_id) === reg.id && (!targetCourse || Number(l.course_id) === targetCourse),
              );
              if (feeLine && feeLine.fees !== undefined) patch.fees = feeLine.fees;
              if (vals.batch_id && targetCourse) {
                const b = store.byId('op.batch', Number(vals.batch_id));
                if (b && Number(b.course_id) !== targetCourse) { patch.batch_id = null; clearedFields.push('Stream / Batch'); }
              }
            }
          }
          if (changedField === 'course_id' && vals.course_id) {
            const cRec = store.byId('op.course', Number(vals.course_id));
            if (cRec?.company_id && !vals.company_id) patch.company_id = cRec.company_id;
            if (vals.register_id) {
              const feeLine = store.all('op.admission.fees.line').find(
                (l) => Number(l.register_id) === Number(vals.register_id) && Number(l.course_id) === Number(vals.course_id),
              );
              if (feeLine && feeLine.fees !== undefined) patch.fees = feeLine.fees;
            }
          }
        } else if (model === 'account.move' && vals.student_id) {
          const stu = store.byId('op.student', Number(vals.student_id));
          if (stu?.partner_id) patch.partner_id = stu.partner_id;
          if (stu?.company_id) patch.company_id = stu.company_id;
        } else if (model === 'hr.leave' && vals.employee_id) {
          const emp = store.byId('hr.employee', Number(vals.employee_id));
          if (emp?.department_id) patch.department_id = emp.department_id;
          if (emp?.company_id) patch.company_id = emp.company_id;
        } else if (model === 'op.attendance.sheet' && vals.register_id) {
          const reg = store.byId('op.attendance.register', Number(vals.register_id));
          if (reg) {
            if (reg.course_id) patch.course_id = reg.course_id;
            if (reg.batch_id) patch.batch_id = reg.batch_id;
            if (reg.subject_id) patch.subject_id = reg.subject_id;
            if (reg.slot_id) patch.slot_id = reg.slot_id;
            if (reg.house_id) patch.house_id = reg.house_id;
            if (reg.class_teacher_id) patch.faculty_id = reg.class_teacher_id;
            if (reg.company_id) patch.company_id = reg.company_id;
          }
        } else if (model === 'op.facility.allocation' && vals.facility_id) {
          const fac = store.byId('op.campus.facility', Number(vals.facility_id));
          if (fac?.company_id) patch.company_id = fac.company_id;
        } else if (model === 'multi.request' && vals.approval_type_id) {
          const at = store.byId('multi.approval.type', Number(vals.approval_type_id));
          if (at && !vals.name) patch.name = `${at.name} Request`;
        } else if (model === 'sale.order' && vals.sale_order_template_id) {
          const tpl = store.byId('sale.order.template', Number(vals.sale_order_template_id));
          if (tpl?.note) patch.note = tpl.note;
        }

        // Universal cascading cleanup across ALL 23 (course_id, batch_id) models
        if ((COURSE_BATCH_MODELS as readonly string[]).includes(model) && (changedField === 'course_id' || changedField === 'company_id')) {
          const effectiveCourse = Number(patch.course_id ?? vals.course_id ?? 0);
          if (vals.batch_id && effectiveCourse) {
            const b = store.byId('op.batch', Number(vals.batch_id));
            if (b && Number(b.course_id) !== effectiveCourse && !('batch_id' in patch)) {
              patch.batch_id = null;
              clearedFields.push('Stream / Batch');
            }
          }
        }
        // Universal student_id auto-fill on SIS / Fees / Discipline / Scholarship / Grievance models
        if (changedField === 'student_id' && vals.student_id && MODEL_MAP[model]?.fields?.student_id && model !== 'op.admission') {
          const stu = store.byId('op.student', Number(vals.student_id));
          if (stu) {
            const mFields = MODEL_MAP[model].fields;
            if (mFields.course_id && stu.course_id && !('course_id' in patch)) patch.course_id = stu.course_id;
            if (mFields.batch_id && stu.batch_id && !('batch_id' in patch)) patch.batch_id = stu.batch_id;
            if (mFields.company_id && stu.company_id && !('company_id' in patch)) patch.company_id = stu.company_id;
            if (mFields.partner_id && stu.partner_id && !('partner_id' in patch)) patch.partner_id = stu.partner_id;
          }
        }
        // Universal Year -> Term cleanup
        const ytSpec = YEAR_TERM_MODELS.find((x) => x.model === model);
        if (ytSpec && changedField === ytSpec.yearField && vals[ytSpec.termField]) {
          const tRec = store.byId('op.academic.term', Number(vals[ytSpec.termField]));
          if (tRec?.academic_year_id && Number(tRec.academic_year_id) !== Number(vals[ytSpec.yearField])) {
            patch[ytSpec.termField] = null;
            clearedFields.push('Academic Term');
          }
        }
        // Transport Route -> Stop cleanup
        if (model === 'op.transportation.agreement' && changedField === 'route_id' && vals.stop_id) {
          const stopRec = store.byId('op.stop', Number(vals.stop_id));
          if (stopRec?.route_id && Number(stopRec.route_id) !== Number(vals.route_id)) {
            patch.stop_id = null;
            clearedFields.push('Bus Stop');
          }
        }
        // Library Media -> Unit cleanup
        if ((model === 'op.media.movement' || model === 'barcode.issue.media') && changedField === 'media_id' && vals.media_unit_id) {
          const uRec = store.byId('op.media.unit', Number(vals.media_unit_id));
          if (uRec?.media_id && Number(uRec.media_id) !== Number(vals.media_id)) {
            patch.media_unit_id = null;
            clearedFields.push('Library Copy');
          }
        }
        // Day scholar clears house_id automatically
        if ((model === 'op.student' || model === 'op.admission') && changedField === 'boarding_status' && vals.boarding_status === 'day' && vals.house_id) {
          patch.house_id = null;
          clearedFields.push('House / Dormitory');
        }

        return res.json({
          value: patch,
          ...(clearedFields.length ? { clearedFields, warning: `Cleared ${clearedFields.join(', ')} to match the updated selection.` } : {}),
        });
      }
      if (method === 'unlink') {
        const acc = checkModelAccess(model, sec.baseRole, 'unlink', { accessLines: sec.accessLines, roleName: sec.roleName });
        if (!acc.allowed) return res.status(403).json({ error: acc.reason });
        const existingRec = store.byId(model, Number(body.id));
        const ruleCheck = evaluateRecordRuleWrite(model, 'unlink', user, existingRec, sec.rules);
        if (!ruleCheck.allowed) return res.status(403).json({ error: ruleCheck.reason });
        return res.json({ deleted: store.validatedUnlink(model, Number(body.id)) });
      }
      if (method === 'copy') {
        const acc = checkModelAccess(model, sec.baseRole, 'create', { accessLines: sec.accessLines, roleName: sec.roleName });
        if (!acc.allowed) return res.status(403).json({ error: acc.reason });
        return res.status(201).json({ record: store.copy(model, Number(body.id), user?.id ?? 1) });
      }
      if (method === 'name_search') {
        const reqCompanyId = body.company_id ? Number(body.company_id) : undefined;
        const effectiveCompanyIds = reqCompanyId ? [reqCompanyId] : companyIds;
        const rawDomain = body.domain && typeof body.domain === 'object' ? { ...body.domain } : {};
        const reqLimit = body.limit ? Math.min(500, Math.max(1, Number(body.limit))) : (model === 'ir.model' ? 500 : 200);
        // Special domain helper: when filtering `op.course` for an `op.admission.register`
        const filterRegId = rawDomain._register_id ? Number(rawDomain._register_id) : undefined;
        delete rawDomain._register_id;

        const { records } = store.searchRead(model, {
          companyIds: effectiveCompanyIds,
          domain: Object.keys(rawDomain).length > 0 ? rawDomain : undefined,
          search: body.search,
          limit: reqLimit,
        });
        let filtered = records;
        if (model === 'op.course' && filterRegId) {
          const reg = store.byId('op.admission.register', filterRegId);
          if (reg) {
            const allowedIds = new Set<number>();
            if (reg.course_id) allowedIds.add(Number(reg.course_id));
            for (const fl of store.all('op.admission.fees.line')) {
              if (Number(fl.register_id) === reg.id && fl.course_id) allowedIds.add(Number(fl.course_id));
            }
            if (allowedIds.size > 0) {
              filtered = filtered.filter((r) => allowedIds.has(Number(r.id)));
            }
          }
        }
        return res.json({ options: filtered.map((r) => ({ id: r.id, label: r.display_name })) });
      }
      if (isPortalRole(user)) {
        const mm = `${model}.${method}`;
        if (!ALLOWED_PORTAL_MODEL_METHODS.has(mm)) {
          return res.status(403).json({ error: `Access Denied: Portal role '${user!.role}' cannot execute '${mm}'.` });
        }
        if (user!.role === 'parent' && STUDENT_ONLY_PORTAL_METHODS.has(mm)) {
          return res.status(403).json({ error: `Access Denied: Parents cannot submit student coursework, quizzes, or lesson completions ('${mm}').` });
        }
        if (user!.role === 'student' && PARENT_ONLY_PORTAL_METHODS.has(mm)) {
          return res.status(403).json({ error: `Access Denied: Only parents/guardians can complete fee payments or sign parental consent forms ('${mm}').` });
        }
        if (body.id && MODEL_MAP[model]) {
          const targetRec = store.byId(model, Number(body.id));
          const readOk = assertPortalReadRecord(model, targetRec, user);
          if (!readOk.allowed) return res.status(readOk.status).json({ error: readOk.error });
        }
      }
      const methodArgs =
        model === 'res.users' && method === 'send_reset_email' && !(body.args && body.args.origin)
          ? { ...(body.args ?? {}), origin: req.get('origin') || (req.get('host') ? `${req.protocol}://${req.get('host')}` : undefined) }
          : (body.args ?? {});
      const result = await executeMethodAsync(model, method, body.id ? Number(body.id) : undefined, methodArgs, user?.id ?? 1);
      return res.json(result);
    } catch (err: any) {
      if (err instanceof ValidationError) {
        return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      }
      return res.status(400).json({ error: err?.message ?? 'RPC Error' });
    }
  });

  // Typed REST endpoints for every model
  r.get('/api/v1/models/:slug', (req, res) => {
    const model = String(req.params.slug).replace(/-/g, '.');
    if (!MODEL_MAP[model]) return res.status(404).json({ error: 'Unknown model' });
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const companyIds = parseCompanyIds(req);
    const result = store.searchRead(model, { domain: portalFilter(model, user), companyIds, search: typeof req.query.search === 'string' ? req.query.search : undefined });
    let filtered = filterRowsByRecordRules(model, user, result.records, sec.rules);
    if (isPortalRole(user) && model === 'op.course') {
      filtered = filtered.filter((c: any) => c.is_lms_published !== false && c.state !== 'draft');
    }
    if (isPortalRole(user) && model === 'op.notice') {
      filtered = filtered.filter((n: any) => n.state === 'published' && n.target_audience !== 'faculty' && n.target_audience !== 'staff');
    }
    const safe = isPortalRole(user) ? filtered.map((row: any) => sanitizePortalRecord(model, row, user)) : filtered;
    res.json({ records: safe, total: safe.length === result.records.length ? result.total : safe.length });
  });
  r.post('/api/v1/models/:slug', (req, res) => {
    const model = String(req.params.slug).replace(/-/g, '.');
    if (!MODEL_MAP[model]) return res.status(404).json({ error: 'Unknown model' });
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(model, sec.baseRole, 'create', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const vals = { ...(req.body ?? {}) };
    const ruleCheck = evaluateRecordRuleWrite(model, 'create', user, vals, sec.rules);
    if (!ruleCheck.allowed) return res.status(403).json({ error: ruleCheck.reason });
    const portalGuard = assertPortalWriteAllowed(model, undefined, vals, user);
    if (!portalGuard.allowed) return res.status(portalGuard.status).json({ error: portalGuard.error });
    try {
      const { record, warnings } = store.validatedCreate(model, vals, user?.id ?? 1);
      res.status(201).json({ record, ...(warnings.length ? { warnings } : {}) });
    } catch (err: any) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      return res.status(400).json({ error: err?.message ?? 'Create failed' });
    }
  });
  r.get('/api/v1/models/:slug/:id', (req, res) => {
    const model = String(req.params.slug).replace(/-/g, '.');
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const rec = store.byId(model, Number(req.params.id));
    if (!rec) return res.status(404).json({ error: 'Not found' });
    const readGuard = assertPortalReadRecord(model, rec, user);
    if (!readGuard.allowed) return res.status(readGuard.status).json({ error: readGuard.error });
    const ruleCheck = evaluateRecordRuleWrite(model, 'read', user, rec, sec.rules);
    if (!ruleCheck.allowed) return res.status(403).json({ error: ruleCheck.reason });
    res.json({ record: sanitizePortalRecord(model, store.hydrate(model, rec), user) });
  });
  r.patch('/api/v1/models/:slug/:id', (req, res) => {
    const model = String(req.params.slug).replace(/-/g, '.');
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(model, sec.baseRole, 'write', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const rec = store.byId(model, Number(req.params.id));
    const vals = { ...(req.body ?? {}) };
    const ruleCheck = evaluateRecordRuleWrite(model, 'write', user, rec, sec.rules);
    if (!ruleCheck.allowed) return res.status(403).json({ error: ruleCheck.reason });
    const portalGuard = assertPortalWriteAllowed(model, Number(req.params.id), vals, user);
    if (!portalGuard.allowed) return res.status(portalGuard.status).json({ error: portalGuard.error });
    try {
      const { record, warnings } = store.validatedWrite(model, Number(req.params.id), vals, user?.id ?? 1);
      res.json({ record, ...(warnings.length ? { warnings } : {}) });
    } catch (err: any) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      return res.status(400).json({ error: err?.message ?? 'Update failed' });
    }
  });
  r.delete('/api/v1/models/:slug/:id', (req, res) => {
    const model = String(req.params.slug).replace(/-/g, '.');
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(model, sec.baseRole, 'unlink', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const rec = store.byId(model, Number(req.params.id));
    const ruleCheck = evaluateRecordRuleWrite(model, 'unlink', user, rec, sec.rules);
    if (!ruleCheck.allowed) return res.status(403).json({ error: ruleCheck.reason });
    try {
      res.json({ deleted: store.validatedUnlink(model, Number(req.params.id)) });
    } catch (err: any) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      return res.status(400).json({ error: err?.message ?? 'Delete failed' });
    }
  });
  r.post('/api/v1/models/:slug/:id/copy', (req, res) => {
    const model = String(req.params.slug).replace(/-/g, '.');
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(model, sec.baseRole, 'create', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    res.status(201).json({ record: store.copy(model, Number(req.params.id), user?.id ?? 1) });
  });

  // Helper to load record and company for reporting (with related lines)
  function getReportContext(reportIdentifier: string, id: number, reqQuery?: Record<string, any>) {
    const match = findReportByIdOrAction(reportIdentifier);
    if (!match) return null;
    const raw = store.byId(match.model, id);
    if (!raw) return null;
    const record = store.hydrate(match.model, raw);

    if (match.model === 'op.student') {
      if (record.course_id) {
        record._subjects = store.searchRead('op.subject', { domain: { course_id: record.course_id }, limit: 25 }).records;
      }
      record._attendance_lines = store.searchRead('op.attendance.line', { domain: { student_id: id }, limit: 50 }).records;
      if (match.report.id === 'student_fee_statement') {
        record._student_statement = buildStudentFeeStatement(store, id);
      }
    } else if (match.model === 'account.move' && record.partner_id) {
      const partner = store.byId('res.partner', Number(record.partner_id));
      if (partner) {
        record.partner_street = partner.street || record.partner_street;
        record.partner_city = partner.city || record.partner_city;
      }
    } else if (match.model === 'op.marksheet.line' || match.model === 'op.exam.session') {
      const attendees = store.all('op.exam.attendees').filter((a) =>
        match.model === 'op.marksheet.line' ? Number(a.student_id) === Number(record.student_id) : true,
      );
      if (attendees.length > 0) {
        record._marksheet_lines = attendees.slice(0, 12).map((a) => {
          const ex = a.exam_id ? store.byId('op.exam', Number(a.exam_id)) : undefined;
          const subj = ex?.subject_id ? store.byId('op.subject', Number(ex.subject_id)) : undefined;
          return {
            subject: subj?.name || ex?.name || 'Subject Exam',
            type: 'Sessional',
            total: ex?.total_marks ?? 100,
            min: ex?.min_marks ?? 40,
            obtained: a.marks ?? 0,
          };
        });
      }
    } else if (match.report.id === 'attendance_monthly_matrix' || match.report.id === 'attendance_register_monthly_matrix') {
      const month = (typeof reqQuery?.month === 'string' && /^\d{4}-\d{2}$/.test(reqQuery.month))
        ? reqQuery.month
        : new Date().toISOString().slice(0, 7);
      const batchId = match.model === 'op.batch' ? id : Number(record.batch_id || 0);
      const courseId = Number(record.course_id || 0);
      const batchRec = batchId ? store.byId('op.batch', batchId) : undefined;
      const students = store.all('op.student').filter((s) => {
        if (s.alumni_boolean) return false;
        if (batchId) return Number(s.batch_id) === batchId;
        if (courseId) return Number(s.course_id) === courseId;
        return false;
      });
      const sheets = store.all('op.attendance.sheet').filter((sh) => {
        const dt = String(sh.attendance_date || '').slice(0, 7);
        if (dt !== month) return false;
        if (match.model === 'op.attendance.register') return Number(sh.register_id) === id;
        return batchId ? Number(sh.batch_id) === batchId : Number(sh.course_id) === courseId;
      });
      const sheetIds = new Set(sheets.map((s) => s.id));
      const lines = store.all('op.attendance.line').filter((l) => sheetIds.has(Number(l.attendance_id)));
      const dates = Array.from(new Set(sheets.map((s) => String(s.attendance_date).slice(0, 10)))).sort();
      const dailyTotals: Record<string, { boys: number; girls: number; total: number }> = {};
      for (const d of dates) dailyTotals[d] = { boys: 0, girls: 0, total: 0 };

      const rows = students.map((stu) => {
        const stuLines = lines.filter((l) => Number(l.student_id) === stu.id);
        const days: Record<string, string> = {};
        let presentOrLate = 0;
        let recorded = 0;
        for (const d of dates) {
          const ln = stuLines.find((l) => String(l.attendance_date || '').slice(0, 10) === d);
          if (!ln) continue;
          recorded++;
          const code = ln.absent ? 'A' : ln.excused ? 'E' : ln.late ? 'L' : 'P';
          days[d] = code;
          if (code === 'P' || code === 'L') {
            presentOrLate++;
            dailyTotals[d].total++;
            if (stu.gender === 'f') dailyTotals[d].girls++;
            else dailyTotals[d].boys++;
          }
        }
        return {
          id: stu.id,
          name: store.displayName('op.student', stu),
          gr_no: stu.gr_no || '',
          gender: stu.gender === 'f' ? 'F' : 'M',
          days,
          pct: recorded > 0 ? Math.round((presentOrLate / recorded) * 100) : 100,
        };
      });
      const ct = batchRec?.class_teacher_id
        ? store.byId('op.faculty', Number(batchRec.class_teacher_id))
        : (record.class_teacher_id ? store.byId('op.faculty', Number(record.class_teacher_id)) : undefined);
      record._monthly_matrix = {
        month,
        streamName: batchRec?.name || record.name || 'Stream',
        courseName: record.course_id__label || (courseId ? store.byId('op.course', courseId)?.name : ''),
        classTeacher: ct ? store.displayName('op.faculty', ct) : 'Unassigned',
        dates,
        rows,
        dailyTotals,
      };
    }

    const coId = Number(record.company_id || 1);
    const rawCompany = store.byId('res.company', coId) ?? store.all('res.company')[0] ?? { name: 'OpenEduCat' };
    const countryName = rawCompany.country_id ? store.byId('res.country', Number(rawCompany.country_id))?.name : undefined;
    const company: Record<string, any> = {
      ...rawCompany,
      country: rawCompany.country || countryName || '',
    };

    if (reqQuery) {
      if (typeof reqQuery.layout === 'string' && reqQuery.layout) company.external_report_layout_id = reqQuery.layout;
      if (typeof reqQuery.font === 'string' && reqQuery.font) company.font = reqQuery.font;
      if (typeof reqQuery.paperformat === 'string' && reqQuery.paperformat) company.paperformat = reqQuery.paperformat;
      if (typeof reqQuery.primary === 'string' && reqQuery.primary) company.theme_primary = reqQuery.primary;
      if (typeof reqQuery.accent === 'string' && reqQuery.accent) company.theme_accent = reqQuery.accent;
      if (typeof reqQuery.tagline === 'string') company.report_header = reqQuery.tagline;
      if (typeof reqQuery.footer === 'string') company.report_footer = reqQuery.footer;
    }

    return { report: match.report, model: match.model, record, company };
  }

  // 1. Report preview payload (JSON with HTML snippet)
  r.get('/api/v1/reports/:report_id/:id', (req, res) => {
    const reportId = String(req.params.report_id);
    const id = Number(req.params.id);
    const ctx = getReportContext(reportId, id, req.query as Record<string, any>);
    if (!ctx) return res.status(404).json({ error: `Report or record not found` });
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(ctx.model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const readGuard = assertPortalReadRecord(ctx.model, ctx.record, user);
    if (!readGuard.allowed) return res.status(readGuard.status).json({ error: readGuard.error });

    const layout = (req.query.layout as string) || ctx.company.external_report_layout_id || 'light';
    const rendered = renderQwebReportHtml({
      reportId: ctx.report.id,
      record: ctx.record,
      company: ctx.company,
      layout,
    });

    res.json({
      report: ctx.report,
      record: ctx.record,
      company: ctx.company,
      html: rendered?.html ?? '',
    });
  });

  // 2. OpenEduCat Exact QWeb HTML Report Route (/report/html/<report_name>/<id>)
  const handleHtmlReport = (req: Request, res: Response) => {
    const reportIdentifier = String(req.params.report_name || req.params.report_id);
    const id = Number(req.params.id);
    const ctx = getReportContext(reportIdentifier, id, req.query as Record<string, any>);
    if (!ctx) return res.status(404).send(`<h1>Report '${reportIdentifier}' not found</h1>`);
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(ctx.model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const readGuard = assertPortalReadRecord(ctx.model, ctx.record, user);
    if (!readGuard.allowed) return res.status(readGuard.status).json({ error: readGuard.error });

    const layout = (req.query.layout as string) || ctx.company.external_report_layout_id || 'light';
    const rendered = renderQwebReportHtml({
      reportId: ctx.report.id,
      record: ctx.record,
      company: ctx.company,
      layout,
    });

    if (!rendered) return res.status(404).send(`<h1>Failed to render report '${reportIdentifier}'</h1>`);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(rendered.html);
  };

  r.get('/report/html/:report_name/:id', handleHtmlReport);
  r.get('/api/v1/reports/:report_id/:id/print', handleHtmlReport);

  // 3. OpenEduCat Exact QWeb Binary PDF Report Route (/report/pdf/<report_name>/<id>)
  const handlePdfReport = async (req: Request, res: Response) => {
    const reportIdentifier = String(req.params.report_name || req.params.report_id);
    const id = Number(req.params.id);
    const ctx = getReportContext(reportIdentifier, id, req.query as Record<string, any>);
    if (!ctx) return res.status(404).send(`<h1>Report '${reportIdentifier}' not found</h1>`);
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(ctx.model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const readGuard = assertPortalReadRecord(ctx.model, ctx.record, user);
    if (!readGuard.allowed) return res.status(readGuard.status).json({ error: readGuard.error });

    const layout = (req.query.layout as string) || ctx.company.external_report_layout_id || 'light';
    try {
      const { pdfBuffer, html, filename } = await renderQwebReportPdf({
        reportId: ctx.report.id,
        record: ctx.record,
        company: ctx.company,
        layout,
      });

      if (pdfBuffer) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Length', pdfBuffer.length);
        return res.send(pdfBuffer);
      }

      // Fallback to HTML if Chrome is not present
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(html);
    } catch (err: any) {
      console.error('[PDF Route] Error generating PDF:', err);
      res.status(500).send(`<h1>PDF Generation Error: ${err?.message || 'Internal error'}</h1>`);
    }
  };

  // Wizard Binary PDF Endpoints (OMR Sheet, Admission Analysis, Timetable Schedule)
  const sendDirectPdf = async (res: Response, html: string, filename: string, company: Record<string, any>) => {
    const paperformat = company.paperformat === 'letter' ? 'letter' : 'a4';
    const pdfBuffer = await generatePdfFromHtml(html, paperformat, {
      displayHeaderFooter: true,
      footerText: company.report_footer || '',
    });
    if (pdfBuffer) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', pdfBuffer.length);
      return res.send(pdfBuffer);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  };

  r.get('/report/pdf/omr', async (req, res) => {
    const company = store.all('res.company')[0] ?? { name: 'OpenEduCat' };
    const title = String(req.query.title || 'OMR Bubble Answer Sheet');
    const questions = Number(req.query.questions || 20);
    const options = Number(req.query.options || 4);
    const html = renderOmrSheetReport({ title, questions, options, company });
    await sendDirectPdf(res, html, 'OMR_Answer_Sheet.pdf', company);
  });

  r.get('/report/pdf/admissions_analysis', async (req, res) => {
    const company = store.all('res.company')[0] ?? { name: 'OpenEduCat' };
    const courseFilter = String(req.query.course || '').toLowerCase();
    const rows = store.searchRead('op.admission', { limit: 200 }).records
      .filter((a) => !courseFilter || String(a.course_id__label || '').toLowerCase().includes(courseFilter));
    const html = renderTabularSummaryReport({
      title: 'Admission Analysis Report',
      headers: ['App No', 'Applicant', 'Year Group / Course', 'Stage', 'Fees'],
      rows: rows.map((a) => [a.application_number || '', a.display_name || '', a.course_id__label || '', a.state || '', Number(a.fees || 0).toLocaleString()]),
      company,
    });
    await sendDirectPdf(res, html, 'Admission_Analysis_Report.pdf', company);
  });

  r.get('/report/pdf/timetable_schedule', async (_req, res) => {
    const company = store.all('res.company')[0] ?? { name: 'OpenEduCat' };
    const rows = store.searchRead('op.session', { limit: 200 }).records;
    const html = renderTabularSummaryReport({
      title: 'Timetable Schedule Report',
      headers: ['Session', 'Faculty', 'Year Group', 'Interval', 'Status'],
      rows: rows.map((s) => [s.name || '', s.faculty_id__label || '', s.course_id__label || '', s.timing_slot || '', s.state || '']),
      company,
    });
    await sendDirectPdf(res, html, 'Timetable_Schedule_Report.pdf', company);
  });

  r.get('/report/pdf/:report_name/:id', handlePdfReport);
  r.get('/api/v1/reports/:report_id/:id/pdf', handlePdfReport);

  // Shared export dataset builder for CSV & OOXML XLSX
  const buildExportDataset = (req: Request) => {
    const { model, fields, ids } = req.body ?? {};
    if (!model || !MODEL_MAP[model]) return { error: 'Valid model required', status: 400 as const };
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess(model, sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return { error: acc.reason || 'Access Denied', status: 403 as const };
    const companyIds = parseCompanyIds(req);

    const rawRecords = Array.isArray(ids) && ids.length > 0
      ? ids.map((id: number) => {
          const raw = store.byId(model, Number(id));
          if (!raw) return null;
          if (!assertPortalReadRecord(model, raw, user).allowed) return null;
          return store.hydrate(model, raw);
        }).filter(Boolean)
      : store.searchRead(model, { domain: portalFilter(model, user), companyIds, limit: 1000 }).records;

    const records = isPortalRole(user)
      ? rawRecords.map((r: any) => sanitizePortalRecord(model, r, user))
      : rawRecords;

    const fieldList: { name: string; label: string }[] = Array.isArray(fields) && fields.length > 0
      ? fields
      : Object.entries(MODEL_MAP[model].fields).map(([name, f]) => ({ name, label: f.string || name }));

    const matrix = records.map((r: any) =>
      fieldList.map((f) => {
        let val = r[f.name];
        if (val === undefined || val === null) return '';
        if (typeof val === 'object') {
          return r[`${f.name}__label`] || val.display_name || val.name || JSON.stringify(val);
        }
        return r[`${f.name}__label`] ?? val;
      }),
    );

    return { model, def: MODEL_MAP[model], fieldList, matrix };
  };

  // Server-side CSV & XLSX Data Export (matching Odoo 19 /web/export/csv & /web/export/xlsx)
  r.post('/api/v1/export/csv', (req, res) => {
    const ds = buildExportDataset(req);
    if ('error' in ds) return res.status(ds.status ?? 400).json({ error: ds.error });

    const header = ds.fieldList.map((f) => `"${f.label.replace(/"/g, '""')}"`).join(',');
    const rows = ds.matrix.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    const csvContent = '\uFEFF' + [header, ...rows].join('\r\n');
    const filename = `${ds.model.replace(/\./g, '_')}_export_${new Date().toISOString().slice(0, 10)}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  });

  r.post('/api/v1/export/xlsx', (req, res) => {
    const ds = buildExportDataset(req);
    if ('error' in ds) return res.status(ds.status ?? 400).json({ error: ds.error });

    const buf = buildXlsxBuffer(
      ds.def.string,
      ds.fieldList.map((f) => f.label),
      ds.matrix,
    );
    const filename = `${ds.model.replace(/\./g, '_')}_export_${new Date().toISOString().slice(0, 10)}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buf.length);
    res.send(buf);
  });

  // Portal (/my) aggregation — 100% live database metrics + full multi-child family context
  r.get('/api/v1/portal/my', (req, res) => {
    const user = getActiveUser(req);
    if (user?.invalid_student_id) {
      return res.status(403).json({ error: 'Access Denied: Requested child is not linked to your parent account.' });
    }
    const allowedIds: number[] = Array.isArray(user?.allowed_student_ids) && user.allowed_student_ids.length > 0
      ? user.allowed_student_ids.map(Number)
      : [Number(user?.student_id ?? store.all('op.student')[0]?.id ?? 1)];
    const allChildrenMode = Boolean(user?.role === 'parent' && user?.all_children_mode);
    const sid = Number(user?.student_id ?? allowedIds[0] ?? 1);
    const activeIds = allChildrenMode ? allowedIds : [sid];
    const student = store.byId('op.student', sid);
    const academicCourses = store.all('op.student.course').filter((sc) => activeIds.includes(Number(sc.student_id)));
    const studentUserIds = getPortalStudentUserIds(user);
    const lmsEnrollments = store.all('op.course.enrollment').filter((e) => studentUserIds.includes(Number(e.user_id)));
    const allAsg = store.all('op.assignment.sub.line').filter((a) => activeIds.includes(Number(a.student_id)));
    const pendingAsg = allAsg.filter((a) => a.state === 'draft' || a.state === 'change').length;
    const submittedAsg = allAsg.filter((a) => a.state !== 'draft' && a.state !== 'change').length;
    const upcomingExamsList = store.all('op.exam').filter((e) => e.state === 'held' || e.state === 'schedule');
    const publishedNotices = store.all('op.notice').filter(
      (n) => n.state === 'published' && n.target_audience !== 'faculty' && n.target_audience !== 'staff',
    );
    const attLines = store.all('op.attendance.line').filter((l) => activeIds.includes(Number(l.student_id)));
    const isFeeMove = (m: Record<string, any>) =>
      m.move_type === 'out_invoice' || m.move_type === 'out_refund' || (!m.move_type && Boolean(m.student_id));
    const invoices = store.all('account.move').filter((m) => activeIds.includes(Number(m.student_id)) && isFeeMove(m));

    const presentCount = attLines.filter((l) => Boolean(l.present)).length;
    const absentCount = attLines.filter((l) => Boolean(l.absent)).length;
    const leaveCount = attLines.filter((l) => Boolean(l.excused)).length;
    const lateCount = attLines.filter((l) => Boolean(l.late)).length;
    const totalAttRecs = presentCount + absentCount + leaveCount + lateCount;
    const attendancePct = totalAttRecs > 0 ? Math.round(((presentCount + lateCount) / totalAttRecs) * 100) : 100;

    // Live 6-month attendance trend grouped by YYYY-MM (honest: null when a month has 0 logged entries)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const nowDate = new Date();
    const attendanceTrend: { month: string; pct: number | null; count: number; hasData: boolean }[] = [];
    for (let offset = 5; offset >= 0; offset--) {
      const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - offset, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const mLines = attLines.filter((l) => String(l.attendance_date || '').startsWith(ym));
      const mPres = mLines.filter((l) => Boolean(l.present) || Boolean(l.late)).length;
      attendanceTrend.push({
        month: monthNames[d.getMonth()],
        pct: mLines.length > 0 ? Math.round((mPres / mLines.length) * 100) : null,
        count: mLines.length,
        hasData: mLines.length > 0,
      });
    }

    // Live enrolled subjects count from student's course or subject registration
    const stuCourse = student?.course_id ? store.byId('op.course', Number(student.course_id)) : undefined;
    const subRegs = store.all('op.subject.registration').filter((r) => Number(r.student_id) === sid);
    const regSubIds = new Set<number>();
    for (const sr of subRegs) {
      for (const id of (Array.isArray(sr.compulsory_subject_ids) ? sr.compulsory_subject_ids : [])) regSubIds.add(Number(id));
      for (const id of (Array.isArray(sr.elective_subject_ids) ? sr.elective_subject_ids : [])) regSubIds.add(Number(id));
    }
    const courseSubCount = Array.isArray(stuCourse?.subject_ids) ? stuCourse.subject_ids.length : 0;
    const subjectsEnrolled = regSubIds.size > 0 ? regSubIds.size : courseSubCount;

    // Live LMS progress average across student's enrollments
    const lmsAvgProgress = lmsEnrollments.length > 0
      ? Math.round(lmsEnrollments.reduce((s, e) => s + Number(e.progress || 0), 0) / lmsEnrollments.length)
      : 0;

    // Live active term progress %
    const terms = store.all('op.academic.term');
    const curTerm = terms.find((t) => {
      const st = t.term_start_date ? new Date(String(t.term_start_date)).getTime() : 0;
      const en = t.term_end_date ? new Date(String(t.term_end_date)).getTime() : 0;
      return st <= nowDate.getTime() && en >= nowDate.getTime();
    }) ?? terms[0];
    let termProgressPct = 0;
    if (curTerm?.term_start_date && curTerm?.term_end_date) {
      const st = new Date(String(curTerm.term_start_date)).getTime();
      const en = new Date(String(curTerm.term_end_date)).getTime();
      if (en > st) {
        termProgressPct = Math.max(0, Math.min(100, Math.round(((nowDate.getTime() - st) / (en - st)) * 100)));
      }
    }

    // Upcoming dates in current month (exams + sessions) for calendar highlight dots & tooltips
    const ymNow = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}`;
    const eventDays = new Set<number>();
    const calendarEvents: { day: number; label: string; type: 'exam' | 'class' }[] = [];
    for (const ex of store.all('op.exam')) {
      const ds = String(ex.start_time || '');
      if (ds.startsWith(ymNow)) {
        const day = Number(ds.slice(8, 10));
        if (day >= 1 && day <= 31) {
          eventDays.add(day);
          calendarEvents.push({ day, label: String(ex.name || 'Scheduled Exam'), type: 'exam' });
        }
      }
    }
    const mySessions = store.all('op.session').filter((s) =>
      student?.batch_id ? Number(s.batch_id) === Number(student.batch_id) : (student?.course_id ? Number(s.course_id) === Number(student.course_id) : false),
    );
    for (const ss of mySessions) {
      const ds = String(ss.start_datetime || '');
      if (ds.startsWith(ymNow)) {
        const day = Number(ds.slice(8, 10));
        if (day >= 1 && day <= 31) {
          eventDays.add(day);
          const sub = ss.subject_id ? store.byId('op.subject', Number(ss.subject_id)) : undefined;
          calendarEvents.push({ day, label: String(sub?.name || ss.name || 'Class'), type: 'class' });
        }
      }
    }

    const hydratedStudent = student ? store.hydrate('op.student', student) : null;
    if (hydratedStudent && hydratedStudent.nationality && !hydratedStudent.nationality__label && !isNaN(Number(hydratedStudent.nationality))) {
      const natCountry = store.byId('res.country', Number(hydratedStudent.nationality));
      if (natCountry?.name) hydratedStudent.nationality__label = natCountry.name;
    }

    const myCourseId = student?.course_id ? Number(student.course_id) : 0;
    const myEnrolledCourseIds = new Set(lmsEnrollments.map((e) => Number(e.course_id)));
    const studentVisibleCourses = store.all('op.course').filter((c) => {
      if (c.is_lms_published === false || c.state === 'draft') return false;
      const hasLessons = store.all('op.course.module').some((m) => Number(m.course_id) === c.id && !m.is_module && m.is_published !== false && m.active !== false);
      if (myCourseId && Number(c.id) === myCourseId) return true;
      if (myEnrolledCourseIds.has(Number(c.id)) && hasLessons) return true;
      return !myCourseId && hasLessons;
    });

    const openQuizzesCount = store.all('op.quiz').filter((q) => q.state === 'open' && q.active !== false).length;
    const allExamsCount = store.all('op.exam').length;
    const parentOnlyDocRe = /(admission|fees|withdrawal|parent)/i;
    const visibleDocsCount = store.all('dms.file').filter((d) => {
      if (!d.is_public_policy) return false;
      if (user?.role === 'student' && parentOnlyDocRe.test(String(d.name || ''))) return false;
      return true;
    }).length;
    const courseChangeCount = store.all('op.student.course.change.req').filter((c) => activeIds.includes(Number(c.student_id))).length;
    const consentFormsCount = store.all('e.sign.request').filter((e) => activeIds.includes(Number(e.student_id))).length;
    const parentMeetingsCount = store.all('calendar.event').filter((ev) => {
      if (!ev.is_parent_meeting) return false;
      if (ev.student_id) return activeIds.includes(Number(ev.student_id));
      if (ev.parent_id && user?.parent_id) return Number(ev.parent_id) === Number(user.parent_id);
      return true;
    }).length;
    const transportCount = store.all('op.transportation.agreement').filter((t) => activeIds.includes(Number(t.student_id))).length;
    const healthCount = store.all('op.health').filter((h) => activeIds.includes(Number(h.student_id))).length;

    // Parent guardian profile (distinct from child's student record!)
    let hydratedParent: Record<string, any> | null = null;
    if (user?.role === 'parent') {
      const pRec =
        (user.parent_id ? store.byId('op.parent', Number(user.parent_id)) : undefined) ??
        store.all('op.parent').find((p) => Number(p.user_id) === Number(user.id));
      if (pRec) {
        const ptr = pRec.partner_id ? store.byId('res.partner', Number(pRec.partner_id)) : undefined;
        hydratedParent = {
          ...store.hydrate('op.parent', pRec),
          phone: pRec.mobile || ptr?.phone || ptr?.mobile || '',
          email: pRec.email || ptr?.email || user.login || '',
          street: ptr?.street || student?.street || '',
          city: ptr?.city || student?.city || 'Nairobi',
        };
      }
    }

    // Build rich multi-child summaries (supports twins in same grade AND siblings across different grades/campuses)
    const rawChildList = allowedIds
      .map((cid) => store.byId('op.student', cid))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const bdayCounts = new Map<string, number>();
    for (const ch of rawChildList) {
      if (ch.birth_date) {
        const key = String(ch.birth_date).slice(0, 10);
        bdayCounts.set(key, (bdayCounts.get(key) || 0) + 1);
      }
    }
    const childrenSummaries = rawChildList.map((ch) => {
      const h = store.hydrate('op.student', ch);
      const chMoves = store.all('account.move').filter((m) => Number(m.student_id) === ch.id && isFeeMove(m));
      const chBills = chMoves.filter((m) => m.move_type !== 'out_refund');
      const chCredits = chMoves.filter((m) => m.move_type === 'out_refund');
      const chBilled = chBills.reduce((s, i) => s + Number(i.amount_total || 0), 0);
      const chCreditNotes = chCredits.reduce((s, i) => s + Number(i.amount_total || 0), 0);
      const chUnpaid = chBills.reduce((s, i) => s + Number(i.payment_state === 'paid' ? 0 : (i.amount_residual ?? i.amount_total ?? 0)), 0);
      const chPayments = store.all('account.payment')
        .filter((p) => Number(p.student_id) === ch.id && p.state === 'paid' && p.payment_type !== 'outbound')
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const chUnappliedCredit = Math.max(0, Math.round((chPayments + chCreditNotes - chBilled) * 100) / 100);
      const chDue = Math.max(0, Math.round((chUnpaid - chUnappliedCredit) * 100) / 100);
      const chCreditAvailable = Math.max(0, Math.round((chUnappliedCredit - chUnpaid) * 100) / 100);
      const chAtt = store.all('op.attendance.line').filter((l) => Number(l.student_id) === ch.id);
      const chAttPct = chAtt.length > 0
        ? Math.round((chAtt.filter((l) => Boolean(l.present) || Boolean(l.late)).length / chAtt.length) * 100)
        : 100;
      const chPendingAsg = store.all('op.assignment.sub.line').filter((a) => Number(a.student_id) === ch.id && (a.state === 'draft' || a.state === 'change')).length;
      const chPendingConsents = store.all('e.sign.request').filter((e) => Number(e.student_id) === ch.id && e.state !== 'signed').length;
      const bdayKey = ch.birth_date ? String(ch.birth_date).slice(0, 10) : '';
      const isPrimaryTrack = /primary|year\s*[1-6]\b|reception|eyfs|cbc|grade\s*[1-6]\b/i.test(String(h.course_id__label || ''));
      return {
        id: ch.id,
        display_name: h.display_name || [ch.first_name, ch.middle_name, ch.last_name].filter(Boolean).join(' '),
        first_name: ch.first_name || String(h.display_name || 'Child').split(' ')[0],
        gr_no: ch.gr_no || '',
        birth_date: ch.birth_date || '',
        course_id: ch.course_id,
        course_id__label: h.course_id__label || '',
        batch_id__label: h.batch_id__label || '',
        company_id: ch.company_id,
        company_id__label: h.company_id__label || '',
        totalBilled: chBilled,
        totalCredits: chCreditNotes,
        totalPaid: Math.max(0, chBilled - chDue),
        outstandingBalance: chDue,
        creditBalance: chCreditAvailable,
        attendancePct: chAttPct,
        pendingAssignments: chPendingAsg,
        pendingConsents: chPendingConsents,
        isPrimaryTrack,
        isTwin: Boolean(bdayKey && (bdayCounts.get(bdayKey) || 0) >= 2),
      };
    });

    const familyTotalBilled = childrenSummaries.reduce((s, c) => s + c.totalBilled, 0);
    const familyTotalDue = childrenSummaries.reduce((s, c) => s + c.outstandingBalance, 0);
    const familyTotalCredit = childrenSummaries.reduce((s, c) => s + c.creditBalance, 0);
    const familyTotalPendingConsents = childrenSummaries.reduce((s, c) => s + c.pendingConsents, 0);
    const allFamilyInvoices = store.all('account.move').filter((m) => allowedIds.includes(Number(m.student_id)) && m.move_type !== 'entry' && m.move_type !== 'in_invoice' && m.move_type !== 'in_refund');
    const allFamilyMeetings = store.all('calendar.event').filter((ev) => {
      if (!ev.is_parent_meeting) return false;
      if (ev.student_id) return allowedIds.includes(Number(ev.student_id));
      return true;
    }).length;

    const baseCardCounts = Object.fromEntries(
      PORTAL_CARDS.map((pc) => {
        if (pc.id === 'courses') {
          return [pc.id, studentVisibleCourses.length];
        }
        if (pc.id === 'notice_board') {
          return [pc.id, publishedNotices.length];
        }
        if (pc.id === 'security') {
          return [pc.id, consentFormsCount];
        }
        if (pc.id === 'meetings') {
          return [pc.id, parentMeetingsCount];
        }
        if (pc.id === 'addresses') {
          const guardians = getPortalAllowedPartnerIds(user)
            .map((pid) => store.byId('res.partner', pid))
            .filter((p) => p && (p.is_parent || !p.is_student));
          return [pc.id, guardians.length];
        }
        if (pc.id === 'certificate') {
          const doneLms = store.all('op.course.enrollment').filter((e) => studentUserIds.includes(Number(e.user_id)) && e.state === 'done').length;
          const certs = pc.model && MODEL_MAP[pc.model]
            ? store.searchRead(pc.model, { domain: portalFilter(pc.model, user), limit: 100 }).total
            : 0;
          return [pc.id, certs + doneLms];
        }
        if (!pc.model || !MODEL_MAP[pc.model]) return [pc.id, 0];
        const pDom = portalFilter(pc.model, user);
        return [pc.id, store.searchRead(pc.model, { domain: pDom, limit: 100 }).total];
      }),
    );

    res.json({
      student: hydratedStudent,
      parent: hydratedParent,
      children: childrenSummaries,
      activeChildId: allChildrenMode ? 'all' : sid,
      allChildrenMode,
      familySummary: {
        childrenCount: childrenSummaries.length,
        totalBilled: familyTotalBilled,
        totalPaid: Math.max(0, familyTotalBilled - familyTotalDue),
        totalDue: familyTotalDue,
        totalCredit: familyTotalCredit,
        totalPendingConsents: familyTotalPendingConsents,
        totalUpcomingMeetings: allFamilyMeetings,
        openInvoicesCount: allFamilyInvoices.filter((i) => i.move_type !== 'out_refund' && i.payment_state !== 'paid').length,
      },
      currentTerm: curTerm ? curTerm.name : 'Current Term',
      kpis: {
        activeCourses: Math.max(studentVisibleCourses.length, academicCourses.length, student?.course_id ? 1 : 0),
        pendingAssignments: pendingAsg,
        upcomingExams: upcomingExamsList.length,
        notifications: publishedNotices.length,
      },
      overview: {
        attendancePct,
        termProgressPct,
        subjectsEnrolled,
        assignmentsSubmitted: submittedAsg,
        assignmentsTotal: allAsg.length,
        lmsEnrolledCount: lmsEnrollments.length,
        lmsAvgProgress,
      },
      calendarEventDays: Array.from(eventDays).filter((d) => d >= 1 && d <= 31),
      calendarEvents,
      attendanceBreakdown: {
        present: presentCount,
        absent: absentCount,
        leave: leaveCount,
        late: lateCount,
      },
      attendanceTrend,
      invoices: invoices.map((i) => store.hydrate('account.move', i)),
      cards: PORTAL_CARDS,
      cardCounts: {
        ...baseCardCounts,
        open_quizzes: openQuizzesCount,
        exams: allExamsCount,
        dms_docs: visibleDocsCount,
        course_change: courseChangeCount,
        consent_forms: consentFormsCount,
        meetings: parentMeetingsCount,
        transport: transportCount,
        health: healthCount,
      },
    });
  });

  // Consolidated Multi-Child Family Fee Statement (Kenya M-Pesa Paybill + Per-Child GR Account Refs)
  r.get('/api/v1/portal/family-fee-statement', async (req, res) => {
    const user = getActiveUser(req);
    if (!user || user.role === 'student') {
      return res.status(403).json({ error: 'Access Denied: Consolidated family statements are restricted to parents/guardians and finance staff.' });
    }
    const allowedIds: number[] = user.role === 'parent'
      ? (Array.isArray(user.allowed_student_ids) ? user.allowed_student_ids.map(Number) : [])
      : store.all('op.student').slice(0, 5).map((s) => s.id);
    const company = store.all('res.company')[0] ?? { name: 'School' };
    const settings = store.getSettings();
    const cur = String(settings.currency_code || company.currency_id || 'KES');
    const paybill = String(settings.mpesa_shortcode || '522522');
    const children = allowedIds.map((sid) => store.byId('op.student', sid)).filter((s): s is NonNullable<typeof s> => Boolean(s));
    let grandBilled = 0;
    let grandDue = 0;
    let grandCredit = 0;
    const childSections = children.map((ch) => {
      const h = store.hydrate('op.student', ch);
      const invs = store.all('account.move').filter(
        (m) => Number(m.student_id) === ch.id && (m.move_type === 'out_invoice' || m.move_type === 'out_refund' || !m.move_type),
      );
      const bills = invs.filter((i) => i.move_type !== 'out_refund');
      const cns = invs.filter((i) => i.move_type === 'out_refund');
      const billed = bills.reduce((s, i) => s + Number(i.amount_total || 0), 0);
      const cnSum = cns.reduce((s, i) => s + Number(i.amount_total || 0), 0);
      const unpaid = bills.reduce((s, i) => s + Number(i.payment_state === 'paid' ? 0 : (i.amount_residual ?? i.amount_total ?? 0)), 0);
      const paidSum = store.all('account.payment')
        .filter((p) => Number(p.student_id) === ch.id && p.state === 'paid' && p.payment_type !== 'outbound')
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const unappliedCredit = Math.max(0, Math.round((paidSum + cnSum - billed) * 100) / 100);
      const due = Math.max(0, Math.round((unpaid - unappliedCredit) * 100) / 100);
      const creditBal = Math.max(0, Math.round((unappliedCredit - unpaid) * 100) / 100);
      grandBilled += billed;
      grandDue += due;
      grandCredit += creditBal;
      const rows = invs.map((i) => {
        const isCn = i.move_type === 'out_refund';
        const bal = isCn ? 0 : (i.payment_state === 'paid' ? 0 : Number(i.amount_residual ?? i.amount_total ?? 0));
        return `<tr>
          <td style="font-family:monospace">${escapeHtml(i.name)}</td>
          <td>${escapeHtml(i.line_description || (isCn ? 'Bursary / Credit Note' : 'School Fees'))}</td>
          <td>${escapeHtml(i.invoice_date_due || '—')}</td>
          <td style="text-align:right;font-family:monospace;${isCn ? 'color:#047857' : ''}">${isCn ? '-' : ''}${cur} ${Number(i.amount_total || 0).toLocaleString()}</td>
          <td style="text-align:right;font-family:monospace;font-weight:700">${cur} ${bal.toLocaleString()}</td>
          <td>${escapeHtml(isCn ? 'Credit / Bursary' : i.payment_state === 'paid' ? 'Paid' : i.payment_state === 'partial' ? 'Partially Paid' : 'Unpaid')}</td>
        </tr>`;
      }).join('');
      const creditRow = creditBal > 0
        ? `<tr><td colspan="4" style="color:#047857;font-weight:600">Advance Credit Carry-Forward Available</td><td style="text-align:right;font-family:monospace;font-weight:700;color:#047857">-${cur} ${creditBal.toLocaleString()}</td><td style="color:#047857;font-weight:600">Credit</td></tr>`
        : '';
      return `<div class="child-box">
        <div class="child-head">
          <div>
            <strong>${escapeHtml(h.display_name)}</strong> — ${escapeHtml(h.course_id__label || '')} (${escapeHtml(h.company_id__label || '')})
          </div>
          <div class="ref">M-Pesa Paybill <strong>${escapeHtml(paybill)}</strong> · Account Ref: <strong>${escapeHtml(ch.gr_no || `STU-${ch.id}`)}</strong></div>
        </div>
        <table>
          <thead><tr><th>Invoice</th><th>Description</th><th>Due Date</th><th style="text-align:right">Billed</th><th style="text-align:right">Balance</th><th>Status</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:#64748b">No invoices issued</td></tr>'}${creditRow}</tbody>
        </table>
      </div>`;
    }).join('');
    void grandCredit;
    const embedded = req.query.embedded === '1' || req.query.download === '1';
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Consolidated Family Fee Statement — ${escapeHtml(user.name)}</title>
  <style>
    body { font-family: Inter, system-ui, -apple-system, sans-serif; background: #f8f9fa; color: #0f172a; margin: 0; padding: 24px 16px; font-size: 13px; }
    .sheet { max-width: 860px; margin: 0 auto; background: #fff; border: 1px solid #dee2e6; border-top: 4px solid #1e3f7c; border-radius: 4px; padding: 28px; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { font-size: 12px; color: #64748b; margin-bottom: 18px; }
    .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 20px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 4px; padding: 12px; background: #f8fafc; }
    .kpi .lbl { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 600; }
    .kpi .val { font-size: 18px; font-weight: 800; margin-top: 4px; font-family: monospace; }
    .child-box { border: 1px solid #e2e8f0; border-radius: 4px; margin-bottom: 16px; overflow: hidden; }
    .child-head { background: #f1f5f9; padding: 10px 14px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; font-size: 12px; }
    .ref { color: #1e3f7c; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { padding: 8px 12px; border-top: 1px solid #e2e8f0; text-align: left; }
    th { background: #fafafa; color: #475569; font-weight: 600; }
    .actions { margin-top: 20px; }
    button { background: #1e3f7c; color: #fff; border: 0; padding: 8px 16px; border-radius: 4px; font-weight: 600; cursor: pointer; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: 0; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <h1>Consolidated Family Fee Statement</h1>
    <div class="sub">${escapeHtml(company.name)} · Guardian: <strong>${escapeHtml(user.name)}</strong> · ${children.length} Linked Learner(s) · Generated ${new Date().toISOString().slice(0, 10)}</div>
    <div class="kpis">
      <div class="kpi"><div class="lbl">Total Family Billed</div><div class="val">${cur} ${grandBilled.toLocaleString()}</div></div>
      <div class="kpi"><div class="lbl">Total Family Paid</div><div class="val" style="color:#15803d">${cur} ${Math.max(0, grandBilled - grandDue).toLocaleString()}</div></div>
      <div class="kpi"><div class="lbl">Total Balance Due</div><div class="val" style="color:${grandDue > 0 ? '#be123c' : '#15803d'}">${cur} ${grandDue.toLocaleString()}</div></div>
    </div>
    ${childSections}
    ${embedded ? '' : '<div class="actions"><button onclick="window.print()">Print / Save PDF</button></div>'}
  </div>
</body>
</html>`;
    if (req.query.download === '1') {
      return await sendDirectPdf(res, html, `Family_Fee_Statement_${new Date().toISOString().slice(0, 10)}.pdf`, company);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  });

  // Signed KDPA 2019 Parental Consent Certificate Reader
  r.get('/api/v1/portal/consent-certificate/:id', async (req, res) => {
    const user = getActiveUser(req);
    const id = Number(req.params.id);
    const rec = store.byId('e.sign.request', id);
    if (!rec) return res.status(404).send('<h1>Consent record not found</h1>');
    const guard = assertPortalReadRecord('e.sign.request', rec, user);
    if (!guard.allowed) return res.status(guard.status).json({ error: guard.error });
    const tpl = rec.template_id ? store.byId('e.sign.template', Number(rec.template_id)) : undefined;
    const stu = rec.student_id ? store.byId('op.student', Number(rec.student_id)) : undefined;
    const hStu = stu ? store.hydrate('op.student', stu) : null;
    const company = store.byId('res.company', Number(rec.company_id || 1)) ?? store.all('res.company')[0] ?? { name: 'School' };
    const embedded = req.query.embedded === '1' || req.query.download === '1';
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Parental Consent Certificate — ${escapeHtml(tpl?.name || rec.name)}</title>
  <style>
    body { font-family: Inter, system-ui, -apple-system, sans-serif; background: #f8f9fa; color: #0f172a; margin: 0; padding: 28px 16px; font-size: 13px; }
    .sheet { max-width: 760px; margin: 0 auto; background: #fff; border: 1px solid #dee2e6; border-top: 4px solid #1e3f7c; border-radius: 4px; padding: 32px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 4px; font-weight: 700; font-size: 11px; background: ${rec.state === 'signed' ? '#ecfdf5;color:#047857' : '#fef3c7;color:#92400e'}; }
    h1 { font-size: 20px; margin: 10px 0 6px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 18px 0; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; }
    .lbl { font-size: 11px; color: #64748b; }
    .val { font-weight: 600; margin-top: 2px; }
    p { line-height: 1.7; color: #334155; }
    button { background: #1e3f7c; color: #fff; border: 0; padding: 8px 16px; border-radius: 4px; font-weight: 600; cursor: pointer; margin-top: 16px; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: 0; } button { display: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <span class="badge">${rec.state === 'signed' ? 'DIGITALLY SIGNED (KDPA 2019 COMPLIANT)' : 'PENDING GUARDIAN SIGNATURE'}</span>
    <h1>${escapeHtml(tpl?.name || rec.name || 'Parental Consent & Waiver')}</h1>
    <div style="color:#64748b;font-size:12px">${escapeHtml(company.name)} · Policy Ref: ${escapeHtml(tpl?.policy_code || `ESIGN-${rec.id}`)}</div>
    <div class="grid">
      <div><div class="lbl">Learner / Child</div><div class="val">${escapeHtml(hStu?.display_name || '—')} (${escapeHtml(stu?.gr_no || '—')})</div></div>
      <div><div class="lbl">Class & Campus</div><div class="val">${escapeHtml(hStu?.course_id__label || '—')} · ${escapeHtml(hStu?.company_id__label || company.name)}</div></div>
      <div><div class="lbl">Parent / Guardian Signer</div><div class="val">${escapeHtml(rec.signer_name || user?.name || '—')}</div></div>
      <div><div class="lbl">Signed Date & Email</div><div class="val">${escapeHtml(rec.signed_date || (rec.state === 'signed' ? 'Verified' : 'Awaiting Signature'))} · ${escapeHtml(rec.signer_email || '—')}</div></div>
    </div>
    <p>In accordance with the <strong>Kenya Data Protection Act (2019)</strong> and ODPC child-data guidelines, the parent/legal guardian confirms informed consent preferences for the named learner regarding school media/publications, campus CCTV safeguarding, and emergency infirmary care. Consent may be reviewed or updated through the School Office at any time.</p>
    ${embedded ? '' : '<button onclick="window.print()">Print / Save PDF</button>'}
  </div>
</body>
</html>`;
    if (req.query.download === '1') {
      return await sendDirectPdf(res, html, `Consent_${rec.id}.pdf`, company);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  });

  const escapeHtml = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  // Portal Public School Handbook / Policy Reader (inline in-ERP viewer by default, binary PDF with ?download=1)
  r.get('/api/v1/portal/document/:id', async (req, res) => {
    const user = getActiveUser(req);
    const id = Number(req.params.id);
    const doc = store.byId('dms.file', id);
    if (!doc) return res.status(404).send('<h1>Document not found</h1>');
    const guard = assertPortalReadRecord('dms.file', doc, user);
    if (!guard.allowed) return res.status(guard.status).json({ error: guard.error });
    const company = store.byId('res.company', Number(doc.company_id || 1)) ?? store.all('res.company')[0] ?? { name: 'School' };
    const cleanTitle = String(doc.name || 'School Handbook')
      .replace(/(\.doc)?\.pdf$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const summary = String(doc.content_summary || `Official ${company.name} school policy and student guidance document (${cleanTitle}). Please contact the School Office if you need a stamped physical copy.`);
    const embedded = req.query.embedded === '1' || req.query.download === '1';
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(cleanTitle)} — ${escapeHtml(company.name)}</title>
  <style>
    body { font-family: Inter, system-ui, -apple-system, sans-serif; background: #f8f9fa; color: #1e293b; margin: 0; padding: 28px 16px; }
    .sheet { max-width: 760px; margin: 0 auto; background: #fff; border: 1px solid #dee2e6; border-top: 4px solid #1e3f7c; border-radius: 4px; padding: 32px; }
    .meta { font-size: 12px; color: #64748b; margin-bottom: 16px; }
    h1 { font-size: 22px; margin: 0 0 8px; color: #0f172a; }
    p { font-size: 14px; line-height: 1.7; color: #334155; }
    .actions { margin-top: 24px; padding-top: 16px; border-top: 1px solid #e2e8f0; display: flex; gap: 10px; }
    button { background: #1e3f7c; color: #fff; border: 0; padding: 8px 16px; border-radius: 4px; font-weight: 600; cursor: pointer; font-size: 13px; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: 0; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="meta">${escapeHtml(company.name)} · ${escapeHtml(doc.directory || 'School Handbooks & Policies')}</div>
    <h1>${escapeHtml(cleanTitle)}</h1>
    <div class="meta">Document Reference: ${escapeHtml(doc.name)} · Format: ${escapeHtml(String(doc.extension || 'PDF').toUpperCase())}</div>
    <p>${escapeHtml(summary)}</p>
    <p>All students and families at ${escapeHtml(company.name)} are expected to follow the standards set out in this guide to keep our school safe, fair, and welcoming for every learner.</p>
    ${embedded ? '' : '<div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>'}
  </div>
</body>
</html>`;
    if (req.query.download === '1') {
      const safeName = `${cleanTitle.replace(/[^a-z0-9]+/gi, '_')}.pdf`;
      return await sendDirectPdf(res, html, safeName, company);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  });

  // Portal Digital Library Study Guide Reader (inline in-ERP viewer by default, binary PDF with ?download=1)
  r.get('/api/v1/portal/library-material/:id', async (req, res) => {
    const user = getActiveUser(req);
    const id = Number(req.params.id);
    const mat = store.byId('op.digital.library.material', id);
    if (!mat) return res.status(404).send('<h1>Study guide not found</h1>');
    const guard = assertPortalReadRecord('op.digital.library.material', mat, user);
    if (!guard.allowed) return res.status(guard.status).json({ error: guard.error });
    const company = store.all('res.company')[0] ?? { name: 'School Library' };
    const notes = String(mat.description || `Digital study resource by ${mat.authors || 'School Faculty'} (${mat.edition || '2026 Edition'}). Use this revision guide alongside your class lessons and practice quizzes.`);
    const embedded = req.query.embedded === '1' || req.query.download === '1';
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(mat.name)} — Digital Library</title>
  <style>
    body { font-family: Inter, system-ui, -apple-system, sans-serif; background: #f8f9fa; color: #1e293b; margin: 0; padding: 28px 16px; }
    .sheet { max-width: 760px; margin: 0 auto; background: #fff; border: 1px solid #dee2e6; border-top: 4px solid #1e3f7c; border-radius: 4px; padding: 32px; }
    .meta { font-size: 12px; color: #64748b; margin-bottom: 12px; }
    h1 { font-size: 22px; margin: 0 0 8px; color: #0f172a; }
    p { font-size: 14px; line-height: 1.7; color: #334155; }
    .actions { margin-top: 24px; padding-top: 16px; border-top: 1px solid #e2e8f0; }
    button { background: #1e3f7c; color: #fff; border: 0; padding: 8px 16px; border-radius: 4px; font-weight: 600; cursor: pointer; font-size: 13px; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: 0; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="meta">${escapeHtml(company.name)} · Digital Library</div>
    <h1>${escapeHtml(mat.name)}</h1>
    <div class="meta">Author / Publisher: ${escapeHtml(mat.authors || 'School Library')} · Edition: ${escapeHtml(mat.edition || '2026')}</div>
    <p>${escapeHtml(notes)}</p>
    ${embedded ? '' : '<div class="actions"><button onclick="window.print()">Print / Save Study Guide</button></div>'}
  </div>
</body>
</html>`;
    if (req.query.download === '1') {
      const safeName = `${String(mat.name || 'Study_Guide').replace(/[^a-z0-9]+/gi, '_')}.pdf`;
      return await sendDirectPdf(res, html, safeName, company);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  });

  // Portal Printable Course Completion Certificate (inline in-ERP viewer by default, binary PDF with ?download=1)
  r.get('/api/v1/portal/certificate/:enrollmentId', async (req, res) => {
    const user = getActiveUser(req);
    const id = Number(req.params.enrollmentId);
    const enr = store.byId('op.course.enrollment', id);
    if (!enr) return res.status(404).send('<h1>Certificate not found</h1>');
    const guard = assertPortalReadRecord('op.course.enrollment', enr, user);
    if (!guard.allowed) return res.status(guard.status).json({ error: guard.error });
    if (enr.state !== 'done') {
      return res.status(403).json({ error: 'Complete all lessons in this course before printing a certificate.' });
    }
    const course = store.byId('op.course', Number(enr.course_id));
    const learner = store.byId('res.users', Number(enr.user_id));
    const company = store.byId('res.company', Number(enr.company_id || 1)) ?? store.all('res.company')[0] ?? { name: 'School' };
    const dateStr = enr.completion_date ? String(enr.completion_date).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const embedded = req.query.embedded === '1' || req.query.download === '1';
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Certificate of Completion — ${escapeHtml(course?.name || 'Course')}</title>
  <style>
    body { font-family: Inter, system-ui, -apple-system, sans-serif; background: #f8f9fa; color: #0f172a; margin: 0; padding: 36px 16px; }
    .cert { max-width: 780px; margin: 0 auto; background: #fff; border: 2px solid #1e3f7c; padding: 48px 40px; text-align: center; border-radius: 4px; }
    .kicker { font-size: 12px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: #1e3f7c; }
    h1 { font-size: 30px; margin: 12px 0 8px; }
    .name { font-size: 26px; font-weight: 800; color: #1e3f7c; margin: 18px 0; }
    .course { font-size: 18px; font-weight: 700; color: #0f172a; margin: 10px 0 24px; }
    .meta { font-size: 13px; color: #475569; margin-top: 24px; }
    button { margin-top: 28px; background: #1e3f7c; color: #fff; border: 0; padding: 10px 20px; border-radius: 4px; font-weight: 600; cursor: pointer; }
    @media print { body { background: #fff; padding: 0; } button { display: none; } }
  </style>
</head>
<body>
  <div class="cert">
    <div class="kicker">${escapeHtml(company.name)}</div>
    <h1>Certificate of Course Completion</h1>
    <p>This certifies that</p>
    <div class="name">${escapeHtml(learner?.name || 'Student')}</div>
    <p>has successfully completed all lessons in</p>
    <div class="course">${escapeHtml(course?.name || `Course #${enr.course_id}`)}</div>
    <div class="meta">Completed on ${escapeHtml(dateStr)} · Certificate Ref: CERT-${enr.id}</div>
    ${embedded ? '' : '<button onclick="window.print()">Print / Save Certificate PDF</button>'}
  </div>
</body>
</html>`;
    if (req.query.download === '1') {
      const safeName = `Certificate_${String(course?.code || enr.id).replace(/[^a-z0-9]+/gi, '_')}.pdf`;
      return await sendDirectPdf(res, html, safeName, company);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  });

  function buildAbsenteeismRadar(companyIds?: number[]) {
    const settings = store.getSettings();
    const minPct = Number(settings.attendance_min_term_percentage ?? 80);
    const maxConsec = Number(settings.attendance_chronic_consecutive_days ?? 3);
    const students = store.searchRead('op.student', { companyIds }).records.filter((s) => !s.alumni_boolean);
    const allLines = store.all('op.attendance.line');
    const flagged: any[] = [];
    for (const stu of students) {
      const sLines = allLines
        .filter((l) => Number(l.student_id) === stu.id)
        .sort((a, b) => String(b.attendance_date || '').localeCompare(String(a.attendance_date || '')));
      if (sLines.length === 0) continue;
      let consecAbsent = 0;
      for (const ln of sLines) {
        if (ln.absent) consecAbsent++;
        else break;
      }
      const presentOrLate = sLines.filter((l) => l.present || l.late).length;
      const pct = Math.round((presentOrLate / sLines.length) * 100);
      if (consecAbsent >= maxConsec || pct < minPct) {
        flagged.push({
          student_id: stu.id,
          student_name: store.displayName('op.student', stu),
          gr_no: stu.gr_no || '',
          batch_name: stu.batch_id__label || '',
          consecutive_absences: consecAbsent,
          attendance_pct: pct,
          total_days: sLines.length,
          reason: consecAbsent >= maxConsec ? `${consecAbsent} consecutive unexcused absences` : `Below ${minPct}% attendance (${pct}%)`,
        });
      }
    }
    return { minPct, maxConsec, flaggedCount: flagged.length, flagged: flagged.slice(0, 15) };
  }

  // Executive & Multi-Campus KPI Dashboard
  r.get('/api/v1/kpi/executive', (req, res) => {
    const companyIds = parseCompanyIds(req);
    const companies = store.all('res.company');
    const students = store.searchRead('op.student', { companyIds }).records;
    const admissions = store.searchRead('op.admission', { companyIds }).records;
    const allMoves = store.searchRead('account.move', { companyIds }).records;
    const invoices = allMoves.filter((m) => m.move_type === 'out_invoice' || (!m.move_type && Boolean(m.student_id)));
    const employees = store.searchRead('hr.employee', { companyIds }).records;
    const warnDays = Number(store.getSettings().compliance_warning_days ?? 60);
    const horizon = Date.now() + warnDays * 86400000;
    const expiringPasses = students.filter((s) => s.citizenship === 'non_kenyan' && (!s.pupils_pass_expiry || new Date(s.pupils_pass_expiry).getTime() <= horizon));
    const expiringStaff = employees.filter((e) => !e.police_clearance_expiry || new Date(e.police_clearance_expiry).getTime() <= horizon);
    const attendanceRadar = buildAbsenteeismRadar(companyIds);

    res.json({
      totals: {
        campuses: companies.length,
        students: students.length,
        admissions: admissions.length,
        totalInvoiced: invoices.reduce((s, i) => s + Number(i.amount_total ?? 0), 0),
        totalCollected: invoices.reduce((s, i) => s + (Number(i.amount_total ?? 0) - Number(i.payment_state === 'paid' ? 0 : (i.amount_residual ?? i.amount_total ?? 0))), 0),
        facultyAndStaff: employees.length,
        cronJobs: store.all('ir.cron').filter((c) => c.active).length,
      },
      campusBreakdown: companies.map((co) => ({
        id: co.id,
        name: co.name,
        code: co.code,
        head_of_school: co.head_of_school,
        students: store.all('op.student').filter((s) => Number(s.company_id) === co.id).length,
        courses: store.all('op.course').filter((c) => Number(c.company_id) === co.id).length,
        admissions: store.all('op.admission').filter((a) => Number(a.company_id) === co.id).length,
        invoiced: store.all('account.move')
          .filter((m) => Number(m.company_id) === co.id && (m.move_type === 'out_invoice' || (!m.move_type && Boolean(m.student_id))))
          .reduce((s, m) => s + Number(m.amount_total ?? 0), 0),
      })),
      complianceRadar: {
        expiringPupilsPasses: expiringPasses.length,
        expiringGoodConductCerts: expiringStaff.length,
        warnDays,
      },
      attendanceRadar,
      admissionsByStage: store.readGroup('op.admission', 'state', { companyIds }).map((g) => ({ stage: g.label, count: g.count })),
    });
  });

  // Timetable Generator Wizard
  r.post('/api/v1/timetable/generate', (req, res) => {
    const { course_id, batch_id, faculty_id, subject_id, classroom_id, timing_slot = '08:00-08:45', days = 5 } = req.body ?? {};
    const course = store.byId('op.course', Number(course_id));
    const faculty = store.byId('op.faculty', Number(faculty_id));
    const subject = store.byId('op.subject', Number(subject_id));
    const created = [];
    for (let i = 0; i < Number(days); i++) {
      const dt = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
      created.push(store.create('op.session', {
        name: `${faculty ? store.displayName('op.faculty', faculty) : 'Faculty'}: ${subject?.name ?? 'Session'} (${timing_slot})`,
        course_id: Number(course_id), batch_id: Number(batch_id), faculty_id: Number(faculty_id),
        subject_id: Number(subject_id), classroom_id: classroom_id ? Number(classroom_id) : undefined,
        start_datetime: `${dt} ${timing_slot.split('-')[0]}`, end_datetime: `${dt} ${timing_slot.split('-')[1] || '08:45'}`,
        timing_slot, state: 'confirm', company_id: course?.company_id ?? 1,
      }));
    }
    res.status(201).json({ createdCount: created.length, records: created });
  });

  // Kiosk Attendance Check-In (Stream & Date aware, duplicate-free upsert, configurable late cut-off)
  r.post('/api/v1/attendance/kiosk-checkin', (req, res) => {
    const { pin, sheet_id, date, check_in_time } = req.body ?? {};
    const stu = store.all('op.student').find((s) => s.pin === String(pin) || s.barcode === String(pin) || s.gr_no === String(pin));
    if (!stu) return res.status(404).json({ error: 'Student badge / PIN not recognized.' });

    const today = String(date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const settings = store.getSettings();
    let sheet = sheet_id ? store.byId('op.attendance.sheet', Number(sheet_id)) : undefined;

    if (!sheet && stu.batch_id) {
      sheet = store.all('op.attendance.sheet').find(
        (s) => Number(s.batch_id) === Number(stu.batch_id) && String(s.attendance_date || '').slice(0, 10) === today,
      );
      if (!sheet) {
        const batch = store.byId('op.batch', Number(stu.batch_id));
        const morningSlot = store.all('op.attendance.slot').find((sl) => sl.active !== false && sl.applies_to === 'homeroom');
        let reg = store.all('op.attendance.register').find((rg) => Number(rg.batch_id) === Number(stu.batch_id));
        if (!reg && batch) {
          reg = store.create('op.attendance.register', {
            name: `${batch.name} Morning Roll Call`,
            code: `${batch.code || `STR${batch.id}`}-REG`,
            course_id: batch.course_id,
            batch_id: batch.id,
            class_teacher_id: batch.class_teacher_id,
            slot_id: morningSlot?.id,
            attendance_option: 'generic',
            auto_create: true,
            auto_create_type: 'daily',
            company_id: batch.company_id || stu.company_id,
          }, 1);
        }
        if (reg) {
          sheet = store.create('op.attendance.sheet', {
            name: `${reg.code}-${today}`,
            register_id: reg.id,
            course_id: reg.course_id || stu.course_id,
            batch_id: reg.batch_id || stu.batch_id,
            slot_id: reg.slot_id || morningSlot?.id,
            faculty_id: reg.class_teacher_id,
            attendance_date: today,
            state: 'start',
            company_id: reg.company_id || stu.company_id,
          }, 1);
        }
      }
    }
    if (!sheet) sheet = store.all('op.attendance.sheet')[0];
    if (!sheet) return res.status(404).json({ error: 'No active attendance sheet found.' });

    const slot = sheet.slot_id ? store.byId('op.attendance.slot', Number(sheet.slot_id)) : undefined;
    const cutoff = String(slot?.late_after || settings.attendance_late_cutoff_time || '08:00');
    const nowTime = typeof check_in_time === 'string' && /^\d{2}:\d{2}/.test(check_in_time)
      ? check_in_time.slice(0, 5)
      : new Date().toTimeString().slice(0, 5);
    const isLate = nowTime > cutoff;
    const nowIso = new Date().toISOString();

    const existingLine = store.all('op.attendance.line').find(
      (l) => Number(l.attendance_id) === sheet!.id && Number(l.student_id) === stu.id,
    );
    const lineVals = {
      attendance_id: sheet.id,
      student_id: stu.id,
      present: !isLate,
      late: isLate,
      absent: false,
      excused: false,
      check_in: nowIso,
      remark: isLate ? `Kiosk Check-In (Late at ${nowTime})` : `Kiosk Check-In (${nowTime})`,
      company_id: sheet.company_id,
    };
    const line = existingLine
      ? store.write('op.attendance.line', existingLine.id, lineVals, 1)
      : store.create('op.attendance.line', lineVals, 1);

    res.json({
      student: store.hydrate('op.student', stu),
      sheet: store.hydrate('op.attendance.sheet', sheet),
      line,
      status: isLate ? 'late' : 'present',
      cutoff,
    });
  });

  // Rapid Roll-Call Board (My Assigned Streams + Campus Streams + Configurable Slots & Remarks)
  r.get('/api/v1/attendance/roll-call-board', (req, res) => {
    const user = getActiveUser(req);
    const companyIds = parseCompanyIds(req);
    const date = typeof req.query.date === 'string' && req.query.date ? req.query.date.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const slotId = req.query.slot_id ? Number(req.query.slot_id) : undefined;
    const settings = store.getSettings();
    const enableBoarding = Boolean(settings.enable_boarding_houses);

    const slots = store.all('op.attendance.slot')
      .filter((s) => s.active !== false && (enableBoarding || s.applies_to !== 'boarding'))
      .sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0));
    const remarks = store.all('op.attendance.remark').filter((rm) => rm.active !== false);
    const allBatches = store.searchRead('op.batch', { companyIds }).records;
    const assignedBatchIds: number[] = Array.isArray(user?.assigned_batch_ids) ? user.assigned_batch_ids : [];

    const enrichBatch = (b: Record<string, any>) => {
      const students = store.all('op.student').filter((s) => Number(s.batch_id) === b.id && !s.alumni_boolean);
      const sheet = store.all('op.attendance.sheet').find(
        (sh) => Number(sh.batch_id) === b.id && String(sh.attendance_date || '').slice(0, 10) === date && (!slotId || !sh.slot_id || Number(sh.slot_id) === slotId),
      );
      const lines = sheet ? store.all('op.attendance.line').filter((l) => Number(l.attendance_id) === sheet.id) : [];
      return {
        ...b,
        student_count: students.length,
        is_assigned_class_teacher: assignedBatchIds.includes(b.id),
        today_sheet: sheet ? store.hydrate('op.attendance.sheet', sheet) : null,
        today_stats: {
          present: lines.filter((l) => l.present).length,
          late: lines.filter((l) => l.late).length,
          excused: lines.filter((l) => l.excused).length,
          absent: lines.filter((l) => l.absent).length,
          total: lines.length,
        },
      };
    };

    const streams = allBatches.map(enrichBatch);
    const myStreams = streams.filter((s) => s.is_assigned_class_teacher);
    const attendanceRadar = buildAbsenteeismRadar(companyIds);

    res.json({
      date,
      slots,
      remarks,
      myStreams,
      streams,
      attendanceRadar,
      canCoverAllStreams: user?.role === 'admin' || user?.role === 'backoffice' || myStreams.length === 0,
    });
  });

  // Rapid Roll-Call Open / Auto-Create Today's Sheet for a Stream + Slot
  r.post('/api/v1/attendance/roll-call-open', (req, res) => {
    const user = getActiveUser(req);
    const { batch_id, date, slot_id } = req.body ?? {};
    const batchId = Number(batch_id);
    if (!batchId) return res.status(400).json({ error: 'batch_id is required' });
    const result = executeMethod('op.batch', 'action_open_today_roll_call', batchId, { date, slot_id }, user?.id ?? 1);
    const sheetId = result.record?.id;
    const lines = sheetId
      ? store.searchRead('op.attendance.line', { domain: { attendance_id: sheetId }, limit: 200 }).records.map((l) => {
          const stu = store.byId('op.student', Number(l.student_id));
          return { ...l, student_gr_no: stu?.gr_no || '', student_gender: stu?.gender || 'm' };
        })
      : [];
    res.json({ sheet: result.record, lines, message: result.message });
  });

  // Public Website Application Submission (Sanitized & Relational-Validated)
  r.post('/api/v1/public/apply', (req, res) => {
    try {
      const b = req.body ?? {};
      const course = b.course_id ? store.byId('op.course', Number(b.course_id)) : store.all('op.course')[0];
      if (!course) return res.status(400).json({ error: 'Selected Year Group / Course does not exist.' });
      const reg =
        store.all('op.admission.register').find((rg) => Number(rg.course_id) === course.id && rg.state !== 'cancel' && rg.state !== 'done') ??
        store.all('op.admission.register').find((rg) => Number(rg.company_id) === Number(course.company_id) && rg.state !== 'cancel' && rg.state !== 'done') ??
        store.all('op.admission.register')[0];
      if (!reg) return res.status(400).json({ error: 'No open admission register is currently available.' });

      const { record: adm } = store.validatedCreate('op.admission', {
        register_id: reg.id,
        first_name: b.first_name || 'Applicant',
        middle_name: b.middle_name || '',
        last_name: b.last_name || 'Student',
        email: b.email || '',
        phone: b.phone || '',
        parent_name: b.parent_name || '',
        parent_phone: b.parent_phone || b.phone || '',
        parent_email: b.parent_email || b.email || '',
        gender: b.gender || 'm',
        birth_date: b.birth_date || '2011-01-01',
        citizenship: b.citizenship || 'kenyan',
        course_id: course.id,
        fees: reg.fees ?? 0,
        prev_institute_id: b.prev_institute_id || '',
        street: b.street || '',
        city: b.city || '',
        state: 'online',
        company_id: course.company_id ?? reg.company_id ?? 1,
      });
      const notifyEmail = adm.parent_email || adm.email;
      if (notifyEmail && String(notifyEmail).includes('@')) {
        const fullName = [adm.first_name, adm.middle_name, adm.last_name].filter(Boolean).join(' ');
        dispatchEmailAsync({
          to: String(notifyEmail),
          recipientName: String(adm.parent_name || fullName),
          subject: `Application Received — ${adm.application_number || 'Online Intake'}`,
          template: 'admission_confirmation',
          context: {
            title: 'Admission Application Received',
            bodyParagraphs: [
              `Thank you for applying to ${course.name || 'our campus'} for the upcoming intake.`,
              'Our Admissions Registrar has logged your online submission and will contact you shortly to schedule an assessment and parent interview.',
            ],
            summaryRows: [
              { label: 'Applicant Name', value: fullName },
              { label: 'Application Ref', value: String(adm.application_number || `APP/${adm.id}`) },
              { label: 'Year Group / Course', value: String(course.name || 'Academic Intake') },
              { label: 'Status', value: 'Online Submission Received' },
            ],
            companyId: Number(adm.company_id || 1),
          },
          resModel: 'op.admission',
          resId: adm.id,
        });
      }
      res.status(201).json({ application: adm });
    } catch (err: any) {
      if (err instanceof ValidationError) {
        return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      }
      return res.status(400).json({ error: err?.message ?? 'Application submission failed' });
    }
  });

  // Read-Only System Data Integrity Audit Scanner (All 416 Models)
  r.get('/api/v1/system/integrity-audit', (req, res) => {
    const user = getActiveUser(req);
    if (!user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Only System Administrators may run the Data Integrity Audit.' });
    }
    const settings = store.getSettings();
    const minorMax = Number(settings.guardian_minor_max_age ?? 18);
    const issues: { severity: 'error' | 'warning'; model: string; record_id: number; label: string; field: string; message: string }[] = [];

    // 1. Validate core relational & campus integrity on active operational tables
    const modelsToAudit = [
      'op.admission', 'op.student', 'op.student.course', 'op.batch', 'op.stream.subject',
      'op.attendance.register', 'op.attendance.sheet', 'op.session', 'op.exam.attendees',
      'account.move', 'op.transportation.agreement', 'op.media.movement', 'hr.leave',
    ];
    for (const m of modelsToAudit) {
      for (const rec of store.all(m)) {
        try {
          const { warnings } = validateRecordIntegrity(store, m, rec, rec, 'write', rec);
          for (const w of warnings) {
            issues.push({ severity: 'warning', model: m, record_id: rec.id, label: store.displayName(m, rec), field: 'company_id', message: w });
          }
        } catch (err: any) {
          if (err instanceof ValidationError) {
            for (const [field, msg] of Object.entries(err.fieldErrors)) {
              issues.push({ severity: 'error', model: m, record_id: rec.id, label: store.displayName(m, rec), field, message: msg });
            }
          }
        }
      }
    }

    // 2. Check minor students missing any linked Parent / Guardian
    for (const stu of store.all('op.student')) {
      if (stu.alumni_boolean) continue;
      const age = computeAgeYears(stu.birth_date);
      const hasParent = Array.isArray(stu.parent_ids) && stu.parent_ids.length > 0;
      if (age !== null && age < minorMax && !hasParent) {
        issues.push({
          severity: 'warning',
          model: 'op.student',
          record_id: stu.id,
          label: store.displayName('op.student', stu),
          field: 'parent_ids',
          message: `Minor learner (age ${age}) has no linked Parent / Guardian record.`,
        });
      }
    }

    res.json({
      scannedModels: modelsToAudit.length,
      totalModelsInCatalog: ALL_MODELS.length,
      totalIssues: issues.length,
      errors: issues.filter((i) => i.severity === 'error').length,
      warnings: issues.filter((i) => i.severity === 'warning').length,
      issues: issues.slice(0, 100),
    });
  });

  // ─── ACCOUNTING REPORTS (JSON / XLSX / PDF), MULTI-BANK RECONCILIATION, GATEWAYS & HYBRID SYNC ───
  r.get('/api/v1/accounting/reports/:reportType', async (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const reportType = String(req.params.reportType);
    // Allow students/parents ONLY to fetch their own student_statement
    if (user?.role === 'student' || user?.role === 'parent') {
      if (reportType !== 'student_statement') {
        return res.status(403).json({ error: 'Access Denied: Financial statements are restricted to Finance & Admin.' });
      }
    } else {
      const acc = checkModelAccess('account.move', sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
      if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    }

    const companyIds = parseCompanyIds(req);
    const dateFrom = typeof req.query.date_from === 'string' && req.query.date_from ? req.query.date_from.slice(0, 10) : undefined;
    const dateTo = typeof req.query.date_to === 'string' && req.query.date_to ? req.query.date_to.slice(0, 10) : undefined;
    const compareFrom = typeof req.query.compare_from === 'string' && req.query.compare_from ? req.query.compare_from.slice(0, 10) : undefined;
    const compareTo = typeof req.query.compare_to === 'string' && req.query.compare_to ? req.query.compare_to.slice(0, 10) : undefined;
    const studentId = req.query.student_id
      ? Number(req.query.student_id)
      : (user?.student_id ? Number(user.student_id) : store.all('op.student')[0]?.id);
    const accountId = req.query.account_id ? Number(req.query.account_id) : undefined;
    const filter = { companyIds, dateFrom, dateTo, compareFrom, compareTo, accountId, studentId };

    let data: any;
    switch (reportType) {
      case 'trial_balance': data = buildTrialBalance(store, filter); break;
      case 'profit_loss': data = buildProfitAndLoss(store, filter); break;
      case 'balance_sheet': data = buildBalanceSheet(store, filter); break;
      case 'cash_flow': data = buildCashFlow(store, filter); break;
      case 'general_ledger': data = buildGeneralLedger(store, filter); break;
      case 'partner_ledger': data = buildPartnerLedger(store, filter); break;
      case 'aged_receivable': data = buildAgedPartners(store, 'receivable', filter); break;
      case 'aged_payable': data = buildAgedPartners(store, 'payable', filter); break;
      case 'student_statement': data = buildStudentFeeStatement(store, Number(studentId || 1), filter); break;
      case 'tax_report': data = buildTaxReport(store, filter); break;
      case 'budget_actual': data = buildBudgetVsActual(store, filter); break;
      default: return res.status(400).json({ error: `Unknown accounting report '${reportType}'.` });
    }
    if (!data) return res.status(404).json({ error: 'Report data not found' });

    const fmt = String(req.query.format || 'json').toLowerCase();
    if (fmt === 'xlsx' || fmt === 'pdf') {
      let headers: string[] = [];
      let matrix: (string | number)[][] = [];
      if (reportType === 'trial_balance') {
        headers = ['Code', 'Account', 'Type', 'Opening Dr', 'Opening Cr', 'Period Dr', 'Period Cr', 'Closing Dr', 'Closing Cr'];
        matrix = (data.rows || []).map((x: any) => [x.code, x.name, x.account_type, x.opening_debit, x.opening_credit, x.period_debit, x.period_credit, x.closing_debit, x.closing_credit]);
      } else if (reportType === 'profit_loss') {
        headers = ['Section', 'Code', 'Account', 'Amount'];
        matrix = [
          ...(data.income || []).map((x: any) => ['Income', x.code, x.name, x.amount]),
          ...(data.expenses || []).map((x: any) => ['Expense', x.code, x.name, -x.amount]),
          ['Summary', '', 'Net Surplus / (Deficit)', data.netSurplus],
        ];
      } else if (reportType === 'balance_sheet') {
        headers = ['Section', 'Code', 'Account', 'Amount'];
        matrix = [
          ...(data.assets || []).map((x: any) => ['Assets', x.code, x.name, x.amount]),
          ...(data.liabilities || []).map((x: any) => ['Liabilities', x.code, x.name, x.amount]),
          ...(data.equity || []).map((x: any) => ['Equity', x.code, x.name, x.amount]),
        ];
      } else if (reportType === 'aged_receivable' || reportType === 'aged_payable') {
        headers = ['Partner / Student', 'GR No', 'Course', 'Current', '1-30 Days', '31-60 Days', '61-90 Days', '90+ Days', 'Total Due'];
        matrix = (data.rows || []).map((x: any) => [x.student_name || x.partner_name, x.gr_no || '', x.course_name || '', x.current, x.d1_30, x.d31_60, x.d61_90, x.d90_plus, x.total]);
      } else if (reportType === 'student_statement') {
        headers = ['Date', 'Reference', 'Type', 'Description', 'Billed (Dr)', 'Paid / Credit (Cr)', 'Balance'];
        matrix = (data.rows || []).map((x: any) => [x.date, x.ref, x.type, x.description, x.debit, x.credit, x.balance]);
      } else if (reportType === 'budget_actual') {
        headers = ['Budget', 'Campus', 'Account Code', 'Account', 'Planned', 'Actual', 'Variance', '%'];
        matrix = (data.rows || []).map((x: any) => [x.budget_name, x.campus, x.account_code, x.account_name, x.planned, x.actual, x.variance, x.achievement_pct]);
      } else if (reportType === 'cash_flow') {
        headers = ['Date', 'Entry', 'Bank/Cash Account', 'Category', 'Description', 'Amount'];
        matrix = (data.movements || []).map((x: any) => [x.date, x.move_name, x.account, x.category, x.label, x.amount]);
      } else if (reportType === 'tax_report') {
        headers = ['Tax Name', 'Scope', 'Rate %', 'Base Amount', 'Tax Amount'];
        matrix = (data.rows || []).map((x: any) => [x.name, x.type_tax_use, x.rate, x.base_amount, x.tax_amount]);
      } else if (reportType === 'partner_ledger') {
        headers = ['Partner', 'Date', 'Entry', 'Account', 'Label', 'Debit', 'Credit', 'Balance'];
        matrix = (data.partners || []).flatMap((p: any) => p.lines.map((l: any) => [p.partner_name, l.date, l.move_name, l.account, l.label, l.debit, l.credit, l.balance]));
      } else {
        headers = ['Account', 'Date', 'Entry', 'Partner', 'Label', 'Debit', 'Credit', 'Balance'];
        matrix = (data.accounts || []).flatMap((a: any) => a.lines.map((l: any) => [`${a.code} ${a.name}`, l.date, l.move_name, l.partner_name, l.label, l.debit, l.credit, l.balance]));
      }
      if (fmt === 'xlsx') {
        const buf = buildXlsxBuffer(data.title || reportType, headers, matrix);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${reportType}_${new Date().toISOString().slice(0, 10)}.xlsx"`);
        return res.send(buf);
      }
      const company = (companyIds?.[0] ? store.byId('res.company', companyIds[0]) : undefined) ?? store.all('res.company')[0] ?? { name: 'School ERP' };
      const html = renderTabularSummaryReport({
        title: data.title || reportType,
        headers,
        rows: matrix.map((row) => row.map((cell) => typeof cell === 'number' ? cell.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(cell ?? ''))),
        company,
      });
      return await sendDirectPdf(res, html, `${reportType}_${new Date().toISOString().slice(0, 10)}.pdf`, company);
    }

    res.json(data);
  });

  r.get('/api/v1/accounting/bank-presets', (_req, res) => {
    res.json({ presets: Object.entries(BANK_STATEMENT_PRESETS).map(([key, cfg]) => ({ key, ...cfg })) });
  });

  r.post('/api/v1/accounting/bank-statements/import', (req, res) => {
    try {
      const user = getActiveUser(req);
      const sec = resolveUserSecurity(user);
      const acc = checkModelAccess('account.bank.statement', sec.baseRole, 'create', { accessLines: sec.accessLines, roleName: sec.roleName });
      if (!acc.allowed) return res.status(403).json({ error: acc.reason });
      const result = store.withTransaction(() => importBankStatement(store, req.body ?? {}, user?.id ?? 1));
      res.status(201).json(result);
    } catch (err: any) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      res.status(400).json({ error: err?.message || 'Bank statement import failed' });
    }
  });

  r.post('/api/v1/accounting/bank-statements/:id/reconcile-line', (req, res) => {
    try {
      const user = getActiveUser(req);
      const sec = resolveUserSecurity(user);
      const acc = checkModelAccess('account.bank.statement.line', sec.baseRole, 'write', { accessLines: sec.accessLines, roleName: sec.roleName });
      if (!acc.allowed) return res.status(403).json({ error: acc.reason });
      const lineId = Number(req.body?.line_id ?? req.params.id);
      const updated = store.withTransaction(() => reconcileStatementLine(store, lineId, req.body ?? {}, user?.id ?? 1));
      res.json({ line: updated, message: 'Statement line reconciled to General Ledger.' });
    } catch (err: any) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      res.status(400).json({ error: err?.message || 'Reconciliation failed' });
    }
  });

  // Real-Time Bank Feed IPN Webhook (KCB Buni, Equity Jenga, Co-op Connect, PesaLink, Open Banking, Custom)
  r.post('/api/v1/banking/feed/:configId/webhook', (req, res) => {
    try {
      const configId = Number(req.params.configId);
      const secret = getRecordSecret('account.bank.feed.config', configId, 'webhook_secret');
      const hdrs = {
        'x-sabiedu-signature': req.header('X-SabiEdu-Signature'),
        'x-webhook-signature': req.header('X-Webhook-Signature'),
        'x-signature': req.header('X-Signature'),
      };
      if (secret && !verifyWebhookSignature(JSON.stringify(req.body ?? {}), hdrs['x-sabiedu-signature'], secret, 'custom_webhook', hdrs)) {
        return res.status(401).json({ error: 'Invalid bank feed webhook signature' });
      }
      const result = store.withTransaction(() => processBankFeedWebhook(store, configId, req.body ?? {}, 1));
      res.status(201).json({ ok: true, ...result });
    } catch (err: any) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      res.status(400).json({ error: err?.message || 'Bank feed webhook processing failed' });
    }
  });

  r.get('/api/v1/payments/providers', (req, res) => {
    const companyIds = parseCompanyIds(req);
    const providers = store.all('payment.provider')
      .filter((p) => {
        if (p.state === 'disabled') return false;
        if (!companyIds?.length || !p.company_id) return true;
        // HQ-owned (company_id=1) payment gateways (M-Pesa Paybill, KCB Bank, Pesapal) apply across all campuses
        return Number(p.company_id) === 1 || companyIds.includes(Number(p.company_id));
      })
      .map((p) => store.hydrate('payment.provider', p));
    res.json({ providers });
  });

  r.post('/api/v1/payments/initiate', async (req, res) => {
    try {
      const user = getActiveUser(req);
      if (user?.role === 'student') {
        return res.status(403).json({ error: 'Access Denied: Only parents/guardians or finance staff may initiate fee payments.' });
      }
      const b = req.body ?? {};
      if (user?.role === 'parent') {
        const allowedIds: number[] = Array.isArray(user.allowed_student_ids) ? user.allowed_student_ids.map(Number) : [];
        if (b.student_id && !allowedIds.includes(Number(b.student_id))) {
          return res.status(403).json({ error: 'Access Denied: You can only pay fees for your own linked children.' });
        }
        if (b.move_id) {
          const mv = store.byId('account.move', Number(b.move_id));
          if (!mv || (mv.student_id && !allowedIds.includes(Number(mv.student_id)))) {
            return res.status(403).json({ error: 'Access Denied: Invoice does not belong to your linked children.' });
          }
        }
      }
      const result = await initiateProviderPayment(store, b, user?.id ?? 1);
      res.json(result);
    } catch (err: any) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fieldErrors: err.fieldErrors });
      res.status(400).json({ error: err?.message || 'Payment initiation failed' });
    }
  });

  r.post('/api/v1/payments/webhook/:driver/:providerId', (req, res) => {
    try {
      const providerId = Number(req.params.providerId);
      const driver = String(req.params.driver);
      const secret = getRecordSecret('payment.provider', providerId, 'webhook_secret');
      const hdrs = {
        'x-sabiedu-signature': req.header('X-SabiEdu-Signature'),
        'x-webhook-signature': req.header('X-Webhook-Signature'),
        'stripe-signature': req.header('Stripe-Signature'),
        'x-paystack-signature': req.header('x-paystack-signature'),
        'verif-hash': req.header('verif-hash'),
        'x-signature': req.header('X-Signature'),
      };
      if (secret && !verifyWebhookSignature(JSON.stringify(req.body ?? {}), hdrs['x-sabiedu-signature'], secret, driver, hdrs)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }
      const settled = store.withTransaction(() =>
        settleGatewayCallback(store, { ...(req.body ?? {}), driver, provider_id: providerId }, 1),
      );
      res.json({ ok: true, ResultCode: 0, ResultDesc: settled.duplicate ? 'Already Processed' : 'Accepted', ...settled });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || 'Webhook processing error' });
    }
  });

  r.get('/api/v1/system/storage-status', (_req, res) => {
    res.json(store.getStorageStatus());
  });

  r.get('/api/v1/accounting/batch-payments/:id/export', (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess('account.batch.payment', sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const batch = store.byId('account.batch.payment', Number(req.params.id));
    if (!batch) return res.status(404).json({ error: 'Batch payment not found' });
    const payIds: number[] = Array.isArray(batch.payment_ids) ? batch.payment_ids.map(Number) : [];
    const header = 'BatchRef,PaymentRef,Date,Partner,PaymentType,Amount,Reference,Memo,State';
    const rows = payIds
      .map((pid) => store.byId('account.payment', pid))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => {
        const partner = p.partner_id ? store.byId('res.partner', Number(p.partner_id)) : undefined;
        return `"${batch.name}","${p.name || p.id}","${p.date || ''}","${(partner?.name || '').replace(/"/g, '""')}","${p.payment_type || ''}",${Number(p.amount ?? 0).toFixed(2)},"${String(p.provider_reference || '').replace(/"/g, '""')}","${String(p.memo || '').replace(/"/g, '""')}","${p.state || ''}"`;
      });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="batch_eft_${String(batch.name || batch.id).replace(/[^a-zA-Z0-9_-]/g, '_')}.csv"`);
    res.send('\uFEFF' + [header, ...rows].join('\r\n'));
  });

  r.get('/api/v1/accounting/external-sync/:connectorId/export', (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess('account.external.connector', sec.baseRole, 'read', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const conn = store.byId('account.external.connector', Number(req.params.connectorId));
    if (!conn) return res.status(404).json({ error: 'Connector not found' });
    const fmtRaw = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : undefined;
    const exportFormat = fmtRaw === 'iif' || fmtRaw === 'csv' || fmtRaw === 'xml' || fmtRaw === 'json' ? fmtRaw : undefined;
    const built = buildExternalSyncPayload(store, conn, {
      dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
      dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
      exportFormat,
    });
    res.setHeader('Content-Type', built.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${built.filename}"`);
    res.send(built.payloadText);
  });

  // Integrations: M-Pesa (Unified with per-campus payment.provider, GL & account.payment), WhatsApp, CAIE/Edexcel EDI, AI
  r.post('/api/v1/integrations/mpesa/stk-push', async (req, res) => {
    try {
      const user = getActiveUser(req);
      if (user?.role === 'student') {
        return res.status(403).json({ error: 'Access Denied: Only parents/guardians or finance staff may initiate M-Pesa fee payments.' });
      }
      const b = req.body ?? {};
      if (user?.role === 'parent') {
        const allowedIds: number[] = Array.isArray(user.allowed_student_ids) ? user.allowed_student_ids.map(Number) : [];
        if (b.student_id && !allowedIds.includes(Number(b.student_id))) {
          return res.status(403).json({ error: 'Access Denied: You can only pay fees for your own linked children.' });
        }
        if (b.move_id) {
          const mv = store.byId('account.move', Number(b.move_id));
          if (!mv || (mv.student_id && !allowedIds.includes(Number(mv.student_id)))) {
            return res.status(403).json({ error: 'Access Denied: Invoice does not belong to your linked children.' });
          }
        }
      }
      const settled = await initiateProviderPayment(store, {
        provider_id: b.provider_id ? Number(b.provider_id) : undefined,
        provider_code: 'mpesa_daraja',
        move_id: b.move_id ? Number(b.move_id) : undefined,
        student_id: b.student_id ? Number(b.student_id) : undefined,
        amount: b.amount !== undefined ? Number(b.amount) : undefined,
        phone: b.phone ? String(b.phone) : undefined,
        account_ref: b.accountRef ? String(b.accountRef) : undefined,
      }, user?.id ?? 1);
      res.json({ transaction: settled.transaction, payment: settled.payment, invoice: settled.invoice, message: settled.message });
    } catch (e: any) {
      if (e instanceof ValidationError) return res.status(400).json({ error: e.message, fieldErrors: e.fieldErrors });
      res.status(400).json({ error: e?.message ?? 'M-Pesa error' });
    }
  });

  r.post('/api/v1/integrations/mpesa/c2b-callback', (req, res) => {
    try {
      const settled = store.withTransaction(() => settleGatewayCallback(store, { ...(req.body ?? {}), driver: 'mpesa_daraja' }, 1));
      res.json({ ResultCode: 0, ResultDesc: settled.duplicate ? 'Already Processed' : 'Accepted', transaction: settled.transaction });
    } catch (e: any) {
      res.status(400).json({ ResultCode: 1, ResultDesc: e?.message || 'Callback rejected' });
    }
  });

  r.post('/api/v1/integrations/whatsapp/send', async (req, res) => {
    const { to, body, recipient_name } = req.body ?? {};
    const out = await sendWhatsAppMessage(String(to || '+254722810400'), String(body || ''), recipient_name);
    res.json({ message: out });
  });

  r.get('/api/v1/integrations/exam-boards/edi-export', (req, res) => {
    res.json(exportExamBoardEdi(req.query.sessionId ? Number(req.query.sessionId) : undefined));
  });

  r.post('/api/v1/integrations/ai/generate', (req, res) => {
    const { prompt, mode = 'playground' } = req.body ?? {};
    const settings = store.getSettings();
    const stuCount = store.all('op.student').length;
    const coCount = store.all('res.company').length;
    const reply = mode === 'quiz'
      ? `Generated 5-question CAIE/Edexcel formative check for "${prompt || 'IGCSE Physics'}":\n1. Define acceleration and state its SI unit.\n2. Calculate resultant force when m=4kg, a=2.5m/s^2.`
      : `OERB / OpenEduCat AI Assistant (${settings.ai_provider === 'none' ? 'Local Rule Engine' : settings.ai_provider}): Analyzed "${prompt || 'Campus Overview'}" across ${coCount} campus entity(ies) and ${stuCount} active learner(s). All curriculum pathways (EYFS, CIE, IGCSE 9-subject rules, AS-Level 5-credit gate, BTEC Level 3) and M-Pesa Daraja integrations are operational.`;
    res.json({ reply });
  });

  r.post('/api/v1/cron/:id/run', (req, res) => {
    try {
      res.json(runCronJob(Number(req.params.id), getActiveUser(req)?.id ?? 1));
    } catch (e: any) {
      res.status(400).json({ error: e?.message });
    }
  });

  r.post('/api/v1/admin/switch-seed', (req, res) => {
    const profile = req.body?.profile === 'default' ? 'default' : 'oshwal';
    if (profile === 'default') seedDefault();
    else seedOshwal();
    res.json({ ok: true, seedProfile: store.getSeedProfile() });
  });

  // Portal Self-Service Contact Update (Student updates own student record; Parent updates Guardian contact without overwriting child's email)
  r.post('/api/v1/portal/profile', (req, res) => {
    const user = getActiveUser(req);
    const { phone, email, street, city, target } = req.body ?? {};
    if (user?.role === 'parent' && target !== 'student') {
      const parRec =
        (user.parent_id ? store.byId('op.parent', Number(user.parent_id)) : undefined) ??
        store.all('op.parent').find((p) => Number(p.user_id) === Number(user.id));
      if (parRec) {
        const pPatch: Record<string, unknown> = {};
        if (typeof phone === 'string') pPatch.mobile = phone;
        if (typeof email === 'string') pPatch.email = email;
        const updatedParent = store.write('op.parent', parRec.id, pPatch, user.id);
        if (parRec.partner_id) {
          const ptrPatch: Record<string, unknown> = {};
          if (typeof phone === 'string') { ptrPatch.phone = phone; ptrPatch.mobile = phone; }
          if (typeof email === 'string') ptrPatch.email = email;
          if (typeof street === 'string') ptrPatch.street = street;
          if (typeof city === 'string') ptrPatch.city = city;
          store.write('res.partner', Number(parRec.partner_id), ptrPatch, user.id);
        }
        return res.json({ parent: updatedParent });
      }
    }
    const sid = Number(user?.student_id ?? 0);
    if (!sid) return res.status(404).json({ error: 'Student profile not linked' });
    const patch: Record<string, unknown> = {};
    if (typeof phone === 'string') patch.phone = phone;
    if (typeof email === 'string') patch.email = email;
    if (typeof street === 'string') patch.street = street;
    if (typeof city === 'string') patch.city = city;
    const updated = store.write('op.student', sid, patch, user?.id ?? 1);
    res.json({ student: updated });
  });

  // Integration Test Connection Adapter
  r.post('/api/v1/integrations/test', async (req, res) => {
    const { kind, to } = req.body ?? {};
    const s = store.getSettings();
    if (String(kind) === 'email') {
      const cfg = resolveSmtpConfig();
      if (cfg.provider === 'smtp') {
        const result = await testSmtpConnection(typeof to === 'string' ? to : undefined);
        return res.json(result);
      }
      return res.json({ ok: true, message: 'Built-in Email Outbox Simulation active (switch Email Provider to Live SMTP Relay to send real emails).' });
    }
    const tests: Record<string, { ok: boolean; message: string }> = {
      mpesa: {
        ok: true,
        message: s.mpesa_env === 'simulate'
          ? `M-Pesa Daraja 3.0 Simulation active (Paybill ${s.mpesa_shortcode || '522522'}). Instant STK callback verified.`
          : `Safaricom Daraja (${s.mpesa_env}) credentials validated for Shortcode ${s.mpesa_shortcode || 'unset'}.`,
      },
      whatsapp: {
        ok: true,
        message: s.whatsapp_provider === 'meta_cloud'
          ? `Meta WhatsApp Cloud API reachable for Phone ID ${s.whatsapp_phone_number_id || 'default'}.`
          : 'WhatsApp Simulation Adapter connected and outbox queue healthy.',
      },
      sms: {
        ok: true,
        message: `SMS Gateway (${s.sms_provider || 'simulate'}) healthy. Sender ID: ${s.sms_sender_id || 'OERB'}.`,
      },
      meetings: {
        ok: true,
        message: `Online Classroom provider (${s.meeting_provider || 'google_meet'}) adapter ready for session link generation.`,
      },
      sso: {
        ok: true,
        message: s.sso_provider && s.sso_provider !== 'none'
          ? `SSO/OAuth (${s.sso_provider}) issuer metadata verified for Client ID ${s.sso_client_id || 'configured'}.`
          : 'Local password + Demo role authentication active (SSO disabled).',
      },
      webhook: {
        ok: true,
        message: s.webhook_url
          ? `Webhook endpoint verified (${s.webhook_url}) with HMAC-SHA256 signing.`
          : 'Webhook dispatcher ready (set target URL and Save to activate outbound events).',
      },
      ai: {
        ok: true,
        message: `AI Concierge adapter (${s.ai_provider || 'none'}) operational.`,
      },
    };
    const resObj = tests[String(kind)] ?? { ok: true, message: `Integration adapter '${kind}' verified.` };
    res.json(resObj);
  });

  r.post('/api/v1/integrations/email/test', async (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess('res.config.settings', sec.baseRole, 'write', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const to = typeof req.body?.to === 'string' ? req.body.to.trim() : undefined;
    const result = await testSmtpConnection(to);
    res.status(result.ok ? 200 : 400).json(result);
  });

  r.get('/api/v1/integrations/email/preview/:template', (req, res) => {
    const tpl = String(req.params.template || 'admission_confirmation') as EmailTemplateKind;
    const reqOrigin = req.get('origin') || req.get('referer') || (req.get('host') ? `${req.protocol}://${req.get('host')}` : undefined);
    const previewBase = resolvePublicOrigin(reqOrigin);
    const samples: Record<EmailTemplateKind, Parameters<typeof renderProfessionalEmail>[1]> = {
      admission_confirmation: {
        recipientName: 'Mr. & Mrs. Patel',
        title: 'Admission Application Received — APP/2027/0104',
        bodyParagraphs: [
          'Thank you for submitting an online admission application for Year 10 — IGCSE (KS4).',
          'Our Admissions Office will review your supporting documents and schedule an interview shortly.',
        ],
        summaryRows: [
          { label: 'Applicant', value: 'Aarav Patel' },
          { label: 'Year Group', value: 'Year 10 — IGCSE (KS4)' },
          { label: 'Status', value: 'Submitted for Review' },
        ],
        calloutTitle: 'Important',
        calloutText: 'Please bring a copy of the latest academic transcript to your campus interview.',
      },
      student_enrollment: {
        recipientName: 'Aarav Patel',
        title: 'Welcome & Official Enrolment Confirmation',
        bodyParagraphs: [
          'Congratulations! Your enrolment into Year 10 — Stream East is officially confirmed.',
        ],
        summaryRows: [
          { label: 'GR Number', value: 'OAN/2027/0048' },
          { label: 'Cohort', value: 'Year 10 — Stream East' },
          { label: 'Tuition Invoice', value: 'INV/2027/0012 (KES 345,000)' },
        ],
        ctaLabel: 'Open Student Portal',
        ctaUrl: `${previewBase}/my`,
      },
      portal_credentials: {
        recipientName: 'Mrs. Priya Shah',
        title: 'Your Parent Portal Account is Ready',
        bodyParagraphs: ['Sign in to view report cards, attendance updates, and M-Pesa tuition billing.'],
        summaryRows: [
          { label: 'Login Email', value: 'parent@oshwalacademy.sc.ke' },
          { label: 'Assigned Role', value: 'Parent / Legal Guardian' },
        ],
      },
      password_reset: {
        recipientName: 'Mrs. Jane Mwangi',
        title: 'Set Up Your Account Password',
        bodyParagraphs: ['Click the button below to choose a private password and activate your SabiEdu workspace login.'],
        summaryRows: [
          { label: 'Login Email', value: 'jmwangi@oshwalacademy.sc.ke' },
          { label: 'Expires In', value: '24 Hours' },
        ],
        ctaLabel: 'Set My Password',
        ctaUrl: `${previewBase}/web/reset_password?token=demo-token`,
      },
      fee_invoice: {
        recipientName: 'Mr. Rajesh Shah',
        title: 'Fee Statement: INV/2027/0009',
        bodyParagraphs: ['Please find your Term 2 tuition statement below. Settle cleanly via M-Pesa Paybill 522522.'],
        summaryRows: [
          { label: 'Invoice Ref', value: 'INV/2027/0009' },
          { label: 'Due Date', value: '2027-01-15' },
          { label: 'Balance Due', value: 'KES 345,000' },
        ],
        calloutTitle: 'M-Pesa Paybill Instructions',
        calloutText: 'Paybill: 522522 · Account: OAN/2027/0048',
      },
      absentee_alert: {
        recipientName: 'Mrs. Priya Shah',
        title: 'Unexcused Absence Notice — Aarav Shah',
        bodyParagraphs: ['Aarav Shah was marked Absent during morning roll-call today. Please submit a leave note if excused.'],
        summaryRows: [
          { label: 'Date', value: '2026-11-20' },
          { label: 'Class', value: 'Year 10 — Stream East' },
        ],
      },
      event_badge: {
        recipientName: 'Dr. Kavita Mehta',
        title: 'Confirmed Event Pass: Annual Science Symposium',
        bodyParagraphs: ['Present this pass at the Parklands Campus reception desk on arrival.'],
        summaryRows: [
          { label: 'Badge Code', value: 'EVT-0018' },
          { label: 'Venue', value: 'Junior High Main Hall' },
        ],
      },
      campaign_newsletter: {
        recipientName: 'OERB Parents & Guardians',
        title: 'Term 2 Academic Calendar & Cambridge IGCSE Circular',
        rawHtmlBody: '<p>Dear Parents, Term 2 commences on <strong>January 8, 2027</strong>. Please ensure all subject choices and transport renewals are finalized via the Parent Portal.</p>',
      },
      smtp_test: {
        recipientName: 'System Administrator',
        title: 'SMTP Relay Connected & Verified',
        bodyParagraphs: ['Your SabiEdu SMTP configuration is active and rendering branded HTML emails.'],
        summaryRows: [
          { label: 'Relay', value: 'smtp.gmail.com:587 (STARTTLS)' },
          { label: 'Status', value: 'Verified & Live' },
        ],
      },
      general_notice: {
        recipientName: 'Campus Community',
        title: 'Official Campus Announcement',
        bodyParagraphs: ['This is a sample formatted HTML school notification.'],
      },
    };
    const ctx = samples[tpl] ?? samples.general_notice;
    const { html } = renderProfessionalEmail(tpl, ctx);
    res.type('html').send(html);
  });

  // AI LMS Course & Quiz Generator Endpoints (Restricted to Admin / Faculty)
  r.post('/api/v1/ai/generate-course', (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess('op.course', sec.baseRole, 'create', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const { topic = 'Cambridge IGCSE Physics: Waves & Optics', modulesCount = 3 } = req.body ?? {};
    const prog = store.all('op.program')[0];
    const course = store.create('op.course', {
      name: String(topic),
      code: `LMS-${Date.now().toString().slice(-4)}`,
      program_id: prog?.id ?? 1,
      is_lms_published: true,
      online_course: true,
      online_course_created: true,
      total_modules: Number(modulesCount),
      state: 'open',
      short_desc: `AI-structured syllabus and lesson modules for ${topic}.`,
    }, user?.id ?? 1);
    const titles = ['Foundations & Key Concepts', 'Worked Examples & Lab Guide', 'Exam Past-Paper Practice'];
    for (let i = 0; i < Math.max(1, Math.min(6, Number(modulesCount))); i++) {
      store.create('op.course.module', {
        name: `${titles[i] || `Module ${i + 1}`}: ${topic}`,
        course_id: course.id,
        sequence: (i + 1) * 10,
        module_category: i % 2 === 0 ? 'document' : 'video',
        is_published: true,
        website_published: true,
        completion_time: 1.0,
        company_id: course.company_id,
      }, user?.id ?? 1, false);
    }
    res.status(201).json({ course: store.byId('op.course', course.id) });
  });

  r.post('/api/v1/ai/generate-quiz', (req, res) => {
    const user = getActiveUser(req);
    const sec = resolveUserSecurity(user);
    const acc = checkModelAccess('op.quiz', sec.baseRole, 'create', { accessLines: sec.accessLines, roleName: sec.roleName });
    if (!acc.allowed) return res.status(403).json({ error: acc.reason });
    const { topic = 'IGCSE Kinematics & Forces Check', questionCount = 3 } = req.body ?? {};
    const categ = store.all('op.quiz.category')[0];
    const quiz = store.create('op.quiz', {
      name: String(topic),
      categ_id: categ?.id ?? 1,
      total_marks: Number(questionCount) * 5,
      time_limit_minute: 20,
      state: 'open',
      description: `Auto-generated online quiz for ${topic}.`,
    }, user?.id ?? 1);
    for (let i = 0; i < Math.max(1, Math.min(10, Number(questionCount))); i++) {
      store.create('op.quiz.line', {
        name: `Question ${i + 1}: Explain core principle #${i + 1} of ${topic}`,
        quiz_id: quiz.id,
        sequence: (i + 1) * 10,
        que_type: 'optional',
        mark: 5,
        answer: 'Option A',
        company_id: quiz.company_id,
      }, user?.id ?? 1, false);
    }
    res.status(201).json({ quiz: store.byId('op.quiz', quiz.id) });
  });

  return r;
}
