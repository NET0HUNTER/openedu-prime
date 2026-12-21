import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';

const app = createApp();

describe('Full-System Sanitization, Relational Guardrails, Parent Linkage & Configurable Sequences', () => {
  beforeEach(() => {
    seedOshwal();
  });

  it('blocks cross-campus & cross-hierarchy mismatches on Admissions (Junior campus + Senior course, Junior stream + Senior course)', async () => {
    const companies = store.all('res.company');
    const jnr = companies.find((c) => String(c.name).includes('Junior High'))!;
    const snr = companies.find((c) => String(c.name).includes('Senior High'))!;
    const regJnr = store.all('op.admission.register').find((r) => Number(r.company_id) === jnr.id)!;
    const courseJnr = store.all('op.course').find((c) => Number(c.company_id) === jnr.id)!;
    const courseSnr = store.all('op.course').find((c) => Number(c.company_id) === snr.id)!;
    const batchJnr = store.all('op.batch').find((b) => Number(b.course_id) === courseJnr.id)!;
    const batchSnr = store.all('op.batch').find((b) => Number(b.course_id) === courseSnr.id)!;

    // 1. Junior High campus + Senior High course MUST be blocked with structured fieldErrors
    const crossCampus = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          register_id: regJnr.id,
          company_id: jnr.id,
          course_id: courseSnr.id,
          batch_id: batchSnr.id,
          first_name: 'Test',
          last_name: 'Mismatch',
          birth_date: '2011-05-01',
        },
      });
    expect(crossCampus.status).toBe(400);
    expect(crossCampus.body.fieldErrors?.course_id).toBeTruthy();

    // 2. Junior High course + Senior High stream MUST be blocked
    const wrongStream = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          register_id: regJnr.id,
          company_id: jnr.id,
          course_id: courseJnr.id,
          batch_id: batchSnr.id,
          first_name: 'Test',
          last_name: 'WrongStream',
          birth_date: '2011-05-01',
        },
      });
    expect(wrongStream.status).toBe(400);
    expect(wrongStream.body.fieldErrors?.batch_id).toContain('Batch');

    // 2b. Same-campus wrong-course stream MUST also be blocked by parent-child hierarchy rule
    const otherJnrCourse = store.create('op.course', { name: 'Year 9 — KS3', code: 'Y9-KS3', company_id: jnr.id });
    const otherJnrBatch = store.create('op.batch', { name: 'Year 9 — Stream Alpha', code: 'Y9A', course_id: otherJnrCourse.id, start_date: '2026-09-01', end_date: '2027-07-01', company_id: jnr.id });
    const sameCampusWrongStream = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          register_id: regJnr.id,
          company_id: jnr.id,
          course_id: courseJnr.id,
          batch_id: otherJnrBatch.id,
          first_name: 'Test',
          last_name: 'WrongCourseStream',
          birth_date: '2011-05-01',
        },
      });
    expect(sameCampusWrongStream.status).toBe(400);
    expect(sameCampusWrongStream.body.fieldErrors?.batch_id).toContain('Stream / Batch');

    // 3. Cascading name_search filters batches strictly by course_id and courses by company_id
    const nsBatches = await request(app)
      .post('/api/v1/dataset/call_kw/op.batch/name_search')
      .set('X-User-Id', '1')
      .send({ domain: { course_id: courseJnr.id }, company_id: jnr.id });
    expect(nsBatches.status).toBe(200);
    const batchIds = nsBatches.body.options.map((o: any) => o.id);
    expect(batchIds).toContain(batchJnr.id);
    expect(batchIds).not.toContain(batchSnr.id);

    // 4. onchange clears stale batch_id when switching course_id
    const oc = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/onchange')
      .set('X-User-Id', '1')
      .send({
        field: 'course_id',
        vals: { company_id: jnr.id, course_id: courseJnr.id, batch_id: batchSnr.id },
      });
    expect(oc.status).toBe(200);
    expect(oc.body.value.batch_id).toBeNull();
    expect(oc.body.clearedFields).toContain('Stream / Batch');
  });

  it('enforces configurable Parent/Guardian on minor admission, auto-links siblings, syncs M2M bi-directionally, and blocks double-enrollment', async () => {
    const jnr = store.all('res.company').find((c) => String(c.name).includes('Junior High'))!;
    const regJnr = store.all('op.admission.register').find((r) => Number(r.company_id) === jnr.id)!;
    const courseJnr = store.byId('op.course', Number(regJnr.course_id))!;
    const batchJnr = store.all('op.batch').find((b) => Number(b.course_id) === courseJnr.id)!;

    // 1. Minor applicant WITHOUT parent/guardian details is blocked on enroll_student
    const noParentAdm = store.create('op.admission', {
      register_id: regJnr.id,
      company_id: jnr.id,
      course_id: courseJnr.id,
      batch_id: batchJnr.id,
      first_name: 'Zara',
      last_name: 'Patel',
      email: 'zara.patel@example.com',
      birth_date: '2012-03-10',
      citizenship: 'kenyan',
      state: 'confirm',
    });
    const blockedEnroll = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/enroll_student')
      .set('X-User-Id', '1')
      .send({ id: noParentAdm.id });
    expect(blockedEnroll.status).toBe(400);
    expect(blockedEnroll.body.error).toContain('Parent / Guardian');

    // 2. Adding parent details enrolls student, creates op.parent, bills parent partner, and syncs bi-directionally
    store.write('op.admission', noParentAdm.id, {
      parent_name: 'Meera Patel',
      parent_phone: '+254 722 331 999',
      parent_email: 'meera.patel@example.com',
      bill_to_parent: true,
    });
    const okEnroll = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/enroll_student')
      .set('X-User-Id', '1')
      .send({ id: noParentAdm.id });
    expect(okEnroll.status).toBe(200);
    const stuId = Number(okEnroll.body.record.student_id);
    const parentId = Number(okEnroll.body.record.parent_id);
    expect(stuId).toBeGreaterThan(0);
    expect(parentId).toBeGreaterThan(0);

    // Bi-directional M2M sync verified on BOTH student and parent
    const stu = store.byId('op.student', stuId)!;
    const par = store.byId('op.parent', parentId)!;
    expect(stu.parent_ids).toContain(parentId);
    expect(par.student_ids).toContain(stuId);
    expect(stu.emergency_contact).toContain('Meera Patel');
    // Invoice billed to parent's partner_id
    const inv = store.byId('account.move', Number(okEnroll.body.record.order_id))!;
    expect(Number(inv.partner_id)).toBe(Number(par.partner_id));

    // 3. Double-enrollment idempotency guard blocks second click
    const dupEnroll = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/enroll_student')
      .set('X-User-Id', '1')
      .send({ id: noParentAdm.id });
    expect(dupEnroll.status).toBe(400);
    expect(dupEnroll.body.error).toContain('already been enrolled'.slice(0, 7)); // 'already'

    // 4. Enrolling a 2nd sibling with the same parent email automatically reuses the SAME op.parent record (no duplicate!)
    const siblingAdm = store.create('op.admission', {
      register_id: regJnr.id,
      company_id: jnr.id,
      course_id: courseJnr.id,
      first_name: 'Arjun',
      last_name: 'Patel',
      email: 'arjun.patel@example.com',
      birth_date: '2013-07-15',
      citizenship: 'kenyan',
      parent_name: 'Meera Patel',
      parent_phone: '+254 722 331 999',
      parent_email: 'meera.patel@example.com',
      state: 'confirm',
    });
    const sibEnroll = await request(app)
      .post('/api/v1/dataset/call_kw/op.admission/enroll_student')
      .set('X-User-Id', '1')
      .send({ id: siblingAdm.id });
    expect(sibEnroll.status).toBe(200);
    expect(Number(sibEnroll.body.record.parent_id)).toBe(parentId);
    const updatedParent = store.byId('op.parent', parentId)!;
    expect(updatedParent.student_ids).toContain(stuId);
    expect(updatedParent.student_ids).toContain(Number(sibEnroll.body.record.student_id));
    // Also verify batch_id was resolved to a valid Year 10 stream, NOT hardcoded batch #1 (Reception!)
    const arjunStu = store.byId('op.student', Number(sibEnroll.body.record.student_id))!;
    expect(Number(arjunStu.batch_id)).toBe(batchJnr.id);
  });

  it('auto-generates configurable ir.sequence codes per institution/campus format with collision avoidance and format validation', async () => {
    // 1. Default sequences exist and generate campus-aware student GR numbers (OAM for Mombasa, NOT hardcoded OAN!)
    const mba = store.all('res.company').find((c) => String(c.name).includes('Mombasa'))!;
    const mbaCourse = store.all('op.course').find((c) => Number(c.company_id) === mba.id)!;
    const mbaBatch = store.all('op.batch').find((b) => Number(b.course_id) === mbaCourse.id)!;

    const createMbaStu = await request(app)
      .post('/api/v1/dataset/call_kw/op.student/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          first_name: 'Aisha',
          last_name: 'Omar',
          gender: 'f',
          birth_date: '2011-04-20',
          course_id: mbaCourse.id,
          batch_id: mbaBatch.id,
          company_id: mba.id,
        },
      });
    expect(createMbaStu.status).toBe(201);
    const grNo = String(createMbaStu.body.record.gr_no);
    expect(grNo).toMatch(/^OAM-MBA\/\d{4}\/\d{4}$/);
    expect(createMbaStu.body.record.pin).toMatch(/^\d{4}$/);
    expect(createMbaStu.body.record.barcode).toMatch(/^STD-OAM-MBA-\d{5}$/);

    // 2. Institution customizes `op.student.gr_no` format to `KBS-%(yy)s-%(seq)s` with regex enforcement
    const grSeq = store.all('ir.sequence').find((s) => s.code === 'op.student.gr_no')!;
    const updSeq = await request(app)
      .post('/api/v1/dataset/call_kw/ir.sequence/web_save')
      .set('X-User-Id', '1')
      .send({
        id: grSeq.id,
        vals: {
          pattern: 'KBS-%(yy)s-%(seq)s',
          padding: 5,
          number_next: 42,
          format_regex: '^KBS-\\d{2}-\\d{5}$',
        },
      });
    expect(updSeq.status).toBe(200);
    expect(updSeq.body.record.preview).toMatch(/^KBS-\d{2}-00042$/);

    // Creating a new student henceforth auto-generates in the new KBS format
    const nextStu = await request(app)
      .post('/api/v1/dataset/call_kw/op.student/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          first_name: 'Brian',
          last_name: 'Mutua',
          gender: 'm',
          birth_date: '2011-06-12',
          course_id: mbaCourse.id,
          batch_id: mbaBatch.id,
          company_id: mba.id,
        },
      });
    expect(nextStu.status).toBe(201);
    expect(nextStu.body.record.gr_no).toMatch(/^KBS-\d{2}-00042$/);

    // Manual entry violating the configured regex is cleanly rejected
    const badManual = await request(app)
      .post('/api/v1/dataset/call_kw/op.student/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          first_name: 'Bad',
          last_name: 'Code',
          gender: 'm',
          gr_no: 'INVALID-123',
          course_id: mbaCourse.id,
          batch_id: mbaBatch.id,
          company_id: mba.id,
        },
      });
    expect(badManual.status).toBe(400);
    expect(badManual.body.fieldErrors?.gr_no).toContain('format');
  });

  it('sanitizes HTML XSS, blocks date inversions, invalid exam marks, self-cycles, locked-invoice edits & destructive unlinks', async () => {
    // 1. HTML XSS sanitization strips <script> and onerror= across rich HTML fields
    const noticeRes = await request(app)
      .post('/api/v1/dataset/call_kw/op.notice/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          name: 'Term 2 Assembly',
          subject: 'Term 2 Opening Assembly',
          start_date: '2026-09-10',
          description: '<p>Welcome!</p><script>alert(1)</script><img src="x" onerror="alert(2)" /><a href="javascript:evil()">Click</a>',
        },
      });
    expect(noticeRes.status).toBe(201);
    expect(noticeRes.body.record.description).not.toContain('<script');
    expect(noticeRes.body.record.description).not.toContain('onerror');
    expect(noticeRes.body.record.description).not.toContain('javascript:');
    expect(noticeRes.body.record.description).toContain('<p>Welcome!</p>');

    // 2. Date range inversion blocked (end_date < start_date)
    const badYear = await request(app)
      .post('/api/v1/dataset/call_kw/op.academic.year/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { name: 'Bad Year', start_date: '2026-09-01', end_date: '2026-01-01' } });
    expect(badYear.status).toBe(400);
    expect(badYear.body.fieldErrors?.end_date).toContain('End Date');

    // 3. Exam marks exceeding exam.total_marks blocked
    const exam = store.all('op.exam')[0];
    const stu = store.all('op.student')[1] || store.all('op.student')[0];
    const overMarks = await request(app)
      .post('/api/v1/dataset/call_kw/op.exam.attendees/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { exam_id: exam.id, student_id: stu.id, marks: 150, company_id: exam.company_id } });
    expect(overMarks.status).toBe(400);
    expect(overMarks.body.fieldErrors?.marks).toContain('Total Marks');

    // 4. Self-reference cycle blocked (`op.department.parent_id === id`)
    const dept = store.all('op.department')[0];
    const cycleRes = await request(app)
      .post('/api/v1/dataset/call_kw/op.department/web_save')
      .set('X-User-Id', '1')
      .send({ id: dept.id, vals: { parent_id: dept.id } });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.body.fieldErrors?.parent_id).toContain('itself');

    // 5. Same source & target course blocked (`op.student.course.change.req`)
    const c1 = store.all('op.course')[0];
    const sameCourse = await request(app)
      .post('/api/v1/dataset/call_kw/op.student.course.change.req/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { student_id: stu.id, from_course_id: c1.id, to_course_id: c1.id, reason_to_change: 'Same' } });
    expect(sameCourse.status).toBe(400);
    expect(sameCourse.body.fieldErrors?.to_course_id).toContain('different');

    // 6. Posted invoice mutation & deletion blocked at store/validator layer
    const postedInv = store.all('account.move').find((m) => m.state === 'posted')!;
    const mutInv = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/web_save')
      .set('X-User-Id', '1')
      .send({ id: postedInv.id, vals: { amount_total: 1 } });
    expect(mutInv.status).toBe(400);
    expect(mutInv.body.error).toContain('Posted');

    const delInv = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/unlink')
      .set('X-User-Id', '1')
      .send({ id: postedInv.id });
    expect(delInv.status).toBe(400);
    expect(delInv.body.error).toContain('Cannot delete posted invoice');

    // 7. Deleting a campus with enrolled students blocked (referential integrity)
    const jnr = store.all('res.company').find((c) => store.all('op.student').some((s) => Number(s.company_id) === c.id))!;
    const delCo = await request(app)
      .post('/api/v1/dataset/call_kw/res.company/unlink')
      .set('X-User-Id', '1')
      .send({ id: jnr.id });
    expect(delCo.status).toBe(400);
    expect(delCo.body.error).toContain('referenced by');

    // 8. Integrity Audit Scanner endpoint returns structured diagnostics for Admin
    const auditRes = await request(app)
      .get('/api/v1/system/integrity-audit')
      .set('X-User-Id', '1');
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.totalModelsInCatalog).toBeGreaterThanOrEqual(416);
    expect(Array.isArray(auditRes.body.issues)).toBe(true);
  });
});
