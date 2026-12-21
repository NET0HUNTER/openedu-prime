import type { Rec, Store } from '../store.js';
import { ensureChartOfAccounts, getCurrencyForCompany, ROUND2 } from './gl.js';

export interface FinancialReportFilter {
  companyIds?: number[];
  dateFrom?: string;
  dateTo?: string;
  compareFrom?: string;
  compareTo?: string;
  studentId?: number;
  partnerId?: number;
  accountId?: number;
}

function getPostedMoves(store: Store, opts: FinancialReportFilter): Rec[] {
  return store.all('account.move').filter((m) => {
    if (m.state !== 'posted') return false;
    if (opts.companyIds?.length && m.company_id && !opts.companyIds.includes(Number(m.company_id))) return false;
    return true;
  });
}

function getPostedLines(store: Store, opts: FinancialReportFilter, includeBeforeFrom = false): { line: Rec; move: Rec; account: Rec }[] {
  ensureChartOfAccounts(store, opts.companyIds?.[0]);
  const movesById = new Map(getPostedMoves(store, opts).map((m) => [m.id, m]));
  const accById = new Map(store.all('account.account').map((a) => [a.id, a]));
  const out: { line: Rec; move: Rec; account: Rec }[] = [];

  for (const ln of store.all('account.move.line')) {
    const mv = movesById.get(Number(ln.move_id));
    if (!mv) continue;
    const acc = accById.get(Number(ln.account_id));
    if (!acc) continue;
    const dt = String(ln.date || mv.date || mv.invoice_date || '').slice(0, 10);
    if (!includeBeforeFrom && opts.dateFrom && dt && dt < opts.dateFrom) continue;
    if (opts.dateTo && dt && dt > opts.dateTo) continue;
    if (opts.accountId && Number(ln.account_id) !== Number(opts.accountId)) continue;
    if (opts.partnerId && Number(ln.partner_id || mv.partner_id) !== Number(opts.partnerId)) continue;
    out.push({ line: ln, move: mv, account: acc });
  }
  return out;
}

export function buildTrialBalance(store: Store, opts: FinancialReportFilter = {}) {
  ensureChartOfAccounts(store, opts.companyIds?.[0]);
  const allEntries = getPostedLines(store, opts, true);
  const byAcc = new Map<number, {
    account_id: number; code: string; name: string; account_type: string;
    opening_debit: number; opening_credit: number;
    period_debit: number; period_credit: number;
    closing_debit: number; closing_credit: number;
  }>();

  for (const { line, move, account } of allEntries) {
    const dt = String(line.date || move.date || move.invoice_date || '').slice(0, 10);
    const isOpening = Boolean(opts.dateFrom && dt && dt < opts.dateFrom);
    let row = byAcc.get(account.id);
    if (!row) {
      row = {
        account_id: account.id,
        code: String(account.code || ''),
        name: String(account.name || ''),
        account_type: String(account.account_type || ''),
        opening_debit: 0, opening_credit: 0,
        period_debit: 0, period_credit: 0,
        closing_debit: 0, closing_credit: 0,
      };
      byAcc.set(account.id, row);
    }
    const dr = ROUND2(Number(line.debit ?? 0));
    const cr = ROUND2(Number(line.credit ?? 0));
    if (isOpening) {
      row.opening_debit = ROUND2(row.opening_debit + dr);
      row.opening_credit = ROUND2(row.opening_credit + cr);
    } else {
      row.period_debit = ROUND2(row.period_debit + dr);
      row.period_credit = ROUND2(row.period_credit + cr);
    }
  }

  const rows = Array.from(byAcc.values())
    .map((r) => {
      const net = ROUND2((r.opening_debit + r.period_debit) - (r.opening_credit + r.period_credit));
      r.closing_debit = net > 0 ? net : 0;
      r.closing_credit = net < 0 ? Math.abs(net) : 0;
      return r;
    })
    .filter((r) => r.opening_debit || r.opening_credit || r.period_debit || r.period_credit)
    .sort((a, b) => a.code.localeCompare(b.code));

  const totals = rows.reduce(
    (acc, r) => ({
      opening_debit: ROUND2(acc.opening_debit + r.opening_debit),
      opening_credit: ROUND2(acc.opening_credit + r.opening_credit),
      period_debit: ROUND2(acc.period_debit + r.period_debit),
      period_credit: ROUND2(acc.period_credit + r.period_credit),
      closing_debit: ROUND2(acc.closing_debit + r.closing_debit),
      closing_credit: ROUND2(acc.closing_credit + r.closing_credit),
    }),
    { opening_debit: 0, opening_credit: 0, period_debit: 0, period_credit: 0, closing_debit: 0, closing_credit: 0 },
  );

  return {
    report: 'trial_balance',
    title: 'Trial Balance',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    dateFrom: opts.dateFrom || null,
    dateTo: opts.dateTo || new Date().toISOString().slice(0, 10),
    rows,
    totals,
    balanced: Math.abs(totals.closing_debit - totals.closing_credit) <= 0.01 && Math.abs(totals.period_debit - totals.period_credit) <= 0.01,
  };
}

