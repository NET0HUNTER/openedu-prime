import React, { useEffect, useState } from 'react';
import {
  GraduationCap, User, Users, ShieldCheck, Briefcase, Eye, EyeOff, QrCode,
  MapPin, Phone, Mail, BookOpen, Calendar, Award, ArrowRight, CheckCircle2, ShoppingCart, Search,
  PlayCircle, Circle, MessageSquare, Send, Clock, XCircle,
} from 'lucide-react';
import { useErp } from '../../context/ErpContext';
import { apiFetch, callKw } from '../../lib/api';
import { getYouTubeEmbedUrl } from '../../lib/format';
import { LessonContent } from './LessonContent';
import { PortalHeaderBar } from '../portal/PortalHeaderBar';
import { parseChoices } from '../../../shared/quizGrading';

const LESSON_TYPE_LABEL: Record<string, string> = {
  video: 'Video',
  document: 'Reading / PDF',
  infographic: 'Infographic',
  audio: 'Audio',
  article: 'Article',
  quiz: 'Quiz',
};

export const LoginScreen: React.FC = () => {
  const { settings, loginAsDemo, loginWithEmail, completePasswordReset, navigate, showToast } = useErp();
  const urlToken = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('token') || '' : '';
  const [mode, setMode] = useState<'login' | 'request_reset' | 'reset_token'>(urlToken ? 'reset_token' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (mode === 'reset_token') {
        if (password.length < 6) {
          showToast('Password must be at least 6 characters long.', 'error');
          return;
        }
        if (password !== confirmPassword) {
          showToast('Passwords do not match.', 'error');
          return;
        }
        await completePasswordReset(urlToken, password);
        return;
      }
      if (mode === 'request_reset') {
        const res = await apiFetch<{ message: string }>('/api/v1/auth/request-reset', {
          method: 'POST',
          body: JSON.stringify({ login: email, origin: window.location.origin }),
        });
        showToast(res.message || 'Password setup email dispatched.');
        setMode('login');
        return;
      }
      await loginWithEmail(email, password);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <PublicHeader />
      <main className="flex-1 flex items-center justify-center px-4 py-14">
        {/* Exact centered login layout with full ecosystem demo persona switcher */}
        <div className="w-full max-w-[360px] space-y-4">
          {mode === 'login' && settings.demo_logins !== false && (
            <div className="text-center space-y-2">
              <div className="text-[12.5px] font-medium text-slate-600">Quick Demo Login</div>
              <div className="flex flex-wrap justify-center gap-1">
                {[
                  { role: 'student', label: 'Student', icon: GraduationCap },
                  { role: 'faculty', label: 'Faculty', icon: User },
                  { role: 'teacher', label: 'Teacher', icon: BookOpen },
                  { role: 'parent', label: 'Parent', icon: Users },
                  { role: 'admin', label: 'Admin', icon: ShieldCheck },
                  { role: 'backoffice', label: 'Backoffice', icon: Briefcase },
                ].map((btn) => {
                  const Icon = btn.icon;
                  return (
                    <button
                      key={btn.role}
                      type="button"
                      onClick={() => loginAsDemo(btn.role)}
                      className="px-2.5 py-1 rounded text-[12px] font-medium text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] flex items-center gap-1"
                    >
                      <Icon size={12} /> {btn.label}
                    </button>
                  );
                })}
              </div>
              <div className="pt-1">
                <select
                  aria-label="Switch to specialist staff, teacher, or family account"
                  defaultValue=""
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) return;
                    const [r, l] = val.split('|');
                    loginAsDemo(r, l);
                  }}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-slate-50 text-[11.5px] text-slate-700 font-medium focus:outline-none focus:border-[var(--oe-brand-primary)]"
                >
                  <option value="">More Ecosystem Accounts (Bursar, Nurse, Librarian, Families)...</option>
                  <optgroup label="Specialist Staff (Strict RBAC & KDPA)">
                    <option value="backoffice|bursar@oshwalacademy.sc.ke">Bursar / Accountant — Mr. Peter Kamau</option>
                    <option value="backoffice|nurse@oshwalacademy.sc.ke">School Nurse (KDPA Infirmary) — Nurse Beatrice Otieno</option>
                    <option value="faculty|librarian@oshwalacademy.sc.ke">Campus Librarian — Ms. Grace Wambui</option>
                    <option value="backoffice|transport@oshwalacademy.sc.ke">Transport &amp; Fleet Officer — Mr. Joseph Mutua</option>
                  </optgroup>
                  <optgroup label="Teaching Faculty (Multi-Campus)">
                    <option value="faculty|faculty@oshwalacademy.sc.ke">Dr. Kamau Njoroge — Nairobi Junior &amp; Senior High</option>
                    <option value="faculty|amina.hassan@oshwalacademy.sc.ke">Ms. Amina Hassan — Nairobi Primary &amp; Languages</option>
                    <option value="faculty|simon24njoroge@gmail.com">Simon Njoroge — Mombasa Nyali Campus</option>
                  </optgroup>
                  <optgroup label="Parents &amp; Families (4 Balance Outcomes)">
                    <option value="parent|parent@oshwalacademy.sc.ke">Shah Family (3 Kids: Twins + Primary · Partial/Sibling Discount)</option>
                    <option value="parent|parent.patel@oshwalacademy.sc.ke">Patel Family (Zara Y12 · Paid + KES 15,000 Advance Credit)</option>
                    <option value="parent|parent.doshi@oshwalacademy.sc.ke">Doshi Family (Neel Mombasa · Prior Arrears + Partial Paid)</option>
                    <option value="parent|parent.mehta@oshwalacademy.sc.ke">Mehta Family (Diya Primary IED · 50% Bursary Cleared)</option>
                  </optgroup>
                  <optgroup label="Additional Students">
                    <option value="student|zara.patel@oshwalacademy.sc.ke">Zara Patel — Year 12 AS-Level (Senior High)</option>
                    <option value="student|neel.doshi@oshwalacademy.sc.ke">Neel Doshi — Year 10 IGCSE (Mombasa Nyali)</option>
                  </optgroup>
                </select>
              </div>
              <div className="text-[11px] text-slate-400">Demo password: <span className="font-mono text-slate-500">SabiEdu@2026</span></div>
            </div>
          )}

          {mode === 'reset_token' && (
            <form onSubmit={handleSubmit} className="space-y-3 text-[13px]">
              <h2 className="text-base font-bold text-slate-800 text-center">Set Your Account Password</h2>
              <div>
                <label className="block font-medium text-slate-700 mb-1">New Password</label>
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Confirm Password</label>
                <input
                  type={showPw ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={6}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
                />
              </div>
              <button type="submit" className="w-full py-2 rounded font-medium text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)]">
                Set Password &amp; Sign In
              </button>
              <div className="text-center">
                <button type="button" onClick={() => setMode('login')} className="text-[12px] text-[var(--oe-brand-primary)] hover:underline">
                  Back to Login
                </button>
              </div>
            </form>
          )}

          {mode === 'request_reset' && (
            <form onSubmit={handleSubmit} className="space-y-3 text-[13px]">
              <h2 className="text-base font-bold text-slate-800 text-center">Reset Password</h2>
              <p className="text-xs text-slate-500 text-center">Enter your account login email to receive a password setup link.</p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Account Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="Enter your email"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
                />
              </div>
              <button type="submit" className="w-full py-2 rounded font-medium text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)]">
                Send Password Reset Email
              </button>
              <div className="text-center">
                <button type="button" onClick={() => setMode('login')} className="text-[12px] text-[var(--oe-brand-primary)] hover:underline">
                  Back to Login
                </button>
              </div>
            </form>
          )}

          {mode === 'login' && (
          <form onSubmit={handleSubmit} className="space-y-3 text-[13px]">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email</label>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="Enter your email"
                className="w-full px-3 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-[var(--oe-brand-primary)]"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <label className="font-medium text-slate-700">Password</label>
                <button type="button" onClick={() => setMode('request_reset')} className="text-[12px] text-[var(--oe-brand-primary)] hover:underline">
                  Reset Password
                </button>
              </div>
              <div className="flex border border-slate-300 rounded overflow-hidden">
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="Enter your password"
                  className="flex-1 px-3 py-1.5 focus:outline-none"
                />
                <button type="button" onClick={() => setShowPw(!showPw)} className="px-2.5 bg-white border-l border-slate-300 text-slate-600">
                  {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2 rounded font-medium text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)]"
            >
              Log in
            </button>

            <div className="text-center">
              <button type="button" onClick={() => navigate({ area: 'public', publicPath: '/courses-offered' })} className="text-[12px] text-[var(--oe-brand-primary)] hover:underline">
                Don&apos;t have an account?
              </button>
            </div>

            <div className="text-center text-xs text-slate-500 italic">- or -</div>

            <button
              type="button"
              onClick={() => loginAsDemo('admin')}
              className="w-full py-2 border border-slate-200 rounded font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-2 text-[13px]"
            >
              <QrCode size={14} /> Use a Passkey
            </button>
          </form>
          )}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
};

