import { storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast } from "../utils/formatters.js";
import { logoutSession } from "../services/authService.js";
import { fetchAllData } from "../services/dataService.js";

export function renderCommonModals() {
  let html = "";

  if (state._authAlertModal?.open) {
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <i data-lucide="alert-circle" class="w-5 h-5"></i>
            </div>
            <h3 class="text-base font-extrabold text-[#0B192C]">${escapeHtml(state._authAlertModal.title)}</h3>
          </div>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">${escapeHtml(state._authAlertModal.message)}</p>
          <button type="button" id="btn-close-auth-alert" class="w-full py-2.5 rounded-xl bg-[#0B192C] hover:bg-blue-900 text-white text-xs font-bold transition">
            Mengerti
          </button>
        </div>
      </div>
    `;
  }

  if (state.modals.logoutConfirmModal?.open) {
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <i data-lucide="log-out" class="w-5 h-5"></i>
            </div>
            <div>
              <h3 class="text-base font-extrabold text-[#0B192C]">Konfirmasi Keluar</h3>
              <p class="text-xs text-slate-500">Akhiri sesi aktif Anda di SAPA?</p>
            </div>
          </div>
          <div class="flex items-center justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-logout" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">
              Batal
            </button>
            <button type="button" id="btn-confirm-logout" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">
              Ya, Keluar
            </button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modals.principalModal?.open) {
    const pm = state.modals.principalModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <form id="form-principal-modal" class="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <div class="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 class="text-base font-extrabold text-[#0B192C]">Data Kepala Sekolah</h3>
              <p class="text-xs text-slate-500">Digunakan otomatis pada dokumen cetak resmi.</p>
            </div>
            <button type="button" id="btn-close-principal-modal" class="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Nama Kepala Sekolah</label>
              <input type="text" id="input-principal-name" value="${escapeHtml(pm.namaKepsek)}" placeholder="Contoh: Dra. Hj. Siti Aminah, M.Pd"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#2563EB]" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">NIP Kepala Sekolah</label>
              <input type="text" id="input-principal-nip" value="${escapeHtml(pm.nipKepsek)}" placeholder="Contoh: 19680512 199403 2 004"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#2563EB]" />
            </div>
          </div>

          <div class="flex items-center justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-principal-modal" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">
              Batal
            </button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#0B192C] hover:bg-blue-900 text-white text-xs font-bold">
              Simpan Data
            </button>
          </div>
        </form>
      </div>
    `;
  }

  return html;
}

export function bindCommonModalEvents() {
  document.getElementById("btn-close-auth-alert")?.addEventListener("click", () => {
    state._authAlertModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-cancel-logout")?.addEventListener("click", () => {
    state.modals.logoutConfirmModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-logout")?.addEventListener("click", async () => {
    state.modals.logoutConfirmModal.open = false;
    await logoutSession(false);
  });

  const closePrincipal = () => {
    state.modals.principalModal.open = false;
    triggerRender();
  };
  document.getElementById("btn-close-principal-modal")?.addEventListener("click", closePrincipal);
  document.getElementById("btn-cancel-principal-modal")?.addEventListener("click", closePrincipal);

  document.getElementById("form-principal-modal")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const namaKepsek = document.getElementById("input-principal-name")?.value.trim() || "";
    const nipKepsek = document.getElementById("input-principal-nip")?.value.trim() || "";
    state.settings.school.namaKepsek = namaKepsek;
    state.settings.school.nipKepsek = nipKepsek;
    localStorage.setItem(storageKey("principal_settings_v1"), JSON.stringify(state.settings.school));

    const supabaseClient = getSupabaseClient();
    if (supabaseClient) {
      const { error } = await supabaseClient
        .from("school_settings")
        .upsert([{ id: 1, nama_kepsek: namaKepsek, nip_kepsek: nipKepsek }]);
      if (error) {
        showToast("Gagal menyimpan ke server: " + error.message, "error");
      } else {
        showToast("Data Kepala Sekolah berhasil disimpan.", "success");
      }
    }
    state.modals.principalModal.open = false;
    await fetchAllData(false);
    triggerRender();
  });
}
