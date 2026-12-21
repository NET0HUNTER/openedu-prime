import crypto from 'node:crypto';
import type { Rec, Store } from '../store.js';
import { ValidationError } from '../sanitizer.js';
import { ensureChartOfAccounts, ROUND2 } from './gl.js';
import { getAllRecordSecrets } from './secrets.js';

export interface SyncBatchSummaryLine {
  local_account_id: number;
  local_code: string;
  local_name: string;
  external_account_id: string;
  external_account_name: string;
  campus_code: string;
  debit: number;
  credit: number;
}

/**
 * Automatically seed `account.external.mapping` rows for every local `account.account`, `account.tax`, `account.journal`, and `res.company` on a connector.
 */
export function autoMapConnectorAccounts(store: Store, connectorId: number, userId = 1): { created: number; total: number } {
  const conn = store.byId('account.external.connector', Number(connectorId));
  if (!conn) throw new ValidationError({ id: 'External accounting connector not found.' });
  const coId = conn.company_id ? Number(conn.company_id) : undefined;
  ensureChartOfAccounts(store, coId);

  const existing = store.all('account.external.mapping').filter((m) => Number(m.connector_id) === conn.id);
  const mappedAccIds = new Set(existing.filter((m) => m.mapping_type === 'account').map((m) => Number(m.local_account_id)));
  const mappedCoIds = new Set(existing.filter((m) => m.mapping_type === 'campus').map((m) => Number(m.local_company_id)));
  const mappedTaxIds = new Set(existing.filter((m) => m.mapping_type === 'tax').map((m) => Number(m.local_tax_id)));
  const mappedJrnIds = new Set(existing.filter((m) => m.mapping_type === 'journal').map((m) => Number(m.local_journal_id)));

  let created = 0;
  for (const acc of store.all('account.account')) {
    if (acc.deprecated || mappedAccIds.has(acc.id)) continue;
    store.create('account.external.mapping', {
      connector_id: conn.id,
      mapping_type: 'account',
      local_account_id: acc.id,
      external_id: String(acc.code),
      external_name: `${acc.code} - ${acc.name}`,
      company_id: coId ?? acc.company_id,
    }, userId, false);
    created++;
  }
  for (const co of store.all('res.company')) {
    if (mappedCoIds.has(co.id)) continue;
    store.create('account.external.mapping', {
      connector_id: conn.id,
      mapping_type: 'campus',
      local_company_id: co.id,
      external_id: String(co.code || `CAMPUS-${co.id}`),
      external_name: String(co.name),
      company_id: co.id,
    }, userId, false);
    created++;
  }
  for (const tax of store.all('account.tax')) {
    if (tax.active === false || mappedTaxIds.has(tax.id)) continue;
    store.create('account.external.mapping', {
      connector_id: conn.id,
      mapping_type: 'tax',
      local_tax_id: tax.id,
      external_id: `TAX-${tax.id}`,
      external_name: String(tax.name),
      company_id: coId ?? tax.company_id,
    }, userId, false);
    created++;
  }
  for (const jrn of store.all('account.journal')) {
    if (jrn.active === false || mappedJrnIds.has(jrn.id)) continue;
    store.create('account.external.mapping', {
      connector_id: conn.id,
      mapping_type: 'journal',
      local_journal_id: jrn.id,
      external_id: String(jrn.code || `JRN-${jrn.id}`),
      external_name: String(jrn.name),
      company_id: coId ?? jrn.company_id,
    }, userId, false);
    created++;
  }

  const total = store.all('account.external.mapping').filter((m) => Number(m.connector_id) === conn.id).length;
  return { created, total };
}

/**
 * Build platform-native sync payload (QBO JSON, Xero JSON, Sage JSON, Tally Prime XML, Zoho JSON, Odoo JSON-RPC, or Universal IIF/CSV).
 */
