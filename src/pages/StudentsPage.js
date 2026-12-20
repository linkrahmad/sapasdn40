import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, generateRandomToken, showToast } from "../utils/formatters.js";
import { getAllowedClasses, getStudentDeviceConnectionStatus, isAdminUser, isStudentActive, setLocalEntityActive } from "../utils/permissions.js";
import { cleanIdentityCode, extractStudentNis, extractStudentNisn, setLocalStudentIdentityFallback } from "../utils/reportKeys.js";
import { fetchAllData } from "../services/dataService.js";
import { uploadImageToStorage } from "../services/imageService.js";
import { buildBackupPayload, downloadJsonFile, formatBackupTimestampForFilename } from "../services/backupService.js";

function ensureStudentUiModals() {
  if (!state.modals) state.modals = {};
  if (!state.modals.moveStudentsModal) {
    state.modals.moveStudentsModal = {
      open: false,
      tab: "class",
      sourceKelas: "",
      targetKelas: "",
      selectedIds: [],
      search: "",
      searchKelas: "ALL",
      keepToken: true,
      resetDeviceSession: false,
      busy: false
    };
  }
  if (!state.modals.bulkDeleteStudentsModal) {
    state.modals.bulkDeleteStudentsModal = {
      open: false,
      tab: "name",
      search: "",
      searchKelas: "ALL",
      selectedIds: [],
      ackNameDelete: false,
      targetKelas: "",
      confirmKelasText: "",
      confirmAllText: "",
      busy: false,
      lastReport: null
    };
  }
  if (!state.modals.studentToolbarMenus) {
    state.modals.studentToolbarMenus = { move: false, del: false, print: false };
  }
}

function isStudentAdminAuthorized(profile = state.session?.profile) {
  if (!profile) return false;
  const role = String(profile.role || "").trim().toLowerCase();
  if (role === "guru" || role === "student" || role === "murid") return false;
  return isAdminUser(profile);
}

function assertAdminStudentManagement() {
  if (isStudentAdminAuthorized(state.session?.profile)) return true;
  ensureStudentUiModals();
  state.modals.moveStudentsModal.open = false;
  state.modals.bulkDeleteStudentsModal.open = false;
  state.modals.studentToolbarMenus.move = false;
  state.modals.studentToolbarMenus.del = false;
  showToast("Akses ditolak: fitur ini hanya untuk Admin.", "error");
  triggerRender();
  return false;
}

function getStudentClassCountMap(students = []) {
  const map = new Map();
  (students || []).forEach((s) => {
    const k = String(s?.kelas || "").trim();
    if (!k) return;
    map.set(k, (map.get(k) || 0) + 1);
  });
  return map;
}

function matchesStudentQuery(s, q) {
  if (!q) return true;
  const term = String(q).trim().toLowerCase();
  if (!term) return true;
  const nm = String(s?.nama_lengkap || "").toLowerCase();
  const tk = String(s?.token || s?.access_code || "").toLowerCase();
  const nisn = extractStudentNisn(s).toLowerCase();
  const nis = extractStudentNis(s).toLowerCase();
  return nm.includes(term) || tk.includes(term) || nisn.includes(term) || nis.includes(term);
}

function cleanupDeletedStudentLocalCaches(deletedIds = []) {
  if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
  const idSet = new Set(deletedIds.map((id) => String(id)));
  deletedIds.forEach((id) => {
    setLocalStudentIdentityFallback(id, { nisn: "", nis: "" });
    setLocalEntityActive("sapa_inactive_students_v1", id, true);
  });
  try {
    const raw = localStorage.getItem("sapa_student_identity_fallback_v1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        let changed = false;
        idSet.forEach((sid) => {
          if (sid in parsed) {
            delete parsed[sid];
            changed = true;
          }
        });
        if (changed) localStorage.setItem("sapa_student_identity_fallback_v1", JSON.stringify(parsed));
      }
    }
  } catch (_) {}
}

function generateUniqueStudentToken(usedTokensSet) {
  let candidate = generateRandomToken();
  let guard = 0;
  while (usedTokensSet.has(candidate.toUpperCase()) && guard < 100) {
    candidate = generateRandomToken();
    guard++;
  }
  usedTokensSet.add(candidate.toUpperCase());
  return candidate;
}

