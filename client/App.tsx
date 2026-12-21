import React, { useEffect } from 'react';
import { ShieldAlert } from 'lucide-react';
import { checkModelAccess } from '@shared/meta/index';
import { ErpProvider, useErp } from './context/ErpContext';
import { TopNavbar } from './components/shell/TopNavbar';
import { AppTileIcon } from './components/AppSvgIcons';
import { AppsMenuGrid } from './components/shell/AppsMenuGrid';
import { ThemeCustomizerDrawer } from './components/shell/ThemeCustomizerDrawer';
import { FloatingActionDock } from './components/shell/FloatingActionDock';
import { UniversalModuleWorkspace } from './components/views/UniversalModuleWorkspace';
import {
  AdmissionReportWizardView, AiPlaygroundView, AttendanceCheckinWizardView, AttendanceKioskView,
  BiDashboardView, KpiDashboardView, LibraryBarcodeView, LmsSummaryView, OmrSheetGeneratorView, SettingsPanelView,
  StudentMigrationWizardView, TimetableGeneratorView, TimetableReportWizardView, WhatsAppInboxView,
} from './components/special/SpecialWorkspaces';
import {
  AccountingReportsView,
  AccountingSyncHubView,
  BankReconciliationView,
} from './components/special/AccountingWorkspaces';
import { LoginScreen, PublicWebsite } from './components/public/PublicWebsite';
import { StudentParentPortal } from './components/portal/StudentParentPortal';

const PORTAL_LMS_MODELS = new Set([
  'op.course',
  'op.course.module',
  'op.course.enrollment',
  'op.course.enrollment.line',
  'op.course.question',
  'op.course.answer',
  'op.course.announcement',
]);

const PORTAL_QUIZ_AUTHORING_MODELS = new Set([
  'op.quiz',
  'op.quiz.line',
  'op.question.bank',
]);

