import { state, triggerRender } from "../state/store.js";
import { isAdminUser, isKepalaSekolah } from "../utils/permissions.js";
import { showToast } from "../utils/formatters.js";

/**
 * Peta Clean URL untuk setiap menu & submenu SAPA (History API, tanpa #).
 */
export const MENU_ROUTE_PATHS = {
  dashboard: "/dashboardsapa/",
  administrations: "/administrasiguru/",
  classes: "/datakelas/",
  subjects: "/datamatapelajaran/",
  teachers: "/dataakunguru/",
  students: "/datamurid/",
  attendance: "/absensimurid/",
  monitoring: "/monitoringasesmen/",
  asm_slm: "/banksoal/lingkupmateri/",
  asm_sts: "/banksoal/tengahsemester/",
  asm_sas: "/banksoal/akhirsemester/",
  asm_other: "/banksoal/asesmentambahan/",
  rekap_slm: "/rekapnilai/sumatiflingkupmateri/",
  rekap_sts: "/rekapnilai/sumatiftengahsemester/",
  rekap_sas_pkg: "/rekapnilai/sumatifakhirsemester/",
  rekap_other: "/rekapnilai/rekapkhusus/",
  rekap_sas: "/rekapnilai/laporansumatifakhir/",
  rekap_report: "/rekapnilai/laporanhasilbelajar/",
  rekap_ledger: "/rekapnilai/rekapnilairapor/",
  kktp_settings: "/pengaturan/kktp/",
  print_identity: "/pengaturan/identitascetak/",
  school_settings: "/pengaturan/identitassekolah/",
  backup_data: "/backuprestore/backupdata/",
  restore_data: "/backuprestore/restoredata/",
  about: "/tentangsapa/"
};

const NORMALIZED_PATH_TO_ROUTE = (() => {
  const map = {
    "/": { type: "login", path: "/" },
    "/login": { type: "login", path: "/login/" },
    "/portalmurid": { type: "portal", path: "/portalmurid/" },
    "/portalmurid/ujian": { type: "portal_exam", path: "/portalmurid/ujian/" },
    "/dasboardsapa": { type: "staff", menuId: "dashboard", path: "/dashboardsapa/" },
    "/dashboard": { type: "staff", menuId: "dashboard", path: "/dashboardsapa/" },
    "/banksoal": { type: "staff", menuId: "asm_slm", path: "/banksoal/lingkupmateri/" },
    "/rekapnilai": { type: "staff", menuId: "rekap_slm", path: "/rekapnilai/sumatiflingkupmateri/" },
    "/pengaturan": { type: "staff", menuId: "kktp_settings", path: "/pengaturan/kktp/" },
    "/backuprestore": { type: "staff", menuId: "backup_data", path: "/backuprestore/backupdata/" }
  };
  Object.entries(MENU_ROUTE_PATHS).forEach(([menuId, fullPath]) => {
    const norm = fullPath.replace(/\/+$/, "").toLowerCase() || "/";
    map[norm] = { type: "staff", menuId, path: fullPath };
  });
  return map;
})();

export function normalizePathname(rawPathname) {
  let clean = String(rawPathname || "/").trim().toLowerCase();
  clean = clean.replace(/\/{2,}/g, "/");
  if (!clean.startsWith("/")) clean = `/${clean}`;
  if (clean.length > 1) clean = clean.replace(/\/+$/, "");
  return clean || "/";
}

export function resolveRouteFromPathname(rawPathname) {
  const norm = normalizePathname(rawPathname);
  return NORMALIZED_PATH_TO_ROUTE[norm] || { type: "unknown", path: "/" };
}

export function getPathForMenu(menuId) {
  if (menuId === "assessments") return MENU_ROUTE_PATHS.asm_slm;
  if (menuId === "rekap") return MENU_ROUTE_PATHS.rekap_slm;
  if (menuId === "settings_group") return MENU_ROUTE_PATHS.kktp_settings;
  if (menuId === "backup_restore") return MENU_ROUTE_PATHS.backup_data;
  return MENU_ROUTE_PATHS[menuId] || MENU_ROUTE_PATHS.dashboard;
}

