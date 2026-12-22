import { ADMIN_DOC_TYPES, ADMIN_DOC_STATUSES, QUESTION_IMAGES_BUCKET } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { getEffectivePrintPeriod } from "../utils/reportKeys.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast, sanitizeUrl, getProfileInitials } from "../utils/formatters.js";
import {
  isAdminUser,
  isKepalaSekolah,
  canVerifyAdminDocs,
  getAllowedClasses,
  getAllowedSubjects,
  getSubjectShortLabel
} from "../utils/permissions.js";
import { normalizeMapelKey } from "../utils/reportKeys.js";
import { fetchAllData } from "../services/dataService.js";
import { exportTeacherAdminExcel, exportTableToPdf, exportTableToDocx } from "../services/exportService.js";

function ensureAdminDocModals() {
  if (!state.modals) state.modals = {};
  if (!state.modals.adminDocActionModal) {
    state.modals.adminDocActionModal = { open: false, mode: "", docId: "", note: "", busy: false };
  }
  if (!state.modals.adminDocChangeReqModal) {
    state.modals.adminDocChangeReqModal = {
      open: false,
      docId: "",
      note: "",
      proposedTitle: "",
      proposedUrl: "",
      busy: false
    };
  }
}

function getDocTypeTheme(jenisDokumen) {
  const s = String(jenisDokumen || "").trim().toLowerCase();
  if (s.includes("capaian pembelajaran") || s === "cp") return { cls: "sapa-doc-cp", icon: "target", short: "CP" };
  if (s.includes("tujuan pembelajaran") && !s.includes("alur")) return { cls: "sapa-doc-tp", icon: "check-square", short: "TP" };
  if (s.includes("alur tujuan") || s.includes("silabus") || s === "atp") return { cls: "sapa-doc-atp", icon: "git-branch", short: "ATP" };
  if (s.includes("modul ajar") || s.includes("rpp")) return { cls: "sapa-doc-modul", icon: "book-open-text", short: "Modul Ajar" };
  if (s.includes("prota") || s.includes("program tahunan")) return { cls: "sapa-doc-prota", icon: "calendar-range", short: "Prota" };
  if (s.includes("promes") || s.includes("program semester")) return { cls: "sapa-doc-promes", icon: "calendar-days", short: "Promes" };
  if (s.includes("jurnal")) return { cls: "sapa-doc-jurnal", icon: "notebook-pen", short: "Jurnal" };
  if (s.includes("kisi")) return { cls: "sapa-doc-kisi", icon: "list-checks", short: "Kisi-Kisi" };
  if (s.includes("jadwal")) return { cls: "sapa-doc-jadwal", icon: "clock", short: "Jadwal" };
  if (s.includes("kalender")) return { cls: "sapa-doc-kalender", icon: "calendar", short: "Kalender" };
  return { cls: "sapa-doc-other", icon: "file-text", short: String(jenisDokumen || "Dokumen") };
}

function isDocOwnedByUser(doc, prof) {
  if (!doc || !prof) return false;
  const ownerId = String(doc.owner_guru_id || doc.teacher_id || "").trim();
  const profId = String(prof.id || "").trim();
  if (ownerId && profId && ownerId === profId) return true;
  if (!ownerId) {
    const docName = String(doc.teacher_name || "").trim().toLowerCase();
    const profName = String(prof.nama_lengkap || "").trim().toLowerCase();
    if (docName && profName && docName === profName) return true;
  }
  return false;
}

function isSchoolWideDoc(doc) {
  if (!doc) return false;
  if (doc.is_school_wide === true) return true;
  const jenis = String(doc.jenis_dokumen || "").toLowerCase();
  const kelas = String(doc.kelas || "").trim().toLowerCase();
  if (jenis.includes("kalender") && (!kelas || kelas === "semua kelas" || kelas === "lintas kelas / umum")) {
    return true;
  }
  return false;
}

function getVisibleBaseAdminDocs() {
  const prof = state.session?.profile;
  const supervisor = canVerifyAdminDocs(prof);
  const all = Array.isArray(state.data.teacher_administrations) ? state.data.teacher_administrations : [];
  if (supervisor) return all;
  return all.filter((d) => isDocOwnedByUser(d, prof) || isSchoolWideDoc(d));
}

function getFilteredAdminDocs() {
  const baseDocs = getVisibleBaseAdminDocs();
  const qSearch = String(state.filters.adminDocSearch || "").trim().toLowerCase();
  const fTeacher = state.filters.adminDocTeacher || "ALL";
  const fClass = state.filters.adminDocClass || "ALL";
  const fMapel = state.filters.adminDocMapel || "ALL";
  const fType = state.filters.adminDocType || "ALL";
  const fStatus = state.filters.adminDocStatus || "ALL";
  const fVerify = state.filters.adminDocVerify || "ALL";
  const subjectsMaster = Array.isArray(state.data.subjects) ? state.data.subjects : [];

  return baseDocs.filter((d) => {
    if (fTeacher !== "ALL") {
      const ownerKey = String(d.owner_guru_id || d.teacher_id || d.teacher_name || "").trim();
      if (ownerKey !== fTeacher && String(d.teacher_name || "").trim() !== fTeacher) return false;
    }
    if (fClass !== "ALL") {
      if (fClass === "__UMUM__") {
        const k = String(d.kelas || "").trim();
        if (k && k.toLowerCase() !== "semua kelas" && k.toLowerCase() !== "lintas kelas / umum") return false;
      } else if (String(d.kelas || "").trim() !== fClass) {
        return false;
      }
    }
    if (fMapel !== "ALL") {
      if (fMapel === "__UMUM__") {
        if (String(d.mata_pelajaran || "").trim()) return false;
      } else {
        const docInfo = normalizeMapelKey(d.mata_pelajaran, subjectsMaster);
        if (docInfo.key !== fMapel && String(d.mata_pelajaran || "").trim() !== fMapel) return false;
      }
    }
    if (fType !== "ALL" && d.jenis_dokumen !== fType) return false;
    if (fStatus !== "ALL" && d.status !== fStatus) return false;
    if (fVerify === "verified" && !d.is_verified) return false;
    if (fVerify === "unverified" && d.is_verified) return false;
    if (fVerify === "change_req" && String(d.change_request_status || "") !== "pending") return false;
    if (qSearch) {
      const hay = `${d.judul || ""} ${d.teacher_name || ""} ${d.mata_pelajaran || ""} ${d.jenis_dokumen || ""}`.toLowerCase();
      if (!hay.includes(qSearch)) return false;
    }
    return true;
  });
}

async function updateAdminDocWithFallback(supabaseClient, docId, patch, optionalKeys = []) {
  let payload = { ...patch };
  let { error } = await supabaseClient.from("teacher_administrations").update(payload).eq("id", docId);
  if (error && optionalKeys.length > 0 && /column|schema cache/i.test(String(error.message || ""))) {
    const trimmed = { ...payload };
    optionalKeys.forEach((k) => delete trimmed[k]);
    const retry = await supabaseClient.from("teacher_administrations").update(trimmed).eq("id", docId);
    error = retry.error;
    payload = trimmed;
  }
  return { error, payload };
}