export function buildProfitAndLoss(store: Store, opts: FinancialReportFilter = {}) {
  const entries = getPostedLines(store, opts, false);
  const companies = store.all('res.company').filter((c) => !opts.companyIds?.length || opts.companyIds.includes(c.id));
  const incomeMap = new Map<number, { account_id: number; code: string; name: string; amount: number; by_campus: Record<number, number> }>();
  const expenseMap = new Map<number, { account_id: number; code: string; name: string; amount: number; by_campus: Record<number, number> }>();

  for (const { line, move, account } of entries) {
    const t = String(account.account_type || '');
    const coId = Number(line.company_id || move.company_id || 1);
    const dr = Number(line.debit ?? 0);
    const cr = Number(line.credit ?? 0);
    if (t === 'income' || t === 'income_other') {
      const amt = ROUND2(cr - dr);
      let r = incomeMap.get(account.id);
      if (!r) { r = { account_id: account.id, code: String(account.code), name: String(account.name), amount: 0, by_campus: {} }; incomeMap.set(account.id, r); }
      r.amount = ROUND2(r.amount + amt);
      r.by_campus[coId] = ROUND2((r.by_campus[coId] || 0) + amt);
    } else if (t === 'expense' || t === 'expense_depreciation') {
      const amt = ROUND2(dr - cr);
      let r = expenseMap.get(account.id);
      if (!r) { r = { account_id: account.id, code: String(account.code), name: String(account.name), amount: 0, by_campus: {} }; expenseMap.set(account.id, r); }
      r.amount = ROUND2(r.amount + amt);
      r.by_campus[coId] = ROUND2((r.by_campus[coId] || 0) + amt);
    }
  }

  const incomeRows = Array.from(incomeMap.values()).sort((a, b) => a.code.localeCompare(b.code));
  const expenseRows = Array.from(expenseMap.values()).sort((a, b) => a.code.localeCompare(b.code));
  const totalIncome = ROUND2(incomeRows.reduce((s, r) => s + r.amount, 0));
  const totalExpenses = ROUND2(expenseRows.reduce((s, r) => s + r.amount, 0));
  const netSurplus = ROUND2(totalIncome - totalExpenses);

  let comparison: { dateFrom: string | null; dateTo: string | null; totalIncome: number; totalExpenses: number; netSurplus: number; byAccount: Record<number, number> } | undefined;
  if (opts.compareFrom || opts.compareTo) {
    const cmpEntries = getPostedLines(store, { companyIds: opts.companyIds, dateFrom: opts.compareFrom, dateTo: opts.compareTo }, false);
    const byAccount: Record<number, number> = {};
    let cmpInc = 0;
    let cmpExp = 0;
    for (const { line, account } of cmpEntries) {
      const t = String(account.account_type || '');
      const dr = Number(line.debit ?? 0);
      const cr = Number(line.credit ?? 0);
      if (t === 'income' || t === 'income_other') {
        const amt = ROUND2(cr - dr);
        cmpInc = ROUND2(cmpInc + amt);
        byAccount[account.id] = ROUND2((byAccount[account.id] || 0) + amt);
      } else if (t === 'expense' || t === 'expense_depreciation') {
        const amt = ROUND2(dr - cr);
        cmpExp = ROUND2(cmpExp + amt);
        byAccount[account.id] = ROUND2((byAccount[account.id] || 0) + amt);
      }
    }
    comparison = {
      dateFrom: opts.compareFrom || null,
      dateTo: opts.compareTo || null,
      totalIncome: cmpInc,
      totalExpenses: cmpExp,
      netSurplus: ROUND2(cmpInc - cmpExp),
      byAccount,
    };
  }

  return {
    report: 'profit_loss',
    title: 'Profit & Loss (Income & Expenditure Statement)',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    dateFrom: opts.dateFrom || null,
    dateTo: opts.dateTo || new Date().toISOString().slice(0, 10),
    campuses: companies.map((c) => ({ id: c.id, name: c.name, code: c.code })),
    income: incomeRows,
    expenses: expenseRows,
    totalIncome,
    totalExpenses,
    netSurplus,
    comparison,
  };
}

