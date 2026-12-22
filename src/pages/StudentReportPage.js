import { state, triggerRender } from "../state/store.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { navigateTo as routerNavigateTo } from "../router/navigation.js";
import { escapeHtml, showToast } from "../utils/formatters.js";
import { getAllowedClasses, getAllowedSubjects } from "../utils/permissions.js";
import { getResolvedPrintSignatureContext } from "../services/printIdentityService.js";
import { fetchAllData } from "../services/dataService.js";
import { cleanIdentityCode, saveStudentIdentityFieldsBatch } from "../utils/reportKeys.js";
import {
  exportStudentReportExcel,
  exportStudentReportPdf,
  exportStudentReportDocx
} from "../services/exportService.js";
import {
  computeStudentReportData,
  getReportConfig,
  getSavedEntriesMapForScope,
  buildReportBaselineSnapshot,
  isReportDirty,
  saveReportCardConfig,
  saveReportCardEntriesBatch,
  bulkFillEmptySikapEntries,
  normalizeSemesterKey,
  normalizeSemesterTitle,
  buildReportScopeKey,
  computeCapaianBounds,
  clampScore
} from "../utils/reportCard.js";

function formatAvg2(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "-";
  return Number(val).toFixed(2);
}

function formatScoreCell(val) {
  if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "-";
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(1).replace(/\.0$/, "");
}

function getAvailableAcademicYears() {
  const years = new Set(["2026/2027", "2025/2026", "2024/2025"]);
  (state.data.assessments || []).forEach((a) => {
    if (a?.tahun_pelajaran) years.add(String(a.tahun_pelajaran).trim());
  });
  (state.data.report_card_configs || []).forEach((c) => {
    if (c?.tahun_pelajaran) years.add(String(c.tahun_pelajaran).trim());
  });
  return Array.from(years).sort((a, b) => b.localeCompare(a));
}

function getCapaianBadgeHtml(capaian) {
  const label = escapeHtml(capaian?.label || "-");
  const tone = capaian?.tone || "slate";
  const clsMap = {
    rose: "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800",
    amber: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800",
    sky: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800",
    emerald: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800",
    slate: "bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
  };
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${clsMap[tone] || clsMap.slate}">${label}</span>`;
}

function getAttendanceSourceBadgeHtml(info) {
  const src = info?.source || "Belum ada data";
  let cls = "bg-slate-100 text-slate-500 border-slate-200";
  if (src === "Override Manual") cls = "bg-purple-100 text-purple-800 border-purple-200";
  else if (src === "Mapel") cls = "bg-indigo-100 text-indigo-800 border-indigo-200";
  else if (src === "Harian Kelas") cls = "bg-emerald-100 text-emerald-800 border-emerald-200";

  const statsTitle = info?.stats
    ? `Total: ${info.stats.total} | H:${info.stats.hadir} S:${info.stats.sakit} I:${info.stats.izin} A:${info.stats.alpa}`
    : "";

  return `<span title="${escapeHtml(statsTitle)}" class="inline-block px-1.5 py-0.5 rounded text-[9px] font-semibold border ${cls}">${escapeHtml(src)}</span>`;
}

function getReportUiState() {
  if (!state.modals) state.modals = {};
  if (!state.modals.reportCardUi) {
    state.modals.reportCardUi = {
      scopeKey: "",
      loadedSyncAt: null,
      baselineSnapshot: "",
      draftConfig: null,
      draftEntries: {},
      draftIdentities: {},
      baselineIdentities: {},
      dirty: false,
      saving: false,
      refreshing: false,
      lastSavedAt: null,
      previewIncomplete: false,
      kktpPanelOpen: false,
      bulkSikapOpen: false,
      bulkSikapValue: "85"
    };
  }
  return state.modals.reportCardUi;
}

function getMergedEffectiveEntriesMap(scope, draftEntries = {}) {
  const saved = getSavedEntriesMapForScope(scope);
  const merged = { ...saved };
  Object.entries(draftEntries || {}).forEach(([sid, val]) => {
    if (!sid || !val) return;
    merged[sid] = {
      ...(merged[sid] || { sikap: null, kehadiran_override: null }),
      ...val
    };
  });
  return merged;
}

function hasPendingIdentityEdits(ui) {
  const drafts = ui?.draftIdentities || {};
  const base = ui?.baselineIdentities || {};
  return Object.entries(drafts).some(([sid, fields]) => {
    if (!fields || typeof fields !== "object") return false;
    const b = base[sid] || { nisn: "", nis: "" };
    if ("nisn" in fields && cleanIdentityCode(fields.nisn) !== cleanIdentityCode(b.nisn)) return true;
    if ("nis" in fields && cleanIdentityCode(fields.nis) !== cleanIdentityCode(b.nis)) return true;
    return false;
  });
}

function syncReportDirtyFlag(scope) {
  const ui = getReportUiState();
  const mergedEntries = getMergedEffectiveEntriesMap(scope, ui.draftEntries);
  ui.dirty =
    isReportDirty(ui.baselineSnapshot, {
      config: ui.draftConfig,
      entriesMap: mergedEntries
    }) || hasPendingIdentityEdits(ui);
  return ui.dirty;
}

function resetReportDraftFromSaved(scope, ui) {
  const cfg = getReportConfig(scope);
  const savedEntries = getSavedEntriesMapForScope(scope);
  ui.scopeKey = buildReportScopeKey(scope);
  ui.loadedSyncAt = state.lastSyncAt || null;
  ui.draftConfig = { ...cfg };
  ui.draftEntries = {};
  ui.draftIdentities = {};
  ui.baselineIdentities = {};
  ui.previewIncomplete = Boolean(cfg.allow_partial_score);
  ui.baselineSnapshot = buildReportBaselineSnapshot({
    config: cfg,
    entriesMap: savedEntries
  });
  ui.dirty = false;
}

function resolveCurrentScope() {
  const allowedClasses = getAllowedClasses();
  const years = getAvailableAcademicYears();

  let tahun = state.filters.reportTahun || years[0] || "2026/2027";
  if (!years.includes(tahun)) years.unshift(tahun);

  let semester = normalizeSemesterKey(state.filters.reportSemester || "1 (Ganjil)");
  state.filters.reportTahun = tahun;
  state.filters.reportSemester = semester;

  let kelas = state.filters.reportClass || "";
  if (!kelas || !allowedClasses.includes(kelas)) {
    kelas = allowedClasses[0] || "";
    state.filters.reportClass = kelas;
  }

  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");
  let mapel = state.filters.reportMapel || "";
  if (!mapel || !allowedSubjects.includes(mapel)) {
    mapel = allowedSubjects[0] || "";
    state.filters.reportMapel = mapel;
  }

  const scope = { tahunPelajaran: tahun, semester, kelas, mataPelajaran: mapel };
  const scopeKey = buildReportScopeKey(scope);
  const ui = getReportUiState();

  const needsInitialHydration = !ui.draftConfig || ui.scopeKey !== scopeKey;
  const needsPostSyncRefresh =
    !ui.dirty && state.lastSyncAt && ui.loadedSyncAt !== state.lastSyncAt;

  if (needsInitialHydration || needsPostSyncRefresh) {
    resetReportDraftFromSaved(scope, ui);
  }

  return { tahun, semester, kelas, mapel, scope, scopeKey, allowedClasses, allowedSubjects, years };
}

