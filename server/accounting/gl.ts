import crypto from 'node:crypto';
import type { Rec, Store } from '../store.js';
import { ValidationError } from '../sanitizer.js';

export const ROUND2 = (n: number): number => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export interface StandardAccountSpec {
  code: string;
  name: string;
  account_type:
    | 'asset_receivable'
    | 'liability_payable'
    | 'asset_cash'
    | 'asset_current'
    | 'asset_fixed'
    | 'asset_non_current'
    | 'liability_current'
    | 'liability_non_current'
    | 'equity'
    | 'income'
    | 'income_other'
    | 'expense'
    | 'expense_depreciation';
  reconcile?: boolean;
}

/**
 * Institution-agnostic, IFRS-aligned School Chart of Accounts baseline.
 * Seeded cleanly once per installation; any institution may rename, archive, or add codes freely.
 */
export const STANDARD_SCHOOL_COA: StandardAccountSpec[] = [
  { code: '101100', name: 'Campus Petty Cash', account_type: 'asset_cash' },
  { code: '101400', name: 'Bank & Mobile Money Clearing', account_type: 'asset_cash' },
  { code: '101500', name: 'Outstanding Receipts Clearing', account_type: 'asset_current', reconcile: true },
  { code: '101510', name: 'Outstanding Payments Clearing', account_type: 'liability_current', reconcile: true },
  { code: '101900', name: 'Bank Suspense Account', account_type: 'asset_current', reconcile: true },
  { code: '120000', name: 'Accounts Receivable (Student & Customer Fees)', account_type: 'asset_receivable', reconcile: true },
  { code: '130100', name: 'Input Tax Receivable', account_type: 'asset_current' },
  { code: '140000', name: 'Inventory / School Supplies Stock', account_type: 'asset_current' },
  { code: '140100', name: 'Stock Interim (Received / Delivered)', account_type: 'asset_current', reconcile: true },
  { code: '150000', name: 'Property, Plant & Lab Equipment', account_type: 'asset_fixed' },
  { code: '150900', name: 'Accumulated Depreciation', account_type: 'asset_non_current' },
  { code: '200100', name: 'Accounts Payable (Vendors & Suppliers)', account_type: 'liability_payable', reconcile: true },
  { code: '210100', name: 'Unearned / Deferred Tuition Revenue', account_type: 'liability_current' },
  { code: '210200', name: 'Refundable Caution Money Deposits', account_type: 'liability_current', reconcile: true },
  { code: '210300', name: 'Payroll Net Salary Payable', account_type: 'liability_current', reconcile: true },
  { code: '210400', name: 'Statutory Payroll Deductions Payable', account_type: 'liability_current' },
  { code: '220100', name: 'Output Tax / VAT Payable', account_type: 'liability_current' },
  { code: '220200', name: 'Cash Basis Tax Transition', account_type: 'liability_current' },
  { code: '209900', name: 'Unallocated Fee Deposits Suspense', account_type: 'liability_current', reconcile: true },
  { code: '300000', name: 'Institutional Accumulated Fund / Equity', account_type: 'equity' },
  { code: '400000', name: 'Academic Tuition Revenue', account_type: 'income' },
  { code: '400100', name: 'Admissions & Registration Fees', account_type: 'income' },
  { code: '400200', name: 'School Transport Revenue', account_type: 'income' },
  { code: '400300', name: 'Co-Curricular Clubs & Exam Board Revenue', account_type: 'income' },
  { code: '400400', name: 'School Shop, Uniforms & Books Revenue', account_type: 'income' },
  { code: '400500', name: 'Facility Hire, Library Fines & Other Income', account_type: 'income_other' },
  { code: '510100', name: 'Scholarships, Bursaries & Fee Waivers', account_type: 'expense' },
  { code: '600100', name: 'Teaching & Staff Salaries Expense', account_type: 'expense' },
  { code: '610000', name: 'Campus Operating & Academic Supplies Expense', account_type: 'expense' },
  { code: '620100', name: 'Bank, Mobile Money & Gateway Charges', account_type: 'expense' },
  { code: '630000', name: 'Depreciation Expense', account_type: 'expense_depreciation' },
  { code: '640000', name: 'Asset Disposal Gain / Loss', account_type: 'expense' },
  { code: '650000', name: 'Foreign Exchange Gain / Loss', account_type: 'expense' },
];

export function getCurrencyForCompany(store: Store, companyId?: number): string {
  const co = companyId ? store.byId('res.company', companyId) : store.all('res.company')[0];
  return String(co?.currency || store.all('res.company')[0]?.currency || 'KES');
}

export function ensureChartOfAccounts(store: Store, companyId?: number): void {
  const coId = companyId || store.all('res.company')[0]?.id || 1;
  const existing = store.all('account.account');
  const byCode = new Map(existing.map((a) => [String(a.code || '').trim(), a]));
  for (const spec of STANDARD_SCHOOL_COA) {
    const found = byCode.get(spec.code);
    if (!found) {
      store.create('account.account', {
        code: spec.code,
        name: spec.name,
        account_type: spec.account_type,
        reconcile: Boolean(spec.reconcile),
        company_id: coId,
        deprecated: false,
      }, 1, false);
    } else if (spec.reconcile && found.reconcile === undefined) {
      found.reconcile = true;
    }
  }
}

export function findAccountByCodeOrType(
  store: Store,
  preferredCode: string,
  fallbackType?: string,
  companyId?: number,
): Rec {
  ensureChartOfAccounts(store, companyId);
  const all = store.all('account.account').filter((a) => !a.deprecated);
  const byCode =
    all.find((a) => String(a.code) === preferredCode && (!companyId || !a.company_id || Number(a.company_id) === companyId)) ??
    all.find((a) => String(a.code) === preferredCode);
  if (byCode) return byCode;
  if (fallbackType) {
    const byType = all.find((a) => a.account_type === fallbackType);
    if (byType) return byType;
  }
  return all[0];
}

export function resolveRevenueAccountForCategory(store: Store, feeCategory?: string, companyId?: number): Rec {
  switch (String(feeCategory || 'tuition')) {
    case 'admission':
      return findAccountByCodeOrType(store, '400100', 'income', companyId);
    case 'caution':
      return findAccountByCodeOrType(store, '210200', 'liability_current', companyId);
    case 'transport':
      return findAccountByCodeOrType(store, '400200', 'income', companyId);
    case 'clubs':
    case 'exam_board':
      return findAccountByCodeOrType(store, '400300', 'income', companyId);
    case 'library_fine':
    case 'facility':
    case 'other':
      return findAccountByCodeOrType(store, '400500', 'income_other', companyId);
    case 'tuition':
    default:
      return findAccountByCodeOrType(store, '400000', 'income', companyId);
  }
}

export function resolveDefaultJournal(store: Store, moveType: string, companyId?: number): Rec | undefined {
  const jType =
    moveType === 'out_invoice' || moveType === 'out_refund' ? 'sale'
    : moveType === 'in_invoice' || moveType === 'in_refund' ? 'purchase'
    : 'general';
  const journals = store.all('account.journal').filter((j) => j.active !== false);
  return (
    journals.find((j) => j.type === jType && (!companyId || Number(j.company_id) === companyId)) ??
    journals.find((j) => j.type === jType) ??
    journals[0]
  );
}

export function resolveBankOrCashJournal(store: Store, preferredIdOrName?: number | string, companyId?: number): Rec | undefined {
  const journals = store.all('account.journal').filter((j) => j.active !== false);
  if (typeof preferredIdOrName === 'number' && preferredIdOrName > 0) {
    const exact = store.byId('account.journal', preferredIdOrName);
    if (exact) return exact;
  }
  if (typeof preferredIdOrName === 'string' && preferredIdOrName.trim()) {
    const q = preferredIdOrName.trim().toLowerCase();
    const byName = journals.find(
      (j) =>
        String(j.name || '').toLowerCase().includes(q) ||
        String(j.code || '').toLowerCase() === q ||
        String(j.type || '').toLowerCase() === q,
    );
    if (byName) return byName;
  }
  return (
    journals.find((j) => (j.type === 'bank' || j.type === 'cash') && (!companyId || Number(j.company_id) === companyId)) ??
    journals.find((j) => j.type === 'bank' || j.type === 'cash') ??
    journals[0]
  );
}

