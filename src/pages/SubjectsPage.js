import { storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast } from "../utils/formatters.js";
import { isSubjectActive, setLocalEntityActive } from "../utils/permissions.js";
import { fetchAllData } from "../services/dataService.js";

export function renderSubjectsPage() {
  const subjectList = Array.isArray(state.data.subjects) ? state.data.subjects : [];
  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900">Manajemen Data Mata Pelajaran</h2>
          <p class="text-xs sm:text-sm text-slate-500">Kelola master mata pelajaran Kurikulum Merdeka yang terintegrasi dengan Bank Soal &amp; Akun Guru.</p>
        </div>
        <button type="button" id="btn-open-add-subject" class="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-xs">
          <i data-lucide="plus" class="w-4 h-4"></i>
          <span>Tambah Mata Pelajaran</span>
        </button>
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table">
          <thead>
            <tr>
              <th class="w-16 text-center">No</th>
              <th>Nama Mata Pelajaran</th>
              <th class="w-36 text-center">Kode / Singkatan</th>
              <th class="w-28 text-center">Status</th>
              <th class="w-36 text-center">Paket Asesmen</th>
              <th class="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${
              subjectList.length === 0
                ? `<tr><td colspan="5" class="py-8 text-center text-slate-400">Belum ada data mata pelajaran. Klik tombol Tambah Mata Pelajaran untuk memulai.</td></tr>`
                : subjectList
                    .map((sub, idx) => {
                      const subName = String(sub.nama_mapel || "").trim();
                      const relatedCount = state.data.assessments.filter(
                        (a) => String(a.mata_pelajaran || "").trim().toUpperCase() === subName.toUpperCase()
                      ).length;
                      const isActive = isSubjectActive(sub);
                      return `
                        <tr>
                          <td class="text-center sapa-tabular">${idx + 1}</td>
                          <td class="font-bold text-slate-900">${escapeHtml(subName)}</td>
                          <td class="text-center">
                            <span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-semibold">
                              ${escapeHtml(sub.kode_mapel || "-")}
                            </span>
                          </td>
                          <td class="text-center">
                            <button type="button" data-toggle-subject-active="${sub.id}" class="sapa-badge-nowrap px-2.5 py-1 rounded-lg text-xs font-bold ${
                              isActive ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                            }">${isActive ? "Aktif" : "Nonaktif"}</button>
                          </td>
                          <td class="text-center sapa-tabular">
                            <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg text-xs font-semibold ${
                              relatedCount > 0 ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-500"
                            }">
                              ${relatedCount} Paket
                            </span>
                          </td>
                          <td class="text-right space-x-1.5 whitespace-nowrap">
                            <button type="button" data-toggle-subject-active="${sub.id}" class="px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                              isActive
                                ? "bg-emerald-50 hover:bg-amber-100 text-emerald-700 hover:text-amber-800 border border-emerald-200"
                                : "bg-amber-50 hover:bg-emerald-600 text-amber-800 hover:text-white border border-amber-200"
                            }">${isActive ? "Nonaktifkan" : "Aktifkan"}</button>
                            <button type="button" data-edit-subject="${sub.id}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">Edit</button>
                            <button type="button" data-delete-subject="${sub.id}" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 text-xs font-semibold">Hapus</button>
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

export function renderSubjectModals() {
  let html = "";
  if (state.modals.subjectModal?.open) {
    const sm = state.modals.subjectModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <form id="form-save-subject" class="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-[#0B192C]">${sm.editId ? "Edit Mata Pelajaran" : "Tambah Mata Pelajaran"}</h3>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Nama Mata Pelajaran</label>
              <input type="text" id="input-subject-name" required value="${escapeHtml(sm.namaMapel)}" placeholder="Contoh: MATEMATIKA"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm uppercase focus:outline-none focus:border-[#2563EB]" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Kode / Singkatan (Opsional)</label>
              <input type="text" id="input-subject-code" value="${escapeHtml(sm.kodeMapel)}" placeholder="Contoh: MTK"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm uppercase font-mono focus:outline-none focus:border-[#2563EB]" />
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-subject" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">Simpan</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.modals.deleteSubjectModal?.open && state.modals.deleteSubjectModal.subjectObj) {
    const obj = state.modals.deleteSubjectModal.subjectObj;
    const rel = state.modals.deleteSubjectModal.relatedAssessmentCount || 0;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-rose-700">Hapus Mata Pelajaran?</h3>
          <p class="text-xs sm:text-sm text-slate-600">
            Hapus mata pelajaran <strong>${escapeHtml(obj.nama_mapel)}</strong>?
            ${rel > 0 ? `<span class="block mt-1 text-amber-700 font-semibold">Terdapat ${rel} paket asesmen terkait.</span>` : ""}
          </p>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-delete-subject" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-delete-subject" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">Ya, Hapus</button>
          </div>
        </div>
      </div>
    `;
  }
  return html;
}

export function bindSubjectsEvents() {
  document.getElementById("btn-open-add-subject")?.addEventListener("click", () => {
    state.modals.subjectModal = { open: true, editId: null, namaMapel: "", kodeMapel: "" };
    triggerRender();
  });

  document.querySelectorAll("[data-edit-subject]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sub = state.data.subjects.find((s) => String(s.id) === String(btn.getAttribute("data-edit-subject")));
      if (sub) {
        state.modals.subjectModal = {
          open: true,
          editId: sub.id,
          namaMapel: sub.nama_mapel || "",
          kodeMapel: sub.kode_mapel || ""
        };
        triggerRender();
      }
    });
  });

  document.querySelectorAll("[data-delete-subject]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sub = state.data.subjects.find((s) => String(s.id) === String(btn.getAttribute("data-delete-subject")));
      if (sub) {
        const relCount = state.data.assessments.filter(
          (a) => String(a.mata_pelajaran || "").trim().toUpperCase() === String(sub.nama_mapel || "").trim().toUpperCase()
        ).length;
        state.modals.deleteSubjectModal = { open: true, subjectObj: sub, relatedAssessmentCount: relCount };
        triggerRender();
      }
    });
  });

  document.getElementById("btn-cancel-subject")?.addEventListener("click", () => {
    state.modals.subjectModal.open = false;
    triggerRender();
  });

  document.getElementById("form-save-subject")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const namaMapel = String(document.getElementById("input-subject-name")?.value || "").trim().toUpperCase();
    const rawKode = String(document.getElementById("input-subject-code")?.value || "").trim().toUpperCase();
    if (!namaMapel) return;

    const autoKode = rawKode || namaMapel.split(/\s+/).map((w) => w[0]).join("").slice(0, 6);
    const editId = state.modals.subjectModal.editId;
    const duplicate = state.data.subjects.find(
      (s) => String(s.nama_mapel || "").trim().toUpperCase() === namaMapel && String(s.id) !== String(editId || "")
    );
    if (duplicate) {
      showToast(`Mata pelajaran "${namaMapel}" sudah terdaftar.`, "warning");
      return;
    }

    const supabaseClient = getSupabaseClient();
    let savedToDb = false;
    if (supabaseClient) {
      if (editId && !String(editId).startsWith("local_sub_")) {
        const { error } = await supabaseClient
          .from("subjects")
          .update({ nama_mapel: namaMapel, kode_mapel: autoKode })
          .eq("id", editId);
        if (!error) savedToDb = true;
      } else {
        const { error } = await supabaseClient
          .from("subjects")
          .insert([{ nama_mapel: namaMapel, kode_mapel: autoKode }]);
        if (!error) savedToDb = true;
      }
    }

    if (savedToDb) {
      state.modals.subjectModal.open = false;
      await fetchAllData(false);
      showToast("Data mata pelajaran berhasil disimpan.", "success");
    } else {
      if (editId) {
        state.data.subjects = state.data.subjects.map((s) =>
          String(s.id) === String(editId) ? { ...s, nama_mapel: namaMapel, kode_mapel: autoKode } : s
        );
      } else {
        state.data.subjects.push({ id: "local_sub_" + Date.now(), nama_mapel: namaMapel, kode_mapel: autoKode });
      }
      try {
        localStorage.setItem(storageKey("subjects_fallback_v1"), JSON.stringify(state.data.subjects));
      } catch (_) {}
      state.modals.subjectModal.open = false;
      triggerRender();
      showToast("Data mata pelajaran tersimpan secara lokal.", "success");
    }
  });

  document.getElementById("btn-cancel-delete-subject")?.addEventListener("click", () => {
    state.modals.deleteSubjectModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-delete-subject")?.addEventListener("click", async () => {
    const obj = state.modals.deleteSubjectModal.subjectObj;
    if (!obj) return;
    const supabaseClient = getSupabaseClient();
    let deletedFromDb = false;
    if (supabaseClient && !String(obj.id).startsWith("local_sub_")) {
      const { error } = await supabaseClient.from("subjects").delete().eq("id", obj.id);
      if (!error) deletedFromDb = true;
    }
    if (deletedFromDb) {
      state.modals.deleteSubjectModal.open = false;
      await fetchAllData(false);
      showToast("Mata pelajaran berhasil dihapus.", "success");
    } else {
      state.data.subjects = state.data.subjects.filter((s) => String(s.id) !== String(obj.id));
      try {
        localStorage.setItem(storageKey("subjects_fallback_v1"), JSON.stringify(state.data.subjects));
      } catch (_) {}
      state.modals.deleteSubjectModal.open = false;
      triggerRender();
      showToast("Mata pelajaran berhasil dihapus.", "success");
    }
  });

  document.querySelectorAll("[data-toggle-subject-active]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sub = state.data.subjects.find((s) => String(s.id) === String(btn.getAttribute("data-toggle-subject-active")));
      if (!sub) return;
      const next = !isSubjectActive(sub);
      const supabaseClient = getSupabaseClient();
      if (supabaseClient && !String(sub.id).startsWith("local_sub_")) {
        try {
          await supabaseClient.from("subjects").update({ is_active: next }).eq("id", sub.id);
        } catch (_) {}
      }
      setLocalEntityActive("sapa_inactive_subjects_v1", sub.id, next);
      sub.is_active = next;
      triggerRender();
      showToast(`Mata pelajaran ${sub.nama_mapel} ${next ? "diaktifkan" : "dinonaktifkan"}.`, "success");
    });
  });
}