const AppShell: React.FC = () => {
  const { loading, route, toast, activeCompany, apps, openApp, navigate, user } = useErp();

  const isPortalUser = user?.role === 'student' || user?.role === 'parent';
  const isPortalLmsRedirect =
    isPortalUser &&
    route.area === 'module' &&
    (route.appId === 'lms' ||
      route.action === 'lms_summary' ||
      route.action === 'lms_course_generator' ||
      Boolean(route.model && (PORTAL_LMS_MODELS.has(route.model) || route.model.startsWith('lms.'))));

  const isPortalQuizRedirect =
    isPortalUser &&
    route.area === 'module' &&
    (route.appId === 'quiz' ||
      route.action === 'quiz_ai_view' ||
      Boolean(route.model && PORTAL_QUIZ_AUTHORING_MODELS.has(route.model)));

  useEffect(() => {
    if (isPortalLmsRedirect) {
      navigate({
        area: 'public',
        publicPath: '/courses',
        courseId: route.model === 'op.course' && route.recordId ? route.recordId : undefined,
        appId: undefined,
        model: undefined,
        action: undefined,
        recordId: undefined,
      });
    } else if (isPortalQuizRedirect) {
      navigate({
        area: 'public',
        publicPath: '/online-exams',
        appId: undefined,
        model: undefined,
        action: undefined,
        recordId: undefined,
      });
    }
  }, [isPortalLmsRedirect, isPortalQuizRedirect, route.model, route.recordId, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Initializing SabiEdu Multi-Campus School ERP...
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (route.area === 'login') {
    content = <LoginScreen />;
  } else if (route.area === 'public' || isPortalLmsRedirect || isPortalQuizRedirect) {
    content = <PublicWebsite />;
  } else if (route.area === 'portal' || (isPortalUser && route.area === 'apps')) {
    content = <StudentParentPortal />;
  } else if (isPortalUser && route.area === 'module') {
    const canReadModel = Boolean(route.model) && !route.action && checkModelAccess(route.model!, user.role, 'read').allowed;
    if (canReadModel) {
      content = <StudentParentPortal />;
    } else {
      content = (
        <div className="min-h-screen bg-[var(--oe-bg-workspace)]">
          <div className="sticky top-0 z-40 h-[44px] bg-[var(--oe-brand-primary)] text-white px-4 flex items-center justify-between text-xs shadow-xs">
            <button onClick={() => navigate({ area: 'portal', model: undefined, action: undefined, recordId: undefined })} className="font-semibold hover:underline">
              ← Back to {user?.role === 'parent' ? 'Parent' : 'Student'} Portal (/my)
            </button>
            <div className="flex items-center gap-3">
              <button onClick={() => navigate({ area: 'public', publicPath: '/courses' })} className="hover:underline">
                LMS Courses
              </button>
              <span>{user?.name}</span>
            </div>
          </div>
          <div className="max-w-lg mx-auto mt-16 p-6 bg-white border border-[#dee2e6] rounded-[4px] text-center space-y-3">
            <div className="w-11 h-11 rounded-[4px] bg-rose-50 text-rose-600 mx-auto flex items-center justify-center">
              <ShieldAlert size={22} />
            </div>
            <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
            <p className="text-xs text-slate-600">
              Your {user?.role} account does not have permission to open this staff workspace. Use your Student Portal or the LMS Course Player instead.
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                onClick={() => navigate({ area: 'portal', model: undefined, action: undefined, recordId: undefined })}
                className="px-4 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] text-white text-xs font-semibold hover:bg-[var(--oe-brand-primary-dark)]"
              >
                Return to My Portal
              </button>
              <button
                onClick={() => navigate({ area: 'public', publicPath: '/courses' })}
                className="px-4 py-1.5 rounded-[4px] border border-[#dee2e6] bg-[#f8f9fa] text-slate-700 text-xs font-semibold hover:bg-slate-100"
              >
                Open LMS Courses
              </button>
            </div>
          </div>
        </div>
      );
    }
  } else {
    // Backend ERP Shell (/openeducat/*)
    const showSidebar = activeCompany?.menu_style === 'sidebar';
    let body: React.ReactNode = <AppsMenuGrid />;
    if (route.area === 'module') {
      if (route.action === 'bi_dashboard') body = <BiDashboardView />;
      else if (route.action === 'kpi_dashboard') body = <KpiDashboardView />;
      else if (route.action === 'wizard_timetable') body = <TimetableGeneratorView />;
      else if (route.action === 'wizard_omr_sheet') body = <OmrSheetGeneratorView />;
      else if (route.action === 'wizard_admission_report') body = <AdmissionReportWizardView />;
      else if (route.action === 'wizard_timetable_report') body = <TimetableReportWizardView />;
      else if (route.action === 'wizard_student_migration') body = <StudentMigrationWizardView />;
      else if (route.action === 'wizard_checkin') body = <AttendanceCheckinWizardView />;
      else if (route.action === 'kiosk_attendance') body = <AttendanceKioskView />;
      else if (route.action === 'library_barcode_view') body = <LibraryBarcodeView />;
      else if (route.action === 'whatsapp_inbox') body = <WhatsAppInboxView />;
      else if (route.action === 'ai_playground') body = <AiPlaygroundView mode="playground" />;
      else if (route.action === 'lms_course_generator') body = <AiPlaygroundView mode="lms" />;
      else if (route.action === 'quiz_ai_view') body = <AiPlaygroundView mode="quiz" />;
      else if (route.action === 'lms_summary') body = <LmsSummaryView />;
      else if (route.action === 'website_preview') body = <PublicWebsite />;
      else if (route.action === 'settings_panel') body = <SettingsPanelView />;
      else if (route.action === 'accounting_reports') body = <AccountingReportsView />;
      else if (route.action === 'bank_reconciliation') body = <BankReconciliationView />;
      else if (route.action === 'accounting_sync_hub') body = <AccountingSyncHubView />;
      else body = <UniversalModuleWorkspace />;
    }

    content = (
      <div className="min-h-screen flex flex-col">
        <TopNavbar />
        <div className="flex-1 flex items-stretch">
          {showSidebar && (
            <aside className="hidden md:block w-52 bg-white border-r border-slate-200 p-2 space-y-0.5 max-h-[calc(100vh-3rem)] overflow-y-auto text-xs">
              {apps.map((a) => (
                <button
                  key={a.id}
                  onClick={() => openApp(a.id)}
                  className={`w-full text-left px-2.5 py-1.5 rounded flex items-center gap-2 ${route.appId === a.id ? 'bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)] font-semibold' : 'text-slate-700 hover:bg-slate-50'}`}
                >
                  <AppTileIcon id={a.id} color={a.color} size={18} />
                  <span className="truncate">{a.label}</span>
                </button>
              ))}
            </aside>
          )}
          <div className="flex-1 min-w-0">{body}</div>
        </div>
        <ThemeCustomizerDrawer />
        <FloatingActionDock />
      </div>
    );
  }

  return (
    <>
      {content}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 px-4 py-2.5 rounded-xl shadow-xl text-xs font-semibold text-white max-w-md ${
            toast.type === 'error' ? 'bg-rose-600' : 'bg-slate-900'
          }`}
        >
          {toast.text}
        </div>
      )}
    </>
  );
};

export const App: React.FC = () => (
  <ErpProvider>
    <AppShell />
  </ErpProvider>
);

export default App;
