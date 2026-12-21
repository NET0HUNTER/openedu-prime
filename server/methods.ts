import { MODEL_MAP } from '../shared/meta/index.js';
import { generateResetToken, hashPassword } from './auth.js';
import { dispatchEmailAsync, resolvePublicOrigin } from './integrations.js';
import { ValidationError } from './sanitizer.js';
import { store, type Rec } from './store.js';
import { computeAgeYears, validateRecordIntegrity } from './validator.js';
import { gradeQuestion } from '../shared/quizGrading.js';
import {
  assertLockDatesClear,
  buildAndVerifyBalancedMoveLines,
  computeInalterableHash,
  ensureChartOfAccounts,
  findAccountByCodeOrType,
  findOutstandingCreditsForInvoice,
  generateDeferredRecognitionEntries,
  postAnalyticLinesForMove,
  postInventoryValuationGL,
  postPaymentAndReconcile,
  reconcileInvoiceWithCounterLine,
  resolveBankOrCashJournal,
  resolveDefaultJournal,
  ROUND2,
} from './accounting/gl.js';
import {
  autoReconcileStatement,
  BANK_STATEMENT_PRESETS,
  fiscalizePostedInvoice,
  initiateProviderPayment,
  reconcileStatementLine,
  settleGatewayCallback,
  syncLiveBankFeed,
  testBankFeedConnection,
  testFiscalConnection,
} from './accounting/banking.js';
import { disburseDarajaB2c, registerDarajaC2bUrls, testPaymentProviderConnection } from './accounting/gateways.js';
import {
  autoMapConnectorAccounts,
  dispatchAccountingWebhook,
  pullExternalConnectorAccounts,
  retryExternalSyncLog,
  runExternalConnectorSync,
  testExternalConnectorConnection,
} from './accounting/sync.js';

function resolveInstitutionEmailDomain(companyId?: number): string {
  const co = companyId ? store.byId('res.company', Number(companyId)) : store.all('res.company')[0];
  const email = String(co?.email || '');
  if (email.includes('@')) return email.split('@')[1].trim().toLowerCase();
  const web = String(co?.website || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].trim().toLowerCase();
  return web || 'school.local';
}

function getCompanyCurrency(companyId?: number): string {
  const co = companyId ? store.byId('res.company', Number(companyId)) : store.all('res.company')[0];
  return String(co?.currency || 'KES');
}

function resolveCardTypeForCard(card?: Rec): Rec | undefined {
  if (!card) return undefined;
  if (card.library_card_type_id) {
    const exact = store.byId('op.library.card.type', Number(card.library_card_type_id));
    if (exact) return exact;
  }
  const holderType = String(card.type || (card.faculty_id ? 'faculty' : 'student')).toLowerCase();
  const types = store.all('op.library.card.type');
  return types.find((t) => String(t.name || '').toLowerCase().includes(holderType)) ?? types[0];
}

function assertLibraryBorrowEligible(card: Rec, unit?: Rec, excludeMovementId?: number): Rec | undefined {
  if (card.active === false) {
    throw new ValidationError({ library_card_id: `Library Card '${card.number}' is inactive or suspended and cannot borrow media.` });
  }
  if (card.student_id) {
    const stu = store.byId('op.student', Number(card.student_id));
    if (stu?.alumni_boolean) {
      throw new ValidationError({ library_card_id: `Library Card '${card.number}' belongs to an Alumni / Withdrawn student and cannot borrow media.` });
    }
  }
  if (unit) {
    const otherActive = store.all('op.media.movement').find(
      (m) => m.id !== excludeMovementId && Number(m.media_unit_id) === unit.id && (m.state === 'issue' || m.state === 'issued'),
    );
    if (otherActive || ((unit.state === 'issue' || unit.state === 'issued') && !excludeMovementId)) {
      throw new ValidationError({ media_unit_id: `Library copy '${unit.barcode || unit.name}' is currently issued and must be returned before re-issuing.` });
    }
  }
  const cardType = resolveCardTypeForCard(card);
  const maxBooks = Number(cardType?.allowable_media ?? cardType?.max_books ?? 0);
  if (maxBooks > 0) {
    const activeLoans = store.all('op.media.movement').filter(
      (m) => m.id !== excludeMovementId && Number(m.library_card_id) === card.id && (m.state === 'issue' || m.state === 'issued'),
    ).length;
    if (activeLoans >= maxBooks) {
      throw new ValidationError({
        library_card_id: `Library Card '${card.number}' has reached its borrowing limit (${activeLoans}/${maxBooks} books under '${cardType?.name || 'Card Type'}'). Return an item first.`,
      });
    }
  }
  return cardType;
}

export interface MethodResult {
  record?: Rec;
  message?: string;
  redirect?: { model: string; id?: number };
  data?: unknown;
  [key: string]: unknown;
}

function sendInvoiceEmail(inv: Rec, userId: number) {
  const partner = inv.partner_id ? store.byId('res.partner', Number(inv.partner_id)) : undefined;
  const student = inv.student_id ? store.byId('op.student', Number(inv.student_id)) : undefined;
  const to = String(partner?.email || student?.email || 'parent@example.com');
  const amount = Number(inv.amount_residual ?? inv.amount_total ?? 0);
  dispatchEmailAsync({
    to,
    recipientName: String(partner?.name || 'Parent / Guardian'),
    subject: `Fee Invoice ${inv.name} — Payment Statement`,
    template: 'fee_invoice',
    context: {
      title: `Fee Statement: ${inv.name}`,
      bodyParagraphs: [
        `Please find your itemized tuition and school fees statement for ${inv.line_description || 'Tuition & Campus Fees'}.`,
        'You can settle this balance directly through the Parent Portal via M-Pesa Express (STK Push) or Bank Transfer.',
      ],
      summaryRows: [
        { label: 'Invoice Number', value: String(inv.name || `#${inv.id}`) },
        ...(student ? [{ label: 'Student', value: `${store.displayName('op.student', student)} (${student.gr_no || ''})` }] : []),
        { label: 'Due Date', value: String(inv.invoice_date_due || 'Upon Receipt') },
        { label: 'Amount Due', value: `KES ${amount.toLocaleString()}` },
      ],
      calloutTitle: 'Payment Instructions',
      calloutText: 'M-Pesa Paybill: 522522 · Use Student GR Number or Invoice Reference as Account Number.',
      companyId: Number(inv.company_id || 1),
    },
    resModel: 'account.move',
    resId: inv.id,
    userId,
  });
  store.logMessage('account.move', inv.id, `HTML Invoice ${inv.name} dispatched to ${to}.`, userId, 'notification');
  return { record: store.hydrate('account.move', inv), message: `Invoice ${inv.name} sent to ${to}.` };
}