async function insertAdminDocWithFallback(supabaseClient, payload, optionalKeys = []) {
  let clean = { ...payload };
  let { error } = await supabaseClient.from("teacher_administrations").insert([clean]);
  if (error && optionalKeys.length > 0 && /column|schema cache/i.test(String(error.message || ""))) {
    const trimmed = { ...clean };
    optionalKeys.forEach((k) => delete trimmed[k]);
    const retry = await supabaseClient.from("teacher_administrations").insert([trimmed]);
    error = retry.error;
  }
  return { error };
}

function renderStatusPillControl(d, canEditStatus) {
  const cur = String(d.status || "Draft");
  const cls =
    cur === "Lengkap"
      ? "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
      : cur === "Revisi"
      ? "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800"
      : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700";

  if (!canEditStatus) {
    return `<span class="sapa-badge-nowrap h-6 px-2 rounded-full border text-[11px] font-bold inline-flex items-center">${escapeHtml(cur)}</span>`
      .replace("border text-[11px]", `border text-[11px] ${cls}`);
  }

  return `
    <select data-adm-status-select="${escapeHtml(d.id)}" aria-label="Status Dokumen"
      class="h-6 px-2 rounded-full border text-[11px] font-bold cursor-pointer focus:outline-none ${cls}">
      ${ADMIN_DOC_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${cur === s ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}
    </select>
  `;
}

function renderVerifyControl(d, canVerify) {
  const verifierName = d.verified_by_name || d.verified_by || "";
  const verifierRole = d.verified_by_role ? ` (${d.verified_by_role})` : "";
  const verifiedAtText = d.verified_at
    ? new Date(d.verified_at).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })
    : "";
  const tooltip = d.is_verified
    ? `Diverifikasi oleh ${verifierName || "Admin"}${verifierRole}${verifiedAtText ? ` pada ${verifiedAtText}` : ""}${d.verification_note ? ` • Catatan: ${d.verification_note}` : ""}`
    : "Belum diverifikasi";

  if (d.is_verified) {
    if (canVerify) {
      return `
        <button type="button" data-unverify-admdoc="${escapeHtml(d.id)}" title="${escapeHtml(tooltip)} (Klik untuk batalkan verifikasi)"
          class="h-6 px-2.5 rounded-full bg-emerald-100 hover:bg-rose-100 text-emerald-800 hover:text-rose-800 border border-emerald-200 hover:border-rose-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 text-[11px] font-bold inline-flex items-center gap-1 transition group">
          <span>✓ Terverifikasi</span>
          <span class="opacity-60 group-hover:opacity-100 text-[10px]">×</span>
        </button>
      `;
    }
    return `
      <span title="${escapeHtml(tooltip)}" class="sapa-badge-nowrap h-6 px-2.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 text-[11px] font-bold inline-flex items-center gap-1">
        <span>✓ Terverifikasi</span>
      </span>
    `;
  }

  if (canVerify) {
    return `
      <button type="button" data-verify-admdoc="${escapeHtml(d.id)}"
        class="h-6 px-2.5 rounded-full bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800 text-[11px] font-bold inline-flex items-center gap-1 transition">
        <i data-lucide="shield-check" class="w-3 h-3"></i>
        <span>Verifikasi</span>
      </button>
    `;
  }

  return `<span class="text-[11px] text-slate-400 font-medium">Belum verifikasi</span>`;
}

