import React from 'react';
import { LogOut, Users } from 'lucide-react';
import { useErp } from '../../context/ErpContext';

type TabKey =
  | 'profile'
  | 'schedule'
  | 'homework'
  | 'attendance'
  | 'grades'
  | 'subjects'
  | 'fees'
  | 'consent'
  | 'meetings'
  | 'transport'
  | 'library'
  | 'calendar'
  | 'help'
  | 'lessons'
  | 'quizzes';

const MODEL_TO_TAB: Record<string, TabKey> = {
  'op.student': 'profile',
  'res.partner': 'profile',
  'op.session': 'schedule',
  'op.assignment.sub.line': 'homework',
  'op.attendance.line': 'attendance',
  'gradebook.gradebook': 'grades',
  'op.exam': 'grades',
  'op.quiz.result': 'grades',
  'op.achievement': 'grades',
  'op.subject.registration': 'subjects',
  'account.move': 'fees',
  'payment.transaction': 'fees',
  'e.sign.request': 'consent',
  'calendar.event': 'meetings',
  'op.transportation.agreement': 'transport',
  'op.health': 'transport',
  'op.media.movement': 'library',
  'op.digital.library.material': 'library',
  'op.academic.term': 'calendar',
  'op.notice': 'calendar',
  'dms.file': 'calendar',
  'student.leave.request': 'help',
  grievance: 'help',
  'op.student.course.change.req': 'help',
};

export const PortalHeaderBar: React.FC = () => {
  const { user, route, navigate, openModel, logout, activeChildId, setActiveChildId, parentChildren } = useErp();
  const isParent = user?.role === 'parent';

  const activeTab: TabKey | null =
    route.area === 'public' && route.publicPath === '/courses'
      ? 'lessons'
      : route.area === 'public' && route.publicPath === '/online-exams'
      ? 'quizzes'
      : route.area === 'module' && route.model
      ? (MODEL_TO_TAB[route.model] ?? null)
      : null;

  const tabs: { key: TabKey; label: string; onClick: () => void }[] = isParent
    ? [
        { key: 'fees', label: 'Fees', onClick: () => openModel('account.move') },
        { key: 'grades', label: 'Grades', onClick: () => openModel('gradebook.gradebook') },
        { key: 'attendance', label: 'Attendance', onClick: () => openModel('op.attendance.line') },
        { key: 'schedule', label: 'Schedule', onClick: () => openModel('op.session') },
        { key: 'homework', label: 'Homework', onClick: () => openModel('op.assignment.sub.line') },
        { key: 'consent', label: 'Consent', onClick: () => openModel('e.sign.request') },
        { key: 'meetings', label: 'Meetings', onClick: () => openModel('calendar.event') },
        { key: 'transport', label: 'Transport', onClick: () => openModel('op.transportation.agreement') },
        { key: 'help', label: 'Requests', onClick: () => openModel('student.leave.request') },
      ]
    : [
        { key: 'profile', label: 'Profile', onClick: () => openModel('op.student') },
        { key: 'schedule', label: 'Schedule', onClick: () => openModel('op.session') },
        { key: 'homework', label: 'Homework', onClick: () => openModel('op.assignment.sub.line') },
        { key: 'attendance', label: 'Attendance', onClick: () => openModel('op.attendance.line') },
        { key: 'grades', label: 'Grades', onClick: () => openModel('gradebook.gradebook') },
        { key: 'subjects', label: 'Subjects', onClick: () => openModel('op.subject.registration') },
        { key: 'library', label: 'Library', onClick: () => openModel('op.media.movement') },
        { key: 'calendar', label: 'Calendar', onClick: () => openModel('op.academic.term') },
        { key: 'help', label: 'Help', onClick: () => openModel('student.leave.request') },
        { key: 'lessons', label: 'My Lessons', onClick: () => navigate({ area: 'public', publicPath: '/courses' }) },
        { key: 'quizzes', label: 'My Quizzes', onClick: () => navigate({ area: 'public', publicPath: '/online-exams' }) },
      ];

  return (
    <header className="sticky top-0 z-40 h-[44px] bg-[var(--oe-brand-primary)] text-white px-3 flex items-center justify-between gap-2 text-xs shadow-xs whitespace-nowrap">
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => navigate({ area: 'portal', model: undefined, recordId: undefined })}
          className="font-semibold hover:underline shrink-0"
        >
          ← {isParent ? 'Parent Home' : 'My School Home'}
        </button>
        {isParent && parentChildren.length > 1 && (
          <div className="flex items-center gap-1.5 bg-white/15 rounded-[4px] px-2 py-0.5 shrink-0">
            <Users size={11} className="text-white/90 shrink-0" />
            <select
              aria-label="Switch active child"
              value={activeChildId ?? parentChildren[0]?.id ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                setActiveChildId(v === 'all' ? 'all' : Number(v));
              }}
              className="bg-transparent text-white text-[11px] font-semibold focus:outline-none cursor-pointer pl-0.5 pr-1 max-w-[245px]"
            >
              <option value="all" className="text-slate-900">All Children ({parentChildren.length})</option>
              {parentChildren.map((ch) => (
                <option key={ch.id} value={ch.id} className="text-slate-900">
                  {ch.display_name} ({ch.gr_no || ch.course_id__label})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <nav aria-label="Portal Navigation" className="flex items-center gap-0.5 border-l border-white/25 pl-2 flex-1 min-w-0 overflow-x-auto">
        {tabs.map((t) => {
          const isActive = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={t.onClick}
              aria-current={isActive ? 'page' : undefined}
              className={`px-2 py-1 rounded-[4px] font-medium transition-colors shrink-0 ${
                isActive
                  ? 'bg-white text-[var(--oe-brand-primary)] hover:bg-white hover:text-[var(--oe-brand-primary)] focus:bg-white focus:text-[var(--oe-brand-primary)] font-semibold'
                  : 'text-white/90 hover:bg-white/15 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </nav>
      <div className="flex items-center gap-2 shrink-0 pl-1">
        <span className="font-medium text-white/95 hidden 2xl:inline">{user?.name}</span>
        <button
          type="button"
          onClick={logout}
          className="px-2 py-1 rounded-[4px] bg-white/15 hover:bg-white/25 text-white font-semibold inline-flex items-center gap-1 shrink-0"
          title="Log out"
        >
          <LogOut size={12} /> Log out
        </button>
      </div>
    </header>
  );
};
