import React, { useEffect, useState } from 'react';
import {
  Smartphone, CheckCircle2, MapPin, Mail, Edit3, Bell, Search,
  GraduationCap, FileEdit, FileText, ShoppingCart, Phone, LogOut, Users,
} from 'lucide-react';
import { useErp } from '../../context/ErpContext';
import { apiFetch } from '../../lib/api';
import { DynamicIcon } from '../Icon';
import { UniversalModuleWorkspace } from '../views/UniversalModuleWorkspace';
import { PortalHeaderBar } from './PortalHeaderBar';
import { InAppDocumentViewer, type ViewerDocument } from './InAppDocumentViewer';
import {
  ConsentFormsPortalView,
  MeetingsPortalView,
  TransportHealthPortalView,
} from './ParentPortalViews';
import {
  AcademicsPortalView,
  AssignmentsPortalView,
  AttendancePortalView,
  CalendarDocsPortalView,
  FeesPortalView,
  LibraryPortalView,
  ProfilePortalView,
  RequestsPortalView,
  SubjectsPortalView,
  TimetablePortalView,
} from './PortalViews';

export const StudentParentPortal: React.FC = () => {
  const {
    user, companies, route, navigate, openModel, logout, showToast, currencyCode,
    activeChildId, setActiveChildId, setParentChildren,
  } = useErp();
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [mpesaModal, setMpesaModal] = useState<any>(null);
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [providers, setProviders] = useState<any[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<number | undefined>(undefined);
  const [paying, setPaying] = useState(false);
  const [editProfileModal, setEditProfileModal] = useState(false);
  const [profileForm, setProfileForm] = useState({ phone: '', email: '', street: '', city: '' });
  const [savingProfile, setSavingProfile] = useState(false);
  const [selectedCalDay, setSelectedCalDay] = useState<number | null>(null);
  const [viewerDoc, setViewerDoc] = useState<ViewerDocument | null>(null);

  const load = () => {
    apiFetch('/api/v1/portal/my').then((d: any) => {
      setData(d);
      if (user?.role === 'parent' && Array.isArray(d?.children)) {
        setParentChildren(d.children);
      }
      const preferredPhone = user?.role === 'parent' ? (d?.parent?.phone || d?.student?.phone) : d?.student?.phone;
      if (preferredPhone) setMpesaPhone((prev) => prev || preferredPhone);
    });
    apiFetch<{ providers: any[] }>('/api/v1/payments/providers')
      .then((res) => {
        const list = res.providers ?? [];
        setProviders(list);
        if (list.length > 0) setSelectedProviderId((prev) => prev ?? list[0].id);
      })
      .catch(() => {});
  };
  useEffect(() => { load(); }, [user?.id, activeChildId]);
  useEffect(() => {
    setEditProfileModal(false);
    setMpesaModal(null);
    setViewerDoc(null);
  }, [route.area, route.model]);

  const openPayModal = (inv: any) => {
    setMpesaModal(inv);
    setPayAmount(String(Number(inv.amount_residual ?? inv.amount_total ?? 0)));
  };

  const openEditProfile = () => {
    const isParentRole = user?.role === 'parent';
    const src = isParentRole && data?.parent ? data.parent : data?.student;
    setProfileForm({
      phone: src?.phone || src?.mobile || '',
      email: src?.email || user?.login || '',
      street: src?.street || data?.student?.street || '',
      city: src?.city || data?.student?.city || '',
    });
    setEditProfileModal(true);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/api/v1/portal/profile', {
        method: 'POST',
        body: JSON.stringify({ ...profileForm, target: user?.role === 'parent' ? 'parent' : 'student' }),
      });
      showToast(user?.role === 'parent' ? 'Guardian contact information updated!' : 'Contact profile updated!');
      setEditProfileModal(false);
      load();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const payMpesa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mpesaModal) return;
    const maxDue = Number(mpesaModal.amount_residual ?? mpesaModal.amount_total ?? 0);
    const parsedAmt = Number(payAmount || maxDue);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0 || parsedAmt > maxDue) {
      showToast(`Please enter an amount between 1 and ${currencyCode} ${maxDue.toLocaleString()}.`, 'error');
      return;
    }
    setPaying(true);
    try {
      const targetSid = mpesaModal.student_id || data?.student?.id;
      const res = await apiFetch<any>('/api/v1/payments/initiate', {
        method: 'POST',
        body: JSON.stringify({
          provider_id: selectedProviderId,
          phone: mpesaPhone,
          amount: parsedAmt,
          move_id: mpesaModal.id,
          student_id: targetSid,
        }),
      });
      showToast(res.message || `Payment settled (${res.transaction?.mpesa_receipt || 'OK'})`);
      setMpesaModal(null);
      load();
    } catch (err: any) {
      showToast(err?.message || 'Payment failed', 'error');
    } finally {
      setPaying(false);
    }
  };

  const modalsJsx = (
    <>
      {mpesaModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={payMpesa} className="bg-white rounded-[4px] border border-[#dee2e6] max-w-md w-full p-5 space-y-3.5 text-xs shadow-2xl">
            <div className="font-bold text-base text-slate-900">Pay School Fees Online</div>
            {(() => {
              const targetChild = (data?.children ?? []).find((c: any) => Number(c.id) === Number(mpesaModal.student_id)) ?? data?.student;
              const maxDue = Number(mpesaModal.amount_residual ?? mpesaModal.amount_total ?? 0);
              return (
                <div className="p-2.5 rounded-[4px] bg-slate-50 border border-slate-200 space-y-1">
                  <div className="font-semibold text-slate-900">{mpesaModal.line_description || mpesaModal.name}</div>
                  <div className="text-slate-600 flex flex-wrap justify-between gap-2">
                    <span>Learner: <strong>{targetChild?.display_name || 'Student'}</strong> ({targetChild?.gr_no || '—'})</span>
                    <span>Balance: <strong className="font-mono text-slate-900">{currencyCode} {maxDue.toLocaleString()}</strong></span>
                  </div>
                </div>
              );
            })()}
            {providers.length > 0 && (
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Payment Method / Gateway</span>
                <select
                  value={selectedProviderId ?? ''}
                  onChange={(e) => setSelectedProviderId(Number(e.target.value))}
                  className="w-full p-2 border border-slate-300 rounded-[4px]"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
            )}
            {(() => {
              const selProv = providers.find((p) => p.id === selectedProviderId);
              const isBankTransfer = selProv?.driver === 'bank_transfer' || selProv?.driver === 'kcb_buni';
              const targetChild = (data?.children ?? []).find((c: any) => Number(c.id) === Number(mpesaModal.student_id)) ?? data?.student;
              const maxDue = Number(mpesaModal.amount_residual ?? mpesaModal.amount_total ?? 0);
              return (
                <>
                  <div className="p-2.5 rounded-[4px] bg-sky-50 border border-sky-200 text-[11px] text-slate-700">
                    {isBankTransfer ? (
                      <>Transfer to Account <strong>{selProv?.shortcode_or_account || '110022334455'}</strong> using Reference <strong>{targetChild?.gr_no || mpesaModal.name}</strong>, then enter your slip/EFT reference below.</>
                    ) : (
                      <>M-Pesa Paybill <strong>{selProv?.shortcode_or_account || '522522'}</strong> · Account Ref: <strong>{targetChild?.gr_no || mpesaModal.name}</strong>. Instant STK Push will prompt your phone.</>
                    )}
                  </div>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Amount to Pay ({currencyCode}) — Full or Partial Installment *</span>
                    <input
                      type="number"
                      min={1}
                      max={maxDue}
                      step="1"
                      required
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="w-full p-2 border border-slate-300 rounded-[4px] font-mono font-semibold"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">
                      {isBankTransfer ? 'Bank Slip / EFT Reference Number *' : 'M-Pesa Phone Number *'}
                    </span>
                    <input
                      value={mpesaPhone}
                      onChange={(e) => setMpesaPhone(e.target.value)}
                      placeholder={isBankTransfer ? 'e.g. EFT-2026-99412' : '+2547...'}
                      required
                      className="w-full p-2 border border-slate-300 rounded-[4px] font-mono"
                    />
                  </label>
                </>
              );
            })()}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setMpesaModal(null)} className="px-3 py-1.5 rounded-[4px] border border-slate-300">Cancel</button>
              <button disabled={paying} type="submit" className="px-4 py-1.5 rounded-[4px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">
                {paying ? 'Processing...' : `Confirm Payment (${currencyCode} ${Number(payAmount || 0).toLocaleString()})`}
              </button>
            </div>
          </form>
        </div>
      )}

      {editProfileModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={saveProfile} className="bg-white rounded-xl max-w-md w-full p-5 space-y-3 text-xs shadow-2xl">
            <div className="font-bold text-base text-slate-900">Edit Contact Information</div>
            <p className="text-slate-500">
              {user?.role === 'parent'
                ? 'Update guardian/student phone, email, and home address.'
                : 'Update your phone number, email address, or home address.'}
            </p>
            <div className="space-y-2">
              <label className="block">
                <span className="font-semibold text-slate-700">Phone</span>
                <input value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} placeholder="+2547..." className="mt-1 w-full p-2 border border-slate-300 rounded" />
              </label>
              <label className="block">
                <span className="font-semibold text-slate-700">Email</span>
                <input type="email" value={profileForm.email} onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })} className="mt-1 w-full p-2 border border-slate-300 rounded" />
              </label>
              <label className="block">
                <span className="font-semibold text-slate-700">Street / Estate</span>
                <input value={profileForm.street} onChange={(e) => setProfileForm({ ...profileForm, street: e.target.value })} className="mt-1 w-full p-2 border border-slate-300 rounded" />
              </label>
              <label className="block">
                <span className="font-semibold text-slate-700">City / Town</span>
                <input value={profileForm.city} onChange={(e) => setProfileForm({ ...profileForm, city: e.target.value })} className="mt-1 w-full p-2 border border-slate-300 rounded" />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditProfileModal(false)} className="px-3 py-1.5 rounded border border-slate-300">Cancel</button>
              <button disabled={savingProfile} type="submit" className="px-4 py-1.5 rounded bg-[var(--oe-brand-primary)] text-white font-semibold">
                {savingProfile ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
      <InAppDocumentViewer doc={viewerDoc} onClose={() => setViewerDoc(null)} />
    </>
  );

  if (route.area === 'module' && route.model) {
    const viewProps = {
      student: data?.student ?? null,
      portalData: data ?? {},
      onRefreshPortal: load,
      onEditContact: openEditProfile,
      onPayInvoice: (inv: any) => openPayModal(inv),
      onOpenDocument: (doc: ViewerDocument) => setViewerDoc(doc),
    };
    const m = route.model;
    let dedicatedView: React.ReactNode = null;
    if (m === 'op.student' || m === 'res.partner') dedicatedView = <ProfilePortalView {...viewProps} />;
    else if (m === 'op.session') dedicatedView = <TimetablePortalView {...viewProps} />;
    else if (m === 'op.assignment.sub.line') dedicatedView = <AssignmentsPortalView {...viewProps} />;
    else if (m === 'op.attendance.line') dedicatedView = <AttendancePortalView {...viewProps} />;
    else if (m === 'account.move') dedicatedView = <FeesPortalView {...viewProps} initialTab="invoices" />;
    else if (m === 'payment.transaction') dedicatedView = <FeesPortalView {...viewProps} initialTab="payments" />;
    else if (m === 'e.sign.request') dedicatedView = <ConsentFormsPortalView {...viewProps} />;
    else if (m === 'calendar.event') dedicatedView = <MeetingsPortalView {...viewProps} />;
    else if (m === 'op.transportation.agreement') dedicatedView = <TransportHealthPortalView {...viewProps} initialTab="transport" />;
    else if (m === 'op.health') dedicatedView = <TransportHealthPortalView {...viewProps} initialTab="health" />;
    else if (m === 'gradebook.gradebook') dedicatedView = <AcademicsPortalView {...viewProps} initialTab="grades" />;
    else if (m === 'op.exam') dedicatedView = <AcademicsPortalView {...viewProps} initialTab="exams" />;
    else if (m === 'op.quiz.result') dedicatedView = <AcademicsPortalView {...viewProps} initialTab="quizzes" />;
    else if (m === 'op.achievement') dedicatedView = <AcademicsPortalView {...viewProps} initialTab="certificates" />;
    else if (m === 'op.subject.registration') dedicatedView = <SubjectsPortalView {...viewProps} />;
    else if (m === 'op.media.movement') dedicatedView = <LibraryPortalView {...viewProps} initialTab="borrowed" />;
    else if (m === 'op.digital.library.material') dedicatedView = <LibraryPortalView {...viewProps} initialTab="digital" />;
    else if (m === 'op.academic.term') dedicatedView = <CalendarDocsPortalView {...viewProps} initialTab="calendar" />;
    else if (m === 'dms.file') dedicatedView = <CalendarDocsPortalView {...viewProps} initialTab="docs" />;
    else if (m === 'op.notice') dedicatedView = <CalendarDocsPortalView {...viewProps} initialTab="notices" />;
    else if (m === 'student.leave.request') dedicatedView = <RequestsPortalView {...viewProps} initialTab="leave" />;
    else if (m === 'grievance') dedicatedView = <RequestsPortalView {...viewProps} initialTab="grievance" />;
    else if (m === 'op.student.course.change.req') dedicatedView = <RequestsPortalView {...viewProps} initialTab="course_change" />;

    return (
      <div className="min-h-screen bg-[var(--oe-bg-workspace)]">
        <PortalHeaderBar />
        {dedicatedView ?? <UniversalModuleWorkspace />}
        {modalsJsx}
      </div>
    );
  }

  if (!data) return <div className="p-8 text-xs text-slate-500">Loading /my Portal...</div>;

  const hq = companies[0];
  const {
    kpis, overview, attendanceBreakdown, attendanceTrend, calendarEventDays, calendarEvents,
    currentTerm, invoices, student, parent: parentProfile, children: familyChildren = [], familySummary, allChildrenMode,
  } = data;
  const openInv = (invoices || []).find((i: any) => i.payment_state !== 'paid');
  const rawNameParts = String(user?.name || 'Student').trim().split(/\s+/);
  const honorifics = new Set(['mr.', 'mrs.', 'ms.', 'miss', 'dr.', 'prof.', 'mr', 'mrs', 'ms', 'dr']);
  const greetingName =
    rawNameParts.length > 1 && honorifics.has(rawNameParts[0].toLowerCase())
      ? rawNameParts[1]
      : rawNameParts[0];
  const childFirstName = String(student?.first_name || student?.display_name || 'Child').split(' ')[0];
  const totalAtt = attendanceBreakdown.present + attendanceBreakdown.absent + attendanceBreakdown.leave + attendanceBreakdown.late;
  const attPct = overview?.attendancePct ?? (totalAtt > 0 ? Math.round(((attendanceBreakdown.present + attendanceBreakdown.late) / totalAtt) * 100) : 100);

  // Live SVG Donut stroke calculation
  const r = 34;
  const circ = 2 * Math.PI * r;
  const presLen = totalAtt > 0 ? ((attendanceBreakdown.present + attendanceBreakdown.late) / totalAtt) * circ : circ;

  // Honest Attendance Trend: only plot months that have real logged roll-call entries
  const trendRaw: { month: string; pct: number | null; count?: number; hasData?: boolean }[] = Array.isArray(attendanceTrend)
    ? attendanceTrend
    : [];
  const recordedMonths = trendRaw.filter((m) => m.hasData !== false && m.pct !== null && m.pct !== undefined);
  const hasMultiMonthTrend = recordedMonths.length >= 2;
  const trendPoints = hasMultiMonthTrend
    ? recordedMonths
        .map((m, idx) => {
          const x = 36 + Math.round((idx / (recordedMonths.length - 1)) * 304);
          const y = Math.round(90 - (Math.max(0, Math.min(100, Number(m.pct || 0))) / 100) * 74);
          return `${x},${y}`;
        })
        .join(' ')
    : '';
  const trendDelta = hasMultiMonthTrend
    ? Number(recordedMonths[recordedMonths.length - 1].pct) - Number(recordedMonths[recordedMonths.length - 2].pct)
    : 0;

  // Dynamic current month calendar (zero hardcoded November 2026 / day 18)
  const calNow = new Date();
  const calMonthLabel = calNow.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const daysInMonth = new Date(calNow.getFullYear(), calNow.getMonth() + 1, 0).getDate();
  const firstWeekday = new Date(calNow.getFullYear(), calNow.getMonth(), 1).getDay();
  const todayDay = calNow.getDate();
  const eventDaySet = new Set<number>(Array.isArray(calendarEventDays) ? calendarEventDays.map(Number) : []);
  const calEventsList: { day: number; label: string; type: string }[] = Array.isArray(calendarEvents) ? calendarEvents : [];
  const selectedDayEvents = selectedCalDay ? calEventsList.filter((e) => Number(e.day) === selectedCalDay) : [];

  const isParent = user?.role === 'parent';

  return (
    <div className="min-h-screen bg-[#fcfcfd] flex flex-col">
      {/* Clean Portal Header — simple Learning Hub bar for Students, full Parent Portal header for Parents */}
      <header className="bg-white border-b border-slate-200 px-6 h-[56px] flex items-center justify-between text-[13px]">
        <div className="flex items-center gap-2 font-semibold text-slate-800">
          <span className="w-7 h-7 rounded bg-[var(--oe-brand-primary)] text-white flex items-center justify-center text-xs font-bold">
            {(hq?.code || 'OE').slice(0, 2)}
          </span>
          <span className="hidden sm:inline">{isParent ? (hq?.name || 'Parent Portal') : 'Student Learning Portal'}</span>
        </div>

        <div className="flex items-center gap-3 text-slate-600">
          {isParent && (
            <>
              <button onClick={() => navigate({ area: 'public', publicPath: '/shop/cart' })} className="p-1.5 rounded-full bg-slate-100 hover:bg-slate-200" title="School Shop Cart">
                <ShoppingCart size={14} />
              </button>
              <span className="hidden md:flex items-center gap-1 text-xs"><Phone size={12} /> {hq?.phone || '+254 725 529 622'}</span>
            </>
          )}
          <button
            type="button"
            onClick={() => openModel('op.student')}
            className="font-medium text-slate-800 hover:text-[var(--oe-brand-primary)] text-xs px-2 py-1 rounded hover:bg-slate-100"
            title="Open My Profile"
          >
            {user?.name}
          </button>
          <button onClick={logout} className="px-3 py-1.5 rounded text-xs font-semibold text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] flex items-center gap-1">
            <LogOut size={12} /> Log out
          </button>
        </div>
      </header>

      {/* Main 2-Column Portal Layout matching step_670_shot_2_b3b_role_student_landing */}
      <main className="max-w-[1220px] w-full mx-auto px-4 md:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT SIDEBAR: Guardian or Student Profile Card + Overview Bars + Quick Shortcuts + Mini Calendar */}
        <aside className="lg:col-span-3 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
            <div className="h-16" style={{ backgroundColor: 'var(--oe-brand-primary)' }} />
            <div className="px-4 pb-4 -mt-9 text-center">
              <div className="w-[72px] h-[72px] rounded-full mx-auto bg-white p-1 shadow">
                <div className="w-full h-full rounded-full bg-[var(--oe-brand-primary)] text-white font-bold text-xl flex items-center justify-center">
                  {String(greetingName || 'S').slice(0, 1).toUpperCase()}
                </div>
              </div>
              <h2 className="mt-2 font-bold text-[15px] text-slate-900">{user?.name}</h2>
              {isParent ? (
                <>
                  <div className="flex flex-wrap justify-center gap-1 mt-2">
                    <span className="px-2 py-0.5 rounded-full bg-sky-50 text-[var(--oe-brand-primary)] text-[10.5px] font-semibold">
                      Parent / Guardian
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10.5px] font-medium text-slate-700">
                      {familyChildren.length} {familyChildren.length === 1 ? 'Child Linked' : 'Children Linked'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10.5px] font-medium text-slate-700">{currentTerm || 'Active Term'}</span>
                  </div>
                  <div className="mt-3 pt-3 border-t border-slate-100 text-left text-[11.5px] text-slate-500 space-y-1">
                    <div className="flex items-start gap-1.5"><MapPin size={12} className="shrink-0 mt-0.5" /><span>{parentProfile?.street || student?.street || 'Parklands'}, {parentProfile?.city || student?.city || 'Nairobi'}</span></div>
                    <div className="flex items-center gap-1.5 truncate"><Mail size={12} className="shrink-0" /><span className="truncate">{parentProfile?.email || user?.login}</span></div>
                    {(parentProfile?.phone || parentProfile?.mobile) && (
                      <div className="flex items-center gap-1.5"><Phone size={12} className="shrink-0" /><span>{parentProfile.phone || parentProfile.mobile}</span></div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap justify-center gap-1 mt-2">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10.5px] font-medium text-slate-700">{currentTerm || 'Active Term'}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10.5px] font-medium text-slate-700">{student?.batch_id__label || 'Stream'}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10.5px] font-medium text-slate-700">{student?.course_id__label || 'Course'}</span>
                  </div>
                  <div className="mt-3 pt-3 border-t border-slate-100 text-left text-[11.5px] text-slate-500 space-y-1">
                    <div className="flex items-start gap-1.5"><MapPin size={12} className="shrink-0 mt-0.5" /><span>{student?.street || 'Parklands'}, {student?.city || 'Nairobi'}</span></div>
                    <div className="flex items-center gap-1.5 truncate"><Mail size={12} className="shrink-0" /><span className="truncate">{student?.email || user?.login}</span></div>
                  </div>
                </>
              )}
              <button
                onClick={openEditProfile}
                className="mt-3 w-full py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center justify-center gap-1.5"
              >
                <Edit3 size={12} /> {isParent ? 'Edit Guardian Contact' : 'Edit information'}
              </button>
            </div>
          </div>

          {/* LIVE OVERVIEW Progress Card (100% database-driven, zero hardcoded metrics) */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-3 text-xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {isParent ? (allChildrenMode ? 'Family Overview' : `${childFirstName}’s Overview`) : 'Overview'}
            </div>
            {[
              ['Attendance', `${attPct}%`, attPct, '#16a34a'],
              ['Term progress', `${overview?.termProgressPct ?? 0}%`, overview?.termProgressPct ?? 0, '#475569'],
              ['Subjects enrolled', `${overview?.subjectsEnrolled ?? 0}`, (overview?.subjectsEnrolled ?? 0) > 0 ? 100 : 0, 'var(--oe-brand-primary)'],
              [
                'Assignments',
                `${overview?.assignmentsSubmitted ?? 0} / ${overview?.assignmentsTotal ?? 0}`,
                (overview?.assignmentsTotal ?? 0) > 0
                  ? Math.round(((overview?.assignmentsSubmitted ?? 0) / (overview?.assignmentsTotal ?? 1)) * 100)
                  : 100,
                (overview?.assignmentsSubmitted ?? 0) >= (overview?.assignmentsTotal ?? 0) ? '#16a34a' : '#d97706',
              ],
            ].map(([lbl, val, pct, col]) => (
              <div key={String(lbl)} className="space-y-1">
                <div className="flex justify-between text-[11.5px]">
                  <span className="text-slate-600">{lbl}</span>
                  <span className="font-bold text-slate-800">{val}</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: String(col) }} />
                </div>
              </div>
            ))}
          </div>

          {/* Quick Actions Grid — Role-specific shortcuts */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
            <div className="text-xs font-bold text-slate-800 mb-3">Quick Shortcuts</div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              {(isParent
                ? [
                    ['Pay Fees', 'account.move', 'CreditCard', null],
                    ['Consent Forms', 'e.sign.request', 'Lock', null],
                    ['Meetings', 'calendar.event', 'Video', null],
                    ['Bus & Health', 'op.transportation.agreement', 'Bus', null],
                    ['Report Cards', 'gradebook.gradebook', 'Award', null],
                    ['Attendance', 'op.attendance.line', 'UserCheck', null],
                  ]
                : [
                    ['My Lessons', null, 'GraduationCap', '/courses'],
                    ['My Homework', 'op.assignment.sub.line', 'ClipboardList', null],
                    ['My Schedule', 'op.session', 'CalendarClock', null],
                    ['My Quizzes', null, 'CheckCircle2', '/online-exams'],
                    ['My Grades', 'gradebook.gradebook', 'Award', null],
                    ['Library Books', 'op.media.movement', 'Library', null],
                  ]
              ).map(([lbl, mod, ic, pubPath]) => (
                <button
                  key={String(lbl)}
                  onClick={() => (pubPath ? navigate({ area: 'public', publicPath: String(pubPath) }) : openModel(String(mod)))}
                  className="p-2.5 rounded-lg border border-slate-100 hover:border-[var(--oe-brand-primary)]/40 hover:bg-slate-50 flex flex-col items-center gap-1.5 text-center"
                >
                  <span className="w-7 h-7 rounded bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)] flex items-center justify-center">
                    <DynamicIcon name={String(ic)} size={14} />
                  </span>
                  <span className="font-medium text-slate-700 leading-tight">{lbl}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Dynamic Interactive Current-Month Mini Calendar */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs text-[11px] space-y-2">
            <div className="font-bold text-slate-800">{calMonthLabel}</div>
            <div className="grid grid-cols-7 gap-1 text-center text-slate-400 font-semibold">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <div key={d}>{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-slate-700">
              {Array.from({ length: firstWeekday }, (_, i) => <div key={`pad-${i}`} />)}
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                const hasEv = eventDaySet.has(day);
                const isSelected = selectedCalDay === day;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setSelectedCalDay(isSelected ? null : day)}
                    className={`py-1 rounded relative transition-colors ${
                      day === todayDay
                        ? 'bg-[var(--oe-brand-primary)] text-white font-bold'
                        : isSelected
                        ? 'bg-sky-100 text-[var(--oe-brand-primary)] font-bold'
                        : 'hover:bg-slate-100'
                    }`}
                  >
                    {day}
                    {hasEv && (
                      <span className={`block w-1 h-1 rounded-full mx-auto mt-0.5 ${day === todayDay ? 'bg-white' : 'bg-[var(--oe-brand-accent)]'}`} />
                    )}
                  </button>
                );
              })}
            </div>
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-xs bg-[var(--oe-brand-primary)] inline-block" /> Today</span>
              <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-[var(--oe-brand-accent)] inline-block" /> Exam / Class</span>
            </div>
            {selectedCalDay !== null && (
              <div className="p-2 rounded bg-slate-50 border border-slate-200 text-[10.5px] text-slate-700 space-y-1">
                <div className="font-semibold text-slate-800">{calMonthLabel.split(' ')[0]} {selectedCalDay}:</div>
                {selectedDayEvents.length === 0 ? (
                  <div className="text-slate-500">No special school events on this day.</div>
                ) : (
                  selectedDayEvents.map((ev, i) => (
                    <div key={i} className="truncate">• {ev.label}</div>
                  ))
                )}
              </div>
            )}
          </div>
        </aside>

        {/* RIGHT MAIN WORKSPACE */}
        <section className="lg:col-span-9 space-y-5">
          {/* Welcome Header + Search + Notification Bell */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-bold text-slate-900">Welcome {greetingName}</h1>
              <p className="text-xs text-slate-500">
                {isParent
                  ? allChildrenMode
                    ? `Family Overview across all ${familyChildren.length} linked children — consolidated balances, consents, and school updates.`
                    : `Viewing ${student?.display_name || 'your child'} (${student?.gr_no || '—'} · ${student?.course_id__label || ''} · ${student?.company_id__label || ''}).`
                  : 'Everything for your studies in one place. Quick access to all your records and services.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search anything..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-52 focus:outline-none focus:border-[var(--oe-brand-primary)]"
                />
              </div>
              <button onClick={() => openModel('op.notice')} className="relative p-2 rounded-lg bg-white border border-slate-200 text-slate-600" title="School Notices">
                <Bell size={15} />
                <span className="absolute -top-1 -right-1 bg-[var(--oe-brand-accent)] text-white text-[10px] font-bold px-1 rounded-full">
                  {kpis.notifications}
                </span>
              </button>
            </div>
          </div>

          {/* Persistent Multi-Child Family Switcher (Parent with 1+ children — distinguishes twins & cross-campus siblings) */}
          {isParent && familyChildren.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Users size={14} className="text-[var(--oe-brand-primary)]" />
                  <span>{familyChildren.length > 1 ? `My Children (${familyChildren.length}) — Switch Child or View All` : 'My Child'}</span>
                </div>
                {familyChildren.length > 1 && familySummary && (
                  <div className="text-[11px] text-slate-600">
                    Total Family Balance:{' '}
                    <strong className={`font-mono ${familySummary.totalDue > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {currencyCode} {Number(familySummary.totalDue || 0).toLocaleString()}
                    </strong>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {familyChildren.length > 1 && (() => {
                  const isAllSelected = activeChildId === 'all' || allChildrenMode;
                  return (
                    <button
                      type="button"
                      onClick={() => setActiveChildId('all')}
                      className={`px-3 py-2 rounded-lg border text-left transition-all ${
                        isAllSelected
                          ? 'bg-[var(--oe-brand-primary)] text-white border-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary)] focus:bg-[var(--oe-brand-primary)] focus:text-white'
                          : 'bg-slate-50 text-slate-800 border-slate-200 hover:border-[var(--oe-brand-primary)]/50'
                      }`}
                    >
                      <div className="font-bold text-[12px]">All Children ({familyChildren.length})</div>
                      <div className={`text-[10.5px] ${isAllSelected ? 'text-white/85' : 'text-slate-500'}`}>
                        Family Fees &amp; Summary
                      </div>
                    </button>
                  );
                })()}
                {familyChildren.map((ch: any) => {
                  const isAllSelected = activeChildId === 'all' || allChildrenMode;
                  const isSel = !isAllSelected && Number(activeChildId ?? student?.id) === Number(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setActiveChildId(Number(ch.id))}
                      className={`px-3 py-2 rounded-lg border text-left transition-all flex items-center gap-2.5 ${
                        isSel
                          ? 'bg-[var(--oe-brand-primary)] text-white border-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary)] focus:bg-[var(--oe-brand-primary)] focus:text-white'
                          : 'bg-white text-slate-800 border-slate-200 hover:border-[var(--oe-brand-primary)]/50'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-full font-bold text-[11px] flex items-center justify-center shrink-0 ${
                          isSel ? 'bg-white text-[var(--oe-brand-primary)]' : 'bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)]'
                        }`}
                      >
                        {String(ch.first_name || ch.display_name || 'C').slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-[12px] flex items-center gap-1.5">
                          <span>{ch.display_name}</span>
                          {ch.isTwin && (
                            <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-semibold ${isSel ? 'bg-white/20 text-white' : 'bg-sky-50 text-[var(--oe-brand-primary)] border border-sky-200'}`}>
                              Twin
                            </span>
                          )}
                        </div>
                        <div className={`text-[10.5px] ${isSel ? 'text-white/85' : 'text-slate-500'}`}>
                          {ch.gr_no} · {ch.course_id__label} · {ch.company_id__label?.replace(/Oshwal Academy Nairobi — /i, '')}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {allChildrenMode && familyChildren.length > 1 && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
                  {familyChildren.map((ch: any) => (
                    <div key={`sum-${ch.id}`} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-bold text-slate-900">{ch.display_name}</div>
                        <span className="font-mono text-[10px] text-slate-500">{ch.gr_no}</span>
                      </div>
                      <div className="text-[11px] text-slate-600">{ch.course_id__label} · {ch.batch_id__label}</div>
                      <div className="flex items-center justify-between text-[11px] pt-1">
                        <span className="text-emerald-700 font-semibold">Attendance: {ch.attendancePct}%</span>
                        <span className={`font-mono font-bold ${ch.outstandingBalance > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {currencyCode} {Number(ch.outstandingBalance || 0).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10.5px] text-amber-800">
                          {ch.pendingConsents > 0 ? `${ch.pendingConsents} consent pending` : 'Consents signed'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveChildId(Number(ch.id))}
                          className="text-[11px] font-semibold text-[var(--oe-brand-primary)] hover:underline"
                        >
                          Open Child →
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3 Clickable Top Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => navigate({ area: 'public', publicPath: '/courses' })}
              className="text-left bg-white rounded-xl border border-slate-200 hover:border-[var(--oe-brand-primary)]/50 p-4 shadow-2xs flex items-center justify-between transition-colors"
            >
              <div>
                <div className="text-xl font-bold text-slate-900">{kpis.activeCourses}</div>
                <div className="text-xs text-slate-500">Active courses</div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)] flex items-center justify-center">
                <GraduationCap size={19} />
              </div>
            </button>
            <button
              type="button"
              onClick={() => openModel('op.assignment.sub.line')}
              className="text-left bg-white rounded-xl border border-slate-200 hover:border-[var(--oe-brand-primary)]/50 p-4 shadow-2xs flex items-center justify-between transition-colors"
            >
              <div>
                <div className="text-xl font-bold text-slate-900">{kpis.pendingAssignments}</div>
                <div className="text-xs text-slate-500">Pending homework</div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <FileEdit size={19} />
              </div>
            </button>
            <button
              type="button"
              onClick={() => openModel('op.exam')}
              className="text-left bg-white rounded-xl border border-slate-200 hover:border-[var(--oe-brand-primary)]/50 p-4 shadow-2xs flex items-center justify-between transition-colors"
            >
              <div>
                <div className="text-xl font-bold text-slate-900">{kpis.upcomingExams}</div>
                <div className="text-xs text-slate-500">Upcoming exams</div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <FileText size={19} />
              </div>
            </button>
          </div>

          {/* Analytics Row: Honest Attendance Trend + Attendance Donut */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-7 bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs mb-2">
                <div><span className="font-bold text-slate-800">Attendance trend</span> <span className="text-slate-400">recorded months</span></div>
                {hasMultiMonthTrend && (
                  <span className={`font-semibold ${trendDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {trendDelta >= 0 ? `+${trendDelta}%` : `${trendDelta}%`} vs last month
                  </span>
                )}
              </div>
              {hasMultiMonthTrend ? (
                <svg viewBox="0 0 360 112" className="w-full h-28" role="img" aria-label="Monthly attendance percentage chart">
                  <text x="6" y="20" fontSize="9" fill="#94a3b8">100%</text>
                  <text x="10" y="55" fontSize="9" fill="#94a3b8">50%</text>
                  <text x="14" y="92" fontSize="9" fill="#94a3b8">0%</text>
                  <line x1="34" y1="16" x2="344" y2="16" stroke="#f1f5f9" strokeWidth="1" />
                  <line x1="34" y1="53" x2="344" y2="53" stroke="#f1f5f9" strokeWidth="1" />
                  <line x1="34" y1="90" x2="344" y2="90" stroke="#e2e8f0" strokeWidth="1" />
                  <polyline fill="none" stroke="var(--oe-brand-primary)" strokeWidth="2.5" points={trendPoints} />
                  {recordedMonths.map((m, idx) => {
                    const x = 36 + Math.round((idx / (recordedMonths.length - 1)) * 304);
                    const y = Math.round(90 - (Math.max(0, Math.min(100, Number(m.pct || 0))) / 100) * 74);
                    return (
                      <g key={`${m.month}-${idx}`}>
                        <circle cx={x} cy={y} r="3.5" fill="var(--oe-brand-primary)" />
                        <text x={x} y="108" fontSize="10" fill="#64748b" textAnchor="middle">{m.month}</text>
                      </g>
                    );
                  })}
                </svg>
              ) : (
                <div className="h-28 rounded-lg bg-slate-50 border border-slate-200/80 px-4 flex flex-col justify-center gap-1 text-xs">
                  {recordedMonths.length === 1 ? (
                    <>
                      <div className="font-semibold text-slate-800">
                        {recordedMonths[0].month}: {recordedMonths[0].pct}% attendance ({recordedMonths[0].count || totalAtt} {(recordedMonths[0].count || totalAtt) === 1 ? 'school day' : 'school days'} recorded)
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Your month-by-month attendance chart will appear automatically once more months are recorded.
                      </p>
                    </>
                  ) : (
                    <div className="text-slate-500">No monthly attendance records logged yet this term.</div>
                  )}
                </div>
              )}
            </div>

            <div className="md:col-span-5 bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-xs font-bold text-slate-800 mb-2">Attendance</div>
              <div className="flex items-center gap-4">
                <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
                  <svg width="88" height="88" viewBox="0 0 88 88" className="-rotate-90">
                    <circle cx="44" cy="44" r={r} fill="none" stroke="#e2e8f0" strokeWidth="9" />
                    <circle cx="44" cy="44" r={r} fill="none" stroke="#16a34a" strokeWidth="9" strokeDasharray={`${presLen} ${circ}`} strokeLinecap="round" />
                  </svg>
                  <span className="absolute font-bold text-sm text-slate-900">{attPct}%</span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11.5px] flex-1">
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-600" />Present</span><strong>{attendanceBreakdown.present}</strong></div>
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-600" />Absent</span><strong>{attendanceBreakdown.absent}</strong></div>
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" />Excused</span><strong>{attendanceBreakdown.leave}</strong></div>
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-slate-500" />Late</span><strong>{attendanceBreakdown.late}</strong></div>
                </div>
              </div>
            </div>
          </div>

          {/* Notifications + Role-Appropriate Action Strip (Students see Learning CTA; Parents see Fee Payment CTA) */}
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
            <button onClick={() => openModel('op.notice')} className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 hover:text-[var(--oe-brand-primary)]">
              <span className="w-7 h-7 rounded-full bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)] flex items-center justify-center"><Bell size={14} /></span>
              <span>School Notices</span>
              <span className="px-2 py-0.5 rounded-full bg-[var(--oe-brand-accent)] text-white text-[10.5px] font-bold">{kpis.notifications}</span>
            </button>
            <div className="flex flex-wrap items-center gap-2">
              {isParent ? (
                <>
                  {familyChildren.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setViewerDoc({
                          title: 'Consolidated Family Fee Statement',
                          subtitle: `${user?.name} · ${familyChildren.length} Linked Children`,
                          viewUrl: `/api/v1/portal/family-fee-statement?userId=${user?.id ?? 1}&embedded=1`,
                          downloadUrl: `/api/v1/portal/family-fee-statement?userId=${user?.id ?? 1}&download=1`,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <FileText size={13} /> Family Statement ({familyChildren.length})
                    </button>
                  )}
                  {!allChildrenMode && student?.id && (
                    <button
                      type="button"
                      onClick={() =>
                        setViewerDoc({
                          title: `${student.display_name} — Running Fee Statement`,
                          subtitle: `Student ID: ${student.gr_no || ''}`,
                          viewUrl: `/report/html/student_fee_statement/${student.id}?userId=${user?.id ?? 1}`,
                          downloadUrl: `/report/pdf/student_fee_statement/${student.id}?userId=${user?.id ?? 1}`,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <FileText size={13} /> {childFirstName}&apos;s Statement
                    </button>
                  )}
                  {openInv ? (
                    <button
                      onClick={() => openPayModal(openInv)}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Smartphone size={14} /> Pay Fees ({currencyCode} {Number(openInv.amount_residual ?? openInv.amount_total ?? 0).toLocaleString()})
                    </button>
                  ) : (
                    <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1"><CheckCircle2 size={14} /> Fee Statements Settled</span>
                  )}
                </>
              ) : (
                <>
                  <button
                    onClick={() => navigate({ area: 'public', publicPath: '/courses' })}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <GraduationCap size={14} /> Open My Lessons
                  </button>
                  <button
                    onClick={() => navigate({ area: 'public', publicPath: '/online-exams' })}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <CheckCircle2 size={13} /> Take a Quiz
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Clean Student Learning Hub (11 plain-English tiles for Students; full Parent Hub for Parents) */}
          {(() => {
            type TileItem = { id: string; label: string; description: string; icon: string; count: number; onClick: () => void };
            const cnt = (id: string) => Number(data.cardCounts?.[id] ?? 0);
            const studentTiles: TileItem[] = [
              { id: 'courses', label: 'My Lessons', description: 'Watch videos, read notes & learn', icon: 'BookOpen', count: cnt('courses'), onClick: () => navigate({ area: 'public', publicPath: '/courses' }) },
              { id: 'assignments', label: 'My Homework', description: 'See homework & hand in your work', icon: 'ClipboardList', count: cnt('assignments'), onClick: () => openModel('op.assignment.sub.line') },
              { id: 'timetable', label: 'My Class Schedule', description: 'See your weekly classes, teachers & rooms', icon: 'CalendarClock', count: cnt('timetable'), onClick: () => openModel('op.session') },
              { id: 'quizzes', label: 'My Quizzes', description: 'Take open online quizzes & check your score', icon: 'CheckCircle2', count: cnt('open_quizzes'), onClick: () => navigate({ area: 'public', publicPath: '/online-exams' }) },
              { id: 'gradebook', label: 'My Grades & Awards', description: 'Report cards, exam dates & certificates', icon: 'Award', count: cnt('gradebook') + cnt('exams') + cnt('certificate'), onClick: () => openModel('gradebook.gradebook') },
              { id: 'attendance', label: 'My Attendance', description: 'See the days you were in school', icon: 'UserCheck', count: cnt('attendance'), onClick: () => openModel('op.attendance.line') },
              { id: 'subject_reg', label: 'My Subjects', description: 'See all the subjects you are learning', icon: 'ListChecks', count: overview?.subjectsEnrolled ?? cnt('subject_reg'), onClick: () => openModel('op.subject.registration') },
              { id: 'library', label: 'Library Books', description: 'Borrowed books & digital reading guides', icon: 'Library', count: cnt('library') + cnt('digital_library'), onClick: () => openModel('op.media.movement') },
              { id: 'calendar', label: 'Calendar & Notices', description: 'Term dates, school notices & handbooks', icon: 'CalendarDays', count: cnt('academic_cal') + cnt('notice_board') + cnt('dms_docs'), onClick: () => openModel('op.academic.term') },
              { id: 'help', label: 'Ask for Help / Absence', description: 'Send an absence note or ask school for help', icon: 'ShieldAlert', count: cnt('time_off') + cnt('grievances') + cnt('course_change'), onClick: () => openModel('student.leave.request') },
              { id: 'profile', label: 'My Profile & ID Card', description: 'Your school info & Student ID card', icon: 'User', count: 1, onClick: () => openModel('op.student') },
            ];
            const parentChildLabel = allChildrenMode ? 'Children’s' : `${childFirstName}’s`;
            const parentChildTiles: TileItem[] = [
              { id: 'courses', label: `${parentChildLabel} Lessons`, description: 'Review class lessons, study notes & progress (read-only)', icon: 'BookOpen', count: cnt('courses'), onClick: () => navigate({ area: 'public', publicPath: '/courses' }) },
              { id: 'assignments', label: `${parentChildLabel} Homework`, description: 'Track homework due dates, submissions & teacher remarks', icon: 'ClipboardList', count: cnt('assignments'), onClick: () => openModel('op.assignment.sub.line') },
              { id: 'timetable', label: 'Class Schedule', description: 'Weekly classes, teachers & classroom timetable', icon: 'CalendarClock', count: cnt('timetable'), onClick: () => openModel('op.session') },
              { id: 'quizzes', label: 'Quizzes & Scores', description: 'View open quizzes and completed quiz scores (read-only)', icon: 'CheckCircle2', count: cnt('open_quizzes'), onClick: () => navigate({ area: 'public', publicPath: '/online-exams' }) },
              { id: 'gradebook', label: 'Grades & Report Cards', description: 'Published report cards, exam scores & certificates', icon: 'Award', count: cnt('gradebook') + cnt('exams') + cnt('certificate'), onClick: () => openModel('gradebook.gradebook') },
              { id: 'attendance', label: 'Attendance Record', description: 'Daily check-in log, late arrivals & excused absences', icon: 'UserCheck', count: cnt('attendance'), onClick: () => openModel('op.attendance.line') },
              { id: 'subject_reg', label: 'Enrolled Subjects', description: 'Core & elective subjects registered this term', icon: 'ListChecks', count: overview?.subjectsEnrolled ?? cnt('subject_reg'), onClick: () => openModel('op.subject.registration') },
              { id: 'library', label: 'Library Books & Guides', description: 'Borrowed textbooks & digital study guides', icon: 'Library', count: cnt('library') + cnt('digital_library'), onClick: () => openModel('op.media.movement') },
              { id: 'calendar', label: 'Calendar, Notices & Handbooks', description: 'Term dates, circulars & official school policies', icon: 'CalendarDays', count: cnt('academic_cal') + cnt('notice_board') + cnt('dms_docs'), onClick: () => openModel('op.academic.term') },
              { id: 'help', label: 'Absence Notes & Requests', description: 'Report child absence, request help or pathway transfer', icon: 'ShieldAlert', count: cnt('time_off') + cnt('grievances') + cnt('course_change'), onClick: () => openModel('student.leave.request') },
              { id: 'profile', label: 'Student Profile & ID Card', description: 'Learner details & printable Student ID Card', icon: 'User', count: allChildrenMode ? familyChildren.length : 1, onClick: () => openModel('op.student') },
            ];
            const parentSections: { title: string; tiles: TileItem[] }[] = [
              {
                title: 'Fees, Consent, Transport & School Services',
                tiles: [
                  { id: 'fees', label: 'Fee Invoices', description: 'Tuition balances, M-Pesa Paybill & bank payments', icon: 'CreditCard', count: cnt('fees'), onClick: () => openModel('account.move') },
                  { id: 'payment_methods', label: 'Payment Receipts', description: 'M-Pesa & bank receipt history', icon: 'Smartphone', count: cnt('payment_methods'), onClick: () => openModel('payment.transaction') },
                  { id: 'security', label: 'Consent Forms (KDPA / E-Sign)', description: 'Review & digitally sign school privacy & trip waivers', icon: 'Lock', count: cnt('consent_forms') || cnt('security'), onClick: () => openModel('e.sign.request') },
                  { id: 'meetings', label: 'Parent-Teacher Meetings', description: 'Scheduled conferences & 1-on-1 teacher bookings', icon: 'Video', count: cnt('meetings'), onClick: () => openModel('calendar.event') },
                  { id: 'transport', label: 'Bus Transport & Health', description: 'School bus route, gate pickup pass & infirmary card', icon: 'Bus', count: cnt('transport') + cnt('health'), onClick: () => openModel('op.transportation.agreement') },
                  { id: 'addresses', label: 'Family & Guardian Contacts', description: 'Emergency & guardian phone/email details', icon: 'MapPin', count: cnt('addresses'), onClick: () => openModel('op.student') },
                ],
              },
              {
                title: `${parentChildLabel} Learning & Progress`,
                tiles: parentChildTiles,
              },
            ];
            const sectionsToRender = isParent
              ? parentSections
              : [{ title: 'My School Hub', tiles: studentTiles }];

            const matchedSections = sectionsToRender
              .map((sec) => ({
                ...sec,
                visibleTiles: sec.tiles.filter(
                  (t) =>
                    !search.trim() ||
                    t.label.toLowerCase().includes(search.toLowerCase()) ||
                    t.description.toLowerCase().includes(search.toLowerCase()),
                ),
              }))
              .filter((sec) => sec.visibleTiles.length > 0);

            if (matchedSections.length === 0) {
              return (
                <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2.5 text-xs">
                  <div className="font-semibold text-slate-800">No items match &ldquo;{search}&rdquo;.</div>
                  <p className="text-slate-500">Try searching for lessons, homework, quizzes, library, or grades.</p>
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="px-3.5 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold"
                  >
                    Clear search
                  </button>
                </div>
              );
            }

            return matchedSections.map((sec) => (
              <div key={sec.title} className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-700 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[var(--oe-brand-primary)]" />
                  <span>{sec.title}</span>
                  <span className="text-slate-400 font-normal">{sec.visibleTiles.length} items</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {sec.visibleTiles.map((tile) => (
                    <button
                      key={tile.id}
                      onClick={tile.onClick}
                      className="relative text-left p-3.5 rounded-xl bg-white border border-slate-200/90 hover:border-[var(--oe-brand-primary)]/50 hover:shadow-sm transition-all flex items-start gap-3"
                    >
                      <div className="w-9 h-9 rounded-lg bg-slate-100 text-[var(--oe-brand-primary)] flex items-center justify-center shrink-0">
                        <DynamicIcon name={tile.icon} size={17} />
                      </div>
                      <div className="min-w-0 pr-6">
                        <div className="font-semibold text-[13px] text-slate-900 leading-snug">{tile.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2 leading-snug">{tile.description}</div>
                      </div>
                      <span
                        className={`absolute top-2.5 right-2.5 min-w-5 h-5 px-1 rounded-full text-[10px] font-bold flex items-center justify-center ${
                          tile.count > 0 ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {tile.count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ));
          })()}
        </section>
      </main>

      {modalsJsx}
    </div>
  );
};
