import React, { useEffect, useState } from 'react';
import {
  Award, BookOpen, CalendarClock, CalendarDays, CheckCircle2, ClipboardList, CreditCard,
  Download, Edit3, Eye, FileText, FolderOpen, GraduationCap, Library, ListChecks, MapPin, Mail, Megaphone, Phone,
  Plus, Send, Shield, Smartphone, User, UserCheck, X,
} from 'lucide-react';
import { callKw } from '../../lib/api';
import { formatDate, formatDateTime, formatMoney, getYouTubeEmbedUrl } from '../../lib/format';
import { useErp } from '../../context/ErpContext';
import type { ViewerDocument } from './InAppDocumentViewer';

interface PortalViewProps {
  student: Record<string, any> | null;
  portalData: Record<string, any>;
  onRefreshPortal: () => void;
  onEditContact: () => void;
  onPayInvoice: (inv: any) => void;
  onOpenDocument: (doc: ViewerDocument) => void;
}

const STATE_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  open: 'bg-sky-50 text-sky-700 border border-sky-200',
  submit: 'bg-sky-50 text-sky-700 border border-sky-200',
  submitted: 'bg-sky-50 text-sky-700 border border-sky-200',
  confirm: 'bg-amber-50 text-amber-800 border border-amber-200',
  assess: 'bg-amber-50 text-amber-800 border border-amber-200',
  in_review: 'bg-amber-50 text-amber-800 border border-amber-200',
  change: 'bg-amber-50 text-amber-800 border border-amber-200',
  accept: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  approve: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  approved: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  done: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  paid: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  posted: 'bg-sky-50 text-sky-700 border border-sky-200',
  resolve: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  close: 'bg-slate-100 text-slate-600',
  reject: 'bg-rose-50 text-rose-700 border border-rose-200',
  rejected: 'bg-rose-50 text-rose-700 border border-rose-200',
  refuse: 'bg-rose-50 text-rose-700 border border-rose-200',
  cancel: 'bg-slate-100 text-slate-500',
  not_paid: 'bg-rose-50 text-rose-700 border border-rose-200',
  partial: 'bg-amber-50 text-amber-800 border border-amber-200',
  issue: 'bg-sky-50 text-sky-700 border border-sky-200',
  issued: 'bg-sky-50 text-sky-700 border border-sky-200',
  return: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  returned: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  return_done: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
};

const HUMAN_STATUS_LABEL: Record<string, string> = {
  draft: 'Not Submitted',
  open: 'In Progress',
  submit: 'Submitted',
  submitted: 'Submitted',
  confirm: 'Waiting for Approval',
  validate: 'In Review',
  assess: 'Being Marked',
  in_review: 'In Review',
  change: 'Needs Changes',
  accept: 'Graded',
  approve: 'Approved',
  approved: 'Approved',
  done: 'Completed',
  paid: 'Paid',
  posted: 'Billed',
  publish: 'Published',
  published: 'Published',
  result_updated: 'Results Ready',
  'result updated': 'Results Ready',
  held: 'Completed',
  schedule: 'Scheduled',
  resolve: 'Resolved',
  close: 'Closed',
  reject: 'Not Approved',
  rejected: 'Not Approved',
  refuse: 'Not Approved',
  cancel: 'Cancelled',
  not_paid: 'Unpaid',
  'not paid': 'Unpaid',
  partial: 'Partially Paid',
  in_payment: 'Processing',
  issue: 'Borrowed',
  issued: 'Borrowed',
  return: 'Returned',
  returned: 'Returned',
  return_done: 'Returned',
  available: 'Available',
  reserved: 'Reserved',
};