export function syncBrowserUrl(targetPath, { replace = false } = {}) {
  if (typeof window === "undefined" || !window.history || typeof window.history.pushState !== "function") return;
  try {
    const desired = String(targetPath || "/");
    const current = window.location.pathname || "/";
    if (current === desired && !window.location.search) return;
    if (replace) {
      window.history.replaceState({ path: desired }, "", desired);
    } else {
      window.history.pushState({ path: desired }, "", desired);
    }
  } catch (_) {}
}

export function isMenuAllowedForNav(navItems, menuId) {
  if (!menuId) return false;
  return (navItems || []).some((item) => {
    if (item.id === menuId) return true;
    if (Array.isArray(item.children)) {
      return item.children.some((c) => c.id === menuId);
    }
    return false;
  });
}

export function syncDocumentTitle() {
  if (typeof document === "undefined") return;
  if (!state.session) {
    const norm = normalizePathname(typeof window !== "undefined" ? window.location.pathname : "/");
    document.title =
      norm === "/login"
        ? "Masuk — SAPA (Sistem Administrasi Pembelajaran & Asesmen)"
        : "SAPA — Sistem Administrasi Pembelajaran & Asesmen";
    return;
  }
  if (state.session.role === "student") {
    if (state._activeExam?.assessment?.judul) {
      document.title = `Ujian: ${state._activeExam.assessment.judul} — SAPA`;
    } else if (state._activeExam) {
      document.title = "Lembar Ujian CBT — SAPA";
    } else {
      document.title = "Portal Murid — SAPA";
    }
    return;
  }
  const navItems = getNavItemsForProfile(state.session.profile);
  const { parent, child } = resolveActiveNavInfo(navItems, state.activeMenu);
  if (child && parent) {
    document.title = `${child.label} | ${parent.label} — SAPA`;
  } else if (parent) {
    document.title = `${parent.label} — SAPA`;
  } else {
    document.title = "SAPA — Sistem Administrasi Pembelajaran & Asesmen";
  }
}

export function applyInitialRouteFromLocation() {
  const pathname = typeof window !== "undefined" ? window.location.pathname : "/";
  const route = resolveRouteFromPathname(pathname);

  if (!state.session) {
    if (route.type === "login") {
      syncBrowserUrl(route.path, { replace: true });
    } else {
      syncBrowserUrl("/login/", { replace: true });
    }
    syncDocumentTitle();
    return;
  }

  if (state.session.role === "student") {
    const target = state._activeExam ? "/portalmurid/ujian/" : "/portalmurid/";
    syncBrowserUrl(target, { replace: true });
    syncDocumentTitle();
    return;
  }

  const navItems = getNavItemsForProfile(state.session.profile);
  const kepsek = isKepalaSekolah(state.session.profile);
  if (route.type === "staff" && isMenuAllowedForNav(navItems, route.menuId)) {
    state.activeMenu = route.menuId;
    if (route.menuId.startsWith("asm_")) {
      state.filters.assessmentViewMode = "list";
    }
    syncBrowserUrl(getPathForMenu(route.menuId), { replace: true });
  } else {
    const fallbackMenu = kepsek ? "administrations" : "dashboard";
    if (kepsek && route.type === "staff" && route.menuId !== "administrations") {
      showToast("Akses khusus untuk menu Administrasi Guru.", "warning");
    }
    state.activeMenu = fallbackMenu;
    syncBrowserUrl(getPathForMenu(fallbackMenu), { replace: true });
  }
  syncDocumentTitle();
}

