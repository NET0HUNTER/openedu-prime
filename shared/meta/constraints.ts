/**
 * Single Source of Truth for Declarative Relational Constraints, Cascading Dropdown Domains,
 * Date Pairs, Numeric Bounds, Cycle Guards, Uniqueness, and Cross-Campus Exemptions.
 *
 * Consumed by BOTH:
 *   1. Frontend (`FormView.tsx`) -> preventive cascading dropdown filtering & auto-clear
 *   2. Backend (`server/sanitizer.ts` & `server/validator.ts`) -> authoritative validation
 *
 * 100% institution-agnostic: zero hardcoded campus names, curricula, or school prefixes.
 */

export interface ParentChildRule {
  /** Field on the current record whose target must belong to `parentField`. */
  childField: string;
  /** Field on the current record holding the parent ID. */
  parentField: string;
  /** Field on the child's target model that references the parent record. */
  childTargetParentKey: string;
  /** Human-readable explanation when violated. */
  message: string;
  /** If true, allow the child target when its `childTargetParentKey` is blank/unset (e.g. shared subjects). */
  allowBlankOnChild?: boolean;
  /** Optional setting key that relaxes this rule when true (e.g. `allow_shared_subjects`). */
  relaxSetting?: string;
}

export interface CascadingDomainSpec {
  /** Which parent field(s) on the current form trigger re-filtering of this dropdown. */
  dependsOn: string[];
  /** Static domain filters always applied (e.g. `{ alumni_boolean: false }`). */
  staticDomain?: Record<string, unknown>;
  /** Dynamic mapping: `{ targetModelField: currentFormField }`. */
  matchFields?: Record<string, string>;
  /** If true, also filter dropdown options by the current form's `company_id` (when set). */
  filterByCompany?: boolean;
}

/**
 * Models where `batch_id` MUST belong to `course_id` (`batch.course_id === record.course_id`).
 * Covers all 23 `(course_id, batch_id)` models across Admissions, SIS, Timetable, Attendance,
 * Assignments, Exams, Gradebook, and Student Life.
 */
export const COURSE_BATCH_MODELS = [
  'op.admission',
  'op.student',
  'op.student.course',
  'op.subject.registration',
  'op.student.withdrawal',
  'op.stream.subject',
  'op.classroom',
  'op.student.fees.details',
  'student.migrate',
  'op.scholarship',
  'grievance',
  'op.session',
  'op.lesson',
  'generate.time.table',
  'time.table.report',
  'op.attendance.register',
  'op.attendance.sheet',
  'op.attendance.line',
  'op.assignment',
  'op.exam.session',
  'op.exam.attendees',
  'grading.assignment',
  'grading.wizard',
] as const;

/** Models where `subject_id` (when bound to a course) should match `course_id`. */
export const COURSE_SUBJECT_MODELS = [
  'op.stream.subject',
  'op.session',
  'op.lesson',
  'op.attendance.register',
  'op.attendance.sheet',
  'op.assignment',
  'grading.assignment',
  'gradebook.line',
  'op.honorroll',
  'op.quiz',
] as const;

/** Models where `academic_term_id` MUST belong to `academic_year_id` (or `academic_years_id`). */
export const YEAR_TERM_MODELS: { model: string; yearField: string; termField: string }[] = [
  { model: 'op.admission.register', yearField: 'academic_years_id', termField: 'academic_term_id' },
  { model: 'admission.analysis', yearField: 'academic_years_id', termField: 'academic_term_id' },
  { model: 'op.student.course', yearField: 'academic_years_id', termField: 'academic_term_id' },
  { model: 'op.notice', yearField: 'academic_year_id', termField: 'academic_term_id' },
  { model: 'op.circular', yearField: 'academic_year_id', termField: 'academic_term_id' },
];

