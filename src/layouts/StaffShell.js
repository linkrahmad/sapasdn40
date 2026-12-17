import { COPYRIGHT_TEXT, storageKey } from "../lib/config.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, renderSapaLogoBadge, getProfileInitials, getTeacherExtraProfile } from "../utils/formatters.js";
import { isAdminUser } from "../utils/permissions.js";
import { getNavItemsForProfile, resolveActiveNavInfo, navigateTo } from "../router/navigation.js";
import { fetchAllData } from "../services/dataService.js";
import { openTeacherProfileModal } from "../pages/TeachersPage.js";

function getSyncIndicatorView() {
  const isDark = state.theme === "dark";
  const isDisconnected = !state.isOnline || !state.serverConnected;

  let syncTimeLabel = "Siap";
  if (state.lastSyncAt) {
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(state.lastSyncAt).getTime()) / 1000));
    if (diffSec < 60) {
      syncTimeLabel = "Baru saja";
    } else {
      syncTimeLabel = new Date(state.lastSyncAt).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit"
      });
    }
  }

  if (isDisconnected) {
    const btnClass = isDark
      ? "min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/45 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition"
      : "min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition";
    const title = !state.isOnline
      ? "Jaringan internet terputus (Offline). Sinkronisasi otomatis akan berjalan kembali saat online."
      : "Gagal terhubung ke server SAPA. Klik untuk mencoba menyambungkan ulang.";
    const innerHtml = `
      <span class="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" title="Terputus"></span>
      <i data-lucide="wifi-off" class="w-3.5 h-3.5 shrink-0"></i>
      <span class="hidden sm:inline">${!state.isOnline ? "Jaringan Terputus" : "Tidak Tersinkron"}</span>
      <span class="sm:hidden">Offline</span>
    `;
    return { btnClass, title, innerHtml, disabled: false };
  }

  const title = state.syncing
    ? "Sedang menyinkronkan data otomatis dengan server SAPA..."
    : `Sinkronisasi otomatis aktif • Terakhir diperbarui: ${syncTimeLabel}. Klik untuk sinkronisasi manual.`;

  const btnClass = state.syncing
    ? isDark
      ? "min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-amber-500/20 text-amber-200 border border-amber-400/40 disabled:opacity-80 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition"
      : "min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-amber-50 text-amber-800 border border-amber-300/80 disabled:opacity-80 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition"
    : state.syncJustCompleted
    ? "min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-500/40 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition"
    : isDark
    ? "min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/30 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition"
    : "min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/90 text-xs font-bold inline-flex items-center gap-2 shadow-2xs transition";

  const dotHtml = state.syncing
    ? `<span class="w-2 h-2 rounded-full bg-amber-400 animate-ping shrink-0"></span>`
    : state.syncJustCompleted
    ? `<span class="w-2 h-2 rounded-full bg-emerald-200 shrink-0"></span>`
    : `<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" title="Auto-Sync Aktif"></span>`;

  const iconName = state.syncJustCompleted ? "check-circle-2" : "refresh-cw";
  const labelDesktop = state.syncing
    ? "Menyinkronkan..."
    : state.syncJustCompleted
    ? "Tersinkron"
    : "Tersinkron Otomatis";
  const labelMobile = state.syncing ? "..." : state.syncJustCompleted ? "OK" : "Auto-Sync";

  const timePill =
    !state.syncing && state.lastSyncAt
      ? `<span class="hidden xl:inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
          state.syncJustCompleted
            ? "bg-white/20 text-white"
            : isDark
            ? "bg-emerald-500/20 text-emerald-200"
            : "bg-emerald-200/60 text-emerald-900"
        }">${escapeHtml(syncTimeLabel)}</span>`
      : "";

  const innerHtml = `
    ${dotHtml}
    <i data-lucide="${iconName}" class="w-3.5 h-3.5 ${state.syncing ? "animate-spin" : ""}"></i>
    <span class="hidden sm:inline">${labelDesktop}</span>
    <span class="sm:hidden">${labelMobile}</span>
    ${timePill}
  `;

  return { btnClass, title, innerHtml, disabled: Boolean(state.syncing) };
}

