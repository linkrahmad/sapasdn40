import { normalizeJenisSumatif } from "../lib/config.js";
import { state, triggerRender } from "../state/store.js";
import { navigateTo } from "../router/navigation.js";
import { escapeHtml, formatScoreNumber, showToast, matchesSemesterFilter, formatSemesterDisplayLabel } from "../utils/formatters.js";
import { getAllowedClasses, getAllowedAssessmentsForStaff, isAssessmentForClass, getSubjectShortLabel } from "../utils/permissions.js";
import {
  exportRekapExcel,
  exportTableToPdf,
  exportTableToDocx,
  exportSasRekapExcel,
  exportSasRekapPdf,
  exportSasRekapDocx
} from "../services/exportService.js";
import {
  getClassKktpConfig,
  getDefaultClassKktpConfig,
  validateKktpConfig,
  saveClassKktpConfig,
  getAvailableSasSubjects,
  computeSasRekapData
} from "../utils/sasRekap.js";
import { renderStudentReportPage, bindStudentReportEvents } from "./StudentReportPage.js";
import { renderReportLedgerPage, bindReportLedgerEvents } from "./ReportCardLedgerPage.js";

function getActiveRekapMode() {
  const m = state.activeMenu;
  if (m === "rekap_sts") return "sts";
  if (m === "rekap_sas_pkg") return "sas_pkg";
  if (m === "rekap_sas") return "sas";
  if (m === "rekap_other") return "other";
  if (m === "rekap_report") return "report";
  if (m === "rekap_ledger") return "ledger";
  return "slm";
}

function getJenisLabelForMode(mode) {
  if (mode === "slm") return "Sumatif Lingkup Materi";
  if (mode === "sts") return "Sumatif Tengah Semester";
  if (mode === "sas_pkg") return "Sumatif Akhir Semester";
  if (mode === "other") return "Lainnya";
  return "Sumatif Akhir Semester";
}

