import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';
import { detectLanIpv4, resolvePublicOrigin } from '../server/integrations.js';
import { getReportsForModel, checkModelAccess } from '../shared/meta/index.js';
import { getYouTubeEmbedUrl } from '../client/lib/format.js';
import { gradeQuestion } from '../shared/quizGrading.js';

describe('OpenEduCat Reports Engine, Downloads & RBAC Security Hierarchy', () => {
  const app = createApp();

  beforeEach(() => {
    seedOshwal();
  }, 30000);

  it('exposes bound reports catalog and serves printable report payloads', async () => {
    const admReports = getReportsForModel('op.admission');
    expect(admReports.length).toBeGreaterThanOrEqual(1);
    expect(admReports.some((r) => r.id === 'admission_application_form')).toBe(true);

    const stuReports = getReportsForModel('op.student');
    expect(stuReports.some((r) => r.id === 'student_id_card')).toBe(true);

    const firstAdm = store.all('op.admission')[0];
    const res = await request(app).get(`/api/v1/reports/admission_application_form/${firstAdm.id}`);
    expect(res.status).toBe(200);
    expect(res.body.report.id).toBe('admission_application_form');
    expect(res.body.record.id).toBe(firstAdm.id);
    expect(res.body.company.name).toContain('Oshwal');
  });

  it('supports record duplication (copy) via API', async () => {
    const student = store.all('op.student')[0];
    const res = await request(app)
      .post(`/api/v1/models/op-student/${student.id}/copy`)
      .set('X-User-Id', '1');
    expect(res.status).toBe(201);
    expect(res.body.record.id).not.toBe(student.id);
    expect(res.body.record.first_name).toBe(`${student.first_name} (copy)`);
  });

  it('enforces RBAC 403 Forbidden when Faculty attempts to write to Financial or Settings models', async () => {
    const facultyUser = store.all('res.users').find((u) => u.role === 'faculty')!;
    const inv = store.all('account.move')[0];

    // Faculty attempting to modify fee invoice -> blocked with 403
    const badRes = await request(app)
      .patch(`/api/v1/models/account-move/${inv.id}`)
      .set('X-User-Id', String(facultyUser.id))
      .send({ amount_total: 999999 });
    expect(badRes.status).toBe(403);
    expect(badRes.body.error).toContain('Access Denied');
    expect(badRes.body.error).toContain('faculty');

    // Faculty attempting to call call_kw write on account.move -> blocked with 403
    const rpcRes = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/write')
      .set('X-User-Id', String(facultyUser.id))
      .send({ id: inv.id, vals: { amount_total: 999999 } });
    expect(rpcRes.status).toBe(403);
    expect(rpcRes.body.error).toContain('Access Denied');

    // Admin user can write without restriction
    const adminUser = store.all('res.users').find((u) => u.role === 'admin')!;
    const okRes = await request(app)
      .patch(`/api/v1/models/account-move/${inv.id}`)
      .set('X-User-Id', String(adminUser.id))
      .send({ ref: 'REF-ADMIN-UPDATE' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.record.ref).toBe('REF-ADMIN-UPDATE');
  });

  it('verifies checkModelAccess logic for all roles', () => {
    expect(checkModelAccess('account.move', 'admin', 'write').allowed).toBe(true);
    expect(checkModelAccess('account.move', 'faculty', 'write').allowed).toBe(false);
    expect(checkModelAccess('res.config.settings', 'faculty', 'write').allowed).toBe(false);
    expect(checkModelAccess('op.session', 'faculty', 'write').allowed).toBe(true);
    expect(checkModelAccess('op.student', 'student', 'write').allowed).toBe(false);
    expect(checkModelAccess('op.student', 'student', 'read').allowed).toBe(true);
  });

  it('renders printable HTML report with exact OpenEduCat QWeb layout and barcode', async () => {
    const student = store.all('op.student')[0];
    const res = await request(app).get(`/report/html/openeducat_core.report_student_idcard/${student.id}?layout=light`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('STUDENT ID CARD');
    expect(res.text).toContain('o_report_layout_light');
    expect(res.text).toContain('Blood Group');

    // Also test exact Invoice report route matching live instance with real invoice_line_ids
    const inv = store.all('account.move')[0];
    const invRes = await request(app).get(`/report/html/account.report_invoice_with_payments/${inv.id}`);
    expect(invRes.status).toBe(200);
    expect(invRes.text).toContain('Invoice');
    expect(invRes.text).toContain('Amount Due');
    expect(invRes.text).toContain('Term 1 Tuition Fee');
    expect(invRes.text).not.toContain('FURN_8888');
    expect(invRes.text).not.toContain('🎓');

    // Query overrides for live QWeb Document Layout preview
    const overrideRes = await request(app).get(`/report/html/account.report_invoice_with_payments/${inv.id}?layout=bold&font=roboto`);
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.text).toContain('o_report_layout_bold');
    expect(overrideRes.text).toContain('"Roboto"');

    // Admission Letter uses company signatory rather than hardcoded Mitchell Admin
    const adm = store.all('op.admission')[0];
    const letterRes = await request(app).get(`/report/html/openeducat_admission_esign.report_admission_letter_request/${adm.id}`);
    expect(letterRes.status).toBe(200);
    expect(letterRes.text).not.toContain('Mitchell Admin');

    // Test Course Enrollment & Attendance Summary QWeb templates
    const enrollHtml = await request(app).get(`/report/html/openeducat_core_enterprise.report_student_course_enrollment/${student.id}`);
    expect(enrollHtml.status).toBe(200);
    expect(enrollHtml.text).toContain('Student Course Enrollment');

    // Test binary multi-page PDF generation (%PDF- header)
    const enrollPdfRes = await request(app)
      .get(`/report/pdf/openeducat_core_enterprise.report_student_course_enrollment/${student.id}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(enrollPdfRes.status).toBe(200);
    if (String(enrollPdfRes.headers['content-type']).includes('application/pdf')) {
      expect((enrollPdfRes.body as Buffer).slice(0, 5).toString('ascii')).toBe('%PDF-');
      expect((enrollPdfRes.body as Buffer).length).toBeGreaterThan(15000);
    }

    const attHtml = await request(app).get(`/report/html/openeducat_student_attendance_enterprise.report_student_attendance_summary/${student.id}`);
    expect(attHtml.status).toBe(200);
    expect(attHtml.text).toContain('Student Attendance Summary');
  }, 20000);

  it('auto-calculates account.move.line subtotal and parent invoice total on create', async () => {
    const inv = store.all('account.move')[0];
    const prevTotal = Number(inv.amount_total);
    const created = await request(app)
      .post('/api/v1/dataset/call_kw/account.move.line/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { move_id: inv.id, name: 'IGCSE Mock Exam Fee', quantity: 2, price_unit: 4500 } });
    expect(created.status).toBe(201);
    expect(created.body.record.price_subtotal).toBe(9000);
    const updatedInv = store.byId('account.move', inv.id)!;
    expect(updatedInv.amount_total).toBe(prevTotal + 9000);
  });

  it('generates server-side CSV export with UTF-8 BOM encoding matching Odoo 19 /web/export/csv', async () => {
    const res = await request(app)
      .post('/api/v1/export/csv')
      .send({
        model: 'op.student',
        fields: [
          { name: 'first_name', label: 'First Name' },
          { name: 'last_name', label: 'Last Name' },
          { name: 'gr_no', label: 'GR Number' },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment; filename="op_student_export_');
    // Ensure UTF-8 BOM is present
    expect(res.text.charCodeAt(0)).toBe(0xFEFF);
    expect(res.text).toContain('"First Name","Last Name","GR Number"');
  });

  it('generates genuine binary OOXML XLSX workbook matching Odoo 19 /web/export/xlsx', async () => {
    const res = await request(app)
      .post('/api/v1/export/xlsx')
      .send({
        model: 'op.student',
        fields: [
          { name: 'first_name', label: 'First Name' },
          { name: 'gr_no', label: 'GR Number' },
        ],
      })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toContain('.xlsx');
    expect((res.body as Buffer).slice(0, 2).toString('ascii')).toBe('PK');
  });

  it('auto-populates all models & rules on new sub-role, recomputes counts, hides unchecked modules, and enforces 403', async () => {
    // 1. Create a custom sub-role under base_role = 'faculty'
    const roleRes = await request(app)
      .post('/api/v1/dataset/call_kw/res.users.role/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { name: 'IGCSE Science Teacher', code: 'ROLE-SCI', base_role: 'faculty' } });
    expect(roleRes.status).toBe(201);
    const customRole = roleRes.body.record;
    expect(customRole.model_access_count).toBeGreaterThan(50);
    expect(customRole.rules_count).toBeGreaterThanOrEqual(4);
    expect(Array.isArray(customRole.access_ids)).toBe(true);
    expect(Array.isArray(customRole.rule_ids)).toBe(true);

    // 2. Uncheck HR models for this Teacher role (perm_read = false on hr.employee, hr.leave, etc.)
    const hrLines = customRole.access_ids.filter((l: any) => l.module_group === 'HR & Payroll');
    expect(hrLines.length).toBeGreaterThanOrEqual(2);
    for (const hl of hrLines) {
      const wRes = await request(app)
        .post('/api/v1/dataset/call_kw/ir.model.access/write')
        .set('X-User-Id', '1')
        .send({ id: hl.id, vals: { perm_read: false, perm_write: false, perm_create: false, perm_unlink: false } });
      expect(wRes.status).toBe(200);
    }

    // Re-read role and verify model_access_count decreased automatically
    const rereadRole = await request(app)
      .post('/api/v1/dataset/call_kw/res.users.role/web_read')
      .set('X-User-Id', '1')
      .send({ id: customRole.id });
    expect(rereadRole.body.record.model_access_count).toBe(customRole.model_access_count - hrLines.length);

    // 3. Create a user bound to this custom Teacher role
    const uRes = await request(app)
      .post('/api/v1/dataset/call_kw/res.users/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { name: 'Teacher Jane', login: 'tjane@oshwalacademy.sc.ke', role_id: customRole.id, role: 'faculty', company_id: 4 } });
    expect(uRes.status).toBe(201);
    const teacherUser = uRes.body.record;

    // 4. Verify Human Resources app is dynamically hidden from Teacher Jane's menus, while Attendance & LMS remain visible
    const menuRes = await request(app)
      .get('/api/v1/meta/menus')
      .set('X-User-Id', String(teacherUser.id));
    expect(menuRes.status).toBe(200);
    const appIds = menuRes.body.apps.map((a: any) => a.id);
    expect(appIds).not.toContain('hr');
    expect(appIds).toContain('attendance');
    expect(appIds).toContain('lms');

    // 5. Verify Teacher Jane gets 403 Forbidden on hr.employee search_read, while op.session & res.company succeed
    const hrBlocked = await request(app)
      .post('/api/v1/dataset/call_kw/hr.employee/search_read')
      .set('X-User-Id', String(teacherUser.id))
      .send({});
    expect(hrBlocked.status).toBe(403);
    expect(hrBlocked.body.error).toContain('ir.model.access');

    const sessionOk = await request(app)
      .post('/api/v1/dataset/call_kw/op.session/search_read')
      .set('X-User-Id', String(teacherUser.id))
      .send({});
    expect(sessionOk.status).toBe(200);

    const campusSafe = await request(app)
      .post('/api/v1/dataset/call_kw/res.company/search_read')
      .set('X-User-Id', String(teacherUser.id))
      .send({});
    expect(campusSafe.status).toBe(200);
  });

  it('enforces ir.rule protect_posted and exposes standalone security tables', async () => {
    // Backoffice user cannot delete a posted invoice due to ir.rule protect_posted
    const backofficeUser = store.all('res.users').find((u) => u.role === 'backoffice')!;
    const postedInv = store.all('account.move').find((m) => m.state === 'posted')!;
    const delRes = await request(app)
      .delete(`/api/v1/models/account-move/${postedInv.id}`)
      .set('X-User-Id', String(backofficeUser.id));
    expect(delRes.status).toBe(403);
    expect(delRes.body.error).toContain('Access Denied');

    // Standalone Admin endpoints return Access Rights, Record Rules, and Models
    const accessList = await request(app).get('/api/v1/models/ir-model-access').set('X-User-Id', '1');
    expect(accessList.status).toBe(200);
    expect(accessList.body.total).toBeGreaterThan(100);
    expect(accessList.body.records.length).toBe(80);

    const ruleList = await request(app).get('/api/v1/models/ir-rule').set('X-User-Id', '1');
    expect(ruleList.status).toBe(200);
    expect(ruleList.body.records.length).toBeGreaterThan(5);
  });

  it('supports configurable SMTP settings without leaking passwords and renders branded HTML emails across workflows', async () => {
    // 1. Update configurable SMTP settings via /api/v1/settings
    const saveRes = await request(app)
      .post('/api/v1/settings')
      .set('X-User-Id', '1')
      .send({
        email_provider: 'smtp',
        smtp_host: 'smtp.gmail.com',
        smtp_port: 587,
        smtp_encryption: 'starttls',
        smtp_user: 'admissions@oshwalacademy.sc.ke',
        smtp_pass: 'secret-test-password',
        smtp_from_name: 'Oshwal Academy Admissions',
      });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.settings.smtp_host).toBe('smtp.gmail.com');
    expect(saveRes.body.settings.smtp_user).toBe('admissions@oshwalacademy.sc.ke');
    // Password must never be returned in plaintext API responses or stored on store settings
    expect(saveRes.body.settings.smtp_pass).toBe('');
    expect(store.getSettings().smtp_pass).toBeUndefined();

    // 2. HTML Email preview renders institutional branding & summary cards
    const prevRes = await request(app).get('/api/v1/integrations/email/preview/fee_invoice');
    expect(prevRes.status).toBe(200);
    expect(prevRes.headers['content-type']).toContain('text/html');
    expect(prevRes.text).toContain('<!DOCTYPE html>');
    expect(prevRes.text).toContain('M-Pesa Paybill Instructions');

    // 3. Invoice send workflow logs formatted HTML email in comm.outbox
    const inv = store.all('account.move')[0];
    const sendRes = await request(app)
      .post('/api/v1/dataset/call_kw/account.move/send_invoice')
      .set('X-User-Id', '1')
      .send({ id: inv.id });
    expect(sendRes.status).toBe(200);

    // Give async fire-and-forget dispatch a short tick
    await new Promise((r) => setTimeout(r, 30));
    const emailRows = store.all('comm.outbox').filter((m) => m.channel === 'email' && m.res_model === 'account.move');
    expect(emailRows.length).toBeGreaterThanOrEqual(1);
    const latest = emailRows[emailRows.length - 1];
    expect(latest.body_html).toContain('<!DOCTYPE html>');
    expect(latest.body_html).toContain(String(inv.name));
  });

  it('hashes user passwords with scrypt, enforces login verification, and handles password setup/reset tokens', async () => {
    // 1. Create a user with an initial password
    const uRes = await request(app)
      .post('/api/v1/dataset/call_kw/res.users/web_save')
      .set('X-User-Id', '1')
      .send({
        vals: {
          name: 'Bursar Test',
          login: 'bursar.test@oshwalacademy.sc.ke',
          role: 'backoffice',
          initial_password: 'StrongPassword!23',
        },
      });
    expect(uRes.status).toBe(201);
    const createdUser = uRes.body.record;
    expect(createdUser.password_set).toBe(true);
    expect(createdUser.password_hash).toBeUndefined();
    expect(createdUser.initial_password).toBeUndefined();

    // 2. Wrong password -> 401
    const badLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ login: 'bursar.test@oshwalacademy.sc.ke', password: 'WrongPassword' });
    expect(badLogin.status).toBe(401);

    // 3. Correct password -> 200 & sanitized user
    const goodLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ login: 'bursar.test@oshwalacademy.sc.ke', password: 'StrongPassword!23' });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.user.login).toBe('bursar.test@oshwalacademy.sc.ke');
    expect(goodLogin.body.user.password_hash).toBeUndefined();

    // 4. Send Password Setup Email + Reset Token completion
    const uNoPw = await request(app)
      .post('/api/v1/dataset/call_kw/res.users/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { name: 'Teacher Invite', login: 'invite@oshwalacademy.sc.ke', role: 'faculty' } });
    expect(uNoPw.body.record.password_set).toBe(false);

    const noPwLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ login: 'invite@oshwalacademy.sc.ke', password: 'anything' });
    expect(noPwLogin.status).toBe(401);

    const resetDispatch = await request(app)
      .post('/api/v1/dataset/call_kw/res.users/send_reset_email')
      .set('X-User-Id', '1')
      .send({ id: uNoPw.body.record.id, args: { origin: 'http://localhost:5175' } });
    expect(resetDispatch.status).toBe(200);

    const rawUser = store.byId('res.users', uNoPw.body.record.id)!;
    expect(typeof rawUser.reset_token).toBe('string');

    const lanIp = detectLanIpv4();
    const expectedOrigin = resolvePublicOrigin('http://localhost:5175');
    if (lanIp) {
      expect(expectedOrigin).toBe(`http://${lanIp}:5175`);
      expect(expectedOrigin).not.toContain('localhost');
    }
    await new Promise((r) => setTimeout(r, 30));
    const outboxReset = store.all('comm.outbox').find((o) => o.to === 'invite@oshwalacademy.sc.ke' && String(o.body || '').includes(String(rawUser.reset_token)));
    expect(outboxReset).toBeDefined();
    expect(String(outboxReset?.body || '')).toContain(`${expectedOrigin}/web/reset_password?token=${encodeURIComponent(String(rawUser.reset_token))}`);

    const completeReset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: rawUser.reset_token, password: 'NewUserPass99' });
    expect(completeReset.status).toBe(200);
    expect(completeReset.body.user.password_set).toBe(true);

    const loginAfterReset = await request(app)
      .post('/api/v1/auth/login')
      .send({ login: 'invite@oshwalacademy.sc.ke', password: 'NewUserPass99' });
    expect(loginAfterReset.status).toBe(200);

    // 5. Chatter 'Send message' (comment) on res.users dispatches HTML email to outbox
    const msgRes = await request(app)
      .post('/api/v1/dataset/call_kw/mail.message/create')
      .set('X-User-Id', '1')
      .send({
        vals: {
          res_model: 'res.users',
          res_id: uNoPw.body.record.id,
          body: 'Hello Simon, welcome aboard!',
          message_type: 'comment',
        },
      });
    expect(msgRes.status).toBe(201);
    await new Promise((r) => setTimeout(r, 30));
    const chatterOutbox = store.all('comm.outbox').find((o) => o.to === 'invite@oshwalacademy.sc.ke' && String(o.body).includes('Hello Simon, welcome aboard!'));
    expect(chatterOutbox).toBeDefined();
    expect(chatterOutbox!.body_html).toContain('<!DOCTYPE html>');
  });

  it('updates module-level role permissions atomically without touching other modules', async () => {
    const createRole = await request(app)
      .post('/api/v1/models/res-users-role')
      .set('X-User-Id', '1')
      .send({ name: 'Module Matrix Teacher', code: 'ROLE-MAT-TEACHER', base_role: 'faculty', active: true });
    expect(createRole.status).toBe(201);
    const roleId = createRole.body.record.id;

    // 1. Set ONLY 'HR & Payroll' to 'none'
    const hrNone = await request(app)
      .post('/api/v1/dataset/call_kw/res.users.role/set_module_permission')
      .set('X-User-Id', '1')
      .send({ id: roleId, args: { module_group: 'HR & Payroll', level: 'none' } });
    expect(hrNone.status).toBe(200);
    expect(hrNone.body.message).toContain('HR & Payroll:');
    expect(hrNone.body.message).toContain('No Access');

    const linesAfterHrNone: any[] = hrNone.body.record.access_ids;
    const hrLines = linesAfterHrNone.filter((l) => l.module_group === 'HR & Payroll');
    const acadLines = linesAfterHrNone.filter((l) => l.module_group === 'Academics & SIS');
    expect(hrLines.length).toBeGreaterThan(10);
    expect(hrLines.every((l) => !l.perm_read && !l.perm_write && !l.perm_create && !l.perm_unlink)).toBe(true);
    // Academics & SIS must remain untouched
    expect(acadLines.some((l) => l.perm_read)).toBe(true);

    // 2. Set ONLY 'Library' to 'read' (View Only)
    const libView = await request(app)
      .post('/api/v1/dataset/call_kw/res.users.role/set_module_permission')
      .set('X-User-Id', '1')
      .send({ id: roleId, args: { module_group: 'Library', level: 'read' } });
    expect(libView.status).toBe(200);
    expect(libView.body.message).toContain('Library:');
    expect(libView.body.message).toContain('View Only');
    const libLines = libView.body.record.access_ids.filter((l: any) => l.module_group === 'Library');
    expect(libLines.length).toBeGreaterThan(3);
    expect(libLines.every((l: any) => l.perm_read && !l.perm_write && !l.perm_create && !l.perm_unlink)).toBe(true);

    // 3. Reject missing module_group defensively
    const badCall = await request(app)
      .post('/api/v1/dataset/call_kw/res.users.role/set_module_permission')
      .set('X-User-Id', '1')
      .send({ id: roleId, args: {} });
    expect(badCall.status).toBe(400);
  });

  it('verifies Faculty Simon provisioning in SIS, Teacher role RBAC matrix, and row-level privacy for payslips, leaves & tickets', async () => {
    // 1. Verify Simon exists in SIS op.faculty and hr.employee
    const facSimon = store.all('op.faculty').find((f) => f.email === 'simon24njoroge@gmail.com');
    expect(facSimon).toBeDefined();
    expect(facSimon!.first_name).toBe('Simon');
    expect(facSimon!.last_name).toBe('Njoroge');
    expect(facSimon!.emp_id).toBe(4);

    const empSimon = store.all('hr.employee').find((e) => e.work_email === 'simon24njoroge@gmail.com');
    expect(empSimon).toBeDefined();
    expect(empSimon!.name).toBe('Simon Njoroge');

    // 2. Query payslips as Simon (X-User-Id: 6) vs Admin (X-User-Id: 1)
    const simonSlips = await request(app).get('/api/v1/models/hr-payslip').set('X-User-Id', '6');
    expect(simonSlips.status).toBe(200);
    expect(simonSlips.body.records.length).toBe(1);
    expect(simonSlips.body.records[0].user_id).toBe(6);
    expect(simonSlips.body.records[0].net_wage).toBe(123720);

    const adminSlips = await request(app).get('/api/v1/models/hr-payslip').set('X-User-Id', '1');
    expect(adminSlips.status).toBe(200);
    expect(adminSlips.body.records.length).toBeGreaterThanOrEqual(2);

    // 3. Query leaves as Simon
    const simonLeaves = await request(app).get('/api/v1/models/hr-leave').set('X-User-Id', '6');
    expect(simonLeaves.status).toBe(200);
    expect(simonLeaves.body.records.length).toBe(1);
    expect(simonLeaves.body.records[0].employee_id).toBe(4);

    // 4. Query support tickets as Simon
    const simonTickets = await request(app).get('/api/v1/models/helpdesk-ticket').set('X-User-Id', '6');
    expect(simonTickets.status).toBe(200);
    expect(simonTickets.body.records.length).toBe(1);
    expect(simonTickets.body.records[0].create_uid).toBe(6);

    // 5. Verify 403 when Simon attempts to tamper with other employee leave or read financial records
    const finCheck = await request(app).get('/api/v1/models/account-move').set('X-User-Id', '6');
    expect(finCheck.status).toBe(403);

    const tamperLeave = await request(app)
      .patch('/api/v1/models/hr-leave/2')
      .set('X-User-Id', '6')
      .send({ state: 'refuse' });
    expect(tamperLeave.status).toBe(403);
  });

  it('parses and embeds educational YouTube video URLs across courses, modules and digital library with privacy player', () => {
    // 1. Test YouTube URL parser with watch?v=, youtu.be, embed, shorts, and full iframe tags
    expect(getYouTubeEmbedUrl('https://www.youtube.com/watch?v=kKKM8Y-u7ds')).toBe('https://www.youtube-nocookie.com/embed/kKKM8Y-u7ds');
    expect(getYouTubeEmbedUrl('https://youtu.be/kKKM8Y-u7ds?t=15')).toBe('https://www.youtube-nocookie.com/embed/kKKM8Y-u7ds');
    expect(getYouTubeEmbedUrl('https://www.youtube.com/embed/kKKM8Y-u7ds')).toBe('https://www.youtube-nocookie.com/embed/kKKM8Y-u7ds');
    expect(getYouTubeEmbedUrl('https://www.youtube.com/shorts/kKKM8Y-u7ds')).toBe('https://www.youtube-nocookie.com/embed/kKKM8Y-u7ds');
    expect(getYouTubeEmbedUrl('<iframe width="560" height="315" src="https://www.youtube.com/embed/kKKM8Y-u7ds" title="Physics Video"></iframe>'))
      .toBe('https://www.youtube-nocookie.com/embed/kKKM8Y-u7ds');
    expect(getYouTubeEmbedUrl('https://example.com/not-youtube')).toBeNull();
    expect(getYouTubeEmbedUrl('')).toBeNull();
    expect(getYouTubeEmbedUrl(undefined)).toBeNull();

    // 2. Verify seeded op.course.module video URLs
    const seededVideos = store.all('op.course.module').filter((m) => m.module_category === 'video');
    expect(seededVideos.length).toBeGreaterThanOrEqual(2);
    for (const v of seededVideos) {
      expect(v.video_type).toBe('url');
      expect(getYouTubeEmbedUrl(v.video_url)).toBeTruthy();
      expect(getYouTubeEmbedUrl(v.video_url)).toContain('https://www.youtube-nocookie.com/embed/');
    }
  });

  it('marks lesson quizzes server-side, hides answer keys from learners, and recomputes LMS progress over all lessons', async () => {
    // Pure grading rules
    expect(gradeQuestion({ que_type: 'optional', answer: 'm/s²', mark: 5 }, 'M/S²').correct).toBe(true);
    expect(gradeQuestion({ que_type: 'numeric', answer: '42', mark: 4 }, '42.0').correct).toBe(true);
    expect(gradeQuestion({ que_type: 'numeric', answer: '42', mark: 4 }, '').correct).toBe(false);
    expect(gradeQuestion({ que_type: 'multiple_choice', answer: 'A, C', mark: 4 }, ['C', 'A']).correct).toBe(true);
    expect(gradeQuestion({ que_type: 'multiple_choice', answer: 'A, C', mark: 4 }, ['A']).correct).toBe(false);
    expect(gradeQuestion({ que_type: 'descriptive', answer: '', mark: 4 }, 'essay').correct).toBeNull();
    expect(gradeQuestion({ que_type: 'blank', answer: '', mark: 4 }, 'anything').correct).toBeNull(); // no key => never auto-awarded

    const student = store.all('res.users').find((u) => u.role === 'student')!;
    const quiz = store.all('op.quiz')[0];
    const lines = store.all('op.quiz.line').filter((l) => Number(l.quiz_id) === quiz.id);
    expect(lines.length).toBeGreaterThan(0);

    // Learners never receive the answer key
    const read = await request(app)
      .post('/api/v1/dataset/call_kw/op.quiz.line/search_read')
      .set('X-User-Id', String(student.id))
      .send({ all_companies: true, domain: { quiz_id: quiz.id } });
    expect(read.status).toBe(200);
    expect(read.body.records.length).toBe(lines.length);
    expect(read.body.records.every((r: any) => !('answer' in r))).toBe(true);

    // Server marks the attempt from the stored key
    const answers = Object.fromEntries(lines.map((l) => [l.id, String(l.que_type) === 'multiple_choice' ? String(l.answer).split(',').map((s) => s.trim()) : l.answer]));
    const sub = await request(app)
      .post('/api/v1/dataset/call_kw/op.quiz/submit_attempt')
      .set('X-User-Id', String(student.id))
      .send({ id: quiz.id, args: { answers, pass_percentage: 50 } });
    expect(sub.status).toBe(200);
    expect(sub.body.data.pct).toBe(100);
    expect(sub.body.data.passed).toBe(true);
    const result = store.byId('op.quiz.result', sub.body.data.result_id)!;
    expect(result.state).toBe('done');
    expect(store.all('op.quiz.result.line').filter((l) => Number(l.result_id) === result.id).length).toBe(lines.length);

    // Progress counts lessons added after enrollment
    const course = store.all('op.course').find((c) => store.all('op.course.module').some((m) => Number(m.course_id) === c.id))!;
    const chapter = store.create('op.course.module', { name: 'Chapter 1 — Forces', course_id: course.id, is_module: true, sequence: 1, is_published: true, company_id: course.company_id });
    const enr = await request(app)
      .post('/api/v1/dataset/call_kw/op.course/enroll_learner')
      .set('X-User-Id', '1')
      .send({ id: course.id, args: { user_id: student.id } });
    expect(enr.status).toBe(200);
    const enrollmentId = enr.body.record.id;
    // Chapter headings are not lessons: no enrollment line, and they never count towards progress
    expect(store.all('op.course.enrollment.line').some((l) => Number(l.enrollment_id) === enrollmentId && Number(l.module_id) === chapter.id)).toBe(false);
    const late = store.create('op.course.module', { name: 'Late lesson', course_id: course.id, module_category: 'article', is_published: true, company_id: course.company_id });
    const encLines = store.all('op.course.enrollment.line').filter((l) => Number(l.enrollment_id) === enrollmentId);
    for (const l of encLines) store.write('op.course.enrollment.line', l.id, { is_completed: true });
    expect(Number(store.byId('op.course.enrollment', enrollmentId)!.progress)).toBeLessThan(100);
    store.create('op.course.enrollment.line', { enrollment_id: enrollmentId, module_id: late.id, is_completed: true, company_id: course.company_id });
    expect(Number(store.byId('op.course.enrollment', enrollmentId)!.progress)).toBe(100);
  });

  it('auto-populates stream roster, syncs approved leave to Excused, and enforces mutual exclusivity on attendance lines', async () => {
    const batch = store.all('op.batch').find((b) => store.all('op.student').some((s) => Number(s.batch_id) === b.id))!;
    const streamStudents = store.all('op.student').filter((s) => Number(s.batch_id) === batch.id && !s.alumni_boolean);
    expect(streamStudents.length).toBeGreaterThan(0);

    // Approve a student leave request overlapping 2026-09-14
    const targetStu = streamStudents[0];
    const leave = store.create('student.leave.request', {
      student_id: targetStu.id,
      start_date: '2026-09-14',
      end_date: '2026-09-16',
      reason: 'Medical appointment',
      state: 'draft',
      company_id: targetStu.company_id,
    });
    const approveRes = await request(app)
      .post('/api/v1/dataset/call_kw/student.leave.request/action_approve')
      .set('X-User-Id', '1')
      .send({ id: leave.id });
    expect(approveRes.status).toBe(200);

    // Open roll-call sheet for 2026-09-14 via Rapid Roll-Call endpoint
    const openRes = await request(app)
      .post('/api/v1/attendance/roll-call-open')
      .set('X-User-Id', '1')
      .send({ batch_id: batch.id, date: '2026-09-14' });
    expect(openRes.status).toBe(200);
    expect(openRes.body.lines.length).toBe(streamStudents.length);

    const leaveLine = openRes.body.lines.find((l: any) => Number(l.student_id) === targetStu.id);
    expect(leaveLine.excused).toBe(true);
    expect(leaveLine.present).toBe(false);
    expect(leaveLine.absent).toBe(false);

    // Mutual exclusivity: marking line Absent clears excused/present/late
    const wRes = await request(app)
      .post('/api/v1/dataset/call_kw/op.attendance.line/write')
      .set('X-User-Id', '1')
      .send({ id: leaveLine.id, vals: { absent: true } });
    expect(wRes.status).toBe(200);
    const updatedLine = store.byId('op.attendance.line', leaveLine.id)!;
    expect(updatedLine.absent).toBe(true);
    expect(updatedLine.excused).toBe(false);
    expect(updatedLine.present).toBe(false);
    expect(updatedLine.late).toBe(false);
  });

  it('routes kiosk check-ins by stream & date, deduplicates re-scans, and applies configurable late cut-off', async () => {
    const stu = store.all('op.student').find((s) => s.batch_id && s.pin)!;
    const earlyRes = await request(app)
      .post('/api/v1/attendance/kiosk-checkin')
      .send({ pin: stu.pin, date: '2026-09-15', check_in_time: '07:45' });
    expect(earlyRes.status).toBe(200);
    expect(earlyRes.body.status).toBe('present');
    expect(Number(earlyRes.body.sheet.batch_id)).toBe(Number(stu.batch_id));

    const sheetId = earlyRes.body.sheet.id;
    const countBefore = store.all('op.attendance.line').filter((l) => Number(l.attendance_id) === sheetId && Number(l.student_id) === stu.id).length;
    expect(countBefore).toBe(1);

    // Re-scan after 08:00 cut-off updates existing line in place to Late (no duplicate)
    const lateRes = await request(app)
      .post('/api/v1/attendance/kiosk-checkin')
      .send({ pin: stu.pin, date: '2026-09-15', check_in_time: '08:22' });
    expect(lateRes.status).toBe(200);
    expect(lateRes.body.status).toBe('late');
    const countAfter = store.all('op.attendance.line').filter((l) => Number(l.attendance_id) === sheetId && Number(l.student_id) === stu.id).length;
    expect(countAfter).toBe(1);
    const line = store.all('op.attendance.line').find((l) => Number(l.attendance_id) === sheetId && Number(l.student_id) === stu.id)!;
    expect(line.late).toBe(true);
    expect(line.present).toBe(false);
  });

  it('enforces assigned_stream Class Teacher RBAC scope on attendance sheets', async () => {
    const roleRes = await request(app)
      .post('/api/v1/dataset/call_kw/res.users.role/web_save')
      .set('X-User-Id', '1')
      .send({ vals: { name: 'Stream Class Teacher', code: 'ROLE-CT', base_role: 'faculty' } });
    const roleId = roleRes.body.record.id;
    const sheetModel = store.all('ir.model').find((m) => m.model === 'op.attendance.sheet')!;
    store.create('ir.rule', {
      name: 'Class Teacher — Assigned Stream Only',
      role_id: roleId,
      model_id: sheetModel.id,
      model_name: 'op.attendance.sheet',
      scope_preset: 'assigned_stream',
      perm_read: true,
      perm_write: true,
      perm_create: true,
      perm_unlink: false,
      active: true,
    });

    const batches = store.all('op.batch');
    const ownedBatch = batches[0];
    const otherBatch = store.create('op.batch', {
      name: 'Year 10 — Stream West (Same Campus)',
      code: 'Y10W-TEST',
      course_id: ownedBatch.course_id,
      company_id: ownedBatch.company_id,
    });

    const ctUser = store.create('res.users', {
      name: 'Class Teacher Test',
      login: 'ct.test@oshwalacademy.sc.ke',
      role: 'faculty',
      role_id: roleId,
      company_id: ownedBatch.company_id,
    });
    const ctFaculty = store.create('op.faculty', {
      first_name: 'Class',
      last_name: 'Teacher',
      email: 'ct.test@oshwalacademy.sc.ke',
      user_id: ctUser.id,
      company_id: ownedBatch.company_id,
    });
    store.write('op.batch', ownedBatch.id, { class_teacher_id: ctFaculty.id });

    const otherSheet = store.create('op.attendance.sheet', {
      name: 'OTHER-STREAM-SHEET',
      batch_id: otherBatch.id,
      course_id: otherBatch.course_id,
      attendance_date: '2026-09-18',
      state: 'start',
      company_id: otherBatch.company_id,
    });

    const blocked = await request(app)
      .post('/api/v1/dataset/call_kw/op.attendance.sheet/write')
      .set('X-User-Id', String(ctUser.id))
      .send({ id: otherSheet.id, vals: { state: 'done' } });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toContain('Assigned Stream');
  });

  it('resolves exam grades dynamically from op.grade.scale (Oshwal IGCSE + optional KNEC CBC/KCSE presets) and promotes students', async () => {
    // 1. Load optional KNEC CBC & KCSE presets via op.grade.scale.load_preset
    const cbcRes = await request(app)
      .post('/api/v1/dataset/call_kw/op.grade.scale/load_preset')
      .set('X-User-Id', '1')
      .send({ args: { preset: 'knec_cbc' } });
    expect(cbcRes.status).toBe(200);
    const cbcScale = cbcRes.body.record;
    expect(cbcScale.name).toContain('CBC');

    const cbcCourse = store.create('op.course', {
      name: 'Grade 7 CBC Pilot',
      code: 'CBC-G7',
      grade_scale_id: cbcScale.id,
      company_id: 1,
    });
    const exam = store.create('op.exam', { name: 'CBC Math Assessment', course_id: cbcCourse.id, total_marks: 100, min_marks: 40, company_id: 1 });
    const stu = store.all('op.student')[0];
    const att = store.create('op.exam.attendees', { exam_id: exam.id, student_id: stu.id, marks: 85, company_id: 1 });
    expect(att.grade).toContain('EE'); // Resolved from KNEC CBC scale, NOT hardcoded IGCSE '9'!

    // 2. Bulk student promotion via student.migrate.student_migrate_forward
    const fromCourse = store.byId('op.course', Number(stu.course_id)) || store.all('op.course')[0];
    const toCourse = store.all('op.course').find((c) => c.id !== fromCourse.id)!;
    const mig = store.create('student.migrate', {
      course_from_id: fromCourse.id,
      course_to_id: toCourse.id,
      date: '2026-09-20',
      company_id: stu.company_id,
    });
    const promRes = await request(app)
      .post('/api/v1/dataset/call_kw/student.migrate/student_migrate_forward')
      .set('X-User-Id', '1')
      .send({ id: mig.id });
    expect(promRes.status).toBe(200);
    expect(promRes.body.data.promotedCount).toBeGreaterThan(0);
    expect(Number(store.byId('op.student', stu.id)!.course_id)).toBe(toCourse.id);
    expect(store.all('op.student.progression').some((p) => Number(p.student_id) === stu.id && Number(p.to_course_id) === toCourse.id)).toBe(true);
  });

  it('renders Monthly Class Attendance Register HTML with Boys/Girls totals and exposes roll-call-board + absenteeism radar', async () => {
    const batch = store.all('op.batch').find((b) => store.all('op.student').some((s) => Number(s.batch_id) === b.id))!;
    await request(app)
      .post('/api/v1/attendance/roll-call-open')
      .set('X-User-Id', '1')
      .send({ batch_id: batch.id, date: '2026-09-14' });

    const htmlRes = await request(app)
      .get(`/api/v1/reports/attendance_monthly_matrix/${batch.id}/print?month=2026-09`)
      .set('X-User-Id', '1');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.text).toContain('Monthly Class Attendance Register');
    expect(htmlRes.text).toContain('Daily Present');

    const boardRes = await request(app)
      .get('/api/v1/attendance/roll-call-board?date=2026-09-14')
      .set('X-User-Id', '1');
    expect(boardRes.status).toBe(200);
    expect(Array.isArray(boardRes.body.streams)).toBe(true);
    expect(Array.isArray(boardRes.body.slots)).toBe(true);
    expect(boardRes.body.attendanceRadar).toBeDefined();

    const kpiRes = await request(app)
      .get('/api/v1/kpi/executive')
      .set('X-User-Id', '1');
    expect(kpiRes.status).toBe(200);
    expect(kpiRes.body.attendanceRadar).toBeDefined();
  });
});
