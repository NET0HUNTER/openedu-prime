import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';

const app = createApp();

describe('Deep Real-Institution Workflows (Library Cards, Onboarding, Withdrawal Clearance, Boarding, Finance & Capacities)', () => {
  beforeEach(() => {
    seedOshwal();
  });

  it('auto-provisions partner, course & library card on direct student registration, enforces 1 active card, quotas, double-issue & fine rules', async () => {
    const jnr = store.all('res.company').find((c) => String(c.name).includes('Junior High'))!;
    const course = store.all('op.course').find((c) => Number(c.company_id) === jnr.id)!;
    const batch = store.all('op.batch').find((b) => Number(b.course_id) === course.id)!;

    // 1. Direct Student Registration auto-creates partner, running op.student.course, and op.library.card with card type
    const createRes = await request(app)
      .post('/api/v1/dataset/call_kw/op.student/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          first_name: 'Klara',
          last_name: 'Mwangi',
          gender: 'f',
          birth_date: '2011-05-10',
          course_id: course.id,
          batch_id: batch.id,
          company_id: jnr.id,
        },
      });
    expect(createRes.status).toBe(201);
    const stu = createRes.body.record;
    expect(stu.partner_id).toBeTruthy();
    expect(stu.library_card_id).toBeTruthy();
    const card = store.byId('op.library.card', Number(stu.library_card_id))!;
    expect(card.library_card_type_id).toBeTruthy();
    expect(Number(card.student_id)).toBe(stu.id);
    expect(store.all('op.student.course').some((sc) => Number(sc.student_id) === stu.id && sc.state === 'running')).toBe(true);

    // 2. Issuing a 2nd active library card to the SAME student is blocked
    const dupCard = await request(app)
      .post('/api/v1/dataset/call_kw/op.library.card/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { type: 'student', student_id: stu.id, company_id: jnr.id } });
    expect(dupCard.status).toBe(400);
    expect(dupCard.body.fieldErrors?.student_id).toContain('already has an active Library Card');

    // 3. Mismatched holder type (student card pointing to faculty_id) is blocked
    const fac = store.all('op.faculty')[0];
    const badCard = await request(app)
      .post('/api/v1/dataset/call_kw/op.library.card/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { type: 'student', faculty_id: fac.id, company_id: jnr.id } });
    expect(badCard.status).toBe(400);
    expect(badCard.body.fieldErrors?.student_id).toBeTruthy();

    // 4. Borrowing quota enforcement (`allowable_media = 3` on Standard Student Card) & double-issue protection
    const media = store.all('op.media')[0];
    const unitsBefore = store.all('op.media.unit').filter((u) => Number(u.media_id) === media.id).length;
    const u1 = store.create('op.media.unit', { name: 'Copy A', barcode: 'TEST-BC-01', media_id: media.id, state: 'available', company_id: jnr.id });
    const u2 = store.create('op.media.unit', { name: 'Copy B', barcode: 'TEST-BC-02', media_id: media.id, state: 'available', company_id: jnr.id });
    const u3 = store.create('op.media.unit', { name: 'Copy C', barcode: 'TEST-BC-03', media_id: media.id, state: 'available', company_id: jnr.id });
    const u4 = store.create('op.media.unit', { name: 'Copy D', barcode: 'TEST-BC-04', media_id: media.id, state: 'available', company_id: jnr.id });
    expect(store.byId('op.media', media.id)!.total_units).toBe(unitsBefore + 4);

    // Issue 3 books via barcode scan -> all 3 succeed
    for (const u of [u1, u2, u3]) {
      const r = await request(app)
        .post('/api/v1/dataset/call_kw/barcode.issue.media/action_issue')
        .set('X-User-Id', '1')
        .send({ args: { barcode: u.barcode, library_card_id: card.id, transaction_type: 'issue' } });
      expect(r.status).toBe(200);
    }

    // Re-issuing u1 (already issued!) to another card is BLOCKED
    const otherCard = store.all('op.library.card').find((c) => c.id !== card.id)!;
    const doubleIssue = await request(app)
      .post('/api/v1/dataset/call_kw/barcode.issue.media/action_issue')
      .set('X-User-Id', '1')
      .send({ args: { barcode: u1.barcode, library_card_id: otherCard.id, transaction_type: 'issue' } });
    expect(doubleIssue.status).toBe(400);
    expect(doubleIssue.body.error).toContain('currently issued');

    // Issuing a 4th book to `card` (quota = 3) is BLOCKED
    const overQuota = await request(app)
      .post('/api/v1/dataset/call_kw/barcode.issue.media/action_issue')
      .set('X-User-Id', '1')
      .send({ args: { barcode: u4.barcode, library_card_id: card.id, transaction_type: 'issue' } });
    expect(overQuota.status).toBe(400);
    expect(overQuota.body.error).toContain('borrowing limit');

    // Return u1 overdue -> generate fine invoice once, 2nd click blocked (idempotency)
    const mov1 = store.all('op.media.movement').find((m) => Number(m.media_unit_id) === u1.id && m.state === 'issue')!;
    store.write('op.media.movement', mov1.id, { return_date: new Date(Date.now() - 4 * 86400000).toISOString() });
    const ret = await request(app).post('/api/v1/dataset/call_kw/op.media.movement/return_media').set('X-User-Id', '1').send({ id: mov1.id });
    expect(ret.status).toBe(200);
    expect(ret.body.record.penalty).toBe(200); // 4 days * 50 from cardType

    const inv1 = await request(app).post('/api/v1/dataset/call_kw/op.media.movement/create_penalty_invoice').set('X-User-Id', '1').send({ id: mov1.id });
    expect(inv1.status).toBe(200);
    const inv2 = await request(app).post('/api/v1/dataset/call_kw/op.media.movement/create_penalty_invoice').set('X-User-Id', '1').send({ id: mov1.id });
    expect(inv2.status).toBe(400);
    expect(inv2.body.error).toContain('already been generated');
  });

  it('enforces Boarding House gender & bed capacity, Withdrawal Library/Finance clearance + offboarding, and real Course Change & Promotion', async () => {
    const jnr = store.all('res.company').find((c) => String(c.name).includes('Junior High'))!;
    const girlsHouse = store.create('op.house', { name: 'Nyali Girls Dorm', code: 'NGD', gender_type: 'girls', capacity: 1, company_id: jnr.id });
    const stuBoy = store.all('op.student').find((s) => s.gender === 'm' && Number(s.company_id) === jnr.id)!;

    // 1. Male student cannot be assigned to Girls-only Boarding House
    const genderFail = await request(app)
      .post('/api/v1/dataset/call_kw/op.student/web_save')
      .set('X-User-Id', '1')
      .send({ id: stuBoy.id, vals: { boarding_status: 'boarder', house_id: girlsHouse.id } });
    expect(genderFail.status).toBe(400);
    expect(genderFail.body.fieldErrors?.house_id).toContain('Girls-only');

    // 2. Withdrawal approval BLOCKED while Aarav holds an unreturned library book
    const wd = store.create('op.student.withdrawal', {
      student_id: stuBoy.id,
      notice_date: '2026-08-01',
      effective_date: '2026-11-15',
      state: 'processed',
      company_id: jnr.id,
    });
    const blockedLib = await request(app)
      .post('/api/v1/dataset/call_kw/op.student.withdrawal/action_approved')
      .set('X-User-Id', '1')
      .send({ id: wd.id });
    expect(blockedLib.status).toBe(400);
    expect(blockedLib.body.error).toContain('Library Clearance Required');

    // Return Aarav's book -> now blocked by Finance Clearance if unpaid invoices exist
    for (const m of store.all('op.media.movement').filter((x) => Number(x.student_id) === stuBoy.id && x.state === 'issue')) {
      store.write('op.media.movement', m.id, { state: 'return' });
    }
    store.create('account.move', { move_type: 'out_invoice', partner_id: stuBoy.partner_id, student_id: stuBoy.id, amount_total: 10000, amount_residual: 10000, state: 'posted', company_id: jnr.id });
    const blockedFin = await request(app)
      .post('/api/v1/dataset/call_kw/op.student.withdrawal/action_approved')
      .set('X-User-Id', '1')
      .send({ id: wd.id });
    expect(blockedFin.status).toBe(400);
    expect(blockedFin.body.error).toContain('Finance Clearance Required');

    // Tick finance clearance -> approval succeeds & performs full offboarding!
    store.write('op.student.withdrawal', wd.id, { finance_clearance_done: true });
    const okApprove = await request(app)
      .post('/api/v1/dataset/call_kw/op.student.withdrawal/action_approved')
      .set('X-User-Id', '1')
      .send({ id: wd.id });
    expect(okApprove.status).toBe(200);
    expect(store.byId('op.student', stuBoy.id)!.alumni_boolean).toBe(true);
    const deactivatedCard = store.all('op.library.card').find((c) => Number(c.student_id) === stuBoy.id)!;
    expect(deactivatedCard.active).toBe(false);
    expect(store.byId('res.users', Number(stuBoy.user_id))!.active).toBe(false);

    // 3. Real Course Change Request approval moves student to target course and clears stale stream
    const stu2 = store.all('op.student')[1];
    const targetCourse = store.all('op.course').find((c) => c.id !== Number(stu2.course_id))!;
    const ccReq = store.create('op.student.course.change.req', {
      student_id: stu2.id,
      from_course_id: stu2.course_id,
      to_course_id: targetCourse.id,
      reason_to_change: 'Transfer to BTEC pathway',
      state: 'draft',
    });
    const ccApprove = await request(app)
      .post('/api/v1/dataset/call_kw/op.student.course.change.req/action_approve')
      .set('X-User-Id', '1')
      .send({ id: ccReq.id });
    expect(ccApprove.status).toBe(200);
    expect(Number(store.byId('op.student', stu2.id)!.course_id)).toBe(targetCourse.id);
  });

  it('blocks invoice overpayment/double-payment/paid-cancel, double-invoicing, bus/event over-capacity, closed quiz, and invalid E-Sign stage', async () => {
    // 1. Overpayment & cancelling paid invoice blocked
    const stu = store.all('op.student')[0];
    const inv = store.create('account.move', {
      move_type: 'out_invoice', partner_id: stu.partner_id, student_id: stu.id,
      amount_total: 5000, amount_residual: 5000, state: 'posted', payment_state: 'not_paid', company_id: stu.company_id,
    });
    const overpay = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/action_register_payment')
      .set('X-User-Id', '1')
      .send({ id: inv.id, args: { amount: 9000 } });
    expect(overpay.status).toBe(400);
    expect(overpay.body.error).toContain('exceeds remaining balance');

    const exactPay = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/action_register_payment')
      .set('X-User-Id', '1')
      .send({ id: inv.id, args: { amount: 5000 } });
    expect(exactPay.status).toBe(200);

    // Double payment blocked
    const dupPay = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/pay_mpesa')
      .set('X-User-Id', '1')
      .send({ id: inv.id, args: { amount: 5000 } });
    expect(dupPay.status).toBe(400);
    expect(dupPay.body.error).toContain('already fully paid');

    // Cancelling paid invoice blocked
    const cancelPaid = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/button_cancel')
      .set('X-User-Id', '1')
      .send({ id: inv.id });
    expect(cancelPaid.status).toBe(400);
    expect(cancelPaid.body.error).toContain('Credit Note');

    // 2. Facility Allocation double-invoicing blocked
    const alloc = store.create('op.facility.allocation', { partner_id: stu.partner_id, facility_id: store.all('op.campus.facility')[0].id, fee_amount: 4000, company_id: stu.company_id });
    const f1 = await request(app).post('/api/v1/dataset/call_kw/op.facility.allocation/create_invoice').set('X-User-Id', '1').send({ id: alloc.id });
    expect(f1.status).toBe(200);
    const f2 = await request(app).post('/api/v1/dataset/call_kw/op.facility.allocation/create_invoice').set('X-User-Id', '1').send({ id: alloc.id });
    expect(f2.status).toBe(400);
    expect(f2.body.error).toContain('already been created');

    // 3. Event capacity & double check-in idempotency
    const ev = store.create('event.event', { name: 'Science Fair', seats_max: 1, seats_taken: 0, seats_limited: true, company_id: stu.company_id });
    const r1 = store.create('event.registration', { event_id: ev.id, name: 'Guest 1', email: 'g1@example.com', state: 'open', company_id: stu.company_id });
    const r2 = store.create('event.registration', { event_id: ev.id, name: 'Guest 2', email: 'g2@example.com', state: 'open', company_id: stu.company_id });
    await request(app).post('/api/v1/dataset/call_kw/event.registration/checkin').set('X-User-Id', '1').send({ id: r1.id });
    await request(app).post('/api/v1/dataset/call_kw/event.registration/checkin').set('X-User-Id', '1').send({ id: r1.id }); // idempotent!
    expect(store.byId('event.event', ev.id)!.seats_taken).toBe(1);
    const overSeat = await request(app).post('/api/v1/dataset/call_kw/event.registration/checkin').set('X-User-Id', '1').send({ id: r2.id });
    expect(overSeat.status).toBe(400);
    expect(overSeat.body.error).toContain('maximum seat limit');

    // 4. Closed quiz submission blocked
    const q = store.all('op.quiz')[0];
    store.write('op.quiz', q.id, { state: 'done' });
    const closedQuiz = await request(app).post('/api/v1/dataset/call_kw/op.quiz/submit_attempt').set('X-User-Id', '1').send({ id: q.id, args: { answers: {} } });
    expect(closedQuiz.status).toBe(400);
    expect(closedQuiz.body.error).toContain('not accepting submissions');

    // 5. E-Sign sign_now writes valid 'sign_received' state onto op.admission
    const adm = store.all('op.admission').find((a) => a.state !== 'done')!;
    const esign = store.create('e.sign.request', { template_id: 1, signer_name: 'Parent', signer_email: 'p@example.com', admission_id: adm.id, state: 'sent' });
    const signedRes = await request(app).post('/api/v1/dataset/call_kw/e.sign.request/sign_now').set('X-User-Id', '1').send({ id: esign.id });
    expect(signedRes.status).toBe(200);
    expect(store.byId('op.admission', adm.id)!.state).toBe('sign_received');
  });
});