export function renderTeacherAdminPage() {
  ensureAdminDocModals();
  const prof = state.session?.profile;
  const admin = isAdminUser(prof);
  const kepsek = isKepalaSekolah(prof);
  const canVerify = canVerifyAdminDocs(prof);
  const allowedClasses = getAllowedClasses();
  const subjectsMaster = Array.isArray(state.data.subjects) ? state.data.subjects : [];
  const baseDocs = getVisibleBaseAdminDocs();
  const docs = getFilteredAdminDocs();
  const viewMode = state.filters.adminDocViewMode === "table" ? "table" : "cards";
  const isInitialSync = Boolean(state.syncing && !state.lastSyncAt && baseDocs.length === 0);

  // Build teacher dropdown options from profiles + docs owners
  const teacherOptionMap = new Map();
  (state.data.profiles || []).forEach((p) => {
    if (!p?.id || isKepalaSekolah(p)) return;
    teacherOptionMap.set(String(p.id), p.nama_lengkap || p.email || "Guru");
  });
  baseDocs.forEach((d) => {
    const k = String(d.owner_guru_id || d.teacher_id || d.teacher_name || "").trim();
    if (k && !teacherOptionMap.has(k)) teacherOptionMap.set(k, d.teacher_name || "Guru");
  });

  // Build subject dropdown options
  const mapelMap = new Map();
  subjectsMaster.forEach((s) => {
    const info = normalizeMapelKey(s, subjectsMaster);
    if (info.key && !mapelMap.has(info.key)) {
      mapelMap.set(info.key, { key: info.key, label: `${info.code} — ${s.nama_mapel}` });
    }
  });
  baseDocs.forEach((d) => {
    if (!d.mata_pelajaran) return;
    const info = normalizeMapelKey(d.mata_pelajaran, subjectsMaster);
    if (info.key && !mapelMap.has(info.key)) {
      mapelMap.set(info.key, { key: info.key, label: info.code || d.mata_pelajaran });
    }
  });

  const kpiTotal = baseDocs.length;
  const kpiVerified = baseDocs.filter((d) => Boolean(d.is_verified)).length;
  const kpiUnverified = baseDocs.filter((d) => !d.is_verified).length;
  const kpiRevisi = baseDocs.filter((d) => d.status === "Revisi").length;
  const kpiChangeReq = baseDocs.filter((d) => String(d.change_request_status || "") === "pending").length;

  const hasFilter =
    Boolean(String(state.filters.adminDocSearch || "").trim()) ||
    (state.filters.adminDocTeacher || "ALL") !== "ALL" ||
    (state.filters.adminDocClass || "ALL") !== "ALL" ||
    (state.filters.adminDocMapel || "ALL") !== "ALL" ||
    (state.filters.adminDocType || "ALL") !== "ALL" ||
    (state.filters.adminDocStatus || "ALL") !== "ALL" ||
    (state.filters.adminDocVerify || "ALL") !== "ALL";

  const renderDocActions = (d) => {
    const isOwner = isDocOwnedByUser(d, prof);
    const schoolWideReadOnly = isSchoolWideDoc(d) && !isOwner && !canVerify;
    const isVerified = Boolean(d.is_verified);
    const hasPendingReq = String(d.change_request_status || "") === "pending";
    const safeUrl = sanitizeUrl(d.file_url, { allowBlob: false });
    const canDirectEdit = admin || (!kepsek && isOwner && !isVerified);
    const canDirectDelete = admin || (!kepsek && isOwner && !isVerified);
    const canRequestChange = !canVerify && isOwner && isVerified && !hasPendingReq;

    return `
      <div class="flex flex-wrap items-center gap-1.5">
        ${
          safeUrl
            ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer"
                class="h-7 px-2.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-200 text-[11px] font-semibold inline-flex items-center gap-1 transition">
                <i data-lucide="external-link" class="w-3 h-3"></i>
                <span>Lihat</span>
              </a>`
            : ""
        }
        ${
          canRequestChange
            ? `<button type="button" data-request-change-admdoc="${escapeHtml(d.id)}"
                class="h-7 px-2.5 rounded-lg bg-violet-50 hover:bg-violet-600 text-violet-700 hover:text-white border border-violet-200 dark:bg-violet-950/60 dark:text-violet-200 dark:border-violet-800 text-[11px] font-bold inline-flex items-center gap-1 transition">
                <i data-lucide="file-edit" class="w-3 h-3"></i>
                <span>Ajukan Perubahan</span>
              </button>`
            : ""
        }
        ${
          canVerify && hasPendingReq
            ? `<button type="button" data-approve-change-admdoc="${escapeHtml(d.id)}"
                class="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 transition">
                <span>Setujui Perubahan</span>
              </button>
              <button type="button" data-reject-change-admdoc="${escapeHtml(d.id)}"
                class="h-7 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[11px] font-bold inline-flex items-center gap-1 transition">
                <span>Tolak</span>
              </button>`
            : ""
        }
        ${
          canDirectEdit
            ? `<button type="button" data-edit-admdoc="${escapeHtml(d.id)}"
                class="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-[11px] font-semibold transition">Edit</button>`
            : ""
        }
        ${
          canDirectDelete
            ? `<button type="button" data-delete-admdoc="${escapeHtml(d.id)}"
                class="h-7 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white dark:bg-rose-950/60 dark:text-rose-300 text-[11px] font-semibold transition">Hapus</button>`
            : ""
        }
        ${
          schoolWideReadOnly
            ? `<span class="text-[10px] text-slate-400 font-semibold px-1.5">Dokumen Sekolah</span>`
            : ""
        }
      </div>
    `;
  };

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-4">
      <!-- Header & Action Toolbar -->
      <div class="sapa-sticky-inner flex flex-wrap items-center justify-between gap-2.5">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <h2 class="text-base sm:text-lg font-bold text-slate-900">Administrasi Guru &amp; Perangkat Ajar</h2>
            ${
              kepsek
                ? `<span class="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-800 text-[10px] font-extrabold">Mode Supervisi Kepala Sekolah</span>`
                : ""
            }
          </div>
          <p class="text-[11px] sm:text-xs text-slate-500 mt-0.5">Kelola CP, TP, ATP, Modul Ajar, Prota, Promes, Jurnal Mengajar, Kisi-Kisi, Jadwal, &amp; Kalender Pendidikan.</p>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <!-- Toggle Blok / Tabel -->
          <div class="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
            <button type="button" data-adm-view-mode="cards" class="h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1 transition ${
              viewMode === "cards" ? "bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-2xs" : "text-slate-600 dark:text-slate-300"
            }">
              <i data-lucide="layout-grid" class="w-3.5 h-3.5"></i>
              <span>Blok</span>
            </button>
            <button type="button" data-adm-view-mode="table" class="h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1 transition ${
              viewMode === "table" ? "bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-2xs" : "text-slate-600 dark:text-slate-300"
            }">
              <i data-lucide="table" class="w-3.5 h-3.5"></i>
              <span>Tabel</span>
            </button>
          </div>
          <button type="button" id="btn-export-adm-excel" class="h-8 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold">XLSX</button>
          <button type="button" id="btn-export-adm-pdf" class="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold">PDF</button>
          <button type="button" id="btn-export-adm-docx" class="h-8 px-2.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold">DOCX</button>
          <button type="button" id="btn-preview-adm-doc" class="h-8 px-2.5 rounded-lg bg-[#0B192C] hover:bg-slate-800 text-white text-xs font-bold">Cetak</button>
          ${
            !kepsek
              ? `<button type="button" id="btn-open-add-admdoc" class="h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs">
                  <i data-lucide="plus" class="w-3.5 h-3.5"></i>
                  <span>Tambah Dokumen</span>
                </button>`
              : ""
          }
        </div>
      </div>

      <!-- Strip KPI Ringkas 1 Baris (Klik untuk filter) -->
      <div class="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <button type="button" data-adm-kpi="ALL" class="p-2.5 rounded-xl border border-slate-200/90 bg-slate-50/70 hover:bg-slate-100 text-left transition">
          <div class="text-[10px] font-bold uppercase text-slate-500">Total Dokumen</div>
          <div class="text-lg font-extrabold text-slate-900 sapa-tabular">${kpiTotal}</div>
        </button>
        <button type="button" data-adm-kpi="verified" class="p-2.5 rounded-xl border border-emerald-200/90 bg-emerald-50/60 hover:bg-emerald-100/70 text-left transition">
          <div class="text-[10px] font-bold uppercase text-emerald-700">Terverifikasi</div>
          <div class="text-lg font-extrabold text-emerald-700 sapa-tabular">${kpiVerified}</div>
        </button>
        <button type="button" data-adm-kpi="unverified" class="p-2.5 rounded-xl border border-blue-200/90 bg-blue-50/60 hover:bg-blue-100/70 text-left transition">
          <div class="text-[10px] font-bold uppercase text-blue-700">Belum Diverifikasi</div>
          <div class="text-lg font-extrabold text-blue-700 sapa-tabular">${kpiUnverified}</div>
        </button>
        <button type="button" data-adm-kpi="revisi" class="p-2.5 rounded-xl border border-amber-200/90 bg-amber-50/60 hover:bg-amber-100/70 text-left transition">
          <div class="text-[10px] font-bold uppercase text-amber-700">Perlu Revisi</div>
          <div class="text-lg font-extrabold text-amber-700 sapa-tabular">${kpiRevisi}</div>
        </button>
        <button type="button" data-adm-kpi="change_req" class="p-2.5 rounded-xl border border-violet-200/90 bg-violet-50/60 hover:bg-violet-100/70 text-left transition col-span-2 sm:col-span-1">
          <div class="text-[10px] font-bold uppercase text-violet-700">Pengajuan Perubahan</div>
          <div class="text-lg font-extrabold text-violet-700 sapa-tabular">${kpiChangeReq}</div>
        </button>
      </div>

      <!-- Baris Filter Lengkap -->
      <div class="flex flex-wrap items-center gap-2">
        <input type="text" id="filter-adm-search" value="${escapeHtml(state.filters.adminDocSearch)}" placeholder="Cari judul / nama guru..."
          class="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs flex-1 min-w-[180px]" />
        ${
          canVerify
            ? `<select id="filter-adm-teacher" class="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
                <option value="ALL">Semua Guru</option>
                ${Array.from(teacherOptionMap.entries())
                  .map(([k, name]) => `<option value="${escapeHtml(k)}" ${state.filters.adminDocTeacher === k ? "selected" : ""}>${escapeHtml(name)}</option>`)
                  .join("")}
              </select>`
            : ""
        }
        <select id="filter-adm-class" class="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Kelas</option>
          <option value="__UMUM__" ${state.filters.adminDocClass === "__UMUM__" ? "selected" : ""}>Lintas Kelas / Umum</option>
          ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${state.filters.adminDocClass === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
        </select>
        <select id="filter-adm-mapel" class="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Mapel</option>
          <option value="__UMUM__" ${state.filters.adminDocMapel === "__UMUM__" ? "selected" : ""}>Umum / Sekolah</option>
          ${Array.from(mapelMap.values())
            .map((m) => `<option value="${escapeHtml(m.key)}" ${state.filters.adminDocMapel === m.key ? "selected" : ""}>${escapeHtml(m.label)}</option>`)
            .join("")}
        </select>
        <select id="filter-adm-type" class="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Jenis Dokumen</option>
          ${ADMIN_DOC_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${state.filters.adminDocType === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
        </select>
        <select id="filter-adm-status" class="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Status</option>
          ${ADMIN_DOC_STATUSES.map((s) => `<option value="${s}" ${state.filters.adminDocStatus === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
        <select id="filter-adm-verify" class="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL" ${state.filters.adminDocVerify === "ALL" ? "selected" : ""}>Semua Verifikasi</option>
          <option value="verified" ${state.filters.adminDocVerify === "verified" ? "selected" : ""}>Terverifikasi</option>
          <option value="unverified" ${state.filters.adminDocVerify === "unverified" ? "selected" : ""}>Belum Verifikasi</option>
          <option value="change_req" ${state.filters.adminDocVerify === "change_req" ? "selected" : ""}>Ada Pengajuan Perubahan</option>
        </select>
        ${
          hasFilter
            ? `<button type="button" id="btn-adm-reset-filter" class="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1">
                <i data-lucide="rotate-ccw" class="w-3 h-3"></i>
                <span>Reset Filter</span>
              </button>`
            : ""
        }
      </div>

      <!-- Konten Daftar Dokumen (Skeleton / Empty / Blok / Tabel) -->
      ${
        isInitialSync
          ? `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 py-2">
              ${[1, 2, 3]
                .map(
                  () => `<div class="rounded-2xl border border-slate-200 p-4 space-y-3 animate-pulse bg-slate-50/70">
                    <div class="h-4 w-28 bg-slate-200 rounded"></div>
                    <div class="h-5 w-3/4 bg-slate-200 rounded"></div>
                    <div class="h-3 w-1/2 bg-slate-200 rounded"></div>
                  </div>`
                )
                .join("")}
            </div>`
          : docs.length === 0
          ? `<div class="py-10 px-4 text-center rounded-2xl border border-dashed border-slate-200 text-slate-500 space-y-2">
              <div class="text-sm font-semibold">${hasFilter ? "Tidak ada dokumen yang cocok dengan filter." : "Belum ada dokumen administrasi guru."}</div>
              ${
                hasFilter
                  ? `<button type="button" id="btn-adm-empty-reset" class="px-3.5 py-1.5 rounded-xl bg-[#2563EB] text-white text-xs font-bold">Tampilkan Semua Dokumen</button>`
                  : ""
              }
            </div>`
          : viewMode === "cards"
          ? `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              ${docs
                .map((d) => {
                  const theme = getDocTypeTheme(d.jenis_dokumen);
                  const isOwner = isDocOwnedByUser(d, prof);
                  const canEditStatus = canVerify || (isOwner && !d.is_verified);
                  const mapelShort = d.mata_pelajaran ? getSubjectShortLabel(d.mata_pelajaran) : "Umum / Sekolah";
                  const kelasLabel = d.kelas || (isSchoolWideDoc(d) ? "Lintas Kelas / Umum" : "Semua Kelas");
                  const hasPendingReq = String(d.change_request_status || "") === "pending";
                  const verifierInfo = d.is_verified
                    ? `${d.verified_by_name || d.verified_by || "Admin"}${d.verified_by_role ? ` (${d.verified_by_role})` : ""}`
                    : "";

                  return `
                    <article class="sapa-admdoc-card ${theme.cls} rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs flex flex-col justify-between gap-3">
                      <div class="space-y-2.5">
                        <!-- Header mini kartu -->
                        <div class="flex flex-wrap items-center justify-between gap-1.5">
                          <span class="sapa-doc-badge inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold" title="${escapeHtml(d.jenis_dokumen)}">
                            <i data-lucide="${theme.icon}" class="w-3 h-3 shrink-0"></i>
                            <span>${escapeHtml(theme.short)}</span>
                          </span>
                          <div class="flex items-center gap-1.5 flex-wrap">
                            ${renderStatusPillControl(d, canEditStatus)}
                            ${renderVerifyControl(d, canVerify)}
                          </div>
                        </div>

                        <!-- Judul & Identitas Pemilik -->
                        <div>
                          <h3 class="text-sm font-extrabold text-slate-900 leading-snug line-clamp-2">${escapeHtml(d.judul)}</h3>
                          <div class="flex flex-wrap items-center gap-1.5 mt-2 text-[11px]">
                            <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
                              <span class="w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-bold inline-flex items-center justify-center">${escapeHtml(getProfileInitials(d.teacher_name || "G"))}</span>
                              <span>${escapeHtml(d.teacher_name || "-")}</span>
                            </span>
                            <span class="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold" title="${escapeHtml(d.mata_pelajaran || "Umum")}">
                              ${escapeHtml(mapelShort)}
                            </span>
                            <span class="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
                              ${escapeHtml(kelasLabel)} &bull; ${escapeHtml(d.semester || "1 (Ganjil)")}
                            </span>
                          </div>
                        </div>

                        ${
                          verifierInfo
                            ? `<div class="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                                Diverifikasi: <strong>${escapeHtml(verifierInfo)}</strong>${d.verification_note ? ` — "${escapeHtml(d.verification_note)}"` : ""}
                              </div>`
                            : ""
                        }

                        ${
                          d.revision_note
                            ? `<div class="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                                <strong>Catatan Revisi:</strong> ${escapeHtml(d.revision_note)}
                              </div>`
                            : ""
                        }

                        ${
                          hasPendingReq
                            ? `<div class="p-2.5 rounded-xl bg-violet-50 dark:bg-violet-950/50 border border-violet-200 dark:border-violet-800 text-[11px] text-violet-900 dark:text-violet-200 space-y-1">
                                <div class="font-extrabold flex items-center gap-1">
                                  <span class="w-1.5 h-1.5 rounded-full bg-violet-600 animate-pulse"></span>
                                  <span>Menunggu Persetujuan Perubahan</span>
                                </div>
                                <div>Alasan: ${escapeHtml(d.change_request_note || "-")}</div>
                                ${d.change_request_title ? `<div>Usulan Judul: <strong>${escapeHtml(d.change_request_title)}</strong></div>` : ""}
                                ${
                                  sanitizeUrl(d.change_request_url, { allowBlob: false })
                                    ? `<div>Usulan Tautan: <a href="${escapeHtml(sanitizeUrl(d.change_request_url, { allowBlob: false }))}" target="_blank" rel="noopener noreferrer" class="underline font-semibold">Buka Usulan</a></div>`
                                    : ""
                                }
                              </div>`
                            : d.change_request_status === "rejected" && d.change_request_decision_note
                            ? `<div class="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-[11px] text-rose-800 dark:text-rose-200">
                                <strong>Pengajuan Ditolak:</strong> ${escapeHtml(d.change_request_decision_note)}
                              </div>`
                            : ""
                        }

                        ${
                          d.catatan
                            ? `<p class="text-[11px] text-slate-500 line-clamp-2">${escapeHtml(d.catatan)}</p>`
                            : ""
                        }
                      </div>

                      <div class="pt-2.5 border-t border-slate-100 dark:border-slate-700/70">
                        ${renderDocActions(d)}
                      </div>
                    </article>
                  `;
                })
                .join("")}
            </div>`
          : `<div class="sapa-table-wrap overflow-x-auto">
              <table class="sapa-table sapa-table-compact min-w-full">
                <thead>
                  <tr>
                    <th>Judul &amp; Jenis Dokumen</th>
                    <th>Guru &amp; Mapel</th>
                    <th class="text-center">Kelas</th>
                    <th class="text-center">Status</th>
                    <th class="text-center">Verifikasi</th>
                    <th class="text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  ${docs
                    .map((d) => {
                      const theme = getDocTypeTheme(d.jenis_dokumen);
                      const isOwner = isDocOwnedByUser(d, prof);
                      const canEditStatus = canVerify || (isOwner && !d.is_verified);
                      const hasPendingReq = String(d.change_request_status || "") === "pending";
                      return `
                        <tr class="sapa-admdoc-row ${theme.cls}">
                          <td>
                            <div class="font-bold text-xs sm:text-sm text-slate-900">${escapeHtml(d.judul)}</div>
                            <span class="sapa-doc-badge inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold mt-1">
                              <span>${escapeHtml(d.jenis_dokumen)}</span>
                            </span>
                            ${
                              hasPendingReq
                                ? `<span class="ml-1 inline-flex items-center px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 text-[10px] font-bold">Menunggu Persetujuan</span>`
                                : ""
                            }
                          </td>
                          <td>
                            <div class="text-xs font-semibold text-slate-800">${escapeHtml(d.teacher_name || "-")}</div>
                            <div class="text-[11px] text-slate-500">${escapeHtml(d.mata_pelajaran ? getSubjectShortLabel(d.mata_pelajaran) : "Umum")} &bull; ${escapeHtml(d.semester || "")}</div>
                          </td>
                          <td class="text-center text-xs font-semibold">${escapeHtml(d.kelas || "-")}</td>
                          <td class="text-center">${renderStatusPillControl(d, canEditStatus)}</td>
                          <td class="text-center">${renderVerifyControl(d, canVerify)}</td>
                          <td class="text-right">${renderDocActions(d)}</td>
                        </tr>
                      `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>`
      }
    </div>
  `;
}

export function renderTeacherAdminModals() {
  ensureAdminDocModals();
  let html = "";

  if (state.modals.adminDocModal?.open) {
    const m = state.modals.adminDocModal;
    const allowedClasses = getAllowedClasses();
    const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");
    const canMarkSchoolWide = isAdminUser(state.session?.profile);

    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <form id="form-save-admdoc" class="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <h3 class="text-base font-extrabold text-[#0B192C]">${m.editId ? "Edit Dokumen Administrasi" : "Tambah Dokumen Administrasi"}</h3>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Judul Dokumen</label>
              <input type="text" id="input-admdoc-judul" required value="${escapeHtml(m.judul)}" placeholder="Contoh: Modul Ajar Matematika Bab 1"
                class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Dokumen</label>
                <select id="input-admdoc-jenis" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white">
                  ${ADMIN_DOC_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${m.jenisDokumen === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
                  <option value="__CUSTOM__" ${m.jenisDokumen === "__CUSTOM__" ? "selected" : ""}>+ Jenis Kustom</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Status Kelengkapan</label>
                <select id="input-admdoc-status" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white">
                  ${ADMIN_DOC_STATUSES.map((s) => `<option value="${s}" ${m.status === s ? "selected" : ""}>${s}</option>`).join("")}
                </select>
              </div>
            </div>
            ${
              m.jenisDokumen === "__CUSTOM__"
                ? `<div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Nama Jenis Dokumen Kustom</label>
                    <input type="text" id="input-admdoc-custom" required value="${escapeHtml(m.customJenis)}" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>`
                : ""
            }
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Mata Pelajaran</label>
                <select id="input-admdoc-mapel" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white">
                  <option value="">Umum / Semua Mapel</option>
                  ${allowedSubjects.map((s) => `<option value="${escapeHtml(s)}" ${m.mapel === s ? "selected" : ""}>${escapeHtml(getSubjectShortLabel(s))}</option>`).join("")}
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Kelas</label>
                <select id="input-admdoc-kelas" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white">
                  <option value="">Lintas Kelas / Umum</option>
                  ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${m.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
                </select>
              </div>
            </div>
            ${
              canMarkSchoolWide
                ? `<label class="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input type="checkbox" id="input-admdoc-schoolwide" ${m.isSchoolWide ? "checked" : ""} class="rounded border-slate-300 text-blue-600" />
                    <span>Tampilkan lintas semua guru (dokumen sekolah, mis. Kalender Pendidikan)</span>
                  </label>`
                : ""
            }
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Unggah File Dokumen (PDF/DOCX/XLSX) atau Tautan URL</label>
              <input type="file" id="input-admdoc-file" accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg" class="w-full text-xs text-slate-600 mb-2 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 file:font-semibold" />
              <input type="text" id="input-admdoc-url" value="${escapeHtml(m.fileUrl)}" placeholder="Atau tempel URL dokumen (https://...)"
                class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Catatan</label>
              <textarea id="input-admdoc-catatan" rows="2" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs">${escapeHtml(m.catatan)}</textarea>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-admdoc" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold">Simpan Dokumen</button>
          </div>
        </form>
      </div>
    `;
  }

  // Modal Verifikasi / Batalkan Verifikasi / Catatan Revisi / Tolak Perubahan
  const am = state.modals.adminDocActionModal;
  if (am?.open) {
    const titleMap = {
      verify: "Verifikasi Dokumen",
      unverify: "Batalkan Verifikasi Dokumen?",
      revisi: "Tandai Perlu Revisi",
      reject_change: "Tolak Pengajuan Perubahan"
    };
    const btnMap = {
      verify: { label: "Ya, Verifikasi", cls: "bg-emerald-600 hover:bg-emerald-700 text-white" },
      unverify: { label: "Ya, Batalkan Verifikasi", cls: "bg-rose-600 hover:bg-rose-700 text-white" },
      revisi: { label: "Simpan Status Revisi", cls: "bg-amber-600 hover:bg-amber-700 text-white" },
      reject_change: { label: "Tolak Pengajuan", cls: "bg-rose-600 hover:bg-rose-700 text-white" }
    };
    const btnInfo = btnMap[am.mode] || btnMap.verify;
    html += `
      <div class="fixed inset-0 z-[100025] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-slate-900">${escapeHtml(titleMap[am.mode] || "Konfirmasi")}</h3>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Catatan / Alasan (Opsional)</label>
            <textarea id="input-admdoc-action-note" rows="3" placeholder="Tulis catatan untuk guru..."
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">${escapeHtml(am.note || "")}</textarea>
          </div>
          <div class="flex justify-end gap-2">
            <button type="button" id="btn-cancel-admdoc-action" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-admdoc-action" ${am.busy ? "disabled" : ""} class="px-4 py-2 rounded-xl ${btnInfo.cls} disabled:opacity-50 text-xs font-bold">
              ${am.busy ? "Menyimpan..." : escapeHtml(btnInfo.label)}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  // Modal Ajukan Perubahan (Guru pada dokumen terverifikasi)
  const cm = state.modals.adminDocChangeReqModal;
  if (cm?.open) {
    html += `
      <div class="fixed inset-0 z-[100025] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <form id="form-admdoc-change-request" class="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200">
          <div>
            <h3 class="text-base font-extrabold text-slate-900">Ajukan Perubahan Dokumen</h3>
            <p class="text-[11px] text-slate-500 mt-0.5">Dokumen ini sudah terverifikasi. Ajukan izin perubahan ke Admin atau Kepala Sekolah.</p>
          </div>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Alasan Perubahan (Wajib)</label>
              <textarea id="input-changereq-note" required rows="3" placeholder="Jelaskan bagian apa yang perlu diperbarui..."
                class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">${escapeHtml(cm.note || "")}</textarea>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Usulan Judul Baru (Opsional)</label>
              <input type="text" id="input-changereq-title" value="${escapeHtml(cm.proposedTitle || "")}" placeholder="Kosongkan jika judul tetap"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Usulan Tautan URL Baru (Opsional)</label>
              <input type="text" id="input-changereq-url" value="${escapeHtml(cm.proposedUrl || "")}" placeholder="https://... (kosongkan jika tetap)"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            </div>
          </div>
          <div class="flex justify-end gap-2">
            <button type="button" id="btn-cancel-changereq" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" ${cm.busy ? "disabled" : ""} class="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-bold">
              ${cm.busy ? "Mengirim..." : "Kirim Pengajuan"}
            </button>
          </div>
        </form>
      </div>
    `;
  }

  return html;
}

export function bindTeacherAdminEvents() {
  ensureAdminDocModals();
  const prof = state.session?.profile;
  const admin = isAdminUser(prof);
  const kepsek = isKepalaSekolah(prof);
  const canVerify = canVerifyAdminDocs(prof);

  // Filters & View Mode
  document.getElementById("filter-adm-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.filters.adminDocSearch = e.target.value;
    triggerRender();
    const inp = document.getElementById("filter-adm-search");
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  });
  document.getElementById("filter-adm-teacher")?.addEventListener("change", (e) => { state.filters.adminDocTeacher = e.target.value; triggerRender(); });
  document.getElementById("filter-adm-class")?.addEventListener("change", (e) => { state.filters.adminDocClass = e.target.value; triggerRender(); });
  document.getElementById("filter-adm-mapel")?.addEventListener("change", (e) => { state.filters.adminDocMapel = e.target.value; triggerRender(); });
  document.getElementById("filter-adm-type")?.addEventListener("change", (e) => { state.filters.adminDocType = e.target.value; triggerRender(); });
  document.getElementById("filter-adm-status")?.addEventListener("change", (e) => { state.filters.adminDocStatus = e.target.value; triggerRender(); });
  document.getElementById("filter-adm-verify")?.addEventListener("change", (e) => { state.filters.adminDocVerify = e.target.value; triggerRender(); });

  const resetAllFilters = () => {
    state.filters.adminDocSearch = "";
    state.filters.adminDocTeacher = "ALL";
    state.filters.adminDocClass = "ALL";
    state.filters.adminDocMapel = "ALL";
    state.filters.adminDocType = "ALL";
    state.filters.adminDocStatus = "ALL";
    state.filters.adminDocVerify = "ALL";
    triggerRender();
  };
  document.getElementById("btn-adm-reset-filter")?.addEventListener("click", resetAllFilters);
  document.getElementById("btn-adm-empty-reset")?.addEventListener("click", resetAllFilters);

  document.querySelectorAll("[data-adm-view-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.adminDocViewMode = btn.getAttribute("data-adm-view-mode") === "table" ? "table" : "cards";
      triggerRender();
    });
  });

  document.querySelectorAll("[data-adm-kpi]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kpi = btn.getAttribute("data-adm-kpi");
      if (kpi === "ALL") {
        state.filters.adminDocVerify = "ALL";
        state.filters.adminDocStatus = "ALL";
      } else if (kpi === "revisi") {
        state.filters.adminDocStatus = "Revisi";
      } else {
        state.filters.adminDocVerify = kpi;
      }
      triggerRender();
    });
  });

  // Add / Edit Doc
  document.getElementById("btn-open-add-admdoc")?.addEventListener("click", () => {
    if (kepsek) return;
    const effPeriod = getEffectivePrintPeriod(state.settings.school);
    state.modals.adminDocModal = {
      open: true,
      editId: null,
      judul: "",
      jenisDokumen: ADMIN_DOC_TYPES[3],
      customJenis: "",
      mapel: "",
      kelas: "",
      semester: effPeriod.semesterStorage,
      tahunPelajaran: effPeriod.tahunPelajaran,
      status: "Draft",
      isSchoolWide: false,
      catatan: "",
      fileUrl: "",
      fileName: ""
    };
    triggerRender();
  });

  document.querySelectorAll("[data-edit-admdoc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = (state.data.teacher_administrations || []).find((x) => String(x.id) === String(btn.getAttribute("data-edit-admdoc")));
      if (!d) return;
      const isOwner = isDocOwnedByUser(d, prof);
      if (!admin && (!isOwner || d.is_verified || kepsek)) {
        showToast("Dokumen terverifikasi hanya dapat diubah melalui Ajukan Perubahan.", "warning");
        return;
      }
      const isPreset = ADMIN_DOC_TYPES.includes(d.jenis_dokumen);
      state.modals.adminDocModal = {
        open: true,
        editId: d.id,
        judul: d.judul || "",
        jenisDokumen: isPreset ? d.jenis_dokumen : "__CUSTOM__",
        customJenis: isPreset ? "" : d.jenis_dokumen || "",
        mapel: d.mata_pelajaran || "",
        kelas: d.kelas || "",
        semester: d.semester || "1 (Ganjil)",
        tahunPelajaran: d.tahun_pelajaran || "2026/2027",
        status: d.status || "Draft",
        isSchoolWide: Boolean(d.is_school_wide),
        catatan: d.catatan || "",
        fileUrl: d.file_url || "",
        fileName: d.file_name || ""
      };
      triggerRender();
    });
  });

  // Interactive Status Select (persists directly to Supabase with rollback)
  document.querySelectorAll("[data-adm-status-select]").forEach((sel) => {
    sel.addEventListener("change", async (e) => {
      const id = sel.getAttribute("data-adm-status-select");
      const newStatus = e.target.value;
      const doc = (state.data.teacher_administrations || []).find((x) => String(x.id) === String(id));
      const supabaseClient = getSupabaseClient();
      if (!doc || !supabaseClient) return;

      const isOwner = isDocOwnedByUser(doc, prof);
      if (!canVerify && (!isOwner || doc.is_verified)) {
        e.target.value = doc.status || "Draft";
        showToast("Tidak diizinkan mengubah status dokumen ini.", "error");
        return;
      }

      if (newStatus === "Revisi" && canVerify) {
        e.target.value = doc.status || "Draft";
        state.modals.adminDocActionModal = {
          open: true,
          mode: "revisi",
          docId: doc.id,
          note: doc.revision_note || "",
          busy: false
        };
        triggerRender();
        return;
      }

      const prevStatus = doc.status;
      doc.status = newStatus;
      const { error } = await updateAdminDocWithFallback(
        supabaseClient,
        doc.id,
        { status: newStatus, updated_at: new Date().toISOString() },
        []
      );
      if (error) {
        doc.status = prevStatus;
        e.target.value = prevStatus || "Draft";
        showToast("Gagal mengubah status di server: " + error.message, "error");
        return;
      }
      await fetchAllData(false);
      showToast(`Status dokumen diperbarui ke ${newStatus}.`, "success");
    });
  });

  // Verify / Unverify Modal Triggers
  document.querySelectorAll("[data-verify-admdoc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!canVerify) return;
      state.modals.adminDocActionModal = {
        open: true,
        mode: "verify",
        docId: btn.getAttribute("data-verify-admdoc"),
        note: "",
        busy: false
      };
      triggerRender();
    });
  });

  document.querySelectorAll("[data-unverify-admdoc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!canVerify) return;
      state.modals.adminDocActionModal = {
        open: true,
        mode: "unverify",
        docId: btn.getAttribute("data-unverify-admdoc"),
        note: "",
        busy: false
      };
      triggerRender();
    });
  });

  document.getElementById("btn-cancel-admdoc-action")?.addEventListener("click", () => {
    state.modals.adminDocActionModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-admdoc-action")?.addEventListener("click", async () => {
    const am = state.modals.adminDocActionModal;
    const supabaseClient = getSupabaseClient();
    if (!am?.open || !supabaseClient || !canVerify || am.busy) return;
    const doc = (state.data.teacher_administrations || []).find((x) => String(x.id) === String(am.docId));
    if (!doc) return;

    const noteVal = document.getElementById("input-admdoc-action-note")?.value.trim() || "";
    const roleLabel = admin ? "Admin" : "Kepala Sekolah";
    const verifierName = prof?.nama_lengkap || roleLabel;
    const nowIso = new Date().toISOString();

    let patch = { updated_at: nowIso };
    let optKeys = [];
    if (am.mode === "verify") {
      patch = {
        ...patch,
        is_verified: true,
        verified_by: verifierName,
        verified_by_name: verifierName,
        verified_by_role: roleLabel,
        verified_at: nowIso,
        verification_note: noteVal
      };
      optKeys = ["verified_by_name", "verified_by_role", "verification_note"];
    } else if (am.mode === "unverify") {
      patch = {
        ...patch,
        is_verified: false,
        verified_by: "",
        verified_by_name: "",
        verified_by_role: "",
        verified_at: null,
        verification_note: noteVal
      };
      optKeys = ["verified_by_name", "verified_by_role", "verification_note"];
    } else if (am.mode === "revisi") {
      patch = {
        ...patch,
        status: "Revisi",
        revision_note: noteVal
      };
      optKeys = ["revision_note"];
    } else if (am.mode === "reject_change") {
      patch = {
        ...patch,
        change_request_status: "rejected",
        change_request_decision_note: noteVal
      };
      optKeys = ["change_request_status", "change_request_decision_note"];
    }

    const snapshot = { ...doc };
    am.busy = true;
    triggerRender();

    try {
      const { error } = await updateAdminDocWithFallback(supabaseClient, doc.id, patch, optKeys);
      if (error) {
        Object.assign(doc, snapshot);
        showToast("Gagal menyimpan ke server: " + error.message, "error");
        return;
      }
      Object.assign(doc, patch);
      am.open = false;
      await fetchAllData(false);
      showToast(
        am.mode === "verify"
          ? "Dokumen berhasil diverifikasi."
          : am.mode === "unverify"
            ? "Verifikasi dokumen dibatalkan."
            : am.mode === "revisi"
              ? "Status diubah ke Revisi."
              : "Pengajuan perubahan ditolak.",
        "success"
      );
    } finally {
      am.busy = false;
      triggerRender();
    }
  });

  // Guru: Ajukan Perubahan
  document.querySelectorAll("[data-request-change-admdoc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-request-change-admdoc");
      const doc = (state.data.teacher_administrations || []).find((x) => String(x.id) === String(id));
      if (!doc || !isDocOwnedByUser(doc, prof)) return;
      state.modals.adminDocChangeReqModal = {
        open: true,
        docId: doc.id,
        note: "",
        proposedTitle: "",
        proposedUrl: "",
        busy: false
      };
      triggerRender();
    });
  });

  document.getElementById("btn-cancel-changereq")?.addEventListener("click", () => {
    state.modals.adminDocChangeReqModal.open = false;
    triggerRender();
  });

  document.getElementById("form-admdoc-change-request")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cm = state.modals.adminDocChangeReqModal;
    const supabaseClient = getSupabaseClient();
    if (!cm?.open || !supabaseClient || cm.busy) return;
    const doc = (state.data.teacher_administrations || []).find((x) => String(x.id) === String(cm.docId));
    if (!doc) return;

    const note = document.getElementById("input-changereq-note")?.value.trim() || "";
    const proposedTitle = document.getElementById("input-changereq-title")?.value.trim() || "";
    const rawUrl = document.getElementById("input-changereq-url")?.value.trim() || "";
    const proposedUrl = rawUrl ? sanitizeUrl(rawUrl, { allowBlob: false }) : "";
    if (rawUrl && !proposedUrl) {
      showToast("URL usulan tidak valid (gunakan skema https:// atau http://).", "error");
      return;
    }

    const patch = {
      change_request_status: "pending",
      change_request_note: note,
      change_request_title: proposedTitle,
      change_request_url: proposedUrl,
      change_request_at: new Date().toISOString(),
      change_request_by: prof?.nama_lengkap || "Guru",
      change_request_decision_note: "",
      updated_at: new Date().toISOString()
    };

    cm.busy = true;
    triggerRender();
    try {
      const { error } = await updateAdminDocWithFallback(
        supabaseClient,
        doc.id,
        patch,
        ["change_request_status", "change_request_note", "change_request_title", "change_request_url", "change_request_at", "change_request_by", "change_request_decision_note"]
      );
      if (error) {
        showToast("Gagal mengirim pengajuan: " + error.message, "error");
        return;
      }
      Object.assign(doc, patch);
      cm.open = false;
      await fetchAllData(false);
      showToast("Pengajuan perubahan berhasil dikirim ke Admin/Kepala Sekolah.", "success");
    } finally {
      cm.busy = false;
      triggerRender();
    }
  });

  // Admin / Kepala Sekolah: Setujui / Tolak Pengajuan Perubahan
  document.querySelectorAll("[data-approve-change-admdoc]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!canVerify) return;
      const supabaseClient = getSupabaseClient();
      const doc = (state.data.teacher_administrations || []).find((x) => String(x.id) === String(btn.getAttribute("data-approve-change-admdoc")));
      if (!doc || !supabaseClient) return;

      const patch = {
        is_verified: false,
        status: "Revisi",
        change_request_status: "approved",
        change_request_decision_note: "Disetujui untuk diperbarui",
        updated_at: new Date().toISOString()
      };
      if (doc.change_request_title) patch.judul = doc.change_request_title;
      const safeProposedUrl = sanitizeUrl(doc.change_request_url, { allowBlob: false });
      if (safeProposedUrl) patch.file_url = safeProposedUrl;

      const { error } = await updateAdminDocWithFallback(
        supabaseClient,
        doc.id,
        patch,
        ["change_request_status", "change_request_decision_note"]
      );
      if (error) {
        showToast("Gagal menyetujui pengajuan: " + error.message, "error");
        return;
      }
      Object.assign(doc, patch);
      await fetchAllData(false);
      showToast("Pengajuan disetujui. Dokumen dibuka kembali untuk revisi & verifikasi ulang.", "success");
    });
  });

  document.querySelectorAll("[data-reject-change-admdoc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!canVerify) return;
      state.modals.adminDocActionModal = {
        open: true,
        mode: "reject_change",
        docId: btn.getAttribute("data-reject-change-admdoc"),
        note: "",
        busy: false
      };
      triggerRender();
    });
  });

  // Delete (Admin or owner if unverified; blocked for Kepala Sekolah)
  document.querySelectorAll("[data-delete-admdoc]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const id = btn.getAttribute("data-delete-admdoc");
      const doc = (state.data.teacher_administrations || []).find((x) => String(x.id) === String(id));
      if (!supabaseClient || !doc) return;
      const isOwner = isDocOwnedByUser(doc, prof);
      if (!admin && (!isOwner || doc.is_verified || kepsek)) {
        showToast("Anda tidak memiliki akses untuk menghapus dokumen ini.", "error");
        return;
      }
      if (!confirm("Hapus dokumen administrasi ini?")) return;
      const { error } = await supabaseClient.from("teacher_administrations").delete().eq("id", id);
      if (error) {
        showToast("Gagal menghapus dokumen: " + error.message, "error");
        return;
      }
      await fetchAllData(false);
      showToast("Dokumen dihapus.", "success");
    });
  });

  document.getElementById("input-admdoc-jenis")?.addEventListener("change", (e) => {
    state.modals.adminDocModal.jenisDokumen = e.target.value;
    triggerRender();
  });

  document.getElementById("input-admdoc-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const supabaseClient = getSupabaseClient();
    if (!file || !supabaseClient) return;
    const path = `admin-docs/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const { error } = await supabaseClient.storage.from(QUESTION_IMAGES_BUCKET).upload(path, file);
    if (error) {
      showToast("Gagal unggah file: " + error.message, "error");
      return;
    }
    const { data: pub } = supabaseClient.storage.from(QUESTION_IMAGES_BUCKET).getPublicUrl(path);
    if (pub?.publicUrl) {
      state.modals.adminDocModal.fileUrl = pub.publicUrl;
      state.modals.adminDocModal.fileName = file.name;
      const inp = document.getElementById("input-admdoc-url");
      if (inp) inp.value = pub.publicUrl;
      showToast("File berhasil diunggah.", "success");
    }
  });

  document.getElementById("btn-cancel-admdoc")?.addEventListener("click", () => {
    state.modals.adminDocModal.open = false;
    triggerRender();
  });

  document.getElementById("form-save-admdoc")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) return;
    const jenisSel = document.getElementById("input-admdoc-jenis")?.value;
    const finalJenis = jenisSel === "__CUSTOM__" ? document.getElementById("input-admdoc-custom")?.value.trim() : jenisSel;
    const rawUrl = document.getElementById("input-admdoc-url")?.value.trim() || "";
    const safeUrl = rawUrl ? sanitizeUrl(rawUrl, { allowBlob: false }) : "";
    if (rawUrl && !safeUrl) {
      showToast("URL dokumen tidak valid (hanya mendukung https:// atau http://).", "error");
      return;
    }

    const editId = state.modals.adminDocModal.editId;
    const existingDoc = editId
      ? (state.data.teacher_administrations || []).find((x) => String(x.id) === String(editId))
      : null;

    const payload = {
      judul: document.getElementById("input-admdoc-judul")?.value.trim(),
      jenis_dokumen: finalJenis,
      status: document.getElementById("input-admdoc-status")?.value || "Draft",
      mata_pelajaran: document.getElementById("input-admdoc-mapel")?.value || "",
      kelas: document.getElementById("input-admdoc-kelas")?.value || "",
      file_url: safeUrl,
      file_name: state.modals.adminDocModal.fileName || existingDoc?.file_name || "",
      catatan: document.getElementById("input-admdoc-catatan")?.value.trim() || "",
      updated_at: new Date().toISOString()
    };

    if (admin) {
      const sw = document.getElementById("input-admdoc-schoolwide");
      if (sw) payload.is_school_wide = Boolean(sw.checked);
    }

    let error = null;
    if (editId) {
      // PENTING: JANGAN PERNAH menimpa owner_guru_id / teacher_id / teacher_name saat edit!
      const res = await updateAdminDocWithFallback(supabaseClient, editId, payload, ["is_school_wide"]);
      error = res.error;
    } else {
      payload.teacher_id = String(prof?.id || "");
      payload.owner_guru_id = String(prof?.id || "");
      payload.teacher_name = prof?.nama_lengkap || "Guru";
      const res = await insertAdminDocWithFallback(supabaseClient, payload, ["owner_guru_id", "is_school_wide"]);
      error = res.error;
    }

    if (error) {
      showToast("Gagal menyimpan dokumen: " + error.message, "error");
      return;
    }
    state.modals.adminDocModal.open = false;
    await fetchAllData(false);
    showToast("Dokumen administrasi berhasil disimpan.", "success");
  });

  const rows = getFilteredAdminDocs();
  document.getElementById("btn-export-adm-excel")?.addEventListener("click", () => exportTeacherAdminExcel(rows));
  document.getElementById("btn-export-adm-pdf")?.addEventListener("click", () => {
    exportTableToPdf({
      title: "LAPORAN ADMINISTRASI GURU",
      subtitle: `Total: ${rows.length} Dokumen`,
      headers: ["No", "Judul", "Jenis", "Guru", "Mapel", "Kelas", "Status", "Verifikasi"],
      rows: rows.map((r, i) => [
        i + 1,
        r.judul,
        r.jenis_dokumen,
        r.teacher_name,
        r.mata_pelajaran || "-",
        r.kelas || "-",
        r.status,
        r.is_verified ? "Terverifikasi" : "Belum"
      ]),
      filename: "Administrasi_Guru_SAPA.pdf"
    });
  });
  document.getElementById("btn-export-adm-docx")?.addEventListener("click", () => {
    exportTableToDocx({
      title: "LAPORAN ADMINISTRASI GURU",
      subtitle: `Total: ${rows.length} Dokumen`,
      headers: ["No", "Judul", "Jenis", "Guru", "Mapel", "Kelas", "Status", "Verifikasi"],
      rows: rows.map((r, i) => [
        i + 1,
        r.judul,
        r.jenis_dokumen,
        r.teacher_name,
        r.mata_pelajaran || "-",
        r.kelas || "-",
        r.status,
        r.is_verified ? "Terverifikasi" : "Belum"
      ]),
      filename: "Administrasi_Guru_SAPA.docx"
    });
  });
  document.getElementById("btn-preview-adm-doc")?.addEventListener("click", () => {
    state.previewModal = { ...state.previewModal, open: true, type: "teacher_admin", params: { rows } };
    triggerRender();
  });
}