export function handlePopStateNavigation() {
  const pathname = typeof window !== "undefined" ? window.location.pathname : "/";
  const route = resolveRouteFromPathname(pathname);

  if (!state.session) {
    if (route.type !== "login") {
      syncBrowserUrl("/login/", { replace: true });
    }
    syncDocumentTitle();
    return;
  }

  if (state.session.role === "student") {
    const target = state._activeExam ? "/portalmurid/ujian/" : "/portalmurid/";
    syncBrowserUrl(target, { replace: true });
    syncDocumentTitle();
    return;
  }

  const navItems = getNavItemsForProfile(state.session.profile);
  const kepsek = isKepalaSekolah(state.session.profile);
  if (route.type === "staff" && isMenuAllowedForNav(navItems, route.menuId)) {
    state.activeMenu = route.menuId;
    if (route.menuId.startsWith("asm_")) {
      state.filters.assessmentViewMode = "list";
    }
    syncBrowserUrl(getPathForMenu(route.menuId), { replace: true });
  } else {
    const fallbackMenu = kepsek ? "administrations" : "dashboard";
    if (kepsek && route.type === "staff" && route.menuId !== "administrations") {
      showToast("Akses khusus untuk menu Administrasi Guru.", "warning");
    }
    state.activeMenu = fallbackMenu;
    syncBrowserUrl(getPathForMenu(fallbackMenu), { replace: true });
  }
  state.mobileSidebarOpen = false;
  state.mobileMoreOpen = false;
  syncDocumentTitle();
}

/**
 * Susunan Menu Utama & Submenu SAPA (Dikelompokkan Secara Logis):
 * - Utama: Dashboard SAPA
 * - Data Master & Akademik: Administrasi Guru, Data Kelas, Data Mata Pelajaran, Data Akun Guru, Data Murid & Kartu
 * - Kegiatan & Asesmen: Absensi Murid, Monitoring Asesmen, Bank Soal & Ujian (4 submenu)
 * - Evaluasi & Pelaporan: Rekap Nilai (6 submenu)
 * - Sistem & Pengaturan: Pengaturan (3 submenu), Backup dan Restore (2 submenu, Admin), Tentang SAPA
 */
export function getNavItemsForProfile(profile) {
  if (isKepalaSekolah(profile)) {
    return [
      { id: "administrations", group: "Supervisi & Administrasi", label: "Administrasi Guru", shortLabel: "Adm. Guru", icon: "folder-kanban", primaryMobile: true }
    ];
  }
  const admin = isAdminUser(profile);
  return [
    { id: "dashboard", group: "Utama", label: "Dashboard SAPA", shortLabel: "Dashboard", icon: "layout-dashboard", primaryMobile: true },

    { id: "administrations", group: "Data Master & Akademik", label: "Administrasi Guru", shortLabel: "Adm. Guru", icon: "folder-kanban", primaryMobile: false },
    ...(admin ? [{ id: "classes", group: "Data Master & Akademik", label: "Data Kelas", shortLabel: "Kelas", icon: "school", primaryMobile: false }] : []),
    ...(admin ? [{ id: "subjects", group: "Data Master & Akademik", label: "Data Mata Pelajaran", shortLabel: "Mapel", icon: "book-open", primaryMobile: false }] : []),
    ...(admin ? [{ id: "teachers", group: "Data Master & Akademik", label: "Data Akun Guru", shortLabel: "Guru", icon: "user-check", primaryMobile: false }] : []),
    { id: "students", group: "Data Master & Akademik", label: "Data Murid & Kartu", shortLabel: "Murid", icon: "users", primaryMobile: false },

    { id: "attendance", group: "Kegiatan & Asesmen", label: "Absensi Murid", shortLabel: "Absensi", icon: "calendar-check", primaryMobile: true },
    { id: "monitoring", group: "Kegiatan & Asesmen", label: "Monitoring Asesmen", shortLabel: "Monitor", icon: "monitor-check", primaryMobile: true },
    {
      id: "assessments",
      group: "Kegiatan & Asesmen",
      label: "Bank Soal & Ujian",
      shortLabel: "Bank Soal",
      icon: "file-text",
      primaryMobile: true,
      children: [
        { id: "asm_slm", label: "Lingkup Materi", jenis: "Sumatif Lingkup Materi" },
        { id: "asm_sts", label: "Tengah Semester", jenis: "Sumatif Tengah Semester" },
        { id: "asm_sas", label: "Akhir Semester", jenis: "Sumatif Akhir Semester" },
        { id: "asm_other", label: "Asesmen Tambahan", jenis: "Lainnya" }
      ]
    },

    {
      id: "rekap",
      group: "Evaluasi & Pelaporan",
      label: "Rekap Nilai",
      shortLabel: "Rekap",
      icon: "award",
      primaryMobile: false,
      children: [
        { id: "rekap_slm", label: "Sumatif Lingkup Materi" },
        { id: "rekap_sts", label: "Sumatif Tengah Semester" },
        { id: "rekap_sas_pkg", label: "Sumatif Akhir Semester" },
        { id: "rekap_other", label: "Rekap Khusus / Remedial" },
        { id: "rekap_sas", label: "Laporan Sumatif Akhir" },
        { id: "rekap_report", label: "Laporan Hasil Belajar Murid" },
        { id: "rekap_ledger", label: "Rekap Nilai Rapor" }
      ]
    },

    {
      id: "settings_group",
      group: "Sistem & Pengaturan",
      label: "Pengaturan",
      shortLabel: "Pengaturan",
      icon: "settings",
      primaryMobile: false,
      children: [
        { id: "kktp_settings", label: "Pengaturan KKTP" },
        { id: "print_identity", label: "Identitas Cetak" },
        ...(admin ? [{ id: "school_settings", label: "Identitas Sekolah" }] : [])
      ]
    },
    ...(admin
      ? [
          {
            id: "backup_restore",
            group: "Sistem & Pengaturan",
            label: "Backup dan Restore",
            shortLabel: "Backup",
            icon: "database",
            primaryMobile: false,
            children: [
              { id: "backup_data", label: "Backup Data" },
              { id: "restore_data", label: "Restore Data" }
            ]
          }
        ]
      : []),
    { id: "about", group: "Sistem & Pengaturan", label: "Tentang SAPA", shortLabel: "Tentang", icon: "info", primaryMobile: false }
  ];
}