export function updateLiveStatusDOM() {
  const btn = document.getElementById("btn-sync-now");
  if (btn) {
    const view = getSyncIndicatorView();
    btn.className = view.btnClass;
    btn.title = view.title;
    btn.disabled = view.disabled;
    btn.innerHTML = view.innerHtml;
  }

  const statusCard = document.getElementById("sapa-system-status-card");
  if (statusCard) {
    const isConnected = state.isOnline && state.serverConnected;
    statusCard.className = isConnected
      ? "sapa-status-shimmer relative overflow-hidden px-4 py-2.5 rounded-2xl bg-white/10 border border-white/20 backdrop-blur-xs shadow-xs transition-colors"
      : "relative overflow-hidden px-4 py-2.5 rounded-2xl bg-rose-500/25 border border-rose-300/60 backdrop-blur-xs shadow-xs transition-colors";
    statusCard.innerHTML = `
      <div class="text-[10px] uppercase tracking-wider ${isConnected ? "text-blue-200" : "text-rose-100"} font-semibold">Status Sistem</div>
      <div class="flex items-center gap-2 text-xs sm:text-sm font-bold text-white mt-0.5">
        <span class="relative flex h-2.5 w-2.5 shrink-0">
          <span class="animate-ping absolute inline-flex h-full w-full rounded-full ${isConnected ? "bg-emerald-400" : "bg-rose-400"} opacity-75"></span>
          <span class="relative inline-flex rounded-full h-2.5 w-2.5 ${isConnected ? "bg-emerald-400" : "bg-rose-500"}"></span>
        </span>
        <span>${isConnected ? "Terhubung Ke Server SAPA" : "Tidak Terhubung Ke Server SAPA"}</span>
      </div>
    `;
  }

  if (window.lucide?.createIcons) {
    window.lucide.createIcons();
  }
}

