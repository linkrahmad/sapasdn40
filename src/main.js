import { registerDynamicServiceWorker } from "./lib/supabase.js";
import { state, setRenderCallback } from "./state/store.js";
import { isKepalaSekolah } from "./utils/permissions.js";
import { showToast } from "./utils/formatters.js";
import { restoreSavedSession } from "./services/authService.js";
import {
  getNavItemsForProfile,
  resolveActiveNavInfo,
  applyInitialRouteFromLocation,
  handlePopStateNavigation,
  syncDocumentTitle,
  syncBrowserUrl,
  getPathForMenu,
  resolveRouteFromPathname,
  isMenuAllowedForNav
} from "./router/navigation.js";
import { renderLoginPage, bindLoginEvents } from "./pages/LoginPage.js";
import { renderStaffShell, bindStaffShellEvents } from "./layouts/StaffShell.js";
import { renderDashboardPage, bindDashboardEvents } from "./pages/DashboardPage.js";
import { renderClassesPage, renderClassModals, bindClassesEvents } from "./pages/ClassesPage.js";
import { renderSubjectsPage, renderSubjectModals, bindSubjectsEvents } from "./pages/SubjectsPage.js";
import { renderKktpSettingsPage, bindKktpSettingsEvents } from "./pages/KktpSettingsPage.js";
import { renderStudentsPage, renderStudentModals, bindStudentsEvents } from "./pages/StudentsPage.js";
import { renderTeachersPage, renderTeacherModals, bindTeachersEvents } from "./pages/TeachersPage.js";
import { renderAttendancePage, renderAttendanceModals, bindAttendanceEvents } from "./pages/AttendancePage.js";
import { renderAssessmentsPage, renderAssessmentModals, bindAssessmentsEvents } from "./pages/AssessmentsPage.js";
import { renderTeacherAdminPage, renderTeacherAdminModals, bindTeacherAdminEvents } from "./pages/TeacherAdminPage.js";
import { renderMonitoringPage, renderMonitoringModals, bindMonitoringEvents } from "./pages/MonitoringPage.js";
import { renderRekapPage, renderRekapModals, bindRekapEvents } from "./pages/RekapPage.js";
import { renderSchoolSettingsPage, bindSchoolSettingsEvents } from "./pages/SchoolSettingsPage.js";
import { renderPrintIdentityPage, bindPrintIdentityEvents } from "./pages/PrintIdentityPage.js";
import { renderBackupRestorePage, renderBackupRestoreModals, bindBackupRestoreEvents } from "./pages/BackupRestorePage.js";
import { renderAboutSapaPage } from "./pages/AboutSapaPage.js";
import { renderStudentPortalPage, bindStudentPortalEvents } from "./pages/StudentPortalPage.js";
import { renderCommonModals, bindCommonModalEvents } from "./components/CommonModals.js";
import { renderDocumentPreviewModal, bindDocumentPreviewEvents } from "./components/DocumentPreviewModal.js";