export function buildExternalSyncPayload(
  store: Store,
  conn: Rec,
  opts: { dateFrom?: string; dateTo?: string; exportFormat?: 'iif' | 'csv' | 'json' | 'xml' } = {},
): {
  format: 'json' | 'xml' | 'csv' | 'iif';
  contentType: string;
  filename: string;
  payloadText: string;
  recordsCount: number;
  totalAmount: number;
  moveIds: number[];
  idempotencyKey: string;
} {
  const coId = conn.company_id ? Number(conn.company_id) : undefined;
  const fromDate = opts.dateFrom || String(conn.sync_from_date || '').slice(0, 10) || undefined;
  const toDate = opts.dateTo || new Date().toISOString().slice(0, 10);

  const mappings = store.all('account.external.mapping').filter((m) => Number(m.connector_id) === conn.id);
  const accMap = new Map(mappings.filter((m) => m.mapping_type === 'account').map((m) => [Number(m.local_account_id), m]));
  const coMap = new Map(mappings.filter((m) => m.mapping_type === 'campus').map((m) => [Number(m.local_company_id), m]));

  const postedMoves = store.all('account.move').filter((m) => {
    if (m.state !== 'posted') return false;
    if (coId && m.company_id && Number(m.company_id) !== coId) return false;
    const dt = String(m.date || m.invoice_date || '').slice(0, 10);
    if (fromDate && dt && dt < fromDate) return false;
    if (toDate && dt && dt > toDate) return false;
    return true;
  });

  const moveIds = postedMoves.map((m) => m.id);
  const moveIdSet = new Set(moveIds);

  // Aggregate balanced GL lines by (campus, account) for `summary_gl_push`
  const bucketMap = new Map<string, SyncBatchSummaryLine>();
  for (const ln of store.all('account.move.line')) {
    if (!moveIdSet.has(Number(ln.move_id))) continue;
    const acc = store.byId('account.account', Number(ln.account_id));
    if (!acc) continue;
    const lnCoId = Number(ln.company_id || 1);
    const coRec = store.byId('res.company', lnCoId);
    const mappedAcc = accMap.get(acc.id);
    const mappedCo = coMap.get(lnCoId);
    const campusCode = String(mappedCo?.external_id || coRec?.code || `CO${lnCoId}`);
    const key = `${campusCode}::${acc.id}`;
    let b = bucketMap.get(key);
    if (!b) {
      b = {
        local_account_id: acc.id,
        local_code: String(acc.code),
        local_name: String(acc.name),
        external_account_id: String(mappedAcc?.external_id || acc.code),
        external_account_name: String(mappedAcc?.external_name || `${acc.code} ${acc.name}`),
        campus_code: campusCode,
        debit: 0,
        credit: 0,
      };
      bucketMap.set(key, b);
    }
    b.debit = ROUND2(b.debit + Number(ln.debit ?? 0));
    b.credit = ROUND2(b.credit + Number(ln.credit ?? 0));
  }

  const summaryLines = Array.from(bucketMap.values()).filter((l) => l.debit > 0 || l.credit > 0);
  const totalDebit = ROUND2(summaryLines.reduce((s, l) => s + l.debit, 0));
  const platform = String(conn.platform || 'quickbooks_online');
  const syncMode = String(conn.sync_mode || 'summary_gl_push');
  const batchHash = crypto
    .createHash('sha256')
    .update(`${conn.id}:${platform}:${syncMode}:${moveIds.join(',')}:${totalDebit}`)
    .digest('hex')
    .slice(0, 12);
  const idempotencyKey = `SYNC-${conn.id}-${toDate}-${batchHash}`;

  // QuickBooks Desktop / Universal `.iif` General Journal format
  if (opts.exportFormat === 'iif') {
    const iifDate = `${toDate.slice(5, 7)}/${toDate.slice(8, 10)}/${toDate.slice(0, 4)}`;
    const lines: string[] = [
      '!TRNS\tTRNSID\tTRNSTYPE\tDATE\tACCNT\tCLASS\tAMOUNT\tDOCNUM\tMEMO',
      '!SPL\tSPLID\tTRNSTYPE\tDATE\tACCNT\tCLASS\tAMOUNT\tDOCNUM\tMEMO',
      '!ENDTRNS',
    ];
    summaryLines.forEach((l, idx) => {
      const net = ROUND2(l.debit - l.credit);
      if (Math.abs(net) < 0.01) return;
      const prefix = idx === 0 ? 'TRNS' : 'SPL';
      lines.push(`${prefix}\t${idx + 1}\tGENERAL JOURNAL\t${iifDate}\t${l.external_account_name}\t${l.campus_code}\t${net.toFixed(2)}\t${idempotencyKey}\tSabiEdu GL Sync`);
    });
    lines.push('ENDTRNS');
    return {
      format: 'iif',
      contentType: 'text/plain; charset=utf-8',
      filename: `sabiedu_quickbooks_journal_${toDate}.iif`,
      payloadText: lines.join('\r\n'),
      recordsCount: summaryLines.length,
      totalAmount: totalDebit,
      moveIds,
      idempotencyKey,
    };
  }

  if (platform === 'tally_prime' || opts.exportFormat === 'xml') {
    const ledgerXml = summaryLines
      .map((l) => {
        const net = ROUND2(l.debit - l.credit);
        const isDeemedPositive = net >= 0 ? 'Yes' : 'No';
        const amt = net >= 0 ? -Math.abs(net) : Math.abs(net);
        return `          <ALLLEDGERENTRIES.LIST>\n            <LEDGERNAME>${l.external_account_name}</LEDGERNAME>\n            <ISDEEMEDPOSITIVE>${isDeemedPositive}</ISDEEMEDPOSITIVE>\n            <AMOUNT>${amt.toFixed(2)}</AMOUNT>\n          </ALLLEDGERENTRIES.LIST>`;
      })
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>\n  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>\n  <BODY>\n    <IMPORTDATA>\n      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC>\n      <REQUESTDATA>\n        <TALLYMESSAGE>\n          <VOUCHER VCHTYPE="Journal" ACTION="Create">\n            <DATE>${toDate.replace(/-/g, '')}</DATE>\n            <VOUCHERNUMBER>${idempotencyKey}</VOUCHERNUMBER>\n            <NARRATION>SabiEdu School ERP GL Summary (${postedMoves.length} entries)</NARRATION>\n${ledgerXml}\n          </VOUCHER>\n        </TALLYMESSAGE>\n      </REQUESTDATA>\n    </IMPORTDATA>\n  </BODY>\n</ENVELOPE>`;
    return {
      format: 'xml',
      contentType: 'application/xml; charset=utf-8',
      filename: `sabiedu_tally_journal_${toDate}.xml`,
      payloadText: xml,
      recordsCount: syncMode === 'summary_gl_push' ? summaryLines.length : postedMoves.length,
      totalAmount: totalDebit,
      moveIds,
      idempotencyKey,
    };
  }

  if (platform === 'accountant_pack_export' || opts.exportFormat === 'csv') {
    const header = 'JournalDate,Reference,CampusClass,ExternalAccountCode,AccountName,Debit,Credit';
    const rows = summaryLines.map(
      (l) => `"${toDate}","${idempotencyKey}","${l.campus_code}","${l.external_account_id}","${l.external_account_name.replace(/"/g, '""')}",${l.debit.toFixed(2)},${l.credit.toFixed(2)}`,
    );
    return {
      format: 'csv',
      contentType: 'text/csv; charset=utf-8',
      filename: `sabiedu_accountant_gl_pack_${toDate}.csv`,
      payloadText: '\uFEFF' + [header, ...rows].join('\r\n'),
      recordsCount: summaryLines.length,
      totalAmount: totalDebit,
      moveIds,
      idempotencyKey,
    };
  }

  // JSON platforms: QuickBooks Online, Xero, Sage Business Cloud, Zoho Books, External Odoo, Generic Webhook
  const fullDocs = syncMode === 'full_bidirectional'
    ? postedMoves.map((m) => {
        const partner = m.partner_id ? store.byId('res.partner', Number(m.partner_id)) : undefined;
        return {
          local_id: m.id,
          name: m.name,
          move_type: m.move_type,
          date: m.date || m.invoice_date,
          due_date: m.invoice_date_due,
          partner_name: partner?.name || '',
          amount_untaxed: m.amount_untaxed,
          amount_tax: m.amount_tax,
          amount_total: m.amount_total,
          amount_residual: m.amount_residual,
          payment_state: m.payment_state,
        };
      })
    : undefined;

  let jsonBody: Record<string, unknown>;
  if (platform === 'quickbooks_online') {
    jsonBody = {
      DocNumber: idempotencyKey,
      TxnDate: toDate,
      PrivateNote: `SabiEdu Hybrid Sync (${syncMode}) — ${postedMoves.length} posted entries`,
      Line: summaryLines.flatMap((l, idx) => {
        const out: Record<string, unknown>[] = [];
        if (l.debit > 0) {
          out.push({
            Id: String(idx * 2 + 1),
            Description: `${l.campus_code}: ${l.local_name}`,
            Amount: l.debit,
            DetailType: 'JournalEntryLineDetail',
            JournalEntryLineDetail: {
              PostingType: 'Debit',
              AccountRef: { value: l.external_account_id, name: l.external_account_name },
              ClassRef: { name: l.campus_code },
            },
          });
        }
        if (l.credit > 0) {
          out.push({
            Id: String(idx * 2 + 2),
            Description: `${l.campus_code}: ${l.local_name}`,
            Amount: l.credit,
            DetailType: 'JournalEntryLineDetail',
            JournalEntryLineDetail: {
              PostingType: 'Credit',
              AccountRef: { value: l.external_account_id, name: l.external_account_name },
              ClassRef: { name: l.campus_code },
            },
          });
        }
        return out;
      }),
      ...(fullDocs ? { SabiEduDocuments: fullDocs } : {}),
    };
  } else if (platform === 'xero') {
    jsonBody = {
      ManualJournals: [
        {
          Narration: `SabiEdu Hybrid GL Sync (${idempotencyKey})`,
          Date: toDate,
          Status: 'POSTED',
          JournalLines: summaryLines.map((l) => ({
            LineAmount: ROUND2(l.debit - l.credit),
            AccountCode: l.external_account_id,
            Description: `${l.campus_code}: ${l.local_name}`,
            Tracking: [{ Name: 'Campus', Option: l.campus_code }],
          })),
        },
      ],
      ...(fullDocs ? { Invoices: fullDocs } : {}),
    };
  } else if (platform === 'odoo_external') {
    jsonBody = {
      jsonrpc: '2.0',
      method: 'call',
      params: {
        model: 'account.move',
        method: 'create',
        args: [
          {
            ref: idempotencyKey,
            date: toDate,
            move_type: 'entry',
            line_ids: summaryLines.map((l) => [0, 0, {
              account_code: l.external_account_id,
              name: `${l.campus_code}: ${l.local_name}`,
              debit: l.debit,
              credit: l.credit,
            }]),
          },
        ],
      },
    };
  } else {
    jsonBody = {
      platform,
      sync_mode: syncMode,
      idempotency_key: idempotencyKey,
      date: toDate,
      summary_lines: summaryLines,
      documents: fullDocs,
    };
  }

  return {
    format: 'json',
    contentType: 'application/json; charset=utf-8',
    filename: `sabiedu_${platform}_${toDate}.json`,
    payloadText: JSON.stringify(jsonBody, null, 2),
    recordsCount: syncMode === 'summary_gl_push' ? summaryLines.length : postedMoves.length,
    totalAmount: totalDebit,
    moveIds,
    idempotencyKey,
  };
}

