import { state, triggerRender } from "../state/store.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { escapeHtml, showToast, formatIndonesianFullDate } from "../utils/formatters.js";
import { getAllowedClasses } from "../utils/permissions.js";
import { fetchAllData } from "../services/dataService.js";
import { cleanIdentityCode, saveStudentIdentityFieldsBatch } from "../utils/reportKeys.js";
import {
  exportReportLedgerExcel,
  exportReportLedgerPdf,
  exportReportLedgerDocx
} from "../services/exportService.js";
import {
  computeReportLedgerData,
  getLedgerConfig,
  getSavedLedgerOverridesMapForScope,
  buildLedgerBaselineSnapshot,
  isLedgerDirty,
  saveLedgerConfig,
  saveLedgerOverridesBatch,
  buildLedgerScopeKey
} from "../utils/reportLedger.js";
import { normalizeSemesterKey, normalizeSemesterTitle } from "../utils/reportCard.js";

function formatAvg1(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "-";
  return Number(val).toFixed(1).replace(".", ",");
}

function getAvailableAcademicYears() {
  const years = new Set(["2026/2027", "2025/2026", "2024/2025"]);
  (state.data.assessments || []).forEach((a) => {
    if (a?.tahun_pelajaran) years.add(String(a.tahun_pelajaran).trim());
  });
  (state.data.report_card_ledger_configs || []).forEach((c) => {
    if (c?.tahun_pelajaran) years.add(String(c.tahun_pelajaran).trim());
  });
  return Array.from(years).sort((a, b) => b.localeCompare(a));
}

function getLedgerUiState() {
  if (!state.modals) state.modals = {};
  if (!state.modals.reportLedgerUi) {
    state.modals.reportLedgerUi = {
      scopeKey: "",
      loadedSyncAt: null,
      baselineSnapshot: "",
      draftConfig: null,
      draftOverrides: {},
      dirty: false,
      saving: false,
      refreshing: false,
      lastSavedAt: null,
      metaPanelOpen: false
    };
  }
  return state.modals.reportLedgerUi;
}

function getMergedEffectiveOverridesMap(scope, draftOverrides = {}) {
  const saved = getSavedLedgerOverridesMapForScope(scope);
  const merged = { ...saved };
  Object.entries(draftOverrides || {}).forEach(([sid, val]) => {
    if (!sid || !val) return;
    merged[sid] = {
      ...(merged[sid] || {}),
      ...val
    };
  });
  return merged;
}

function syncLedgerDirtyFlag(scope) {
  const ui = getLedgerUiState();
  const merged = getMergedEffectiveOverridesMap(scope, ui.draftOverrides);
  ui.dirty = isLedgerDirty(ui.baselineSnapshot, {
    config: ui.draftConfig,
    overridesMap: merged
  });
  return ui.dirty;
}

function resetLedgerDraftFromSaved(scope, ui) {
  const cfg = getLedgerConfig(scope);
  const savedOv = getSavedLedgerOverridesMapForScope(scope);
  ui.scopeKey = buildLedgerScopeKey(scope);
  ui.loadedSyncAt = state.lastSyncAt || null;
  ui.draftConfig = { ...cfg };
  ui.draftOverrides = {};
  ui.baselineSnapshot = buildLedgerBaselineSnapshot({
    config: cfg,
    overridesMap: savedOv
  });
  ui.dirty = false;
}

function resolveLedgerScope() {
  const allowedClasses = getAllowedClasses();
  const years = getAvailableAcademicYears();

  let tahun = state.filters.ledgerTahun || years[0] || "2026/2027";
  if (!years.includes(tahun)) years.unshift(tahun);
  let semester = normalizeSemesterKey(state.filters.ledgerSemester || "1 (Ganjil)");
  let kelas = state.filters.ledgerClass || "";
  if (!kelas || !allowedClasses.includes(kelas)) {
    kelas = allowedClasses[0] || "";
  }

  state.filters.ledgerTahun = tahun;
  state.filters.ledgerSemester = semester;
  state.filters.ledgerClass = kelas;

  const scope = { tahunPelajaran: tahun, semester, kelas };
  const scopeKey = buildLedgerScopeKey(scope);
  const ui = getLedgerUiState();

  const needsInitialHydration = !ui.draftConfig || ui.scopeKey !== scopeKey;
  const needsPostSyncRefresh =
    !ui.dirty && state.lastSyncAt && ui.loadedSyncAt !== state.lastSyncAt;

  if (needsInitialHydration || needsPostSyncRefresh) {
    resetLedgerDraftFromSaved(scope, ui);
  }

  return { tahun, semester, kelas, scope, scopeKey, allowedClasses, years };
}