function renderApp() {
  document.body.classList.toggle("sapa-dark", state.theme === "dark");
  const root = document.getElementById("sapa-root");
  if (!root) return;

  if (!state.session) {
    if (resolveRouteFromPathname(window.location.pathname).type !== "login") {
      syncBrowserUrl("/login/", { replace: true });
    }
    syncDocumentTitle();
    root.innerHTML = renderLoginPage() + renderCommonModals();
    bindLoginEvents();
    bindCommonModalEvents();
  } else if (state.session.role === "student") {
    syncBrowserUrl(state._activeExam ? "/portalmurid/ujian/" : "/portalmurid/", { replace: true });
    syncDocumentTitle();
    root.innerHTML = renderStudentPortalPage() + renderCommonModals();
    bindStudentPortalEvents();
    bindCommonModalEvents();
  } else {
    const prof = state.session.profile;
    const navItems = getNavItemsForProfile(prof);
    if (!isMenuAllowedForNav(navItems, state.activeMenu)) {
      state.activeMenu = isKepalaSekolah(prof) ? "administrations" : "dashboard";
      if (isKepalaSekolah(prof)) {
        showToast("Akses khusus untuk menu Administrasi Guru.", "warning");
      }
    }
    const { parent: activeParent, child: activeChild } = resolveActiveNavInfo(navItems, state.activeMenu);
    const routeId = activeChild ? activeChild.id : activeParent.id;
    syncBrowserUrl(getPathForMenu(routeId), { replace: true });
    syncDocumentTitle();

    let mainContent = "";
    switch (routeId) {
      case "classes":
        mainContent = renderClassesPage();
        break;
      case "subjects":
        mainContent = renderSubjectsPage();
        break;
      case "kktp_settings":
        mainContent = renderKktpSettingsPage();
        break;
      case "students":
        mainContent = renderStudentsPage();
        break;
      case "teachers":
        mainContent = renderTeachersPage();
        break;
      case "attendance":
        mainContent = renderAttendancePage();
        break;
      case "assessments":
      case "asm_slm":
      case "asm_sts":
      case "asm_sas":
      case "asm_other":
        mainContent = renderAssessmentsPage();
        break;
      case "administrations":
        mainContent = renderTeacherAdminPage();
        break;
      case "monitoring":
        mainContent = renderMonitoringPage();
        break;
      case "rekap":
      case "rekap_slm":
      case "rekap_sts":
      case "rekap_sas_pkg":
      case "rekap_other":
      case "rekap_sas":
      case "rekap_report":
      case "rekap_ledger":
        mainContent = renderRekapPage();
        break;
      case "school_settings":
        mainContent = renderSchoolSettingsPage();
        break;
      case "print_identity":
        mainContent = renderPrintIdentityPage();
        break;
      case "backup_restore":
      case "backup_data":
      case "restore_data":
        mainContent = renderBackupRestorePage(routeId);
        break;
      case "about":
        mainContent = renderAboutSapaPage();
        break;
      default:
        mainContent = renderDashboardPage();
    }

    const allModalsHtml =
      renderCommonModals() +
      renderClassModals() +
      renderSubjectModals() +
      renderStudentModals() +
      renderTeacherModals() +
      renderAttendanceModals() +
      renderAssessmentModals() +
      renderTeacherAdminModals() +
      renderMonitoringModals() +
      renderRekapModals() +
      renderBackupRestoreModals() +
      renderDocumentPreviewModal();

    root.innerHTML = renderStaffShell(mainContent) + allModalsHtml;
    bindStaffShellEvents();

    switch (routeId) {
      case "dashboard":
        bindDashboardEvents();
        break;
      case "classes":
        bindClassesEvents();
        break;
      case "subjects":
        bindSubjectsEvents();
        break;
      case "kktp_settings":
        bindKktpSettingsEvents();
        break;
      case "students":
        bindStudentsEvents();
        break;
      case "teachers":
        bindTeachersEvents();
        break;
      case "attendance":
        bindAttendanceEvents();
        break;
      case "assessments":
      case "asm_slm":
      case "asm_sts":
      case "asm_sas":
      case "asm_other":
        bindAssessmentsEvents();
        break;
      case "administrations":
        bindTeacherAdminEvents();
        break;
      case "monitoring":
        bindMonitoringEvents();
        break;
      case "rekap":
      case "rekap_slm":
      case "rekap_sts":
      case "rekap_sas_pkg":
      case "rekap_other":
      case "rekap_sas":
      case "rekap_report":
      case "rekap_ledger":
        bindRekapEvents();
        break;
      case "school_settings":
        bindSchoolSettingsEvents();
        break;
      case "print_identity":
        bindPrintIdentityEvents();
        break;
      case "backup_restore":
      case "backup_data":
      case "restore_data":
        bindBackupRestoreEvents();
        break;
    }

    if (state.modals.teacherModal?.open && routeId !== "teachers") {
      bindTeachersEvents();
    }
    bindCommonModalEvents();
    bindDocumentPreviewEvents();
  }

  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

function dismissSplashScreen() {
  const splash = document.getElementById("sapa-splash");
  if (!splash || splash.dataset.dismissed === "1") return;
  splash.dataset.dismissed = "1";
  splash.classList.add("sapa-splash-hiding");
  setTimeout(() => {
    try {
      splash.remove();
    } catch (_) {}
  }, 380);
}

async function bootstrapApp() {
  registerDynamicServiceWorker();
  setRenderCallback(renderApp);
  window.addEventListener("popstate", () => {
    handlePopStateNavigation();
    renderApp();
  });
  const restored = await restoreSavedSession();
  if (!restored) {
    applyInitialRouteFromLocation();
    renderApp();
  }
  requestAnimationFrame(() => dismissSplashScreen());
}

bootstrapApp();
