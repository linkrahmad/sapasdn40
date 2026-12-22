import { JENIS_SUMATIF_OPTIONS, QUESTION_TYPES, normalizeJenisSumatif } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import {
  escapeHtml,
  formatQuestionTypeBadge,
  showToast,
  getAssessmentEffectiveStatus,
  getAssessmentSchedule,
  saveLocalAssessmentSchedule,
  toLocalDateTimeInputValue,
  formatScheduleShortId,
  matchesSemesterFilter,
  sanitizeRichHtml,
  sanitizeUrl
} from "../utils/formatters.js";
import { getSubjectCardTheme, renderIlkhoeriDeck, renderIlkhoeriLines } from "../utils/subjectCardTheme.js";
import { getAllowedClasses, getAllowedSubjects, getAllowedAssessmentsForStaff, getSubjectShortLabel } from "../utils/permissions.js";
import { parseStructuredOptions } from "../utils/scoring.js";
import { downloadQuestionTemplate, parseImportedQuestionsFile } from "../utils/questionImport.js";
import { getClassKktpConfig } from "../utils/sasRekap.js";
import { getEffectivePrintPeriod } from "../utils/reportKeys.js";
import { fetchAllData } from "../services/dataService.js";
import { uploadImageToStorage } from "../services/imageService.js";
import { exportQuestionsExcel } from "../services/exportService.js";

function hasMeaningfulHtmlContent(html) {
  const raw = String(html || "");
  const stripped = raw
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .trim();
  return stripped.length > 0 || /<(img|audio|video|iframe|svg)\b/i.test(raw);
}