function renderLedgerDirtyPillHtml(isDirty) {
  if (!isDirty) return "";
  return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">● Perubahan belum disimpan</span>`;
}

export function renderReportLedgerPage() {
  const { tahun, semester, kelas, allowedClasses, years } = resolveLedgerScope();
  const ui = getLedgerUiState();
  const isInitialLoading = Boolean(state.syncing && !state.lastSyncAt && state.data.students.length === 0);

  const ledger = computeReportLedgerData({
    kelas,
    semester,
    tahunPelajaran: tahun,
    configOverride: ui.draftConfig,
    draftOverrides: ui.draftOverrides
  });

  const cfg = ledger.config;
  const subCols = ledger.subjectCols;
  const semTitle = normalizeSemesterTitle(semester);
  const lastSavedText = ui.lastSavedAt
    ? new Date(ui.lastSavedAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    : cfg.updated_at
      ? new Date(cfg.updated_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
      : null;

  const tglCetakLabel = cfg.tanggal_cetak_iso
    ? formatIndonesianFullDate(cfg.tanggal_cetak_iso)
    : formatIndonesianFullDate(new Date());

  return `
    <div class="space-y-4">
      <!-- Toolbar Kontrol & Filter -->
      <div class="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 space-y-4 no-print">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h2 class="text-lg font-extrabold text-slate-900">Rekap Nilai Rapor (Leger Kelas)</h2>
              <span data-rl-dirty-slot>${renderLedgerDirtyPillHtml(ui.dirty)}</span>
              ${
                lastSavedText && !ui.dirty
                  ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Tersimpan ${escapeHtml(lastSavedText)}</span>`
                  : ""
              }
            </div>
            <p class="text-xs text-slate-500 mt-0.5">Nilai tiap mata pelajaran tersinkron otomatis dari <strong>Laporan Hasil Belajar Murid</strong> (read-only). Ketidakhadiran mendukung input manual terisolasi tanpa mengubah nilai mapel maupun absensi harian.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button id="btnRlRefresh" type="button" ${ui.refreshing || state.syncing ? "disabled" : ""} class="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
              <i data-lucide="refresh-cw" class="w-3.5 h-3.5 ${ui.refreshing || state.syncing ? "animate-spin" : ""}"></i> ${ui.refreshing ? "Memuat..." : "Segarkan Data"}
            </button>
            <button id="btnRlToggleMeta" type="button" class="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
              <i data-lucide="sliders-horizontal" class="w-3.5 h-3.5"></i> Metadata Cetak
            </button>
            <button id="btnRlSaveAll" type="button" ${ui.saving ? "disabled" : ""} class="sapa-rc-btn-primary px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition">
              <i data-lucide="save" class="w-3.5 h-3.5"></i> ${ui.saving ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-end justify-between gap-3">
          <div class="flex flex-wrap items-end gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Tahun Pelajaran</label>
              <select id="rlFilterTahun" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white min-w-[130px]">
                ${years.map((y) => `<option value="${escapeHtml(y)}" ${y === tahun ? "selected" : ""}>${escapeHtml(y)}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Semester</label>
              <select id="rlFilterSemester" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white min-w-[160px]">
                <option value="1 (Ganjil)" ${semester.includes("1") ? "selected" : ""}>Semester 1 (GANJIL)</option>
                <option value="2 (Genap)" ${semester.includes("2") ? "selected" : ""}>Semester 2 (GENAP)</option>
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Kelas</label>
              <select id="rlFilterKelas" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white min-w-[140px]">
                ${
                  allowedClasses.length === 0
                    ? `<option value="">Belum ada kelas</option>`
                    : allowedClasses.map((k) => `<option value="${escapeHtml(k)}" ${k === kelas ? "selected" : ""}>${escapeHtml(k)}</option>`).join("")
                }
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Dasar Ranking</label>
              <div class="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-0.5 sapa-rl-rank-group">
                <button type="button" data-rl-rank-basis="rata_rata" class="px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                  cfg.rank_basis === "rata_rata"
                    ? "sapa-rl-rank-active bg-[#2563EB] text-white shadow-xs"
                    : "sapa-rl-rank-inactive bg-transparent text-slate-700 hover:text-slate-900 hover:bg-slate-200/70"
                }">Rata-rata</button>
                <button type="button" data-rl-rank-basis="jumlah" class="px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                  cfg.rank_basis === "jumlah"
                    ? "sapa-rl-rank-active bg-[#2563EB] text-white shadow-xs"
                    : "sapa-rl-rank-inactive bg-transparent text-slate-700 hover:text-slate-900 hover:bg-slate-200/70"
                }">Jumlah</button>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button id="btnRlPreviewPrint" type="button" class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="printer" class="w-3.5 h-3.5"></i> Pratinjau &amp; Cetak
            </button>
            <button id="btnRlExportXlsx" type="button" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1">
              <i data-lucide="file-spreadsheet" class="w-3.5 h-3.5"></i> XLSX
            </button>
            <button id="btnRlExportPdf" type="button" class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1">
              <i data-lucide="file-text" class="w-3.5 h-3.5"></i> PDF
            </button>
            <button id="btnRlExportDocx" type="button" class="px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1">
              <i data-lucide="file-type-2" class="w-3.5 h-3.5"></i> DOCX
            </button>
          </div>
        </div>

        <!-- Panel Sunting Metadata Cetak -->
        <div id="rlMetaPanel" class="${ui.metaPanelOpen ? "grid " : "hidden "}p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">Nama Sekolah (Kop)</label>
            <input type="text" data-rl-meta="school_label" value="${escapeHtml(cfg.school_label)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white font-semibold" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">Label Kelas Cetak</label>
            <input type="text" data-rl-meta="kelas_label" value="${escapeHtml(cfg.kelas_label)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white font-semibold" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">Nama Kepala Sekolah</label>
            <input type="text" data-rl-meta="nama_kepsek" value="${escapeHtml(cfg.nama_kepsek)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">NIP Kepala Sekolah</label>
            <input type="text" data-rl-meta="nip_kepsek" value="${escapeHtml(cfg.nip_kepsek)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">Jabatan Wali Kelas</label>
            <input type="text" data-rl-meta="jabatan_wali" value="${escapeHtml(cfg.jabatan_wali)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">Nama Wali Kelas</label>
            <input type="text" data-rl-meta="nama_wali" value="${escapeHtml(cfg.nama_wali)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">NIP Wali Kelas</label>
            <input type="text" data-rl-meta="nip_wali" value="${escapeHtml(cfg.nip_wali)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">Tempat Cetak</label>
              <input type="text" data-rl-meta="tempat_cetak" value="${escapeHtml(cfg.tempat_cetak)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">Tanggal Cetak</label>
              <input type="date" data-rl-meta="tanggal_cetak_iso" value="${escapeHtml(cfg.tanggal_cetak_iso)}" class="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
            </div>
          </div>
        </div>
      </div>

      ${
        isInitialLoading
          ? `<div class="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-8 text-center text-xs font-semibold text-slate-500">Memuat data Rekap Nilai Rapor dari server SAPA...</div>`
          : ""
      }

      <!-- Lembar Leger Nilai Rapor (REKAP Nilai Rapor_2.xlsx Layout) -->
      <div id="rlPrintableSheet" class="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-6 space-y-4">
        <div class="text-center space-y-0.5">
          <div class="text-sm sm:text-base font-extrabold tracking-wide text-slate-900 uppercase">LEGER NILAI RAPOR MURID</div>
          <div class="text-xs sm:text-sm font-bold text-slate-800 uppercase">SEMESTER ${escapeHtml(semTitle)}</div>
          <div class="text-xs sm:text-sm font-bold text-slate-800 uppercase">TAHUN PELAJARAN ${escapeHtml(tahun)}</div>
        </div>

        <div class="text-xs font-semibold text-slate-800 space-y-0.5 pt-1">
          <div><span class="inline-block w-20 font-bold">SEKOLAH</span> : ${escapeHtml(cfg.school_label)}</div>
          <div><span class="inline-block w-20 font-bold">Kelas</span> : ${escapeHtml(cfg.kelas_label || kelas)}</div>
        </div>

        <div class="w-full overflow-x-auto rounded-xl border border-slate-400">
          <table class="w-full border-collapse text-xs sapa-rl-table">
            <thead>
              <tr class="sapa-rl-header text-[11px] font-extrabold text-slate-900 text-center uppercase">
                <th rowspan="3" class="border border-slate-400 px-2 py-2 w-9">NO</th>
                <th rowspan="3" class="border border-slate-400 px-2.5 py-2 text-left min-w-[180px]">NAMA SISWA</th>
                <th rowspan="3" class="border border-slate-400 px-2 py-2 min-w-[85px]">NISN</th>
                <th rowspan="3" class="border border-slate-400 px-2 py-2 min-w-[65px]">NIS</th>
                <th colspan="${subCols.length + 2}" class="border border-slate-400 px-2 py-1.5">MATA PELAJARAN</th>
                <th colspan="3" rowspan="2" class="border border-slate-400 px-2 py-1.5">Ketidakhadiran</th>
                <th rowspan="3" class="border border-slate-400 px-2 py-2 w-14">RANK</th>
              </tr>
              <tr class="sapa-rl-header text-[11px] font-extrabold text-slate-900 text-center uppercase">
                ${subCols.map((c) => `<th rowspan="2" class="border border-slate-400 px-2 py-1.5 min-w-[56px]" title="${escapeHtml(c.full)}">${escapeHtml(c.code)}</th>`).join("")}
                <th rowspan="2" class="border border-slate-400 px-2 py-1.5 min-w-[66px]">JUMLAH</th>
                <th rowspan="2" class="border border-slate-400 px-2 py-1.5 min-w-[74px]">RATA-RATA</th>
              </tr>
              <tr class="sapa-rl-header text-[10px] font-bold text-slate-900 text-center">
                <th class="border border-slate-400 px-1.5 py-1 min-w-[54px]">Sakit</th>
                <th class="border border-slate-400 px-1.5 py-1 min-w-[54px]">Izin</th>
                <th class="border border-slate-400 px-1.5 py-1 min-w-[54px]">Alpa</th>
              </tr>
            </thead>
            <tbody>
              ${
                ledger.rows.length === 0
                  ? `<tr><td colspan="${9 + subCols.length}" class="border border-slate-400 px-4 py-8 text-center text-slate-500 font-semibold">Belum ada murid aktif pada kelas ${escapeHtml(kelas || "-")}.</td></tr>`
                  : ledger.rows
                      .map((r) => {
                        const noDataBadge = !r.autoAbsence?.hasData && !r.isAbsOverride;
                        return `
                          <tr class="hover:bg-slate-50/70 transition-colors">
                            <td class="border border-slate-400 px-2 py-1.5 text-center font-semibold text-slate-700">${r.no}</td>
                            <td class="border border-slate-400 px-2.5 py-1.5 font-semibold text-slate-900 whitespace-nowrap">${escapeHtml(r.namaLengkap)}</td>
                            <td class="border border-slate-400 px-1.5 py-1 text-center font-mono text-[11px] text-slate-700">
                              ${
                                r.hasMasterNisn
                                  ? `<span title="Tersinkron dari Data Murid" class="font-semibold text-slate-700">${escapeHtml(r.nisn)}</span>`
                                  : `<input type="text" inputmode="numeric" data-rl-id="${escapeHtml(r.studentId)}" data-rl-field="nisn_override" value="${escapeHtml(r.nisn)}" placeholder="-" title="Opsional: isi NISN murid lalu Simpan Perubahan agar otomatis tersinkron ke Data Murid & Laporan" class="w-24 px-1 py-0.5 rounded border border-slate-300/80 hover:border-slate-400 focus:border-[#2563EB] bg-white/90 text-center text-[11px] font-mono text-slate-900" />`
                              }
                            </td>
                            <td class="border border-slate-400 px-1.5 py-1 text-center font-mono text-[11px] text-slate-700">
                              ${
                                r.hasMasterNis
                                  ? `<span title="Tersinkron dari Data Murid" class="font-semibold text-slate-700">${escapeHtml(r.nis)}</span>`
                                  : `<input type="text" inputmode="numeric" data-rl-id="${escapeHtml(r.studentId)}" data-rl-field="nis_override" value="${escapeHtml(r.nis)}" placeholder="-" title="Opsional: isi NIS murid lalu Simpan Perubahan agar otomatis tersinkron ke Data Murid & Laporan" class="w-20 px-1 py-0.5 rounded border border-slate-300/80 hover:border-slate-400 focus:border-[#2563EB] bg-white/90 text-center text-[11px] font-mono text-slate-900" />`
                              }
                            </td>
                            ${subCols
                              .map((col) => {
                                const val = r.scores[col.code];
                                const det = r.scoreDetails[col.code];
                                const tip =
                                  val !== null
                                    ? `${col.full}: Nilai Rapor = ${val} (SLM:${det?.avgSlm ?? "-"}, STS:${det?.sts ?? "-"}, SAS:${det?.sas ?? "-"}, Hadir:${det?.kehadiran ?? "-"}, Sikap:${det?.sikap ?? "-"})`
                                    : det?.error
                                      ? `${col.full}: ${det.error}`
                                      : det?.missingComponents?.length
                                        ? `${col.full} — Belum lengkap: ${det.missingComponents.join(", ")}`
                                        : `${col.full} — Belum lengkap`;
                                return `<td title="${escapeHtml(tip)}" data-rl-score="${escapeHtml(r.studentId)}:${escapeHtml(col.code)}" class="border border-slate-400 px-2 py-1.5 text-center font-semibold ${val !== null ? "text-slate-900" : "text-slate-400"}">${val !== null ? escapeHtml(String(val)) : "-"}</td>`;
                              })
                              .join("")}
                            <td data-rl-jumlah="${escapeHtml(r.studentId)}" class="border border-slate-400 px-2 py-1.5 text-center font-extrabold text-slate-900 bg-slate-50/50">${r.jumlah !== null ? escapeHtml(String(r.jumlah)) : "-"}</td>
                            <td data-rl-rata="${escapeHtml(r.studentId)}" class="border border-slate-400 px-2 py-1.5 text-center font-extrabold text-slate-900 bg-slate-50/50">${r.rataRata !== null ? escapeHtml(formatAvg1(r.rataRata)) : "-"}</td>
                            <td class="border border-slate-400 px-1 py-1 text-center">
                              <input type="number" min="0" step="1" data-rl-id="${escapeHtml(r.studentId)}" data-rl-field="sakit_override" value="${escapeHtml(String(r.sakit))}" class="w-12 px-1 py-0.5 rounded border ${r.isAbsOverride ? "border-purple-400 bg-purple-50" : "border-slate-300 bg-white"} text-center text-xs font-bold text-slate-900" />
                            </td>
                            <td class="border border-slate-400 px-1 py-1 text-center">
                              <input type="number" min="0" step="1" data-rl-id="${escapeHtml(r.studentId)}" data-rl-field="izin_override" value="${escapeHtml(String(r.izin))}" class="w-12 px-1 py-0.5 rounded border ${r.isAbsOverride ? "border-purple-400 bg-purple-50" : "border-slate-300 bg-white"} text-center text-xs font-bold text-slate-900" />
                            </td>
                            <td class="border border-slate-400 px-1 py-1 text-center">
                              <div class="inline-flex items-center gap-0.5">
                                <input type="number" min="0" step="1" data-rl-id="${escapeHtml(r.studentId)}" data-rl-field="alpa_override" value="${escapeHtml(String(r.alpa))}" class="w-12 px-1 py-0.5 rounded border ${r.isAbsOverride ? "border-purple-400 bg-purple-50" : "border-slate-300 bg-white"} text-center text-xs font-bold text-slate-900" />
                                ${
                                  r.isAbsOverride
                                    ? `<button type="button" data-rl-reset-abs="${escapeHtml(r.studentId)}" title="Reset ke Otomatis dari Absensi Murid (S:${r.autoAbsence.sakit}, I:${r.autoAbsence.izin}, A:${r.autoAbsence.alpa})" class="px-1 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 text-[10px] font-bold no-print">↺</button>`
                                    : ""
                                }
                              </div>
                              ${
                                noDataBadge
                                  ? `<div class="text-[9px] text-slate-400 leading-none mt-0.5 no-print">Belum ada data</div>`
                                  : r.isAbsOverride
                                    ? `<div class="text-[9px] text-purple-700 font-semibold leading-none mt-0.5 no-print">Manual</div>`
                                    : ""
                              }
                            </td>
                            <td data-rl-rank="${escapeHtml(r.studentId)}" class="border border-slate-400 px-2 py-1.5 text-center font-extrabold text-slate-900">${r.rank !== null ? r.rank : "-"}</td>
                          </tr>`;
                      })
                      .join("")
              }
            </tbody>
            <tfoot>
              <tr class="sapa-rl-header font-extrabold text-xs text-slate-900">
                <td colspan="4" class="border border-slate-400 px-3 py-2 text-center uppercase">RATA-RATA</td>
                ${subCols
                  .map(
                    (col) =>
                      `<td data-rl-foot-sub="${escapeHtml(col.code)}" class="border border-slate-400 px-2 py-2 text-center">${escapeHtml(formatAvg1(ledger.footer.subjects[col.code]))}</td>`
                  )
                  .join("")}
                <td data-rl-foot-jumlah title="Rata-rata Jumlah Kelas" class="border border-slate-400 px-2 py-2 text-center">${escapeHtml(formatAvg1(ledger.footer.jumlahAvg))}</td>
                <td data-rl-foot-rata title="Rata-rata Kelas" class="border border-slate-400 px-2 py-2 text-center">${escapeHtml(formatAvg1(ledger.footer.rataRataAvg))}</td>
                <td data-rl-foot-sakit title="Total Sakit Kelas" class="border border-slate-400 px-2 py-2 text-center">${ledger.footer.sakitSum}</td>
                <td data-rl-foot-izin title="Total Izin Kelas" class="border border-slate-400 px-2 py-2 text-center">${ledger.footer.izinSum}</td>
                <td data-rl-foot-alpa title="Total Alpa Kelas" class="border border-slate-400 px-2 py-2 text-center">${ledger.footer.alpaSum}</td>
                <td class="border border-slate-400 px-2 py-2 text-center"></td>
              </tr>
            </tfoot>
          </table>
        </div>

        <!-- Tanda Tangan Resmi -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-3 text-xs text-slate-800">
          <div class="sm:text-left">
            <div class="text-slate-500">Mengetahui,</div>
            <div class="font-bold">Kepala Sekolah</div>
            <div class="h-14"></div>
            <div class="font-extrabold underline">${escapeHtml(cfg.nama_kepsek || "______________________")}</div>
            <div>NIP. ${escapeHtml(cfg.nip_kepsek || "-")}</div>
          </div>
          <div class="sm:text-right">
            <div>${escapeHtml(cfg.tempat_cetak || "Banda Aceh")}, ${escapeHtml(tglCetakLabel)}</div>
            <div class="font-bold">${escapeHtml(cfg.jabatan_wali || `Wali ${cfg.kelas_label || kelas}`)}</div>
            <div class="h-14"></div>
            <div class="font-extrabold underline">${escapeHtml(cfg.nama_wali || "______________________")}</div>
            <div>NIP. ${escapeHtml(cfg.nip_wali || "-")}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function updateLedgerDomInPlace() {
  const { tahun, semester, kelas, scope } = resolveLedgerScope();
  const ui = getLedgerUiState();
  syncLedgerDirtyFlag(scope);

  const ledger = computeReportLedgerData({
    kelas,
    semester,
    tahunPelajaran: tahun,
    configOverride: ui.draftConfig,
    draftOverrides: ui.draftOverrides
  });

  const dirtySlot = document.querySelector("[data-rl-dirty-slot]");
  if (dirtySlot) dirtySlot.innerHTML = renderLedgerDirtyPillHtml(ui.dirty);

  ledger.rows.forEach((r) => {
    const rk = document.querySelector(`[data-rl-rank="${CSS.escape(r.studentId)}"]`);
    if (rk) rk.textContent = r.rank !== null ? String(r.rank) : "-";
  });

  const fs = document.querySelector("[data-rl-foot-sakit]");
  if (fs) fs.textContent = String(ledger.footer.sakitSum);
  const fi = document.querySelector("[data-rl-foot-izin]");
  if (fi) fi.textContent = String(ledger.footer.izinSum);
  const fa = document.querySelector("[data-rl-foot-alpa]");
  if (fa) fa.textContent = String(ledger.footer.alpaSum);
}

export function bindReportLedgerEvents(opts = {}) {
  const { openDocumentPreview } = opts || {};
  const ui = getLedgerUiState();

  const confirmLeave = () => {
    if (!ui.dirty) return true;
    return window.confirm("Ada perubahan yang belum disimpan. Lanjutkan tanpa menyimpan?");
  };

  document.getElementById("rlFilterTahun")?.addEventListener("change", (e) => {
    if (!confirmLeave()) {
      e.target.value = state.filters.ledgerTahun;
      return;
    }
    state.filters.ledgerTahun = e.target.value;
    if (state._periodFilterTouched) state._periodFilterTouched.ledger = true;
    ui.draftConfig = null;
    ui.dirty = false;
    triggerRender();
  });

  document.getElementById("rlFilterSemester")?.addEventListener("change", (e) => {
    if (!confirmLeave()) {
      e.target.value = state.filters.ledgerSemester;
      return;
    }
    state.filters.ledgerSemester = e.target.value;
    if (state._periodFilterTouched) state._periodFilterTouched.ledger = true;
    ui.draftConfig = null;
    ui.dirty = false;
    triggerRender();
  });

  document.getElementById("rlFilterKelas")?.addEventListener("change", (e) => {
    if (!confirmLeave()) {
      e.target.value = state.filters.ledgerClass;
      return;
    }
    state.filters.ledgerClass = e.target.value;
    ui.draftConfig = null;
    ui.dirty = false;
    triggerRender();
  });

  document.querySelectorAll("[data-rl-rank-basis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const { scope } = resolveLedgerScope();
      const basis = btn.getAttribute("data-rl-rank-basis");
      ui.draftConfig = { ...ui.draftConfig, rank_basis: basis === "jumlah" ? "jumlah" : "rata_rata" };
      syncLedgerDirtyFlag(scope);
      triggerRender();
    });
  });

  document.getElementById("btnRlToggleMeta")?.addEventListener("click", () => {
    ui.metaPanelOpen = !ui.metaPanelOpen;
    triggerRender();
  });

  document.querySelectorAll("[data-rl-meta]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const { scope } = resolveLedgerScope();
      const field = inp.getAttribute("data-rl-meta");
      ui.draftConfig = { ...ui.draftConfig, [field]: inp.value };
      syncLedgerDirtyFlag(scope);
      const dirtySlot = document.querySelector("[data-rl-dirty-slot]");
      if (dirtySlot) dirtySlot.innerHTML = renderLedgerDirtyPillHtml(ui.dirty);
    });
  });

  document.querySelectorAll("[data-rl-id][data-rl-field]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const sid = inp.getAttribute("data-rl-id");
      const field = inp.getAttribute("data-rl-field");
      const raw = inp.value;
      ui.draftOverrides[sid] = {
        ...(ui.draftOverrides[sid] || {}),
        [field]:
          field === "nisn_override" || field === "nis_override"
            ? cleanIdentityCode(raw)
            : raw.trim() === ""
              ? null
              : Math.max(0, Math.floor(Number(raw) || 0))
      };
      updateLedgerDomInPlace();
    });
  });

  document.querySelectorAll("[data-rl-reset-abs]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = btn.getAttribute("data-rl-reset-abs");
      const { tahun, semester, kelas, scope } = resolveLedgerScope();
      ui.draftOverrides[sid] = {
        ...(ui.draftOverrides[sid] || {}),
        sakit_override: null,
        izin_override: null,
        alpa_override: null
      };
      await saveLedgerOverridesBatch({
        tahunPelajaran: tahun,
        semester,
        kelas,
        overridesMap: { [sid]: ui.draftOverrides[sid] }
      });
      delete ui.draftOverrides[sid];
      syncLedgerDirtyFlag(scope);
      ui.lastSavedAt = new Date().toISOString();
      showToast("Ketidakhadiran murid dikembalikan ke perhitungan otomatis Absensi Murid.", "success");
      triggerRender();
    });
  });

  document.getElementById("btnRlRefresh")?.addEventListener("click", async () => {
    ui.refreshing = true;
    triggerRender();
    try {
      await fetchAllData(true, { background: false });
      const { scope } = resolveLedgerScope();
      if (!ui.dirty) {
        resetLedgerDraftFromSaved(scope, ui);
      }
    } finally {
      ui.refreshing = false;
      triggerRender();
    }
  });

  document.getElementById("btnRlSaveAll")?.addEventListener("click", async () => {
    const { tahun, semester, kelas, scope } = resolveLedgerScope();
    if (!kelas) {
      showToast("Pilih Kelas terlebih dahulu.", "warning");
      return;
    }
    ui.saving = true;
    triggerRender();
    try {
      const identityUpdates = [];
      const sanitizedOverridesMap = {};
      Object.entries(ui.draftOverrides || {}).forEach(([sid, ov]) => {
        if (!ov || typeof ov !== "object") return;
        const copy = { ...ov };
        const idPatch = { student_id: sid };
        let hasIdEdit = false;
        if ("nisn_override" in copy) {
          idPatch.nisn = cleanIdentityCode(copy.nisn_override);
          hasIdEdit = true;
        }
        if ("nis_override" in copy) {
          idPatch.nis = cleanIdentityCode(copy.nis_override);
          hasIdEdit = true;
        }
        if (hasIdEdit) identityUpdates.push(idPatch);
        sanitizedOverridesMap[sid] = copy;
      });

      let identityOk = true;
      if (identityUpdates.length > 0) {
        const resId = await saveStudentIdentityFieldsBatch({
          supabaseClient: getSupabaseClient(),
          studentsList: state.data.students,
          updates: identityUpdates
        });
        identityOk = resId.savedToStudents > 0 || !resId.error;
        if (resId.savedToStudents > 0 && resId.fallbackSaved === 0) {
          // Bersihkan nisn_override/nis_override agar tidak menumpuk duplikat karena sudah tersimpan di master Data Murid
          Object.values(sanitizedOverridesMap).forEach((ov) => {
            if ("nisn_override" in ov) ov.nisn_override = "";
            if ("nis_override" in ov) ov.nis_override = "";
          });
        }
      }

      const resCfg = await saveLedgerConfig({
        ...ui.draftConfig,
        tahun_pelajaran: tahun,
        semester,
        kelas
      });
      const resOv = await saveLedgerOverridesBatch({
        tahunPelajaran: tahun,
        semester,
        kelas,
        overridesMap: sanitizedOverridesMap
      });
      resetLedgerDraftFromSaved(scope, ui);
      ui.draftConfig = { ...resCfg.config };
      ui.lastSavedAt = new Date().toISOString();
      if (resCfg.syncedRemote && resOv.syncedRemote && identityOk) {
        showToast("Rekap Nilai Rapor berhasil disimpan ke server SAPA.", "success");
      } else {
        showToast("Perubahan tersimpan di perangkat (lokal). Sinkronisasi server akan menyusul saat siap.", "warning");
      }
    } finally {
      ui.saving = false;
      triggerRender();
    }
  });

  const getExportParams = () => {
    const { tahun, semester, kelas } = resolveLedgerScope();
    return {
      tahunPelajaran: tahun,
      semester,
      kelas,
      configOverride: ui.draftConfig,
      draftOverrides: ui.draftOverrides
    };
  };

  document.getElementById("btnRlPreviewPrint")?.addEventListener("click", () => {
    const params = getExportParams();
    if (typeof openDocumentPreview === "function") {
      openDocumentPreview("report_ledger", params);
      return;
    }
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "report_ledger",
      paperSize: "a4",
      orientation: "landscape",
      params
    };
    triggerRender();
  });

  document.getElementById("btnRlExportXlsx")?.addEventListener("click", () => {
    exportReportLedgerExcel(getExportParams());
  });
  document.getElementById("btnRlExportPdf")?.addEventListener("click", () => {
    exportReportLedgerPdf(getExportParams());
  });
  document.getElementById("btnRlExportDocx")?.addEventListener("click", () => {
    exportReportLedgerDocx(getExportParams());
  });
}