export function resolveActiveNavInfo(navItems, activeId) {
  for (const item of navItems) {
    if (item.id === activeId) {
      return { parent: item, child: item.children ? item.children[0] : null };
    }
    if (Array.isArray(item.children)) {
      const child = item.children.find((c) => c.id === activeId);
      if (child) return { parent: item, child };
    }
  }
  return { parent: navItems[0], child: null };
}

export function navigateTo(menuId, { replace = false, keepCollapsed = false } = {}) {
  let targetId = menuId;
  if (menuId === "assessments") targetId = "asm_slm";
  else if (menuId === "rekap") targetId = "rekap_slm";
  else if (menuId === "settings_group") targetId = "kktp_settings";
  else if (menuId === "backup_restore") targetId = "backup_data";

  if (state.session?.role === "staff") {
    const navItems = getNavItemsForProfile(state.session.profile);
    if (!isMenuAllowedForNav(navItems, targetId)) {
      if (isKepalaSekolah(state.session.profile)) {
        showToast("Akses khusus untuk menu Administrasi Guru.", "warning");
        targetId = "administrations";
      } else {
        targetId = "dashboard";
      }
    }
  }

  state.activeMenu = targetId;
  if (targetId !== "dashboard" && typeof window !== "undefined" && typeof window.__sapaGreetingCleanup === "function") {
    window.__sapaGreetingCleanup();
    window.__sapaGreetingCleanup = null;
  }
  if (targetId.startsWith("asm_")) {
    state.filters.assessmentViewMode = "list";
  }

  if (!keepCollapsed) {
    if (targetId.startsWith("asm_")) {
      state.expandedSidebarGroups.assessments = true;
    } else if (targetId.startsWith("rekap_")) {
      state.expandedSidebarGroups.rekap = true;
    } else if (["kktp_settings", "print_identity", "school_settings"].includes(targetId)) {
      state.expandedSidebarGroups.settings_group = true;
    } else if (["backup_data", "restore_data"].includes(targetId)) {
      state.expandedSidebarGroups.backup_restore = true;
    }
  }

  state.mobileSidebarOpen = false;
  state.mobileMoreOpen = false;
  syncBrowserUrl(getPathForMenu(targetId), { replace });
  syncDocumentTitle();
  triggerRender();
}