export function buildBalanceSheet(store: Store, opts: FinancialReportFilter = {}) {
  const entries = getPostedLines(store, { companyIds: opts.companyIds, dateTo: opts.dateTo }, true);
  const assets = new Map<number, { account_id: number; code: string; name: string; account_type: string; amount: number }>();
  const liabilities = new Map<number, { account_id: number; code: string; name: string; account_type: string; amount: number }>();
  const equity = new Map<number, { account_id: number; code: string; name: string; account_type: string; amount: number }>();
  let currentYearEarnings = 0;

  for (const { line, account } of entries) {
    const t = String(account.account_type || '');
    const dr = Number(line.debit ?? 0);
    const cr = Number(line.credit ?? 0);
    if (t.startsWith('asset_')) {
      const amt = ROUND2(dr - cr);
      let r = assets.get(account.id);
      if (!r) { r = { account_id: account.id, code: String(account.code), name: String(account.name), account_type: t, amount: 0 }; assets.set(account.id, r); }
      r.amount = ROUND2(r.amount + amt);
    } else if (t.startsWith('liability_')) {
      const amt = ROUND2(cr - dr);
      let r = liabilities.get(account.id);
      if (!r) { r = { account_id: account.id, code: String(account.code), name: String(account.name), account_type: t, amount: 0 }; liabilities.set(account.id, r); }
      r.amount = ROUND2(r.amount + amt);
    } else if (t === 'equity') {
      const amt = ROUND2(cr - dr);
      let r = equity.get(account.id);
      if (!r) { r = { account_id: account.id, code: String(account.code), name: String(account.name), account_type: t, amount: 0 }; equity.set(account.id, r); }
      r.amount = ROUND2(r.amount + amt);
    } else if (t === 'income' || t === 'income_other') {
      currentYearEarnings = ROUND2(currentYearEarnings + (cr - dr));
    } else if (t === 'expense' || t === 'expense_depreciation') {
      currentYearEarnings = ROUND2(currentYearEarnings - (dr - cr));
    }
  }

  const assetRows = Array.from(assets.values()).filter((r) => Math.abs(r.amount) > 0.005).sort((a, b) => a.code.localeCompare(b.code));
  const liabilityRows = Array.from(liabilities.values()).filter((r) => Math.abs(r.amount) > 0.005).sort((a, b) => a.code.localeCompare(b.code));
  const equityRows = Array.from(equity.values()).filter((r) => Math.abs(r.amount) > 0.005).sort((a, b) => a.code.localeCompare(b.code));
  if (Math.abs(currentYearEarnings) > 0.005) {
    equityRows.push({ account_id: 0, code: '399999', name: 'Current Period Net Surplus / (Deficit)', account_type: 'equity', amount: currentYearEarnings });
  }

  const totalAssets = ROUND2(assetRows.reduce((s, r) => s + r.amount, 0));
  const totalLiabilities = ROUND2(liabilityRows.reduce((s, r) => s + r.amount, 0));
  const totalEquity = ROUND2(equityRows.reduce((s, r) => s + r.amount, 0));
  const totalLiabilitiesAndEquity = ROUND2(totalLiabilities + totalEquity);

  return {
    report: 'balance_sheet',
    title: 'Balance Sheet (Statement of Financial Position)',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    asOfDate: opts.dateTo || new Date().toISOString().slice(0, 10),
    assets: assetRows,
    liabilities: liabilityRows,
    equity: equityRows,
    totalAssets,
    totalLiabilities,
    totalEquity,
    totalLiabilitiesAndEquity,
    balanced: Math.abs(totalAssets - totalLiabilitiesAndEquity) <= 0.01,
  };
}