function getReusableStimulusList(currentAsmId) {
  const seen = new Set();
  const list = [];
  const allAsmsMap = new Map((state.data.assessments || []).map((a) => [String(a.id), a]));
  const sortedQs = [...(state.data.questions || [])].sort((a, b) => {
    const aCur = String(a.assessment_id) === String(currentAsmId) ? 0 : 1;
    const bCur = String(b.assessment_id) === String(currentAsmId) ? 0 : 1;
    return aCur - bCur;
  });

  sortedQs.forEach((q) => {
    const hasText = hasMeaningfulHtmlContent(q.stimulus_bacaan);
    const imgUrl = String(q.stimulus_img_url || "").trim();
    if (!hasText && !imgUrl) return;
    const plain = String(q.stimulus_bacaan || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const dedupKey = `${plain.slice(0, 120)}||${imgUrl}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    const asmObj = allAsmsMap.get(String(q.assessment_id));
    const prefix = String(q.assessment_id) === String(currentAsmId) ? "[Paket Ini]" : `[${asmObj?.judul || "Paket Lain"}]`;
    const preview = plain ? (plain.length > 65 ? plain.slice(0, 65) + "..." : plain) : "(Gambar Stimulus)";
    list.push({
      id: String(q.id),
      label: `${prefix} ${preview}`,
      stimulusBacaan: q.stimulus_bacaan || "",
      stimulusImgUrl: imgUrl,
      stimulusGroup: q.stimulus_group || `stim_${q.id}`
    });
  });
  return list;
}

function renderRichTextToolbar(targetId) {
  const btns = [
    { cmd: "bold", label: "B", title: "Tebal (Bold)", cls: "font-extrabold" },
    { cmd: "italic", label: "I", title: "Miring (Italic)", cls: "italic font-serif" },
    { cmd: "underline", label: "U", title: "Garis Bawah", cls: "underline" },
    { cmd: "insertUnorderedList", label: "• List", title: "Bullet List", cls: "" },
    { cmd: "insertOrderedList", label: "1. List", title: "Numbered List", cls: "" },
    { cmd: "justifyLeft", label: "Kiri", title: "Rata Kiri", cls: "" },
    { cmd: "justifyCenter", label: "Tengah", title: "Rata Tengah", cls: "" },
    { cmd: "justifyRight", label: "Kanan", title: "Rata Kanan", cls: "" },
    { cmd: "subscript", label: "X₂", title: "Subscript", cls: "" },
    { cmd: "superscript", label: "X²", title: "Superscript", cls: "" },
    { cmd: "removeFormat", label: "Clear", title: "Hapus Format", cls: "text-rose-600" }
  ];
  return `
    <div class="flex flex-wrap items-center gap-1 px-2.5 py-1.5 bg-slate-100 border border-slate-300 rounded-t-xl">
      ${btns
        .map(
          (b) => `
        <button type="button" data-rte-cmd="${b.cmd}" data-rte-target="${targetId}" title="${b.title}"
          class="px-2 py-1 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 text-[11px] text-slate-700 ${b.cls}">
          ${b.label}
        </button>`
        )
        .join("")}
    </div>
  `;
}

export function renderAssessmentsPage() {
  if (state.filters.assessmentViewMode === "detail" && state.filters.selectedAssessmentId) {
    return renderAssessmentDetailWorkspacePage();
  }
  return renderAssessmentPackageListPage();
}

function getActiveSubmenuJenis() {
  const m = state.activeMenu;
  if (m === "asm_slm") return "Sumatif Lingkup Materi";
  if (m === "asm_sts") return "Sumatif Tengah Semester";
  if (m === "asm_sas") return "Sumatif Akhir Semester";
  if (m === "asm_other") return "Lainnya";
  return null;
}

function renderAssessmentPackageListPage() {
  const allowedAsms = getAllowedAssessmentsForStaff();
  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");
  const activeJenis = getActiveSubmenuJenis();

  const qSearch = String(state.filters.asmSearch || "").trim().toLowerCase();
  const fMapel = state.filters.asmMapel || "ALL";
  const fKelas = state.filters.asmKelas || "ALL";
  const fSemester = state.filters.asmSemester || "ALL";
  const fStatus = state.filters.asmStatus || "ALL";
  const fSort = state.filters.asmSort || "newest";

  let list = allowedAsms.filter((a) => {
    if (activeJenis && normalizeJenisSumatif(a.jenis_sumatif) !== activeJenis) return false;
    if (qSearch && !String(a.judul || "").toLowerCase().includes(qSearch) && !String(a.mata_pelajaran || "").toLowerCase().includes(qSearch)) {
      return false;
    }
    if (fMapel !== "ALL" && String(a.mata_pelajaran || "").toUpperCase() !== fMapel) return false;
    if (fKelas !== "ALL") {
      const target = String(a.kelas_target || "Semua Kelas");
      if (target.toLowerCase() !== "semua kelas" && !target.split(",").map((s) => s.trim()).includes(fKelas)) return false;
    }
    if (!matchesSemesterFilter(a.semester, fSemester)) return false;
    if (fStatus === "ACTIVE" && !a.is_active) return false;
    if (fStatus === "INACTIVE" && a.is_active) return false;
    return true;
  });

  if (fSort === "title") {
    list = [...list].sort((a, b) => String(a.judul || "").localeCompare(String(b.judul || "")));
  } else if (fSort === "oldest") {
    list = [...list].sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
  } else {
    list = [...list].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  }

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3.5 min-w-0">
            ${renderIlkhoeriDeck({
              theme: getSubjectCardTheme(fMapel !== "ALL" ? fMapel : "PJOK", state.data.subjects || []),
              variant: "hero"
            })}
            <div class="min-w-0">
              <h2 class="text-lg font-bold text-slate-900">Bank Soal &amp; Paket Asesmen</h2>
              <p class="text-xs sm:text-sm text-slate-500">Buat, kelola, dan aktifkan paket asesmen beserta butir soalnya.</p>
            </div>
          </div>
          <button type="button" id="btn-open-add-assessment" class="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-xs">
            <i data-lucide="plus" class="w-4 h-4"></i>
            <span>Buat Paket Asesmen</span>
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <input type="text" id="filter-asm-search" value="${escapeHtml(state.filters.asmSearch)}" placeholder="Cari judul atau mapel..."
            class="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm" />
          <select id="filter-asm-mapel" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL">Semua Mapel</option>
            ${allowedSubjects.map((m) => `<option value="${escapeHtml(m)}" ${fMapel === m ? "selected" : ""}>${escapeHtml(getSubjectShortLabel(m))}</option>`).join("")}
          </select>
          <select id="filter-asm-kelas" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL">Semua Kelas</option>
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${fKelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
          <select id="filter-asm-semester" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL" ${fSemester === "ALL" ? "selected" : ""}>Semua Semester</option>
            <option value="1 (Ganjil)" ${fSemester === "1 (Ganjil)" ? "selected" : ""}>Semester 1 (Ganjil)</option>
            <option value="2 (Genap)" ${fSemester === "2 (Genap)" ? "selected" : ""}>Semester 2 (Genap)</option>
          </select>
          <select id="filter-asm-status" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL" ${fStatus === "ALL" ? "selected" : ""}>Semua Status</option>
            <option value="ACTIVE" ${fStatus === "ACTIVE" ? "selected" : ""}>Aktif</option>
            <option value="INACTIVE" ${fStatus === "INACTIVE" ? "selected" : ""}>Nonaktif</option>
          </select>
          <select id="filter-asm-sort" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="newest" ${fSort === "newest" ? "selected" : ""}>Terbaru</option>
            <option value="oldest" ${fSort === "oldest" ? "selected" : ""}>Terlama</option>
            <option value="title" ${fSort === "title" ? "selected" : ""}>Judul A-Z</option>
          </select>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        ${
          list.length === 0
            ? `<div class="md:col-span-2 xl:col-span-3 py-10 text-center text-sm text-slate-400 border border-dashed border-slate-200 rounded-2xl">Belum ada paket asesmen yang sesuai.</div>`
            : list
                .map((a) => {
                  const qCount = state.data.questions.filter((q) => String(q.assessment_id) === String(a.id)).length;
                  const eff = getAssessmentEffectiveStatus(a);
                  const cardTheme = getSubjectCardTheme(a.mata_pelajaran || a.mapel_id, state.data.subjects || []);
                  const badgeCls =
                    eff.state === "active"
                      ? "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800"
                      : eff.state === "scheduled"
                      ? "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800"
                      : eff.state === "expired"
                      ? "bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800"
                      : "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800";
                  const dotCls =
                    eff.state === "active"
                      ? "bg-emerald-500 animate-pulse"
                      : eff.state === "scheduled"
                      ? "bg-blue-500 animate-pulse"
                      : eff.state === "expired"
                      ? "bg-rose-500"
                      : "bg-amber-500";
                  return `
                    <div class="sapa-pkt-card ${
                      eff.state === "active"
                        ? "ring-1 ring-emerald-500/25"
                        : eff.state === "scheduled"
                        ? "ring-1 ring-blue-500/20"
                        : ""
                    }" style="${escapeHtml(cardTheme.cssVars)}">
                      <div class="sapa-pkt-head">
                        <div class="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                          <span class="sapa-pkt-badge" title="${escapeHtml(a.mata_pelajaran)}">
                            <span class="sapa-pkt-dot"></span>
                            <span class="truncate">${escapeHtml(cardTheme.code)}</span>
                          </span>
                          <button type="button" data-toggle-asm-active="${a.id}" title="Klik untuk ubah status aktif/nonaktif"
                            class="sapa-badge-nowrap inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10px] font-bold border ${badgeCls}">
                            <span class="w-1.5 h-1.5 rounded-full ${dotCls}"></span>
                            <span>${escapeHtml(eff.label)}</span>
                          </button>
                        </div>
                        ${renderIlkhoeriDeck({ theme: cardTheme, variant: "mini" })}
                        ${renderIlkhoeriLines()}
                      </div>

                      <div class="sapa-pkt-body">
                        <div class="space-y-2">
                          <div>
                            <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate" title="${escapeHtml(a.mata_pelajaran)}">${escapeHtml(a.mata_pelajaran)}</div>
                            <h3 class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100 leading-snug mt-0.5">${escapeHtml(a.judul)}</h3>
                          </div>
                          <div class="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                            <div>Jenis: <strong class="text-slate-800 dark:text-slate-100">${escapeHtml(a.jenis_sumatif || "Sumatif")}</strong></div>
                            <div>Kelas: <strong class="text-slate-800 dark:text-slate-100">${escapeHtml(a.kelas_target || "Semua Kelas")}</strong></div>
                            <div>Semester ${escapeHtml(a.semester || "1")} &bull; ${escapeHtml(a.tahun_pelajaran || "2026/2027")}</div>
                          </div>
                          ${
                            eff.hasSchedule
                              ? `<div class="sapa-pkt-chip px-2.5 py-1.5 rounded-xl text-[11px] space-y-0.5">
                                  <div class="font-bold flex items-center gap-1.5 text-blue-700 dark:text-blue-300">
                                    <i data-lucide="calendar-clock" class="w-3.5 h-3.5"></i>
                                    <span>Jadwal Otomatis:</span>
                                  </div>
                                  ${eff.startIso ? `<div>Mulai: <strong>${escapeHtml(formatScheduleShortId(eff.startIso))}</strong></div>` : ""}
                                  ${eff.endIso ? `<div>Tutup: <strong>${escapeHtml(formatScheduleShortId(eff.endIso))}</strong></div>` : ""}
                                </div>`
                              : ""
                          }
                          <div class="flex flex-wrap gap-1.5 pt-0.5 text-[11px] font-semibold">
                            <span class="sapa-pkt-chip px-2.5 py-0.5 rounded-lg">${qCount} Butir Soal</span>
                            <span class="sapa-pkt-chip px-2.5 py-0.5 rounded-lg">${a.durasi || 60} Menit</span>
                            <span class="px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200/70 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">KKTP ${a.kktp || 75}</span>
                          </div>
                        </div>

                        <div class="flex items-center gap-2 pt-2.5 border-t border-slate-200/70 dark:border-zinc-700/70">
                          <button type="button" data-open-asm-detail="${a.id}" class="sapa-pkt-btn-primary flex-1 py-2 rounded-xl text-xs font-bold shadow-xs">
                            Kelola Soal
                          </button>
                          <button type="button" data-edit-asm="${a.id}" class="sapa-pkt-chip px-3 py-2 rounded-xl text-xs font-bold hover:opacity-90">
                            Edit
                          </button>
                          <button type="button" data-delete-asm="${a.id}" class="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white text-xs font-bold transition">
                            Hapus
                          </button>
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join("")
        }
      </div>
    </div>
  `;
}

function renderAssessmentDetailWorkspacePage() {
  const asm = state.data.assessments.find((a) => String(a.id) === String(state.filters.selectedAssessmentId));
  if (!asm) {
    state.filters.assessmentViewMode = "list";
    return renderAssessmentPackageListPage();
  }

  const questions = state.data.questions
    .filter((q) => String(q.assessment_id) === String(asm.id))
    .sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0));

  if (state.modals.questionModal?.open) {
    return renderQuestionFullPageEditor(asm, questions);
  }

  const totalPoin = Math.round(questions.reduce((acc, q) => acc + Number(q.poin || 0), 0) * 100) / 100;
  const isWeightExact100 = Math.abs(totalPoin - 100) < 0.01;

  return `
    <div class="space-y-5">
      <div class="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-4 sapa-sticky-subbar sapa-sticky-card">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <button type="button" id="btn-back-asm-list" class="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700">
              <i data-lucide="arrow-left" class="w-4 h-4"></i>
            </button>
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="px-2.5 py-0.5 rounded-lg bg-blue-50 text-[#0B192C] border border-blue-200/70 text-[11px] font-bold">${escapeHtml(asm.mata_pelajaran)}</span>
                <span class="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold">${escapeHtml(asm.kelas_target || "Semua Kelas")}</span>
                <span class="px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">KKTP ${asm.kktp || 75}</span>
              </div>
              <h2 class="text-lg font-extrabold text-[#0B192C] mt-1">${escapeHtml(asm.judul)}</h2>
              <div class="flex flex-wrap items-center gap-2 mt-2">
                <span class="sapa-badge-nowrap inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200/80 text-xs font-bold">
                  <i data-lucide="list-ordered" class="w-3.5 h-3.5"></i>
                  <span>${questions.length} Butir Soal</span>
                </span>
                <span class="sapa-badge-nowrap inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg ${
                  isWeightExact100
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-amber-50 text-amber-800 border border-amber-200"
                } text-xs font-bold">
                  <i data-lucide="${isWeightExact100 ? "check-circle-2" : "scale"}" class="w-3.5 h-3.5"></i>
                  <span>Total Bobot ${totalPoin} Poin</span>
                </span>
                <span class="sapa-badge-nowrap inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 text-sky-800 border border-sky-200/80 text-xs font-bold">
                  <i data-lucide="timer" class="w-3.5 h-3.5"></i>
                  <span>Durasi ${asm.durasi || 60} Menit</span>
                </span>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-distribute-100-points" title="Bagi total 100 poin secara merata ke seluruh butir soal"
              class="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-800 hover:text-white border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 transition">
              <i data-lucide="divide-circle" class="w-4 h-4"></i>
              <span>Bagi Rata 100 Poin</span>
            </button>
            <div class="relative inline-block" id="wrap-q-template-menu">
              <button type="button" id="btn-toggle-q-template-menu" aria-expanded="${state.questionTemplateMenuOpen ? "true" : "false"}" aria-haspopup="menu"
                class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200/80 text-xs font-bold inline-flex items-center gap-1.5 transition">
                <i data-lucide="file-down" class="w-4 h-4"></i>
                <span>Pilih Template</span>
                <i data-lucide="chevron-down" class="w-3.5 h-3.5 transition-transform duration-150 ${state.questionTemplateMenuOpen ? "rotate-180" : ""}"></i>
              </button>
              ${
                state.questionTemplateMenuOpen
                  ? `<div role="menu" class="sapa-template-popover absolute right-0 sm:left-0 sm:right-auto mt-1.5 w-60 rounded-2xl bg-white border border-slate-200 shadow-xl p-1.5 z-50 space-y-1">
                      <button type="button" role="menuitem" data-download-q-template="xlsx"
                        class="w-full text-left px-3 py-2 rounded-xl hover:bg-emerald-50 text-slate-800 text-xs font-semibold flex items-center gap-2.5 transition">
                        <span class="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                          <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
                        </span>
                        <span class="min-w-0">
                          <span class="block font-bold">Template Excel (.xlsx)</span>
                          <span class="block text-[10px] text-slate-500">Workbook resmi 4 sheet</span>
                        </span>
                      </button>
                      <button type="button" role="menuitem" data-download-q-template="docx"
                        class="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 text-slate-800 text-xs font-semibold flex items-center gap-2.5 transition">
                        <span class="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                          <i data-lucide="file-text" class="w-4 h-4"></i>
                        </span>
                        <span class="min-w-0">
                          <span class="block font-bold">Template Word (.docx)</span>
                          <span class="block text-[10px] text-slate-500">Kartu soal terstruktur (.docx)</span>
                        </span>
                      </button>
                    </div>`
                  : ""
              }
            </div>
            <label class="cursor-pointer px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="upload" class="w-4 h-4"></i>
              <span>Impor Soal</span>
              <input type="file" id="input-import-questions-excel" accept=".xlsx,.xls,.docx" class="hidden" />
            </label>
            <button type="button" id="btn-export-q-excel" class="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
              <span>Ekspor Excel</span>
            </button>
            <button type="button" id="btn-preview-q-doc" class="px-3 py-2 rounded-xl bg-[#0B192C] hover:bg-blue-900 text-white text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="printer" class="w-4 h-4"></i>
              <span>Cetak / PDF / Word</span>
            </button>
            <button type="button" id="btn-open-add-question" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs">
              <i data-lucide="plus" class="w-4 h-4"></i>
              <span>Tambah Soal</span>
            </button>
          </div>
        </div>
      </div>

      ${
        state.questionImportReport && String(state.questionImportReport.assessmentId) === String(asm.id)
          ? (() => {
              const rep = state.questionImportReport;
              const rej = Array.isArray(rep.rejected) ? rep.rejected : [];
              const hasRej = rej.length > 0;
              return `
                <div class="rounded-2xl border ${
                  hasRej ? "border-amber-300 bg-amber-50/70" : "border-emerald-300 bg-emerald-50/70"
                } p-4 space-y-2.5 shadow-2xs">
                  <div class="flex items-start justify-between gap-3">
                    <div class="flex items-start gap-2.5">
                      <div class="w-8 h-8 rounded-xl ${
                        hasRej ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"
                      } flex items-center justify-center shrink-0 mt-0.5">
                        <i data-lucide="${hasRej ? "alert-circle" : "check-circle-2"}" class="w-4 h-4"></i>
                      </div>
                      <div class="text-xs space-y-1">
                        <div class="font-extrabold text-slate-900">
                          Ringkasan Impor Soal (${escapeHtml(rep.fileName)})
                        </div>
                        <div class="flex flex-wrap gap-2">
                          <span class="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-bold">${rep.importedCount} Soal Berhasil Diimpor</span>
                          <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">${rep.skippedEmpty} Baris/Kartu Kosong Dilewati</span>
                          ${hasRej ? `<span class="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-bold">${rej.length} Ditolak</span>` : ""}
                        </div>
                      </div>
                    </div>
                    <button type="button" id="btn-close-q-import-report" title="Tutup ringkasan"
                      class="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-600">
                      <i data-lucide="x" class="w-4 h-4"></i>
                    </button>
                  </div>
                  ${
                    hasRej
                      ? `<div class="rounded-xl bg-white border border-amber-200/90 p-3 space-y-1 max-h-44 overflow-y-auto text-xs">
                          <div class="font-bold text-rose-700">Daftar baris/kartu yang ditolak:</div>
                          <ul class="list-disc pl-5 space-y-0.5 text-slate-700">
                            ${rej.map((item) => `<li><strong>${escapeHtml(item.ref)}</strong>: ${escapeHtml(item.reason)}</li>`).join("")}
                          </ul>
                        </div>`
                      : ""
                  }
                </div>
              `;
            })()
          : ""
      }

      <div class="space-y-3">
        ${
          questions.length === 0
            ? `<div class="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-400">
                Belum ada butir soal pada paket ini. Klik <strong>Tambah Soal</strong> atau <strong>Impor Soal</strong> (.xlsx / .docx).
              </div>`
            : questions
                .map((q, idx) => {
                  const badge = formatQuestionTypeBadge(q.tipe);
                  const meta = parseStructuredOptions(q);
                  return `
                    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
                      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div class="flex items-center gap-2">
                          <span class="w-8 h-8 rounded-xl bg-[#0B192C] text-white text-xs font-extrabold flex items-center justify-center sapa-tabular">${idx + 1}</span>
                          <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg border text-[11px] font-bold ${badge.cls}">${badge.code} — ${badge.label}</span>
                          <span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold sapa-tabular">Bobot: ${q.poin || 1}</span>
                        </div>
                        <div class="flex items-center gap-1.5">
                          <button type="button" data-move-q-up="${q.id}" ${idx === 0 ? "disabled" : ""} title="Naikkan Urutan"
                            class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-xs font-bold">▲</button>
                          <button type="button" data-move-q-down="${q.id}" ${idx === questions.length - 1 ? "disabled" : ""} title="Turunkan Urutan"
                            class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-xs font-bold">▼</button>
                          <button type="button" data-edit-question="${q.id}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">Edit</button>
                          <button type="button" data-delete-question="${q.id}" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 text-xs font-semibold">Hapus</button>
                        </div>
                      </div>

                      ${(() => {
                        const hasStimText = hasMeaningfulHtmlContent(q.stimulus_bacaan);
                        const hasStimImg = Boolean(String(q.stimulus_img_url || "").trim());
                        if (!hasStimText && !hasStimImg) return "";
                        return `<div class="p-3 rounded-xl bg-blue-50/60 border border-blue-100 text-xs text-slate-700 space-y-2">
                          <div class="font-bold text-blue-900">Stimulus / Bacaan:</div>
                          ${hasStimText ? `<div class="prose prose-sm max-w-none sapa-stimulus-rich-text">${sanitizeRichHtml(q.stimulus_bacaan)}</div>` : ""}
                          ${hasStimImg && sanitizeUrl(q.stimulus_img_url) ? `<img src="${escapeHtml(sanitizeUrl(q.stimulus_img_url))}" class="max-h-40 rounded-lg border border-slate-200" />` : ""}
                        </div>`;
                      })()}

                      <div class="text-sm text-slate-900 leading-relaxed sapa-question-rich-text">${sanitizeRichHtml(q.pertanyaan || "")}</div>
                      ${sanitizeUrl(q.gambar_url) ? `<img src="${escapeHtml(sanitizeUrl(q.gambar_url))}" class="max-h-48 rounded-xl border border-slate-200" />` : ""}

                      ${
                        q.tipe === "PG" || q.tipe === "PGK"
                          ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                              ${["A", "B", "C", "D"]
                                .map((opt) => {
                                  const txt = q[`opsi_${opt.toLowerCase()}`];
                                  const img = sanitizeUrl(q[`opsi_img_${opt.toLowerCase()}`]);
                                  const keys = String(q.kunci_jawaban || "").split(",").map((k) => k.trim().toUpperCase());
                                  const isKey = keys.includes(opt);
                                  if (!txt && !img) return "";
                                  return `
                                    <div class="p-2.5 rounded-xl border ${isKey ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold" : "bg-slate-50 border-slate-200 text-slate-700"}">
                                      <span class="font-bold mr-1">${opt}.</span> ${escapeHtml(txt || "")}
                                      ${img ? `<img src="${escapeHtml(img)}" class="mt-1.5 max-h-24 rounded-lg" />` : ""}
                                    </div>`;
                                })
                                .join("")}
                            </div>`
                          : q.tipe === "BS" && Array.isArray(meta.bsItems) && meta.bsItems.length > 0
                          ? `<div class="space-y-1 text-xs">
                              ${meta.bsItems
                                .map(
                                  (b, bi) => `
                                <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                                  <span>${bi + 1}. ${escapeHtml(b.pernyataan)}</span>
                                  <span class="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-bold">${b.kunci === "B" ? "Benar" : "Salah"}</span>
                                </div>`
                                )
                                .join("")}
                            </div>`
                          : q.tipe === "JODOH" && Array.isArray(meta.jodohItems) && meta.jodohItems.length > 0
                          ? `<div class="space-y-1 text-xs">
                              ${meta.jodohItems
                                .map(
                                  (j, ji) => `
                                <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                                  <span>${ji + 1}. ${escapeHtml(j.kiri)}</span>
                                  <span class="font-bold text-emerald-700">→ ${escapeHtml(j.kanan)}</span>
                                </div>`
                                )
                                .join("")}
                            </div>`
                          : `<div class="text-xs font-semibold text-emerald-700">Kunci Jawaban: ${escapeHtml(q.kunci_jawaban || "-")}</div>`
                      }
                    </div>
                  `;
                })
                .join("")
        }
      </div>
    </div>
  `;
}

export function renderAssessmentModals() {
  let html = "";
  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects();

  if (state.modals.assessmentModal?.open) {
    const am = state.modals.assessmentModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <form id="form-save-assessment" class="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <h3 class="text-base font-extrabold text-[#0B192C]">${am.editId ? "Edit Paket Asesmen" : "Buat Paket Asesmen Baru"}</h3>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Judul Asesmen</label>
              <input type="text" id="input-asm-judul" required value="${escapeHtml(am.judul)}" placeholder="Contoh: Sumatif Akhir Bab 1 Bilangan Cacah"
                class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Mata Pelajaran</label>
                <select id="input-asm-mapel" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                  ${allowedSubjects.map((m) => `<option value="${escapeHtml(m)}" ${am.mapel === m ? "selected" : ""}>${escapeHtml(getSubjectShortLabel(m))}</option>`).join("")}
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Asesmen</label>
                <select id="input-asm-jenis" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                  ${JENIS_SUMATIF_OPTIONS.map((j) => `<option value="${escapeHtml(j)}" ${am.jenisSumatif === j ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
                </select>
              </div>
            </div>
            ${
              am.mapel === "LAINNYA (ISI MANUAL)"
                ? `<div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Nama Mapel Manual</label>
                    <input type="text" id="input-asm-custom-mapel" required value="${escapeHtml(am.customMapel)}" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm uppercase" />
                  </div>`
                : ""
            }
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Sasaran</label>
              <label class="flex items-center gap-2 text-xs font-semibold text-blue-700 mb-1.5 cursor-pointer">
                <input type="checkbox" id="chk-asm-all-classes" ${am.allClassesSelected ? "checked" : ""} class="rounded" />
                <span>Semua Kelas Kewenangan</span>
              </label>
              ${
                !am.allClassesSelected
                  ? `<div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                      ${allowedClasses
                        .map(
                          (c) => `
                        <label class="flex items-center gap-1.5 text-xs cursor-pointer">
                          <input type="checkbox" class="chk-asm-class rounded" value="${escapeHtml(c)}" ${(am.selectedClasses || []).includes(c) ? "checked" : ""} />
                          <span>${escapeHtml(c)}</span>
                        </label>`
                        )
                        .join("")}
                    </div>`
                  : ""
              }
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Semester</label>
                <select id="input-asm-semester" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs bg-white">
                  <option value="1 (Ganjil)" ${am.semester === "1 (Ganjil)" ? "selected" : ""}>1 (Ganjil)</option>
                  <option value="2 (Genap)" ${am.semester === "2 (Genap)" ? "selected" : ""}>2 (Genap)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Tahun</label>
                <input type="text" id="input-asm-tahun" value="${escapeHtml(am.tahunPelajaran)}" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs" />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Durasi (Mnt)</label>
                <input type="number" id="input-asm-durasi" min="5" value="${am.durasi || 60}" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs" />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">KKTP</label>
                <input type="number" id="input-asm-kktp" min="0" max="100" value="${am.kktp || 75}" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs" />
              </div>
            </div>
            <label class="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <input type="checkbox" id="chk-asm-active" ${am.isActive ? "checked" : ""} class="rounded" />
              <span>Aktifkan Paket Asesmen (Tampil di Portal Murid)</span>
            </label>

            <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2.5">
              <label class="flex items-center gap-2 text-xs font-bold text-[#0B192C] cursor-pointer">
                <input type="checkbox" id="chk-asm-use-schedule" ${am.useSchedule ? "checked" : ""} class="rounded" />
                <span>Jadwal Waktu Aktif &amp; Tutup Otomatis (Opsional)</span>
              </label>
              <div id="asm-schedule-fields" class="${am.useSchedule ? "grid" : "hidden"} grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Waktu Mulai Aktif</label>
                  <input type="datetime-local" id="input-asm-jadwal-mulai" value="${escapeHtml(am.jadwalMulai || "")}"
                    class="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Waktu Berakhir / Tutup Otomatis</label>
                  <input type="datetime-local" id="input-asm-jadwal-selesai" value="${escapeHtml(am.jadwalSelesai || "")}"
                    class="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold" />
                </div>
                <p class="sm:col-span-2 text-[11px] text-slate-500 leading-relaxed">
                  Sebelum jam mulai berstatus <strong>Terjadwal</strong>, otomatis <strong>Aktif</strong> saat jam mulai tiba, dan otomatis ditutup serta mengumpulkan ujian aktif saat jam berakhir.
                </p>
              </div>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-asm" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold">Simpan Paket</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.modals.deleteAssessmentModal?.open && state.modals.deleteAssessmentModal.assessmentObj) {
    const obj = state.modals.deleteAssessmentModal.assessmentObj;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-rose-700">Hapus Paket Asesmen?</h3>
          <p class="text-xs sm:text-sm text-slate-600">
            Hapus paket <strong>${escapeHtml(obj.judul)}</strong> beserta <strong>${state.modals.deleteAssessmentModal.questionCount}</strong> butir soalnya?
          </p>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-delete-asm" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-delete-asm" class="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold">Ya, Hapus</button>
          </div>
        </div>
      </div>
    `;
  }

  return html;
}

function renderQuestionFullPageEditor(asm, questions) {
  const qm = state.modals.questionModal;
  const tipe = qm.tipe || "PG";
  const pgkKeys = String(qm.kunci || "").split(",").map((s) => s.trim().toUpperCase());
  const existingIdx = qm.editId ? questions.findIndex((x) => String(x.id) === String(qm.editId)) : -1;
  const questionNo = existingIdx >= 0 ? existingIdx + 1 : questions.length + 1;

  const otherPoints = questions
    .filter((q) => !qm.editId || String(q.id) !== String(qm.editId))
    .reduce((acc, q) => acc + Number(q.poin || 0), 0);
  const currentTotalPoin = Math.round((otherPoints + Number(qm.poin || 0)) * 100) / 100;
  const remainingTo100 = Math.round((100 - currentTotalPoin) * 100) / 100;
  const reusableStimuli = getReusableStimulusList(asm.id);
  const qBadge = formatQuestionTypeBadge(tipe);

  return `
    <div class="space-y-5 sapa-page-enter">
      <!-- HEADER HALAMAN PENUH EDITOR SOAL -->
      <div class="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <button type="button" id="btn-close-question-modal" title="Kembali ke Daftar Soal"
            class="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-2 transition shrink-0">
            <i data-lucide="arrow-left" class="w-4 h-4"></i>
            <span>Kembali ke Daftar Soal</span>
          </button>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-lg bg-blue-50 text-[#0B192C] border border-blue-200/70 text-[11px] font-bold">${escapeHtml(asm.mata_pelajaran)}</span>
              <span class="text-xs text-slate-500 truncate">${escapeHtml(asm.judul)}</span>
            </div>
            <h2 class="text-lg sm:text-xl font-extrabold text-[#0B192C] mt-0.5">
              ${qm.editId ? `Edit Butir Soal No. ${questionNo}` : `Tambah Butir Soal No. ${questionNo}`}
            </h2>
          </div>
        </div>
        <span class="sapa-badge-nowrap px-3 py-1.5 rounded-xl border text-xs font-bold ${qBadge.cls}">
          ${qBadge.code} — ${qBadge.label}
        </span>
      </div>

      <form id="form-save-question" class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <!-- KOLOM UTAMA (KIRI - LEGA & TERSTRUKTUR) -->
        <div class="xl:col-span-8 space-y-5">
          <!-- TIPE SOAL & BOBOT POIN -->
          <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div class="sm:col-span-2">
                <label class="block text-xs font-bold text-slate-700 mb-1.5">Tipe Soal</label>
                <select id="input-q-tipe" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white">
                  ${QUESTION_TYPES.map((t) => `<option value="${t.code}" ${tipe === t.code ? "selected" : ""}>${t.code} — ${t.label}</option>`).join("")}
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1.5">Bobot / Poin</label>
                <input type="number" id="input-q-poin" min="0.5" step="0.5" value="${qm.poin || 2}" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-bold" />
              </div>
            </div>
          </div>

          <!-- STIMULUS / TEKS BACAAN (OPSIONAL + REUSABLE STIMULUS) -->
          <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label class="text-sm font-extrabold text-[#0B192C]">Stimulus / Teks Bacaan (Opsional)</label>
                <p class="text-[11px] text-slate-500">Kelompok soal yang memakai stimulus sama tidak akan diacak urutannya saat ujian.</p>
              </div>
              <label class="cursor-pointer px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-xs font-bold inline-flex items-center gap-1.5 transition">
                <i data-lucide="image-plus" class="w-3.5 h-3.5"></i>
                <span>Unggah Gambar Stimulus</span>
                <input type="file" id="input-q-stimulus-img" accept="image/*" class="hidden" />
              </label>
            </div>

            ${
              reusableStimuli.length > 0
                ? `<div class="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2">
                    <span class="text-xs font-bold text-slate-700 shrink-0 inline-flex items-center gap-1.5">
                      <i data-lucide="copy" class="w-3.5 h-3.5 text-[#2563EB]"></i>
                      <span>Gunakan Stimulus Sebelumnya:</span>
                    </span>
                    <select id="select-reuse-stimulus" class="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-medium">
                      <option value="">-- Pilih teks bacaan / stimulus yang sudah ada --</option>
                      ${reusableStimuli.map((st) => `<option value="${escapeHtml(st.id)}">${escapeHtml(st.label)}</option>`).join("")}
                    </select>
                  </div>`
                : ""
            }

            ${renderRichTextToolbar("rte-q-stimulus")}
            <div id="rte-q-stimulus" contenteditable="true" class="sapa-rte-editor !min-h-[105px]">${sanitizeRichHtml(qm.stimulusBacaan || "")}</div>
            ${
              sanitizeUrl(qm.stimulusImgUrl)
                ? `<div class="flex items-center gap-3 pt-1">
                    <img src="${escapeHtml(sanitizeUrl(qm.stimulusImgUrl))}" class="max-h-36 rounded-xl border border-slate-200" />
                    <button type="button" id="btn-remove-stimulus-img" class="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold">Hapus Gambar</button>
                  </div>`
                : ""
            }
          </div>

          <!-- PERTANYAAN/SOAL -->
          <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="text-sm font-extrabold text-[#0B192C]">Pertanyaan/Soal</label>
              <label class="cursor-pointer px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-xs font-bold inline-flex items-center gap-1.5 transition">
                <i data-lucide="image-plus" class="w-3.5 h-3.5"></i>
                <span>Unggah Gambar Soal</span>
                <input type="file" id="input-q-image" accept="image/*" class="hidden" />
              </label>
            </div>
            ${renderRichTextToolbar("rte-q-pertanyaan")}
            <div id="rte-q-pertanyaan" contenteditable="true" class="sapa-rte-editor !min-h-[140px]">${sanitizeRichHtml(qm.pertanyaan || "")}</div>
            ${
              sanitizeUrl(qm.uploadedImageUrl || qm.gambarUrl)
                ? `<div class="mt-2 flex items-center gap-3">
                    <img src="${escapeHtml(sanitizeUrl(qm.uploadedImageUrl || qm.gambarUrl))}" class="max-h-40 rounded-xl border border-slate-200" />
                    <button type="button" id="btn-remove-q-img" class="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold">Hapus Gambar Soal</button>
                  </div>`
                : ""
            }
          </div>

          <!-- AREA OPSI JAWABAN & KUNCI -->
          <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
            <div class="text-sm font-extrabold text-[#0B192C]">Opsi &amp; Kunci Jawaban</div>
            ${
              tipe === "PG" || tipe === "PGK"
                ? `
              <div class="space-y-3">
                ${
                  tipe === "PGK"
                    ? `<div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Skema Penilaian PGK</label>
                        <select id="input-q-pgk-mode" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white">
                          <option value="proporsional" ${qm.pgkScoringMode === "proporsional" ? "selected" : ""}>Proporsional (Sebagian benar tetap dapat poin)</option>
                          <option value="semua_benar" ${qm.pgkScoringMode === "semua_benar" ? "selected" : ""}>Semua Benar (Harus tepat seluruhnya)</option>
                          <option value="penalti" ${qm.pgkScoringMode === "penalti" ? "selected" : ""}>Penalti (Salah mengurangi nilai benar)</option>
                        </select>
                      </div>`
                    : ""
                }
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  ${["A", "B", "C", "D"]
                    .map((opt) => {
                      const val = qm[`opsi${opt}`] || "";
                      const imgVal = qm[`opsiImg${opt}`] || "";
                      const checked = tipe === "PG" ? qm.kunci === opt : pgkKeys.includes(opt);
                      return `
                        <div class="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                          <div class="flex items-center justify-between">
                            <label class="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                              <input type="${tipe === "PG" ? "radio" : "checkbox"}" name="q-kunci-opt" value="${opt}" ${checked ? "checked" : ""} />
                              <span>Opsi ${opt} (Kunci)</span>
                            </label>
                            <label class="cursor-pointer text-[11px] font-semibold text-blue-600">
                              + Gambar
                              <input type="file" data-opt-img-input="${opt}" accept="image/*" class="hidden" />
                            </label>
                          </div>
                          <input type="text" id="input-q-opsi-${opt}" value="${escapeHtml(val)}" placeholder="Teks pilihan ${opt}..."
                            class="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs" />
                          ${imgVal ? `<img src="${escapeHtml(imgVal)}" class="max-h-24 rounded-lg border border-slate-200" />` : ""}
                        </div>`;
                    })
                    .join("")}
                </div>
              </div>`
                : tipe === "BS"
                ? `
              <div class="space-y-2.5 p-3.5 rounded-2xl bg-purple-50/60 border border-purple-200">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold text-purple-900">Daftar Pernyataan Benar / Salah (Bisa lebih dari 1 butir)</span>
                  <button type="button" id="btn-add-bs-item" class="px-2.5 py-1 rounded-lg bg-purple-600 text-white text-[11px] font-bold">+ Tambah Pernyataan</button>
                </div>
                ${(qm.bsItems || [{ pernyataan: "", kunci: "B" }])
                  .map(
                    (item, idx) => `
                  <div class="flex items-center gap-2">
                    <input type="text" data-bs-text="${idx}" value="${escapeHtml(item.pernyataan)}" placeholder="Pernyataan ${idx + 1}..."
                      class="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs" />
                    <select data-bs-key="${idx}" class="px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold">
                      <option value="B" ${item.kunci === "B" ? "selected" : ""}>Benar</option>
                      <option value="S" ${item.kunci === "S" ? "selected" : ""}>Salah</option>
                    </select>
                    ${
                      (qm.bsItems || []).length > 1
                        ? `<button type="button" data-del-bs="${idx}" class="px-2 py-2 rounded-xl bg-rose-50 text-rose-600 text-xs font-bold">✕</button>`
                        : ""
                    }
                  </div>`
                  )
                  .join("")}
              </div>`
                : tipe === "ISIAN"
                ? `
              <div class="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2">
                <label class="block text-xs font-bold text-amber-900">Kunci Jawaban Isian Singkat (Pisahkan alternatif jawaban dengan tanda | atau koma)</label>
                <input type="text" id="input-q-isian-key" required value="${escapeHtml(qm.kunci)}" placeholder="Contoh: Banda Aceh|Kota Banda Aceh"
                  class="w-full px-3.5 py-2 rounded-xl border border-amber-300 bg-white text-sm font-semibold" />
                <p class="text-[11px] text-amber-800">Penilaian otomatis mengabaikan huruf besar/kecil (case-insensitive).</p>
              </div>`
                : `
              <div class="space-y-3 p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span class="text-xs font-extrabold text-emerald-900">Editor Pasangan Menjodohkan (Kolom Kiri ↔ Kolom Kanan)</span>
                    <p class="text-[11px] text-emerald-700/90">Isi pernyataan kiri dan pasangan kunci kanannya (opsional gambar). Di layar murid, kolom kanan otomatis diacak.</p>
                  </div>
                  <button type="button" id="btn-add-jodoh-item" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 transition">+ Tambah Pasangan</button>
                </div>

                <div class="hidden sm:grid sm:grid-cols-12 gap-2 px-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-800/80">
                  <div class="sm:col-span-5">Kolom Kiri (Premis / Soal)</div>
                  <div class="sm:col-span-2 text-center">Garis Kunci</div>
                  <div class="sm:col-span-5">Kolom Kanan (Pasangan Benar)</div>
                </div>

                <div class="space-y-2.5">
                  ${(qm.jodohItems || [{ kiri: "", kanan: "", kiriImg: "", kananImg: "" }])
                    .map((item, idx) => {
                      const pairColors = ["#2563EB", "#10B981", "#F59E0B", "#EC4899", "#8B5CF6", "#06B6D4"];
                      const c = pairColors[idx % pairColors.length];
                      return `
                    <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-white border border-emerald-200/80 shadow-2xs">
                      <div class="sm:col-span-5 space-y-1.5">
                        <div class="flex items-center gap-1.5">
                          <span class="w-5 h-5 rounded-md text-white text-[10px] font-extrabold flex items-center justify-center shrink-0" style="background:${c};">${idx + 1}</span>
                          <input type="text" data-jodoh-left="${idx}" value="${escapeHtml(item.kiri || "")}" placeholder="Premis Kiri ${idx + 1}..."
                            class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs" />
                        </div>
                        <div class="flex items-center justify-between gap-2 pl-6">
                          <label class="cursor-pointer text-[10px] font-semibold text-blue-600 hover:underline">+ Gambar Kiri<input type="file" data-jodoh-img-side="kiriImg" data-jodoh-img-idx="${idx}" accept="image/*" class="hidden" /></label>
                          ${item.kiriImg ? `<img src="${escapeHtml(item.kiriImg)}" class="h-10 rounded border border-slate-200" />` : ""}
                        </div>
                      </div>

                      <div class="sm:col-span-2 flex items-center justify-center gap-1 py-1">
                        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${c};"></span>
                        <span class="h-0.5 w-8 sm:w-full rounded-full" style="background:${c};"></span>
                        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${c};"></span>
                      </div>

                      <div class="sm:col-span-5 flex items-start gap-1.5">
                        <div class="flex-1 space-y-1.5">
                          <input type="text" data-jodoh-right="${idx}" value="${escapeHtml(item.kanan || "")}" placeholder="Pasangan Kanan ${idx + 1}..."
                            class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs" />
                          <div class="flex items-center justify-between gap-2">
                            <label class="cursor-pointer text-[10px] font-semibold text-blue-600 hover:underline">+ Gambar Kanan<input type="file" data-jodoh-img-side="kananImg" data-jodoh-img-idx="${idx}" accept="image/*" class="hidden" /></label>
                            ${item.kananImg ? `<img src="${escapeHtml(item.kananImg)}" class="h-10 rounded border border-slate-200" />` : ""}
                          </div>
                        </div>
                        ${
                          (qm.jodohItems || []).length > 1
                            ? `<button type="button" data-del-jodoh="${idx}" title="Hapus pasangan" class="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white text-xs font-bold transition">✕</button>`
                            : ""
                        }
                      </div>
                    </div>`;
                    })
                    .join("")}
                </div>
              </div>`
            }
          </div>
        </div>

        <!-- PANEL SAMPING (KANAN - PROGRES BOBOT, PRATINJAU MURID, & AKSI SIMPAN) -->
        <aside class="xl:col-span-4 space-y-4 xl:sticky xl:top-24">
          <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
            <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">Progres Bobot Paket</h3>
            <div class="flex items-baseline justify-between">
              <span class="text-2xl font-extrabold text-[#0B192C] sapa-tabular">${currentTotalPoin}</span>
              <span class="text-xs font-bold ${
                remainingTo100 === 0 ? "text-emerald-600" : remainingTo100 > 0 ? "text-amber-600" : "text-rose-600"
              }">
                ${
                  remainingTo100 === 0
                    ? "Pas 100 Poin"
                    : remainingTo100 > 0
                    ? `Sisa ${remainingTo100} Poin ke 100`
                    : `Lebih ${Math.abs(remainingTo100)} Poin`
                }
              </span>
            </div>
            <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
              <div class="h-full rounded-full transition-all ${
                remainingTo100 === 0 ? "bg-emerald-500" : remainingTo100 > 0 ? "bg-amber-500" : "bg-rose-500"
              }" style="width: ${Math.min(100, Math.max(0, currentTotalPoin))}%"></div>
            </div>
            <p class="text-[11px] text-slate-500">Skala nilai akhir murid otomatis dikonversi ke rentang 0–100.</p>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
            <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">Pratinjau Tampilan Murid</h3>
            <div class="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
              <div class="flex items-center gap-2">
                <span class="px-2 py-0.5 rounded-md bg-[#0B192C] text-white font-bold text-[10px]">Soal No. ${questionNo}</span>
                <span class="px-2 py-0.5 rounded-md border text-[10px] font-bold ${qBadge.cls}">${qBadge.label}</span>
              </div>
              ${
                hasMeaningfulHtmlContent(qm.stimulusBacaan) || sanitizeUrl(qm.stimulusImgUrl)
                  ? `<div class="p-2 rounded-lg bg-blue-50/70 border border-blue-200/70 text-[11px] text-slate-700 line-clamp-3">
                      ${hasMeaningfulHtmlContent(qm.stimulusBacaan) ? sanitizeRichHtml(qm.stimulusBacaan) : "(Gambar Stimulus Terpasang)"}
                    </div>`
                  : ""
              }
              <div class="text-slate-800 leading-relaxed line-clamp-4">
                ${hasMeaningfulHtmlContent(qm.pertanyaan) ? sanitizeRichHtml(qm.pertanyaan) : `<span class="text-slate-400 italic">Tulis pertanyaan di sebelah kiri...</span>`}
              </div>
            </div>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-2.5">
            <button type="submit" id="btn-save-question-only"
              class="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-xs transition">
              <i data-lucide="save" class="w-4 h-4"></i>
              <span>Simpan Butir Soal</span>
            </button>
            ${
              !qm.editId
                ? `<button type="button" id="btn-save-and-next-question"
                    class="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-xs transition">
                    <i data-lucide="plus-circle" class="w-4 h-4"></i>
                    <span>Simpan &amp; Tambah Soal Berikutnya</span>
                  </button>`
                : ""
            }
            <button type="button" id="btn-cancel-question-modal"
              class="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition">
              Batal
            </button>
          </div>
        </aside>
      </form>
    </div>
  `;
}

export function bindAssessmentsEvents() {
  // Filter & Sort Paket
  document.getElementById("filter-asm-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.filters.asmSearch = e.target.value;
    triggerRender();
    const inp = document.getElementById("filter-asm-search");
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  });
  document.getElementById("filter-asm-mapel")?.addEventListener("change", (e) => { state.filters.asmMapel = e.target.value; triggerRender(); });
  document.getElementById("filter-asm-kelas")?.addEventListener("change", (e) => { state.filters.asmKelas = e.target.value; triggerRender(); });
  document.getElementById("filter-asm-semester")?.addEventListener("change", (e) => { state.filters.asmSemester = e.target.value; triggerRender(); });
  document.getElementById("filter-asm-status")?.addEventListener("change", (e) => { state.filters.asmStatus = e.target.value; triggerRender(); });
  document.getElementById("filter-asm-sort")?.addEventListener("change", (e) => { state.filters.asmSort = e.target.value; triggerRender(); });

  // Open Add/Edit/Delete Paket (terintegrasi KKTP otomatis dari Setting KKTP)
  document.getElementById("btn-open-add-assessment")?.addEventListener("click", () => {
    const allowedSubjects = getAllowedSubjects();
    const allowedClasses = getAllowedClasses();
    const defMapel = allowedSubjects[0] || "MATEMATIKA";
    const defKelas = allowedClasses[0] || "";
    const autoKktp = getClassKktpConfig(defKelas, defMapel).kktp || 75;
    const activeJenis = getActiveSubmenuJenis() || "Sumatif Lingkup Materi";
    const effPeriod = getEffectivePrintPeriod(state.settings.school);
    state.modals.assessmentModal = {
      open: true,
      editId: null,
      mapel: defMapel,
      customMapel: "",
      jenisSumatif: activeJenis,
      judul: "",
      selectedClasses: [],
      allClassesSelected: true,
      semester: effPeriod.semesterStorage,
      tahunPelajaran: effPeriod.tahunPelajaran,
      durasi: 60,
      kktp: autoKktp,
      isActive: true,
      useSchedule: false,
      jadwalMulai: "",
      jadwalSelesai: ""
    };
    triggerRender();
  });

  document.querySelectorAll("[data-edit-asm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const a = state.data.assessments.find((x) => String(x.id) === String(btn.getAttribute("data-edit-asm")));
      if (!a) return;
      const allowedSubjects = getAllowedSubjects();
      const isPreset = allowedSubjects.includes(a.mata_pelajaran);
      const isAll = !a.kelas_target || String(a.kelas_target).toLowerCase() === "semua kelas";
      const sched = getAssessmentSchedule(a);
      state.modals.assessmentModal = {
        open: true,
        editId: a.id,
        mapel: isPreset ? a.mata_pelajaran : "LAINNYA (ISI MANUAL)",
        customMapel: isPreset ? "" : a.mata_pelajaran,
        jenisSumatif: normalizeJenisSumatif(a.jenis_sumatif),
        judul: a.judul || "",
        selectedClasses: isAll ? [] : String(a.kelas_target).split(",").map((s) => s.trim()),
        allClassesSelected: isAll,
        semester: a.semester || "1 (Ganjil)",
        tahunPelajaran: a.tahun_pelajaran || "2026/2027",
        durasi: a.durasi || 60,
        kktp: a.kktp || 75,
        isActive: Boolean(a.is_active),
        useSchedule: sched.hasSchedule,
        jadwalMulai: toLocalDateTimeInputValue(sched.startIso),
        jadwalSelesai: toLocalDateTimeInputValue(sched.endIso)
      };
      triggerRender();
    });
  });

  document.querySelectorAll("[data-toggle-asm-active]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const a = state.data.assessments.find((x) => String(x.id) === String(btn.getAttribute("data-toggle-asm-active")));
      if (!a || !supabaseClient) return;
      await supabaseClient.from("assessments").update({ is_active: !a.is_active }).eq("id", a.id);
      await fetchAllData(false);
    });
  });

  document.querySelectorAll("[data-delete-asm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const a = state.data.assessments.find((x) => String(x.id) === String(btn.getAttribute("data-delete-asm")));
      if (!a) return;
      const qCount = state.data.questions.filter((q) => String(q.assessment_id) === String(a.id)).length;
      state.modals.deleteAssessmentModal = { open: true, assessmentObj: a, questionCount: qCount };
      triggerRender();
    });
  });

  document.getElementById("input-asm-mapel")?.addEventListener("change", (e) => {
    state.modals.assessmentModal.mapel = e.target.value;
    if (!state.modals.assessmentModal.editId) {
      const targetCls = state.modals.assessmentModal.selectedClasses?.[0] || getAllowedClasses()[0] || "";
      state.modals.assessmentModal.kktp = getClassKktpConfig(targetCls, e.target.value).kktp || 75;
    }
    triggerRender();
  });
  document.getElementById("chk-asm-all-classes")?.addEventListener("change", (e) => {
    state.modals.assessmentModal.allClassesSelected = e.target.checked;
    triggerRender();
  });
  document.querySelectorAll(".chk-asm-class").forEach((chk) => {
    chk.addEventListener("change", () => {
      const sel = Array.from(document.querySelectorAll(".chk-asm-class:checked")).map((c) => c.value);
      state.modals.assessmentModal.selectedClasses = sel;
      if (!state.modals.assessmentModal.editId && sel[0]) {
        state.modals.assessmentModal.kktp = getClassKktpConfig(sel[0], state.modals.assessmentModal.mapel).kktp || 75;
        const kktpEl = document.getElementById("input-asm-kktp");
        if (kktpEl) kktpEl.value = state.modals.assessmentModal.kktp;
      }
    });
  });
  document.getElementById("chk-asm-use-schedule")?.addEventListener("change", (e) => {
    const checked = e.target.checked;
    state.modals.assessmentModal.useSchedule = checked;
    const fields = document.getElementById("asm-schedule-fields");
    if (fields) {
      fields.classList.toggle("hidden", !checked);
      fields.classList.toggle("grid", checked);
    }
  });

  document.getElementById("btn-cancel-asm")?.addEventListener("click", () => {
    state.modals.assessmentModal.open = false;
    triggerRender();
  });

  document.getElementById("form-save-assessment")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) return;

    const mapelSel = document.getElementById("input-asm-mapel")?.value;
    const finalMapel = mapelSel === "LAINNYA (ISI MANUAL)"
      ? String(document.getElementById("input-asm-custom-mapel")?.value || "").trim().toUpperCase()
      : mapelSel;

    const allCls = document.getElementById("chk-asm-all-classes")?.checked;
    const selCls = Array.from(document.querySelectorAll(".chk-asm-class:checked")).map((c) => c.value);

    const useSchedule = Boolean(document.getElementById("chk-asm-use-schedule")?.checked);
    const rawMulai = document.getElementById("input-asm-jadwal-mulai")?.value || "";
    const rawSelesai = document.getElementById("input-asm-jadwal-selesai")?.value || "";

    if (useSchedule && !rawMulai && !rawSelesai) {
      showToast("Isi minimal Waktu Mulai Aktif atau Waktu Berakhir jika penjadwalan diaktifkan.", "warning");
      return;
    }
    const startIso = useSchedule && rawMulai ? new Date(rawMulai).toISOString() : null;
    const endIso = useSchedule && rawSelesai ? new Date(rawSelesai).toISOString() : null;
    if (startIso && endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      showToast("Waktu Berakhir harus lebih besar dari Waktu Mulai Aktif.", "warning");
      return;
    }

    const payload = {
      judul: document.getElementById("input-asm-judul")?.value.trim(),
      mata_pelajaran: finalMapel,
      jenis_sumatif: document.getElementById("input-asm-jenis")?.value,
      kelas_target: allCls || selCls.length === 0 ? "Semua Kelas" : selCls.join(", "),
      semester: document.getElementById("input-asm-semester")?.value,
      tahun_pelajaran: document.getElementById("input-asm-tahun")?.value.trim(),
      durasi: Number(document.getElementById("input-asm-durasi")?.value || 60),
      kktp: Number(document.getElementById("input-asm-kktp")?.value || 75),
      is_active: Boolean(document.getElementById("chk-asm-active")?.checked),
      jadwal_mulai: startIso,
      jadwal_selesai: endIso,
      created_by: state.session?.profile?.id || null
    };

    const editId = state.modals.assessmentModal.editId;
    let res = editId
      ? await supabaseClient.from("assessments").update(payload).eq("id", editId).select().maybeSingle()
      : await supabaseClient.from("assessments").insert([payload]).select().maybeSingle();
    let error = res.error;

    if (error && /(jadwal_mulai|jadwal_selesai|schema cache)/i.test(String(error.message || ""))) {
      delete payload.jadwal_mulai;
      delete payload.jadwal_selesai;
      res = editId
        ? await supabaseClient.from("assessments").update(payload).eq("id", editId).select().maybeSingle()
        : await supabaseClient.from("assessments").insert([payload]).select().maybeSingle();
      error = res.error;
    }

    if (error) {
      showToast("Gagal menyimpan paket asesmen: " + error.message, "error");
      return;
    }
    const savedId = res.data?.id || editId;
    if (savedId) {
      saveLocalAssessmentSchedule(savedId, startIso || "", endIso || "");
    }
    state.modals.assessmentModal.open = false;
    await fetchAllData(false);
    showToast("Paket asesmen berhasil disimpan.", "success");
  });

  document.getElementById("btn-cancel-delete-asm")?.addEventListener("click", () => {
    state.modals.deleteAssessmentModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-delete-asm")?.addEventListener("click", async () => {
    const obj = state.modals.deleteAssessmentModal.assessmentObj;
    const supabaseClient = getSupabaseClient();
    if (!obj || !supabaseClient) return;
    await supabaseClient.from("questions").delete().eq("assessment_id", obj.id);
    await supabaseClient.from("assessments").delete().eq("id", obj.id);
    state.modals.deleteAssessmentModal.open = false;
    await fetchAllData(false);
    showToast("Paket asesmen berhasil dihapus.", "success");
  });

  // Navigasi ke Detail Workspace Soal
  document.querySelectorAll("[data-open-asm-detail]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.selectedAssessmentId = btn.getAttribute("data-open-asm-detail");
      state.filters.assessmentViewMode = "detail";
      state.questionTemplateMenuOpen = false;
      state.questionImportReport = null;
      triggerRender();
    });
  });
  document.getElementById("btn-back-asm-list")?.addEventListener("click", () => {
    state.filters.assessmentViewMode = "list";
    state.questionTemplateMenuOpen = false;
    state.questionImportReport = null;
    triggerRender();
  });

  // Bagi Rata 100 Poin ke seluruh butir soal pada paket aktif
  document.getElementById("btn-distribute-100-points")?.addEventListener("click", async () => {
    const supabaseClient = getSupabaseClient();
    const asmId = state.filters.selectedAssessmentId;
    if (!supabaseClient || !asmId) return;

    const qs = state.data.questions
      .filter((q) => String(q.assessment_id) === String(asmId))
      .sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0));

    if (qs.length === 0) {
      showToast("Belum ada butir soal untuk dibagi bobot poinnya.", "warning");
      return;
    }

    const n = qs.length;
    const isExactInt = 100 % n === 0;
    const basePoin = isExactInt ? 100 / n : Math.floor((100 / n) * 100) / 100;
    const updates = qs.map((q, idx) => {
      const poin =
        idx === n - 1 && !isExactInt
          ? Math.round((100 - basePoin * (n - 1)) * 100) / 100
          : basePoin;
      return { id: q.id, poin };
    });

    try {
      await Promise.all(
        updates.map((u) => supabaseClient.from("questions").update({ poin: u.poin }).eq("id", u.id))
      );
      const poinMap = new Map(updates.map((u) => [String(u.id), u.poin]));
      state.data.questions = state.data.questions.map((q) =>
        poinMap.has(String(q.id)) ? { ...q, poin: poinMap.get(String(q.id)) } : q
      );
      triggerRender();
      showToast(`Total 100 poin berhasil dibagi rata ke ${n} butir soal.`, "success");
    } catch (err) {
      showToast("Gagal membagi bobot poin: " + (err.message || "Kesalahan jaringan"), "error");
    }
  });

  // Pemilih Template (.xlsx / .docx), Impor Soal (.xlsx/.xls/.docx) & Ekspor Excel
  document.getElementById("btn-toggle-q-template-menu")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state.questionTemplateMenuOpen = !state.questionTemplateMenuOpen;
    triggerRender();
  });

  if (window.__sapaCloseTemplateMenuHandler) {
    document.removeEventListener("click", window.__sapaCloseTemplateMenuHandler);
  }
  if (state.questionTemplateMenuOpen) {
    window.__sapaCloseTemplateMenuHandler = (e) => {
      const wrap = document.getElementById("wrap-q-template-menu");
      if (wrap && !wrap.contains(e.target)) {
        state.questionTemplateMenuOpen = false;
        triggerRender();
      }
    };
    document.addEventListener("click", window.__sapaCloseTemplateMenuHandler);
  }

  document.querySelectorAll("[data-download-q-template]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const kind = btn.getAttribute("data-download-q-template");
      state.questionTemplateMenuOpen = false;
      triggerRender();
      try {
        const res = await downloadQuestionTemplate(kind);
        showToast(
          res.usedFallback
            ? `Template ${res.fileName} berhasil dibuat (fallback).`
            : `Mengunduh ${res.fileName}...`,
          "success"
        );
      } catch (err) {
        showToast(err?.message || "Gagal mengunduh template soal.", "error");
      }
    });
  });

  document.getElementById("btn-close-q-import-report")?.addEventListener("click", () => {
    state.questionImportReport = null;
    triggerRender();
  });

  document.getElementById("input-import-questions-excel")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const supabaseClient = getSupabaseClient();
    const asmId = state.filters.selectedAssessmentId;
    if (!file || !supabaseClient || !asmId) return;

    try {
      const existingQs = state.data.questions.filter((q) => String(q.assessment_id) === String(asmId));
      const parsed = await parseImportedQuestionsFile(file, {
        assessmentId: asmId,
        existingQuestions: existingQs
      });

      const inserts = parsed.validRecords.map((rec, idx) => ({
        ...rec,
        urutan: existingQs.length + idx + 1
      }));

      if (inserts.length > 0) {
        let { error } = await supabaseClient.from("questions").insert(inserts);
        if (error && /(opsi_json|stimulus_group)/i.test(String(error.message || ""))) {
          inserts.forEach((x) => {
            delete x.opsi_json;
            delete x.stimulus_group;
          });
          const retry = await supabaseClient.from("questions").insert(inserts);
          error = retry.error;
        }
        if (error) {
          showToast("Gagal impor soal: " + error.message, "error");
          return;
        }
      }

      state.questionImportReport = {
        assessmentId: asmId,
        fileName: file.name,
        sourceType: parsed.sourceType,
        importedCount: inserts.length,
        skippedEmpty: parsed.skippedEmpty,
        rejected: parsed.rejected
      };

      if (inserts.length > 0) {
        await fetchAllData(false);
        showToast(
          `${inserts.length} butir soal berhasil diimpor${parsed.rejected.length ? ` (${parsed.rejected.length} ditolak)` : ""}.`,
          parsed.rejected.length ? "warning" : "success"
        );
      } else {
        triggerRender();
        const firstRej = parsed.rejected[0];
        showToast(
          parsed.rejected.length > 0
            ? `Tidak ada soal diimpor: ${parsed.rejected.length} baris/kartu ditolak (${firstRej.ref}: ${firstRej.reason}).`
            : "Tidak ada soal baru yang terisi di dalam file (seluruh baris/kartu masih kosong).",
          "warning"
        );
      }
    } catch (err) {
      showToast(err?.message || "Gagal memproses file impor soal.", "error");
    }
  });

  document.getElementById("btn-export-q-excel")?.addEventListener("click", () => {
    exportQuestionsExcel(state.filters.selectedAssessmentId);
  });

  document.getElementById("btn-preview-q-doc")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "questions",
      params: { assessmentId: state.filters.selectedAssessmentId }
    };
    triggerRender();
  });

  // Tambah / Edit / Urutan / Hapus Butir Soal
  document.getElementById("btn-open-add-question")?.addEventListener("click", () => {
    state.modals.questionModal = {
      open: true,
      editId: null,
      tipe: "PG",
      stimulusBacaan: "",
      stimulusImgUrl: "",
      stimulusGroup: "",
      pertanyaan: "",
      opsiA: "",
      opsiB: "",
      opsiC: "",
      opsiD: "",
      opsiImgA: "",
      opsiImgB: "",
      opsiImgC: "",
      opsiImgD: "",
      kunci: "A",
      pgkScoringMode: "proporsional",
      bsItems: [{ pernyataan: "", kunci: "B" }],
      jodohItems: [{ kiri: "", kanan: "" }],
      poin: 2,
      gambarUrl: "",
      uploadedImageUrl: ""
    };
    triggerRender();
  });

  document.querySelectorAll("[data-edit-question]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = state.data.questions.find((x) => String(x.id) === String(btn.getAttribute("data-edit-question")));
      if (!q) return;
      const meta = parseStructuredOptions(q);
      state.modals.questionModal = {
        open: true,
        editId: q.id,
        tipe: q.tipe || "PG",
        stimulusBacaan: q.stimulus_bacaan || "",
        stimulusImgUrl: q.stimulus_img_url || "",
        stimulusGroup: q.stimulus_group || "",
        pertanyaan: q.pertanyaan || "",
        opsiA: q.opsi_a || "",
        opsiB: q.opsi_b || "",
        opsiC: q.opsi_c || "",
        opsiD: q.opsi_d || "",
        opsiImgA: q.opsi_img_a || "",
        opsiImgB: q.opsi_img_b || "",
        opsiImgC: q.opsi_img_c || "",
        opsiImgD: q.opsi_img_d || "",
        kunci: q.kunci_jawaban || "A",
        pgkScoringMode: meta.pgkScoringMode || "proporsional",
        bsItems: Array.isArray(meta.bsItems) && meta.bsItems.length > 0 ? meta.bsItems : [{ pernyataan: "", kunci: "B" }],
        jodohItems: Array.isArray(meta.jodohItems) && meta.jodohItems.length > 0 ? meta.jodohItems : [{ kiri: "", kanan: "" }],
        poin: q.poin || 2,
        gambarUrl: q.gambar_url || "",
        uploadedImageUrl: q.gambar_url || ""
      };
      triggerRender();
    });
  });

  document.querySelectorAll("[data-delete-question]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const qid = btn.getAttribute("data-delete-question");
      if (!supabaseClient || !qid) return;
      if (!confirm("Hapus butir soal ini?")) return;
      await supabaseClient.from("questions").delete().eq("id", qid);
      await fetchAllData(false);
      showToast("Butir soal dihapus.", "success");
    });
  });

  const swapQuestionOrder = async (qid, dir) => {
    const supabaseClient = getSupabaseClient();
    const asmId = state.filters.selectedAssessmentId;
    if (!supabaseClient || !asmId) return;
    const list = state.data.questions
      .filter((q) => String(q.assessment_id) === String(asmId))
      .sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0));
    const idx = list.findIndex((q) => String(q.id) === String(qid));
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;
    const cur = list[idx];
    const target = list[targetIdx];
    await Promise.all([
      supabaseClient.from("questions").update({ urutan: targetIdx + 1 }).eq("id", cur.id),
      supabaseClient.from("questions").update({ urutan: idx + 1 }).eq("id", target.id)
    ]);
    await fetchAllData(false);
  };

  document.querySelectorAll("[data-move-q-up]").forEach((btn) => {
    btn.addEventListener("click", () => swapQuestionOrder(btn.getAttribute("data-move-q-up"), -1));
  });
  document.querySelectorAll("[data-move-q-down]").forEach((btn) => {
    btn.addEventListener("click", () => swapQuestionOrder(btn.getAttribute("data-move-q-down"), 1));
  });

  // Binding inside Question Modal
  const syncQuestionModalDom = () => {
    const qm = state.modals.questionModal;
    const stimEl = document.getElementById("rte-q-stimulus");
    const pertEl = document.getElementById("rte-q-pertanyaan");
    if (stimEl) qm.stimulusBacaan = stimEl.innerHTML;
    if (pertEl) qm.pertanyaan = pertEl.innerHTML;
    const poinEl = document.getElementById("input-q-poin");
    if (poinEl) qm.poin = Number(poinEl.value || 2);
  };

  document.querySelectorAll("[data-rte-cmd]").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const target = document.getElementById(btn.getAttribute("data-rte-target"));
      if (target) target.focus();
      document.execCommand(btn.getAttribute("data-rte-cmd"), false, null);
    });
  });

  document.getElementById("input-q-tipe")?.addEventListener("change", (e) => {
    syncQuestionModalDom();
    state.modals.questionModal.tipe = e.target.value;
    triggerRender();
  });

  document.getElementById("select-reuse-stimulus")?.addEventListener("change", (e) => {
    const selectedId = e.target.value;
    if (!selectedId) return;
    syncQuestionModalDom();
    const stimuli = getReusableStimulusList(state.filters.selectedAssessmentId);
    const chosen = stimuli.find((s) => s.id === String(selectedId));
    if (chosen) {
      state.modals.questionModal.stimulusBacaan = chosen.stimulusBacaan;
      state.modals.questionModal.stimulusImgUrl = chosen.stimulusImgUrl;
      state.modals.questionModal.stimulusGroup = chosen.stimulusGroup;
      triggerRender();
      showToast("Stimulus sebelumnya berhasil diterapkan ke soal ini.", "success");
    }
  });

  document.getElementById("input-q-stimulus-img")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    syncQuestionModalDom();
    try {
      state.modals.questionModal.stimulusImgUrl = await uploadImageToStorage(file, "stimulus", 900);
      triggerRender();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  document.getElementById("btn-remove-stimulus-img")?.addEventListener("click", () => {
    syncQuestionModalDom();
    state.modals.questionModal.stimulusImgUrl = "";
    triggerRender();
  });

  document.getElementById("input-q-image")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    syncQuestionModalDom();
    try {
      const url = await uploadImageToStorage(file, "questions", 900);
      state.modals.questionModal.uploadedImageUrl = url;
      state.modals.questionModal.gambarUrl = url;
      triggerRender();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  document.getElementById("btn-remove-q-img")?.addEventListener("click", () => {
    syncQuestionModalDom();
    state.modals.questionModal.uploadedImageUrl = "";
    state.modals.questionModal.gambarUrl = "";
    triggerRender();
  });

  document.querySelectorAll("[data-opt-img-input]").forEach((inp) => {
    inp.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      const opt = inp.getAttribute("data-opt-img-input");
      if (!file || !opt) return;
      syncQuestionModalDom();
      try {
        state.modals.questionModal[`opsiImg${opt}`] = await uploadImageToStorage(file, "options", 600);
        triggerRender();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  document.getElementById("btn-add-bs-item")?.addEventListener("click", () => {
    syncQuestionModalDom();
    state.modals.questionModal.bsItems.push({ pernyataan: "", kunci: "B" });
    triggerRender();
  });
  document.querySelectorAll("[data-del-bs]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncQuestionModalDom();
      state.modals.questionModal.bsItems.splice(Number(btn.getAttribute("data-del-bs")), 1);
      triggerRender();
    });
  });

  document.getElementById("btn-add-jodoh-item")?.addEventListener("click", () => {
    syncQuestionModalDom();
    const lefts = Array.from(document.querySelectorAll("[data-jodoh-left]")).map((el) => el.value);
    const rights = Array.from(document.querySelectorAll("[data-jodoh-right]")).map((el) => el.value);
    const prev = state.modals.questionModal.jodohItems || [];
    state.modals.questionModal.jodohItems = lefts.map((kiri, i) => ({
      ...(prev[i] || {}),
      kiri,
      kanan: rights[i] || ""
    }));
    state.modals.questionModal.jodohItems.push({ kiri: "", kanan: "", kiriImg: "", kananImg: "" });
    triggerRender();
  });
  document.querySelectorAll("[data-del-jodoh]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncQuestionModalDom();
      const lefts = Array.from(document.querySelectorAll("[data-jodoh-left]")).map((el) => el.value);
      const rights = Array.from(document.querySelectorAll("[data-jodoh-right]")).map((el) => el.value);
      const prev = state.modals.questionModal.jodohItems || [];
      state.modals.questionModal.jodohItems = lefts.map((kiri, i) => ({
        ...(prev[i] || {}),
        kiri,
        kanan: rights[i] || ""
      }));
      state.modals.questionModal.jodohItems.splice(Number(btn.getAttribute("data-del-jodoh")), 1);
      triggerRender();
    });
  });
  document.querySelectorAll("[data-jodoh-img-input],[data-jodoh-img-side]").forEach((inp) => {
    inp.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      const side = inp.getAttribute("data-jodoh-img-side");
      const idx = Number(inp.getAttribute("data-jodoh-img-idx"));
      if (!file || !side || Number.isNaN(idx)) return;
      syncQuestionModalDom();
      try {
        const url = await uploadImageToStorage(file, "options", 600);
        if (!state.modals.questionModal.jodohItems[idx]) state.modals.questionModal.jodohItems[idx] = { kiri: "", kanan: "" };
        state.modals.questionModal.jodohItems[idx][side] = url;
        triggerRender();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  const closeQ = () => {
    state.modals.questionModal.open = false;
    triggerRender();
  };
  document.getElementById("btn-close-question-modal")?.addEventListener("click", closeQ);
  document.getElementById("btn-cancel-question-modal")?.addEventListener("click", closeQ);

  let saveAndAddNextFlag = false;
  document.getElementById("btn-save-and-next-question")?.addEventListener("click", () => {
    saveAndAddNextFlag = true;
    document.getElementById("form-save-question")?.requestSubmit();
  });

  document.getElementById("form-save-question")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const shouldAddNext = saveAndAddNextFlag;
    saveAndAddNextFlag = false;
    const supabaseClient = getSupabaseClient();
    const asmId = state.filters.selectedAssessmentId;
    if (!supabaseClient || !asmId) return;

    syncQuestionModalDom();
    const qm = state.modals.questionModal;
    const tipe = document.getElementById("input-q-tipe")?.value || "PG";
    const poin = Number(document.getElementById("input-q-poin")?.value || 2);

    let kunci = "";
    const opsiJson = {};
    let opsiA = "";
    let opsiB = "";
    let opsiC = "";
    let opsiD = "";

    if (tipe === "PG" || tipe === "PGK") {
      opsiA = document.getElementById("input-q-opsi-A")?.value.trim() || "";
      opsiB = document.getElementById("input-q-opsi-B")?.value.trim() || "";
      opsiC = document.getElementById("input-q-opsi-C")?.value.trim() || "";
      opsiD = document.getElementById("input-q-opsi-D")?.value.trim() || "";
      const checked = Array.from(document.querySelectorAll('input[name="q-kunci-opt"]:checked')).map((el) => el.value);
      kunci = checked.join(",");
      if (tipe === "PGK") {
        opsiJson.pgkScoringMode = document.getElementById("input-q-pgk-mode")?.value || "proporsional";
      }
    } else if (tipe === "BS") {
      const texts = Array.from(document.querySelectorAll("[data-bs-text]")).map((el) => el.value.trim());
      const keys = Array.from(document.querySelectorAll("[data-bs-key]")).map((el) => el.value);
      opsiJson.bsItems = texts.map((pernyataan, i) => ({ pernyataan, kunci: keys[i] || "B" }));
      kunci = keys.join(",");
    } else if (tipe === "ISIAN") {
      kunci = document.getElementById("input-q-isian-key")?.value.trim() || "";
    } else if (tipe === "JODOH") {
      const lefts = Array.from(document.querySelectorAll("[data-jodoh-left]")).map((el) => el.value.trim());
      const rights = Array.from(document.querySelectorAll("[data-jodoh-right]")).map((el) => el.value.trim());
      const prevItems = qm.jodohItems || [];
      opsiJson.jodohItems = lefts.map((kiri, i) => ({
        kiri,
        kanan: rights[i] || "",
        kiriImg: prevItems[i]?.kiriImg || "",
        kananImg: prevItems[i]?.kananImg || ""
      }));
      kunci = "JODOH";
    }

    const existingCount = state.data.questions.filter((q) => String(q.assessment_id) === String(asmId)).length;
    const payload = {
      assessment_id: asmId,
      urutan: qm.editId ? undefined : existingCount + 1,
      tipe,
      stimulus_bacaan: qm.stimulusBacaan || "",
      stimulus_img_url: qm.stimulusImgUrl || "",
      stimulus_group: qm.stimulusGroup || "",
      pertanyaan: qm.pertanyaan || "",
      opsi_a: opsiA,
      opsi_b: opsiB,
      opsi_c: opsiC,
      opsi_d: opsiD,
      opsi_img_a: qm.opsiImgA || "",
      opsi_img_b: qm.opsiImgB || "",
      opsi_img_c: qm.opsiImgC || "",
      opsi_img_d: qm.opsiImgD || "",
      opsi_json: opsiJson,
      kunci_jawaban: kunci,
      poin,
      gambar_url: qm.uploadedImageUrl || qm.gambarUrl || ""
    };
    if (qm.editId) delete payload.urutan;

    let { error } = qm.editId
      ? await supabaseClient.from("questions").update(payload).eq("id", qm.editId)
      : await supabaseClient.from("questions").insert([payload]);

    if (error && /(opsi_json|stimulus_img_url|stimulus_group)/i.test(String(error.message || ""))) {
      delete payload.opsi_json;
      delete payload.stimulus_img_url;
      delete payload.stimulus_group;
      const retry = qm.editId
        ? await supabaseClient.from("questions").update(payload).eq("id", qm.editId)
        : await supabaseClient.from("questions").insert([payload]);
      error = retry.error;
    }

    if (error) {
      showToast("Gagal menyimpan soal: " + error.message, "error");
      return;
    }

    if (shouldAddNext) {
      state.modals.questionModal = {
        open: true,
        editId: null,
        tipe: "PG",
        stimulusBacaan: "",
        stimulusImgUrl: "",
        stimulusGroup: "",
        pertanyaan: "",
        opsiA: "",
        opsiB: "",
        opsiC: "",
        opsiD: "",
        opsiImgA: "",
        opsiImgB: "",
        opsiImgC: "",
        opsiImgD: "",
        kunci: "A",
        pgkScoringMode: "proporsional",
        bsItems: [{ pernyataan: "", kunci: "B" }],
        jodohItems: [{ kiri: "", kanan: "" }],
        poin: 2,
        gambarUrl: "",
        uploadedImageUrl: ""
      };
      await fetchAllData(false);
      showToast("Butir soal tersimpan. Silakan lanjut membuat soal berikutnya.", "success");
    } else {
      state.modals.questionModal.open = false;
      await fetchAllData(false);
      showToast("Butir soal berhasil disimpan.", "success");
    }
  });
}