function buildConnectorHeaders(conn: Rec, secrets: Record<string, string>, contentType: string, payloadText: string, idempotencyKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    Accept: 'application/json',
    'X-Idempotency-Key': idempotencyKey,
  };
  if (secrets.access_token) headers['Authorization'] = `Bearer ${secrets.access_token}`;
  else if (secrets.api_key) {
    headers['Authorization'] = `Bearer ${secrets.api_key}`;
    headers['X-API-Key'] = secrets.api_key;
  }
  if (conn.platform === 'xero' && conn.tenant_or_realm_id) {
    headers['xero-tenant-id'] = String(conn.tenant_or_realm_id);
  }
  if (secrets.webhook_secret) {
    headers['X-SabiEdu-Signature'] = `sha256=${crypto.createHmac('sha256', secrets.webhook_secret).update(payloadText).digest('hex')}`;
  }
  return headers;
}

function resolveConnectorPushUrl(conn: Rec): string {
  const custom = String(conn.api_base_url || '').trim().replace(/\/$/, '');
  const realm = String(conn.tenant_or_realm_id || '').trim();
  const isProd = conn.environment === 'production';
  if (conn.platform === 'quickbooks_online') {
    const base = custom || (isProd ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com');
    return realm ? `${base}/v3/company/${encodeURIComponent(realm)}/journalentry` : `${base}/v3/company/journalentry`;
  }
  if (conn.platform === 'xero') {
    const base = custom || 'https://api.xero.com/api.xro/2.0';
    return `${base}/ManualJournals`;
  }
  if (conn.platform === 'zoho_books') {
    const base = custom || 'https://www.zohoapis.com/books/v3';
    return realm ? `${base}/journals?organization_id=${encodeURIComponent(realm)}` : `${base}/journals`;
  }
  if (conn.platform === 'sage_cloud') {
    const base = custom || 'https://api.accounting.sage.com/v3.1';
    return `${base}/journals`;
  }
  return custom;
}

/**
 * Execute a Hybrid External Accounting Platform Sync run.
 * Dispatches real HTTP API requests when `environment` is `'sandbox'` or `'production'` and credentials/endpoint exist;
 * runs verified idempotent dry-run / export logging in `'simulate'` mode.
 */
export async function runExternalConnectorSync(
  store: Store,
  connectorId: number,
  userId = 1,
  opts: { forceRetry?: boolean } = {},
): Promise<{ connector: Rec; log: Rec; message: string }> {
  const conn = store.byId('account.external.connector', Number(connectorId));
  if (!conn) throw new ValidationError({ id: 'External accounting connector not found.' });
  if (conn.sync_mode === 'disabled') {
    throw new ValidationError({ sync_mode: `Connector '${conn.name}' is set to Standalone (No External Sync). Switch sync_mode to Hybrid Push or Bidirectional first.` });
  }

  const hasMappings = store.all('account.external.mapping').some((m) => Number(m.connector_id) === conn.id);
  if (!hasMappings) {
    autoMapConnectorAccounts(store, conn.id, userId);
  }

  const built = buildExternalSyncPayload(store, conn);
  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');

  if (!opts.forceRetry) {
    const dupLog = store.all('account.sync.log').find(
      (l) => Number(l.connector_id) === conn.id && l.idempotency_key === built.idempotencyKey && l.state === 'synced',
    );
    if (dupLog) {
      return {
        connector: store.hydrate('account.external.connector', conn),
        log: dupLog,
        message: `Up to date — batch ${built.idempotencyKey} was already synced to ${conn.name} (idempotent skip).`,
      };
    }
  }

  const isLive = conn.environment !== 'simulate' && conn.platform !== 'accountant_pack_export';
  const pushUrl = resolveConnectorPushUrl(conn);
  const secrets = getAllRecordSecrets('account.external.connector', conn.id, conn);

  let externalRef = `${String(conn.platform || 'EXT').toUpperCase()}-${Date.now().toString().slice(-6)}`;
  let state: 'synced' | 'failed' = 'synced';
  let errorMessage = '';

  if (isLive && pushUrl) {
    try {
      const headers = buildConnectorHeaders(conn, secrets, built.contentType, built.payloadText, built.idempotencyKey);
      const res = await fetch(pushUrl, { method: 'POST', headers, body: built.payloadText });
      const rawReply = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${pushUrl}: ${rawReply.slice(0, 300)}`);
      }
      try {
        const parsed = JSON.parse(rawReply) as Record<string, any>;
        externalRef = String(
          parsed?.JournalEntry?.Id ||
          parsed?.ManualJournals?.[0]?.ManualJournalID ||
          parsed?.journal?.journal_id ||
          parsed?.result ||
          parsed?.id ||
          externalRef,
        );
      } catch {
        // XML (Tally) or plain text acknowledgement
      }
    } catch (err: any) {
      state = 'failed';
      errorMessage = err?.message || `Live sync failed against ${pushUrl}`;
    }
  }

  const log = store.create('account.sync.log', {
    connector_id: conn.id,
    sync_date: nowStr,
    direction: 'push',
    sync_mode: conn.sync_mode,
    model_name: conn.sync_mode === 'summary_gl_push' ? 'account.move.line' : 'account.move',
    local_record_ids: built.moveIds.join(','),
    external_ref: state === 'synced' ? externalRef : '',
    idempotency_key: built.idempotencyKey,
    records_count: built.recordsCount,
    total_amount: built.totalAmount,
    payload_preview: built.payloadText.slice(0, 4000),
    state,
    error_message: errorMessage,
    company_id: conn.company_id || 1,
  }, userId);

  store.create('queue.job', {
    name: `Accounting Sync: ${conn.name}`,
    method: `account.external.connector.sync.${conn.platform}`,
    channel: 'root.finance',
    state: state === 'synced' ? 'done' : 'failed',
    date_created: nowStr,
    date_done: state === 'synced' ? nowStr : undefined,
    exec_time: 12,
    result: state === 'synced'
      ? `Synced ${built.recordsCount} item(s) totaling ${built.totalAmount.toLocaleString()} -> ${externalRef}`
      : errorMessage,
    company_id: conn.company_id || 1,
  }, userId, false);

  const updated = store.write('account.external.connector', conn.id, {
    last_sync_at: nowStr,
    last_sync_status: state === 'synced' ? `Synced ${built.recordsCount} items (${externalRef})` : `Failed: ${errorMessage.slice(0, 120)}`,
  }, userId);

  return {
    connector: updated,
    log,
    message: state === 'synced'
      ? `Synced ${built.recordsCount} GL line(s) (${built.totalAmount.toLocaleString()}) to ${conn.name} [${externalRef}].`
      : `Sync failed for ${conn.name}: ${errorMessage}. Logged for 1-click Retry.`,
  };
}

/**
 * Bidirectional Pull: pull External Chart of Accounts into `account.external.mapping` and log `direction: 'pull'` in `account.sync.log`.
 */
export async function pullExternalConnectorAccounts(
  store: Store,
  connectorId: number,
  userId = 1,
): Promise<{ connector: Rec; pulled: number; log: Rec; message: string }> {
  const conn = store.byId('account.external.connector', Number(connectorId));
  if (!conn) throw new ValidationError({ id: 'External accounting connector not found.' });
  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const secrets = getAllRecordSecrets('account.external.connector', conn.id, conn);

  let pulled = 0;
  let state: 'synced' | 'failed' = 'synced';
  let errorMessage = '';

  if (conn.environment !== 'simulate' && (conn.api_base_url || conn.platform === 'quickbooks_online' || conn.platform === 'xero')) {
    try {
      let pullUrl = String(conn.api_base_url || '').trim().replace(/\/$/, '');
      if (conn.platform === 'quickbooks_online') {
        const base = pullUrl || (conn.environment === 'production' ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com');
        pullUrl = `${base}/v3/company/${encodeURIComponent(String(conn.tenant_or_realm_id || ''))}/query?query=${encodeURIComponent('select * from Account')}`;
      } else if (conn.platform === 'xero') {
        const base = pullUrl || 'https://api.xero.com/api.xro/2.0';
        pullUrl = `${base}/Accounts`;
      }
      const headers = buildConnectorHeaders(conn, secrets, 'application/json', '', `PULL-${Date.now()}`);
      const res = await fetch(pullUrl, { method: 'GET', headers });
      if (!res.ok) throw new Error(`HTTP ${res.status} pulling COA from ${pullUrl}`);
      const data = (await res.json()) as any;
      const extAccounts: any[] = data?.QueryResponse?.Account || data?.Accounts || data?.accounts || [];
      const localAccounts = store.all('account.account');
      for (const ea of extAccounts) {
        const extCode = String(ea.AcctNum || ea.Code || ea.code || ea.Id || '');
        const extName = String(ea.Name || ea.name || extCode);
        const extId = String(ea.Id || ea.AccountID || extCode);
        const matchLocal = localAccounts.find((a) => String(a.code) === extCode || String(a.name).toLowerCase() === extName.toLowerCase());
        if (matchLocal) {
          const existing = store.all('account.external.mapping').find(
            (m) => Number(m.connector_id) === conn.id && m.mapping_type === 'account' && Number(m.local_account_id) === matchLocal.id,
          );
          if (existing) {
            store.write('account.external.mapping', existing.id, { external_id: extId, external_name: extName }, userId, false);
          } else {
            store.create('account.external.mapping', {
              connector_id: conn.id, mapping_type: 'account', local_account_id: matchLocal.id,
              external_id: extId, external_name: extName, company_id: conn.company_id || 1,
            }, userId, false);
          }
          pulled++;
        }
      }
    } catch (err: any) {
      state = 'failed';
      errorMessage = err?.message || 'Failed to pull external Chart of Accounts';
    }
  } else {
    const res = autoMapConnectorAccounts(store, conn.id, userId);
    pulled = res.total;
  }

  const log = store.create('account.sync.log', {
    connector_id: conn.id,
    sync_date: nowStr,
    direction: 'pull',
    sync_mode: conn.sync_mode,
    model_name: 'account.account',
    external_ref: state === 'synced' ? `PULL-${Date.now().toString().slice(-6)}` : '',
    idempotency_key: `PULL-${conn.id}-${nowStr}`,
    records_count: pulled,
    total_amount: 0,
    state,
    error_message: errorMessage,
    company_id: conn.company_id || 1,
  }, userId);

  const updated = store.write('account.external.connector', conn.id, {
    last_sync_at: nowStr,
    last_sync_status: state === 'synced' ? `Pulled/verified ${pulled} COA mappings` : `Pull failed: ${errorMessage.slice(0, 100)}`,
  }, userId);

  return {
    connector: updated,
    pulled,
    log,
    message: state === 'synced'
      ? `Pulled & verified ${pulled} Chart of Accounts mapping(s) for ${conn.name}.`
      : `COA Pull failed for ${conn.name}: ${errorMessage}`,
  };
}

/**
 * 1-Click Retry for a failed or conflicted `account.sync.log` record.
 */
export async function retryExternalSyncLog(store: Store, logId: number, userId = 1): Promise<{ log: Rec; message: string }> {
  const oldLog = store.byId('account.sync.log', Number(logId));
  if (!oldLog) throw new ValidationError({ id: 'Sync log not found.' });
  const result = await runExternalConnectorSync(store, Number(oldLog.connector_id), userId, { forceRetry: true });
  if (result.log.state === 'synced') {
    store.write('account.sync.log', oldLog.id, { state: 'synced', external_ref: result.log.external_ref, error_message: '' }, userId, false);
  }
  return { log: result.log, message: `Retry complete: ${result.message}` };
}

export async function testExternalConnectorConnection(conn: Rec): Promise<{ ok: boolean; message: string }> {
  if (conn.environment === 'simulate' || conn.platform === 'accountant_pack_export') {
    return {
      ok: true,
      message: `Connector '${conn.name}' (${conn.platform} · ${conn.sync_mode}) validated in ${conn.environment} mode and ready for payload export/sync.`,
    };
  }
  const url = resolveConnectorPushUrl(conn);
  if (!url) {
    return { ok: false, message: `Configure API Base URL / Realm ID on '${conn.name}' before testing live connectivity.` };
  }
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return { ok: res.status < 500, message: `External accounting endpoint ${url} responded with HTTP ${res.status}.` };
  } catch (err: any) {
    return { ok: false, message: `Could not reach ${url}: ${err?.message || 'network unreachable'}` };
  }
}

/**
 * Real HMAC-SHA256 signed outbound webhook dispatcher for accounting events.
 * Fires asynchronously when `res.config.settings.webhook_url` is configured (skipped cleanly in VITEST).
 */
export function dispatchAccountingWebhook(store: Store, eventType: string, payload: Record<string, unknown>): void {
  const settings = store.getSettings();
  const url = String(settings.webhook_url || '').trim();
  if (!url || process.env.VITEST) return;

  const body = JSON.stringify({
    event: eventType,
    timestamp: new Date().toISOString(),
    data: payload,
  });
  const secret = String(settings.webhook_secret || '');
  const sig = secret ? crypto.createHmac('sha256', secret).update(body).digest('hex') : '';

  void fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-SabiEdu-Event': eventType,
      ...(sig ? { 'X-SabiEdu-Signature': `sha256=${sig}` } : {}),
    },
    body,
  }).catch(() => {
    // Non-blocking outbound webhook; failures do not interrupt committed ledger postings
  });
}
