import { storageKey } from "../lib/config.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, formatScoreNumber, showToast } from "../utils/formatters.js";
import { isAdminUser, getAllowedClasses, getAllowedSubjects, getSubjectShortLabel } from "../utils/permissions.js";
import { computeStudentReportData, saveStudentManualScore } from "../utils/reportCard.js";
import { exportStudentReportExcel, exportStudentReportPdf, exportStudentReportDocx } from "../services/exportService.js";

function getReportContext() {
  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");

  if (!state.filters.reportClass || !allowedClasses.includes(state.filters.reportClass)) {
    state.filters.reportClass = allowedClasses[0] || "";
  }
  if (!state.filters.reportMapel || !allowedSubjects.includes(state.filters.reportMapel)) {
    state.filters.reportMapel = allowedSubjects[0] || "";
  }

  return {
    tahunPelajaran: state.filters.reportTahun || "2026/2027",
    semester: state.filters.reportSemester || "1 (Ganjil)",
    kelas: state.filters.reportClass,
    mapel: state.filters.reportMapel
  };
}

export function renderStudentReportPage() {
  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");
  const ctx = getReportContext();

  const yearsSet = new Set(["2025/2026", "2026/2027", "2027/2028"]);
  (state.data.assessments || []).forEach((a) => {
    if (a.tahun_pelajaran) yearsSet.add(String(a.tahun_pelajaran).trim());
  });
  const years = Array.from(yearsSet).sort();

  const report = computeStudentReportData(ctx);
  const { slmAsms, rows, columnAverages, kktpConfig } = report;
  const slmCount = Math.max(1, slmAsms.length);
  const schoolName = state.settings.school?.schoolName || "SD NEGERI 40 BANDA ACEH";
  const semTitle = ctx.semester === "ALL" ? "SEMUA SEMESTER" : ctx.semester.toLowerCase().includes("genap") ? "SEMESTER GENAP" : "SEMESTER GANJIL";
  const admin = isAdminUser(state.session?.profile);
  const weights = state.settings.reportWeights || { rapor: 50, guru: 50 };

  return `
    <div class="space-y-5">
      <!-- FILTER LAPORAN HASIL BELAJAR MURID -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Tahun Pelajaran</label>
          <select id="report-filter-tahun" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            ${years.map((y) => `<option value="${escapeHtml(y)}" ${ctx.tahunPelajaran === y ? "selected" : ""}>${escapeHtml(y)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Semester</label>
          <select id="report-filter-semester" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            <option value="ALL" ${ctx.semester === "ALL" ? "selected" : ""}>Semua Semester</option>
            <option value="1 (Ganjil)" ${ctx.semester === "1 (Ganjil)" ? "selected" : ""}>Semester 1 (Ganjil)</option>
            <option value="2 (Genap)" ${ctx.semester === "2 (Genap)" ? "selected" : ""}>Semester 2 (Genap)</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas</label>
          <select id="report-filter-class" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${ctx.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Mata Pelajaran (Terpisah per Mapel)</label>
          <select id="report-filter-mapel" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            ${allowedSubjects.map((m) => `<option value="${escapeHtml(m)}" ${ctx.mapel === m ? "selected" : ""}>${escapeHtml(getSubjectShortLabel(m))}</option>`).join("")}
          </select>
        </div>
      </div>

      <!-- INFO KKTP, BOBOT NILAI AKHIR, & TOMBOL EKSPOR -->
      <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200/80">
        <div class="text-xs text-slate-700 space-y-1">
          <div><strong class="text-[#0B192C]">Acuan KKTP (${escapeHtml(ctx.kelas)} — ${escapeHtml(ctx.mapel)}): ${kktpConfig.kktp}</strong></div>
          <div class="text-[11px] text-slate-600">
            Butuh Intervensi: <strong>${kktpConfig.butuhMin}–${kktpConfig.butuhMax}</strong> &bull;
            Berkembang: <strong>${kktpConfig.berkMin}–${kktpConfig.berkMax}</strong> &bull;
            Layak: <strong>${kktpConfig.layakMin}–${kktpConfig.layakMax}</strong> &bull;
            Mahir: <strong>${kktpConfig.mahirMin}–${kktpConfig.mahirMax}</strong>
          </div>
          <div class="text-[11px] text-slate-700 flex flex-wrap items-center gap-2 pt-0.5">
            <span>Rumus Nilai Akhir (bila Nilai Guru diisi): <strong>(Nilai Rapor × ${weights.rapor}%) + (Nilai Guru × ${weights.guru}%)</strong></span>
            ${
              admin
                ? `<span class="inline-flex items-center gap-1 bg-white px-2 py-0.5 rounded-lg border border-blue-200">
                    <label class="text-[10px] font-bold">Rapor%</label>
                    <input type="number" id="input-weight-rapor" min="0" max="100" value="${weights.rapor}" class="w-12 px-1 py-0.5 text-center text-[11px] font-bold border border-slate-300 rounded" />
                    <label class="text-[10px] font-bold">Guru%</label>
                    <input type="number" id="input-weight-guru" min="0" max="100" value="${weights.guru}" class="w-12 px-1 py-0.5 text-center text-[11px] font-bold border border-slate-300 rounded" />
                    <button type="button" id="btn-save-report-weights" class="px-2 py-0.5 rounded bg-[#2563EB] text-white text-[10px] font-bold">Simpan Bobot</button>
                  </span>`
                : ""
            }
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="btn-report-export-xlsx" class="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
            <span>EKSPOR XLSX</span>
          </button>
          <button type="button" id="btn-report-export-pdf" class="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file-text" class="w-4 h-4"></i>
            <span>EKSPOR PDF</span>
          </button>
          <button type="button" id="btn-report-export-docx" class="min-h-[38px] px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file" class="w-4 h-4"></i>
            <span>EKSPOR DOCX</span>
          </button>
          <button type="button" id="btn-report-preview-print" class="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0B192C] hover:bg-blue-900 text-white text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="printer" class="w-4 h-4"></i>
            <span>PRATINJAU &amp; CETAK</span>
          </button>
        </div>
      </div>

      <!-- KOP & IDENTITAS LAPORAN -->
      <div class="text-center space-y-0.5 pt-1">
        <h3 class="text-base font-extrabold text-[#0B192C]">LAPORAN HASIL BELAJAR MURID</h3>
        <div class="text-xs font-bold text-slate-700">${semTitle}</div>
        <div class="text-xs font-bold text-slate-700">TAHUN PELAJARAN ${escapeHtml(ctx.tahunPelajaran)}</div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-semibold text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200">
        <div>NAMA SEKOLAH : <strong class="text-slate-900">${escapeHtml(schoolName)}</strong></div>
        <div>MATA PELAJARAN : <strong class="text-slate-900">${escapeHtml(ctx.mapel)}</strong></div>
        <div>KELAS : <strong class="text-slate-900">${escapeHtml(ctx.kelas)}</strong></div>
      </div>

      <!-- TABEL LAPORAN SESUAI GAMBAR REFERENSI -->
      <div class="sapa-table-wrap">
        <table class="sapa-table border-collapse text-xs">
          <thead>
            <tr>
              <th rowspan="2" class="bg-slate-100 text-slate-900 text-center align-middle border border-slate-300 w-10">NO</th>
              <th rowspan="2" class="bg-slate-100 text-slate-900 align-middle border border-slate-300 min-w-[170px]">NAMA MURID</th>
              <th colspan="${slmCount}" class="bg-[#FCD5B4] text-slate-900 text-center border border-slate-300">SUMATIF LINGKUP MATERI</th>
              <th rowspan="2" class="bg-[#FCD5B4] text-slate-900 text-center align-middle border border-slate-300">RATA-RATA SUMATIF LINGKUP MATERI</th>
              <th rowspan="2" class="bg-slate-100 text-slate-900 text-center align-middle border border-slate-300">SUMATIF TENGAH SEMESTER</th>
              <th rowspan="2" class="bg-[#D8E4BC] text-slate-900 text-center align-middle border border-slate-300">SUMATIF AKHIR SEMESTER</th>
              <th rowspan="2" class="bg-slate-100 text-slate-900 text-center align-middle border border-slate-300">NILAI RAPOR</th>
              <th rowspan="2" class="bg-[#D9EDF7] text-slate-900 text-center align-middle border border-slate-300 min-w-[115px]">NILAI GURU (INPUT)</th>
              <th rowspan="2" class="bg-slate-100 text-slate-900 text-center align-middle border border-slate-300">NILAI AKHIR</th>
              <th rowspan="2" class="bg-slate-100 text-slate-900 text-center align-middle border border-slate-300">TAHAPAN CAPAIAN PEMBELAJARAN</th>
              <th rowspan="2" class="bg-slate-100 text-slate-900 text-center align-middle border border-slate-300 w-14">RANK</th>
            </tr>
            <tr>
              ${
                slmAsms.length === 0
                  ? `<th class="bg-orange-50 text-slate-600 text-center border border-slate-300 text-[11px]">SUMATIF 1</th>`
                  : slmAsms
                      .map(
                        (a, i) => `<th title="${escapeHtml(a.judul)}" class="bg-orange-50 text-slate-800 text-center border border-slate-300 text-[11px]">SUMATIF ${i + 1}</th>`
                      )
                      .join("")
              }
            </tr>
          </thead>
          <tbody>
            ${
              rows.length === 0
                ? `<tr><td colspan="${9 + slmCount}" class="py-8 text-center text-slate-400">Belum ada murid pada kelas ini.</td></tr>`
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
                          <td class="text-center border border-slate-200 sapa-tabular">${r.no}.</td>
                          <td class="font-semibold text-slate-900 border border-slate-200 whitespace-nowrap">${escapeHtml(r.namaLengkap)}</td>
                          ${
                            slmAsms.length === 0
                              ? `<td class="text-center border border-slate-200 text-slate-400">-</td>`
                              : r.slmScores
                                  .map(
                                    (val) => `<td class="text-center border border-slate-200 sapa-tabular ${val === null ? "text-slate-400" : "font-medium"}">${
                                      val !== null ? escapeHtml(formatScoreNumber(val)) : "-"
                                    }</td>`
                                  )
                                  .join("")
                          }
                          <td class="text-center border border-slate-200 font-bold sapa-tabular bg-orange-50/40">${escapeHtml(r.rataSlmDisplay)}</td>
                          <td class="text-center border border-slate-200 sapa-tabular">${escapeHtml(r.stsDisplay)}</td>
                          <td class="text-center border border-slate-200 font-semibold sapa-tabular bg-emerald-50/40">${escapeHtml(r.sasDisplay)}</td>
                          <td class="text-center border border-slate-200 font-bold text-[#0B192C] sapa-tabular">${escapeHtml(r.raporDisplay)}</td>
                          <td class="text-center border border-slate-200 bg-sky-50/40">
                            <div class="flex items-center justify-center gap-1">
                              <input type="number" min="0" max="100" step="0.01" data-manual-score-input="${r.studentId}"
                                value="${r.nilaiGuru !== null ? r.nilaiGuru : ""}" placeholder="-"
                                class="w-16 px-2 py-1 rounded-lg border border-sky-300 bg-white text-center text-xs font-bold focus:outline-none focus:border-[#2563EB]" />
                              <button type="button" data-save-manual-score="${r.studentId}" title="Simpan Nilai Guru"
                                class="px-2 py-1 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[11px] font-bold">✓</button>
                            </div>
                          </td>
                          <td class="text-center border border-slate-200 font-extrabold text-[#2563EB] sapa-tabular">${escapeHtml(r.akhirDisplay)}</td>
                          <td class="text-center border border-slate-200">
                            <span class="sapa-badge-nowrap px-2 py-0.5 rounded-lg text-[11px] font-bold ${catCls}">${escapeHtml(r.capaian)}</span>
                          </td>
                          <td class="text-center border border-slate-200 font-extrabold sapa-tabular">${r.rank !== null ? r.rank : "-"}</td>
                        </tr>
                      `;
                    })
                    .join("")
            }
          </tbody>
          ${
            rows.length > 0
              ? `<tfoot>
                  <tr class="bg-slate-100 font-extrabold text-[#0B192C]">
                    <td colspan="2" class="text-center border border-slate-300 py-2.5">Rata-rata</td>
                    ${
                      slmAsms.length === 0
                        ? `<td class="text-center border border-slate-300">-</td>`
                        : columnAverages.slm
                            .map((v) => `<td class="text-center border border-slate-300 sapa-tabular">${v !== null ? escapeHtml(formatScoreNumber(v)) : "-"}</td>`)
                            .join("")
                    }
                    <td class="text-center border border-slate-300 sapa-tabular">${columnAverages.rataSlm !== null ? escapeHtml(formatScoreNumber(columnAverages.rataSlm)) : "-"}</td>
                    <td class="text-center border border-slate-300 sapa-tabular">${columnAverages.nilaiSts !== null ? escapeHtml(formatScoreNumber(columnAverages.nilaiSts)) : "-"}</td>
                    <td class="text-center border border-slate-300 sapa-tabular">${columnAverages.nilaiSas !== null ? escapeHtml(formatScoreNumber(columnAverages.nilaiSas)) : "-"}</td>
                    <td class="text-center border border-slate-300 sapa-tabular">${columnAverages.nilaiRapor !== null ? escapeHtml(formatScoreNumber(columnAverages.nilaiRapor)) : "-"}</td>
                    <td class="text-center border border-slate-300 sapa-tabular">${columnAverages.nilaiGuru !== null ? escapeHtml(formatScoreNumber(columnAverages.nilaiGuru)) : "-"}</td>
                    <td class="text-center border border-slate-300 sapa-tabular">${columnAverages.nilaiAkhir !== null ? escapeHtml(formatScoreNumber(columnAverages.nilaiAkhir)) : "-"}</td>
                    <td colspan="2" class="border border-slate-300"></td>
                  </tr>
                </tfoot>`
              : ""
          }
        </table>
      </div>
    </div>
  `;
}

export function bindStudentReportEvents() {
  document.getElementById("report-filter-tahun")?.addEventListener("change", (e) => {
    state.filters.reportTahun = e.target.value;
    triggerRender();
  });
  document.getElementById("report-filter-semester")?.addEventListener("change", (e) => {
    state.filters.reportSemester = e.target.value;
    triggerRender();
  });
  document.getElementById("report-filter-class")?.addEventListener("change", (e) => {
    state.filters.reportClass = e.target.value;
    triggerRender();
  });
  document.getElementById("report-filter-mapel")?.addEventListener("change", (e) => {
    state.filters.reportMapel = e.target.value;
    triggerRender();
  });

  document.getElementById("btn-save-report-weights")?.addEventListener("click", () => {
    const wr = Number(document.getElementById("input-weight-rapor")?.value || 0);
    const wg = Number(document.getElementById("input-weight-guru")?.value || 0);
    if (!Number.isFinite(wr) || !Number.isFinite(wg) || wr < 0 || wg < 0 || wr + wg !== 100) {
      showToast("Total bobot Nilai Rapor + Nilai Guru harus tepat 100%.", "warning");
      return;
    }
    state.settings.reportWeights = { rapor: wr, guru: wg };
    try {
      localStorage.setItem(storageKey("report_weights_v1"), JSON.stringify(state.settings.reportWeights));
    } catch (_) {}
    showToast(`Bobot Nilai Akhir disimpan (${wr}% Rapor + ${wg}% Guru).`, "success");
    triggerRender();
  });

  document.querySelectorAll("[data-save-manual-score]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const studentId = btn.getAttribute("data-save-manual-score");
      const inp = document.querySelector(`[data-manual-score-input="${studentId}"]`);
      const rawVal = inp ? inp.value.trim() : "";
      const ctx = getReportContext();

      if (rawVal !== "" && (Number(rawVal) < 0 || Number(rawVal) > 100 || isNaN(Number(rawVal)))) {
        showToast("Nilai Guru harus berada di rentang 0–100.", "warning");
        return;
      }
      const res = await saveStudentManualScore({
        studentId,
        kelas: ctx.kelas,
        mapel: ctx.mapel,
        semester: ctx.semester,
        tahunPelajaran: ctx.tahunPelajaran,
        nilaiGuru: rawVal === "" ? null : Number(rawVal)
      });
      if (!res.ok) {
        showToast(res.error, "error");
        return;
      }
      showToast("Nilai Guru berhasil disimpan & nilai akhir diperbarui.", "success");
      triggerRender();
    });
  });

  document.getElementById("btn-report-export-xlsx")?.addEventListener("click", () => {
    exportStudentReportExcel(computeStudentReportData(getReportContext()));
  });
  document.getElementById("btn-report-export-pdf")?.addEventListener("click", () => {
    exportStudentReportPdf(computeStudentReportData(getReportContext()));
  });
  document.getElementById("btn-report-export-docx")?.addEventListener("click", () => {
    exportStudentReportDocx(computeStudentReportData(getReportContext()));
  });
  document.getElementById("btn-report-preview-print")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "student_report",
      paperSize: "a4",
      orientation: "landscape",
      params: getReportContext()
    };
    triggerRender();
  });
}