export function renderStudentsPage() {
  ensureStudentUiModals();
  const allowedClasses = getAllowedClasses();
  const isAdmin = isStudentAdminAuthorized(state.session?.profile);
  const clsFilter = state.filters.studentClass || "ALL";
  const qSearch = String(state.filters.studentSearch || "").trim().toLowerCase();
  const menus = state.modals.studentToolbarMenus || {};
  if (!isAdmin) {
    menus.move = false;
    menus.del = false;
  }

  const allowedStudents = (state.data.students || []).filter((s) => allowedClasses.includes(s.kelas));
  const filtered = allowedStudents.filter((s) => {
    if (clsFilter !== "ALL" && s.kelas !== clsFilter) return false;
    if (qSearch && !matchesStudentQuery(s, qSearch)) return false;
    return true;
  });

  const btnCompactBase = "h-8 px-2.5 text-xs font-medium rounded-lg gap-1.5 whitespace-nowrap inline-flex items-center transition cursor-pointer";

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-3 sm:p-4 shadow-xs space-y-3">
      <div class="sapa-sticky-inner space-y-2.5">
        <div class="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-2 py-0.5">
          <div class="min-w-0">
            <h2 class="text-base sm:text-lg font-bold text-slate-900 leading-tight">Data Murid &amp; Kartu TOKEN Ujian</h2>
            <p class="text-[11px] sm:text-xs text-slate-500 mt-0.5">${
              isAdmin
                ? "Kelola biodata murid, NISN/NIS, foto, TOKEN ujian, pindah kelas, hapus data, &amp; cetak kartu."
                : "Kelola biodata murid, NISN/NIS, foto, TOKEN ujian, &amp; cetak kartu."
            }</p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            ${
              isAdmin
                ? `<!-- 1. Pindahkan Murid ▾ (Khusus Admin) -->
            <div class="relative">
              <button type="button" id="btn-stu-move-menu" class="${btnCompactBase} bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/90 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 dark:text-indigo-200 dark:border-indigo-800">
                <i data-lucide="arrow-right-left" class="w-3.5 h-3.5"></i>
                <span>Pindahkan Murid</span>
                <i data-lucide="chevron-down" class="w-3 h-3 opacity-80"></i>
              </button>
              ${
                menus.move
                  ? `<div id="menu-stu-move" class="sapa-stu-dropdown absolute left-0 mt-1 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-30">
                      <button type="button" data-open-move-tab="class" class="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-indigo-50 flex items-center gap-2">
                        <i data-lucide="users" class="w-3.5 h-3.5 text-indigo-600"></i>
                        <span>Pindah Per Kelas</span>
                      </button>
                      <button type="button" data-open-move-tab="name" class="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-indigo-50 flex items-center gap-2">
                        <i data-lucide="user-check" class="w-3.5 h-3.5 text-indigo-600"></i>
                        <span>Pindah Berdasarkan Nama</span>
                      </button>
                    </div>`
                  : ""
              }
            </div>

            <!-- 2. Hapus Data Murid ▾ (Khusus Admin) -->
            <div class="relative">
              <button type="button" id="btn-stu-delete-menu" class="${btnCompactBase} bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/90 dark:bg-rose-950/60 dark:hover:bg-rose-900/70 dark:text-rose-200 dark:border-rose-800">
                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                <span>Hapus Data Murid</span>
                <i data-lucide="chevron-down" class="w-3 h-3 opacity-80"></i>
              </button>
              ${
                menus.del
                  ? `<div id="menu-stu-delete" class="sapa-stu-dropdown absolute left-0 mt-1 w-56 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-30">
                      <button type="button" data-open-bulk-del-tab="name" class="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-rose-50 flex items-center gap-2">
                        <i data-lucide="user-minus" class="w-3.5 h-3.5 text-rose-600"></i>
                        <span>Hapus Berdasarkan Nama</span>
                      </button>
                      <button type="button" data-open-bulk-del-tab="class" class="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-rose-50 flex items-center gap-2">
                        <i data-lucide="layers" class="w-3.5 h-3.5 text-rose-600"></i>
                        <span>Hapus Per Kelas</span>
                      </button>
                      <button type="button" data-open-bulk-del-tab="all" class="w-full text-left px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-50 border-t border-slate-100 dark:border-slate-700 flex items-center gap-2">
                        <i data-lucide="alert-triangle" class="w-3.5 h-3.5 text-rose-600"></i>
                        <span>Hapus Semua Data Murid</span>
                      </button>
                    </div>`
                  : ""
              }
            </div>`
                : ""
            }

            <!-- 3. Reset Token Kelas -->
            <button type="button" id="btn-reset-token-class" class="${btnCompactBase} bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-950/60 dark:hover:bg-amber-900/70 dark:text-amber-200 dark:border-amber-800">
              <i data-lucide="key-round" class="w-3.5 h-3.5"></i>
              <span>Reset Token Kelas</span>
            </button>

            <!-- 4. Reset Semua Token -->
            <button type="button" id="btn-reset-token-all" class="${btnCompactBase} bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 dark:bg-slate-800 dark:hover:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800">
              <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
              <span>Reset Semua Token</span>
            </button>

            <!-- 5. Import Excel -->
            <button type="button" id="btn-open-bulk-student" class="${btnCompactBase} bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700">
              <i data-lucide="upload" class="w-3.5 h-3.5"></i>
              <span>Import Excel</span>
            </button>

            <!-- 6. Cetak ▾ -->
            <div class="relative">
              <button type="button" id="btn-stu-print-menu" class="${btnCompactBase} bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 dark:text-emerald-200 dark:border-emerald-800">
                <i data-lucide="printer" class="w-3.5 h-3.5"></i>
                <span>Cetak</span>
                <i data-lucide="chevron-down" class="w-3 h-3 opacity-80"></i>
              </button>
              ${
                menus.print
                  ? `<div id="menu-stu-print" class="sapa-stu-dropdown absolute right-0 mt-1 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-30">
                      <button type="button" id="btn-open-print-student-list" class="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-emerald-50 flex items-center gap-2">
                        <i data-lucide="file-spreadsheet" class="w-3.5 h-3.5 text-indigo-600"></i>
                        <span>Cetak Daftar Data Murid</span>
                      </button>
                      <button type="button" id="btn-open-print-cards" class="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-emerald-50 flex items-center gap-2">
                        <i data-lucide="id-card" class="w-3.5 h-3.5 text-emerald-600"></i>
                        <span>Cetak / PDF Kartu</span>
                      </button>
                    </div>`
                  : ""
              }
            </div>

            <!-- 7. + Tambah Murid -->
            <button type="button" id="btn-open-add-student" class="${btnCompactBase} px-3 font-semibold bg-[#2563EB] hover:bg-blue-700 text-white shadow-xs">
              <i data-lucide="user-plus" class="w-3.5 h-3.5"></i>
              <span>+ Tambah Murid</span>
            </button>
          </div>
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center gap-2">
          <select id="filter-student-class" class="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold sm:w-52">
            <option value="ALL" ${clsFilter === "ALL" ? "selected" : ""}>Semua Kelas (${allowedClasses.length})</option>
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${clsFilter === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
          <input type="text" id="filter-student-search" value="${escapeHtml(state.filters.studentSearch)}" placeholder="Cari nama murid, NISN, NIS, atau kode TOKEN..."
            class="h-9 flex-1 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs sm:text-sm" />
          <span class="h-9 px-2.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center whitespace-nowrap shrink-0">
            ${filtered.length} / ${allowedStudents.length} Murid
          </span>
        </div>
      </div>

      <div class="sapa-table-wrap overflow-x-auto">
        <table class="sapa-table sapa-table-compact min-w-full">
          <thead>
            <tr>
              <th class="w-10 text-center">No</th>
              <th>Nama Lengkap Murid</th>
              <th class="w-12 text-center">L/P</th>
              <th class="w-24 text-center">Kelas</th>
              <th class="w-28 text-center">Kode TOKEN</th>
              <th class="text-center">Perangkat &amp; Blokir</th>
              <th class="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${
              filtered.length === 0
                ? `<tr><td colspan="7" class="py-8 text-center text-slate-400">Tidak ada data murid ditemukan.</td></tr>`
                : filtered
                    .map((s, idx) => {
                      const dev = getStudentDeviceConnectionStatus(s);
                      const foto = String(s.foto_url || "").trim();
                      const isActive = isStudentActive(s);
                      const nisnVal = extractStudentNisn(s);
                      const nisVal = extractStudentNis(s);
                      const actBtn = "h-7 px-2 rounded-lg text-[11px] font-semibold whitespace-nowrap inline-flex items-center transition";
                      return `
                        <tr>
                          <td class="text-center sapa-tabular text-xs">${idx + 1}</td>
                          <td>
                            <div class="flex items-center gap-2">
                              ${
                                foto
                                  ? `<img src="${escapeHtml(foto)}" alt="${escapeHtml(s.nama_lengkap)}" class="w-7 h-7 rounded-lg object-cover border border-slate-200 shrink-0" />`
                                  : `<div class="w-7 h-7 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-bold flex items-center justify-center shrink-0">${escapeHtml(String(s.nama_lengkap || "M").charAt(0).toUpperCase())}</div>`
                              }
                              <div class="min-w-0">
                                <div class="font-semibold text-xs sm:text-sm text-slate-900 leading-snug">${escapeHtml(s.nama_lengkap)}</div>
                                <div class="text-[10px] text-slate-500 font-mono mt-0.5 flex flex-wrap gap-x-2">
                                  <span>NISN: <strong class="text-slate-700">${escapeHtml(nisnVal || "-")}</strong></span>
                                  <span>NIS: <strong class="text-slate-700">${escapeHtml(nisVal || "-")}</strong></span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td class="text-center text-xs">${escapeHtml(s.jenis_kelamin || "L")}</td>
                          <td class="text-center font-medium text-xs whitespace-nowrap">${escapeHtml(s.kelas)}</td>
                          <td class="text-center">
                            <span class="px-2 py-0.5 rounded-md bg-[#0B192C] text-amber-300 font-mono text-[11px] font-bold tracking-wider">
                              ${escapeHtml(s.token || s.access_code || "-")}
                            </span>
                          </td>
                          <td class="text-center space-y-0.5">
                            <div class="text-[11px] font-medium whitespace-nowrap ${dev.isOnline ? "text-emerald-700" : "text-slate-500"}">
                              ${dev.isOnline ? "● Online" : "○"} ${escapeHtml(dev.deviceInfo)}
                            </div>
                            <div class="flex items-center justify-center gap-1 flex-wrap">
                              <span class="sapa-badge-nowrap px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-200 text-slate-600"
                              }">${isActive ? "Aktif" : "Nonaktif"}</span>
                              ${
                                s.is_blocked
                                  ? `<span class="sapa-badge-nowrap px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">Terblokir</span>`
                                  : ""
                              }
                            </div>
                          </td>
                          <td class="text-right whitespace-nowrap">
                            <div class="inline-flex items-center justify-end gap-1">
                              <button type="button" data-reset-token-student="${s.id}" title="Reset &amp; buat ulang kode TOKEN murid ini"
                                class="${actBtn} bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200/80">Reset Token</button>
                              <button type="button" data-toggle-active-student="${s.id}" class="${actBtn} ${
                                isActive
                                  ? "bg-emerald-50 hover:bg-amber-100 text-emerald-700 hover:text-amber-800 border border-emerald-200"
                                  : "bg-amber-50 hover:bg-emerald-600 text-amber-800 hover:text-white border border-amber-200"
                              }">${isActive ? "Nonaktifkan" : "Aktifkan"}</button>
                              <button type="button" data-toggle-block-student="${s.id}" class="${actBtn} ${
                                s.is_blocked ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "bg-amber-50 text-amber-800 hover:bg-amber-100"
                              }">${s.is_blocked ? "Buka Blokir" : "Blokir"}</button>
                              <button type="button" data-edit-student="${s.id}" class="${actBtn} bg-slate-100 hover:bg-slate-200 text-slate-700">Edit</button>
                              <button type="button" data-delete-student="${s.id}" class="${actBtn} bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700">Hapus</button>
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join("")
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function renderStudentModals() {
  let html = "";
  const allowedClasses = getAllowedClasses();

  if (state.modals.studentModal?.open) {
    const sm = state.modals.studentModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <form id="form-save-student" class="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <h3 class="text-base font-extrabold text-[#0B192C]">${sm.editId ? "Edit Data Murid" : "Tambah Murid Baru"}</h3>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Nama Lengkap Murid</label>
              <input type="text" id="input-student-nama" required value="${escapeHtml(sm.nama)}" placeholder="Masukkan nama lengkap"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#2563EB]" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Kelamin</label>
                <select id="input-student-jk" class="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
                  <option value="L" ${sm.jk === "L" ? "selected" : ""}>Laki-laki (L)</option>
                  <option value="P" ${sm.jk === "P" ? "selected" : ""}>Perempuan (P)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Kelas</label>
                <select id="input-student-kelas" required class="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
                  ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${sm.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
                </select>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">NISN (Opsional)</label>
                <input type="text" inputmode="numeric" id="input-student-nisn" value="${escapeHtml(cleanIdentityCode(sm.nisn))}" placeholder="Contoh: 0148501684"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#2563EB]" />
                <p id="hint-student-nisn" class="text-[10px] mt-1 ${
                  cleanIdentityCode(sm.nisn) && !/^\d{10}$/.test(cleanIdentityCode(sm.nisn)) ? "text-amber-600" : "text-slate-400"
                }">${
                  cleanIdentityCode(sm.nisn) && !/^\d{10}$/.test(cleanIdentityCode(sm.nisn))
                    ? "Catatan: NISN umumnya 10 digit angka (tetap dapat disimpan)."
                    : "Boleh dikosongkan; angka nol di depan tetap terjaga."
                }</p>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">NIS (Opsional)</label>
                <input type="text" inputmode="numeric" id="input-student-nis" value="${escapeHtml(cleanIdentityCode(sm.nis))}" placeholder="Contoh: 2336"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#2563EB]" />
                <p class="text-[10px] text-slate-400 mt-1">Boleh dikosongkan jika belum ada.</p>
              </div>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Kode TOKEN Ujian</label>
              <div class="flex gap-2">
                <input type="text" id="input-student-token" required value="${escapeHtml(sm.token)}"
                  class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono font-bold uppercase" />
                <button type="button" id="btn-gen-student-token" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700">Acak</button>
              </div>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Foto Murid (Opsional)</label>
              <div class="flex items-center gap-3">
                ${
                  sm.fotoUrl
                    ? `<img src="${escapeHtml(sm.fotoUrl)}" alt="Foto Murid" class="w-12 h-12 rounded-xl object-cover border border-slate-200" />`
                    : `<div class="w-12 h-12 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center text-xs font-bold">Foto</div>`
                }
                <input type="file" id="input-student-photo" accept="image/*" class="text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 file:font-semibold" />
              </div>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-student" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">Simpan</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.modals.bulkStudentModal?.open) {
    const bm = state.modals.bulkStudentModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <form id="form-bulk-student" class="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <div class="flex items-center justify-between">
            <h3 class="text-base font-extrabold text-[#0B192C]">Import Data Murid (Excel / Massal)</h3>
            <button type="button" id="btn-download-student-template" class="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
              Unduh Template Excel
            </button>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Tujuan</label>
            <select id="input-bulk-kelas" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
              ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${bm.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Pilih File Excel (.xlsx / .xls)</label>
            <input type="file" id="input-bulk-excel-file" accept=".xlsx,.xls,.csv" class="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-blue-50 file:text-blue-700 file:font-semibold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Daftar Murid (Format: Nama Lengkap; L/P; NISN opsional; NIS opsional)</label>
            <textarea id="input-bulk-raw" rows="6" placeholder="Ahmad Fauzi; L; 0148501684; 2336&#10;Siti Aisyah; P"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-mono focus:outline-none focus:border-[#2563EB]">${escapeHtml(bm.rawText)}</textarea>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-bulk" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">Import Sekarang</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.modals.deleteStudentModal?.open && state.modals.deleteStudentModal.studentObj) {
    const obj = state.modals.deleteStudentModal.studentObj;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-rose-700">Hapus Data Murid?</h3>
          <p class="text-xs sm:text-sm text-slate-600">Anda yakin ingin menghapus murid <strong>${escapeHtml(obj.nama_lengkap)}</strong> (${escapeHtml(obj.kelas)})?</p>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-delete-student" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-delete-student" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">Ya, Hapus</button>
          </div>
        </div>
      </div>
    `;
  }
  if (state.modals.resetTokenModal?.open) {
    const rm = state.modals.resetTokenModal;
    const isAll = rm.scope === "all";
    const isClass = rm.scope === "class";
    const targetCount = isAll
      ? state.data.students.filter((s) => allowedClasses.includes(s.kelas)).length
      : isClass
      ? state.data.students.filter((s) => s.kelas === rm.kelas).length
      : 1;
    html += `
      <div class="fixed inset-0 z-[100025] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <i data-lucide="key-round" class="w-5 h-5"></i>
            </div>
            <div>
              <h3 class="text-base font-extrabold text-[#0B192C]">
                ${isAll ? "Reset Semua Kode TOKEN?" : isClass ? "Reset Kode TOKEN Per Kelas?" : "Reset Kode TOKEN Murid?"}
              </h3>
              <p class="text-[11px] text-slate-500">Kode TOKEN baru akan dibuat acak &amp; unik.</p>
            </div>
          </div>

          ${
            isClass
              ? `<div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas Target</label>
                  <select id="sel-reset-token-class" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white">
                    ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${rm.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
                  </select>
                </div>`
              : ""
          }

          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            ${
              isAll
                ? `Anda akan membuat ulang kode TOKEN untuk <strong>seluruh ${targetCount} murid</strong> di semua kelas. Token lama tidak dapat dipakai lagi.`
                : isClass
                ? `Anda akan membuat ulang kode TOKEN untuk <strong>${targetCount} murid</strong> pada kelas <strong>${escapeHtml(rm.kelas || "-")}</strong>.`
                : `Kode TOKEN baru akan dibuat untuk murid <strong>${escapeHtml(rm.studentObj?.nama_lengkap || "-")}</strong> (${escapeHtml(rm.studentObj?.kelas || "-")}).`
            }
          </p>

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-reset-token" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-reset-token" ${targetCount === 0 ? "disabled" : ""} class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold">Ya, Reset Token</button>
          </div>
        </div>
      </div>
    `;
  }

  ensureStudentUiModals();
  const allowedStudentsAll = (state.data.students || []).filter((s) => allowedClasses.includes(s.kelas));
  const classCountMap = getStudentClassCountMap(allowedStudentsAll);
  const isAdmin = isStudentAdminAuthorized(state.session?.profile);

  if (!isAdmin) {
    state.modals.moveStudentsModal.open = false;
    state.modals.bulkDeleteStudentsModal.open = false;
  }

  // Modal: Pindahkan Murid ke Kelas (2 Tab, Khusus Admin)
  if (isAdmin && state.modals.moveStudentsModal?.open) {
    const mm = state.modals.moveStudentsModal;
    const isClassTab = mm.tab !== "name";
    const sourceKelas = mm.sourceKelas && allowedClasses.includes(mm.sourceKelas) ? mm.sourceKelas : allowedClasses[0] || "";
    const targetKelas = mm.targetKelas && allowedClasses.includes(mm.targetKelas) ? mm.targetKelas : "";
    const selectedSet = new Set((mm.selectedIds || []).map(String));

    const tabListStudents = isClassTab
      ? allowedStudentsAll.filter((s) => s.kelas === sourceKelas)
      : allowedStudentsAll.filter((s) => {
          if (mm.searchKelas && mm.searchKelas !== "ALL" && s.kelas !== mm.searchKelas) return false;
          if (mm.search && !matchesStudentQuery(s, mm.search)) return false;
          return true;
        });

    const selectedStudents = allowedStudentsAll.filter((s) => selectedSet.has(String(s.id)));
    const movableSelected = selectedStudents.filter((s) => targetKelas && s.kelas !== targetKelas);
    const sameClassError = isClassTab && sourceKelas && targetKelas && sourceKelas === targetKelas;
    const targetExistingCount = targetKelas ? classCountMap.get(targetKelas) || 0 : 0;
    const canSubmitMove =
      !mm.busy &&
      Boolean(targetKelas) &&
      !sameClassError &&
      movableSelected.length > 0;

    html += `
      <div class="fixed inset-0 z-[100025] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <div class="bg-white rounded-2xl max-w-2xl w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
                <i data-lucide="arrow-right-left" class="w-4 h-4"></i>
              </div>
              <div>
                <h3 class="text-base font-extrabold text-slate-900">Pindahkan Murid ke Kelas</h3>
                <p class="text-[11px] text-slate-500">Riwayat nilai ujian, absensi, rapor, NISN, NIS, dan foto tetap aman terjaga.</p>
              </div>
            </div>
            <button type="button" id="btn-close-move-modal" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <!-- 2 Tab Switcher -->
          <div class="flex gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
            <button type="button" data-move-tab="class" class="flex-1 h-8 px-3 rounded-lg text-xs font-bold transition ${
              isClassTab ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
            }">Pindah Per Kelas</button>
            <button type="button" data-move-tab="name" class="flex-1 h-8 px-3 rounded-lg text-xs font-bold transition ${
              !isClassTab ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
            }">Pindah Berdasarkan Nama</button>
          </div>

          ${
            isClassTab
              ? `
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Asal</label>
                    <select id="sel-move-source-class" class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white">
                      ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${sourceKelas === c ? "selected" : ""}>${escapeHtml(c)} (${classCountMap.get(c) || 0} murid)</option>`).join("")}
                    </select>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Tujuan</label>
                    <select id="sel-move-target-class" class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white">
                      <option value="">-- Pilih Kelas Tujuan --</option>
                      ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${targetKelas === c ? "selected" : ""}>${escapeHtml(c)} (${classCountMap.get(c) || 0} murid)</option>`).join("")}
                    </select>
                  </div>
                </div>
                <div class="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900">
                  <strong>Tips:</strong> Untuk kenaikan kelas serentak, pindahkan dari tingkat tertinggi ke terendah (mis. 6 &rarr; lulus/arsip, lalu 5A &rarr; 6A, lalu 4A &rarr; 5A).
                </div>
              `
              : `
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Filter Kelas Asal</label>
                    <select id="sel-move-name-class" class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white">
                      <option value="ALL" ${mm.searchKelas === "ALL" ? "selected" : ""}>Semua Kelas</option>
                      ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${mm.searchKelas === c ? "selected" : ""}>${escapeHtml(c)} (${classCountMap.get(c) || 0})</option>`).join("")}
                    </select>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Cari Murid</label>
                    <input type="text" id="inp-move-name-search" value="${escapeHtml(mm.search || "")}" placeholder="Nama, NISN, NIS, TOKEN..."
                      class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs" />
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Tujuan</label>
                    <select id="sel-move-target-class" class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white">
                      <option value="">-- Pilih Kelas Tujuan --</option>
                      ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${targetKelas === c ? "selected" : ""}>${escapeHtml(c)} (${classCountMap.get(c) || 0} murid)</option>`).join("")}
                    </select>
                  </div>
                </div>
              `
          }

          ${
            sameClassError
              ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">Kelas Asal dan Kelas Tujuan tidak boleh sama (${escapeHtml(sourceKelas)}).</div>`
              : targetKelas && targetExistingCount > 0 && movableSelected.length > 0
              ? `<div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  <strong>Perhatian:</strong> ${escapeHtml(targetKelas)} saat ini memiliki <strong>${targetExistingCount} murid</strong>. Memindahkan <strong>${movableSelected.length} murid</strong> akan menggabungkannya menjadi <strong>${targetExistingCount + movableSelected.length} murid</strong>.
                </div>`
              : ""
          }

          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-bold text-slate-700">Daftar Murid (${tabListStudents.length} tampil, ${selectedStudents.length} dipilih)</span>
              <div class="flex gap-2">
                <button type="button" id="btn-move-select-all" class="text-indigo-600 hover:underline font-semibold">Pilih Semua</button>
                <button type="button" id="btn-move-clear-all" class="text-slate-500 hover:underline font-semibold">Kosongkan</button>
              </div>
            </div>
            <div class="max-h-52 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              ${
                tabListStudents.length === 0
                  ? `<div class="p-4 text-center text-xs text-slate-400">Tidak ada murid ditemukan.</div>`
                  : tabListStudents
                      .map((s) => {
                        const checked = selectedSet.has(String(s.id));
                        const nisnVal = extractStudentNisn(s);
                        const nisVal = extractStudentNis(s);
                        return `
                          <label class="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer text-xs">
                            <span class="flex items-center gap-2 min-w-0">
                              <input type="checkbox" data-move-check="${escapeHtml(s.id)}" ${checked ? "checked" : ""} class="rounded border-slate-300 text-indigo-600" />
                              <span class="font-semibold text-slate-800 truncate">${escapeHtml(s.nama_lengkap)}</span>
                            </span>
                            <span class="text-[11px] text-slate-500 font-mono whitespace-nowrap shrink-0">
                              ${escapeHtml(s.kelas)}${nisnVal ? ` • ${escapeHtml(nisnVal)}` : ""}${nisVal ? ` / ${escapeHtml(nisVal)}` : ""}
                            </span>
                          </label>
                        `;
                      })
                      .join("")
              }
            </div>
          </div>

          ${
            !isClassTab && selectedStudents.length > 0 && targetKelas
              ? `<div class="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
                  <strong>Ringkasan:</strong>
                  ${
                    selectedStudents.length <= 3
                      ? selectedStudents.map((s) => `${escapeHtml(s.nama_lengkap)}: ${escapeHtml(s.kelas)} &rarr; ${escapeHtml(targetKelas)}`).join("; ")
                      : `${selectedStudents.length} murid dipilih &rarr; ${escapeHtml(targetKelas)} (${movableSelected.length} akan berpindah)`
                  }
                </div>`
              : ""
          }

          <div class="flex flex-wrap gap-4 pt-1 text-xs text-slate-700">
            <label class="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" id="chk-move-keep-token" ${mm.keepToken !== false ? "checked" : ""} class="rounded border-slate-300 text-indigo-600" />
              <span>Pertahankan kode TOKEN saat ini</span>
            </label>
            <label class="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" id="chk-move-reset-device" ${mm.resetDeviceSession ? "checked" : ""} class="rounded border-slate-300 text-indigo-600" />
              <span>Reset ikatan perangkat &amp; sesi ujian aktif</span>
            </label>
          </div>

          <div class="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" id="btn-cancel-move-modal" class="h-9 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-move-students" ${canSubmitMove ? "" : "disabled"} class="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold">
              ${mm.busy ? "Memindahkan..." : `Pindahkan ${movableSelected.length} Murid`}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  // Modal: Hapus Data Murid (3 Tab + Safeguards, Khusus Admin)
  if (isAdmin && state.modals.bulkDeleteStudentsModal?.open) {
    const dm = state.modals.bulkDeleteStudentsModal;
    const activeTab = dm.tab === "all" && isAdmin ? "all" : dm.tab === "class" ? "class" : "name";
    const selectedSet = new Set((dm.selectedIds || []).map(String));
    const targetKelas = dm.targetKelas && allowedClasses.includes(dm.targetKelas) ? dm.targetKelas : allowedClasses[0] || "";
    const classStudents = allowedStudentsAll.filter((s) => s.kelas === targetKelas);

    const nameFiltered = allowedStudentsAll.filter((s) => {
      if (dm.searchKelas && dm.searchKelas !== "ALL" && s.kelas !== dm.searchKelas) return false;
      if (dm.search && !matchesStudentQuery(s, dm.search)) return false;
      return true;
    });
    const selectedStudents = allowedStudentsAll.filter((s) => selectedSet.has(String(s.id)));

    const canDeleteName = !dm.busy && selectedStudents.length > 0 && Boolean(dm.ackNameDelete);
    const canDeleteClass = !dm.busy && classStudents.length > 0 && String(dm.confirmKelasText || "").trim() === String(targetKelas || "").trim();
    const canDeleteAll = !dm.busy && isAdmin && (state.data.students || []).length > 0 && String(dm.confirmAllText || "").trim() === "HAPUS SEMUA";
    const canSubmitDelete = activeTab === "name" ? canDeleteName : activeTab === "class" ? canDeleteClass : canDeleteAll;
    const deleteBtnLabel =
      dm.busy
        ? "Menghapus..."
        : activeTab === "name"
          ? `Hapus ${selectedStudents.length} Murid`
          : activeTab === "class"
            ? `Hapus ${classStudents.length} Murid`
            : "Hapus Seluruh Data Murid";

    html += `
      <div class="fixed inset-0 z-[100025] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <div class="bg-white rounded-2xl max-w-2xl w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </div>
              <div>
                <h3 class="text-base font-extrabold text-rose-700">Hapus Data Murid</h3>
                <p class="text-[11px] text-slate-500">Penghapusan bersifat permanen di database SAPA.</p>
              </div>
            </div>
            <button type="button" id="btn-close-bulk-delete-modal" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <div class="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] text-indigo-900">
            <strong>Saran:</strong> Jika hanya ingin menaikkan kelas pada pergantian tahun pelajaran, gunakan fitur <strong>Pindahkan Murid</strong> agar riwayat nilai dan absensi tetap terjaga.
          </div>

          <!-- Tab Switcher -->
          <div class="flex gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
            <button type="button" data-bulk-del-tab="name" class="flex-1 h-8 px-2.5 rounded-lg text-xs font-bold transition ${
              activeTab === "name" ? "bg-white text-rose-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
            }">Hapus Berdasarkan Nama</button>
            <button type="button" data-bulk-del-tab="class" class="flex-1 h-8 px-2.5 rounded-lg text-xs font-bold transition ${
              activeTab === "class" ? "bg-white text-rose-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
            }">Hapus Per Kelas</button>
            ${
              isAdmin
                ? `<button type="button" data-bulk-del-tab="all" class="flex-1 h-8 px-2.5 rounded-lg text-xs font-bold transition ${
                    activeTab === "all" ? "bg-white text-rose-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                  }">Hapus Semua (Admin)</button>`
                : ""
            }
          </div>

          ${
            activeTab === "name"
              ? `
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select id="sel-del-name-class" class="h-9 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white">
                    <option value="ALL" ${dm.searchKelas === "ALL" ? "selected" : ""}>Semua Kelas</option>
                    ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${dm.searchKelas === c ? "selected" : ""}>${escapeHtml(c)} (${classCountMap.get(c) || 0})</option>`).join("")}
                  </select>
                  <input type="text" id="inp-del-name-search" value="${escapeHtml(dm.search || "")}" placeholder="Cari nama, NISN, NIS, TOKEN..."
                    class="h-9 px-3 rounded-xl border border-slate-300 text-xs" />
                </div>
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-bold text-slate-700">Pilih Murid (${selectedStudents.length} dipilih)</span>
                    <div class="flex gap-2">
                      <button type="button" id="btn-del-select-all" class="text-rose-600 hover:underline font-semibold">Pilih Semua</button>
                      <button type="button" id="btn-del-clear-all" class="text-slate-500 hover:underline font-semibold">Kosongkan</button>
                    </div>
                  </div>
                  <div class="max-h-48 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                    ${
                      nameFiltered.length === 0
                        ? `<div class="p-4 text-center text-xs text-slate-400">Tidak ada murid ditemukan.</div>`
                        : nameFiltered
                            .map((s) => {
                              const checked = selectedSet.has(String(s.id));
                              return `
                                <label class="flex items-center justify-between gap-2 px-3 py-2 hover:bg-rose-50/40 cursor-pointer text-xs">
                                  <span class="flex items-center gap-2 min-w-0">
                                    <input type="checkbox" data-del-check="${escapeHtml(s.id)}" ${checked ? "checked" : ""} class="rounded border-slate-300 text-rose-600" />
                                    <span class="font-semibold text-slate-800 truncate">${escapeHtml(s.nama_lengkap)}</span>
                                  </span>
                                  <span class="text-[11px] text-slate-500 font-mono whitespace-nowrap">${escapeHtml(s.kelas)} • ${escapeHtml(s.token || "-")}</span>
                                </label>
                              `;
                            })
                            .join("")
                    }
                  </div>
                </div>
                ${
                  selectedStudents.length > 0
                    ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                        <strong>Akan dihapus (${selectedStudents.length} murid):</strong> ${escapeHtml(selectedStudents.slice(0, 5).map((s) => s.nama_lengkap).join(", "))}${selectedStudents.length > 5 ? `, dan ${selectedStudents.length - 5} lainnya` : ""}.
                      </div>`
                    : ""
                }
                <label class="inline-flex items-center gap-2 text-xs font-semibold text-rose-800 cursor-pointer">
                  <input type="checkbox" id="chk-del-name-ack" ${dm.ackNameDelete ? "checked" : ""} class="rounded border-rose-300 text-rose-600" />
                  <span>Saya paham data yang dipilih akan dihapus permanen</span>
                </label>
              `
              : activeTab === "class"
              ? `
                <div class="space-y-3">
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas</label>
                    <select id="sel-del-target-class" class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white">
                      ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${targetKelas === c ? "selected" : ""}>${escapeHtml(c)} (${classCountMap.get(c) || 0} murid)</option>`).join("")}
                    </select>
                  </div>
                  <div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
                    <div><strong>Peringatan Dampak:</strong> Seluruh <strong>${classStudents.length} murid</strong> pada <strong>${escapeHtml(targetKelas)}</strong> akan dihapus permanen dari daftar murid &amp; kartu TOKEN.</div>
                    <div>Ketik persis nama kelas <code>${escapeHtml(targetKelas)}</code> di bawah ini untuk mengaktifkan tombol hapus.</div>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Konfirmasi Nama Kelas</label>
                    <input type="text" id="inp-del-confirm-class" value="${escapeHtml(dm.confirmKelasText || "")}" placeholder="Ketik: ${escapeHtml(targetKelas)}"
                      class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs font-mono" />
                  </div>
                </div>
              `
              : `
                <div class="space-y-3">
                  <div class="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-900 space-y-1">
                    <div class="font-extrabold">PERINGATAN KERAS — HAPUS SEMUA DATA MURID (${(state.data.students || []).length} MURID)</div>
                    <div>Tindakan ini akan menghapus <strong>seluruh data murid di semua kelas</strong>. Pastikan Anda sudah mengunduh Backup JSON terlebih dahulu.</div>
                    <div>Ketik persis <code>HAPUS SEMUA</code> untuk mengaktifkan tombol hapus.</div>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Ketik Konfirmasi</label>
                    <input type="text" id="inp-del-confirm-all" value="${escapeHtml(dm.confirmAllText || "")}" placeholder="Ketik: HAPUS SEMUA"
                      class="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs font-mono font-bold uppercase" />
                  </div>
                </div>
              `
          }

          ${
            dm.lastReport
              ? `<div class="p-2.5 rounded-xl border text-xs ${dm.lastReport.failed > 0 ? "bg-amber-50 border-amber-200 text-amber-900" : "bg-emerald-50 border-emerald-200 text-emerald-800"}">
                  <div><strong>Hasil Penghapusan:</strong> Berhasil: <strong>${dm.lastReport.succeeded}</strong>, Gagal: <strong>${dm.lastReport.failed}</strong></div>
                  ${dm.lastReport.message ? `<div class="text-[11px] mt-0.5">${escapeHtml(dm.lastReport.message)}</div>` : ""}
                </div>`
              : ""
          }

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <button type="button" id="btn-del-download-backup" class="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="download" class="w-3.5 h-3.5"></i>
              <span>Unduh Backup JSON Dulu</span>
            </button>
            <div class="flex items-center gap-2">
              <button type="button" id="btn-cancel-bulk-delete-modal" class="h-9 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
              <button type="button" id="btn-confirm-bulk-delete" ${canSubmitDelete ? "" : "disabled"} class="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold">
                ${escapeHtml(deleteBtnLabel)}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
  return html;
}