export function buildCashFlow(store: Store, opts: FinancialReportFilter = {}) {
  const entries = getPostedLines(store, opts, false);
  const cashEntries = entries.filter((e) => e.account.account_type === 'asset_cash');

  let operatingIn = 0;
  let operatingOut = 0;
  let investingNet = 0;
  let financingNet = 0;
  const movements: { date: string; move_name: string; account: string; label: string; category: string; amount: number }[] = [];

  for (const { line, move, account } of cashEntries) {
    const net = ROUND2(Number(line.debit ?? 0) - Number(line.credit ?? 0));
    if (Math.abs(net) < 0.01) continue;
    const siblingLines = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id && l.id !== line.id);
    const siblingTypes = siblingLines.map((sl) => store.byId('account.account', Number(sl.account_id))?.account_type || '');
    let category = 'operating';
    if (siblingTypes.some((t) => t === 'asset_fixed' || t === 'asset_non_current')) {
      category = 'investing';
      investingNet = ROUND2(investingNet + net);
    } else if (siblingTypes.some((t) => t === 'equity' || t === 'liability_non_current')) {
      category = 'financing';
      financingNet = ROUND2(financingNet + net);
    } else {
      if (net > 0) operatingIn = ROUND2(operatingIn + net);
      else operatingOut = ROUND2(operatingOut + Math.abs(net));
    }
    movements.push({
      date: String(line.date || move.date || ''),
      move_name: String(move.name || ''),
      account: `${account.code} ${account.name}`,
      label: String(line.name || move.line_description || ''),
      category,
      amount: net,
    });
  }

  const operatingNet = ROUND2(operatingIn - operatingOut);
  const netCashChange = ROUND2(operatingNet + investingNet + financingNet);

  return {
    report: 'cash_flow',
    title: 'Cash Flow Statement',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    dateFrom: opts.dateFrom || null,
    dateTo: opts.dateTo || new Date().toISOString().slice(0, 10),
    operatingIn,
    operatingOut,
    operatingNet,
    investingNet,
    financingNet,
    netCashChange,
    movements: movements.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function buildGeneralLedger(store: Store, opts: FinancialReportFilter = {}) {
  const entries = getPostedLines(store, opts, false).sort((a, b) => {
    const c = String(a.account.code).localeCompare(String(b.account.code));
    if (c !== 0) return c;
    return String(a.line.date || a.move.date || '').localeCompare(String(b.line.date || b.move.date || ''));
  });

  const groups = new Map<number, {
    account_id: number; code: string; name: string; account_type: string;
    total_debit: number; total_credit: number; ending_balance: number;
    lines: { date: string; move_id: number; move_name: string; partner_name: string; label: string; matching_number: string; debit: number; credit: number; balance: number }[];
  }>();

  for (const { line, move, account } of entries) {
    let g = groups.get(account.id);
    if (!g) {
      g = {
        account_id: account.id, code: String(account.code), name: String(account.name), account_type: String(account.account_type),
        total_debit: 0, total_credit: 0, ending_balance: 0, lines: [],
      };
      groups.set(account.id, g);
    }
    const dr = ROUND2(Number(line.debit ?? 0));
    const cr = ROUND2(Number(line.credit ?? 0));
    g.total_debit = ROUND2(g.total_debit + dr);
    g.total_credit = ROUND2(g.total_credit + cr);
    g.ending_balance = ROUND2(g.ending_balance + dr - cr);
    const partner = (line.partner_id || move.partner_id) ? store.byId('res.partner', Number(line.partner_id || move.partner_id)) : undefined;
    g.lines.push({
      date: String(line.date || move.date || ''),
      move_id: move.id,
      move_name: String(move.name || ''),
      partner_name: partner?.name || '',
      label: String(line.name || ''),
      matching_number: String(line.matching_number || ''),
      debit: dr,
      credit: cr,
      balance: g.ending_balance,
    });
  }

  return {
    report: 'general_ledger',
    title: 'General Ledger',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    dateFrom: opts.dateFrom || null,
    dateTo: opts.dateTo || new Date().toISOString().slice(0, 10),
    accounts: Array.from(groups.values()),
  };
}

export function buildPartnerLedger(store: Store, opts: FinancialReportFilter = {}) {
  const entries = getPostedLines(store, opts, false)
    .filter(({ account }) => account.account_type === 'asset_receivable' || account.account_type === 'liability_payable')
    .sort((a, b) => String(a.line.date || a.move.date || '').localeCompare(String(b.line.date || b.move.date || '')));

  const groups = new Map<number, {
    partner_id: number; partner_name: string; total_debit: number; total_credit: number; ending_balance: number;
    lines: { date: string; move_id: number; move_name: string; account: string; label: string; matching_number: string; debit: number; credit: number; balance: number }[];
  }>();

  for (const { line, move, account } of entries) {
    const pid = Number(line.partner_id || move.partner_id || 0);
    if (!pid) continue;
    const partner = store.byId('res.partner', pid);
    let g = groups.get(pid);
    if (!g) {
      g = { partner_id: pid, partner_name: String(partner?.name || `Partner #${pid}`), total_debit: 0, total_credit: 0, ending_balance: 0, lines: [] };
      groups.set(pid, g);
    }
    const dr = ROUND2(Number(line.debit ?? 0));
    const cr = ROUND2(Number(line.credit ?? 0));
    g.total_debit = ROUND2(g.total_debit + dr);
    g.total_credit = ROUND2(g.total_credit + cr);
    g.ending_balance = ROUND2(g.ending_balance + dr - cr);
    g.lines.push({
      date: String(line.date || move.date || ''),
      move_id: move.id,
      move_name: String(move.name || `INV/${move.id}`),
      account: `${account.code} ${account.name}`,
      label: String(line.name || ''),
      matching_number: String(line.matching_number || ''),
      debit: dr,
      credit: cr,
      balance: g.ending_balance,
    });
  }

  return {
    report: 'partner_ledger',
    title: 'Partner Ledger (Receivables & Payables)',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    dateFrom: opts.dateFrom || null,
    dateTo: opts.dateTo || new Date().toISOString().slice(0, 10),
    partners: Array.from(groups.values()).sort((a, b) => a.partner_name.localeCompare(b.partner_name)),
  };
}

export function buildAgedPartners(store: Store, kind: 'receivable' | 'payable', opts: FinancialReportFilter = {}) {
  const asOf = String(opts.dateTo || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const asOfMs = new Date(`${asOf}T00:00:00Z`).getTime();
  const targetMoveType = kind === 'receivable' ? 'out_invoice' : 'in_invoice';

  const openMoves = getPostedMoves(store, opts).filter(
    (m) => m.move_type === targetMoveType && m.payment_state !== 'paid' && m.payment_state !== 'reversed' && Number(m.amount_residual ?? 0) > 0.01,
  );

  const byKey = new Map<string, {
    partner_id: number; partner_name: string; student_id?: number; student_name?: string; gr_no?: string;
    course_name?: string; campus_name?: string;
    current: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; total: number;
    invoices: { id: number; name: string; due_date: string; days_overdue: number; residual: number }[];
  }>();

  for (const inv of openMoves) {
    const residual = ROUND2(Number(inv.amount_residual ?? inv.amount_total ?? 0));
    const dueStr = String(inv.invoice_date_due || inv.invoice_date || asOf).slice(0, 10);
    const dueMs = new Date(`${dueStr}T00:00:00Z`).getTime();
    const daysOverdue = Math.floor((asOfMs - dueMs) / 86400000);
    const partner = inv.partner_id ? store.byId('res.partner', Number(inv.partner_id)) : undefined;
    const student = inv.student_id ? store.byId('op.student', Number(inv.student_id)) : undefined;
    const course = student?.course_id ? store.byId('op.course', Number(student.course_id)) : undefined;
    const company = inv.company_id ? store.byId('res.company', Number(inv.company_id)) : undefined;
    const key = student ? `stu:${student.id}` : `par:${inv.partner_id || inv.id}`;

    let row = byKey.get(key);
    if (!row) {
      row = {
        partner_id: Number(inv.partner_id || 0),
        partner_name: partner?.name || (student ? store.displayName('op.student', student) : 'Unknown'),
        student_id: student?.id,
        student_name: student ? store.displayName('op.student', student) : undefined,
        gr_no: student?.gr_no,
        course_name: course?.name,
        campus_name: company?.name,
        current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0,
        invoices: [],
      };
      byKey.set(key, row);
    }

    if (daysOverdue <= 0) row.current = ROUND2(row.current + residual);
    else if (daysOverdue <= 30) row.d1_30 = ROUND2(row.d1_30 + residual);
    else if (daysOverdue <= 60) row.d31_60 = ROUND2(row.d31_60 + residual);
    else if (daysOverdue <= 90) row.d61_90 = ROUND2(row.d61_90 + residual);
    else row.d90_plus = ROUND2(row.d90_plus + residual);
    row.total = ROUND2(row.total + residual);
    row.invoices.push({ id: inv.id, name: String(inv.name), due_date: dueStr, days_overdue: Math.max(0, daysOverdue), residual });
  }

  const rows = Array.from(byKey.values()).sort((a, b) => b.total - a.total);
  const totals = rows.reduce(
    (acc, r) => ({
      current: ROUND2(acc.current + r.current),
      d1_30: ROUND2(acc.d1_30 + r.d1_30),
      d31_60: ROUND2(acc.d31_60 + r.d31_60),
      d61_90: ROUND2(acc.d61_90 + r.d61_90),
      d90_plus: ROUND2(acc.d90_plus + r.d90_plus),
      total: ROUND2(acc.total + r.total),
    }),
    { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 },
  );

  return {
    report: kind === 'receivable' ? 'aged_receivable' : 'aged_payable',
    title: kind === 'receivable' ? 'Aged Receivables — School Fee Arrears Aging' : 'Aged Payables — Vendor Balances Aging',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    asOfDate: asOf,
    rows,
    totals,
  };
}

export function buildStudentFeeStatement(store: Store, studentId: number, opts: FinancialReportFilter = {}) {
  const stu = store.byId('op.student', Number(studentId));
  if (!stu) return null;
  const course = stu.course_id ? store.byId('op.course', Number(stu.course_id)) : undefined;
  const batch = stu.batch_id ? store.byId('op.batch', Number(stu.batch_id)) : undefined;
  const company = stu.company_id ? store.byId('res.company', Number(stu.company_id)) : store.all('res.company')[0];
  const partnerId = Number(stu.partner_id || 0);

  const moves = store.all('account.move').filter(
    (m) =>
      m.state === 'posted' &&
      (m.move_type === 'out_invoice' || m.move_type === 'out_refund') &&
      (Number(m.student_id) === stu.id || (partnerId && Number(m.partner_id) === partnerId)),
  );
  const moveIds = new Set(moves.map((m) => m.id));
  const payments = store.all('account.payment').filter(
    (p) =>
      (p.state === 'paid' || p.state === 'in_process') &&
      (Number(p.student_id) === stu.id || (p.move_id && moveIds.has(Number(p.move_id))) || (partnerId && Number(p.partner_id) === partnerId && p.payment_type === 'inbound')),
  );

  const events: { date: string; ref: string; type: string; description: string; debit: number; credit: number }[] = [];
  for (const m of moves) {
    const dt = String(m.invoice_date || m.date || '').slice(0, 10);
    if (opts.dateFrom && dt < opts.dateFrom) continue;
    if (opts.dateTo && dt > opts.dateTo) continue;
    const amt = ROUND2(Number(m.amount_total ?? 0));
    if (m.move_type === 'out_invoice') {
      events.push({ date: dt, ref: String(m.name || m.ref || `INV/${m.id}`), type: 'Invoice', description: String(m.line_description || m.fee_category || 'Fee Invoice'), debit: amt, credit: 0 });
    } else {
      events.push({ date: dt, ref: String(m.name || m.ref || `RINV/${m.id}`), type: 'Credit Note', description: String(m.line_description || 'Credit Note / Scholarship / Refund'), debit: 0, credit: amt });
    }
  }
  for (const p of payments) {
    const dt = String(p.date || '').slice(0, 10);
    if (opts.dateFrom && dt < opts.dateFrom) continue;
    if (opts.dateTo && dt > opts.dateTo) continue;
    const amt = ROUND2(Number(p.amount ?? 0));
    events.push({
      date: dt,
      ref: String(p.name || p.provider_reference || `PAY/${p.id}`),
      type: p.payment_type === 'outbound' ? 'Refund Paid' : 'Payment',
      description: String(p.memo || 'Fee Payment Receipt'),
      debit: p.payment_type === 'outbound' ? amt : 0,
      credit: p.payment_type === 'outbound' ? 0 : amt,
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date));
  let running = 0;
  let totalBilled = 0;
  let totalCredited = 0;
  const rows = events.map((ev) => {
    totalBilled = ROUND2(totalBilled + ev.debit);
    totalCredited = ROUND2(totalCredited + ev.credit);
    running = ROUND2(running + ev.debit - ev.credit);
    return { ...ev, balance: running };
  });

  return {
    report: 'student_statement',
    title: 'Consolidated Student Running Fee Statement',
    currency: getCurrencyForCompany(store, stu.company_id ? Number(stu.company_id) : undefined),
    student: {
      id: stu.id,
      name: store.displayName('op.student', stu),
      gr_no: stu.gr_no || '',
      course: course?.name || '',
      batch: batch?.name || '',
      campus: company?.name || '',
    },
    rows,
    totalBilled,
    totalCredited,
    closingBalance: running,
  };
}

export function buildTaxReport(store: Store, opts: FinancialReportFilter = {}) {
  const entries = getPostedLines(store, opts, false);
  const byTax = new Map<number, { tax_id: number; name: string; type_tax_use: string; rate: number; base_amount: number; tax_amount: number }>();

  for (const t of store.all('account.tax')) {
    byTax.set(t.id, { tax_id: t.id, name: String(t.name), type_tax_use: String(t.type_tax_use), rate: Number(t.amount ?? 0), base_amount: 0, tax_amount: 0 });
  }

  let outputTax = 0;
  let inputTax = 0;
  let exemptSales = 0;

  for (const { line, move } of entries) {
    if (line.display_type === 'tax' && line.tax_line_id) {
      const row = byTax.get(Number(line.tax_line_id));
      const amt = ROUND2(Number(line.credit ?? 0) - Number(line.debit ?? 0));
      if (move.move_type === 'out_invoice' || move.move_type === 'out_refund') {
        outputTax = ROUND2(outputTax + amt);
      } else {
        inputTax = ROUND2(inputTax + Math.abs(amt));
      }
      if (row) row.tax_amount = ROUND2(row.tax_amount + Math.abs(amt));
    } else if ((!line.display_type || line.display_type === 'product') && (move.move_type === 'out_invoice' || move.move_type === 'out_refund')) {
      const sub = ROUND2(Number(line.credit ?? 0) - Number(line.debit ?? 0));
      const tids: number[] = Array.isArray(line.tax_ids) ? line.tax_ids.map(Number) : [];
      if (tids.length === 0) {
        exemptSales = ROUND2(exemptSales + sub);
      } else {
        for (const tid of tids) {
          const row = byTax.get(tid);
          if (row) {
            row.base_amount = ROUND2(row.base_amount + sub);
            if (row.rate === 0) exemptSales = ROUND2(exemptSales + sub);
          }
        }
      }
    }
  }

  return {
    report: 'tax_report',
    title: 'Tax & VAT Return Summary',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    dateFrom: opts.dateFrom || null,
    dateTo: opts.dateTo || new Date().toISOString().slice(0, 10),
    outputTax,
    inputTax,
    netTaxDue: ROUND2(outputTax - inputTax),
    exemptSales,
    rows: Array.from(byTax.values()),
  };
}

export function buildBudgetVsActual(store: Store, opts: FinancialReportFilter = {}) {
  const budgets = store.all('account.budget').filter((b) => !opts.companyIds?.length || !b.company_id || opts.companyIds.includes(Number(b.company_id)));
  const rows: {
    budget_id: number; budget_name: string; campus: string; account_code: string; account_name: string;
    planned: number; actual: number; variance: number; achievement_pct: number;
  }[] = [];

  for (const b of budgets) {
    const company = b.company_id ? store.byId('res.company', Number(b.company_id)) : undefined;
    const bLines = store.all('account.budget.line').filter((l) => Number(l.budget_id) === b.id);
    for (const bl of bLines) {
      const acc = store.byId('account.account', Number(bl.account_id));
      if (!acc) continue;
      const glEntries = getPostedLines(store, {
        companyIds: b.company_id ? [Number(b.company_id)] : opts.companyIds,
        dateFrom: String(b.date_from || ''),
        dateTo: String(b.date_to || ''),
        accountId: acc.id,
      }, false);
      const isIncome = acc.account_type === 'income' || acc.account_type === 'income_other';
      const actual = ROUND2(glEntries.reduce((s, e) => s + (isIncome ? Number(e.line.credit ?? 0) - Number(e.line.debit ?? 0) : Number(e.line.debit ?? 0) - Number(e.line.credit ?? 0)), 0));
      const planned = ROUND2(Number(bl.planned_amount ?? 0));
      const variance = ROUND2(actual - planned);
      const pct = planned !== 0 ? Math.round((actual / planned) * 1000) / 10 : 0;
      bl.practical_amount = actual;
      bl.variance_amount = variance;
      rows.push({
        budget_id: b.id,
        budget_name: String(b.name),
        campus: company?.name || 'All Campuses',
        account_code: String(acc.code),
        account_name: String(acc.name),
        planned,
        actual,
        variance,
        achievement_pct: pct,
      });
    }
  }

  return {
    report: 'budget_actual',
    title: 'Campus & Departmental Budget vs. Actual',
    currency: getCurrencyForCompany(store, opts.companyIds?.[0]),
    rows,
  };
}
