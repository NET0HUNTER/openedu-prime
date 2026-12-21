import React, { useEffect, useState } from 'react';
import {
  Trash2, Star, Mail, Phone, Search, Paperclip, Users, Bot, Smile, Maximize2,
  CheckSquare, Upload, Smartphone, PlayCircle, X, ChevronDown, ChevronRight, ChevronUp,
  Shield, Layers, SlidersHorizontal, GraduationCap, Briefcase, Landmark, Award,
  CalendarClock, BookOpen, ClipboardList, Laptop, Building2, MessageSquare, AlertCircle, HeartPulse,
  type LucideIcon,
} from 'lucide-react';
import {
  getReportsForModel,
  checkModelAccess,
  getFieldCascadingDomain,
  PORTAL_ALLOWED_METHODS,
  PORTAL_WRITABLE_FIELDS,
  SEQUENCE_BACKED_FIELDS,
  type FieldDef,
  type ModelDef,
} from '@shared/meta/index';
import { apiFetch, callKw } from '../../lib/api';
import { formatDate, formatDateTime, formatMoney, getYouTubeEmbedUrl } from '../../lib/format';
import { useErp } from '../../context/ErpContext';
import type { Rec } from '../../lib/types';

interface FormViewProps {
  modelDef: ModelDef;
  recordId?: number;
  saveSignal?: number;
  discardSignal?: number;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (rec: Rec) => void;
  onDeleted: () => void;
  onSmartDrill: (targetModel: string, field: string, id: number) => void;
  onSmartCounts?: (counts: any[]) => void;
}

const MODULE_ORDER = [
  'Academics & SIS',
  'Health & Infirmary (KDPA)',
  'HR & Payroll',
  'Finance & Accounting',
  'Exams & Gradebook',
  'Timetable & Attendance',
  'Library',
  'Admissions',
  'LMS & E-Learning',
  'Campus & Student Life',
  'Comms, AI & Backoffice',
  'Settings & Security',
];

const MODULE_META: Record<string, { Icon: LucideIcon; desc: string }> = {
  'Academics & SIS': { Icon: GraduationCap, desc: 'Students, faculty, courses, batches, classrooms, subjects & terms' },
  'Health & Infirmary (KDPA)': { Icon: HeartPulse, desc: 'Confidential student medical profiles, allergies, vaccinations & IED clinical logs' },
  'HR & Payroll': { Icon: Briefcase, desc: 'Staff directory, contracts, payslips, leave requests & appraisals' },
  'Finance & Accounting': { Icon: Landmark, desc: 'Fee structures, invoices, payments, chart of accounts & journals' },
  'Exams & Gradebook': { Icon: Award, desc: 'Examinations, grading scales, mark sheets, results & transcripts' },
  'Timetable & Attendance': { Icon: CalendarClock, desc: 'Class schedules, faculty timetables, roll-call & session attendance' },
  Library: { Icon: BookOpen, desc: 'Media catalog, barcode issues, returns, reservations & fines' },
  Admissions: { Icon: ClipboardList, desc: 'Admission registers, applications, verification & enrollment' },
  'LMS & E-Learning': { Icon: Laptop, desc: 'Online courses, materials, assignments, lectures & quizzes' },
  'Campus & Student Life': { Icon: Building2, desc: 'Hostels, facilities, transport routes, events & alumni' },
  'Comms, AI & Backoffice': { Icon: MessageSquare, desc: 'Messages, WhatsApp, SMS, helpdesk, inventory & AI workflows' },
  'Settings & Security': { Icon: Shield, desc: 'Companies, users, roles, access rules, crons & integrations' },
};

function getGroupTier(items: Rec[]): 'none' | 'read' | 'write' | 'full' | 'custom' {
  if (!items || items.length === 0) return 'none';
  const reads = items.filter((i) => i.perm_read).length;
  const writes = items.filter((i) => i.perm_write).length;
  const creates = items.filter((i) => i.perm_create).length;
  const unlinks = items.filter((i) => i.perm_unlink).length;
  const total = items.length;

  if (reads === 0 && writes === 0 && creates === 0 && unlinks === 0) return 'none';
  if (reads === total && writes === total && creates === total && unlinks === total) return 'full';
  if (reads === total && writes === total && creates === total && unlinks === 0) return 'write';
  if (reads === total && writes === 0 && creates === 0 && unlinks === 0) return 'read';
  return 'custom';
}

function getActiveModelCount(items: Rec[]): number {
  return items.filter((i) => i.perm_read || i.perm_write || i.perm_create || i.perm_unlink).length;
}