/** Models with explicit `parent_id` or `manager_id` self-referencing hierarchy cycles to guard. */
export const SELF_CYCLE_FIELDS: Record<string, string[]> = {
  'res.company': ['parent_id'],
  'queue.job.channel': ['parent_id'],
  'op.department': ['parent_id'],
  'op.campus.facility': ['parent_id'],
  'hr.department': ['parent_id'],
  'hr.employee': ['parent_id', 'manager_id'],
  'product.category': ['parent_id'],
  'product.public.category': ['parent_id'],
  'dms.category': ['parent_id'],
  'dms.directory': ['parent_id'],
};

/** Models where two FK fields cannot point to the exact same record (source !== destination). */
export const DISTINCT_PAIR_RULES: Record<string, [string, string, string][]> = {
  'op.student.course.change.req': [['from_course_id', 'to_course_id', 'Requested Course must be different from Current Course.']],
  'op.student.progression': [['from_course_id', 'to_course_id', 'Target Course must be different from Current Course.']],
  'student.migrate': [['course_from_id', 'course_to_id', 'Target Course must be different from Source Course.']],
  'stock.picking': [['location_id', 'location_dest_id', 'Destination Location must be different from Source Location.']],
  'stock.move': [['location_id', 'location_dest_id', 'Destination Location must be different from Source Location.']],
};

/** Universal start/end date ordering pairs checked automatically across all 416 models. */
export const UNIVERSAL_DATE_PAIRS: [string, string, string][] = [
  ['start_date', 'end_date', 'End Date cannot be earlier than Start Date.'],
  ['date_from', 'date_to', 'End Date cannot be earlier than Start Date.'],
  ['from_date', 'to_date', 'To Date cannot be earlier than From Date.'],
  ['term_start_date', 'term_end_date', 'Term End Date cannot be earlier than Term Start Date.'],
  ['start_datetime', 'end_datetime', 'End Date/Time must be after Start Date/Time.'],
  ['start_time', 'end_time', 'End Time must be after Start Time.'],
  ['date_begin', 'date_end', 'End Date cannot be earlier than Start Date.'],
  ['date_start', 'date_end', 'End Date cannot be earlier than Start Date.'],
  ['request_date_from', 'request_date_to', 'Request End Date cannot be earlier than Start Date.'],
  ['valid_from', 'valid_to', 'Valid To date cannot be earlier than Valid From date.'],
  ['suspend_from_date', 'suspend_to_date', 'Suspension End Date cannot be earlier than Start Date.'],
  ['issued_date', 'submission_date', 'Submission Date cannot be earlier than Issued Date.'],
  ['issued_date', 'return_date', 'Return Date cannot be earlier than Issued Date.'],
  ['invoice_date', 'invoice_date_due', 'Invoice Due Date cannot be earlier than Invoice Date.'],
  ['notice_date', 'effective_date', 'Effective Date cannot be earlier than Notice Date.'],
  ['start_date', 'stop_date', 'Stop Date cannot be earlier than Start Date.'],
  ['enrollment_date', 'completion_date', 'Completion Date cannot be earlier than Enrollment Date.'],
  ['submit_date', 'finish_date', 'Finish Date cannot be earlier than Submit Date.'],
  ['current_deadline', 'requested_deadline', 'Requested Extension Deadline must be after Current Deadline.'],
  ['date_order', 'validity_date', 'Validity Date cannot be earlier than Order Date.'],
  ['allocate_date', 'return_date', 'Return Date cannot be earlier than Allocation Date.'],
];

/** Paired numeric bounds (`min <= max`) enforced automatically across models. */
export const PAIRED_NUMERIC_BOUNDS: [string, string, string][] = [
  ['min_count', 'max_count', 'Minimum Count cannot exceed Maximum Count.'],
  ['min_unit_load', 'max_unit_load', 'Minimum Unit / Subject Load cannot exceed Maximum Load.'],
  ['min_marks', 'total_marks', 'Minimum Passing Marks cannot exceed Total Marks.'],
  ['min_pct', 'max_pct', 'Minimum Percentage cannot exceed Maximum Percentage.'],
  ['from_per', 'to_per', 'From Percentage cannot exceed To Percentage.'],
];

/**
 * Relational hierarchy rules per model (server validator).
 * Additional dynamic rules (like `op.admission` register->course fee lines,
 * `op.exam.attendees` marks <= exam.total_marks, `op.attendance.sheet` register->batch/course)
 * are evaluated in `server/validator.ts`.
 */
