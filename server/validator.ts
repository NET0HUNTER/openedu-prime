import {
  CAMPUS_ISOLATION_EXEMPT_MODELS,
  CAMPUS_ISOLATION_EXEMPT_TARGETS,
  DISTINCT_PAIR_RULES,
  MODEL_MAP,
  SELF_CYCLE_FIELDS,
  SEQUENCE_BACKED_FIELDS,
  getParentChildRulesForModel,
} from '../shared/meta/index.js';
import { ValidationError } from './sanitizer.js';

export interface ValidatorStoreLike {
  all(model: string): Record<string, any>[];
  byId(model: string, id: number): Record<string, any> | undefined;
  displayName(model: string, rec?: Record<string, any>): string;
  getSettings(): Record<string, any>;
}

/** Calculate whole-year age from a YYYY-MM-DD birth date string. */
export function computeAgeYears(birthDate?: unknown): number | null {
  if (!birthDate) return null;
  const d = new Date(String(birthDate));
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age;
}

/**
 * Authoritative Relational, Cross-Campus, Hierarchy, Uniqueness, Cycle & Locked-State Validator.
 * Runs on all user-facing creates, writes, and workflow actions across all 416 models.
 */
export function validateRecordIntegrity(
  store: ValidatorStoreLike,
  model: string,
  mergedRec: Record<string, any>,
  changedVals: Record<string, unknown>,
  mode: 'create' | 'write',
  existingRec?: Record<string, any>,
): { warnings: string[] } {
  const def = MODEL_MAP[model];
  const warnings: string[] = [];
  if (!def) return { warnings };

  const settings = store.getSettings();
  const fieldErrors: Record<string, string> = {};
  const recordId = Number(mergedRec.id || existingRec?.id || 0);

  // 0. Locked-state mutation guard on write()
  if (mode === 'write' && existingRec) {
    if (model === 'account.move' && existingRec.state === 'posted') {
      const financialKeys = ['partner_id', 'student_id', 'company_id', 'journal_id', 'invoice_date', 'move_type', 'amount_total'];
      const touchedLocked = financialKeys.filter(
        (k) => k in changedVals && String(changedVals[k] ?? '') !== String(existingRec[k] ?? ''),
      );
      // Allow state reset to draft or payment state reconciliation
      if (touchedLocked.length > 0 && changedVals.state !== 'draft') {
        fieldErrors[touchedLocked[0]] =
          'Posted financial entries cannot have core accounting fields modified. Reset to Draft or issue a Credit Note instead.';
      }
    }
    if (model === 'hr.payslip' && (existingRec.state === 'done' || existingRec.state === 'paid')) {
      const lockedKeys = ['employee_id', 'date_from', 'date_to', 'net_wage', 'basic_wage', 'company_id'];
      const touched = lockedKeys.filter(
        (k) => k in changedVals && String(changedVals[k] ?? '') !== String(existingRec[k] ?? ''),
      );
      if (touched.length > 0 && changedVals.state !== 'draft') {
        fieldErrors[touched[0]] = 'Finalized payslips cannot be modified. Reset to Draft first.';
      }
    }
    if (model === 'op.attendance.line' && existingRec.attendance_id) {
      const sheet = store.byId('op.attendance.sheet', Number(existingRec.attendance_id));
      const changingStatus = ['present', 'late', 'excused', 'absent', 'student_id'].some((k) => k in changedVals);
      if (sheet?.state === 'done' && changingStatus && changedVals.state !== 'draft') {
        fieldErrors.present = 'Attendance sheet is already finalized (Done). Reset the sheet to Draft before changing attendance statuses.';
      }
    }
  }

  // 1. Required fields check (only on create, or when explicitly clearing a required field on write)
  const seqFields = new Set(SEQUENCE_BACKED_FIELDS[model] ?? []);
  const hiddenByFeatureFlag = new Set<string>([
    ...(!settings.enable_boarding_houses ? ['boarding_status', 'house_id'] : []),
    ...(!settings.enable_kenyan_national_ids ? ['upi_no', 'assessment_no', 'cbc_pathway'] : []),
  ]);
  for (const f of Object.values(def.fields)) {
    if (!f.required || f.readonly || f.type === 'one2many' || f.type === 'many2many' || f.type === 'boolean') continue;
    if (seqFields.has(f.name) || hiddenByFeatureFlag.has(f.name)) continue;
    if (mode === 'write' && !(f.name in changedVals)) continue;
    const v = mergedRec[f.name];
    if (v === undefined || v === null || String(v).trim() === '') {
      // Allow person forms where `name` is composed from first_name + last_name
      if (f.name === 'name' && def.fields.first_name && mergedRec.first_name) continue;
      fieldErrors[f.name] = `${f.string} is required.`;
    }
  }

  // 2. Many2one foreign key target existence check (for touched FK fields)
  for (const [key, rawVal] of Object.entries(changedVals)) {
    const f = def.fields[key];
    if (!f || f.type !== 'many2one' || !f.relation) continue;
    if (rawVal === undefined || rawVal === null || rawVal === '' || rawVal === 0) continue;
    const targetId = Number(rawVal);
    if (!Number.isFinite(targetId) || !store.byId(f.relation, targetId)) {
      fieldErrors[key] = `Referenced ${f.string} (#${rawVal}) does not exist.`;
    }
  }

  // 3. Self-reference ancestor cycle guard (10 hierarchical models)
  const cycleFields = SELF_CYCLE_FIELDS[model] ?? [];
  for (const cf of cycleFields) {
    if (!(cf in changedVals) || !mergedRec[cf]) continue;
    const targetId = Number(mergedRec[cf]);
    if (recordId && targetId === recordId) {
      fieldErrors[cf] = `${def.fields[cf]?.string || cf} cannot reference itself.`;
      continue;
    }
    if (recordId) {
      const visited = new Set<number>([recordId]);
      let cur = store.byId(model, targetId);
      let depth = 0;
      while (cur && depth < 50) {
        if (visited.has(Number(cur.id))) {
          fieldErrors[cf] = `Circular hierarchy detected on ${def.fields[cf]?.string || cf}.`;
          break;
        }
        visited.add(Number(cur.id));
        const nextParent = Number(cur[cf] || 0);
        cur = nextParent ? store.byId(model, nextParent) : undefined;
        depth++;
      }
    }
  }

  // 4. Distinct source/destination pair guards (`from_course_id !== to_course_id`, `location_id !== location_dest_id`)
  for (const [a, b, msg] of DISTINCT_PAIR_RULES[model] ?? []) {
    if (!(a in changedVals) && !(b in changedVals)) continue;
    if (mergedRec[a] && mergedRec[b] && Number(mergedRec[a]) === Number(mergedRec[b])) {
      fieldErrors[b] = msg;
    }
  }

  // 5. Declarative Parent-Child Hierarchy Integrity (44 models)
  const parentChildRules = getParentChildRulesForModel(model);
  for (const rule of parentChildRules) {
    if (mode === 'write' && !(rule.childField in changedVals) && !(rule.parentField in changedVals)) continue;
    const childId = Number(mergedRec[rule.childField] || 0);
    const parentId = Number(mergedRec[rule.parentField] || 0);
    if (!childId || !parentId) continue;

    const childDef = def.fields[rule.childField];
    if (!childDef?.relation) continue;
    const childRec = store.byId(childDef.relation, childId);
    if (!childRec) continue;

    const childTargetParent = Number(childRec[rule.childTargetParentKey] || 0);
    if (!childTargetParent && rule.allowBlankOnChild) continue;
    if (rule.relaxSetting && settings[rule.relaxSetting] === true && !childTargetParent) continue;

    if (childTargetParent && childTargetParent !== parentId) {
      const childLabel = store.displayName(childDef.relation, childRec);
      const parentDef = def.fields[rule.parentField];
      const parentRec = parentDef?.relation ? store.byId(parentDef.relation, parentId) : undefined;
      const parentLabel = parentRec && parentDef?.relation ? store.displayName(parentDef.relation, parentRec) : `#${parentId}`;
      fieldErrors[rule.childField] = `${rule.message} ('${childLabel}' does not belong to '${parentLabel}').`;
    }
  }

  // 6. Specialized Domain Integrity Checks
  // 6a. op.admission: Register <-> Course (supports both single-course & multi-course fee-line registers)
  if (model === 'op.admission' && (mode === 'create' || 'register_id' in changedVals || 'course_id' in changedVals)) {
    const regId = Number(mergedRec.register_id || 0);
    const courseId = Number(mergedRec.course_id || 0);
    if (regId) {
      const reg = store.byId('op.admission.register', regId);
      if (reg) {
        if (mode === 'create' && (reg.state === 'cancel' || reg.state === 'done')) {
          fieldErrors.register_id = `Admission Register '${reg.name}' is ${reg.state} and cannot accept new applications.`;
        }
        if (courseId) {
          const feeLines = store.all('op.admission.fees.line').filter((l) => Number(l.register_id) === reg.id);
          const allowedCourseIds = new Set<number>();
          if (reg.course_id) allowedCourseIds.add(Number(reg.course_id));
          for (const fl of feeLines) if (fl.course_id) allowedCourseIds.add(Number(fl.course_id));
          if (allowedCourseIds.size > 0 && !allowedCourseIds.has(courseId)) {
            const cRec = store.byId('op.course', courseId);
            fieldErrors.course_id = `Course '${cRec?.name || `#${courseId}`}' is not offered under Admission Register '${reg.name}'.`;
          }
        }
      }
    }
    // Boarding consistency, gender safety & bed capacity on admission
    if (mergedRec.boarding_status === 'day' && mergedRec.house_id) {
      fieldErrors.house_id = 'A Day Scholar cannot be assigned to a Boarding House. Change Boarding Status to Boarder first.';
    } else if (mergedRec.house_id) {
      const house = store.byId('op.house', Number(mergedRec.house_id));
      if (house) {
        if (house.gender_type === 'boys' && mergedRec.gender === 'f') {
          fieldErrors.house_id = `Cannot assign a Female learner to Boys-only Boarding House '${house.name}'.`;
        } else if (house.gender_type === 'girls' && mergedRec.gender === 'm') {
          fieldErrors.house_id = `Cannot assign a Male learner to Girls-only Boarding House '${house.name}'.`;
        }
        const cap = Number(house.capacity ?? 0);
        if (cap > 0) {
          const occupants = store.all('op.student').filter((s) => !s.alumni_boolean && Number(s.house_id) === house.id).length;
          if (occupants >= cap) {
            fieldErrors.house_id = `Boarding House '${house.name}' is at full bed capacity (${occupants}/${cap}).`;
          }
        }
      }
    }
  }

  // 6b. op.student: Boarding gender safety, bed capacity, stream capacity warning & minor guardian warning
  if (model === 'op.student') {
    if (mergedRec.boarding_status === 'day' && mergedRec.house_id) {
      fieldErrors.house_id = 'A Day Scholar cannot be assigned to a Boarding House. Change Boarding Status to Boarder first.';
    } else if (mergedRec.house_id && (mode === 'create' || 'house_id' in changedVals || 'gender' in changedVals || 'boarding_status' in changedVals)) {
      const house = store.byId('op.house', Number(mergedRec.house_id));
      if (house) {
        if (house.gender_type === 'boys' && mergedRec.gender === 'f') {
          fieldErrors.house_id = `Cannot assign a Female learner to Boys-only Boarding House '${house.name}'.`;
        } else if (house.gender_type === 'girls' && mergedRec.gender === 'm') {
          fieldErrors.house_id = `Cannot assign a Male learner to Girls-only Boarding House '${house.name}'.`;
        }
        const cap = Number(house.capacity ?? 0);
        if (cap > 0) {
          const occupants = store.all('op.student').filter(
            (s) => s.id !== recordId && !s.alumni_boolean && Number(s.house_id) === house.id,
          ).length;
          if (occupants >= cap) {
            fieldErrors.house_id = `Boarding House '${house.name}' is at full bed capacity (${occupants}/${cap}).`;
          }
        }
      }
    }
    if (mergedRec.batch_id && (mode === 'create' || 'batch_id' in changedVals)) {
      const batch = store.byId('op.batch', Number(mergedRec.batch_id));
      const maxStu = Number(batch?.max_students ?? 0);
      if (batch && maxStu > 0) {
        const currentCount = store.all('op.student').filter(
          (s) => s.id !== recordId && !s.alumni_boolean && Number(s.batch_id) === batch.id,
        ).length;
        if (currentCount >= maxStu) {
          warnings.push(`Stream '${batch.name}' has reached or exceeded its target capacity (${currentCount}/${maxStu} learners).`);
        }
      }
    }
    if (mode === 'create' && !mergedRec.alumni_boolean) {
      const policy = String(settings.require_parent_on_admission || 'minors_only');
      const minorAge = Number(settings.guardian_minor_max_age ?? 18);
      const age = computeAgeYears(mergedRec.birth_date);
      const hasParent = (Array.isArray(mergedRec.parent_ids) && mergedRec.parent_ids.length > 0) || Boolean(String(mergedRec.emergency_contact || '').trim());
      if (!hasParent && (policy === 'always' || (policy === 'minors_only' && age !== null && age < minorAge))) {
        warnings.push('No Parent / Guardian is linked yet. Link a parent under the Parents & Contacts tab for alerts and billing.');
      }
    }
  }

  // 6b2. op.library.card: Holder-type consistency & single active card per holder
  if (model === 'op.library.card') {
    const cardType = String(mergedRec.type || 'student');
    if (cardType === 'student') {
      if (!mergedRec.student_id) {
        fieldErrors.student_id = 'A Student Library Card must be linked to a Student.';
      }
      if (mergedRec.faculty_id) {
        fieldErrors.faculty_id = 'A Student Library Card cannot also reference a Faculty member.';
      }
      if (mergedRec.student_id && mergedRec.active !== false) {
        const dup = store.all('op.library.card').find(
          (c) => c.id !== recordId && c.active !== false && Number(c.student_id) === Number(mergedRec.student_id),
        );
        if (dup) {
          fieldErrors.student_id = `This student already has an active Library Card (${dup.number}). Deactivate the existing card before issuing a replacement.`;
        }
      }
    } else if (cardType === 'faculty') {
      if (!mergedRec.faculty_id) {
        fieldErrors.faculty_id = 'A Faculty Library Card must be linked to a Faculty member.';
      }
      if (mergedRec.student_id) {
        fieldErrors.student_id = 'A Faculty Library Card cannot also reference a Student.';
      }
      if (mergedRec.faculty_id && mergedRec.active !== false) {
        const dup = store.all('op.library.card').find(
          (c) => c.id !== recordId && c.active !== false && Number(c.faculty_id) === Number(mergedRec.faculty_id),
        );
        if (dup) {
          fieldErrors.faculty_id = `This faculty member already has an active Library Card (${dup.number}). Deactivate the existing card first.`;
        }
      }
    }
  }

  // 6b3. op.media.unit: Unique physical barcode
  if (model === 'op.media.unit' && mergedRec.barcode && (mode === 'create' || 'barcode' in changedVals)) {
    const bc = String(mergedRec.barcode).trim().toUpperCase();
    const dup = store.all('op.media.unit').find((u) => u.id !== recordId && String(u.barcode || '').trim().toUpperCase() === bc);
    if (dup) {
      fieldErrors.barcode = `Media Unit barcode '${bc}' is already assigned to '${dup.name}'.`;
    }
  }

  // 6b4. hr.leave: Prevent overlapping approved/confirmed leaves for the same employee
  if (model === 'hr.leave' && mergedRec.employee_id && (mode === 'create' || 'employee_id' in changedVals || 'request_date_from' in changedVals || 'request_date_to' in changedVals || 'date_from' in changedVals || 'date_to' in changedVals)) {
    const sDate = String(mergedRec.request_date_from || mergedRec.date_from || '').slice(0, 10);
    const eDate = String(mergedRec.request_date_to || mergedRec.date_to || sDate).slice(0, 10);
    if (sDate && eDate && mergedRec.state !== 'refuse' && mergedRec.state !== 'cancel') {
      const overlap = store.all('hr.leave').find((lv) => {
        if (lv.id === recordId || Number(lv.employee_id) !== Number(mergedRec.employee_id)) return false;
        if (lv.state === 'refuse' || lv.state === 'cancel') return false;
        const ls = String(lv.request_date_from || lv.date_from || '').slice(0, 10);
        const le = String(lv.request_date_to || lv.date_to || ls).slice(0, 10);
        return Boolean(ls && le) && sDate <= le && eDate >= ls;
      });
      if (overlap) {
        fieldErrors.request_date_from = `Leave dates (${sDate} to ${eDate}) overlap with an existing leave request (#${overlap.id}).`;
      }
    }
  }

  // 6c. op.attendance.sheet: Register <-> Course/Batch consistency
  if (model === 'op.attendance.sheet' && mergedRec.register_id && (mode === 'create' || 'register_id' in changedVals || 'batch_id' in changedVals || 'course_id' in changedVals)) {
    const reg = store.byId('op.attendance.register', Number(mergedRec.register_id));
    if (reg) {
      if (reg.batch_id && mergedRec.batch_id && Number(reg.batch_id) !== Number(mergedRec.batch_id)) {
        fieldErrors.batch_id = `Stream / Batch does not match Attendance Register '${reg.name}'.`;
      }
      if (reg.course_id && mergedRec.course_id && Number(reg.course_id) !== Number(mergedRec.course_id)) {
        fieldErrors.course_id = `Year Group / Course does not match Attendance Register '${reg.name}'.`;
      }
    }
  }

  // 6d. op.exam.attendees & op.result.line: marks <= exam.total_marks
  if ((model === 'op.exam.attendees' || model === 'op.result.line') && mergedRec.exam_id && mergedRec.marks !== undefined && mergedRec.marks !== null) {
    const exam = store.byId('op.exam', Number(mergedRec.exam_id));
    const maxMarks = Number(exam?.total_marks ?? 0);
    if (maxMarks > 0 && Number(mergedRec.marks) > maxMarks) {
      fieldErrors.marks = `Obtained marks (${mergedRec.marks}) cannot exceed Exam Total Marks (${maxMarks}).`;
    }
  }

  // 6e. op.assignment.sub.line: marks <= assignment.marks
  if (model === 'op.assignment.sub.line' && mergedRec.assignment_id && mergedRec.marks !== undefined && mergedRec.marks !== null) {
    const asg = store.byId('op.assignment', Number(mergedRec.assignment_id));
    const maxMarks = Number(asg?.marks ?? 0);
    if (maxMarks > 0 && Number(mergedRec.marks) > maxMarks) {
      fieldErrors.marks = `Submission marks (${mergedRec.marks}) cannot exceed Assignment Max Marks (${maxMarks}).`;
    }
  }

  // 6f. op.media.movement: block issuing an already-issued physical library copy (handles both 'issue' and 'issued')
  if (model === 'op.media.movement' && mergedRec.media_unit_id && (mode === 'create' || 'media_unit_id' in changedVals || 'state' in changedVals)) {
    const unit = store.byId('op.media.unit', Number(mergedRec.media_unit_id));
    const isIssuing = mergedRec.state === 'issue' || mergedRec.state === 'issued' || !mergedRec.state;
    if (unit && (unit.state === 'issue' || unit.state === 'issued') && isIssuing) {
      const otherActive = store.all('op.media.movement').some(
        (m) => m.id !== recordId && Number(m.media_unit_id) === unit.id && (m.state === 'issue' || m.state === 'issued'),
      );
      if (otherActive) {
        fieldErrors.media_unit_id = `Library copy '${unit.barcode || unit.name}' is currently issued and must be returned first.`;
      }
    }
  }

  // 6g. op.grade.scale.line: prevent overlapping percentage ranges inside the same scale
  if (model === 'op.grade.scale.line' && mergedRec.scale_id && mergedRec.min_pct !== undefined && mergedRec.max_pct !== undefined) {
    const mn = Number(mergedRec.min_pct);
    const mx = Number(mergedRec.max_pct);
    const siblings = store.all('op.grade.scale.line').filter(
      (l) => Number(l.scale_id) === Number(mergedRec.scale_id) && l.id !== recordId,
    );
    const overlap = siblings.find((s) => mn <= Number(s.max_pct) && mx >= Number(s.min_pct));
    if (overlap) {
      fieldErrors.min_pct = `Score band ${mn}%–${mx}% overlaps with existing band '${overlap.name}' (${overlap.min_pct}%–${overlap.max_pct}%).`;
    }
  }

  // 6h. Student <-> Partner consistency on Finance/Transport/Library records
  if (['account.move', 'account.payment', 'op.transportation.agreement', 'op.library.card'].includes(model)) {
    if (mergedRec.student_id && mergedRec.partner_id && ('student_id' in changedVals || 'partner_id' in changedVals)) {
      const stu = store.byId('op.student', Number(mergedRec.student_id));
      if (stu) {
        const validPartnerIds = new Set<number>();
        if (stu.partner_id) validPartnerIds.add(Number(stu.partner_id));
        // Parent billing partner is ALSO valid!
        const parentIds: number[] = Array.isArray(stu.parent_ids) ? stu.parent_ids.map(Number) : [];
        for (const pid of parentIds) {
          const p = store.byId('op.parent', pid);
          if (p?.partner_id) validPartnerIds.add(Number(p.partner_id));
        }
        // Only flag if student has a known partner AND the selected partner belongs to a DIFFERENT student
        if (validPartnerIds.size > 0 && !validPartnerIds.has(Number(mergedRec.partner_id))) {
          const otherStu = store.all('op.student').find((s) => s.id !== stu.id && Number(s.partner_id) === Number(mergedRec.partner_id));
          if (otherStu) {
            fieldErrors.partner_id = `Selected Contact belongs to another student ('${store.displayName('op.student', otherStu)}'), not '${store.displayName('op.student', stu)}'.`;
          }
        }
      }
    }
  }

  // 7. Cross-Campus Consistency across all 225 campus-FK models (configurable via `campus_isolation_mode`)
  const isolationMode = String(settings.campus_isolation_mode || 'strict');
  if (isolationMode !== 'off' && def.fields.company_id && mergedRec.company_id && !CAMPUS_ISOLATION_EXEMPT_MODELS.has(model)) {
    const recCompanyId = Number(mergedRec.company_id);
    const recCompany = store.byId('res.company', recCompanyId);
    // HQ / Group-level entities can oversee child campuses without false positives
    const isGroupParent = recCompany?.campus_type === 'group';

    if (!isGroupParent) {
      const allowCrossFaculty = settings.allow_cross_campus_faculty !== false;
      const allowSharedSubjects = settings.allow_shared_subjects !== false;

      for (const f of Object.values(def.fields)) {
        if (f.type !== 'many2one' || !f.relation || f.name === 'company_id') continue;
        if (CAMPUS_ISOLATION_EXEMPT_TARGETS.has(f.relation)) continue;
        if (allowCrossFaculty && f.relation === 'op.faculty') continue;
        if (allowSharedSubjects && f.relation === 'op.subject') continue;
        // On write(), check only if company_id or this FK was touched
        if (mode === 'write' && !('company_id' in changedVals) && !(f.name in changedVals)) continue;

        const targetId = Number(mergedRec[f.name] || 0);
        if (!targetId) continue;
        const targetDef = MODEL_MAP[f.relation];
        if (!targetDef?.fields?.company_id) continue;
        const targetRec = store.byId(f.relation, targetId);
        if (!targetRec || !targetRec.company_id) continue; // Global/shared target is always allowed

        const targetCompanyId = Number(targetRec.company_id);
        if (targetCompanyId !== recCompanyId) {
          const targetCompany = store.byId('res.company', targetCompanyId);
          // Allow records belonging to an HQ/Group parent entity (shared across campuses)
          if (targetCompany?.campus_type === 'group') continue;

          const msg = `${f.string} '${store.displayName(f.relation, targetRec)}' belongs to ${targetCompany?.name || `Campus #${targetCompanyId}`}, which does not match selected Campus '${recCompany?.name || `Campus #${recCompanyId}`}'.`;
          if (isolationMode === 'strict') {
            fieldErrors[f.name] = msg;
          } else {
            warnings.push(msg);
          }
        }
      }
    }
  }

  // 8. Scoped Uniqueness Checks
  if (model === 'res.users' && mergedRec.login && (mode === 'create' || 'login' in changedVals)) {
    const normLogin = String(mergedRec.login).trim().toLowerCase();
    const dup = store.all('res.users').find((u) => u.id !== recordId && String(u.login || '').trim().toLowerCase() === normLogin);
    if (dup) fieldErrors.login = `Login '${mergedRec.login}' is already assigned to user '${dup.name}'.`;
  }
  if (model === 'op.student') {
    for (const uField of ['gr_no', 'pin', 'barcode', 'upi_no'] as const) {
      if (!(uField in changedVals) && mode === 'write') continue;
      const val = String(mergedRec[uField] || '').trim().toUpperCase();
      if (!val) continue;
      const dup = store.all('op.student').find((s) => s.id !== recordId && String(s[uField] || '').trim().toUpperCase() === val);
      if (dup) {
        fieldErrors[uField] = `${def.fields[uField]?.string || uField} '${val}' is already used by student '${store.displayName('op.student', dup)}'.`;
      }
    }
  }
  if ((model === 'fleet.vehicle' || model === 'op.vehicle') && mergedRec.license_plate && (mode === 'create' || 'license_plate' in changedVals)) {
    const plate = String(mergedRec.license_plate).trim().toUpperCase();
    const dup = store.all(model).find((v) => v.id !== recordId && String(v.license_plate || '').trim().toUpperCase() === plate);
    if (dup) fieldErrors.license_plate = `License plate '${plate}' is already registered.`;
  }
  if (model === 'op.exam.attendees' && mergedRec.exam_id && mergedRec.student_id && (mode === 'create' || 'exam_id' in changedVals || 'student_id' in changedVals)) {
    const dup = store.all('op.exam.attendees').find(
      (a) => a.id !== recordId && Number(a.exam_id) === Number(mergedRec.exam_id) && Number(a.student_id) === Number(mergedRec.student_id),
    );
    if (dup) fieldErrors.student_id = 'This student is already registered as an attendee for this exam.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new ValidationError(fieldErrors);
  }

  return { warnings };
}

