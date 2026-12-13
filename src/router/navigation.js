import { state, triggerRender } from "../state/store.js";
import { isAdminUser } from "../utils/permissions.js";

/**
 * Susunan Menu Utama & Submenu SAPA (Dikelompokkan Secara Logis):
 * - Utama: Dashboard SAPA
 * - Data Master & Akademik: Administrasi Guru, Data Kelas, Data Mata Pelajaran, Data Akun Guru, Data Murid & Kartu
 * - Kegiatan & Asesmen: Absensi Murid, Monitoring Asesmen, Bank Soal & Ujian (4 submenu)
 * - Evaluasi & Pelaporan: Rekap Nilai (6 submenu)
 * - Sistem & Pengaturan: Pengaturan (3 submenu), Backup dan Restore (2 submenu, Admin), Tentang SAPA
 */
export function getNavItemsForProfile(profile) {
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
        { id: "rekap_report", label: "Laporan Hasil Belajar Murid" }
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

export function navigateTo(menuId) {
  if (menuId !== "dashboard" && typeof window !== "undefined") {
    window.__sapaTypewriterDoneFor = "";
  }
  if (menuId === "assessments") {
    state.activeMenu = "asm_slm";
    state.filters.assessmentViewMode = "list";
    state.expandedSidebarGroups.assessments = true;
  } else if (menuId === "rekap") {
    state.activeMenu = "rekap_slm";
    state.expandedSidebarGroups.rekap = true;
  } else if (menuId === "settings_group") {
    state.activeMenu = "kktp_settings";
    state.expandedSidebarGroups.settings_group = true;
  } else if (menuId === "backup_restore") {
    state.activeMenu = "backup_data";
    state.expandedSidebarGroups.backup_restore = true;
  } else {
    state.activeMenu = menuId;
    if (menuId.startsWith("asm_")) {
      state.filters.assessmentViewMode = "list";
      state.expandedSidebarGroups.assessments = true;
    }
    if (menuId.startsWith("rekap_")) {
      state.expandedSidebarGroups.rekap = true;
    }
    if (["kktp_settings", "print_identity", "school_settings"].includes(menuId)) {
      state.expandedSidebarGroups.settings_group = true;
    }
    if (["backup_data", "restore_data"].includes(menuId)) {
      state.expandedSidebarGroups.backup_restore = true;
    }
  }
  state.mobileSidebarOpen = false;
  state.mobileMoreOpen = false;
  triggerRender();
}
