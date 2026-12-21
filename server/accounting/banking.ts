import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { Rec, Store } from '../store.js';
import { ValidationError } from '../sanitizer.js';
import {
  computeInalterableHash,
  ensureChartOfAccounts,
  findAccountByCodeOrType,
  getCurrencyForCompany,
  postPaymentAndReconcile,
  reconcileInvoiceWithCounterLine,
  resolveBankOrCashJournal,
  ROUND2,
} from './gl.js';
import { dispatchLiveGatewayPayment, verifyProviderWebhookSignature } from './gateways.js';
import { getAllRecordSecrets } from './secrets.js';

export interface BankPresetConfig {
  label: string;
  driver: string;
  file_format: 'csv' | 'xlsx' | 'ofx' | 'mt940' | 'camt053';
  skip_header_rows?: number;
  date_format?: 'auto' | 'yyyy-mm-dd' | 'dd/mm/yyyy' | 'mm/dd/yyyy';
  date_col: string;
  narration_col: string;
  reference_col: string;
  debit_col: string;
  credit_col: string;
  amount_col: string;
  balance_col: string;
}

export const BANK_STATEMENT_PRESETS: Record<string, BankPresetConfig> = {
  generic_csv: { label: 'Universal CSV Statement', driver: 'manual_file', file_format: 'csv', date_col: 'Date', narration_col: 'Description', reference_col: 'Reference', debit_col: 'Debit', credit_col: 'Credit', amount_col: '', balance_col: 'Balance' },
  generic_xlsx: { label: 'Universal Excel (.xlsx) Statement', driver: 'manual_file', file_format: 'xlsx', date_col: 'Date', narration_col: 'Description', reference_col: 'Reference', debit_col: 'Debit', credit_col: 'Credit', amount_col: '', balance_col: 'Balance' },
  kcb_csv: { label: 'KCB Bank Statement (CSV)', driver: 'kcb_buni', file_format: 'csv', date_col: 'Transaction Date', narration_col: 'Narrative', reference_col: 'Reference No', debit_col: 'Debit', credit_col: 'Credit', amount_col: '', balance_col: 'Running Balance' },
  equity_csv: { label: 'Equity Bank Statement (CSV)', driver: 'equity_jenga', file_format: 'csv', date_col: 'Date', narration_col: 'Transaction Particulars', reference_col: 'Ref No', debit_col: 'Withdrawal', credit_col: 'Deposit', amount_col: '', balance_col: 'Balance' },
  coop_csv: { label: 'Co-operative Bank Statement (CSV)', driver: 'coop_connect', file_format: 'csv', date_col: 'Value Date', narration_col: 'Details', reference_col: 'Cheque/Ref', debit_col: 'Dr Amount', credit_col: 'Cr Amount', amount_col: '', balance_col: 'Balance' },
  absa_csv: { label: 'Absa / Barclays Statement (CSV)', driver: 'manual_file', file_format: 'csv', date_col: 'Date', narration_col: 'Description', reference_col: 'Reference', debit_col: 'Money Out', credit_col: 'Money In', amount_col: '', balance_col: 'Balance' },
  stanchart_csv: { label: 'Standard Chartered Statement (CSV)', driver: 'manual_file', file_format: 'csv', date_col: 'Post Date', narration_col: 'Transaction Description', reference_col: 'Bank Ref', debit_col: 'Debit', credit_col: 'Credit', amount_col: '', balance_col: 'Balance' },
  ncba_csv: { label: 'NCBA Bank Statement (CSV)', driver: 'ncba_api', file_format: 'csv', date_col: 'Txn Date', narration_col: 'Narration', reference_col: 'Trans Ref', debit_col: 'Debit', credit_col: 'Credit', amount_col: '', balance_col: 'Balance' },
  mpesa_portal_csv: { label: 'M-Pesa Org Portal Statement (CSV)', driver: 'mpesa_portal', file_format: 'csv', date_col: 'Completion Time', narration_col: 'Details', reference_col: 'Receipt No.', debit_col: 'Withdrawn', credit_col: 'Paid In', amount_col: '', balance_col: 'Balance' },
  swift_mt940: { label: 'SWIFT MT940 International Bank Feed', driver: 'manual_file', file_format: 'mt940', date_col: '', narration_col: '', reference_col: '', debit_col: '', credit_col: '', amount_col: '', balance_col: '' },
  ofx_qfx: { label: 'OFX / QFX Bank Statement', driver: 'manual_file', file_format: 'ofx', date_col: '', narration_col: '', reference_col: '', debit_col: '', credit_col: '', amount_col: '', balance_col: '' },
  camt053: { label: 'ISO 20022 CAMT.053 XML Statement', driver: 'manual_file', file_format: 'camt053', date_col: '', narration_col: '', reference_col: '', debit_col: '', credit_col: '', amount_col: '', balance_col: '' },
};

export interface ParsedStatementRow {
  date: string;
  payment_ref: string;
  transaction_ref: string;
  partner_name?: string;
  amount: number;
}

function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function normalizeDate(raw: string, dateFormat?: string): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Excel serial date number (e.g., 46200)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    const epoch = Date.UTC(1899, 11, 30) + serial * 86400000;
    return new Date(epoch).toISOString().slice(0, 10);
  }
  const slash = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (slash) {
    const yr = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    if (dateFormat === 'mm/dd/yyyy') {
      return `${yr}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    }
    return `${yr}-${slash[2].padStart(2, '0')}-${slash[1].padStart(2, '0')}`;
  }
  if (/^\d{8}/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{6}$/.test(s)) return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
  return new Date().toISOString().slice(0, 10);
}

function parseMoney(raw: string): number {
  const cleaned = String(raw || '').replace(/[^0-9.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? ROUND2(n) : 0;
}

/**
 * Pure-Node OOXML (.xlsx) zip reader -> extracts first worksheet into a 2D string table (zero external dependencies).
 */
function extractXlsxGridFromBase64(base64OrRaw: string): string[][] {
  const cleanB64 = base64OrRaw.replace(/^data:[^;]+;base64,/, '').trim();
  const buf = Buffer.from(cleanB64, 'base64');
  const files = new Map<string, string>();

  // Parse ZIP local file headers (PK\x03\x04) & central directory entries cleanly
  let offset = 0;
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const compMethod = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const fileName = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (compSize > 0 && dataEnd <= buf.length) {
      const slice = buf.subarray(dataStart, dataEnd);
      try {
        const content = compMethod === 8 ? zlib.inflateRawSync(slice).toString('utf8') : slice.toString('utf8');
        files.set(fileName, content);
      } catch {
        // Skip unreadable entry
      }
    }
    offset = dataEnd;
  }

  // Parse sharedStrings.xml if present
  const sharedStrings: string[] = [];
  const ssXml = files.get('xl/sharedStrings.xml') || '';
  if (ssXml) {
    const siMatches = ssXml.match(/<si>[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const texts = Array.from(si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)).map((m) =>
        m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'),
      );
      sharedStrings.push(texts.join(''));
    }
  }

  const sheetXml = files.get('xl/worksheets/sheet1.xml') || Array.from(files.entries()).find(([k]) => k.startsWith('xl/worksheets/sheet'))?.[1] || '';
  if (!sheetXml) return [];

  const colIndex = (ref: string): number => {
    const letters = ref.replace(/[0-9]/g, '').toUpperCase();
    let idx = 0;
    for (let i = 0; i < letters.length; i++) idx = idx * 26 + (letters.charCodeAt(i) - 64);
    return Math.max(0, idx - 1);
  };

  const rows: string[][] = [];
  const rowMatches = sheetXml.match(/<row[^>]*>[\s\S]*?<\/row>/g) ?? [];
  for (const rXml of rowMatches) {
    const rowArr: string[] = [];
    const cellMatches = rXml.match(/<c\b[^>]*>[\s\S]*?<\/c>/g) ?? [];
    for (const cXml of cellMatches) {
      const refM = cXml.match(/\br="([A-Z]+\d+)"/i);
      const typeM = cXml.match(/\bt="([^"]+)"/i);
      const col = refM ? colIndex(refM[1]) : rowArr.length;
      const cellType = typeM?.[1] || '';
      let val = '';
      if (cellType === 'inlineStr') {
        const tM = cXml.match(/<t[^>]*>([\s\S]*?)<\/t>/);
        val = tM ? tM[1] : '';
      } else {
        const vM = cXml.match(/<v>([\s\S]*?)<\/v>/);
        if (vM) {
          val = cellType === 's' ? (sharedStrings[Number(vM[1])] ?? '') : vM[1];
        }
      }
      rowArr[col] = val.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
    }
    if (rowArr.some((c) => c && c.length > 0)) rows.push(rowArr);
  }
  return rows;
}

function parseTabularRows(grid: string[][], cfg?: Partial<BankPresetConfig>): ParsedStatementRow[] {
  const skip = Math.max(0, Number(cfg?.skip_header_rows ?? 0));
  const sliced = grid.slice(skip);
  if (sliced.length < 2) return [];
  const headers = sliced[0].map((h) => String(h || '').trim().toLowerCase());

  const findCol = (preferred: string | undefined, fallbacks: string[]): number => {
    const targets = [preferred, ...fallbacks].filter(Boolean).map((s) => s!.toLowerCase());
    for (const t of targets) {
      const idx = headers.findIndex((h) => h === t || h.includes(t));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const dateIdx = findCol(cfg?.date_col, ['date', 'time', 'value date', 'post date']);
  const narrIdx = findCol(cfg?.narration_col, ['description', 'narration', 'narrative', 'details', 'particulars', 'memo']);
  const refIdx = findCol(cfg?.reference_col, ['reference', 'ref', 'receipt', 'cheque']);
  const debitIdx = findCol(cfg?.debit_col, ['debit', 'withdrawal', 'withdrawn', 'money out', 'dr']);
  const creditIdx = findCol(cfg?.credit_col, ['credit', 'deposit', 'paid in', 'money in', 'cr']);
  const amountIdx = findCol(cfg?.amount_col, ['amount']);

  const rows: ParsedStatementRow[] = [];
  for (let i = 1; i < sliced.length; i++) {
    const cols = sliced[i];
    if (!cols || cols.length === 0) continue;
    let amount = 0;
    if (amountIdx >= 0 && cols[amountIdx]) {
      amount = parseMoney(cols[amountIdx]);
    } else {
      const cr = creditIdx >= 0 ? Math.abs(parseMoney(cols[creditIdx])) : 0;
      const dr = debitIdx >= 0 ? Math.abs(parseMoney(cols[debitIdx])) : 0;
      amount = ROUND2(cr - dr);
    }
    if (Math.abs(amount) < 0.005) continue;
    rows.push({
      date: normalizeDate(dateIdx >= 0 ? cols[dateIdx] : '', cfg?.date_format),
      payment_ref: (narrIdx >= 0 && cols[narrIdx]) ? cols[narrIdx] : `Bank Line #${i}`,
      transaction_ref: (refIdx >= 0 && cols[refIdx]) ? cols[refIdx] : `STMT-${i}`,
      amount,
    });
  }
  return rows;
}