export function bindStudentsEvents() {
  document.getElementById("filter-student-class")?.addEventListener("change", (e) => {
    state.filters.studentClass = e.target.value;
    triggerRender();
  });

  document.getElementById("filter-student-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.filters.studentSearch = e.target.value;
    triggerRender();
    const inp = document.getElementById("filter-student-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.getElementById("btn-open-add-student")?.addEventListener("click", () => {
    const allowedClasses = getAllowedClasses();
    state.modals.studentModal = {
      open: true,
      editId: null,
      nama: "",
      jk: "L",
      kelas: allowedClasses[0] || "",
      nisn: "",
      nis: "",
      token: generateRandomToken(),
      fotoUrl: ""
    };
    triggerRender();
  });

  document.querySelectorAll("[data-edit-student]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-edit-student")));
      if (stu) {
        state.modals.studentModal = {
          open: true,
          editId: stu.id,
          nama: stu.nama_lengkap || "",
          jk: stu.jenis_kelamin || "L",
          kelas: stu.kelas || "",
          nisn: extractStudentNisn(stu),
          nis: extractStudentNis(stu),
          token: stu.token || stu.access_code || generateRandomToken(),
          fotoUrl: stu.foto_url || ""
        };
        triggerRender();
      }
    });
  });

  document.querySelectorAll("[data-toggle-block-student]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-toggle-block-student")));
      if (!stu || !supabaseClient) return;
      const nextBlocked = !stu.is_blocked;
      const { error } = await supabaseClient.from("students").update({ is_blocked: nextBlocked }).eq("id", stu.id);
      if (error) {
        showToast("Gagal mengubah status blokir: " + error.message, "error");
        return;
      }
      await fetchAllData(false);
      showToast(nextBlocked ? `${stu.nama_lengkap} diblokir.` : `Blokir ${stu.nama_lengkap} dibuka.`, "success");
    });
  });

  document.querySelectorAll("[data-delete-student]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-delete-student")));
      if (stu) {
        state.modals.deleteStudentModal = { open: true, studentObj: stu };
        triggerRender();
      }
    });
  });

  document.getElementById("btn-gen-student-token")?.addEventListener("click", () => {
    const inp = document.getElementById("input-student-token");
    if (inp) inp.value = generateRandomToken();
  });

  document.getElementById("input-student-photo")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadImageToStorage(file, "students", 600);
      state.modals.studentModal.fotoUrl = url;
      triggerRender();
    } catch (err) {
      showToast(err.message || "Gagal mengunggah foto murid.", "error");
    }
  });

  document.getElementById("input-student-nisn")?.addEventListener("input", (e) => {
    const val = cleanIdentityCode(e.target.value);
    const hint = document.getElementById("hint-student-nisn");
    if (!hint) return;
    if (val && !/^\d{10}$/.test(val)) {
      hint.className = "text-[10px] mt-1 text-amber-600";
      hint.textContent = "Catatan: NISN umumnya 10 digit angka (tetap dapat disimpan).";
    } else {
      hint.className = "text-[10px] mt-1 text-slate-400";
      hint.textContent = "Boleh dikosongkan; angka nol di depan tetap terjaga.";
    }
  });

  document.getElementById("btn-cancel-student")?.addEventListener("click", () => {
    state.modals.studentModal.open = false;
    triggerRender();
  });

  document.getElementById("form-save-student")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) return;
    const cleanNisn = cleanIdentityCode(document.getElementById("input-student-nisn")?.value);
    const cleanNis = cleanIdentityCode(document.getElementById("input-student-nis")?.value);
    const payload = {
      nama_lengkap: document.getElementById("input-student-nama")?.value.trim(),
      jenis_kelamin: document.getElementById("input-student-jk")?.value || "L",
      kelas: document.getElementById("input-student-kelas")?.value,
      nisn: cleanNisn,
      nis: cleanNis,
      token: document.getElementById("input-student-token")?.value.trim().toUpperCase(),
      foto_url: state.modals.studentModal.fotoUrl || null
    };
    const editId = state.modals.studentModal.editId;
    let savedRowId = editId;
    let usedIdentityFallback = false;
    let { data: savedRows, error } = editId
      ? await supabaseClient.from("students").update(payload).eq("id", editId).select("id")
      : await supabaseClient.from("students").insert([payload]).select("id");

    // Fallback jika kolom foto_url / nisn / nis belum ada di tabel students Supabase
    if (error && /(foto_url|nisn|nis)/i.test(String(error.message || ""))) {
      if (/foto_url/i.test(String(error.message || ""))) delete payload.foto_url;
      if (/nisn/i.test(String(error.message || ""))) {
        delete payload.nisn;
        usedIdentityFallback = true;
      }
      if (/nis\b/i.test(String(error.message || ""))) {
        delete payload.nis;
        usedIdentityFallback = true;
      }
      const retry = editId
        ? await supabaseClient.from("students").update(payload).eq("id", editId).select("id")
        : await supabaseClient.from("students").insert([payload]).select("id");
      savedRows = retry.data;
      error = retry.error;
    }

    if (error) {
      showToast("Gagal menyimpan murid: " + error.message, "error");
      return;
    }
    if (!savedRowId && Array.isArray(savedRows) && savedRows[0]?.id) {
      savedRowId = savedRows[0].id;
    }
    if (savedRowId) {
      if (usedIdentityFallback) {
        setLocalStudentIdentityFallback(savedRowId, { nisn: cleanNisn, nis: cleanNis });
      } else {
        setLocalStudentIdentityFallback(savedRowId, { nisn: "", nis: "" });
      }
    }
    state.modals.studentModal.open = false;
    await fetchAllData(false);
    showToast("Data murid berhasil disimpan.", "success");
  });

  document.getElementById("btn-cancel-delete-student")?.addEventListener("click", () => {
    state.modals.deleteStudentModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-delete-student")?.addEventListener("click", async () => {
    const obj = state.modals.deleteStudentModal.studentObj;
    const supabaseClient = getSupabaseClient();
    if (!obj || !supabaseClient) return;
    const { error } = await supabaseClient.from("students").delete().eq("id", obj.id);
    if (error) {
      showToast("Gagal menghapus murid: " + error.message, "error");
      return;
    }
    cleanupDeletedStudentLocalCaches([obj.id]);
    state.modals.deleteStudentModal.open = false;
    await fetchAllData(false);
    showToast("Data murid berhasil dihapus.", "success");
  });

  document.getElementById("btn-open-bulk-student")?.addEventListener("click", () => {
    const allowedClasses = getAllowedClasses();
    state.modals.bulkStudentModal = { open: true, kelas: allowedClasses[0] || "", rawText: "" };
    triggerRender();
  });

  document.getElementById("btn-cancel-bulk")?.addEventListener("click", () => {
    state.modals.bulkStudentModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-download-student-template")?.addEventListener("click", () => {
    if (!window.XLSX) return;
    const textCell = (val) => ({ t: "s", v: String(val || ""), z: "@" });
    const aoa = [
      ["Nama Lengkap", "L/P", "NISN", "NIS"],
      ["Ahmad Fauzi", "L", textCell("0148501684"), textCell("2336")],
      ["Siti Aisyah", "P", textCell(""), textCell("")]
    ];
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 28 }, { wch: 8 }, { wch: 16 }, { wch: 12 }];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, "Template_Murid");
    window.XLSX.writeFile(wb, "Template_Import_Murid_SAPA.xlsx");
  });

  document.getElementById("input-bulk-excel-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !window.XLSX) return;
    const buf = await file.arrayBuffer();
    const wb = window.XLSX.read(buf, { type: "array", cellText: true, cellNF: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
    let nameIdx = 0;
    let jkIdx = 1;
    let nisnIdx = 2;
    let nisIdx = 3;
    const lines = [];
    rows.forEach((r, idx) => {
      if (!Array.isArray(r) || r.length === 0) return;
      const cells = r.map((c) => String(c ?? "").trim());
      if (idx === 0 && cells.some((c) => /nama/i.test(c))) {
        const foundName = cells.findIndex((c) => /nama/i.test(c));
        const foundJk = cells.findIndex((c) => /^(l\/p|jk|jenis\s*kelamin)$/i.test(c));
        const foundNisn = cells.findIndex((c) => /\bnisn\b/i.test(c));
        const foundNis = cells.findIndex((c) => /\bnis\b/i.test(c) && !/\bnisn\b/i.test(c));
        if (foundName >= 0) nameIdx = foundName;
        if (foundJk >= 0) jkIdx = foundJk;
        if (foundNisn >= 0) nisnIdx = foundNisn;
        if (foundNis >= 0) nisIdx = foundNis;
        return;
      }
      const nama = cells[nameIdx] || "";
      if (!nama) return;
      const jk = (cells[jkIdx] || "L").toUpperCase().startsWith("P") ? "P" : "L";
      const nisn = cleanIdentityCode(cells[nisnIdx] || "");
      const nis = cleanIdentityCode(cells[nisIdx] || "");
      if (nisn || nis) {
        lines.push(`${nama}; ${jk}; ${nisn}; ${nis}`);
      } else {
        lines.push(`${nama}; ${jk}`);
      }
    });
    const ta = document.getElementById("input-bulk-raw");
    if (ta) ta.value = lines.join("\n");
  });

  document.getElementById("form-bulk-student")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) return;
    const kelas = document.getElementById("input-bulk-kelas")?.value;
    const raw = document.getElementById("input-bulk-raw")?.value || "";
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const inserts = lines
      .map((line) => {
        const parts = line.split(/[;,\t]/);
        const nama = String(parts[0] || "").trim();
        if (!nama) return null;
        const jkRaw = String(parts[1] || "L").trim().toUpperCase();
        const jk = jkRaw.startsWith("P") ? "P" : "L";
        const nisn = cleanIdentityCode(parts[2] || "");
        const nis = cleanIdentityCode(parts[3] || "");
        return {
          nama_lengkap: nama,
          jenis_kelamin: jk,
          kelas,
          nisn,
          nis,
          token: generateRandomToken()
        };
      })
      .filter(Boolean);
    if (inserts.length > 0) {
      let { data: insertedRows, error } = await supabaseClient.from("students").insert(inserts).select("id");
      let usedIdentityFallback = false;
      if (error && /(nisn|nis)/i.test(String(error.message || ""))) {
        usedIdentityFallback = true;
        const fallbackInserts = inserts.map(({ nisn, nis, ...rest }) => rest);
        const retry = await supabaseClient.from("students").insert(fallbackInserts).select("id");
        insertedRows = retry.data;
        error = retry.error;
      }
      if (error) {
        showToast("Gagal import murid: " + error.message, "error");
        return;
      }
      if (usedIdentityFallback && Array.isArray(insertedRows)) {
        insertedRows.forEach((row, idx) => {
          const src = inserts[idx];
          if (row?.id && src && (src.nisn || src.nis)) {
            setLocalStudentIdentityFallback(row.id, { nisn: src.nisn, nis: src.nis });
          }
        });
      }
      state.modals.bulkStudentModal.open = false;
      await fetchAllData(false);
      showToast(`${inserts.length} murid berhasil diimpor.`, "success");
    }
  });

  document.getElementById("btn-open-print-cards")?.addEventListener("click", () => {
    state.previewModal = { ...state.previewModal, open: true, type: "cards", params: { kelas: state.filters.studentClass || "ALL" } };
    triggerRender();
  });

  document.getElementById("btn-open-print-student-list")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "student_list",
      paperSize: "a4",
      orientation: "portrait",
      params: { kelas: state.filters.studentClass || "ALL" }
    };
    triggerRender();
  });

  document.querySelectorAll("[data-toggle-active-student]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-toggle-active-student")));
      if (!stu) return;
      const next = !isStudentActive(stu);
      const supabaseClient = getSupabaseClient();
      if (supabaseClient) {
        try {
          await supabaseClient.from("students").update({ is_active: next }).eq("id", stu.id);
        } catch (_) {}
      }
      setLocalEntityActive("sapa_inactive_students_v1", stu.id, next);
      stu.is_active = next;
      triggerRender();
      showToast(`Akun murid ${stu.nama_lengkap} ${next ? "diaktifkan" : "dinonaktifkan"}.`, "success");
    });
  });

  document.querySelectorAll("[data-reset-token-student]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-reset-token-student")));
      if (stu) {
        state.modals.resetTokenModal = { open: true, scope: "single", studentObj: stu, kelas: stu.kelas };
        triggerRender();
      }
    });
  });

  document.getElementById("btn-reset-token-class")?.addEventListener("click", () => {
    const allowedClasses = getAllowedClasses();
    const curFilter = state.filters.studentClass;
    const targetKelas = curFilter && curFilter !== "ALL" ? curFilter : allowedClasses[0] || "";
    state.modals.resetTokenModal = { open: true, scope: "class", studentObj: null, kelas: targetKelas };
    triggerRender();
  });

  document.getElementById("btn-reset-token-all")?.addEventListener("click", () => {
    state.modals.resetTokenModal = { open: true, scope: "all", studentObj: null, kelas: "ALL" };
    triggerRender();
  });

  document.getElementById("sel-reset-token-class")?.addEventListener("change", (e) => {
    if (state.modals.resetTokenModal) {
      state.modals.resetTokenModal.kelas = e.target.value;
      triggerRender();
    }
  });

  document.getElementById("btn-cancel-reset-token")?.addEventListener("click", () => {
    state.modals.resetTokenModal = { open: false, scope: "single", studentObj: null, kelas: "" };
    triggerRender();
  });

  document.getElementById("btn-confirm-reset-token")?.addEventListener("click", async () => {
    const rm = state.modals.resetTokenModal;
    const supabaseClient = getSupabaseClient();
    if (!rm?.open || !supabaseClient) return;

    const allowedClasses = getAllowedClasses();
    const targetStudents =
      rm.scope === "all"
        ? state.data.students.filter((s) => allowedClasses.includes(s.kelas))
        : rm.scope === "class"
        ? state.data.students.filter((s) => s.kelas === rm.kelas)
        : rm.studentObj
        ? [rm.studentObj]
        : [];

    if (targetStudents.length === 0) return;

    const usedTokens = new Set(
      state.data.students
        .map((s) => String(s.token || s.access_code || "").trim().toUpperCase())
        .filter(Boolean)
    );

    try {
      await Promise.all(
        targetStudents.map((s) => {
          const newTok = generateUniqueStudentToken(usedTokens);
          return supabaseClient.from("students").update({ token: newTok }).eq("id", s.id);
        })
      );
      state.modals.resetTokenModal = { open: false, scope: "single", studentObj: null, kelas: "" };
      await fetchAllData(false);
      showToast(`${targetStudents.length} kode TOKEN berhasil diperbarui.`, "success");
    } catch (err) {
      showToast("Gagal mereset token: " + (err.message || "Kesalahan jaringan"), "error");
    }
  });

  // Toolbar dropdown menus (Pindahkan Murid, Hapus Data Murid, Cetak)
  ensureStudentUiModals();
  const menus = state.modals.studentToolbarMenus;
  document.getElementById("btn-stu-move-menu")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!assertAdminStudentManagement()) return;
    menus.move = !menus.move;
    menus.del = false;
    menus.print = false;
    triggerRender();
  });
  document.getElementById("btn-stu-delete-menu")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!assertAdminStudentManagement()) return;
    menus.del = !menus.del;
    menus.move = false;
    menus.print = false;
    triggerRender();
  });
  document.getElementById("btn-stu-print-menu")?.addEventListener("click", (e) => {
    e.stopPropagation();
    menus.print = !menus.print;
    menus.move = false;
    menus.del = false;
    triggerRender();
  });

  // Open Move Modal from dropdown (Khusus Admin)
  document.querySelectorAll("[data-open-move-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!assertAdminStudentManagement()) return;
      const tab = btn.getAttribute("data-open-move-tab") === "name" ? "name" : "class";
      const allowedClasses = getAllowedClasses();
      const curCls = state.filters.studentClass && state.filters.studentClass !== "ALL" ? state.filters.studentClass : allowedClasses[0] || "";
      const initialIds =
        tab === "class"
          ? (state.data.students || []).filter((s) => s.kelas === curCls).map((s) => String(s.id))
          : [];
      menus.move = false;
      state.modals.moveStudentsModal = {
        open: true,
        tab,
        sourceKelas: curCls,
        targetKelas: allowedClasses.find((c) => c !== curCls) || "",
        selectedIds: initialIds,
        search: "",
        searchKelas: "ALL",
        keepToken: true,
        resetDeviceSession: false,
        busy: false
      };
      triggerRender();
    });
  });

  // Open Bulk Delete Modal from dropdown (Khusus Admin)
  document.querySelectorAll("[data-open-bulk-del-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!assertAdminStudentManagement()) return;
      const reqTab = btn.getAttribute("data-open-bulk-del-tab");
      const isAdmin = isStudentAdminAuthorized(state.session?.profile);
      const tab = reqTab === "all" && isAdmin ? "all" : reqTab === "class" ? "class" : "name";
      const allowedClasses = getAllowedClasses();
      const curCls = state.filters.studentClass && state.filters.studentClass !== "ALL" ? state.filters.studentClass : allowedClasses[0] || "";
      menus.del = false;
      state.modals.bulkDeleteStudentsModal = {
        open: true,
        tab,
        search: "",
        searchKelas: "ALL",
        selectedIds: [],
        ackNameDelete: false,
        targetKelas: curCls,
        confirmKelasText: "",
        confirmAllText: "",
        busy: false,
        lastReport: null
      };
      triggerRender();
    });
  });

  // Move Students Modal bindings
  const closeMoveModal = () => {
    state.modals.moveStudentsModal.open = false;
    triggerRender();
  };
  document.getElementById("btn-close-move-modal")?.addEventListener("click", closeMoveModal);
  document.getElementById("btn-cancel-move-modal")?.addEventListener("click", closeMoveModal);

  document.querySelectorAll("[data-move-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!assertAdminStudentManagement()) return;
      const mm = state.modals.moveStudentsModal;
      const nextTab = btn.getAttribute("data-move-tab") === "name" ? "name" : "class";
      mm.tab = nextTab;
      if (nextTab === "class") {
        const allowedClasses = getAllowedClasses();
        const src = mm.sourceKelas && allowedClasses.includes(mm.sourceKelas) ? mm.sourceKelas : allowedClasses[0] || "";
        mm.sourceKelas = src;
        mm.selectedIds = (state.data.students || []).filter((s) => s.kelas === src).map((s) => String(s.id));
      } else {
        mm.selectedIds = [];
      }
      triggerRender();
    });
  });

  document.getElementById("sel-move-source-class")?.addEventListener("change", (e) => {
    const mm = state.modals.moveStudentsModal;
    mm.sourceKelas = e.target.value;
    mm.selectedIds = (state.data.students || []).filter((s) => s.kelas === mm.sourceKelas).map((s) => String(s.id));
    triggerRender();
  });

  document.getElementById("sel-move-target-class")?.addEventListener("change", (e) => {
    state.modals.moveStudentsModal.targetKelas = e.target.value;
    triggerRender();
  });

  document.getElementById("sel-move-name-class")?.addEventListener("change", (e) => {
    state.modals.moveStudentsModal.searchKelas = e.target.value;
    triggerRender();
  });

  document.getElementById("inp-move-name-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.modals.moveStudentsModal.search = e.target.value;
    triggerRender();
    const inp = document.getElementById("inp-move-name-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll("[data-move-check]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const sid = String(chk.getAttribute("data-move-check"));
      const set = new Set((state.modals.moveStudentsModal.selectedIds || []).map(String));
      if (chk.checked) set.add(sid);
      else set.delete(sid);
      state.modals.moveStudentsModal.selectedIds = Array.from(set);
      triggerRender();
    });
  });

  document.getElementById("btn-move-select-all")?.addEventListener("click", () => {
    const mm = state.modals.moveStudentsModal;
    const allowedClasses = getAllowedClasses();
    const visible = Array.from(document.querySelectorAll("[data-move-check]")).map((el) => el.getAttribute("data-move-check")).filter(Boolean);
    const set = new Set((mm.selectedIds || []).map(String));
    visible.forEach((id) => set.add(String(id)));
    if (visible.length === 0 && mm.tab === "class") {
      (state.data.students || []).filter((s) => allowedClasses.includes(s.kelas) && s.kelas === mm.sourceKelas).forEach((s) => set.add(String(s.id)));
    }
    mm.selectedIds = Array.from(set);
    triggerRender();
  });

  document.getElementById("btn-move-clear-all")?.addEventListener("click", () => {
    state.modals.moveStudentsModal.selectedIds = [];
    triggerRender();
  });

  document.getElementById("chk-move-keep-token")?.addEventListener("change", (e) => {
    state.modals.moveStudentsModal.keepToken = Boolean(e.target.checked);
  });

  document.getElementById("chk-move-reset-device")?.addEventListener("change", (e) => {
    state.modals.moveStudentsModal.resetDeviceSession = Boolean(e.target.checked);
  });

  document.getElementById("btn-confirm-move-students")?.addEventListener("click", async () => {
    if (!assertAdminStudentManagement()) return;
    const mm = state.modals.moveStudentsModal;
    const supabaseClient = getSupabaseClient();
    if (!mm?.open || !supabaseClient || mm.busy) return;

    const allowedClasses = getAllowedClasses();
    const targetKelas = String(mm.targetKelas || "").trim();
    if (!targetKelas || !allowedClasses.includes(targetKelas)) {
      showToast("Akses ditolak atau kelas tujuan tidak valid.", "error");
      return;
    }

    const selectedSet = new Set((mm.selectedIds || []).map(String));
    const candidates = (state.data.students || []).filter((s) => selectedSet.has(String(s.id)));
    const unauthorized = candidates.some((s) => !allowedClasses.includes(s.kelas));
    if (unauthorized) {
      showToast("Akses ditolak: Anda hanya berwenang memindahkan murid di kelas yang Anda ampu.", "error");
      return;
    }

    const toMove = candidates.filter((s) => s.kelas !== targetKelas);
    if (toMove.length === 0) {
      showToast("Tidak ada murid yang perlu dipindahkan (kelas asal dan tujuan sama).", "warning");
      return;
    }

    const targetClassObj = (state.data.classes || []).find((c) => String(c.nama_kelas || "").trim() === targetKelas);
    const usedTokens = new Set(
      (state.data.students || [])
        .map((s) => String(s.token || s.access_code || "").trim().toUpperCase())
        .filter(Boolean)
    );

    mm.busy = true;
    triggerRender();

    let movedCount = 0;
    let failedCount = 0;
    let lastErrMsg = "";

    try {
      const CHUNK_SIZE = 25;
      for (let i = 0; i < toMove.length; i += CHUNK_SIZE) {
        const chunk = toMove.slice(i, i + CHUNK_SIZE);
        const results = await Promise.all(
          chunk.map(async (stu) => {
            const patch = { kelas: targetKelas };
            if ("kelas_id" in stu && targetClassObj?.id) {
              patch.kelas_id = targetClassObj.id;
            }
            if (mm.keepToken === false) {
              patch.token = generateUniqueStudentToken(usedTokens);
            }
            if (mm.resetDeviceSession) {
              patch.active_device_info = null;
              patch.active_session_id = null;
            }
            const { error } = await supabaseClient.from("students").update(patch).eq("id", stu.id);
            return { stu, patch, error };
          })
        );
        results.forEach(({ stu, patch, error }) => {
          if (error) {
            failedCount += 1;
            lastErrMsg = error.message || "Gagal memperbarui data di server.";
          } else {
            movedCount += 1;
            Object.assign(stu, patch);
          }
        });
      }

      mm.open = false;
      await fetchAllData(false);
      if (failedCount === 0) {
        showToast(`Berhasil memindahkan ${movedCount} murid ke ${targetKelas}.`, "success");
      } else {
        showToast(`Pindah kelas selesai: ${movedCount} berhasil, ${failedCount} gagal (${lastErrMsg}).`, "warning");
      }
    } catch (err) {
      showToast("Gagal memindahkan murid: " + (err?.message || "Kesalahan jaringan"), "error");
    } finally {
      mm.busy = false;
      triggerRender();
    }
  });

  // Bulk Delete Students Modal bindings
  const closeBulkDeleteModal = () => {
    state.modals.bulkDeleteStudentsModal.open = false;
    triggerRender();
  };
  document.getElementById("btn-close-bulk-delete-modal")?.addEventListener("click", closeBulkDeleteModal);
  document.getElementById("btn-cancel-bulk-delete-modal")?.addEventListener("click", closeBulkDeleteModal);

  document.querySelectorAll("[data-bulk-del-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!assertAdminStudentManagement()) return;
      const dm = state.modals.bulkDeleteStudentsModal;
      const reqTab = btn.getAttribute("data-bulk-del-tab");
      const isAdmin = isStudentAdminAuthorized(state.session?.profile);
      dm.tab = reqTab === "all" && isAdmin ? "all" : reqTab === "class" ? "class" : "name";
      dm.lastReport = null;
      triggerRender();
    });
  });

  document.getElementById("sel-del-name-class")?.addEventListener("change", (e) => {
    state.modals.bulkDeleteStudentsModal.searchKelas = e.target.value;
    triggerRender();
  });

  document.getElementById("inp-del-name-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.modals.bulkDeleteStudentsModal.search = e.target.value;
    triggerRender();
    const inp = document.getElementById("inp-del-name-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll("[data-del-check]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const sid = String(chk.getAttribute("data-del-check"));
      const set = new Set((state.modals.bulkDeleteStudentsModal.selectedIds || []).map(String));
      if (chk.checked) set.add(sid);
      else set.delete(sid);
      state.modals.bulkDeleteStudentsModal.selectedIds = Array.from(set);
      triggerRender();
    });
  });

  document.getElementById("btn-del-select-all")?.addEventListener("click", () => {
    const dm = state.modals.bulkDeleteStudentsModal;
    const set = new Set((dm.selectedIds || []).map(String));
    document.querySelectorAll("[data-del-check]").forEach((el) => {
      const sid = el.getAttribute("data-del-check");
      if (sid) set.add(String(sid));
    });
    dm.selectedIds = Array.from(set);
    triggerRender();
  });

  document.getElementById("btn-del-clear-all")?.addEventListener("click", () => {
    state.modals.bulkDeleteStudentsModal.selectedIds = [];
    triggerRender();
  });

  document.getElementById("chk-del-name-ack")?.addEventListener("change", (e) => {
    state.modals.bulkDeleteStudentsModal.ackNameDelete = Boolean(e.target.checked);
    triggerRender();
  });

  document.getElementById("sel-del-target-class")?.addEventListener("change", (e) => {
    state.modals.bulkDeleteStudentsModal.targetKelas = e.target.value;
    state.modals.bulkDeleteStudentsModal.confirmKelasText = "";
    triggerRender();
  });

  document.getElementById("inp-del-confirm-class")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.modals.bulkDeleteStudentsModal.confirmKelasText = e.target.value;
    triggerRender();
    const inp = document.getElementById("inp-del-confirm-class");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.getElementById("inp-del-confirm-all")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.modals.bulkDeleteStudentsModal.confirmAllText = e.target.value;
    triggerRender();
    const inp = document.getElementById("inp-del-confirm-all");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.getElementById("btn-del-download-backup")?.addEventListener("click", async () => {
    if (!assertAdminStudentManagement()) return;
    try {
      const ts = formatBackupTimestampForFilename(new Date());
      if (isAdminUser(state.session?.profile)) {
        const payload = await buildBackupPayload(
          ["school", "classes", "subjects", "teachers", "students", "attendance", "assessments", "results"],
          "full"
        );
        downloadJsonFile(`SAPA_Backup_Sebelum_Hapus_${ts}.json`, payload);
        showToast("Backup JSON lengkap berhasil diunduh.", "success");
      } else {
        const allowedClasses = getAllowedClasses();
        const scopedStudents = (state.data.students || []).filter((s) => allowedClasses.includes(s.kelas));
        downloadJsonFile(`SAPA_Backup_Murid_${ts}.json`, {
          app: "SAPA",
          scope: "students_allowed",
          exported_at: new Date().toISOString(),
          students: scopedStudents
        });
        showToast("Backup data murid kelas Anda berhasil diunduh.", "success");
      }
    } catch (err) {
      showToast("Gagal membuat backup JSON: " + (err?.message || "Kesalahan sistem"), "error");
    }
  });

  document.getElementById("btn-confirm-bulk-delete")?.addEventListener("click", async () => {
    if (!assertAdminStudentManagement()) return;
    const dm = state.modals.bulkDeleteStudentsModal;
    const supabaseClient = getSupabaseClient();
    if (!dm?.open || !supabaseClient || dm.busy) return;

    const isAdmin = isStudentAdminAuthorized(state.session?.profile);
    const allowedClasses = getAllowedClasses();
    const activeTab = dm.tab === "all" && isAdmin ? "all" : dm.tab === "class" ? "class" : "name";

    let targetStudents = [];
    if (activeTab === "name") {
      if (!dm.ackNameDelete) return;
      const selSet = new Set((dm.selectedIds || []).map(String));
      targetStudents = (state.data.students || []).filter((s) => selSet.has(String(s.id)) && allowedClasses.includes(s.kelas));
    } else if (activeTab === "class") {
      const cls = dm.targetKelas && allowedClasses.includes(dm.targetKelas) ? dm.targetKelas : allowedClasses[0] || "";
      if (String(dm.confirmKelasText || "").trim() !== String(cls).trim()) return;
      targetStudents = (state.data.students || []).filter((s) => s.kelas === cls);
    } else if (activeTab === "all") {
      if (!isAdmin || String(dm.confirmAllText || "").trim() !== "HAPUS SEMUA") return;
      targetStudents = [...(state.data.students || [])];
    }

    if (targetStudents.length === 0) {
      showToast("Tidak ada murid yang memenuhi syarat untuk dihapus.", "warning");
      return;
    }

    dm.busy = true;
    dm.lastReport = null;
    triggerRender();

    const succeededIds = [];
    const failedItems = [];

    try {
      const CHUNK_SIZE = 25;
      for (let i = 0; i < targetStudents.length; i += CHUNK_SIZE) {
        const chunk = targetStudents.slice(i, i + CHUNK_SIZE);
        const ids = chunk.map((s) => s.id);
        const { error: batchErr } = await supabaseClient.from("students").delete().in("id", ids);
        if (!batchErr) {
          succeededIds.push(...ids);
          continue;
        }
        // Fallback per-row jika ada kendala FK/RLS pada baris tertentu
        for (const stu of chunk) {
          const { error: rowErr } = await supabaseClient.from("students").delete().eq("id", stu.id);
          if (!rowErr) {
            succeededIds.push(stu.id);
          } else {
            const rawMsg = String(rowErr.message || "");
            const reason = /23503|foreign key|violates/i.test(rawMsg)
              ? "Terkait data relasi (FK) di database"
              : rawMsg || "Gagal menghapus";
            failedItems.push({ nama: stu.nama_lengkap, reason });
          }
        }
      }

      if (succeededIds.length > 0) {
        const delSet = new Set(succeededIds.map(String));
        cleanupDeletedStudentLocalCaches(succeededIds);
        state.data.students = (state.data.students || []).filter((s) => !delSet.has(String(s.id)));
        dm.selectedIds = (dm.selectedIds || []).filter((id) => !delSet.has(String(id)));
        await fetchAllData(false);
      }

      dm.lastReport = {
        succeeded: succeededIds.length,
        failed: failedItems.length,
        message:
          failedItems.length > 0
            ? `Contoh gagal (${failedItems[0].nama}): ${failedItems[0].reason}`
            : "Seluruh murid terpilih berhasil dihapus permanen."
      };

      if (failedItems.length === 0) {
        dm.open = false;
        showToast(`Berhasil: ${succeededIds.length} murid dihapus, Gagal: 0.`, "success");
      } else {
        showToast(`Berhasil: ${succeededIds.length}, Gagal: ${failedItems.length}.`, "warning");
      }
    } catch (err) {
      dm.lastReport = {
        succeeded: succeededIds.length,
        failed: targetStudents.length - succeededIds.length,
        message: err?.message || "Kesalahan jaringan saat menghapus."
      };
      showToast("Gagal menghapus data murid: " + (err?.message || "Kesalahan jaringan"), "error");
    } finally {
      dm.busy = false;
      triggerRender();
    }
  });
}
