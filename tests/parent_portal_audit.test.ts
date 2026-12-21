import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';

const app = createApp();

const asUser = (uid: number, studentId?: number | 'all') => {
  const headers: Record<string, string> = { 'X-User-Id': String(uid) };
  if (studentId !== undefined) headers['X-Student-Id'] = String(studentId);
  return {
    callKw: (model: string, method: string, body: Record<string, unknown> = {}) =>
      request(app)
        .post(`/api/v1/dataset/call_kw/${model}/${method}`)
        .set(headers)
        .send(body),
    get: (url: string) => request(app).get(url).set(headers),
    post: (url: string, body: Record<string, unknown> = {}) =>
      request(app).post(url).set(headers).send(body),
  };
};

describe('Kenya-Ready Multi-Child Parent Portal Security, Scoping & Finance Audit', () => {
  let parentUserId: number;
  let studentUserId: number;
  let aaravId: number;
  let kabirId: number;
  let ananyaId: number;
  let unrelatedStudentId: number;

  beforeEach(() => {
    seedOshwal();
    const users = store.all('res.users');
    const parUser = users.find((u) => u.role === 'parent')!;
    const stuUser = users.find((u) => u.role === 'student')!;
    parentUserId = parUser.id;
    studentUserId = stuUser.id;

    const students = store.all('op.student');
    aaravId = students.find((s) => s.gr_no === 'OAN/2026/0001')!.id;
    kabirId = students.find((s) => s.gr_no === 'OAN/2026/0005')!.id;
    ananyaId = students.find((s) => s.gr_no === 'OAN/2026/0006')!.id;
    unrelatedStudentId = students.find((s) => s.gr_no === 'OAN/2026/0002')!.id;
  }, 30000);

  it('Suite 1: Enforces strict Parent vs. Student role separation (RBAC lockdown)', async () => {
    const par = asUser(parentUserId, aaravId);
    const stu = asUser(studentUserId);

    // 1. Parent MUST NOT submit quizzes, submit homework, enroll in courses, or complete LMS lessons (HTTP 403)
    const quiz = store.all('op.quiz')[0];
    expect(
      (await par.callKw('op.quiz.result', 'web_save', { vals: { quiz_id: quiz.id, name: 'Parent attempt' } })).status,
    ).toBe(403);
    expect(
      (await par.callKw('op.quiz', 'submit_attempt', { id: quiz.id, answers: {} })).status,
    ).toBe(403);

    const asg = store.all('op.assignment')[0];
    expect(
      (await par.callKw('op.assignment.sub.line', 'web_save', { vals: { assignment_id: asg.id, description: 'Parent doing homework' } })).status,
    ).toBe(403);

    const course = store.all('op.course').find((c) => c.code === 'OAN-Y10-IGCSE')!;
    expect(
      (await par.callKw('op.course.enrollment', 'web_save', { vals: { course_id: course.id } })).status,
    ).toBe(403);
    const enrLine = store.all('op.course.enrollment.line')[0];
    expect(
      (await par.callKw('op.course.enrollment.line', 'write', { id: enrLine.id, vals: { is_completed: true } })).status,
    ).toBe(403);

    // 2. Student MUST NOT initiate fee payments, sign KDPA consent forms, or book parent-teacher meetings (HTTP 403)
    const aaravInv = store.all('account.move').find((m) => Number(m.student_id) === aaravId && m.payment_state !== 'paid')!;
    const prov = store.all('payment.provider')[0];
    expect(
      (await stu.post('/api/v1/payments/initiate', { provider_id: prov.id, move_id: aaravInv.id, amount: 5000, phone: '+254722810400' })).status,
    ).toBe(403);
    expect(
      (await stu.post('/api/v1/integrations/mpesa/stk-push', { move_id: aaravInv.id, amount: 5000, phone: '+254722810400' })).status,
    ).toBe(403);

    const consentReq = store.all('e.sign.request').find((r) => Number(r.student_id) === aaravId)!;
    expect(
      (await stu.callKw('e.sign.request', 'sign_now', { id: consentReq.id })).status,
    ).toBe(403);
    expect(
      (await stu.callKw('calendar.event', 'web_save', { vals: { name: 'Student fake meeting' } })).status,
    ).toBe(403);

    // 3. Parent MUST NOT access or pay an unrelated family's child (HTTP 403)
    expect((await asUser(parentUserId, unrelatedStudentId).get('/api/v1/portal/my')).status).toBe(403);
    expect((await par.callKw('op.student', 'web_read', { id: unrelatedStudentId })).status).toBe(403);
  });

  it('Suite 2: Scopes multi-child family across Twins (same grade) & Cross-Campus sibling + All Children mode', async () => {
    // 1. Default parent /portal/my returns all 3 linked children with twin disambiguation & consolidated family summary
    const defaultRes = await asUser(parentUserId).get('/api/v1/portal/my');
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body.children.length).toBe(3);

    const aaravMeta = defaultRes.body.children.find((c: any) => c.id === aaravId);
    const kabirMeta = defaultRes.body.children.find((c: any) => c.id === kabirId);
    const ananyaMeta = defaultRes.body.children.find((c: any) => c.id === ananyaId);
    expect(aaravMeta.isTwin).toBe(true);
    expect(kabirMeta.isTwin).toBe(true);
    expect(ananyaMeta.isTwin).toBe(false);
    expect(ananyaMeta.isPrimaryTrack).toBe(true);
    expect(defaultRes.body.familySummary.childrenCount).toBe(3);
    expect(defaultRes.body.familySummary.totalDue).toBe(305000 + 290000 + 245000);
    expect(defaultRes.body.familySummary.totalPendingConsents).toBe(2);

    // 2. Switching X-Student-Id strictly scopes invoices, grades, and timetable per child
    const kabirRes = await asUser(parentUserId, kabirId).get('/api/v1/portal/my');
    expect(kabirRes.status).toBe(200);
    expect(kabirRes.body.student.gr_no).toBe('OAN/2026/0005');
    expect(kabirRes.body.invoices.every((i: any) => Number(i.student_id) === kabirId)).toBe(true);
    expect(kabirRes.body.invoices[0].amount_total).toBe(290000);

    const ananyaRes = await asUser(parentUserId, ananyaId).get('/api/v1/portal/my');
    expect(ananyaRes.status).toBe(200);
    expect(ananyaRes.body.student.gr_no).toBe('OAN/2026/0006');
    expect(ananyaRes.body.invoices.every((i: any) => Number(i.student_id) === ananyaId)).toBe(true);
    expect(ananyaRes.body.invoices[0].amount_total).toBe(245000);

    // Cross-campus Primary timetable loads cleanly for Ananya (no company_id exclusion!)
    const ananyaTimetable = await asUser(parentUserId, ananyaId).callKw('op.session', 'search_read', {});
    expect(ananyaTimetable.status).toBe(200);
    expect(ananyaTimetable.body.records.length).toBe(5);
    expect(ananyaTimetable.body.records.every((s: any) => String(s.name).includes('Primary'))).toBe(true);

    // 3. All Children mode returns combined family invoices across all 3 kids
    const allRes = await asUser(parentUserId, 'all').get('/api/v1/portal/my');
    expect(allRes.status).toBe(200);
    expect(allRes.body.allChildrenMode).toBe(true);
    expect(allRes.body.invoices.length).toBe(4); // inv1, inv2 (Aarav) + inv3 (Kabir) + inv4 (Ananya)

    // 4. Privacy isolation: internal staff council event hidden; cross-family admissions hidden
    const events = await asUser(parentUserId, 'all').callKw('calendar.event', 'search_read', {});
    expect(events.status).toBe(200);
    expect((events.body.records as any[]).some((e) => String(e.name).includes('Academic Council'))).toBe(false);
    expect((events.body.records as any[]).length).toBeGreaterThanOrEqual(2);

    const admissions = await asUser(parentUserId, 'all').callKw('op.admission', 'search_read', {});
    expect(admissions.status).toBe(200);
    expect((admissions.body.records as any[]).some((a) => String(a.name).includes('Kian Kotecha'))).toBe(false);
    expect((admissions.body.records as any[]).some((a) => String(a.name).includes('Maya Vora'))).toBe(false);
  });

  it('Suite 3: Reconciles Aarav fee statement, exposes HQ gateways to campus parents, and signs KDPA consent', async () => {
    const parAarav = asUser(parentUserId, aaravId);
    const parKabir = asUser(parentUserId, kabirId);

    // 1. HQ payment gateways (M-Pesa Daraja, KCB Buni, Pesapal) visible to Junior High / Primary parent
    const provRes = await parAarav.get('/api/v1/payments/providers');
    expect(provRes.status).toBe(200);
    expect(provRes.body.providers.length).toBeGreaterThanOrEqual(3);
    expect(provRes.body.providers.some((p: any) => p.driver === 'mpesa_daraja')).toBe(true);
    expect(provRes.body.providers.some((p: any) => p.driver === 'kcb_buni')).toBe(true);

    // 2. Aarav Fees Dashboard & Running Fee Statement HTML reconcile 100% at KES 305,000.00 (no KES 10,000 contradiction!)
    const aaravPortal = await parAarav.get('/api/v1/portal/my');
    const unpaidSum = (aaravPortal.body.invoices as any[]).reduce(
      (s, i) => s + Number(i.payment_state === 'paid' ? 0 : i.amount_residual ?? i.amount_total ?? 0),
      0,
    );
    expect(unpaidSum).toBe(305000);

    const stmtHtml = await parAarav.get(`/report/html/student_fee_statement/${aaravId}?userId=${parentUserId}`);
    expect(stmtHtml.status).toBe(200);
    expect(stmtHtml.text).toContain('305,000');
    expect(stmtHtml.text).not.toContain('320,000');

    // 3. Consolidated Family Fee Statement works for parent (200) and blocks student (403)
    const famStmt = await parAarav.get(`/api/v1/portal/family-fee-statement?userId=${parentUserId}&embedded=1`);
    expect(famStmt.status).toBe(200);
    expect(famStmt.text).toContain('Aarav');
    expect(famStmt.text).toContain('Kabir');
    expect(famStmt.text).toContain('Ananya');
    expect(famStmt.text).toContain('840,000');
    expect((await asUser(studentUserId).get(`/api/v1/portal/family-fee-statement?userId=${studentUserId}`)).status).toBe(403);

    // 4. Parent signs Kabir's pending KDPA consent form & views signed certificate
    const kabirConsent = store.all('e.sign.request').find((r) => Number(r.student_id) === kabirId && r.state === 'sent')!;
    expect(kabirConsent).toBeTruthy();
    const writeRes = await parKabir.callKw('e.sign.request', 'write', {
      id: kabirConsent.id,
      vals: {
        kdpa_cctv_consent: true,
        kdpa_medical_consent: true,
        kdpa_media_consent: true,
        signer_name: 'Rajesh Shah',
        signer_email: 'parent@oshwalacademy.sc.ke',
      },
    });
    expect(writeRes.status).toBe(200);
    const signRes = await parKabir.callKw('e.sign.request', 'sign_now', { id: kabirConsent.id });
    expect(signRes.status).toBe(200);
    expect(signRes.body.record.state).toBe('signed');

    const certRes = await parKabir.get(`/api/v1/portal/consent-certificate/${kabirConsent.id}?userId=${parentUserId}&embedded=1`);
    expect(certRes.status).toBe(200);
    expect(certRes.text).toContain('Rajesh Shah');
    expect(certRes.text).toContain('Kenya Data Protection Act');

    // 4b. Cross-campus regression: signing Ananya's Primary campus consent while in All Children ('all') mode MUST NOT overwrite student_id/company_id
    const ananyaConsent = store.all('e.sign.request').find((r) => Number(r.student_id) === ananyaId && r.state === 'sent')!;
    expect(ananyaConsent).toBeTruthy();
    const parAll = asUser(parentUserId, 'all');
    const ananyaWrite = await parAll.callKw('e.sign.request', 'write', {
      id: ananyaConsent.id,
      vals: {
        kdpa_cctv_consent: true,
        kdpa_medical_consent: true,
        kdpa_media_consent: false,
        signer_name: 'Mr. Rajesh Shah',
        signer_email: 'parent@oshwalacademy.sc.ke',
      },
    });
    expect(ananyaWrite.status).toBe(200);
    expect(Number(ananyaWrite.body.record.student_id)).toBe(ananyaId);
    const ananyaSign = await parAll.callKw('e.sign.request', 'sign_now', { id: ananyaConsent.id });
    expect(ananyaSign.status).toBe(200);
    expect(ananyaSign.body.record.state).toBe('signed');

    // 5. Parent can book a Parent-Teacher Meeting & parent profile update does NOT overwrite Aarav's student email
    const mtgRes = await parAarav.callKw('calendar.event', 'web_save', {
      vals: {
        name: 'Term 1 Mathematics Follow-Up',
        start_date: '2026-12-10 15:00:00',
        location: 'Online (Google Meet / Zoom)',
        student_id: aaravId,
        description: 'Discuss algebra practice schedule',
      },
    });
    expect(mtgRes.status).toBe(201);
    expect(mtgRes.body.record.is_parent_meeting).toBe(true);

    const profRes = await parAarav.post('/api/v1/portal/profile', {
      phone: '+254 722 810 499',
      email: 'rajesh.guardian@oshwalacademy.sc.ke',
    });
    expect(profRes.status).toBe(200);
    expect(store.byId('op.student', aaravId)!.email).toBe('student@oshwalacademy.sc.ke');
  });
});
