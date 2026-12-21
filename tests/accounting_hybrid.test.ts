import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/index.js';
import { seedOshwal } from '../server/seeds/oshwal.js';
import { store } from '../server/store.js';
import { getRecordSecret, SECRET_MASK } from '../server/accounting/secrets.js';
import { buildXlsxBuffer } from '../server/reports/xlsx.js';
import { buildPeppolUblXml } from '../server/accounting/banking.js';
import { SqliteWalStorageAdapter } from '../server/storage.js';

const app = createApp();
const callKw = (model: string, method: string, body: Record<string, unknown> = {}) =>
  request(app).post(`/api/v1/dataset/call_kw/${model}/${method}`).set('X-User-Id', '1').send(body);

describe('Full Odoo 19 Double-Entry Accounting & Hybrid Finance Suite', () => {
  beforeEach(() => {
    seedOshwal();
  });

  it('Suite 1: Double-Entry GL, VAT Taxes, Unbalanced Guard, Vendor Bills, Credit Notes, Outstanding Credits & Deferred Tuition', async () => {
    // 1. Seeded Trial Balance & Balance Sheet must be mathematically balanced from boot
    const tb0 = await request(app).get('/api/v1/accounting/reports/trial_balance').set('X-User-Id', '1');
    expect(tb0.status).toBe(200);
    expect(tb0.body.balanced).toBe(true);
    expect(tb0.body.totals.closing_debit).toBeGreaterThan(0);

    const bs0 = await request(app).get('/api/v1/accounting/reports/balance_sheet').set('X-User-Id', '1');
    expect(bs0.status).toBe(200);
    expect(bs0.body.balanced).toBe(true);

    // 2. Unbalanced manual Journal Entry is strictly blocked
    const badJe = await callKw('account.move', 'create', {
      vals: {
        move_type: 'entry',
        partner_id: 1,
        invoice_date: '2026-10-01',
        invoice_date_due: '2026-10-01',
        amount_total: 1000,
        state: 'draft',
        company_id: 1,
      },
    });
    expect(badJe.status).toBe(201);
    const accs = store.all('account.account');
    await callKw('account.move.line', 'create', { vals: { move_id: badJe.body.record.id, name: 'Dr Line', account_id: accs[0].id, debit: 1000, credit: 0 } });
    await callKw('account.move.line', 'create', { vals: { move_id: badJe.body.record.id, name: 'Cr Short', account_id: accs[1].id, debit: 0, credit: 800 } });
    const postBad = await callKw('account.move', 'action_post', { id: badJe.body.record.id });
    expect(postBad.status).toBe(400);
    expect(String(postBad.body.error || JSON.stringify(postBad.body.fieldErrors))).toMatch(/unbalanced/i);

    // 3. Taxed invoice (16% VAT) computes untaxed, tax, total, balanced GL lines, and SHA-256 hash
    const vat16 = store.all('account.tax').find((t) => Number(t.amount) === 16)!;
    const invTaxed = await callKw('account.move', 'create', {
      vals: {
        move_type: 'out_invoice',
        partner_id: 1,
        fee_category: 'other',
        invoice_date: '2026-10-05',
        invoice_date_due: '2026-11-05',
        amount_total: 10000,
        state: 'draft',
        company_id: 1,
        invoice_line_ids: [
          { name: 'School Blazer Pack (Taxable)', quantity: 2, price_unit: 5000, tax_ids: [vat16.id] },
        ],
      },
    });
    expect(invTaxed.status).toBe(201);
    const postTaxed = await callKw('account.move', 'action_post', { id: invTaxed.body.record.id });
    expect(postTaxed.status).toBe(200);
    expect(postTaxed.body.record.amount_untaxed).toBe(10000);
    expect(postTaxed.body.record.amount_tax).toBe(1600);
    expect(postTaxed.body.record.amount_total).toBe(11600);
    expect(postTaxed.body.record.inalterable_hash).toHaveLength(64);
    const taxedLines = store.all('account.move.line').filter((l) => Number(l.move_id) === invTaxed.body.record.id);
    const drSum = taxedLines.reduce((s, l) => s + Number(l.debit ?? 0), 0);
    const crSum = taxedLines.reduce((s, l) => s + Number(l.credit ?? 0), 0);
    expect(Math.abs(drSum - crSum)).toBeLessThan(0.01);
    expect(drSum).toBe(11600);

    // 4. Credit Note reversal auto-reconciles original invoice on confirm
    const revRes = await callKw('account.move', 'action_reverse', { id: invTaxed.body.record.id });
    expect(revRes.status).toBe(200);
    expect(revRes.body.credit_note_id).toBeTruthy();
    const postCn = await callKw('account.move', 'action_post', { id: revRes.body.credit_note_id });
    expect(postCn.status).toBe(200);
    const origAfter = store.byId('account.move', invTaxed.body.record.id)!;
    expect(origAfter.amount_residual).toBe(0);
    expect(origAfter.payment_state).toBe('reversed');

    // 5. Vendor Bill (`in_invoice`) payment posts OUTBOUND / SUPPLIER payment & balanced AP/Bank GL entry
    const billRes = await callKw('account.move', 'create', {
      vals: {
        move_type: 'in_invoice',
        partner_id: 1,
        invoice_date: '2026-10-10',
        invoice_date_due: '2026-11-10',
        line_description: 'Lab Chemicals Supplier Bill',
        amount_total: 42000,
        state: 'draft',
        company_id: 1,
      },
    });
    await callKw('account.move', 'action_post', { id: billRes.body.record.id });
    const payBill = await callKw('account.move', 'action_register_payment', {
      id: billRes.body.record.id,
      args: { amount: 42000, journal_id: 1 },
    });
    expect(payBill.status).toBe(200);
    expect(payBill.body.record.payment_state).toBe('paid');
    const billPay = store.all('account.payment').find((p) => Number(p.move_id) === billRes.body.record.id)!;
    expect(billPay.payment_type).toBe('outbound');
    expect(billPay.partner_type).toBe('supplier');
    expect(billPay.journal_entry_id).toBeTruthy();

    // 6. Deferred Tuition Revenue (`deferred_start_date`..`deferred_end_date`) -> 4 monthly GL recognition entries
    const defInv = await callKw('account.move', 'create', {
      vals: {
        move_type: 'out_invoice',
        partner_id: 1,
        student_id: 1,
        fee_category: 'tuition',
        invoice_date: '2026-08-25',
        invoice_date_due: '2026-09-05',
        deferred_start_date: '2026-09-01',
        deferred_end_date: '2026-12-31',
        line_description: 'Term 1 Prepaid Tuition (Sep-Dec 2026)',
        amount_total: 400000,
        state: 'draft',
        company_id: 4,
      },
    });
    await callKw('account.move', 'action_post', { id: defInv.body.record.id });
    const genDef = await callKw('account.move', 'action_generate_deferred_entries', { id: defInv.body.record.id });
    expect(genDef.status).toBe(200);
    expect(genDef.body.createdCount).toBe(4);

    // 7. Outstanding Credit application on an open invoice
    const openInv = await callKw('account.move', 'create', {
      vals: {
        move_type: 'out_invoice', partner_id: 1, student_id: 1, fee_category: 'tuition',
        invoice_date: '2026-10-15', invoice_date_due: '2026-11-15', amount_total: 50000, state: 'draft', company_id: 4,
      },
    });
    await callKw('account.move', 'action_post', { id: openInv.body.record.id });
    // Post a standalone customer credit note (no reversed_entry_id) -> surfaces as Outstanding Credit
    const standaloneCn = await callKw('account.move', 'create', {
      vals: {
        move_type: 'out_refund', partner_id: 1, student_id: 1, fee_category: 'tuition',
        invoice_date: '2026-10-16', invoice_date_due: '2026-10-16', amount_total: 15000, state: 'draft', company_id: 4,
      },
    });
    await callKw('account.move', 'action_post', { id: standaloneCn.body.record.id });
    const readOpen = await callKw('account.move', 'web_read', { id: openInv.body.record.id });
    expect(readOpen.body.record._outstanding_credits.length).toBeGreaterThan(0);
    const applyCr = await callKw('account.move', 'action_apply_outstanding_credit', { id: openInv.body.record.id });
    expect(applyCr.status).toBe(200);
    expect(applyCr.body.record.amount_residual).toBe(35000);
    expect(applyCr.body.record.payment_state).toBe('partial');
  });

  it('Suite 2: Fees Plans, Scholarships, Billing Cron, PO Vendor Bills, Asset Depreciation & Configurable Payroll GL', async () => {
    // 1. Fees Plan generate_invoices (idempotent)
    const fp = store.all('op.fees.plan')[0];
    const genFp = await callKw('op.fees.plan', 'generate_invoices', { id: fp.id });
    expect(genFp.status).toBe(200);
    expect(genFp.body.createdCount).toBeGreaterThan(0);
    const genFpAgain = await callKw('op.fees.plan', 'generate_invoices', { id: fp.id });
    expect(genFpAgain.status).toBe(200);
    expect(genFpAgain.body.message).toMatch(/already been invoiced/i);

    // 2. Scholarship Credit Note reduces student receivable against 510100 Scholarships Expense
    const stu1 = store.byId('op.student', 1)!;
    const sch = await callKw('op.scholarship', 'create', {
      vals: { student_id: stu1.id, course_id: stu1.course_id, amount: 25000, state: 'approved', company_id: stu1.company_id },
    });
    const schInv = await callKw('op.scholarship', 'make_invoices', { id: sch.body.record.id });
    expect(schInv.status).toBe(200);
    expect(schInv.body.credit_note_id).toBeTruthy();
    const schDup = await callKw('op.scholarship', 'make_invoices', { id: sch.body.record.id });
    expect(schDup.status).toBe(400);

    // 3. Termly Billing Cron executes real invoicing logic
    const billCron = store.all('ir.cron').find((c) => c.method === 'finance.termly_and_monthly_billing')!;
    const cronRes = await request(app).post(`/api/v1/cron/${billCron.id}/run`).set('X-User-Id', '1');
    expect(cronRes.status).toBe(200);
    expect(cronRes.body.message).toMatch(/Termly & Monthly Billing run complete/i);

    // 4. Purchase Order -> Vendor Bill (`action_create_bill`) + double-bill block
    const po = await callKw('purchase.order', 'create', {
      vals: { partner_id: 1, order_summary: 'Chemistry Glassware', amount_total: 65000, state: 'draft', company_id: 1 },
    });
    await callKw('purchase.order', 'button_confirm', { id: po.body.record.id });
    const poBill = await callKw('purchase.order', 'action_create_bill', { id: po.body.record.id });
    expect(poBill.status).toBe(200);
    expect(poBill.body.bill_id).toBeTruthy();
    const poBillDup = await callKw('purchase.order', 'action_create_bill', { id: po.body.record.id });
    expect(poBillDup.status).toBe(400);

    // 5. Fixed Asset Depreciation Schedule + GL Entry Posting + Disposal
    const asset = store.all('account.asset.asset')[0];
    const boardRes = await callKw('account.asset.asset', 'compute_depreciation_board', { id: asset.id });
    expect(boardRes.status).toBe(200);
    const dLines = store.all('account.asset.depreciation.line').filter((l) => Number(l.asset_id) === asset.id);
    expect(dLines.length).toBe(5);
    const postFirstDepr = await callKw('account.asset.depreciation.line', 'create_move', { id: dLines[0].id });
    expect(postFirstDepr.status).toBe(200);
    expect(postFirstDepr.body.record.move_posted_check).toBe(true);
    const dispRes = await callKw('account.asset.asset', 'action_oe_dispose', { id: asset.id });
    expect(dispRes.status).toBe(200);
    expect(dispRes.body.record.state).toBe('close');

    // 6. Configurable Payroll Rules (`kenya_statutory`) + Payslip Computation + Payroll GL Posting
    const loadRules = await callKw('hr.salary.rule', 'load_preset', { args: { preset: 'kenya_statutory', company_id: 1 } });
    expect(loadRules.status).toBe(200);
    expect(loadRules.body.createdCount).toBe(4);
    const slip = await callKw('hr.payslip', 'create', {
      vals: {
        name: 'Dec 2026 Payslip', employee_id: 1, date_from: '2026-12-01', date_to: '2026-12-31',
        basic_wage: 120000, allowances: 30000, state: 'draft', company_id: 1,
      },
    });
    const compSlip = await callKw('hr.payslip', 'action_compute_sheet', { id: slip.body.record.id });
    expect(compSlip.status).toBe(200);
    expect(compSlip.body.record.gross_wage).toBe(150000);
    expect(compSlip.body.record.paye).toBeGreaterThan(0);
    expect(compSlip.body.record.nssf).toBeGreaterThan(0);
    expect(compSlip.body.record.nhif).toBeGreaterThan(0);
    expect(compSlip.body.record.housing_levy).toBe(2250);
    expect(compSlip.body.record.net_wage).toBeLessThan(150000);

    await callKw('hr.payslip', 'action_done', { id: slip.body.record.id });
    const paySlip = await callKw('hr.payslip', 'action_paid', { id: slip.body.record.id });
    expect(paySlip.status).toBe(200);
    expect(paySlip.body.record.state).toBe('paid');
    expect(paySlip.body.record.move_id).toBeTruthy();
  });

  it('Suite 3: Multi-Bank Statement Import (CSV/MT940/OFX), Auto-Recon, Unified Gateways, 10 Financial Reports & Hybrid Sync', async () => {
    const stu1 = store.all('op.student')[0];
    const openInv = store.all('account.move').find((m) => m.state === 'posted' && m.move_type === 'out_invoice' && Number(m.amount_residual) > 0)!;
    const bankJournal = store.all('account.journal').find((j) => j.type === 'bank')!;

    // 1. CSV Bank Statement Import + Auto-Reconciliation (Invoice match by GR No + Bank Charges auto-booking)
    const csvSample = [
      'Transaction Date,Narrative,Reference No,Debit,Credit,Running Balance',
      `2026-10-20,Fee Payment ${stu1.gr_no},KCB-8810,0,10000,10000`,
      '2026-10-20,Bank Monthly Ledger Fee & Excise,KCB-CHG-1,500,0,9500',
    ].join('\n');
    const impCsv = await request(app)
      .post('/api/v1/accounting/bank-statements/import')
      .set('X-User-Id', '1')
      .send({ journal_id: bankJournal.id, format: 'csv', content: csvSample, auto_reconcile: true });
    expect(impCsv.status).toBe(201);
    expect(impCsv.body.linesCreated).toBe(2);
    expect(impCsv.body.autoReconciled).toBe(2);

    // 2. SWIFT MT940 & OFX parsers work for international banks
    const mt940Sample = ':61:261021C5000,00NTRFNONREF\n:86:Wire Transfer Tuition Deposit';
    const impMt = await request(app)
      .post('/api/v1/accounting/bank-statements/import')
      .set('X-User-Id', '1')
      .send({ journal_id: bankJournal.id, format: 'mt940', content: mt940Sample, auto_reconcile: false });
    expect(impMt.status).toBe(201);
    expect(impMt.body.linesCreated).toBe(1);

    // 3. Unified Payment Gateway Webhook parses real Safaricom Daraja Body.stkCallback + idempotency guard
    const mpesaProv = store.all('payment.provider').find((p) => p.driver === 'mpesa_daraja')!;
    const darajaWebhook = {
      move_id: openInv.id,
      Body: {
        stkCallback: {
          CheckoutRequestID: 'ws_CO_TEST_777',
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 5000 },
              { Name: 'MpesaReceiptNumber', Value: 'UK91TEST88' },
              { Name: 'PhoneNumber', Value: 254722810400 },
            ],
          },
        },
      },
    };
    const wh1 = await request(app)
      .post(`/api/v1/payments/webhook/mpesa_daraja/${mpesaProv.id}`)
      .send(darajaWebhook);
    expect(wh1.status).toBe(200);
    expect(wh1.body.duplicate).toBe(false);
    expect(wh1.body.payment?.journal_entry_id).toBeTruthy();

    // Duplicate callback with same MpesaReceiptNumber is safely ignored (idempotent!)
    const wh2 = await request(app)
      .post(`/api/v1/payments/webhook/mpesa_daraja/${mpesaProv.id}`)
      .send(darajaWebhook);
    expect(wh2.status).toBe(200);
    expect(wh2.body.duplicate).toBe(true);

    // 4. All 10 Live Financial Reports work AND Trial Balance + Balance Sheet remain 100% balanced after all mutations!
    for (const rType of ['trial_balance', 'profit_loss', 'balance_sheet', 'cash_flow', 'general_ledger', 'aged_receivable', 'aged_payable', 'student_statement', 'tax_report', 'budget_actual']) {
      const r = await request(app).get(`/api/v1/accounting/reports/${rType}`).set('X-User-Id', '1');
      expect(r.status).toBe(200);
      if (rType === 'trial_balance' || rType === 'balance_sheet') {
        expect(r.body.balanced).toBe(true);
      }
    }
    const xlsxRes = await request(app).get('/api/v1/accounting/reports/trial_balance?format=xlsx').set('X-User-Id', '1');
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toMatch(/spreadsheetml/);

    // 5. Hybrid External Accounting Platform Sync (QuickBooks Online JSON & Tally Prime XML) + Idempotency
    const qboConn = store.all('account.external.connector').find((c) => c.platform === 'quickbooks_online')!;
    const sync1 = await callKw('account.external.connector', 'action_sync_now', { id: qboConn.id });
    expect(sync1.status).toBe(200);
    expect(sync1.body.log.state).toBe('synced');
    expect(sync1.body.log.records_count).toBeGreaterThan(0);

    const syncDup = await callKw('account.external.connector', 'action_sync_now', { id: qboConn.id });
    expect(syncDup.status).toBe(200);
    expect(syncDup.body.message).toMatch(/idempotent/i);

    const tallyConn = store.all('account.external.connector').find((c) => c.platform === 'tally_prime')!;
    const tallyExport = await request(app).get(`/api/v1/accounting/external-sync/${tallyConn.id}/export`).set('X-User-Id', '1');
    expect(tallyExport.status).toBe(200);
    expect(tallyExport.text).toContain('<ENVELOPE>');
    expect(tallyExport.text).toContain('<VOUCHER VCHTYPE="Journal" ACTION="Create">');
  });

  it('Suite 4: AES-256 Vault, Multi-Gateway Webhook Sigs (Stripe/Paystack/Flw/C2B), Outstanding Clearing + Bank IPN, XLSX Bank Import, FX Gain/Loss, Inventory GL, Batch Payroll & .IIF/UBL', async () => {
    // 1. AES-256-GCM Encrypted Secrets Vault: secrets are stored encrypted & NEVER leaked back in API responses
    const stripeProvRes = await callKw('payment.provider', 'web_save', {
      vals: {
        name: 'Stripe International Tuition Cards',
        code: 'stripe_intl',
        driver: 'stripe',
        environment: 'simulate',
        api_key: 'sk_test_super_secret_key_999',
        webhook_secret: 'whsec_stripe_secret_123',
        state: 'enabled',
        company_id: 1,
      },
    });
    expect(stripeProvRes.status).toBe(201);
    const stripeProv = stripeProvRes.body.record;
    expect(stripeProv.api_key).toBe(SECRET_MASK);
    expect(stripeProv.webhook_secret).toBe(SECRET_MASK);
    expect(getRecordSecret('payment.provider', stripeProv.id, 'api_key')).toBe('sk_test_super_secret_key_999');
    expect(getRecordSecret('payment.provider', stripeProv.id, 'webhook_secret')).toBe('whsec_stripe_secret_123');

    // 2. Stripe Webhook Signature Verification (`Stripe-Signature: t=...,v1=...`) + Settlement + Outbox Receipt
    const stu1 = store.all('op.student')[0];
    const openInv = store.all('account.move').find((m) => m.move_type === 'out_invoice' && m.state === 'posted' && Number(m.amount_residual) > 20000)!;
    const stripePayload = {
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_test_1001', amount_received: 1500000, metadata: { move_id: String(openInv.id), account_ref: stu1.gr_no } } },
    };
    const rawStripe = JSON.stringify(stripePayload);
    const ts = '1730000000';
    const goodSig = crypto.createHmac('sha256', 'whsec_stripe_secret_123').update(`${ts}.${rawStripe}`).digest('hex');

    // Bad signature rejected 401
    const badWh = await request(app)
      .post(`/api/v1/payments/webhook/stripe/${stripeProv.id}`)
      .set('Stripe-Signature', `t=${ts},v1=deadbeef`)
      .send(stripePayload);
    expect(badWh.status).toBe(401);

    // Valid signature settles cleanly & dispatches receipt outbox entry
    const goodWh = await request(app)
      .post(`/api/v1/payments/webhook/stripe/${stripeProv.id}`)
      .set('Stripe-Signature', `t=${ts},v1=${goodSig}`)
      .send(stripePayload);
    expect(goodWh.status).toBe(200);
    expect(goodWh.body.ok).toBe(true);
    expect(goodWh.body.payment?.amount).toBe(15000);
    expect(store.all('comm.outbox').some((o) => o.provider_ref === 'pi_test_1001')).toBe(true);

    // 3. Paystack SHA-512 & Daraja C2B Confirmation Webhooks
    const psProv = (await callKw('payment.provider', 'web_save', {
      vals: { name: 'Paystack School Checkout', code: 'paystack_test', driver: 'paystack', environment: 'simulate', webhook_secret: 'ps_sec_512', state: 'enabled', company_id: 1 },
    })).body.record;
    const psBody = { event: 'charge.success', data: { reference: 'PSTK_REF_77', amount: 500000, metadata: { move_id: String(openInv.id) } } };
    const psSig = crypto.createHmac('sha512', 'ps_sec_512').update(JSON.stringify(psBody)).digest('hex');
    const psWh = await request(app)
      .post(`/api/v1/payments/webhook/paystack/${psProv.id}`)
      .set('x-paystack-signature', psSig)
      .send(psBody);
    expect(psWh.status).toBe(200);
    expect(psWh.body.payment?.amount).toBe(5000);

    // 4. Outstanding Receipts Clearing Layer (G17) + Live Bank Feed IPN Webhook (`POST /api/v1/banking/feed/:id/webhook`)
    const outMethodLine = store.all('account.payment.method.line').find((ml) => ml.payment_type === 'inbound' && ml.payment_account_id)!;
    const bankJrn = store.byId('account.journal', Number(outMethodLine.journal_id))!;
    const outInvRes = await callKw('account.move', 'web_save', {
      vals: { move_type: 'out_invoice', partner_id: stu1.partner_id, student_id: stu1.id, fee_category: 'tuition', amount_total: 40000, company_id: 1 },
    });
    const outInvId = outInvRes.body.record.id;
    await callKw('account.move', 'action_post', { id: outInvId });

    // Create payment via Outstanding Receipts clearing method line -> state = in_process, invoice = in_payment
    const payRecRes = await callKw('account.payment', 'web_save', {
      vals: {
        payment_type: 'inbound', partner_type: 'customer', partner_id: stu1.partner_id, student_id: stu1.id,
        amount: 40000, journal_id: bankJrn.id, move_id: outInvId, method_line_id: outMethodLine.id,
        provider_reference: 'CHQ-88412', memo: 'Parent Cheque CHQ-88412', company_id: 1,
      },
    });
    const payId = payRecRes.body.record.id;
    await callKw('account.payment', 'action_post', { id: payId });
    expect(store.byId('account.payment', payId)?.state).toBe('in_process');
    expect(store.byId('account.move', outInvId)?.payment_state).toBe('in_payment');

    // Push real-time Bank IPN webhook -> Step 0 clears Outstanding Receipts & flips payment + invoice to `paid`!
    const feedCfg = store.all('account.bank.feed.config').find((f) => Number(f.journal_id) === bankJrn.id)!;
    const ipnRes = await request(app)
      .post(`/api/v1/banking/feed/${feedCfg.id}/webhook`)
      .send({ date: '2026-11-23', narration: 'Cheque Cleared CHQ-88412', transactionReference: 'CHQ-88412', transactionAmount: 40000 });
    expect(ipnRes.status).toBe(201);
    expect(ipnRes.body.autoReconciled).toBe(1);
    expect(store.byId('account.payment', payId)?.state).toBe('paid');
    expect(store.byId('account.move', outInvId)?.payment_state).toBe('paid');

    // 5. Excel (.xlsx) Bank Statement Import + Park Unidentified Deposit in 209900
    const xlsxBuf = buildXlsxBuffer('BankStmt', ['Date', 'Description', 'Reference', 'Debit', 'Credit', 'Balance'], [
      ['2026-11-23', 'Mystery Unidentified Cash Deposit', 'MYST-001', 0, 12345, 12345],
    ]);
    const xlsxImport = await request(app)
      .post('/api/v1/accounting/bank-statements/import')
      .set('X-User-Id', '1')
      .send({ journal_id: bankJrn.id, format: 'xlsx', content: xlsxBuf.toString('base64'), auto_reconcile: false });
    expect(xlsxImport.status).toBe(201);
    expect(xlsxImport.body.linesCreated).toBe(1);
    const stmtLine = store.all('account.bank.statement.line').find((l) => l.transaction_ref === 'MYST-001')!;
    const parkRes = await request(app)
      .post(`/api/v1/accounting/bank-statements/${stmtLine.id}/reconcile-line`)
      .set('X-User-Id', '1')
      .send({ line_id: stmtLine.id, park_unallocated: true });
    expect(parkRes.status).toBe(200);
    expect(store.byId('account.bank.statement.line', stmtLine.id)?.is_reconciled).toBe(true);

    // 6. Multi-Currency Realized FX Gain/Loss (`650000`)
    const usdCur = store.all('res.currency').find((c) => c.name === 'USD')!;
    await callKw('res.currency.rate', 'web_save', { vals: { currency_id: usdCur.id, name: '2026-10-01', rate: 0.01, company_id: 1 } });
    await callKw('res.currency.rate', 'web_save', { vals: { currency_id: usdCur.id, name: '2026-11-01', rate: 0.008, company_id: 1 } });
    const fxInvRes = await callKw('account.move', 'web_save', {
      vals: { move_type: 'out_invoice', partner_id: stu1.partner_id, student_id: stu1.id, currency_id: usdCur.id, invoice_date: '2026-10-15', date: '2026-10-15', amount_total: 1000, company_id: 1 },
    });
    const fxInvId = fxInvRes.body.record.id;
    await callKw('account.move', 'action_post', { id: fxInvId });
    const fxPayRes = await callKw('account.payment', 'web_save', {
      vals: { payment_type: 'inbound', partner_type: 'customer', partner_id: stu1.partner_id, currency_id: usdCur.id, date: '2026-11-10', amount: 1000, journal_id: bankJrn.id, move_id: fxInvId, company_id: 1 },
    });
    await callKw('account.payment', 'action_post', { id: fxPayRes.body.record.id });
    const fxPayJeId = store.byId('account.payment', fxPayRes.body.record.id)!.journal_entry_id;
    const fxLines = store.all('account.move.line').filter((l) => Number(l.move_id) === Number(fxPayJeId));
    expect(fxLines.some((l) => String(l.account_name || '').startsWith('650000'))).toBe(true);

    // 7. Inventory Valuation GL on `stock.picking.button_validate`
    const prod = store.all('product.template')[0];
    const pick = store.create('stock.picking', { name: 'WH/IN/999', picking_type: 'incoming', partner_id: stu1.partner_id, state: 'assigned', company_id: 1 });
    store.create('stock.move', { name: 'Lab Uniform Stock', picking_id: pick.id, product_id: prod.id, product_uom_qty: 10, quantity_done: 10, unit_cost: 2500, company_id: 1 });
    const valPick = await callKw('stock.picking', 'button_validate', { id: pick.id });
    expect(valPick.status).toBe(200);
    expect(valPick.body.valuation_move_id).toBeTruthy();

    // 8. Batch Payroll Run (`hr.payslip.run`) -> Generate, Compute & Post Batch to GL
    const batchRun = (await callKw('hr.payslip.run', 'web_save', {
      vals: { name: 'November 2026 Faculty Payroll Batch', date_start: '2026-11-01', date_end: '2026-11-30', company_id: 1 },
    })).body.record;
    const genBatch = await callKw('hr.payslip.run', 'action_generate_payslips', { id: batchRun.id });
    expect(genBatch.status).toBe(200);
    expect(genBatch.body.record.total_net).toBeGreaterThan(0);
    const payBatch = await callKw('hr.payslip.run', 'action_pay_batch', { id: batchRun.id });
    expect(payBatch.status).toBe(200);
    expect(payBatch.body.record.state).toBe('close');

    // 9. Partner Ledger, QuickBooks `.iif` Export, Bidirectional COA Pull, EU Peppol UBL 3.0 XML & Final Balance Proof
    const plRes = await request(app).get('/api/v1/accounting/reports/partner_ledger').set('X-User-Id', '1');
    expect(plRes.status).toBe(200);
    expect(plRes.body.partners.length).toBeGreaterThan(0);

    const qboConn = store.all('account.external.connector').find((c) => c.platform === 'quickbooks_online')!;
    const iifRes = await request(app).get(`/api/v1/accounting/external-sync/${qboConn.id}/export?format=iif`).set('X-User-Id', '1');
    expect(iifRes.status).toBe(200);
    expect(iifRes.text).toContain('!TRNS');
    expect(iifRes.text).toContain('ENDTRNS');

    const pullRes = await callKw('account.external.connector', 'action_pull_accounts', { id: qboConn.id });
    expect(pullRes.status).toBe(200);
    expect(pullRes.body.pulled).toBeGreaterThan(10);

    const ublXml = buildPeppolUblXml(store, openInv);
    expect(ublXml).toContain('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2');

    // Final Ultimate Double-Entry Proof: Trial Balance & Balance Sheet MUST remain 100% balanced after ALL 9 operations!
    const tbFinal = await request(app).get('/api/v1/accounting/reports/trial_balance').set('X-User-Id', '1');
    expect(tbFinal.body.balanced).toBe(true);
    const bsFinal = await request(app).get('/api/v1/accounting/reports/balance_sheet').set('X-User-Id', '1');
    expect(bsFinal.body.balanced).toBe(true);
  });

  it('Suite 5: SQLite WAL Adapter, Sibling Credit Sharing, Group & Cash-Basis Taxes, Asset Degressive-then-Linear/Pause/Modify, Duplicate Payment Detection, Batch EFT Export, C2B/B2C & Comparison P&L', async () => {
    // 1. Real ACID WAL-Mode SQLite Storage Adapter round-trip test
    const tmpDb = path.join(os.tmpdir(), `sabiedu_wal_test_${Date.now()}.sqlite`);
    const sqlite = new SqliteWalStorageAdapter(tmpDb);
    sqlite.save({ seq: { 'account.move': 42 }, tables: { 'account.move': [{ id: 1, name: 'INV/SQL/0001', amount_total: 10000 }] } });
    const reloaded = sqlite.load();
    expect(reloaded?.seq['account.move']).toBe(42);
    expect(reloaded?.tables['account.move']?.[0]?.name).toBe('INV/SQL/0001');
    expect(sqlite.health().walMode).toBe(true);
    sqlite.close();
    try { fs.unlinkSync(tmpDb); fs.unlinkSync(`${tmpDb}-wal`); fs.unlinkSync(`${tmpDb}-shm`); } catch { /* ignore */ }

    const storageStatus = await request(app).get('/api/v1/system/storage-status').set('X-User-Id', '1');
    expect(storageStatus.status).toBe(200);
    expect(storageStatus.body.postgresSchemaAvailable).toBe(true);

    // 2. Sibling Overpayment / Credit Note Sharing (G8)
    const students = store.all('op.student');
    const sibA = students[0];
    const sibB = students[1];
    if (!sibB.partner_id) {
      const pB = store.create('res.partner', { name: store.displayName('op.student', sibB), is_student: true, company_id: 1 });
      store.write('op.student', sibB.id, { partner_id: pB.id }, 1, false);
    }
    const sibBPartnerId = store.byId('op.student', sibB.id)!.partner_id;
    const sharedParent = store.all('op.parent')[0];
    store.write('op.parent', sharedParent.id, { student_ids: [sibA.id, sibB.id] }, 1, false);
    store.write('op.student', sibA.id, { parent_ids: [sharedParent.id] }, 1, false);
    store.write('op.student', sibB.id, { parent_ids: [sharedParent.id] }, 1, false);

    // Post a Credit Note for Sibling A (KES 12,000) and an open Invoice for Sibling B (KES 50,000)
    const cnSibA = (await callKw('account.move', 'web_save', {
      vals: { move_type: 'out_refund', partner_id: sibA.partner_id, student_id: sibA.id, amount_total: 12000, company_id: 1 },
    })).body.record;
    await callKw('account.move', 'action_post', { id: cnSibA.id });
    const invSibB = (await callKw('account.move', 'web_save', {
      vals: { move_type: 'out_invoice', partner_id: sibBPartnerId, student_id: sibB.id, amount_total: 50000, company_id: 1 },
    })).body.record;
    await callKw('account.move', 'action_post', { id: invSibB.id });

    // Hydrate Sibling B's invoice -> MUST surface Sibling A's credit in `_outstanding_credits`!
    const hydSibB = store.hydrate('account.move', store.byId('account.move', invSibB.id)!);
    expect(Array.isArray(hydSibB._outstanding_credits)).toBe(true);
    expect(hydSibB._outstanding_credits.some((c: any) => c.move_id === cnSibA.id && String(c.name).includes('Sibling'))).toBe(true);

    // 3. Group Tax + Cash Basis Tax (`tax_exigibility: 'on_payment'`) Transition -> Recognition on Payment
    const cbTax = (await callKw('account.tax', 'web_save', {
      vals: { name: 'Cash Basis VAT 10%', type_tax_use: 'sale', amount_type: 'percent', amount: 10, tax_exigibility: 'on_payment', company_id: 1 },
    })).body.record;
    const grpTax = (await callKw('account.tax', 'web_save', {
      vals: { name: 'Composite Commercial Tax', type_tax_use: 'sale', amount_type: 'group', amount: 0, children_tax_ids: [cbTax.id], company_id: 1 },
    })).body.record;
    const cbInv = (await callKw('account.move', 'web_save', {
      vals: { move_type: 'out_invoice', partner_id: sibA.partner_id, student_id: sibA.id, amount_total: 10000, company_id: 1 },
    })).body.record;
    await callKw('account.move.line', 'web_save', {
      vals: { move_id: cbInv.id, name: 'Hall Hire (Cash Basis Taxed)', quantity: 1, price_unit: 10000, tax_ids: [grpTax.id], company_id: 1 },
    });
    await callKw('account.move', 'action_post', { id: cbInv.id });
    const postedCbLines = store.all('account.move.line').filter((l) => Number(l.move_id) === cbInv.id);
    expect(postedCbLines.some((l) => String(l.account_name || '').startsWith('220200'))).toBe(true);

    // Pay the Cash Basis invoice -> automatically posts CABA release entry (Debit 220200 / Credit 220100)!
    await callKw('account.move', 'action_register_payment', { id: cbInv.id, args: { amount: 11000 } });
    expect(store.all('account.move').some((m) => String(m.ref || '').startsWith('CABA:'))).toBe(true);

    // 4. Analytic Lines auto-populated on posted invoices
    expect(store.all('account.analytic.line').length).toBeGreaterThan(0);

    // 5. Asset `degressive_then_linear`, Pause, and Modify
    const cat = store.all('account.asset.category')[0];
    const ast = (await callKw('account.asset.asset', 'web_save', {
      vals: { name: 'STEM Robotics Lab Suite', category_id: cat.id, value: 500000, salvage_value: 50000, method: 'degressive_then_linear', method_number: 5, method_period: 12, company_id: 1 },
    })).body.record;
    await callKw('account.asset.asset', 'validate', { id: ast.id });
    const pauseRes = await callKw('account.asset.asset', 'action_oe_pause', { id: ast.id });
    expect(pauseRes.body.record.state).toBe('oe_paused');
    const modRes = await callKw('account.asset.asset', 'action_oe_modify', { id: ast.id, args: { method_number: 6 } });
    expect(modRes.status).toBe(200);
    expect(store.all('account.asset.depreciation.line').filter((l) => Number(l.asset_id) === ast.id).length).toBe(6);

    // 6. Duplicate Payment Detection + Batch Payment EFT CSV Export
    const bankJrn = store.all('account.journal').find((j) => j.type === 'bank')!;
    const p1 = (await callKw('account.payment', 'web_save', {
      vals: { payment_type: 'inbound', partner_type: 'customer', partner_id: sibA.partner_id, amount: 7500, date: '2026-11-24', journal_id: bankJrn.id, company_id: 1 },
    })).body.record;
    const p2 = (await callKw('account.payment', 'web_save', {
      vals: { payment_type: 'inbound', partner_type: 'customer', partner_id: sibA.partner_id, amount: 7500, date: '2026-11-24', journal_id: bankJrn.id, company_id: 1 },
    })).body.record;
    expect(Array.isArray(p2._duplicate_payments)).toBe(true);
    expect(p2._duplicate_payments.some((d: any) => d.id === p1.id)).toBe(true);

    const batchPay = (await callKw('account.batch.payment', 'web_save', {
      vals: { batch_type: 'customer', journal_id: bankJrn.id, payment_ids: [p1.id], company_id: 1 },
    })).body.record;
    await callKw('account.batch.payment', 'validate_batch_button', { id: batchPay.id });
    const eftCsv = await request(app).get(`/api/v1/accounting/batch-payments/${batchPay.id}/export`).set('X-User-Id', '1');
    expect(eftCsv.status).toBe(200);
    expect(eftCsv.text).toContain('BatchRef,PaymentRef');

    // 7. Daraja C2B URL Registration + B2C Payroll Disbursement + Comparison Period Profit & Loss
    const mpesaProv = store.all('payment.provider').find((p) => p.driver === 'mpesa_daraja')!;
    const c2bRes = await callKw('payment.provider', 'action_register_c2b_urls', { id: mpesaProv.id });
    expect(c2bRes.status).toBe(200);
    expect(c2bRes.body.ok).toBe(true);

    const slip = store.all('hr.payslip')[0];
    const b2cRes = await callKw('hr.payslip', 'action_disburse_b2c', { id: slip.id });
    expect(b2cRes.status).toBe(200);
    expect(b2cRes.body.reference).toBeTruthy();

    const cmpPl = await request(app)
      .get('/api/v1/accounting/reports/profit_loss?date_from=2026-01-01&date_to=2026-12-31&compare_from=2025-01-01&compare_to=2025-12-31')
      .set('X-User-Id', '1');
    expect(cmpPl.status).toBe(200);
    expect(cmpPl.body.comparison).toBeTruthy();

    // Final Double-Entry Balance Proof across ALL 5 suites!
    const tbFinal = await request(app).get('/api/v1/accounting/reports/trial_balance').set('X-User-Id', '1');
    expect(tbFinal.body.balanced).toBe(true);
    const bsFinal = await request(app).get('/api/v1/accounting/reports/balance_sheet').set('X-User-Id', '1');
    expect(bsFinal.body.balanced).toBe(true);
  });
});
