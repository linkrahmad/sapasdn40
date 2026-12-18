import { ADMIN_DOC_TYPES, ADMIN_DOC_STATUSES, QUESTION_IMAGES_BUCKET } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast, sanitizeUrl } from "../utils/formatters.js";
import { isAdminUser, getAllowedClasses, getAllowedSubjects, getSubjectShortLabel } from "../utils/permissions.js";
import { fetchAllData } from "../services/dataService.js";
import { exportTeacherAdminExcel, exportTableToPdf, exportTableToDocx } from "../services/exportService.js";

function getFilteredAdminDocs() {
  const prof = state.session?.profile;
  const admin = isAdminUser(prof);
  const qSearch = String(state.filters.adminDocSearch || "").trim().toLowerCase();
  const fType = state.filters.adminDocType || "ALL";
  const fStatus = state.filters.adminDocStatus || "ALL";
  const fClass = state.filters.adminDocClass || "ALL";

  return (state.data.teacher_administrations || []).filter((d) => {
    if (!admin && String(d.teacher_id || "") !== String(prof?.id || "")) return false;
    if (fType !== "ALL" && d.jenis_dokumen !== fType) return false;
    if (fStatus !== "ALL" && d.status !== fStatus) return false;
    if (fClass !== "ALL" && d.kelas !== fClass) return false;
    if (qSearch) {
      const hay = `${d.judul || ""} ${d.teacher_name || ""} ${d.mata_pelajaran || ""}`.toLowerCase();
      if (!hay.includes(qSearch)) return false;
    }
    return true;
  });
}

