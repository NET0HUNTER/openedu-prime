import React, { useEffect, useState } from 'react';
import {
  Bus, Calendar, CheckCircle2, Clock, Eye, FileSignature, HeartPulse, Lock, MapPin, Plus, Shield, Video, X,
} from 'lucide-react';
import { callKw } from '../../lib/api';
import { formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { useErp } from '../../context/ErpContext';
import type { ViewerDocument } from './InAppDocumentViewer';

interface ParentViewProps {
  student: Record<string, any> | null;
  portalData: Record<string, any>;
  onRefreshPortal: () => void;
  onOpenDocument: (doc: ViewerDocument) => void;
}

/* -------------------------------------------------------------------------- */
/* 1. KDPA 2019 PARENTAL CONSENT FORMS & E-SIGN VIEW (e.sign.request)         */
/* -------------------------------------------------------------------------- */
export const ConsentFormsPortalView: React.FC<ParentViewProps> = ({
  student,
  portalData,
  onRefreshPortal,
  onOpenDocument,
}) => {
  const { user, activeChildId, showToast } = useErp();
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [signingRow, setSigningRow] = useState<any | null>(null);
  const [signerName, setSignerName] = useState('');
  const [consentChecks, setConsentChecks] = useState({ media: true, cctv: true, medical: true });
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    setLoading(true);
    callKw('e.sign.request', 'search_read', { limit: 100 })
      .then((res) => setRequests(res.records ?? []))
      .catch(() => setRequests([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [student?.id, activeChildId]);

  const pending = requests.filter((r) => r.state !== 'signed');
  const signed = requests.filter((r) => r.state === 'signed');

  const handleSign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signingRow) return;
    setSubmitting(true);
    try {
      await callKw('e.sign.request', 'write', {
        id: signingRow.id,
        vals: {
          signer_name: signerName.trim() || user?.name || 'Parent / Guardian',
          signer_email: portalData?.parent?.email || user?.login || '',
          kdpa_media_consent: consentChecks.media,
          kdpa_cctv_consent: consentChecks.cctv,
          kdpa_medical_consent: consentChecks.medical,
        },
      });
      await callKw('e.sign.request', 'sign_now', { id: signingRow.id });
      showToast('Consent form digitally signed and recorded.');
      setSigningRow(null);
      load();
      onRefreshPortal();
    } catch (err: any) {
      showToast(err?.message || 'Unable to sign consent form', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <FileSignature size={16} className="text-[var(--oe-brand-primary)]" />
            Parental Consent Forms &amp; KDPA Privacy
          </h1>
          <p className="text-slate-500 mt-0.5">
            Review and digitally sign school waivers and Kenya Data Protection Act (KDPA 2019) child-privacy consents.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span className={`px-2.5 py-1 rounded-[4px] font-semibold ${pending.length > 0 ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
            {pending.length} Action Required
          </span>
          <span className="px-2.5 py-1 rounded-[4px] bg-slate-100 text-slate-700 font-semibold">
            {signed.length} Signed
          </span>
        </div>
      </div>

      <div className="bg-sky-50/70 border border-sky-200 rounded-[4px] p-3.5 text-slate-700 flex items-start gap-2.5">
        <Lock size={15} className="text-[var(--oe-brand-primary)] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-slate-900">Kenya Data Protection Act (2019) &amp; ODPC Child Privacy Notice: </span>
          All child records, photos, CCTV footage, and infirmary notes are strictly protected. You may review signed consent certificates anytime or contact the School Office to update your preferences.
        </div>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading consent forms...</div>
      ) : requests.length === 0 ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">
          No consent forms assigned yet.
        </div>
      ) : (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] divide-y divide-slate-100">
          {requests.map((rec) => {
            const isSigned = rec.state === 'signed';
            return (
              <div key={rec.id} className="p-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/60">
                <div className="space-y-1 min-w-[240px] flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900">
                      {rec.template_id__label || rec.name || 'School Parental Consent'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-[4px] text-[10.5px] font-semibold inline-flex items-center gap-1 ${
                        isSigned
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {isSigned ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                      {isSigned ? 'Signed' : 'Action Required'}
                    </span>
                  </div>
                  <div className="text-slate-600 flex flex-wrap gap-3 text-[11.5px]">
                    {rec.student_id__label && <span>Child: <strong className="text-slate-900">{rec.student_id__label}</strong></span>}
                    {rec.company_id__label && <span>Campus: <strong>{rec.company_id__label}</strong></span>}
                    {rec.signer_name && <span>Guardian: <strong>{rec.signer_name}</strong></span>}
                    {rec.signed_date && <span>Signed on: <strong>{formatDate(rec.signed_date)}</strong></span>}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDocument({
                        title: rec.template_id__label || 'Parental Consent Document',
                        subtitle: `${rec.student_id__label || ''} · ${isSigned ? 'Digitally Signed' : 'Pending Signature'}`,
                        viewUrl: `/api/v1/portal/consent-certificate/${rec.id}?userId=${user?.id ?? 1}&embedded=1`,
                        downloadUrl: `/api/v1/portal/consent-certificate/${rec.id}?userId=${user?.id ?? 1}&download=1`,
                      })
                    }
                    className="px-3 py-1.5 rounded-[4px] border border-[#dee2e6] bg-[#f8f9fa] hover:bg-slate-100 text-slate-800 font-semibold inline-flex items-center gap-1.5"
                  >
                    <Eye size={13} /> {isSigned ? 'View Signed Copy' : 'Read Form'}
                  </button>
                  {!isSigned && (
                    <button
                      type="button"
                      onClick={() => {
                        setSigningRow(rec);
                        setSignerName(rec.signer_name || portalData?.parent?.name || user?.name || '');
                        setConsentChecks({ media: true, cctv: true, medical: true });
                      }}
                      className="px-3.5 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      <FileSignature size={13} /> Review &amp; Sign
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {signingRow && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSign} className="bg-white border border-[#dee2e6] rounded-[4px] max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="font-bold text-sm text-slate-900">{signingRow.template_id__label || 'Sign Consent Form'}</h3>
                <div className="text-[11px] text-slate-500">Child: <strong>{signingRow.student_id__label || student?.display_name}</strong></div>
              </div>
              <button type="button" onClick={() => setSigningRow(null)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>

            <div className="p-3 rounded-[4px] bg-slate-50 border border-slate-200 text-[11.5px] text-slate-700 leading-relaxed">
              Please confirm your granular parental consent preferences under the <strong>Kenya Data Protection Act (2019)</strong> for your child&apos;s campus activities, safety monitoring, and school publications.
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2.5 p-2.5 rounded-[4px] border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={consentChecks.cctv}
                  onChange={(e) => setConsentChecks((c) => ({ ...c, cctv: e.target.checked }))}
                  className="mt-0.5"
                />
                <span><strong>Campus Safety &amp; CCTV Safeguarding:</strong> Acknowledge campus perimeter &amp; classroom safeguarding monitoring.</span>
              </label>
              <label className="flex items-start gap-2.5 p-2.5 rounded-[4px] border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={consentChecks.medical}
                  onChange={(e) => setConsentChecks((c) => ({ ...c, medical: e.target.checked }))}
                  className="mt-0.5"
                />
                <span><strong>Emergency Infirmary First Aid:</strong> Authorize the school nurse to administer first aid and contact emergency guardians immediately.</span>
              </label>
              <label className="flex items-start gap-2.5 p-2.5 rounded-[4px] border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={consentChecks.media}
                  onChange={(e) => setConsentChecks((c) => ({ ...c, media: e.target.checked }))}
                  className="mt-0.5"
                />
                <span><strong>School Media &amp; Newsletter Photos (Optional):</strong> Allow school event &amp; prize-giving photos featuring my child.</span>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Parent / Legal Guardian Full Name (Digital Signature) *</span>
              <input
                required
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder="Type your full name to sign"
                className="w-full p-2 border border-slate-300 rounded-[4px]"
              />
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setSigningRow(null)} className="px-3.5 py-1.5 rounded-[4px] border border-slate-300 text-slate-700">Cancel</button>
              <button disabled={submitting} type="submit" className="px-4 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold">
                {submitting ? 'Signing...' : 'Sign & Confirm Consent'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. PARENT-TEACHER MEETINGS & BOOKING VIEW (calendar.event)                 */
/* -------------------------------------------------------------------------- */
export const MeetingsPortalView: React.FC<ParentViewProps> = ({
  student,
  portalData,
  onRefreshPortal,
}) => {
  const { activeChildId, parentChildren, showToast } = useErp();
  const [meetings, setMeetings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [bookOpen, setBookOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const children: any[] = parentChildren.length > 0 ? parentChildren : (portalData?.children ?? []);

  const [form, setForm] = useState({
    student_id: String(student?.id || children[0]?.id || ''),
    topic: 'Class Teacher 1-on-1 Progress Review',
    date: '2026-12-03T10:00',
    mode: 'in_person' as 'in_person' | 'online',
    notes: '',
  });

  const load = () => {
    setLoading(true);
    callKw('calendar.event', 'search_read', { limit: 100 })
      .then((res) => setMeetings(res.records ?? []))
      .catch(() => setMeetings([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [student?.id, activeChildId]);

  useEffect(() => {
    if (student?.id) setForm((f) => ({ ...f, student_id: String(student.id) }));
  }, [student?.id]);

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const targetChild = children.find((c) => Number(c.id) === Number(form.student_id)) ?? student;
      const startIso = form.date.replace('T', ' ') + ':00';
      await callKw('calendar.event', 'web_save', {
        vals: {
          name: `${form.topic}${targetChild?.first_name ? ` — ${targetChild.first_name}` : ''}`,
          start_date: startIso,
          location: form.mode === 'online' ? 'Google Meet (Online Video Call)' : `${targetChild?.company_id__label || 'School Campus'} — Conference Room`,
          online_meeting_url: form.mode === 'online' ? 'https://meet.google.com/oerb-ptc-room' : '',
          description: form.notes.trim() || `Parent-teacher meeting requested for ${targetChild?.display_name || 'student'}.`,
          student_id: Number(form.student_id || student?.id || 1),
          is_parent_meeting: true,
        },
      });
      showToast('Parent-Teacher Meeting booked! Confirmation added to your schedule.');
      setBookOpen(false);
      setForm((f) => ({ ...f, notes: '' }));
      load();
      onRefreshPortal();
    } catch (err: any) {
      showToast(err?.message || 'Unable to book meeting', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Video size={16} className="text-[var(--oe-brand-primary)]" />
            Parent-Teacher Meetings
          </h1>
          <p className="text-slate-500 mt-0.5">View scheduled parent-teacher conferences and book 1-on-1 consultations with faculty or campus heads.</p>
        </div>
        <button
          type="button"
          onClick={() => setBookOpen(true)}
          className="px-3.5 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
        >
          <Plus size={13} /> Book Parent-Teacher Meeting
        </button>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading meetings...</div>
      ) : meetings.length === 0 ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px] space-y-2">
          <div>No parent-teacher meetings scheduled yet.</div>
          <button
            type="button"
            onClick={() => setBookOpen(true)}
            className="px-3.5 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold"
          >
            Book Your First Meeting
          </button>
        </div>
      ) : (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] divide-y divide-slate-100">
          {meetings.map((m) => (
            <div key={m.id} className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-slate-50/60">
              <div className="space-y-1.5 flex-1 min-w-[240px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{m.name}</span>
                  <span className="px-2 py-0.5 rounded-[4px] bg-sky-50 text-[var(--oe-brand-primary)] border border-sky-200 text-[10.5px] font-semibold">
                    Confirmed
                  </span>
                </div>
                <div className="text-slate-600 flex flex-wrap gap-4 text-[11.5px]">
                  <span className="inline-flex items-center gap-1"><Calendar size={12} /> {formatDateTime(m.start_date) || 'Date TBA'}</span>
                  <span className="inline-flex items-center gap-1"><MapPin size={12} /> {m.location || 'Campus Office'}</span>
                  {m.student_id__label && <span>Child: <strong className="text-slate-900">{m.student_id__label}</strong></span>}
                </div>
                {m.description && <p className="text-slate-600 leading-relaxed">{m.description}</p>}
              </div>
              {m.online_meeting_url && (
                <a
                  href={m.online_meeting_url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-[4px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Video size={13} /> Join Video Call
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      {bookOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleBook} className="bg-white border border-[#dee2e6] rounded-[4px] max-w-md w-full p-5 space-y-3.5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-sm text-slate-900">Book a Parent-Teacher Meeting</h3>
              <button type="button" onClick={() => setBookOpen(false)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
            {children.length > 1 && (
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Which Child? *</span>
                <select
                  required
                  value={form.student_id}
                  onChange={(e) => setForm({ ...form, student_id: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-[4px]"
                >
                  {children.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.display_name} — {ch.course_id__label} ({ch.gr_no})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Meeting Type *</span>
              <select
                value={form.topic}
                onChange={(e) => setForm({ ...form, topic: e.target.value })}
                className="w-full p-2 border border-slate-300 rounded-[4px]"
              >
                <option value="Class Teacher 1-on-1 Progress Review">Class Teacher 1-on-1 Progress Review</option>
                <option value="Head of School Consultation">Head of School Consultation</option>
                <option value="IGCSE / Subject Pathway Guidance">IGCSE / Subject Pathway Guidance</option>
                <option value="Pastoral & Wellbeing Check-In">Pastoral &amp; Wellbeing Check-In</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Preferred Date &amp; Time *</span>
                <input
                  type="datetime-local"
                  required
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-[4px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Meeting Format *</span>
                <select
                  value={form.mode}
                  onChange={(e) => setForm({ ...form, mode: e.target.value as 'in_person' | 'online' })}
                  className="w-full p-2 border border-slate-300 rounded-[4px]"
                >
                  <option value="in_person">In-Person at Campus</option>
                  <option value="online">Google Meet (Online)</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Topics to Discuss</span>
              <textarea
                rows={3}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Share any questions for the teacher ahead of the meeting..."
                className="w-full p-2 border border-slate-300 rounded-[4px]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setBookOpen(false)} className="px-3.5 py-1.5 rounded-[4px] border border-slate-300 text-slate-700">Cancel</button>
              <button disabled={saving} type="submit" className="px-4 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold">
                {saving ? 'Booking...' : 'Confirm Booking'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. KENYA SCHOOL BUS TRANSPORT, GATE PICKUP PASS & HEALTH / INFIRMARY       */
/* -------------------------------------------------------------------------- */
export const TransportHealthPortalView: React.FC<ParentViewProps & { initialTab?: 'transport' | 'health' }> = ({
  student,
  portalData,
  initialTab = 'transport',
}) => {
  const { activeChildId, parentChildren, currencyCode, showToast } = useErp();
  const [tab, setTab] = useState<'transport' | 'health'>(initialTab);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [healthRecs, setHealthRecs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [gateModalOpen, setGateModalOpen] = useState(false);
  const [savingGate, setSavingGate] = useState(false);
  const children: any[] = parentChildren.length > 0 ? parentChildren : (portalData?.children ?? []);

  const [gateForm, setGateForm] = useState({
    student_id: String(student?.id || children[0]?.id || ''),
    collector_name: '',
    collector_id_no: '',
    collector_phone: '',
    pickup_date: new Date().toISOString().slice(0, 10),
    reason: 'Early pickup / Authorized alternate guardian collection',
  });

  useEffect(() => { setTab(initialTab); }, [initialTab]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      callKw('op.transportation.agreement', 'search_read', { limit: 50 }).catch(() => ({ records: [] })),
      callKw('op.health', 'search_read', { limit: 50 }).catch(() => ({ records: [] })),
    ])
      .then(([tr, hl]) => {
        setAgreements(tr.records ?? []);
        setHealthRecs(hl.records ?? []);
      })
      .finally(() => setLoading(false));
  }, [student?.id, activeChildId]);

  const submitGatePass = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGate(true);
    try {
      const targetChild = children.find((c) => Number(c.id) === Number(gateForm.student_id)) ?? student;
      await callKw('helpdesk.ticket', 'web_save', {
        vals: {
          issue_name: `Gate Pickup Authorization — ${targetChild?.display_name || 'Student'} (${gateForm.pickup_date})`,
          student_id: Number(gateForm.student_id || student?.id || 1),
          help_description: `Authorized Collector: ${gateForm.collector_name} | National ID/Passport: ${gateForm.collector_id_no} | Phone: ${gateForm.collector_phone} | Date: ${gateForm.pickup_date} | Reason: ${gateForm.reason}`,
          priority: 2,
        },
      });
      showToast('Gate pickup authorization sent to Campus Security & School Office!');
      setGateModalOpen(false);
      setGateForm((f) => ({ ...f, collector_name: '', collector_id_no: '', collector_phone: '' }));
    } catch (err: any) {
      showToast(err?.message || 'Unable to submit gate pass request', 'error');
    } finally {
      setSavingGate(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            {tab === 'transport' ? <Bus size={16} className="text-[var(--oe-brand-primary)]" /> : <HeartPulse size={16} className="text-[var(--oe-brand-primary)]" />}
            School Bus Transport, Gate Pickup &amp; Health
          </h1>
          <p className="text-slate-500 mt-0.5">View assigned school bus routes, request gate pickup passes, and check campus infirmary records.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('transport')}
              className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'transport' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              Bus &amp; Pickup ({agreements.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('health')}
              className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'health' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              Health &amp; Infirmary ({healthRecs.length})
            </button>
          </div>
          {tab === 'transport' && (
            <button
              type="button"
              onClick={() => setGateModalOpen(true)}
              className="px-3.5 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
            >
              <Shield size={13} /> Request Gate Pickup Pass
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading transport &amp; health records...</div>
      ) : tab === 'transport' ? (
        <div className="space-y-3">
          {agreements.length === 0 ? (
            <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">
              No active school bus route assigned for this child. Use &ldquo;Request Gate Pickup Pass&rdquo; to authorize alternate guardian pickup.
            </div>
          ) : agreements.map((ag) => (
            <div key={ag.id} className="bg-white border border-[#dee2e6] border-l-4 border-l-[var(--oe-brand-primary)] rounded-[4px] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-slate-900">{ag.route_id__label || 'Assigned School Bus Route'}</div>
                  <div className="text-slate-500 mt-0.5">
                    Child: <strong className="text-slate-800">{ag.student_id__label || student?.display_name}</strong>
                    {ag.route_register_id__label ? ` · ${ag.route_register_id__label}` : ''}
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-[4px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                  Active Bus Pass
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <div className="text-[11px] text-slate-400">Pickup Stop</div>
                  <div className="font-semibold text-slate-800">{ag.stop_id__label || 'Main Route Stop'}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Transport Plan</div>
                  <div className="font-semibold text-slate-800">{ag.plan_id__label || 'Termly Transport'}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Termly / Monthly Fee</div>
                  <div className="font-semibold font-mono text-slate-900">{formatMoney(ag.monthly_fee || 0, currencyCode)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="bg-slate-50 border border-slate-200 rounded-[4px] p-3 text-slate-600 flex items-center gap-2">
            <Lock size={14} className="text-[var(--oe-brand-primary)] shrink-0" />
            <span>Medical &amp; infirmary records are KDPA-protected and maintained by the Campus Nurse. Contact the Infirmary to update allergies or prescriptions.</span>
          </div>
          {healthRecs.length === 0 ? (
            <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">
              No infirmary or medical checkup entries logged yet for this child.
            </div>
          ) : healthRecs.map((h) => (
            <div key={h.id} className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="font-bold text-sm text-slate-900">{h.student_id__label || student?.display_name} — Health Profile</div>
                <span className="px-2.5 py-0.5 rounded-[4px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold capitalize">
                  Vaccinations: {h.vaccination_status || 'Verified'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-2.5 rounded-[4px] bg-slate-50 border border-slate-200">
                  <div className="text-[10.5px] text-slate-500">Blood Group</div>
                  <div className="text-base font-bold text-rose-700 mt-0.5">{h.blood_group || '—'}</div>
                </div>
                <div className="p-2.5 rounded-[4px] bg-slate-50 border border-slate-200">
                  <div className="text-[10.5px] text-slate-500">Height</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">{h.height_cm ? `${h.height_cm} cm` : '—'}</div>
                </div>
                <div className="p-2.5 rounded-[4px] bg-slate-50 border border-slate-200">
                  <div className="text-[10.5px] text-slate-500">Weight</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">{h.weight_kg ? `${h.weight_kg} kg` : '—'}</div>
                </div>
                <div className="p-2.5 rounded-[4px] bg-slate-50 border border-slate-200">
                  <div className="text-[10.5px] text-slate-500">Campus</div>
                  <div className="text-xs font-bold text-slate-800 mt-1">{h.company_id__label || 'Campus Infirmary'}</div>
                </div>
              </div>
              {h.clinic_notes && (
                <div className="p-3 rounded-[4px] bg-slate-50 border border-slate-200 text-slate-700">
                  <div className="text-[10.5px] font-semibold uppercase text-slate-400 mb-0.5">Infirmary Notes</div>
                  {h.clinic_notes}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {gateModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={submitGatePass} className="bg-white border border-[#dee2e6] rounded-[4px] max-w-md w-full p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-sm text-slate-900">Authorize Gate Pickup Pass</h3>
              <button type="button" onClick={() => setGateModalOpen(false)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
            {children.length > 1 && (
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Child Being Collected *</span>
                <select
                  required
                  value={gateForm.student_id}
                  onChange={(e) => setGateForm({ ...gateForm, student_id: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-[4px]"
                >
                  {children.map((ch) => (
                    <option key={ch.id} value={ch.id}>{ch.display_name} ({ch.gr_no})</option>
                  ))}
                </select>
              </label>
            )}
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Authorized Person Full Name *</span>
              <input required value={gateForm.collector_name} onChange={(e) => setGateForm({ ...gateForm, collector_name: e.target.value })} placeholder="e.g. Mrs. Priya Shah or Driver Name" className="w-full p-2 border border-slate-300 rounded-[4px]" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Kenya ID / Passport No *</span>
                <input required value={gateForm.collector_id_no} onChange={(e) => setGateForm({ ...gateForm, collector_id_no: e.target.value })} placeholder="e.g. 29481022" className="w-full p-2 border border-slate-300 rounded-[4px] font-mono" />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Mobile Phone *</span>
                <input required value={gateForm.collector_phone} onChange={(e) => setGateForm({ ...gateForm, collector_phone: e.target.value })} placeholder="+254 7..." className="w-full p-2 border border-slate-300 rounded-[4px]" />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Pickup Date *</span>
              <input type="date" required value={gateForm.pickup_date} onChange={(e) => setGateForm({ ...gateForm, pickup_date: e.target.value })} className="w-full p-2 border border-slate-300 rounded-[4px]" />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Notes for Gate Security</span>
              <textarea rows={2} value={gateForm.reason} onChange={(e) => setGateForm({ ...gateForm, reason: e.target.value })} className="w-full p-2 border border-slate-300 rounded-[4px]" />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setGateModalOpen(false)} className="px-3.5 py-1.5 rounded-[4px] border border-slate-300 text-slate-700">Cancel</button>
              <button disabled={savingGate} type="submit" className="px-4 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold">
                {savingGate ? 'Sending...' : 'Send Gate Pass Request'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
