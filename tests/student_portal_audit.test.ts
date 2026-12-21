import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';
import { gradeQuestion } from '../shared/quizGrading.js';

const app = createApp();

const asUser = (uid: number) => ({
  callKw: (model: string, method: string, body: Record<string, unknown> = {}) =>
    request(app)
      .post(`/api/v1/dataset/call_kw/${model}/${method}`)
      .set('X-User-Id', String(uid))
      .send(body),
  get: (url: string) => request(app).get(url).set('X-User-Id', String(uid)),
  post: (url: string, body: Record<string, unknown> = {}) =>
    request(app).post(url).set('X-User-Id', String(uid)).send(body),
  patch: (url: string, body: Record<string, unknown> = {}) =>
    request(app).patch(url).set('X-User-Id', String(uid)).send(body),
});

describe('Student & Parent Portal Field-Level Lockdown, Privacy & Live Telemetry Audit', () => {
  let adminId: number;
  let studentUserId: number;
  let ownStudentId: number;
  let otherStudentId: number;

  beforeEach(() => {
    seedOshwal();
    const users = store.all('res.users');
    adminId = users.find((u) => u.role === 'admin')!.id;
    const stuUser = users.find((u) => u.role === 'student')!;
    studentUserId = stuUser.id;
    ownStudentId = Number(stuUser.student_id);
    otherStudentId = store.all('op.student').find((s) => s.id !== ownStudentId)!.id;
  }, 30000);

  it('Suite 1: Blocks field-level tampering on assignments, quiz results, leave, course change, subject reg & grievances', async () => {
    const stu = asUser(studentUserId);
    const admin = asUser(adminId);

    // 1. Assignments: student can submit description in draft, CANNOT edit marks/obtained_mark/note/state or edit after submit
    const asg = store.all('op.assignment')[0];
    const subCreate = await stu.callKw('op.assignment.sub.line', 'web_save', {
      vals: { assignment_id: asg.id, description: 'Initial draft submission' },
    });
    expect(subCreate.status).toBe(201);
    const subId = subCreate.body.record.id;

    // Cannot self-grade, inject teacher note, or self-accept
    expect((await stu.callKw('op.assignment.sub.line', 'write', { id: subId, vals: { marks: 100, obtained_mark: 100 } })).status).toBe(403);
    expect((await stu.callKw('op.assignment.sub.line', 'write', { id: subId, vals: { note: 'Fake A+ feedback' } })).status).toBe(403);
    expect((await stu.callKw('op.assignment.sub.line', 'write', { id: subId, vals: { state: 'accept' } })).status).toBe(403);
    expect((await stu.callKw('op.assignment.sub.line', 'act_accept', { id: subId })).status).toBe(403);

    // Legitimate submit works, then record is LOCKED against further student edits
    const submitOk = await stu.callKw('op.assignment.sub.line', 'act_submit', { id: subId });
    expect(submitOk.status).toBe(200);
    expect((await stu.callKw('op.assignment.sub.line', 'write', { id: subId, vals: { description: 'Post-submit tamper' } })).status).toBe(403);

    // 2. Quiz Results: student CANNOT forge score, received_marks, total_correct, or state='done'
    const qz = store.all('op.quiz')[0];
    expect((await stu.callKw('op.quiz.result', 'web_save', {
      vals: { name: 'FORGED', quiz_id: qz.id, score: 100, received_marks: 100, state: 'done' },
    })).status).toBe(403);

    // 3. Leave Request: student can create draft & submit via action_confirm, CANNOT self-approve or edit after submit
    const leaveType = store.all('student.leave.type')[0];
    expect((await stu.callKw('student.leave.request', 'web_save', {
      vals: { leave_type: leaveType.id, start_date: '2026-12-01 08:00:00', end_date: '2026-12-02 16:00:00', duration: 2, description: 'Medical', state: 'approve' },
    })).status).toBe(403);

    const lvRes = await stu.callKw('student.leave.request', 'web_save', {
      vals: { leave_type: leaveType.id, start_date: '2026-12-01 08:00:00', end_date: '2026-12-02 16:00:00', duration: 2, description: 'Medical appointment' },
    });
    expect(lvRes.status).toBe(201);
    const lvId = lvRes.body.record.id;
    expect((await stu.callKw('student.leave.request', 'action_approve', { id: lvId })).status).toBe(403);
    expect((await stu.callKw('student.leave.request', 'action_validate', { id: lvId })).status).toBe(403);
    expect((await stu.callKw('student.leave.request', 'action_confirm', { id: lvId })).status).toBe(200);
    // Locked once submitted
    expect((await stu.callKw('student.leave.request', 'write', { id: lvId, vals: { description: 'Changed after confirm' } })).status).toBe(403);

    // 4. Grievance: student CANNOT edit action_taken or self-resolve
    const gCat = store.all('grievance.category')[0];
    const grRes = await stu.callKw('grievance', 'web_save', {
      vals: { subject: 'Bus route delay', grievance_category_id: gCat.id, description: 'Arrived 20 mins late' },
    });
    expect(grRes.status).toBe(201);
    const grId = grRes.body.record.id;
    expect((await stu.callKw('grievance', 'write', { id: grId, vals: { action_taken: 'Self-resolved' } })).status).toBe(403);
    expect((await stu.callKw('grievance', 'write', { id: grId, vals: { state: 'resolve' } })).status).toBe(403);
    expect((await stu.callKw('grievance', 'resolve_progressbar', { id: grId })).status).toBe(403);
    expect((await stu.callKw('grievance', 'submitted_progressbar', { id: grId })).status).toBe(200);

    // 5. Course Change Request: student CANNOT self-approve or submit for another student
    const courses = store.all('op.course');
    const targetCourse = courses.find((c) => c.id !== store.byId('op.student', ownStudentId)?.course_id) ?? courses[0];
    expect((await stu.callKw('op.student.course.change.req', 'web_save', {
      vals: { student_id: otherStudentId, to_course_id: targetCourse.id, reason_to_change: 'Spoof' },
    })).status).toBe(403);
    expect((await stu.callKw('op.student.course.change.req', 'web_save', {
      vals: { to_course_id: targetCourse.id, reason_to_change: 'Valid request', state: 'approve' },
    })).status).toBe(403);
    const ccRes = await stu.callKw('op.student.course.change.req', 'web_save', {
      vals: { to_course_id: targetCourse.id, reason_to_change: 'Moving to A-Level track' },
    });
    expect(ccRes.status).toBe(201);
    expect((await stu.callKw('op.student.course.change.req', 'action_approve', { id: ccRes.body.record.id })).status).toBe(403);

    // 6. Subject Registration: student CANNOT set state='approved' or edit igcse_credits_count
    const subReg = store.all('op.subject.registration').find((r) => Number(r.student_id) === ownStudentId);
    if (subReg) {
      await admin.callKw('op.subject.registration', 'write', { id: subReg.id, vals: { state: 'draft' } });
      expect((await stu.callKw('op.subject.registration', 'write', { id: subReg.id, vals: { state: 'approved' } })).status).toBe(403);
      expect((await stu.callKw('op.subject.registration', 'write', { id: subReg.id, vals: { igcse_credits_count: 99 } })).status).toBe(403);
    }
  });

  it('Suite 2: Isolates progression, course change, payment transactions, orders, partners, notices & OMR lines across students', async () => {
    const stu = asUser(studentUserId);
    const otherStu = store.byId('op.student', otherStudentId)!;

    // Seed private records belonging to OTHER student
    const otherProg = store.create('op.student.progression', {
      name: 'PROG-OTHER', student_id: otherStudentId, date: '2026-11-01', percentage: 92, state: 'done',
    });
    const otherTx = store.create('payment.transaction', {
      reference: 'TX-OTHER-999', provider: 'mpesa', phone: '+254799000111', amount: 85000, student_id: otherStudentId, state: 'done',
    });
    const draftNotice = store.create('op.notice', {
      name: 'Confidential Staff Salary Memo', subject: 'Staff Only', state: 'published', target_audience: 'faculty',
    });
    const hiddenDms = store.create('dms.file', {
      name: 'Board Minutes Confidential.pdf', is_public_policy: false,
    });

    // Student MUST NOT see other student's progression, payment transaction, or full partner directory
    const progList = await stu.callKw('op.student.progression', 'search_read', {});
    expect((progList.body.records as any[]).some((r) => r.id === otherProg.id)).toBe(false);
    expect((await stu.callKw('op.student.progression', 'web_read', { id: otherProg.id })).status).toBe(403);

    const txList = await stu.callKw('payment.transaction', 'search_read', {});
    expect((txList.body.records as any[]).some((r) => r.id === otherTx.id)).toBe(false);
    expect((await stu.callKw('payment.transaction', 'web_read', { id: otherTx.id })).status).toBe(403);

    // res.partner strictly scoped to own student + linked parents (never other students/staff)
    const partnerList = await stu.callKw('res.partner', 'search_read', {});
    expect((partnerList.body.records as any[]).some((p) => Number(p.id) === Number(otherStu.partner_id))).toBe(false);

    // Staff-only notices & non-public DMS files hidden
    const noticeList = await stu.callKw('op.notice', 'search_read', {});
    expect((noticeList.body.records as any[]).some((n) => n.id === draftNotice.id)).toBe(false);

    const dmsList = await stu.callKw('dms.file', 'search_read', {});
    expect((dmsList.body.records as any[]).some((d) => d.id === hiddenDms.id)).toBe(false);
  });

  it('Suite 3: Blocks cross-student PDF/HTML report enumeration, unauthorized CSV/XLSX exports, internal notes & staff activities', async () => {
    const stu = asUser(studentUserId);

    // 1. Cross-student report enumeration blocked (403), own student allowed (200)
    const ownReport = await stu.get(`/api/v1/reports/student_fee_statement/${ownStudentId}`);
    expect(ownReport.status).toBe(200);
    const otherReport = await stu.get(`/api/v1/reports/student_fee_statement/${otherStudentId}`);
    expect(otherReport.status).toBe(403);
    const otherHtml = await stu.get(`/report/html/student_id_card/${otherStudentId}`);
    expect(otherHtml.status).toBe(403);

    // 2. Unauthorized CSV/XLSX export blocked for restricted models & cross-student IDs
    const usersExport = await stu.post('/api/v1/export/csv', { model: 'res.users', ids: [adminId] });
    expect(usersExport.status).toBe(403);

    const crossStuExport = await stu.post('/api/v1/export/csv', { model: 'op.student', ids: [otherStudentId] });
    expect(crossStuExport.status).toBe(200);
    // Header only — zero rows for otherStudentId!
    const lines = crossStuExport.text.trim().split(/\r?\n/);
    expect(lines.length).toBe(1);

    // 3. Internal staff notes hidden from student web_read; students blocked from posting notes or creating mail.activity
    store.logMessage('op.student', ownStudentId, 'CONFIDENTIAL_STAFF_NOTE_XYZ', adminId, 'note');
    const ownRead = await stu.callKw('op.student', 'web_read', { id: ownStudentId });
    expect(ownRead.status).toBe(200);
    expect((ownRead.body.messages as any[]).some((m) => String(m.body).includes('CONFIDENTIAL_STAFF_NOTE_XYZ'))).toBe(false);
    expect(ownRead.body.activities).toEqual([]);

    expect((await stu.callKw('mail.message', 'create', {
      vals: { res_model: 'op.student', res_id: ownStudentId, body: 'Trying internal note', message_type: 'note' },
    })).status).toBe(403);
    expect((await stu.callKw('mail.message', 'create', {
      vals: { res_model: 'op.student', res_id: otherStudentId, body: 'Cross-student spam', message_type: 'comment' },
    })).status).toBe(403);
    expect((await stu.callKw('mail.activity', 'create', {
      vals: { res_model: 'op.student', res_id: ownStudentId, summary: 'Fake task' },
    })).status).toBe(403);
  });

  it('Suite 4: Returns 100% live database-computed telemetry on /api/v1/portal/my (zero hardcoded placeholders)', async () => {
    const stu = asUser(studentUserId);
    const res = await stu.get('/api/v1/portal/my');
    expect(res.status).toBe(200);
    expect(res.body.cards.length).toBe(35);
    expect(res.body.overview).toBeTruthy();
    expect(typeof res.body.overview.attendancePct).toBe('number');
    expect(typeof res.body.overview.termProgressPct).toBe('number');
    expect(typeof res.body.overview.subjectsEnrolled).toBe('number');
    expect(Array.isArray(res.body.attendanceTrend)).toBe(true);
    expect(res.body.attendanceTrend.length).toBe(6);

    // Verify attendanceBreakdown equals exact DB counts (no Math.max(24, ...) or leave: 3 inflation!)
    const actualAtt = store.all('op.attendance.line').filter((l) => Number(l.student_id) === ownStudentId);
    expect(res.body.attendanceBreakdown.present).toBe(actualAtt.filter((l) => Boolean(l.present)).length);
    expect(res.body.attendanceBreakdown.absent).toBe(actualAtt.filter((l) => Boolean(l.absent)).length);
    expect(res.body.attendanceBreakdown.leave).toBe(actualAtt.filter((l) => Boolean(l.excused)).length);
    expect(res.body.attendanceBreakdown.late).toBe(actualAtt.filter((l) => Boolean(l.late)).length);

    // Honest attendanceTrend: months with 0 logged entries return hasData: false & pct: null (never fake 100%)
    const unloggedMonths = (res.body.attendanceTrend as any[]).filter((m) => m.hasData === false);
    expect(unloggedMonths.length).toBeGreaterThan(0);
    expect(unloggedMonths.every((m) => m.pct === null)).toBe(true);

    // Accurate cardCounts for quizzes (open_quizzes) and student handbooks (dms_docs)
    expect(res.body.cardCounts.open_quizzes).toBeGreaterThanOrEqual(1);
    expect(res.body.cardCounts.dms_docs).toBeGreaterThanOrEqual(1);
  });

  it('Suite 5: Verifies equation-tolerant quiz grading, multi-select diagnostics, handbook/library readers, and ID Card PDF scoping', async () => {
    // 1. Equation short-answer normalization: `f=ma` and `F = ma` both grade 5/5; wrong answer grades 0/5
    const eqQ = { que_type: 'blank', mark: 5, answer: 'F = ma' };
    expect(gradeQuestion(eqQ, 'f=ma')).toEqual({ correct: true, earned: 5, possible: 5 });
    expect(gradeQuestion(eqQ, 'F=ma')).toEqual({ correct: true, earned: 5, possible: 5 });
    expect(gradeQuestion(eqQ, 'F = ma')).toEqual({ correct: true, earned: 5, possible: 5 });
    expect(gradeQuestion(eqQ, 'kkll')).toEqual({ correct: false, earned: 0, possible: 5 });

    // 2. Multi-select returns matched/expected diagnostics for constructive Answer Review feedback
    const multiQ = { que_type: 'multiple_choice', mark: 10, answer: 'Velocity, Acceleration, Momentum' };
    expect(gradeQuestion(multiQ, ['Velocity'])).toEqual({
      correct: false,
      earned: 0,
      possible: 10,
      matchedCount: 1,
      expectedCount: 3,
      wrongCount: 0,
    });
    expect(gradeQuestion(multiQ, ['Velocity', 'Acceleration', 'Momentum'])).toEqual({
      correct: true,
      earned: 10,
      possible: 10,
      matchedCount: 3,
      expectedCount: 3,
      wrongCount: 0,
    });

    // 3. Seeded Q2 does not leak `(F = ma)` in its prompt
    const qLines = store.all('op.quiz.line');
    expect(qLines.some((l) => String(l.name).includes('(F = ma)'))).toBe(false);

    // 4. Portal public document & library readers enforce authorization (allow public, block private DMS)
    const stu = asUser(studentUserId);
    const publicDoc = store.all('dms.file').find((d) => d.is_public_policy)!;
    const privateDoc = store.create('dms.file', { name: 'Confidential Staff Review.pdf', is_public_policy: false });
    expect((await stu.get(`/api/v1/portal/document/${publicDoc.id}`)).status).toBe(200);
    expect((await stu.get(`/api/v1/portal/document/${privateDoc.id}`)).status).toBe(403);

    const libMat = store.all('op.digital.library.material')[0];
    expect((await stu.get(`/api/v1/portal/library-material/${libMat.id}`)).status).toBe(200);

    // 5. Own Student ID Card PDF/HTML report works (200) and blocks other student (403)
    const ownIdCard = await stu.get(`/report/pdf/student_id_card/${ownStudentId}?userId=${studentUserId}`);
    expect(ownIdCard.status).toBe(200);
    const otherIdCard = await stu.get(`/report/pdf/student_id_card/${otherStudentId}?userId=${studentUserId}`);
    expect(otherIdCard.status).toBe(403);
  });
});