export function renderStaffShell(mainContentHtml) {
  const prof = state.session.profile;
  const admin = isAdminUser(prof);
  const collapsed = Boolean(state.sidebarCollapsed);
  const roleDisplay = admin ? "Administrator Sekolah" : String(prof.jenis_guru || "Guru").trim();
  const initials = getProfileInitials(prof.nama_lengkap);
  const avatarUrl = getTeacherExtraProfile(prof).fotoUrl;
  const schoolName = state.settings.school?.schoolName || "SD NEGERI 40 BANDA ACEH";

  const navItems = getNavItemsForProfile(prof);
  const { parent: activeParent, child: activeChild } = resolveActiveNavInfo(navItems, state.activeMenu);
  const headerTitle = activeChild ? `${activeParent.label} — ${activeChild.label}` : activeParent.label;
  const primaryMobileItems = navItems.filter((n) => n.primaryMobile).slice(0, 4);
  const isDark = state.theme === "dark";

  return `
    <div class="min-h-screen flex transition-colors duration-300 ${isDark ? "bg-[#090d16]" : "bg-[#f8fafc]"}">
      ${
        state.mobileSidebarOpen
          ? `<div id="mobile-sidebar-backdrop" class="fixed inset-0 z-40 bg-slate-950/65 backdrop-blur-xs lg:hidden"></div>`
          : ""
      }

      <!-- SIDEBAR DESKTOP & DRAWER MOBILE (MENGIKUTI LIGHT & DARK MODE) -->
      <aside aria-label="Navigasi Utama" class="fixed lg:sticky lg:top-0 inset-y-0 left-0 z-50 h-screen ${
        isDark
          ? "bg-[#0B192C] text-white border-r border-blue-900/40"
          : "bg-slate-50/95 text-slate-800 border-r border-slate-200/90"
      } flex flex-col justify-between transition-all duration-200 ease-out shadow-xl lg:shadow-none ${
        collapsed ? "w-72 lg:w-[78px]" : "w-72 lg:w-[272px]"
      } ${state.mobileSidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}">

        <!-- HEADER SIDEBAR COMPACT & TOMBOL COLLAPSE/EXPAND -->
        <div class="shrink-0 px-3 py-2.5 border-b ${
          isDark ? "border-blue-900/40" : "border-slate-200/80"
        } flex items-center ${
          collapsed ? "justify-between lg:justify-center" : "justify-between"
        } gap-2">
          <div class="flex items-center gap-2.5 min-w-0 ${collapsed ? "lg:hidden" : ""}">
            ${renderSapaLogoBadge("w-8 h-8")}
            <div class="min-w-0">
              <div class="text-sm font-extrabold tracking-tight leading-none ${isDark ? "text-white" : "text-[#0B192C]"}">SAPA</div>
              <div class="text-[10px] ${isDark ? "text-blue-300/90" : "text-slate-500"} font-medium truncate mt-0.5">${escapeHtml(schoolName)}</div>
            </div>
          </div>

          ${
            collapsed
              ? `<button type="button" id="btn-toggle-sidebar-collapse" aria-label="Perluas Sidebar" title="Perluas Sidebar"
                  class="hidden lg:inline-flex min-w-[36px] min-h-[36px] rounded-xl ${
                    isDark
                      ? "bg-blue-950/80 hover:bg-blue-800/70 border border-blue-800/60 text-blue-200 hover:text-white"
                      : "bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-[#0B192C] shadow-2xs"
                  } items-center justify-center transition">
                  <i data-lucide="panel-left-open" class="w-4 h-4"></i>
                </button>`
              : `<button type="button" id="btn-toggle-sidebar-collapse" aria-label="Perkecil Sidebar" title="Perkecil Sidebar"
                  class="hidden lg:inline-flex min-w-[32px] min-h-[32px] rounded-xl ${
                    isDark
                      ? "bg-white/5 hover:bg-white/15 border border-white/10 text-blue-200 hover:text-white"
                      : "bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-[#0B192C] shadow-2xs"
                  } items-center justify-center shrink-0 transition">
                  <i data-lucide="panel-left-close" class="w-4 h-4"></i>
                </button>`
          }

          <button type="button" id="btn-close-sidebar-x" aria-label="Tutup Menu" class="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl ${
            isDark ? "text-blue-200 hover:text-white hover:bg-white/10" : "text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
          }">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>

        <!-- DAFTAR MENU NAVIGASI (COMPACT + SCROLLABLE) -->
        <nav class="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-2 space-y-0.5 sapa-sidebar-scroll">
          ${(() => {
            let lastGroup = "";
            return navItems
              .map((item, idx) => {
                const groupHeader =
                  item.group && item.group !== lastGroup
                    ? (() => {
                        lastGroup = item.group;
                        const padTop = idx === 0 ? "pt-1" : "pt-2";
                        return collapsed
                          ? `<div class="hidden lg:block my-1.5 border-t ${isDark ? "border-blue-900/50" : "border-slate-200"}"></div><div class="lg:hidden px-2.5 ${padTop} pb-0.5 text-[10px] font-bold uppercase tracking-wider ${
                              isDark ? "text-blue-300/60" : "text-slate-400"
                            }">${escapeHtml(item.group)}</div>`
                          : `<div class="px-2.5 ${padTop} pb-0.5 text-[10px] font-bold uppercase tracking-wider ${
                              isDark ? "text-blue-300/60" : "text-slate-400"
                            }">${escapeHtml(item.group)}</div>`;
                      })()
                    : "";

                const hasChildren = Array.isArray(item.children) && item.children.length > 0;
                const isParentActive = activeParent.id === item.id;
                const expState = state.expandedSidebarGroups?.[item.id];
                const isExpanded = expState === undefined ? isParentActive : Boolean(expState);

                if (!hasChildren) {
                  return `${groupHeader}
                    <button type="button" data-nav-menu="${item.id}" title="${escapeHtml(item.label)}" aria-current="${isParentActive ? "page" : "false"}"
                      class="group relative w-full min-h-[36px] ${
                        collapsed ? "px-2.5 lg:px-0 lg:justify-center" : "px-2.5"
                      } py-1.5 rounded-xl text-[13px] font-semibold flex items-center gap-2.5 transition-colors duration-150 ${
                        isParentActive
                          ? isDark
                            ? "bg-gradient-to-r from-[#2563EB] to-blue-500 text-white shadow-md shadow-blue-950/60"
                            : "bg-gradient-to-r from-[#2563EB] to-blue-500 text-white shadow-sm shadow-blue-500/25"
                          : isDark
                          ? "text-slate-300 hover:bg-white/10 hover:text-white"
                          : "text-slate-600 hover:bg-slate-200/70 hover:text-[#0B192C]"
                      }">
                      <i data-lucide="${item.icon}" class="w-[18px] h-[18px] shrink-0 ${
                        isParentActive
                          ? "text-white"
                          : isDark
                          ? "text-blue-300/80 group-hover:text-white"
                          : "text-slate-400 group-hover:text-[#2563EB]"
                      }"></i>
                      <span class="leading-snug text-left ${collapsed ? "lg:hidden" : ""}">${escapeHtml(item.label)}</span>
                      ${
                        collapsed
                          ? `<span class="hidden lg:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity fixed left-[84px] z-[100002] px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold shadow-lg border border-slate-700 whitespace-nowrap">
                              ${escapeHtml(item.label)}
                            </span>`
                          : ""
                      }
                    </button>
                  `;
                }

                const firstChildId = item.children[0]?.id || "";
                return `${groupHeader}
                  <div class="space-y-1">
                    <button type="button" data-toggle-group="${item.id}" data-first-child="${escapeHtml(firstChildId)}" title="${escapeHtml(item.label)}" aria-expanded="${isExpanded ? "true" : "false"}"
                      class="group relative w-full min-h-[36px] ${
                        collapsed ? "px-2.5 lg:px-0 lg:justify-center" : "px-2.5 justify-between"
                      } py-1.5 rounded-xl text-[13px] font-semibold flex items-center gap-2 transition-colors duration-150 ${
                        isParentActive
                          ? isDark
                            ? "bg-white/15 text-white border border-blue-400/30"
                            : "bg-blue-50 text-[#1D4ED8] border border-blue-200/80"
                          : isDark
                          ? "text-slate-300 hover:bg-white/10 hover:text-white"
                          : "text-slate-600 hover:bg-slate-200/70 hover:text-[#0B192C]"
                      }">
                      <span class="flex items-center gap-3 min-w-0">
                        <i data-lucide="${item.icon}" class="w-[18px] h-[18px] shrink-0 ${
                          isParentActive
                            ? isDark
                              ? "text-blue-300"
                              : "text-[#2563EB]"
                            : isDark
                            ? "text-blue-300/80 group-hover:text-white"
                            : "text-slate-400 group-hover:text-[#2563EB]"
                        }"></i>
                        <span class="leading-snug text-left ${collapsed ? "lg:hidden" : ""}">${escapeHtml(item.label)}</span>
                      </span>
                      <i data-lucide="chevron-down" class="w-4 h-4 shrink-0 ${
                        isDark ? "text-blue-300/70" : "text-slate-400"
                      } transition-transform duration-200 ${isExpanded ? "rotate-0" : "-rotate-90"} ${collapsed ? "lg:hidden" : ""}"></i>
                      ${
                        collapsed
                          ? `<span class="hidden lg:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity fixed left-[84px] z-[100002] px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold shadow-lg border border-slate-700 whitespace-nowrap">
                              ${escapeHtml(item.label)}
                            </span>`
                          : ""
                      }
                    </button>
                    ${
                      isExpanded && !collapsed
                        ? `<div class="pl-3 ml-2.5 border-l ${isDark ? "border-blue-800/60" : "border-slate-200"} space-y-1 sapa-submenu-anim">
                            ${item.children
                              .map((sub) => {
                                const subActive = activeChild && activeChild.id === sub.id;
                                return `
                                  <button type="button" data-nav-menu="${sub.id}" title="${escapeHtml(sub.label)}" aria-current="${subActive ? "page" : "false"}"
                                    class="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] leading-snug font-medium transition-colors duration-150 flex items-center gap-2 ${
                                      subActive
                                        ? "bg-[#2563EB] text-white font-semibold shadow-xs"
                                        : isDark
                                        ? "text-slate-300 hover:bg-white/10 hover:text-white"
                                        : "text-slate-600 hover:bg-slate-200/70 hover:text-[#0B192C]"
                                    }">
                                    <span class="w-1.5 h-1.5 rounded-full shrink-0 ${
                                      subActive ? "bg-white" : isDark ? "bg-blue-400/50" : "bg-slate-300"
                                    }"></span>
                                    <span class="break-words">${escapeHtml(sub.label)}</span>
                                  </button>
                                `;
                              })
                              .join("")}
                          </div>`
                        : ""
                    }
                  </div>
                `;
              })
              .join("");
          })()}
        </nav>

        <!-- STICKY BOTTOM FOOTER: COMPACT ACCOUNT STRIP + HAK CIPTA -->
        <div class="shrink-0 px-2.5 py-2 border-t ${
          isDark ? "border-blue-900/40 bg-[#081220]/90" : "border-slate-200/80 bg-white/85"
        } space-y-1.5">
          <div class="flex ${collapsed ? "flex-col lg:items-center gap-1.5" : "items-center gap-1.5"}">
            <button type="button" id="btn-sidebar-edit-profile" title="Klik untuk Pengaturan Profil Saya — ${escapeHtml(prof.nama_lengkap)}" aria-label="Pengaturan Profil Saya"
              class="group min-w-0 flex-1 text-left cursor-pointer ${collapsed ? "lg:flex-none lg:p-1" : "p-1.5"} rounded-xl ${
                isDark
                  ? "bg-white/[0.05] hover:bg-white/[0.12] border border-blue-800/35 hover:border-blue-500/60"
                  : "bg-slate-50/90 hover:bg-blue-50/80 border border-slate-200/80 hover:border-blue-300"
              } flex items-center gap-2 transition">
              <div class="relative shrink-0">
                ${
                  avatarUrl
                    ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(prof.nama_lengkap)}" class="w-8 h-8 rounded-full object-cover border border-blue-400/40" />`
                    : `<div class="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-bold text-[11px] flex items-center justify-center shadow-xs border border-blue-300/30">
                        ${escapeHtml(initials)}
                      </div>`
                }
                <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ${
                  isDark ? "ring-[#081220]" : "ring-white"
                }" title="Sedang Aktif"></span>
              </div>
              <div class="min-w-0 flex-1 ${collapsed ? "lg:hidden" : ""}">
                <div class="text-xs font-bold ${isDark ? "text-white" : "text-slate-900"} truncate leading-tight">${escapeHtml(prof.nama_lengkap)}</div>
                <div class="text-[10px] ${isDark ? "text-blue-300" : "text-slate-500"} truncate leading-tight mt-0.5 font-medium">${escapeHtml(roleDisplay)}</div>
              </div>
              <span class="${collapsed ? "lg:hidden" : ""} shrink-0 w-6 h-6 rounded-lg flex items-center justify-center transition ${
                isDark ? "text-blue-300/80 group-hover:text-white group-hover:bg-white/10" : "text-slate-400 group-hover:text-[#2563EB] group-hover:bg-blue-100/70"
              }">
                <i data-lucide="user-cog" class="w-3.5 h-3.5"></i>
              </span>
            </button>

            <button type="button" id="btn-logout-staff" title="Keluar Aplikasi" aria-label="Keluar Aplikasi"
              class="shrink-0 ${
                collapsed ? "w-full lg:w-9 lg:h-9 lg:px-0 justify-center" : "h-[44px] px-2.5 justify-center"
              } rounded-xl ${
                isDark
                  ? "bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30"
                  : "bg-rose-50/90 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200/80"
              } text-[11px] font-bold inline-flex items-center gap-1 transition">
              <i data-lucide="log-out" class="w-3.5 h-3.5 shrink-0"></i>
              <span class="${collapsed ? "lg:hidden" : ""}">Keluar</span>
            </button>
          </div>
          <div class="text-[10px] text-center ${isDark ? "text-slate-400/90" : "text-slate-400"} font-medium truncate ${collapsed ? "lg:hidden" : ""}">
            ${escapeHtml(COPYRIGHT_TEXT)}
          </div>
        </div>
      </aside>

      <!-- KONTEN UTAMA -->
      <div class="flex-1 min-w-0 flex flex-col">
        <header id="sapa-topbar" class="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/90 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 transition-colors duration-300 shadow-2xs">
          <div class="flex items-center gap-3 min-w-0">
            <button type="button" id="btn-open-mobile-sidebar" aria-label="Buka Menu Navigasi" class="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-[#0B192C] text-white shadow-xs">
              <i data-lucide="menu" class="w-5 h-5"></i>
            </button>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="hidden sm:inline-block w-2 h-2 rounded-full bg-[#2563EB] shrink-0"></span>
                <h1 class="text-base sm:text-lg font-extrabold text-[#0B192C] truncate">${escapeHtml(headerTitle)}</h1>
              </div>
              <p class="text-[11px] text-slate-500 hidden sm:block truncate">${escapeHtml(schoolName)} &bull; Kurikulum Merdeka</p>
            </div>
          </div>

          <div class="flex items-center gap-2.5 shrink-0">
            <button type="button" data-set-theme="${state.theme === "dark" ? "light" : "dark"}" aria-label="Ganti Tema Light atau Dark" title="${state.theme === "dark" ? "Beralih ke Light Mode" : "Beralih ke Dark Mode"}"
              class="min-w-[40px] min-h-[40px] px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-2xs transition">
              <i data-lucide="${state.theme === "dark" ? "sun" : "moon"}" class="w-4 h-4 ${state.theme === "dark" ? "text-amber-400" : "text-[#0B192C]"}"></i>
              <span class="hidden md:inline">${state.theme === "dark" ? "Light" : "Dark"}</span>
            </button>
            ${(() => {
              const syncView = getSyncIndicatorView();
              return `
                <button type="button" id="btn-sync-now" ${syncView.disabled ? "disabled" : ""} aria-label="Status Sinkronisasi Otomatis" title="${escapeHtml(syncView.title)}"
                  class="${syncView.btnClass}">
                  ${syncView.innerHtml}
                </button>
              `;
            })()}
          </div>
        </header>

        <main class="flex-1 p-4 sm:p-6 pb-24 lg:pb-6 max-w-7xl w-full mx-auto space-y-6 sapa-page-enter">
          ${mainContentHtml}
        </main>

        <footer class="hidden lg:block px-6 py-3 text-center text-[11px] text-slate-500 border-t border-slate-200/70 bg-white/60 transition-colors duration-300">
          ${escapeHtml(COPYRIGHT_TEXT)}
        </footer>
      </div>

      <!-- NAVIGASI BAWAH MOBILE (FIXED BOTTOM BAR + MENU LAINNYA) -->
      <nav aria-label="Navigasi Mobile" class="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-lg px-2 py-1.5 grid grid-cols-5 gap-1">
        ${primaryMobileItems
          .map((item) => {
            const active = activeParent.id === item.id && !state.mobileMoreOpen;
            return `
              <button type="button" data-nav-menu="${item.id}"
                class="flex flex-col items-center justify-center py-1.5 px-1 rounded-xl text-[10px] font-bold transition ${
                  active ? "text-[#2563EB] bg-blue-50" : "text-slate-500 hover:text-slate-800"
                }">
                <i data-lucide="${item.icon}" class="w-5 h-5 mb-0.5"></i>
                <span class="truncate max-w-full">${escapeHtml(item.shortLabel)}</span>
              </button>
            `;
          })
          .join("")}
        <button type="button" id="btn-mobile-more-menu"
          class="flex flex-col items-center justify-center py-1.5 px-1 rounded-xl text-[10px] font-bold transition ${
            state.mobileMoreOpen ? "text-[#2563EB] bg-blue-50" : "text-slate-500 hover:text-slate-800"
          }">
          <i data-lucide="grid-2x2" class="w-5 h-5 mb-0.5"></i>
          <span>Lainnya</span>
        </button>
      </nav>

      <!-- SHEET MENU LAINNYA MOBILE -->
      ${
        state.mobileMoreOpen
          ? `
        <div id="mobile-more-backdrop" class="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs lg:hidden flex items-end">
          <div class="w-full bg-white rounded-t-3xl p-5 pb-7 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl sapa-page-enter">
            <div class="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 class="text-sm font-extrabold text-[#0B192C]">Semua Menu SAPA</h3>
                <p class="text-[11px] text-slate-500">${escapeHtml(prof.nama_lengkap)} &bull; ${escapeHtml(roleDisplay)}</p>
              </div>
              <button type="button" id="btn-close-mobile-more" class="p-2 rounded-xl bg-slate-100 text-slate-600">
                <i data-lucide="x" class="w-4 h-4"></i>
              </button>
            </div>
            <div class="space-y-3">
              ${navItems
                .map((item) => {
                  if (!item.children) {
                    const active = activeParent.id === item.id;
                    return `
                      <button type="button" data-nav-menu="${item.id}"
                        class="w-full p-3 rounded-2xl border text-left flex items-center gap-2.5 text-xs font-bold transition ${
                          active
                            ? "bg-[#0B192C] text-white border-[#0B192C]"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }">
                        <i data-lucide="${item.icon}" class="w-4 h-4 shrink-0"></i>
                        <span class="truncate">${escapeHtml(item.label)}</span>
                      </button>
                    `;
                  }
                  return `
                    <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                      <div class="text-xs font-extrabold text-[#0B192C] flex items-center gap-2">
                        <i data-lucide="${item.icon}" class="w-4 h-4 text-[#2563EB]"></i>
                        <span>${escapeHtml(item.label)}</span>
                      </div>
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        ${item.children
                          .map((sub) => {
                            const subActive = activeChild && activeChild.id === sub.id;
                            return `
                              <button type="button" data-nav-menu="${sub.id}"
                                class="px-3 py-2 rounded-xl text-left text-xs font-semibold border transition ${
                                  subActive
                                    ? "bg-[#2563EB] text-white border-[#2563EB]"
                                    : "bg-white text-slate-700 border-slate-200"
                                }">
                                ${escapeHtml(sub.label)}
                              </button>
                            `;
                          })
                          .join("")}
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>
            <button type="button" id="btn-logout-staff-mobile"
              class="w-full py-2.5 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 text-xs font-bold flex items-center justify-center gap-2">
              <i data-lucide="log-out" class="w-4 h-4"></i>
              <span>Keluar Aplikasi</span>
            </button>
            <div class="text-[11px] text-center text-slate-400 font-medium">${escapeHtml(COPYRIGHT_TEXT)}</div>
          </div>
        </div>
      `
          : ""
      }
    </div>
  `;
}