export function renderTeacherAdminPage() {
  const prof = state.session?.profile;
  const admin = isAdminUser(prof);
  const allowedClasses = getAllowedClasses();
  const docs = getFilteredAdminDocs();

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900">Administrasi Guru &amp; Perangkat Ajar</h2>
          <p class="text-xs sm:text-sm text-slate-500">Kelola CP, TP, ATP, Modul Ajar, Prota, Promes, Jurnal Mengajar, Kisi-Kisi, Jadwal, &amp; Kalender Pendidikan.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="btn-export-adm-excel" class="px-3 py-2 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">XLSX</button>
          <button type="button" id="btn-export-adm-pdf" class="px-3 py-2 rounded-xl bg-rose-50 text-rose-800 border border-rose-200 text-xs font-bold">PDF</button>
          <button type="button" id="btn-export-adm-docx" class="px-3 py-2 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-bold">DOCX</button>
          <button type="button" id="btn-preview-adm-doc" class="px-3 py-2 rounded-xl bg-[#0B192C] text-white text-xs font-bold">Cetak</button>
          <button type="button" id="btn-open-add-admdoc" class="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="plus" class="w-4 h-4"></i>
            <span>Tambah Dokumen</span>
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <input type="text" id="filter-adm-search" value="${escapeHtml(state.filters.adminDocSearch)}" placeholder="Cari judul atau nama guru..."
          class="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs" />
        <select id="filter-adm-type" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Jenis Dokumen</option>
          ${ADMIN_DOC_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${state.filters.adminDocType === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
        </select>
        <select id="filter-adm-status" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Status</option>
          ${ADMIN_DOC_STATUSES.map((s) => `<option value="${s}" ${state.filters.adminDocStatus === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
        <select id="filter-adm-class" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Kelas</option>
          ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${state.filters.adminDocClass === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
        </select>
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table">
          <thead>
            <tr>
              <th>Judul &amp; Jenis Dokumen</th>
              <th>Guru &amp; Mapel</th>
              <th class="text-center">Kelas</th>
              <th class="text-center">Status</th>
              <th class="text-center">Verifikasi Admin</th>
              <th class="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${
              docs.length === 0
                ? `<tr><td colspan="6" class="py-8 text-center text-slate-400">Belum ada dokumen administrasi guru.</td></tr>`
                : docs
                    .map((d) => {
                      const stCls =
                        d.status === "Lengkap"
                          ? "bg-emerald-100 text-emerald-800"
                          : d.status === "Revisi"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-slate-100 text-slate-600";
                      return `
                        <tr>
                          <td>
                            <div class="font-bold text-slate-900">${escapeHtml(d.judul)}</div>
                            <div class="text-[11px] text-blue-700 font-semibold">${escapeHtml(d.jenis_dokumen)}</div>
                          </td>
                          <td>
                            <div class="text-xs font-semibold text-slate-800">${escapeHtml(d.teacher_name || "-")}</div>
                            <div class="text-[11px] text-slate-500">${escapeHtml(d.mata_pelajaran || "-")} &bull; ${escapeHtml(d.semester || "")}</div>
                          </td>
                          <td class="text-center text-xs font-semibold">${escapeHtml(d.kelas || "-")}</td>
                          <td class="text-center">
                            <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg text-xs font-bold ${stCls}">${escapeHtml(d.status || "Draft")}</span>
                          </td>
                          <td class="text-center">
                            ${
                              d.is_verified
                                ? `<span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-[11px] font-bold">✓ Terverifikasi</span>`
                                : admin
                                ? `<button type="button" data-verify-admdoc="${d.id}" class="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-600 hover:text-white text-blue-700 text-[11px] font-bold">Verifikasi</button>`
                                : `<span class="text-[11px] text-slate-400">Menunggu / Opsional</span>`
                            }
                          </td>
                          <td class="text-right space-x-1 whitespace-nowrap">
                            ${
                              sanitizeUrl(d.file_url, { allowBlob: false })
                                ? `<a href="${escapeHtml(sanitizeUrl(d.file_url, { allowBlob: false }))}" target="_blank" rel="noopener noreferrer" class="inline-block px-2.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 text-xs font-semibold">Lihat</a>`
                                : ""
                            }
                            <button type="button" data-edit-admdoc="${d.id}" class="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">Edit</button>
                            <button type="button" data-delete-admdoc="${d.id}" class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 text-xs font-semibold">Hapus</button>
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

export function renderTeacherAdminModals() {
  if (!state.modals.adminDocModal?.open) return "";
  const m = state.modals.adminDocModal;
  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");

  return `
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
                <option value="">Semua Kelas</option>
                ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${m.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
              </select>
            </div>
          </div>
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

export function bindTeacherAdminEvents() {
  document.getElementById("filter-adm-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.filters.adminDocSearch = e.target.value;
    triggerRender();
    const inp = document.getElementById("filter-adm-search");
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  });
  document.getElementById("filter-adm-type")?.addEventListener("change", (e) => { state.filters.adminDocType = e.target.value; triggerRender(); });
  document.getElementById("filter-adm-status")?.addEventListener("change", (e) => { state.filters.adminDocStatus = e.target.value; triggerRender(); });
  document.getElementById("filter-adm-class")?.addEventListener("change", (e) => { state.filters.adminDocClass = e.target.value; triggerRender(); });

  document.getElementById("btn-open-add-admdoc")?.addEventListener("click", () => {
    state.modals.adminDocModal = {
      open: true,
      editId: null,
      judul: "",
      jenisDokumen: ADMIN_DOC_TYPES[3],
      customJenis: "",
      mapel: "",
      kelas: "",
      semester: "1 (Ganjil)",
      tahunPelajaran: "2026/2027",
      status: "Draft",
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
        catatan: d.catatan || "",
        fileUrl: d.file_url || "",
        fileName: d.file_name || ""
      };
      triggerRender();
    });
  });

  document.querySelectorAll("[data-verify-admdoc]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const id = btn.getAttribute("data-verify-admdoc");
      if (!supabaseClient || !id) return;
      await supabaseClient
        .from("teacher_administrations")
        .update({
          is_verified: true,
          verified_by: state.session?.profile?.nama_lengkap || "Administrator",
          verified_at: new Date().toISOString()
        })
        .eq("id", id);
      await fetchAllData(false);
      showToast("Dokumen telah diverifikasi.", "success");
    });
  });

  document.querySelectorAll("[data-delete-admdoc]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const id = btn.getAttribute("data-delete-admdoc");
      if (!supabaseClient || !id || !confirm("Hapus dokumen administrasi ini?")) return;
      await supabaseClient.from("teacher_administrations").delete().eq("id", id);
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
    const prof = state.session?.profile || {};

    const payload = {
      teacher_id: String(prof.id || ""),
      teacher_name: prof.nama_lengkap || "Guru",
      judul: document.getElementById("input-admdoc-judul")?.value.trim(),
      jenis_dokumen: finalJenis,
      status: document.getElementById("input-admdoc-status")?.value || "Draft",
      mata_pelajaran: document.getElementById("input-admdoc-mapel")?.value || "",
      kelas: document.getElementById("input-admdoc-kelas")?.value || "",
      file_url: document.getElementById("input-admdoc-url")?.value.trim() || "",
      catatan: document.getElementById("input-admdoc-catatan")?.value.trim() || "",
      updated_at: new Date().toISOString()
    };

    const editId = state.modals.adminDocModal.editId;
    const { error } = editId
      ? await supabaseClient.from("teacher_administrations").update(payload).eq("id", editId)
      : await supabaseClient.from("teacher_administrations").insert([payload]);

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
      headers: ["No", "Judul", "Jenis", "Guru", "Mapel", "Kelas", "Status"],
      rows: rows.map((r, i) => [i + 1, r.judul, r.jenis_dokumen, r.teacher_name, r.mata_pelajaran || "-", r.kelas || "-", r.status]),
      filename: "Administrasi_Guru_SAPA.pdf"
    });
  });
  document.getElementById("btn-export-adm-docx")?.addEventListener("click", () => {
    exportTableToDocx({
      title: "LAPORAN ADMINISTRASI GURU",
      subtitle: `Total: ${rows.length} Dokumen`,
      headers: ["No", "Judul", "Jenis", "Guru", "Mapel", "Kelas", "Status"],
      rows: rows.map((r, i) => [i + 1, r.judul, r.jenis_dokumen, r.teacher_name, r.mata_pelajaran || "-", r.kelas || "-", r.status]),
      filename: "Administrasi_Guru_SAPA.docx"
    });
  });
  document.getElementById("btn-preview-adm-doc")?.addEventListener("click", () => {
    state.previewModal = { ...state.previewModal, open: true, type: "teacher_admin", params: { rows } };
    triggerRender();
  });
}