/**
 * Guard destructive `unlink()` operations against locked financial/attendance records
 * and active referential dependencies (suggesting Archive instead).
 */
export function validateRecordUnlink(
  store: ValidatorStoreLike,
  model: string,
  rec: Record<string, any>,
): void {
  if (model === 'account.move' && rec.state === 'posted') {
    throw new ValidationError({
      state: `Cannot delete posted invoice '${rec.name || `#${rec.id}`}'. Reset to Draft or create a Credit Note instead.`,
    });
  }
  if (model === 'hr.payslip' && (rec.state === 'done' || rec.state === 'paid')) {
    throw new ValidationError({
      state: `Cannot delete finalized payslip '${rec.number || rec.name}'.`,
    });
  }
  if (model === 'op.attendance.sheet' && rec.state === 'done') {
    throw new ValidationError({
      state: `Cannot delete finalized attendance sheet '${rec.name}'. Reset to Draft first.`,
    });
  }

  const refChecks: Record<string, { childModel: string; fk: string; label: string }[]> = {
    'res.company': [
      { childModel: 'op.student', fk: 'company_id', label: 'students' },
      { childModel: 'op.course', fk: 'company_id', label: 'courses' },
    ],
    'op.course': [
      { childModel: 'op.student', fk: 'course_id', label: 'enrolled students' },
      { childModel: 'op.batch', fk: 'course_id', label: 'streams / batches' },
    ],
    'op.batch': [
      { childModel: 'op.student', fk: 'batch_id', label: 'enrolled students' },
    ],
    'op.student': [
      { childModel: 'account.move', fk: 'student_id', label: 'fee invoices' },
    ],
    'res.users.role': [
      { childModel: 'res.users', fk: 'role_id', label: 'assigned users' },
    ],
    'account.journal': [
      { childModel: 'account.move', fk: 'journal_id', label: 'accounting entries' },
    ],
  };

  for (const check of refChecks[model] ?? []) {
    const count = store.all(check.childModel).filter((c) => Number(c[check.fk]) === Number(rec.id)).length;
    if (count > 0) {
      throw new ValidationError({
        id: `Cannot delete ${MODEL_MAP[model]?.string || model} '${store.displayName(model, rec)}' because it is referenced by ${count} ${check.label}. Archive or reassign them first.`,
      });
    }
  }
}