/**
 * Compute live GL balance (Debit - Credit) for a single `account.account` from posted `account.move.line` records.
 */
export function computeAccountBalance(store: Store, accountId: number, companyIds?: number[]): number {
  const postedMoveIds = new Set(
    store
      .all('account.move')
      .filter((m) => m.state === 'posted' && (!companyIds?.length || !m.company_id || companyIds.includes(Number(m.company_id))))
      .map((m) => m.id),
  );
  let bal = 0;
  for (const ln of store.all('account.move.line')) {
    if (Number(ln.account_id) !== Number(accountId)) continue;
    if (!postedMoveIds.has(Number(ln.move_id))) continue;
    bal += Number(ln.debit ?? 0) - Number(ln.credit ?? 0);
  }
  return ROUND2(bal);
}

/**
 * Resolve effective currency exchange rate from `res.currency` / `res.currency.rate` (defaults to 1.0).
 */
export function getCurrencyRate(store: Store, currencyId?: number, dateIso?: string): number {
  if (!currencyId) return 1;
  const dt = String(dateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const rates = store
    .all('res.currency.rate')
    .filter((r) => Number(r.currency_id) === Number(currencyId) && String(r.name || '') <= dt)
    .sort((a, b) => String(b.name || '').localeCompare(String(a.name || '')));
  if (rates.length > 0 && Number(rates[0].rate) > 0) return Number(rates[0].rate);
  const curr = store.byId('res.currency', Number(currencyId));
  return Number(curr?.rate) > 0 ? Number(curr!.rate) : 1;
}

/**
 * Map taxes/accounts through `account.fiscal.position` when configured on an invoice.
 */
function applyFiscalPosition(
  store: Store,
  fposId: number | undefined,
  taxIds: number[],
  accountId: number,
): { taxIds: number[]; accountId: number } {
  if (!fposId) return { taxIds, accountId };
  const fp = store.byId('account.fiscal.position', Number(fposId));
  if (!fp || fp.active === false) return { taxIds, accountId };
  let nextAccount = accountId;
  if (fp.account_src_id && fp.account_dest_id && Number(fp.account_src_id) === Number(accountId)) {
    nextAccount = Number(fp.account_dest_id);
  }
  const nextTaxes = taxIds.map((tid) => {
    if (fp.tax_src_id && Number(fp.tax_src_id) === Number(tid)) {
      return fp.tax_dest_id ? Number(fp.tax_dest_id) : -1;
    }
    return tid;
  }).filter((tid) => tid > 0);
  return { taxIds: nextTaxes, accountId: nextAccount };
}

/**
 * Compute per-line taxes (`amount_untaxed`, `amount_tax`, `amount_total`) using real `account.tax` definitions.
 */
export function computeInvoiceTaxBreakdown(store: Store, move: Rec) {
  const coId = Number(move.company_id || 0) || undefined;
  const allLines = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id);
  const productLines = allLines.filter((l) => !l.display_type || l.display_type === 'product');

  let amountUntaxed = 0;
  let amountTax = 0;
  const taxBuckets = new Map<number, { tax: Rec; base: number; amount: number; accountId: number }>();

  for (const ln of productLines) {
    const qty = Number(ln.quantity ?? 1);
    const unit = Number(ln.price_unit ?? 0);
    const rawLineAmount = ROUND2(qty * unit);
    const rawTaxIds: number[] = Array.isArray(ln.tax_ids) ? ln.tax_ids.map(Number).filter((x) => x > 0) : [];
    const defaultAcc = ln.account_id
      ? Number(ln.account_id)
      : (move.move_type === 'in_invoice' || move.move_type === 'in_refund'
          ? findAccountByCodeOrType(store, '610000', 'expense', coId).id
          : resolveRevenueAccountForCategory(store, move.fee_category, coId).id);

    const mapped = applyFiscalPosition(store, move.fiscal_position_id ? Number(move.fiscal_position_id) : undefined, rawTaxIds, defaultAcc);
    let lineBase = rawLineAmount;
    let lineTax = 0;

    // Expand `group` taxes recursively into their child taxes
    const expandedTaxes: Rec[] = [];
    const seenTaxIds = new Set<number>();
    const collectTax = (tid: number) => {
      if (seenTaxIds.has(tid)) return;
      seenTaxIds.add(tid);
      const t = store.byId('account.tax', tid);
      if (!t || t.active === false) return;
      if (t.amount_type === 'group' && Array.isArray(t.children_tax_ids) && t.children_tax_ids.length > 0) {
        for (const cid of t.children_tax_ids) collectTax(Number(cid));
      } else {
        expandedTaxes.push(t);
      }
    };
    for (const tid of mapped.taxIds) collectTax(tid);

    for (const tax of expandedTaxes) {
      const rate = Number(tax.amount ?? 0);
      let tAmt = 0;
      if (tax.amount_type === 'fixed') {
        tAmt = ROUND2(rate * qty);
      } else if (tax.price_include || tax.amount_type === 'division') {
        const net = ROUND2(rawLineAmount / (1 + rate / 100));
        tAmt = ROUND2(rawLineAmount - net);
        lineBase = net;
      } else {
        tAmt = ROUND2((lineBase * rate) / 100);
      }
      if (tAmt !== 0) {
        lineTax = ROUND2(lineTax + tAmt);
        const isRefund = move.move_type === 'out_refund' || move.move_type === 'in_refund';
        const isPurchase = move.move_type === 'in_invoice' || move.move_type === 'in_refund';
        const isCashBasis = tax.tax_exigibility === 'on_payment';
        const repLine = store.all('account.tax.repartition.line').find(
          (rl) => Number(rl.tax_id) === tax.id && rl.repartition_type === 'tax' && rl.document_type === (isRefund ? 'refund' : 'invoice') && rl.account_id,
        );
        const taxAccId = isCashBasis
          ? Number(tax.cash_basis_transition_account_id || findAccountByCodeOrType(store, '220200', 'liability_current', coId).id)
          : Number(
              repLine?.account_id ||
              (isRefund ? tax.refund_account_id : tax.account_id) ||
              (isPurchase ? findAccountByCodeOrType(store, '130100', 'asset_current', coId).id : findAccountByCodeOrType(store, '220100', 'liability_current', coId).id),
            );
        const prev = taxBuckets.get(tax.id);
        if (prev) {
          prev.base = ROUND2(prev.base + lineBase);
          prev.amount = ROUND2(prev.amount + tAmt);
        } else {
          taxBuckets.set(tax.id, { tax, base: lineBase, amount: tAmt, accountId: taxAccId });
        }
      }
    }

    ln.price_subtotal = lineBase;
    amountUntaxed = ROUND2(amountUntaxed + lineBase);
    amountTax = ROUND2(amountTax + lineTax);
  }

  const amountTotal = productLines.length > 0 ? ROUND2(amountUntaxed + amountTax) : ROUND2(Number(move.amount_total ?? 0));
  return {
    productLines,
    amountUntaxed: productLines.length > 0 ? amountUntaxed : amountTotal,
    amountTax,
    amountTotal,
    taxBuckets: Array.from(taxBuckets.values()),
  };
}

/**
 * Compute SHA-256 tamper-evident hash chained to the previous posted move in the same journal.
 */