function renderDirtyPillHtml(isDirty) {
  if (!isDirty) return "";
  return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">● Perubahan belum disimpan</span>`;
}

export function renderStudentReportPage() {
  const {
    tahun,
    semester,
    kelas,
    mapel,
    allowedClasses,
    allowedSubjects,
    years
  } = resolveCurrentScope();

  const ui = getReportUiState();
  const isInitialLoading = Boolean(state.syncing && !state.lastSyncAt && state.data.students.length === 0);
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext(
    "student_report",
    { tahunPelajaran: tahun, semester, kelas, mataPelajaran: mapel },
    kelas
  );

  const report = computeStudentReportData({
    kelas,
    mataPelajaran: mapel,
    semester,
    tahunPelajaran: tahun,
    configOverride: ui.draftConfig,
    draftEntries: ui.draftEntries,
    draftIdentities: ui.draftIdentities,
    previewIncomplete: Boolean(ui.previewIncomplete)
  });

  const cfg = report.config;
  const bounds = report.bounds;
  const slmCount = report.slmColumns.length;
  const displaySlmColCount = Math.max(1, slmCount);

  const isWeight100 = report.totalWeight === 100;
  const weightStatusClass = isWeight100
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : cfg.normalize_weights && report.totalWeight > 0
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : "bg-rose-50 text-rose-700 border-rose-200";
  const weightStatusLabel = isWeight100
    ? "Total Bobot: 100% (Pas)"
    : cfg.normalize_weights && report.totalWeight > 0
      ? `Total Bobot: ${report.totalWeight}% (Dinormalisasi ke 100%)`
      : `Total Bobot: ${report.totalWeight}% (Harus 100%)`;

  const lastSavedText = ui.lastSavedAt
    ? new Date(ui.lastSavedAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    : cfg.updated_at
      ? new Date(cfg.updated_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
      : null;

  const faseLabel = sig.faseLabel || (/[456]/.test(kelas) ? "Fase C" : /[23]/.test(kelas) ? "Fase B" : "Fase A");

  return `
    <div class="space-y-4">
      <!-- Toolbar & Filter Panel -->
      <div class="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 space-y-4 no-print">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h2 class="text-lg font-extrabold text-slate-900">Laporan Hasil Belajar Murid</h2>
              <span data-rc-dirty-slot>${renderDirtyPillHtml(ui.dirty)}</span>
              ${
                lastSavedText && !ui.dirty
                  ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Tersimpan ${escapeHtml(lastSavedText)}</span>`
                  : ""
              }
            </div>
            <p class="text-xs text-slate-500 mt-0.5">Rekapitulasi nilai Sumatif (SLM, STS, SAS), Kehadiran otomatis/override, Sikap, Nilai Rapor berbobot, &amp; Capaian Pembelajaran.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button id="btnRcRefresh" type="button" ${ui.refreshing || state.syncing ? "disabled" : ""} class="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5" title="Muat ulang data nilai ujian & absensi dari server">
              <i data-lucide="refresh-cw" class="w-3.5 h-3.5 ${ui.refreshing || state.syncing ? "animate-spin" : ""}"></i> ${ui.refreshing ? "Memuat..." : "Segarkan Data"}
            </button>
            <button id="btnRcEditIdentity" type="button" class="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5" title="Atur Nama/NIP Guru, Kepala Sekolah, & Tanggal Cetak">
              <i data-lucide="id-card" class="w-3.5 h-3.5"></i> Identitas Cetak
            </button>
            <button id="btnRcSaveAll" type="button" ${ui.saving ? "disabled" : ""} class="sapa-rc-btn-primary px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition">
              <i data-lucide="save" class="w-3.5 h-3.5"></i> ${ui.saving ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </div>

        <!-- Baris Filter Utama -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Tahun Pelajaran</label>
            <select id="rcFilterTahun" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white">
              ${years.map((y) => `<option value="${escapeHtml(y)}" ${y === tahun ? "selected" : ""}>${escapeHtml(y)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Semester</label>
            <select id="rcFilterSemester" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white">
              <option value="1 (Ganjil)" ${semester.includes("1") ? "selected" : ""}>Semester 1 (Ganjil)</option>
              <option value="2 (Genap)" ${semester.includes("2") ? "selected" : ""}>Semester 2 (Genap)</option>
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Kelas</label>
            <select id="rcFilterKelas" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white">
              ${
                allowedClasses.length === 0
                  ? `<option value="">Belum ada kelas</option>`
                  : allowedClasses.map((k) => `<option value="${escapeHtml(k)}" ${k === kelas ? "selected" : ""}>${escapeHtml(k)}</option>`).join("")
              }
            </select>
          </div>
          <div class="lg:col-span-2">
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Mata Pelajaran</label>
            <select id="rcFilterMapel" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white">
              ${
                allowedSubjects.length === 0
                  ? `<option value="">Belum ada mapel</option>`
                  : allowedSubjects.map((m) => `<option value="${escapeHtml(m)}" ${m === mapel ? "selected" : ""}>${escapeHtml(m)}</option>`).join("")
              }
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">KKTP Dinamis (0–100)</label>
            <div class="flex items-center gap-1.5">
              <input id="rcInputKktp" type="number" min="0" max="100" step="1" value="${escapeHtml(String(cfg.kktp ?? 73))}" class="w-20 px-2.5 py-2 rounded-xl border border-amber-300 bg-amber-50/70 text-xs font-extrabold text-center text-slate-900" />
              <button id="btnRcToggleKktpPanel" type="button" class="flex-1 px-2.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-[11px] font-bold text-slate-700 whitespace-nowrap" title="Atur batas manual Layak & Mahir">
                Batas ▾
              </button>
            </div>
          </div>
        </div>

        <!-- Panel Atur Batas Capaian Manual (Opsional) -->
        <div id="rcKktpPanel" class="${ui.kktpPanelOpen ? "grid " : "hidden "}p-3 rounded-xl bg-slate-50 border border-slate-200 grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <div class="text-[11px] font-bold text-slate-600">Butuh Intervensi</div>
            <div class="text-xs font-semibold text-rose-700 mt-1">&lt; ${bounds.kktp} (0 – ${bounds.butuhMax})</div>
          </div>
          <div>
            <div class="text-[11px] font-bold text-slate-600">Berkembang</div>
            <div class="text-xs font-semibold text-amber-700 mt-1">${bounds.berkMin} – ${bounds.berkMax}</div>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">Batas Minimal Layak (Otomatis: ${computeCapaianBounds(cfg.kktp).batas_layak})</label>
            <input id="rcInputBatasLayak" type="number" min="${bounds.kktp}" max="100" placeholder="${computeCapaianBounds(cfg.kktp).batas_layak}" value="${cfg.batas_layak !== null && cfg.batas_layak !== undefined ? escapeHtml(String(cfg.batas_layak)) : ""}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white" />
          </div>
          <div class="flex items-end gap-2">
            <div class="flex-1">
              <label class="block text-[11px] font-bold text-slate-600 mb-1">Batas Minimal Mahir (Otomatis: ${computeCapaianBounds(cfg.kktp).batas_mahir})</label>
              <input id="rcInputBatasMahir" type="number" min="${bounds.batas_layak}" max="100" placeholder="${computeCapaianBounds(cfg.kktp).batas_mahir}" value="${cfg.batas_mahir !== null && cfg.batas_mahir !== undefined ? escapeHtml(String(cfg.batas_mahir)) : ""}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white" />
            </div>
            <button id="btnRcResetBounds" type="button" class="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-600">Auto</button>
          </div>
        </div>

        <!-- Baris Kontrol Bobot, Kehadiran Dual-Scope, Aksi Massal & Ekspor -->
        <div class="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
          <div class="flex flex-wrap items-center gap-2">
            <span data-rc-total-weight class="px-2.5 py-1 rounded-xl border text-[11px] font-extrabold ${weightStatusClass}">
              ${escapeHtml(weightStatusLabel)}
            </span>
            <button id="btnRcResetWeights" type="button" class="px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700">
              Reset Default (40/20/20/10/10)
            </button>
            <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer select-none px-2 py-1 rounded-lg hover:bg-slate-50">
              <input id="rcToggleNormalize" type="checkbox" ${cfg.normalize_weights ? "checked" : ""} class="rounded border-slate-300 text-[#2563EB]" />
              Normalisasi otomatis ke 100%
            </label>
            <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer select-none px-2 py-1 rounded-lg hover:bg-slate-50" title="Jika dicentang, komponen yang sudah ada tetap dihitung sebelum semua ujian selesai.">
              <input id="rcTogglePreviewIncomplete" type="checkbox" ${ui.previewIncomplete ? "checked" : ""} class="rounded border-slate-300 text-[#2563EB]" />
              Pratinjau nilai belum lengkap
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
              <span class="text-[11px] font-bold text-slate-500">Sumber Absensi:</span>
              <select id="rcAttendanceMode" class="bg-transparent text-[11px] font-extrabold text-slate-800 focus:outline-none">
                <option value="auto" ${cfg.attendance_mode === "auto" ? "selected" : ""}>Otomatis (Peran)</option>
                <option value="daily" ${cfg.attendance_mode === "daily" ? "selected" : ""}>Harian Kelas</option>
                <option value="subject" ${cfg.attendance_mode === "subject" ? "selected" : ""}>Khusus Mapel</option>
              </select>
            </div>

            <div class="inline-flex items-center gap-1 bg-violet-50 border border-violet-200 rounded-xl px-2 py-1">
              <span class="text-[11px] font-bold text-violet-800">Isi Sikap Kosong:</span>
              <input id="rcBulkSikapInput" type="number" min="0" max="100" value="${escapeHtml(String(ui.bulkSikapValue || "85"))}" class="w-14 px-1.5 py-0.5 rounded-lg border border-violet-300 bg-white text-[11px] font-bold text-center" />
              <button id="btnRcBulkFillSikap" type="button" class="px-2 py-0.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-bold">Terapkan</button>
            </div>

            <div class="flex items-center gap-1.5">
              <button id="btnRcPreviewPrint" type="button" class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5">
                <i data-lucide="printer" class="w-3.5 h-3.5"></i> Pratinjau &amp; Cetak
              </button>
              <button id="btnRcExportXlsx" type="button" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1">
                <i data-lucide="file-spreadsheet" class="w-3.5 h-3.5"></i> XLSX
              </button>
              <button id="btnRcExportPdf" type="button" class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1">
                <i data-lucide="file-text" class="w-3.5 h-3.5"></i> PDF
              </button>
              <button id="btnRcExportDocx" type="button" class="px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1">
                <i data-lucide="file-type-2" class="w-3.5 h-3.5"></i> DOCX
              </button>
            </div>
          </div>
        </div>
      </div>

      ${
        isInitialLoading
          ? `<div class="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-8 text-center text-xs font-semibold text-slate-500">Memuat data Laporan Hasil Belajar Murid dari server SAPA...</div>`
          : ""
      }

      <!-- Area Dokumen Laporan Hasil Belajar (CONTOH REKAP + Print A4 Landscape) -->
      <div id="rcPrintableSheet" class="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-6 space-y-4">
        <!-- Kop & Judul Resmi -->
        <div class="text-center space-y-0.5 pb-2 border-b border-slate-200">
          <div class="text-sm sm:text-base font-extrabold tracking-wide text-slate-900 uppercase">LAPORAN HASIL BELAJAR MURID</div>
          <div class="text-xs sm:text-sm font-bold text-slate-800 uppercase">TAHUN PELAJARAN ${escapeHtml(tahun)} — SEMESTER ${escapeHtml(normalizeSemesterTitle(semester))}</div>
          <div class="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-1 text-left text-[11px] sm:text-xs font-semibold text-slate-700 pt-2">
            <div><span class="text-slate-500">NAMA SEKOLAH :</span> <span class="font-bold text-slate-900">${escapeHtml((school.schoolName || "SD NEGERI 40 BANDA ACEH").toUpperCase())}</span></div>
            <div class="sm:text-center"><span class="text-slate-500">MATA PELAJARAN :</span> <span class="font-bold text-slate-900">${escapeHtml((mapel || "-").toUpperCase())}</span></div>
            <div class="sm:text-right"><span class="text-slate-500">FASE / KELAS :</span> <span class="font-bold text-slate-900">${escapeHtml(faseLabel)} / ${escapeHtml(kelas || "-")}</span></div>
          </div>
        </div>

        <!-- Tabel 3-Row Header + Bobot Interaktif -->
        <div class="overflow-x-auto rounded-xl border border-slate-300">
          <table class="w-full border-collapse text-xs sapa-rc-table">
            <thead>
              <!-- Baris Bobot % (Editable langsung di atas kolom) -->
              <tr class="text-[11px] font-extrabold text-slate-800 bg-slate-50">
                <th colspan="${4 + displaySlmColCount}" class="border border-slate-300 px-2 py-1.5 text-right uppercase tracking-wide text-slate-500">
                  Bobot Penilaian (%) →
                </th>
                <th class="border border-slate-300 px-1.5 py-1 text-center sapa-rc-col-slm">
                  <div class="inline-flex items-center justify-center gap-0.5">
                    <input type="number" min="0" max="100" data-rc-weight="bobot_slm" value="${escapeHtml(String(cfg.bobot_slm))}" class="w-11 px-1 py-0.5 rounded border border-amber-400/70 bg-white/90 text-center text-xs font-extrabold text-slate-900" /><span>%</span>
                  </div>
                </th>
                <th class="border border-slate-300 px-1.5 py-1 text-center sapa-rc-col-sts">
                  <div class="inline-flex items-center justify-center gap-0.5">
                    <input type="number" min="0" max="100" data-rc-weight="bobot_sts" value="${escapeHtml(String(cfg.bobot_sts))}" class="w-11 px-1 py-0.5 rounded border border-lime-500/60 bg-white/90 text-center text-xs font-extrabold text-slate-900" /><span>%</span>
                  </div>
                </th>
                <th class="border border-slate-300 px-1.5 py-1 text-center sapa-rc-col-sas">
                  <div class="inline-flex items-center justify-center gap-0.5">
                    <input type="number" min="0" max="100" data-rc-weight="bobot_sas" value="${escapeHtml(String(cfg.bobot_sas))}" class="w-11 px-1 py-0.5 rounded border border-sky-400/70 bg-white/90 text-center text-xs font-extrabold text-slate-900" /><span>%</span>
                  </div>
                </th>
                <th class="border border-slate-300 px-1.5 py-1 text-center sapa-rc-col-had">
                  <div class="inline-flex items-center justify-center gap-0.5">
                    <input type="number" min="0" max="100" data-rc-weight="bobot_kehadiran" value="${escapeHtml(String(cfg.bobot_kehadiran))}" class="w-11 px-1 py-0.5 rounded border border-rose-400/70 bg-white/90 text-center text-xs font-extrabold text-slate-900" /><span>%</span>
                  </div>
                </th>
                <th class="border border-slate-300 px-1.5 py-1 text-center sapa-rc-col-sik">
                  <div class="inline-flex items-center justify-center gap-0.5">
                    <input type="number" min="0" max="100" data-rc-weight="bobot_sikap" value="${escapeHtml(String(cfg.bobot_sikap))}" class="w-11 px-1 py-0.5 rounded border border-violet-400/70 bg-white/90 text-center text-xs font-extrabold text-slate-900" /><span>%</span>
                  </div>
                </th>
                <th data-rc-weight-sum-cell class="border border-slate-300 px-2 py-1 text-center ${isWeight100 ? "text-emerald-700 bg-emerald-50" : "text-rose-700 bg-rose-50"}">
                  ${report.totalWeight}%
                </th>
                <th colspan="2" class="border border-slate-300 px-2 py-1 text-center text-[10px] font-semibold text-slate-500">
                  KKTP: <span class="font-extrabold text-slate-800">${bounds.kktp}</span>
                </th>
              </tr>

              <!-- Baris Header Grup -->
              <tr class="bg-slate-100 text-[11px] font-extrabold text-slate-900 text-center uppercase">
                <th rowspan="2" class="border border-slate-300 px-2 py-2 w-10">NO</th>
                <th rowspan="2" class="border border-slate-300 px-3 py-2 text-left min-w-[180px]">NAMA</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[104px]">NISN</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[82px]">NIS</th>
                <th colspan="${displaySlmColCount}" class="border border-slate-300 px-2 py-1.5">SUMATIF LINGKUP MATERI</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[95px] sapa-rc-col-slm">RATA-RATA<br>SLM</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[78px] sapa-rc-col-sts">SUMATIF<br>TENGAH SEM.</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[78px] sapa-rc-col-sas">SUMATIF<br>AKHIR SEM.</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[115px] sapa-rc-col-had">KEHADIRAN</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[85px] sapa-rc-col-sik">SIKAP</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[80px] bg-slate-200/70">NILAI<br>RAPOR</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 min-w-[140px]">TAHAPAN CAPAIAN<br>PEMBELAJARAN</th>
                <th rowspan="2" class="border border-slate-300 px-2 py-2 w-14">RANK</th>
              </tr>

              <!-- Baris Sub-header SLM 1..N -->
              <tr class="bg-slate-50 text-[10px] font-bold text-slate-700 text-center">
                ${
                  slmCount === 0
                    ? `<th class="border border-slate-300 px-2 py-1.5 min-w-[90px] text-slate-400">Belum ada SLM</th>`
                    : report.slmColumns
                        .map(
                          (col) => `
                        <th class="border border-slate-300 px-2 py-1.5 min-w-[82px]" title="${escapeHtml(col.title)}">
                          <div class="font-extrabold text-slate-800">${escapeHtml(col.shortLabel)}</div>
                          <div class="text-[9px] font-normal text-slate-500 truncate max-w-[96px] mx-auto">${escapeHtml(col.title)}</div>
                        </th>`
                        )
                        .join("")
                }
              </tr>
            </thead>
            <tbody>
              ${
                report.rows.length === 0
                  ? `<tr><td colspan="${12 + displaySlmColCount}" class="border border-slate-300 px-4 py-8 text-center text-slate-500 font-semibold">Belum ada murid aktif pada kelas ${escapeHtml(kelas || "-")}.</td></tr>`
                  : report.rows
                      .map((r, rowIdx) => {
                        const attInfo = r.attendanceInfo || {};
                        const missingHint =
                          r.missingComponents && r.missingComponents.length > 0
                            ? `Belum lengkap: ${r.missingComponents.join(", ")}`
                            : "";
                        return `
                          <tr class="hover:bg-slate-50/70 transition-colors">
                            <td class="border border-slate-300 px-2 py-1.5 text-center font-semibold text-slate-600">${r.no}</td>
                            <td class="border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-900 whitespace-nowrap">${escapeHtml(r.namaLengkap)}</td>
                            <td class="border border-slate-300 px-1.5 py-1 text-center font-mono text-[11px]">
                              ${
                                r.hasMasterNisn
                                  ? `<span title="Tersinkron dari Data Murid" class="font-semibold text-slate-700">${escapeHtml(r.nisn)}</span>`
                                  : `<input type="text" inputmode="numeric" data-rc-nisn="${escapeHtml(r.studentId)}" data-rc-orig="${escapeHtml(r.nisn || "")}" value="${escapeHtml(r.nisn || "")}" placeholder="-" title="Opsional: isi NISN murid lalu Simpan Perubahan agar otomatis tersinkron ke Data Murid & Rapor" class="w-24 px-1.5 py-0.5 rounded-lg border border-slate-300 bg-white/95 text-center font-mono text-[11px] text-slate-900 focus:outline-none focus:border-[#2563EB]" />`
                              }
                            </td>
                            <td class="border border-slate-300 px-1.5 py-1 text-center font-mono text-[11px]">
                              ${
                                r.hasMasterNis
                                  ? `<span title="Tersinkron dari Data Murid" class="font-semibold text-slate-700">${escapeHtml(r.nis)}</span>`
                                  : `<input type="text" inputmode="numeric" data-rc-nis="${escapeHtml(r.studentId)}" data-rc-orig="${escapeHtml(r.nis || "")}" value="${escapeHtml(r.nis || "")}" placeholder="-" title="Opsional: isi NIS murid lalu Simpan Perubahan agar otomatis tersinkron ke Data Murid & Rapor" class="w-20 px-1.5 py-0.5 rounded-lg border border-slate-300 bg-white/95 text-center font-mono text-[11px] text-slate-900 focus:outline-none focus:border-[#2563EB]" />`
                              }
                            </td>
                            ${
                              slmCount === 0
                                ? `<td class="border border-slate-300 px-2 py-1.5 text-center text-slate-400">-</td>`
                                : report.slmColumns
                                    .map(
                                      (col) =>
                                        `<td class="border border-slate-300 px-2 py-1.5 text-center font-medium text-slate-800">${escapeHtml(formatScoreCell(r.slmScores[col.id]))}</td>`
                                    )
                                    .join("")
                            }
                            <td class="border border-slate-300 px-2 py-1.5 text-center font-extrabold text-slate-900 sapa-rc-col-slm">${escapeHtml(formatScoreCell(r.avgSlm))}</td>
                            <td class="border border-slate-300 px-2 py-1.5 text-center font-bold text-slate-800 sapa-rc-col-sts">${escapeHtml(formatScoreCell(r.sts))}</td>
                            <td class="border border-slate-300 px-2 py-1.5 text-center font-bold text-slate-800 sapa-rc-col-sas">${escapeHtml(formatScoreCell(r.sas))}</td>
                            <td class="border border-slate-300 px-1.5 py-1 text-center sapa-rc-col-had">
                              <div class="flex flex-col items-center gap-0.5">
                                <div class="inline-flex items-center gap-1">
                                  <input
                                    type="number"
                                    min="0"
                                    max="100"
                                    step="1"
                                    data-rc-attendance="${escapeHtml(r.studentId)}"
                                    data-rc-nav="kehadiran"
                                    data-row-idx="${rowIdx}"
                                    value="${r.kehadiran !== null && r.kehadiran !== undefined ? escapeHtml(String(r.kehadiran)) : ""}"
                                    placeholder="${escapeHtml(String(attInfo.autoScore ?? 100))}"
                                    class="w-14 px-1.5 py-0.5 rounded-lg border ${attInfo.isOverride ? "border-purple-400 bg-purple-50 text-purple-900" : "border-slate-300 bg-white/90 text-slate-900"} text-center text-xs font-extrabold"
                                  />
                                  ${
                                    attInfo.isOverride
                                      ? `<button type="button" data-rc-reset-att="${escapeHtml(r.studentId)}" class="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 text-[10px] font-bold no-print" title="Kembalikan ke perhitungan otomatis (${attInfo.autoScore})">↺</button>`
                                      : ""
                                  }
                                </div>
                                <div data-rc-att-badge="${escapeHtml(r.studentId)}">${getAttendanceSourceBadgeHtml(attInfo)}</div>
                              </div>
                            </td>
                            <td class="border border-slate-300 px-1.5 py-1 text-center sapa-rc-col-sik">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="1"
                                data-rc-sikap="${escapeHtml(r.studentId)}"
                                data-rc-nav="sikap"
                                data-row-idx="${rowIdx}"
                                value="${r.sikap !== null && r.sikap !== undefined ? escapeHtml(String(r.sikap)) : ""}"
                                placeholder="0-100"
                                class="w-16 px-1.5 py-1 rounded-lg border border-violet-300 bg-white/95 text-center text-xs font-extrabold text-slate-900 focus:ring-2 focus:ring-violet-400"
                              />
                            </td>
                            <td data-rc-row-rapor="${escapeHtml(r.studentId)}" class="border border-slate-300 px-2 py-1.5 text-center font-extrabold text-slate-900 bg-slate-50/70" title="${escapeHtml(missingHint)}">
                              ${
                                r.nilaiRapor !== null
                                  ? `<span>${escapeHtml(String(r.nilaiRapor))}</span>${r.isPreviewRapor ? `<div class="text-[9px] font-semibold text-amber-600">pratinjau</div>` : ""}`
                                  : `<span class="text-slate-400">-</span>${missingHint ? `<div class="text-[9px] font-normal text-slate-400 leading-tight">${escapeHtml(missingHint)}</div>` : ""}`
                              }
                            </td>
                            <td data-rc-row-capaian="${escapeHtml(r.studentId)}" class="border border-slate-300 px-2 py-1.5 text-center">
                              ${getCapaianBadgeHtml(r.capaian)}
                            </td>
                            <td data-rc-row-rank="${escapeHtml(r.studentId)}" class="border border-slate-300 px-2 py-1.5 text-center font-extrabold text-slate-900">
                              ${r.rank !== null ? r.rank : "-"}
                            </td>
                          </tr>`;
                      })
                      .join("")
              }
            </tbody>
            <tfoot>
              <tr class="bg-slate-100 font-extrabold text-xs text-slate-900">
                <td colspan="4" class="border border-slate-300 px-3 py-2 text-center uppercase">RATA-RATA</td>
                ${
                  slmCount === 0
                    ? `<td class="border border-slate-300 px-2 py-2 text-center">-</td>`
                    : report.slmColumns
                        .map(
                          (col) =>
                            `<td data-rc-col-avg="slm:${escapeHtml(col.id)}" class="border border-slate-300 px-2 py-2 text-center">${escapeHtml(formatAvg2(report.columnAverages.slm[col.id]))}</td>`
                        )
                        .join("")
                }
                <td data-rc-col-avg="avgSlm" class="border border-slate-300 px-2 py-2 text-center sapa-rc-col-slm">${escapeHtml(formatAvg2(report.columnAverages.avgSlm))}</td>
                <td data-rc-col-avg="sts" class="border border-slate-300 px-2 py-2 text-center sapa-rc-col-sts">${escapeHtml(formatAvg2(report.columnAverages.sts))}</td>
                <td data-rc-col-avg="sas" class="border border-slate-300 px-2 py-2 text-center sapa-rc-col-sas">${escapeHtml(formatAvg2(report.columnAverages.sas))}</td>
                <td data-rc-col-avg="kehadiran" class="border border-slate-300 px-2 py-2 text-center sapa-rc-col-had">${escapeHtml(formatAvg2(report.columnAverages.kehadiran))}</td>
                <td data-rc-col-avg="sikap" class="border border-slate-300 px-2 py-2 text-center sapa-rc-col-sik">${escapeHtml(formatAvg2(report.columnAverages.sikap))}</td>
                <td data-rc-col-avg="nilaiRapor" class="border border-slate-300 px-2 py-2 text-center bg-slate-200/70">${escapeHtml(formatAvg2(report.columnAverages.nilaiRapor))}</td>
                <td colspan="2" class="border border-slate-300 px-2 py-2 text-center text-[10px] font-semibold text-slate-500">
                  Mahir: ${report.capaianCounts.Mahir} | Layak: ${report.capaianCounts.Layak} | Berkembang: ${report.capaianCounts.Berkembang} | Intervensi: ${report.capaianCounts["Butuh Intervensi"]}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <!-- Keterangan KKTP Dinamis & Tanda Tangan -->
        <div class="pt-3 space-y-4 text-xs text-slate-700">
          <div data-rc-kktp-legend class="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="font-extrabold text-slate-900">KETERANGAN : KKTP = ${bounds.kktp}</span>
              <span class="mx-2 text-slate-300">|</span>
              <span>Butuh Intervensi: <strong class="text-rose-700">&lt; ${bounds.kktp}</strong></span>
              <span class="mx-1.5 text-slate-300">•</span>
              <span>Berkembang: <strong class="text-amber-700">${bounds.berkMin} – ${bounds.berkMax}</strong></span>
              <span class="mx-1.5 text-slate-300">•</span>
              <span>Layak: <strong class="text-sky-700">${bounds.layakMin} – ${bounds.layakMax}</strong></span>
              <span class="mx-1.5 text-slate-300">•</span>
              <span>Mahir: <strong class="text-emerald-700">&ge; ${bounds.mahirMin}</strong></span>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2 text-xs text-slate-800">
            <div class="sm:text-left">
              <div class="text-slate-500">Mengetahui,</div>
              <div class="font-bold">${escapeHtml(sig.jabatanKepsek)}</div>
              <div class="h-14"></div>
              <div class="font-extrabold underline">${escapeHtml(sig.namaKepsek)}</div>
              <div>NIP. ${escapeHtml(sig.nipKepsek || "-")}</div>
            </div>
            <div class="sm:text-right">
              <div>${escapeHtml(sig.tempatCetak)}, ${escapeHtml(sig.tanggalFormatted)}</div>
              <div class="font-bold">${escapeHtml(sig.jabatanGuru)}</div>
              <div class="h-14"></div>
              <div class="font-extrabold underline">${escapeHtml(sig.namaGuru)}</div>
              <div>NIP. ${escapeHtml(sig.nipGuru || "-")}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function updateComputedDomInPlace() {
  const { tahun, semester, kelas, mapel, scope } = resolveCurrentScope();
  const ui = getReportUiState();
  syncReportDirtyFlag(scope);

  const report = computeStudentReportData({
    kelas,
    mataPelajaran: mapel,
    semester,
    tahunPelajaran: tahun,
    configOverride: ui.draftConfig,
    draftEntries: ui.draftEntries,
    draftIdentities: ui.draftIdentities,
    previewIncomplete: Boolean(ui.previewIncomplete)
  });

  const dirtySlot = document.querySelector("[data-rc-dirty-slot]");
  if (dirtySlot) dirtySlot.innerHTML = renderDirtyPillHtml(ui.dirty);

  const isWeight100 = report.totalWeight === 100;
  const weightBadge = document.querySelector("[data-rc-total-weight]");
  if (weightBadge) {
    weightBadge.className = `px-2.5 py-1 rounded-xl border text-[11px] font-extrabold ${
      isWeight100
        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
        : report.config.normalize_weights && report.totalWeight > 0
          ? "bg-amber-50 text-amber-800 border-amber-200"
          : "bg-rose-50 text-rose-700 border-rose-200"
    }`;
    weightBadge.textContent = isWeight100
      ? "Total Bobot: 100% (Pas)"
      : report.config.normalize_weights && report.totalWeight > 0
        ? `Total Bobot: ${report.totalWeight}% (Dinormalisasi ke 100%)`
        : `Total Bobot: ${report.totalWeight}% (Harus 100%)`;
  }

  const weightSumCell = document.querySelector("[data-rc-weight-sum-cell]");
  if (weightSumCell) {
    weightSumCell.textContent = `${report.totalWeight}%`;
    weightSumCell.className = `border border-slate-300 px-2 py-1 text-center ${
      isWeight100 ? "text-emerald-700 bg-emerald-50" : "text-rose-700 bg-rose-50"
    }`;
  }

  report.rows.forEach((r) => {
    const raporEl = document.querySelector(`[data-rc-row-rapor="${CSS.escape(r.studentId)}"]`);
    if (raporEl) {
      const hint =
        r.missingComponents && r.missingComponents.length > 0
          ? `Belum lengkap: ${r.missingComponents.join(", ")}`
          : "";
      raporEl.title = hint;
      raporEl.innerHTML =
        r.nilaiRapor !== null
          ? `<span>${escapeHtml(String(r.nilaiRapor))}</span>${r.isPreviewRapor ? `<div class="text-[9px] font-semibold text-amber-600">pratinjau</div>` : ""}`
          : `<span class="text-slate-400">-</span>${hint ? `<div class="text-[9px] font-normal text-slate-400 leading-tight">${escapeHtml(hint)}</div>` : ""}`;
    }
    const capEl = document.querySelector(`[data-rc-row-capaian="${CSS.escape(r.studentId)}"]`);
    if (capEl) capEl.innerHTML = getCapaianBadgeHtml(r.capaian);

    const rankEl = document.querySelector(`[data-rc-row-rank="${CSS.escape(r.studentId)}"]`);
    if (rankEl) rankEl.textContent = r.rank !== null ? String(r.rank) : "-";

    const badgeEl = document.querySelector(`[data-rc-att-badge="${CSS.escape(r.studentId)}"]`);
    if (badgeEl) badgeEl.innerHTML = getAttendanceSourceBadgeHtml(r.attendanceInfo);
  });

  const avgCells = {
    avgSlm: report.columnAverages.avgSlm,
    sts: report.columnAverages.sts,
    sas: report.columnAverages.sas,
    kehadiran: report.columnAverages.kehadiran,
    sikap: report.columnAverages.sikap,
    nilaiRapor: report.columnAverages.nilaiRapor
  };
  Object.entries(avgCells).forEach(([k, v]) => {
    const el = document.querySelector(`[data-rc-col-avg="${k}"]`);
    if (el) el.textContent = formatAvg2(v);
  });

  const legend = document.querySelector("[data-rc-kktp-legend]");
  if (legend) {
    const b = report.bounds;
    legend.innerHTML = `
      <div>
        <span class="font-extrabold text-slate-900">KETERANGAN : KKTP = ${b.kktp}</span>
        <span class="mx-2 text-slate-300">|</span>
        <span>Butuh Intervensi: <strong class="text-rose-700">&lt; ${b.kktp}</strong></span>
        <span class="mx-1.5 text-slate-300">•</span>
        <span>Berkembang: <strong class="text-amber-700">${b.berkMin} – ${b.berkMax}</strong></span>
        <span class="mx-1.5 text-slate-300">•</span>
        <span>Layak: <strong class="text-sky-700">${b.layakMin} – ${b.layakMax}</strong></span>
        <span class="mx-1.5 text-slate-300">•</span>
        <span>Mahir: <strong class="text-emerald-700">&ge; ${b.mahirMin}</strong></span>
      </div>`;
  }
}

export function bindStudentReportEvents(opts = {}) {
  const { openDocumentPreview, navigateTo } = opts || {};
  const ui = getReportUiState();

  const confirmLeaveIfDirty = () => {
    if (!ui.dirty) return true;
    return window.confirm("Ada perubahan yang belum disimpan. Lanjutkan tanpa menyimpan?");
  };

  document.getElementById("rcFilterTahun")?.addEventListener("change", (e) => {
    if (!confirmLeaveIfDirty()) {
      e.target.value = state.filters.reportTahun;
      return;
    }
    state.filters.reportTahun = e.target.value;
    if (state._periodFilterTouched) state._periodFilterTouched.report = true;
    ui.draftConfig = null;
    ui.dirty = false;
    triggerRender();
  });

  document.getElementById("rcFilterSemester")?.addEventListener("change", (e) => {
    if (!confirmLeaveIfDirty()) {
      e.target.value = state.filters.reportSemester;
      return;
    }
    state.filters.reportSemester = e.target.value;
    if (state._periodFilterTouched) state._periodFilterTouched.report = true;
    ui.draftConfig = null;
    ui.dirty = false;
    triggerRender();
  });

  document.getElementById("rcFilterKelas")?.addEventListener("change", (e) => {
    if (!confirmLeaveIfDirty()) {
      e.target.value = state.filters.reportClass;
      return;
    }
    state.filters.reportClass = e.target.value;
    ui.draftConfig = null;
    ui.dirty = false;
    triggerRender();
  });

  document.getElementById("rcFilterMapel")?.addEventListener("change", (e) => {
    if (!confirmLeaveIfDirty()) {
      e.target.value = state.filters.reportMapel;
      return;
    }
    state.filters.reportMapel = e.target.value;
    ui.draftConfig = null;
    ui.dirty = false;
    triggerRender();
  });

  document.getElementById("btnRcRefresh")?.addEventListener("click", async () => {
    ui.refreshing = true;
    triggerRender();
    try {
      await fetchAllData(true, { background: false });
      const { scope } = resolveCurrentScope();
      if (!ui.dirty) {
        resetReportDraftFromSaved(scope, ui);
      }
    } finally {
      ui.refreshing = false;
      triggerRender();
    }
  });

  document.getElementById("btnRcEditIdentity")?.addEventListener("click", () => {
    const go = typeof navigateTo === "function" ? navigateTo : routerNavigateTo;
    go("print_identity");
  });

  // KKTP & Capaian Bounds
  document.getElementById("btnRcToggleKktpPanel")?.addEventListener("click", () => {
    ui.kktpPanelOpen = !ui.kktpPanelOpen;
    triggerRender();
  });

  document.getElementById("rcInputKktp")?.addEventListener("input", (e) => {
    const val = e.target.value === "" ? 73 : clampScore(e.target.value, 0, 100);
    if (val === null) return;
    ui.draftConfig = { ...ui.draftConfig, kktp: val };
    updateComputedDomInPlace();
  });

  document.getElementById("rcInputBatasLayak")?.addEventListener("input", (e) => {
    const val = e.target.value === "" ? null : clampScore(e.target.value, 0, 100);
    ui.draftConfig = { ...ui.draftConfig, batas_layak: val };
    updateComputedDomInPlace();
  });

  document.getElementById("rcInputBatasMahir")?.addEventListener("input", (e) => {
    const val = e.target.value === "" ? null : clampScore(e.target.value, 0, 100);
    ui.draftConfig = { ...ui.draftConfig, batas_mahir: val };
    updateComputedDomInPlace();
  });

  document.getElementById("btnRcResetBounds")?.addEventListener("click", () => {
    const { scope } = resolveCurrentScope();
    ui.draftConfig = { ...ui.draftConfig, batas_layak: null, batas_mahir: null };
    syncReportDirtyFlag(scope);
    triggerRender();
  });

  // Weight inputs
  document.querySelectorAll("[data-rc-weight]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const key = inp.getAttribute("data-rc-weight");
      const val = inp.value === "" ? 0 : Math.max(0, Math.min(100, Number(inp.value) || 0));
      ui.draftConfig = { ...ui.draftConfig, [key]: val };
      updateComputedDomInPlace();
    });
  });

  document.getElementById("btnRcResetWeights")?.addEventListener("click", () => {
    const { scope } = resolveCurrentScope();
    ui.draftConfig = {
      ...ui.draftConfig,
      bobot_slm: 40,
      bobot_sts: 20,
      bobot_sas: 20,
      bobot_kehadiran: 10,
      bobot_sikap: 10,
      normalize_weights: false
    };
    syncReportDirtyFlag(scope);
    triggerRender();
  });

  document.getElementById("rcToggleNormalize")?.addEventListener("change", (e) => {
    const { scope } = resolveCurrentScope();
    ui.draftConfig = { ...ui.draftConfig, normalize_weights: Boolean(e.target.checked) };
    syncReportDirtyFlag(scope);
    triggerRender();
  });

  document.getElementById("rcTogglePreviewIncomplete")?.addEventListener("change", (e) => {
    const { scope } = resolveCurrentScope();
    const checked = Boolean(e.target.checked);
    ui.previewIncomplete = checked;
    ui.draftConfig = { ...ui.draftConfig, allow_partial_score: checked };
    syncReportDirtyFlag(scope);
    triggerRender();
  });

  document.getElementById("rcAttendanceMode")?.addEventListener("change", (e) => {
    const { scope } = resolveCurrentScope();
    ui.draftConfig = { ...ui.draftConfig, attendance_mode: e.target.value };
    syncReportDirtyFlag(scope);
    triggerRender();
  });

  // Attendance Override inline
  document.querySelectorAll("[data-rc-attendance]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const sid = inp.getAttribute("data-rc-attendance");
      const raw = inp.value.trim();
      const val = raw === "" ? null : clampScore(raw, 0, 100);
      ui.draftEntries[sid] = {
        ...(ui.draftEntries[sid] || {}),
        kehadiran_override: val
      };
      updateComputedDomInPlace();
    });
  });

  document.querySelectorAll("[data-rc-reset-att]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const { scope } = resolveCurrentScope();
      const sid = btn.getAttribute("data-rc-reset-att");
      ui.draftEntries[sid] = {
        ...(ui.draftEntries[sid] || {}),
        kehadiran_override: null
      };
      syncReportDirtyFlag(scope);
      triggerRender();
    });
  });

  // Sikap inline + keyboard navigation (Enter/ArrowUp/ArrowDown)
  const navInputs = Array.from(document.querySelectorAll('[data-rc-nav="sikap"]'));
  navInputs.forEach((inp) => {
    inp.addEventListener("input", () => {
      const sid = inp.getAttribute("data-rc-sikap");
      const raw = inp.value.trim();
      const val = raw === "" ? null : clampScore(raw, 0, 100);
      ui.draftEntries[sid] = {
        ...(ui.draftEntries[sid] || {}),
        sikap: val
      };
      updateComputedDomInPlace();
    });

    inp.addEventListener("keydown", (e) => {
      const rowIdx = Number(inp.getAttribute("data-row-idx"));
      if (e.key === "Enter" || e.key === "ArrowDown") {
        e.preventDefault();
        const next = document.querySelector(`[data-rc-nav="sikap"][data-row-idx="${rowIdx + 1}"]`);
        if (next) {
          next.focus();
          next.select?.();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = document.querySelector(`[data-rc-nav="sikap"][data-row-idx="${rowIdx - 1}"]`);
        if (prev) {
          prev.focus();
          prev.select?.();
        }
      }
    });
  });

  // Bulk Fill Sikap kosong
  document.getElementById("rcBulkSikapInput")?.addEventListener("input", (e) => {
    ui.bulkSikapValue = e.target.value;
  });

  document.getElementById("btnRcBulkFillSikap")?.addEventListener("click", () => {
    const { tahun, semester, kelas, mapel, scope } = resolveCurrentScope();
    const fillVal = clampScore(ui.bulkSikapValue, 0, 100);
    if (fillVal === null) {
      showToast("Masukkan angka nilai Sikap antara 0 sampai 100.", "warning");
      return;
    }
    const report = computeStudentReportData({
      kelas,
      mataPelajaran: mapel,
      semester,
      tahunPelajaran: tahun,
      configOverride: ui.draftConfig,
      draftEntries: ui.draftEntries,
      previewIncomplete: Boolean(ui.previewIncomplete)
    });
    const { nextDraft, updatedCount } = bulkFillEmptySikapEntries({
      rows: report.rows,
      draftEntries: ui.draftEntries,
      fillValue: fillVal
    });
    ui.draftEntries = nextDraft;
    if (updatedCount > 0) {
      syncReportDirtyFlag(scope);
      showToast(`${updatedCount} kolom Sikap yang masih kosong diisi ${fillVal}. Klik Simpan Perubahan untuk menyimpan.`, "success");
      triggerRender();
    } else {
      showToast("Semua kolom Sikap murid sudah terisi.", "info");
    }
  });

  // NISN / NIS inline optional inputs (hanya aktif saat Data Murid masih kosong)
  const bindIdentityInline = (selector, fieldName) => {
    document.querySelectorAll(selector).forEach((inp) => {
      inp.addEventListener("input", () => {
        const { scope } = resolveCurrentScope();
        const sid = inp.getAttribute(fieldName === "nisn" ? "data-rc-nisn" : "data-rc-nis");
        if (!sid) return;
        const origVal = inp.getAttribute("data-rc-orig") || "";
        if (!ui.baselineIdentities[sid]) ui.baselineIdentities[sid] = {};
        if (!(fieldName in ui.baselineIdentities[sid])) {
          ui.baselineIdentities[sid][fieldName] = origVal;
        }
        ui.draftIdentities[sid] = {
          ...(ui.draftIdentities[sid] || {}),
          [fieldName]: cleanIdentityCode(inp.value)
        };
        syncReportDirtyFlag(scope);
        const dirtySlot = document.querySelector("[data-rc-dirty-slot]");
        if (dirtySlot) dirtySlot.innerHTML = renderDirtyPillHtml(ui.dirty);
      });
    });
  };
  bindIdentityInline("[data-rc-nisn]", "nisn");
  bindIdentityInline("[data-rc-nis]", "nis");

  // Save All Changes
  document.getElementById("btnRcSaveAll")?.addEventListener("click", async () => {
    const { tahun, semester, kelas, mapel, scope } = resolveCurrentScope();
    if (!kelas || !mapel) {
      showToast("Pilih Kelas dan Mata Pelajaran terlebih dahulu.", "warning");
      return;
    }

    ui.saving = true;
    triggerRender();

    try {
      const cfgToSave = {
        ...ui.draftConfig,
        tahun_pelajaran: tahun,
        semester,
        kelas,
        mata_pelajaran: mapel,
        allow_partial_score: Boolean(ui.previewIncomplete)
      };
      const resCfg = await saveReportCardConfig(cfgToSave);
      const resEnt = await saveReportCardEntriesBatch({
        tahunPelajaran: tahun,
        semester,
        kelas,
        mataPelajaran: mapel,
        entriesMap: ui.draftEntries
      });

      const identityUpdates = [];
      Object.entries(ui.draftIdentities || {}).forEach(([sid, fields]) => {
        if (!fields || typeof fields !== "object") return;
        const base = ui.baselineIdentities?.[sid] || { nisn: "", nis: "" };
        const patch = { student_id: sid };
        let changed = false;
        if ("nisn" in fields && cleanIdentityCode(fields.nisn) !== cleanIdentityCode(base.nisn)) {
          patch.nisn = cleanIdentityCode(fields.nisn);
          changed = true;
        }
        if ("nis" in fields && cleanIdentityCode(fields.nis) !== cleanIdentityCode(base.nis)) {
          patch.nis = cleanIdentityCode(fields.nis);
          changed = true;
        }
        if (changed) identityUpdates.push(patch);
      });

      let identityOk = true;
      if (identityUpdates.length > 0) {
        const resId = await saveStudentIdentityFieldsBatch({
          supabaseClient: getSupabaseClient(),
          studentsList: state.data.students,
          updates: identityUpdates
        });
        identityOk = resId.savedToStudents > 0 || !resId.error;
      }

      resetReportDraftFromSaved(scope, ui);
      ui.lastSavedAt = new Date().toISOString();

      if (resCfg.syncedRemote && resEnt.syncedRemote && identityOk) {
        showToast("Laporan Hasil Belajar berhasil disimpan ke server SAPA.", "success");
      } else {
        showToast(
          "Perubahan tersimpan di perangkat (lokal). Sinkronisasi server akan menyusul saat tabel/koneksi siap.",
          "warning"
        );
      }
    } finally {
      ui.saving = false;
      triggerRender();
    }
  });

  // Export & Preview buttons
  const getExportParams = () => {
    const { tahun, semester, kelas, mapel } = resolveCurrentScope();
    return {
      tahunPelajaran: tahun,
      semester,
      kelas,
      mataPelajaran: mapel,
      configOverride: ui.draftConfig,
      draftEntries: ui.draftEntries,
      draftIdentities: ui.draftIdentities,
      previewIncomplete: Boolean(ui.previewIncomplete)
    };
  };

  document.getElementById("btnRcPreviewPrint")?.addEventListener("click", () => {
    const params = getExportParams();
    if (typeof openDocumentPreview === "function") {
      openDocumentPreview("student_report", params);
      return;
    }
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "student_report",
      paperSize: "a4",
      params
    };
    triggerRender();
  });
  document.getElementById("btnRcExportXlsx")?.addEventListener("click", () => {
    exportStudentReportExcel(getExportParams());
  });
  document.getElementById("btnRcExportPdf")?.addEventListener("click", () => {
    exportStudentReportPdf(getExportParams());
  });
  document.getElementById("btnRcExportDocx")?.addEventListener("click", () => {
    exportStudentReportDocx(getExportParams());
  });
}