const stripHtml = (v?: unknown): string => {
  if (!v) return '';
  return String(v)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>\s*<p[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
};

const friendlyMaterialType = (v?: unknown): string => {
  const k = String(v || '').toLowerCase().trim();
  if (k === 'ebook' || k === 'e-book') return 'E-Book';
  if (k === 'pdf') return 'PDF Guide';
  if (k === 'video') return 'Video';
  if (k === 'audio') return 'Audio';
  if (k === 'article') return 'Article';
  return k ? k.charAt(0).toUpperCase() + k.slice(1) : 'Resource';
};

const StatusPill: React.FC<{ value?: string; label?: string }> = ({ value, label }) => {
  const key = String(value || 'draft').toLowerCase().trim();
  const cls = STATE_BADGE[key] || STATE_BADGE[key.replace(/\s+/g, '_')] || 'bg-slate-100 text-slate-700';
  const text = label || HUMAN_STATUS_LABEL[key] || HUMAN_STATUS_LABEL[key.replace(/\s+/g, '_')] || key.replace(/_/g, ' ');
  return (
    <span className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold ${cls}`}>
      {text}
    </span>
  );
};

function friendlyGender(val?: string): string {
  const g = String(val || '').toLowerCase().trim();
  if (g === 'm' || g === 'male') return 'Male';
  if (g === 'f' || g === 'female') return 'Female';
  if (g === 'o' || g === 'other') return 'Other';
  return val || '—';
}

function friendlyBoarding(val?: string): string {
  const b = String(val || '').toLowerCase().trim();
  if (!b || b === 'day' || b === 'day_scholar') return 'Day Scholar';
  if (b === 'boarder' || b === 'boarding' || b === 'full_boarder') return 'Boarder';
  if (b === 'weekly' || b === 'weekly_boarder') return 'Weekly Boarder';
  return b.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function friendlyNationality(student: Record<string, any>): string {
  if (student.nationality__label) return String(student.nationality__label);
  if (student.nationality && isNaN(Number(student.nationality))) return String(student.nationality);
  if (student.citizenship === 'kenyan') return 'Kenyan';
  if (student.citizenship === 'non_kenyan') return 'International';
  return '—';
}

function friendlyChannel(val?: string): string {
  const p = String(val || '').toLowerCase().trim();
  if (p === 'mpesa') return 'M-Pesa';
  if (p === 'bank' || p === 'bank_transfer') return 'Bank Transfer';
  if (p === 'card') return 'Card';
  return val || 'Online Payment';
}

/* -------------------------------------------------------------------------- */
/* 1. MY PROFILE & DIGITAL STUDENT ID CARD                                    */
/* -------------------------------------------------------------------------- */
export const ProfilePortalView: React.FC<PortalViewProps> = ({ student, onEditContact, onOpenDocument }) => {
  const { user, activeChildId } = useErp();
  const isParent = user?.role === 'parent';
  const [partners, setPartners] = useState<any[]>([]);

  useEffect(() => {
    callKw('res.partner', 'search_read', { limit: 20 })
      .then((res) => setPartners(res.records ?? []))
      .catch(() => setPartners([]));
  }, [student?.id, activeChildId]);

  if (!student) {
    return <div className="p-6 text-xs text-slate-500">Student profile not linked to this account.</div>;
  }

  const guardians = partners.filter((p) => p.is_parent || !p.is_student);
  const primaryGuardian = guardians[0];
  const emergencyContactDisplay =
    student.emergency_contact ||
    (primaryGuardian
      ? [primaryGuardian.name, primaryGuardian.phone || primaryGuardian.mobile].filter(Boolean).join(' · ')
      : '—');
  const boardingDisplay = friendlyBoarding(student.boarding_status);

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-5 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-[4px] bg-[var(--oe-brand-primary)] text-white text-xl font-bold flex items-center justify-center shrink-0">
            {String(student.display_name || user?.name || 'S').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {isParent ? 'Student Profile & ID Card' : 'My School Profile'}
            </div>
            <h1 className="text-xl font-bold text-slate-900">{student.display_name || user?.name}</h1>
            <div className="text-slate-600 mt-0.5 flex flex-wrap gap-3">
              <span>Student ID: <strong className="font-mono text-slate-900">{student.gr_no || '—'}</strong></span>
              <span>Campus: <strong>{student.company_id__label || '—'}</strong></span>
              <span>Class: <strong>{student.course_id__label || '—'}</strong></span>
              <span>Group: <strong>{student.batch_id__label || '—'}</strong></span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onEditContact}
            className="px-3.5 py-2 rounded-[4px] border border-[#dee2e6] bg-[#f8f9fa] hover:bg-slate-100 text-slate-800 font-semibold inline-flex items-center gap-1.5"
          >
            <Edit3 size={13} /> {isParent ? 'Edit Guardian Contact' : 'Edit Contact Info'}
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenDocument({
                title: `Student ID Card — ${student.display_name || user?.name}`,
                subtitle: `Student ID: ${student.gr_no || '—'} · ${student.company_id__label || ''}`,
                viewUrl: `/report/html/student_id_card/${student.id}?userId=${user?.id ?? 1}`,
                downloadUrl: `/report/pdf/student_id_card/${student.id}?userId=${user?.id ?? 1}`,
              })
            }
            className="px-3.5 py-2 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
          >
            <Eye size={13} /> View Student ID Card
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-2.5">
          <div className="font-bold text-slate-800 border-b border-slate-100 pb-2 flex items-center gap-1.5">
            <GraduationCap size={14} className="text-[var(--oe-brand-primary)]" /> School &amp; Class Details
          </div>
          {[
            ['Student ID', student.gr_no || '—'],
            ['School Program', student.program_id__label || '—'],
            ['Class / Grade', student.course_id__label || '—'],
            ['Classroom Group', student.batch_id__label || '—'],
            ['Boarding', boardingDisplay],
            ...(boardingDisplay !== 'Day Scholar' || student.house_id__label
              ? [['Boarding House', student.house_id__label || '—']]
              : []),
            ['Library Card', student.library_card_id__label || 'Active'],
          ].map(([k, v]) => (
            <div key={String(k)} className="flex justify-between py-1 border-b border-slate-50 last:border-b-0">
              <span className="text-slate-500">{k}</span>
              <span className="font-medium text-slate-900 text-right">{v}</span>
            </div>
          ))}
        </div>

        <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-2.5">
          <div className="font-bold text-slate-800 border-b border-slate-100 pb-2 flex items-center gap-1.5">
            <User size={14} className="text-[var(--oe-brand-primary)]" /> Personal &amp; Contact Information
          </div>
          {[
            ['Birthday', formatDate(student.birth_date) || '—'],
            ['Gender', friendlyGender(student.gender)],
            ['Nationality', friendlyNationality(student)],
            ['Email Address', student.email || user?.login || '—'],
            ['Phone Number', student.phone || '—'],
            ['Home Address', [student.street, student.city].filter(Boolean).join(', ') || '—'],
            ['Emergency Contact', emergencyContactDisplay],
          ].map(([k, v]) => (
            <div key={String(k)} className="flex justify-between py-1 border-b border-slate-50 last:border-b-0">
              <span className="text-slate-500">{k}</span>
              <span className="font-medium text-slate-900 text-right">{v}</span>
            </div>
          ))}
          <div className="pt-2 text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-[4px] p-2.5">
            You can update phone, email, or home address anytime. Ask the School Office if any school record needs correcting.
          </div>
        </div>
      </div>

      {guardians.length > 0 && (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden">
          <div className="px-4 py-2.5 bg-[#f8f9fa] border-b border-[#dee2e6] font-bold text-slate-800">
            Parent &amp; Guardian Contacts ({guardians.length})
          </div>
          <div className="divide-y divide-slate-100">
            {guardians.map((p) => (
              <div key={p.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{p.name}</div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-3 mt-0.5">
                    {p.email && <span className="inline-flex items-center gap-1"><Mail size={11} /> {p.email}</span>}
                    {(p.phone || p.mobile) && <span className="inline-flex items-center gap-1"><Phone size={11} /> {p.phone || p.mobile}</span>}
                    {(p.street || p.city) && <span className="inline-flex items-center gap-1"><MapPin size={11} /> {[p.street, p.city].filter(Boolean).join(', ')}</span>}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-[4px] bg-slate-100 text-slate-600 font-semibold text-[10.5px]">
                  Parent / Guardian
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. MY TIMETABLE (MON-FRI WEEKLY STREAM SCHEDULE)                           */
/* -------------------------------------------------------------------------- */
const DAYS = [
  { key: 'monday', label: 'Monday' },
  { key: 'tuesday', label: 'Tuesday' },
  { key: 'wednesday', label: 'Wednesday' },
  { key: 'thursday', label: 'Thursday' },
  { key: 'friday', label: 'Friday' },
];

export const TimetablePortalView: React.FC<PortalViewProps> = ({ student, portalData }) => {
  const { user, activeChildId } = useErp();
  const isParent = user?.role === 'parent';
  const allChildrenMode = Boolean(portalData?.allChildrenMode);
  const childFirst = student?.first_name || String(student?.display_name || '').split(/\s+/)[0] || 'Child';
  const [sessions, setSessions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    callKw('op.session', 'search_read', { limit: 200 })
      .then((res) => setSessions(res.records ?? []))
      .catch(() => setSessions([]))
      .finally(() => setLoading(false));
  }, [student?.id, activeChildId]);

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <CalendarClock size={16} className="text-[var(--oe-brand-primary)]" />
            {isParent
              ? allChildrenMode
                ? 'Family Weekly Timetable'
                : `${childFirst}'s Class Schedule`
              : 'My Class Schedule'}
          </h1>
          <p className="text-slate-500 mt-0.5">
            {allChildrenMode
              ? `All linked children (${sessions.length} ${sessions.length === 1 ? 'class' : 'classes'})`
              : `${student?.course_id__label || 'Class'} · ${student?.batch_id__label || 'Stream'} (${sessions.length} ${sessions.length === 1 ? 'class' : 'classes'})`}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading timetable...</div>
      ) : sessions.length === 0 ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">No classes scheduled for your stream yet.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          {DAYS.map((day, dayIdx) => {
            const daySessions = sessions
              .filter((s) => {
                const rawDay = String(s.days || '').trim().toLowerCase();
                if (rawDay) return rawDay === day.key || rawDay.startsWith(day.key.slice(0, 3));
                if (s.start_datetime) {
                  const wd = new Date(String(s.start_datetime)).getDay(); // 1=Mon..5=Fri
                  return wd === dayIdx + 1;
                }
                return dayIdx === 0;
              })
              .sort((a, b) => String(a.timing_slot || a.start_datetime || '').localeCompare(String(b.timing_slot || b.start_datetime || '')));
            return (
              <div key={day.key} className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden flex flex-col">
                <div className="px-3 py-2 bg-[#f8f9fa] border-b border-[#dee2e6] font-bold text-slate-800 flex items-center justify-between">
                  <span>{day.label}</span>
                  <span className="text-[10.5px] font-normal text-slate-500">{daySessions.length}</span>
                </div>
                <div className="p-2.5 space-y-2 flex-1">
                  {daySessions.length === 0 ? (
                    <div className="text-[11px] text-slate-400 py-4 text-center">No classes</div>
                  ) : daySessions.map((s) => (
                    <div key={s.id} className="p-2.5 rounded-[4px] border border-slate-200 bg-slate-50/70 space-y-1">
                      <div className="font-mono text-[10.5px] font-semibold text-[var(--oe-brand-primary)]">
                        {s.timing_slot || s.timing || formatDateTime(s.start_datetime)}
                      </div>
                      <div className="font-bold text-slate-900 leading-snug">{s.subject_id__label || s.name}</div>
                      <div className="text-[11px] text-slate-600">{s.faculty_id__label || 'Teacher TBA'}</div>
                      {s.classroom_id__label && (
                        <div className="text-[10.5px] text-slate-500">Room: {s.classroom_id__label}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. MY ASSIGNMENTS (READ-ONLY MARKS + SAFE STUDENT SUBMISSION MODAL)        */
/* -------------------------------------------------------------------------- */
export const AssignmentsPortalView: React.FC<PortalViewProps> = ({ student, portalData, onRefreshPortal }) => {
  const { user, activeChildId, showToast } = useErp();
  const isParent = user?.role === 'parent';
  const allChildrenMode = Boolean(portalData?.allChildrenMode);
  const childFirst = student?.first_name || String(student?.display_name || '').split(/\s+/)[0] || 'Child';
  const [items, setItems] = useState<any[]>([]);
  const [assignmentMap, setAssignmentMap] = useState<Map<number, any>>(new Map());
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | 'pending' | 'submitted'>('all');
  const [submittingRow, setSubmittingRow] = useState<any | null>(null);
  const [submissionText, setSubmissionText] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoading(true);
    Promise.all([
      callKw('op.assignment.sub.line', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('op.assignment', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
    ])
      .then(([subs, asgs]) => {
        setItems(subs.records ?? []);
        setAssignmentMap(new Map((asgs.records ?? []).map((a: any) => [Number(a.id), a])));
      })
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [student?.id, activeChildId]);

  const pendingItems = items.filter((it) => it.state === 'draft' || it.state === 'change');
  const submittedItems = items.filter((it) => it.state !== 'draft' && it.state !== 'change');
  const filtered = tab === 'pending' ? pendingItems : tab === 'submitted' ? submittedItems : items;

  const handleSubmitWork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submittingRow || isParent) return;
    setSaving(true);
    try {
      await callKw('op.assignment.sub.line', 'write', {
        id: submittingRow.id,
        vals: { description: submissionText.trim() },
      });
      await callKw('op.assignment.sub.line', 'act_submit', { id: submittingRow.id });
      showToast('Homework handed in for your teacher to mark!');
      setSubmittingRow(null);
      setSubmissionText('');
      load();
      onRefreshPortal();
    } catch (err: any) {
      showToast(err?.message || 'Submission failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ClipboardList size={16} className="text-[var(--oe-brand-primary)]" />
            {isParent
              ? allChildrenMode
                ? 'Family Homework & Assignments'
                : `${childFirst}'s Homework & Assignments`
              : 'My Homework & Assignments'}
          </h1>
          <p className="text-slate-500 mt-0.5">
            {isParent
              ? 'Monitor homework instructions, submission status, and teacher feedback (students submit work from their own account).'
              : 'See your homework instructions, hand in your work, and read your teacher\'s feedback.'}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {([
            ['all', `All (${items.length})`],
            ['pending', `To Do (${pendingItems.length})`],
            ['submitted', `Handed In (${submittedItems.length})`],
          ] as const).map(([k, lbl]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === k ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-slate-500">Loading homework...</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-slate-500">
            {tab === 'pending'
              ? 'All caught up! No homework due right now.'
              : tab === 'submitted'
              ? 'No homework handed in yet.'
              : 'No homework has been assigned yet.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((a) => {
              const parentAsg = assignmentMap.get(Number(a.assignment_id));
              const canSubmit = !isParent && (a.state === 'draft' || a.state === 'change');
              const maxMarks = Number(parentAsg?.marks || 100);
              const earnedMarks = a.obtained_mark ?? a.marks;
              return (
                <div key={a.id} className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-slate-50/50">
                  <div className="space-y-2 flex-1 min-w-[240px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{a.assignment_id__label || parentAsg?.name || `Homework #${a.id}`}</span>
                      <StatusPill value={a.state} />
                      {isParent && allChildrenMode && a.student_id__label && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-sky-50 border border-sky-200 text-sky-800 text-[10.5px] font-semibold">
                          {a.student_id__label}
                        </span>
                      )}
                      {parentAsg?.subject_id__label && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-slate-100 text-slate-600 text-[10.5px] font-semibold">
                          {parentAsg.subject_id__label}
                        </span>
                      )}
                    </div>
                    {parentAsg?.description && (
                      <div className="text-slate-600 leading-relaxed">
                        <span className="font-semibold text-slate-700">Instructions: </span>
                        {stripHtml(parentAsg.description)}
                      </div>
                    )}
                    {a.description && (
                      <div className="text-slate-700 bg-slate-50 border border-slate-200 rounded-[4px] p-2.5">
                        <span className="text-[10.5px] font-semibold uppercase text-slate-400 block mb-0.5">
                          {isParent ? "Child's Submission" : 'Your Submission'}
                        </span>
                        {a.description}
                      </div>
                    )}
                    {a.note && (
                      <div className="text-slate-700 bg-emerald-50/60 border border-emerald-200 rounded-[4px] p-2.5">
                        <span className="text-[10.5px] font-semibold uppercase text-emerald-700 block mb-0.5">Teacher Feedback</span>
                        {a.note}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 pt-0.5 flex flex-wrap gap-4">
                      {parentAsg?.submission_date && <span>Due Date: <strong className="text-slate-700">{formatDate(parentAsg.submission_date)}</strong></span>}
                      {a.submission_date && <span>Handed In: <strong className="text-slate-700">{formatDate(a.submission_date)}</strong></span>}
                      <span>
                        Score:{' '}
                        <strong className="text-slate-900">
                          {earnedMarks !== undefined && earnedMarks !== null ? `${earnedMarks} / ${maxMarks}` : 'Pending'}
                        </strong>
                      </span>
                    </div>
                  </div>
                  {canSubmit && (
                    <div className="shrink-0">
                      <button
                        onClick={() => {
                          setSubmittingRow(a);
                          setSubmissionText(a.description || '');
                        }}
                        className="px-3.5 py-2 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
                      >
                        <Send size={13} /> Submit Work
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {submittingRow && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitWork} className="bg-white rounded-[4px] border border-[#dee2e6] max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-sm text-slate-900">Submit Assignment — {submittingRow.assignment_id__label}</h3>
              <button type="button" onClick={() => setSubmittingRow(null)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Your Answer / Work Notes or Document Link *</span>
              <textarea
                required
                rows={5}
                value={submissionText}
                onChange={(e) => setSubmissionText(e.target.value)}
                placeholder="Write your submission response or paste your shared coursework link..."
                className="w-full p-2.5 border border-slate-300 rounded-[4px] focus:outline-none focus:border-[var(--oe-brand-primary)]"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSubmittingRow(null)} className="px-3.5 py-1.5 rounded-[4px] border border-slate-300 text-slate-700">Cancel</button>
              <button disabled={saving} type="submit" className="px-4 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold">
                {saving ? 'Submitting...' : 'Submit for Grading'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. MY ATTENDANCE (READ-ONLY DAILY ROLL-CALL LOG)                           */
/* -------------------------------------------------------------------------- */
export const AttendancePortalView: React.FC<PortalViewProps> = ({ student, portalData }) => {
  const { user, activeChildId } = useErp();
  const isParent = user?.role === 'parent';
  const allChildrenMode = Boolean(portalData?.allChildrenMode);
  const childFirst = student?.first_name || String(student?.display_name || '').split(/\s+/)[0] || 'Child';
  const [lines, setLines] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    callKw('op.attendance.line', 'search_read', { limit: 200 })
      .then((res) => setLines(res.records ?? []))
      .catch(() => setLines([]))
      .finally(() => setLoading(false));
  }, [student?.id, activeChildId]);

  const bd = portalData?.attendanceBreakdown ?? { present: 0, absent: 0, leave: 0, late: 0 };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3">
        <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <UserCheck size={16} className="text-[var(--oe-brand-primary)]" />
          {isParent ? (allChildrenMode ? 'Family Attendance' : `${childFirst}'s Attendance`) : 'My Attendance'}
        </h1>
        <p className="text-slate-500 mt-0.5">
          {isParent
            ? 'Monitor daily school roll-call attendance and check-in history.'
            : 'Track your school attendance days and daily check-in history.'}
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          ['Present', bd.present, 'text-emerald-700', 'border-t-emerald-600'],
          ['Late', bd.late, 'text-slate-700', 'border-t-slate-500'],
          ['Excused', bd.leave, 'text-amber-700', 'border-t-amber-500'],
          ['Absent', bd.absent, 'text-rose-700', 'border-t-rose-600'],
        ].map(([lbl, cnt, tone, border]) => (
          <div key={String(lbl)} className={`bg-white border border-[#dee2e6] border-t-[3px] ${border} rounded-[4px] p-3.5`}>
            <div className="text-slate-500">{lbl}</div>
            <div className={`text-2xl font-bold mt-1 ${tone}`}>{cnt}</div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden">
        <div className="px-4 py-2.5 bg-[#f8f9fa] border-b border-[#dee2e6] font-bold text-slate-800 flex items-center gap-2">
          <UserCheck size={14} className="text-[var(--oe-brand-primary)]" />
          Daily Attendance Log ({lines.length})
        </div>
        {loading ? (
          <div className="p-8 text-center text-slate-500">Loading attendance records...</div>
        ) : lines.length === 0 ? (
          <div className="p-8 text-center text-slate-500">No attendance entries recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                {isParent && allChildrenMode && <th className="px-4 py-2 font-semibold">Child</th>}
                <th className="px-4 py-2 font-semibold">Date</th>
                <th className="px-4 py-2 font-semibold">Status</th>
                <th className="px-4 py-2 font-semibold">Remark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((l) => {
                const status = l.present ? 'Present' : l.late ? 'Late' : l.excused ? 'Excused' : l.absent ? 'Absent' : 'Recorded';
                const tone = l.present
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : l.late
                  ? 'bg-slate-100 text-slate-700'
                  : l.excused
                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200';
                return (
                  <tr key={l.id} className="hover:bg-slate-50">
                    {isParent && allChildrenMode && <td className="px-4 py-2.5 font-semibold text-slate-800">{l.student_id__label || '—'}</td>}
                    <td className="px-4 py-2.5 font-medium text-slate-900">{formatDate(l.attendance_date) || '—'}</td>
                    <td className="px-4 py-2.5"><span className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold ${tone}`}>{status}</span></td>
                    <td className="px-4 py-2.5 text-slate-600">{l.remark || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. MY FEES & PAYMENTS (INVOICES + OWN PAYMENT RECEIPTS)                    */
/* -------------------------------------------------------------------------- */
export const FeesPortalView: React.FC<PortalViewProps & { initialTab?: 'invoices' | 'payments' }> = ({
  student,
  portalData,
  onPayInvoice,
  onOpenDocument,
  initialTab = 'invoices',
}) => {
  const { currencyCode, user, activeChildId } = useErp();
  const isParent = user?.role === 'parent';
  const allChildrenMode = Boolean(portalData?.allChildrenMode);
  const childrenCount = Array.isArray(portalData?.children) ? portalData.children.length : 0;
  const [tab, setTab] = useState<'invoices' | 'payments'>(initialTab);
  const [payments, setPayments] = useState<any[]>([]);
  const invoices: any[] = (portalData?.invoices ?? []).filter(
    (m: any) => m.move_type === 'out_invoice' || m.move_type === 'out_refund' || !m.move_type,
  );

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    callKw('payment.transaction', 'search_read', { limit: 100 })
      .then((res) => setPayments(res.records ?? []))
      .catch(() => setPayments([]));
  }, [student?.id, activeChildId, portalData]);

  const billInvoices = invoices.filter((i) => i.move_type !== 'out_refund');
  const totalBilled = billInvoices.reduce((s, i) => s + Number(i.amount_total || 0), 0);
  const rawDue = billInvoices.reduce((s, i) => s + Number(i.payment_state === 'paid' ? 0 : (i.amount_residual ?? i.amount_total ?? 0)), 0);
  const activeChildMeta = Array.isArray(portalData?.children)
    ? portalData.children.find((c: any) => Number(c.id) === Number(student?.id))
    : null;
  const creditBalance = allChildrenMode
    ? Number(portalData?.familySummary?.totalCredit ?? 0)
    : Number(activeChildMeta?.creditBalance ?? 0);
  const totalDue = allChildrenMode
    ? Number(portalData?.familySummary?.totalDue ?? rawDue)
    : Math.max(0, rawDue - creditBalance);

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="text-slate-500">{isParent && allChildrenMode ? 'Family Total Billed' : 'Total Billed'}</div>
            <div className="text-lg font-bold font-mono text-slate-900">{formatMoney(totalBilled, currencyCode)}</div>
          </div>
          <div>
            <div className="text-slate-500">{isParent && allChildrenMode ? 'Family Outstanding Balance' : 'Outstanding Balance'}</div>
            <div className={`text-lg font-bold font-mono ${totalDue > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {formatMoney(totalDue, currencyCode)}
            </div>
          </div>
          {creditBalance > 0 && (
            <div>
              <div className="text-slate-500">Advance Credit Carry-Forward</div>
              <div className="text-lg font-bold font-mono text-emerald-700">
                {formatMoney(creditBalance, currencyCode)} CR
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isParent && childrenCount > 1 && (
            <button
              type="button"
              onClick={() =>
                onOpenDocument({
                  title: 'Consolidated Family Fee Statement',
                  subtitle: `${portalData?.parent?.name || user?.name} · ${childrenCount} Linked Children`,
                  viewUrl: `/api/v1/portal/family-fee-statement?userId=${user?.id ?? 1}&embedded=1`,
                  downloadUrl: `/api/v1/portal/family-fee-statement?userId=${user?.id ?? 1}&download=1`,
                })
              }
              className="px-3 py-1.5 rounded-[4px] border border-[var(--oe-brand-primary)] bg-[var(--oe-surface-pale-blue)] hover:bg-sky-100 text-[var(--oe-brand-primary)] font-semibold inline-flex items-center gap-1.5"
            >
              <FileText size={13} /> Family Statement
            </button>
          )}
          {student?.id && !allChildrenMode && (
            <button
              type="button"
              onClick={() =>
                onOpenDocument({
                  title: 'Student Running Fee Statement',
                  subtitle: `${student.display_name || user?.name} · ${student.gr_no || ''}`,
                  viewUrl: `/report/html/student_fee_statement/${student.id}?userId=${user?.id ?? 1}`,
                  downloadUrl: `/report/pdf/student_fee_statement/${student.id}?userId=${user?.id ?? 1}`,
                })
              }
              className="px-3 py-1.5 rounded-[4px] border border-[#dee2e6] bg-[#f8f9fa] hover:bg-slate-100 text-slate-800 font-semibold inline-flex items-center gap-1.5"
            >
              <Eye size={13} /> View Fee Statement
            </button>
          )}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setTab('invoices')}
              className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'invoices' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700'}`}
            >
              Invoices ({invoices.length})
            </button>
            <button
              onClick={() => setTab('payments')}
              className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'payments' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700'}`}
            >
              Receipts ({payments.length})
            </button>
          </div>
        </div>
      </div>

      {isParent && (
        <div className="bg-[#f8f9fa] border border-[#dee2e6] rounded-[4px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-700">
          <div className="flex flex-wrap items-center gap-2">
            <Smartphone size={14} className="text-emerald-700 shrink-0" />
            <span>
              <strong>M-Pesa Paybill:</strong> <span className="font-mono font-bold text-slate-900">522522</span>
            </span>
            <span className="text-slate-300">|</span>
            <span>
              <strong>Account Ref:</strong>{' '}
              <span className="font-mono font-bold text-[var(--oe-brand-primary)]">
                {allChildrenMode ? "Child's GR No (e.g. OAN/2026/0001)" : (student?.gr_no || '—')}
              </span>
            </span>
          </div>
          <span className="text-slate-500">M-Pesa Express, KCB Buni Bank Transfer &amp; Pesapal Card accepted (partial installments supported)</span>
        </div>
      )}

      {tab === 'invoices' ? (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
          {invoices.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No fee invoices issued yet.</div>
          ) : (
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Invoice</th>
                  {isParent && allChildrenMode && <th className="px-3 py-2.5 font-semibold">Child</th>}
                  <th className="px-3 py-2.5 font-semibold">Description</th>
                  <th className="px-3 py-2.5 font-semibold hidden lg:table-cell">Due Date</th>
                  <th className="px-3 py-2.5 font-semibold text-right hidden md:table-cell">Total</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Balance</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((inv) => {
                  const isCn = inv.move_type === 'out_refund';
                  const due = isCn ? 0 : (inv.payment_state === 'paid' ? 0 : Number(inv.amount_residual ?? inv.amount_total ?? 0));
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">{inv.name}</td>
                      {isParent && allChildrenMode && (
                        <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{inv.student_id__label || '—'}</td>
                      )}
                      <td className="px-3 py-2.5 text-slate-700 max-w-[240px]">
                        <div className="leading-snug">{inv.line_description || inv.fee_category || (isCn ? 'Bursary / Credit Note' : 'School Fees')}</div>
                        <div className="text-[10.5px] text-slate-400 lg:hidden">Due {formatDate(inv.invoice_date_due) || '—'}</div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap hidden lg:table-cell">{formatDate(inv.invoice_date_due) || '—'}</td>
                      <td className={`px-3 py-2.5 text-right font-mono whitespace-nowrap hidden md:table-cell ${isCn ? 'text-emerald-700 font-semibold' : ''}`}>
                        {isCn ? '-' : ''}{formatMoney(inv.amount_total, currencyCode)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold whitespace-nowrap">{formatMoney(due, currencyCode)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {isCn ? <StatusPill value="done" label="Credit / Bursary" /> : <StatusPill value={inv.payment_state || inv.state} />}
                      </td>
                      <td className="px-3 py-2.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDocument({
                              title: `${isCn ? 'Credit Note' : 'Fee Invoice'} — ${inv.name}`,
                              subtitle: inv.line_description || inv.fee_category || 'School Fees',
                              viewUrl: `/report/html/invoice_pdf/${inv.id}?userId=${user?.id ?? 1}`,
                              downloadUrl: `/report/pdf/invoice_pdf/${inv.id}?userId=${user?.id ?? 1}`,
                            })
                          }
                          className="text-[var(--oe-brand-primary)] font-semibold hover:underline inline-flex items-center gap-1"
                        >
                          <Eye size={12} /> View
                        </button>
                        {!isCn && due > 0 && isParent && (
                          <button
                            onClick={() => onPayInvoice(inv)}
                            className="px-2.5 py-1 rounded-[4px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
                          >
                            <Smartphone size={11} /> Pay
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
          {payments.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No online payment receipts recorded yet.</div>
          ) : (
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  {isParent && allChildrenMode && <th className="px-3 py-2.5 font-semibold">Child</th>}
                  <th className="px-3 py-2.5 font-semibold">Date</th>
                  <th className="px-3 py-2.5 font-semibold">Reference / Receipt</th>
                  <th className="px-3 py-2.5 font-semibold">Channel</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Amount</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    {isParent && allChildrenMode && (
                      <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{p.student_id__label || '—'}</td>
                    )}
                    <td className="px-3 py-2.5 text-slate-600">{formatDateTime(p.date) || '—'}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">{p.mpesa_receipt || p.reference}</td>
                    <td className="px-3 py-2.5 text-slate-700 font-medium">{friendlyChannel(p.provider)}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold">{formatMoney(p.amount, currencyCode)}</td>
                    <td className="px-3 py-2.5"><StatusPill value={p.state} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 6. MY GRADES, EXAMS, QUIZZES & CERTIFICATES (READ-ONLY)                    */
/* -------------------------------------------------------------------------- */
export const AcademicsPortalView: React.FC<PortalViewProps & { initialTab?: 'grades' | 'exams' | 'quizzes' | 'certificates' }> = ({
  student,
  portalData,
  initialTab = 'grades',
  onOpenDocument,
}) => {
  const { navigate, user, activeChildId } = useErp();
  const isParent = user?.role === 'parent';
  const allChildrenMode = Boolean(portalData?.allChildrenMode);
  const childFirst = student?.first_name || String(student?.display_name || '').split(/\s+/)[0] || 'Child';
  const [tab, setTab] = useState<'grades' | 'exams' | 'quizzes' | 'certificates'>(initialTab);
  const [grades, setGrades] = useState<any[]>([]);
  const [gradeLines, setGradeLines] = useState<any[]>([]);
  const [exams, setExams] = useState<any[]>([]);
  const [examScores, setExamScores] = useState<any[]>([]);
  const [quizResults, setQuizResults] = useState<any[]>([]);
  const [achievements, setAchievements] = useState<any[]>([]);
  const [completedCourses, setCompletedCourses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => { setTab(initialTab); }, [initialTab]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      callKw('gradebook.gradebook', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('gradebook.line', 'search_read', { limit: 200 }).catch(() => ({ records: [] })),
      callKw('op.exam', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('op.exam.attendees', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('op.quiz.result', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('op.achievement', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('op.course.enrollment', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
    ]).then(([g, gl, e, ea, q, a, enr]) => {
      setGrades(g.records ?? []);
      setGradeLines(gl.records ?? []);
      setExams(e.records ?? []);
      setExamScores(ea.records ?? []);
      setQuizResults(q.records ?? []);
      setAchievements(a.records ?? []);
      setCompletedCourses((enr.records ?? []).filter((x: any) => x.state === 'done'));
    }).finally(() => setLoading(false));
  }, [student?.id, activeChildId]);

  const examAttendeeByExam = new Map<number, any>(examScores.map((ea) => [Number(ea.exam_id), ea]));

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Award size={16} className="text-[var(--oe-brand-primary)]" />
            {isParent
              ? allChildrenMode
                ? 'Family Grades, Exams & Awards'
                : `${childFirst}'s Grades, Exams & Awards`
              : 'My Grades, Exams & Awards'}
          </h1>
          <p className="text-slate-500 mt-0.5">
            {isParent
              ? 'Review published report cards, exam scores, quiz attempts, and school awards.'
              : 'View your report cards, exam scores, quiz attempts, and certificates.'}
          </p>
        </div>
        {!isParent && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => navigate({ area: 'public', publicPath: '/online-exams' })}
              className="px-3 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
            >
              <CheckCircle2 size={13} /> Take Online Quiz
            </button>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-2.5 flex flex-wrap items-center gap-1">
        {([
          ['grades', `Report Cards (${grades.length})`],
          ['exams', `Exam Schedule (${exams.length})`],
          ['quizzes', `Quiz History (${quizResults.length})`],
          ['certificates', `Certificates (${achievements.length + completedCourses.length})`],
        ] as const).map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === k ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading your grades and awards...</div>
      ) : tab === 'grades' && (
        <div className="space-y-4">
          {grades.length === 0 ? (
            <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">No published report cards yet.</div>
          ) : grades.map((g) => {
            const subLines = gradeLines.filter((l) => Number(l.gradebook_id) === Number(g.id));
            return (
              <div key={g.id} className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden">
                <div className="px-4 py-3 bg-[#f8f9fa] border-b border-[#dee2e6] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{g.name}</span>
                      <StatusPill value={g.state} />
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {isParent && allChildrenMode && g.student_id__label ? `${g.student_id__label} · ` : ''}
                      {g.course_id__label || 'Class'} · Overall: <strong className="text-slate-900">{Number(g.percentage || 0).toFixed(1)}%</strong> ·{' '}
                      {/exceeding|meeting|expected|emerging|approaching/i.test(String(g.grade || ''))
                        ? <>CBC / Primary Band: <strong className="text-[var(--oe-brand-primary)]">{g.grade}</strong></>
                        : <>Grade <strong className="text-[var(--oe-brand-primary)]">{g.grade || '—'}</strong> (9–1 Scale)</>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDocument({
                        title: `Report Card — ${g.name}`,
                        subtitle: `${g.course_id__label || 'My Class'} · Overall ${Number(g.percentage || 0).toFixed(1)}% (Grade ${g.grade || '—'})`,
                        viewUrl: `/report/html/official_transcript/${g.id}?userId=${user?.id ?? 1}`,
                        downloadUrl: `/report/pdf/official_transcript/${g.id}?userId=${user?.id ?? 1}`,
                      })
                    }
                    className="px-3 py-1.5 rounded-[4px] border border-[#dee2e6] bg-white hover:bg-slate-100 text-slate-800 font-semibold inline-flex items-center gap-1.5"
                  >
                    <Eye size={13} /> View Report Card
                  </button>
                </div>
                {subLines.length > 0 && (
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Subject</th>
                        <th className="px-4 py-2 font-semibold">Assessment</th>
                        <th className="px-4 py-2 font-semibold text-right">Score %</th>
                        <th className="px-4 py-2 font-semibold">Grade</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {subLines.map((ln) => (
                        <tr key={ln.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2 font-semibold text-slate-900">{ln.subject_id__label || 'Subject'}</td>
                          <td className="px-4 py-2 text-slate-600">{ln.assignment_name || 'Term Assessment'}</td>
                          <td className="px-4 py-2 text-right font-mono font-semibold">{Number(ln.calculated_score ?? 0).toFixed(1)}%</td>
                          <td className="px-4 py-2 font-bold text-[var(--oe-brand-primary)]">{ln.final_grade || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && tab === 'exams' && (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
          {exams.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No exams scheduled yet.</div>
          ) : (
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Exam</th>
                  <th className="px-4 py-2.5 font-semibold">Subject</th>
                  <th className="px-4 py-2.5 font-semibold">Room</th>
                  <th className="px-4 py-2.5 font-semibold">Date &amp; Time</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{isParent ? "Child's Score" : 'Your Score'}</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {exams.map((ex) => {
                  const att = examAttendeeByExam.get(Number(ex.id));
                  return (
                    <tr key={ex.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{ex.name}</td>
                      <td className="px-4 py-2.5 text-slate-700">{ex.subject_id__label || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-600">{att?.room_id__label || ex.room_id__label || 'TBA'}</td>
                      <td className="px-4 py-2.5 text-slate-600">{formatDateTime(ex.start_time) || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                        {att && att.marks !== undefined && att.marks !== null
                          ? `${att.marks} / ${ex.total_marks ?? 100}${att.grade ? ` (Grade ${att.grade})` : ''}`
                          : `Out of ${ex.total_marks ?? 100}`}
                      </td>
                      <td className="px-4 py-2.5"><StatusPill value={ex.state} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {!loading && tab === 'quizzes' && (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
          {quizResults.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No online quiz attempts recorded yet.</div>
          ) : (
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Attempt</th>
                  <th className="px-4 py-2.5 font-semibold">Quiz</th>
                  <th className="px-4 py-2.5 font-semibold">Date</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Marks</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Score %</th>
                  <th className="px-4 py-2.5 font-semibold">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quizResults.map((qr, idx) => {
                  const pct = Math.round(Number(qr.score || 0));
                  const isPending = qr.state === 'submit' || qr.state === 'asses';
                  const passed = pct >= 50;
                  return (
                    <tr key={qr.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-500">#{idx + 1}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{qr.quiz_id__label || qr.name}</td>
                      <td className="px-4 py-2.5 text-slate-600">{formatDateTime(qr.submit_date) || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{qr.received_marks ?? 0} / {qr.total_marks ?? 0}</td>
                      <td className={`px-4 py-2.5 text-right font-mono font-bold ${isPending ? 'text-amber-700' : passed ? 'text-emerald-700' : 'text-rose-700'}`}>{pct}%</td>
                      <td className="px-4 py-2.5">
                        {isPending ? (
                          <StatusPill value="assess" label="Teacher Review" />
                        ) : passed ? (
                          <StatusPill value="done" label="Passed" />
                        ) : (
                          <StatusPill value="reject" label="Needs Another Try" />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {!loading && tab === 'certificates' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {completedCourses.map((enr) => (
            <div key={`lms-${enr.id}`} className="bg-white border border-[#dee2e6] border-l-4 border-l-emerald-600 rounded-[4px] p-4 flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-bold uppercase text-emerald-700 flex items-center gap-1">
                  <Award size={13} /> Course Completion Certificate
                </div>
                <div className="font-bold text-sm text-slate-900">{enr.course_id__label || `Course #${enr.course_id}`}</div>
                <div className="text-slate-500">Completed on {formatDate(enr.completion_date) || 'Verified'} · 100% Progress</div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenDocument({
                      title: `Course Completion Certificate — ${enr.course_id__label || `Course #${enr.course_id}`}`,
                      subtitle: `Completed on ${formatDate(enr.completion_date) || 'Verified'}`,
                      viewUrl: `/api/v1/portal/certificate/${enr.id}?userId=${user?.id ?? 1}&embedded=1`,
                      downloadUrl: `/api/v1/portal/certificate/${enr.id}?userId=${user?.id ?? 1}&download=1`,
                    })
                  }
                  className="inline-flex items-center gap-1.5 text-[var(--oe-brand-primary)] font-semibold hover:underline pt-1"
                >
                  <Eye size={12} /> View Certificate
                </button>
              </div>
              <StatusPill value="done" label="Certified" />
            </div>
          ))}
          {achievements.map((ach) => (
            <div key={`ach-${ach.id}`} className="bg-white border border-[#dee2e6] border-l-4 border-l-[var(--oe-brand-primary)] rounded-[4px] p-4 space-y-1">
              <div className="text-[10.5px] font-bold uppercase text-[var(--oe-brand-primary)] flex items-center gap-1">
                <Award size={13} /> {ach.achievement_type_id__label || 'School Achievement'}
              </div>
              <div className="font-bold text-sm text-slate-900">{ach.description || 'Honor & Recognition'}</div>
              <div className="text-slate-500">Awarded {formatDate(ach.achievement_date) || '—'}</div>
            </div>
          ))}
          {completedCourses.length === 0 && achievements.length === 0 && (
            <div className="md:col-span-2 p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">
              Complete all lessons in a course or earn a school award to see your certificates here.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 7. SELF-SERVICE REQUESTS & NOTICES HUB (SAFE STUDENT-ONLY CREATION MODALS) */
/* -------------------------------------------------------------------------- */
export const RequestsPortalView: React.FC<PortalViewProps & { initialTab?: 'leave' | 'grievance' | 'course_change' }> = ({
  student,
  portalData,
  onRefreshPortal,
  initialTab = 'leave',
}) => {
  const { user, activeChildId, showToast } = useErp();
  const isParent = user?.role === 'parent';
  const childrenList: any[] = Array.isArray(portalData?.children) ? portalData.children : [];
  const [tab, setTab] = useState<'leave' | 'grievance' | 'course_change'>(initialTab);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [grievances, setGrievances] = useState<any[]>([]);
  const [grievanceCats, setGrievanceCats] = useState<any[]>([]);
  const [courseChanges, setCourseChanges] = useState<any[]>([]);
  const [courses, setCourses] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [targetStudentId, setTargetStudentId] = useState<string>(String(student?.id ?? childrenList[0]?.id ?? ''));

  const [leaveForm, setLeaveForm] = useState({ leave_type: '', start_date: new Date().toISOString().slice(0, 10), end_date: new Date().toISOString().slice(0, 10), duration: 1, description: '' });
  const [grievanceForm, setGrievanceForm] = useState({ subject: '', grievance_category_id: '', description: '' });
  const [ccForm, setCcForm] = useState({ to_course_id: '', reason_to_change: '' });

  useEffect(() => { setTab(initialTab); }, [initialTab]);
  useEffect(() => {
    if (student?.id) setTargetStudentId(String(student.id));
    else if (childrenList[0]?.id) setTargetStudentId(String(childrenList[0].id));
  }, [student?.id, activeChildId]);

  const load = () => {
    setLoading(true);
    Promise.all([
      callKw('student.leave.request', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('student.leave.type', 'search_read', { limit: 50 }).catch(() => ({ records: [] })),
      callKw('grievance', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('grievance.category', 'search_read', { limit: 50 }).catch(() => ({ records: [] })),
      callKw('op.student.course.change.req', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('op.course', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
    ]).then(([lv, lvt, gr, grc, cc, crs]) => {
      const allCourses: any[] = crs.records ?? [];
      const curCid = student?.course_id ? Number(student.course_id) : 0;
      const curCourse = allCourses.find((c) => Number(c.id) === curCid);
      const isSecondary = /year\s*(7|8|9|10|11|12|13)|igcse|a-level|btec|secondary|high/i.test(String(curCourse?.name || student?.course_id__label || ''));
      const eligibleCourses = allCourses.filter((c) => {
        if (curCid && Number(c.id) === curCid) return false;
        if (isSecondary && /reception|eyfs|nursery|year\s*[1-6]\b|primary/i.test(String(c.name || ''))) return false;
        return true;
      });
      setLeaves(lv.records ?? []);
      setLeaveTypes(lvt.records ?? []);
      setGrievances(gr.records ?? []);
      setGrievanceCats(grc.records ?? []);
      setCourseChanges(cc.records ?? []);
      setCourses(eligibleCourses);
      if (lvt.records?.[0]) setLeaveForm((p) => ({ ...p, leave_type: p.leave_type || String(lvt.records[0].id) }));
      if (grc.records?.[0]) setGrievanceForm((p) => ({ ...p, grievance_category_id: p.grievance_category_id || String(grc.records[0].id) }));
      if (eligibleCourses[0]) setCcForm((p) => ({ ...p, to_course_id: p.to_course_id || String(eligibleCourses[0].id) }));
    }).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [student?.id, activeChildId]);

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const chosenStudentId = isParent && targetStudentId ? Number(targetStudentId) : undefined;
    try {
      if (tab === 'leave') {
        const res = await callKw('student.leave.request', 'web_save', {
          vals: {
            ...(chosenStudentId ? { student_id: chosenStudentId } : {}),
            leave_type: Number(leaveForm.leave_type),
            start_date: `${leaveForm.start_date} 08:00:00`,
            end_date: `${leaveForm.end_date} 16:00:00`,
            duration: Number(leaveForm.duration || 1),
            description: leaveForm.description.trim(),
          },
        });
        if (res.record?.id) {
          await callKw('student.leave.request', 'action_confirm', { id: res.record.id }).catch(() => {});
        }
        showToast('Absence note sent to the school for approval.');
        setLeaveForm((p) => ({ ...p, description: '' }));
      } else if (tab === 'grievance') {
        const res = await callKw('grievance', 'web_save', {
          vals: {
            ...(chosenStudentId ? { student_id: chosenStudentId } : {}),
            subject: grievanceForm.subject.trim(),
            grievance_category_id: Number(grievanceForm.grievance_category_id),
            description: grievanceForm.description.trim(),
          },
        });
        if (res.record?.id) {
          await callKw('grievance', 'submitted_progressbar', { id: res.record.id }).catch(() => {});
        }
        showToast('Help request sent to the School Support Team.');
        setGrievanceForm((p) => ({ ...p, subject: '', description: '' }));
      } else if (tab === 'course_change') {
        await callKw('op.student.course.change.req', 'web_save', {
          vals: {
            ...(chosenStudentId ? { student_id: chosenStudentId } : {}),
            to_course_id: Number(ccForm.to_course_id),
            reason_to_change: ccForm.reason_to_change.trim(),
          },
        });
        showToast('Class transfer request sent to the Academic Office.');
        setCcForm((p) => ({ ...p, reason_to_change: '' }));
      }
      setModalOpen(false);
      load();
      onRefreshPortal();
    } catch (err: any) {
      showToast(err?.message || 'Unable to submit request', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Shield size={16} className="text-[var(--oe-brand-primary)]" />
            {isParent ? 'Absence Notes & School Requests' : 'Ask for Help & Absence Notes'}
          </h1>
          <p className="text-slate-500 mt-0.5">
            {isParent
              ? 'Submit an absence note for your child, contact school support, or request a class transfer.'
              : 'Send an absence note, ask your school for support, or request a class change.'}
          </p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="px-3.5 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
        >
          <Plus size={13} />
          {tab === 'leave' ? 'Send Absence Note' : tab === 'grievance' ? 'Ask School for Help' : 'Request Class Transfer'}
        </button>
      </div>

      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-2.5 flex flex-wrap items-center gap-1">
        {([
          ['leave', loading ? 'Absence Note' : `Absence Note (${leaves.length})`],
          ['grievance', loading ? 'Ask for Help' : `Ask for Help (${grievances.length})`],
          ['course_change', loading ? 'Class Transfer' : `Class Transfer (${courseChanges.length})`],
        ] as const).map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === k ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {tab === 'leave' && (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-slate-500">Loading absence notes...</div>
          ) : leaves.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No absence notes sent yet.</div>
          ) : (
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Type</th>
                  <th className="px-4 py-2.5 font-semibold">Dates</th>
                  <th className="px-4 py-2.5 font-semibold">Reason</th>
                  <th className="px-4 py-2.5 font-semibold">Approval Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leaves.map((lv) => (
                  <tr key={lv.id}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{lv.leave_type__label || 'Leave'}</td>
                    <td className="px-4 py-2.5 text-slate-600">{formatDate(lv.start_date)} → {formatDate(lv.end_date)} ({lv.duration || 1}d)</td>
                    <td className="px-4 py-2.5 text-slate-700">{lv.description || '—'}</td>
                    <td className="px-4 py-2.5"><StatusPill value={lv.state} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'grievance' && (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] divide-y divide-slate-100">
          {loading ? (
            <div className="p-8 text-center text-slate-500">Loading help requests...</div>
          ) : grievances.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No help requests sent yet.</div>
          ) : grievances.map((g) => (
            <div key={g.id} className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-sm text-slate-900">{g.subject}</div>
                <StatusPill value={g.state} />
              </div>
              <div className="text-slate-600">{g.description}</div>
              {g.action_taken && (
                <div className="p-2.5 rounded-[4px] bg-emerald-50 border border-emerald-200 text-emerald-900 mt-1">
                  <span className="font-semibold block text-[10.5px] uppercase text-emerald-700">School Reply</span>
                  {g.action_taken}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'course_change' && (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-slate-500">Loading class transfer requests...</div>
          ) : courseChanges.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No class transfer requests sent yet.</div>
          ) : (
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Current Class</th>
                  <th className="px-4 py-2.5 font-semibold">Requested Class</th>
                  <th className="px-4 py-2.5 font-semibold">Reason</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {courseChanges.map((cc) => (
                  <tr key={cc.id}>
                    <td className="px-4 py-2.5 text-slate-600">{cc.from_course_id__label || '—'}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{cc.to_course_id__label || '—'}</td>
                    <td className="px-4 py-2.5 text-slate-700">{cc.reason_to_change || '—'}</td>
                    <td className="px-4 py-2.5"><StatusPill value={cc.state} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={submitRequest} className="bg-white rounded-[4px] border border-[#dee2e6] max-w-md w-full p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-sm text-slate-900">
                {tab === 'leave' ? 'Send an Absence Note' : tab === 'grievance' ? 'Ask School for Help' : 'Request a Class Change'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
            {isParent && childrenList.length > 1 && (
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Which Child? *</span>
                <select
                  required
                  value={targetStudentId}
                  onChange={(e) => setTargetStudentId(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-[4px]"
                >
                  {childrenList.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.display_name} ({ch.gr_no} · {ch.course_id__label || 'Class'})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {tab === 'leave' && (
              <>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Reason Type *</span>
                  <select required value={leaveForm.leave_type} onChange={(e) => setLeaveForm({ ...leaveForm, leave_type: e.target.value })} className="w-full p-2 border border-slate-300 rounded-[4px]">
                    {leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Start Date *</span>
                    <input type="date" required value={leaveForm.start_date} onChange={(e) => setLeaveForm({ ...leaveForm, start_date: e.target.value })} className="w-full p-2 border border-slate-300 rounded-[4px]" />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">End Date *</span>
                    <input type="date" required value={leaveForm.end_date} onChange={(e) => setLeaveForm({ ...leaveForm, end_date: e.target.value })} className="w-full p-2 border border-slate-300 rounded-[4px]" />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Details *</span>
                  <textarea required rows={3} value={leaveForm.description} onChange={(e) => setLeaveForm({ ...leaveForm, description: e.target.value })} placeholder="Tell the school why you will be away..." className="w-full p-2 border border-slate-300 rounded-[4px]" />
                </label>
              </>
            )}
            {tab === 'grievance' && (
              <>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Topic *</span>
                  <select required value={grievanceForm.grievance_category_id} onChange={(e) => setGrievanceForm({ ...grievanceForm, grievance_category_id: e.target.value })} className="w-full p-2 border border-slate-300 rounded-[4px]">
                    {grievanceCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Short Title *</span>
                  <input required value={grievanceForm.subject} onChange={(e) => setGrievanceForm({ ...grievanceForm, subject: e.target.value })} placeholder="e.g. Need help with locker key or homework" className="w-full p-2 border border-slate-300 rounded-[4px]" />
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">How can we help? *</span>
                  <textarea required rows={4} value={grievanceForm.description} onChange={(e) => setGrievanceForm({ ...grievanceForm, description: e.target.value })} placeholder="Describe what you need help with..." className="w-full p-2 border border-slate-300 rounded-[4px]" />
                </label>
              </>
            )}
            {tab === 'course_change' && (
              <>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Requested Class / Pathway *</span>
                  <select required value={ccForm.to_course_id} onChange={(e) => setCcForm({ ...ccForm, to_course_id: e.target.value })} className="w-full p-2 border border-slate-300 rounded-[4px]">
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Reason for Request *</span>
                  <textarea required rows={3} value={ccForm.reason_to_change} onChange={(e) => setCcForm({ ...ccForm, reason_to_change: e.target.value })} placeholder="Explain why you would like to change class..." className="w-full p-2 border border-slate-300 rounded-[4px]" />
                </label>
              </>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-1.5 rounded-[4px] border border-slate-300 text-slate-700">Cancel</button>
              <button disabled={saving} type="submit" className="px-4 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold">
                {saving ? 'Sending...' : 'Send Request'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 8. MY SUBJECTS (FRIENDLY SUBJECT NAMES — ZERO RAW #1 #2 #3 IDS)            */
/* -------------------------------------------------------------------------- */
export const SubjectsPortalView: React.FC<PortalViewProps> = ({ student, portalData }) => {
  const { user, activeChildId } = useErp();
  const isParent = user?.role === 'parent';
  const allChildrenMode = Boolean(portalData?.allChildrenMode);
  const childFirst = student?.first_name || String(student?.display_name || '').split(/\s+/)[0] || 'Child';
  const [regs, setRegs] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      callKw('op.subject.registration', 'search_read', { limit: 50 }).catch(() => ({ records: [] })),
      callKw('op.subject', 'search_read', { limit: 200 }).catch(() => ({ records: [] })),
    ])
      .then(([r, s]) => {
        setRegs(r.records ?? []);
        setSubjects(s.records ?? []);
      })
      .finally(() => setLoading(false));
  }, [student?.id, activeChildId]);

  const subjectMap = new Map<number, any>(subjects.map((s) => [Number(s.id), s]));
  const resolveNames = (ids: unknown, labels?: { id: number; label: string }[]) => {
    if (Array.isArray(labels) && labels.length > 0) return labels.map((l) => ({ id: l.id, name: l.label }));
    if (!Array.isArray(ids)) return [];
    return ids.map((rawId) => {
      const id = Number(rawId);
      const s = subjectMap.get(id);
      return { id, name: s ? `${s.name}${s.code ? ` (${s.code})` : ''}` : `Subject ${id}` };
    });
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3">
        <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <ListChecks size={16} className="text-[var(--oe-brand-primary)]" />
          {isParent ? (allChildrenMode ? 'Family School Subjects' : `${childFirst}'s School Subjects`) : 'My School Subjects'}
        </h1>
        <p className="text-slate-500 mt-0.5">
          All core and choice subjects registered for {allChildrenMode ? 'your linked children' : (student?.course_id__label || 'this class')}.
        </p>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading your subjects...</div>
      ) : regs.length === 0 ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">No subjects registered yet.</div>
      ) : (
        regs.map((reg) => {
          const core = resolveNames(reg.compulsory_subject_ids, reg.compulsory_subject_ids__labels);
          const electives = resolveNames(reg.elective_subject_ids, reg.elective_subject_ids__labels);
          return (
            <div key={reg.id} className="bg-white border border-[#dee2e6] rounded-[4px] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="font-bold text-sm text-slate-900">{reg.course_id__label || student?.course_id__label || 'My Class Subjects'}</div>
                  <div className="text-slate-500">{reg.batch_id__label || student?.batch_id__label || ''} · {core.length + electives.length} subjects total</div>
                </div>
                <StatusPill value={reg.state} />
              </div>
              <div className="space-y-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Core Subjects ({core.length})</div>
                  <div className="flex flex-wrap gap-2">
                    {core.length === 0 ? (
                      <span className="text-slate-400">None listed</span>
                    ) : core.map((s) => (
                      <span key={s.id} className="px-3 py-1.5 rounded-[4px] bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)] font-semibold">
                        {s.name}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Choice / Elective Subjects ({electives.length})</div>
                  <div className="flex flex-wrap gap-2">
                    {electives.length === 0 ? (
                      <span className="text-slate-400">None selected</span>
                    ) : electives.map((s) => (
                      <span key={s.id} className="px-3 py-1.5 rounded-[4px] bg-slate-100 border border-slate-200 text-slate-800 font-medium">
                        {s.name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 9. MY LIBRARY BOOKS & DIGITAL LIBRARY (REAL BOOK TITLES — ZERO RAW IDS)    */
/* -------------------------------------------------------------------------- */
export const LibraryPortalView: React.FC<PortalViewProps & { initialTab?: 'borrowed' | 'digital' }> = ({
  student,
  portalData,
  initialTab = 'borrowed',
  onOpenDocument,
}) => {
  const { user, activeChildId } = useErp();
  const isParent = user?.role === 'parent';
  const allChildrenMode = Boolean(portalData?.allChildrenMode);
  const childFirst = student?.first_name || String(student?.display_name || '').split(/\s+/)[0] || 'Child';
  const [tab, setTab] = useState<'borrowed' | 'digital'>(initialTab);
  const [movements, setMovements] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => { setTab(initialTab); }, [initialTab]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      callKw('op.media.movement', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('op.digital.library.material', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
    ])
      .then(([mv, dg]) => {
        setMovements(mv.records ?? []);
        setMaterials(dg.records ?? []);
      })
      .finally(() => setLoading(false));
  }, [student?.id, activeChildId]);

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Library size={16} className="text-[var(--oe-brand-primary)]" />
            {isParent ? (allChildrenMode ? 'Family Library & eBooks' : `${childFirst}'s Library & eBooks`) : 'School Library & eBooks'}
          </h1>
          <p className="text-slate-500 mt-0.5">
            {isParent ? 'Check borrowed school library books and browse digital reading guides.' : 'See books you borrowed from the library and explore digital reading materials.'}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setTab('borrowed')}
            className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'borrowed' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            Borrowed Books ({movements.length})
          </button>
          <button
            onClick={() => setTab('digital')}
            className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'digital' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            Digital Library ({materials.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading library...</div>
      ) : tab === 'borrowed' ? (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
          {movements.length === 0 ? (
            <div className="p-8 text-center text-slate-500">You have no borrowed library books right now.</div>
          ) : (
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Book Title</th>
                  <th className="px-4 py-2.5 font-semibold">Copy Code</th>
                  <th className="px-4 py-2.5 font-semibold">Borrowed On</th>
                  <th className="px-4 py-2.5 font-semibold">Return By</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((mv) => (
                  <tr key={mv.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{mv.media_id__label || `Library Book #${mv.media_id || mv.id}`}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{mv.media_unit_id__label || '—'}</td>
                    <td className="px-4 py-2.5 text-slate-600">{formatDate(mv.issued_date) || '—'}</td>
                    <td className="px-4 py-2.5 text-slate-700 font-medium">{formatDate(mv.return_date) || '—'}</td>
                    <td className="px-4 py-2.5"><StatusPill value={mv.state} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {materials.length === 0 ? (
            <div className="md:col-span-2 p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">No digital books or videos published yet.</div>
          ) : materials.map((mat) => {
            const yt = getYouTubeEmbedUrl(mat.material_url);
            return (
              <div key={mat.id} className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-slate-900">{mat.name}</div>
                    <div className="text-slate-500 mt-0.5">{mat.authors || 'School Library'} {mat.edition ? `· ${mat.edition}` : ''}</div>
                  </div>
                  {mat.material_type && (
                    <span className="px-2 py-0.5 rounded-[4px] bg-slate-100 text-slate-600 font-semibold text-[10.5px] whitespace-nowrap shrink-0">{friendlyMaterialType(mat.material_type)}</span>
                  )}
                </div>
                {yt ? (
                  <div className="relative aspect-video w-full rounded-[4px] overflow-hidden bg-black">
                    <iframe src={yt} title={mat.name} className="w-full h-full border-0" allowFullScreen />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDocument({
                        title: mat.name,
                        subtitle: `${mat.authors || 'School Library'}${mat.edition ? ` · ${mat.edition}` : ''}`,
                        viewUrl: mat.material_url || `/api/v1/portal/library-material/${mat.id}?userId=${user?.id ?? 1}&embedded=1`,
                        downloadUrl: mat.material_url
                          ? undefined
                          : `/api/v1/portal/library-material/${mat.id}?userId=${user?.id ?? 1}&download=1`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold"
                  >
                    <BookOpen size={13} /> Read Study Guide
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 10. SCHOOL CALENDAR, NOTICES & DOCUMENTS (ZERO RAW 0/0 ODOO SCREENS)       */
/* -------------------------------------------------------------------------- */
export const CalendarDocsPortalView: React.FC<PortalViewProps & { initialTab?: 'calendar' | 'notices' | 'docs' }> = ({
  student,
  initialTab = 'calendar',
  onOpenDocument,
}) => {
  const { user, activeChildId } = useErp();
  const [tab, setTab] = useState<'calendar' | 'notices' | 'docs'>(initialTab);
  const [terms, setTerms] = useState<any[]>([]);
  const [notices, setNotices] = useState<any[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => { setTab(initialTab); }, [initialTab]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      callKw('op.academic.term', 'search_read', { limit: 50 }).catch(() => ({ records: [] })),
      callKw('op.notice', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
      callKw('dms.file', 'search_read', { limit: 100 }).catch(() => ({ records: [] })),
    ])
      .then(([tm, nt, dm]) => {
        const parentOnlyRe = /(admission|fees|withdrawal|parent)/i;
        const filteredDocs = (dm.records ?? []).filter((d: any) =>
          user?.role === 'student' ? !parentOnlyRe.test(String(d.name || '')) : true,
        );
        setTerms(tm.records ?? []);
        setNotices(nt.records ?? []);
        setDocs(filteredDocs);
      })
      .finally(() => setLoading(false));
  }, [student?.id, user?.role, activeChildId]);

  const friendlyDocTitle = (raw?: string) =>
    String(raw || 'School Handbook')
      .replace(/(\.doc)?\.pdf$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b(final|25\.2\.21|2019|2020|2023 1)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4 text-xs">
      <div className="bg-white border border-[#dee2e6] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <CalendarDays size={16} className="text-[var(--oe-brand-primary)]" />
            School Calendar, Notices &amp; Handbooks
          </h1>
          <p className="text-slate-500 mt-0.5">Important school term dates, announcements, and helpful guides.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            onClick={() => setTab('calendar')}
            className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'calendar' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            Term Dates ({terms.length})
          </button>
          <button
            onClick={() => setTab('notices')}
            className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'notices' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            School Notices ({notices.length})
          </button>
          <button
            onClick={() => setTab('docs')}
            className={`px-3 py-1.5 rounded-[4px] font-semibold ${tab === 'docs' ? 'bg-[var(--oe-brand-primary)] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            School Handbooks ({docs.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading school information...</div>
      ) : tab === 'calendar' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {terms.length === 0 ? (
            <div className="md:col-span-3 p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">No term dates published yet.</div>
          ) : terms.map((tm) => (
            <div key={tm.id} className="bg-white border border-[#dee2e6] border-t-[3px] border-t-[var(--oe-brand-primary)] rounded-[4px] p-4 space-y-1.5">
              <div className="font-bold text-sm text-slate-900">{tm.name}</div>
              <div className="text-slate-600">{formatDate(tm.term_start_date)} → {formatDate(tm.term_end_date)}</div>
              {tm.academic_year_id__label && <div className="text-[11px] text-slate-400">{tm.academic_year_id__label}</div>}
            </div>
          ))}
        </div>
      ) : tab === 'notices' ? (
        <div className="space-y-3">
          {notices.length === 0 ? (
            <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">No school notices right now.</div>
          ) : notices.map((n) => (
            <div key={n.id} className="bg-white border border-[#dee2e6] rounded-[4px] p-4 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Megaphone size={14} className="text-[var(--oe-brand-primary)]" />
                  {n.name || n.subject}
                </div>
                <span className="text-[11px] text-slate-500">{formatDate(n.created_date || n.start_date)}</span>
              </div>
              {n.description && <p className="text-slate-600 leading-relaxed">{stripHtml(n.description)}</p>}
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-[#dee2e6] rounded-[4px] divide-y divide-slate-100">
          {docs.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No public school handbooks published yet.</div>
          ) : docs.map((d) => (
            <div key={d.id} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50">
              <div className="flex items-start gap-2.5">
                <FolderOpen size={16} className="text-[var(--oe-brand-primary)] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-900">{friendlyDocTitle(d.name)}</div>
                  <div className="text-slate-500 mt-0.5">{d.content_summary || d.directory || 'Official School Guide'}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenDocument({
                    title: friendlyDocTitle(d.name),
                    subtitle: d.directory || 'Official School Handbook',
                    viewUrl: `/api/v1/portal/document/${d.id}?userId=${user?.id ?? 1}&embedded=1`,
                    downloadUrl: `/api/v1/portal/document/${d.id}?userId=${user?.id ?? 1}&download=1`,
                  })
                }
                className="px-3 py-1.5 rounded-[4px] border border-[#dee2e6] bg-[#f8f9fa] hover:bg-slate-100 text-[var(--oe-brand-primary)] font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <Eye size={12} /> Read Handbook
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