export function bindStaffShellEvents() {
  const syncTopbarHeight = () => {
    const rootEl = document.getElementById("sapa-root");
    const topbarEl = document.getElementById("sapa-topbar");
    if (rootEl && topbarEl) {
      rootEl.style.setProperty("--sapa-topbar-h", `${topbarEl.offsetHeight}px`);
    }
  };
  syncTopbarHeight();
  requestAnimationFrame(syncTopbarHeight);
  window.removeEventListener("resize", window.__sapaResizeTopbar);
  window.__sapaResizeTopbar = syncTopbarHeight;
  window.addEventListener("resize", syncTopbarHeight);

  document.querySelectorAll("[data-nav-menu]").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.getAttribute("data-nav-menu")));
  });

  document.querySelectorAll("[data-toggle-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = btn.getAttribute("data-toggle-group");
      const firstChildId = btn.getAttribute("data-first-child");
      if (state.sidebarCollapsed && window.innerWidth >= 1024) {
        state.sidebarCollapsed = false;
        localStorage.setItem(storageKey("sidebar_collapsed_v1"), "false");
        state.expandedSidebarGroups[gid] = true;
        if (firstChildId) {
          navigateTo(firstChildId);
          return;
        }
        triggerRender();
        return;
      }
      const navItems = getNavItemsForProfile(state.session.profile);
      const { parent: activeParent } = resolveActiveNavInfo(navItems, state.activeMenu);
      const isCurrentlyInGroup = activeParent?.id === gid;
      const expState = state.expandedSidebarGroups?.[gid];
      const currentlyExpanded = expState === undefined ? isCurrentlyInGroup : Boolean(expState);

      if (!isCurrentlyInGroup) {
        state.expandedSidebarGroups[gid] = true;
        if (firstChildId) {
          navigateTo(firstChildId);
          return;
        }
        triggerRender();
      } else {
        state.expandedSidebarGroups[gid] = !currentlyExpanded;
        triggerRender();
      }
    });
  });

  document.querySelectorAll("[data-set-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextTheme = btn.getAttribute("data-set-theme") === "dark" ? "dark" : "light";
      state.theme = nextTheme;
      localStorage.setItem(storageKey("theme_v1"), nextTheme);
      document.body.classList.toggle("sapa-dark", nextTheme === "dark");
      triggerRender();
    });
  });

  document.getElementById("btn-toggle-sidebar-collapse")?.addEventListener("click", () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    localStorage.setItem(storageKey("sidebar_collapsed_v1"), String(state.sidebarCollapsed));
    triggerRender();
  });

  document.getElementById("btn-open-mobile-sidebar")?.addEventListener("click", () => {
    state.mobileSidebarOpen = true;
    triggerRender();
  });

  document.getElementById("btn-close-sidebar-x")?.addEventListener("click", () => {
    state.mobileSidebarOpen = false;
    triggerRender();
  });

  document.getElementById("mobile-sidebar-backdrop")?.addEventListener("click", () => {
    state.mobileSidebarOpen = false;
    triggerRender();
  });

  document.getElementById("btn-mobile-more-menu")?.addEventListener("click", () => {
    state.mobileMoreOpen = !state.mobileMoreOpen;
    triggerRender();
  });

  document.getElementById("btn-close-mobile-more")?.addEventListener("click", () => {
    state.mobileMoreOpen = false;
    triggerRender();
  });

  document.getElementById("mobile-more-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "mobile-more-backdrop") {
      state.mobileMoreOpen = false;
      triggerRender();
    }
  });

  document.getElementById("btn-sync-now")?.addEventListener("click", () => fetchAllData(true));

  document.getElementById("btn-sidebar-edit-profile")?.addEventListener("click", () => {
    const prof = state.session?.profile;
    if (prof) openTeacherProfileModal(prof, true);
  });

  const openLogoutConfirm = () => {
    state.mobileMoreOpen = false;
    state.modals.logoutConfirmModal.open = true;
    triggerRender();
  };
  document.getElementById("btn-logout-staff")?.addEventListener("click", openLogoutConfirm);
  document.getElementById("btn-logout-staff-mobile")?.addEventListener("click", openLogoutConfirm);
}