export function computeInalterableHash(store: Store, move: Rec): string {
  const prev = store
    .all('account.move')
    .filter((m) => m.id !== move.id && m.state === 'posted' && Number(m.journal_id || 0) === Number(move.journal_id || 0) && m.inalterable_hash)
    .sort((a, b) => b.id - a.id)[0];
  const lines = store
    .all('account.move.line')
    .filter((l) => Number(l.move_id) === move.id)
    .map((l) => `${l.account_id}:${ROUND2(Number(l.debit ?? 0))}:${ROUND2(Number(l.credit ?? 0))}`)
    .join('|');
  const payload = `${prev?.inalterable_hash || 'GENESIS'}::${move.name}::${move.date || move.invoice_date}::${move.move_type}::${ROUND2(Number(move.amount_total ?? 0))}::${lines}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Detect potential duplicate posted/draft invoices (same partner, move_type, amount_total, invoice_date).
 */
export function findDuplicateMoves(store: Store, move: Rec): Rec[] {
  if (!move.partner_id || !move.amount_total || move.move_type === 'entry') return [];
  return store.all('account.move').filter(
    (other) =>
      other.id !== move.id &&
      other.state !== 'cancel' &&
      other.move_type === move.move_type &&
      Number(other.partner_id) === Number(move.partner_id) &&
      Math.abs(Number(other.amount_total ?? 0) - Number(move.amount_total ?? 0)) < 0.01 &&
      String(other.invoice_date || other.date || '') === String(move.invoice_date || move.date || ''),
  );
}

/**
 * Detect potential duplicate payments (same partner, payment_type, amount, date, non-cancelled).
 */
export function findDuplicatePayments(store: Store, payment: Rec): Rec[] {
  if (!payment.partner_id || !payment.amount) return [];
  return store.all('account.payment').filter(
    (other) =>
      other.id !== payment.id &&
      other.state !== 'cancel' &&
      other.state !== 'rejected' &&
      other.payment_type === payment.payment_type &&
      Number(other.partner_id) === Number(payment.partner_id) &&
      Math.abs(Number(other.amount ?? 0) - Number(payment.amount ?? 0)) < 0.01 &&
      String(other.date || '').slice(0, 10) === String(payment.date || '').slice(0, 10),
  );
}

/**
 * Enforce per-company Fiscal Year Lock Date, Tax Lock Date, Sale Lock Date, and Purchase Lock Date.
 */
export function assertLockDatesClear(store: Store, move: Rec): void {
  const moveDate = String(move.date || move.invoice_date || '').slice(0, 10);
  if (!moveDate) return;
  const coId = Number(move.company_id || 0);
  const locks = store.all('account.change.lock.date').filter((l) => !l.company_id || !coId || Number(l.company_id) === coId);
  for (const lockRec of locks) {
    if (lockRec.fiscalyear_lock_date && moveDate <= String(lockRec.fiscalyear_lock_date).slice(0, 10)) {
      throw new ValidationError({
        invoice_date: `Cannot post entry dated ${moveDate} on or before Fiscal Lock Date (${lockRec.fiscalyear_lock_date}).`,
      });
    }
    if (lockRec.tax_lock_date && Number(move.amount_tax ?? 0) > 0 && moveDate <= String(lockRec.tax_lock_date).slice(0, 10)) {
      throw new ValidationError({
        invoice_date: `Cannot post taxed entry dated ${moveDate} on or before Tax Lock Date (${lockRec.tax_lock_date}).`,
      });
    }
    if (lockRec.sale_lock_date && (move.move_type === 'out_invoice' || move.move_type === 'out_refund') && moveDate <= String(lockRec.sale_lock_date).slice(0, 10)) {
      throw new ValidationError({
        invoice_date: `Cannot post customer invoice dated ${moveDate} on or before Sales Lock Date (${lockRec.sale_lock_date}).`,
      });
    }
    if (lockRec.purchase_lock_date && (move.move_type === 'in_invoice' || move.move_type === 'in_refund') && moveDate <= String(lockRec.purchase_lock_date).slice(0, 10)) {
      throw new ValidationError({
        invoice_date: `Cannot post vendor bill dated ${moveDate} on or before Purchase Lock Date (${lockRec.purchase_lock_date}).`,
      });
    }
  }
}

/**
 * Generate or validate strictly balanced double-entry `account.move.line` GL rows for any `account.move`.
 * Guarantees `SUM(debit) === SUM(credit)` before posting.
 */
export function buildAndVerifyBalancedMoveLines(store: Store, move: Rec, userId = 1): { totalDebit: number; totalCredit: number } {
  const coId = Number(move.company_id || 0) || undefined;
  ensureChartOfAccounts(store, coId);

  const journal = move.journal_id ? store.byId('account.journal', Number(move.journal_id)) : resolveDefaultJournal(store, String(move.move_type || 'out_invoice'), coId);
  if (journal && !move.journal_id) move.journal_id = journal.id;

  const entryDate = String(move.date || move.invoice_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const dueDate = String(move.invoice_date_due || entryDate).slice(0, 10);
  move.date = entryDate;

  // Manual GL journal entry (`move_type === 'entry'`): verify lines are already balanced!
  if (move.move_type === 'entry') {
    const lines = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id);
    if (lines.length < 2) {
      throw new ValidationError({ invoice_line_ids: 'A manual Journal Entry requires at least 2 balanced lines (Debit and Credit).' });
    }
    let sumDr = 0;
    let sumCr = 0;
    for (const ln of lines) {
      const dr = ROUND2(Number(ln.debit ?? 0));
      const cr = ROUND2(Number(ln.credit ?? 0));
      if (dr < 0 || cr < 0) {
        throw new ValidationError({ invoice_line_ids: 'Debit and Credit amounts cannot be negative.' });
      }
      ln.debit = dr;
      ln.credit = cr;
      ln.balance = ROUND2(dr - cr);
      ln.date = ln.date || entryDate;
      ln.journal_id = ln.journal_id || move.journal_id;
      ln.company_id = ln.company_id || move.company_id;
      sumDr = ROUND2(sumDr + dr);
      sumCr = ROUND2(sumCr + cr);
    }
    if (sumDr <= 0) {
      throw new ValidationError({ invoice_line_ids: 'Cannot post a zero-value Journal Entry.' });
    }
    if (Math.abs(sumDr - sumCr) > 0.01) {
      throw new ValidationError({
        invoice_line_ids: `Journal Entry ${move.name} is unbalanced: Total Debit (${sumDr.toLocaleString()}) != Total Credit (${sumCr.toLocaleString()}).`,
      });
    }
    move.amount_total = sumDr;
    move.amount_untaxed = sumDr;
    move.amount_tax = 0;
    return { totalDebit: sumDr, totalCredit: sumCr };
  }

  // Invoices, Bills, Credit Notes, Vendor Refunds -> compute taxes & synthesize balanced GL items
  const allExisting = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id);
  const nonProductIds = allExisting.filter((l) => l.display_type === 'tax' || l.display_type === 'payment_term').map((l) => l.id);
  for (const delId of nonProductIds) {
    store.unlink('account.move.line', delId);
  }

  let productLines = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id && (!l.display_type || l.display_type === 'product'));
  const isDeferred = Boolean(move.deferred_start_date && move.deferred_end_date);
  const isCustomer = move.move_type === 'out_invoice' || move.move_type === 'out_refund';
  const isRefund = move.move_type === 'out_refund' || move.move_type === 'in_refund';

  // If invoice header has amount_total but no explicit product lines, synthesize 1 clean product line
  if (productLines.length === 0 && Number(move.amount_total ?? 0) > 0) {
    const defAcc = isCustomer
      ? (isDeferred ? findAccountByCodeOrType(store, '210100', 'liability_current', coId) : resolveRevenueAccountForCategory(store, move.fee_category, coId))
      : findAccountByCodeOrType(store, '610000', 'expense', coId);
    const createdLn = store.create('account.move.line', {
      move_id: move.id,
      display_type: 'product',
      date: entryDate,
      date_maturity: dueDate,
      journal_id: move.journal_id,
      partner_id: move.partner_id,
      name: move.line_description || move.name || 'Fee Assessment',
      account_id: defAcc.id,
      account_name: `${defAcc.code} ${defAcc.name}`,
      quantity: 1,
      price_unit: Number(move.amount_total),
      price_subtotal: Number(move.amount_total),
      company_id: move.company_id,
    }, userId, false);
    productLines = [store.byId('account.move.line', createdLn.id)!];
  }

  const breakdown = computeInvoiceTaxBreakdown(store, move);
  const fxRate = getCurrencyRate(store, move.currency_id ? Number(move.currency_id) : undefined, entryDate);
  const toBase = (amt: number) => ROUND2(amt / (fxRate || 1));

  let totalDebit = 0;
  let totalCredit = 0;

  // 1. Set debit/credit on each Product line
  for (const ln of breakdown.productLines) {
    const baseAmt = toBase(Number(ln.price_subtotal ?? (Number(ln.quantity ?? 1) * Number(ln.price_unit ?? 0))));
    let accId = Number(ln.account_id || 0);
    if (!accId) {
      // Attempt to resolve from account_name prefix like "400000 Academic Tuition Revenue"
      const codePrefix = String(ln.account_name || '').trim().split(/\s+/)[0];
      const byPrefix = codePrefix ? store.all('account.account').find((a) => String(a.code) === codePrefix) : undefined;
      if (byPrefix) {
        accId = byPrefix.id;
      } else if (isCustomer) {
        accId = (isDeferred ? findAccountByCodeOrType(store, '210100', 'liability_current', coId) : resolveRevenueAccountForCategory(store, move.fee_category, coId)).id;
      } else {
        accId = findAccountByCodeOrType(store, '610000', 'expense', coId).id;
      }
    } else if (isCustomer && isDeferred && move.move_type === 'out_invoice') {
      // Route upfront deferred tuition into Unearned / Deferred Tuition Revenue Liability
      accId = findAccountByCodeOrType(store, '210100', 'liability_current', coId).id;
    }

    const mapped = applyFiscalPosition(store, move.fiscal_position_id ? Number(move.fiscal_position_id) : undefined, [], accId);
    const accRec = store.byId('account.account', mapped.accountId);
    // Outgoing Invoice -> Credit Revenue; Customer Credit Note -> Debit Revenue
    // Vendor Bill -> Debit Expense; Vendor Refund -> Credit Expense
    const creditProduct = (move.move_type === 'out_invoice' || move.move_type === 'in_refund');
    const dr = creditProduct ? 0 : baseAmt;
    const cr = creditProduct ? baseAmt : 0;

    ln.display_type = 'product';
    ln.account_id = mapped.accountId;
    if (accRec) ln.account_name = `${accRec.code} ${accRec.name}`;
    ln.date = entryDate;
    ln.date_maturity = dueDate;
    ln.journal_id = move.journal_id;
    ln.partner_id = move.partner_id;
    ln.debit = dr;
    ln.credit = cr;
    ln.balance = ROUND2(dr - cr);
    ln.amount_currency = creditProduct ? -Number(ln.price_subtotal ?? baseAmt) : Number(ln.price_subtotal ?? baseAmt);
    ln.currency_id = move.currency_id;
    ln.company_id = move.company_id;
    totalDebit = ROUND2(totalDebit + dr);
    totalCredit = ROUND2(totalCredit + cr);
  }

  // 2. Create balanced Tax lines
  for (const tb of breakdown.taxBuckets) {
    const tBase = toBase(tb.amount);
    const creditTax = (move.move_type === 'out_invoice' || move.move_type === 'in_refund');
    const dr = creditTax ? 0 : tBase;
    const cr = creditTax ? tBase : 0;
    const tAcc = store.byId('account.account', tb.accountId);
    store.create('account.move.line', {
      move_id: move.id,
      display_type: 'tax',
      date: entryDate,
      date_maturity: dueDate,
      journal_id: move.journal_id,
      partner_id: move.partner_id,
      name: `Tax: ${tb.tax.name}`,
      account_id: tb.accountId,
      account_name: tAcc ? `${tAcc.code} ${tAcc.name}` : 'Tax Account',
      tax_line_id: tb.tax.id,
      quantity: 1,
      price_unit: tb.amount,
      price_subtotal: tb.amount,
      debit: dr,
      credit: cr,
      balance: ROUND2(dr - cr),
      amount_currency: creditTax ? -tb.amount : tb.amount,
      currency_id: move.currency_id,
      company_id: move.company_id,
    }, userId, false);
    totalDebit = ROUND2(totalDebit + dr);
    totalCredit = ROUND2(totalCredit + cr);
  }

  // 3. Create balancing Receivable (120000) or Payable (200100) `payment_term` line
  const counterpartTotal = toBase(breakdown.amountTotal);
  const arApAccount = isCustomer
    ? findAccountByCodeOrType(store, '120000', 'asset_receivable', coId)
    : findAccountByCodeOrType(store, '200100', 'liability_payable', coId);
  const debitCounterpart = (move.move_type === 'out_invoice' || move.move_type === 'in_refund');
  const cpDr = debitCounterpart ? counterpartTotal : 0;
  const cpCr = debitCounterpart ? 0 : counterpartTotal;

  // Guarantee exact zero-sum to the cent
  const diff = ROUND2((totalDebit + cpDr) - (totalCredit + cpCr));
  const finalCpDr = debitCounterpart ? ROUND2(cpDr - diff) : 0;
  const finalCpCr = debitCounterpart ? 0 : ROUND2(cpCr + diff);

  store.create('account.move.line', {
    move_id: move.id,
    display_type: 'payment_term',
    date: entryDate,
    date_maturity: dueDate,
    journal_id: move.journal_id,
    partner_id: move.partner_id,
    name: `${move.name || 'Entry'} — ${isCustomer ? 'Receivable' : 'Payable'}`,
    account_id: arApAccount.id,
    account_name: `${arApAccount.code} ${arApAccount.name}`,
    quantity: 1,
    price_unit: breakdown.amountTotal,
    price_subtotal: breakdown.amountTotal,
    debit: finalCpDr,
    credit: finalCpCr,
    balance: ROUND2(finalCpDr - finalCpCr),
    amount_currency: debitCounterpart ? breakdown.amountTotal : -breakdown.amountTotal,
    currency_id: move.currency_id,
    amount_residual: move.amount_residual !== undefined ? Number(move.amount_residual) : breakdown.amountTotal,
    reconciled: move.payment_state === 'paid',
    company_id: move.company_id,
  }, userId, false);

  totalDebit = ROUND2(totalDebit + finalCpDr);
  totalCredit = ROUND2(totalCredit + finalCpCr);

  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new ValidationError({ amount_total: `Double-entry imbalance detected (Dr ${totalDebit} != Cr ${totalCredit}).` });
  }

  const prevTotal = Number(move.amount_total ?? 0);
  const prevRes = move.amount_residual !== undefined ? Number(move.amount_residual) : prevTotal;
  const alreadyPaid = Math.max(0, ROUND2(prevTotal - prevRes));
  move.amount_untaxed = breakdown.amountUntaxed;
  move.amount_tax = breakdown.amountTax;
  move.amount_total = breakdown.amountTotal;
  move.amount_residual = Math.max(0, ROUND2(breakdown.amountTotal - alreadyPaid));

  return { totalDebit, totalCredit };
}

/**
 * Create a balanced GL entry for an `account.payment` (supports BOTH customer inbound AND vendor/refund outbound)
 * and reconcile it against `targetInvoiceId` if provided.
 */
export function postPaymentAndReconcile(
  store: Store,
  payment: Rec,
  targetInvoiceId?: number,
  userId = 1,
  useOutstandingAccount = false,
): { journalEntry: Rec; invoice?: Rec; matchingNumber?: string } {
  const coId = Number(payment.company_id || 0) || undefined;
  ensureChartOfAccounts(store, coId);

  const journal = resolveBankOrCashJournal(store, payment.journal_id ? Number(payment.journal_id) : undefined, coId);
  const inv = targetInvoiceId ? store.byId('account.move', Number(targetInvoiceId)) : (payment.move_id ? store.byId('account.move', Number(payment.move_id)) : undefined);
  const amount = ROUND2(Number(payment.amount ?? 0));
  if (amount <= 0) {
    throw new ValidationError({ amount: 'Payment amount must be greater than zero.' });
  }

  const isInbound = payment.payment_type !== 'outbound';
  const isSupplier = payment.partner_type === 'supplier' || inv?.move_type === 'in_invoice' || inv?.move_type === 'in_refund';
  const entryDate = String(payment.date || new Date().toISOString().slice(0, 10)).slice(0, 10);

  // Determine Liquidity / Clearing account:
  // 1. Explicit `account.payment.method.line` (`method_line_id`) if linked -> respects Outstanding Receipts/Payments clearing layer (G17)
  // 2. Explicit `useOutstandingAccount` flag
  // 3. Journal default Cash/Bank account
  const methodLine = payment.method_line_id
    ? store.byId('account.payment.method.line', Number(payment.method_line_id))
    : undefined;
  const usesClearing = Boolean(useOutstandingAccount || methodLine?.payment_account_id);

  let liquidityAcc: Rec;
  if (methodLine?.payment_account_id) {
    liquidityAcc = store.byId('account.account', Number(methodLine.payment_account_id))
      ?? findAccountByCodeOrType(store, isInbound ? '101500' : '101510', isInbound ? 'asset_current' : 'liability_current', coId);
  } else if (useOutstandingAccount) {
    liquidityAcc = isInbound
      ? findAccountByCodeOrType(store, '101500', 'asset_current', coId)
      : findAccountByCodeOrType(store, '101510', 'liability_current', coId);
  } else if (journal?.default_account_id) {
    liquidityAcc = store.byId('account.account', Number(journal.default_account_id)) ?? findAccountByCodeOrType(store, '101400', 'asset_cash', coId);
  } else {
    liquidityAcc = journal?.type === 'cash'
      ? findAccountByCodeOrType(store, '101100', 'asset_cash', coId)
      : findAccountByCodeOrType(store, '101400', 'asset_cash', coId);
  }

  const arApAcc = isSupplier
    ? findAccountByCodeOrType(store, '200100', 'liability_payable', coId)
    : findAccountByCodeOrType(store, '120000', 'asset_receivable', coId);

  // Multi-Currency FX Rate Conversion & Realized FX Gain / Loss calculation
  const currencyId = Number(payment.currency_id || inv?.currency_id || 0) || undefined;
  const invDate = String(inv?.date || inv?.invoice_date || entryDate).slice(0, 10);
  const invFxRate = currencyId ? getCurrencyRate(store, currencyId, invDate) : 1;
  const payFxRate = currencyId ? getCurrencyRate(store, currencyId, entryDate) : 1;
  const payBaseAmount = ROUND2(amount / (payFxRate || 1));
  const invBaseAmount = inv && currencyId ? ROUND2(amount / (invFxRate || 1)) : payBaseAmount;
  const fxDiff = ROUND2(payBaseAmount - invBaseAmount);

  // Create balanced GL entry (`move_type: 'entry'`) for the payment
  const je = store.create('account.move', {
    move_type: 'entry',
    partner_id: payment.partner_id || inv?.partner_id,
    student_id: payment.student_id || inv?.student_id,
    journal_id: journal?.id,
    currency_id: currencyId,
    date: entryDate,
    invoice_date: entryDate,
    invoice_date_due: entryDate,
    ref: payment.memo || payment.name || (inv ? `Payment for ${inv.name}` : 'Payment'),
    line_description: payment.memo || `Payment ${payment.name || ''}`.trim(),
    amount_total: payBaseAmount,
    amount_untaxed: payBaseAmount,
    amount_tax: 0,
    amount_residual: 0,
    origin_payment_id: payment.id,
    state: 'draft',
    payment_state: 'paid',
    company_id: coId,
  }, userId, false);

  // Inbound Receive: Debit Bank/Outstanding (at payment FX rate), Credit AR/AP (at invoice FX rate)
  // Outbound Send:   Debit AP/AR (at invoice FX rate), Credit Bank/Outstanding (at payment FX rate)
  const liqLine = store.create('account.move.line', {
    move_id: je.id,
    display_type: 'product',
    date: entryDate,
    date_maturity: entryDate,
    journal_id: journal?.id,
    partner_id: payment.partner_id || inv?.partner_id,
    currency_id: currencyId,
    amount_currency: isInbound ? amount : -amount,
    name: payment.memo || `${payment.name || 'Payment'} (${journal?.name || 'Bank'})`,
    account_id: liquidityAcc.id,
    account_name: `${liquidityAcc.code} ${liquidityAcc.name}`,
    quantity: 1,
    price_unit: payBaseAmount,
    price_subtotal: payBaseAmount,
    debit: isInbound ? payBaseAmount : 0,
    credit: isInbound ? 0 : payBaseAmount,
    balance: isInbound ? payBaseAmount : -payBaseAmount,
    amount_residual: usesClearing ? payBaseAmount : 0,
    reconciled: !usesClearing,
    company_id: coId,
  }, userId, false);

  const counterLine = store.create('account.move.line', {
    move_id: je.id,
    display_type: 'payment_term',
    date: entryDate,
    date_maturity: entryDate,
    journal_id: journal?.id,
    partner_id: payment.partner_id || inv?.partner_id,
    currency_id: currencyId,
    amount_currency: isInbound ? -amount : amount,
    name: inv ? `Settlement of ${inv.name}` : (payment.memo || `Partner Payment ${payment.name || ''}`),
    account_id: arApAcc.id,
    account_name: `${arApAcc.code} ${arApAcc.name}`,
    quantity: 1,
    price_unit: invBaseAmount,
    price_subtotal: invBaseAmount,
    debit: isInbound ? 0 : invBaseAmount,
    credit: isInbound ? invBaseAmount : 0,
    balance: isInbound ? -invBaseAmount : invBaseAmount,
    amount_residual: inv ? 0 : invBaseAmount,
    reconciled: Boolean(inv),
    company_id: coId,
  }, userId, false);

  // Post realized FX Gain/Loss balancing line to 650000 when payment rate != invoice rate
  if (Math.abs(fxDiff) >= 0.01) {
    const fxAcc = findAccountByCodeOrType(store, '650000', 'expense', coId);
    // Inbound: Dr Bank(payBase), Cr AR(invBase) -> if payBase > invBase, Cr FX Gain (fxDiff); else Dr FX Loss (-fxDiff)
    // Outbound: Dr AP(invBase), Cr Bank(payBase) -> if payBase > invBase, Dr FX Loss (fxDiff); else Cr FX Gain (-fxDiff)
    const fxDr = isInbound ? (fxDiff < 0 ? Math.abs(fxDiff) : 0) : (fxDiff > 0 ? fxDiff : 0);
    const fxCr = isInbound ? (fxDiff > 0 ? fxDiff : 0) : (fxDiff < 0 ? Math.abs(fxDiff) : 0);
    store.create('account.move.line', {
      move_id: je.id,
      display_type: 'product',
      date: entryDate,
      date_maturity: entryDate,
      journal_id: journal?.id,
      partner_id: payment.partner_id || inv?.partner_id,
      name: `Realized FX ${fxCr > 0 ? 'Gain' : 'Loss'} (${invFxRate} → ${payFxRate})`,
      account_id: fxAcc.id,
      account_name: `${fxAcc.code} ${fxAcc.name}`,
      quantity: 1,
      price_unit: Math.abs(fxDiff),
      price_subtotal: Math.abs(fxDiff),
      debit: ROUND2(fxDr),
      credit: ROUND2(fxCr),
      balance: ROUND2(fxDr - fxCr),
      company_id: coId,
    }, userId, false);
  }

  const hash = computeInalterableHash(store, je);
  store.write('account.move', je.id, { state: 'posted', inalterable_hash: hash }, userId, false);
  store.write('account.payment', payment.id, {
    journal_id: journal?.id || payment.journal_id,
    journal_entry_id: je.id,
    state: usesClearing ? 'in_process' : 'paid',
    is_reconciled: Boolean(inv) && !usesClearing,
  }, userId, false);

  let matchingNumber: string | undefined;
  let updatedInv: Rec | undefined;

  if (inv) {
    const recResult = reconcileInvoiceWithCounterLine(store, inv, store.byId('account.move.line', counterLine.id)!, amount, userId, usesClearing);
    matchingNumber = recResult.matchingNumber;
    updatedInv = recResult.invoice;

    // Cash Basis Tax Recognition (`tax_exigibility === 'on_payment'`):
    // Proportionally release Cash Basis Tax Transition (220200) -> Output/Input Tax Payable (220100 / 130100)
    const invTotal = Number(inv.amount_total ?? 0);
    const ratio = invTotal > 0 ? Math.min(1, ROUND2(amount / invTotal)) : 0;
    if (ratio > 0) {
      const cashBasisLines = store.all('account.move.line').filter((l) => {
        if (Number(l.move_id) !== inv.id || l.display_type !== 'tax' || !l.tax_line_id) return false;
        const t = store.byId('account.tax', Number(l.tax_line_id));
        return t?.tax_exigibility === 'on_payment';
      });
      if (cashBasisLines.length > 0) {
        const miscJ = resolveDefaultJournal(store, 'entry', coId);
        for (const cbl of cashBasisLines) {
          const tax = store.byId('account.tax', Number(cbl.tax_line_id))!;
          const taxPortion = ROUND2(Math.abs(Number(cbl.balance ?? 0)) * ratio);
          if (taxPortion < 0.01) continue;
          const isPurchase = inv.move_type === 'in_invoice' || inv.move_type === 'in_refund';
          const transAcc = store.byId('account.account', Number(cbl.account_id)) ?? findAccountByCodeOrType(store, '220200', 'liability_current', coId);
          const finalTaxAcc = tax.account_id
            ? store.byId('account.account', Number(tax.account_id)) ?? findAccountByCodeOrType(store, isPurchase ? '130100' : '220100', isPurchase ? 'asset_current' : 'liability_current', coId)
            : findAccountByCodeOrType(store, isPurchase ? '130100' : '220100', isPurchase ? 'asset_current' : 'liability_current', coId);

          const cbMove = store.create('account.move', {
            move_type: 'entry',
            partner_id: inv.partner_id,
            journal_id: miscJ?.id,
            date: entryDate,
            invoice_date: entryDate,
            invoice_date_due: entryDate,
            ref: `CABA:${inv.name}:${payment.name || payment.id}`,
            line_description: `Cash Basis Tax Recognition (${tax.name}) — ${inv.name}`,
            amount_total: taxPortion,
            amount_untaxed: taxPortion,
            amount_tax: 0,
            amount_residual: 0,
            state: 'draft',
            payment_state: 'paid',
            company_id: coId,
          }, userId, false);

          const creditFinal = inv.move_type === 'out_invoice' || inv.move_type === 'in_refund';
          store.create('account.move.line', {
            move_id: cbMove.id, display_type: 'product', date: entryDate, journal_id: miscJ?.id, partner_id: inv.partner_id,
            name: `Release Cash Basis Transition (${tax.name})`,
            account_id: transAcc.id, account_name: `${transAcc.code} ${transAcc.name}`,
            quantity: 1, price_unit: taxPortion, price_subtotal: taxPortion,
            debit: creditFinal ? taxPortion : 0, credit: creditFinal ? 0 : taxPortion, balance: creditFinal ? taxPortion : -taxPortion, company_id: coId,
          }, userId, false);
          store.create('account.move.line', {
            move_id: cbMove.id, display_type: 'tax', date: entryDate, journal_id: miscJ?.id, partner_id: inv.partner_id,
            tax_line_id: tax.id,
            name: `Recognized Cash Basis Tax (${tax.name})`,
            account_id: finalTaxAcc.id, account_name: `${finalTaxAcc.code} ${finalTaxAcc.name}`,
            quantity: 1, price_unit: taxPortion, price_subtotal: taxPortion,
            debit: creditFinal ? 0 : taxPortion, credit: creditFinal ? taxPortion : 0, balance: creditFinal ? -taxPortion : taxPortion, company_id: coId,
          }, userId, false);
          const cbHash = computeInalterableHash(store, cbMove);
          store.write('account.move', cbMove.id, { state: 'posted', inalterable_hash: cbHash }, userId, false);
        }
      }
    }
  }

  void liqLine;
  return { journalEntry: store.byId('account.move', je.id)!, invoice: updatedInv, matchingNumber };
}

/**
 * Reconcile an invoice/bill's Receivable/Payable line with a counter line (from a payment or credit note).
 * Creates `account.partial.reconcile` and `account.full.reconcile` with matching code (`A0001`).
 */
export function reconcileInvoiceWithCounterLine(
  store: Store,
  inv: Rec,
  counterLine: Rec,
  amount: number,
  userId = 1,
  markInPaymentIfSettled = false,
): { invoice: Rec; matchingNumber?: string; partialId: number } {
  const coId = Number(inv.company_id || 0) || undefined;
  const currentDue = ROUND2(Number(inv.amount_residual ?? inv.amount_total ?? 0));
  const applied = Math.min(currentDue, ROUND2(amount));

  const invArApLine = store.all('account.move.line').find(
    (l) => Number(l.move_id) === inv.id && l.display_type === 'payment_term',
  ) ?? store.all('account.move.line').find((l) => Number(l.move_id) === inv.id);

  const nextResidual = Math.max(0, ROUND2(currentDue - applied));
  const isSettled = nextResidual <= 0.01;
  const counterMove = store.byId('account.move', Number(counterLine.move_id));
  const isCreditNote = counterMove?.move_type === 'out_refund' || counterMove?.move_type === 'in_refund';

  let fullRec: Rec | undefined;
  if (isSettled) {
    fullRec = store.create('account.full.reconcile', { company_id: coId }, userId, false);
  }

  const debitLineId = Number(invArApLine?.debit ?? 0) > 0 ? invArApLine!.id : counterLine.id;
  const creditLineId = Number(invArApLine?.debit ?? 0) > 0 ? counterLine.id : (invArApLine?.id ?? counterLine.id);

  const partial = store.create('account.partial.reconcile', {
    debit_move_id: debitLineId,
    credit_move_id: creditLineId,
    debit_move_header_id: Number(invArApLine?.debit ?? 0) > 0 ? inv.id : counterLine.move_id,
    credit_move_header_id: Number(invArApLine?.debit ?? 0) > 0 ? counterLine.move_id : inv.id,
    amount: applied,
    full_reconcile_id: fullRec?.id,
    max_date: new Date().toISOString().slice(0, 10),
    company_id: coId,
  }, userId, false);

  if (invArApLine) {
    invArApLine.amount_residual = nextResidual;
    invArApLine.reconciled = isSettled;
    if (fullRec?.name) invArApLine.matching_number = fullRec.name;
  }

  const counterRes = Math.max(0, ROUND2(Number(counterLine.amount_residual ?? Math.abs(Number(counterLine.balance ?? applied))) - applied));
  counterLine.amount_residual = counterRes;
  counterLine.reconciled = counterRes <= 0.01;
  if (fullRec?.name) counterLine.matching_number = fullRec.name;

  if (isCreditNote && counterMove) {
    const cnRes = Math.max(0, ROUND2(Number(counterMove.amount_residual ?? counterMove.amount_total ?? 0) - applied));
    store.write('account.move', counterMove.id, {
      amount_residual: cnRes,
      payment_state: cnRes <= 0.01 ? 'paid' : 'partial',
    }, userId, false);
  }

  const nextPaymentState = isSettled
    ? (isCreditNote ? 'reversed' : markInPaymentIfSettled ? 'in_payment' : 'paid')
    : 'partial';

  const updatedInv = store.write('account.move', inv.id, {
    amount_residual: nextResidual,
    payment_state: nextPaymentState,
    payment_count: isCreditNote ? Number(inv.payment_count ?? 0) : Number(inv.payment_count ?? 0) + 1,
  }, userId, false);

  return { invoice: updatedInv, matchingNumber: fullRec?.name, partialId: partial.id };
}

/**
 * Find unreconciled Outstanding Credits (posted credit notes or unallocated advance payments) for a partner/student.
 */
export function findOutstandingCreditsForInvoice(store: Store, inv: Rec): {
  type: 'credit_note' | 'advance_payment';
  move_id: number;
  line_id: number;
  name: string;
  date: string;
  amount_available: number;
}[] {
  if (inv.state !== 'posted' || inv.payment_state === 'paid' || inv.payment_state === 'reversed') return [];
  const isOutInv = inv.move_type === 'out_invoice';
  const isInInv = inv.move_type === 'in_invoice';
  if (!isOutInv && !isInInv) return [];

  const partnerId = Number(inv.partner_id || 0);
  if (!partnerId) return [];

  // Family & Sibling Credit Discovery (G8): include the student's own partner_id PLUS any sibling students sharing the same `op.parent`
  const eligiblePartnerIds = new Set<number>([partnerId]);
  const siblingNameByPartner = new Map<number, string>();
  if (isOutInv && inv.student_id) {
    const stu = store.byId('op.student', Number(inv.student_id));
    if (stu) {
      const parentIds = new Set<number>(Array.isArray(stu.parent_ids) ? stu.parent_ids.map(Number) : []);
      for (const par of store.all('op.parent')) {
        if (Array.isArray(par.student_ids) && par.student_ids.map(Number).includes(stu.id)) {
          parentIds.add(par.id);
        }
      }
      for (const pid of parentIds) {
        const par = store.byId('op.parent', pid);
        const sibIds: number[] = Array.isArray(par?.student_ids) ? par!.student_ids.map(Number) : [];
        for (const sid of sibIds) {
          if (sid === stu.id) continue;
          const sib = store.byId('op.student', sid);
          if (sib?.partner_id) {
            eligiblePartnerIds.add(Number(sib.partner_id));
            siblingNameByPartner.set(Number(sib.partner_id), store.displayName('op.student', sib));
          }
        }
      }
    }
  }

  const results: {
    type: 'credit_note' | 'advance_payment';
    move_id: number;
    line_id: number;
    name: string;
    date: string;
    amount_available: number;
  }[] = [];

  // 1. Open Credit Notes (`out_refund` for `out_invoice`, `in_refund` for `in_invoice`) across partner + siblings
  const targetRefundType = isOutInv ? 'out_refund' : 'in_refund';
  for (const cn of store.all('account.move')) {
    if (cn.state !== 'posted' || cn.move_type !== targetRefundType) continue;
    if (!eligiblePartnerIds.has(Number(cn.partner_id))) continue;
    const avail = ROUND2(Number(cn.amount_residual ?? 0));
    if (avail <= 0.01) continue;
    const ln = store.all('account.move.line').find((l) => Number(l.move_id) === cn.id && l.display_type === 'payment_term')
      ?? store.all('account.move.line').find((l) => Number(l.move_id) === cn.id);
    if (!ln) continue;
    const sibTag = siblingNameByPartner.get(Number(cn.partner_id));
    results.push({
      type: 'credit_note',
      move_id: cn.id,
      line_id: ln.id,
      name: `${String(cn.name || `CN/${cn.id}`)}${sibTag ? ` (Sibling: ${sibTag})` : ''}`,
      date: String(cn.invoice_date || cn.date || ''),
      amount_available: avail,
    });
  }

  // 2. Unallocated Advance Payments (posted payment journal entries with residual > 0 on AR/AP) across partner + siblings
  for (const pay of store.all('account.payment')) {
    if (pay.state !== 'paid' && pay.state !== 'in_process') continue;
    if (!eligiblePartnerIds.has(Number(pay.partner_id))) continue;
    if (isOutInv && pay.payment_type !== 'inbound') continue;
    if (isInInv && pay.payment_type !== 'outbound') continue;
    if (!pay.journal_entry_id) continue;
    const ln = store.all('account.move.line').find(
      (l) => Number(l.move_id) === Number(pay.journal_entry_id) && l.display_type === 'payment_term' && !l.reconciled && Number(l.amount_residual ?? 0) > 0.01,
    );
    if (!ln) continue;
    const sibTag = siblingNameByPartner.get(Number(pay.partner_id));
    results.push({
      type: 'advance_payment',
      move_id: Number(pay.journal_entry_id),
      line_id: ln.id,
      name: `${String(pay.name || `PAY/${pay.id}`)}${sibTag ? ` (Sibling: ${sibTag})` : ''}`,
      date: String(pay.date || ''),
      amount_available: ROUND2(Number(ln.amount_residual)),
    });
  }

  return results;
}

/**
 * Generate monthly Deferred Revenue / Expense recognition journal entries between `deferred_start_date` and `deferred_end_date`.
 */
export function generateDeferredRecognitionEntries(store: Store, move: Rec, userId = 1): Rec[] {
  if (move.state !== 'posted') {
    throw new ValidationError({ state: 'Post the invoice before generating deferred recognition entries.' });
  }
  const startStr = String(move.deferred_start_date || '').slice(0, 10);
  const endStr = String(move.deferred_end_date || '').slice(0, 10);
  if (!startStr || !endStr || endStr < startStr) {
    throw new ValidationError({ deferred_start_date: 'Set a valid Deferred Start Date and Deferred End Date first.' });
  }
  const existing = store.all('account.move').filter((m) => m.move_type === 'entry' && String(m.ref || '').startsWith(`DEFER:${move.name}:`));
  if (existing.length > 0) {
    throw new ValidationError({ deferred_start_date: `Deferred recognition entries (${existing.length}) have already been generated for ${move.name}.` });
  }

  const coId = Number(move.company_id || 0) || undefined;
  ensureChartOfAccounts(store, coId);
  const startDt = new Date(`${startStr}T00:00:00Z`);
  const endDt = new Date(`${endStr}T00:00:00Z`);
  const months: string[] = [];
  const cur = new Date(Date.UTC(startDt.getUTCFullYear(), startDt.getUTCMonth(), 1));
  const endMonth = new Date(Date.UTC(endDt.getUTCFullYear(), endDt.getUTCMonth(), 1));
  while (cur <= endMonth && months.length < 36) {
    const lastDay = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 0));
    months.push(lastDay.toISOString().slice(0, 10));
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }
  if (months.length === 0) months.push(endStr);

  const totalToRecognize = ROUND2(Number(move.amount_untaxed ?? move.amount_total ?? 0));
  const perMonth = ROUND2(totalToRecognize / months.length);
  const deferredAcc = findAccountByCodeOrType(store, '210100', 'liability_current', coId);
  const targetRevAcc = resolveRevenueAccountForCategory(store, move.fee_category, coId);
  const miscJournal = resolveDefaultJournal(store, 'entry', coId);

  const created: Rec[] = [];
  let remaining = totalToRecognize;
  for (let i = 0; i < months.length; i++) {
    const amt = i === months.length - 1 ? ROUND2(remaining) : perMonth;
    remaining = ROUND2(remaining - amt);
    const dt = months[i];
    const je = store.create('account.move', {
      move_type: 'entry',
      partner_id: move.partner_id,
      student_id: move.student_id,
      journal_id: miscJournal?.id,
      date: dt,
      invoice_date: dt,
      invoice_date_due: dt,
      ref: `DEFER:${move.name}:${i + 1}/${months.length}`,
      line_description: `Deferred Tuition Recognition (${i + 1}/${months.length}) — ${move.name}`,
      amount_total: amt,
      amount_untaxed: amt,
      amount_tax: 0,
      amount_residual: 0,
      state: 'draft',
      payment_state: 'paid',
      company_id: coId,
    }, userId, false);

    // Debit Deferred Tuition Liability (210100), Credit Academic Tuition Revenue (400000)
    store.create('account.move.line', {
      move_id: je.id, display_type: 'product', date: dt, journal_id: miscJournal?.id, partner_id: move.partner_id,
      name: `Release Unearned Revenue (${dt.slice(0, 7)}) — ${move.name}`,
      account_id: deferredAcc.id, account_name: `${deferredAcc.code} ${deferredAcc.name}`,
      quantity: 1, price_unit: amt, price_subtotal: amt, debit: amt, credit: 0, balance: amt, company_id: coId,
    }, userId, false);
    store.create('account.move.line', {
      move_id: je.id, display_type: 'product', date: dt, journal_id: miscJournal?.id, partner_id: move.partner_id,
      name: `Recognized Tuition Revenue (${dt.slice(0, 7)}) — ${move.name}`,
      account_id: targetRevAcc.id, account_name: `${targetRevAcc.code} ${targetRevAcc.name}`,
      quantity: 1, price_unit: amt, price_subtotal: amt, debit: 0, credit: amt, balance: -amt, company_id: coId,
    }, userId, false);

    const hash = computeInalterableHash(store, je);
    store.write('account.move', je.id, { state: 'posted', inalterable_hash: hash }, userId, false);
    created.push(store.byId('account.move', je.id)!);
  }
  return created;
}

/**
 * Compute real GL-derived Journal Dashboard metrics (replaces hardcoded `45000` petty cash & fake `chartBars`).
 */
export function computeJournalDashboardStats(store: Store, journal: Rec) {
  const coId = Number(journal.company_id || 0);
  const moves = store.all('account.move').filter((m) => !coId || !m.company_id || Number(m.company_id) === coId || Number(m.journal_id) === journal.id);
  const matching =
    journal.type === 'sale' ? moves.filter((m) => m.move_type === 'out_invoice')
    : journal.type === 'purchase' ? moves.filter((m) => m.move_type === 'in_invoice')
    : moves.filter((m) => Number(m.journal_id) === journal.id);

  const draftMoves = matching.filter((m) => m.state === 'draft');
  const unpaidMoves = matching.filter((m) => m.state === 'posted' && m.payment_state !== 'paid' && m.payment_state !== 'reversed');
  const todayIso = new Date().toISOString().slice(0, 10);
  const lateMoves = unpaidMoves.filter((m) => m.invoice_date_due && String(m.invoice_date_due) < todayIso);
  const unpaidAmount = ROUND2(unpaidMoves.reduce((s, m) => s + Number(m.amount_residual ?? m.amount_total ?? 0), 0));
  const lateAmount = ROUND2(lateMoves.reduce((s, m) => s + Number(m.amount_residual ?? m.amount_total ?? 0), 0));

  // Real GL balance for Bank / Cash journals from their `default_account_id` (falling back to inbound - outbound payments on this journal)
  let balance = 0;
  if (journal.type === 'bank' || journal.type === 'cash' || journal.type === 'credit') {
    if (journal.default_account_id) {
      balance = computeAccountBalance(store, Number(journal.default_account_id));
    }
    if (balance === 0) {
      const pays = store.all('account.payment').filter((p) => Number(p.journal_id) === journal.id && (p.state === 'paid' || p.state === 'in_process'));
      const payNet = pays.reduce((s, p) => s + (p.payment_type === 'outbound' ? -Number(p.amount ?? 0) : Number(p.amount ?? 0)), 0);
      const stmtNet = store.all('account.bank.statement.line').filter((l) => Number(l.journal_id) === journal.id).reduce((s, l) => s + Number(l.amount ?? 0), 0);
      balance = ROUND2(payNet !== 0 ? payNet : stmtNet);
    }
  } else {
    balance = ROUND2(matching.filter((m) => m.state === 'posted').reduce((s, m) => s + Number(m.amount_total ?? 0), 0));
  }

  // Real 6-month historical bar chart derived from actual posted move dates
  const now = new Date();
  const monthKeys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    monthKeys.push(d.toISOString().slice(0, 7));
  }
  const rawBars = monthKeys.map((ym) => {
    if (journal.type === 'bank' || journal.type === 'cash') {
      return store
        .all('account.payment')
        .filter((p) => Number(p.journal_id) === journal.id && String(p.date || '').startsWith(ym))
        .reduce((s, p) => s + Number(p.amount ?? 0), 0);
    }
    return matching
      .filter((m) => m.state === 'posted' && String(m.invoice_date || m.date || '').startsWith(ym))
      .reduce((s, m) => s + Number(m.amount_total ?? 0), 0);
  });
  const maxBar = Math.max(1, ...rawBars);
  const chartBars = rawBars.map((v) => Math.max(4, Math.round((v / maxBar) * 100)));

  const unreconciledStmtLines = store.all('account.bank.statement.line').filter((l) => Number(l.journal_id) === journal.id && !l.is_reconciled).length;

  return {
    toValidate: draftMoves.length,
    unpaidCount: unpaidMoves.length,
    unpaidAmount,
    lateCount: lateMoves.length,
    lateAmount,
    balance,
    unreconciledCount: unreconciledStmtLines,
    chartBars,
  };
}

/**
 * Post balanced Inventory Valuation double-entry GL entry upon `stock.picking` validation.
 * Incoming Receipt: Debit Inventory (140000), Credit Stock Interim (140100)
 * Outgoing Delivery: Debit Operating / COGS Expense (610000), Credit Inventory (140000)
 */
export function postInventoryValuationGL(store: Store, picking: Rec, userId = 1): Rec | null {
  const moves = store.all('stock.move').filter((m) => Number(m.picking_id) === picking.id);
  let totalVal = 0;
  for (const sm of moves) {
    const prod = sm.product_id ? store.byId('product.template', Number(sm.product_id)) : undefined;
    const qty = Number(sm.quantity_done ?? sm.product_uom_qty ?? 1);
    const unitCost = Number(sm.unit_cost ?? prod?.list_price ?? 0);
    if (qty > 0 && unitCost > 0) totalVal = ROUND2(totalVal + qty * unitCost);
  }
  if (totalVal <= 0) return null;

  const coId = Number(picking.company_id || 0) || undefined;
  ensureChartOfAccounts(store, coId);
  const invAcc = findAccountByCodeOrType(store, '140000', 'asset_current', coId);
  const interimAcc = findAccountByCodeOrType(store, '140100', 'asset_current', coId);
  const cogsAcc = findAccountByCodeOrType(store, '610000', 'expense', coId);
  const miscJournal = resolveDefaultJournal(store, 'entry', coId);
  const dt = new Date().toISOString().slice(0, 10);
  const isIncoming = picking.picking_type === 'incoming';
  const drAcc = isIncoming ? invAcc : cogsAcc;
  const crAcc = isIncoming ? interimAcc : invAcc;

  const je = store.create('account.move', {
    move_type: 'entry',
    partner_id: picking.partner_id,
    journal_id: miscJournal?.id,
    date: dt,
    invoice_date: dt,
    invoice_date_due: dt,
    ref: `STOCK:${picking.name}`,
    line_description: `Inventory Valuation (${isIncoming ? 'Receipt' : 'Delivery'}) — ${picking.name}`,
    amount_total: totalVal,
    amount_untaxed: totalVal,
    amount_tax: 0,
    amount_residual: 0,
    state: 'draft',
    payment_state: 'paid',
    company_id: coId,
  }, userId, false);

  store.create('account.move.line', {
    move_id: je.id, display_type: 'product', date: dt, journal_id: miscJournal?.id, partner_id: picking.partner_id,
    name: `${picking.name} — ${drAcc.name}`, account_id: drAcc.id, account_name: `${drAcc.code} ${drAcc.name}`,
    quantity: 1, price_unit: totalVal, price_subtotal: totalVal, debit: totalVal, credit: 0, balance: totalVal, company_id: coId,
  }, userId, false);
  store.create('account.move.line', {
    move_id: je.id, display_type: 'product', date: dt, journal_id: miscJournal?.id, partner_id: picking.partner_id,
    name: `${picking.name} — ${crAcc.name}`, account_id: crAcc.id, account_name: `${crAcc.code} ${crAcc.name}`,
    quantity: 1, price_unit: totalVal, price_subtotal: totalVal, debit: 0, credit: totalVal, balance: -totalVal, company_id: coId,
  }, userId, false);

  const hash = computeInalterableHash(store, je);
  return store.write('account.move', je.id, { state: 'posted', inalterable_hash: hash }, userId, false);
}

/**
 * Automatically populate `account.analytic.line` records for revenue/expense lines on posted moves
 * so Campus / Departmental Analytic Reports stay synchronized with the General Ledger.
 */
export function postAnalyticLinesForMove(store: Store, move: Rec, userId = 1): number {
  const lines = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id && l.display_type === 'product');
  let created = 0;
  for (const ln of lines) {
    const acc = ln.account_id ? store.byId('account.account', Number(ln.account_id)) : undefined;
    const t = String(acc?.account_type || '');
    if (!t.startsWith('income') && !t.startsWith('expense')) continue;
    const amt = ROUND2(Number(ln.credit ?? 0) - Number(ln.debit ?? 0));
    if (Math.abs(amt) < 0.01) continue;
    store.create('account.analytic.line', {
      name: `${move.name || 'Entry'}: ${ln.name || acc?.name || 'Analytic Entry'}`,
      date: String(ln.date || move.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      amount: amt,
      unit_amount: Number(ln.quantity ?? 1),
      account_id: acc?.id,
      partner_id: ln.partner_id || move.partner_id,
      company_id: ln.company_id || move.company_id || 1,
    }, userId, false);
    created++;
  }
  return created;
}
