import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Link2,
  Plus,
  RefreshCw,
  Scale,
  Upload,
} from 'lucide-react';
import { useErp } from '../../context/ErpContext';
import { apiFetch, callKw } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import type { Rec } from '../../lib/types';

const REPORT_TABS = [
  ['trial_balance', 'Trial Balance'],
  ['profit_loss', 'Profit & Loss'],
  ['balance_sheet', 'Balance Sheet'],
  ['cash_flow', 'Cash Flow'],
  ['general_ledger', 'General Ledger'],
  ['partner_ledger', 'Partner Ledger'],
  ['aged_receivable', 'Fee Arrears Aging'],
  ['aged_payable', 'Vendor Payables Aging'],
  ['student_statement', 'Student Fee Statement'],
  ['tax_report', 'Tax Summary'],
  ['budget_actual', 'Budget vs. Actual'],
] as const;

type ReportKey = (typeof REPORT_TABS)[number][0];

export const AccountingReportsView: React.FC = () => {
  const { selectedCompanyIds, currencyCode, showToast, openModel } = useErp();
  const [activeReport, setActiveReport] = useState<ReportKey>('trial_balance');
  const [dateFrom, setDateFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [dateTo, setDateTo] = useState(new Date().toISOString().slice(0, 10));
  const [compareFrom, setCompareFrom] = useState('');
  const [compareTo, setCompareTo] = useState('');
  const [studentId, setStudentId] = useState<number>(1);
  const [students, setStudents] = useState<{ id: number; label: string }[]>([]);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    callKw('op.student', 'name_search', { search: '', limit: 150 })
      .then((res) => {
        const opts = res.options ?? [];
        setStudents(opts);
        if (opts.length > 0) setStudentId(opts[0].id);
      })
      .catch(() => {});
  }, []);

  const buildQuery = useCallback(
    (fmt = 'json') => {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (activeReport === 'profit_loss' && compareFrom) qs.set('compare_from', compareFrom);
      if (activeReport === 'profit_loss' && compareTo) qs.set('compare_to', compareTo);
      if (activeReport === 'student_statement' && studentId) qs.set('student_id', String(studentId));
      if (selectedCompanyIds.length) qs.set('companyIds', selectedCompanyIds.join(','));
      if (fmt !== 'json') qs.set('format', fmt);
      return `/api/v1/accounting/reports/${activeReport}?${qs.toString()}`;
    },
    [activeReport, dateFrom, dateTo, compareFrom, compareTo, studentId, selectedCompanyIds],
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<any>(buildQuery('json'));
      setData(res);
    } catch (err: any) {
      showToast(err?.message || 'Failed to load financial report', 'error');
    } finally {
      setLoading(false);
    }
  }, [buildQuery, showToast]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const cur = data?.currency || currencyCode;

  return (
    <div className="p-4 sm:p-6 bg-[#f9fbfc] min-h-[calc(100vh-3rem)] space-y-4">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
            <Scale size={18} className="text-[var(--oe-brand-primary)]" />
            <span>Financial Statements & School Bursar Reports</span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Live double-entry General Ledger statements filterable by campus, fiscal period, and student account.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="oe-input !w-auto border border-slate-300 rounded px-2 py-1" />
          <span className="text-slate-400">to</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="oe-input !w-auto border border-slate-300 rounded px-2 py-1" />
          {activeReport === 'profit_loss' && (
            <>
              <span className="text-slate-500 ml-1 font-medium">Compare:</span>
              <input type="date" value={compareFrom} onChange={(e) => setCompareFrom(e.target.value)} title="Comparison Period From" className="oe-input !w-auto border border-slate-300 rounded px-2 py-1" />
              <span className="text-slate-400">–</span>
              <input type="date" value={compareTo} onChange={(e) => setCompareTo(e.target.value)} title="Comparison Period To" className="oe-input !w-auto border border-slate-300 rounded px-2 py-1" />
            </>
          )}
          {activeReport === 'student_statement' && (
            <select value={studentId} onChange={(e) => setStudentId(Number(e.target.value))} className="oe-input !w-auto border border-slate-300 rounded px-2 py-1">
              {students.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          )}
          <button onClick={() => void loadReport()} className="px-3 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5">
            <RefreshCw size={13} /> Refresh
          </button>
          <a href={buildQuery('xlsx')} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5">
            <FileSpreadsheet size={13} /> Excel
          </a>
          <a
            href={activeReport === 'student_statement' && studentId ? `/report/pdf/student_fee_statement/${studentId}` : buildQuery('pdf')}
            target="_blank"
            rel="noreferrer"
            className="px-3 py-1.5 rounded bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
          >
            <FileText size={13} /> Print PDF
          </a>
        </div>
      </div>

      {/* Flat Odoo 19 Tab Strip */}
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-2 pt-2 flex flex-wrap gap-1">
        {REPORT_TABS.map(([key, label]) => (
          <button
            key={key}
            onClick={() => setActiveReport(key)}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
              activeReport === key
                ? 'border-[var(--oe-brand-primary)] text-[var(--oe-brand-primary)] bg-slate-50'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Report Body */}
      <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden">
        {loading || !data ? (
          <div className="p-8 text-xs text-slate-500">Computing live General Ledger report...</div>
        ) : (
          <div className="p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{data.title}</h3>
                <div className="text-[11px] text-slate-500">Currency: {cur}</div>
              </div>
              {typeof data.balanced === 'boolean' && (
                <span className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1.5 ${data.balanced ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                  <CheckCircle2 size={13} />
                  {data.balanced ? 'Balanced (Dr = Cr)' : 'Out of Balance'}
                </span>
              )}
            </div>

            {activeReport === 'trial_balance' && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2">Code</th>
                      <th className="text-left px-3 py-2">Account</th>
                      <th className="text-right px-3 py-2">Period Debit</th>
                      <th className="text-right px-3 py-2">Period Credit</th>
                      <th className="text-right px-3 py-2">Closing Debit</th>
                      <th className="text-right px-3 py-2">Closing Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.rows || []).map((r: any) => (
                      <tr key={r.account_id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-slate-600">{r.code}</td>
                        <td className="px-3 py-2 font-medium text-slate-800">{r.name}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.period_debit, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.period_credit, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{r.closing_debit ? formatMoney(r.closing_debit, cur) : '-'}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{r.closing_credit ? formatMoney(r.closing_credit, cur) : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 font-bold border-t-2 border-slate-300">
                    <tr>
                      <td colSpan={2} className="px-3 py-2.5 text-slate-900">Totals</td>
                      <td className="px-3 py-2.5 text-right font-mono">{formatMoney(data.totals?.period_debit, cur)}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{formatMoney(data.totals?.period_credit, cur)}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-[var(--oe-brand-primary)]">{formatMoney(data.totals?.closing_debit, cur)}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-[var(--oe-brand-primary)]">{formatMoney(data.totals?.closing_credit, cur)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {activeReport === 'profit_loss' && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="border border-slate-200 rounded p-3 bg-slate-50">
                    <div className="text-slate-500">Total Income</div>
                    <div className="text-lg font-bold font-mono text-emerald-700 mt-0.5">{formatMoney(data.totalIncome, cur)}</div>
                  </div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50">
                    <div className="text-slate-500">Total Expenses</div>
                    <div className="text-lg font-bold font-mono text-rose-700 mt-0.5">{formatMoney(data.totalExpenses, cur)}</div>
                  </div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50">
                    <div className="text-slate-500">Net Surplus / (Deficit)</div>
                    <div className="text-lg font-bold font-mono text-slate-900 mt-0.5">{formatMoney(data.netSurplus, cur)}</div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-left px-3 py-2">Code</th>
                        <th className="text-left px-3 py-2">Account</th>
                        {(data.campuses || []).length > 1 && (data.campuses || []).map((c: any) => (
                          <th key={c.id} className="text-right px-3 py-2">{c.code || c.name}</th>
                        ))}
                        <th className="text-right px-3 py-2">Consolidated</th>
                        {data.comparison && (
                          <>
                            <th className="text-right px-3 py-2">Prior Period</th>
                            <th className="text-right px-3 py-2">Variance</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr className="bg-slate-50 font-bold"><td colSpan={3 + ((data.campuses || []).length > 1 ? (data.campuses || []).length : 0) + (data.comparison ? 2 : 0)} className="px-3 py-1.5 text-slate-700">Operating Income & Tuition Revenue</td></tr>
                      {(data.income || []).map((r: any) => {
                        const prior = data.comparison ? Number(data.comparison.byAccount?.[r.account_id] || 0) : 0;
                        return (
                          <tr key={r.account_id}>
                            <td className="px-3 py-1.5 font-mono">{r.code}</td>
                            <td className="px-3 py-1.5">{r.name}</td>
                            {(data.campuses || []).length > 1 && (data.campuses || []).map((c: any) => (
                              <td key={c.id} className="px-3 py-1.5 text-right font-mono text-slate-600">{formatMoney(r.by_campus?.[c.id] || 0, cur)}</td>
                            ))}
                            <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatMoney(r.amount, cur)}</td>
                            {data.comparison && (
                              <>
                                <td className="px-3 py-1.5 text-right font-mono text-slate-500">{formatMoney(prior, cur)}</td>
                                <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatMoney(r.amount - prior, cur)}</td>
                              </>
                            )}
                          </tr>
                        );
                      })}
                      <tr className="bg-slate-50 font-bold"><td colSpan={3 + ((data.campuses || []).length > 1 ? (data.campuses || []).length : 0) + (data.comparison ? 2 : 0)} className="px-3 py-1.5 text-slate-700">Operating Expenses & Scholarships</td></tr>
                      {(data.expenses || []).map((r: any) => {
                        const prior = data.comparison ? Number(data.comparison.byAccount?.[r.account_id] || 0) : 0;
                        return (
                          <tr key={r.account_id}>
                            <td className="px-3 py-1.5 font-mono">{r.code}</td>
                            <td className="px-3 py-1.5">{r.name}</td>
                            {(data.campuses || []).length > 1 && (data.campuses || []).map((c: any) => (
                              <td key={c.id} className="px-3 py-1.5 text-right font-mono text-slate-600">{formatMoney(r.by_campus?.[c.id] || 0, cur)}</td>
                            ))}
                            <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatMoney(r.amount, cur)}</td>
                            {data.comparison && (
                              <>
                                <td className="px-3 py-1.5 text-right font-mono text-slate-500">{formatMoney(prior, cur)}</td>
                                <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatMoney(r.amount - prior, cur)}</td>
                              </>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeReport === 'partner_ledger' && (
              <div className="space-y-4 text-xs">
                {(data.partners || []).length === 0 ? (
                  <div className="text-slate-500 py-4 text-center">No posted receivable or payable entries for this period.</div>
                ) : (
                  (data.partners || []).map((p: any) => (
                    <div key={p.partner_id} className="border border-slate-200 rounded overflow-hidden">
                      <div className="bg-slate-50 px-3 py-2 font-bold text-slate-800 flex justify-between border-b border-slate-200">
                        <span>{p.partner_name}</span>
                        <span className="font-mono">Balance: {formatMoney(p.ending_balance, cur)}</span>
                      </div>
                      <table className="w-full">
                        <tbody className="divide-y divide-slate-100">
                          {p.lines.map((l: any, idx: number) => (
                            <tr key={idx}>
                              <td className="px-3 py-1.5 w-24">{l.date}</td>
                              <td className="px-3 py-1.5 font-mono text-[var(--oe-brand-primary)] cursor-pointer hover:underline" onClick={() => openModel('account.move', { recordId: l.move_id })}>{l.move_name}</td>
                              <td className="px-3 py-1.5 text-slate-600">{l.account}</td>
                              <td className="px-3 py-1.5">{l.label}</td>
                              <td className="px-3 py-1.5 text-right font-mono">{l.debit ? formatMoney(l.debit, cur) : '-'}</td>
                              <td className="px-3 py-1.5 text-right font-mono">{l.credit ? formatMoney(l.credit, cur) : '-'}</td>
                              <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatMoney(l.balance, cur)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeReport === 'balance_sheet' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="border border-slate-200 rounded p-3">
                  <h4 className="font-bold text-slate-800 border-b border-slate-200 pb-2 mb-2">Assets</h4>
                  <div className="space-y-1.5">
                    {(data.assets || []).map((a: any) => (
                      <div key={a.code} className="flex justify-between">
                        <span><span className="font-mono text-slate-500 mr-1.5">{a.code}</span>{a.name}</span>
                        <span className="font-mono font-medium">{formatMoney(a.amount, cur)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-between font-bold border-t border-slate-300 pt-2 mt-3">
                    <span>Total Assets</span>
                    <span className="font-mono">{formatMoney(data.totalAssets, cur)}</span>
                  </div>
                </div>
                <div className="border border-slate-200 rounded p-3">
                  <h4 className="font-bold text-slate-800 border-b border-slate-200 pb-2 mb-2">Liabilities & Equity</h4>
                  <div className="space-y-1.5">
                    {(data.liabilities || []).map((l: any) => (
                      <div key={l.code} className="flex justify-between">
                        <span><span className="font-mono text-slate-500 mr-1.5">{l.code}</span>{l.name}</span>
                        <span className="font-mono font-medium">{formatMoney(l.amount, cur)}</span>
                      </div>
                    ))}
                    <div className="border-t border-slate-100 pt-1.5 mt-1.5 font-semibold text-slate-600">Equity & Accumulated Surplus</div>
                    {(data.equity || []).map((e: any) => (
                      <div key={e.code} className="flex justify-between">
                        <span><span className="font-mono text-slate-500 mr-1.5">{e.code}</span>{e.name}</span>
                        <span className="font-mono font-medium">{formatMoney(e.amount, cur)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-between font-bold border-t border-slate-300 pt-2 mt-3">
                    <span>Total Liabilities & Equity</span>
                    <span className="font-mono">{formatMoney(data.totalLiabilitiesAndEquity, cur)}</span>
                  </div>
                </div>
              </div>
            )}

            {(activeReport === 'aged_receivable' || activeReport === 'aged_payable') && (
              <div className="overflow-x-auto text-xs">
                <table className="w-full">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left px-3 py-2">{activeReport === 'aged_receivable' ? 'Student / Parent' : 'Vendor'}</th>
                      <th className="text-left px-3 py-2">Campus / Class</th>
                      <th className="text-right px-3 py-2">Current</th>
                      <th className="text-right px-3 py-2">1–30 Days</th>
                      <th className="text-right px-3 py-2">31–60 Days</th>
                      <th className="text-right px-3 py-2">61–90 Days</th>
                      <th className="text-right px-3 py-2">90+ Days</th>
                      <th className="text-right px-3 py-2">Total Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.rows || []).map((r: any, i: number) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {r.student_name || r.partner_name}
                          {r.gr_no && <span className="ml-1.5 text-[11px] font-mono text-slate-500">{r.gr_no}</span>}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{[r.campus_name, r.course_name].filter(Boolean).join(' · ') || '-'}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.current, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.d1_30, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.d31_60, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.d61_90, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono text-rose-700 font-semibold">{formatMoney(r.d90_plus, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold">{formatMoney(r.total, cur)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 font-bold border-t-2 border-slate-300">
                    <tr>
                      <td colSpan={2} className="px-3 py-2">Totals</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMoney(data.totals?.current, cur)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMoney(data.totals?.d1_30, cur)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMoney(data.totals?.d31_60, cur)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMoney(data.totals?.d61_90, cur)}</td>
                      <td className="px-3 py-2 text-right font-mono text-rose-700">{formatMoney(data.totals?.d90_plus, cur)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMoney(data.totals?.total, cur)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {activeReport === 'student_statement' && (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-6 bg-slate-50 border border-slate-200 rounded p-3">
                  <div><span className="text-slate-500">Student:</span> <strong>{data.student?.name}</strong> ({data.student?.gr_no})</div>
                  <div><span className="text-slate-500">Total Billed:</span> <strong className="font-mono">{formatMoney(data.totalBilled, cur)}</strong></div>
                  <div><span className="text-slate-500">Total Paid / Credited:</span> <strong className="font-mono text-emerald-700">{formatMoney(data.totalCredited, cur)}</strong></div>
                  <div><span className="text-slate-500">Closing Balance:</span> <strong className="font-mono text-rose-700">{formatMoney(data.closingBalance, cur)}</strong></div>
                </div>
                <table className="w-full">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left px-3 py-2">Date</th>
                      <th className="text-left px-3 py-2">Ref</th>
                      <th className="text-left px-3 py-2">Type</th>
                      <th className="text-left px-3 py-2">Description</th>
                      <th className="text-right px-3 py-2">Debit</th>
                      <th className="text-right px-3 py-2">Credit</th>
                      <th className="text-right px-3 py-2">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.rows || []).map((r: any, idx: number) => (
                      <tr key={idx}>
                        <td className="px-3 py-2">{r.date}</td>
                        <td className="px-3 py-2 font-mono">{r.ref}</td>
                        <td className="px-3 py-2">{r.type}</td>
                        <td className="px-3 py-2">{r.description}</td>
                        <td className="px-3 py-2 text-right font-mono">{r.debit ? formatMoney(r.debit, cur) : '-'}</td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700">{r.credit ? formatMoney(r.credit, cur) : '-'}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{formatMoney(r.balance, cur)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeReport === 'cash_flow' && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Operating Inflows</div><div className="font-bold font-mono text-emerald-700 mt-0.5">{formatMoney(data.operatingIn, cur)}</div></div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Operating Outflows</div><div className="font-bold font-mono text-rose-700 mt-0.5">{formatMoney(data.operatingOut, cur)}</div></div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Investing Cash Flow</div><div className="font-bold font-mono mt-0.5">{formatMoney(data.investingNet, cur)}</div></div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Net Cash Movement</div><div className="font-bold font-mono text-[var(--oe-brand-primary)] mt-0.5">{formatMoney(data.netCashChange, cur)}</div></div>
                </div>
                <table className="w-full">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr><th className="text-left px-3 py-2">Date</th><th className="text-left px-3 py-2">Entry</th><th className="text-left px-3 py-2">Bank / Cash Account</th><th className="text-left px-3 py-2">Description</th><th className="text-right px-3 py-2">Amount</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.movements || []).map((m: any, idx: number) => (
                      <tr key={idx}><td className="px-3 py-2">{m.date}</td><td className="px-3 py-2 font-mono">{m.move_name}</td><td className="px-3 py-2">{m.account}</td><td className="px-3 py-2">{m.label}</td><td className={`px-3 py-2 text-right font-mono font-semibold ${m.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{formatMoney(m.amount, cur)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeReport === 'general_ledger' && (
              <div className="space-y-4 text-xs">
                {(data.accounts || []).map((acc: any) => (
                  <div key={acc.account_id} className="border border-slate-200 rounded overflow-hidden">
                    <div className="bg-slate-50 px-3 py-2 font-bold text-slate-800 flex justify-between border-b border-slate-200">
                      <span>{acc.code} — {acc.name}</span>
                      <span className="font-mono">Balance: {formatMoney(acc.ending_balance, cur)}</span>
                    </div>
                    <table className="w-full">
                      <tbody className="divide-y divide-slate-100">
                        {acc.lines.map((l: any, idx: number) => (
                          <tr key={idx}>
                            <td className="px-3 py-1.5 w-24">{l.date}</td>
                            <td className="px-3 py-1.5 font-mono text-[var(--oe-brand-primary)] cursor-pointer hover:underline" onClick={() => openModel('account.move', { recordId: l.move_id })}>{l.move_name}</td>
                            <td className="px-3 py-1.5">{l.label}</td>
                            <td className="px-3 py-1.5 text-right font-mono">{l.debit ? formatMoney(l.debit, cur) : '-'}</td>
                            <td className="px-3 py-1.5 text-right font-mono">{l.credit ? formatMoney(l.credit, cur) : '-'}</td>
                            <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatMoney(l.balance, cur)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}

            {activeReport === 'tax_report' && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Output Tax (Sales)</div><div className="font-bold font-mono mt-0.5">{formatMoney(data.outputTax, cur)}</div></div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Input Tax (Purchases)</div><div className="font-bold font-mono mt-0.5">{formatMoney(data.inputTax, cur)}</div></div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Net Tax Payable</div><div className="font-bold font-mono text-[var(--oe-brand-primary)] mt-0.5">{formatMoney(data.netTaxDue, cur)}</div></div>
                  <div className="border border-slate-200 rounded p-3 bg-slate-50"><div className="text-slate-500">Exempt Educational Sales</div><div className="font-bold font-mono text-emerald-700 mt-0.5">{formatMoney(data.exemptSales, cur)}</div></div>
                </div>
                <table className="w-full">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr><th className="text-left px-3 py-2">Tax</th><th className="text-left px-3 py-2">Scope</th><th className="text-right px-3 py-2">Rate %</th><th className="text-right px-3 py-2">Taxable Base</th><th className="text-right px-3 py-2">Tax Amount</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.rows || []).map((r: any) => (
                      <tr key={r.tax_id}><td className="px-3 py-2 font-medium">{r.name}</td><td className="px-3 py-2 uppercase text-[11px]">{r.type_tax_use}</td><td className="px-3 py-2 text-right font-mono">{r.rate}%</td><td className="px-3 py-2 text-right font-mono">{formatMoney(r.base_amount, cur)}</td><td className="px-3 py-2 text-right font-mono font-semibold">{formatMoney(r.tax_amount, cur)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeReport === 'budget_actual' && (
              <div className="overflow-x-auto text-xs">
                <table className="w-full">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr><th className="text-left px-3 py-2">Budget</th><th className="text-left px-3 py-2">Account</th><th className="text-right px-3 py-2">Planned</th><th className="text-right px-3 py-2">Actual (GL)</th><th className="text-right px-3 py-2">Variance</th><th className="text-right px-3 py-2">Achievement</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.rows || []).map((r: any, idx: number) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-medium">{r.budget_name}</td>
                        <td className="px-3 py-2"><span className="font-mono text-slate-500 mr-1.5">{r.account_code}</span>{r.account_name}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.planned, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{formatMoney(r.actual, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatMoney(r.variance, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{r.achievement_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const BankReconciliationView: React.FC = () => {
  const { currencyCode, showToast, openModel } = useErp();
  const [journals, setJournals] = useState<Rec[]>([]);
  const [feedConfigs, setFeedConfigs] = useState<Rec[]>([]);
  const [selectedJournalId, setSelectedJournalId] = useState<number>(1);
  const [format, setFormat] = useState<'csv' | 'xlsx' | 'ofx' | 'mt940' | 'camt053'>('csv');
  const [rawContent, setRawContent] = useState('');
  const [lines, setLines] = useState<Rec[]>([]);
  const [openInvoices, setOpenInvoices] = useState<Rec[]>([]);
  const [pendingPayments, setPendingPayments] = useState<Rec[]>([]);
  const [accounts, setAccounts] = useState<Rec[]>([]);
  const [importing, setImporting] = useState(false);

  const loadData = useCallback(async () => {
    const [jRes, fRes, lRes, invRes, payRes, accRes] = await Promise.all([
      callKw('account.journal', 'search_read', { limit: 100 }),
      callKw('account.bank.feed.config', 'search_read', { limit: 50 }),
      callKw('account.bank.statement.line', 'search_read', { limit: 100 }),
      callKw('account.move', 'search_read', { domain: { state: 'posted' }, limit: 100 }),
      callKw('account.payment', 'search_read', { domain: { state: 'in_process' }, limit: 100 }),
      callKw('account.account', 'search_read', { limit: 100 }),
    ]);
    const bankJs = (jRes.records ?? []).filter((j: Rec) => j.type === 'bank' || j.type === 'cash' || j.type === 'credit');
    setJournals(bankJs);
    setFeedConfigs(fRes.records ?? []);
    if (bankJs.length > 0 && !bankJs.some((j: Rec) => j.id === selectedJournalId)) {
      setSelectedJournalId(bankJs[0].id);
    }
    setLines(lRes.records ?? []);
    setOpenInvoices((invRes.records ?? []).filter((i: Rec) => (i.move_type === 'out_invoice' || i.move_type === 'in_invoice') && i.payment_state !== 'paid' && Number(i.amount_residual ?? 0) > 0));
    setPendingPayments((payRes.records ?? []).filter((p: Rec) => !p.is_reconciled));
    setAccounts(accRes.records ?? []);
  }, [selectedJournalId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleFileUpload = (file: File | null) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'xlsx') {
      setFormat('xlsx');
      const reader = new FileReader();
      reader.onload = () => setRawContent(String(reader.result || ''));
      reader.readAsDataURL(file);
    } else {
      if (ext === 'ofx' || ext === 'qfx') setFormat('ofx');
      else if (ext === 'mt940' || ext === 'sta') setFormat('mt940');
      else if (ext === 'xml') setFormat('camt053');
      else setFormat('csv');
      const reader = new FileReader();
      reader.onload = () => setRawContent(String(reader.result || ''));
      reader.readAsText(file);
    }
    showToast(`Loaded statement file '${file.name}'. Click Import & Auto-Match to process.`);
  };

  const handleImport = async () => {
    if (!rawContent.trim()) {
      showToast('Paste or upload a bank statement file first.', 'error');
      return;
    }
    setImporting(true);
    try {
      const res = await apiFetch<any>('/api/v1/accounting/bank-statements/import', {
        method: 'POST',
        body: JSON.stringify({
          journal_id: selectedJournalId,
          format,
          content: rawContent,
          auto_reconcile: true,
        }),
      });
      showToast(`Imported ${res.linesCreated} bank transaction(s); auto-reconciled ${res.autoReconciled}.`);
      setRawContent('');
      await loadData();
    } catch (err: any) {
      showToast(err?.message || 'Import failed', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleManualReconcile = async (lineId: number, target: { payment_id?: number; invoice_id?: number; account_id?: number; park_unallocated?: boolean }) => {
    try {
      await apiFetch(`/api/v1/accounting/bank-statements/${lineId}/reconcile-line`, {
        method: 'POST',
        body: JSON.stringify({ line_id: lineId, ...target }),
      });
      showToast('Bank transaction reconciled to General Ledger.');
      await loadData();
    } catch (err: any) {
      showToast(err?.message || 'Reconciliation failed', 'error');
    }
  };

  const activeApiFeed = feedConfigs.find((f) => Number(f.journal_id) === selectedJournalId && f.driver !== 'manual_file');

  return (
    <div className="p-4 sm:p-6 bg-[#f9fbfc] min-h-[calc(100vh-3rem)] space-y-4">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-bold text-slate-900 text-base">
            <Landmark size={18} className="text-[var(--oe-brand-primary)]" />
            <span>Multi-Bank Statement Import & Reconciliation</span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure any bank or mobile money journal, import CSV / Excel (.xlsx) / OFX / SWIFT MT940 / ISO 20022 CAMT.053 statements or live Bank API feeds, and reconcile directly to the General Ledger.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button onClick={() => openModel('res.bank')} className="px-2.5 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 font-medium text-slate-700 inline-flex items-center gap-1.5">
            <Landmark size={13} /> Banks
          </button>
          <button onClick={() => openModel('res.partner.bank')} className="px-2.5 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 font-medium text-slate-700 inline-flex items-center gap-1.5">
            <CreditCard size={13} /> Bank Accounts
          </button>
          <button onClick={() => openModel('account.bank.feed.config')} className="px-2.5 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 font-medium text-slate-700 inline-flex items-center gap-1.5">
            <Building2 size={13} /> Bank Feed Profiles
          </button>
          <button onClick={() => openModel('account.reconcile.model')} className="px-2.5 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 font-medium text-slate-700 inline-flex items-center gap-1.5">
            <ArrowRightLeft size={13} /> Reconciliation Rules
          </button>
        </div>
      </div>

      {/* Universal Import Box */}
      <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="space-y-1">
            <div className="font-semibold text-slate-700">Bank / Mobile Money Journal</div>
            <select value={selectedJournalId} onChange={(e) => setSelectedJournalId(Number(e.target.value))} className="oe-input border border-slate-300 rounded px-2.5 py-1.5 min-w-[240px]">
              {journals.map((j) => (
                <option key={j.id} value={j.id}>{j.name} ({j.code})</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <div className="font-semibold text-slate-700">Statement Format</div>
            <select value={format} onChange={(e) => setFormat(e.target.value as any)} className="oe-input border border-slate-300 rounded px-2.5 py-1.5">
              <option value="csv">CSV (Any Bank via Feed Profile)</option>
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="ofx">OFX / QFX</option>
              <option value="mt940">SWIFT MT940</option>
              <option value="camt053">ISO 20022 CAMT.053 XML</option>
            </select>
          </label>
          <div className="self-end flex flex-wrap items-center gap-2">
            <label className="px-3 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium cursor-pointer inline-flex items-center gap-1.5">
              <FileSpreadsheet size={13} /> Upload File
              <input type="file" accept=".csv,.xlsx,.ofx,.qfx,.mt940,.sta,.xml" className="hidden" onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)} />
            </label>
            <button
              type="button"
              onClick={() => {
                setFormat('csv');
                setRawContent(
                  `Date,Description,Reference,Debit,Credit,Balance\n${new Date().toISOString().slice(0, 10)},M-Pesa Tuition Payment OAN/2026/0001,MPE-99210,0,25000,25000\n${new Date().toISOString().slice(0, 10)},Bank Monthly Ledger Fee & Excise Duty,CHG-001,450,0,24550`,
                );
              }}
              className="px-3 py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
            >
              Load Sample CSV
            </button>
            {activeApiFeed && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await callKw('account.bank.feed.config', 'action_sync_feed', { id: activeApiFeed.id });
                    showToast(res.message || 'Bank feed synced');
                    await loadData();
                  } catch (err: any) {
                    showToast(err?.message || 'Live Bank API sync requires configured endpoint & credentials.', 'error');
                  }
                }}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5"
              >
                <RefreshCw size={13} /> Sync Live Bank API
              </button>
            )}
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImport()}
              className="px-3.5 py-1.5 rounded bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
            >
              <Upload size={13} /> {importing ? 'Importing...' : 'Import & Auto-Match'}
            </button>
          </div>
        </div>
        <textarea
          rows={4}
          value={rawContent}
          onChange={(e) => setRawContent(e.target.value)}
          placeholder="Paste bank statement CSV, OFX, SWIFT MT940, or CAMT.053 XML content here (or click Upload File for .csv / .xlsx / .ofx / .mt940 / .xml)..."
          className="w-full border border-slate-300 rounded p-2.5 font-mono text-[11.5px]"
        />
      </div>

      {/* Statement Transactions Table */}
      <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800 flex items-center justify-between">
          <span>Bank Statement Transactions ({lines.length})</span>
          <span className="text-slate-500 font-normal">Unreconciled: {lines.filter((l) => !l.is_reconciled).length}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-3 py-2">Date</th>
                <th className="text-left px-3 py-2">Narration / Reference</th>
                <th className="text-right px-3 py-2">Amount</th>
                <th className="text-left px-3 py-2">Status / Match Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No bank statement lines imported yet. Import a CSV, XLSX, OFX, MT940, or CAMT.053 statement above.</td></tr>
              ) : (
                lines.map((ln) => (
                  <tr key={ln.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 whitespace-nowrap">{ln.date}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-900">{ln.payment_ref}</div>
                      {ln.transaction_ref && <div className="text-[11px] font-mono text-slate-500">Ref: {ln.transaction_ref}</div>}
                    </td>
                    <td className={`px-3 py-2 text-right font-mono font-bold ${Number(ln.amount) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {formatMoney(ln.amount, currencyCode)}
                    </td>
                    <td className="px-3 py-2">
                      {ln.is_reconciled ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                          Reconciled {ln.matched_payment_id__label ? `(${ln.matched_payment_id__label})` : ln.matched_invoice_id__label ? `(${ln.matched_invoice_id__label})` : ln.matched_account_id__label ? `(${ln.matched_account_id__label})` : ''}
                        </span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {pendingPayments.length > 0 && (
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value) void handleManualReconcile(ln.id, { payment_id: Number(e.target.value) });
                              }}
                              className="border border-slate-300 rounded px-2 py-1 text-[11px]"
                            >
                              <option value="">Clear Pending Payment...</option>
                              {pendingPayments.map((pay) => (
                                <option key={pay.id} value={pay.id}>{pay.name} ({formatMoney(pay.amount, currencyCode)})</option>
                              ))}
                            </select>
                          )}
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) void handleManualReconcile(ln.id, { invoice_id: Number(e.target.value) });
                            }}
                            className="border border-slate-300 rounded px-2 py-1 text-[11px]"
                          >
                            <option value="">Match Invoice / Bill...</option>
                            {openInvoices.map((inv) => (
                              <option key={inv.id} value={inv.id}>{inv.name} ({formatMoney(inv.amount_residual, currencyCode)})</option>
                            ))}
                          </select>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) void handleManualReconcile(ln.id, { account_id: Number(e.target.value) });
                            }}
                            className="border border-slate-300 rounded px-2 py-1 text-[11px]"
                          >
                            <option value="">Book to GL Account...</option>
                            {accounts.map((a) => (
                              <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                            ))}
                          </select>
                          {Number(ln.amount) > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleManualReconcile(ln.id, { park_unallocated: true })}
                              className="px-2 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium"
                            >
                              Park Unallocated (209900)
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const AccountingSyncHubView: React.FC = () => {
  const { currencyCode, showToast, openModel } = useErp();
  const [connectors, setConnectors] = useState<Rec[]>([]);
  const [providers, setProviders] = useState<Rec[]>([]);
  const [logs, setLogs] = useState<Rec[]>([]);

  const loadAll = useCallback(async () => {
    const [cRes, pRes, lRes] = await Promise.all([
      callKw('account.external.connector', 'search_read', { limit: 50 }),
      callKw('payment.provider', 'search_read', { limit: 50 }),
      callKw('account.sync.log', 'search_read', { limit: 30 }),
    ]);
    setConnectors(cRes.records ?? []);
    setProviders(pRes.records ?? []);
    setLogs(lRes.records ?? []);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runAction = async (model: string, method: string, id: number) => {
    try {
      const res = await callKw(model, method, { id });
      showToast(res.message || 'Done');
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Action failed', 'error');
    }
  };

  return (
    <div className="p-4 sm:p-6 bg-[#f9fbfc] min-h-[calc(100vh-3rem)] space-y-4">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-bold text-slate-900 text-base">
            <Link2 size={18} className="text-[var(--oe-brand-primary)]" />
            <span>Hybrid External Accounting Sync & Payment Gateways</span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Run standalone double-entry accounting OR push mapped GL summaries / documents to QuickBooks Online, Xero, Sage, Tally Prime, Zoho Books, or External Odoo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button onClick={() => openModel('account.external.connector')} className="px-3 py-1.5 rounded bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5">
            <Plus size={13} /> Manage Connectors
          </button>
          <button onClick={() => openModel('account.external.mapping')} className="px-3 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5">
            <ArrowRightLeft size={13} /> COA Mappings
          </button>
          <button onClick={() => openModel('payment.provider')} className="px-3 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5">
            <CreditCard size={13} /> Payment Gateways
          </button>
          <button onClick={() => openModel('account.einvoice.config')} className="px-3 py-1.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5">
            <FileText size={13} /> E-Invoicing
          </button>
        </div>
      </div>

      {/* External Accounting Platform Connectors */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {connectors.map((c) => (
          <div key={c.id} className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="font-bold text-sm text-slate-900">{c.name}</h4>
                <div className="text-slate-500 mt-0.5">Platform: <strong className="uppercase">{c.platform}</strong> · Mode: <strong>{c.sync_mode}</strong> · Env: <strong>{c.environment || 'simulate'}</strong></div>
              </div>
              <span className={`px-2 py-0.5 rounded font-semibold ${c.sync_mode === 'disabled' ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                {c.sync_mode === 'disabled' ? 'Standalone' : 'Hybrid Active'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500">Last Sync: {c.last_sync_at || 'Never'} {c.last_sync_status ? `— ${c.last_sync_status}` : ''}</div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button onClick={() => void runAction('account.external.connector', 'action_auto_map_accounts', c.id)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700">
                Auto-Map COA
              </button>
              <button onClick={() => void runAction('account.external.connector', 'action_pull_accounts', c.id)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700">
                Pull COA
              </button>
              <button onClick={() => void runAction('account.external.connector', 'action_test_connection', c.id)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700">
                Test
              </button>
              <button onClick={() => void runAction('account.external.connector', 'action_sync_now', c.id)} className="px-2.5 py-1.5 rounded bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1">
                <RefreshCw size={12} /> Sync Now
              </button>
              <a href={`/api/v1/accounting/external-sync/${c.id}/export`} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700 inline-flex items-center gap-1">
                <Download size={12} /> Export Payload
              </a>
              <a href={`/api/v1/accounting/external-sync/${c.id}/export?format=iif`} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700 inline-flex items-center gap-1">
                <Download size={12} /> .IIF Pack
              </a>
            </div>
          </div>
        ))}
      </div>

      {/* Configured Per-Campus Payment Gateways */}
      <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-3 text-xs">
        <div className="font-bold text-slate-800 flex items-center justify-between">
          <span>Configured Multi-Gateway Payment Providers ({providers.length})</span>
          <button onClick={() => openModel('payment.provider')} className="text-[var(--oe-brand-primary)] hover:underline font-medium">Configure All →</button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {providers.map((p) => (
            <div key={p.id} className="border border-slate-200 rounded p-3 space-y-1.5 bg-slate-50/50">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">{p.name}</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${p.state === 'enabled' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}`}>{p.state}</span>
              </div>
              <div className="text-[11px] text-slate-600">Driver: <span className="font-mono">{p.driver}</span> · Env: {p.environment}</div>
              {p.shortcode_or_account && <div className="text-[11px] text-slate-500">Account/Paybill: <span className="font-mono">{p.shortcode_or_account}</span></div>}
              <div className="text-[10.5px] font-mono text-slate-500 truncate">Webhook: {p.callback_url || `/api/v1/payments/webhook/${p.driver}/${p.id}`}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Sync Audit Logs */}
      <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">External Sync Audit Trail ({logs.length})</div>
        <table className="w-full">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr><th className="text-left px-3 py-2">Date</th><th className="text-left px-3 py-2">Connector</th><th className="text-left px-3 py-2">External Ref</th><th className="text-right px-3 py-2">Items</th><th className="text-right px-3 py-2">Total</th><th className="text-left px-3 py-2">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-5 text-center text-slate-500">No external sync batches executed yet. Click "Sync Now" on any connector above.</td></tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2">{l.sync_date}</td>
                  <td className="px-3 py-2 font-medium">{l.connector_id__label || `#${l.connector_id}`}</td>
                  <td className="px-3 py-2 font-mono">{l.external_ref}</td>
                  <td className="px-3 py-2 text-right font-mono">{l.records_count}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold">{formatMoney(l.total_amount, currencyCode)}</td>
                  <td className="px-3 py-2 flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded border font-semibold uppercase text-[10px] ${l.state === 'failed' || l.state === 'conflict' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                      {l.state}
                    </span>
                    {(l.state === 'failed' || l.state === 'conflict') && (
                      <button
                        type="button"
                        onClick={() => void runAction('account.sync.log', 'action_retry', l.id)}
                        className="px-2 py-0.5 rounded bg-[var(--oe-brand-primary)] text-white text-[10px] font-semibold"
                      >
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
