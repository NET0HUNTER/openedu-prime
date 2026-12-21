import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';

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
  del: (url: string) => request(app).delete(url).set('X-User-Id', String(uid)),
});

describe('LMS Student & Teacher RBAC, Privacy & Anti-Tampering Security Audit', () => {
  let adminId: number;
  let facultyId: number;
  let studentId: number;

  beforeEach(() => {
    seedOshwal();
    const users = store.all('res.users');
    adminId = users.find((u) => u.role === 'admin')!.id;
    facultyId = users.find((u) => u.role === 'faculty')!.id;
    studentId = users.find((u) => u.role === 'student')!.id;
  }, 30000);

  it('Suite 1: Blocks students from creating, editing, deleting LMS/Quiz authoring records, invoking staff methods, or calling AI generators', async () => {
    const stu = asUser(studentId);
    const course = store.all('op.course')[0];
    const mod = store.all('op.course.module')[0];
    const quiz = store.all('op.quiz')[0];

    // Cannot create or edit courses, lessons, quizzes, announcements via call_kw or REST
    expect((await stu.callKw('op.course', 'web_save', { vals: { name: 'Hacked Course', code: 'HACK' } })).status).toBe(403);
    expect((await stu.callKw('op.course', 'write', { id: course.id, vals: { name: 'Tampered' } })).status).toBe(403);
    expect((await stu.callKw('op.course', 'unlink', { id: course.id })).status).toBe(403);
    expect((await stu.patch(`/api/v1/models/op-course/${course.id}`, { name: 'REST Tampered' })).status).toBe(403);
    expect((await stu.del(`/api/v1/models/op-course/${course.id}`)).status).toBe(403);

    expect((await stu.callKw('op.course.module', 'web_save', { vals: { name: 'Injected Lesson', course_id: course.id } })).status).toBe(403);
    expect((await stu.callKw('op.course.module', 'write', { id: mod.id, vals: { name: 'Edited Lesson' } })).status).toBe(403);
    expect((await stu.callKw('op.quiz', 'write', { id: quiz.id, vals: { name: 'Hacked Quiz' } })).status).toBe(403);
    expect((await stu.callKw('op.course.announcement', 'web_save', { vals: { name: 'Fake Notice', course_id: course.id } })).status).toBe(403);

    // Cannot invoke staff workflow methods on courses/lessons/quizzes
    expect((await stu.callKw('op.course.module', 'act_publish', { id: mod.id })).status).toBe(403);
    expect((await stu.callKw('op.course', 'act_publish', { id: course.id })).status).toBe(403);
    expect((await stu.callKw('op.quiz', 'action_confirm', { id: quiz.id })).status).toBe(403);

    // Cannot call AI course/quiz generator endpoints
    expect((await stu.post('/api/v1/ai/generate-course', { topic: 'Hacked Topic' })).status).toBe(403);
    expect((await stu.post('/api/v1/ai/generate-quiz', { topic: 'Hacked Quiz' })).status).toBe(403);

    // Cannot read internal user directory, HR, system settings, or accounting ledger models
    expect((await stu.callKw('res.users', 'search_read', {})).status).toBe(403);
    expect((await stu.callKw('res.config.settings', 'search_read', {})).status).toBe(403);
    expect((await stu.callKw('account.journal', 'search_read', {})).status).toBe(403);
    expect((await stu.callKw('hr.employee', 'search_read', {})).status).toBe(403);
  });

  it('Suite 2: Isolates cross-user enrollments and blocks learner impersonation & cross-user writes', async () => {
    const admin = asUser(adminId);
    const stu = asUser(studentId);
    const course = store.all('op.course').find((c) => store.all('op.course.module').some((m) => Number(m.course_id) === c.id && !m.is_module))!;

    // Admin enrolls themselves in the course
    const adminEnroll = await admin.callKw('op.course', 'enroll_learner', { id: course.id, args: { user_id: adminId } });
    expect(adminEnroll.status).toBe(200);
    const adminEnrId = adminEnroll.body.record?.id;
    expect(adminEnrId).toBeTruthy();

    // Student cannot see Admin's enrollment via search_read, web_read, nested op.course, or REST
    const enrList = await stu.callKw('op.course.enrollment', 'search_read', { all_companies: true });
    expect(enrList.status).toBe(200);
    expect((enrList.body.records as any[]).some((e) => Number(e.user_id) === adminId)).toBe(false);

    const enrRestList = await stu.get('/api/v1/models/op-course-enrollment');
    expect(enrRestList.status).toBe(200);
    expect((enrRestList.body.records as any[]).some((e) => Number(e.user_id) === adminId)).toBe(false);

    const enrWebRead = await stu.callKw('op.course.enrollment', 'web_read', { id: adminEnrId });
    expect(enrWebRead.status).toBe(403);

    const enrRestRead = await stu.get(`/api/v1/models/op-course-enrollment/${adminEnrId}`);
    expect(enrRestRead.status).toBe(403);

    const courseRead = await stu.callKw('op.course', 'web_read', { id: course.id });
    expect(courseRead.status).toBe(200);
    const nestedEnrs: any[] = courseRead.body.record?.enrollment_line ?? [];
    expect(nestedEnrs.some((e) => Number(e.user_id) === adminId)).toBe(false);

    // Student cannot see Admin's enrollment lines
    const lineList = await stu.callKw('op.course.enrollment.line', 'search_read', { all_companies: true });
    expect(lineList.status).toBe(200);
    expect((lineList.body.records as any[]).some((l) => Number(l.enrollment_id) === Number(adminEnrId))).toBe(false);

    // Student cannot modify or complete Admin's enrollment
    expect((await stu.callKw('op.course.enrollment', 'write', { id: adminEnrId, vals: { notes: 'pwned' } })).status).toBe(403);
    expect((await stu.patch(`/api/v1/models/op-course-enrollment/${adminEnrId}`, { notes: 'pwned' })).status).toBe(403);
    expect([400, 403]).toContain((await stu.callKw('op.course.enrollment', 'action_complete', { id: adminEnrId })).status);

    // Student passing another user_id into enroll_learner is silently coerced to own studentId
    const spoofEnroll = await stu.callKw('op.course', 'enroll_learner', { id: course.id, args: { user_id: adminId } });
    expect(spoofEnroll.status).toBe(200);
    const createdEnrId = spoofEnroll.body.record?.id;
    const createdEnr = store.byId('op.course.enrollment', createdEnrId)!;
    expect(Number(createdEnr.user_id)).toBe(studentId);
  });

  it('Suite 3: Strips quiz and course question answer keys for students across search_read, web_read, and REST endpoints', async () => {
    const stu = asUser(studentId);
    const fac = asUser(facultyId);
    const quiz = store.all('op.quiz')[0];
    const qLine = store.all('op.quiz.line').find((l) => Number(l.quiz_id) === quiz.id)!;

    // Seed an inline op.course.answer with is_correct = true to verify stripping
    const mod = store.all('op.course.module')[0];
    const cq = store.create('op.course.question', { name: 'Check Q', module_id: mod.id });
    const ca = store.create('op.course.answer', { name: 'Right Choice', question_id: cq.id, is_correct: true });

    // Student search_read & web_read & REST on op.quiz
    const qSr = await stu.callKw('op.quiz', 'search_read', { all_companies: true });
    expect(qSr.status).toBe(200);
    for (const q of qSr.body.records) {
      for (const l of q.line_ids ?? []) {
        expect(l.answer).toBeUndefined();
        expect(l.correct_answer).toBeUndefined();
      }
    }

    const qWr = await stu.callKw('op.quiz', 'web_read', { id: quiz.id });
    expect(qWr.status).toBe(200);
    for (const l of qWr.body.record.line_ids ?? []) {
      expect(l.answer).toBeUndefined();
      expect(l.correct_answer).toBeUndefined();
    }

    const qRest = await stu.get(`/api/v1/models/op-quiz/${quiz.id}`);
    expect(qRest.status).toBe(200);
    for (const l of qRest.body.record.line_ids ?? []) {
      expect(l.answer).toBeUndefined();
      expect(l.correct_answer).toBeUndefined();
    }

    const qlRest = await stu.get(`/api/v1/models/op-quiz-line/${qLine.id}`);
    expect(qlRest.status).toBe(200);
    expect(qlRest.body.record.answer).toBeUndefined();
    expect(qlRest.body.record.correct_answer).toBeUndefined();

    // op.course.answer is_correct stripped for student
    const caRest = await stu.get(`/api/v1/models/op-course-answer/${ca.id}`);
    expect(caRest.status).toBe(200);
    expect(caRest.body.record.is_correct).toBeUndefined();

    // Faculty STILL gets full answer keys for authoring/grading
    const facQl = await fac.callKw('op.quiz.line', 'web_read', { id: qLine.id });
    expect(facQl.status).toBe(200);
    expect(facQl.body.record.answer || facQl.body.record.correct_answer).toBeTruthy();
  });

  it('Suite 4: Blocks progress forgery, 0-lesson certification, quiz bypass, and draft course/lesson leaks', async () => {
    const stu = asUser(studentId);
    const fac = asUser(facultyId);

    // Create a draft course and an unpublished lesson on a published course
    const draftCourseRes = await fac.callKw('op.course', 'web_save', {
      vals: { name: 'Secret Draft Course', code: 'DRAFT-99', state: 'draft', is_lms_published: false },
    });
    expect(draftCourseRes.status).toBe(201);
    const draftCourseId = draftCourseRes.body.record.id;

    // Student cannot see draft course or enroll in it
    const stuCourses = await stu.callKw('op.course', 'search_read', { all_companies: true });
    expect((stuCourses.body.records as any[]).some((c) => c.id === draftCourseId)).toBe(false);
    expect([400, 403]).toContain((await stu.callKw('op.course', 'enroll_learner', { id: draftCourseId })).status);

    // Create a published 0-lesson course -> student can enroll, but CANNOT certify!
    const emptyCourseRes = await fac.callKw('op.course', 'web_save', {
      vals: { name: 'Empty Published Course', code: 'EMPTY-01', state: 'open', is_lms_published: true },
    });
    expect(emptyCourseRes.status).toBe(201);
    const emptyCourseId = emptyCourseRes.body.record.id;
    const emptyEnrRes = await stu.callKw('op.course', 'enroll_learner', { id: emptyCourseId });
    expect(emptyEnrRes.status).toBe(200);
    const emptyEnrId = emptyEnrRes.body.record?.id;
    expect(store.byId('op.course.enrollment', emptyEnrId)!.progress).toBe(0);

    const badCert = await stu.callKw('op.course.enrollment', 'action_complete', { id: emptyEnrId });
    expect(badCert.status).toBe(400);
    expect(store.byId('op.course.enrollment', emptyEnrId)!.state).not.toBe('done');

    // Cannot forge progress=100 or state='done' directly via call_kw or REST
    expect((await stu.callKw('op.course.enrollment', 'write', { id: emptyEnrId, vals: { progress: 100, state: 'done' } })).status).toBe(403);
    expect((await stu.patch(`/api/v1/models/op-course-enrollment/${emptyEnrId}`, { progress: 100, state: 'done' })).status).toBe(403);
    expect((await stu.callKw('op.course.enrollment', 'action_reset', { id: emptyEnrId })).status).toBe(403);

    // Course with published video + unpublished draft lesson + quiz lesson
    const quiz = store.all('op.quiz')[0];
    const courseRes = await fac.callKw('op.course', 'web_save', {
      vals: { name: 'Guardrail Physics', code: 'PHY-101', state: 'open', is_lms_published: true },
    });
    expect(courseRes.status).toBe(201);
    const cid = courseRes.body.record.id;
    await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Lesson 1 Video', course_id: cid, module_category: 'video', is_published: true, sequence: 10, completion_time: 1 },
    });
    const hiddenModRes = await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Unpublished Draft Lesson', course_id: cid, module_category: 'article', is_published: false, sequence: 20, completion_time: 0.5 },
    });
    const quizModRes = await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Lesson 2 Graded Quiz', course_id: cid, module_category: 'quiz', quiz_id: quiz.id, is_published: true, sequence: 30, completion_time: 0.5 },
    });

    // Student cannot see unpublished lesson
    const stuMods = await stu.callKw('op.course.module', 'search_read', { domain: { course_id: cid } });
    expect((stuMods.body.records as any[]).some((m) => m.id === hiddenModRes.body.record.id)).toBe(false);

    // Enroll student
    const enrRes = await stu.callKw('op.course', 'enroll_learner', { id: cid });
    const enrId = enrRes.body.record?.id;
    const lines = store.all('op.course.enrollment.line').filter((l) => Number(l.enrollment_id) === Number(enrId));
    expect(lines.length).toBe(2); // only published lessons

    // Student CANNOT directly mark the quiz enrollment line complete without passing the quiz
    const quizLine = lines.find((l) => Number(l.module_id) === quizModRes.body.record.id)!;
    const bypassRes = await stu.callKw('op.course.enrollment.line', 'write', {
      id: quizLine.id,
      vals: { is_completed: true },
    });
    expect(bypassRes.status).toBe(403);
    expect(store.byId('op.course.enrollment.line', quizLine.id)!.is_completed).toBe(false);

    // Student CANNOT complete the course at 0% or 50%
    expect((await stu.callKw('op.course.enrollment', 'action_complete', { id: enrId })).status).toBe(400);
  });

  it('Suite 5: Full legitimate Student flow — lesson progress, multi-select quiz auto-completion, certification, Q&A & /my Portal counts', async () => {
    const stu = asUser(studentId);
    const fac = asUser(facultyId);
    const quizCat = store.all('op.quiz.category')[0];

    // Faculty creates a quiz with single_choice + multiple_choice questions
    const qzRes = await fac.callKw('op.quiz', 'web_save', {
      vals: { name: 'Audit Multi-Select Quiz', categ_id: quizCat.id, state: 'open', total_marks: 10 },
    });
    expect(qzRes.status).toBe(201);
    const qzId = qzRes.body.record.id;
    const q1 = await fac.callKw('op.quiz.line', 'web_save', {
      vals: {
        quiz_id: qzId,
        name: 'What is 2 + 2?',
        que_type: 'optional',
        options: '3\n4\n5',
        answer: '4',
        mark: 5,
      },
    });
    expect(q1.status).toBe(201);
    const q2 = await fac.callKw('op.quiz.line', 'web_save', {
      vals: {
        quiz_id: qzId,
        name: 'Select all prime numbers',
        que_type: 'multiple_choice',
        options: '2\n3\n4\n9',
        answer: '2, 3',
        mark: 5,
      },
    });
    expect(q2.status).toBe(201);

    // Faculty creates a published course with 1 article + 1 quiz lesson
    const cRes = await fac.callKw('op.course', 'web_save', {
      vals: { name: 'Complete Learning Journey', code: 'CLJ-2026', state: 'open', is_lms_published: true },
    });
    expect(cRes.status).toBe(201);
    const cid = cRes.body.record.id;
    const artRes = await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Reading Guide', course_id: cid, module_category: 'article', is_published: true, sequence: 10, completion_time: 0.5 },
    });
    const qModRes = await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Final Assessment', course_id: cid, module_category: 'quiz', quiz_id: qzId, is_published: true, sequence: 20, completion_time: 0.5 },
    });

    // Student enrolls & marks the reading lesson done (50% progress)
    const enrRes = await stu.callKw('op.course', 'enroll_learner', { id: cid });
    expect(enrRes.status).toBe(200);
    const enrId = enrRes.body.record?.id;
    const artLine = store.all('op.course.enrollment.line').find(
      (l) => Number(l.enrollment_id) === Number(enrId) && Number(l.module_id) === artRes.body.record.id,
    )!;
    const markArt = await stu.callKw('op.course.enrollment.line', 'write', { id: artLine.id, vals: { is_completed: true } });
    expect(markArt.status).toBe(200);
    expect(store.byId('op.course.enrollment', enrId)!.progress).toBe(50);

    // Student submits quiz with multi-select array answer -> passes -> auto-completes quiz lesson -> 100%!
    const subRes = await stu.callKw('op.quiz', 'submit_attempt', {
      id: qzId,
      args: {
        answers: {
          [q1.body.record.id]: '4',
          [q2.body.record.id]: ['2', '3'],
        },
      },
    });
    expect(subRes.status).toBe(200);
    expect(subRes.body.data.passed).toBe(true);
    expect(subRes.body.data.pct).toBe(100);

    const quizLineAfter = store.all('op.course.enrollment.line').find(
      (l) => Number(l.enrollment_id) === Number(enrId) && Number(l.module_id) === qModRes.body.record.id,
    )!;
    expect(quizLineAfter.is_completed).toBe(true);
    expect(store.byId('op.course.enrollment', enrId)!.progress).toBe(100);

    // Student now certifies the course
    const certRes = await stu.callKw('op.course.enrollment', 'action_complete', { id: enrId });
    expect(certRes.status).toBe(200);
    expect(certRes.body.record.state).toBe('done');
    expect(certRes.body.record.completion_date).toBeTruthy();

    // Student posts in Course Discussion & Q&A
    const msgRes = await stu.callKw('mail.message', 'web_save', {
      vals: { model: 'op.course', res_id: cid, body: 'Great explanation on prime numbers!', message_type: 'comment', author_name: 'Aarav R. Shah' },
    });
    expect(msgRes.status).toBe(201);

    // Portal /api/v1/portal/my reflects completed LMS certificate & published courses count
    const portalRes = await stu.get('/api/v1/portal/my');
    expect(portalRes.status).toBe(200);
    expect(portalRes.body.cardCounts.certificate).toBeGreaterThanOrEqual(1);
    expect(portalRes.body.cardCounts.courses).toBeGreaterThanOrEqual(1);
  });

  it('Suite 6: Verifies Teacher / Faculty LMS authoring, live total_modules/total_time recomputation, AI generators & RBAC boundaries', async () => {
    const fac = asUser(facultyId);

    // Faculty creates course, chapter + 2 lessons -> total_modules & total_time update automatically
    const cRes = await fac.callKw('op.course', 'web_save', {
      vals: { name: 'IGCSE Chemistry Lab', code: 'CHEM-0620', state: 'open', is_lms_published: true },
    });
    expect(cRes.status).toBe(201);
    const cid = cRes.body.record.id;

    // Chapter heading (is_module = true) should NOT inflate lesson count
    await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Chapter 1: Atomic Structure', course_id: cid, is_module: true, is_published: true, sequence: 5 },
    });
    const l1 = await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Protons & Neutrons', course_id: cid, module_category: 'video', is_published: true, sequence: 10, completion_time: 1.5 },
    });
    const l2 = await fac.callKw('op.course.module', 'web_save', {
      vals: { name: 'Electron Shells PDF', course_id: cid, module_category: 'document', is_published: false, sequence: 20, completion_time: 0.75 },
    });
    expect(l1.status).toBe(201);
    expect(l2.status).toBe(201);

    // Publish lesson 2 via workflow method
    const pubRes = await fac.callKw('op.course.module', 'act_publish', { id: l2.body.record.id });
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.record.is_published).toBe(true);

    // Course totals must reflect exactly 2 lessons and 2.25 hours
    const courseCheck = store.byId('op.course', cid)!;
    expect(courseCheck.total_modules).toBe(2);
    expect(courseCheck.total_time).toBe(2.25);

    // Updating lesson time recomputes total_time immediately
    await fac.callKw('op.course.module', 'write', { id: l2.body.record.id, vals: { completion_time: 1.0 } });
    expect(store.byId('op.course', cid)!.total_time).toBe(2.5);

    // Faculty can invoke AI course & quiz generators
    const aiCourse = await fac.post('/api/v1/ai/generate-course', { topic: 'Organic Chemistry Basics', code: 'ORG-101' });
    expect(aiCourse.status).toBe(201);
    const aiQuiz = await fac.post('/api/v1/ai/generate-quiz', { topic: 'Acids and Bases' });
    expect(aiQuiz.status).toBe(201);

    // Faculty strict boundaries: CANNOT delete op.course, CANNOT access account.move or res.users
    expect((await fac.callKw('op.course', 'unlink', { id: cid })).status).toBe(403);
    expect((await fac.del(`/api/v1/models/op-course/${cid}`)).status).toBe(403);
    expect((await fac.callKw('account.move', 'search_read', {})).status).toBe(403);
    expect((await fac.callKw('res.users', 'search_read', {})).status).toBe(403);
  });
});