export const FormView: React.FC<FormViewProps> = ({
  modelDef, recordId, saveSignal = 0, discardSignal = 0, onDirtyChange, onSaved, onDeleted, onSmartCounts,
}) => {
  const { showToast, activeCompany, currencyCode, term, models, refreshSession, user, navigate, settings, openModel } = useErp();
  void getReportsForModel;
  const [form, setForm] = useState<Record<string, any>>({});
  const [messages, setMessages] = useState<Rec[]>([]);
  const [relOptions, setRelOptions] = useState<Record<string, { id: number; label: string }[]>>({});
  const [fieldOptions, setFieldOptions] = useState<Record<string, { id: number; label: string }[]>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState(0);
  const [chatterMode, setChatterMode] = useState<'comment' | 'note' | 'whatsapp' | null>(null);
  const [chatterText, setChatterText] = useState('');
  const [focusedDateField, setFocusedDateField] = useState<string | null>(null);
  const [inlineDrafts, setInlineDrafts] = useState<Record<string, Record<string, any>>>({});
  const [addingLineFor, setAddingLineFor] = useState<string | null>(null);
  const [o2mFilters, setO2mFilters] = useState<Record<string, string>>({});
  const [showActivityModal, setShowActivityModal] = useState(false);
  const [activityForm, setActivityForm] = useState({ activity_type: 'To-Do', summary: 'To-Do', date_deadline: new Date().toISOString().slice(0, 10), note: '' });
  const [showPayModal, setShowPayModal] = useState(false);
  const [bankJournals, setBankJournals] = useState<Rec[]>([]);
  const [payForm, setPayForm] = useState({ journal_id: 0, journal: '', method: 'Manual Payment', bankAccount: '', amount: 0, date: new Date().toISOString().slice(0, 10), memo: '' });
  const [showMpesaModal, setShowMpesaModal] = useState(false);
  const [mpesaForm, setMpesaForm] = useState({ phone: '+254722810400', amount: 0 });
  const [showQuizModal, setShowQuizModal] = useState(false);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string>>({});
  const [printPreviewHtml, setPrintPreviewHtml] = useState<string | null>(null);
  const [integrationTestResult, setIntegrationTestResult] = useState<string | null>(null);
  const [chatterSearchOpen, setChatterSearchOpen] = useState(false);
  const [chatterQuery, setChatterQuery] = useState('');
  const [chatterExpanded, setChatterExpanded] = useState(false);
  const [showSetPwModal, setShowSetPwModal] = useState(false);
  const [pwDraft, setPwDraft] = useState({ password: '', confirm: '' });
  const [rolePermViewMode, setRolePermViewMode] = useState<'modules' | 'detailed'>('modules');
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({});
  const [selectedModuleFilter, setSelectedModuleFilter] = useState<string>('ALL');
  const [busyModule, setBusyModule] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowActivityModal(false);
        setShowPayModal(false);
        setShowMpesaModal(false);
        setShowQuizModal(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const updateForm = (updater: Record<string, any> | ((prev: Record<string, any>) => Record<string, any>)) => {
    setForm(updater);
    onDirtyChange?.(true);
  };

  const loadRecord = async (id?: number) => {
    onDirtyChange?.(false);
    if (id) {
      const res = await callKw(modelDef.name, 'web_read', { id });
      setForm(res.record ?? {});
      setMessages(res.messages ?? []);
      onSmartCounts?.(res.record?._smart_counts ?? []);
    } else {
      const init: Record<string, any> = {};
      for (const f of Object.values(modelDef.fields)) {
        if (f.default === 'company') init[f.name] = activeCompany?.id ?? 1;
        else if (f.default === 'today') init[f.name] = new Date().toISOString().slice(0, 10);
        else if (f.default === 'now') init[f.name] = new Date().toISOString().slice(0, 16).replace('T', ' ');
        else if (f.default === 'true') init[f.name] = true;
        else if (f.default === 'false') init[f.name] = false;
        else if (f.default !== undefined) {
          if (f.type === 'integer' || f.type === 'float' || f.type === 'monetary') {
            const parsed = Number(f.default);
            init[f.name] = Number.isNaN(parsed) ? 0 : parsed;
          } else {
            init[f.name] = f.default;
          }
        }
      }
      setForm(init);
      setMessages([]);
      onSmartCounts?.([]);
    }
  };

  useEffect(() => {
    setFieldErrors({});
    setFieldOptions({});
    loadRecord(recordId);
    setActiveTab(0);
    const relModels = Array.from(new Set(
      Object.values(modelDef.fields)
        .filter((f) => (f.type === 'many2one' || f.type === 'many2many') && f.relation)
        .map((f) => f.relation!),
    ));
    Promise.all(
      relModels.map(async (rm) => {
        const res = await callKw(rm, 'name_search', { search: '', limit: rm === 'ir.model' ? 500 : 200 }).catch(() => ({ options: [] }));
        return [rm, res.options ?? []] as const;
      }),
    ).then((pairs) => setRelOptions(Object.fromEntries(pairs)));
  }, [modelDef.name, recordId]);

  // Dynamic cascading dropdown domain refresh whenever parent selector values change
  const cascadeDepsKey = JSON.stringify({
    company_id: form.company_id ?? null,
    register_id: form.register_id ?? null,
    course_id: form.course_id ?? null,
    batch_id: form.batch_id ?? null,
    academic_year_id: form.academic_year_id ?? null,
    academic_years_id: form.academic_years_id ?? null,
    route_id: form.route_id ?? null,
    media_id: form.media_id ?? null,
  });

  useEffect(() => {
    const cascadingFields = Object.values(modelDef.fields).filter(
      (f) => f.type === 'many2one' && f.relation && getFieldCascadingDomain(modelDef.name, f.name, f.relation),
    );
    if (cascadingFields.length === 0) return;

    let cancelled = false;
    Promise.all(
      cascadingFields.map(async (f) => {
        const spec = getFieldCascadingDomain(modelDef.name, f.name, f.relation!)!;
        const domain: Record<string, unknown> = { ...(spec.staticDomain ?? {}) };
        if (spec.matchFields) {
          for (const [targetKey, formKey] of Object.entries(spec.matchFields)) {
            const pv = form[formKey];
            if (pv) domain[targetKey] = Number(pv);
          }
        }
        // On op.admission, filter course_id by register_id's allowed courses too
        if (modelDef.name === 'op.admission' && f.name === 'course_id' && form.register_id) {
          domain._register_id = Number(form.register_id);
        }
        const payload: Record<string, unknown> = { search: '', limit: 200 };
        if (Object.keys(domain).length > 0) payload.domain = domain;
        if (spec.filterByCompany && form.company_id) {
          payload.company_id = Number(form.company_id);
        }
        const res = await callKw(f.relation!, 'name_search', payload).catch(() => ({ options: [] }));
        return [f.name, res.options ?? []] as const;
      }),
    ).then((pairs) => {
      if (!cancelled) setFieldOptions(Object.fromEntries(pairs));
    });
    return () => { cancelled = true; };
  }, [modelDef.name, cascadeDepsKey]);

  const BOARDING_GATED_FIELDS = new Set(['boarding_status', 'house_id']);
  const KENYAN_ID_GATED_FIELDS = new Set(['upi_no', 'assessment_no', 'cbc_pathway']);
  const isFieldHiddenBySettings = (fn: string): boolean => {
    if (
      ['op.student', 'op.admission', 'op.attendance.register', 'op.attendance.sheet'].includes(modelDef.name) &&
      BOARDING_GATED_FIELDS.has(fn) &&
      !Boolean(settings?.enable_boarding_houses)
    ) {
      return true;
    }
    if (
      ['op.student', 'op.admission'].includes(modelDef.name) &&
      KENYAN_ID_GATED_FIELDS.has(fn) &&
      !Boolean(settings?.enable_kenyan_national_ids)
    ) {
      return true;
    }
    return false;
  };

  const handleSave = async () => {
    // Quick client-side required check (skipping auto-generated sequence fields & feature-flagged hidden fields)
    const seqSet = new Set(SEQUENCE_BACKED_FIELDS[modelDef.name] ?? []);
    const localErrors: Record<string, string> = {};
    for (const f of Object.values(modelDef.fields)) {
      if (!f.required || f.readonly || f.type === 'one2many' || f.type === 'many2many' || f.type === 'boolean') continue;
      if (seqSet.has(f.name) || isFieldHiddenBySettings(f.name)) continue;
      const v = form[f.name];
      if (v === undefined || v === null || String(v).trim() === '') {
        if (f.name === 'name' && modelDef.fields.first_name && form.first_name) continue;
        localErrors[f.name] = `${term(f.string)} is required.`;
      }
    }
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      showToast(Object.values(localErrors)[0], 'error');
      return;
    }
    setFieldErrors({});
    try {
      const res = await callKw(modelDef.name, 'web_save', { id: recordId, vals: form });
      showToast(res.warnings?.length ? `${modelDef.string} saved (Warning: ${res.warnings[0]})` : `${modelDef.string} saved`);
      setForm(res.record);
      onDirtyChange?.(false);
      onSaved(res.record);
    } catch (e: any) {
      if (e?.fieldErrors && typeof e.fieldErrors === 'object') {
        setFieldErrors(e.fieldErrors);
      }
      showToast(e.message || 'Save failed', 'error');
    }
  };

  useEffect(() => {
    if (saveSignal > 0) handleSave();
  }, [saveSignal]);

  useEffect(() => {
    if (discardSignal > 0) {
      loadRecord(recordId);
      showToast('Changes discarded');
    }
  }, [discardSignal]);

  const handleAction = async (method: string) => {
    if (!recordId) {
      showToast('Save the record first before running workflow actions.', 'error');
      return;
    }
    if ((method === 'print_invoice' || method === 'action_print_pdf') && modelDef.name === 'account.move') {
      try {
        const res = await fetch(`/report/pdf/account.report_invoice_with_payments/${recordId}`);
        const ctype = res.headers.get('content-type') || '';
        if (res.ok && ctype.includes('application/pdf')) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${String(form.name || `Invoice_${recordId}`).replace(/[/\\]/g, '_')}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          showToast('Invoice PDF downloaded.');
        } else {
          const html = await res.text();
          setPrintPreviewHtml(html);
          showToast('Opened printable QWeb Invoice preview.');
        }
      } catch (err: any) {
        showToast(err?.message || 'Unable to generate invoice report', 'error');
      }
      return;
    }
    if ((method === 'mark_paid' || method === 'action_register_payment') && modelDef.name === 'account.move') {
      const jRes = await callKw('account.journal', 'search_read', { limit: 100 }).catch(() => ({ records: [] }));
      const bjs = (jRes.records ?? []).filter((j: Rec) => j.type === 'bank' || j.type === 'cash' || j.type === 'credit');
      setBankJournals(bjs);
      const firstJ = bjs[0];
      setPayForm({
        journal_id: firstJ?.id ?? 0,
        journal: firstJ?.name ?? 'Bank',
        method: 'Manual Payment',
        bankAccount: firstJ?.bank_account_id__label || firstJ?.default_account || '',
        amount: Number(form.amount_residual ?? form.amount_total ?? 0),
        date: new Date().toISOString().slice(0, 10),
        memo: String(form.name || ''),
      });
      setShowPayModal(true);
      return;
    }
    if (method === 'pay_mpesa' && modelDef.name === 'account.move') {
      setMpesaForm({
        phone: '+254722810400',
        amount: Number(form.amount_residual ?? form.amount_total ?? 0),
      });
      setShowMpesaModal(true);
      return;
    }
    if (method === 'view_quiz' && modelDef.name === 'op.quiz') {
      setQuizAnswers({});
      setShowQuizModal(true);
      return;
    }
    if (method === 'set_password' && modelDef.name === 'res.users') {
      setPwDraft({ password: '', confirm: '' });
      setShowSetPwModal(true);
      return;
    }
    try {
      const actionArgs = method === 'send_reset_email' && modelDef.name === 'res.users'
        ? { origin: window.location.origin }
        : undefined;
      const res = await callKw(modelDef.name, method, { id: recordId, args: actionArgs });
      onDirtyChange?.(false);
      if (res.message) showToast(res.message);
      if (res.redirect?.model && res.redirect?.id) {
        openModel(res.redirect.model, {
          recordId: Number(res.redirect.id),
          view: 'form',
          appId: res.redirect.model === 'op.attendance.sheet' ? 'attendance' : undefined,
        });
        return;
      }
      if (res.action?.type === 'open_record' && res.action.model && res.action.recordId) {
        openModel(res.action.model, { recordId: Number(res.action.recordId), view: 'form' });
        return;
      }
      if (res.record) setForm(res.record);
      const read = await callKw(modelDef.name, 'web_read', { id: recordId });
      setMessages(read.messages ?? []);
      onSmartCounts?.(read.record?._smart_counts ?? []);
    } catch (e: any) {
      if (e?.fieldErrors && typeof e.fieldErrors === 'object') {
        setFieldErrors(e.fieldErrors);
      }
      showToast(e.message || 'Action failed', 'error');
    }
  };

  const handleDelete = async () => {
    if (!recordId) return;
    await callKw(modelDef.name, 'unlink', { id: recordId });
    showToast(`${modelDef.string} deleted`);
    onDeleted();
  };

  const postChatter = async () => {
    if (!recordId || !chatterText.trim()) return;
    const modeUsed = chatterMode || 'comment';
    await callKw('mail.message', 'create', {
      vals: { res_model: modelDef.name, res_id: recordId, body: chatterText.trim(), message_type: modeUsed },
    });
    setChatterText('');
    setChatterMode(null);
    const read = await callKw(modelDef.name, 'web_read', { id: recordId });
    setMessages(read.messages ?? []);
    if (modeUsed === 'comment') showToast('Message logged & queued for email delivery.');
    else if (modeUsed === 'whatsapp') showToast('WhatsApp message queued.');
    else showToast('Internal note logged.');
  };

  const canWrite =
    (recordId && form._can_write !== undefined ? Boolean(form._can_write) : true) &&
    checkModelAccess(modelDef.name, (user?.role || 'admin') as any, recordId ? 'write' : 'create').allowed;
  const stageField = modelDef.stageField ? modelDef.fields[modelDef.stageField] : undefined;
  const currentStage = modelDef.stageField ? String(form[modelDef.stageField] ?? '') : '';
  const seenBtnLabels = new Set<string>();
  const READ_ONLY_SAFE_ACTIONS = new Set(['print_invoice', 'action_print_pdf', 'view_quiz']);
  const isPortalUser = user?.role === 'student' || user?.role === 'parent';
  const portalPolicy = PORTAL_WRITABLE_FIELDS[modelDef.name];
  const isPortalStateLocked = Boolean(
    isPortalUser && recordId && portalPolicy?.editableStates && currentStage && !portalPolicy.editableStates.has(currentStage),
  );
  const isPortalFieldReadOnly = (fieldName: string): boolean => {
    if (!isPortalUser) return false;
    if (!canWrite || isPortalStateLocked) return true;
    if (portalPolicy && !portalPolicy.fields.has(fieldName)) return true;
    return false;
  };
  const visibleButtons = modelDef.buttons.filter((b) => {
    const matchState = b.states === '*' || !currentStage || b.states.includes(currentStage);
    const matchRole = isPortalUser
      ? PORTAL_ALLOWED_METHODS.has(`${modelDef.name}.${b.name}`) || READ_ONLY_SAFE_ACTIONS.has(b.name)
      : (!canWrite ? READ_ONLY_SAFE_ACTIONS.has(b.name) : true);
    if (!matchState || !matchRole) return false;
    const lblKey = b.string.trim().toLowerCase();
    if (seenBtnLabels.has(lblKey)) return false;
    seenBtnLabels.add(lblKey);
    return true;
  });

  const seenTabTitles = new Set<string>();
  const formTabs = modelDef.form.tabs.filter((t) => {
    const key = t.title.trim().toLowerCase();
    if (seenTabTitles.has(key)) return false;
    seenTabTitles.add(key);
    return true;
  });

  const isPersonForm = Boolean(modelDef.fields.first_name && modelDef.fields.last_name);
  const fullName = isPersonForm
    ? [form.first_name, form.middle_name, form.last_name].filter(Boolean).join(' ')
    : String(form[modelDef.form.title] ?? '');

  const skipInGroups = new Set<string>([
    ...(isPersonForm ? ['title', 'name', 'first_name', 'middle_name', 'last_name', 'email', 'phone', 'image', 'image_1920'] : []),
    ...(modelDef.name === 'account.move' ? ['narration'] : []),
  ]);

  const renderFieldInput = (f: FieldDef) => {
    const val = form[f.name];
    const ro = Boolean(f.readonly) || !canWrite || isPortalFieldReadOnly(f.name);

    if (f.type === 'image') {
      const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => updateForm((p) => ({ ...p, [f.name]: String(reader.result || '') }));
        reader.readAsDataURL(file);
      };
      return (
        <div className="flex items-center gap-3">
          {typeof val === 'string' && val.startsWith('data:image') && (
            <img src={val} alt={f.string} className="w-12 h-12 rounded object-cover border border-slate-200" />
          )}
          {!ro && (
            <label className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer">
              Upload Photo
              <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
            </label>
          )}
        </div>
      );
    }

    if (f.type === 'binary') {
      const MAX_BYTES = 15 * 1024 * 1024;
      const isImageField = f.name.includes('image');
      const nameKey = f.name === 'document_binary_content' && modelDef.fields.document_name ? 'document_name' : null;
      const handleBinary = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > MAX_BYTES) {
          showToast(`File is ${(file.size / 1048576).toFixed(1)} MB. Maximum upload size is 15 MB.`, 'error');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => updateForm((p) => ({
          ...p,
          [f.name]: String(reader.result || ''),
          ...(nameKey ? { [nameKey]: file.name } : {}),
        }));
        reader.readAsDataURL(file);
      };
      const hasFile = typeof val === 'string' && val.startsWith('data:');
      const mime = hasFile ? String(val).slice(5, String(val).indexOf(';')) : '';
      const approxKb = hasFile ? Math.round((String(val).length * 0.75) / 1024) : 0;
      const label = (nameKey && form[nameKey]) || (mime === 'application/pdf' ? 'Document.pdf' : mime || 'Attached file');
      return (
        <div className="space-y-2">
          {hasFile ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {isImageField && mime.startsWith('image/') ? (
                <img src={String(val)} alt={f.string} className="h-16 rounded border border-slate-200 object-cover" />
              ) : (
                <span className="px-2 py-1 rounded border border-slate-200 bg-slate-50 text-slate-700 font-medium">{String(label)}</span>
              )}
              <span className="text-slate-500">{approxKb >= 1024 ? `${(approxKb / 1024).toFixed(1)} MB` : `${approxKb} KB`}</span>
              <a href={String(val)} download={String(label)} className="text-[var(--oe-brand-primary)] hover:underline font-medium">Download</a>
              {!ro && (
                <button
                  type="button"
                  onClick={() => updateForm((p) => ({ ...p, [f.name]: null, ...(nameKey ? { [nameKey]: null } : {}) }))}
                  className="text-slate-500 hover:text-rose-600"
                >
                  Remove
                </button>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-400">No file attached</div>
          )}
          {!ro && (
            <label className="inline-block px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer">
              {hasFile ? 'Replace File' : 'Upload File'}
              <input
                type="file"
                accept={isImageField ? 'image/*' : '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,application/pdf'}
                onChange={handleBinary}
                className="hidden"
              />
            </label>
          )}
        </div>
      );
    }

    if (f.type === 'boolean') {
      return (
        <input
          type="checkbox"
          disabled={ro}
          checked={Boolean(val)}
          onChange={(e) => updateForm({ ...form, [f.name]: e.target.checked })}
          className="mt-1 rounded accent-[var(--oe-brand-primary)]"
        />
      );
    }
    if (f.type === 'priority') {
      return (
        <div className="flex items-center gap-1 py-0.5">
          {[1, 2, 3].map((n) => (
            <button key={n} type="button" disabled={ro} onClick={() => !ro && updateForm({ ...form, [f.name]: n })}>
              <Star size={15} className={Number(val) >= n ? 'fill-amber-400 text-amber-500' : 'text-slate-300'} />
            </button>
          ))}
        </div>
      );
    }
    if (f.type === 'selection') {
      return (
        <div>
          <select
            disabled={ro}
            value={val ?? ''}
            onChange={async (e) => {
              const nextVal = e.target.value;
              const nextForm = { ...form, [f.name]: nextVal };
              updateForm(nextForm);
              if (fieldErrors[f.name]) setFieldErrors((p) => { const c = { ...p }; delete c[f.name]; return c; });
              if (f.name === 'boarding_status' || modelDef.name === 'ir.sequence') {
                try {
                  const oc = await callKw(modelDef.name, 'onchange', { vals: nextForm, field: f.name });
                  if (oc?.value && Object.keys(oc.value).length > 0) setForm((p) => ({ ...p, ...oc.value }));
                  if (oc?.warning) showToast(oc.warning);
                } catch {
                  // ignore optional onchange failures
                }
              }
            }}
            className={`oe-input ${fieldErrors[f.name] ? 'border-rose-400 bg-rose-50/30' : ''}`}
          >
            <option value="">—</option>
            {(f.selection ?? []).map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
          </select>
          {fieldErrors[f.name] && <div className="mt-0.5 text-[11px] text-rose-700">{fieldErrors[f.name]}</div>}
        </div>
      );
    }
    if (f.type === 'many2one' && f.relation) {
      const baseOpts = fieldOptions[f.name] ?? relOptions[f.relation] ?? [];
      const numVal = val ? Number(val) : null;
      const hasCurrent = !numVal || baseOpts.some((o) => o.id === numVal);
      const fallbackLabel = form[`${f.name}__label`] || (relOptions[f.relation] ?? []).find((o) => o.id === numVal)?.label;
      const opts = hasCurrent || !numVal ? baseOpts : [{ id: numVal, label: fallbackLabel || `#${numVal}` }, ...baseOpts];
      return (
        <div>
          <select
            disabled={ro}
            value={val ?? ''}
            onChange={async (e) => {
              const nextVal = e.target.value ? Number(e.target.value) : null;
              const nextForm = { ...form, [f.name]: nextVal };
              updateForm(nextForm);
              if (fieldErrors[f.name]) setFieldErrors((p) => { const c = { ...p }; delete c[f.name]; return c; });
              try {
                const oc = await callKw(modelDef.name, 'onchange', { vals: nextForm, field: f.name });
                if (oc?.value && Object.keys(oc.value).length > 0) {
                  setForm((p) => ({ ...p, ...oc.value }));
                }
                if (oc?.warning) {
                  showToast(oc.warning);
                }
              } catch {
                // ignore optional onchange failures
              }
            }}
            className={`oe-input text-[var(--oe-brand-primary)] font-normal ${fieldErrors[f.name] ? 'border-rose-400 bg-rose-50/30' : ''}`}
          >
            <option value="">—</option>
            {opts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          {fieldErrors[f.name] && <div className="mt-0.5 text-[11px] text-rose-700">{fieldErrors[f.name]}</div>}
          {modelDef.name === 'account.move' && f.name === 'partner_id' && form._partner_address && (
            <div className="px-1 pt-0.5 text-[11.5px] text-slate-500 leading-snug">
              {form._partner_address}
            </div>
          )}
        </div>
      );
    }
    if (f.type === 'many2many' && f.relation) {
      const opts = relOptions[f.relation] ?? [];
      const selected: number[] = Array.isArray(val) ? val : [];
      return (
        <div className="space-y-1">
          <div className="flex flex-wrap gap-1">
            {selected.map((sid) => {
              const lbl = opts.find((o) => o.id === sid)?.label ?? `#${sid}`;
              return (
                <span key={sid} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)]">
                  {lbl}
                  {!ro && <button type="button" onClick={() => updateForm({ ...form, [f.name]: selected.filter((x) => x !== sid) })}>×</button>}
                </span>
              );
            })}
          </div>
          {!ro && (
            <select
              value=""
              onChange={(e) => {
                const nid = Number(e.target.value);
                if (nid && !selected.includes(nid)) updateForm({ ...form, [f.name]: [...selected, nid] });
              }}
              className="oe-input text-xs text-slate-500"
            >
              <option value="">+ Add...</option>
              {opts.filter((o) => !selected.includes(o.id)).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          )}
        </div>
      );
    }
    if (f.type === 'html' && modelDef.name === 'comm.outbox' && typeof val === 'string' && val.trim().startsWith('<')) {
      return (
        <div className="border border-slate-200 rounded overflow-hidden bg-slate-50">
          <iframe
            title="Formatted Email Preview"
            srcDoc={val}
            sandbox=""
            className="w-full h-[460px] border-0 bg-white"
          />
        </div>
      );
    }
    if (f.type === 'text' || f.type === 'html') {
      const isEmbedCode = f.name === 'embed_code';
      const embedUrl = isEmbedCode ? getYouTubeEmbedUrl(val) : null;
      return (
        <div className="space-y-2">
          <textarea
            disabled={ro}
            rows={f.type === 'html' ? 5 : 3}
            value={val ?? ''}
            onChange={(e) => updateForm({ ...form, [f.name]: e.target.value })}
            className="oe-input"
            placeholder={isEmbedCode ? 'Paste <iframe> embed code or YouTube URL...' : undefined}
          />
          {embedUrl && (
            <div className="rounded-lg border border-slate-200 overflow-hidden bg-slate-950 shadow-xs max-w-xl">
              <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-300">
                <span className="font-semibold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  Embedded Player Preview
                </span>
                <span className="text-[10.5px] text-slate-400">Student Preview</span>
              </div>
              <div className="relative aspect-video w-full bg-black">
                <iframe
                  src={embedUrl}
                  title="Embed Preview"
                  className="w-full h-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                />
              </div>
            </div>
          )}
        </div>
      );
    }
    if (f.type === 'one2many') {
      const rows: Rec[] = Array.isArray(val)
        ? (f.relation === 'op.course.module'
            ? [...val].sort((a: any, b: any) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0) || Number(a.id) - Number(b.id))
            : val)
        : [];
      const relDef = models[f.relation!];
      const cols = relDef?.list.filter((c) => c !== f.inverse).slice(0, 8) ?? ['id', 'name'];
      const draft = inlineDrafts[f.name] ?? {};
      const isAdding = addingLineFor === f.name;
      const filterText = (o2mFilters[f.name] ?? '').trim().toLowerCase();
      const toggleRowBoolean = async (rowId: number, colName: string, checked: boolean) => {
        if (ro || !f.relation) return;
        setForm((prev: any) => {
          const list = Array.isArray(prev[f.name]) ? prev[f.name] : [];
          const nextList = list.map((item: any) => {
            if (item.id === rowId) {
              const updated = { ...item, [colName]: checked };
              if (f.relation === 'ir.model.access') {
                if (checked && (colName === 'perm_write' || colName === 'perm_create' || colName === 'perm_unlink')) {
                  updated.perm_read = true;
                }
                if (!checked && colName === 'perm_read') {
                  updated.perm_write = false;
                  updated.perm_create = false;
                  updated.perm_unlink = false;
                }
              }
              if (f.relation === 'op.attendance.line' && checked && ['present', 'late', 'excused', 'absent'].includes(colName)) {
                for (const flag of ['present', 'late', 'excused', 'absent']) {
                  updated[flag] = flag === colName;
                }
              }
              return updated;
            }
            return item;
          });
          const nextForm = { ...prev, [f.name]: nextList };
          if (f.relation === 'ir.model.access') {
            nextForm.model_access_count = nextList.filter((i: any) => i.perm_read || i.perm_write || i.perm_create || i.perm_unlink).length;
          }
          return nextForm;
        });

        try {
          const vals: Record<string, boolean> = { [colName]: checked };
          if (f.relation === 'ir.model.access') {
            if (checked && (colName === 'perm_write' || colName === 'perm_create' || colName === 'perm_unlink')) {
              vals.perm_read = true;
            }
            if (!checked && colName === 'perm_read') {
              vals.perm_write = false;
              vals.perm_create = false;
              vals.perm_unlink = false;
            }
          }
          if (f.relation === 'op.attendance.line' && checked && ['present', 'late', 'excused', 'absent'].includes(colName)) {
            for (const flag of ['present', 'late', 'excused', 'absent']) {
              vals[flag] = flag === colName;
            }
          }
          await callKw(f.relation, 'write', { id: rowId, vals });
          if (f.relation === 'ir.model.access' && recordId) {
            const res = await callKw('res.users.role', 'web_read', { id: recordId });
            if (res?.record?._smart_counts) {
              onSmartCounts?.(res.record._smart_counts);
            }
          }
        } catch (err: any) {
          showToast(err.message || 'Permission update failed', 'error');
          if (recordId) await loadRecord(recordId);
        }
      };

      if (f.relation === 'ir.model.access') {
        const setModuleTier = async (moduleGroup: string, level: 'none' | 'read' | 'write' | 'full') => {
          if (ro || !recordId || busyModule) return;
          setBusyModule(moduleGroup);

          const flags = {
            none: { perm_read: false, perm_write: false, perm_create: false, perm_unlink: false, active: false },
            read: { perm_read: true, perm_write: false, perm_create: false, perm_unlink: false, active: true },
            write: { perm_read: true, perm_write: true, perm_create: true, perm_unlink: false, active: true },
            full: { perm_read: true, perm_write: true, perm_create: true, perm_unlink: true, active: true },
          }[level];

          setForm((prev: any) => {
            const list = Array.isArray(prev[f.name]) ? prev[f.name] : [];
            const nextList = list.map((item: any) => {
              const match = moduleGroup === 'ALL' || String(item.module_group || '').trim().toLowerCase() === moduleGroup.toLowerCase();
              return match ? { ...item, ...flags } : item;
            });
            const activeCount = nextList.filter((i: any) => i.perm_read || i.perm_write || i.perm_create || i.perm_unlink).length;
            return { ...prev, [f.name]: nextList, model_access_count: activeCount };
          });

          try {
            const res = await callKw('res.users.role', 'set_module_permission', {
              id: recordId,
              args: { module_group: moduleGroup, level },
            });
            if (res?.record) {
              setForm(res.record);
              onSmartCounts?.(res.record._smart_counts ?? []);
            }
            showToast(res?.message || `${moduleGroup}: Updated permissions.`);
          } catch (err: any) {
            showToast(err.message || 'Failed to update module permissions', 'error');
            if (recordId) await loadRecord(recordId);
          } finally {
            setBusyModule(null);
          }
        };

        const activeTotalCount = rows.filter((r) => r.perm_read || r.perm_write || r.perm_create || r.perm_unlink).length;

        const currentModuleGroups: Record<string, Rec[]> = {};
        for (const m of MODULE_ORDER) {
          currentModuleGroups[m] = [];
        }
        for (const r of rows) {
          const grp = String(r.module_group || '').trim() || 'Comms, AI & Backoffice';
          if (!currentModuleGroups[grp]) currentModuleGroups[grp] = [];
          currentModuleGroups[grp].push(r);
        }

        const allModuleNames = Array.from(new Set([...MODULE_ORDER, ...Object.keys(currentModuleGroups)])).filter(
          (grp) => (currentModuleGroups[grp] || []).length > 0,
        );

        const filteredModuleNames = allModuleNames.filter((grp) => {
          if (!filterText) return true;
          const meta = MODULE_META[grp];
          const items = currentModuleGroups[grp] || [];
          return (
            grp.toLowerCase().includes(filterText) ||
            (meta?.desc && meta.desc.toLowerCase().includes(filterText)) ||
            items.some(
              (m) =>
                String(m.name || '').toLowerCase().includes(filterText) ||
                String(m.model_name || '').toLowerCase().includes(filterText),
            )
          );
        });

        const detailedRows = rows.filter((r) => {
          if (selectedModuleFilter !== 'ALL' && String(r.module_group || '').trim() !== selectedModuleFilter) {
            return false;
          }
          if (!filterText) return true;
          return (
            String(r.name || '').toLowerCase().includes(filterText) ||
            String(r.model_name || '').toLowerCase().includes(filterText) ||
            String(r.module_group || '').toLowerCase().includes(filterText)
          );
        });

        return (
          <div className="border border-slate-200 rounded bg-white">
            {/* Standard OpenEduCat / Odoo 19 Light Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={o2mFilters[f.name] ?? ''}
                    onChange={(e) => setO2mFilters((p) => ({ ...p, [f.name]: e.target.value }))}
                    placeholder={rolePermViewMode === 'modules' ? 'Filter modules or models...' : 'Filter models or technical code...'}
                    className="pl-7 pr-6 py-1 text-xs border border-slate-300 rounded bg-white w-60 max-w-full focus:outline-none focus:border-[var(--oe-brand-primary)]"
                  />
                  {o2mFilters[f.name] && (
                    <button
                      type="button"
                      onClick={() => setO2mFilters((p) => ({ ...p, [f.name]: '' }))}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label="Clear filter"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                {rolePermViewMode === 'detailed' && (
                  <select
                    value={selectedModuleFilter}
                    onChange={(e) => setSelectedModuleFilter(e.target.value)}
                    className="px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-700 focus:outline-none focus:border-[var(--oe-brand-primary)]"
                  >
                    <option value="ALL">All Modules ({rows.length})</option>
                    {allModuleNames.map((grp) => (
                      <option key={grp} value={grp}>
                        {grp} ({(currentModuleGroups[grp] || []).length})
                      </option>
                    ))}
                  </select>
                )}

                <span className="text-[11px] text-slate-500">
                  {activeTotalCount} of {rows.length} active
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!ro && recordId && (
                  <div className="inline-flex items-center rounded border border-slate-300 bg-white overflow-hidden divide-x divide-slate-200 text-[11px]">
                    <button
                      type="button"
                      disabled={Boolean(busyModule)}
                      onClick={() => setModuleTier('ALL', 'none')}
                      className="px-2 py-1 text-slate-600 hover:bg-slate-100 font-medium transition-colors"
                      title="Revoke access across all modules"
                    >
                      Revoke All
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyModule)}
                      onClick={() => setModuleTier('ALL', 'read')}
                      className="px-2 py-1 text-slate-600 hover:bg-slate-100 font-medium transition-colors"
                      title="Set all modules to View Only"
                    >
                      View All
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyModule)}
                      onClick={() => setModuleTier('ALL', 'full')}
                      className="px-2 py-1 text-slate-600 hover:bg-slate-100 font-medium transition-colors"
                      title="Grant Full Access across all modules"
                    >
                      Full All
                    </button>
                  </div>
                )}

                <div className="inline-flex items-center rounded border border-slate-300 bg-white overflow-hidden divide-x divide-slate-200 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setRolePermViewMode('modules')}
                    className={`px-2.5 py-1 font-medium inline-flex items-center gap-1 transition-colors ${
                      rolePermViewMode === 'modules'
                        ? '!bg-[var(--oe-brand-primary)] !text-white'
                        : '!bg-white !text-slate-700 hover:!bg-slate-100'
                    }`}
                  >
                    <Layers size={12} />
                    By Module
                  </button>
                  <button
                    type="button"
                    onClick={() => setRolePermViewMode('detailed')}
                    className={`px-2.5 py-1 font-medium inline-flex items-center gap-1 transition-colors ${
                      rolePermViewMode === 'detailed'
                        ? '!bg-[var(--oe-brand-primary)] !text-white'
                        : '!bg-white !text-slate-700 hover:!bg-slate-100'
                    }`}
                  >
                    <SlidersHorizontal size={12} />
                    All Models
                  </button>
                </div>
              </div>
            </div>

            {rolePermViewMode === 'modules' ? (
              <div className="overflow-x-auto min-w-0">
                <table className="w-full min-w-[500px] text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Module</th>
                      <th className="px-3 py-2 font-semibold w-36 whitespace-nowrap">Current Access</th>
                      <th className="px-3 py-2 font-semibold text-right w-56 whitespace-nowrap">Access Level</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredModuleNames.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-3 py-4 text-center text-slate-400">
                          No matching modules
                        </td>
                      </tr>
                    ) : (
                      filteredModuleNames.map((groupName) => {
                        const items = currentModuleGroups[groupName] || [];
                        const visibleItems = filterText
                          ? items.filter(
                              (m) =>
                                groupName.toLowerCase().includes(filterText) ||
                                (MODULE_META[groupName]?.desc || '').toLowerCase().includes(filterText) ||
                                String(m.name || '').toLowerCase().includes(filterText) ||
                                String(m.model_name || '').toLowerCase().includes(filterText),
                            )
                          : items;
                        const tier = getGroupTier(items);
                        const activeCount = getActiveModelCount(items);
                        const isExpanded = Boolean(expandedModules[groupName]);
                        const meta = MODULE_META[groupName] || { Icon: Layers, desc: 'Institutional module records' };
                        const IconComponent = meta.Icon;
                        const isBusy = busyModule === groupName || busyModule === 'ALL';

                        return (
                          <React.Fragment key={groupName}>
                            <tr className="hover:bg-slate-50/80 transition-colors">
                              <td className="px-3 py-2.5 align-middle">
                                <button
                                  type="button"
                                  onClick={() => setExpandedModules((p) => ({ ...p, [groupName]: !p[groupName] }))}
                                  className="w-full text-left flex items-start gap-2 group"
                                >
                                  <span className="mt-0.5 text-slate-400 group-hover:text-slate-700 shrink-0">
                                    {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                  </span>
                                  <IconComponent size={14} className="mt-0.5 text-[var(--oe-brand-primary)] shrink-0" />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-slate-800 text-[12.5px] group-hover:text-[var(--oe-brand-primary)] transition-colors">
                                        {groupName}
                                      </span>
                                      <span className="text-[11px] text-slate-400 font-normal">
                                        ({items.length})
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                                      {meta.desc}
                                    </div>
                                  </div>
                                </button>
                              </td>

                              <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                                {tier === 'none' && (
                                  <span className="inline-block px-2 py-0.5 rounded border border-slate-200 bg-slate-100 text-slate-600 text-[11px] font-medium">
                                    No Access
                                  </span>
                                )}
                                {tier === 'read' && (
                                  <span className="inline-block px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-medium">
                                    View Only
                                  </span>
                                )}
                                {tier === 'write' && (
                                  <span className="inline-block px-2 py-0.5 rounded border border-sky-200 bg-sky-50 text-sky-800 text-[11px] font-medium">
                                    Edit &amp; Create
                                  </span>
                                )}
                                {tier === 'full' && (
                                  <span className="inline-block px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-medium">
                                    Full Access
                                  </span>
                                )}
                                {tier === 'custom' && (
                                  <span className="inline-block px-2 py-0.5 rounded border border-slate-300 bg-slate-50 text-[var(--oe-brand-primary)] text-[11px] font-medium">
                                    Custom ({activeCount}/{items.length})
                                  </span>
                                )}
                              </td>

                              <td className="px-3 py-2.5 align-middle text-right whitespace-nowrap">
                                {!ro && recordId ? (
                                  <div className="inline-flex items-center rounded border border-slate-300 bg-white overflow-hidden divide-x divide-slate-200">
                                    {(
                                      [
                                        ['none', 'None', 'Revoke all permissions in this module'],
                                        ['read', 'View', 'Grant read-only access to this module'],
                                        ['write', 'Edit', 'Grant read, write, and create access (no delete)'],
                                        ['full', 'Full', 'Grant full read, write, create, and delete access'],
                                      ] as const
                                    ).map(([lvl, label, title]) => {
                                      const active = tier === lvl;
                                      return (
                                        <button
                                          key={lvl}
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => setModuleTier(groupName, lvl)}
                                          title={title}
                                          className={`px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                            active
                                              ? lvl === 'none'
                                                ? 'bg-slate-700 text-white'
                                                : 'bg-[var(--oe-brand-primary)] text-white'
                                              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                                          }`}
                                        >
                                          {label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">Read-only</span>
                                )}
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-slate-50/70">
                                <td colSpan={3} className="px-4 py-2.5 border-t border-slate-100">
                                  <div className="border border-slate-200 rounded bg-white overflow-x-auto min-w-0">
                                    <table className="w-full min-w-[480px] text-left text-xs">
                                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                                        <tr>
                                          <th className="px-3 py-1.5 font-semibold">Model</th>
                                          <th className="px-3 py-1.5 font-semibold text-slate-500">Technical Name</th>
                                          <th className="w-14 px-2 py-1.5 font-semibold text-center">Read</th>
                                          <th className="w-14 px-2 py-1.5 font-semibold text-center">Write</th>
                                          <th className="w-14 px-2 py-1.5 font-semibold text-center">Create</th>
                                          <th className="w-14 px-2 py-1.5 font-semibold text-center">Delete</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {visibleItems.map((m) => {
                                          const cleanLabel = String(m.name || '').replace(/\s*\([^)]*\)$/, '');
                                          return (
                                            <tr key={m.id} className="hover:bg-slate-50">
                                              <td className="px-3 py-1.5 text-slate-800">{cleanLabel}</td>
                                              <td className="px-3 py-1.5 font-mono text-[11px] text-slate-500">{m.model_name}</td>
                                              <td className="px-2 py-1.5 text-center">
                                                <input
                                                  type="checkbox"
                                                  checked={Boolean(m.perm_read)}
                                                  disabled={ro}
                                                  onChange={(e) => toggleRowBoolean(m.id, 'perm_read', e.target.checked)}
                                                  className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                                                />
                                              </td>
                                              <td className="px-2 py-1.5 text-center">
                                                <input
                                                  type="checkbox"
                                                  checked={Boolean(m.perm_write)}
                                                  disabled={ro}
                                                  onChange={(e) => toggleRowBoolean(m.id, 'perm_write', e.target.checked)}
                                                  className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                                                />
                                              </td>
                                              <td className="px-2 py-1.5 text-center">
                                                <input
                                                  type="checkbox"
                                                  checked={Boolean(m.perm_create)}
                                                  disabled={ro}
                                                  onChange={(e) => toggleRowBoolean(m.id, 'perm_create', e.target.checked)}
                                                  className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                                                />
                                              </td>
                                              <td className="px-2 py-1.5 text-center">
                                                <input
                                                  type="checkbox"
                                                  checked={Boolean(m.perm_unlink)}
                                                  disabled={ro}
                                                  onChange={(e) => toggleRowBoolean(m.id, 'perm_unlink', e.target.checked)}
                                                  className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                                                />
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="max-h-[460px] overflow-auto min-w-0">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Module</th>
                      <th className="px-3 py-2 font-semibold">Model</th>
                      <th className="px-3 py-2 font-semibold text-slate-500">Technical Name</th>
                      <th className="w-12 px-1.5 py-2 font-semibold text-center">Read</th>
                      <th className="w-12 px-1.5 py-2 font-semibold text-center">Write</th>
                      <th className="w-12 px-1.5 py-2 font-semibold text-center">Create</th>
                      <th className="w-12 px-1.5 py-2 font-semibold text-center">Delete</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detailedRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-4 text-center text-slate-400">
                          No matching models
                        </td>
                      </tr>
                    ) : (
                      detailedRows.map((m) => {
                        const cleanLabel = String(m.name || '').replace(/\s*\([^)]*\)$/, '');
                        return (
                          <tr key={m.id} className="hover:bg-slate-50">
                            <td className="px-3 py-1.5 text-[11px] text-slate-600 whitespace-nowrap">{m.module_group}</td>
                            <td className="px-3 py-1.5 text-slate-800">{cleanLabel}</td>
                            <td className="px-3 py-1.5 font-mono text-[11px] text-slate-500">{m.model_name}</td>
                            <td className="px-1.5 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(m.perm_read)}
                                disabled={ro}
                                onChange={(e) => toggleRowBoolean(m.id, 'perm_read', e.target.checked)}
                                className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                              />
                            </td>
                            <td className="px-1.5 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(m.perm_write)}
                                disabled={ro}
                                onChange={(e) => toggleRowBoolean(m.id, 'perm_write', e.target.checked)}
                                className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                              />
                            </td>
                            <td className="px-1.5 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(m.perm_create)}
                                disabled={ro}
                                onChange={(e) => toggleRowBoolean(m.id, 'perm_create', e.target.checked)}
                                className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                              />
                            </td>
                            <td className="px-1.5 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(m.perm_unlink)}
                                disabled={ro}
                                onChange={(e) => toggleRowBoolean(m.id, 'perm_unlink', e.target.checked)}
                                className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                              />
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      }

      const visibleRows = filterText
        ? rows.filter((row) =>
            cols.some((c) => String(row[`${c}__label`] ?? row[c] ?? '').toLowerCase().includes(filterText)) ||
            String(row.model_name ?? '').toLowerCase().includes(filterText),
          )
        : rows;

      const bulkToggleAccess = async (enable: boolean) => {
        if (!f.relation || f.relation !== 'ir.model.access' || !recordId) return;
        try {
          await Promise.all(
            visibleRows.map((row) =>
              callKw('ir.model.access', 'write', {
                id: row.id,
                vals: { perm_read: enable, perm_write: enable, perm_create: enable, perm_unlink: enable },
              }),
            ),
          );
          await loadRecord(recordId);
          showToast(`${enable ? 'Enabled' : 'Disabled'} ${visibleRows.length} model rule(s).`);
        } catch (err: any) {
          showToast(err.message || 'Bulk update failed', 'error');
        }
      };

      const addLine = async () => {
        if (!f.relation || !f.inverse) return;
        // Persist exactly what the inline selects display (field default, else first option).
        const shownDefaults: Record<string, unknown> = {};
        for (const c of cols) {
          const cf = relDef?.fields[c];
          if (cf?.type === 'selection' && cf.selection && draft[c] === undefined) {
            shownDefaults[c] = cf.default ?? cf.selection[0]?.[0];
          }
        }
        const draftVals = { ...shownDefaults, ...draft };
        if (f.relation === 'op.course.module' && draftVals.video_url && !draft.module_category) {
          draftVals.module_category = 'video';
          draftVals.video_type = 'url';
        }
        if (f.relation === 'op.course.module' && draft.is_module) {
          if (!String(draft.name ?? '').trim()) {
            showToast('Enter a chapter title.', 'error');
            return;
          }
          draftVals.module_category = 'article';
        }
        if (f.relation === 'op.course.module' && !draft.sequence) {
          const maxSeq = rows.reduce((mx: number, r: any) => Math.max(mx, Number(r.sequence) || 0), 0);
          draftVals.sequence = maxSeq + 10;
        }
        if (!recordId) {
          const tempLine = { ...draftVals, id: -Date.now() };
          updateForm((p) => ({ ...p, [f.name]: [...(Array.isArray(p[f.name]) ? p[f.name] : []), tempLine] }));
          setInlineDrafts((p) => ({ ...p, [f.name]: {} }));
          setAddingLineFor(null);
          showToast('Line staged (click Save to persist)');
          return;
        }
        try {
          await callKw(f.relation, 'web_save', { vals: { ...draftVals, [f.inverse]: recordId } });
          setInlineDrafts((p) => ({ ...p, [f.name]: {} }));
          setAddingLineFor(null);
          await loadRecord(recordId);
          showToast('Line added');
        } catch (err: any) {
          showToast(err.message || 'Failed to add line', 'error');
        }
      };

      const moveCourseRow = async (rowId: number, dir: -1 | 1) => {
        if (!recordId || !f.relation) return;
        const order = [...rows];
        const idx = order.findIndex((r) => r.id === rowId);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= order.length) return;
        [order[idx], order[target]] = [order[target], order[idx]];
        try {
          // Renumber 10, 20, 30... so ordering stays stable even if sequences were duplicated.
          await Promise.all(
            order.map((r, i) => (Number(r.sequence) === (i + 1) * 10
              ? null
              : callKw(f.relation!, 'write', { id: r.id, vals: { sequence: (i + 1) * 10 } }))),
          );
          await loadRecord(recordId);
        } catch (err: any) {
          showToast(err.message || 'Reorder failed', 'error');
        }
      };

      const deleteLine = async (rowId: number) => {
        if (!recordId || rowId < 0) {
          updateForm((p) => ({ ...p, [f.name]: (Array.isArray(p[f.name]) ? p[f.name] : []).filter((x: any) => x.id !== rowId) }));
          return;
        }
        if (!f.relation) return;
        await callKw(f.relation, 'unlink', { id: rowId });
        await loadRecord(recordId);
        showToast('Line removed');
      };

      return (
        <div className="border border-slate-200 rounded bg-white">
          {(rows.length > 6 || f.relation === 'ir.model.access' || f.relation === 'ir.rule') && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200">
              <input
                type="text"
                value={o2mFilters[f.name] ?? ''}
                onChange={(e) => setO2mFilters((p) => ({ ...p, [f.name]: e.target.value }))}
                placeholder={f.relation === 'ir.model.access' ? 'Filter models or modules (e.g. hr, library, student)...' : 'Filter rules...'}
                className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white w-72 max-w-full focus:outline-none focus:border-[var(--oe-brand-primary)]"
              />
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-500">{visibleRows.length} of {rows.length}</span>
                {f.relation === 'ir.model.access' && !ro && recordId && visibleRows.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => bulkToggleAccess(true)}
                      className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium hover:bg-emerald-100"
                    >
                      Check Visible
                    </button>
                    <button
                      type="button"
                      onClick={() => bulkToggleAccess(false)}
                      className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-medium hover:bg-rose-100"
                    >
                      Uncheck Visible
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
          <div className={rows.length > 10 ? 'max-h-[420px] overflow-auto' : 'overflow-x-auto'}>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
              <tr>
                {cols.map((c) => {
                  const cf = relDef?.fields[c];
                  const isNum = cf?.type === 'monetary' || cf?.type === 'float' || cf?.type === 'integer';
                  const isBool = cf?.type === 'boolean';
                  return (
                    <th key={c} className={`px-3 py-2 font-semibold ${isNum ? 'text-right' : isBool ? 'text-center' : ''}`}>
                      {cf?.string || c}
                    </th>
                  );
                })}
                {!ro && (canWrite || Boolean(recordId)) && <th className="w-8 px-2 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.length === 0 && !isAdding ? (
                <tr><td colSpan={cols.length + 1} className="px-3 py-3 text-center text-slate-400">No records</td></tr>
              ) : (
                visibleRows.map((row) => (f.relation === 'op.course.module' && row.is_module) ? (
                  <tr key={row.id} className="bg-slate-100/80 border-t border-slate-200">
                    <td colSpan={cols.length} className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => row.id > 0 && navigate({ area: 'module', model: 'op.course.module', recordId: row.id, action: undefined, domain: undefined, view: 'form' })}
                        className="font-semibold text-slate-800 hover:text-[var(--oe-brand-primary)] text-left uppercase tracking-wide text-[11px]"
                        title="Open chapter"
                      >
                        {String(row.name ?? 'Untitled chapter')}
                      </button>
                      <span className="ml-2 text-[10.5px] text-slate-500 normal-case">Chapter</span>
                    </td>
                    {!ro && (
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        {recordId && !filterText && (
                          <>
                            <button type="button" onClick={() => moveCourseRow(row.id, -1)} className="text-slate-400 hover:text-slate-700 px-0.5" title="Move up">
                              <ChevronUp size={12} />
                            </button>
                            <button type="button" onClick={() => moveCourseRow(row.id, 1)} className="text-slate-400 hover:text-slate-700 px-0.5 mr-1" title="Move down">
                              <ChevronDown size={12} />
                            </button>
                          </>
                        )}
                        <button type="button" onClick={() => deleteLine(row.id)} className="text-slate-400 hover:text-rose-600" title="Remove chapter heading (lessons are kept)">
                          <Trash2 size={12} />
                        </button>
                      </td>
                    )}
                  </tr>
                ) : (
                  <tr key={row.id} className="hover:bg-slate-50">
                    {cols.map((c) => {
                      const cf = relDef?.fields[c];
                      const rawVal = row[`${c}__label`] ?? row[c];
                      if (cf?.type === 'boolean') {
                        return (
                          <td key={c} className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(row[c])}
                              disabled={ro}
                              onChange={(e) => toggleRowBoolean(row.id, c, e.target.checked)}
                              className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                            />
                          </td>
                        );
                      }
                      if (cf?.type === 'selection' && cf.selection && f.relation === 'ir.rule' && !ro) {
                        return (
                          <td key={c} className="px-2 py-1.5">
                            <select
                              value={row[c] ?? cf.selection[0]?.[0] ?? ''}
                              onChange={async (e) => {
                                const newVal = e.target.value;
                                setForm((prev: any) => {
                                  const list = Array.isArray(prev[f.name]) ? prev[f.name] : [];
                                  const nextList = list.map((item: any) => (item.id === row.id ? { ...item, [c]: newVal } : item));
                                  return { ...prev, [f.name]: nextList };
                                });
                                try {
                                  await callKw('ir.rule', 'write', { id: row.id, vals: { [c]: newVal } });
                                  showToast('Rule scope updated');
                                } catch (err: any) {
                                  showToast(err.message || 'Update failed', 'error');
                                  if (recordId) await loadRecord(recordId);
                                }
                              }}
                              className="px-2 py-0.5 text-xs border border-slate-200 rounded bg-white text-slate-700"
                            >
                              {cf.selection.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                            </select>
                          </td>
                        );
                      }
                      if (cf?.type === 'monetary') {
                        return (
                          <td key={c} className="px-3 py-2 text-right font-mono whitespace-nowrap">
                            {formatMoney(row[c], currencyCode)}
                          </td>
                        );
                      }
                      if (cf?.type === 'float') {
                        return <td key={c} className="px-3 py-2 text-right font-mono">{Number(row[c] ?? 0).toFixed(2)}</td>;
                      }
                      if (cf?.type === 'integer') {
                        return <td key={c} className="px-3 py-2 text-right font-mono">{Number(row[c] ?? 0)}</td>;
                      }
                      if (cf?.type === 'date') {
                        return <td key={c} className="px-3 py-2 whitespace-nowrap">{formatDate(rawVal) || '—'}</td>;
                      }
                      if (cf?.type === 'datetime') {
                        return <td key={c} className="px-3 py-2 whitespace-nowrap">{formatDateTime(rawVal) || '—'}</td>;
                      }
                      if (c === 'tax_label' && rawVal) {
                        return (
                          <td key={c} className="px-3 py-2 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium whitespace-nowrap">
                              {String(rawVal)}
                            </span>
                          </td>
                        );
                      }
                      if (c === 'name' && f.relation === 'op.course.module' && row.id > 0) {
                        return (
                          <td key={c} className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => navigate({ area: 'module', model: 'op.course.module', recordId: row.id, action: undefined, domain: undefined, view: 'form' })}
                              className="text-[var(--oe-brand-primary)] hover:underline font-medium text-left"
                              title="Open lesson to edit video and preview"
                            >
                              {String(rawVal ?? '—')}
                            </button>
                          </td>
                        );
                      }
                      if (c === 'video_url') {
                        return (
                          <td key={c} className="px-3 py-2 max-w-[260px] truncate text-slate-600" title={String(rawVal ?? '')}>
                            {rawVal ? String(rawVal) : '—'}
                          </td>
                        );
                      }
                      return <td key={c} className="px-3 py-2">{String(rawVal ?? '—')}</td>;
                    })}
                    {!ro && (
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        {f.relation === 'op.course.module' && recordId && !filterText && (
                          <>
                            <button type="button" onClick={() => moveCourseRow(row.id, -1)} className="text-slate-400 hover:text-slate-700 px-0.5" title="Move up">
                              <ChevronUp size={12} />
                            </button>
                            <button type="button" onClick={() => moveCourseRow(row.id, 1)} className="text-slate-400 hover:text-slate-700 px-0.5 mr-1" title="Move down">
                              <ChevronDown size={12} />
                            </button>
                          </>
                        )}
                        <button type="button" onClick={() => deleteLine(row.id)} className="text-slate-400 hover:text-rose-600" title="Remove">
                          <Trash2 size={12} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
              {isAdding && draft.is_module && (
                <tr className="bg-slate-100">
                  <td colSpan={cols.length} className="px-2 py-1.5">
                    <input
                      autoFocus
                      value={draft.name ?? ''}
                      placeholder="Chapter title, e.g. Chapter 1 — Refraction of Light"
                      onChange={(e) => setInlineDrafts((p) => ({ ...p, [f.name]: { ...draft, name: e.target.value } }))}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLine(); } }}
                      className="w-full px-2 py-1 text-xs font-semibold border border-slate-300 rounded bg-white"
                    />
                  </td>
                  <td className="px-2 py-1.5 flex items-center gap-1">
                    <button type="button" onClick={addLine} className="px-2 py-1 rounded bg-[var(--oe-brand-primary)] text-white text-[11px] font-medium">Add</button>
                    <button type="button" onClick={() => setAddingLineFor(null)} className="px-1.5 py-1 rounded bg-slate-200 text-slate-600 text-[11px]">×</button>
                  </td>
                </tr>
              )}
              {isAdding && !draft.is_module && (
                <tr className="bg-blue-50/40">
                  {cols.map((c) => {
                    const cf = relDef?.fields[c];
                    return (
                      <td key={c} className="px-2 py-1.5">
                        {cf?.type === 'many2one' && cf.relation ? (
                          <select
                            value={draft[c] ?? ''}
                            onChange={(e) => setInlineDrafts((p) => ({ ...p, [f.name]: { ...draft, [c]: e.target.value ? Number(e.target.value) : undefined } }))}
                            className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                          >
                            <option value="">Select...</option>
                            {(relOptions[cf.relation] ?? []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                          </select>
                        ) : cf?.type === 'selection' && cf.selection ? (
                          <select
                            value={draft[c] ?? cf.default ?? cf.selection[0]?.[0] ?? ''}
                            onChange={(e) => setInlineDrafts((p) => ({ ...p, [f.name]: { ...draft, [c]: e.target.value } }))}
                            className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                          >
                            {cf.selection.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                          </select>
                        ) : cf?.type === 'boolean' ? (
                          <div className="flex items-center justify-center pt-1">
                            <input
                              type="checkbox"
                              checked={Boolean(draft[c])}
                              onChange={(e) => setInlineDrafts((p) => ({ ...p, [f.name]: { ...draft, [c]: e.target.checked } }))}
                              className="rounded accent-[var(--oe-brand-primary)] cursor-pointer"
                            />
                          </div>
                        ) : (
                          <input
                            type={cf?.type === 'date' ? 'date' : cf?.type === 'integer' || cf?.type === 'float' || cf?.type === 'monetary' ? 'number' : 'text'}
                            value={draft[c] ?? ''}
                            placeholder={cf?.string || c}
                            onChange={(e) => setInlineDrafts((p) => ({
                              ...p,
                              [f.name]: {
                                ...draft,
                                [c]: cf?.type === 'integer' || cf?.type === 'float' || cf?.type === 'monetary' ? Number(e.target.value) : e.target.value,
                              },
                            }))}
                            className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                          />
                        )}
                      </td>
                    );
                  })}
                  <td className="px-2 py-1.5 flex items-center gap-1">
                    <button type="button" onClick={addLine} className="px-2 py-1 rounded bg-[var(--oe-brand-primary)] text-white text-[11px] font-medium">Add</button>
                    <button type="button" onClick={() => setAddingLineFor(null)} className="px-1.5 py-1 rounded bg-slate-200 text-slate-600 text-[11px]">×</button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
          {!ro && !isAdding && canWrite && (
            <div className="px-3 py-1.5 border-t border-slate-100 bg-slate-50/50 flex items-center gap-4">
              <button
                type="button"
                onClick={async () => {
                  const neededRels = cols.map((c) => relDef?.fields[c]).filter((cf) => cf?.type === 'many2one' && cf.relation);
                  for (const cf of neededRels) {
                    if (cf?.relation && !relOptions[cf.relation]) {
                      const r = await callKw(cf.relation, 'name_search', { search: '' }).catch(() => ({ options: [] }));
                      setRelOptions((prev) => ({ ...prev, [cf.relation!]: r.options ?? [] }));
                    }
                  }
                  setInlineDrafts((p) => ({ ...p, [f.name]: {} }));
                  setAddingLineFor(f.name);
                }}
                className="text-[var(--oe-brand-primary)] hover:underline text-xs font-medium"
              >
                {f.relation === 'op.course.module' ? '+ Add a lesson' : '+ Add a line'}
              </button>
              {f.relation === 'op.course.module' && (
                <button
                  type="button"
                  onClick={() => {
                    setInlineDrafts((p) => ({ ...p, [f.name]: { is_module: true } }));
                    setAddingLineFor(f.name);
                  }}
                  className="text-[var(--oe-brand-primary)] hover:underline text-xs font-medium"
                >
                  + Add a chapter
                </button>
              )}
            </div>
          )}
        </div>
      );
    }
    if (f.type === 'date' && focusedDateField !== f.name) {
      const displayVal = val ? formatDate(val) : '';
      return (
        <button
          type="button"
          disabled={ro}
          onClick={() => !ro && setFocusedDateField(f.name)}
          className="oe-input text-left min-h-[26px] text-slate-800"
        >
          {displayVal || <span className="text-slate-300 select-none">—</span>}
        </button>
      );
    }
    if (f.type === 'monetary' && focusedDateField !== f.name) {
      return (
        <button
          type="button"
          disabled={ro}
          onClick={() => !ro && setFocusedDateField(f.name)}
          className="oe-input text-left font-mono font-medium text-slate-800 min-h-[26px]"
        >
          {formatMoney(val, currencyCode)}
        </button>
      );
    }
    const isVideoField = f.name === 'video_url' || f.name === 'material_url' || (typeof val === 'string' && (val.includes('youtube.com') || val.includes('youtu.be')));
    const youtubeEmbed = isVideoField ? getYouTubeEmbedUrl(val) : null;

    return (
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          {f.type === 'monetary' && <span className="text-[11px] text-slate-500">{currencyCode}</span>}
          <input
            type={
              f.name === 'initial_password' || f.name === 'smtp_pass'
                ? 'password'
                : f.type === 'date'
                ? 'date'
                : f.type === 'integer' || f.type === 'float' || f.type === 'monetary'
                ? 'number'
                : 'text'
            }
            placeholder={
              f.name === 'initial_password'
                ? 'Set initial password (min 6 chars, optional)'
                : isVideoField
                ? 'e.g. https://www.youtube.com/watch?v=...'
                : !recordId && (SEQUENCE_BACKED_FIELDS[modelDef.name] ?? []).includes(f.name)
                ? 'Auto-generated on save'
                : undefined
            }
            autoFocus={focusedDateField === f.name}
            onBlur={async () => {
              setFocusedDateField(null);
              if (modelDef.name === 'ir.sequence' && ['pattern', 'padding', 'number_next'].includes(f.name)) {
                try {
                  const oc = await callKw('ir.sequence', 'onchange', { vals: form, field: f.name });
                  if (oc?.value) setForm((p) => ({ ...p, ...oc.value }));
                } catch {
                  // ignore preview refresh error
                }
              }
            }}
            disabled={ro}
            value={val ?? ''}
            onChange={(e) => {
              updateForm({
                ...form,
                [f.name]: f.type === 'integer' || f.type === 'float' || f.type === 'monetary'
                  ? (e.target.value === '' ? '' : Number(e.target.value))
                  : e.target.value,
              });
              if (fieldErrors[f.name]) setFieldErrors((p) => { const c = { ...p }; delete c[f.name]; return c; });
            }}
            className={`oe-input ${fieldErrors[f.name] ? 'border-rose-400 bg-rose-50/30' : ''}`}
          />
        </div>
        {fieldErrors[f.name] && <div className="mt-0.5 text-[11px] text-rose-700">{fieldErrors[f.name]}</div>}
        {youtubeEmbed && (
          <div className="rounded-lg border border-slate-200 overflow-hidden bg-slate-950 shadow-xs w-full max-w-2xl mt-1.5">
            <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-300">
              <span className="font-semibold flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                YouTube Video Player Preview
              </span>
              <a
                href={String(val)}
                target="_blank"
                rel="noreferrer"
                className="text-sky-400 hover:underline flex items-center gap-1"
              >
                Watch on YouTube ↗
              </a>
            </div>
            <div className="relative aspect-video w-full bg-black">
              <iframe
                src={youtubeEmbed}
                title="YouTube Video Preview"
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
            <div className="px-3 py-1.5 bg-slate-900/90 text-[10.5px] text-slate-400 border-t border-slate-800">
              Live preview: this video will stream inside the student LMS course player.
            </div>
          </div>
        )}
      </div>
    );
  };

  const chatterBottom = activeCompany?.chatter_position === 'bottom';
  const allStages = stageField?.selection ?? [];
  const visibleStages = allStages.length <= 5
    ? allStages
    : (() => {
        const keySet = new Set(['draft', 'confirm', 'done', currentStage].filter(Boolean));
        const filtered = allStages.filter(([k]) => keySet.has(k));
        return filtered.length >= 2 ? filtered : allStages.slice(0, 4);
      })();

  const isStudentStacked = modelDef.name === 'op.student';
  const canWriteModel = canWrite;
  const paidAmount = modelDef.name === 'account.move'
    ? Math.max(0, Number(form.amount_total || 0) - Number(form.amount_residual ?? form.amount_total ?? 0))
    : 0;

  return (
    <div className="p-3 bg-[var(--oe-bg-workspace)] min-h-[calc(100vh-6rem)]">
      {/* Side-by-Side (or Bottom) Form Sheet + Chatter matching Real OpenEduCat */}
      <div className={`flex flex-col ${chatterBottom ? '' : 'md:flex-row'} items-start gap-4`}>
        {/* Left: Optional Statusbar + White Form Sheet */}
        <div className={`flex-1 min-w-0 w-full ${chatterBottom ? 'max-w-[1040px] mx-auto' : 'max-w-[910px]'}`}>
          {/* Statusbar Action Buttons + Stage Chevrons: ONLY render if workflow stageField or buttons exist! */}
          {(allStages.length > 0 || (canWriteModel && visibleButtons.length > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-1 border-b border-[#dee2e6]">
              {/* Left: Workflow Action Buttons only (No Save or Delete in statusbar) */}
              <div className="flex flex-wrap items-center gap-1.5">
                {canWriteModel && visibleButtons.map((b) => (
                  <button
                    key={b.name}
                    onClick={() => handleAction(b.name)}
                    className={`px-3 py-1 rounded-[4px] text-[12.5px] font-semibold transition-colors ${
                      b.primary
                        ? 'bg-[var(--oe-brand-primary)] text-white hover:bg-[var(--oe-brand-primary-dark)]'
                        : 'bg-[#f8f9fa] border border-[#dee2e6] text-[#212529] hover:bg-slate-100'
                    }`}
                  >
                    {b.string}
                  </button>
                ))}
                {modelDef.name === 'op.course' && recordId && (
                  <button
                    type="button"
                    onClick={() => {
                      navigate({ area: 'public', publicPath: '/courses', courseId: recordId });
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="px-3 py-1 rounded-[4px] text-[12.5px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1.5"
                  >
                    <PlayCircle size={13} />
                    <span>Launch LMS Player</span>
                  </button>
                )}
              </div>

              {/* Right: Authentic .o_arrow_button Chevrons (concise pipeline without overflow clipping) */}
              {visibleStages.length > 0 && (
                <div className="o_statusbar_status flex items-center overflow-x-auto max-w-full">
                  {visibleStages.map(([k, lbl]) => {
                    const active = k === currentStage;
                    const stageDisabled = !canWriteModel || isPortalUser;
                    return (
                      <button
                        type="button"
                        key={k}
                        disabled={stageDisabled}
                        onClick={() => {
                          if (!stageDisabled && modelDef.stageField) {
                            updateForm((p) => ({ ...p, [modelDef.stageField!]: k }));
                          }
                        }}
                        className={`o_arrow_button ${active ? 'o_arrow_button_current' : ''} ${stageDisabled ? 'cursor-default' : ''}`}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* White Form Sheet */}
          <div className="bg-white rounded-[4px] border border-[#dee2e6] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-6 relative overflow-hidden">
            {Object.keys(fieldErrors).length > 0 && (
              <div className="mb-4 px-3.5 py-2.5 rounded-[4px] border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                <div className="space-y-0.5">
                  <div className="font-semibold">Please resolve the following validation issue(s) before saving:</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {Object.entries(fieldErrors).map(([k, msg]) => (
                      <li key={k}>{msg}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            {modelDef.name === 'account.move' && form.payment_state === 'partial' ? (
              <div className="ribbon ribbon-primary"><span>PARTIAL</span></div>
            ) : modelDef.name === 'account.move' && form.payment_state === 'in_payment' ? (
              <div className="ribbon"><span>IN PAYMENT</span></div>
            ) : modelDef.ribbon && String(form[modelDef.ribbon.field]) === modelDef.ribbon.value ? (
              <div className="ribbon"><span>{modelDef.ribbon.label}</span></div>
            ) : null}

            {/* Identity Header: Students stack Photo above Title/Name (step_71_shot_2), Admissions/Faculty place Photo on Left (step_20_shot_1) */}
            {isPersonForm ? (
              <div className={`flex ${isStudentStacked ? 'flex-col items-start gap-3' : 'flex-col sm:flex-row items-start gap-5'} mb-6`}>
                {(() => {
                  const avatarKey = modelDef.form.avatar || (modelDef.fields.image_1920 ? 'image_1920' : 'image');
                  const avatarVal = form[avatarKey];
                  const personReadOnly = !canWrite || isPortalUser;
                  return (
                    <label
                      title={personReadOnly ? fullName : 'Upload photo'}
                      className={`relative group ${isStudentStacked ? 'w-[100px] h-[100px]' : 'w-[96px] h-[96px]'} rounded-[4px] bg-slate-100 text-slate-700 font-bold text-2xl flex items-center justify-center shrink-0 border border-slate-200 overflow-hidden ${personReadOnly ? 'cursor-default' : 'cursor-pointer'}`}
                    >
                      {typeof avatarVal === 'string' && (avatarVal.startsWith('data:image') || avatarVal.startsWith('http')) ? (
                        <img src={avatarVal} alt={fullName} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[var(--oe-brand-primary)]">{(fullName || 'OE').split(' ').map((x) => x[0]).join('').slice(0, 2).toUpperCase()}</span>
                      )}
                      {!personReadOnly && (
                        <>
                          <span className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[10px] font-medium py-0.5 text-center opacity-0 group-hover:opacity-100 transition-opacity">
                            Edit
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = () => updateForm((p) => ({ ...p, [avatarKey]: String(reader.result || '') }));
                              reader.readAsDataURL(file);
                            }}
                          />
                        </>
                      )}
                    </label>
                  );
                })()}
                <div className="flex-1 min-w-0 w-full space-y-1">
                  <div className="text-[12.5px] text-slate-600 font-medium">{form.title || 'Mr.'}</div>
                  <div className="w-full">
                    <input
                      disabled={!canWrite || isPortalUser}
                      value={form.name || [form.first_name, form.middle_name, form.last_name].filter(Boolean).join(' ') || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const parts = val.trim().split(/\s+/);
                        const first = parts[0] || '';
                        const last = parts.slice(1).join(' ') || '';
                        updateForm({
                          ...form,
                          name: val,
                          first_name: first,
                          last_name: last,
                        });
                      }}
                      placeholder="Full Name *"
                      className="text-[24px] font-normal text-[#212529] border-b border-transparent hover:border-slate-300 focus:border-[var(--oe-brand-primary)] focus:outline-none bg-transparent w-full leading-snug disabled:hover:border-transparent"
                    />
                  </div>
                  <div className="flex flex-col gap-1 text-[12.5px] text-slate-600 pt-1">
                    <span className="flex items-center gap-1.5">
                      <Mail size={13} className="text-[var(--oe-brand-primary)] shrink-0" />
                      <input disabled={!canWrite || isPortalUser} value={form.email ?? ''} onChange={(e) => updateForm({ ...form, email: e.target.value })} placeholder="Email" className="oe-input max-w-xs" />
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Phone size={13} className="text-[var(--oe-brand-primary)] shrink-0" />
                      <input disabled={!canWrite || isPortalUser} value={form.phone ?? ''} onChange={(e) => updateForm({ ...form, phone: e.target.value })} placeholder="Phone" className="oe-input max-w-[180px]" />
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mb-5">
                <div className="text-[12px] font-medium text-slate-600">
                  {modelDef.name === 'account.move' ? 'Customer Invoice' : (modelDef.fields[modelDef.form.title]?.string || 'Name')}
                </div>
                {modelDef.fields[modelDef.form.title]?.type === 'many2one' ? (
                  <div className="max-w-md pt-1">{renderFieldInput(modelDef.fields[modelDef.form.title])}</div>
                ) : (
                  <input
                    value={form[modelDef.form.title] ?? ''}
                    disabled={Boolean(modelDef.fields[modelDef.form.title]?.readonly) || !canWrite || isPortalFieldReadOnly(modelDef.form.title)}
                    onChange={(e) => updateForm({ ...form, [modelDef.form.title]: e.target.value })}
                    placeholder={`Enter ${modelDef.string}...`}
                    className="w-full text-[24px] font-bold text-[#212529] border-b border-transparent hover:border-slate-300 pb-1 focus:outline-none focus:border-[var(--oe-brand-primary)] bg-transparent disabled:hover:border-transparent"
                  />
                )}
              </div>
            )}

            {/* Clean Borderless 2-Column Field Groups */}
            {modelDef.form.groups.filter((fn) => !skipInGroups.has(fn) && !isFieldHiddenBySettings(fn)).length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-10 gap-y-2.5">
                {modelDef.form.groups.filter((fn) => !skipInGroups.has(fn) && !isFieldHiddenBySettings(fn)).map((fn) => {
                  const f = modelDef.fields[fn];
                  if (!f) return null;
                  return (
                    <div key={fn} className="flex items-start gap-3">
                      <label className="w-36 shrink-0 text-[13px] font-medium text-slate-700 pt-1">
                        {term(f.string)}
                        {f.required && <span className="text-[var(--oe-brand-accent)] ml-0.5">*</span>}
                      </label>
                      <div className="flex-1 min-w-0">{renderFieldInput(f)}</div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Odoo Notebook Tabs (Single horizontal line) */}
            {formTabs.length > 0 && (
              <div className="mt-6">
                <div className="flex flex-nowrap overflow-x-auto border-b border-slate-200 gap-0.5">
                  {formTabs.map((tab, i) => (
                    <button
                      key={`${tab.title}-${i}`}
                      type="button"
                      onClick={() => setActiveTab(i)}
                      className={`px-3.5 py-2 text-[13px] rounded-t whitespace-nowrap shrink-0 transition-colors ${
                        activeTab === i
                          ? 'bg-white border border-b-0 border-slate-200 -mb-px font-medium text-[var(--oe-brand-primary)]'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.title}
                    </button>
                  ))}
                </div>
                <div className="pt-4 grid grid-cols-1 lg:grid-cols-2 gap-x-10 gap-y-2.5">
                  {modelDef.name === 'account.move' && formTabs[activeTab]?.title === 'Journal Items' ? (
                    <div className="lg:col-span-2 overflow-x-auto border border-slate-200 rounded">
                      {(() => {
                        const glLines: Rec[] = Array.isArray(form.invoice_line_ids) ? form.invoice_line_ids : [];
                        const sumDr = glLines.reduce((s, l) => s + Number(l.debit ?? 0), 0);
                        const sumCr = glLines.reduce((s, l) => s + Number(l.credit ?? 0), 0);
                        const isBalanced = Math.abs(sumDr - sumCr) <= 0.01;
                        return (
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <tr>
                                <th className="text-left px-3 py-2">Account</th>
                                <th className="text-left px-3 py-2">Label</th>
                                <th className="text-left px-3 py-2">Matching</th>
                                <th className="text-right px-3 py-2">Debit</th>
                                <th className="text-right px-3 py-2">Credit</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {glLines.length === 0 ? (
                                <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">Confirm this entry to generate balanced double-entry Journal Items.</td></tr>
                              ) : (
                                glLines.map((ln, idx) => (
                                  <tr key={ln.id || idx} className="hover:bg-slate-50">
                                    <td className="px-3 py-2 font-medium text-slate-800">{ln.account_id__label || ln.account_name || '-'}</td>
                                    <td className="px-3 py-2 text-slate-700">{ln.name}</td>
                                    <td className="px-3 py-2 font-mono text-[11px] text-emerald-700">{ln.matching_number || '-'}</td>
                                    <td className="px-3 py-2 text-right font-mono">{Number(ln.debit ?? 0) > 0 ? formatMoney(ln.debit, currencyCode) : '-'}</td>
                                    <td className="px-3 py-2 text-right font-mono">{Number(ln.credit ?? 0) > 0 ? formatMoney(ln.credit, currencyCode) : '-'}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                            {glLines.length > 0 && (
                              <tfoot className="bg-slate-50 border-t-2 border-slate-300 font-bold">
                                <tr>
                                  <td colSpan={3} className="px-3 py-2 text-slate-800">
                                    Double-Entry Totals {isBalanced && sumDr > 0 ? '— Balanced' : ''}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono text-[var(--oe-brand-primary)]">{formatMoney(sumDr, currencyCode)}</td>
                                  <td className="px-3 py-2 text-right font-mono text-[var(--oe-brand-primary)]">{formatMoney(sumCr, currencyCode)}</td>
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        );
                      })()}
                    </div>
                  ) : formTabs[activeTab]?.fields.filter((fn) => {
                    if (isFieldHiddenBySettings(fn)) return false;
                    // Lesson form: only show the fields relevant to the chosen lesson type.
                    if (modelDef.name !== 'op.course.module') return true;
                    if (form.is_module) return ['sequence', 'is_published', 'body'].includes(fn);
                    const cat = String(form.module_category || 'document');
                    const byType: Record<string, string[]> = {
                      video: ['video_url'],
                      document: ['document_binary_content', 'document_google_url'],
                      infographic: ['image_binary_content', 'image_google_url'],
                      audio: ['audio_url'],
                      quiz: ['quiz_id', 'pass_percentage'],
                      article: [],
                    };
                    const typed = Object.values(byType).flat();
                    return !typed.includes(fn) || (byType[cat] ?? []).includes(fn);
                  }).map((fn) => {
                    const f = modelDef.fields[fn];
                    if (!f) return null;
                    const isVideoWithEmbed = (fn === 'video_url' || fn === 'material_url' || fn === 'embed_code') && Boolean(getYouTubeEmbedUrl(form[fn]));
                    const full = f.type === 'one2many' || f.type === 'html' || f.type === 'text' || isVideoWithEmbed;
                    const hideSoleOne2ManyLabel = f.type === 'one2many' && modelDef.form.tabs[activeTab].fields.length === 1;
                    return (
                      <div key={fn} className={full ? 'lg:col-span-2 space-y-1' : 'flex items-start gap-3'}>
                        {!hideSoleOne2ManyLabel && (
                          <label className="w-36 shrink-0 text-[13px] font-medium text-slate-700 pt-1">
                            {term(f.string)}
                          </label>
                        )}
                        <div className="flex-1 min-w-0">{renderFieldInput(f)}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Integration Connection Testers on res.config.settings */}
            {modelDef.name === 'res.config.settings' && (
              <div className="mt-6 pt-4 border-t border-slate-200 space-y-2.5 text-xs">
                <div className="font-bold text-slate-800 text-[13px]">Integration Connectivity Testers</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    ['mpesa', 'Test M-Pesa Connection'],
                    ['whatsapp', 'Test WhatsApp Connection'],
                    ['sms', 'Test SMS Connection'],
                    ['email', 'Test SMTP Connection'],
                    ['meetings', 'Test Meeting Connection'],
                    ['sso', 'Test SSO Connection'],
                    ['webhook', 'Test Webhook Connection'],
                    ['ai', 'Test AI Connection'],
                  ].map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch<{ message: string }>('/api/v1/integrations/test', {
                          method: 'POST',
                          body: JSON.stringify({ kind }),
                        });
                        setIntegrationTestResult(res.message);
                        showToast(res.message);
                      }}
                      className="px-3 py-1.5 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {integrationTestResult && (
                  <div className="p-2.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium">
                    {integrationTestResult}
                  </div>
                )}
              </div>
            )}

            {/* Attendance Sheet 4 Smart Summary Counters matching Real OpenEduCat */}
            {modelDef.name === 'op.attendance.sheet' && form._attendance_stats && (
              <div className="mt-5 flex flex-wrap gap-2">
                {[
                  ['Present', form._attendance_stats.present, 'text-emerald-700 bg-emerald-50 border-emerald-200'],
                  ['Absent', form._attendance_stats.absent, 'text-rose-700 bg-rose-50 border-rose-200'],
                  ['Absent Excused', form._attendance_stats.excused, 'text-amber-700 bg-amber-50 border-amber-200'],
                  ['Late', form._attendance_stats.late, 'text-sky-700 bg-sky-50 border-sky-200'],
                ].map(([lbl, cnt, cls]) => (
                  <div key={String(lbl)} className={`px-3 py-1.5 rounded border text-xs font-semibold flex items-center gap-2 ${cls}`}>
                    <span>{lbl}:</span>
                    <span className="font-bold">{cnt}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Duplicate Document Warning & Outstanding Credits Reconciliation Banner (Odoo 19 Parity) */}
            {modelDef.name === 'account.move' && Array.isArray(form._duplicate_moves) && form._duplicate_moves.length > 0 && (
              <div className="mt-4 p-3 rounded border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-center justify-between gap-2">
                <span>
                  <strong>Potential Duplicate Document:</strong> Matches existing entry {form._duplicate_moves.map((d: any) => d.name).join(', ')} with the same partner, date, and amount.
                </span>
              </div>
            )}
            {modelDef.name === 'account.payment' && Array.isArray(form._duplicate_payments) && form._duplicate_payments.length > 0 && (
              <div className="mt-4 p-3 rounded border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-center justify-between gap-2">
                <span>
                  <strong>Potential Duplicate Payment:</strong> Matches existing payment {form._duplicate_payments.map((d: any) => d.name).join(', ')} with the same partner, date, and amount.
                </span>
              </div>
            )}
            {modelDef.name === 'account.move' && Array.isArray(form._outstanding_credits) && form._outstanding_credits.length > 0 && (
              <div className="mt-4 p-3 rounded border border-sky-200 bg-sky-50 text-sky-900 text-xs space-y-2">
                <div className="font-semibold">Outstanding Credits Available for This Account:</div>
                {form._outstanding_credits.map((cr: any) => (
                  <div key={cr.line_id} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-sky-200 rounded px-3 py-1.5">
                    <span>
                      <strong>{cr.name}</strong> ({cr.date}) — Available: <span className="font-mono font-semibold">{formatMoney(cr.amount_available, currencyCode)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await callKw('account.move', 'action_apply_outstanding_credit', { id: recordId, args: { line_id: cr.line_id } });
                        if (res.record) setForm(res.record);
                        await loadRecord(recordId);
                        showToast(res.message || 'Outstanding credit applied');
                      }}
                      className="px-2.5 py-1 rounded bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold text-[11px]"
                    >
                      Apply Credit
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Invoice Totals Box matching step_51_shot_1_05a_invoice_form_1440 */}
            {modelDef.name === 'account.move' && (
              <div className="mt-6 pt-4 border-t border-slate-100 flex flex-wrap items-start justify-between gap-4">
                <textarea
                  rows={2}
                  disabled={!canWrite || isPortalUser}
                  value={form.narration ?? ''}
                  onChange={(e) => updateForm({ ...form, narration: e.target.value })}
                  placeholder="Terms and Conditions"
                  className="oe-input text-[12px] text-slate-600 max-w-sm flex-1 min-w-[200px]"
                />
                <div className="w-64 space-y-1.5 text-[13px] ml-auto">
                  <div className="flex justify-between text-slate-600">
                    <span>Untaxed Amount:</span>
                    <span className="font-mono">{formatMoney(form.amount_untaxed ?? form.amount_total, currencyCode)}</span>
                  </div>
                  {Number(form.amount_tax ?? 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Taxes:</span>
                      <span className="font-mono">{formatMoney(form.amount_tax, currencyCode)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-[15px] text-[#212529] border-t border-slate-200 pt-1">
                    <span>Total:</span>
                    <span className="font-mono">{formatMoney(form.amount_total, currencyCode)}</span>
                  </div>
                  {paidAmount > 0 && (
                    <div className="flex justify-between italic text-slate-600 text-[12px]">
                      <span>Paid on {formatDate(form.invoice_date || new Date().toISOString().slice(0, 10))}</span>
                      <span className="font-mono">{formatMoney(paidAmount, currencyCode)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-semibold text-slate-700 border-t border-slate-200 pt-1">
                    <span>Amount Due:</span>
                    <span className="font-mono">{formatMoney(form.amount_residual ?? (form.payment_state === 'paid' ? 0 : form.amount_total) ?? 0, currencyCode)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Sided (or Bottom) Chatter matching Real OpenEduCat (Collapsed by Default!) */}
        <aside className={`w-full ${chatterBottom ? 'max-w-[1040px] mx-auto bg-white rounded p-4 border border-slate-200' : 'md:w-[340px] lg:w-[440px] xl:w-[520px] bg-white md:bg-transparent rounded p-3 md:p-0 border md:border-none border-slate-200'} shrink-0 text-[13px]`}>
          <div className="flex items-center justify-between gap-1 mb-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setChatterMode(chatterMode === 'comment' ? null : 'comment')}
                className={`px-3 py-1.5 rounded-[4px] text-[12px] font-semibold transition-colors ${
                  chatterMode === 'comment' || chatterMode === null
                    ? 'bg-[var(--oe-brand-primary)] text-white shadow-xs'
                    : 'bg-[#e9ecef] border border-[#dee2e6] text-[#212529] hover:bg-slate-200/70'
                }`}
              >
                Send message
              </button>
              {!isPortalUser && (
                <>
                  <button
                    type="button"
                    onClick={() => setChatterMode(chatterMode === 'note' ? null : 'note')}
                    className={`px-3 py-1.5 rounded-[4px] text-[12px] font-medium transition-colors ${
                      chatterMode === 'note'
                        ? 'bg-[var(--oe-brand-primary)] text-white shadow-xs'
                        : 'bg-[#e9ecef] border border-[#dee2e6] text-[#212529] hover:bg-slate-200/70'
                    }`}
                  >
                    Log note
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatterMode(chatterMode === 'whatsapp' ? null : 'whatsapp')}
                    className={`px-3 py-1.5 rounded-[4px] text-[12px] font-medium transition-colors ${
                      chatterMode === 'whatsapp'
                        ? 'bg-[var(--oe-brand-primary)] text-white shadow-xs'
                        : 'bg-[#e9ecef] border border-[#dee2e6] text-[#212529] hover:bg-slate-200/70'
                    }`}
                  >
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    disabled={!recordId}
                    onClick={() => setShowActivityModal(true)}
                    className="px-2.5 py-1.5 rounded-[4px] text-[12px] font-medium bg-[#e9ecef] border border-[#dee2e6] text-[#212529] hover:bg-slate-200/70 disabled:opacity-50"
                  >
                    Activity
                  </button>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 text-slate-500 text-xs">
              <button
                type="button"
                onClick={() => setChatterSearchOpen(!chatterSearchOpen)}
                title="Search messages"
                className={`p-1 rounded hover:bg-slate-100 ${chatterSearchOpen ? 'text-[var(--oe-brand-primary)] bg-slate-100' : 'hover:text-[var(--oe-brand-primary)]'}`}
              >
                <Search size={14} />
              </button>
              {!isPortalUser && (
                <label className="flex items-center gap-0.5 cursor-pointer hover:text-[var(--oe-brand-primary)]" title="Attach file to record">
                  <Paperclip size={14} />
                  <span>{messages.filter((m) => String(m.body).startsWith('Attached file:')).length || 0}</span>
                  <input
                    id="oe-chatter-file-input"
                    type="file"
                    disabled={!recordId}
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file || !recordId) return;
                      await callKw('mail.message', 'create', {
                        vals: { res_model: modelDef.name, res_id: recordId, body: `Attached file: ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`, message_type: 'note' },
                      });
                      const read = await callKw(modelDef.name, 'web_read', { id: recordId });
                      setMessages(read.messages ?? []);
                      showToast(`Uploaded ${file.name}`);
                    }}
                  />
                </label>
              )}
              <span className="flex items-center gap-0.5"><Users size={14} /> 0</span>
            </div>
          </div>

          {chatterSearchOpen && (
            <div className="mb-3">
              <input
                value={chatterQuery}
                onChange={(e) => setChatterQuery(e.target.value)}
                placeholder="Search chatter messages..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
              />
            </div>
          )}

          {chatterMode && (
            <div className={`mb-4 rounded border p-3 ${chatterMode === 'note' ? 'bg-amber-50/40 border-amber-200/80' : 'bg-white border-slate-200'}`}>
              {chatterMode === 'comment' && (
                <div className="flex items-center gap-1.5 pb-2 mb-2 border-b border-slate-100 text-[11.5px] text-slate-600">
                  <span>To:</span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-800 font-medium">
                    {form.partner_id__label || fullName || 'Followers'}
                  </span>
                </div>
              )}
              <div className="flex items-start gap-2.5">
                <div className="w-7 h-7 rounded bg-[var(--oe-brand-primary)] text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                  {(user?.name || 'A').slice(0, 1).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <textarea
                    rows={chatterExpanded ? 5 : 2}
                    value={chatterText}
                    onChange={(e) => setChatterText(e.target.value)}
                    placeholder={
                      !recordId
                        ? 'Save record to log chatter...'
                        : chatterMode === 'note'
                        ? 'Log an internal note...'
                        : chatterMode === 'whatsapp'
                        ? 'Send a WhatsApp message...'
                        : 'Send a message to followers...'
                    }
                    disabled={!recordId}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
                  />
                  <div className="mt-2 flex items-center justify-between">
                    <button
                      type="button"
                      disabled={!recordId || !chatterText.trim()}
                      onClick={postChatter}
                      className="px-3.5 py-1 rounded bg-[var(--oe-brand-primary)] text-white text-xs font-semibold disabled:opacity-40 hover:bg-[var(--oe-brand-primary-dark)]"
                    >
                      {chatterMode === 'note' ? 'Log' : 'Send'}
                    </button>
                    <div className="flex items-center gap-2 text-slate-400">
                      <button type="button" onClick={() => setChatterText((t) => `${t} 👍`)} title="Insert emoji" className="hover:text-slate-600">
                        <Smile size={14} />
                      </button>
                      <button type="button" onClick={() => document.getElementById('oe-chatter-file-input')?.click()} title="Attach file" className="hover:text-slate-600">
                        <Paperclip size={14} />
                      </button>
                      <button type="button" onClick={() => setChatterExpanded(!chatterExpanded)} title="Toggle composer height" className="hover:text-slate-600">
                        <Maximize2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 text-[11px] text-slate-400 my-3">
            <div className="flex-1 h-px bg-slate-200" />
            <span>{messages[0]?.date ? formatDate(messages[0].date) : 'Today'}</span>
            <div className="flex-1 h-px bg-slate-200" />
          </div>

          <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
            {messages.filter((m) => !chatterQuery.trim() || String(m.body || '').toLowerCase().includes(chatterQuery.toLowerCase())).length === 0 ? (
              <div className="text-center text-xs text-slate-400 py-4">No messages yet.</div>
            ) : (
              messages
                .filter((m) => !chatterQuery.trim() || String(m.body || '').toLowerCase().includes(chatterQuery.toLowerCase()))
                .map((m) => (
                <div key={m.id} className="flex items-start gap-2.5 text-xs">
                  <div className="w-7 h-7 rounded bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <Bot size={14} className="text-[var(--oe-brand-primary)]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-800">{m.author_id__label || 'SabiEdu Bot'}</span>
                      <span className="text-[11px] text-slate-400">{formatDateTime(m.date)}</span>
                    </div>
                    <div className="text-slate-700 mt-0.5 leading-snug">{m.body}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>

      {/* Exact Odoo 19 Schedule Activity Modal matching Real */}
      {showActivityModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded shadow-2xl w-full max-w-[780px] border border-slate-200 overflow-hidden text-[13px]">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-[15px] text-slate-900">Schedule Activity</h4>
              <button onClick={() => setShowActivityModal(false)} className="text-slate-400 hover:text-slate-700 font-bold text-base">×</button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['To-Do', CheckSquare],
                  ['Email', Mail],
                  ['Call', Phone],
                  ['Meeting', Users],
                  ['Document', Upload],
                ] as const).map(([t, Icon]) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setActivityForm((p) => ({
                      ...p,
                      activity_type: t,
                      summary: (!p.summary || ['To-Do', 'Email', 'Call', 'Meeting', 'Document'].includes(p.summary)) ? t : p.summary,
                    }))}
                    className={`px-3 py-1 rounded text-xs font-medium border flex items-center gap-1.5 ${
                      activityForm.activity_type === t
                        ? 'bg-[var(--oe-surface-pale-blue)] border-[var(--oe-brand-primary)] text-[var(--oe-brand-primary)] font-bold'
                        : 'bg-[#f8f9fa] border-[#dee2e6] text-slate-700'
                    }`}
                  >
                    <Icon size={12} />
                    <span>{t}</span>
                  </button>
                ))}
              </div>
              <input
                value={activityForm.summary}
                onChange={(e) => setActivityForm((p) => ({ ...p, summary: e.target.value }))}
                placeholder="Summary (e.g. Call parent regarding tuition)"
                className="w-full text-[16px] font-medium border-b border-slate-300 pb-1.5 focus:outline-none focus:border-[var(--oe-brand-primary)]"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700">Due Date</span>
                  <input
                    type="date"
                    value={activityForm.date_deadline}
                    onChange={(e) => setActivityForm((p) => ({ ...p, date_deadline: e.target.value }))}
                    className="oe-input border-b border-slate-200"
                  />
                </label>
                <div className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700">Assigned to</span>
                  <div className="py-1 text-slate-800 font-medium flex items-center gap-2">
                    <span className="w-5 h-5 rounded bg-[var(--oe-brand-primary)] text-white text-[10px] font-bold flex items-center justify-center">
                      {(user?.name || 'A').slice(0, 1).toUpperCase()}
                    </span>
                    <span>{user?.name || 'Administrator'}</span>
                  </div>
                </div>
              </div>
              <textarea
                rows={3}
                value={activityForm.note}
                onChange={(e) => setActivityForm((p) => ({ ...p, note: e.target.value }))}
                placeholder="Log a note..."
                className="w-full p-2 border border-slate-200 rounded text-xs focus:outline-none focus:border-[var(--oe-brand-primary)]"
              />
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center gap-2">
              <button
                onClick={async () => {
                  await callKw('mail.activity', 'create', {
                    vals: {
                      res_model: modelDef.name,
                      res_id: recordId,
                      summary: activityForm.summary || `${activityForm.activity_type} follow-up`,
                      date_deadline: activityForm.date_deadline,
                      note: activityForm.note,
                      state: 'planned',
                    },
                  });
                  await callKw('mail.message', 'create', {
                    vals: {
                      res_model: modelDef.name,
                      res_id: recordId,
                      body: `Scheduled ${activityForm.activity_type}: ${activityForm.summary || 'Follow-up'} (Due ${formatDate(activityForm.date_deadline)})`,
                      message_type: 'note',
                    },
                  });
                  setShowActivityModal(false);
                  await refreshSession();
                  await loadRecord(recordId);
                  showToast('Activity scheduled');
                }}
                className="px-4 py-1.5 rounded bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold text-xs"
              >
                Save
              </button>
              <button
                onClick={async () => {
                  await callKw('mail.activity', 'create', {
                    vals: {
                      res_model: modelDef.name,
                      res_id: recordId,
                      summary: activityForm.summary || `${activityForm.activity_type} follow-up`,
                      date_deadline: activityForm.date_deadline,
                      note: activityForm.note,
                      state: 'done',
                    },
                  });
                  await callKw('mail.message', 'create', {
                    vals: {
                      res_model: modelDef.name,
                      res_id: recordId,
                      body: `${activityForm.activity_type} done: ${activityForm.summary || 'Follow-up'}${activityForm.note ? ` — ${activityForm.note}` : ''}`,
                      message_type: 'note',
                    },
                  });
                  setShowActivityModal(false);
                  await refreshSession();
                  await loadRecord(recordId);
                  showToast('Activity marked as done');
                }}
                className="px-4 py-1.5 rounded bg-[#e9ecef] hover:bg-slate-200 text-slate-800 font-medium text-xs"
              >
                Mark Done
              </button>
              <button
                onClick={() => setShowActivityModal(false)}
                className="px-4 py-1.5 rounded bg-[#e9ecef] hover:bg-slate-200 text-slate-800 font-medium text-xs"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exact Odoo 19 Register Payment Modal matching Real 2-column layout */}
      {showPayModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded shadow-2xl w-full max-w-[760px] border border-slate-200 overflow-hidden text-[13px]">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-[15px] text-slate-900">Pay</h4>
              <button onClick={() => setShowPayModal(false)} className="text-slate-400 hover:text-slate-700 font-bold text-base">×</button>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3.5 text-xs">
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Journal</span>
                <select
                  value={payForm.journal_id || ''}
                  onChange={(e) => {
                    const jid = Number(e.target.value);
                    const picked = bankJournals.find((j) => j.id === jid);
                    setPayForm((p) => ({
                      ...p,
                      journal_id: jid,
                      journal: picked?.name || p.journal,
                      bankAccount: picked?.bank_account_id__label || picked?.default_account || p.bankAccount,
                    }));
                  }}
                  className="oe-input border-b border-slate-200"
                >
                  {bankJournals.length > 0 ? (
                    bankJournals.map((j) => (
                      <option key={j.id} value={j.id}>{j.name} ({j.code})</option>
                    ))
                  ) : (
                    <option value="">Default Bank / Cash Journal</option>
                  )}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Amount ({currencyCode})</span>
                <input type="number" value={payForm.amount} onChange={(e) => setPayForm((p) => ({ ...p, amount: Number(e.target.value) }))} className="oe-input border-b border-slate-200 font-mono font-bold" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Payment Method</span>
                <select value={payForm.method} onChange={(e) => setPayForm((p) => ({ ...p, method: e.target.value }))} className="oe-input border-b border-slate-200">
                  <option value="Manual Payment">Manual Payment</option>
                  <option value="Electronic Transfer">Electronic Transfer</option>
                  <option value="M-Pesa Express">M-Pesa Express</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Payment Date</span>
                <input type="date" value={payForm.date} onChange={(e) => setPayForm((p) => ({ ...p, date: e.target.value }))} className="oe-input border-b border-slate-200" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Recipient Bank Account</span>
                <input value={payForm.bankAccount} onChange={(e) => setPayForm((p) => ({ ...p, bankAccount: e.target.value }))} className="oe-input border-b border-slate-200" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Memo</span>
                <input value={payForm.memo} onChange={(e) => setPayForm((p) => ({ ...p, memo: e.target.value }))} className="oe-input border-b border-slate-200" />
              </label>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center gap-2">
              <button
                onClick={async () => {
                  setShowPayModal(false);
                  const res = await callKw(modelDef.name, 'action_register_payment', {
                    id: recordId,
                    args: {
                      amount: payForm.amount,
                      journal_id: payForm.journal_id || undefined,
                      journal_name: payForm.journal,
                      method: payForm.method,
                      date: payForm.date,
                      memo: payForm.memo,
                    },
                  });
                  if (res.record) setForm(res.record);
                  await loadRecord(recordId);
                  showToast(res.message || 'Payment registered');
                }}
                className="px-4 py-1.5 rounded bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold text-xs"
              >
                Create Payment
              </button>
              <button
                onClick={() => setShowPayModal(false)}
                className="px-4 py-1.5 rounded bg-[#e9ecef] hover:bg-slate-200 text-slate-800 font-medium text-xs"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* M-Pesa Express STK Push Modal */}
      {showMpesaModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded shadow-2xl w-full max-w-[420px] border border-slate-200 overflow-hidden text-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-emerald-600 text-white">
              <h4 className="font-bold text-[15px] flex items-center gap-2"><Smartphone size={16} /> M-Pesa Express (STK Push)</h4>
              <button onClick={() => setShowMpesaModal(false)} className="text-white/80 hover:text-white font-bold text-base">×</button>
            </div>
            <div className="p-5 space-y-3.5">
              <div className="text-slate-600">
                Invoice <strong>{form.name}</strong> — Balance Due: <strong className="font-mono">{currencyCode} {Number(form.amount_residual ?? form.amount_total ?? 0).toLocaleString()}</strong>
              </div>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Safaricom M-Pesa Phone</span>
                <input
                  value={mpesaForm.phone}
                  onChange={(e) => setMpesaForm((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="+254722810400"
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Amount ({currencyCode})</span>
                <input
                  type="number"
                  value={mpesaForm.amount}
                  onChange={(e) => setMpesaForm((p) => ({ ...p, amount: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono font-bold"
                />
              </label>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center gap-2 justify-end">
              <button onClick={() => setShowMpesaModal(false)} className="px-3.5 py-1.5 rounded bg-[#e9ecef] hover:bg-slate-200 text-slate-800 font-medium">
                Cancel
              </button>
              <button
                onClick={async () => {
                  setShowMpesaModal(false);
                  const res = await callKw(modelDef.name, 'pay_mpesa', {
                    id: recordId,
                    args: { phone: mpesaForm.phone, amount: mpesaForm.amount },
                  });
                  if (res.record) setForm(res.record);
                  await loadRecord(recordId);
                  showToast(res.message || 'M-Pesa STK Push settled!');
                }}
                className="px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                Send M-Pesa Prompt
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Online Quiz Runner / Exam Preview Modal */}
      {showQuizModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded shadow-2xl w-full max-w-[680px] max-h-[88vh] border border-slate-200 flex flex-col overflow-hidden text-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-[15px] text-slate-900">{form.name} — Interactive Quiz Assessment</h4>
              <button onClick={() => setShowQuizModal(false)} className="text-slate-400 hover:text-slate-700 font-bold text-base">×</button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              {(!Array.isArray(form.line_ids) || form.line_ids.length === 0) ? (
                <div className="p-6 text-center text-slate-500 border border-dashed border-slate-200 rounded">
                  No questions added to this quiz yet. Add questions in the Questions tab first.
                </div>
              ) : (
                form.line_ids.map((q: any, idx: number) => (
                  <div key={q.id} className="p-3.5 rounded border border-slate-200 bg-slate-50/50 space-y-2">
                    <div className="font-bold text-slate-900">{idx + 1}. {q.name} ({q.mark || 5} marks)</div>
                    <input
                      value={quizAnswers[q.id] ?? ''}
                      onChange={(e) => setQuizAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                      placeholder="Enter your answer..."
                      className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                    />
                  </div>
                ))
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-slate-500">Time Limit: {form.time_limit_minute || 30} mins · Total Marks: {form.total_marks || 20}</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setShowQuizModal(false)} className="px-3.5 py-1.5 rounded bg-[#e9ecef] text-slate-800 font-medium">Close</button>
                <button
                  onClick={async () => {
                    const lines: any[] = Array.isArray(form.line_ids) ? form.line_ids : [];
                    const totalMarks = lines.reduce((s, l) => s + Number(l.mark || 5), 0) || Number(form.total_marks || 20);
                    const result = await callKw('op.quiz.result', 'web_save', {
                      vals: {
                        name: `QR/${form.id}/${Date.now() % 1000}`,
                        quiz_id: recordId,
                        student_id: user?.student_id || 1,
                        total_marks: totalMarks,
                        state: 'open',
                      },
                    });
                    const resId = result.record.id;
                    for (const l of lines) {
                      const given = String(quizAnswers[l.id] || '').trim();
                      const correct = given && (!l.answer || given.toLowerCase() === String(l.answer).trim().toLowerCase());
                      await callKw('op.quiz.result.line', 'web_save', {
                        vals: {
                          result_id: resId,
                          name: l.name,
                          question_mark: Number(l.mark || 5),
                          mark: correct ? Number(l.mark || 5) : 0,
                          answer: l.answer,
                          given_answer: given || '—',
                        },
                      });
                    }
                    await callKw('op.quiz.result', 'get_action_submit', { id: resId });
                    await callKw('op.quiz.result', 'get_action_done', { id: resId });
                    setShowQuizModal(false);
                    showToast('Quiz submitted and graded!');
                    await loadRecord(recordId);
                  }}
                  className="px-4 py-1.5 rounded bg-[var(--oe-brand-primary)] text-white font-semibold"
                >
                  Submit Quiz & Auto-Grade
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QWeb Print / PDF Preview Modal */}
      {printPreviewHtml && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="bg-white rounded shadow-2xl w-full max-w-[900px] h-[85vh] border border-slate-200 flex flex-col overflow-hidden text-xs">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between bg-white">
              <h4 className="font-bold text-[15px] text-slate-900">Printable QWeb Invoice Report — {form.name}</h4>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const frame = document.getElementById('qweb-print-frame') as HTMLIFrameElement | null;
                    frame?.contentWindow?.print();
                  }}
                  className="px-3.5 py-1.5 rounded bg-[var(--oe-brand-primary)] text-white font-semibold"
                >
                  Print / Save PDF
                </button>
                <button onClick={() => setPrintPreviewHtml(null)} className="px-3 py-1.5 rounded bg-slate-100 text-slate-700 font-semibold">Close</button>
              </div>
            </div>
            <iframe id="qweb-print-frame" srcDoc={printPreviewHtml} title="QWeb Report Preview" className="flex-1 w-full bg-white border-0" />
          </div>
        </div>
      )}
      {/* Set / Change User Password Modal */}
      {showSetPwModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded shadow-2xl w-full max-w-[440px] border border-slate-200 overflow-hidden text-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-[15px] text-slate-900">Set / Change Password — {form.name || form.login}</h4>
              <button type="button" onClick={() => setShowSetPwModal(false)} className="text-slate-400 hover:text-slate-600"><X size={16} /></button>
            </div>
            <div className="p-5 space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  value={pwDraft.password}
                  onChange={(e) => setPwDraft((p) => ({ ...p, password: e.target.value }))}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Confirm Password</label>
                <input
                  type="password"
                  value={pwDraft.confirm}
                  onChange={(e) => setPwDraft((p) => ({ ...p, confirm: e.target.value }))}
                  placeholder="Re-enter new password"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setShowSetPwModal(false)} className="px-3.5 py-1.5 rounded bg-white border border-slate-300 text-slate-700 font-semibold">
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (pwDraft.password.length < 6) {
                    showToast('Password must be at least 6 characters long.', 'error');
                    return;
                  }
                  if (pwDraft.password !== pwDraft.confirm) {
                    showToast('Passwords do not match.', 'error');
                    return;
                  }
                  try {
                    const res = await callKw('res.users', 'set_password', { id: recordId, args: { password: pwDraft.password } });
                    if (res.record) setForm(res.record);
                    setShowSetPwModal(false);
                    showToast(res.message || 'Password updated.');
                    const read = await callKw('res.users', 'web_read', { id: recordId });
                    setMessages(read.messages ?? []);
                  } catch (err: any) {
                    showToast(err?.message || 'Failed to update password', 'error');
                  }
                }}
                className="px-4 py-1.5 rounded bg-[var(--oe-brand-primary)] text-white font-semibold"
              >
                Save Password
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