const PublicHeader: React.FC = () => {
  const { companies, settings, navigate, publicRoutes, route, user } = useErp();
  const [moreOpen, setMoreOpen] = useState(false);
  const hq = companies[0];
  const primaryLinks = publicRoutes.slice(0, 7);
  const overflowLinks = publicRoutes.slice(7);

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-slate-200">
      <div className="max-w-[1260px] mx-auto px-4 h-[58px] flex items-center justify-between gap-4">
        <div className="flex items-center gap-5 min-w-0">
          <button onClick={() => navigate({ area: 'public', publicPath: '/' })} className="flex items-center gap-2 text-left shrink-0 whitespace-nowrap">
            <span className="w-7 h-7 rounded flex items-center justify-center text-white font-bold text-xs shrink-0" style={{ backgroundColor: 'var(--oe-brand-primary)' }}>
              {(hq?.code || 'OE').slice(0, 2)}
            </span>
            <span className="font-semibold text-[14.5px] text-slate-700 whitespace-nowrap max-w-[230px] truncate">{settings.website_title || hq?.name || 'Your Logo'}</span>
          </button>

          <nav className="hidden lg:flex items-center gap-3.5 text-[13px] text-slate-600 shrink-0">
            {primaryLinks.map((lnk) => (
              <button
                key={lnk.path}
                onClick={() => navigate({ area: 'public', publicPath: lnk.path })}
                className={`whitespace-nowrap shrink-0 hover:text-slate-900 ${route.area === 'public' && route.publicPath === lnk.path ? 'font-semibold text-[var(--oe-brand-primary)]' : ''}`}
              >
                {lnk.label}
              </button>
            ))}
            <div className="relative shrink-0">
              <button onClick={() => setMoreOpen(!moreOpen)} className="px-1.5 py-0.5 hover:text-slate-900 font-semibold">+</button>
              {moreOpen && (
                <div className="absolute left-0 mt-2 w-52 bg-white border border-slate-200 rounded shadow-xl py-1 z-50">
                  {overflowLinks.map((lnk) => (
                    <button
                      key={lnk.path}
                      onClick={() => { setMoreOpen(false); navigate({ area: 'public', publicPath: lnk.path }); }}
                      className="w-full text-left px-3.5 py-1.5 hover:bg-slate-50 text-xs text-slate-700"
                    >
                      {lnk.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </nav>
        </div>

        <div className="flex items-center gap-2.5 text-[12.5px] text-slate-600 shrink-0">
          <button onClick={() => navigate({ area: 'public', publicPath: '/shop/cart' })} className="p-2 rounded-full bg-slate-100 hover:bg-slate-200 shrink-0"><ShoppingCart size={14} /></button>
          <button onClick={() => navigate({ area: 'public', publicPath: '/courses-offered' })} className="p-2 rounded-full bg-slate-100 hover:bg-slate-200 shrink-0"><Search size={14} /></button>
          <span className="hidden xl:inline text-xs whitespace-nowrap shrink-0">{hq?.phone || '+254 725 529 622'}</span>
          <span className="hidden sm:inline text-xs whitespace-nowrap shrink-0">English (US) ▾</span>
          {user ? (
            <button
              onClick={() => navigate(user.role === 'student' || user.role === 'parent' ? { area: 'portal' } : { area: 'apps' })}
              className="px-3 py-1.5 rounded border border-slate-300 text-slate-800 hover:bg-slate-50 font-medium whitespace-nowrap shrink-0"
            >
              {user.role === 'student' || user.role === 'parent' ? '← Back to Portal' : '← Apps Menu'}
            </button>
          ) : (
            <button onClick={() => navigate({ area: 'login' })} className="px-3 py-1.5 rounded border border-slate-300 text-slate-800 hover:bg-slate-50 font-medium whitespace-nowrap shrink-0">
              Sign in
            </button>
          )}
          <button
            onClick={() => navigate({ area: 'public', publicPath: '/contactus' })}
            className="px-3.5 py-1.5 rounded font-medium text-white whitespace-nowrap shrink-0"
            style={{ backgroundColor: 'var(--oe-brand-primary)' }}
          >
            Contact Us
          </button>
        </div>
      </div>
    </header>
  );
};

const PublicFooter: React.FC = () => {
  const { companies, navigate } = useErp();
  const hq = companies[0];
  return (
    <footer className="border-t border-slate-200" style={{ backgroundColor: 'var(--oe-surface-cream)' }}>
      <div className="max-w-[1140px] mx-auto px-4 py-10 grid grid-cols-1 md:grid-cols-12 gap-8 text-[13px] text-slate-700">
        <div className="md:col-span-3 space-y-1.5">
          <div className="font-semibold text-slate-900 mb-2">Useful Links</div>
          {[['/', 'Home'], ['/courses-offered', 'Admissions'], ['/program-offered', 'Programs'], ['/digital-library', 'Digital Library'], ['/contactus', 'Contact us']].map(([p, l]) => (
            <button key={p} onClick={() => navigate({ area: 'public', publicPath: p })} className="block text-[var(--oe-brand-primary)] hover:underline">{l}</button>
          ))}
        </div>
        <div className="md:col-span-5 space-y-2">
          <div className="font-semibold text-slate-900">About us</div>
          <p className="leading-relaxed text-slate-600">{hq?.curriculum_summary || 'Holistic international education across Nairobi & Mombasa.'}</p>
          <p className="text-xs text-slate-500">{hq?.board_affiliation}</p>
        </div>
        <div className="md:col-span-4 space-y-1.5">
          <div className="font-semibold text-slate-900 mb-2">Connect with us</div>
          <div className="flex items-center gap-2"><Mail size={13} /> {hq?.email}</div>
          <div className="flex items-center gap-2"><Phone size={13} /> {hq?.phone}</div>
          <div className="flex items-center gap-2 text-xs text-slate-500"><MapPin size={13} /> {hq?.street}, {hq?.city}</div>
        </div>
      </div>
      <div className="border-t border-slate-200/80 py-3 px-4 max-w-[1140px] mx-auto text-[11.5px] text-slate-500 flex flex-wrap justify-between gap-2">
        <span>العربية | 简体中文 | Nederlands | English (US) | Français | Deutsch | Español</span>
        <span>Copyright © {hq?.name || 'OERB'}</span>
      </div>
    </footer>
  );
};

export const PublicWebsite: React.FC = () => {
  const { companies, route, navigate, showToast, user, currencyCode, activeChildId } = useErp();
  const [courses, setCourses] = useState<any[]>([]);
  const [programs, setPrograms] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [alumni, setAlumni] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [quizzes, setQuizzes] = useState<any[]>([]);
  const [pages, setPages] = useState<any[]>([]);
  const [jobPosts, setJobPosts] = useState<any[]>([]);
  const [cart, setCart] = useState<{ product: any; qty: number }[]>([]);
  const [bookingForm, setBookingForm] = useState({ typeId: 1, name: '', email: '', date: '2026-11-24T10:00' });
  const [contactForm, setContactForm] = useState({ contact_name: '', email_from: '', phone: '', name: 'Campus Tour & Admissions Inquiry', description: '' });
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string | string[]>>({});
  const [quizResults, setQuizResults] = useState<Record<number, any>>({});
  const [quizzesLoaded, setQuizzesLoaded] = useState(false);
  const [startedQuizzes, setStartedQuizzes] = useState<Record<number, boolean>>({});
  const [quizSecondsLeft, setQuizSecondsLeft] = useState<Record<number, number>>({});
  const [submittingQuizId, setSubmittingQuizId] = useState<number | null>(null);
  const [confirmUnansweredQuizId, setConfirmUnansweredQuizId] = useState<number | null>(null);
  const [myStudentCourseId, setMyStudentCourseId] = useState<number | null>(null);
  const [myChildStudentUserId, setMyChildStudentUserId] = useState<number | null>(null);
  const [myChildName, setMyChildName] = useState<string>('');
  const [childQuizResults, setChildQuizResults] = useState<any[]>([]);
  const [forumReply, setForumReply] = useState('');
  const [jobApplyForm, setJobApplyForm] = useState({ jobId: 0, partner_name: '', email_from: '', partner_phone: '', cvName: '', notes: '' });
  const [search, setSearch] = useState('');
  const [applyCourseId, setApplyCourseId] = useState<number | null>(null);
  const [applyForm, setApplyForm] = useState({ first_name: '', last_name: '', email: '', phone: '', birth_date: '2011-05-15', citizenship: 'kenyan', prev_institute_id: '' });
  const [appliedApp, setAppliedApp] = useState<any>(null);
  const [lmsEnrollments, setLmsEnrollments] = useState<any[]>([]);
  const [lmsEnrollmentLines, setLmsEnrollmentLines] = useState<any[]>([]);
  const [lmsModules, setLmsModules] = useState<any[]>([]);
  const [lmsLoaded, setLmsLoaded] = useState(false);
  const [activeLmsCourseId, setActiveLmsCourseId] = useState<number | null>(null);
  const [activeModuleId, setActiveModuleId] = useState<number | null>(null);
  const [courseMessages, setCourseMessages] = useState<any[]>([]);
  const [discussionText, setDiscussionText] = useState('');
  const [postingDiscussion, setPostingDiscussion] = useState(false);

  const loadLmsData = async () => {
    try {
      const [enr, enrLines, mod] = await Promise.all([
        callKw('op.course.enrollment', 'search_read', { all_companies: true }).catch(() => ({ records: [] })),
        callKw('op.course.enrollment.line', 'search_read', { all_companies: true }).catch(() => ({ records: [] })),
        callKw('op.course.module', 'search_read', { all_companies: true }).catch(() => ({ records: [] })),
      ]);
      setLmsEnrollments(enr.records ?? []);
      setLmsEnrollmentLines(enrLines.records ?? []);
      setLmsModules(mod.records ?? []);
    } finally {
      setLmsLoaded(true);
    }
  };

  const loadCourseDiscussion = async (courseId: number) => {
    const res = await callKw('mail.message', 'search_read', {
      domain: { model: 'op.course', res_id: courseId },
      all_companies: true,
    }).catch(() => ({ records: [] }));
    setCourseMessages((res.records ?? []).filter((m: any) => m.message_type !== 'note'));
  };

  useEffect(() => {
    if (activeLmsCourseId) {
      loadCourseDiscussion(activeLmsCourseId);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setCourseMessages([]);
    }
  }, [activeLmsCourseId]);

  useEffect(() => {
    const safeList = (model: string) =>
      callKw(model, 'search_read', { all_companies: true }).catch(() => ({ records: [] }));
    Promise.all([
      safeList('op.course'),
      safeList('op.program'),
      safeList('op.digital.library.material'),
      safeList('event.event'),
      !user || !['student', 'parent'].includes(user.role) ? safeList('hr.job') : Promise.resolve({ records: [] }),
      safeList('op.activity.announcement'),
      safeList('op.alumni.group'),
      safeList('product.template'),
      safeList('calendar.online.appointment'),
      safeList('op.quiz'),
      safeList('website.page'),
      safeList('op.job.post'),
    ]).then(([c, pr, m, e, j, a, al, prod, appt, qz, pg, jp]) => {
      setCourses(c.records ?? []);
      setPrograms(pr.records ?? []);
      setMaterials(m.records ?? []);
      setEvents(e.records ?? []);
      setJobs(j.records ?? []);
      setAnnouncements(a.records ?? []);
      setAlumni(al.records ?? []);
      setProducts(prod.records ?? []);
      setAppointments(appt.records ?? []);
      setQuizzes(qz.records ?? []);
      setQuizzesLoaded(true);
      setPages(pg.records ?? []);
      setJobPosts(jp.records ?? []);
      if (appt.records?.[0]) setBookingForm((b) => ({ ...b, typeId: appt.records[0].id }));
    });
    if (user && ['student', 'parent'].includes(user.role)) {
      callKw('op.student', 'search_read', { limit: 1 })
        .then((res) => {
          const st = res.records?.[0];
          setMyStudentCourseId(st?.course_id ? Number(st.course_id) : null);
          setMyChildStudentUserId(st?.user_id ? Number(st.user_id) : null);
          setMyChildName(st?.display_name || st?.first_name || '');
        })
        .catch(() => {
          setMyStudentCourseId(null);
          setMyChildStudentUserId(null);
          setMyChildName('');
        });
      if (user.role === 'parent') {
        callKw('op.quiz.result', 'search_read', { limit: 100 })
          .then((res) => setChildQuizResults(res.records ?? []))
          .catch(() => setChildQuizResults([]));
      }
    } else {
      setMyStudentCourseId(null);
      setMyChildStudentUserId(null);
      setMyChildName('');
      setChildQuizResults([]);
    }
    loadLmsData();
  }, [user?.id, activeChildId]);

  const submitOnlineQuiz = async (qz: any, opts?: { force?: boolean; autoExpired?: boolean }) => {
    if (submittingQuizId === qz.id) return;
    const qs: any[] = qz.line_ids ?? [];
    const unanswered = qs.filter((q) => {
      const a = quizAnswers[q.id];
      return a === undefined || (Array.isArray(a) ? a.length === 0 : String(a).trim() === '');
    });
    if (!opts?.force && !opts?.autoExpired && unanswered.length > 0) {
      setConfirmUnansweredQuizId(qz.id);
      return;
    }
    setConfirmUnansweredQuizId(null);
    setSubmittingQuizId(qz.id);
    try {
      const res = await callKw('op.quiz', 'submit_attempt', {
        id: qz.id,
        args: { answers: Object.fromEntries(qs.map((q) => [q.id, quizAnswers[q.id] ?? ''])) },
      });
      const d = res.data;
      setQuizResults((prev) => ({
        ...prev,
        [qz.id]: {
          quiz_id: qz.id,
          score: d.pct,
          received_marks: d.earned,
          total_marks: d.possible,
          pending: d.pending,
          passed: Boolean(d.passed),
          pass_percentage: Number(d.pass_percentage ?? 50),
          auto_expired: Boolean(opts?.autoExpired),
          grades: d.grades ?? {},
        },
      }));
      showToast(opts?.autoExpired ? 'Time is up! Your quiz was submitted automatically.' : 'Quiz submitted and marked!');
    } catch (err: any) {
      showToast(err?.message || 'Submission failed', 'error');
    } finally {
      setSubmittingQuizId(null);
    }
  };

  // Live 1-second countdown timer for active started online quizzes + auto-submit on 00:00
  useEffect(() => {
    const activeIds = Object.entries(startedQuizzes)
      .filter(([, started]) => started)
      .map(([id]) => Number(id))
      .filter((id) => !quizResults[id]);
    if (activeIds.length === 0) return;
    const t = setInterval(() => {
      setQuizSecondsLeft((prev) => {
        const next = { ...prev };
        for (const qid of activeIds) {
          if (typeof next[qid] === 'number' && next[qid] > 0) next[qid] = next[qid] - 1;
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [startedQuizzes, quizResults]);

  useEffect(() => {
    for (const qz of quizzes) {
      if (startedQuizzes[qz.id] && !quizResults[qz.id] && quizSecondsLeft[qz.id] === 0 && submittingQuizId !== qz.id) {
        submitOnlineQuiz(qz, { autoExpired: true, force: true });
      }
    }
  }, [quizSecondsLeft, startedQuizzes, quizResults, quizzes, submittingQuizId]);

  // Honor preselected courseId passed via navigation route
  useEffect(() => {
    const navCourseId = (route as any).courseId;
    if (navCourseId) setActiveLmsCourseId(Number(navCourseId));
  }, [(route as any).courseId]);

  const submitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/v1/public/apply', {
      method: 'POST',
      body: JSON.stringify({ ...applyForm, course_id: applyCourseId ?? courses[0]?.id }),
    });
    setAppliedApp(res.application);
    showToast(`Application ${res.application.application_number} submitted!`);
  };

  const p = route.publicPath;
  const authProtected = ['/online-exams', '/alumni/job/card', '/campus/jobs'].includes(p);
  const usePortalShell = Boolean(user && ['student', 'parent'].includes(user.role) && (p === '/courses' || p === '/online-exams'));

  return (
    <div className={`min-h-screen flex flex-col ${usePortalShell ? 'bg-[var(--oe-bg-workspace)]' : 'bg-white'}`}>
      {usePortalShell ? <PortalHeaderBar /> : <PublicHeader />}
      <main className="flex-1">
        {authProtected && !user ? (
          <div className="max-w-md mx-auto my-16 p-6 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-3">
            <h2 className="text-lg font-bold text-slate-900">Authentication Required</h2>
            <p className="text-xs text-slate-600">Sign in via the Portal Login to access {p}.</p>
            <button onClick={() => navigate({ area: 'login' })} className="px-4 py-2 rounded text-xs font-semibold text-white bg-[var(--oe-brand-primary)]">
              Go to Sign In
            </button>
          </div>
        ) : p === '/courses' ? (
          (() => {
            const isStaffViewer = Boolean(user && !['student', 'parent'].includes(user.role));
            const isParentViewer = Boolean(user && user.role === 'parent');
            const isPortalViewer = Boolean(user && ['student', 'parent'].includes(user.role));
            const uid = isParentViewer ? (myChildStudentUserId ?? -1) : (user?.id ?? 1);
            const findEnrollment = (cid: number) =>
              lmsEnrollments.find((e) => Number(e.course_id) === cid && (isParentViewer ? true : Number(e.user_id) === Number(uid)));
            const catalogCourses = courses.filter((c) => {
              if (isStaffViewer) return true;
              if (c.is_lms_published === false || c.state === 'draft') return false;
              if (isPortalViewer && myStudentCourseId) {
                const modCount = lmsModules.filter((m) => Number(m.course_id) === Number(c.id) && !m.is_module && m.is_published !== false).length;
                if (Number(c.id) === myStudentCourseId) return true;
                if (findEnrollment(c.id) && modCount > 0) return true;
                return false;
              }
              return true;
            });
            const activeCourse = catalogCourses.find((c) => c.id === activeLmsCourseId) || null;
            const activeEnrollment = activeCourse ? findEnrollment(activeCourse.id) : null;
            const courseRows = activeCourse
              ? lmsModules
                  .filter((m) => Number(m.course_id) === Number(activeCourse.id) && m.is_published !== false && m.active !== false)
                  .sort((a, b) => (a.sequence || 0) - (b.sequence || 0) || Number(a.id) - Number(b.id))
              : [];
            // Chapter headings (is_module) group the lessons that follow them; they are not lessons themselves.
            const courseModules = courseRows.filter((m) => !m.is_module);
            const chapterGroups: { chapter: any | null; items: any[] }[] = [];
            for (const row of courseRows) {
              if (row.is_module) chapterGroups.push({ chapter: row, items: [] });
              else {
                if (chapterGroups.length === 0) chapterGroups.push({ chapter: null, items: [] });
                chapterGroups[chapterGroups.length - 1].items.push(row);
              }
            }
            const chapterOf = (modId: number) => chapterGroups.find((g) => g.items.some((i) => i.id === modId))?.chapter ?? null;
            const enrollmentLines: any[] = activeEnrollment
              ? (
                  lmsEnrollmentLines.filter((l) => Number(l.enrollment_id) === Number(activeEnrollment.id)).length > 0
                    ? lmsEnrollmentLines.filter((l) => Number(l.enrollment_id) === Number(activeEnrollment.id))
                    : (activeEnrollment.enrollment_line ?? [])
                )
              : [];
            const selectedMod = courseModules.find((m) => m.id === activeModuleId) || courseModules[0] || null;
            const selectedLine = selectedMod ? enrollmentLines.find((l) => Number(l.module_id) === Number(selectedMod.id)) : null;

            const enrollInCourse = async (cid: number) => {
              if (!user) {
                showToast('Please sign in to enroll in LMS courses.', 'error');
                navigate({ area: 'login' });
                return;
              }
              try {
                await callKw('op.course', 'enroll_learner', { id: cid, args: { user_id: uid } });
                await loadLmsData();
                setActiveLmsCourseId(cid);
                const firstMod = lmsModules
                  .filter((m) => Number(m.course_id) === Number(cid) && !m.is_module && m.is_published !== false)
                  .sort((a, b) => (a.sequence || 0) - (b.sequence || 0))[0];
                if (firstMod) setActiveModuleId(firstMod.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
                showToast('Enrolled in LMS course!');
              } catch (err: any) {
                showToast(err?.message || 'Unable to enroll', 'error');
              }
            };

            const toggleModuleCompletion = async (modId: number, currentVal: boolean) => {
              if (!activeEnrollment) {
                showToast('Click "Enroll & Start Learning" first to track completion.', 'error');
                return;
              }
              try {
                const line = enrollmentLines.find((l) => Number(l.module_id) === Number(modId));
                if (line) {
                  await callKw('op.course.enrollment.line', 'write', {
                    id: line.id,
                    vals: { is_completed: !currentVal },
                  });
                } else {
                  await callKw('op.course.enrollment.line', 'web_save', {
                    vals: { enrollment_id: activeEnrollment.id, module_id: modId, is_completed: true },
                  });
                }
                await loadLmsData();
                showToast(!currentVal ? 'Lesson marked complete!' : 'Lesson marked incomplete');
              } catch (err: any) {
                showToast(err?.message || 'Unable to update lesson status', 'error');
              }
            };

            const markCourseDone = async () => {
              if (!activeEnrollment) return;
              try {
                await callKw('op.course.enrollment', 'action_complete', { id: activeEnrollment.id });
                await loadLmsData();
                showToast('Course marked completed! Certificate ready.');
              } catch (err: any) {
                showToast(err?.message || 'Complete all lessons before finishing this course.', 'error');
              }
            };

            const postCourseQuestion = async (e: React.FormEvent) => {
              e.preventDefault();
              if (!activeCourse || !discussionText.trim()) return;
              if (!user) {
                showToast('Sign in to post a question.', 'error');
                return;
              }
              setPostingDiscussion(true);
              try {
                await callKw('mail.message', 'web_save', {
                  vals: {
                    model: 'op.course',
                    res_id: activeCourse.id,
                    body: discussionText.trim(),
                    message_type: 'comment',
                    author_name: user.name || 'Learner',
                  },
                });
                setDiscussionText('');
                await loadCourseDiscussion(activeCourse.id);
                showToast('Question posted to course discussion.');
              } catch (err: any) {
                showToast(err?.message || 'Failed to post discussion message', 'error');
              } finally {
                setPostingDiscussion(false);
              }
            };

            if (activeCourse) {
              const pct = Math.min(100, Math.round(Number(activeEnrollment?.progress || 0)));
              const canCompleteCourse = courseModules.length > 0 && pct >= 100;
              return (
                <div className="max-w-[1200px] mx-auto px-4 py-8 space-y-6 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                    <div className="space-y-1">
                      <button
                        onClick={() => {
                          setActiveLmsCourseId(null);
                          setActiveModuleId(null);
                          navigate({ area: 'public', publicPath: '/courses', courseId: undefined });
                        }}
                        className="text-[var(--oe-brand-primary)] font-semibold hover:underline"
                      >
                        ← {isPortalViewer ? 'Back to My Lessons' : 'Back to LMS Catalog'}
                      </button>
                      <h1 className="text-xl font-bold text-slate-900">{activeCourse.name}</h1>
                      <div className="text-slate-500">
                        {activeCourse.code}
                        {chapterGroups.some((g) => g.chapter) ? ` · ${chapterGroups.filter((g) => g.chapter).length} Chapters` : ''}
                        {` · ${courseModules.length} Lessons`}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {activeEnrollment ? (
                        <>
                          <div className="w-48 bg-slate-100 rounded-lg p-2.5 border border-slate-200">
                            <div className="flex justify-between text-[11px] font-semibold mb-1">
                              <span>Progress</span>
                              <span className="text-[var(--oe-brand-primary)]">{pct}%</span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                              <div className="h-full bg-emerald-600 transition-all" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                          {isParentViewer ? (
                            <span className="px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-[var(--oe-brand-primary)] font-semibold">
                              Parent Read-Only View
                            </span>
                          ) : activeEnrollment.state === 'done' && pct === 100 && courseModules.length > 0 ? (
                            <span className="px-3 py-2 rounded-lg bg-emerald-100 text-emerald-800 font-bold inline-flex items-center gap-1.5">
                              <Award size={14} /> Completed &amp; Certified
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!canCompleteCourse}
                              onClick={markCourseDone}
                              title={
                                courseModules.length === 0
                                  ? 'No published lessons available for certification yet'
                                  : pct < 100
                                  ? `Complete all lessons first (${pct}% done)`
                                  : 'Mark course completed and issue certificate'
                              }
                              className={`px-3.5 py-2 rounded-lg font-semibold ${
                                canCompleteCourse
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                  : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                              }`}
                            >
                              {courseModules.length === 0 ? 'No Lessons Yet' : 'Complete Course'}
                            </button>
                          )}
                        </>
                      ) : isParentViewer ? (
                        <span className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 font-semibold">
                          Parent Read-Only View
                        </span>
                      ) : (
                        <button
                          onClick={() => enrollInCourse(activeCourse.id)}
                          className="px-4 py-2 rounded-lg bg-[var(--oe-brand-primary)] text-white font-semibold hover:bg-[var(--oe-brand-primary-dark)]"
                        >
                          Enroll &amp; Start Learning
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                    <aside className="md:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden h-fit">
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                        Course Content ({courseModules.length} lessons)
                      </div>
                      <div>
                        {courseModules.length === 0 ? (
                          <div className="p-4 text-slate-500">No lessons configured yet for this course.</div>
                        ) : chapterGroups.map((group, gi) => {
                          const doneCount = group.items.filter((it) => enrollmentLines.some((l) => Number(l.module_id) === Number(it.id) && l.is_completed)).length;
                          return (
                            <div key={group.chapter?.id ?? `g${gi}`} className="border-b border-slate-100 last:border-b-0">
                              {group.chapter && (
                                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-bold text-slate-800 text-[11.5px] leading-snug">{group.chapter.name}</div>
                                    {group.chapter.body && (
                                      <div className="text-[10.5px] text-slate-500 mt-0.5 line-clamp-2">{String(group.chapter.body).replace(/<[^>]+>/g, ' ').trim()}</div>
                                    )}
                                  </div>
                                  <span className={`shrink-0 text-[10.5px] font-semibold ${doneCount === group.items.length && group.items.length > 0 ? 'text-emerald-700' : 'text-slate-500'}`}>
                                    {doneCount}/{group.items.length}
                                  </span>
                                </div>
                              )}
                              <div className="divide-y divide-slate-100">
                                {group.items.length === 0 && (
                                  <div className="px-4 py-2.5 text-[11px] text-slate-400">No lessons in this chapter yet.</div>
                                )}
                                {group.items.map((mod) => {
                                  const idx = courseModules.findIndex((m) => m.id === mod.id);
                                  const line = enrollmentLines.find((l) => Number(l.module_id) === Number(mod.id));
                                  const isDone = Boolean(line?.is_completed);
                                  const isSelected = selectedMod?.id === mod.id;
                                  return (
                                    <div
                                      key={mod.id}
                                      onClick={() => setActiveModuleId(mod.id)}
                                      className={`py-2.5 pr-3 ${group.chapter ? 'pl-5' : 'pl-3'} flex items-start gap-2.5 cursor-pointer transition-colors ${isSelected ? 'bg-[var(--oe-surface-pale-blue)]/50' : 'hover:bg-slate-50'}`}
                                    >
                                      {isParentViewer ? (
                                        <span className="mt-0.5 shrink-0" title={isDone ? 'Completed by student' : 'Not yet completed'}>
                                          {isDone ? <CheckCircle2 size={16} className="text-emerald-600" /> : <Circle size={16} className="text-slate-300" />}
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (mod.module_category === 'quiz' && !isDone) {
                                              setActiveModuleId(mod.id);
                                              showToast('Pass the quiz to complete this lesson.', 'error');
                                              return;
                                            }
                                            toggleModuleCompletion(mod.id, isDone);
                                          }}
                                          title={isDone ? 'Mark incomplete' : 'Mark complete'}
                                          className="mt-0.5 text-[var(--oe-brand-primary)] shrink-0"
                                        >
                                          {isDone ? <CheckCircle2 size={16} className="text-emerald-600" /> : <Circle size={16} className="text-slate-400" />}
                                        </button>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className={`font-semibold leading-snug ${isSelected ? 'text-[var(--oe-brand-primary)]' : 'text-slate-800'}`}>
                                          {idx + 1}. {mod.name}
                                        </div>
                                        <div className="text-[10.5px] text-slate-500 mt-0.5">
                                          {LESSON_TYPE_LABEL[mod.module_category] || 'Lesson'} · {mod.duration_mins || Math.round(Number(mod.completion_time || 0.5) * 60)} mins
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </aside>

                    <div className="md:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                      {selectedMod ? (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                            <div>
                              {chapterOf(selectedMod.id) && (
                                <div className="text-[10.5px] text-slate-500 font-semibold mb-1">
                                  {chapterOf(selectedMod.id).name} · Lesson {courseModules.findIndex((m) => m.id === selectedMod.id) + 1} of {courseModules.length}
                                </div>
                              )}
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold uppercase text-[10px]">
                                {LESSON_TYPE_LABEL[selectedMod.module_category] || 'Lesson'}
                              </span>
                              <h2 className="text-lg font-bold text-slate-900 mt-1">{selectedMod.name}</h2>
                            </div>
                            {!isParentViewer && activeEnrollment && (selectedMod.module_category !== 'quiz' || selectedLine?.is_completed) && (
                              <button
                                onClick={() => toggleModuleCompletion(selectedMod.id, Boolean(selectedLine?.is_completed))}
                                className={`px-3.5 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${
                                  selectedLine?.is_completed
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-[var(--oe-brand-primary)] text-white'
                                }`}
                              >
                                <CheckCircle2 size={14} />
                                {selectedLine?.is_completed ? 'Completed' : 'Mark Lesson Done'}
                              </button>
                            )}
                          </div>

                          <LessonContent
                            key={selectedMod.id}
                            mod={selectedMod}
                            user={user}
                            onQuizPassed={async () => {
                              if (!isParentViewer && activeEnrollment && !selectedLine?.is_completed) {
                                await toggleModuleCompletion(selectedMod.id, false);
                              }
                            }}
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                            {(() => {
                              const curIdx = courseModules.findIndex((m) => m.id === selectedMod.id);
                              const prevMod = curIdx > 0 ? courseModules[curIdx - 1] : null;
                              return prevMod ? (
                                <button
                                  onClick={() => setActiveModuleId(prevMod.id)}
                                  className="px-3.5 py-1.5 rounded border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Previous Lesson
                                </button>
                              ) : <span />;
                            })()}
                            {(() => {
                              const curIdx = courseModules.findIndex((m) => m.id === selectedMod.id);
                              const nextMod = curIdx >= 0 && curIdx + 1 < courseModules.length ? courseModules[curIdx + 1] : null;
                              if (!nextMod) return null;
                              const isQuiz = selectedMod.module_category === 'quiz';
                              const alreadyDone = Boolean(selectedLine?.is_completed);
                              return (
                                <button
                                  onClick={async () => {
                                    // Quiz lessons are completed only by passing the quiz; parents are strictly read-only.
                                    if (!isParentViewer && !isQuiz && activeEnrollment && !alreadyDone) {
                                      await toggleModuleCompletion(selectedMod.id, false);
                                    }
                                    setActiveModuleId(nextMod.id);
                                  }}
                                  className="px-3.5 py-1.5 rounded bg-[var(--oe-brand-primary)] text-white font-semibold inline-flex items-center gap-1.5"
                                >
                                  {isParentViewer || isQuiz || alreadyDone ? 'Next Lesson' : 'Complete & Next Lesson'} <ArrowRight size={13} />
                                </button>
                              );
                            })()}
                          </div>
                        </>
                      ) : (
                        <div className="py-12 text-center text-slate-500">
                          {courseModules.length === 0
                            ? 'No lessons have been added to this course yet. Check back soon!'
                            : 'Pick a lesson on the left to start learning.'}
                        </div>
                      )}

                      {/* Flat Course Discussion & Q&A */}
                      <div className="pt-5 border-t border-slate-200 space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                            <MessageSquare size={15} className="text-[var(--oe-brand-primary)]" />
                            <span>Course Discussion &amp; Q&amp;A ({courseMessages.length})</span>
                          </h3>
                        </div>
                        {user && !isParentViewer && (activeEnrollment || isStaffViewer) && (
                          <form onSubmit={postCourseQuestion} className="flex gap-2">
                            <input
                              value={discussionText}
                              onChange={(e) => setDiscussionText(e.target.value)}
                              placeholder="Ask a question or share a course note with instructors and classmates..."
                              className="flex-1 px-3 py-2 border border-slate-300 rounded-[4px] bg-white focus:outline-none focus:border-[var(--oe-brand-primary)]"
                            />
                            <button
                              type="submit"
                              disabled={postingDiscussion || !discussionText.trim()}
                              className="px-3.5 py-2 rounded-[4px] bg-[var(--oe-brand-primary)] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                            >
                              <Send size={13} /> Post
                            </button>
                          </form>
                        )}
                        {courseMessages.length === 0 ? (
                          <div className="text-slate-500 bg-slate-50 border border-slate-200 rounded-[4px] p-3">
                            No discussion posts yet. Ask the first question about this course.
                          </div>
                        ) : (
                          <div className="space-y-2 max-h-60 overflow-y-auto">
                            {courseMessages.map((msg) => (
                              <div key={msg.id} className="p-3 rounded-[4px] bg-slate-50 border border-slate-200 space-y-1">
                                <div className="flex items-center justify-between text-[11px] text-slate-500">
                                  <span className="font-semibold text-slate-800">{msg.author_name || 'Member'}</span>
                                  <span>{msg.date ? String(msg.date).slice(0, 16) : ''}</span>
                                </div>
                                <div className="text-slate-700 leading-relaxed">{String(msg.body || '').replace(/<[^>]+>/g, ' ').trim()}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div className="max-w-[1200px] mx-auto px-4 py-8 space-y-6 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold text-slate-900">
                      {isParentViewer
                        ? `${myChildName ? `${myChildName.split(' ')[0]}’s ` : 'Child’s '}Lessons (Parent Read-Only)`
                        : isPortalViewer
                        ? 'My Lessons'
                        : 'LMS eLearning Catalog & Course Player'}
                    </h1>
                    <p className="text-slate-600 mt-1">
                      {isParentViewer
                        ? 'Review your child’s class lessons, study materials, and completion progress. Only students can mark lessons complete.'
                        : isPortalViewer
                        ? 'Open your class lessons, read study notes, watch videos, and track your learning progress.'
                        : 'Enroll in courses, complete interactive lessons, track progress 0%–100%, and take online quizzes.'}
                    </p>
                  </div>
                  <div className="relative w-72">
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={isPortalViewer ? 'Search lessons...' : 'Search LMS courses...'} className="w-full px-3 py-2 border border-slate-300 rounded bg-white" />
                    <Search size={14} className="absolute right-3 top-2.5 text-slate-400" />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {catalogCourses
                    .filter((c) => !search || c.name.toLowerCase().includes(search.toLowerCase()))
                    .map((c) => {
                      const enr = findEnrollment(c.id);
                      const modCount = lmsModules.filter((m) => m.course_id === c.id && !m.is_module && m.is_published !== false).length;
                      const pct = Math.min(100, Math.round(Number(enr?.progress || 0)));
                      return (
                        <div key={c.id} className="rounded-xl border border-slate-200 overflow-hidden bg-white shadow-2xs flex flex-col justify-between">
                          <div className="h-24 flex items-center justify-between px-4 text-white font-bold text-sm" style={{ backgroundColor: 'var(--oe-brand-primary)' }}>
                            <span>{c.code}</span>
                            {enr && (
                              <span className="px-2 py-0.5 rounded-full bg-white/20 text-[10.5px] font-bold">
                                {enr.state === 'done' ? 'Completed' : `${pct}%`}
                              </span>
                            )}
                          </div>
                          <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                            <div>
                              <div className="text-[11px] text-slate-500">
                                {c.company_id__label || 'School Campus'} · {lmsLoaded ? `${modCount} ${modCount === 1 ? 'lesson' : 'lessons'}` : 'Loading lessons...'}
                              </div>
                              <h3 className="text-[15px] font-semibold text-slate-900 mt-1">{c.name}</h3>
                              <p className="text-xs text-slate-600 mt-1 line-clamp-2">{c.short_desc}</p>
                            </div>
                            {enr && (
                              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                <div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} />
                              </div>
                            )}
                            <div className="flex items-center gap-2 pt-1">
                              {!lmsLoaded ? (
                                <span className="px-3.5 py-1.5 rounded text-xs font-medium text-slate-500 bg-slate-100">Loading...</span>
                              ) : isParentViewer ? (
                                <button
                                  onClick={() => {
                                    setActiveLmsCourseId(c.id);
                                    const firstMod = lmsModules.filter((m) => m.course_id === c.id && !m.is_module && m.is_published !== false).sort((a, b) => (a.sequence || 0) - (b.sequence || 0))[0];
                                    if (firstMod) setActiveModuleId(firstMod.id);
                                    window.scrollTo({ top: 0, behavior: 'smooth' });
                                  }}
                                  className="px-3.5 py-1.5 rounded text-xs font-semibold text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] inline-flex items-center gap-1.5"
                                >
                                  <Eye size={13} /> View Lessons (Read-Only)
                                </button>
                              ) : enr ? (
                                <button
                                  onClick={() => {
                                    setActiveLmsCourseId(c.id);
                                    const firstMod = lmsModules.filter((m) => m.course_id === c.id && !m.is_module && m.is_published !== false).sort((a, b) => (a.sequence || 0) - (b.sequence || 0))[0];
                                    if (firstMod) setActiveModuleId(firstMod.id);
                                    window.scrollTo({ top: 0, behavior: 'smooth' });
                                  }}
                                  className="px-3.5 py-1.5 rounded text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 inline-flex items-center gap-1.5"
                                >
                                  <PlayCircle size={13} /> Continue Learning
                                </button>
                              ) : (
                                <button
                                  onClick={() => enrollInCourse(c.id)}
                                  className="px-3.5 py-1.5 rounded text-xs font-semibold text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] inline-flex items-center gap-1.5"
                                >
                                  <span>Enroll Now</span> <ArrowRight size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            );
          })()
        ) : p === '/courses-offered' || applyCourseId ? (
          /* Exact /courses-offered layout matching step_666_shot_1_b3b_pub_courses_offered */
          <div className="max-w-[1200px] mx-auto px-4 py-8 grid grid-cols-1 md:grid-cols-12 gap-8">
            <aside className="md:col-span-3 space-y-6 text-xs text-slate-700">
              <div>
                <div className="font-bold text-slate-900 pb-2 border-b border-slate-200 mb-2">Course Category</div>
                {['Early Years (EYFS)', 'Cambridge Primary', 'IGCSE (KS3–4)', 'AS / A-Level & IAL', 'BTEC Level 3'].map((cat) => (
                  <div key={cat} className="py-1.5 text-slate-600">{cat}</div>
                ))}
              </div>
              <div>
                <div className="font-bold text-slate-900 pb-2 border-b border-slate-200 mb-2">Price Filter</div>
                <div className="py-1">All Fee Structures</div>
              </div>
            </aside>
            <div className="md:col-span-9 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="relative flex-1">
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="w-full px-3 py-2 text-xs border border-slate-300 rounded" />
                  <Search size={14} className="absolute right-3 top-2.5 text-slate-400" />
                </div>
                {applyCourseId && <button onClick={() => { setApplyCourseId(null); setAppliedApp(null); }} className="text-xs text-[var(--oe-brand-primary)] font-semibold hover:underline">← Back</button>}
              </div>

              {applyCourseId ? (
                <div className="max-w-xl bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
                  {appliedApp ? (
                    <div className="space-y-3 text-center py-6">
                      <CheckCircle2 size={36} className="mx-auto text-emerald-600" />
                      <h2 className="text-lg font-bold text-slate-900">Application Received: {appliedApp.application_number}</h2>
                      <p className="text-xs text-slate-600">Your application is now in the Admissions pipeline.</p>
                    </div>
                  ) : (
                    <form onSubmit={submitApplication} className="space-y-3 text-xs">
                      <h2 className="text-base font-bold text-slate-900">Online Admission Form — {courses.find((c) => c.id === applyCourseId)?.name}</h2>
                      <div className="grid grid-cols-2 gap-3">
                        <input required placeholder="First Name *" value={applyForm.first_name} onChange={(e) => setApplyForm({ ...applyForm, first_name: e.target.value })} className="p-2 border border-slate-300 rounded" />
                        <input required placeholder="Last Name *" value={applyForm.last_name} onChange={(e) => setApplyForm({ ...applyForm, last_name: e.target.value })} className="p-2 border border-slate-300 rounded" />
                        <input required type="email" placeholder="Parent Email *" value={applyForm.email} onChange={(e) => setApplyForm({ ...applyForm, email: e.target.value })} className="p-2 border border-slate-300 rounded" />
                        <input required placeholder="Phone (+254...) *" value={applyForm.phone} onChange={(e) => setApplyForm({ ...applyForm, phone: e.target.value })} className="p-2 border border-slate-300 rounded" />
                        <input required type="date" value={applyForm.birth_date} onChange={(e) => setApplyForm({ ...applyForm, birth_date: e.target.value })} className="p-2 border border-slate-300 rounded" />
                        <select value={applyForm.citizenship} onChange={(e) => setApplyForm({ ...applyForm, citizenship: e.target.value })} className="p-2 border border-slate-300 rounded">
                          <option value="kenyan">Kenyan Citizen</option>
                          <option value="non_kenyan">Non-Kenyan (Pupil&apos;s Pass Required)</option>
                        </select>
                      </div>
                      <input placeholder="Previous School / Result" value={applyForm.prev_institute_id} onChange={(e) => setApplyForm({ ...applyForm, prev_institute_id: e.target.value })} className="w-full p-2 border border-slate-300 rounded" />
                      <button type="submit" className="w-full py-2 rounded font-semibold text-white bg-[var(--oe-brand-primary)]">Submit Application</button>
                    </form>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {courses.filter((c) => !search || c.name.toLowerCase().includes(search.toLowerCase())).map((c) => (
                    <div key={c.id} className="rounded-lg border border-slate-200 overflow-hidden bg-white shadow-2xs flex flex-col justify-between">
                      <div className="h-28 flex items-center justify-center text-white font-bold text-sm px-4 text-center" style={{ backgroundColor: 'var(--oe-brand-primary)' }}>
                        {c.code}
                      </div>
                      <div className="p-4 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="text-[11px] text-slate-500">{c.company_id__label}</div>
                          <h3 className="text-[15px] font-medium text-slate-900 mt-1">{c.name}</h3>
                          <p className="text-xs text-slate-600 mt-1.5 line-clamp-2">{c.short_desc}</p>
                        </div>
                        <button onClick={() => setApplyCourseId(c.id)} className="mt-4 w-fit px-3.5 py-1.5 rounded text-xs font-medium text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] inline-flex items-center gap-1.5">
                          <span>Apply</span> <ArrowRight size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : p === '/program-offered' ? (
          <div className="max-w-6xl mx-auto px-4 py-10 space-y-5">
            <h1 className="text-2xl font-bold text-slate-900">Academic Programs & Key Stages</h1>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {programs.map((pr) => (
                <div key={pr.id} className="p-5 rounded-lg border border-slate-200 bg-[var(--oe-surface-cream)]">
                  <div className="text-xs font-bold text-[var(--oe-brand-accent)]">{pr.code}</div>
                  <h3 className="text-lg font-bold text-slate-900 mt-1">{pr.name}</h3>
                  <p className="text-xs text-slate-700 mt-2">{pr.short_desc}</p>
                </div>
              ))}
            </div>
          </div>
        ) : p === '/digital-library' ? (
          <div className="max-w-6xl mx-auto px-4 py-10 space-y-5">
            <h1 className="text-2xl font-bold text-slate-900">Digital Library & Revision Repository</h1>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {materials.map((m) => {
                const vidEmbed = getYouTubeEmbedUrl(m.material_url);
                return (
                  <div key={m.id} className="p-5 rounded-lg border border-slate-200 bg-white space-y-3 flex flex-col justify-between">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <BookOpen size={20} className="text-[var(--oe-brand-primary)]" />
                        {m.material_type && (
                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-slate-100 text-slate-600">
                            {m.material_type}
                          </span>
                        )}
                      </div>
                      <div>
                        <h3 className="font-bold text-sm text-slate-900">{m.name}</h3>
                        <div className="text-xs text-slate-500 mt-0.5">{m.authors || 'Faculty'} · {m.edition || '2026 Edition'}</div>
                      </div>
                    </div>
                    {vidEmbed && (
                      <div className="relative aspect-video w-full rounded overflow-hidden bg-black shadow-xs">
                        <iframe
                          src={vidEmbed}
                          title={m.name}
                          className="w-full h-full border-0"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : p === '/event' ? (
          <div className="max-w-6xl mx-auto px-4 py-10 space-y-5">
            <h1 className="text-2xl font-bold text-slate-900">Campus Events, Clubs & Sports</h1>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {events.map((ev) => (
                <div key={ev.id} className="p-5 rounded-lg border border-slate-200 bg-white flex justify-between items-center">
                  <div>
                    <div className="font-bold text-sm text-slate-900">{ev.name}</div>
                    <div className="text-xs text-slate-500 mt-1"><Calendar size={12} className="inline mr-1" />{ev.venue}</div>
                  </div>
                  <span className="text-xs font-bold px-2.5 py-1 rounded bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)]">
                    {ev.ticket_price > 0 ? `${currencyCode} ${Number(ev.ticket_price).toLocaleString()}` : 'Included'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : p === '/shop' ? (
          <div className="max-w-6xl mx-auto px-4 py-10 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Campus Uniform, Book & Club Shop</h1>
                <p className="text-xs text-slate-500">Order official uniforms, CIE/Edexcel book bundles & specialist club passes</p>
              </div>
              <button
                onClick={() => navigate({ area: 'public', publicPath: '/shop/cart' })}
                className="px-4 py-2 rounded text-xs font-bold text-white bg-[var(--oe-brand-primary)] flex items-center gap-2"
              >
                <ShoppingCart size={14} /> View Cart ({cart.reduce((s, i) => s + i.qty, 0)})
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
              {products.map((pr) => (
                <div key={pr.id} className="rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col justify-between p-4 space-y-3">
                  <div>
                    <div className="text-[10.5px] uppercase font-bold text-[var(--oe-brand-accent)]">{pr.category}</div>
                    <h3 className="font-bold text-sm text-slate-900 mt-1">{pr.name}</h3>
                    <p className="text-xs text-slate-500 mt-1">{pr.description}</p>
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">{currencyCode} {Number(pr.list_price).toLocaleString()}</span>
                    <button
                      onClick={() => {
                        setCart((prev) => {
                          const existing = prev.find((i) => i.product.id === pr.id);
                          return existing
                            ? prev.map((i) => (i.product.id === pr.id ? { ...i, qty: i.qty + 1 } : i))
                            : [...prev, { product: pr, qty: 1 }];
                        });
                        showToast(`Added ${pr.name} to cart`);
                      }}
                      className="px-3 py-1.5 rounded text-xs font-semibold text-white bg-[var(--oe-brand-primary)]"
                    >
                      + Add to Cart
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : p === '/shop/cart' ? (
          <div className="max-w-3xl mx-auto px-4 py-10 space-y-5 text-xs">
            <h1 className="text-2xl font-bold text-slate-900">Your Shopping Cart</h1>
            {cart.length === 0 ? (
              <div className="p-8 border border-dashed border-slate-300 rounded-lg text-center space-y-3">
                <div className="text-slate-500">Your cart is currently empty.</div>
                <button onClick={() => navigate({ area: 'public', publicPath: '/shop' })} className="px-4 py-2 rounded text-white font-semibold bg-[var(--oe-brand-primary)]">
                  Browse Campus Shop
                </button>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                {cart.map((item) => (
                  <div key={item.product.id} className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <div className="font-bold text-sm text-slate-900">{item.product.name}</div>
                      <div className="text-slate-500">Qty: {item.qty} × {currencyCode} {Number(item.product.list_price).toLocaleString()}</div>
                    </div>
                    <div className="font-bold text-sm">{currencyCode} {(item.qty * Number(item.product.list_price)).toLocaleString()}</div>
                  </div>
                ))}
                <div className="flex items-center justify-between text-base font-bold pt-2">
                  <span>Order Total</span>
                  <span>{currencyCode} {cart.reduce((s, i) => s + i.qty * Number(i.product.list_price), 0).toLocaleString()}</span>
                </div>
                <button
                  onClick={async () => {
                    const amount_total = cart.reduce((s, i) => s + i.qty * Number(i.product.list_price), 0);
                    const order_summary = cart.map((i) => `${i.qty}x ${i.product.name}`).join(', ');
                    const res = await callKw('sale.order', 'web_save', { vals: { partner_id: 1, amount_total, order_summary, state: 'sale' } });
                    setCart([]);
                    showToast(`Order ${res.record.name} confirmed!`);
                    navigate({ area: 'public', publicPath: '/shop' });
                  }}
                  className="w-full py-2.5 rounded font-bold text-white bg-emerald-600 hover:bg-emerald-700"
                >
                  Confirm Order & Generate Invoice
                </button>
              </div>
            )}
          </div>
        ) : p === '/booking' ? (
          <div className="max-w-4xl mx-auto px-4 py-10 grid grid-cols-1 md:grid-cols-12 gap-6 text-xs">
            <div className="md:col-span-6 space-y-3">
              <h1 className="text-2xl font-bold text-slate-900">Book an Online Appointment</h1>
              <p className="text-slate-600">Select an appointment type with Campus Heads, Admissions or Careers Guidance</p>
              {appointments.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setBookingForm((b) => ({ ...b, typeId: a.id }))}
                  className={`w-full text-left p-4 rounded-lg border ${bookingForm.typeId === a.id ? 'border-[var(--oe-brand-primary)] bg-[var(--oe-surface-pale-blue)]/30' : 'border-slate-200 bg-white'}`}
                >
                  <div className="font-bold text-sm text-slate-900">{a.name}</div>
                  <div className="text-slate-500 mt-1">{a.staff_in_charge} · {a.duration_hours} hrs</div>
                </button>
              ))}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const appt = appointments.find((a) => a.id === bookingForm.typeId);
                await callKw('calendar.event', 'web_save', {
                  vals: {
                    name: `${appt?.name || 'Appointment'}: ${bookingForm.name}`,
                    start_date: bookingForm.date.replace('T', ' '),
                    location: 'Campus Meeting / Google Meet',
                    description: `Booked by ${bookingForm.name} (${bookingForm.email})`,
                  },
                });
                showToast('Appointment confirmed on Campus Calendar!');
              }}
              className="md:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-3 h-fit"
            >
              <div className="font-bold text-sm text-slate-900">Select Date & Attendee Details</div>
              <input required placeholder="Parent / Visitor Full Name *" value={bookingForm.name} onChange={(e) => setBookingForm({ ...bookingForm, name: e.target.value })} className="oe-input" />
              <input required type="email" placeholder="Email Address *" value={bookingForm.email} onChange={(e) => setBookingForm({ ...bookingForm, email: e.target.value })} className="oe-input" />
              <input required type="datetime-local" value={bookingForm.date} onChange={(e) => setBookingForm({ ...bookingForm, date: e.target.value })} className="oe-input" />
              <button type="submit" className="w-full py-2 rounded font-bold text-white bg-[var(--oe-brand-primary)]">Confirm Booking</button>
            </form>
          </div>
        ) : p === '/online-exams' ? (
          user?.role === 'parent' ? (
            <div className="max-w-4xl mx-auto px-4 py-8 space-y-5 text-xs">
              <div className="bg-white border border-[#dee2e6] rounded-[4px] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold text-slate-900">
                    {myChildName ? `${myChildName.split(' ')[0]}’s Online Quizzes & Scores` : 'Child’s Online Quizzes & Scores'}
                  </h1>
                  <p className="text-slate-600 mt-1">
                    Parent Read-Only Overview — quizzes can only be started and submitted from your child&apos;s student account.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-[4px] bg-sky-50 text-[var(--oe-brand-primary)] border border-sky-200 font-semibold">
                  Parent Read-Only
                </span>
              </div>

              <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-hidden">
                <div className="px-4 py-2.5 bg-[#f8f9fa] border-b border-[#dee2e6] font-bold text-slate-800">
                  Assigned / Open Quizzes ({quizzes.length})
                </div>
                {!quizzesLoaded ? (
                  <div className="p-6 text-center text-slate-500">Loading quizzes...</div>
                ) : quizzes.length === 0 ? (
                  <div className="p-6 text-center text-slate-500">No quizzes are currently open.</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {quizzes.map((qz) => {
                      const qs: any[] = qz.line_ids ?? [];
                      const timeLimit = (Number(qz.time_limit_hr || 0) * 60) + Number(qz.time_limit_minute || 20);
                      const attempts = childQuizResults.filter((r) => Number(r.quiz_id) === Number(qz.id));
                      const bestPct = attempts.length > 0 ? Math.max(...attempts.map((a) => Math.round(Number(a.score || 0)))) : null;
                      return (
                        <div key={qz.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="font-bold text-sm text-slate-900">{qz.name}</div>
                            <div className="text-slate-500 mt-0.5">
                              {qs.length} {qs.length === 1 ? 'question' : 'questions'} · {timeLimit} mins · {qz.total_marks} marks · Pass mark: 50%
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {bestPct !== null ? (
                              <span className={`px-2.5 py-1 rounded-[4px] font-bold border ${bestPct >= 50 ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                                Best Score: {bestPct}% ({attempts.length} {attempts.length === 1 ? 'attempt' : 'attempts'})
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-[4px] bg-slate-100 text-slate-600 font-semibold">
                                Not Attempted Yet
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="bg-white border border-[#dee2e6] rounded-[4px] overflow-x-auto">
                <div className="px-4 py-2.5 bg-[#f8f9fa] border-b border-[#dee2e6] font-bold text-slate-800">
                  Recent Quiz Attempts ({childQuizResults.length})
                </div>
                {childQuizResults.length === 0 ? (
                  <div className="p-6 text-center text-slate-500">No quiz attempts submitted yet.</div>
                ) : (
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Quiz</th>
                        <th className="px-4 py-2 font-semibold">Date</th>
                        <th className="px-4 py-2 font-semibold text-right">Marks</th>
                        <th className="px-4 py-2 font-semibold text-right">Score</th>
                        <th className="px-4 py-2 font-semibold">Outcome</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {childQuizResults.map((qr) => {
                        const pct = Math.round(Number(qr.score || 0));
                        const passed = pct >= 50;
                        return (
                          <tr key={qr.id} className="hover:bg-slate-50">
                            <td className="px-4 py-2 font-semibold text-slate-900">{qr.quiz_id__label || qr.name}</td>
                            <td className="px-4 py-2 text-slate-600">{qr.submit_date ? String(qr.submit_date).slice(0, 16) : '—'}</td>
                            <td className="px-4 py-2 text-right font-mono">{qr.received_marks ?? 0} / {qr.total_marks ?? 0}</td>
                            <td className={`px-4 py-2 text-right font-mono font-bold ${passed ? 'text-emerald-700' : 'text-rose-700'}`}>{pct}%</td>
                            <td className="px-4 py-2">
                              <span className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold border ${passed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                                {passed ? 'Passed' : 'Needs Another Try'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : (
          <div className="max-w-3xl mx-auto px-4 py-8 space-y-5 text-xs">
            <div className="bg-white border border-[#dee2e6] rounded-[4px] px-5 py-4">
              <h1 className="text-xl font-bold text-slate-900">My Online Quizzes</h1>
              <p className="text-slate-600 mt-1">Click Start Quiz when you are ready, answer each question carefully, and check your score right away.</p>
            </div>
            {!quizzesLoaded ? (
              <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">Loading your quizzes...</div>
            ) : quizzes.length === 0 ? (
              <div className="p-8 text-center text-slate-500 bg-white border border-[#dee2e6] rounded-[4px]">No quizzes are open right now.</div>
            ) : quizzes.map((qz) => {
              const qs: any[] = qz.line_ids ?? [];
              const timeLimit = (Number(qz.time_limit_hr || 0) * 60) + Number(qz.time_limit_minute || 20);
              const isStarted = Boolean(startedQuizzes[qz.id]);
              const qResult = quizResults[qz.id] ?? null;
              const isDone = Boolean(qResult);
              const secsLeft = quizSecondsLeft[qz.id] ?? timeLimit * 60;
              const minsStr = String(Math.floor(secsLeft / 60)).padStart(2, '0');
              const secsStr = String(secsLeft % 60).padStart(2, '0');
              const answeredCount = qs.filter((q) => {
                const a = quizAnswers[q.id];
                return a !== undefined && (Array.isArray(a) ? a.length > 0 : String(a).trim() !== '');
              }).length;
              const unansweredCount = qs.length - answeredCount;
              const passPct = Number(qResult?.pass_percentage ?? 50);
              const scoreNum = Number(qResult?.score ?? 0);
              const passed = Boolean(qResult?.passed);
              const pendingCount = Number(qResult?.pending ?? 0);

              const resultBannerTone = passed
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : pendingCount > 0
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-900';

              const resultHeadline = !qResult
                ? ''
                : passed
                ? scoreNum >= 80
                  ? `Excellent work! Your Score: ${scoreNum}% (${qResult.received_marks} / ${qResult.total_marks} marks)`
                  : `Well done — you passed! Your Score: ${scoreNum}% (${qResult.received_marks} / ${qResult.total_marks} marks)`
                : pendingCount > 0
                ? `Quiz submitted! Score so far: ${scoreNum}% (${qResult.received_marks} / ${qResult.total_marks} marks)`
                : `Keep practicing! Your Score: ${scoreNum}% (${qResult.received_marks} / ${qResult.total_marks} marks)`;

              return (
                <div key={qz.id} className="bg-white border border-[#dee2e6] rounded-[4px] p-5 space-y-4">
                  <div className="flex flex-wrap justify-between items-center gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">{qz.name}</h2>
                      <div className="text-slate-500 mt-0.5">
                        {qs.length} {qs.length === 1 ? 'question' : 'questions'} · {timeLimit} mins · {qz.total_marks} marks · Pass mark: 50%
                      </div>
                    </div>
                    {isStarted && !isDone ? (
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 rounded-[4px] bg-slate-100 text-slate-700 font-semibold">
                          Answered {answeredCount} / {qs.length}
                        </span>
                        <span className={`px-3 py-1 rounded-[4px] font-mono font-bold inline-flex items-center gap-1.5 ${secsLeft <= 60 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-sky-50 text-[var(--oe-brand-primary)] border border-sky-200'}`}>
                          <Clock size={13} /> {minsStr}:{secsStr} left
                        </span>
                      </div>
                    ) : isDone ? (
                      passed ? (
                        <span className="px-2.5 py-1 rounded-[4px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">Passed</span>
                      ) : pendingCount > 0 ? (
                        <span className="px-2.5 py-1 rounded-[4px] bg-amber-50 text-amber-800 border border-amber-200 font-bold">Teacher Review</span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-[4px] bg-rose-50 text-rose-700 border border-rose-200 font-bold">Needs Another Try</span>
                      )
                    ) : (
                      <span className="px-2.5 py-1 rounded-[4px] bg-sky-50 text-[var(--oe-brand-primary)] border border-sky-200 font-bold">Ready</span>
                    )}
                  </div>

                  {!isStarted && !isDone ? (
                    <div className="p-4 rounded-[4px] bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="font-semibold text-slate-800">Before you begin:</div>
                        <p className="text-slate-600">
                          You have <strong>{timeLimit} minutes</strong> to answer <strong>{qs.length} {qs.length === 1 ? 'question' : 'questions'}</strong> (pass mark: <strong>50%</strong>).
                          {qz.show_answer !== false
                            ? ' You will see your score and right answers right after you finish.'
                            : ' You will see your score right after you finish.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={qs.length === 0}
                        onClick={() => {
                          setConfirmUnansweredQuizId(null);
                          setStartedQuizzes((prev) => ({ ...prev, [qz.id]: true }));
                          setQuizSecondsLeft((prev) => ({ ...prev, [qz.id]: timeLimit * 60 }));
                        }}
                        className="px-5 py-2.5 rounded-[4px] font-bold text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <PlayCircle size={15} /> Start Quiz
                      </button>
                    </div>
                  ) : isDone ? (
                    <div className="space-y-4">
                      <div className={`p-4 rounded-[4px] border flex flex-wrap items-center justify-between gap-3 ${resultBannerTone}`}>
                        <div className="space-y-1">
                          <div className="text-sm font-bold">{resultHeadline}</div>
                          {qResult.auto_expired && (
                            <div className="text-[11.5px]">Time ran out — your quiz was submitted automatically.</div>
                          )}
                          {!passed && pendingCount === 0 && (
                            <div className="text-[11.5px]">
                              You need <strong>{passPct}%</strong> to pass. Review the answers below and try again!
                            </div>
                          )}
                          {pendingCount > 0 && (
                            <div className="text-[11.5px]">{pendingCount} written answer(s) will be checked by your teacher.</div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setQuizResults((prev) => {
                              const next = { ...prev };
                              delete next[qz.id];
                              return next;
                            });
                            setQuizAnswers((prev) => {
                              const next = { ...prev };
                              for (const q of qs) delete next[q.id];
                              return next;
                            });
                            setConfirmUnansweredQuizId(null);
                            setStartedQuizzes((prev) => ({ ...prev, [qz.id]: true }));
                            setQuizSecondsLeft((prev) => ({ ...prev, [qz.id]: timeLimit * 60 }));
                          }}
                          className="px-3.5 py-1.5 rounded-[4px] bg-white border border-slate-300 text-slate-800 font-semibold hover:bg-slate-50"
                        >
                          Try Again
                        </button>
                      </div>
                      <div className="space-y-2.5">
                        <div className="font-bold text-slate-800">Answer Review</div>
                        {qs.map((q: any, idx: number) => {
                          const g = qResult.grades?.[q.id] ?? qResult.grades?.[String(q.id)];
                          const givenRaw = quizAnswers[q.id];
                          const givenText = Array.isArray(givenRaw)
                            ? (givenRaw.length > 0 ? givenRaw.join(', ') : 'No answer')
                            : (String(givenRaw ?? '').trim() || 'No answer');
                          const isRight = g?.correct === true;
                          const isPending = g?.correct === null;
                          return (
                            <div
                              key={q.id}
                              className={`p-3 rounded-[4px] border space-y-1 ${
                                isRight
                                  ? 'bg-emerald-50/50 border-emerald-200'
                                  : isPending
                                  ? 'bg-amber-50/50 border-amber-200'
                                  : 'bg-rose-50/50 border-rose-200'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="font-semibold text-slate-900">{idx + 1}. {q.name || q.question}</div>
                                <span className={`shrink-0 font-bold inline-flex items-center gap-1 ${isRight ? 'text-emerald-700' : isPending ? 'text-amber-700' : 'text-rose-700'}`}>
                                  {isRight ? <CheckCircle2 size={13} /> : isPending ? <Clock size={13} /> : <XCircle size={13} />}
                                  {isPending ? 'Teacher Review' : `${g?.earned ?? 0} / ${g?.possible ?? q.mark ?? 5}`}
                                </span>
                              </div>
                              <div className="text-slate-700">Your answer: <strong>{givenText}</strong></div>
                              {!isRight && !isPending && g?.expectedCount && g.expectedCount > 1 && (
                                <div className="text-amber-800 text-[11.5px]">
                                  You picked <strong>{g.matchedCount ?? 0} of {g.expectedCount}</strong> correct choices
                                  {g.wrongCount ? ` (and ${g.wrongCount} incorrect)` : ''} — all {g.expectedCount} are needed for full marks.
                                </div>
                              )}
                              {!isRight && !isPending && g?.correct_answer && (
                                <div className="text-emerald-800">Correct answer: <strong>{g.correct_answer}</strong></div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <>
                      {qs.length > 0 && (
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-[var(--oe-brand-primary)] transition-all"
                            style={{ width: `${Math.round((answeredCount / qs.length) * 100)}%` }}
                          />
                        </div>
                      )}
                      {qs.length === 0 ? (
                        <div className="p-4 text-slate-500 bg-slate-50 rounded-[4px] border border-slate-200">
                          No questions have been published to this quiz yet.
                        </div>
                      ) : (
                        qs.map((q: any, idx: number) => {
                          const qText = q.name || q.question || `Question ${idx + 1}`;
                          const qMark = Number(q.mark ?? q.marks ?? 5);
                          const rawOpts = parseChoices(q.options);
                          const isMulti = q.que_type === 'multiple_choice';
                          const curArr = Array.isArray(quizAnswers[q.id]) ? (quizAnswers[q.id] as string[]) : [];
                          return (
                            <div key={q.id} className="space-y-2 p-3.5 rounded-[4px] bg-slate-50/70 border border-slate-200/80">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-semibold text-slate-800 text-[13px]">{idx + 1}. {qText} ({qMark} marks)</div>
                                {isMulti && (
                                  <span className="text-[11px] font-semibold text-[var(--oe-brand-primary)] bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-[4px] shrink-0">
                                    Select ALL correct options for full marks
                                  </span>
                                )}
                              </div>
                              {rawOpts.length > 0 ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  {rawOpts.map((opt) =>
                                    isMulti ? (
                                      <label key={opt} className="flex items-center gap-2 p-2.5 rounded-[4px] border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          name={`q_${q.id}`}
                                          checked={curArr.includes(opt)}
                                          onChange={(e) => {
                                            const next = e.target.checked
                                              ? [...curArr, opt]
                                              : curArr.filter((v) => v !== opt);
                                            setQuizAnswers({ ...quizAnswers, [q.id]: next });
                                            setConfirmUnansweredQuizId(null);
                                          }}
                                        />
                                        <span>{opt}</span>
                                      </label>
                                    ) : (
                                      <label key={opt} className="flex items-center gap-2 p-2.5 rounded-[4px] border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
                                        <input
                                          type="radio"
                                          name={`q_${q.id}`}
                                          checked={quizAnswers[q.id] === opt}
                                          onChange={() => {
                                            setQuizAnswers({ ...quizAnswers, [q.id]: opt });
                                            setConfirmUnansweredQuizId(null);
                                          }}
                                        />
                                        <span>{opt}</span>
                                      </label>
                                    ),
                                  )}
                                </div>
                              ) : q.que_type === 'descriptive' ? (
                                <textarea
                                  rows={3}
                                  aria-label={`Answer for question ${idx + 1}`}
                                  value={typeof quizAnswers[q.id] === 'string' ? (quizAnswers[q.id] as string) : ''}
                                  onChange={(e) => {
                                    setQuizAnswers({ ...quizAnswers, [q.id]: e.target.value });
                                    setConfirmUnansweredQuizId(null);
                                  }}
                                  placeholder="Write your answer here..."
                                  className="w-full px-3 py-2 border border-slate-300 rounded-[4px] bg-white"
                                />
                              ) : (
                                <input
                                  type={q.que_type === 'numeric' ? 'number' : 'text'}
                                  aria-label={`Answer for question ${idx + 1}`}
                                  value={typeof quizAnswers[q.id] === 'string' ? (quizAnswers[q.id] as string) : ''}
                                  onChange={(e) => {
                                    setQuizAnswers({ ...quizAnswers, [q.id]: e.target.value });
                                    setConfirmUnansweredQuizId(null);
                                  }}
                                  placeholder="Type your answer..."
                                  className="w-full px-3 py-2 border border-slate-300 rounded-[4px] bg-white"
                                />
                              )}
                            </div>
                          );
                        })
                      )}
                      {confirmUnansweredQuizId === qz.id ? (
                        <div className="p-3.5 rounded-[4px] bg-amber-50 border border-amber-200 text-amber-900 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            You have <strong>{unansweredCount}</strong> unanswered {unansweredCount === 1 ? 'question' : 'questions'}. Are you sure you want to finish now?
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmUnansweredQuizId(null)}
                              className="px-3.5 py-1.5 rounded-[4px] bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100"
                            >
                              Keep Answering
                            </button>
                            <button
                              type="button"
                              disabled={submittingQuizId === qz.id}
                              onClick={() => submitOnlineQuiz(qz, { force: true })}
                              className="px-4 py-1.5 rounded-[4px] font-bold text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] disabled:opacity-60"
                            >
                              {submittingQuizId === qz.id ? 'Checking Score...' : 'Submit Anyway'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={submittingQuizId === qz.id || qs.length === 0}
                          onClick={() => submitOnlineQuiz(qz)}
                          className="px-5 py-2.5 rounded-[4px] font-bold text-white bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] disabled:opacity-60"
                        >
                          {submittingQuizId === qz.id ? 'Checking Score...' : 'Finish & Check My Score'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          )
        ) : p === '/contactus' ? (
          <div className="max-w-5xl mx-auto px-4 py-10 grid grid-cols-1 md:grid-cols-12 gap-8 text-xs">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await callKw('crm.lead', 'web_save', { vals: { ...contactForm, stage: 'new' } });
                showToast('Inquiry received! Admissions Officer will contact you shortly.');
                setContactForm({ contact_name: '', email_from: '', phone: '', name: 'Campus Tour & Admissions Inquiry', description: '' });
              }}
              className="md:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-3"
            >
              <h1 className="text-2xl font-bold text-slate-900">Contact Admissions & Campus Office</h1>
              <input required placeholder="Parent / Guardian Name *" value={contactForm.contact_name} onChange={(e) => setContactForm({ ...contactForm, contact_name: e.target.value })} className="oe-input" />
              <div className="grid grid-cols-2 gap-3">
                <input required type="email" placeholder="Email *" value={contactForm.email_from} onChange={(e) => setContactForm({ ...contactForm, email_from: e.target.value })} className="oe-input" />
                <input required placeholder="Phone (+254...) *" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} className="oe-input" />
              </div>
              <input required placeholder="Subject" value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} className="oe-input" />
              <textarea required rows={4} placeholder="Questions about Nursery, Primary, IGCSE, A-Level, BTEC or Transport..." value={contactForm.description} onChange={(e) => setContactForm({ ...contactForm, description: e.target.value })} className="oe-input" />
              <button type="submit" className="px-5 py-2 rounded font-bold text-white bg-[var(--oe-brand-primary)]">Send Inquiry</button>
            </form>
            <div className="md:col-span-5 space-y-3">
              <div className="font-bold text-base text-slate-900">Direct Campus Contacts</div>
              {companies.slice(0, 5).map((c) => (
                <div key={c.id} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                  <div className="font-bold text-slate-900">{c.name}</div>
                  <div className="text-slate-600 mt-0.5">{c.street}, {c.city}</div>
                  <div className="text-slate-600">{c.phone} · {c.email}</div>
                </div>
              ))}
            </div>
          </div>
        ) : p === '/forum' || p === '/blog' ? (
          <div className="max-w-4xl mx-auto px-4 py-10 space-y-5 text-xs">
            <h1 className="text-2xl font-bold text-slate-900">{p === '/forum' ? 'Academic Q&A Forum' : 'Campus Blog & News'}</h1>
            {p === '/forum' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!forumReply.trim()) return;
                  const res = await callKw('website.page', 'web_save', { vals: { name: forumReply, url: '/forum/post', page_type: 'forum', summary: `Posted by ${user?.name || 'Parent / Visitor'}` } });
                  setPages((prev) => [res.record, ...prev]);
                  setForumReply('');
                  showToast('Forum topic posted!');
                }}
                className="flex gap-2"
              >
                <input value={forumReply} onChange={(e) => setForumReply(e.target.value)} placeholder="Ask a question about IGCSE choices, transport, or clubs..." className="flex-1 oe-input" />
                <button type="submit" className="px-4 py-2 rounded font-semibold text-white bg-[var(--oe-brand-primary)]">Post Question</button>
              </form>
            )}
            {pages.map((pg) => (
              <div key={pg.id} className="p-5 rounded-lg border border-slate-200 bg-white space-y-1">
                <div className="text-[10.5px] font-bold uppercase text-[var(--oe-brand-primary)]">{pg.page_type}</div>
                <div className="font-bold text-sm text-slate-900">{pg.name}</div>
                <div className="text-slate-600">{pg.summary}</div>
              </div>
            ))}
          </div>
        ) : p === '/alumni/job/card' || p === '/campus/jobs' ? (
          <div className="max-w-5xl mx-auto px-4 py-10 space-y-4 text-xs">
            <h1 className="text-2xl font-bold text-slate-900">{p === '/alumni/job/card' ? 'Alumni Career Board' : 'Campus Internships & Part-Time Roles'}</h1>
            {jobPosts.map((jp) => (
              <div key={jp.id} className="p-5 rounded-lg border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-sm text-slate-900">{jp.name}</div>
                  <div className="text-slate-600 mt-1">{jp.description}</div>
                </div>
                <button
                  onClick={async () => {
                    await callKw('op.job.applicant', 'web_save', { vals: { name: `${user?.name || 'Candidate'} — ${jp.name}`, job_post_id: jp.id, student_id: user?.student_id || 1, email: user?.login || 'applicant@oshwalacademy.sc.ke' } });
                    showToast('Application submitted!');
                  }}
                  className="px-4 py-1.5 rounded font-semibold text-white bg-[var(--oe-brand-primary)]"
                >
                  Apply Now
                </button>
              </div>
            ))}
          </div>
        ) : p === '/jobs' ? (
          <div className="max-w-5xl mx-auto px-4 py-10 space-y-6 text-xs">
            <h1 className="text-2xl font-bold text-slate-900">Faculty & Staff Careers</h1>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
              <div className="md:col-span-7 space-y-3">
                {jobs.map((item) => (
                  <div key={item.id} className="p-5 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-sm text-slate-900">{item.name}</div>
                      <div className="text-slate-600 mt-1">{item.company_id__label} · Openings: {item.no_of_recruitment}</div>
                    </div>
                    <button
                      onClick={() => setJobApplyForm((f) => ({ ...f, jobId: item.id }))}
                      className="px-3.5 py-1.5 rounded font-semibold text-white bg-[var(--oe-brand-primary)]"
                    >
                      Apply / Upload CV
                    </button>
                  </div>
                ))}
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const job = jobs.find((j) => j.id === (jobApplyForm.jobId || jobs[0]?.id));
                  await callKw('hr.applicant', 'web_save', {
                    vals: {
                      name: job?.name || 'Faculty Application',
                      partner_name: jobApplyForm.partner_name,
                      email_from: jobApplyForm.email_from,
                      partner_phone: jobApplyForm.partner_phone,
                      job_id: job?.id || 1,
                      notes: `Uploaded CV: ${jobApplyForm.cvName || 'N/A'}\n${jobApplyForm.notes}`,
                    },
                  });
                  showToast('HR Application & CV submitted!');
                  setJobApplyForm({ jobId: 0, partner_name: '', email_from: '', partner_phone: '', cvName: '', notes: '' });
                }}
                className="md:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3 h-fit"
              >
                <div className="font-bold text-sm text-slate-900">Apply for Position</div>
                <select value={jobApplyForm.jobId || jobs[0]?.id || ''} onChange={(e) => setJobApplyForm({ ...jobApplyForm, jobId: Number(e.target.value) })} className="oe-input">
                  {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
                </select>
                <input required placeholder="Full Name *" value={jobApplyForm.partner_name} onChange={(e) => setJobApplyForm({ ...jobApplyForm, partner_name: e.target.value })} className="oe-input" />
                <input required type="email" placeholder="Email *" value={jobApplyForm.email_from} onChange={(e) => setJobApplyForm({ ...jobApplyForm, email_from: e.target.value })} className="oe-input" />
                <input required placeholder="Phone (+254...) *" value={jobApplyForm.partner_phone} onChange={(e) => setJobApplyForm({ ...jobApplyForm, partner_phone: e.target.value })} className="oe-input" />
                <label className="block border border-dashed border-slate-300 rounded p-3 text-center cursor-pointer hover:bg-slate-50">
                  <div className="font-semibold text-slate-700">{jobApplyForm.cvName ? `Selected CV: ${jobApplyForm.cvName}` : 'Upload CV / Resume (PDF or DOCX) *'}</div>
                  <input type="file" accept=".pdf,.doc,.docx,.txt" className="hidden" onChange={(e) => setJobApplyForm({ ...jobApplyForm, cvName: e.target.files?.[0]?.name || '' })} />
                </label>
                <textarea rows={2} placeholder="Teaching experience & Good Conduct status..." value={jobApplyForm.notes} onChange={(e) => setJobApplyForm({ ...jobApplyForm, notes: e.target.value })} className="oe-input" />
                <button type="submit" className="w-full py-2 rounded font-bold text-white bg-[var(--oe-brand-primary)]">Submit Application</button>
              </form>
            </div>
          </div>
        ) : p === '/website/activity/announcement' || p === '/alumni' ? (
          <div className="max-w-5xl mx-auto px-4 py-10 space-y-4">
            <h1 className="text-2xl font-bold text-slate-900">
              {p === '/alumni' ? 'Alumni Network' : 'University & Placement Announcements'}
            </h1>
            {(p === '/alumni' ? alumni : announcements).map((item) => (
              <div key={item.id} className="p-5 rounded-lg border border-slate-200 bg-white">
                <div className="font-bold text-sm text-slate-900">{item.name}</div>
                <div className="text-xs text-slate-600 mt-1">{item.description || item.company_id__label}</div>
              </div>
            ))}
          </div>
        ) : (
          <div>
            <section className="text-white py-14 px-4" style={{ background: 'linear-gradient(135deg, var(--oe-brand-primary) 0%, var(--oe-brand-primary-dark) 100%)' }}>
              <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                <div className="lg:col-span-7 space-y-4">
                  <span className="inline-block px-3 py-1 rounded-full text-xs font-bold text-slate-900" style={{ backgroundColor: 'var(--oe-brand-gold)' }}>
                    {companies[0]?.founded || 'International Education Excellence'}
                  </span>
                  <h1 className="text-3xl md:text-4xl font-extrabold leading-tight">
                    {companies[0]?.name}
                  </h1>
                  <p className="text-sm text-slate-100/90 max-w-xl">
                    {companies[0]?.curriculum_summary}
                  </p>
                  <div className="flex flex-wrap gap-3 pt-2">
                    <button onClick={() => navigate({ area: 'public', publicPath: '/courses-offered' })} className="px-5 py-2.5 rounded text-xs font-bold text-white shadow" style={{ backgroundColor: 'var(--oe-brand-accent)' }}>
                      Apply Online (7-Step Intake)
                    </button>
                    <button onClick={() => navigate({ area: 'login' })} className="px-5 py-2.5 rounded text-xs font-bold bg-white text-slate-900 shadow">
                      Sign In / Demo Roles
                    </button>
                  </div>
                </div>
                <div className="lg:col-span-5 grid grid-cols-2 gap-3 text-slate-900">
                  {[
                    ['30+', 'IGCSE & A-Level Subjects', 'var(--oe-card-coral)'],
                    ['180+', 'Teaching Faculty', 'var(--oe-card-periwinkle)'],
                    ['45%', 'Top World Universities', 'var(--oe-surface-cream)'],
                    ['6:1', 'Student-Teacher Ratio', 'var(--oe-surface-pale-blue)'],
                  ].map(([num, lbl, bg]) => (
                    <div key={lbl} className="p-4 rounded-xl shadow" style={{ backgroundColor: bg }}>
                      <div className="text-2xl font-extrabold">{num}</div>
                      <div className="text-xs font-semibold mt-1">{lbl}</div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="max-w-6xl mx-auto px-4 py-12">
              <h2 className="text-xl font-bold text-slate-900 mb-6 flex items-center gap-2">
                <Award size={20} className="text-[var(--oe-brand-accent)]" /> Our Campuses & Educational Divisions
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {companies.filter((c) => c.campus_type === 'campus').map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 p-5 bg-white shadow-2xs space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--oe-brand-accent)' }}>{c.code}</div>
                    <h3 className="text-base font-bold text-slate-900">{c.name}</h3>
                    <div className="text-xs text-slate-600 flex items-start gap-1.5"><MapPin size={13} className="shrink-0 mt-0.5" />{c.street}, {c.city}</div>
                    <div className="text-xs text-slate-600 flex items-center gap-1.5"><Phone size={13} />{c.phone}</div>
                    <div className="text-xs text-slate-700 font-medium pt-1 border-t border-slate-100">{c.head_of_school}</div>
                    <div className="text-[11px] text-slate-500">{c.curriculum_summary}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>
      {!usePortalShell && <PublicFooter />}
    </div>
  );
};