export function getParentChildRulesForModel(model: string): ParentChildRule[] {
  const rules: ParentChildRule[] = [];
  if ((COURSE_BATCH_MODELS as readonly string[]).includes(model)) {
    rules.push({
      childField: 'batch_id',
      parentField: 'course_id',
      childTargetParentKey: 'course_id',
      message: 'Selected Stream / Batch does not belong to the selected Year Group / Course.',
    });
  }
  if ((COURSE_SUBJECT_MODELS as readonly string[]).includes(model)) {
    rules.push({
      childField: 'subject_id',
      parentField: 'course_id',
      childTargetParentKey: 'course_id',
      allowBlankOnChild: true,
      relaxSetting: 'allow_shared_subjects',
      message: 'Selected Subject belongs to a different Year Group / Course.',
    });
  }
  const yt = YEAR_TERM_MODELS.find((x) => x.model === model);
  if (yt) {
    rules.push({
      childField: yt.termField,
      parentField: yt.yearField,
      childTargetParentKey: 'academic_year_id',
      allowBlankOnChild: true,
      message: 'Selected Academic Term does not belong to the selected Academic Year.',
    });
  }
  if (model === 'op.transportation.agreement') {
    rules.push({
      childField: 'stop_id',
      parentField: 'route_id',
      childTargetParentKey: 'route_id',
      allowBlankOnChild: true,
      message: 'Selected Bus Stop does not belong to the selected Transport Route.',
    });
  }
  if (model === 'op.media.movement' || model === 'barcode.issue.media') {
    rules.push({
      childField: 'media_unit_id',
      parentField: 'media_id',
      childTargetParentKey: 'media_id',
      message: 'Selected Library Copy / Unit does not belong to the selected Book / Media title.',
    });
  }
  if (model === 'op.exam.attendees') {
    rules.push({
      childField: 'exam_id',
      parentField: 'session_id',
      childTargetParentKey: 'session_id',
      allowBlankOnChild: true,
      message: 'Selected Exam does not belong to the selected Exam Session.',
    });
  }
  if (model === 'hr.leave') {
    rules.push({
      childField: 'employee_id',
      parentField: 'department_id',
      childTargetParentKey: 'department_id',
      allowBlankOnChild: true,
      message: 'Selected Employee does not belong to the selected Department.',
    });
  }
  return rules;
}

/**
 * Frontend & RPC Cascading Dropdown Domains:
 * Tells `FormView.tsx` which `many2one` fields should dynamically re-query `name_search`
 * filtered by parent values & `company_id`.
 */
export function getFieldCascadingDomain(model: string, fieldName: string, targetModel: string): CascadingDomainSpec | null {
  // 1. Batch / Stream ALWAYS filters by course_id (and company_id)
  if (fieldName === 'batch_id' && targetModel === 'op.batch' && (COURSE_BATCH_MODELS as readonly string[]).includes(model)) {
    return {
      dependsOn: ['course_id', 'company_id'],
      matchFields: { course_id: 'course_id' },
      filterByCompany: true,
    };
  }
  // 2. Admission Register & Course on op.admission
  if (model === 'op.admission') {
    if (fieldName === 'register_id') {
      return { dependsOn: ['company_id'], filterByCompany: true };
    }
    if (fieldName === 'course_id') {
      return { dependsOn: ['company_id', 'register_id'], filterByCompany: true };
    }
    if (fieldName === 'house_id') {
      return { dependsOn: ['company_id'], filterByCompany: true };
    }
  }
  // 3. Academic Term filters by Academic Year
  const yt = YEAR_TERM_MODELS.find((x) => x.model === model && x.termField === fieldName);
  if (yt) {
    return {
      dependsOn: [yt.yearField],
      matchFields: { academic_year_id: yt.yearField },
    };
  }
  // 4. Transport Stop filters by Route
  if (model === 'op.transportation.agreement' && fieldName === 'stop_id') {
    return { dependsOn: ['route_id'], matchFields: { route_id: 'route_id' } };
  }
  // 5. Library Media Unit filters by Media
  if ((model === 'op.media.movement' || model === 'barcode.issue.media') && fieldName === 'media_unit_id') {
    return { dependsOn: ['media_id'], matchFields: { media_id: 'media_id' } };
  }
  // 6. Attendance Register on Sheet filters by company/course/batch
  if (model === 'op.attendance.sheet' && fieldName === 'register_id') {
    return { dependsOn: ['company_id'], filterByCompany: true };
  }
  // 7. Generic campus-scoped dropdown filtering for key operational targets when form has `company_id`
  const CAMPUS_FILTERED_TARGETS = new Set([
    'op.course',
    'op.batch',
    'op.classroom',
    'op.house',
    'op.admission.register',
    'op.attendance.register',
    'account.journal',
    'op.campus.facility',
    'op.route',
  ]);
  if (CAMPUS_FILTERED_TARGETS.has(targetModel) && fieldName !== 'from_course_id' && fieldName !== 'to_course_id' && fieldName !== 'course_from_id' && fieldName !== 'course_to_id') {
    return { dependsOn: ['company_id'], filterByCompany: true };
  }
  return null;
}