/**
 * Universal bank statement parser supporting CSV, Excel (.xlsx base64), OFX/QFX, SWIFT MT940, and ISO 20022 CAMT.053.
 */
export function parseBankStatementContent(
  rawText: string,
  format: 'csv' | 'xlsx' | 'ofx' | 'mt940' | 'camt053',
  cfg?: Partial<BankPresetConfig>,
): ParsedStatementRow[] {
  const text = String(rawText || '').trim();
  if (!text) return [];

  if (format === 'xlsx') {
    const grid = extractXlsxGridFromBase64(text);
    return parseTabularRows(grid, cfg);
  }

  if (format === 'ofx') {
    const blocks = text.split(/<STMTTRN>/i).slice(1);
    return blocks.map((b, idx) => {
      const tag = (t: string) => {
        const m = b.match(new RegExp(`<${t}>([^<\\r\\n]+)`, 'i'));
        return m ? m[1].trim() : '';
      };
      return {
        date: normalizeDate(tag('DTPOSTED'), cfg?.date_format),
        payment_ref: tag('MEMO') || tag('NAME') || `OFX Txn #${idx + 1}`,
        transaction_ref: tag('FITID') || tag('REFNUM') || `OFX-${idx + 1}`,
        partner_name: tag('NAME') || undefined,
        amount: parseMoney(tag('TRNAMT')),
      };
    }).filter((r) => Math.abs(r.amount) > 0.005);
  }

  if (format === 'mt940') {
    const lines = text.split(/\r?\n/);
    const rows: ParsedStatementRow[] = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^:61:(\d{6})(?:\d{4})?(C|D|RC|RD)([0-9,\.]+)/);
      if (!m) continue;
      const dt = normalizeDate(m[1], cfg?.date_format);
      const sign = m[2].startsWith('D') ? -1 : 1;
      const amt = ROUND2(Number(m[3].replace(',', '.')) * sign);
      let narr = '';
      if (lines[i + 1]?.startsWith(':86:')) {
        narr = lines[i + 1].slice(4).trim();
      }
      rows.push({
        date: dt,
        payment_ref: narr || `MT940 Transaction #${rows.length + 1}`,
        transaction_ref: `MT940-${dt}-${rows.length + 1}`,
        amount: amt,
      });
    }
    return rows;
  }

  if (format === 'camt053') {
    const entries = text.split(/<Ntry>/i).slice(1);
    return entries.map((e, idx) => {
      const tag = (t: string) => {
        const m = e.match(new RegExp(`<${t}[^>]*>([^<]+)</${t}>`, 'i'));
        return m ? m[1].trim() : '';
      };
      const cdtDbt = tag('CdtDbtInd').toUpperCase();
      const rawAmt = parseMoney(tag('Amt'));
      const signedAmt = cdtDbt === 'DBIT' ? -Math.abs(rawAmt) : Math.abs(rawAmt);
      return {
        date: normalizeDate(tag('Dt') || tag('BookgDt'), cfg?.date_format),
        payment_ref: tag('Ustrd') || tag('AddtlNtryInf') || `CAMT.053 Entry #${idx + 1}`,
        transaction_ref: tag('AcctSvcrRef') || tag('EndToEndId') || `CAMT-${idx + 1}`,
        partner_name: tag('Nm') || undefined,
        amount: signedAmt,
      };
    }).filter((r) => Math.abs(r.amount) > 0.005);
  }

  // CSV with configurable column headers & skip_header_rows
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const grid = lines.map((l) => parseCsvLine(l));
  return parseTabularRows(grid, cfg);
}

/**
 * Import a bank statement into `account.bank.statement` + `account.bank.statement.line`,
 * creating a balanced Bank Suspense GL entry (`Debit Bank, Credit Bank Suspense`) per line.
 */