export function renderRekapPage() {
  const allowedClasses = getAllowedClasses();
  const mode = getActiveRekapMode();

  if (!state.filters.rekapClass || !allowedClasses.includes(state.filters.rekapClass)) {
    state.filters.rekapClass = allowedClasses[0] || "";
  }
  if (!state.filters.sasClass || !allowedClasses.includes(state.filters.sasClass)) {
    state.filters.sasClass = allowedClasses[0] || "";
  }

  const tabs = [
    { id: "rekap_slm", label: "Sumatif Lingkup Materi", active: mode === "slm" },
    { id: "rekap_sts", label: "Sumatif Tengah Semester", active: mode === "sts" },
    { id: "rekap_sas_pkg", label: "Sumatif Akhir Semester", active: mode === "sas_pkg" },
    { id: "rekap_other", label: "Rekap Khusus / Remedial", active: mode === "other" },
    { id: "rekap_sas", label: "Laporan Sumatif Akhir", active: mode === "sas" },
    { id: "rekap_report", label: "Laporan Hasil Belajar Murid", active: mode === "report" },
    { id: "rekap_ledger", label: "Rekap Nilai Rapor", active: mode === "ledger" }
  ];

  let bodyHtml = "";
  if (mode === "ledger") {
    bodyHtml = renderReportLedgerPage();
  } else if (mode === "report") {
    bodyHtml = renderStudentReportPage();
  } else if (mode === "sas") {
    bodyHtml = renderSasRekapTab(allowedClasses);
  } else {
    bodyHtml = renderPackageRekapTab(allowedClasses, getJenisLabelForMode(mode));
  }

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900">Rekap Nilai</h2>
          <p class="text-xs sm:text-sm text-slate-500">Rekapitulasi nilai per kategori asesmen dan Laporan Hasil Belajar Murid.</p>
        </div>
        <div class="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-2xl">
          ${tabs
            .map(
              (t) => `
            <button type="button" data-rekap-submenu="${t.id}" class="px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                t.active ? "bg-[#0B192C] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
              }">${escapeHtml(t.label)}</button>`
            )
            .join("")}
        </div>
      </div>

      ${bodyHtml}
    </div>
  `;
}

function getFilteredPackageAssessments(jenisLabel, kelas, semester = "ALL") {
  const allowedAsms = getAllowedAssessmentsForStaff();
  return allowedAsms.filter(
    (a) =>
      normalizeJenisSumatif(a.jenis_sumatif) === jenisLabel &&
      isAssessmentForClass(a, kelas) &&
      matchesSemesterFilter(a.semester, semester)
  );
}

function renderPackageRekapTab(allowedClasses, jenisLabel) {
  const kelas = state.filters.rekapClass;
  const semester = state.filters.rekapPackageSemester || "ALL";
  const filteredAsms = getFilteredPackageAssessments(jenisLabel, kelas, semester);
  if (!state.filters.rekapAssessmentId || !filteredAsms.some((a) => String(a.id) === String(state.filters.rekapAssessmentId))) {
    state.filters.rekapAssessmentId = filteredAsms[0]?.id || "";
  }

  const asmId = state.filters.rekapAssessmentId;
  const asm = filteredAsms.find((a) => String(a.id) === String(asmId));
  const kktp = asm ? Number(asm.kktp || getClassKktpConfig(kelas, asm.mata_pelajaran).kktp || 75) : 75;
  const students = state.data.students.filter((s) => s.kelas === kelas);

  return `
    <div class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-xs sm:text-sm text-slate-500">Rekap <strong>${escapeHtml(jenisLabel)}</strong> &bull; Acuan KKTP: <strong>${kktp}</strong></p>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="btn-export-rekap-excel" class="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
            <span>XLSX</span>
          </button>
          <button type="button" id="btn-export-rekap-pdf" class="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file-text" class="w-4 h-4"></i>
            <span>PDF</span>
          </button>
          <button type="button" id="btn-export-rekap-docx" class="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file" class="w-4 h-4"></i>
            <span>DOCX</span>
          </button>
          <button type="button" id="btn-preview-rekap-doc" class="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B192C] hover:bg-blue-900 text-white text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="printer" class="w-4 h-4"></i>
            <span>Pratinjau &amp; Cetak</span>
          </button>
          <button type="button" id="btn-preview-rekap-answer-sheets" class="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs transition">
            <i data-lucide="file-check-2" class="w-4 h-4"></i>
            <span>Lembar Jawaban Murid</span>
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas</label>
          <select id="rekap-filter-class" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Semester</label>
          <select id="rekap-filter-semester" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            <option value="ALL" ${semester === "ALL" ? "selected" : ""}>Semua Semester</option>
            <option value="1 (Ganjil)" ${semester === "1 (Ganjil)" ? "selected" : ""}>Semester 1 (Ganjil)</option>
            <option value="2 (Genap)" ${semester === "2 (Genap)" ? "selected" : ""}>Semester 2 (Genap)</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Paket ${escapeHtml(jenisLabel)}</label>
          <select id="rekap-filter-asm" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            ${
              filteredAsms.length === 0
                ? `<option value="">Belum ada paket ${escapeHtml(jenisLabel)}</option>`
                : filteredAsms.map((a) => `<option value="${a.id}" ${String(asmId) === String(a.id) ? "selected" : ""}>${escapeHtml(getSubjectShortLabel(a.mata_pelajaran))} — ${escapeHtml(a.judul)}</option>`).join("")
            }
          </select>
        </div>
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table">
          <thead>
            <tr>
              <th class="w-14 text-center">No</th>
              <th>Nama Murid</th>
              <th class="w-16 text-center">L/P</th>
              <th class="w-28 text-center">Nilai</th>
              <th class="w-24 text-center">KKTP</th>
              <th class="text-center">Status Ketuntasan</th>
              <th class="text-right w-40 whitespace-nowrap">Lembar Jawaban</th>
            </tr>
          </thead>
          <tbody>
            ${
              students.length === 0
                ? `<tr><td colspan="7" class="py-8 text-center text-slate-400">Belum ada murid pada kelas ini.</td></tr>`
                : students
                    .map((s, idx) => {
                      const ses = asmId
                        ? state.data.exam_sessions.find(
                            (x) => String(x.assessment_id) === String(asmId) && String(x.student_id) === String(s.id)
                          )
                        : null;
                      const done = ses && ses.status === "selesai";
                      const val = done ? Number(ses.skor || 0) : null;
                      const status = !done ? "Belum Ujian" : val >= kktp ? "Tuntas" : "Perlu Bimbingan";
                      const badgeCls =
                        status === "Tuntas"
                          ? "bg-emerald-100 text-emerald-800"
                          : status === "Perlu Bimbingan"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-slate-100 text-slate-600";
                      return `
                        <tr>
                          <td class="text-center sapa-tabular">${idx + 1}</td>
                          <td class="font-semibold text-slate-900">${escapeHtml(s.nama_lengkap)}</td>
                          <td class="text-center">${escapeHtml(s.jenis_kelamin || "L")}</td>
                          <td class="text-center font-extrabold sapa-tabular">${done ? formatScoreNumber(val) : "-"}</td>
                          <td class="text-center sapa-tabular text-slate-500">${kktp}</td>
                          <td class="text-center">
                            <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg text-xs font-bold ${badgeCls}">${status}</span>
                          </td>
                          <td class="text-right whitespace-nowrap">
                            ${
                              done
                                ? `<button type="button" data-print-student-sheet="${s.id}"
                                    class="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-[#2563EB] text-[#1D4ED8] hover:text-white border border-blue-200/80 text-xs font-bold inline-flex items-center gap-1.5 transition">
                                    <i data-lucide="file-check-2" class="w-3.5 h-3.5"></i>
                                    <span>Cetak Lembar</span>
                                  </button>`
                                : `<span class="text-xs text-slate-400">-</span>`
                            }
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

function getCurrentSasContext() {
  const kelas = state.filters.sasClass || "";
  const semester = state.filters.sasSemester || "1 (Ganjil)";
  const tahunPelajaran = state.filters.sasTahunPelajaran || "2026/2027";
  const selectedSubjects = state.filters.sasSelectedSubjects || [];
  const kktpConfig = getClassKktpConfig(kelas);
  return { kelas, semester, tahunPelajaran, selectedSubjects, kktpConfig };
}

function renderSasRekapTab(allowedClasses) {
  const ctx = getCurrentSasContext();
  const yearsSet = new Set(["2025/2026", "2026/2027", "2027/2028"]);
  (state.data.assessments || []).forEach((a) => {
    if (a.tahun_pelajaran) yearsSet.add(String(a.tahun_pelajaran).trim());
  });
  const years = Array.from(yearsSet).sort();

  const availableSubjects = getAvailableSasSubjects(ctx);
  const sasData = computeSasRekapData(ctx);
  const { subjectCols, rows, kktpConfig } = sasData;

  return `
    <div class="space-y-5">
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas</label>
          <select id="sas-filter-class" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${ctx.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Semester</label>
          <select id="sas-filter-semester" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            <option value="ALL" ${ctx.semester === "ALL" ? "selected" : ""}>Semua Semester</option>
            <option value="1 (Ganjil)" ${ctx.semester === "1 (Ganjil)" ? "selected" : ""}>Semester 1 (Ganjil)</option>
            <option value="2 (Genap)" ${ctx.semester === "2 (Genap)" ? "selected" : ""}>Semester 2 (Genap)</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Tahun Pelajaran</label>
          <select id="sas-filter-tahun" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            ${years.map((y) => `<option value="${escapeHtml(y)}" ${ctx.tahunPelajaran === y ? "selected" : ""}>${escapeHtml(y)}</option>`).join("")}
          </select>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="btn-open-atur-kktp" class="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold inline-flex items-center justify-center gap-1.5">
            <i data-lucide="sliders-horizontal" class="w-4 h-4"></i>
            <span>ATUR KKTP</span>
          </button>
          <button type="button" id="btn-sas-tampilkan" class="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5">
            <i data-lucide="refresh-cw" class="w-4 h-4"></i>
            <span>TAMPILKAN REKAP</span>
          </button>
        </div>
      </div>

      ${
        availableSubjects.length > 0
          ? `<div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-bold text-slate-700">Mata Pelajaran Ditampilkan (Kosongkan untuk otomatis sesuai SAS kelas):</span>
                ${
                  ctx.selectedSubjects.length > 0
                    ? `<button type="button" id="btn-sas-reset-subjects" class="text-[11px] font-bold text-blue-600 hover:underline">Reset Otomatis</button>`
                    : ""
                }
              </div>
              <div class="flex flex-wrap gap-2">
                ${availableSubjects
                  .map((sub) => {
                    const checked = ctx.selectedSubjects.includes(sub.name);
                    return `
                      <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                        checked ? "bg-blue-50 border-[#2563EB] text-[#0B192C]" : "bg-white border-slate-200 text-slate-700"
                      }">
                        <input type="checkbox" class="chk-sas-subject rounded" value="${escapeHtml(sub.name)}" ${checked ? "checked" : ""} />
                        <span>${escapeHtml(sub.code)}</span>
                      </label>
                    `;
                  })
                  .join("")}
              </div>
            </div>`
          : ""
      }

      <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200/80">
        <div class="text-xs text-slate-700 space-y-0.5">
          <div><strong class="text-[#0B192C]">KKTP ${escapeHtml(ctx.kelas)}: ${kktpConfig.kktp}</strong></div>
          <div class="text-[11px] text-slate-600">
            Butuh Intervensi: <strong>${kktpConfig.butuhMin}–${kktpConfig.butuhMax}</strong> &bull;
            Berkembang: <strong>${kktpConfig.berkMin}–${kktpConfig.berkMax}</strong> &bull;
            Layak: <strong>${kktpConfig.layakMin}–${kktpConfig.layakMax}</strong> &bull;
            Mahir: <strong>${kktpConfig.mahirMin}–${kktpConfig.mahirMax}</strong>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="btn-sas-export-xlsx" class="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
            <span>EKSPOR XLSX</span>
          </button>
          <button type="button" id="btn-sas-export-pdf" class="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file-text" class="w-4 h-4"></i>
            <span>EKSPOR PDF</span>
          </button>
          <button type="button" id="btn-sas-export-docx" class="min-h-[38px] px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file" class="w-4 h-4"></i>
            <span>EKSPOR DOCX</span>
          </button>
          <button type="button" id="btn-sas-preview-print" class="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0B192C] hover:bg-blue-900 text-white text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="printer" class="w-4 h-4"></i>
            <span>PRATINJAU &amp; CETAK</span>
          </button>
        </div>
      </div>

      <div class="space-y-1 text-center pt-1">
        <h3 class="text-base font-extrabold text-[#0B192C] tracking-tight">LAPORAN HASIL SUMATIF AKHIR SEMESTER</h3>
        <div class="flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs font-semibold text-slate-600">
          <span>KELAS : <strong class="text-slate-900">${escapeHtml(ctx.kelas)}</strong></span>
          <span>SEMESTER : <strong class="text-slate-900">${escapeHtml(formatSemesterDisplayLabel(ctx.semester))}</strong></span>
          <span>TAHUN PELAJARAN : <strong class="text-slate-900">${escapeHtml(ctx.tahunPelajaran)}</strong></span>
        </div>
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table border-collapse">
          <thead>
            <tr class="!bg-[#0B192C] !border-blue-900">
              <th rowspan="2" class="!text-white text-center align-middle border-r border-blue-900/60 w-12">NO</th>
              <th rowspan="2" class="!text-white align-middle border-r border-blue-900/60 min-w-[180px]">NAMA MURID</th>
              <th colspan="${Math.max(1, subjectCols.length)}" class="!text-white text-center border-b border-r border-blue-900/60">MATA PELAJARAN</th>
              <th rowspan="2" class="!text-white text-center align-middle border-r border-blue-900/60">JUMLAH</th>
              <th rowspan="2" class="!text-white text-center align-middle border-r border-blue-900/60">RATA-RATA</th>
              <th rowspan="2" class="!text-white text-center align-middle border-r border-blue-900/60">TAHAPAN CAPAIAN PEMBELAJARAN</th>
              <th rowspan="2" class="!text-white text-center align-middle w-16">RANK</th>
            </tr>
            <tr class="!bg-[#102542]">
              ${
                subjectCols.length === 0
                  ? `<th class="!text-blue-200 text-center border-r border-blue-900/60">-</th>`
                  : subjectCols
                      .map(
                        (c) => `<th title="${escapeHtml(c.full)}" class="!text-blue-100 text-center border-r border-blue-900/60 text-[11px]">${escapeHtml(c.code)}</th>`
                      )
                      .join("")
              }
            </tr>
          </thead>
          <tbody>
            ${
              rows.length === 0
                ? `<tr><td colspan="${6 + Math.max(1, subjectCols.length)}" class="py-8 text-center text-slate-400">Belum ada data murid pada kelas ini.</td></tr>`
                : rows
                    .map((r) => {
                      const catCls =
                        r.capaian === "Mahir"
                          ? "bg-emerald-100 text-emerald-800"
                          : r.capaian === "Layak"
                          ? "bg-blue-100 text-blue-800"
                          : r.capaian === "Berkembang"
                          ? "bg-amber-100 text-amber-900"
                          : r.capaian === "Butuh Intervensi"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-slate-100 text-slate-600";
                      return `
                        <tr>
                          <td class="text-center sapa-tabular">${r.no}</td>
                          <td class="font-semibold text-slate-900 whitespace-nowrap">${escapeHtml(r.namaLengkap)}</td>
                          ${
                            subjectCols.length === 0
                              ? `<td class="text-center text-slate-400">-</td>`
                              : subjectCols
                                  .map((c) => {
                                    const val = r.scores[c.name];
                                    return `<td class="text-center sapa-tabular ${val === null ? "text-slate-400" : "font-semibold text-slate-800"}">${
                                      val !== null && val !== undefined ? escapeHtml(formatScoreNumber(val)) : "-"
                                    }</td>`;
                                  })
                                  .join("")
                          }
                          <td class="text-center font-extrabold text-[#0B192C] sapa-tabular">${escapeHtml(r.jumlahDisplay)}</td>
                          <td class="text-center font-extrabold text-[#2563EB] sapa-tabular">${escapeHtml(r.rataRataDisplay)}</td>
                          <td class="text-center">
                            <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg text-[11px] font-bold ${catCls}">${escapeHtml(r.capaian)}</span>
                          </td>
                          <td class="text-center font-extrabold sapa-tabular">${r.rank !== null ? r.rank : "-"}</td>
                        </tr>
                      `;
                    })
                    .join("")
            }
          </tbody>
        </table>
      </div>

      ${
        subjectCols.length > 0
          ? `<div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5">
              <div class="font-bold text-[#0B192C]">Keterangan Mapel:</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1">
                ${subjectCols.map((c) => `<div><strong>${escapeHtml(c.code)}</strong> : ${escapeHtml(c.full)}</div>`).join("")}
              </div>
            </div>`
          : ""
      }
    </div>
  `;
}

export function renderRekapModals() {
  const km = state.modals.kktpConfigModal;
  if (!km?.open) return "";
  const allowedClasses = getAllowedClasses();

  return `
    <div class="fixed inset-0 z-[100025] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <form id="form-atur-kktp" class="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 class="text-base font-extrabold text-[#0B192C]">ATUR KKTP &amp; Kategori Capaian</h3>
            <p class="text-xs text-slate-500">Pengaturan tersimpan terpisah untuk setiap kelas.</p>
          </div>
          <button type="button" id="btn-close-atur-kktp" class="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas</label>
            <select id="kktp-modal-kelas" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white">
              ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${km.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nilai KKTP Kelas</label>
            <div class="flex gap-2">
              <input type="number" id="kktp-modal-val" min="1" max="99" value="${km.kktp}" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold" />
              <button type="button" id="btn-kktp-autofill" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 shrink-0">Auto</button>
            </div>
          </div>
        </div>

        <div class="space-y-2.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-xs font-bold text-slate-700">Batas Rentang Kategori (0–100, tanpa tumpang tindih):</div>
          <div class="grid grid-cols-3 gap-2 items-center text-xs">
            <span class="font-bold text-rose-700">Butuh Intervensi</span>
            <input type="number" id="kktp-butuh-min" min="0" max="100" value="${km.butuhMin}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />
            <input type="number" id="kktp-butuh-max" min="0" max="100" value="${km.butuhMax}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />

            <span class="font-bold text-amber-800">Berkembang</span>
            <input type="number" id="kktp-berk-min" min="0" max="100" value="${km.berkMin}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />
            <input type="number" id="kktp-berk-max" min="0" max="100" value="${km.berkMax}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />

            <span class="font-bold text-blue-700">Layak</span>
            <input type="number" id="kktp-layak-min" min="0" max="100" value="${km.layakMin}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />
            <input type="number" id="kktp-layak-max" min="0" max="100" value="${km.layakMax}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />

            <span class="font-bold text-emerald-700">Mahir</span>
            <input type="number" id="kktp-mahir-min" min="0" max="100" value="${km.mahirMin}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />
            <input type="number" id="kktp-mahir-max" min="0" max="100" value="${km.mahirMax}" class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-semibold" />
          </div>
        </div>

        ${km.errorMsg ? `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">${escapeHtml(km.errorMsg)}</div>` : ""}
        ${
          km.confirmPending
            ? `<div class="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900">
                <strong>Konfirmasi Simpan Pengaturan KKTP?</strong> Nilai KKTP <strong>${km.kktp}</strong> akan diterapkan untuk kelas <strong>${escapeHtml(km.kelas)}</strong>.
              </div>`
            : ""
        }

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" id="btn-cancel-atur-kktp" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">BATAL</button>
          <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">
            ${km.confirmPending ? "YA, SIMPAN SEKARANG" : "SIMPAN PENGATURAN"}
          </button>
        </div>
      </form>
    </div>
  `;
}

export function bindRekapEvents() {
  document.querySelectorAll("[data-rekap-submenu]").forEach((btn) => {
    btn.addEventListener("click", () => {
      navigateTo(btn.getAttribute("data-rekap-submenu"), { keepCollapsed: true });
    });
  });

  const mode = getActiveRekapMode();
  if (mode === "ledger") {
    bindReportLedgerEvents();
    return;
  }
  if (mode === "report") {
    bindStudentReportEvents();
    return;
  }

  document.getElementById("rekap-filter-class")?.addEventListener("change", (e) => { state.filters.rekapClass = e.target.value; triggerRender(); });
  document.getElementById("rekap-filter-semester")?.addEventListener("change", (e) => { state.filters.rekapPackageSemester = e.target.value; triggerRender(); });
  document.getElementById("rekap-filter-asm")?.addEventListener("change", (e) => { state.filters.rekapAssessmentId = e.target.value; triggerRender(); });

  const buildRows = () => {
    const kelas = state.filters.rekapClass;
    const asmId = state.filters.rekapAssessmentId;
    const asm = state.data.assessments.find((a) => String(a.id) === String(asmId));
    const kktp = Number(asm?.kktp || 75);
    const students = state.data.students.filter((s) => s.kelas === kelas);
    return {
      title: `REKAP NILAI ${getJenisLabelForMode(mode).toUpperCase()}`,
      subtitle: `Asesmen: ${asm?.judul || "-"} | Mapel: ${asm?.mata_pelajaran || "-"} | Kelas: ${kelas} | Semester: ${formatSemesterDisplayLabel(asm?.semester || state.filters.rekapPackageSemester)} | KKTP: ${kktp}`,
      headers: ["No", "Nama Murid", "L/P", "Nilai", "Status Ketuntasan"],
      rows: students.map((s, idx) => {
        const ses = state.data.exam_sessions.find(
          (x) => String(x.assessment_id) === String(asmId) && String(x.student_id) === String(s.id)
        );
        const done = ses && ses.status === "selesai";
        const val = done ? Number(ses.skor || 0) : null;
        const st = !done ? "Belum Ujian" : val >= kktp ? "Tuntas" : "Perlu Bimbingan";
        return [idx + 1, s.nama_lengkap, s.jenis_kelamin || "L", done ? formatScoreNumber(val) : "-", st];
      }),
      kelas,
      asm
    };
  };

  document.getElementById("btn-export-rekap-excel")?.addEventListener("click", () => {
    exportRekapExcel(state.filters.rekapClass, state.filters.rekapAssessmentId);
  });
  document.getElementById("btn-export-rekap-pdf")?.addEventListener("click", () => {
    const d = buildRows();
    exportTableToPdf({ ...d, filename: `Rekap_Nilai_${d.kelas}.pdf` });
  });
  document.getElementById("btn-export-rekap-docx")?.addEventListener("click", () => {
    const d = buildRows();
    exportTableToDocx({ ...d, filename: `Rekap_Nilai_${d.kelas}.docx` });
  });
  document.getElementById("btn-preview-rekap-doc")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "rekap",
      params: { kelas: state.filters.rekapClass, assessmentId: state.filters.rekapAssessmentId }
    };
    triggerRender();
  });

  document.getElementById("btn-preview-rekap-answer-sheets")?.addEventListener("click", () => {
    if (!state.filters.rekapAssessmentId) {
      showToast("Pilih paket asesmen terlebih dahulu.", "warning");
      return;
    }
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "student_answer_sheets",
      paperSize: "a4",
      orientation: "portrait",
      params: {
        kelas: state.filters.rekapClass,
        assessmentId: state.filters.rekapAssessmentId,
        studentId: "ALL"
      }
    };
    triggerRender();
  });

  document.querySelectorAll("[data-print-student-sheet]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sid = btn.getAttribute("data-print-student-sheet");
      if (!sid || !state.filters.rekapAssessmentId) return;
      state.previewModal = {
        ...state.previewModal,
        open: true,
        type: "student_answer_sheets",
        paperSize: "a4",
        orientation: "portrait",
        params: {
          kelas: state.filters.rekapClass,
          assessmentId: state.filters.rekapAssessmentId,
          studentId: sid
        }
      };
      triggerRender();
    });
  });

  // SAS Events
  document.getElementById("sas-filter-class")?.addEventListener("change", (e) => { state.filters.sasClass = e.target.value; triggerRender(); });
  document.getElementById("sas-filter-semester")?.addEventListener("change", (e) => { state.filters.sasSemester = e.target.value; if (state._periodFilterTouched) state._periodFilterTouched.sas = true; triggerRender(); });
  document.getElementById("sas-filter-tahun")?.addEventListener("change", (e) => { state.filters.sasTahunPelajaran = e.target.value; if (state._periodFilterTouched) state._periodFilterTouched.sas = true; triggerRender(); });
  document.getElementById("btn-sas-tampilkan")?.addEventListener("click", () => {
    triggerRender();
    showToast("Rekap Nilai Sumatif Akhir Semester diperbarui.", "success");
  });
  document.getElementById("btn-sas-reset-subjects")?.addEventListener("click", () => { state.filters.sasSelectedSubjects = []; triggerRender(); });
  document.querySelectorAll(".chk-sas-subject").forEach((chk) => {
    chk.addEventListener("change", () => {
      state.filters.sasSelectedSubjects = Array.from(document.querySelectorAll(".chk-sas-subject:checked")).map((c) => c.value);
      triggerRender();
    });
  });

  document.getElementById("btn-sas-export-xlsx")?.addEventListener("click", () => exportSasRekapExcel(computeSasRekapData(getCurrentSasContext())));
  document.getElementById("btn-sas-export-pdf")?.addEventListener("click", () => exportSasRekapPdf(computeSasRekapData(getCurrentSasContext())));
  document.getElementById("btn-sas-export-docx")?.addEventListener("click", () => exportSasRekapDocx(computeSasRekapData(getCurrentSasContext())));
  document.getElementById("btn-sas-preview-print")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "sas_rekap",
      paperSize: "a4",
      orientation: "landscape",
      params: getCurrentSasContext()
    };
    triggerRender();
  });

  // Modal ATUR KKTP
  document.getElementById("btn-open-atur-kktp")?.addEventListener("click", () => {
    const kelas = state.filters.sasClass || getAllowedClasses()[0] || "";
    const cfg = getClassKktpConfig(kelas);
    state.modals.kktpConfigModal = { open: true, kelas, ...cfg, confirmPending: false, errorMsg: "" };
    triggerRender();
  });

  const closeKktpModal = () => {
    state.modals.kktpConfigModal.open = false;
    state.modals.kktpConfigModal.confirmPending = false;
    triggerRender();
  };
  document.getElementById("btn-close-atur-kktp")?.addEventListener("click", closeKktpModal);
  document.getElementById("btn-cancel-atur-kktp")?.addEventListener("click", closeKktpModal);

  document.getElementById("kktp-modal-kelas")?.addEventListener("change", (e) => {
    const kls = e.target.value;
    const cfg = getClassKktpConfig(kls);
    state.modals.kktpConfigModal = { open: true, kelas: kls, ...cfg, confirmPending: false, errorMsg: "" };
    triggerRender();
  });

  document.getElementById("btn-kktp-autofill")?.addEventListener("click", () => {
    const val = Number(document.getElementById("kktp-modal-val")?.value || 70);
    const def = getDefaultClassKktpConfig(val);
    state.modals.kktpConfigModal = { ...state.modals.kktpConfigModal, ...def, confirmPending: false, errorMsg: "" };
    triggerRender();
  });

  document.getElementById("form-atur-kktp")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const km = state.modals.kktpConfigModal;
    const cfg = {
      kktp: Number(document.getElementById("kktp-modal-val")?.value),
      butuhMin: Number(document.getElementById("kktp-butuh-min")?.value),
      butuhMax: Number(document.getElementById("kktp-butuh-max")?.value),
      berkMin: Number(document.getElementById("kktp-berk-min")?.value),
      berkMax: Number(document.getElementById("kktp-berk-max")?.value),
      layakMin: Number(document.getElementById("kktp-layak-min")?.value),
      layakMax: Number(document.getElementById("kktp-layak-max")?.value),
      mahirMin: Number(document.getElementById("kktp-mahir-min")?.value),
      mahirMax: Number(document.getElementById("kktp-mahir-max")?.value)
    };
    const err = validateKktpConfig(cfg);
    if (err) {
      state.modals.kktpConfigModal = { ...km, ...cfg, confirmPending: false, errorMsg: err };
      triggerRender();
      return;
    }
    if (!km.confirmPending) {
      state.modals.kktpConfigModal = { ...km, ...cfg, confirmPending: true, errorMsg: "" };
      triggerRender();
      return;
    }
    const res = await saveClassKktpConfig(km.kelas, cfg);
    if (!res.ok) {
      state.modals.kktpConfigModal = { ...km, ...cfg, confirmPending: false, errorMsg: res.error };
      triggerRender();
      return;
    }
    state.modals.kktpConfigModal.open = false;
    state.modals.kktpConfigModal.confirmPending = false;
    showToast(`Pengaturan KKTP untuk ${km.kelas} berhasil disimpan.`, "success");
    triggerRender();
  });
}