/**
 * Models/Fields exempt from strict cross-campus isolation by default or via setting.
 * E.g. global reference catalogs (`res.country`, `res.currency`, `op.board.affiliation`),
 * cross-campus transfers (`op.student.course.change.req`, `student.migrate`),
 * or visiting faculty (`op.faculty`) when `allow_cross_campus_faculty = true`.
 */
export const CAMPUS_ISOLATION_EXEMPT_MODELS = new Set([
  'op.student.course.change.req',
  'op.student.progression',
  'student.migrate',
  'res.company',
  'res.users',
  'res.users.role',
  'ir.rule',
  'ir.model.access',
  'ir.sequence',
  'ir.cron',
  'queue.job',
  'mail.message',
  'comm.outbox',
]);

export const CAMPUS_ISOLATION_EXEMPT_TARGETS = new Set([
  'res.company',
  'res.users',
  'res.country',
  'res.country.state',
  'res.lang',
  'res.partner',
  'res.bank',
  'op.academic.year',
  'op.academic.term',
  'op.board.affiliation',
  'op.grade.scale',
  'op.program.level',
  'op.program',
  'op.department',
  'op.attendance.slot',
  'op.attendance.remark',
  'op.attendance.type',
  'op.parent.relationship',
  'op.parent',
  'op.fees.terms',
  'admission.stage',
  'product.category',
  'product.template',
  'product.product',
  'uom.uom',
]);

/** Sequence-backed fields (auto-generated when empty; UI shows 'Auto-generated on save'). */
export const SEQUENCE_BACKED_FIELDS: Record<string, string[]> = {
  'op.student': ['gr_no', 'pin', 'barcode'],
  'op.admission': ['application_number'],
  'op.student.course': ['roll_number'],
  'op.student.course.change.req': ['name'],
  'op.student.progression': ['name'],
  'op.subject.registration': ['name'],
  'op.student.withdrawal': ['name'],
  'op.fees.plan': ['name'],
  'op.course': ['code'],
  'op.batch': ['code'],
  'op.subject': ['code'],
  'op.department': ['code'],
  'op.classroom': ['code'],
  'op.house': ['code'],
  'op.attendance.register': ['code'],
  'op.assignment': ['sequence'],
  'grading.assignment': ['sequence'],
  'op.thesis.registration': ['code'],
  'op.library.card': ['number'],
  'op.media.unit': ['barcode'],
  'op.notice': ['notice_number'],
  'op.circular': ['circular_number'],
  'helpdesk.ticket': ['ticket_seq'],
  'hr.payslip': ['number'],
  'hr.employee': ['pin'],
  'account.move': ['name'],
  'account.payment': ['name'],
  'account.batch.payment': ['name'],
  'sale.order': ['name'],
  'purchase.order': ['name'],
  'stock.picking': ['name'],
  'e.sign.request': ['name'],
};