export function importBankStatement(
  store: Store,
  opts: {
    journal_id: number;
    feed_config_id?: number;
    name?: string;
    date?: string;
    format?: 'csv' | 'xlsx' | 'ofx' | 'mt940' | 'camt053';
    content?: string;
    rows?: ParsedStatementRow[];
    auto_reconcile?: boolean;
  },
  userId = 1,
): { statement: Rec; linesCreated: number; autoReconciled: number } {
  const journal = store.byId('account.journal', Number(opts.journal_id));
  if (!journal) throw new ValidationError({ journal_id: 'Select a valid Bank or Mobile Money Journal.' });
  const coId = Number(journal.company_id || 0) || undefined;
  ensureChartOfAccounts(store, coId);

  const feedCfg = opts.feed_config_id
    ? store.byId('account.bank.feed.config', Number(opts.feed_config_id))
    : store.all('account.bank.feed.config').find((c) => Number(c.journal_id) === journal.id && c.active !== false);

  const fmt = (opts.format || feedCfg?.file_format || 'csv') as 'csv' | 'xlsx' | 'ofx' | 'mt940' | 'camt053';
  const parsedRows = Array.isArray(opts.rows) && opts.rows.length > 0
    ? opts.rows
    : parseBankStatementContent(opts.content || '', fmt, feedCfg as Partial<BankPresetConfig> | undefined);

  if (parsedRows.length === 0) {
    throw new ValidationError({ content: `No valid transactions could be parsed from the ${fmt.toUpperCase()} statement.` });
  }

  const bankAcc = journal.default_account_id
    ? store.byId('account.account', Number(journal.default_account_id)) ?? findAccountByCodeOrType(store, '101400', 'asset_cash', coId)
    : findAccountByCodeOrType(store, '101400', 'asset_cash', coId);
  const suspenseAcc = journal.suspense_account_id
    ? store.byId('account.account', Number(journal.suspense_account_id)) ?? findAccountByCodeOrType(store, '101900', 'asset_current', coId)
    : findAccountByCodeOrType(store, '101900', 'asset_current', coId);

  const stmtDate = opts.date || parsedRows[parsedRows.length - 1]?.date || new Date().toISOString().slice(0, 10);
  const totalNet = ROUND2(parsedRows.reduce((s, r) => s + r.amount, 0));

  const stmt = store.create('account.bank.statement', {
    name: opts.name || undefined,
    journal_id: journal.id,
    feed_config_id: feedCfg?.id,
    date: stmtDate,
    balance_start: 0,
    balance_end_real: totalNet,
    state: 'open',
    company_id: coId,
  }, userId);

  for (const row of parsedRows) {
    const absAmt = Math.abs(row.amount);
    const isDeposit = row.amount >= 0;

    // Create balanced suspense entry (`Debit Bank, Credit Bank Suspense` for deposits; reversed for withdrawals)
    const suspenseMove = store.create('account.move', {
      move_type: 'entry',
      journal_id: journal.id,
      date: row.date,
      invoice_date: row.date,
      invoice_date_due: row.date,
      ref: row.transaction_ref || stmt.name,
      line_description: `Bank Statement: ${row.payment_ref}`,
      amount_total: absAmt,
      amount_untaxed: absAmt,
      amount_tax: 0,
      amount_residual: 0,
      state: 'draft',
      payment_state: 'paid',
      company_id: coId,
    }, userId, false);

    store.create('account.move.line', {
      move_id: suspenseMove.id, display_type: 'product', date: row.date, journal_id: journal.id,
      name: row.payment_ref, account_id: bankAcc.id, account_name: `${bankAcc.code} ${bankAcc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? absAmt : 0, credit: isDeposit ? 0 : absAmt, balance: isDeposit ? absAmt : -absAmt, company_id: coId,
    }, userId, false);

    store.create('account.move.line', {
      move_id: suspenseMove.id, display_type: 'product', date: row.date, journal_id: journal.id,
      name: `Suspense: ${row.payment_ref}`, account_id: suspenseAcc.id, account_name: `${suspenseAcc.code} ${suspenseAcc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? 0 : absAmt, credit: isDeposit ? absAmt : 0, balance: isDeposit ? -absAmt : absAmt, company_id: coId,
    }, userId, false);

    const hash = computeInalterableHash(store, suspenseMove);
    store.write('account.move', suspenseMove.id, { state: 'posted', inalterable_hash: hash }, userId, false);

    store.create('account.bank.statement.line', {
      statement_id: stmt.id,
      journal_id: journal.id,
      date: row.date,
      payment_ref: row.payment_ref,
      transaction_ref: row.transaction_ref,
      partner_name: row.partner_name,
      amount: row.amount,
      move_id: suspenseMove.id,
      is_reconciled: false,
      company_id: coId,
    }, userId, false);
  }

  let autoReconciled = 0;
  if (opts.auto_reconcile !== false && (feedCfg?.auto_reconcile !== false)) {
    const res = autoReconcileStatement(store, stmt.id, userId);
    autoReconciled = res.reconciledCount;
  }

  return { statement: store.hydrate('account.bank.statement', store.byId('account.bank.statement', stmt.id)!), linesCreated: parsedRows.length, autoReconciled };
}

/**
 * Reconcile a single `account.bank.statement.line` against:
 * 1. A pending `in_process` `account.payment` (`payment_id`) — clears Bank Suspense (101900) <-> Outstanding Receipts/Payments (101500/101510) and upgrades invoice `in_payment` -> `paid`
 * 2. An open `account.move` invoice/bill (`invoice_id`) — clears Bank Suspense <-> AR/AP
 * 3. A counterpart GL account (`account_id`, e.g., Bank Charges 620100 or Unallocated Fee Deposits 209900)
 */
export function reconcileStatementLine(
  store: Store,
  lineId: number,
  target: { payment_id?: number; invoice_id?: number; account_id?: number; park_unallocated?: boolean; label?: string },
  userId = 1,
): Rec {
  const line = store.byId('account.bank.statement.line', Number(lineId));
  if (!line) throw new ValidationError({ id: 'Bank statement line not found.' });
  if (line.is_reconciled) {
    throw new ValidationError({ is_reconciled: `Bank statement line '${line.payment_ref}' is already reconciled.` });
  }

  const coId = Number(line.company_id || 0) || undefined;
  ensureChartOfAccounts(store, coId);
  const journal = line.journal_id ? store.byId('account.journal', Number(line.journal_id)) : undefined;
  const suspenseAcc = journal?.suspense_account_id
    ? store.byId('account.account', Number(journal.suspense_account_id)) ?? findAccountByCodeOrType(store, '101900', 'asset_current', coId)
    : findAccountByCodeOrType(store, '101900', 'asset_current', coId);

  const absAmt = Math.abs(ROUND2(Number(line.amount ?? 0)));
  const isDeposit = Number(line.amount ?? 0) >= 0;
  const dt = String(line.date || new Date().toISOString().slice(0, 10)).slice(0, 10);

  // Path 0: Park unidentified parent deposit safely in 209900 Unallocated Fee Deposits Suspense
  if (target.park_unallocated) {
    const unallocAcc = findAccountByCodeOrType(store, '209900', 'liability_current', coId);
    return reconcileStatementLine(store, lineId, { account_id: unallocAcc.id, label: target.label || `Unallocated Deposit: ${line.payment_ref}` }, userId);
  }

  // Path 1: Match pending `in_process` `account.payment` (Odoo 19 Outstanding Receipts/Payments Clearing Layer — G17)
  if (target.payment_id) {
    const pay = store.byId('account.payment', Number(target.payment_id));
    if (!pay) throw new ValidationError({ payment_id: 'Pending payment record not found.' });
    const payJeLines = pay.journal_entry_id
      ? store.all('account.move.line').filter((l) => Number(l.move_id) === Number(pay.journal_entry_id))
      : [];
    const outLn = payJeLines.find((l) => l.display_type === 'product' && !l.reconciled);
    const clearingAcc = outLn?.account_id
      ? store.byId('account.account', Number(outLn.account_id)) ?? findAccountByCodeOrType(store, isDeposit ? '101500' : '101510', isDeposit ? 'asset_current' : 'liability_current', coId)
      : findAccountByCodeOrType(store, isDeposit ? '101500' : '101510', isDeposit ? 'asset_current' : 'liability_current', coId);

    const clearMove = store.create('account.move', {
      move_type: 'entry',
      journal_id: journal?.id,
      partner_id: pay.partner_id,
      student_id: pay.student_id,
      statement_line_id: line.id,
      date: dt,
      invoice_date: dt,
      invoice_date_due: dt,
      ref: line.transaction_ref || pay.name,
      line_description: `Bank Clearing: ${line.payment_ref} → ${pay.name}`,
      amount_total: absAmt,
      amount_untaxed: absAmt,
      amount_tax: 0,
      amount_residual: 0,
      state: 'draft',
      payment_state: 'paid',
      company_id: coId,
    }, userId, false);

    store.create('account.move.line', {
      move_id: clearMove.id, display_type: 'product', date: dt, journal_id: journal?.id, partner_id: pay.partner_id,
      name: `Clear Bank Suspense (${line.transaction_ref || line.id})`,
      account_id: suspenseAcc.id, account_name: `${suspenseAcc.code} ${suspenseAcc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? absAmt : 0, credit: isDeposit ? 0 : absAmt, balance: isDeposit ? absAmt : -absAmt, company_id: coId,
    }, userId, false);

    store.create('account.move.line', {
      move_id: clearMove.id, display_type: 'product', date: dt, journal_id: journal?.id, partner_id: pay.partner_id,
      name: `Clear Outstanding ${isDeposit ? 'Receipts' : 'Payments'} (${pay.name})`,
      account_id: clearingAcc.id, account_name: `${clearingAcc.code} ${clearingAcc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? 0 : absAmt, credit: isDeposit ? absAmt : 0, balance: isDeposit ? -absAmt : absAmt,
      reconciled: true, amount_residual: 0, company_id: coId,
    }, userId, false);

    const hash = computeInalterableHash(store, clearMove);
    store.write('account.move', clearMove.id, { state: 'posted', inalterable_hash: hash }, userId, false);

    if (outLn) {
      outLn.reconciled = true;
      outLn.amount_residual = 0;
    }
    store.write('account.payment', pay.id, { state: 'paid', is_reconciled: true }, userId, false);
    if (pay.move_id) {
      const linkedInv = store.byId('account.move', Number(pay.move_id));
      if (linkedInv && linkedInv.payment_state === 'in_payment' && Number(linkedInv.amount_residual ?? 0) <= 0.01) {
        store.write('account.move', linkedInv.id, { payment_state: 'paid' }, userId, false);
      }
    }

    return store.write('account.bank.statement.line', line.id, {
      partner_id: pay.partner_id,
      student_id: pay.student_id,
      matched_payment_id: pay.id,
      matched_invoice_id: pay.move_id,
      is_reconciled: true,
    }, userId);
  }

  // Path 2: Match directly against an open Invoice / Vendor Bill
  if (target.invoice_id) {
    const inv = store.byId('account.move', Number(target.invoice_id));
    if (!inv || inv.state !== 'posted') {
      throw new ValidationError({ invoice_id: 'Target invoice/bill must exist and be Posted.' });
    }
    const arApAcc = (inv.move_type === 'in_invoice' || inv.move_type === 'in_refund')
      ? findAccountByCodeOrType(store, '200100', 'liability_payable', coId)
      : findAccountByCodeOrType(store, '120000', 'asset_receivable', coId);

    const clearMove = store.create('account.move', {
      move_type: 'entry',
      journal_id: journal?.id,
      partner_id: inv.partner_id,
      student_id: inv.student_id,
      statement_line_id: line.id,
      date: dt,
      invoice_date: dt,
      invoice_date_due: dt,
      ref: line.transaction_ref || line.payment_ref,
      line_description: `Bank Recon: ${line.payment_ref} → ${inv.name}`,
      amount_total: absAmt,
      amount_untaxed: absAmt,
      amount_tax: 0,
      amount_residual: 0,
      state: 'draft',
      payment_state: 'paid',
      company_id: coId,
    }, userId, false);

    store.create('account.move.line', {
      move_id: clearMove.id, display_type: 'product', date: dt, journal_id: journal?.id, partner_id: inv.partner_id,
      name: `Clear Bank Suspense (${line.transaction_ref || line.id})`,
      account_id: suspenseAcc.id, account_name: `${suspenseAcc.code} ${suspenseAcc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? absAmt : 0, credit: isDeposit ? 0 : absAmt, balance: isDeposit ? absAmt : -absAmt, company_id: coId,
    }, userId, false);

    const counterLn = store.create('account.move.line', {
      move_id: clearMove.id, display_type: 'payment_term', date: dt, journal_id: journal?.id, partner_id: inv.partner_id,
      name: `Matched to ${inv.name}`,
      account_id: arApAcc.id, account_name: `${arApAcc.code} ${arApAcc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? 0 : absAmt, credit: isDeposit ? absAmt : 0, balance: isDeposit ? -absAmt : absAmt,
      amount_residual: absAmt, reconciled: false, company_id: coId,
    }, userId, false);

    const hash = computeInalterableHash(store, clearMove);
    store.write('account.move', clearMove.id, { state: 'posted', inalterable_hash: hash }, userId, false);
    reconcileInvoiceWithCounterLine(store, inv, store.byId('account.move.line', counterLn.id)!, absAmt, userId, false);

    store.create('account.payment', {
      payment_type: isDeposit ? 'inbound' : 'outbound',
      partner_type: (inv.move_type === 'in_invoice' || inv.move_type === 'in_refund') ? 'supplier' : 'customer',
      partner_id: inv.partner_id,
      student_id: inv.student_id,
      amount: absAmt,
      date: dt,
      journal_id: journal?.id || 1,
      move_id: inv.id,
      journal_entry_id: clearMove.id,
      provider_reference: line.transaction_ref,
      memo: `Bank Recon: ${line.payment_ref}`,
      is_reconciled: true,
      state: 'paid',
      company_id: coId,
    }, userId, false);

    return store.write('account.bank.statement.line', line.id, {
      partner_id: inv.partner_id,
      student_id: inv.student_id,
      matched_invoice_id: inv.id,
      is_reconciled: true,
    }, userId);
  }

  // Path 3: Match against a Counterpart GL Account (e.g., Bank Charges, Interest, Unallocated Deposits)
  if (target.account_id) {
    const acc = store.byId('account.account', Number(target.account_id));
    if (!acc) throw new ValidationError({ account_id: 'Select a valid GL Account.' });

    const clearMove = store.create('account.move', {
      move_type: 'entry',
      journal_id: journal?.id,
      statement_line_id: line.id,
      date: dt,
      invoice_date: dt,
      invoice_date_due: dt,
      ref: line.transaction_ref || line.payment_ref,
      line_description: target.label || `Bank Recon: ${line.payment_ref} → ${acc.code} ${acc.name}`,
      amount_total: absAmt,
      amount_untaxed: absAmt,
      amount_tax: 0,
      amount_residual: 0,
      state: 'draft',
      payment_state: 'paid',
      company_id: coId,
    }, userId, false);

    store.create('account.move.line', {
      move_id: clearMove.id, display_type: 'product', date: dt, journal_id: journal?.id,
      name: `Clear Bank Suspense (${line.transaction_ref || line.id})`,
      account_id: suspenseAcc.id, account_name: `${suspenseAcc.code} ${suspenseAcc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? absAmt : 0, credit: isDeposit ? 0 : absAmt, balance: isDeposit ? absAmt : -absAmt, company_id: coId,
    }, userId, false);

    store.create('account.move.line', {
      move_id: clearMove.id, display_type: 'product', date: dt, journal_id: journal?.id,
      name: target.label || line.payment_ref,
      account_id: acc.id, account_name: `${acc.code} ${acc.name}`,
      quantity: 1, price_unit: absAmt, price_subtotal: absAmt,
      debit: isDeposit ? 0 : absAmt, credit: isDeposit ? absAmt : 0, balance: isDeposit ? -absAmt : absAmt, company_id: coId,
    }, userId, false);

    const hash = computeInalterableHash(store, clearMove);
    store.write('account.move', clearMove.id, { state: 'posted', inalterable_hash: hash }, userId, false);

    return store.write('account.bank.statement.line', line.id, {
      matched_account_id: acc.id,
      is_reconciled: true,
    }, userId);
  }

  throw new ValidationError({ matched_invoice_id: 'Provide a pending Payment, target Invoice/Bill, GL Account, or Park in Unallocated Deposits.' });
}

/**
 * Auto-match statement lines against:
 * 0. Pending `in_process` `account.payment` records (Outstanding Receipts / Payments clearing layer)
 * 1. Open student invoices / vendor bills (by invoice number, student GR No., parent/student phone digits, or exact amount)
 * 2. Configured `account.reconcile.model` keyword rules (Bank Charges, Interest, Unallocated Deposits)
 */
export function autoReconcileStatement(store: Store, statementId: number, userId = 1): { reconciledCount: number; remainingCount: number } {
  const lines = store.all('account.bank.statement.line').filter((l) => Number(l.statement_id) === Number(statementId) && !l.is_reconciled);
  const rules = store.all('account.reconcile.model').filter((r) => r.active !== false).sort((a, b) => Number(a.sequence ?? 10) - Number(b.sequence ?? 10));
  const openInvoices = store.all('account.move').filter(
    (m) => m.state === 'posted' && m.payment_state !== 'paid' && m.payment_state !== 'reversed' && Number(m.amount_residual ?? 0) > 0.01,
  );
  const pendingPayments = store.all('account.payment').filter((p) => p.state === 'in_process' && !p.is_reconciled);
  const students = store.all('op.student');
  const parents = store.all('op.parent');

  let reconciledCount = 0;
  for (const ln of lines) {
    const haystack = `${ln.payment_ref || ''} ${ln.transaction_ref || ''} ${ln.partner_name || ''}`.toUpperCase();
    const digitsOnly = haystack.replace(/[^0-9]/g, '');
    const isDeposit = Number(ln.amount ?? 0) > 0;
    const absAmt = Math.abs(ROUND2(Number(ln.amount ?? 0)));

    // 0. Match pending `in_process` payment (Outstanding Receipts / Payments)
    const matchedPay = pendingPayments.find((p) => {
      if (p.is_reconciled || p.state !== 'in_process') return false;
      const expectedInbound = isDeposit;
      if ((p.payment_type !== 'outbound') !== expectedInbound) return false;
      if (Math.abs(Number(p.amount ?? 0) - absAmt) > 0.01) return false;
      const refMatch = p.provider_reference && haystack.includes(String(p.provider_reference).toUpperCase());
      const nameMatch = p.name && haystack.includes(String(p.name).toUpperCase());
      const journalMatch = Number(p.journal_id) === Number(ln.journal_id);
      return Boolean(refMatch || nameMatch || journalMatch);
    });
    if (matchedPay) {
      reconcileStatementLine(store, ln.id, { payment_id: matchedPay.id }, userId);
      reconciledCount++;
      continue;
    }

    // 1. Match invoice by invoice number, student GR No., parent/student phone digits, or unique exact residual
    let matchedInv: Rec | undefined;
    if (isDeposit) {
      matchedInv = openInvoices.find((inv) => inv.move_type === 'out_invoice' && inv.name && haystack.includes(String(inv.name).toUpperCase()));
      if (!matchedInv) {
        const matchedStu = students.find((s) => s.gr_no && haystack.includes(String(s.gr_no).toUpperCase()));
        if (matchedStu) {
          matchedInv = openInvoices.find((inv) => inv.move_type === 'out_invoice' && Number(inv.student_id) === matchedStu.id && Number(inv.amount_residual ?? 0) > 0.01);
        }
      }
      if (!matchedInv && digitsOnly.length >= 9) {
        // Phone number lookup across students & linked parents (last 9 digits)
        const stuByPhone = students.find((s) => {
          const d = String(s.phone || s.mobile || '').replace(/[^0-9]/g, '');
          return d.length >= 9 && digitsOnly.includes(d.slice(-9));
        });
        const parByPhone = !stuByPhone
          ? parents.find((p) => {
              const d = String(p.mobile || p.phone || '').replace(/[^0-9]/g, '');
              return d.length >= 9 && digitsOnly.includes(d.slice(-9));
            })
          : undefined;
        const targetStuIds = stuByPhone
          ? [stuByPhone.id]
          : (Array.isArray(parByPhone?.student_ids) ? parByPhone!.student_ids.map(Number) : []);
        if (targetStuIds.length > 0) {
          matchedInv = openInvoices.find((inv) => inv.move_type === 'out_invoice' && targetStuIds.includes(Number(inv.student_id)) && Number(inv.amount_residual ?? 0) > 0.01);
        }
      }
      if (!matchedInv) {
        const exactAmtMatches = openInvoices.filter((inv) => inv.move_type === 'out_invoice' && Math.abs(Number(inv.amount_residual ?? 0) - absAmt) < 0.01);
        if (exactAmtMatches.length === 1) matchedInv = exactAmtMatches[0];
      }
    } else {
      matchedInv = openInvoices.find((inv) => inv.move_type === 'in_invoice' && inv.name && haystack.includes(String(inv.name).toUpperCase()));
    }

    if (matchedInv && Number(matchedInv.amount_residual ?? 0) > 0.01) {
      reconcileStatementLine(store, ln.id, { invoice_id: matchedInv.id }, userId);
      reconciledCount++;
      continue;
    }

    // 2. Try configured `account.reconcile.model` keyword rules (Bank Charges, Ledger Fees, Unallocated Deposits)
    for (const rule of rules) {
      if (rule.journal_id && Number(rule.journal_id) !== Number(ln.journal_id)) continue;
      if (!rule.auto_reconcile || !rule.account_id) continue;
      const keywords = String(rule.match_text_contains || '')
        .split(',')
        .map((k) => k.trim().toUpperCase())
        .filter(Boolean);
      if (keywords.length > 0 && keywords.some((k) => haystack.includes(k))) {
        reconcileStatementLine(store, ln.id, { account_id: Number(rule.account_id), label: `${rule.name}: ${ln.payment_ref}` }, userId);
        reconciledCount++;
        break;
      }
    }
  }

  const remainingCount = store.all('account.bank.statement.line').filter((l) => Number(l.statement_id) === Number(statementId) && !l.is_reconciled).length;
  if (remainingCount === 0 && lines.length > 0) {
    store.write('account.bank.statement', statementId, { state: 'posted' }, userId, false);
  }
  return { reconciledCount, remainingCount };
}

/**
 * Live Bank API / Open Banking Feed Sync (`kcb_buni`, `equity_jenga`, `coop_connect`, `ncba_api`, `plaid`, `yodlee`, `saltedge`, `gocardless`, `custom_rest`).
 */
export async function syncLiveBankFeed(
  store: Store,
  feedConfigId: number,
  userId = 1,
): Promise<{ statement?: Rec; linesCreated: number; autoReconciled: number; message: string }> {
  const cfg = store.byId('account.bank.feed.config', Number(feedConfigId));
  if (!cfg) throw new ValidationError({ id: 'Bank feed configuration not found.' });
  if (!cfg.journal_id) throw new ValidationError({ journal_id: 'Link a Bank or Mobile Money Journal first.' });

  const secrets = getAllRecordSecrets('account.bank.feed.config', cfg.id, cfg);
  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');

  if (cfg.driver === 'manual_file') {
    return {
      linesCreated: 0,
      autoReconciled: 0,
      message: `Bank profile '${cfg.name}' is set to Universal File Import (${String(cfg.file_format || 'csv').toUpperCase()}). Upload a statement file in Bank Reconciliation or switch Driver to a Bank API / Open Banking provider.`,
    };
  }

  const endpoint = String(cfg.api_base_url || '').trim();
  if (!endpoint) {
    throw new ValidationError({
      api_base_url: `Configure the API Endpoint URL on '${cfg.name}' (${cfg.driver}) before running a Live Bank API Sync.`,
    });
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (secrets.api_key) {
    headers['Authorization'] = `Bearer ${secrets.api_key}`;
    headers['X-API-Key'] = secrets.api_key;
  } else if (cfg.client_id && secrets.client_secret) {
    headers['Authorization'] = `Basic ${Buffer.from(`${cfg.client_id}:${secrets.client_secret}`).toString('base64')}`;
  }

  const res = await fetch(endpoint, { method: 'GET', headers });
  if (!res.ok) {
    throw new ValidationError({ api_base_url: `Bank API (${cfg.driver}) returned HTTP ${res.status}: ${res.statusText}` });
  }
  const body = (await res.json()) as any;
  const rawList: any[] = Array.isArray(body) ? body : (body.transactions || body.data || body.entries || []);
  const rows: ParsedStatementRow[] = rawList
    .map((item, idx) => {
      const amtRaw = item.amount ?? item.transactionAmount ?? ((Number(item.credit ?? 0)) - (Number(item.debit ?? 0)));
      const dir = String(item.type || item.creditDebitIndicator || '').toUpperCase();
      const signed = dir === 'DEBIT' || dir === 'DBIT' || dir === 'DR' ? -Math.abs(Number(amtRaw)) : Number(amtRaw);
      return {
        date: normalizeDate(String(item.date || item.bookingDate || item.valueDate || ''), cfg.date_format),
        payment_ref: String(item.narration || item.description || item.remittanceInformation || `API Txn #${idx + 1}`),
        transaction_ref: String(item.reference || item.transactionId || item.id || `API-${Date.now()}-${idx}`),
        partner_name: item.counterparty || item.debtorName || undefined,
        amount: ROUND2(signed),
      };
    })
    .filter((r) => Math.abs(r.amount) > 0.005);

  store.write('account.bank.feed.config', cfg.id, { last_synced_at: nowStr }, userId, false);
  if (rows.length === 0) {
    return { linesCreated: 0, autoReconciled: 0, message: `Connected to ${cfg.name} (${cfg.driver}) — no new transactions since last sync.` };
  }

  const imported = importBankStatement(store, {
    journal_id: Number(cfg.journal_id),
    feed_config_id: cfg.id,
    name: `${cfg.name} API Sync ${nowStr.slice(0, 10)}`,
    rows,
    auto_reconcile: cfg.auto_reconcile !== false,
  }, userId);

  return {
    ...imported,
    message: `Synced ${imported.linesCreated} transaction(s) from ${cfg.name} (${cfg.driver}); auto-reconciled ${imported.autoReconciled}.`,
  };
}

/**
 * Process an inbound real-time Bank Feed IPN Webhook (`POST /api/v1/banking/feed/:configId/webhook`).
 */
export function processBankFeedWebhook(
  store: Store,
  feedConfigId: number,
  rawPayload: Record<string, any>,
  userId = 1,
): { statement: Rec; linesCreated: number; autoReconciled: number } {
  const cfg = store.byId('account.bank.feed.config', Number(feedConfigId));
  if (!cfg) throw new ValidationError({ id: 'Bank feed configuration not found.' });
  const rawList: any[] = Array.isArray(rawPayload.transactions)
    ? rawPayload.transactions
    : Array.isArray(rawPayload)
      ? rawPayload
      : [rawPayload];

  const rows: ParsedStatementRow[] = rawList
    .map((item, idx) => {
      const amtRaw = item.amount ?? item.transactionAmount ?? item.TransAmount ?? ((Number(item.credit ?? 0)) - (Number(item.debit ?? 0)));
      const dir = String(item.type || item.creditDebitIndicator || '').toUpperCase();
      const signed = dir === 'DEBIT' || dir === 'DBIT' || dir === 'DR' ? -Math.abs(Number(amtRaw)) : Number(amtRaw);
      return {
        date: normalizeDate(String(item.date || item.valueDate || item.TransTime || ''), cfg.date_format),
        payment_ref: String(item.narration || item.description || item.billNumber || item.BillRefNumber || item.accountReference || `Bank IPN #${idx + 1}`),
        transaction_ref: String(item.reference || item.transactionReference || item.TransID || `IPN-${Date.now()}-${idx}`),
        partner_name: item.customerName || item.debtorName || undefined,
        amount: ROUND2(signed),
      };
    })
    .filter((r) => Math.abs(r.amount) > 0.005);

  if (rows.length === 0) {
    throw new ValidationError({ amount: 'Bank IPN webhook payload contained no non-zero transactions.' });
  }
  return importBankStatement(store, {
    journal_id: Number(cfg.journal_id),
    feed_config_id: cfg.id,
    name: `${cfg.name} IPN ${new Date().toISOString().slice(0, 10)}`,
    rows,
    auto_reconcile: cfg.auto_reconcile !== false,
  }, userId);
}

export async function testBankFeedConnection(cfg: Rec): Promise<{ ok: boolean; message: string }> {
  if (cfg.driver === 'manual_file') {
    return {
      ok: true,
      message: `File import profile '${cfg.name}' (${String(cfg.file_format || 'csv').toUpperCase()} — Date: '${cfg.date_col}', Narration: '${cfg.narration_col}') is valid and ready.`,
    };
  }
  const url = String(cfg.api_base_url || '').trim();
  if (!url) {
    return { ok: false, message: `Bank API driver '${cfg.driver}' requires an API Endpoint URL (or use inbound webhook /api/v1/banking/feed/${cfg.id}/webhook).` };
  }
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return { ok: res.status < 500, message: `Bank API endpoint ${url} responded with HTTP ${res.status}.` };
  } catch (err: any) {
    return { ok: false, message: `Could not reach ${url}: ${err?.message || 'network error'}` };
  }
}

/**
 * Unified per-campus payment gateway initiation (`payment.provider`).
 * Runs real live HTTP adapters when `environment` is `'sandbox'` or `'production'`,
 * and runs instant verified settlement in `'simulate'` mode.
 */
export async function initiateProviderPayment(
  store: Store,
  opts: {
    provider_id?: number;
    provider_code?: string;
    move_id?: number;
    student_id?: number;
    amount?: number;
    phone?: string;
    email?: string;
    account_ref?: string;
    return_url?: string;
  },
  userId = 1,
): Promise<{ transaction: Rec; payment?: Rec; invoice?: Rec; redirect_url?: string; client_secret?: string; message: string }> {
  const inv = opts.move_id ? store.byId('account.move', Number(opts.move_id)) : undefined;
  if (inv && inv.state !== 'posted') {
    throw new ValidationError({ state: `Invoice ${inv.name} must be Posted before accepting gateway payments.` });
  }
  const currentDue = inv ? ROUND2(Number(inv.amount_residual ?? inv.amount_total ?? 0)) : ROUND2(Number(opts.amount ?? 0));
  if (inv && (inv.payment_state === 'paid' || currentDue <= 0)) {
    throw new ValidationError({ payment_state: `Invoice ${inv.name} is already fully paid.` });
  }
  const amount = ROUND2(Number(opts.amount ?? currentDue));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ValidationError({ amount: 'Payment amount must be greater than zero.' });
  }
  if (inv && amount > currentDue + 0.01) {
    const cur = getCurrencyForCompany(store, inv.company_id ? Number(inv.company_id) : undefined);
    throw new ValidationError({ amount: `Payment amount (${cur} ${amount.toLocaleString()}) exceeds remaining balance (${cur} ${currentDue.toLocaleString()}).` });
  }

  const coId = Number(inv?.company_id || 0) || undefined;
  const providers = store.all('payment.provider').filter((p) => p.state !== 'disabled');
  const provider =
    (opts.provider_id ? store.byId('payment.provider', Number(opts.provider_id)) : undefined) ??
    (opts.provider_code ? providers.find((p) => p.code === opts.provider_code || p.driver === opts.provider_code) : undefined) ??
    providers.find((p) => !coId || !p.company_id || Number(p.company_id) === coId) ??
    providers[0];

  const driver = String(provider?.driver || opts.provider_code || 'mpesa_daraja');
  const env = String(provider?.environment || 'simulate');
  const stu = opts.student_id ? store.byId('op.student', Number(opts.student_id)) : (inv?.student_id ? store.byId('op.student', Number(inv.student_id)) : undefined);
  const ref = opts.account_ref || (provider?.account_ref_field === 'invoice_name' ? inv?.name : stu?.gr_no) || inv?.name || `PAY-${Date.now()}`;
  const providerType = driver.includes('mpesa') || driver.includes('airtel') ? 'mpesa' : driver.includes('stripe') || driver.includes('paypal') || driver.includes('pesapal') || driver.includes('flutterwave') || driver.includes('paystack') ? 'card' : 'bank';

  // Live Sandbox / Production OR manual bank transfer -> dispatch via real HTTP gateway adapter
  if (provider && (env !== 'simulate' || driver === 'bank_transfer')) {
    const dispatch = await dispatchLiveGatewayPayment(store, provider, {
      amount,
      phone: opts.phone || stu?.phone || '',
      email: opts.email || stu?.email || '',
      account_ref: ref,
      description: inv ? `Fee Payment for ${inv.name}` : `School Fee Payment (${ref})`,
      invoice_id: inv?.id,
      student_id: stu?.id,
      return_url: opts.return_url,
    });
    const tx = store.create('payment.transaction', {
      reference: ref,
      provider: providerType,
      phone: opts.phone || stu?.phone || '',
      amount,
      move_id: inv?.id,
      student_id: stu?.id,
      merchant_request_id: dispatch.merchant_request_id,
      checkout_request_id: dispatch.checkout_request_id,
      result_desc: dispatch.status_message,
      state: 'pending',
      company_id: coId ?? 1,
    }, userId);
    return {
      transaction: tx,
      redirect_url: dispatch.redirect_url,
      client_secret: dispatch.client_secret,
      message: dispatch.status_message,
    };
  }

  // Simulation mode -> run unified webhook settlement so `account.payment` & balanced GL entry are ALWAYS created!
  const checkoutId = `CHK_${driver.toUpperCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const receiptCode = `${driver.slice(0, 3).toUpperCase()}${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const settled = settleGatewayCallback(store, {
    driver,
    provider_id: provider?.id,
    checkout_request_id: checkoutId,
    provider_reference: receiptCode,
    move_id: inv?.id,
    student_id: stu?.id,
    account_ref: ref,
    amount,
    phone: opts.phone || stu?.phone || '',
  }, userId);

  const cur = getCurrencyForCompany(store, coId);
  return {
    transaction: settled.transaction,
    payment: settled.payment,
    invoice: settled.invoice,
    message: `${provider?.name || 'Payment Gateway'} settled (${receiptCode}) — ${cur} ${amount.toLocaleString()}.`,
  };
}

/**
 * Parse raw webhook JSON from ANY supported gateway:
 * - Safaricom Daraja STK (`Body.stkCallback`) AND Daraja C2B (`TransID`, `TransAmount`, `BillRefNumber`, `MSISDN`)
 * - Airtel Money (`transaction.id`, `transaction.airtel_money_id`, `transaction.status_code`)
 * - Pesapal IPN (`OrderTrackingId`, `OrderMerchantReference`, `amount`)
 * - Flutterwave (`event === 'charge.completed'`)
 * - Paystack (`event === 'charge.success'`)
 * - Stripe (`type === 'payment_intent.succeeded'` or `'checkout.session.completed'`)
 * - PayPal (`event_type === 'PAYMENT.CAPTURE.COMPLETED'`)
 * - KCB Buni / Equity Jenga / Co-op Connect / PesaLink / Custom IPN (`transactionReference`, `transactionAmount`, `billNumber`, `accountReference`)
 */
export function settleGatewayCallback(
  store: Store,
  rawPayload: Record<string, any>,
  userId = 1,
): { duplicate: boolean; transaction: Rec; payment?: Rec; invoice?: Rec } {
  let checkoutId = String(rawPayload.checkout_request_id || rawPayload.CheckoutRequestID || rawPayload.OrderTrackingId || '');
  let providerRef = String(
    rawPayload.provider_reference ||
    rawPayload.mpesa_receipt ||
    rawPayload.TransID ||
    rawPayload.transactionReference ||
    rawPayload.tx_ref ||
    rawPayload.OrderTrackingId ||
    rawPayload.id ||
    '',
  );
  let amount = Number(rawPayload.amount ?? rawPayload.TransAmount ?? rawPayload.transactionAmount ?? 0);
  let phone = String(rawPayload.phone || rawPayload.MSISDN || rawPayload.customerMobile || '');
  let accountRef = String(
    rawPayload.account_ref ||
    rawPayload.BillRefNumber ||
    rawPayload.billNumber ||
    rawPayload.accountReference ||
    rawPayload.OrderMerchantReference ||
    rawPayload.reference ||
    '',
  );
  let moveId = rawPayload.move_id ? Number(rawPayload.move_id) : undefined;
  let studentId = rawPayload.student_id ? Number(rawPayload.student_id) : undefined;

  if (rawPayload.Body?.stkCallback) {
    // Safaricom Daraja STK Push callback
    const cb = rawPayload.Body.stkCallback;
    checkoutId = String(cb.CheckoutRequestID || checkoutId);
    if (Number(cb.ResultCode) !== 0) {
      const existingPending = store.all('payment.transaction').find((t) => t.checkout_request_id === checkoutId);
      if (existingPending) {
        const failed = store.write('payment.transaction', existingPending.id, { state: 'error', result_desc: cb.ResultDesc || 'Gateway rejected payment' }, userId);
        return { duplicate: false, transaction: failed };
      }
      throw new ValidationError({ ResultCode: String(cb.ResultDesc || 'Gateway payment failed.') });
    }
    const items: { Name: string; Value: any }[] = cb.CallbackMetadata?.Item ?? [];
    const meta = (name: string) => items.find((i) => i.Name === name)?.Value;
    amount = Number(meta('Amount') ?? amount);
    providerRef = String(meta('MpesaReceiptNumber') ?? providerRef);
    phone = String(meta('PhoneNumber') ?? phone);
  } else if (rawPayload.transaction?.airtel_money_id || rawPayload.transaction?.status_code) {
    // Airtel Money webhook
    const tr = rawPayload.transaction;
    if (tr.status_code && tr.status_code !== 'TS' && tr.status_code !== 'TIP') {
      throw new ValidationError({ status_code: String(tr.message || 'Airtel Money payment failed.') });
    }
    checkoutId = String(tr.id || checkoutId);
    providerRef = String(tr.airtel_money_id || tr.id || providerRef);
    amount = Number(tr.amount ?? amount);
  } else if ((rawPayload.type === 'payment_intent.succeeded' || rawPayload.type === 'checkout.session.completed') && rawPayload.data?.object) {
    // Stripe webhook
    const obj = rawPayload.data.object;
    providerRef = String(obj.id || providerRef);
    amount = ROUND2(Number(obj.amount_received ?? obj.amount_total ?? obj.amount ?? 0) / 100);
    accountRef = String(obj.metadata?.account_ref || obj.metadata?.invoice_name || obj.metadata?.gr_no || accountRef);
    moveId = obj.metadata?.move_id ? Number(obj.metadata.move_id) : moveId;
  } else if (rawPayload.event === 'charge.completed' && rawPayload.data) {
    // Flutterwave webhook
    const d = rawPayload.data;
    providerRef = String(d.flw_ref || d.tx_ref || providerRef);
    amount = Number(d.amount ?? amount);
    accountRef = String(d.meta?.account_ref || d.tx_ref || accountRef);
    moveId = d.meta?.move_id ? Number(d.meta.move_id) : moveId;
  } else if (rawPayload.event === 'charge.success' && rawPayload.data) {
    // Paystack webhook
    const d = rawPayload.data;
    providerRef = String(d.reference || d.id || providerRef);
    amount = ROUND2(Number(d.amount ?? 0) / 100);
    accountRef = String(d.metadata?.account_ref || d.reference || accountRef);
    moveId = d.metadata?.move_id ? Number(d.metadata.move_id) : moveId;
  } else if (rawPayload.event_type === 'PAYMENT.CAPTURE.COMPLETED' && rawPayload.resource) {
    // PayPal webhook
    const r = rawPayload.resource;
    providerRef = String(r.id || providerRef);
    amount = Number(r.amount?.value ?? amount);
    accountRef = String(r.invoice_id || r.custom_id || accountRef);
  }

  // Strict Idempotency Guard
  if (providerRef) {
    const existingDone = store.all('payment.transaction').find(
      (t) => t.state === 'done' && (t.mpesa_receipt === providerRef || t.reference === providerRef),
    );
    if (existingDone) {
      return {
        duplicate: true,
        transaction: existingDone,
        invoice: existingDone.move_id ? store.byId('account.move', Number(existingDone.move_id)) : undefined,
      };
    }
  }

  // Match pending transaction, invoice, or student
  let tx = checkoutId ? store.all('payment.transaction').find((t) => t.checkout_request_id === checkoutId) : undefined;
  moveId = moveId || (tx?.move_id ? Number(tx.move_id) : undefined);
  studentId = studentId || (tx?.student_id ? Number(tx.student_id) : undefined);

  let inv = moveId ? store.byId('account.move', moveId) : undefined;
  if (!inv && accountRef) {
    const up = accountRef.trim().toUpperCase();
    inv = store.all('account.move').find((m) => m.state === 'posted' && String(m.name || '').toUpperCase() === up);
    if (!inv) {
      const stuMatch = store.all('op.student').find((s) => String(s.gr_no || '').toUpperCase() === up);
      if (stuMatch) {
        studentId = stuMatch.id;
        inv = store.all('account.move').find(
          (m) => m.state === 'posted' && m.move_type === 'out_invoice' && Number(m.student_id) === stuMatch.id && Number(m.amount_residual ?? 0) > 0.01,
        );
      }
    }
  }

  const effectiveAmount = ROUND2(amount || Number(tx?.amount ?? inv?.amount_residual ?? 0));
  const provider = rawPayload.provider_id ? store.byId('payment.provider', Number(rawPayload.provider_id)) : undefined;
  const driver = String(rawPayload.driver || provider?.driver || 'mpesa_daraja');
  const providerType = driver.includes('mpesa') || driver.includes('airtel') ? 'mpesa' : driver.includes('stripe') || driver.includes('paypal') || driver.includes('pesapal') || driver.includes('flutterwave') || driver.includes('paystack') ? 'card' : 'bank';
  const coId = Number(inv?.company_id || provider?.company_id || tx?.company_id || 1);

  if (tx) {
    tx = store.write('payment.transaction', tx.id, {
      state: 'done',
      amount: effectiveAmount,
      move_id: inv?.id ?? tx.move_id,
      student_id: studentId ?? inv?.student_id ?? tx.student_id,
      mpesa_receipt: providerRef || `RCPT-${Date.now()}`,
      result_desc: 'Payment confirmed & reconciled to General Ledger.',
    }, userId);
  } else {
    tx = store.create('payment.transaction', {
      reference: accountRef || inv?.name || `GW-${Date.now()}`,
      provider: providerType,
      phone,
      amount: effectiveAmount,
      move_id: inv?.id,
      student_id: studentId ?? inv?.student_id,
      merchant_request_id: `MR-${Date.now()}`,
      checkout_request_id: checkoutId || `CB_${Date.now()}`,
      mpesa_receipt: providerRef || `RCPT-${Date.now()}`,
      result_desc: 'Payment confirmed & reconciled to General Ledger.',
      state: 'done',
      company_id: coId,
    }, userId);
  }

  const journal = resolveBankOrCashJournal(store, provider?.journal_id ? Number(provider.journal_id) : undefined, coId);
  let paymentRec: Rec | undefined;
  let updatedInv = inv;
  if (effectiveAmount > 0 && (inv || studentId)) {
    const stu = studentId ? store.byId('op.student', studentId) : (inv?.student_id ? store.byId('op.student', Number(inv.student_id)) : undefined);
    const partnerId = inv?.partner_id || stu?.partner_id || store.all('res.partner')[0]?.id || 1;
    paymentRec = store.create('account.payment', {
      payment_type: 'inbound',
      partner_type: 'customer',
      partner_id: partnerId,
      student_id: stu?.id,
      amount: effectiveAmount,
      date: new Date().toISOString().slice(0, 10),
      journal_id: journal?.id || 1,
      move_id: inv?.id,
      provider_id: provider?.id,
      provider_reference: tx.mpesa_receipt,
      memo: `${provider?.name || driver} Ref ${tx.mpesa_receipt}${inv ? ` for ${inv.name}` : ''}`,
      state: 'draft',
      company_id: coId,
    }, userId, false);

    const posted = postPaymentAndReconcile(store, paymentRec, inv?.id, userId, false);
    paymentRec = store.byId('account.payment', paymentRec.id)!;
    updatedInv = posted.invoice ?? inv;

    // Log official receipt dispatch into `comm.outbox` (Email / WhatsApp receipt confirmation per audit §4.2)
    const cur = getCurrencyForCompany(store, coId);
    const recipient = stu?.email || phone || '';
    if (recipient) {
      store.create('comm.outbox', {
        to: recipient,
        recipient_name: stu ? store.displayName('op.student', stu) : 'Parent / Payer',
        channel: recipient.includes('@') ? 'email' : 'whatsapp',
        subject: `Official Fee Receipt — ${tx.mpesa_receipt}`,
        body: `Payment of ${cur} ${effectiveAmount.toLocaleString()} received via ${provider?.name || driver} (Ref: ${tx.mpesa_receipt})${inv ? ` for invoice ${inv.name}` : ''}. Remaining balance: ${cur} ${Number(updatedInv?.amount_residual ?? 0).toLocaleString()}.`,
        res_model: 'account.payment',
        res_id: paymentRec.id,
        provider: 'receipt_dispatch',
        provider_ref: tx.mpesa_receipt,
        state: 'sent',
        company_id: coId,
      }, userId, false);
    }
  }

  return { duplicate: false, transaction: tx, payment: paymentRec, invoice: updatedInv };
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string | undefined,
  driver = 'custom_webhook',
  allHeaders?: Record<string, string | undefined>,
): boolean {
  return verifyProviderWebhookSignature(
    driver,
    rawBody,
    allHeaders ?? { 'x-sabiedu-signature': signatureHeader, 'stripe-signature': signatureHeader },
    secret,
  );
}

/**
 * Build a standards-compliant EU Peppol BIS Billing 3.0 (UBL 2.1) XML invoice payload.
 */
export function buildPeppolUblXml(store: Store, move: Rec, cfg?: Rec): string {
  const co = move.company_id ? store.byId('res.company', Number(move.company_id)) : store.all('res.company')[0];
  const partner = move.partner_id ? store.byId('res.partner', Number(move.partner_id)) : undefined;
  const cur = getCurrencyForCompany(store, move.company_id ? Number(move.company_id) : undefined);
  const lines = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id && (!l.display_type || l.display_type === 'product'));
  const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lineXml = lines
    .map(
      (l, i) => `  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="EA">${Number(l.quantity ?? 1)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${esc(cur)}">${ROUND2(Number(l.price_subtotal ?? 0)).toFixed(2)}</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>${esc(l.name)}</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="${esc(cur)}">${ROUND2(Number(l.price_unit ?? 0)).toFixed(2)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
  <cbc:ID>${esc(move.name)}</cbc:ID>
  <cbc:IssueDate>${esc(String(move.invoice_date || move.date || '').slice(0, 10))}</cbc:IssueDate>
  <cbc:DocumentCurrencyCode>${esc(cur)}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>${esc(co?.name || 'Institution')}</cbc:Name></cac:PartyName><cac:PartyTaxScheme><cbc:CompanyID>${esc(cfg?.tax_id_pin || '')}</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyName><cbc:Name>${esc(partner?.name || 'Customer')}</cbc:Name></cac:PartyName></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="${esc(cur)}">${ROUND2(Number(move.amount_tax ?? 0)).toFixed(2)}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="${esc(cur)}">${ROUND2(Number(move.amount_untaxed ?? move.amount_total ?? 0)).toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:PayableAmount currencyID="${esc(cur)}">${ROUND2(Number(move.amount_total ?? 0)).toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${lineXml}
</Invoice>`;
}

/**
 * Pluggable E-Invoicing / Fiscalization Adapter (`account.einvoice.config`).
 * Supports Kenya KRA eTIMS OSCU/VSCU (`saveTrnsSalesOsdc`), UK HMRC MTD, EU Peppol UBL 3.0 XML, Custom Fiscal API, or Disabled/Exempt.
 * Dispatches real HTTP calls when `environment !== 'simulate'` and `api_endpoint` is configured, queuing retryable `queue.job` on network error.
 */
export async function fiscalizePostedInvoice(
  store: Store,
  move: Rec,
  userId = 1,
): Promise<{ cuNo?: string; qrUrl?: string; driver: string; status: 'sent' | 'error' | 'none'; error?: string }> {
  const coId = Number(move.company_id || 0);
  const cfg =
    store.all('account.einvoice.config').find((c) => c.active !== false && Number(c.company_id) === coId) ??
    store.all('account.einvoice.config').find((c) => c.active !== false);

  const settings = store.getSettings();
  const driver = String(cfg?.driver || (settings.etims_enabled ? 'ke_etims_oscu' : 'none'));
  if (driver === 'none' || cfg?.auto_fiscalize_on_post === false) {
    return { driver: 'none', status: 'none' };
  }

  const env = String(cfg?.environment || 'simulate');
  const endpoint = String(cfg?.api_endpoint || '').trim();
  const secrets = cfg ? getAllRecordSecrets('account.einvoice.config', cfg.id, cfg) : {};

  // Live Sandbox / Production HTTP Fiscalization
  if (cfg && env !== 'simulate' && endpoint) {
    try {
      const headers: Record<string, string> = {};
      if (secrets.api_key) headers['Authorization'] = `Bearer ${secrets.api_key}`;
      if (secrets.cmc_key) headers['cmcKey'] = secrets.cmc_key;
      let body: string;
      if (driver === 'eu_peppol_ubl') {
        headers['Content-Type'] = 'application/xml; charset=utf-8';
        body = buildPeppolUblXml(store, move, cfg);
      } else if (driver.startsWith('ke_etims')) {
        headers['Content-Type'] = 'application/json';
        const lines = store.all('account.move.line').filter((l) => Number(l.move_id) === move.id && (!l.display_type || l.display_type === 'product'));
        body = JSON.stringify({
          tin: cfg.tax_id_pin || '',
          bhfId: '00',
          invcNo: move.id,
          trdInvcNo: move.name,
          cfmDt: String(move.invoice_date || move.date || '').replace(/-/g, '') + '000000',
          totItemCnt: lines.length,
          taxblAmtA: ROUND2(Number(move.amount_untaxed ?? move.amount_total ?? 0)),
          taxAmtA: ROUND2(Number(move.amount_tax ?? 0)),
          totAmt: ROUND2(Number(move.amount_total ?? 0)),
          itemList: lines.map((l, idx) => ({
            itemSeq: idx + 1,
            itemNm: l.name,
            qty: Number(l.quantity ?? 1),
            prc: ROUND2(Number(l.price_unit ?? 0)),
            totAmt: ROUND2(Number(l.price_subtotal ?? 0)),
          })),
        });
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({
          driver,
          tax_id_pin: cfg.tax_id_pin,
          device_serial: cfg.device_serial,
          invoice_number: move.name,
          date: move.invoice_date || move.date,
          amount_untaxed: move.amount_untaxed,
          amount_tax: move.amount_tax,
          amount_total: move.amount_total,
        });
      }

      const res = await fetch(endpoint, { method: 'POST', headers, body });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) {
        throw new Error(`Fiscal API (${driver}) returned HTTP ${res.status}: ${data.resultMsg || data.message || res.statusText}`);
      }
      const cuNo = String(data?.data?.rcptNo || data.cu_number || data.receipt_number || `${driver.toUpperCase()}-${move.id}`);
      const qrUrl = String(data?.data?.qrUrl || data.qr_url || `https://etims.kra.go.ke/common/link/etims/receipt/indexEtimsReceiptData?Data=${encodeURIComponent(cuNo)}`);
      store.write('account.move', move.id, { etims_cu_no: cuNo, einvoice_qr_url: qrUrl, einvoice_status: 'sent' }, userId, false);
      return { cuNo, qrUrl, driver, status: 'sent' };
    } catch (err: any) {
      const msg = err?.message || 'Fiscal authority unreachable';
      store.write('account.move', move.id, { einvoice_status: 'error' }, userId, false);
      store.create('queue.job', {
        name: `Retry E-Invoice Fiscalization: ${move.name}`,
        method: `account.move.action_retry_fiscalize`,
        channel: 'root.finance',
        state: 'failed',
        date_created: new Date().toISOString().slice(0, 16).replace('T', ' '),
        result: msg,
        company_id: coId || 1,
      }, userId, false);
      return { driver, status: 'error', error: msg };
    }
  }

  // Simulation / local verification stamp
  const prefixMap: Record<string, string> = {
    ke_etims_oscu: 'ETIMS-OSCU',
    ke_etims_vscu: 'ETIMS-VSCU',
    uk_mtd: 'HMRC-MTD',
    eu_peppol_ubl: 'PEPPOL-UBL',
    custom_api: 'FISC',
  };
  const prefix = prefixMap[driver] || 'FISC';
  const serial = cfg?.device_serial || 'CU001';
  const cuNo = `${prefix}-${serial}-${String(move.id).padStart(6, '0')}`;
  const qrUrl = driver.startsWith('ke_etims')
    ? `https://etims.kra.go.ke/common/link/etims/receipt/indexEtimsReceiptData?Data=${encodeURIComponent(`${cfg?.tax_id_pin || 'PIN'}${serial}${cuNo}`)}`
    : `https://verify.fiscal.local/invoice/${encodeURIComponent(cuNo)}`;

  store.write('account.move', move.id, {
    etims_cu_no: cuNo,
    einvoice_qr_url: qrUrl,
    einvoice_status: 'sent',
  }, userId, false);

  return { cuNo, qrUrl, driver, status: 'sent' };
}

export async function testFiscalConnection(cfg: Rec): Promise<{ ok: boolean; message: string }> {
  if (cfg.driver === 'none') {
    return { ok: true, message: `E-Invoicing is disabled (Exempt Educational Institution) on '${cfg.name}'.` };
  }
  if (cfg.environment === 'simulate' || !cfg.api_endpoint) {
    return {
      ok: true,
      message: `E-Invoicing profile '${cfg.name}' (${cfg.driver} / ${cfg.environment}) validated in simulation mode. Add an API Endpoint & encrypted API Key to switch to live fiscalization.`,
    };
  }
  try {
    const res = await fetch(String(cfg.api_endpoint), { method: 'HEAD' });
    return { ok: res.status < 500, message: `Fiscal authority endpoint ${cfg.api_endpoint} responded with HTTP ${res.status}.` };
  } catch (err: any) {
    return { ok: false, message: `Fiscal endpoint unreachable (${cfg.api_endpoint}): ${err?.message || 'network error'}` };
  }
}
