import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';

const app = createApp();

const asUser = (uid: number, opts?: { companyIds?: number[]; studentId?: number | 'all' }) => {
  const headers: Record<string, string> = { 'X-User-Id': String(uid) };
  if (opts?.companyIds?.length) headers['X-Company-Ids'] = opts.companyIds.join(',');
  if (opts?.studentId !== undefined) headers['X-Student-Id'] = String(opts.studentId);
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

describe('Full Kenya School ERP Multi-Role Ecosystem, KDPA Privacy & Multi-Balance Audit', () => {
  let uAdmin: any;
  let uBackoffice: any;
  let uBursar: any;
  let uNurse: any;
  let uLibrarian: any;
  let uTransport: any;
  let uKamau: any;
  let uAmina: any;
  let uSimon: any;
  let uParShah: any;
  let uParPatel: any;
  let uParDoshi: any;
  let uParMehta: any;

  beforeEach(() => {
    seedOshwal();
    const byLogin = (login: string) => store.all('res.users').find((u) => u.login === login)!;
    uAdmin = byLogin('admin');
    uBackoffice = byLogin('backoffice@oshwalacademy.sc.ke');
    uBursar = byLogin('bursar@oshwalacademy.sc.ke');
    uNurse = byLogin('nurse@oshwalacademy.sc.ke');
    uLibrarian = byLogin('librarian@oshwalacademy.sc.ke');
    uTransport = byLogin('transport@oshwalacademy.sc.ke');
    uKamau = byLogin('faculty@oshwalacademy.sc.ke');
    uAmina = byLogin('amina.hassan@oshwalacademy.sc.ke');
    uSimon = byLogin('simon24njoroge@gmail.com');
    uParShah = byLogin('parent@oshwalacademy.sc.ke');
    uParPatel = byLogin('parent.patel@oshwalacademy.sc.ke');
    uParDoshi = byLogin('parent.doshi@oshwalacademy.sc.ke');
    uParMehta = byLogin('parent.mehta@oshwalacademy.sc.ke');
  }, 30000);

  it('Suite 1: Enforces 9-Role RBAC & KDPA 2019 Medical Privacy Matrix across Teachers, Nurse, Bursar, Librarian & Transport', async () => {
    const aarav = store.all('op.student').find((s) => s.gr_no === 'OAN/2026/0001')!;
    const aaravHealth = store.all('op.health').find((h) => Number(h.student_id) === aarav.id)!;

    // 1. KDPA 2019 Medical Custody: ONLY School Nurse & Admin can write op.health; Teachers, Bursar, Librarian, Transport get 403 on read!
    const nurse = asUser(uNurse.id);
    expect((await nurse.callKw('op.health', 'search_read', {})).status).toBe(200);
    expect((await nurse.callKw('op.health', 'write', { id: aaravHealth.id, vals: { clinic_notes: 'Annual vision & dental screening cleared.' } })).status).toBe(200);
    // Nurse is blocked from Finance, Gradebook & Admissions
    expect((await nurse.callKw('account.move', 'search_read', {})).status).toBe(403);
    expect((await nurse.callKw('gradebook.gradebook', 'search_read', {})).status).toBe(403);
    expect((await nurse.callKw('op.admission', 'search_read', {})).status).toBe(403);

    // 2. All 3 Teachers (Dr. Kamau, Ms. Amina, Simon Njoroge) are strictly blocked from KDPA Medical, Admissions, Finance & editing Student profiles
    for (const teacherUser of [uKamau, uAmina, uSimon]) {
      const t = asUser(teacherUser.id);
      expect((await t.callKw('op.health', 'search_read', {})).status).toBe(403);
      expect((await t.callKw('op.ied.log', 'search_read', {})).status).toBe(403);
      expect((await t.callKw('op.admission', 'search_read', {})).status).toBe(403);
      expect((await t.callKw('account.move', 'search_read', {})).status).toBe(403);
    }

    // Teacher read-only student roster + financial smart buttons stripped on web_read
    const kamauStuRead = await asUser(uKamau.id).callKw('op.student', 'web_read', { id: aarav.id });
    expect(kamauStuRead.status).toBe(200);
    expect(kamauStuRead.body.record._can_write).toBe(false);
    expect((kamauStuRead.body.record._smart_counts as any[]).some((sc) => sc.model === 'account.move')).toBe(false);
    expect((kamauStuRead.body.record._smart_counts as any[]).some((sc) => sc.model === 'op.fees.plan')).toBe(false);
    expect((await asUser(uKamau.id).callKw('op.student', 'write', { id: aarav.id, vals: { first_name: 'Hacked' } })).status).toBe(403);
    expect((await asUser(uSimon.id).callKw('op.student', 'write', { id: aarav.id, vals: { first_name: 'Hacked' } })).status).toBe(403);

    // Strict Multi-Campus + Assigned-Faculty Session Isolation across 3 Teachers
    const simonStudents = await asUser(uSimon.id).callKw('op.student', 'search_read', {});
    expect(simonStudents.status).toBe(200);
    expect(simonStudents.body.records.every((s: any) => s.gr_no === 'OAM/2026/0003')).toBe(true);
    expect(uSimon.company_ids).toEqual([store.all('res.company').find((c) => c.code === 'OAM-MBA')!.id]);

    const kamauSessions = await asUser(uKamau.id).callKw('op.session', 'search_read', {});
    expect(kamauSessions.status).toBe(200);
    expect(kamauSessions.body.records.length).toBeGreaterThan(0);
    expect(kamauSessions.body.records.every((s: any) => Number(s.faculty_id) === Number(uKamau.faculty_id))).toBe(true);

    const aminaSession = store.all('op.session').find((s) => Number(s.faculty_id) === Number(uAmina.faculty_id))!;
    expect((await asUser(uKamau.id).callKw('op.session', 'write', { id: aminaSession.id, vals: { name: 'Hijacked' } })).status).toBe(403);

    // 3. Bursar: Finance & Accounting ALLOWED; Gradebook, KDPA Medical & Admissions BLOCKED (403)
    const bursar = asUser(uBursar.id);
    expect((await bursar.callKw('account.move', 'search_read', {})).status).toBe(200);
    expect((await bursar.callKw('account.journal', 'search_read', {})).status).toBe(200);
    expect((await bursar.callKw('op.health', 'search_read', {})).status).toBe(403);
    expect((await bursar.callKw('gradebook.gradebook', 'search_read', {})).status).toBe(403);
    expect((await bursar.callKw('op.admission', 'search_read', {})).status).toBe(403);

    // 4. Campus Librarian: Library & Digital Library ALLOWED; Finance, HR, Gradebook & KDPA Medical BLOCKED (403)
    const lib = asUser(uLibrarian.id);
    expect((await lib.callKw('op.media.movement', 'search_read', {})).status).toBe(200);
    expect((await lib.callKw('op.digital.library.material', 'search_read', {})).status).toBe(200);
    expect((await lib.callKw('account.move', 'search_read', {})).status).toBe(403);
    expect((await lib.callKw('op.health', 'search_read', {})).status).toBe(403);
    expect((await lib.callKw('gradebook.gradebook', 'search_read', {})).status).toBe(403);
    expect((await lib.callKw('hr.payslip', 'search_read', {})).status).toBe(403);

    // 5. Transport Coordinator: Routes, Agreements & Fleet ALLOWED; Finance, Gradebook, KDPA Medical BLOCKED (403)
    const trans = asUser(uTransport.id);
    expect((await trans.callKw('op.transportation.agreement', 'search_read', {})).status).toBe(200);
    expect((await trans.callKw('fleet.vehicle', 'search_read', {})).status).toBe(200);
    expect((await trans.callKw('account.move', 'search_read', {})).status).toBe(403);
    expect((await trans.callKw('op.health', 'search_read', {})).status).toBe(403);
    expect((await trans.callKw('gradebook.gradebook', 'search_read', {})).status).toBe(403);

    // 6. Backoffice sees Accounting, Library & Transport menus but NOT Admin-only Apps or Settings
    const boMenus = await asUser(uBackoffice.id).get('/api/v1/meta/menus');
    expect(boMenus.status).toBe(200);
    const boAppIds = (boMenus.body.apps as any[]).map((a) => a.id);
    expect(boAppIds).toContain('accounting');
    expect(boAppIds).toContain('library');
    expect(boAppIds).toContain('transportation');
    expect(boAppIds).not.toContain('apps');
    expect(boAppIds).not.toContain('settings');
  });

  it('Suite 2: Verifies 4 Kenya Family Balance Outcomes & Zero Double-Counted Invoices After Partial Payment', async () => {
    const aarav = store.all('op.student').find((s) => s.gr_no === 'OAN/2026/0001')!;
    const aaravInv = store.all('account.move').find((m) => m.name === 'INV/2026/0001')!;
    const mpesaProv = store.all('payment.provider').find((p) => p.driver === 'mpesa_daraja')!;

    // Snapshot KPI totalInvoiced BEFORE partial payment
    const kpiBefore = await asUser(uAdmin.id).get('/api/v1/kpi/executive');
    expect(kpiBefore.status).toBe(200);
    const invoicedBefore = kpiBefore.body.totals.totalInvoiced;

    // 1. Shah Family: Pay KES 100,000 partial installment on INV/2026/0001 (KES 305,000)
    const payRes = await asUser(uParShah.id, { studentId: aarav.id }).post('/api/v1/payments/initiate', {
      provider_id: mpesaProv.id,
      move_id: aaravInv.id,
      student_id: aarav.id,
      amount: 100000,
      phone: '+254722810400',
    });
    expect(payRes.status).toBe(200);

    // Verify ZERO double-counted invoice in /api/v1/portal/my, Family Statement, and KPI Dashboard!
    const shahAfter = await asUser(uParShah.id, { studentId: aarav.id }).get('/api/v1/portal/my');
    expect(shahAfter.status).toBe(200);
    expect(shahAfter.body.invoices.length).toBe(2); // Still ONLY INV/2026/0001 & INV/2026/0002 (never the payment journal entry!)
    const aaravSummary = shahAfter.body.children.find((c: any) => c.id === aarav.id);
    expect(aaravSummary.totalBilled).toBe(330000);
    expect(aaravSummary.outstandingBalance).toBe(205000);
    expect(shahAfter.body.familySummary.totalBilled).toBe(865000);
    expect(shahAfter.body.familySummary.totalDue).toBe(740000);

    const kpiAfter = await asUser(uAdmin.id).get('/api/v1/kpi/executive');
    expect(kpiAfter.body.totals.totalInvoiced).toBe(invoicedBefore); // Payment MUST NOT inflate totalInvoiced!
    expect(kpiAfter.body.totals.totalCollected).toBe(kpiBefore.body.totals.totalCollected + 100000);

    // 2. Patel Family (Paid-in-Full + KES 15,000 Advance Overpayment Credit Carry-Forward)
    const patelPortal = await asUser(uParPatel.id).get('/api/v1/portal/my');
    expect(patelPortal.status).toBe(200);
    expect(patelPortal.body.children[0].totalBilled).toBe(410000);
    expect(patelPortal.body.children[0].outstandingBalance).toBe(0);
    expect(patelPortal.body.children[0].creditBalance).toBe(15000);
    expect(patelPortal.body.familySummary.totalCredit).toBe(15000);

    // 3. Doshi Family (Mombasa Prior-Term Arrears KES 45,000 + Current Term Partial KES 145,000 = KES 190,000 Due)
    const doshiPortal = await asUser(uParDoshi.id).get('/api/v1/portal/my');
    expect(doshiPortal.status).toBe(200);
    expect(doshiPortal.body.invoices.length).toBe(2);
    expect(doshiPortal.body.children[0].totalBilled).toBe(340000);
    expect(doshiPortal.body.children[0].outstandingBalance).toBe(190000);

    // 4. Mehta Family (50% Merit Bursary Credit Note out_refund + Net Paid = KES 0.00 Cleared)
    const mehtaPortal = await asUser(uParMehta.id).get('/api/v1/portal/my');
    expect(mehtaPortal.status).toBe(200);
    expect(mehtaPortal.body.children[0].totalBilled).toBe(245000);
    expect(mehtaPortal.body.children[0].totalCredits).toBe(122500);
    expect(mehtaPortal.body.children[0].outstandingBalance).toBe(0);
    expect(mehtaPortal.body.invoices.some((m: any) => m.move_type === 'out_refund')).toBe(true);
  });

  it('Suite 3: Verifies Grievance Resolve, Attendance Live Counter Sync, Leave Campus Fix & Fees Plan Paid Amount', async () => {
    const bo = asUser(uBackoffice.id);

    // 1. Grievance Resolve workflow transitions cleanly: submitted -> in_review -> resolve -> close
    const grv = store.all('grievance')[0];
    expect((await bo.callKw('grievance', 'review', { id: grv.id })).body.record.state).toBe('in_review');
    const resolved = await bo.callKw('grievance', 'resolve', { id: grv.id, args: { action_taken: 'Assigned Locker #JNR-42.' } });
    expect(resolved.status).toBe(200);
    expect(resolved.body.record.state).toBe('resolve');
    expect(resolved.body.record.action_taken).toContain('Locker #JNR-42');
    expect((await bo.callKw('grievance', 'close_progressbar', { id: grv.id })).body.record.state).toBe('close');

    // 2. Attendance Sheet locked-state guard + live counter sync when line toggles Present -> Late after reset to draft
    const sheet = store.all('op.attendance.sheet')[0];
    const line = store.all('op.attendance.line').find((l) => Number(l.attendance_id) === sheet.id)!;
    const beforeSheet = await asUser(uKamau.id).callKw('op.attendance.sheet', 'web_read', { id: sheet.id });
    expect(beforeSheet.body.record.total_present).toBe(1);
    // Finalized sheet rejects silent mutation (400) until reset to draft
    expect((await asUser(uKamau.id).callKw('op.attendance.line', 'write', { id: line.id, vals: { present: false, late: true } })).status).toBe(400);
    await asUser(uKamau.id).callKw('op.attendance.sheet', 'reset_attendance', { id: sheet.id });
    const lineUpd = await asUser(uKamau.id).callKw('op.attendance.line', 'write', { id: line.id, vals: { present: false, late: true } });
    expect(lineUpd.status).toBe(200);
    const afterSheet = await asUser(uKamau.id).callKw('op.attendance.sheet', 'web_read', { id: sheet.id });
    expect(afterSheet.body.record.total_present).toBe(0);
    expect(afterSheet.body.record.late_count).toBe(1);
    expect(afterSheet.body.record.attendance_percentage).toBe(100);

    // 3. Fees Plan #1 computes paid_amount >= 25000 (not 0)
    const fpRead = await asUser(uBursar.id).callKw('op.fees.plan', 'web_read', { id: 1 });
    expect(fpRead.status).toBe(200);
    expect(fpRead.body.record.paid_amount).toBeGreaterThanOrEqual(25000);

    // 4. Aarav's Leave Request belongs to OAN-JNR (not Senior High) & Assignment issued_date <= submission_date
    const lv = store.all('student.leave.request')[0];
    const jnrCo = store.all('res.company').find((c) => c.code === 'OAN-JNR')!;
    expect(Number(lv.company_id)).toBe(jnrCo.id);
    const asg = store.all('op.assignment')[0];
    expect(String(asg.issued_date) <= String(asg.submission_date)).toBe(true);
  });
});