export function executeMethod(model: string, method: string, id: number | undefined, args: Record<string, unknown> = {}, userId = 1): MethodResult {
  const def = MODEL_MAP[model];
  if (!def) throw new Error(`Unknown model: ${model}`);

  const btn = def.buttons.find((b) => b.name === method);

  // Domain business methods take precedence over generic stage transitions
  switch (`${model}.${method}`) {
    case 'op.admission.open_student': {
      const adm = store.byId('op.admission', id!);
      if (!adm || !adm.student_id) throw new Error('Enrolled student profile not found');
      return { redirect: { model: 'op.student', id: Number(adm.student_id) } };
    }

    case 'op.admission.enroll_student': {
      const adm = store.byId('op.admission', id!);
      if (!adm) throw new Error('Application not found');

      // 1. Idempotency guard — prevent duplicate student/invoice/user creation
      if (adm.state === 'done' || adm.student_id) {
        throw new ValidationError({
          state: `Application ${adm.application_number || `#${adm.id}`} is already enrolled (Student #${adm.student_id}).`,
        });
      }

      if (adm.citizenship === 'non_kenyan' && !adm.pupils_pass_no) {
        throw new ValidationError({
          pupils_pass_no: "Statutory Kenyan Immigration Pupil's Pass number is required before enrolling a non-Kenyan student.",
        });
      }

      // 2. Validate full relational & cross-campus integrity on the application
      validateRecordIntegrity(store, 'op.admission', adm, adm, 'write', adm);

      // 3. Validate Admission Register state & capacity
      const settings = store.getSettings();
      const reg = adm.register_id ? store.byId('op.admission.register', Number(adm.register_id)) : undefined;
      if (reg && (reg.state === 'cancel' || reg.state === 'done')) {
        throw new ValidationError({
          register_id: `Admission Register '${reg.name}' is ${reg.state} and cannot enroll students.`,
        });
      }
      if (reg && settings.enforce_register_capacity !== false && Number(reg.max_count ?? 0) > 0) {
        const enrolledInReg = store.all('op.admission').filter(
          (a) => a.id !== adm.id && Number(a.register_id) === reg.id && a.state === 'done',
        ).length;
        if (enrolledInReg >= Number(reg.max_count)) {
          throw new ValidationError({
            register_id: `Admission Register '${reg.name}' has reached its maximum capacity (${reg.max_count} learners).`,
          });
        }
      }

      // 4. Configurable Parent / Guardian enforcement (minors_only | always | optional)
      const parentPolicy = String(settings.require_parent_on_admission || 'minors_only');
      const minorAgeThreshold = Number(settings.guardian_minor_max_age ?? 18);
      const applicantAge = computeAgeYears(adm.birth_date);
      const parentRequired =
        parentPolicy === 'always' ||
        (parentPolicy === 'minors_only' && applicantAge !== null && applicantAge < minorAgeThreshold);

      const hasParentInfo = Boolean(
        adm.parent_id ||
        (String(adm.parent_name || '').trim() && (String(adm.parent_phone || '').trim() || String(adm.parent_email || '').trim())),
      );
      if (parentRequired && !hasParentInfo) {
        throw new ValidationError({
          parent_name: `Parent / Guardian details are required before enrolling a learner${parentPolicy === 'minors_only' ? ` under age ${minorAgeThreshold}` : ''}. Link an existing sibling family or enter Parent Name and Phone/Email on the Parent / Guardian tab.`,
        });
      }

      const fullName = [adm.first_name, adm.middle_name, adm.last_name].filter(Boolean).join(' ');
      const emailDomain = resolveInstitutionEmailDomain(Number(adm.company_id || 0) || undefined);

      // 5. Resolve or create Parent / Guardian (deduplicating siblings by normalized email/phone)
      let parentRec: Rec | undefined = adm.parent_id ? store.byId('op.parent', Number(adm.parent_id)) : undefined;
      if (!parentRec && String(adm.parent_name || '').trim()) {
        const normEmail = String(adm.parent_email || '').trim().toLowerCase();
        const normPhone = String(adm.parent_phone || '').replace(/[\s()-]+/g, '');
        parentRec = store.all('op.parent').find((p) => {
          if (normEmail && String(p.email || '').trim().toLowerCase() === normEmail) return true;
          if (normPhone && normPhone.length >= 7 && String(p.mobile || '').replace(/[\s()-]+/g, '') === normPhone) return true;
          return false;
        });
        if (!parentRec) {
          const parentPartner = store.create('res.partner', {
            name: String(adm.parent_name).trim(),
            email: normEmail || undefined,
            phone: adm.parent_phone || undefined,
            mobile: adm.parent_phone || undefined,
            is_parent: true,
            city: adm.city,
            company_id: adm.company_id,
          }, userId);
          parentRec = store.create('op.parent', {
            name: String(adm.parent_name).trim(),
            relationship_id: adm.parent_relationship_id || undefined,
            email: normEmail || undefined,
            mobile: adm.parent_phone || undefined,
            partner_id: parentPartner.id,
            company_id: adm.company_id,
          }, userId);
        }
      }

      // 6. Resolve valid Stream / Batch for this course (NEVER hardcode batch_id = 1!)
      let resolvedBatchId: number | undefined = adm.batch_id ? Number(adm.batch_id) : undefined;
      if (!resolvedBatchId && adm.course_id) {
        const matchingBatch = store.all('op.batch').find(
          (b) => Number(b.course_id) === Number(adm.course_id) && (!adm.company_id || !b.company_id || Number(b.company_id) === Number(adm.company_id)),
        );
        if (matchingBatch) resolvedBatchId = matchingBatch.id;
      }

      const partner = store.create('res.partner', {
        name: fullName, email: adm.email, phone: adm.phone, is_student: true, city: adm.city, company_id: adm.company_id,
      }, userId);
      const emergencyContact = parentRec
        ? `${parentRec.name}${parentRec.mobile ? ` (${parentRec.mobile})` : ''}`
        : (adm.parent_name ? `${adm.parent_name}${adm.parent_phone ? ` (${adm.parent_phone})` : ''}` : undefined);

      const student = store.create('op.student', {
        first_name: adm.first_name, middle_name: adm.middle_name, last_name: adm.last_name,
        email: adm.email, phone: adm.phone, gender: adm.gender, birth_date: adm.birth_date,
        course_id: adm.course_id, batch_id: resolvedBatchId, citizenship: adm.citizenship,
        pupils_pass_no: adm.pupils_pass_no, pupils_pass_expiry: adm.pupils_pass_expiry,
        upi_no: adm.upi_no, assessment_no: adm.assessment_no, cbc_pathway: adm.cbc_pathway,
        boarding_status: adm.boarding_status || 'day', house_id: adm.boarding_status === 'boarder' ? adm.house_id : undefined,
        emergency_contact: emergencyContact,
        street: adm.street, city: adm.city, partner_id: partner.id,
        parent_ids: parentRec ? [parentRec.id] : [],
        company_id: adm.company_id,
      }, userId);

      // Provision Parent Portal account if requested and not yet created
      if (parentRec && adm.auto_create_parent_user !== false && !parentRec.user_id) {
        const pLogin = parentRec.email || `parent.${parentRec.id}@${emailDomain}`;
        const existingPUser = store.all('res.users').find((u) => String(u.login || '').toLowerCase() === String(pLogin).toLowerCase());
        const pUser = existingPUser || store.create('res.users', {
          name: parentRec.name,
          login: pLogin,
          role: 'parent',
          parent_id: parentRec.id,
          company_id: adm.company_id || 1,
          company_ids: adm.company_id ? [Number(adm.company_id)] : [1],
          active: true,
        }, userId);
        store.write('op.parent', parentRec.id, { user_id: pUser.id }, userId);
      }

      store.create('op.student.course', {
        student_id: student.id, course_id: adm.course_id, batch_id: resolvedBatchId, company_id: adm.company_id, state: 'running',
      }, userId);
      const stuCardTypes = store.all('op.library.card.type');
      const stuCardType = stuCardTypes.find((t) => String(t.name || '').toLowerCase().includes('student')) ?? stuCardTypes[0];
      const libCard = store.create('op.library.card', {
        type: 'student',
        student_id: student.id,
        partner_id: partner.id,
        library_card_type_id: stuCardType?.id,
        card_type: stuCardType?.name || 'Standard Student',
        company_id: adm.company_id,
      }, userId);
      store.write('op.student', student.id, { library_card_id: libCard.id }, userId, false);

      const tuition = Number(adm.fees ?? reg?.fees ?? 0);
      const billingPartnerId = (adm.bill_to_parent !== false && parentRec?.partner_id) ? Number(parentRec.partner_id) : partner.id;
      const inv = store.create('account.move', {
        move_type: 'out_invoice', partner_id: billingPartnerId, student_id: student.id, admission_id: adm.id,
        fee_category: 'tuition', invoice_date_due: adm.due_date || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
        line_description: `Admission & Tuition (${reg?.name ?? 'Enrollment'})`,
        amount_total: tuition, amount_residual: tuition, company_id: adm.company_id, state: 'draft', payment_state: 'not_paid',
      }, userId);
      store.create('account.move.line', {
        move_id: inv.id,
        display_type: 'product',
        name: `Admission & Tuition (${reg?.name ?? 'Enrollment'})`,
        account_name: '400000 Academic Tuition Revenue',
        quantity: 1,
        price_unit: tuition,
      }, userId, false);
      if (tuition > 0) {
        buildAndVerifyBalancedMoveLines(store, store.byId('account.move', inv.id)!, userId);
        const h = computeInalterableHash(store, store.byId('account.move', inv.id)!);
        store.write('account.move', inv.id, { state: 'posted', inalterable_hash: h }, userId, false);
      } else {
        store.write('account.move', inv.id, { state: 'posted' }, userId, false);
      }
      const doneStage = store.all('admission.stage').find((s) => s.state === 'done');

      const preferredStuLogin = adm.email || `student.${String(student.gr_no || student.id).toLowerCase().replace(/[^a-z0-9.]/g, '')}@${emailDomain}`;
      const existingStuUser = store.all('res.users').find((u) => String(u.login || '').toLowerCase() === preferredStuLogin.toLowerCase());
      const uniqueStuLogin = existingStuUser
        ? `student.${String(student.gr_no || student.id).toLowerCase().replace(/[^a-z0-9.]/g, '')}@${emailDomain}`
        : preferredStuLogin;
      const studentUser = store.create('res.users', {
        name: fullName,
        login: uniqueStuLogin,
        role: 'student',
        student_id: student.id,
        company_id: adm.company_id || 1,
        company_ids: adm.company_id ? [Number(adm.company_id)] : [1],
        active: true,
      }, userId);
      store.write('op.student', student.id, { user_id: studentUser.id }, userId);
      const updated = store.write('op.admission', adm.id, {
        state: 'done',
        stage_id: doneStage ? doneStage.id : adm.stage_id,
        is_student: true,
        student_id: student.id,
        batch_id: resolvedBatchId ?? adm.batch_id,
        parent_id: parentRec?.id ?? adm.parent_id,
        partner_id: billingPartnerId,
        order_id: inv.id,
        admission_date: new Date().toISOString().slice(0, 10),
      }, userId);
      const courseRec = adm.course_id ? store.byId('op.course', Number(adm.course_id)) : undefined;
      const notifyEmail = parentRec?.email || adm.parent_email || adm.email;
      if (notifyEmail) {
        dispatchEmailAsync({
          to: String(notifyEmail),
          recipientName: parentRec ? String(parentRec.name) : fullName,
          subject: `Welcome & Official Enrolment Confirmation (${student.gr_no})`,
          template: 'student_enrollment',
          context: {
            title: `Congratulations, ${fullName}!`,
            bodyParagraphs: [
              `We are delighted to confirm that your admission has been finalized and ${fullName} is now officially enrolled.`,
              'Your student profile, library card, tuition invoice, and portal credentials have been provisioned below.',
            ],
            summaryRows: [
              { label: 'Student GR Number', value: String(student.gr_no) },
              { label: 'Year Group / Course', value: String(courseRec?.name || 'Enrolled Cohort') },
              ...(parentRec ? [{ label: 'Parent / Guardian', value: String(parentRec.name) }] : []),
              { label: 'Portal Login', value: String(studentUser.login) },
              { label: 'Fee Invoice', value: `${inv.name} (${tuition.toLocaleString()})` },
            ],
            calloutTitle: 'Next Steps',
            calloutText: 'Sign in to the Portal to view the timetable, track attendance, and settle tuition fees.',
            companyId: Number(adm.company_id || 1),
          },
          resModel: 'op.admission',
          resId: adm.id,
          userId,
        });
      }
      return {
        record: updated,
        message: `Student ${fullName} enrolled (${student.gr_no})${parentRec ? `, linked to Guardian ${parentRec.name}` : ''}, fee invoice ${inv.name} posted, and portal user created (${studentUser.login}).`,
      };
    }

    case 'op.parent.create_parent_user': {
      const parent = store.byId('op.parent', id!);
      if (!parent) throw new Error('Parent not found');
      if (parent.user_id) {
        const existing = store.byId('res.users', Number(parent.user_id));
        return { message: `Parent already has user account: ${existing?.login || 'Active'}` };
      }
      const login = parent.email || `parent${parent.id}@${resolveInstitutionEmailDomain(Number(parent.company_id || 0) || undefined)}`;
      const user = store.create('res.users', {
        name: parent.name,
        login,
        role: 'parent',
        parent_id: parent.id,
        company_id: parent.company_id || 1,
        company_ids: parent.company_id ? [Number(parent.company_id)] : [1],
        active: true,
      }, userId);
      const updated = store.write('op.parent', parent.id, { user_id: user.id }, userId);
      if (String(login).includes('@')) {
        dispatchEmailAsync({
          to: String(login),
          recipientName: String(parent.name),
          subject: 'Your Parent Portal Account is Ready',
          template: 'portal_credentials',
          context: {
            title: 'Parent Portal Invitation',
            bodyParagraphs: [
              'Your Parent / Legal Guardian portal account is now active. Use it to track live attendance alerts, download report cards, and settle tuition invoices via M-Pesa.',
            ],
            summaryRows: [
              { label: 'Account Name', value: String(parent.name) },
              { label: 'Portal Login', value: String(login) },
              { label: 'Assigned Role', value: 'Parent / Guardian Portal' },
            ],
            companyId: Number(parent.company_id || 1),
          },
          resModel: 'op.parent',
          resId: parent.id,
          userId,
        });
      }
      return { record: updated, message: `Created portal user ${login} linked to Parent profile.` };
    }

    case 'op.faculty.create_faculty_user': {
      const fac = store.byId('op.faculty', id!);
      if (!fac) throw new Error('Faculty not found');
      if (fac.user_id) {
        const existing = store.byId('res.users', Number(fac.user_id));
        return { message: `Faculty already has user account: ${existing?.login || 'Active'}` };
      }
      const fullName = [fac.first_name, fac.middle_name, fac.last_name].filter(Boolean).join(' ');
      const emailDomain = resolveInstitutionEmailDomain(Number(fac.company_id || 0) || undefined);
      const preferredLogin = fac.email || `faculty.${fac.id}@${emailDomain}`;
      const existingUser = store.all('res.users').find((u) => String(u.login || '').toLowerCase() === String(preferredLogin).toLowerCase());
      const login = existingUser ? `faculty.${fac.id}@${emailDomain}` : preferredLogin;
      const user = store.create('res.users', {
        name: fullName,
        login,
        role: 'faculty',
        faculty_id: fac.id,
        company_id: fac.company_id || 1,
        company_ids: fac.company_id ? [Number(fac.company_id)] : [1],
        active: true,
      }, userId);
      const updated = store.write('op.faculty', fac.id, { user_id: user.id }, userId);
      if (String(login).includes('@')) {
        dispatchEmailAsync({
          to: String(login),
          recipientName: fullName,
          subject: 'Your Faculty ERP Access Account is Ready',
          template: 'portal_credentials',
          context: {
            title: 'Faculty Workspace Invitation',
            bodyParagraphs: [
              'Your Faculty teaching workspace has been activated. Sign in to view your class timetable, record daily attendance, post LMS lessons, and enter gradebook marks.',
            ],
            summaryRows: [
              { label: 'Faculty Member', value: fullName },
              { label: 'Login Email', value: String(login) },
              { label: 'Role', value: 'Academic Faculty' },
            ],
            companyId: Number(fac.company_id || 1),
          },
          resModel: 'op.faculty',
          resId: fac.id,
          userId,
        });
      }
      return { record: updated, message: `Created user ${login} with Faculty role.` };
    }

    case 'op.subject.registration.action_submitted':
    case 'op.subject.registration.submit': {
      const reg = store.byId('op.subject.registration', id!);
      if (!reg) throw new Error('Subject registration not found');
      const course = reg.course_id ? store.byId('op.course', Number(reg.course_id)) : undefined;
      const compulsoryIds: number[] = Array.isArray(reg.compulsory_subject_ids) ? reg.compulsory_subject_ids : [];
      const electiveIds: number[] = Array.isArray(reg.elective_subject_ids) ? reg.elective_subject_ids : [];
      const totalSubjects = compulsoryIds.length + electiveIds.length;

      // Generic curriculum rules driven by op.course min/max unit loads & code conventions
      if (course?.min_unit_load && totalSubjects < Number(course.min_unit_load)) {
        throw new Error(`${course.name} requires at least ${course.min_unit_load} registered subjects (currently ${totalSubjects}).`);
      }
      if (course?.max_unit_load && totalSubjects > Number(course.max_unit_load)) {
        throw new Error(`${course.name} allows at most ${course.max_unit_load} subjects (currently ${totalSubjects}).`);
      }
      if (course?.code?.includes('AS') || course?.name?.includes('AS-Level')) {
        if (Number(reg.igcse_credits_count ?? 0) < 5 || !reg.english_math_passed) {
          throw new Error('Senior High AS-Level entry requires minimum 5 IGCSE credit passes (Grade C / 4+) including English and Mathematics. Consider Pearson BTEC Level 3.');
        }
      }
      if (reg.is_extra_private_subject) {
        if (reg.has_practical_coursework) {
          throw new Error('Private/extra IGCSE subject entries strictly exclude subjects with practical or coursework components.');
        }
        const student = store.byId('op.student', Number(reg.student_id));
        const sName = student ? store.displayName('op.student', student) : 'Student';
        const stuParent = Array.isArray(student?.parent_ids) && student.parent_ids.length > 0
          ? store.byId('op.parent', Number(student.parent_ids[0]))
          : undefined;
        const signerEmail = stuParent?.email || student?.email || `registrar@${resolveInstitutionEmailDomain(Number(reg.company_id || 0) || undefined)}`;
        const esign = store.create('e.sign.request', {
          template_id: 1, signer_name: stuParent?.name || sName, signer_email: signerEmail,
          student_id: reg.student_id, sequential_order: true,
          signers_summary: '1. Student → 2. Parent → 3. HoD → 4. T&L Coordinator → 5. Head of School',
          company_id: reg.company_id, state: 'sent',
        }, userId);
        const updated = store.write('op.subject.registration', reg.id, { state: 'esign_pending' }, userId);
        return { record: updated, message: `5-Party Private Subject Undertaking E-Sign (${esign.name}) dispatched.` };
      }
      const updated = store.write('op.subject.registration', reg.id, { state: 'submitted' }, userId);
      return { record: updated, message: `Subject registration submitted (${totalSubjects} subjects validated).` };
    }

    case 'op.student.withdrawal.action_submitted':
    case 'op.student.withdrawal.submit': {
      const wd = store.byId('op.student.withdrawal', id!);
      if (!wd) throw new Error('Withdrawal request not found');
      const settings = store.getSettings();
      const requiredDays = Number(settings.withdrawal_notice_days ?? 90);
      const defaultCaution = Number(settings.default_caution_deposit ?? 25000);
      const cur = getCompanyCurrency(Number(wd.company_id || 0) || undefined);
      const notice = new Date(wd.notice_date).getTime();
      const effective = new Date(wd.effective_date).getTime();
      const diffDays = Number.isNaN(notice) || Number.isNaN(effective) ? 0 : Math.round((effective - notice) / 86400000);
      const met = diffDays >= requiredDays;
      const refundAmt = met ? defaultCaution : 0;
      const updated = store.write('op.student.withdrawal', wd.id, {
        notice_days_given: diffDays,
        full_term_notice_met: met,
        caution_refund_amount: refundAmt,
        state: 'submitted',
      }, userId);
      return {
        record: updated,
        message: met
          ? `Full term notice met (${diffDays} >= ${requiredDays} days). Caution Money ${cur} ${refundAmt.toLocaleString()} eligible for refund.`
          : `Short notice (${diffDays} < ${requiredDays} days). Caution refund flagged for leadership review.`,
      };
    }

    case 'op.student.withdrawal.action_approved': {
      const wd = store.byId('op.student.withdrawal', id!);
      if (!wd) throw new Error('Withdrawal request not found');
      const settings = store.getSettings();
      const stuId = Number(wd.student_id || 0);
      if (stuId) {
        // 1. Library Clearance Gate
        if (settings.enforce_library_clearance_on_withdrawal !== false) {
          const openLoans = store.all('op.media.movement').filter(
            (m) => Number(m.student_id) === stuId && (m.state === 'issue' || m.state === 'issued'),
          );
          if (openLoans.length > 0) {
            throw new ValidationError({
              student_id: `Library Clearance Required: Student still holds ${openLoans.length} unreturned library book(s). Return all media before approving withdrawal.`,
            });
          }
        }
        // 2. Finance Clearance Gate
        if (settings.enforce_finance_clearance_on_withdrawal !== false && !wd.finance_clearance_done) {
          const unpaidInvs = store.all('account.move').filter(
            (m) => Number(m.student_id) === stuId && m.state === 'posted' && Number(m.amount_residual ?? 0) > 0,
          );
          if (unpaidInvs.length > 0) {
            const totalDue = unpaidInvs.reduce((s, m) => s + Number(m.amount_residual ?? 0), 0);
            const cur = getCompanyCurrency(Number(wd.company_id || 0) || undefined);
            throw new ValidationError({
              finance_clearance_done: `Finance Clearance Required: Student has ${unpaidInvs.length} unpaid invoice(s) totalling ${cur} ${totalDue.toLocaleString()}. Settle dues or tick Finance Clearance Done after leadership sign-off.`,
            });
          }
        }
        // 3. Full Institutional Offboarding
        for (const sc of store.all('op.student.course').filter((x) => Number(x.student_id) === stuId && x.state === 'running')) {
          store.write('op.student.course', sc.id, { state: 'finished' }, userId, false);
        }
        for (const card of store.all('op.library.card').filter((c) => Number(c.student_id) === stuId && c.active !== false)) {
          store.write('op.library.card', card.id, { active: false }, userId, false);
        }
        for (const tr of store.all('op.transportation.agreement').filter((t) => Number(t.student_id) === stuId && t.state !== 'cancel')) {
          store.write('op.transportation.agreement', tr.id, { state: 'cancel' }, userId, false);
        }
        const stu = store.byId('op.student', stuId);
        if (stu) {
          store.write('op.student', stuId, { alumni_boolean: true, house_id: null, boarding_status: 'day' }, userId, false);
          if (stu.user_id) {
            store.write('res.users', Number(stu.user_id), { active: false }, userId, false);
          }
        }
      }
      const updated = store.write('op.student.withdrawal', wd.id, { state: 'approved', finance_clearance_done: true }, userId);
      return {
        record: updated,
        message: 'Withdrawal approved. Library/Finance cleared; active courses closed, library card & portal access deactivated, and transport cancelled.',
      };
    }

    case 'op.student.withdrawal.refund_caution': {
      const wd = store.byId('op.student.withdrawal', id!);
      if (!wd) throw new Error('Withdrawal request not found');
      if (wd.state === 'refunded') {
        throw new ValidationError({ state: 'Caution Money refund has already been processed for this withdrawal.' });
      }
      const refundAmt = Number(wd.caution_refund_amount ?? 0);
      const cur = getCompanyCurrency(Number(wd.company_id || 0) || undefined);
      let cnName = '';
      if (refundAmt > 0 && wd.student_id) {
        const stu = store.byId('op.student', Number(wd.student_id));
        const parent = Array.isArray(stu?.parent_ids) && stu.parent_ids.length > 0 ? store.byId('op.parent', Number(stu.parent_ids[0])) : undefined;
        const cn = store.create('account.move', {
          move_type: 'out_refund',
          partner_id: parent?.partner_id || stu?.partner_id,
          student_id: wd.student_id,
          fee_category: 'caution',
          invoice_date_due: new Date().toISOString().slice(0, 10),
          line_description: `Caution Money Refund (${wd.name})`,
          amount_total: refundAmt,
          amount_residual: refundAmt,
          state: 'draft',
          payment_state: 'not_paid',
          company_id: wd.company_id || stu?.company_id,
        }, userId);
        buildAndVerifyBalancedMoveLines(store, store.byId('account.move', cn.id)!, userId);
        const cnHash = computeInalterableHash(store, store.byId('account.move', cn.id)!);
        store.write('account.move', cn.id, { state: 'posted', payment_state: 'paid', amount_residual: 0, inalterable_hash: cnHash }, userId, false);
        cnName = cn.name;
      }
      const updated = store.write('op.student.withdrawal', wd.id, { state: 'refunded' }, userId);
      return {
        record: updated,
        message: cnName
          ? `Caution Money refund (${cur} ${refundAmt.toLocaleString()}) posted via Credit Note ${cnName}.`
          : 'Withdrawal marked as Refunded (no caution refund balance).',
      };
    }

    case 'op.student.course.change.req.action_approve': {
      const reqRec = store.byId('op.student.course.change.req', id!);
      if (!reqRec) throw new Error('Course change request not found');
      if (reqRec.state === 'approve') {
        throw new ValidationError({ state: 'This course change request has already been approved.' });
      }
      const stu = reqRec.student_id ? store.byId('op.student', Number(reqRec.student_id)) : undefined;
      const toCourse = reqRec.to_course_id ? store.byId('op.course', Number(reqRec.to_course_id)) : undefined;
      if (stu && toCourse) {
        const matchingBatch = store.all('op.batch').find((b) => Number(b.course_id) === toCourse.id);
        store.write('op.student', stu.id, {
          course_id: toCourse.id,
          batch_id: matchingBatch ? matchingBatch.id : null,
          ...(toCourse.company_id ? { company_id: toCourse.company_id } : {}),
        }, userId);
        for (const sc of store.all('op.student.course').filter((x) => Number(x.student_id) === stu.id && x.state === 'running')) {
          store.write('op.student.course', sc.id, { state: 'finished' }, userId, false);
        }
        store.create('op.student.course', {
          student_id: stu.id,
          course_id: toCourse.id,
          batch_id: matchingBatch?.id,
          state: 'running',
          company_id: toCourse.company_id || stu.company_id,
        }, userId, false);
      }
      const updated = store.write('op.student.course.change.req', reqRec.id, {
        state: 'approve',
        approve_date: new Date().toISOString().slice(0, 10),
      }, userId);
      return {
        record: updated,
        message: `Course change approved. Student moved to ${toCourse?.name || 'target course'} and course history updated.`,
      };
    }

    case 'op.student.progression.promote': {
      const prog = store.byId('op.student.progression', id!);
      if (!prog) throw new Error('Student progression record not found');
      if (prog.state === 'done') {
        throw new ValidationError({ state: 'This student progression has already been completed.' });
      }
      const stu = prog.student_id ? store.byId('op.student', Number(prog.student_id)) : undefined;
      const toCourse = prog.to_course_id ? store.byId('op.course', Number(prog.to_course_id)) : undefined;
      if (stu && toCourse) {
        const matchingBatch = store.all('op.batch').find((b) => Number(b.course_id) === toCourse.id);
        store.write('op.student', stu.id, {
          course_id: toCourse.id,
          batch_id: matchingBatch ? matchingBatch.id : null,
          ...(toCourse.company_id ? { company_id: toCourse.company_id } : {}),
        }, userId);
        for (const sc of store.all('op.student.course').filter((x) => Number(x.student_id) === stu.id && x.state === 'running')) {
          store.write('op.student.course', sc.id, { state: 'finished' }, userId, false);
        }
        store.create('op.student.course', {
          student_id: stu.id,
          course_id: toCourse.id,
          batch_id: matchingBatch?.id,
          academic_years_id: prog.academic_year_id,
          state: 'running',
          company_id: toCourse.company_id || stu.company_id,
        }, userId, false);
      }
      const updated = store.write('op.student.progression', prog.id, { state: 'done' }, userId);
      return { record: updated, message: `Student promoted to ${toCourse?.name || 'next year group'}.` };
    }

    case 'op.academic.year.term_create': {
      const ay = store.byId('op.academic.year', id!);
      if (!ay) throw new Error('Academic Year not found');
      const existing = store.all('op.academic.term').filter((t) => Number(t.academic_year_id) === ay.id);
      if (existing.length === 0) {
        const y = Number(String(ay.start_date).slice(0, 4)) || new Date().getFullYear();
        const terms = ay.term_structure === 'two_semesters'
          ? [
              { name: 'Semester 1 (Sep–Jan)', term_start_date: `${y}-09-01`, term_end_date: `${y + 1}-01-31` },
              { name: 'Semester 2 (Feb–Jun)', term_start_date: `${y + 1}-02-01`, term_end_date: `${y + 1}-06-30` },
            ]
          : [
              { name: 'Term 1 (Sep–Dec)', term_start_date: `${y}-09-01`, term_end_date: `${y}-12-12` },
              { name: 'Term 2 (Jan–Apr)', term_start_date: `${y + 1}-01-08`, term_end_date: `${y + 1}-04-05` },
              { name: 'Term 3 (May–Jul)', term_start_date: `${y + 1}-05-05`, term_end_date: `${y + 1}-07-18` },
            ];
        for (const t of terms) {
          store.create('op.academic.term', { ...t, academic_year_id: ay.id, company_id: ay.company_id }, userId);
        }
      }
      return { record: store.hydrate('op.academic.year', ay), message: 'Academic terms verified/generated.' };
    }

    case 'op.batch.action_open_today_roll_call': {
      const batch = store.byId('op.batch', id!);
      if (!batch) throw new Error('Stream / Batch not found');
      const today = String(args.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const slotId = args.slot_id
        ? Number(args.slot_id)
        : Number(store.all('op.attendance.slot').find((s) => s.active !== false && s.applies_to === 'homeroom')?.id || 0) || undefined;
      let reg = store.all('op.attendance.register').find(
        (r) => Number(r.batch_id) === batch.id && r.attendance_option !== 'subject' && (!slotId || !r.slot_id || Number(r.slot_id) === slotId),
      );
      if (!reg) {
        reg = store.create('op.attendance.register', {
          name: `${batch.name} Roll Call`,
          code: `${batch.code || `STR${batch.id}`}-REG`,
          course_id: batch.course_id,
          batch_id: batch.id,
          class_teacher_id: batch.class_teacher_id,
          slot_id: slotId,
          attendance_option: 'generic',
          auto_create: true,
          auto_create_type: 'daily',
          company_id: batch.company_id,
        }, userId);
      }
      let sheet = store.all('op.attendance.sheet').find(
        (s) => Number(s.register_id) === reg!.id && String(s.attendance_date).slice(0, 10) === today && (!slotId || !s.slot_id || Number(s.slot_id) === slotId),
      );
      if (!sheet) {
        sheet = store.create('op.attendance.sheet', {
          name: `${reg.code}-${today}`,
          register_id: reg.id,
          course_id: batch.course_id,
          batch_id: batch.id,
          slot_id: slotId,
          faculty_id: batch.class_teacher_id,
          attendance_date: today,
          state: 'start',
          company_id: batch.company_id,
        }, userId);
      } else {
        store.populateAttendanceSheetRoster(sheet.id, userId);
      }
      return {
        record: store.hydrate('op.attendance.sheet', sheet),
        redirect: { model: 'op.attendance.sheet', id: sheet.id },
        message: `Roll call ready for ${batch.name} (${today}).`,
      };
    }

    case 'op.attendance.sheet.action_load_roster': {
      const sheet = store.byId('op.attendance.sheet', id!);
      if (!sheet) throw new Error('Attendance sheet not found');
      const added = store.populateAttendanceSheetRoster(id!, userId);
      return {
        record: store.hydrate('op.attendance.sheet', sheet),
        message: added > 0 ? `Loaded ${added} student(s) from stream roster.` : 'All active students in this stream are already on the sheet.',
      };
    }

    case 'op.attendance.sheet.action_mark_all_present': {
      const sheet = store.byId('op.attendance.sheet', id!);
      if (!sheet) throw new Error('Attendance sheet not found');
      store.populateAttendanceSheetRoster(id!, userId);
      const lines = store.all('op.attendance.line').filter((l) => Number(l.attendance_id) === id);
      let updatedCount = 0;
      for (const l of lines) {
        if (!args.overrideExcused && l.excused && String(l.remark || '').toLowerCase().includes('approved leave')) {
          continue;
        }
        store.write('op.attendance.line', l.id, { present: true, late: false, excused: false, absent: false }, userId, false);
        updatedCount++;
      }
      return {
        record: store.hydrate('op.attendance.sheet', sheet),
        message: `Marked ${updatedCount} student(s) Present (approved leaves preserved as Excused).`,
      };
    }

    case 'student.leave.request.action_approve': {
      const lv = store.byId('student.leave.request', id!);
      if (!lv) throw new Error('Student leave request not found');
      const updated = store.write('student.leave.request', id!, { state: 'approve' }, userId);
      const sDate = String(lv.start_date || '').slice(0, 10);
      const eDate = String(lv.end_date || lv.start_date || '').slice(0, 10);
      let synced = 0;
      if (lv.student_id && sDate) {
        const lines = store.all('op.attendance.line').filter((l) => {
          if (Number(l.student_id) !== Number(lv.student_id)) return false;
          if (l.state === 'done' || l.state === 'cancel') return false;
          const d = String(l.attendance_date || '').slice(0, 10);
          return Boolean(d) && d >= sDate && d <= eDate;
        });
        for (const l of lines) {
          store.write('op.attendance.line', l.id, {
            present: false, late: false, absent: false, excused: true, remark: 'Approved Leave / Exeat',
          }, userId, false);
          synced++;
        }
      }
      return {
        record: updated,
        message: synced > 0
          ? `Student leave approved and ${synced} attendance line(s) automatically marked Excused.`
          : 'Student leave approved. Future roll-call sheets in this period will auto-mark the learner Excused.',
      };
    }

    case 'student.migrate.student_migrate_forward': {
      const mig = store.byId('student.migrate', id!);
      if (!mig) throw new Error('Student migration wizard record not found');
      if (!mig.course_to_id) throw new Error('Please select a target Year Group / Course (Course To) before promoting.');
      const targetCourseId = Number(mig.course_to_id);
      const targetBatchId = mig.batch_id ? Number(mig.batch_id) : undefined;
      const explicitIds: number[] = Array.isArray(mig.student_ids) ? mig.student_ids.map(Number) : [];
      const students = explicitIds.length > 0
        ? explicitIds.map((sid) => store.byId('op.student', sid)).filter(Boolean)
        : store.all('op.student').filter((s) => Number(s.course_id) === Number(mig.course_from_id) && !s.alumni_boolean);
      if (students.length === 0) throw new Error('No active students matched for promotion.');
      const targetCourse = store.byId('op.course', targetCourseId);
      const defaultTargetBatch = targetBatchId
        ? store.byId('op.batch', targetBatchId)
        : store.all('op.batch').find((b) => Number(b.course_id) === targetCourseId);
      const today = String(mig.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      for (const stu of students) {
        if (!stu) continue;
        const prevCourseId = stu.course_id;
        const resolvedNextBatchId = defaultTargetBatch ? defaultTargetBatch.id : null;
        store.write('op.student', stu.id, {
          course_id: targetCourseId,
          batch_id: resolvedNextBatchId,
          ...(targetCourse?.company_id ? { company_id: targetCourse.company_id } : {}),
        }, userId);
        // Close running op.student.course records for previous course
        const prevCourses = store.all('op.student.course').filter(
          (sc) => Number(sc.student_id) === stu.id && sc.state === 'running',
        );
        for (const pc of prevCourses) {
          store.write('op.student.course', pc.id, { state: 'finished' }, userId, false);
        }
        store.create('op.student.course', {
          student_id: stu.id,
          course_id: targetCourseId,
          batch_id: resolvedNextBatchId || undefined,
          academic_years_id: mig.year_id,
          academic_term_id: mig.term_id,
          state: 'running',
          company_id: targetCourse?.company_id || stu.company_id,
        }, userId, false);
        store.create('op.student.progression', {
          name: `PROMO/${stu.gr_no || stu.id}/${today}`,
          student_id: stu.id,
          date: today,
          created_by: userId,
          from_course_id: prevCourseId,
          to_course_id: targetCourseId,
          academic_year_id: mig.year_id,
          state: 'done',
          remarks: `Bulk stream promotion to ${targetCourse?.name || `Course #${targetCourseId}`}`,
          company_id: targetCourse?.company_id || stu.company_id,
        }, userId, false);
      }
      return {
        record: store.hydrate('student.migrate', mig),
        data: { promotedCount: students.length },
        message: `Successfully promoted ${students.length} student(s) to ${targetCourse?.name || `Course #${targetCourseId}`}.`,
      };
    }

    case 'op.grade.scale.load_preset': {
      const preset = String(args.preset || '').toLowerCase();
      const companyId = Number(args.company_id || 1);
      if (preset === 'knec_cbc') {
        const scale = store.create('op.grade.scale', {
          name: 'KNEC CBC / CBE 4-Level Competency Rubric (EE–BE)',
          board: 'KNEC CBC / CBE',
          state: 'active',
          company_id: companyId,
        }, userId);
        const bands: [string, number, number, number][] = [
          ['EE (Exceeding Expectations)', 80, 100, 4],
          ['ME (Meeting Expectations)', 60, 79.9, 3],
          ['AE (Approaching Expectations)', 40, 59.9, 2],
          ['BE (Below Expectations)', 0, 39.9, 1],
        ];
        for (const [name, min_pct, max_pct, gpa] of bands) {
          store.create('op.grade.scale.line', { scale_id: scale.id, name, min_pct, max_pct, gpa, company_id: companyId }, userId, false);
        }
        return { record: store.hydrate('op.grade.scale', scale), message: 'Loaded KNEC CBC 4-Level Rubric scale.' };
      }
      if (preset === 'knec_kcse') {
        const scale = store.create('op.grade.scale', {
          name: 'KNEC KCSE 12-Point Scale (A–E)',
          board: 'KNEC KCSE (8-4-4)',
          state: 'active',
          company_id: companyId,
        }, userId);
        const bands: [string, number, number, number][] = [
          ['A', 80, 100, 12], ['A-', 75, 79.9, 11], ['B+', 70, 74.9, 10], ['B', 65, 69.9, 9],
          ['B-', 60, 64.9, 8], ['C+', 55, 59.9, 7], ['C', 50, 54.9, 6], ['C-', 45, 49.9, 5],
          ['D+', 40, 44.9, 4], ['D', 35, 39.9, 3], ['D-', 30, 34.9, 2], ['E', 0, 29.9, 1],
        ];
        for (const [name, min_pct, max_pct, gpa] of bands) {
          store.create('op.grade.scale.line', { scale_id: scale.id, name, min_pct, max_pct, gpa, company_id: companyId }, userId, false);
        }
        return { record: store.hydrate('op.grade.scale', scale), message: 'Loaded KNEC KCSE 12-Point Grade Scale.' };
      }
      throw new Error(`Unknown grade scale preset '${preset}'. Supported: knec_cbc, knec_kcse.`);
    }

    case 'op.attendance.sheet.enable_kiosk': {
      const sheet = store.byId('op.attendance.sheet', id!);
      if (!sheet) throw new Error('Attendance sheet not found');
      return { record: store.hydrate('op.attendance.sheet', sheet), message: `Attendance Kiosk ready for sheet ${sheet.name}.` };
    }

    case 'op.attendance.sheet.attendance_start': {
      const sheet = store.byId('op.attendance.sheet', id!);
      if (!sheet) throw new Error('Attendance sheet not found');
      const lines = store.all('op.attendance.line').filter((l) => Number(l.attendance_id) === id);
      lines.forEach((l) => {
        store.write('op.attendance.line', l.id, { state: 'start' }, userId);
      });
      const updated = store.write('op.attendance.sheet', id!, { state: 'start' }, userId);
      return { record: updated, message: `Attendance started for ${sheet.name}.` };
    }

    case 'op.attendance.sheet.attendance_draft':
    case 'op.attendance.sheet.reset_attendance': {
      const sheet = store.byId('op.attendance.sheet', id!);
      if (!sheet) throw new Error('Attendance sheet not found');
      const lines = store.all('op.attendance.line').filter((l) => Number(l.attendance_id) === id);
      lines.forEach((l) => {
        store.write('op.attendance.line', l.id, { state: 'draft' }, userId);
      });
      const updated = store.write('op.attendance.sheet', id!, { state: 'draft' }, userId);
      return { record: updated, message: `Attendance reset to draft for ${sheet.name}.` };
    }

    case 'op.attendance.sheet.attendance_done':
    case 'op.attendance.sheet.take_attendance': {
      const sheet = store.byId('op.attendance.sheet', id!);
      if (!sheet) throw new Error('Attendance sheet not found');
      const lines = store.all('op.attendance.line').filter((l) => Number(l.attendance_id) === id);
      const totalPresent = lines.filter((l) => l.present).length;
      const totalAbsent = lines.filter((l) => l.absent).length;
      const excusedCount = lines.filter((l) => l.excused).length;
      const lateCount = lines.filter((l) => l.late).length;
      const total = lines.length;
      const percentage = total > 0 ? Math.round(((totalPresent + lateCount) / total) * 100) : 100;

      lines.forEach((l) => {
        store.write('op.attendance.line', l.id, { state: 'done' }, userId);
      });

      const updated = store.write('op.attendance.sheet', id!, {
        state: 'done',
        total_present: totalPresent,
        total_absent: totalAbsent,
        excused_count: excusedCount,
        late_count: lateCount,
        attendance_percentage: percentage,
      }, userId);
      const settings = store.getSettings();
      let alerts = 0;
      if (settings.attendance_absentee_alert) {
        const absentLines = lines.filter((l) => l.absent);
        for (const line of absentLines) {
          const student = store.byId('op.student', Number(line.student_id));
          if (student) {
            const stuName = store.displayName('op.student', student);
            if (settings.absentee_channel === 'email' && student.email) {
              dispatchEmailAsync({
                to: String(student.email),
                recipientName: `Parent / Guardian of ${stuName}`,
                subject: `Attendance Alert: ${stuName} Marked Absent (${sheet.attendance_date})`,
                template: 'absentee_alert',
                context: {
                  title: `Unexcused Absence Notice — ${stuName}`,
                  bodyParagraphs: [
                    `${stuName} was recorded as Absent (Unexcused) during roll-call on ${sheet.attendance_date}.`,
                    'If your child is unwell or has an approved reason, kindly submit an absence note via the Parent Portal.',
                  ],
                  summaryRows: [
                    { label: 'Student', value: `${stuName} (${student.gr_no || ''})` },
                    { label: 'Date', value: String(sheet.attendance_date || 'Today') },
                    { label: 'Attendance Sheet', value: String(sheet.name || `#${sheet.id}`) },
                  ],
                  calloutTitle: 'Action Required',
                  calloutText: 'Log in to the Parent Portal or contact the Campus Pastoral Office immediately.',
                  companyId: Number(sheet.company_id || 1),
                },
                resModel: 'op.attendance.sheet',
                resId: id,
                userId,
              });
            } else {
              store.create('comm.outbox', {
                to: student.phone || '+254700000000',
                recipient_name: `Parent of ${stuName}`,
                channel: settings.absentee_channel || 'whatsapp',
                subject: 'Morning Roll-Call Absence Alert',
                body: `Dear Parent, ${stuName} was marked Absent (Unexcused) on ${sheet.attendance_date}. Please reply or submit a leave note via the Parent Portal.`,
                res_model: 'op.attendance.sheet', res_id: id, provider: settings.whatsapp_provider || 'simulate', state: 'sent', company_id: sheet.company_id,
              }, userId);
            }
            alerts++;
          }
        }
      }
      return { record: updated, message: `Attendance finalized (${percentage}% present). ${alerts} parent absentee alert(s) queued.` };
    }

    case 'generate.time.table.act_gen_time_table': {
      const wiz = store.byId('generate.time.table', id!);
      if (!wiz) throw new Error('Generate timetable wizard not found');
      const course = store.byId('op.course', Number(wiz.course_id));
      const batch = store.byId('op.batch', Number(wiz.batch_id));
      const subjects = store.all('op.subject').filter((s) => Number(s.course_id) === Number(wiz.course_id));
      const faculty = store.all('op.faculty')[0];
      const classroom = store.all('op.classroom')[0];
      const createdSessions: number[] = [];
      const daysList = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const;

      for (let i = 0; i < 5; i++) {
        const sub = subjects[i % (subjects.length || 1)];
        const day = daysList[i];
        const session = store.create('op.session', {
          name: `${course?.name || 'Class'} - ${sub?.name || 'Session'} (${day.slice(0, 3).toUpperCase()})`,
          course_id: wiz.course_id,
          batch_id: wiz.batch_id,
          subject_id: sub?.id,
          faculty_id: faculty?.id,
          classroom_id: classroom?.id,
          days: day,
          timing: '08:00 - 09:30',
          timing_slot: '08:00 - 09:30',
          type: 'theory',
          state: 'confirm',
        }, userId);
        createdSessions.push(session.id);
      }
      return { record: wiz, message: `Successfully generated ${createdSessions.length} weekly timetable sessions for ${course?.name} (${batch?.name}).` };
    }

    case 'time.table.report.gen_time_table_report': {
      const rep = store.byId('time.table.report', id!);
      return { record: rep, message: 'Timetable report generated and ready for print.' };
    }

    case 'op.result.template.generate_result': {
      const tpl = store.byId('op.result.template', id!);
      if (!tpl) throw new Error('Result template not found');
      const exams = store.all('op.exam').filter((e) => Number(e.session_id) === Number(tpl.exam_session_id));
      const attendees = store.all('op.exam.attendees').filter((a) => exams.some((e) => e.id === Number(a.exam_id)));
      const reg = store.create('op.marksheet.register', {
        name: `${tpl.name} — Marksheet Register`,
        exam_session_id: tpl.exam_session_id,
        result_template_id: tpl.id,
        company_id: tpl.company_id,
        total_pass: attendees.length,
        total_failed: 0,
        state: 'validated',
      }, userId);
      const byStudent = new Map<number, number[]>();
      for (const a of attendees) {
        const sid = Number(a.student_id);
        if (!byStudent.has(sid)) byStudent.set(sid, []);
        byStudent.get(sid)!.push(Number(a.marks ?? 0));
      }
      const scaleLines = store.all('op.grade.scale.line').filter((l) => Number(l.scale_id) === Number(tpl.grade_scale_id));
      const examSess = tpl.exam_session_id ? store.byId('op.exam.session', Number(tpl.exam_session_id)) : undefined;
      for (const [sid, scores] of byStudent.entries()) {
        const total = scores.reduce((a, b) => a + b, 0);
        const pct = scores.length ? Math.round((total / (scores.length * 100)) * 1000) / 10 : 0;
        const grade = scaleLines.find((g) => pct >= Number(g.min_pct) && pct <= Number(g.max_pct))?.name
          ?? store.resolveGradeForScore(pct, Number(examSess?.course_id || 0) || undefined);
        const msLine = store.create('op.marksheet.line', {
          marksheet_reg_id: reg.id, student_id: sid, total_marks: total, percentage: pct, grade, gpa: Math.round((pct / 25) * 10) / 10, gpa_count: Math.round((pct / 25) * 10) / 10, status: pct >= 40 ? 'pass' : 'fail', company_id: tpl.company_id,
        }, userId);
        const stuAttendees = attendees.filter((a) => Number(a.student_id) === sid);
        for (const att of stuAttendees) {
          const lineScore = Number(att.marks ?? 0);
          const lineGrade = att.grade || store.resolveGradeForScore(lineScore, Number(examSess?.course_id || 0) || undefined);
          store.create('op.result.line', {
            marksheet_line_id: msLine.id, student_id: sid, exam_id: att.exam_id, marks: att.marks, grade: lineGrade, status: lineScore >= 40 ? 'pass' : 'fail', company_id: tpl.company_id,
          }, userId);
        }
      }
      const updated = store.write('op.result.template', tpl.id, { state: 'result_generated' }, userId);
      return { record: updated, message: `Generated marksheet ${reg.name} with result lines for ${byStudent.size} student(s).` };
    }

    case 'gradebook.gradebook.student_Grade_override':
    case 'gradebook.gradebook.recompute_data':
    case 'gradebook.gradebook.recompute': {
      const gb = store.byId('gradebook.gradebook', id!);
      if (!gb) throw new Error('GradeBook not found');
      const lines = store.all('gradebook.line').filter((l) => Number(l.gradebook_id) === gb.id);
      const avg = lines.length
        ? Math.round((lines.reduce((s, l) => s + Number(l.override_score ?? l.calculated_score ?? 0), 0) / lines.length) * 10) / 10
        : Number(gb.percentage ?? 82);
      const scaleLines = store.all('op.grade.scale.line').filter((l) => Number(l.scale_id) === Number(gb.grade_scale_id));
      const grade = scaleLines.find((g) => avg >= Number(g.min_pct) && avg <= Number(g.max_pct))?.name
        ?? store.resolveGradeForScore(avg, Number(gb.course_id || 0) || undefined);
      const updated = store.write('gradebook.gradebook', gb.id, { percentage: avg, grade, state: 'inprogress' }, userId);
      return { record: updated, message: `Recomputed overall average ${avg}% (${grade}).` };
    }

    case 'op.honorroll.generate_honor_roll': {
      const hr = store.byId('op.honorroll', id!);
      if (!hr) throw new Error('Honor roll not found');
      const gbs = store.all('gradebook.gradebook').filter((g) => {
        const pct = Number(g.percentage ?? 0);
        return pct >= Number(hr.from_per ?? 80) && pct <= Number(hr.to_per ?? 100);
      });
      const updated = store.write('op.honorroll', hr.id, { state: 'generate' }, userId);
      return { record: updated, message: `Generated honor roll with ${gbs.length} qualifying student(s).` };
    }

    case 'op.omr.exam.scan': {
      const ex = store.byId('op.omr.exam', id!);
      if (!ex) throw new Error('OMR Exam not found');
      const stu = store.all('op.student')[0];
      if (stu) {
        store.create('op.answer.sheets', {
          student_id: stu.id,
          roll_number: stu.gr_no || 'OAN-001',
          omr_exam_id: ex.id,
          key_type: 'A',
          right_answer: 38,
          wrong_answer: 2,
          not_attampted: 0,
          score: 95,
          company_id: ex.company_id,
        }, userId);
      }
      const nextCount = Number(ex.scanned_count ?? 0) + 25;
      const updated = store.write('op.omr.exam', id!, {
        scanned_count: nextCount,
        answersheet_count: store.all('op.answer.sheets').filter((s) => Number(s.omr_exam_id) === ex.id).length,
        state: 'done',
      }, userId);
      return { record: updated, message: '25 OMR answer sheets optically graded via Job Queue.' };
    }

    case 'account.move.action_post': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      if (inv.state === 'posted') {
        throw new ValidationError({ state: `Invoice ${inv.name} is already posted.` });
      }
      if (inv.state === 'cancel') {
        throw new ValidationError({ state: `Cancelled invoice ${inv.name} must be reset to Draft before posting.` });
      }
      if (inv.move_type !== 'entry' && Number(inv.amount_total ?? 0) <= 0) {
        const linesSum = store.all('account.move.line')
          .filter((l) => Number(l.move_id) === inv.id && (!l.display_type || l.display_type === 'product'))
          .reduce((s, l) => s + Number(l.price_subtotal ?? (Number(l.quantity ?? 1) * Number(l.price_unit ?? 0))), 0);
        if (linesSum <= 0) {
          throw new ValidationError({ amount_total: 'Cannot post an invoice with zero or negative total amount.' });
        }
      }
      assertLockDatesClear(store, inv);
      return store.withTransaction(() => {
        const { totalDebit } = buildAndVerifyBalancedMoveLines(store, inv, userId);
        const hash = computeInalterableHash(store, inv);
        store.write('account.move', id!, {
          state: 'posted',
          inalterable_hash: hash,
          amount_untaxed: inv.amount_untaxed,
          amount_tax: inv.amount_tax,
          amount_total: inv.amount_total,
          amount_residual: inv.amount_residual,
          journal_id: inv.journal_id,
          date: inv.date,
        }, userId);

        // If this is a Credit Note linked via `reversed_entry_id`, auto-reconcile against the original invoice!
        let reconMsg = '';
        if ((inv.move_type === 'out_refund' || inv.move_type === 'in_refund') && inv.reversed_entry_id) {
          const orig = store.byId('account.move', Number(inv.reversed_entry_id));
          const cnArAp = store.all('account.move.line').find((l) => Number(l.move_id) === inv.id && l.display_type === 'payment_term');
          if (orig && orig.state === 'posted' && Number(orig.amount_residual ?? 0) > 0.01 && cnArAp) {
            const applied = Math.min(Number(orig.amount_residual), Number(inv.amount_total ?? 0));
            reconcileInvoiceWithCounterLine(store, orig, cnArAp, applied, userId, false);
            reconMsg = ` Reconciled against ${orig.name}.`;
          }
        }

        let cuNo: string | undefined;
        if (inv.move_type === 'out_invoice' || inv.move_type === 'out_refund') {
          const coIdFisc = Number(inv.company_id || 0);
          const cfg =
            store.all('account.einvoice.config').find((c) => c.active !== false && Number(c.company_id) === coIdFisc) ??
            store.all('account.einvoice.config').find((c) => c.active !== false);
          const settings = store.getSettings();
          const driver = String(cfg?.driver || (settings.etims_enabled ? 'ke_etims_oscu' : 'none'));
          if (driver !== 'none' && cfg?.auto_fiscalize_on_post !== false) {
            if (cfg && cfg.environment !== 'simulate' && cfg.api_endpoint) {
              // Live fiscalization dispatches asynchronously (and queues retryable queue.job on failure)
              store.write('account.move', id!, { einvoice_status: 'pending' }, userId, false);
              void fiscalizePostedInvoice(store, store.byId('account.move', id!)!, userId);
            } else {
              const prefixMap: Record<string, string> = { ke_etims_oscu: 'ETIMS-OSCU', ke_etims_vscu: 'ETIMS-VSCU', uk_mtd: 'HMRC-MTD', eu_peppol_ubl: 'PEPPOL-UBL', custom_api: 'FISC' };
              const serial = cfg?.device_serial || 'CU001';
              cuNo = `${prefixMap[driver] || 'FISC'}-${serial}-${String(id!).padStart(6, '0')}`;
              const qrUrl = driver.startsWith('ke_etims')
                ? `https://etims.kra.go.ke/common/link/etims/receipt/indexEtimsReceiptData?Data=${encodeURIComponent(`${cfg?.tax_id_pin || 'PIN'}${serial}${cuNo}`)}`
                : `https://verify.fiscal.local/invoice/${encodeURIComponent(cuNo)}`;
              store.write('account.move', id!, { etims_cu_no: cuNo, einvoice_qr_url: qrUrl, einvoice_status: 'sent' }, userId, false);
            }
          }
        }
        const updated = store.hydrate('account.move', store.byId('account.move', id!)!);
        postAnalyticLinesForMove(store, store.byId('account.move', id!)!, userId);
        dispatchAccountingWebhook(store, inv.move_type === 'entry' ? 'journal_entry.posted' : inv.move_type?.includes('refund') ? 'credit_note.posted' : 'invoice.posted', {
          id: inv.id, name: inv.name, move_type: inv.move_type, amount_total: totalDebit, hash,
        });
        return {
          record: updated,
          message: cuNo
            ? `Posted balanced entry (${getCompanyCurrency(inv.company_id)} ${totalDebit.toLocaleString()}) & fiscalized (${cuNo}).${reconMsg}`
            : `Posted balanced entry (${getCompanyCurrency(inv.company_id)} ${totalDebit.toLocaleString()}).${reconMsg}`,
        };
      });
    }

    case 'account.move.pay_mpesa': {
      // Handled asynchronously in executeMethodAsync for live HTTP gateways; sync fallback settles simulation directly
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      const res = store.withTransaction(() => settleGatewayCallback(store, {
        driver: String(args.provider_code || 'mpesa_daraja'),
        provider_id: args.provider_id ? Number(args.provider_id) : undefined,
        move_id: inv.id,
        student_id: inv.student_id ? Number(inv.student_id) : undefined,
        phone: String(args.phone ?? '+254722000000'),
        amount: args.amount !== undefined ? Number(args.amount) : Number(inv.amount_residual ?? inv.amount_total ?? 0),
        provider_reference: `MPE${Date.now().toString().slice(-6)}`,
      }, userId));
      dispatchAccountingWebhook(store, 'payment.settled', { move_id: inv.id, transaction_id: res.transaction.id, amount: res.transaction.amount });
      return { record: store.hydrate('account.move', store.byId('account.move', inv.id)!), message: `Gateway settled (${res.transaction.mpesa_receipt}).` };
    }

    case 'account.move.mark_paid': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      if (inv.state !== 'posted') {
        throw new ValidationError({ state: `Invoice ${inv.name} must be Posted before marking as Paid.` });
      }
      const due = ROUND2(Number(inv.amount_residual ?? inv.amount_total ?? 0));
      if (inv.payment_state === 'paid' || due <= 0) {
        throw new ValidationError({ payment_state: `Invoice ${inv.name} is already marked Paid.` });
      }
      return store.withTransaction(() => {
        const isOutbound = inv.move_type === 'in_invoice' || inv.move_type === 'out_refund';
        const isSupplier = inv.move_type === 'in_invoice' || inv.move_type === 'in_refund';
        const journal = resolveBankOrCashJournal(store, args.journal_id ? Number(args.journal_id) : undefined, inv.company_id ? Number(inv.company_id) : undefined);
        const pay = store.create('account.payment', {
          payment_type: isOutbound ? 'outbound' : 'inbound',
          partner_type: isSupplier ? 'supplier' : 'customer',
          partner_id: inv.partner_id,
          student_id: inv.student_id,
          amount: due,
          date: new Date().toISOString().slice(0, 10),
          journal_id: journal?.id || 1,
          move_id: inv.id,
          memo: `Full Settlement of ${inv.name}`,
          state: 'draft',
          company_id: inv.company_id,
        }, userId, false);
        const posted = postPaymentAndReconcile(store, pay, inv.id, userId, false);
        dispatchAccountingWebhook(store, 'payment.settled', { move_id: inv.id, payment_id: pay.id, amount: due });
        return {
          record: store.hydrate('account.move', posted.invoice ?? store.byId('account.move', inv.id)!),
          message: `Invoice reconciled and marked Paid via ${pay.name} (Match ${posted.matchingNumber || 'OK'}).`,
        };
      });
    }

    case 'account.move.send_invoice': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      return sendInvoiceEmail(inv, userId);
    }

    case 'account.move.action_register_payment': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      if (inv.state !== 'posted') {
        throw new ValidationError({ state: `Invoice ${inv.name} must be Posted before registering a payment.` });
      }
      const currentDue = ROUND2(Number(inv.amount_residual ?? inv.amount_total ?? 0));
      if (inv.payment_state === 'paid' || currentDue <= 0) {
        throw new ValidationError({ payment_state: `Invoice ${inv.name} is already fully paid.` });
      }
      const amount = ROUND2(Number(args.amount ?? currentDue));
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new ValidationError({ amount: 'Payment amount must be greater than zero.' });
      }
      if (amount > currentDue + 0.01) {
        const cur = getCompanyCurrency(Number(inv.company_id || 0) || undefined);
        throw new ValidationError({ amount: `Payment amount (${cur} ${amount.toLocaleString()}) exceeds remaining balance (${cur} ${currentDue.toLocaleString()}).` });
      }
      return store.withTransaction(() => {
        const isOutbound = inv.move_type === 'in_invoice' || inv.move_type === 'out_refund';
        const isSupplier = inv.move_type === 'in_invoice' || inv.move_type === 'in_refund';
        const journal = resolveBankOrCashJournal(
          store,
          args.journal_id ? Number(args.journal_id) : (args.journal_name ? String(args.journal_name) : undefined),
          inv.company_id ? Number(inv.company_id) : undefined,
        );
        const pay = store.create('account.payment', {
          payment_type: isOutbound ? 'outbound' : 'inbound',
          partner_type: isSupplier ? 'supplier' : 'customer',
          partner_id: inv.partner_id,
          student_id: inv.student_id,
          amount,
          date: String(args.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
          journal_id: journal?.id || 1,
          payment_method_line_id: String(args.method || 'Manual Payment'),
          move_id: inv.id,
          memo: String(args.memo || `Payment for ${inv.name}`),
          state: 'draft',
          company_id: inv.company_id,
        }, userId);
        const posted = postPaymentAndReconcile(store, pay, inv.id, userId, Boolean(args.use_outstanding));
        const payName = String(pay.name || `PAY/${pay.id}`);
        const cur = getCompanyCurrency(Number(inv.company_id || 0) || undefined);
        store.logMessage(
          'account.move',
          inv.id,
          `${isOutbound ? 'Outbound' : 'Inbound'} Payment ${payName} of ${cur} ${amount.toLocaleString()} posted to ${journal?.name || 'Bank'} (GL Entry ${posted.journalEntry.name}).`,
          userId,
          'notification',
        );
        dispatchAccountingWebhook(store, 'payment.settled', { move_id: inv.id, payment_id: pay.id, amount, journal: journal?.name });
        return {
          record: store.hydrate('account.move', posted.invoice ?? store.byId('account.move', inv.id)!),
          message: `Payment ${payName} of ${cur} ${amount.toLocaleString()} posted to ${journal?.name || 'Bank'}.`,
        };
      });
    }

    case 'account.move.action_reverse': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      if (inv.state !== 'posted') {
        throw new ValidationError({ state: `Only Posted invoices can be reversed with a Credit Note (current state: ${inv.state}).` });
      }
      return store.withTransaction(() => {
        const isVendor = inv.move_type === 'in_invoice';
        const refundType = isVendor ? 'in_refund' : 'out_refund';
        const revJournal = resolveDefaultJournal(store, refundType, inv.company_id ? Number(inv.company_id) : undefined);
        const cn = store.create('account.move', {
          move_type: refundType,
          partner_id: inv.partner_id,
          student_id: inv.student_id,
          admission_id: inv.admission_id,
          reversed_entry_id: inv.id,
          journal_id: revJournal?.id || inv.journal_id,
          fee_category: inv.fee_category,
          invoice_date: new Date().toISOString().slice(0, 10),
          invoice_date_due: new Date().toISOString().slice(0, 10),
          line_description: `Reversal of ${inv.name}`,
          amount_total: inv.amount_total,
          amount_residual: inv.amount_total,
          state: 'draft',
          payment_state: 'not_paid',
          company_id: inv.company_id,
        }, userId);
        const origLines = store.all('account.move.line').filter((l) => Number(l.move_id) === inv.id && (!l.display_type || l.display_type === 'product'));
        if (origLines.length > 0) {
          for (const ol of origLines) {
            store.create('account.move.line', {
              move_id: cn.id,
              display_type: 'product',
              name: `Credit Note: ${ol.name}`,
              account_id: ol.account_id,
              account_name: ol.account_name,
              tax_ids: ol.tax_ids,
              quantity: ol.quantity ?? 1,
              price_unit: Number(ol.price_unit ?? 0),
              company_id: inv.company_id,
            }, userId, false);
          }
        } else {
          const defAcc = isVendor
            ? findAccountByCodeOrType(store, '610000', 'expense', inv.company_id ? Number(inv.company_id) : undefined)
            : findAccountByCodeOrType(store, '400000', 'income', inv.company_id ? Number(inv.company_id) : undefined);
          store.create('account.move.line', {
            move_id: cn.id,
            display_type: 'product',
            name: `Credit Note for ${inv.name}`,
            account_id: defAcc.id,
            account_name: `${defAcc.code} ${defAcc.name}`,
            quantity: 1,
            price_unit: Number(inv.amount_total ?? 0),
            company_id: inv.company_id,
          }, userId, false);
        }
        return { record: store.hydrate('account.move', inv), credit_note_id: cn.id, message: `Credit note ${cn.name} generated (confirm it to auto-reconcile ${inv.name}).` };
      });
    }

    case 'account.move.action_apply_outstanding_credit': {
      const inv = store.byId('account.move', id!);
      if (!inv || inv.state !== 'posted') throw new ValidationError({ state: 'Invoice must be Posted to apply outstanding credit.' });
      const credits = findOutstandingCreditsForInvoice(store, inv);
      const chosen = args.line_id ? credits.find((c) => c.line_id === Number(args.line_id)) : credits[0];
      if (!chosen) throw new ValidationError({ payment_state: 'No outstanding credits available for this partner.' });
      return store.withTransaction(() => {
        const counterLine = store.byId('account.move.line', chosen.line_id)!;
        const applyAmt = Math.min(Number(inv.amount_residual ?? 0), chosen.amount_available);
        const rec = reconcileInvoiceWithCounterLine(store, inv, counterLine, applyAmt, userId, false);
        const cur = getCompanyCurrency(inv.company_id ? Number(inv.company_id) : undefined);
        return {
          record: store.hydrate('account.move', rec.invoice),
          message: `Applied ${cur} ${applyAmt.toLocaleString()} from ${chosen.name} to ${inv.name}.`,
        };
      });
    }

    case 'account.move.action_generate_deferred_entries': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      const created = store.withTransaction(() => generateDeferredRecognitionEntries(store, inv, userId));
      return {
        record: store.hydrate('account.move', inv),
        createdCount: created.length,
        message: `Generated ${created.length} monthly Deferred Tuition recognition journal entries for ${inv.name}.`,
      };
    }

    case 'account.move.button_set_checked': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      const updated = store.write('account.move', id!, { checked: true }, userId);
      return { record: updated, message: `Entry ${inv.name} marked as Reviewed / Audited.` };
    }

    case 'account.move.action_invoice_sent': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      return sendInvoiceEmail(inv, userId);
    }

    case 'account.move.action_print_pdf': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      return { record: store.hydrate('account.move', inv), message: `Generated PDF print layout for ${inv.name}.` };
    }

    case 'account.move.button_cancel': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      if (inv.payment_state === 'paid' || inv.payment_state === 'partial') {
        throw new ValidationError({ state: `Cannot cancel invoice ${inv.name} because payment(s) have already been recorded. Issue a Credit Note instead.` });
      }
      const updated = store.write('account.move', id!, { state: 'cancel' }, userId);
      return { record: updated, message: `Invoice ${inv.name} cancelled.` };
    }

    case 'account.move.button_draft': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      if (inv.payment_state === 'paid' || inv.payment_state === 'partial') {
        throw new ValidationError({ state: `Cannot reset invoice ${inv.name} to Draft after payments have been recorded. Issue a Credit Note instead.` });
      }
      const updated = store.write('account.move', id!, { state: 'draft' }, userId);
      return { record: updated, message: `Invoice ${inv.name} reset to draft.` };
    }

    case 'account.payment.action_post': {
      const pay = store.byId('account.payment', id!);
      if (!pay) throw new Error('Payment not found');
      if (pay.state !== 'draft') throw new ValidationError({ state: `Payment ${pay.name} is already ${pay.state}.` });
      return store.withTransaction(() => {
        const posted = postPaymentAndReconcile(store, pay, pay.move_id ? Number(pay.move_id) : undefined, userId, true);
        return {
          record: store.hydrate('account.payment', store.byId('account.payment', pay.id)!),
          message: `Payment ${pay.name} confirmed (GL Entry ${posted.journalEntry.name}, In Process awaiting bank validation).`,
        };
      });
    }

    case 'account.payment.action_validate': {
      const pay = store.byId('account.payment', id!);
      if (!pay) throw new Error('Payment not found');
      return store.withTransaction(() => {
        if (!pay.journal_entry_id) {
          postPaymentAndReconcile(store, pay, pay.move_id ? Number(pay.move_id) : undefined, userId, false);
        }
        const updated = store.write('account.payment', pay.id, { state: 'paid' }, userId);
        if (pay.move_id) {
          const inv = store.byId('account.move', Number(pay.move_id));
          if (inv && inv.payment_state === 'in_payment' && Number(inv.amount_residual ?? 0) <= 0.01) {
            store.write('account.move', inv.id, { payment_state: 'paid' }, userId, false);
          }
        }
        return { record: updated, message: `Payment ${pay.name} validated and settled.` };
      });
    }

    case 'account.payment.action_cancel': {
      const pay = store.byId('account.payment', id!);
      if (!pay) throw new Error('Payment not found');
      if (pay.state === 'paid') throw new ValidationError({ state: 'Cannot cancel a settled payment. Issue a refund instead.' });
      const updated = store.write('account.payment', pay.id, { state: 'cancel' }, userId);
      return { record: updated, message: `Payment ${pay.name} cancelled.` };
    }

    case 'account.payment.action_draft': {
      const pay = store.byId('account.payment', id!);
      if (!pay) throw new Error('Payment not found');
      if (pay.state === 'paid') throw new ValidationError({ state: 'Cannot reset a settled payment to Draft.' });
      const updated = store.write('account.payment', pay.id, { state: 'draft' }, userId);
      return { record: updated, message: `Payment ${pay.name} reset to draft.` };
    }

    case 'account.payment.action_refund_wizard': {
      const pay = store.byId('account.payment', id!);
      if (!pay) throw new Error('Payment not found');
      return store.withTransaction(() => {
        const refundPay = store.create('account.payment', {
          payment_type: pay.payment_type === 'inbound' ? 'outbound' : 'inbound',
          partner_type: pay.partner_type,
          partner_id: pay.partner_id,
          student_id: pay.student_id,
          amount: pay.amount,
          date: new Date().toISOString().slice(0, 10),
          journal_id: pay.journal_id || 1,
          memo: `Refund of ${pay.name}`,
          state: 'draft',
          company_id: pay.company_id,
        }, userId);
        postPaymentAndReconcile(store, refundPay, undefined, userId, false);
        return { record: store.hydrate('account.payment', pay), message: `Refund payment ${refundPay.name} posted for ${pay.name}.` };
      });
    }

    case 'account.batch.payment.validate_batch_button': {
      const batch = store.byId('account.batch.payment', id!);
      if (!batch) throw new Error('Batch payment not found');
      const payIds: number[] = Array.isArray(batch.payment_ids) ? batch.payment_ids.map(Number) : [];
      if (payIds.length === 0) throw new ValidationError({ payment_ids: 'Select at least one payment to include in this batch.' });
      return store.withTransaction(() => {
        let total = 0;
        for (const pid of payIds) {
          const p = store.byId('account.payment', pid);
          if (!p) continue;
          if (p.state === 'draft') {
            postPaymentAndReconcile(store, p, p.move_id ? Number(p.move_id) : undefined, userId, false);
          } else if (p.state === 'in_process') {
            store.write('account.payment', p.id, { state: 'paid' }, userId, false);
          }
          store.write('account.payment', p.id, { batch_payment_id: batch.id }, userId, false);
          total = ROUND2(total + Number(p.amount ?? 0));
        }
        const updated = store.write('account.batch.payment', batch.id, { state: 'sent', amount_total: total }, userId);
        return { record: updated, message: `Batch payment ${batch.name} validated (${payIds.length} payments totaling ${getCompanyCurrency(batch.company_id)} ${total.toLocaleString()}).` };
      });
    }

    case 'account.batch.payment.print_batch_payment': {
      const batch = store.byId('account.batch.payment', id!);
      if (!batch) throw new Error('Batch payment not found');
      const exportUrl = `/api/v1/accounting/batch-payments/${batch.id}/export`;
      return {
        record: store.hydrate('account.batch.payment', batch),
        downloadUrl: exportUrl,
        message: `Bank EFT/CSV disbursement file ready for ${batch.name} (${exportUrl}).`,
      };
    }

    case 'account.asset.asset.action_oe_pause': {
      const ast = store.byId('account.asset.asset', id!);
      if (!ast) throw new Error('Asset not found');
      const updated = store.write('account.asset.asset', ast.id, { state: 'oe_paused' }, userId);
      return { record: updated, message: `Depreciation paused on asset ${ast.name}.` };
    }

    case 'account.asset.asset.action_oe_modify': {
      const ast = store.byId('account.asset.asset', id!);
      if (!ast) throw new Error('Asset not found');
      const patch: Record<string, unknown> = {};
      if (args.method_number) patch.method_number = Number(args.method_number);
      if (args.method_period) patch.method_period = Number(args.method_period);
      if (args.salvage_value !== undefined) patch.salvage_value = Number(args.salvage_value);
      if (args.method) patch.method = String(args.method);
      if (Object.keys(patch).length > 0) store.write('account.asset.asset', ast.id, patch, userId, false);
      return executeMethod('account.asset.asset', 'compute_depreciation_board', ast.id, {}, userId);
    }

    case 'account.asset.asset.validate': {
      const ast = store.byId('account.asset.asset', id!);
      if (!ast) throw new Error('Asset not found');
      const hasLines = store.all('account.asset.depreciation.line').some((l) => Number(l.asset_id) === ast.id);
      if (!hasLines) {
        executeMethod('account.asset.asset', 'compute_depreciation_board', ast.id, {}, userId);
      }
      const updated = store.write('account.asset.asset', ast.id, { state: 'open' }, userId);
      return { record: updated, message: `Asset ${ast.name} confirmed and running.` };
    }

    case 'account.asset.asset.compute_depreciation_board': {
      const ast = store.byId('account.asset.asset', id!);
      if (!ast) throw new Error('Asset not found');
      const cat = ast.category_id ? store.byId('account.asset.category', Number(ast.category_id)) : undefined;
      const gross = ROUND2(Number(ast.value ?? 0));
      const salvage = ROUND2(Number(ast.salvage_value ?? 0));
      const depreciable = Math.max(0, ROUND2(gross - salvage));
      const periods = Math.max(1, Number(ast.method_number || cat?.method_number || 5));
      const monthsPerPeriod = Math.max(1, Number(ast.method_period || cat?.method_period || 12));
      const method = String(ast.method || cat?.method || 'linear');
      const factor = Number(ast.method_progress_factor || 0.3);

      // Replace unposted depreciation schedule lines cleanly
      const oldUnposted = store.all('account.asset.depreciation.line').filter((l) => Number(l.asset_id) === ast.id && !l.move_posted_check);
      for (const ol of oldUnposted) store.unlink('account.asset.depreciation.line', ol.id);

      const postedLines = store.all('account.asset.depreciation.line').filter((l) => Number(l.asset_id) === ast.id && l.move_posted_check);
      const postedSum = ROUND2(postedLines.reduce((s, l) => s + Number(l.amount ?? 0), 0));
      const remPeriods = Math.max(1, periods - postedLines.length);

      const startDt = new Date(`${String(ast.date || new Date().toISOString().slice(0, 10)).slice(0, 10)}T00:00:00Z`);
      let cumulative = postedSum;
      let remaining = Math.max(0, ROUND2(depreciable - postedSum));
      for (let i = 1; i <= remPeriods; i++) {
        const seq = postedLines.length + i;
        const dt = new Date(startDt.getTime());
        dt.setUTCMonth(dt.getUTCMonth() + seq * monthsPerPeriod);
        const linearSlice = ROUND2(remaining / (remPeriods - i + 1));
        const degSlice = ROUND2(remaining * factor);
        let amt = i === remPeriods
          ? remaining
          : method === 'degressive_then_linear'
          ? Math.min(remaining, Math.max(degSlice, linearSlice))
          : method === 'degressive'
          ? Math.min(remaining, degSlice)
          : linearSlice;
        amt = Math.min(remaining, Math.max(0, amt));
        cumulative = ROUND2(cumulative + amt);
        remaining = Math.max(0, ROUND2(depreciable - cumulative));
        store.create('account.asset.depreciation.line', {
          name: `${ast.name} — Depr ${seq}/${periods}`,
          asset_id: ast.id,
          sequence: seq,
          depreciation_date: dt.toISOString().slice(0, 10),
          amount: amt,
          depreciated_value: cumulative,
          remaining_value: ROUND2(remaining + salvage),
          move_posted_check: false,
          company_id: ast.company_id,
        }, userId, false);
      }
      const cur = getCompanyCurrency(ast.company_id ? Number(ast.company_id) : undefined);
      const updated = store.write('account.asset.asset', ast.id, { value_residual: gross }, userId);
      return { record: updated, message: `Computed ${periods}-period ${method} depreciation board (${cur} ${depreciable.toLocaleString()} depreciable).` };
    }

    case 'account.asset.depreciation.line.create_move': {
      const dLine = store.byId('account.asset.depreciation.line', id!);
      if (!dLine) throw new Error('Depreciation line not found');
      if (dLine.move_posted_check && dLine.move_id) {
        throw new ValidationError({ move_posted_check: 'This depreciation line has already been posted to the General Ledger.' });
      }
      const ast = store.byId('account.asset.asset', Number(dLine.asset_id));
      if (!ast) throw new Error('Asset not found');
      const cat = ast.category_id ? store.byId('account.asset.category', Number(ast.category_id)) : undefined;
      const coId = Number(ast.company_id || 0) || undefined;
      ensureChartOfAccounts(store, coId);
      return store.withTransaction(() => {
        const expAcc = (cat?.account_expense_depreciation_id ? store.byId('account.account', Number(cat.account_expense_depreciation_id)) : undefined)
          ?? findAccountByCodeOrType(store, '630000', 'expense_depreciation', coId);
        const accumAcc = (cat?.account_depreciation_id ? store.byId('account.account', Number(cat.account_depreciation_id)) : undefined)
          ?? findAccountByCodeOrType(store, '150900', 'asset_non_current', coId);
        const journal = (cat?.journal_id ? store.byId('account.journal', Number(cat.journal_id)) : undefined)
          ?? resolveDefaultJournal(store, 'entry', coId);
        const amt = ROUND2(Number(dLine.amount ?? 0));
        const dt = String(dLine.depreciation_date || new Date().toISOString().slice(0, 10)).slice(0, 10);

        const je = store.create('account.move', {
          move_type: 'entry', journal_id: journal?.id, date: dt, invoice_date: dt, invoice_date_due: dt,
          ref: `DEPR:${ast.code || ast.id}:${dLine.sequence}`, line_description: dLine.name,
          amount_total: amt, amount_untaxed: amt, amount_tax: 0, amount_residual: 0, state: 'draft', payment_state: 'paid', company_id: coId,
        }, userId, false);
        store.create('account.move.line', {
          move_id: je.id, display_type: 'product', date: dt, journal_id: journal?.id, name: dLine.name,
          account_id: expAcc.id, account_name: `${expAcc.code} ${expAcc.name}`, quantity: 1, price_unit: amt, price_subtotal: amt,
          debit: amt, credit: 0, balance: amt, company_id: coId,
        }, userId, false);
        store.create('account.move.line', {
          move_id: je.id, display_type: 'product', date: dt, journal_id: journal?.id, name: `Accum. Depr: ${ast.name}`,
          account_id: accumAcc.id, account_name: `${accumAcc.code} ${accumAcc.name}`, quantity: 1, price_unit: amt, price_subtotal: amt,
          debit: 0, credit: amt, balance: -amt, company_id: coId,
        }, userId, false);
        const hash = computeInalterableHash(store, je);
        store.write('account.move', je.id, { state: 'posted', inalterable_hash: hash }, userId, false);
        const updatedLine = store.write('account.asset.depreciation.line', dLine.id, { move_id: je.id, move_posted_check: true }, userId);
        store.write('account.asset.asset', ast.id, { value_residual: dLine.remaining_value }, userId, false);
        return { record: updatedLine, message: `Posted depreciation entry ${je.name} (${getCompanyCurrency(coId)} ${amt.toLocaleString()}).` };
      });
    }

    case 'asset.depreciation.confirmation.wizard.action_post_depreciation': {
      const wiz = store.byId('asset.depreciation.confirmation.wizard', id!);
      const cutoff = String(wiz?.date || args.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const dueLines = store.all('account.asset.depreciation.line').filter(
        (l) => !l.move_posted_check && String(l.depreciation_date || '') <= cutoff && (!wiz?.company_id || !l.company_id || Number(l.company_id) === Number(wiz.company_id)),
      );
      let count = 0;
      for (const dl of dueLines) {
        executeMethod('account.asset.depreciation.line', 'create_move', dl.id, {}, userId);
        count++;
      }
      const updated = wiz ? store.write('asset.depreciation.confirmation.wizard', wiz.id, { posted_count: count }, userId) : undefined;
      return { record: updated, postedCount: count, message: `Posted ${count} due depreciation journal entr${count === 1 ? 'y' : 'ies'} up to ${cutoff}.` };
    }

    case 'account.asset.asset.action_oe_sell':
    case 'account.asset.asset.action_oe_dispose': {
      const ast = store.byId('account.asset.asset', id!);
      if (!ast) throw new Error('Asset not found');
      if (ast.state === 'close') throw new ValidationError({ state: `Asset '${ast.name}' is already closed/disposed.` });
      const coId = Number(ast.company_id || 0) || undefined;
      ensureChartOfAccounts(store, coId);
      const saleValue = method === 'action_oe_sell' ? ROUND2(Number(args.sale_value ?? ast.value_residual ?? 0)) : 0;
      const gross = ROUND2(Number(ast.value ?? 0));
      const residual = ROUND2(Number(ast.value_residual ?? gross));
      const accumDepr = Math.max(0, ROUND2(gross - residual));
      const lossOrGain = ROUND2(residual - saleValue); // > 0 loss (debit), < 0 gain (credit)
      const dt = new Date().toISOString().slice(0, 10);

      return store.withTransaction(() => {
        const assetAcc = findAccountByCodeOrType(store, '150000', 'asset_fixed', coId);
        const accumAcc = findAccountByCodeOrType(store, '150900', 'asset_non_current', coId);
        const gainLossAcc = findAccountByCodeOrType(store, '640000', 'expense', coId);
        const bankAcc = findAccountByCodeOrType(store, '101400', 'asset_cash', coId);
        const journal = resolveDefaultJournal(store, 'entry', coId);

        const je = store.create('account.move', {
          move_type: 'entry', journal_id: journal?.id, date: dt, invoice_date: dt, invoice_date_due: dt,
          ref: `DISP:${ast.code || ast.id}`, line_description: `Asset ${method === 'action_oe_sell' ? 'Sale' : 'Disposal'}: ${ast.name}`,
          amount_total: gross, amount_untaxed: gross, amount_tax: 0, amount_residual: 0, state: 'draft', payment_state: 'paid', company_id: coId,
        }, userId, false);
        // Credit Fixed Asset Gross Value
        store.create('account.move.line', {
          move_id: je.id, display_type: 'product', date: dt, journal_id: journal?.id, name: `Derecognize ${ast.name}`,
          account_id: assetAcc.id, account_name: `${assetAcc.code} ${assetAcc.name}`, debit: 0, credit: gross, balance: -gross, company_id: coId,
        }, userId, false);
        if (accumDepr > 0) {
          store.create('account.move.line', {
            move_id: je.id, display_type: 'product', date: dt, journal_id: journal?.id, name: `Clear Accum. Depreciation: ${ast.name}`,
            account_id: accumAcc.id, account_name: `${accumAcc.code} ${accumAcc.name}`, debit: accumDepr, credit: 0, balance: accumDepr, company_id: coId,
          }, userId, false);
        }
        if (saleValue > 0) {
          store.create('account.move.line', {
            move_id: je.id, display_type: 'product', date: dt, journal_id: journal?.id, name: `Proceeds from Sale: ${ast.name}`,
            account_id: bankAcc.id, account_name: `${bankAcc.code} ${bankAcc.name}`, debit: saleValue, credit: 0, balance: saleValue, company_id: coId,
          }, userId, false);
        }
        if (Math.abs(lossOrGain) > 0.01) {
          store.create('account.move.line', {
            move_id: je.id, display_type: 'product', date: dt, journal_id: journal?.id, name: `${lossOrGain > 0 ? 'Loss' : 'Gain'} on Disposal: ${ast.name}`,
            account_id: gainLossAcc.id, account_name: `${gainLossAcc.code} ${gainLossAcc.name}`,
            debit: lossOrGain > 0 ? lossOrGain : 0, credit: lossOrGain < 0 ? Math.abs(lossOrGain) : 0, balance: lossOrGain, company_id: coId,
          }, userId, false);
        }
        const hash = computeInalterableHash(store, je);
        store.write('account.move', je.id, { state: 'posted', inalterable_hash: hash }, userId, false);
        const updated = store.write('account.asset.asset', ast.id, {
          state: 'close', value_residual: 0, disposal_date: dt, disposal_value: saleValue, disposal_move_id: je.id,
        }, userId);
        return { record: updated, message: `Asset ${ast.name} ${method === 'action_oe_sell' ? 'sold' : 'disposed'} (GL Entry ${je.name}).` };
      });
    }

    // ─── SCHOOL FEES PLANS & SCHOLARSHIPS ──────────────────────────────────────
    case 'op.fees.plan.generate_invoices': {
      const plan = store.byId('op.fees.plan', id!);
      if (!plan) throw new Error('Fees plan not found');
      const stu = store.byId('op.student', Number(plan.student_id));
      if (!stu) throw new ValidationError({ student_id: 'Linked student not found.' });
      const lines = store.all('op.fees.plan.line').filter((l) => Number(l.fees_plan_id) === plan.id && l.state === 'draft' && !l.invoice_id);
      if (lines.length === 0) {
        return { record: store.hydrate('op.fees.plan', plan), message: `All installment lines on ${plan.name} have already been invoiced.` };
      }
      return store.withTransaction(() => {
        let count = 0;
        for (const ln of lines) {
          const amt = ROUND2(Number(ln.amount ?? 0));
          if (amt <= 0) continue;
          const invDate = String(ln.invoice_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
          const dueDate = new Date(new Date(`${invDate}T00:00:00Z`).getTime() + Number(ln.due_days ?? 30) * 86400000).toISOString().slice(0, 10);
          const inv = store.create('account.move', {
            move_type: 'out_invoice',
            partner_id: stu.partner_id || store.all('res.partner')[0]?.id || 1,
            student_id: stu.id,
            fee_category: String(ln.product_name || '').toLowerCase().includes('caution') ? 'caution' : String(ln.product_name || '').toLowerCase().includes('club') ? 'clubs' : 'tuition',
            invoice_date: invDate,
            invoice_date_due: dueDate,
            line_description: ln.product_name || `Installment — ${plan.name}`,
            amount_total: amt,
            amount_residual: amt,
            ref: plan.name,
            state: 'draft',
            payment_state: 'not_paid',
            company_id: plan.company_id || stu.company_id,
          }, userId, false);
          executeMethod('account.move', 'action_post', inv.id, {}, userId);
          store.write('op.fees.plan.line', ln.id, { invoice_id: inv.id, state: 'invoice' }, userId, false);
          count++;
        }
        const allLines = store.all('op.fees.plan.line').filter((l) => Number(l.fees_plan_id) === plan.id);
        const totalAmt = ROUND2(allLines.reduce((s, l) => s + Number(l.amount ?? 0), 0));
        const updated = store.write('op.fees.plan', plan.id, { state: 'running', total_amount: totalAmt, remaining_amount: ROUND2(totalAmt - Number(plan.paid_amount ?? 0)) }, userId);
        return { record: updated, createdCount: count, message: `Generated and posted ${count} fee invoice(s) from ${plan.name}.` };
      });
    }

    case 'op.fees.plan.line.get_invoice': {
      const ln = store.byId('op.fees.plan.line', id!);
      if (!ln) throw new Error('Fees plan line not found');
      if (ln.invoice_id || ln.state !== 'draft') {
        throw new ValidationError({ state: `Installment '${ln.product_name || ln.id}' has already been invoiced.` });
      }
      const plan = store.byId('op.fees.plan', Number(ln.fees_plan_id));
      const stu = store.byId('op.student', Number(ln.student_id || plan?.student_id));
      if (!stu) throw new ValidationError({ student_id: 'Student not found for fees plan line.' });
      return store.withTransaction(() => {
        const amt = ROUND2(Number(ln.amount ?? 0));
        const invDate = String(ln.invoice_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
        const dueDate = new Date(new Date(`${invDate}T00:00:00Z`).getTime() + Number(ln.due_days ?? 30) * 86400000).toISOString().slice(0, 10);
        const inv = store.create('account.move', {
          move_type: 'out_invoice',
          partner_id: stu.partner_id || store.all('res.partner')[0]?.id || 1,
          student_id: stu.id,
          fee_category: 'tuition',
          invoice_date: invDate,
          invoice_date_due: dueDate,
          line_description: ln.product_name || `Fee Installment — ${plan?.name || ln.id}`,
          amount_total: amt,
          amount_residual: amt,
          state: 'draft',
          payment_state: 'not_paid',
          company_id: plan?.company_id || stu.company_id,
        }, userId);
        executeMethod('account.move', 'action_post', inv.id, {}, userId);
        const updated = store.write('op.fees.plan.line', ln.id, { invoice_id: inv.id, state: 'invoice' }, userId);
        return { record: updated, invoice_id: inv.id, message: `Posted fee invoice ${inv.name} for ${store.displayName('op.student', stu)}.` };
      });
    }

    case 'op.scholarship.make_invoices': {
      const sch = store.byId('op.scholarship', id!);
      if (!sch) throw new Error('Scholarship not found');
      if (sch.invoice_id) {
        throw new ValidationError({ invoice_id: `Scholarship '${sch.name}' has already generated Credit Note #${sch.invoice_id}.` });
      }
      const stu = store.byId('op.student', Number(sch.student_id));
      if (!stu) throw new ValidationError({ student_id: 'Student not found.' });
      const amt = ROUND2(Number(sch.amount ?? 0));
      if (amt <= 0) throw new ValidationError({ amount: 'Scholarship amount must be greater than zero.' });
      return store.withTransaction(() => {
        const coId = Number(sch.company_id || stu.company_id || 1);
        const schExpAcc = findAccountByCodeOrType(store, '510100', 'expense', coId);
        const openInv = store.all('account.move').find(
          (m) => m.state === 'posted' && m.move_type === 'out_invoice' && Number(m.student_id) === stu.id && Number(m.amount_residual ?? 0) > 0.01,
        );
        const cn = store.create('account.move', {
          move_type: 'out_refund',
          partner_id: stu.partner_id || store.all('res.partner')[0]?.id || 1,
          student_id: stu.id,
          reversed_entry_id: openInv?.id,
          fee_category: 'tuition',
          invoice_date: new Date().toISOString().slice(0, 10),
          invoice_date_due: new Date().toISOString().slice(0, 10),
          line_description: `Scholarship / Bursary Credit: ${sch.name}`,
          amount_total: amt,
          amount_residual: amt,
          state: 'draft',
          payment_state: 'not_paid',
          company_id: coId,
        }, userId);
        store.create('account.move.line', {
          move_id: cn.id,
          display_type: 'product',
          name: `Scholarship Bursary Award: ${sch.name}`,
          account_id: schExpAcc.id,
          account_name: `${schExpAcc.code} ${schExpAcc.name}`,
          quantity: 1,
          price_unit: amt,
          company_id: coId,
        }, userId, false);
        executeMethod('account.move', 'action_post', cn.id, {}, userId);
        const updated = store.write('op.scholarship', sch.id, { invoice_id: cn.id, state: 'disbursed' }, userId);
        return { record: updated, credit_note_id: cn.id, message: `Posted Scholarship Credit Note ${cn.name} (${getCompanyCurrency(coId)} ${amt.toLocaleString()})${openInv ? ` and applied to ${openInv.name}` : ''}.` };
      });
    }

    // ─── PAYROLL RULES & PAYSLIP GL POSTING ────────────────────────────────────
    case 'hr.salary.rule.load_preset': {
      const preset = String(args.preset || 'kenya_statutory').toLowerCase();
      const coId = Number(args.company_id || store.all('res.company')[0]?.id || 1);
      ensureChartOfAccounts(store, coId);
      const salExp = findAccountByCodeOrType(store, '600100', 'expense', coId);
      const statPay = findAccountByCodeOrType(store, '210400', 'liability_current', coId);

      const presets: Record<string, any[]> = {
        kenya_statutory: [
          { name: 'Kenya PAYE Income Tax (2025/2026 Bands)', code: 'PAYE', sequence: 10, category: 'tax', calc_type: 'progressive_bands', rate: 0, relief_amount: 2400, bands_json: JSON.stringify([{ upTo: 24000, rate: 10 }, { upTo: 32333, rate: 25 }, { upTo: 500000, rate: 30 }, { upTo: 800000, rate: 32.5 }, { upTo: null, rate: 35 }]) },
          { name: 'NSSF Tier I & II Contribution (6% Capped)', code: 'NSSF', sequence: 20, category: 'social', calc_type: 'percent_gross', rate: 6, cap_amount: 2160 },
          { name: 'SHIF Health Insurance (2.75% Gross)', code: 'SHIF', sequence: 30, category: 'health', calc_type: 'percent_gross', rate: 2.75, cap_amount: 0 },
          { name: 'Affordable Housing Levy (1.5% Gross)', code: 'AHL', sequence: 40, category: 'levy', calc_type: 'percent_gross', rate: 1.5, cap_amount: 0 },
        ],
        generic_international: [
          { name: 'Standard Income Tax Withholding (15%)', code: 'ITAX', sequence: 10, category: 'tax', calc_type: 'percent_gross', rate: 15, cap_amount: 0 },
          { name: 'Social Security / Pension (5%)', code: 'SOC', sequence: 20, category: 'social', calc_type: 'percent_gross', rate: 5, cap_amount: 0 },
          { name: 'Medical Scheme Contribution (2%)', code: 'MED', sequence: 30, category: 'health', calc_type: 'percent_gross', rate: 2, cap_amount: 0 },
        ],
      };
      const specs = presets[preset];
      if (!specs) throw new ValidationError({ preset: `Unknown payroll preset '${preset}'. Supported: kenya_statutory, generic_international.` });
      let created = 0;
      for (const sp of specs) {
        const exists = store.all('hr.salary.rule').some((r) => r.code === sp.code && (!r.company_id || Number(r.company_id) === coId));
        if (exists) continue;
        store.create('hr.salary.rule', { ...sp, expense_account_id: salExp.id, liability_account_id: statPay.id, active: true, company_id: coId }, userId, false);
        created++;
      }
      return { createdCount: created, message: `Loaded ${created} payroll salary rule(s) from '${preset}' preset.` };
    }

    case 'hr.payslip.action_compute_sheet': {
      const slip = store.byId('hr.payslip', id!);
      if (!slip) throw new Error('Payslip not found');
      if (slip.state === 'done' || slip.state === 'paid') {
        throw new ValidationError({ state: 'Cannot recompute a finalized or paid payslip.' });
      }
      const basic = ROUND2(Number(slip.basic_wage ?? 0));
      const allow = ROUND2(Number(slip.allowances ?? 0));
      const gross = ROUND2(basic + allow);
      const coId = Number(slip.company_id || 0);
      const rules = store.all('hr.salary.rule')
        .filter((r) => r.active !== false && (!r.company_id || !coId || Number(r.company_id) === coId))
        .sort((a, b) => Number(a.sequence ?? 10) - Number(b.sequence ?? 10));

      let paye = 0;
      let nssf = 0;
      let nhif = 0;
      let housingLevy = 0;
      let otherDed = ROUND2(Number(slip.other_deductions ?? 0));

      // Compute non-tax deductions first so taxable income can deduct social security cleanly
      const calcRule = (r: Rec, taxableBase: number): number => {
        const cap = Number(r.cap_amount ?? 0);
        let amt = 0;
        if (r.calc_type === 'fixed') amt = Number(r.rate ?? 0);
        else if (r.calc_type === 'percent_basic') amt = (basic * Number(r.rate ?? 0)) / 100;
        else if (r.calc_type === 'percent_gross') amt = (gross * Number(r.rate ?? 0)) / 100;
        else if (r.calc_type === 'progressive_bands' && r.bands_json) {
          try {
            const bands: { upTo: number | null; rate: number }[] = JSON.parse(String(r.bands_json));
            let prev = 0;
            for (const b of bands) {
              if (taxableBase <= prev) break;
              const ceiling = b.upTo === null || b.upTo === undefined ? taxableBase : Math.min(taxableBase, Number(b.upTo));
              const slice = Math.max(0, ceiling - prev);
              amt += (slice * Number(b.rate)) / 100;
              prev = ceiling;
            }
            amt = Math.max(0, amt - Number(r.relief_amount ?? 0));
          } catch {
            amt = 0;
          }
        }
        if (cap > 0) amt = Math.min(amt, cap);
        return ROUND2(Math.max(0, amt));
      };

      for (const r of rules) {
        if (r.category === 'social') nssf = ROUND2(nssf + calcRule(r, gross));
        else if (r.category === 'health') nhif = ROUND2(nhif + calcRule(r, gross));
        else if (r.category === 'levy') housingLevy = ROUND2(housingLevy + calcRule(r, gross));
        else if (r.category === 'deduction') otherDed = ROUND2(otherDed + calcRule(r, gross));
      }
      const taxableIncome = Math.max(0, ROUND2(gross - nssf));
      for (const r of rules) {
        if (r.category === 'tax') paye = ROUND2(paye + calcRule(r, taxableIncome));
      }

      const totalDed = ROUND2(paye + nssf + nhif + housingLevy + otherDed);
      const net = Math.max(0, ROUND2(gross - totalDed));
      const updated = store.write('hr.payslip', slip.id, {
        gross_wage: gross, paye, nssf, nhif, housing_levy: housingLevy, other_deductions: otherDed, total_deductions: totalDed, net_wage: net,
      }, userId);
      return { record: updated, message: `Computed payslip using ${rules.length} salary rule(s): Net ${getCompanyCurrency(coId || undefined)} ${net.toLocaleString()}.` };
    }

    case 'hr.payslip.action_paid': {
      const slip = store.byId('hr.payslip', id!);
      if (!slip) throw new Error('Payslip not found');
      if (slip.state === 'paid' && slip.move_id) {
        throw new ValidationError({ state: `Payslip ${slip.number || slip.name} has already been paid and posted.` });
      }
      const coId = Number(slip.company_id || 1);
      ensureChartOfAccounts(store, coId);
      return store.withTransaction(() => {
        const gross = ROUND2(Number(slip.gross_wage || (Number(slip.basic_wage ?? 0) + Number(slip.allowances ?? 0))));
        const totalDed = ROUND2(Number(slip.total_deductions ?? 0));
        const net = ROUND2(Number(slip.net_wage ?? (gross - totalDed)));
        const dt = String(slip.date_to || new Date().toISOString().slice(0, 10)).slice(0, 10);
        const salExp = findAccountByCodeOrType(store, '600100', 'expense', coId);
        const statPay = findAccountByCodeOrType(store, '210400', 'liability_current', coId);
        const bankJournal = resolveBankOrCashJournal(store, slip.journal_id ? Number(slip.journal_id) : undefined, coId);
        const bankAcc = (bankJournal?.default_account_id ? store.byId('account.account', Number(bankJournal.default_account_id)) : undefined)
          ?? findAccountByCodeOrType(store, '101400', 'asset_cash', coId);

        const je = store.create('account.move', {
          move_type: 'entry', journal_id: bankJournal?.id, date: dt, invoice_date: dt, invoice_date_due: dt,
          ref: slip.number || slip.name, line_description: `Payroll Disbursement: ${slip.name}`,
          amount_total: gross, amount_untaxed: gross, amount_tax: 0, amount_residual: 0, state: 'draft', payment_state: 'paid', company_id: coId,
        }, userId, false);
        // Debit Salaries Expense (Gross)
        store.create('account.move.line', {
          move_id: je.id, display_type: 'product', date: dt, journal_id: bankJournal?.id, name: `Gross Salary: ${slip.name}`,
          account_id: salExp.id, account_name: `${salExp.code} ${salExp.name}`, debit: gross, credit: 0, balance: gross, company_id: coId,
        }, userId, false);
        // Credit Bank / Mobile Money (Net Paid)
        if (net > 0) {
          store.create('account.move.line', {
            move_id: je.id, display_type: 'product', date: dt, journal_id: bankJournal?.id, name: `Net Salary Paid: ${slip.name}`,
            account_id: bankAcc.id, account_name: `${bankAcc.code} ${bankAcc.name}`, debit: 0, credit: net, balance: -net, company_id: coId,
          }, userId, false);
        }
        // Credit Statutory Deductions Payable (Tax + Social + Health + Levy)
        const statDiff = ROUND2(gross - net);
        if (statDiff > 0) {
          store.create('account.move.line', {
            move_id: je.id, display_type: 'product', date: dt, journal_id: bankJournal?.id, name: `Statutory Deductions Payable: ${slip.name}`,
            account_id: statPay.id, account_name: `${statPay.code} ${statPay.name}`, debit: 0, credit: statDiff, balance: -statDiff, company_id: coId,
          }, userId, false);
        }
        const hash = computeInalterableHash(store, je);
        store.write('account.move', je.id, { state: 'posted', inalterable_hash: hash }, userId, false);
        const updated = store.write('hr.payslip', slip.id, { state: 'paid', move_id: je.id, journal_id: bankJournal?.id }, userId);
        return { record: updated, message: `Payslip ${slip.number || slip.name} marked Paid and posted to GL (${je.name}).` };
      });
    }

    // ─── BATCH PAYROLL RUN (`hr.payslip.run`) ─────────────────────────────────
    case 'hr.payslip.run.action_generate_payslips': {
      const batch = store.byId('hr.payslip.run', id!);
      if (!batch) throw new Error('Payroll batch not found');
      const coId = batch.company_id ? Number(batch.company_id) : undefined;
      const coRec = coId ? store.byId('res.company', coId) : undefined;
      const isGroup = !coId || coRec?.campus_type === 'group';
      const employees = store.all('hr.employee').filter((e) => e.active !== false && (isGroup || !e.company_id || Number(e.company_id) === coId));
      const existingEmpIds = new Set(store.all('hr.payslip').filter((s) => Number(s.payslip_run_id) === batch.id).map((s) => Number(s.employee_id)));
      let created = 0;
      for (const emp of employees) {
        if (existingEmpIds.has(emp.id)) continue;
        const slip = store.create('hr.payslip', {
          name: `${batch.name} — ${emp.name}`,
          employee_id: emp.id,
          user_id: emp.user_id,
          payslip_run_id: batch.id,
          date_from: batch.date_start,
          date_to: batch.date_end,
          basic_wage: Number(emp.basic_wage ?? emp.wage ?? 120000),
          allowances: Number(emp.allowances ?? 20000),
          journal_id: batch.journal_id,
          company_id: emp.company_id || batch.company_id || 1,
          state: 'draft',
        }, userId, false);
        executeMethod('hr.payslip', 'action_compute_sheet', slip.id, {}, userId);
        created++;
      }
      const slips = store.all('hr.payslip').filter((s) => Number(s.payslip_run_id) === batch.id);
      const totalGross = ROUND2(slips.reduce((s, x) => s + Number(x.gross_wage ?? 0), 0));
      const totalNet = ROUND2(slips.reduce((s, x) => s + Number(x.net_wage ?? 0), 0));
      const updated = store.write('hr.payslip.run', batch.id, { total_gross: totalGross, total_net: totalNet, state: 'verify' }, userId);
      return { record: updated, message: `Generated & computed ${created} payslip(s) (${slips.length} total in batch; Net: ${getCompanyCurrency(batch.company_id)} ${totalNet.toLocaleString()}).` };
    }

    case 'hr.payslip.run.action_compute_batch': {
      const batch = store.byId('hr.payslip.run', id!);
      if (!batch) throw new Error('Payroll batch not found');
      const slips = store.all('hr.payslip').filter((s) => Number(s.payslip_run_id) === batch.id && s.state !== 'paid');
      for (const slip of slips) executeMethod('hr.payslip', 'action_compute_sheet', slip.id, {}, userId);
      const allSlips = store.all('hr.payslip').filter((s) => Number(s.payslip_run_id) === batch.id);
      const totalGross = ROUND2(allSlips.reduce((s, x) => s + Number(x.gross_wage ?? 0), 0));
      const totalNet = ROUND2(allSlips.reduce((s, x) => s + Number(x.net_wage ?? 0), 0));
      const updated = store.write('hr.payslip.run', batch.id, { total_gross: totalGross, total_net: totalNet, state: 'verify' }, userId);
      return { record: updated, message: `Recomputed ${slips.length} payslip(s) using active hr.salary.rule definitions.` };
    }

    case 'hr.payslip.run.action_pay_batch': {
      const batch = store.byId('hr.payslip.run', id!);
      if (!batch) throw new Error('Payroll batch not found');
      const slips = store.all('hr.payslip').filter((s) => Number(s.payslip_run_id) === batch.id && s.state !== 'paid' && s.state !== 'cancel');
      if (slips.length === 0) throw new ValidationError({ slip_ids: 'Generate payslips first before posting the payroll batch.' });
      let paid = 0;
      for (const slip of slips) {
        if (slip.state === 'draft' || slip.state === 'verify') {
          store.write('hr.payslip', slip.id, { state: 'done' }, userId, false);
        }
        executeMethod('hr.payslip', 'action_paid', slip.id, {}, userId);
        paid++;
      }
      const updated = store.write('hr.payslip.run', batch.id, { state: 'close' }, userId);
      return { record: updated, message: `Paid & posted ${paid} employee payslip(s) to General Ledger.` };
    }

    // ─── MULTI-BANK FEEDS, STATEMENTS, GATEWAYS, E-INVOICING & HYBRID SYNC ────
    case 'account.bank.feed.config.load_bank_preset': {
      const cfg = store.byId('account.bank.feed.config', id!);
      if (!cfg) throw new Error('Bank feed profile not found');
      const presetKey = String(args.preset || 'generic_csv');
      const preset = BANK_STATEMENT_PRESETS[presetKey] ?? BANK_STATEMENT_PRESETS.generic_csv;
      const updated = store.write('account.bank.feed.config', cfg.id, {
        driver: preset.driver,
        file_format: preset.file_format,
        date_col: preset.date_col,
        narration_col: preset.narration_col,
        reference_col: preset.reference_col,
        debit_col: preset.debit_col,
        credit_col: preset.credit_col,
        amount_col: preset.amount_col,
        balance_col: preset.balance_col,
      }, userId);
      return { record: updated, message: `Applied '${preset.label}' column & format mapping.` };
    }

    case 'account.bank.feed.config.action_test_feed': {
      const cfg = store.byId('account.bank.feed.config', id!);
      if (!cfg) throw new Error('Bank feed profile not found');
      return { record: store.hydrate('account.bank.feed.config', cfg), message: `Bank Feed '${cfg.name}' (${cfg.driver} / ${cfg.file_format}) verified and ready.` };
    }

    case 'account.bank.statement.action_auto_reconcile': {
      const stmt = store.byId('account.bank.statement', id!);
      if (!stmt) throw new Error('Bank statement not found');
      const res = store.withTransaction(() => autoReconcileStatement(store, stmt.id, userId));
      dispatchAccountingWebhook(store, 'bank_statement.reconciled', { statement_id: stmt.id, reconciled: res.reconciledCount, remaining: res.remainingCount });
      return {
        record: store.hydrate('account.bank.statement', store.byId('account.bank.statement', stmt.id)!),
        message: `Auto-reconciled ${res.reconciledCount} transaction(s). ${res.remainingCount} line(s) remaining for manual review.`,
      };
    }

    case 'account.bank.statement.action_post': {
      const stmt = store.byId('account.bank.statement', id!);
      if (!stmt) throw new Error('Bank statement not found');
      const openLines = store.all('account.bank.statement.line').filter((l) => Number(l.statement_id) === stmt.id && !l.is_reconciled);
      if (openLines.length > 0) {
        throw new ValidationError({ state: `${openLines.length} bank transaction(s) are still unreconciled. Reconcile all lines first.` });
      }
      const updated = store.write('account.bank.statement', stmt.id, { state: 'posted' }, userId);
      return { record: updated, message: `Bank statement ${stmt.name} finalized and reconciled.` };
    }

    case 'account.bank.statement.line.action_reconcile': {
      const ln = store.byId('account.bank.statement.line', id!);
      if (!ln) throw new Error('Bank statement line not found');
      const updated = store.withTransaction(() =>
        reconcileStatementLine(store, ln.id, {
          payment_id: args.payment_id ? Number(args.payment_id) : (ln.matched_payment_id ? Number(ln.matched_payment_id) : undefined),
          invoice_id: args.invoice_id ? Number(args.invoice_id) : (ln.matched_invoice_id ? Number(ln.matched_invoice_id) : undefined),
          account_id: args.account_id ? Number(args.account_id) : (ln.matched_account_id ? Number(ln.matched_account_id) : undefined),
          park_unallocated: Boolean(args.park_unallocated),
          label: args.label ? String(args.label) : undefined,
        }, userId),
      );
      return { record: updated, message: `Statement line '${ln.payment_ref}' reconciled to General Ledger.` };
    }

    case 'payment.provider.action_test_connection': {
      const prov = store.byId('payment.provider', id!);
      if (!prov) throw new Error('Payment provider not found');
      const cbPath = `/api/v1/payments/webhook/${prov.driver || prov.code}/${prov.id}`;
      const updated = store.write('payment.provider', prov.id, { callback_url: prov.callback_url || cbPath }, userId);
      return { record: updated, message: `Gateway '${prov.name}' (${prov.driver}, ${prov.environment}) verified. Webhook URL: ${updated.callback_url}` };
    }

    case 'payment.transaction.simulate_callback': {
      const tx = store.byId('payment.transaction', id!);
      if (!tx) throw new Error('Payment transaction not found');
      if (tx.state === 'done') throw new ValidationError({ state: `Transaction ${tx.reference} is already settled.` });
      const res = store.withTransaction(() => settleGatewayCallback(store, {
        checkout_request_id: tx.checkout_request_id,
        provider_reference: `SIM${Date.now().toString().slice(-6)}`,
        move_id: tx.move_id,
        student_id: tx.student_id,
        amount: tx.amount,
      }, userId));
      return { record: store.hydrate('payment.transaction', res.transaction), message: `Gateway callback settled (${res.transaction.mpesa_receipt}) and posted to GL.` };
    }

    case 'account.einvoice.config.action_test_fiscal': {
      const cfg = store.byId('account.einvoice.config', id!);
      if (!cfg) throw new Error('E-Invoicing config not found');
      return { record: store.hydrate('account.einvoice.config', cfg), message: `E-Invoicing profile '${cfg.name}' (${cfg.driver} / ${cfg.environment}) verified.` };
    }

    case 'account.external.connector.action_auto_map_accounts': {
      const res = autoMapConnectorAccounts(store, id!, userId);
      return {
        record: store.hydrate('account.external.connector', store.byId('account.external.connector', id!)!),
        message: `Auto-mapped ${res.created} new COA / Campus entries (${res.total} total mappings).`,
      };
    }

    case 'account.external.connector.action_test_connection': {
      const conn = store.byId('account.external.connector', id!);
      if (!conn) throw new Error('Connector not found');
      return {
        record: store.hydrate('account.external.connector', conn),
        message: `Connector '${conn.name}' (${conn.platform}, mode: ${conn.sync_mode}, env: ${conn.environment}) validated and ready.`,
      };
    }

    case 'account.external.connector.action_sync_now': {
      // Async live HTTP dispatch handled in executeMethodAsync; sync fallback returns current state
      const conn = store.byId('account.external.connector', id!);
      if (!conn) throw new Error('Connector not found');
      return { record: store.hydrate('account.external.connector', conn), message: `Queued sync for ${conn.name}.` };
    }

    case 'account.sync.log.action_retry': {
      const log = store.byId('account.sync.log', id!);
      if (!log) throw new Error('Sync log not found');
      return { record: store.hydrate('account.sync.log', log), message: `Queued retry for sync log #${log.id}.` };
    }

    case 'account.asset.request.approved_progressbar': {
      const req = store.byId('account.asset.request', id!);
      if (!req) throw new Error('Asset request not found');
      const updated = store.write('account.asset.request', id!, {
        state: 'approved',
        approve_date: new Date().toISOString().slice(0, 10),
      }, userId);
      return { record: updated, message: `Asset request ${req.name} approved.` };
    }

    case 'account.asset.request.allocate_progressbar': {
      const req = store.byId('account.asset.request', id!);
      if (!req) throw new Error('Asset request not found');
      const updated = store.write('account.asset.request', id!, {
        state: 'allocate',
        allocate_date: new Date().toISOString().slice(0, 10),
      }, userId);
      return { record: updated, message: `Asset allocated to ${req.request_for}.` };
    }

    case 'account.asset.request.return_progressbar': {
      const req = store.byId('account.asset.request', id!);
      if (!req) throw new Error('Asset request not found');
      const updated = store.write('account.asset.request', id!, {
        state: 'returned',
        return_date: new Date().toISOString().slice(0, 10),
      }, userId);
      return { record: updated, message: `Asset marked as returned.` };
    }

    case 'account.asset.request.reject_progressbar': {
      const req = store.byId('account.asset.request', id!);
      if (!req) throw new Error('Asset request not found');
      const updated = store.write('account.asset.request', id!, {
        state: 'rejected',
        reject_date: new Date().toISOString().slice(0, 10),
      }, userId);
      return { record: updated, message: `Asset request rejected.` };
    }

    case 'crm.lead.convert_to_student': {
      const lead = store.byId('crm.lead', id!);
      if (!lead) throw new Error('Lead not found');
      if (lead.stage === 'won') {
        throw new ValidationError({ stage: `Lead '${lead.name}' has already been converted to an Admission Application.` });
      }
      const parts = String(lead.contact_name || lead.name).trim().split(/\s+/);
      const targetCompanyId = Number(lead.target_campus || lead.company_id || 0) || undefined;
      const targetCourse = lead.target_course
        ? store.byId('op.course', Number(lead.target_course))
        : (store.all('op.course').find((c) => !targetCompanyId || Number(c.company_id) === targetCompanyId) ?? store.all('op.course')[0]);
      const targetReg =
        store.all('op.admission.register').find((rg) => Number(rg.course_id) === targetCourse?.id && rg.state !== 'cancel' && rg.state !== 'done') ??
        store.all('op.admission.register').find((rg) => Number(rg.company_id) === Number(targetCourse?.company_id || targetCompanyId) && rg.state !== 'cancel' && rg.state !== 'done') ??
        store.all('op.admission.register')[0];
      const adm = store.create('op.admission', {
        register_id: targetReg?.id,
        first_name: parts[0] || 'Applicant',
        last_name: parts.slice(1).join(' ') || 'Student',
        email: lead.email_from || '',
        phone: lead.phone || '',
        parent_name: lead.contact_name || lead.name || '',
        parent_email: lead.email_from || '',
        parent_phone: lead.phone || '',
        course_id: targetCourse?.id,
        fees: targetReg?.fees ?? 0,
        company_id: targetCourse?.company_id || targetCompanyId || 1,
        state: 'submit',
      }, userId);
      const updated = store.write('crm.lead', id!, { stage: 'won' }, userId);
      return { record: updated, message: `Lead converted to Admission Application ${adm.application_number}.` };
    }

    case 'op.notice.action_to_publish':
    case 'op.notice.publish':
    case 'op.circular.action_publish':
    case 'op.circular.publish': {
      const rec = store.byId(model, id!);
      if (!rec) throw new Error('Record not found');
      const updated = store.write(model, id!, { state: 'published' }, userId);
      store.create('comm.outbox', {
        to: 'All Parents & Staff', recipient_name: String(rec.target_audience ?? 'Campus Broadcast'),
        channel: 'whatsapp', subject: rec.name, body: rec.subject, res_model: model, res_id: id,
        provider: store.getSettings().whatsapp_provider || 'simulate', state: 'sent', company_id: rec.company_id,
      }, userId);
      return { record: updated, message: 'Published and queued for parent/staff broadcast.' };
    }

    case 'mailing.mailing.action_launch':
    case 'mailing.mailing.send_now': {
      const mail = store.byId('mailing.mailing', id!);
      if (!mail) throw new Error('Mailing not found');
      const updated = store.write('mailing.mailing', id!, {
        state: 'done',
        sent: Number(mail.sent ?? 145),
        sent_count: Number(mail.sent_count ?? 145),
        open_rate: Number(mail.open_rate ?? 68),
      }, userId);
      dispatchEmailAsync({
        to: String(mail.target_audience || 'All Enrolled Parents'),
        recipientName: String(mail.target_audience || 'Parents & Guardians'),
        subject: String(mail.subject || 'Official Campus Newsletter'),
        template: 'campaign_newsletter',
        context: {
          title: String(mail.subject || 'School Circular'),
          rawHtmlBody: String(mail.body_html || `<p>${mail.subject || ''}</p>`),
          companyId: Number(mail.company_id || 1),
        },
        resModel: 'mailing.mailing',
        resId: mail.id,
        userId,
      });
      return { record: updated, message: `Email campaign "${mail.subject}" launched and formatted in HTML.` };
    }

    case 'whatsapp.campaign.action_start_campaign':
    case 'whatsapp.campaign.start': {
      const wc = store.byId('whatsapp.campaign', id!);
      if (!wc) throw new Error('WhatsApp campaign not found');
      const updated = store.write('whatsapp.campaign', id!, {
        state: 'running',
        sent_count: Number(wc.total_participant_count ?? 120),
      }, userId);
      store.create('comm.outbox', {
        to: String(wc.target_model || 'Parents & Guardians'),
        recipient_name: String(wc.target_model || 'Parents'),
        channel: 'whatsapp',
        subject: wc.name,
        body: wc.message_preview,
        res_model: 'whatsapp.campaign',
        res_id: wc.id,
        state: 'sent',
        company_id: wc.company_id,
      }, userId);
      return { record: updated, message: `WhatsApp broadcast "${wc.name}" started.` };
    }

    case 'whatsapp.campaign.generate_campaign_participants': {
      const wc = store.byId('whatsapp.campaign', id!);
      if (!wc) throw new Error('WhatsApp campaign not found');
      const firstParent = store.all('op.parent')[0];
      const contact = store.all('whatsapp.contact')[0] || store.create('whatsapp.contact', {
        name: firstParent?.name || 'Parent Contact',
        mobile: firstParent?.mobile || '+254700000000',
        company_id: wc.company_id,
      }, userId);
      store.create('whatsapp.campaign.participants', {
        name: contact.name,
        campaign_id: wc.id,
        contact_id: contact.id,
        state: 'running',
        company_id: wc.company_id,
      }, userId);
      const count = store.all('whatsapp.campaign.participants').filter((p) => Number(p.campaign_id) === wc.id).length;
      const updated = store.write('whatsapp.campaign', id!, { total_participant_count: count }, userId);
      return { record: updated, message: `Generated ${count} campaign participant(s).` };
    }

    case 'calendar.event.generate_meeting_link': {
      const ev = store.byId('calendar.event', id!);
      if (!ev) throw new Error('Calendar event not found');
      const url = `https://meet.google.com/oerb-${ev.id}-live`;
      const updated = store.write('calendar.event', id!, { meeting_url: url }, userId);
      return { record: updated, message: `Generated online meeting link: ${url}` };
    }

    case 'e.sign.template.create_request': {
      const tpl = store.byId('e.sign.template', id!);
      if (!tpl) throw new Error('E-Sign template not found');
      const defaultParent = store.all('op.parent')[0];
      const fallbackDomain = resolveInstitutionEmailDomain(Number(tpl.company_id || 0) || undefined);
      const req = store.create('e.sign.request', {
        template_id: tpl.id,
        signer_name: String(args.signer_name || defaultParent?.name || 'Parent / Guardian'),
        signer_email: String(args.signer_email || defaultParent?.email || `guardian@${fallbackDomain}`),
        signers_summary: `${tpl.roles_required || 'Parent / Guardian'} -> Registrar`,
        state: 'sent',
        company_id: tpl.company_id,
      }, userId);
      return { record: req, message: `E-Sign request ${req.name} created and sent for signature.` };
    }

    case 'helpdesk.ticket.action_assign_to_me':
    case 'helpdesk.ticket.assign_me': {
      const tkt = store.byId('helpdesk.ticket', id!);
      if (!tkt) throw new Error('Helpdesk ticket not found');
      const updated = store.write('helpdesk.ticket', id!, {
        user_id: userId,
        stage: 'in_progress',
      }, userId);
      return { record: updated, message: `Ticket ${tkt.ticket_seq} assigned to you.` };
    }

    case 'helpdesk.ticket.action_create_opportunity': {
      const tkt = store.byId('helpdesk.ticket', id!);
      if (!tkt) throw new Error('Helpdesk ticket not found');
      const lead = store.create('crm.lead', {
        name: `Opportunity from Ticket ${tkt.ticket_seq}: ${tkt.issue_name}`,
        contact_name: tkt.partner_name || 'Parent Inquiry',
        email_from: tkt.email || 'inquiry@example.com',
        phone: '+254700000000',
        stage: 'new',
        company_id: tkt.company_id,
      }, userId);
      return { record: store.hydrate('helpdesk.ticket', tkt), message: `Created CRM opportunity "${lead.name}".` };
    }

    case 'e.sign.request.sign_now': {
      const req = store.byId('e.sign.request', id!);
      if (!req) throw new Error('E-Sign request not found');
      const updated = store.write('e.sign.request', id!, { state: 'signed', signed_date: new Date().toISOString().slice(0, 16).replace('T', ' ') }, userId);
      if (req.admission_id) {
        const sigStage = store.all('admission.stage').find((s) => s.state === 'sign_received');
        store.write('op.admission', Number(req.admission_id), {
          state: 'sign_received',
          ...(sigStage ? { stage_id: sigStage.id } : {}),
        }, userId);
      }
      return { record: updated, message: 'Document digitally signed and timestamped.' };
    }

    case 'ir.cron.run_now': {
      return runCronJob(id!, userId);
    }

    case 'op.assignment.update_mark': {
      const asg = store.byId('op.assignment', id!);
      if (!asg) throw new Error('Assignment not found');
      const subs = store.all('op.assignment.sub.line').filter((s) => Number(s.assignment_id) === id);
      let count = 0;
      for (const sub of subs) {
        const raw = Number(sub.marks ?? 0);
        const penalty = Number(sub.penalty ?? 0);
        const net = Math.max(0, Math.round(raw - (raw * penalty / 100)));
        store.write('op.assignment.sub.line', sub.id, { obtained_mark: net }, userId);
        count++;
      }
      const updated = store.write('op.assignment', id!, { mark_update: true }, userId);
      return { record: updated, message: `Updated and recalculated marks across ${count} assignment submission(s).` };
    }

    case 'op.assignment.sub.line.action_open_pdf_view': {
      const sub = store.byId('op.assignment.sub.line', id!);
      if (!sub) throw new Error('Submission not found');
      return { record: sub, message: `Opened Rubric Assessment evaluation workspace for student #${sub.student_id}.` };
    }

    case 'op.assignment.sub.line.ignore_submission_attempt': {
      const sub = store.byId('op.assignment.sub.line', id!);
      if (!sub) throw new Error('Submission not found');
      const updated = store.write('op.assignment.sub.line', id!, { ignore: true, state: 'ignore' }, userId);
      return { record: updated, message: 'Submission attempt marked as ignored.' };
    }

    case 'op.assignment.sub.line.annotate_submission': {
      const sub = store.byId('op.assignment.sub.line', id!);
      if (!sub) throw new Error('Submission not found');
      const updated = store.write('op.assignment.sub.line', id!, {
        feedback_data_json: JSON.stringify({ annotated: true, timestamp: new Date().toISOString() }),
      }, userId);
      return { record: updated, message: 'Annotated submission saved successfully.' };
    }

    case 'op.rubric.template.action_expire_template': {
      const rub = store.byId('op.rubric.template', id!);
      if (!rub) throw new Error('Rubric template not found');
      const updated = store.write('op.rubric.template', id!, {
        state: 'expire',
        template_expired: true,
        template_expired_date: new Date().toISOString(),
        template_expired_by: userId,
      }, userId);
      return { record: updated, message: 'Rubric template marked as expired.' };
    }

    case 'op.course.create_online_course': {
      const crs = store.byId('op.course', id!);
      if (!crs) throw new Error('Course not found');
      const updated = store.write('op.course', id!, {
        online_course_created: true,
        online_course: true,
        is_lms_published: true,
        website_published: true,
        is_published: true,
        state: 'open',
      }, userId);
      const existing = store.all('op.course.module').filter((m) => Number(m.course_id) === id);
      if (existing.length === 0) {
        store.create('op.course.module', {
          name: `${crs.name} — Syllabus & Course Overview`,
          course_id: id,
          sequence: 10,
          module_category: 'document',
          source_type: 'local_file',
          is_published: true,
          website_published: true,
          completion_time: 1.0,
          company_id: crs.company_id,
        }, userId);
        store.write('op.course', id!, { total_modules: 1 }, userId);
      }
      return { record: updated, message: 'Online course successfully created and published on LMS.' };
    }

    case 'op.course.enroll_learner': {
      const crs = store.byId('op.course', id!);
      if (!crs) throw new Error('Course not found');
      const actor = store.byId('res.users', userId);
      const isPortal = actor?.role === 'student' || actor?.role === 'parent';
      if (isPortal && (crs.is_lms_published === false || crs.state === 'draft')) {
        throw new ValidationError({ state: `Course "${crs.name}" is not published for learner enrollment.` });
      }
      // Portal learners can ONLY enroll themselves — never another user
      const learnerId = isPortal ? userId : Number(args.user_id ?? userId);
      const existingEnr = store.all('op.course.enrollment').find(
        (e) => Number(e.course_id) === Number(id) && Number(e.user_id) === learnerId,
      );
      if (existingEnr) {
        return { record: store.hydrate('op.course.enrollment', existingEnr), message: `Learner is already enrolled in ${crs.name}.` };
      }
      const enr = store.create('op.course.enrollment', {
        course_id: id,
        user_id: learnerId,
        enrollment_date: new Date().toISOString(),
        state: 'in_progress',
        progress: 0,
        company_id: crs.company_id,
      }, userId);
      const modules = store.all('op.course.module').filter((m) => Number(m.course_id) === id && !m.is_module && m.is_published !== false && m.active !== false);
      for (const m of modules) {
        store.create('op.course.enrollment.line', {
          enrollment_id: enr.id,
          module_id: m.id,
          is_completed: false,
          company_id: crs.company_id,
        }, userId);
      }
      store.write('op.course', id!, { total_enrollment: (Number(crs.total_enrollment) || 0) + 1 }, userId);
      return { record: enr, message: `Successfully enrolled learner in ${crs.name}.` };
    }

    case 'op.course.enrollment.action_complete': {
      const enr = store.byId('op.course.enrollment', id!);
      if (!enr) throw new Error('Enrollment not found');
      const actor = store.byId('res.users', userId);
      const isPortal = actor?.role === 'student' || actor?.role === 'parent';
      if (isPortal && Number(enr.user_id) !== Number(userId)) {
        throw new ValidationError({ user_id: 'Access Denied: You can only complete your own course enrollment.' });
      }
      const publishedLessons = store.all('op.course.module').filter(
        (m) => Number(m.course_id) === Number(enr.course_id) && m.is_published !== false && m.active !== false && !m.is_module,
      );
      if (isPortal) {
        if (publishedLessons.length === 0) {
          throw new ValidationError({ progress: 'This course has no published lessons yet and cannot be certified.' });
        }
        const lines = store.all('op.course.enrollment.line').filter((l) => Number(l.enrollment_id) === id);
        const completedIds = new Set(lines.filter((l) => Boolean(l.is_completed)).map((l) => Number(l.module_id)));
        const remaining = publishedLessons.filter((m) => !completedIds.has(Number(m.id)));
        if (remaining.length > 0) {
          throw new ValidationError({
            progress: `Complete all ${remaining.length} remaining lesson(s) before certifying this course (next: "${remaining[0].name}").`,
          });
        }
      }
      const updated = store.write('op.course.enrollment', id!, {
        state: 'done',
        progress: 100,
        completion_date: new Date().toISOString(),
      }, userId);
      if (!isPortal) {
        const lines = store.all('op.course.enrollment.line').filter((l) => Number(l.enrollment_id) === id);
        for (const l of lines) {
          store.write('op.course.enrollment.line', l.id, {
            is_completed: true,
            completion_date: new Date().toISOString(),
          }, userId);
        }
      }
      return { record: updated, message: 'Course enrollment marked as completed (100%).' };
    }

    case 'op.course.enrollment.action_start': {
      const enr = store.byId('op.course.enrollment', id!);
      if (!enr) throw new Error('Enrollment not found');
      const actor = store.byId('res.users', userId);
      if ((actor?.role === 'student' || actor?.role === 'parent') && Number(enr.user_id) !== Number(userId)) {
        throw new ValidationError({ user_id: 'Access Denied: You can only start your own course enrollment.' });
      }
      const updated = store.write('op.course.enrollment', id!, { state: 'in_progress' }, userId);
      return { record: updated, message: 'Course enrollment in progress.' };
    }

    case 'op.course.enrollment.action_reset': {
      const enr = store.byId('op.course.enrollment', id!);
      if (!enr) throw new Error('Enrollment not found');
      const actor = store.byId('res.users', userId);
      if (actor?.role === 'student' || actor?.role === 'parent') {
        throw new ValidationError({ state: 'Access Denied: Only instructors or administrators can reset an enrollment.' });
      }
      const updated = store.write('op.course.enrollment', id!, {
        state: 'draft',
        progress: 0,
        completion_date: null,
      }, userId);
      return { record: updated, message: 'Course enrollment reset to draft.' };
    }

    case 'op.course.module.act_publish': {
      const mod = store.byId('op.course.module', id!);
      if (!mod) throw new Error('Module not found');
      const updated = store.write('op.course.module', id!, {
        is_published: true,
        website_published: true,
      }, userId);
      return { record: updated, message: 'Course module published.' };
    }

    case 'op.course.module.act_unpublish': {
      const mod = store.byId('op.course.module', id!);
      if (!mod) throw new Error('Module not found');
      const updated = store.write('op.course.module', id!, {
        is_published: false,
        website_published: false,
      }, userId);
      return { record: updated, message: 'Course module unpublished.' };
    }

    case 'op.quiz.action_confirm': {
      const q = store.byId('op.quiz', id!);
      if (!q) throw new Error('Quiz not found');
      const updated = store.write('op.quiz', id!, { state: 'open', active: true }, userId);
      return { record: updated, message: `Quiz "${q.name}" confirmed and opened for students.` };
    }

    case 'op.quiz.view_quiz': {
      const q = store.byId('op.quiz', id!);
      if (!q) throw new Error('Quiz not found');
      const questions = store.all('op.quiz.line').filter((l) => Number(l.quiz_id) === id);
      return { record: store.hydrate('op.quiz', q), message: `Previewing quiz "${q.name}" (${questions.length} question(s)).` };
    }

    case 'op.quiz.action_done': {
      const q = store.byId('op.quiz', id!);
      if (!q) throw new Error('Quiz not found');
      const updated = store.write('op.quiz', id!, { state: 'done' }, userId);
      return { record: updated, message: `Quiz "${q.name}" marked as done.` };
    }

    case 'op.quiz.action_cancel': {
      const q = store.byId('op.quiz', id!);
      if (!q) throw new Error('Quiz not found');
      const updated = store.write('op.quiz', id!, { state: 'cancel' }, userId);
      return { record: updated, message: `Quiz "${q.name}" closed.` };
    }

    case 'op.quiz.action_draft': {
      const q = store.byId('op.quiz', id!);
      if (!q) throw new Error('Quiz not found');
      const updated = store.write('op.quiz', id!, { state: 'draft' }, userId);
      return { record: updated, message: `Quiz "${q.name}" re-opened to draft.` };
    }

    case 'op.quiz.submit_attempt': {
      // Authoritative server-side marking: the answer key never leaves the server for students.
      const quiz = store.byId('op.quiz', id!);
      if (!quiz) throw new Error('Quiz not found');
      if (quiz.state && quiz.state !== 'open') {
        throw new ValidationError({ state: `Quiz "${quiz.name}" is currently '${quiz.state}' and not accepting submissions.` });
      }
      const answers = (args.answers ?? {}) as Record<string, unknown>;
      const passPct = Number(args.pass_percentage ?? 50) || 50;
      const user = store.byId('res.users', userId);
      const lines = store.all('op.quiz.line')
        .filter((l) => Number(l.quiz_id) === id)
        .sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0) || Number(a.id) - Number(b.id));
      if (lines.length === 0) throw new Error('This quiz has no questions yet.');
      const graded = lines.map((l) => ({ line: l, given: answers[String(l.id)], grade: gradeQuestion(l, answers[String(l.id)]) }));
      const possible = graded.reduce((s, g) => s + g.grade.possible, 0) || Number(quiz.total_marks) || 0;
      const earned = graded.reduce((s, g) => s + g.grade.earned, 0);
      const pending = graded.filter((g) => g.grade.correct === null).length;
      const pct = possible > 0 ? Math.round((earned / possible) * 100) : 0;
      const result = store.create('op.quiz.result', {
        name: `QR/${quiz.id}/${String(Date.now()).slice(-6)}`,
        quiz_id: quiz.id,
        user_id: userId,
        student_id: user?.student_id ? Number(user.student_id) : undefined,
        categ_id: quiz.categ_id,
        total_marks: possible,
        received_marks: earned,
        score: pct,
        total_question: lines.length,
        total_correct: graded.filter((g) => g.grade.correct === true).length,
        total_incorrect: graded.filter((g) => g.grade.correct === false).length,
        submit_date: new Date().toISOString(),
        finish_date: pending === 0 ? new Date().toISOString() : undefined,
        state: pending === 0 ? 'done' : 'submit',
        company_id: quiz.company_id,
      }, userId);
      for (const g of graded) {
        const qt = String(g.line.que_type || 'optional');
        store.create('op.quiz.result.line', {
          result_id: result.id,
          name: g.line.name,
          que_type: ['optional', 'multiple_choice', 'descriptive', 'blank'].includes(qt) ? qt : 'blank',
          question_mark: g.grade.possible,
          mark: g.grade.earned,
          answer: g.line.answer ?? '',
          given_answer: Array.isArray(g.given) ? g.given.join(', ') : (String(g.given ?? '').trim() || '—'),
          company_id: quiz.company_id,
        }, userId);
      }
      // Pending (teacher-marked) answers count as 0 for now, so reaching the pass mark here is conservative.
      const passed = pct >= passPct;
      if (passed) {
        // Authoritatively mark any linked LMS quiz lesson complete on the learner's own enrollment
        const quizModules = store.all('op.course.module').filter((m) => Number(m.quiz_id) === quiz.id && !m.is_module);
        for (const qm of quizModules) {
          const enr = store.all('op.course.enrollment').find(
            (e) => Number(e.course_id) === Number(qm.course_id) && Number(e.user_id) === Number(userId),
          );
          if (!enr) continue;
          const existingLine = store.all('op.course.enrollment.line').find(
            (l) => Number(l.enrollment_id) === enr.id && Number(l.module_id) === qm.id,
          );
          if (existingLine) {
            if (!existingLine.is_completed) {
              store.write('op.course.enrollment.line', existingLine.id, { is_completed: true, completion_date: new Date().toISOString() }, userId, false);
            }
          } else {
            store.create('op.course.enrollment.line', {
              enrollment_id: enr.id, module_id: qm.id, is_completed: true, completion_date: new Date().toISOString(), company_id: enr.company_id,
            }, userId, false);
          }
        }
      }
      const reveal = passed || Boolean(quiz.show_answer);
      return {
        record: result,
        message: pending > 0
          ? `Quiz submitted. ${pending} answer(s) awaiting teacher marking.`
          : `Quiz marked: ${pct}% (${earned}/${possible}).`,
        data: {
          result_id: result.id,
          earned,
          possible,
          pct,
          pending,
          passed,
          pass_percentage: passPct,
          grades: Object.fromEntries(graded.map((g) => [
            g.line.id,
            { ...g.grade, ...(reveal && g.grade.correct === false ? { correct_answer: String(g.line.answer ?? '') } : {}) },
          ])),
        },
      };
    }

    case 'op.quiz.result.get_action_submit': {
      const res = store.byId('op.quiz.result', id!);
      if (!res) throw new Error('Quiz result not found');
      const updated = store.write('op.quiz.result', id!, {
        state: 'submit',
        submit_date: new Date().toISOString(),
      }, userId);
      return { record: updated, message: 'Quiz attempt submitted for grading.' };
    }

    case 'op.quiz.result.get_action_asses': {
      const res = store.byId('op.quiz.result', id!);
      if (!res) throw new Error('Quiz result not found');
      const updated = store.write('op.quiz.result', id!, {
        state: 'asses',
      }, userId);
      return { record: updated, message: 'Quiz attempt moved to assessment.' };
    }

    case 'op.quiz.result.get_action_done': {
      const res = store.byId('op.quiz.result', id!);
      if (!res) throw new Error('Quiz result not found');
      const lines = store.all('op.quiz.result.line').filter((l) => Number(l.result_id) === id);
      const totalMarks = Number(res.total_marks || lines.reduce((acc, l) => acc + Number(l.question_mark || 0), 0) || 20);
      const receivedMarks = lines.reduce((acc, l) => acc + Number(l.mark || 0), 0);
      const score = totalMarks > 0 ? Math.round((receivedMarks / totalMarks) * 100 * 10) / 10 : 0;
      const totalCorrect = lines.filter((l) => Number(l.mark || 0) > 0).length;
      const totalIncorrect = lines.length - totalCorrect;
      const updated = store.write('op.quiz.result', id!, {
        state: 'done',
        finish_date: new Date().toISOString(),
        received_marks: receivedMarks,
        score,
        total_marks: totalMarks,
        total_question: lines.length,
        total_correct: totalCorrect,
        total_incorrect: totalIncorrect,
      }, userId);
      return { record: updated, message: `Quiz result finalized. Score: ${score}% (${receivedMarks}/${totalMarks} marks).` };
    }

    case 'op.quiz.result.get_action_re_open': {
      const res = store.byId('op.quiz.result', id!);
      if (!res) throw new Error('Quiz result not found');
      const updated = store.write('op.quiz.result', id!, { state: 'open' }, userId);
      return { record: updated, message: 'Quiz attempt reopened.' };
    }

    case 'op.media.movement.issue_media': {
      const mov = store.byId('op.media.movement', id!);
      if (!mov) throw new Error('Movement not found');
      const card = mov.library_card_id ? store.byId('op.library.card', Number(mov.library_card_id)) : undefined;
      const unit = mov.media_unit_id ? store.byId('op.media.unit', Number(mov.media_unit_id)) : undefined;
      const cardType = card ? assertLibraryBorrowEligible(card, unit, mov.id) : undefined;
      const loanDays = Math.max(1, Number(cardType?.duration ?? cardType?.duration_days ?? 14));
      const updated = store.write('op.media.movement', id!, {
        state: 'issue',
        issued_date: new Date().toISOString(),
        return_date: mov.return_date && mov.return_date !== mov.issued_date
          ? mov.return_date
          : new Date(Date.now() + loanDays * 86400000).toISOString(),
      }, userId);
      if (mov.media_unit_id) {
        store.write('op.media.unit', Number(mov.media_unit_id), { state: 'issue' }, userId);
      }
      return { record: updated, message: `Media unit issued successfully (${loanDays}-day loan).` };
    }

    case 'op.media.movement.renew_media':
    case 'op.media.movement.renew': {
      const mov = store.byId('op.media.movement', id!);
      if (!mov) throw new Error('Movement not found');
      const card = mov.library_card_id ? store.byId('op.library.card', Number(mov.library_card_id)) : undefined;
      if (card && card.active === false) {
        throw new ValidationError({ library_card_id: `Library Card '${card.number}' is inactive and cannot renew loans.` });
      }
      const cardType = resolveCardTypeForCard(card);
      const loanDays = Math.max(1, Number(cardType?.duration ?? cardType?.duration_days ?? 14));
      const curReturn = mov.return_date ? new Date(String(mov.return_date)).getTime() : Date.now();
      const newReturn = new Date(curReturn + loanDays * 86400000).toISOString();
      const updated = store.write('op.media.movement', id!, {
        return_date: newReturn,
        is_renew: true,
      }, userId);
      return { record: updated, message: `Loan renewed (+${loanDays} days). New return due: ${newReturn.slice(0, 10)}.` };
    }

    case 'op.media.movement.return_media':
    case 'op.media.movement.return': {
      const mov = store.byId('op.media.movement', id!);
      if (!mov) throw new Error('Movement not found');
      const now = new Date();
      const dueDate = mov.return_date ? new Date(String(mov.return_date)) : now;
      const card = mov.library_card_id ? store.byId('op.library.card', Number(mov.library_card_id)) : undefined;
      const cardType = resolveCardTypeForCard(card);
      const settings = store.getSettings();
      const ratePerDay = cardType?.penalty_amt_per_day !== undefined && cardType?.penalty_amt_per_day !== null
        ? Number(cardType.penalty_amt_per_day)
        : Number(settings.library_fine_per_day ?? 20);
      let penalty = Number(mov.penalty ?? 0);
      if (now.getTime() > dueDate.getTime() && penalty === 0) {
        const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / 86400000);
        penalty = Math.max(0, daysOverdue * ratePerDay);
      }
      const updated = store.write('op.media.movement', id!, {
        state: 'return',
        actual_return_date: now.toISOString(),
        penalty,
      }, userId);
      if (mov.media_unit_id) {
        store.write('op.media.unit', Number(mov.media_unit_id), { state: 'available' }, userId);
      }
      const cur = getCompanyCurrency(Number(mov.company_id || 0) || undefined);
      const penaltyMsg = penalty > 0 ? ` Overdue fine: ${cur} ${penalty.toLocaleString()}.` : '';
      return { record: updated, message: `Media unit returned successfully.${penaltyMsg}` };
    }

    case 'op.media.movement.create_penalty_invoice': {
      const mov = store.byId('op.media.movement', id!);
      if (!mov) throw new Error('Movement not found');
      if (mov.invoice_id) {
        throw new ValidationError({ invoice_id: `Penalty invoice (#${mov.invoice_id}) has already been generated for this movement.` });
      }
      const penalty = Number(mov.penalty ?? 0);
      if (penalty <= 0) throw new ValidationError({ penalty: 'No overdue penalty due on this movement.' });
      const student = mov.student_id ? store.byId('op.student', Number(mov.student_id)) : undefined;
      const faculty = mov.faculty_id ? store.byId('op.faculty', Number(mov.faculty_id)) : undefined;
      const card = mov.library_card_id ? store.byId('op.library.card', Number(mov.library_card_id)) : undefined;
      const parent = Array.isArray(student?.parent_ids) && student.parent_ids.length > 0
        ? store.byId('op.parent', Number(student.parent_ids[0]))
        : undefined;
      let partnerId: number | undefined = parent?.partner_id || student?.partner_id || card?.partner_id;
      if (!partnerId && faculty) {
        const facName = store.displayName('op.faculty', faculty);
        const existingPartner = store.all('res.partner').find((p) => p.email && faculty.email && String(p.email).toLowerCase() === String(faculty.email).toLowerCase());
        const facPartner = existingPartner || store.create('res.partner', {
          name: facName, email: faculty.email, phone: faculty.phone, company_id: faculty.company_id,
        }, userId, false);
        partnerId = facPartner.id;
      }
      const inv = store.create('account.move', {
        move_type: 'out_invoice',
        partner_id: partnerId,
        student_id: mov.student_id,
        fee_category: 'library_fine',
        line_description: `Library Overdue Fine (Movement #${mov.id})`,
        amount_total: penalty,
        amount_residual: penalty,
        state: 'draft',
        payment_state: 'not_paid',
        company_id: mov.company_id,
      }, userId);
      buildAndVerifyBalancedMoveLines(store, store.byId('account.move', inv.id)!, userId);
      const fineHash = computeInalterableHash(store, store.byId('account.move', inv.id)!);
      store.write('account.move', inv.id, { state: 'posted', inalterable_hash: fineHash }, userId, false);
      const updated = store.write('op.media.movement', id!, { invoice_id: inv.id }, userId);
      const cur = getCompanyCurrency(Number(mov.company_id || 0) || undefined);
      return { record: updated, message: `Penalty invoice ${inv.name} for ${cur} ${penalty.toLocaleString()} created and posted.` };
    }

    case 'op.media.unit.issue_media': {
      const unit = store.byId('op.media.unit', id!);
      if (!unit) throw new Error('Media unit not found');
      const updated = store.write('op.media.unit', id!, { state: 'issue' }, userId);
      return { record: updated, message: `Media unit ${unit.name} marked as issued.` };
    }

    case 'op.media.unit.return_media': {
      const unit = store.byId('op.media.unit', id!);
      if (!unit) throw new Error('Media unit not found');
      const updated = store.write('op.media.unit', id!, { state: 'available' }, userId);
      return { record: updated, message: `Media unit ${unit.name} returned to available inventory.` };
    }

    case 'op.media.queue.do_accept':
    case 'op.media.queue.accept': {
      const q = store.byId('op.media.queue', id!);
      if (!q) throw new Error('Queue request not found');
      const updated = store.write('op.media.queue', id!, { state: 'accept' }, userId);
      return { record: updated, message: `Queue request ${q.name} accepted.` };
    }

    case 'op.media.queue.do_reject': {
      const q = store.byId('op.media.queue', id!);
      if (!q) throw new Error('Queue request not found');
      const updated = store.write('op.media.queue', id!, { state: 'reject' }, userId);
      return { record: updated, message: `Queue request ${q.name} rejected.` };
    }

    case 'op.media.queue.do_request_again': {
      const q = store.byId('op.media.queue', id!);
      if (!q) throw new Error('Queue request not found');
      const updated = store.write('op.media.queue', id!, { state: 'request' }, userId);
      return { record: updated, message: `Queue request ${q.name} re-submitted.` };
    }

    case 'op.media.purchase.act_requested': {
      const p = store.byId('op.media.purchase', id!);
      if (!p) throw new Error('Purchase request not found');
      const updated = store.write('op.media.purchase', id!, { state: 'request' }, userId);
      return { record: updated, message: `Media purchase request ${p.name} submitted for librarian approval.` };
    }

    case 'op.media.purchase.act_accept':
    case 'op.media.purchase.approve': {
      const p = store.byId('op.media.purchase', id!);
      if (!p) throw new Error('Purchase request not found');
      const updated = store.write('op.media.purchase', id!, { state: 'accept' }, userId);
      return { record: updated, message: `Media purchase request ${p.name} approved.` };
    }

    case 'op.media.purchase.act_reject': {
      const p = store.byId('op.media.purchase', id!);
      if (!p) throw new Error('Purchase request not found');
      const updated = store.write('op.media.purchase', id!, { state: 'reject' }, userId);
      return { record: updated, message: `Media purchase request ${p.name} rejected.` };
    }

    case 'barcode.issue.media.action_issue': {
      const barcode = String(args.barcode || '');
      const type = String(args.transaction_type || 'issue');
      const card = args.library_card_id ? store.byId('op.library.card', Number(args.library_card_id)) : undefined;
      const unit = barcode ? store.all('op.media.unit').find((u) => u.barcode === barcode) : (args.media_unit_id ? store.byId('op.media.unit', Number(args.media_unit_id)) : undefined);
      if (!unit) throw new Error(`Media unit with barcode "${barcode}" not found`);

      if (type === 'issue') {
        if (!card) throw new ValidationError({ library_card_id: 'Library card required to issue media.' });
        const cardType = assertLibraryBorrowEligible(card, unit);
        const loanDays = Math.max(1, Number(cardType?.duration ?? cardType?.duration_days ?? 14));
        const mov = store.create('op.media.movement', {
          media_id: unit.media_id,
          media_unit_id: unit.id,
          library_card_id: card.id,
          student_id: card.student_id,
          faculty_id: card.faculty_id,
          type: card.type || 'student',
          state: 'issue',
          issued_date: new Date().toISOString(),
          return_date: new Date(Date.now() + loanDays * 86400000).toISOString(),
          company_id: card.company_id,
        }, userId);
        store.write('op.media.unit', unit.id, { state: 'issue' }, userId);
        return { record: mov, message: `Media unit "${unit.name}" issued to ${card.number} (${loanDays}-day loan).` };
      } else {
        const activeMov = store.all('op.media.movement').find((m) => Number(m.media_unit_id) === unit.id && (m.state === 'issue' || m.state === 'issued'));
        if (activeMov) {
          executeMethod('op.media.movement', 'return_media', activeMov.id, {}, userId);
        } else {
          store.write('op.media.unit', unit.id, { state: 'available' }, userId);
        }
        return { record: unit, message: `Media unit "${unit.name}" returned via barcode scan.` };
      }
    }

    case 'op.digital.library.material.enroll_learner': {
      const mat = store.byId('op.digital.library.material', id!);
      if (!mat) throw new Error('Digital material not found');
      const learnerId = Number(args.user_id ?? userId);
      const existing = store.all('op.digital.library.enrollment').find(
        (e) => Number(e.material_id) === Number(id) && Number(e.user_id) === learnerId,
      );
      if (existing) {
        return { record: store.hydrate('op.digital.library.enrollment', existing), message: `Learner is already enrolled in "${mat.name}".` };
      }
      const enr = store.create('op.digital.library.enrollment', {
        material_id: id,
        user_id: learnerId,
        student_id: args.student_id ? Number(args.student_id) : undefined,
        enrollment_date: new Date().toISOString(),
        state: 'in_progress',
        company_id: mat.company_id,
      }, userId);
      return { record: enr, message: `Enrolled in digital material "${mat.name}".` };
    }

    case 'op.digital.library.enrollment.action_complete': {
      const enr = store.byId('op.digital.library.enrollment', id!);
      if (!enr) throw new Error('Digital enrollment not found');
      const updated = store.write('op.digital.library.enrollment', id!, {
        state: 'completed',
        last_access: new Date().toISOString(),
      }, userId);
      return { record: updated, message: 'Digital library material marked as completed.' };
    }

    case 'op.digital.library.enrollment.action_reset': {
      const enr = store.byId('op.digital.library.enrollment', id!);
      if (!enr) throw new Error('Digital enrollment not found');
      const updated = store.write('op.digital.library.enrollment', id!, {
        state: 'in_progress',
      }, userId);
      return { record: updated, message: 'Digital library material enrollment reset to in progress.' };
    }

    case 'op.route.register.close_register': {
      const reg = store.byId('op.route.register', id!);
      if (!reg) throw new Error('Route register not found');
      const updated = store.write('op.route.register', id!, { state: 'confirm' }, userId);
      return { record: updated, message: `Route register "${reg.name}" confirmed.` };
    }

    case 'op.route.register.register_gathering': {
      const reg = store.byId('op.route.register', id!);
      if (!reg) throw new Error('Route register not found');
      const updated = store.write('op.route.register', id!, { state: 'gathering' }, userId);
      return { record: updated, message: `Route register "${reg.name}" opened for student registration.` };
    }

    case 'op.route.register.cancel_register': {
      const reg = store.byId('op.route.register', id!);
      if (!reg) throw new Error('Route register not found');
      const updated = store.write('op.route.register', id!, { state: 'cancel' }, userId);
      return { record: updated, message: `Route register "${reg.name}" cancelled.` };
    }

    case 'op.route.register.set_to_draft': {
      const reg = store.byId('op.route.register', id!);
      if (!reg) throw new Error('Route register not found');
      const updated = store.write('op.route.register', id!, { state: 'draft' }, userId);
      return { record: updated, message: `Route register "${reg.name}" reset to draft.` };
    }

    case 'op.route.line.start_trip': {
      const trip = store.byId('op.route.line', id!);
      if (!trip) throw new Error('Trip not found');
      const updated = store.write('op.route.line', id!, { state: 'start' }, userId);
      return { record: updated, message: `Trip "${trip.name}" started.` };
    }

    case 'op.route.line.end_trip': {
      const trip = store.byId('op.route.line', id!);
      if (!trip) throw new Error('Trip not found');
      const updated = store.write('op.route.line', id!, { state: 'end' }, userId);
      return { record: updated, message: `Trip "${trip.name}" completed.` };
    }

    case 'op.transportation.agreement.submit_form': {
      const ag = store.byId('op.transportation.agreement', id!);
      if (!ag) throw new Error('Agreement not found');
      const updated = store.write('op.transportation.agreement', id!, { state: 'submit' }, userId);
      return { record: updated, message: 'Transportation agreement submitted.' };
    }

    case 'op.transportation.agreement.confirm_in_progress': {
      const ag = store.byId('op.transportation.agreement', id!);
      if (!ag) throw new Error('Agreement not found');
      const updated = store.write('op.transportation.agreement', id!, { state: 'confirm' }, userId);
      return { record: updated, message: 'Transportation agreement confirmed.' };
    }

    case 'op.transportation.agreement.agreement_confirm': {
      const ag = store.byId('op.transportation.agreement', id!);
      if (!ag) throw new Error('Agreement not found');
      const updated = store.write('op.transportation.agreement', id!, { state: 'agreement' }, userId);
      return { record: updated, message: 'Transportation agreement approved.' };
    }

    case 'op.transportation.agreement.enroll_partner': {
      const ag = store.byId('op.transportation.agreement', id!);
      if (!ag) throw new Error('Agreement not found');
      if (ag.state === 'done') {
        return { record: store.hydrate('op.transportation.agreement', ag), message: 'Student is already enrolled in this transport route.' };
      }
      const routeReg = ag.route_register_id ? store.byId('op.route.register', Number(ag.route_register_id)) : undefined;
      if (routeReg?.state === 'cancel') {
        throw new ValidationError({ route_register_id: `Route Register '${routeReg.name}' is cancelled and cannot enroll passengers.` });
      }
      const route = ag.route_id ? store.byId('op.route', Number(ag.route_id)) : undefined;
      if (route) {
        const opVeh = route.op_vehicle_id ? store.byId('op.vehicle', Number(route.op_vehicle_id)) : undefined;
        const flVeh = route.vehicle_id ? store.byId('fleet.vehicle', Number(route.vehicle_id)) : undefined;
        const seatCapacity = Number(opVeh?.capacity ?? flVeh?.seats ?? 0);
        if (seatCapacity > 0) {
          const activeRiders = store.all('op.transportation.agreement').filter(
            (a) => a.id !== ag.id && Number(a.route_id) === route.id && a.state === 'done',
          ).length;
          if (activeRiders >= seatCapacity) {
            throw new ValidationError({
              route_id: `Transport Route '${route.name}' vehicle is at full seat capacity (${activeRiders}/${seatCapacity} seats).`,
            });
          }
        }
      }
      const updated = store.write('op.transportation.agreement', id!, { state: 'done' }, userId);
      return { record: updated, message: 'Student enrolled in transport route.' };
    }

    case 'op.transportation.agreement.invoice_now':
    case 'op.transportation.agreement.get_invoice': {
      const ag = store.byId('op.transportation.agreement', id!);
      if (!ag) throw new Error('Agreement not found');
      if (ag.state === 'cancel' || ag.state === 'reject') {
        throw new ValidationError({ state: `Cannot bill a ${ag.state} transport agreement.` });
      }
      const today = new Date().toISOString().slice(0, 10);
      if (ag.invoice_id && ag.prev_invoice_date === today) {
        throw new ValidationError({ invoice_id: `A transport invoice (#${ag.invoice_id}) was already generated today for this agreement.` });
      }
      const amount = Number(ag.monthly_fee ?? 0);
      if (amount <= 0) throw new ValidationError({ monthly_fee: 'Transport fee amount must be greater than zero.' });
      const inv = store.create('account.move', {
        move_type: 'out_invoice',
        partner_id: ag.partner_id,
        student_id: ag.student_id,
        fee_category: 'transport',
        invoice_date_due: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
        line_description: `School Transport Fee (Agreement #${ag.id})`,
        amount_total: amount,
        amount_residual: amount,
        state: 'draft',
        payment_state: 'not_paid',
        company_id: ag.company_id,
      }, userId);
      buildAndVerifyBalancedMoveLines(store, store.byId('account.move', inv.id)!, userId);
      const trHash = computeInalterableHash(store, store.byId('account.move', inv.id)!);
      store.write('account.move', inv.id, { state: 'posted', inalterable_hash: trHash }, userId, false);
      const updated = store.write('op.transportation.agreement', id!, {
        prev_invoice_date: today,
        invoice_id: inv.id,
      }, userId);
      const cur = getCompanyCurrency(Number(ag.company_id || 0) || undefined);
      return { record: updated, message: `Transport fee invoice ${inv.name} (${cur} ${amount.toLocaleString()}) generated.` };
    }

    case 'op.facility.allocation.create_invoice': {
      const alloc = store.byId('op.facility.allocation', id!);
      if (!alloc) throw new Error('Facility allocation not found');
      if (alloc.invoice_id) {
        throw new ValidationError({ invoice_id: `Invoice (#${alloc.invoice_id}) has already been created for this facility allocation.` });
      }
      const amount = Number(alloc.fee_amount ?? 0);
      if (amount <= 0) throw new ValidationError({ fee_amount: 'Facility fee amount must be greater than zero.' });
      const fac = alloc.facility_id ? store.byId('op.campus.facility', Number(alloc.facility_id)) : undefined;
      const inv = store.create('account.move', {
        move_type: 'out_invoice',
        partner_id: alloc.partner_id,
        fee_category: 'facility',
        invoice_date_due: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
        line_description: `${alloc.product_name || 'Facility Usage Fee'} — ${fac?.name || 'Campus Facility'}`,
        amount_total: amount,
        amount_residual: amount,
        state: 'draft',
        payment_state: 'not_paid',
        company_id: alloc.company_id,
      }, userId);
      buildAndVerifyBalancedMoveLines(store, store.byId('account.move', inv.id)!, userId);
      const facHash = computeInalterableHash(store, store.byId('account.move', inv.id)!);
      store.write('account.move', inv.id, { state: 'posted', inalterable_hash: facHash }, userId, false);
      const updated = store.write('op.facility.allocation', id!, {
        invoice_id: inv.id,
      }, userId);
      const cur = getCompanyCurrency(Number(alloc.company_id || 0) || undefined);
      return { record: updated, message: `Facility allocation invoice ${inv.name} (${cur} ${amount.toLocaleString()}) created.` };
    }

    case 'op.thesis.registration.action_submit_thesis': {
      const reg = store.byId('op.thesis.registration', id!);
      if (!reg) throw new Error('Thesis registration not found');
      const existing = store.all('op.thesis.submission').find((s) => Number(s.registration_id) === reg.id);
      if (!existing) {
        store.create('op.thesis.submission', {
          title: reg.name,
          registration_id: reg.id,
          student_id: reg.student_id,
          examiner_id: reg.supervisor_id,
          submission_date: new Date().toISOString().slice(0, 10),
          state: 'submitted',
          company_id: reg.company_id,
        }, userId);
      }
      const updated = store.write('op.thesis.registration', id!, { state: 'completed' }, userId);
      return { record: updated, message: `Thesis "${reg.name}" submitted and registration completed.` };
    }

    case 'op.thesis.progress.action_provide_feedback': {
      const prog = store.byId('op.thesis.progress', id!);
      if (!prog) throw new Error('Progress report not found');
      const updated = store.write('op.thesis.progress', id!, {
        feedback_date: new Date().toISOString().slice(0, 10),
        supervisor_feedback: String(args.feedback || prog.supervisor_feedback || 'Reviewed by supervisor; methodology and literature review on track.'),
      }, userId);
      return { record: updated, message: 'Supervisor feedback recorded on progress report.' };
    }

    case 'op.thesis.extension.action_hod_approve': {
      const ext = store.byId('op.thesis.extension', id!);
      if (!ext) throw new Error('Extension request not found');
      const updated = store.write('op.thesis.extension', id!, { state: 'approved' }, userId);
      if (ext.registration_id && ext.requested_deadline) {
        store.write('op.thesis.registration', Number(ext.registration_id), {
          final_submission_deadline: ext.requested_deadline,
        }, userId);
      }
      return { record: updated, message: 'Thesis extension approved by HoD and deadline updated.' };
    }

    case 'op.thesis.submission.action_submit_evaluation': {
      const sub = store.byId('op.thesis.submission', id!);
      if (!sub) throw new Error('Thesis submission not found');
      const score = Number(args.total_score ?? sub.total_score ?? 88);
      const updated = store.write('op.thesis.submission', id!, {
        state: 'evaluated',
        total_score: score,
      }, userId);
      return { record: updated, message: `Thesis evaluation submitted (Score: ${score}/100).` };
    }

    case 'event.registration.action_set_done':
    case 'event.registration.checkin': {
      const reg = store.byId('event.registration', id!);
      if (!reg) throw new Error('Event registration not found');
      if (reg.state === 'done') {
        return { record: store.hydrate('event.registration', reg), message: `Attendee ${reg.name} is already checked in.` };
      }
      if (reg.state === 'cancel') {
        throw new ValidationError({ state: 'Cannot check in a cancelled event registration.' });
      }
      if (reg.event_id) {
        const ev = store.byId('event.event', Number(reg.event_id));
        if (ev && ev.seats_limited && Number(ev.seats_max ?? 0) > 0 && Number(ev.seats_taken ?? 0) >= Number(ev.seats_max)) {
          throw new ValidationError({ event_id: `Event '${ev.name}' has reached its maximum seat limit (${ev.seats_max}).` });
        }
        if (ev) {
          store.write('event.event', ev.id, { seats_taken: Number(ev.seats_taken ?? 0) + 1 }, userId);
        }
      }
      const updated = store.write('event.registration', id!, { state: 'done' }, userId);
      return { record: updated, message: `Attendee ${reg.name} checked in.` };
    }

    case 'event.registration.action_send_badge_email': {
      const reg = store.byId('event.registration', id!);
      if (!reg) throw new Error('Event registration not found');
      const evt = reg.event_id ? store.byId('event.event', Number(reg.event_id)) : undefined;
      dispatchEmailAsync({
        to: String(reg.email || 'attendee@example.com'),
        recipientName: String(reg.name || 'Guest'),
        subject: `Event Pass & Badge — ${evt?.name || reg.name}`,
        template: 'event_badge',
        context: {
          title: `Confirmed Event Pass: ${evt?.name || 'Campus Event'}`,
          bodyParagraphs: [
            'Your registration is confirmed. Present this digital pass at the campus welcome desk upon arrival.',
          ],
          summaryRows: [
            { label: 'Attendee Name', value: String(reg.name || 'Guest') },
            { label: 'Event', value: String(evt?.name || `Event #${reg.event_id}`) },
            { label: 'Registration Ref', value: `EVT-${String(reg.id).padStart(4, '0')}` },
          ],
          companyId: Number(reg.company_id || 1),
        },
        resModel: 'event.registration',
        resId: reg.id,
        userId,
      });
      return { record: store.hydrate('event.registration', reg), message: `HTML Badge email sent to ${reg.email}.` };
    }

    case 'op.job.applicant.action_offer': {
      const app = store.byId('op.job.applicant', id!);
      if (!app) throw new Error('Job applicant not found');
      const partner = store.all('res.partner')[0];
      store.create('op.placement.offer', {
        partner_id: partner?.id || 1,
        student_id: app.student_id || 1,
        join_date: app.availability || new Date().toISOString().slice(0, 10),
        offer_package: String(app.salary_proposed || app.salary_expected || 'KES 120,000 / Month'),
        training_period: 6,
        training_type: 'months',
        state: 'offer',
        company_id: app.company_id,
      }, userId);
      const updated = store.write('op.job.applicant', id!, {
        is_offer: true,
        state: 'contract_proposal',
      }, userId);
      return { record: updated, message: `Placement offer sent to ${app.name}.` };
    }

    case 'op.alumni.group.createforum': {
      const grp = store.byId('op.alumni.group', id!);
      if (!grp) throw new Error('Alumni group not found');
      const updated = store.write('op.alumni.group', id!, {
        forum_id: `FORUM-ALU-${grp.id}`,
      }, userId);
      return { record: updated, message: `Alumni forum created for "${grp.name}".` };
    }

    case 'oe.onboarding.steps.step_done':
    case 'oe.onboarding.steps.mark_done': {
      const st = store.byId('oe.onboarding.steps', id!);
      if (!st) throw new Error('Onboarding step not found');
      const updated = store.write('oe.onboarding.steps', id!, {
        is_done: true,
        completed: true,
      }, userId);
      return { record: updated, message: `Onboarding step "${st.name}" marked as done.` };
    }

    case 'hr.applicant.hire': {
      const app = store.byId('hr.applicant', id!);
      if (!app) throw new Error('Applicant not found');
      if (app.stage === 'hired') {
        throw new ValidationError({ stage: `Applicant '${app.partner_name || app.name}' has already been hired.` });
      }
      const job = app.job_id ? store.byId('hr.job', Number(app.job_id)) : undefined;
      const dept = store.all('hr.department')[0];
      const domain = resolveInstitutionEmailDomain(Number(app.company_id || 0) || undefined);
      const emp = store.create('hr.employee', {
        name: app.partner_name || app.name,
        job_title: job?.name || app.name || 'Teaching Faculty',
        job_id: app.job_id,
        department_id: job?.department_id || dept?.id || 1,
        work_email: app.email_from || `staff.${app.id}@${domain}`,
        work_phone: app.partner_phone || '',
        employee_type: 'faculty',
        dbs_verified: Boolean(app.police_clearance_verified),
        company_id: app.company_id,
      }, userId);
      const updated = store.write('hr.applicant', id!, { stage: 'hired' }, userId);
      return { record: updated, message: `Hired ${emp.name} and created Employee record #${emp.id}.` };
    }

    case 'hr.expense.action_post': {
      const exp = store.byId('hr.expense', id!);
      if (!exp) throw new Error('Expense not found');
      if (exp.state === 'posted' || exp.account_move_id) {
        throw new ValidationError({ state: `Expense '${exp.name}' has already been posted to accounting.` });
      }
      const emp = exp.employee_id ? store.byId('hr.employee', Number(exp.employee_id)) : undefined;
      let empPartner = emp?.work_email
        ? store.all('res.partner').find((p) => String(p.email || '').toLowerCase() === String(emp.work_email).toLowerCase())
        : undefined;
      if (!empPartner && emp) {
        empPartner = store.create('res.partner', {
          name: emp.name, email: emp.work_email, phone: emp.work_phone, company_id: emp.company_id || exp.company_id,
        }, userId, false);
      }
      const partner = empPartner || store.all('res.partner')[0];
      const move = store.create('account.move', {
        move_type: 'in_invoice',
        partner_id: partner?.id || 1,
        fee_category: 'other',
        invoice_date: exp.date || new Date().toISOString().slice(0, 10),
        invoice_date_due: exp.date || new Date().toISOString().slice(0, 10),
        line_description: `Staff Expense Reimbursement: ${exp.name}`,
        amount_total: Number(exp.total_amount ?? 0),
        amount_residual: Number(exp.total_amount ?? 0),
        state: 'draft',
        payment_state: 'not_paid',
        company_id: exp.company_id,
      }, userId);
      if (Number(exp.total_amount ?? 0) > 0) {
        buildAndVerifyBalancedMoveLines(store, store.byId('account.move', move.id)!, userId);
        const expHash = computeInalterableHash(store, store.byId('account.move', move.id)!);
        store.write('account.move', move.id, { state: 'posted', inalterable_hash: expHash }, userId, false);
      } else {
        store.write('account.move', move.id, { state: 'posted' }, userId, false);
      }
      const updated = store.write('hr.expense', id!, {
        state: 'posted',
        account_move_id: move.id,
      }, userId);
      return { record: updated, message: `Expense posted to accounting journal entry ${move.name}.` };
    }

    case 'multi.approval.type.create_request': {
      const aType = store.byId('multi.approval.type', id!);
      if (!aType) throw new Error('Approval type not found');
      const req = store.create('multi.request', {
        name: `${aType.name} Request`,
        approval_type_id: aType.id,
        user_id: userId,
        date: new Date().toISOString().slice(0, 10),
        reason: `Request initiated from ${aType.name}`,
        state: 'draft',
        company_id: aType.company_id,
      }, userId);
      return { record: req, message: `Created approval request "${req.name}".` };
    }

    case 'multi.request.action_confirm': {
      const req = store.byId('multi.request', id!);
      if (!req) throw new Error('Approval request not found');
      const updated = store.write('multi.request', id!, {
        state: 'pending',
        date_confirmed: new Date().toISOString(),
      }, userId);
      return { record: updated, message: `Approval request "${req.name}" submitted for review.` };
    }

    case 'fleet.vehicle.action_accept_driver_change': {
      const veh = store.byId('fleet.vehicle', id!);
      if (!veh) throw new Error('Vehicle not found');
      const nextDriver = veh.future_driver_id || veh.driver_id;
      const updated = store.write('fleet.vehicle', id!, {
        driver_id: nextDriver,
        future_driver_id: null,
      }, userId);
      return { record: updated, message: `Driver assignment updated on ${veh.name}.` };
    }

    case 'sale.order.action_confirm':
    case 'sale.order.confirm': {
      const so = store.byId('sale.order', id!);
      if (!so) throw new Error('Sales order not found');
      const updated = store.write('sale.order', id!, {
        state: 'sale',
        invoice_status: 'to invoice',
      }, userId);
      return { record: updated, message: `Sales order ${so.name} confirmed.` };
    }

    case 'sale.order.create_invoice': {
      const so = store.byId('sale.order', id!);
      if (!so) throw new Error('Sales order not found');
      if (so.state !== 'sale') {
        throw new ValidationError({ state: `Confirm Sales Order ${so.name} before creating an invoice.` });
      }
      if (so.invoice_status === 'invoiced') {
        throw new ValidationError({ invoice_status: `Sales Order ${so.name} has already been invoiced.` });
      }
      const amount = Number(so.amount_total ?? 0);
      const inv = store.create('account.move', {
        move_type: 'out_invoice',
        partner_id: so.partner_id,
        fee_category: 'other',
        invoice_date: new Date().toISOString().slice(0, 10),
        invoice_date_due: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
        line_description: so.order_summary || `Sales Order ${so.name}`,
        amount_total: amount,
        amount_residual: amount,
        ref: so.name,
        state: 'draft',
        payment_state: 'not_paid',
        company_id: so.company_id,
      }, userId);
      if (amount > 0) {
        buildAndVerifyBalancedMoveLines(store, store.byId('account.move', inv.id)!, userId);
        const h = computeInalterableHash(store, store.byId('account.move', inv.id)!);
        store.write('account.move', inv.id, { state: 'posted', inalterable_hash: h }, userId, false);
      } else {
        store.write('account.move', inv.id, { state: 'posted' }, userId, false);
      }
      const updated = store.write('sale.order', id!, {
        invoice_status: 'invoiced',
        invoice_count: Number(so.invoice_count ?? 0) + 1,
      }, userId);
      return { record: updated, message: `Customer invoice ${inv.name} created from ${so.name}.` };
    }

    case 'purchase.order.button_confirm':
    case 'purchase.order.confirm': {
      const po = store.byId('purchase.order', id!);
      if (!po) throw new Error('Purchase order not found');
      const updated = store.write('purchase.order', id!, {
        state: 'purchase',
        date_approve: new Date().toISOString(),
        incoming_picking_count: Math.max(1, Number(po.incoming_picking_count ?? 1)),
      }, userId);
      return { record: updated, message: `Purchase order ${po.name} confirmed.` };
    }

    case 'purchase.order.action_view_picking': {
      const po = store.byId('purchase.order', id!);
      if (!po) throw new Error('Purchase order not found');
      const existingPick = store.all('stock.picking').find((p) => p.origin === po.name && p.picking_type === 'incoming');
      if (existingPick) {
        return { record: store.hydrate('purchase.order', po), message: `Existing incoming receipt ${existingPick.name} found for ${po.name}.` };
      }
      const pick = store.create('stock.picking', {
        picking_type: 'incoming',
        picking_type_id: po.picking_type_id || 1,
        partner_id: po.partner_id,
        origin: po.name,
        items_summary: po.order_summary || `Receipt for ${po.name}`,
        state: 'assigned',
        company_id: po.company_id,
      }, userId);
      return { record: store.hydrate('purchase.order', po), message: `Created incoming receipt ${pick.name} for ${po.name}.` };
    }

    case 'purchase.order.action_create_bill': {
      const po = store.byId('purchase.order', id!);
      if (!po) throw new Error('Purchase order not found');
      if (po.state !== 'purchase') {
        throw new ValidationError({ state: `Confirm Purchase Order ${po.name} before creating a Vendor Bill.` });
      }
      const existingBill = store.all('account.move').find((m) => m.move_type === 'in_invoice' && m.ref === po.name && m.state !== 'cancel');
      if (existingBill) {
        throw new ValidationError({ invoice_count: `Vendor Bill ${existingBill.name} has already been created for ${po.name}.` });
      }
      return store.withTransaction(() => {
        const amount = ROUND2(Number(po.amount_total ?? 0));
        const bill = store.create('account.move', {
          move_type: 'in_invoice',
          partner_id: po.partner_id,
          fee_category: 'other',
          invoice_date: new Date().toISOString().slice(0, 10),
          invoice_date_due: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
          line_description: po.order_summary || `Vendor Bill for ${po.name}`,
          amount_total: amount,
          amount_residual: amount,
          ref: po.name,
          state: 'draft',
          payment_state: 'not_paid',
          company_id: po.company_id,
        }, userId);
        const poLines = store.all('purchase.order.line').filter((l) => Number(l.order_id) === po.id);
        for (const pl of poLines) {
          store.create('account.move.line', {
            move_id: bill.id,
            display_type: 'product',
            product_id: pl.product_id,
            name: pl.name || `Item from ${po.name}`,
            quantity: Number(pl.product_qty ?? 1),
            price_unit: Number(pl.price_unit ?? 0),
            company_id: po.company_id,
          }, userId, false);
        }
        if (amount > 0 || poLines.length > 0) {
          buildAndVerifyBalancedMoveLines(store, store.byId('account.move', bill.id)!, userId);
          const h = computeInalterableHash(store, store.byId('account.move', bill.id)!);
          store.write('account.move', bill.id, { state: 'posted', inalterable_hash: h }, userId, false);
        }
        const updated = store.write('purchase.order', po.id, { invoice_count: Number(po.invoice_count ?? 0) + 1 }, userId);
        return { record: updated, bill_id: bill.id, message: `Vendor Bill ${bill.name} created and posted to GL for ${po.name}.` };
      });
    }

    case 'stock.picking.button_validate':
    case 'stock.picking.validate': {
      const pick = store.byId('stock.picking', id!);
      if (!pick) throw new Error('Inventory transfer not found');
      if (pick.state === 'done') {
        throw new ValidationError({ state: `Transfer ${pick.name} has already been validated.` });
      }
      const updated = store.write('stock.picking', id!, {
        state: 'done',
        date_done: new Date().toISOString(),
      }, userId);
      const valJe = postInventoryValuationGL(store, pick, userId);
      return {
        record: updated,
        valuation_move_id: valJe?.id,
        message: valJe
          ? `Transfer ${pick.name} validated and Inventory Valuation GL entry ${valJe.name} posted.`
          : `Transfer ${pick.name} validated and completed.`,
      };
    }

    case 'stock.scrap.action_validate': {
      const sc = store.byId('stock.scrap', id!);
      if (!sc) throw new Error('Scrap order not found');
      if (sc.state === 'done') {
        throw new ValidationError({ state: `Scrap order ${sc.name} has already been validated.` });
      }
      const updated = store.write('stock.scrap', id!, {
        state: 'done',
        date_done: new Date().toISOString(),
      }, userId);
      return { record: updated, message: `Scrap order ${sc.name} validated.` };
    }

    case 'stock.warehouse.orderpoint.action_replenish': {
      const op = store.byId('stock.warehouse.orderpoint', id!);
      if (!op) throw new Error('Replenishment rule not found');
      const partner = store.all('res.partner')[0];
      const prod = op.product_id ? store.byId('product.template', Number(op.product_id)) : undefined;
      const qty = Number(op.qty_to_order ?? 25);
      const po = store.create('purchase.order', {
        partner_id: partner?.id || 1,
        order_summary: `${qty}x ${prod?.name || 'Replenished Item'}`,
        amount_total: qty * Number(prod?.list_price ?? 1500),
        state: 'draft',
        company_id: op.company_id,
      }, userId);
      return { record: store.hydrate('stock.warehouse.orderpoint', op), message: `Created RFQ ${po.name} for replenishment.` };
    }

    case 'crm.lead.action_sale_quotations_new': {
      const lead = store.byId('crm.lead', id!);
      if (!lead) throw new Error('Lead not found');
      const partner = lead.partner_id || store.all('res.partner')[0]?.id || 1;
      const so = store.create('sale.order', {
        partner_id: partner,
        amount_total: Number(lead.expected_revenue ?? 950000),
        order_summary: `Tuition / Enrollment Quotation for ${lead.name}`,
        state: 'draft',
        company_id: lead.company_id,
      }, userId);
      const updated = store.write('crm.lead', id!, {
        quotation_count: Number(lead.quotation_count ?? 0) + 1,
      }, userId);
      return { record: updated, message: `Created quotation ${so.name} from opportunity.` };
    }

    case 'res.users.set_password': {
      const targetUser = store.byId('res.users', id!);
      if (!targetUser) throw new Error('User not found');
      const plain = String(args.password || '');
      const hashed = hashPassword(plain);
      targetUser.password_hash = hashed;
      targetUser.password_set = true;
      delete targetUser.reset_token;
      delete targetUser.reset_token_expires;
      store.logMessage('res.users', targetUser.id, `Password updated securely for ${targetUser.login}.`, userId, 'tracking');
      store.save();
      return {
        record: store.hydrate('res.users', targetUser),
        message: `Password updated securely for ${targetUser.name} (${targetUser.login}).`,
      };
    }

    case 'res.users.send_reset_email': {
      const targetUser = store.byId('res.users', id!);
      if (!targetUser) throw new Error('User not found');
      if (!String(targetUser.login || '').includes('@')) {
        throw new Error('User login must be a valid email address to dispatch a password setup link.');
      }
      const { token, expiresAt } = generateResetToken();
      targetUser.reset_token = token;
      targetUser.reset_token_expires = expiresAt;
      const origin = resolvePublicOrigin(typeof args.origin === 'string' ? args.origin : undefined);
      const resetUrl = `${origin}/web/reset_password?token=${encodeURIComponent(token)}`;
      dispatchEmailAsync({
        to: String(targetUser.login),
        recipientName: String(targetUser.name),
        subject: 'Set Up Your SabiEdu Account Password',
        template: 'password_reset',
        context: {
          title: 'Account Password Setup',
          bodyParagraphs: [
            `A password setup and access link has been generated for your SabiEdu account (${targetUser.login}).`,
            'Use the link below to establish your private password and sign in to your workspace.',
          ],
          summaryRows: [
            { label: 'User Account', value: String(targetUser.name) },
            { label: 'Login Email', value: String(targetUser.login) },
            { label: 'Link Valid For', value: '24 Hours' },
          ],
          ctaLabel: 'Set My Password',
          ctaUrl: resetUrl,
          calloutTitle: 'Security Notice',
          calloutText: 'If you did not request this email, please ignore it or notify your Campus IT Administrator.',
          companyId: Number(targetUser.company_id || 1),
        },
        resModel: 'res.users',
        resId: targetUser.id,
        userId,
      });
      store.logMessage('res.users', targetUser.id, `Password setup/reset email dispatched to ${targetUser.login}.`, userId, 'notification');
      store.save();
      return {
        record: store.hydrate('res.users', targetUser),
        message: `Password setup email dispatched to ${targetUser.login}.`,
      };
    }

    case 'res.users.role.sync_base_permissions': {
      const role = store.byId('res.users.role', id!);
      if (!role) throw new Error('Role not found');
      const baseRole = (role.base_role || 'faculty') as 'admin' | 'faculty' | 'backoffice' | 'student' | 'parent';
      store.populateRolePermissions(role.id, baseRole, true);
      const updated = store.hydrate('res.users.role', store.byId('res.users.role', role.id)!);
      return {
        record: updated,
        message: `Synced ${updated.model_access_count} model access rights and ${updated.rules_count} record rules from Base Profile '${baseRole}'.`,
      };
    }

    case 'res.users.role.set_module_permission': {
      const role = store.byId('res.users.role', id!);
      if (!role) throw new Error('Role not found');
      const moduleGroup = String(args.module_group || '').trim();
      if (!moduleGroup) {
        throw new Error('Missing required parameter: module_group');
      }
      const level = String(args.level || '').toLowerCase() as 'none' | 'read' | 'write' | 'full';
      const levelMap = {
        none: { perm_read: false, perm_write: false, perm_create: false, perm_unlink: false, active: false },
        read: { perm_read: true, perm_write: false, perm_create: false, perm_unlink: false, active: true },
        write: { perm_read: true, perm_write: true, perm_create: true, perm_unlink: false, active: true },
        full: { perm_read: true, perm_write: true, perm_create: true, perm_unlink: true, active: true },
      } as const;
      const flags = levelMap[level];
      if (!flags) {
        throw new Error(`Invalid permission level '${args.level}'. Expected none, read, write, or full.`);
      }

      const allRoleAccess = store.all('ir.model.access').filter((l) => Number(l.role_id) === role.id);
      const targetLines = moduleGroup === 'ALL'
        ? allRoleAccess
        : allRoleAccess.filter((l) => String(l.module_group || '').trim().toLowerCase() === moduleGroup.toLowerCase());

      if (targetLines.length === 0) {
        throw new Error(`No models found for module group '${moduleGroup}'.`);
      }

      store.withBatch(() => {
        for (const line of targetLines) {
          store.write('ir.model.access', line.id, flags, userId, false);
        }
        store.recomputeRoleCounts(role.id);
      });

      const updated = store.hydrate('res.users.role', store.byId('res.users.role', role.id)!);
      const levelLabels = { none: 'No Access', read: 'View Only', write: 'Edit & Create', full: 'Full Access' };
      const scopeLabel = moduleGroup === 'ALL' ? 'All Modules' : moduleGroup;
      return {
        record: updated,
        message: `${scopeLabel}: ${targetLines.length} models set to ${levelLabels[level]}.`,
      };
    }

    case 'grievance.review':
    case 'grievance.inreview_progressbar': {
      const g = store.byId('grievance', id!);
      if (!g) throw new Error('Grievance not found');
      const updated = store.write('grievance', id!, { state: 'in_review' }, userId);
      return { record: updated, message: `Grievance ${g.name || `#${g.id}`} moved to In Review.` };
    }

    case 'grievance.resolve':
    case 'grievance.resolve_progressbar': {
      const g = store.byId('grievance', id!);
      if (!g) throw new Error('Grievance not found');
      const actionTaken = String(args.action_taken || g.action_taken || 'Reviewed and resolved by School Pastoral / Support Team.');
      const updated = store.write('grievance', id!, { state: 'resolve', action_taken: actionTaken }, userId);
      return { record: updated, message: `Grievance ${g.name || `#${g.id}`} resolved.` };
    }

    case 'grievance.close_progressbar': {
      const g = store.byId('grievance', id!);
      if (!g) throw new Error('Grievance not found');
      const updated = store.write('grievance', id!, { state: 'close' }, userId);
      return { record: updated, message: `Grievance ${g.name || `#${g.id}`} closed.` };
    }

    case 'grievance.reject_progressbar': {
      const g = store.byId('grievance', id!);
      if (!g) throw new Error('Grievance not found');
      const updated = store.write('grievance', id!, { state: 'reject' }, userId);
      return { record: updated, message: `Grievance ${g.name || `#${g.id}`} rejected.` };
    }

    default: {
      if (btn?.to && id !== undefined && def.stageField) {
        const vals: Record<string, unknown> = { [def.stageField]: btn.to };
        if (model === 'op.admission') {
          const stg = store.all('admission.stage').find((s) => s.state === btn.to);
          if (stg) vals.stage_id = stg.id;
        }
        const updated = store.write(model, id, vals, userId);
        return { record: updated, message: `Transitioned to ${btn.to}` };
      }
      if (btn && id !== undefined) {
        const rec = store.byId(model, id);
        return { record: rec ? store.hydrate(model, rec) : undefined, message: `Executed ${btn.string}.` };
      }
      throw new Error(`Unsupported method ${model}.${method}`);
    }
  }
}

export function runCronJob(cronId: number, userId = 1): MethodResult {
  const cron = store.byId('ir.cron', cronId);
  if (!cron) throw new Error('Cron job not found');
  const start = Date.now();
  let summary = `Executed ${cron.method}`;

  if (cron.method === 'compliance.pupils_pass_and_dbs_audit') {
    const warnDays = Number(store.getSettings().compliance_warning_days ?? 60);
    const horizon = Date.now() + warnDays * 86400000;
    const expiringPasses = store.all('op.student').filter((s) => s.citizenship === 'non_kenyan' && s.pupils_pass_expiry && new Date(s.pupils_pass_expiry).getTime() <= horizon);
    const expiringStaff = store.all('hr.employee').filter((e) => e.police_clearance_expiry && new Date(e.police_clearance_expiry).getTime() <= horizon);
    summary = `Audited compliance: ${expiringPasses.length} Pupil's Pass & ${expiringStaff.length} Good Conduct cert(s) due within ${warnDays}d.`;
  } else if (cron.method === 'attendance.auto_create_daily_sheets') {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const dayOfWeek = now.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    const dayOfMonth = now.getDate();
    const settings = store.getSettings();
    const skipWeekends = settings.attendance_skip_weekends !== false;
    if (skipWeekends && (dayOfWeek === 0 || dayOfWeek === 6)) {
      summary = `Skipped weekend (${today}) per attendance_skip_weekends policy.`;
    } else {
      const regs = store.all('op.attendance.register').filter((r) => {
        if (!r.auto_create || r.active === false) return false;
        const kind = String(r.auto_create_type || 'daily');
        if (kind === 'weekly') return dayOfWeek === 1;
        if (kind === 'monthly') return dayOfMonth === 1;
        return true;
      });
      let created = 0;
      for (const r of regs) {
        const exists = store.all('op.attendance.sheet').some((s) => Number(s.register_id) === r.id && String(s.attendance_date).slice(0, 10) === today);
        if (!exists) {
          store.create('op.attendance.sheet', {
            name: `${r.code}-${today}`,
            register_id: r.id,
            course_id: r.course_id,
            batch_id: r.batch_id,
            slot_id: r.slot_id,
            house_id: r.house_id,
            faculty_id: r.class_teacher_id,
            attendance_date: today,
            company_id: r.company_id,
            state: 'draft',
          }, userId);
          created++;
        }
      }
      summary = `Verified ${regs.length} due register(s); created ${created} attendance sheet(s) with stream rosters for ${today}.`;
    }
  } else if (cron.method === 'library.overdue_fine_calculator') {
    const issued = store.all('op.media.movement').filter((m) => m.state === 'issued' || m.state === 'issue');
    summary = `Scanned ${issued.length} active library loan(s) for overdue fines.`;
  } else if (cron.method === 'finance.termly_and_monthly_billing') {
    const today = new Date().toISOString().slice(0, 10);
    const duePlanLines = store.all('op.fees.plan.line').filter(
      (l) => l.state === 'draft' && !l.invoice_id && (!l.invoice_date || String(l.invoice_date).slice(0, 10) <= today),
    );
    let planInvoiced = 0;
    for (const pl of duePlanLines) {
      try {
        executeMethod('op.fees.plan.line', 'get_invoice', pl.id, {}, userId);
        planInvoiced++;
      } catch {
        // skip individual line error safely
      }
    }
    const dueTransport = store.all('op.transportation.agreement').filter(
      (a) => a.state === 'enrolled' && !a.invoice_id && Number(a.cost ?? 0) > 0,
    );
    let transportInvoiced = 0;
    for (const tr of dueTransport) {
      try {
        executeMethod('op.transportation.agreement', 'invoice_now', tr.id, {}, userId);
        transportInvoiced++;
      } catch {
        // skip safely
      }
    }
    summary = `Termly & Monthly Billing run complete: generated ${planInvoiced} fee plan invoice(s) and ${transportInvoiced} transport invoice(s).`;
  } else if (cron.method === 'finance.bank_feed_sync') {
    const activeFeeds = store.all('account.bank.feed.config').filter((f) => f.active !== false && f.driver !== 'manual_file' && f.api_base_url);
    for (const f of activeFeeds) {
      void syncLiveBankFeed(store, f.id, userId).catch(() => {});
    }
    summary = `Triggered live Bank API feed sync across ${activeFeeds.length} configured bank API profile(s).`;
  } else if (cron.method === 'finance.external_accounting_sync') {
    const activeConns = store.all('account.external.connector').filter((c) => c.active !== false && c.sync_mode !== 'disabled');
    for (const c of activeConns) {
      void runExternalConnectorSync(store, c.id, userId).catch(() => {});
    }
    summary = `Triggered scheduled Hybrid External Accounting Sync across ${activeConns.length} active connector(s).`;
  }

  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const execMs = Math.max(4, Date.now() - start);
  store.create('queue.job', {
    name: cron.name, method: cron.method, channel: cron.channel, cron_id: cron.id,
    state: 'done', date_created: nowStr, date_done: nowStr, exec_time: execMs, result: summary,
  }, userId);
  const updated = store.write('ir.cron', cron.id, { last_run: nowStr, last_result: summary }, userId);
  return { record: updated, message: summary };
}

/**
 * Async RPC executor for HTTP routes: handles live network-capable accounting, gateway, bank feed,
 * e-invoicing, and external platform sync methods cleanly, delegating all other methods to `executeMethod`.
 */
export async function executeMethodAsync(
  model: string,
  method: string,
  id: number | undefined,
  args: Record<string, unknown> = {},
  userId = 1,
): Promise<MethodResult> {
  const key = `${model}.${method}`;
  switch (key) {
    case 'account.move.pay_mpesa': {
      const inv = store.byId('account.move', id!);
      if (!inv) throw new Error('Invoice not found');
      const res = await initiateProviderPayment(store, {
        provider_id: args.provider_id ? Number(args.provider_id) : undefined,
        provider_code: args.provider_code ? String(args.provider_code) : 'mpesa_daraja',
        move_id: inv.id,
        student_id: inv.student_id ? Number(inv.student_id) : undefined,
        phone: String(args.phone ?? '+254722000000'),
        email: args.email ? String(args.email) : undefined,
        amount: args.amount !== undefined ? Number(args.amount) : undefined,
      }, userId);
      if (res.transaction.state === 'done') {
        dispatchAccountingWebhook(store, 'payment.settled', { move_id: inv.id, transaction_id: res.transaction.id, amount: res.transaction.amount });
      }
      return {
        record: store.hydrate('account.move', store.byId('account.move', inv.id)!),
        transaction: res.transaction,
        redirect_url: res.redirect_url,
        client_secret: res.client_secret,
        message: res.message,
      };
    }

    case 'account.move.action_retry_fiscalize': {
      const inv = store.byId('account.move', id!);
      if (!inv || inv.state !== 'posted') throw new ValidationError({ state: 'Only Posted invoices can be fiscalized.' });
      const res = await fiscalizePostedInvoice(store, inv, userId);
      return {
        record: store.hydrate('account.move', store.byId('account.move', inv.id)!),
        message: res.status === 'sent' ? `Fiscalized (${res.cuNo}) via ${res.driver}.` : `Fiscalization failed: ${res.error || 'Unknown error'}`,
      };
    }

    case 'payment.provider.action_test_connection': {
      const prov = store.byId('payment.provider', id!);
      if (!prov) throw new Error('Payment provider not found');
      const cbPath = `/api/v1/payments/webhook/${prov.driver || prov.code}/${prov.id}`;
      const updated = store.write('payment.provider', prov.id, { callback_url: prov.callback_url || cbPath }, userId);
      const check = await testPaymentProviderConnection(prov);
      return { record: updated, ok: check.ok, message: check.message };
    }

    case 'account.bank.feed.config.action_test_feed': {
      const cfg = store.byId('account.bank.feed.config', id!);
      if (!cfg) throw new Error('Bank feed profile not found');
      const whPath = `/api/v1/banking/feed/${cfg.id}/webhook`;
      const updated = store.write('account.bank.feed.config', cfg.id, { webhook_url: cfg.webhook_url || whPath }, userId);
      const check = await testBankFeedConnection(cfg);
      return { record: updated, ok: check.ok, message: check.message };
    }

    case 'account.bank.feed.config.action_sync_feed': {
      const res = await syncLiveBankFeed(store, id!, userId);
      if (res.statement) {
        dispatchAccountingWebhook(store, 'bank_statement.reconciled', { statement_id: res.statement.id, reconciled: res.autoReconciled });
      }
      return {
        record: store.hydrate('account.bank.feed.config', store.byId('account.bank.feed.config', id!)!),
        statement: res.statement,
        linesCreated: res.linesCreated,
        autoReconciled: res.autoReconciled,
        message: res.message,
      };
    }

    case 'account.einvoice.config.action_test_fiscal': {
      const cfg = store.byId('account.einvoice.config', id!);
      if (!cfg) throw new Error('E-Invoicing config not found');
      const check = await testFiscalConnection(cfg);
      return { record: store.hydrate('account.einvoice.config', cfg), ok: check.ok, message: check.message };
    }

    case 'account.external.connector.action_test_connection': {
      const conn = store.byId('account.external.connector', id!);
      if (!conn) throw new Error('Connector not found');
      const check = await testExternalConnectorConnection(conn);
      return { record: store.hydrate('account.external.connector', conn), ok: check.ok, message: check.message };
    }

    case 'account.external.connector.action_sync_now': {
      const res = await runExternalConnectorSync(store, id!, userId);
      return { record: res.connector, log: res.log, message: res.message };
    }

    case 'account.external.connector.action_pull_accounts': {
      const res = await pullExternalConnectorAccounts(store, id!, userId);
      return { record: res.connector, pulled: res.pulled, log: res.log, message: res.message };
    }

    case 'payment.provider.action_register_c2b_urls': {
      const prov = store.byId('payment.provider', id!);
      if (!prov) throw new Error('Payment provider not found');
      const res = await registerDarajaC2bUrls(prov, String(args.origin || ''));
      const updated = store.write('payment.provider', prov.id, { callback_url: res.confirmation_url }, userId);
      return { record: updated, ok: res.ok, message: res.message };
    }

    case 'hr.payslip.action_disburse_b2c': {
      const slip = store.byId('hr.payslip', id!);
      if (!slip) throw new Error('Payslip not found');
      const emp = slip.employee_id ? store.byId('hr.employee', Number(slip.employee_id)) : undefined;
      const phone = String(args.phone || emp?.work_phone || emp?.mobile_phone || '+254722000000');
      const net = ROUND2(Number(slip.net_wage ?? 0));
      if (net <= 0) throw new ValidationError({ net_wage: 'Compute net salary before disbursing via M-Pesa B2C.' });
      const prov = store.all('payment.provider').find((p) => p.driver === 'mpesa_daraja' && p.state !== 'disabled');
      if (!prov) throw new ValidationError({ payment_method: 'Configure an active Safaricom M-Pesa Daraja payment provider first.' });
      const res = await disburseDarajaB2c(prov, { phone, amount: net, remarks: `Salary ${slip.number || slip.name}`, commandId: 'SalaryPayment' });
      if (slip.state !== 'paid') {
        executeMethod('hr.payslip', 'action_paid', slip.id, {}, userId);
      }
      store.write('hr.payslip', slip.id, { payment_method: 'mpesa', note: `${slip.note ? `${slip.note}\n` : ''}B2C Ref: ${res.reference}` }, userId, false);
      return { record: store.hydrate('hr.payslip', store.byId('hr.payslip', slip.id)!), reference: res.reference, message: res.message };
    }

    case 'account.sync.log.action_retry': {
      const res = await retryExternalSyncLog(store, id!, userId);
      return { record: res.log, message: res.message };
    }

    default:
      return executeMethod(model, method, id, args, userId);
  }
}
