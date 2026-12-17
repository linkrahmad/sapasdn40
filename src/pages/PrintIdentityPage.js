import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast } from "../utils/formatters.js";
import {
  loadUserPrintIdentityFromStorageOrProfile,
  saveUserPrintIdentity,
  resetUserPrintIdentityToDefault
} from "../services/printIdentityService.js";

export function renderPrintIdentityPage() {
  const prof = state.session?.profile;
  const pi = state.settings.printIdentity || loadUserPrintIdentityFromStorageOrProfile(prof);

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs max-w-2xl space-y-5">
      <div>
        <h2 class="text-lg font-bold text-slate-900">Setting Identitas Cetak</h2>
        <p class="text-xs sm:text-sm text-slate-500">Atur tempat, tanggal, jabatan, nama, dan NIP penandatangan pada seluruh dokumen cetak Anda.</p>
      </div>

      <form id="form-print-identity" class="space-y-4">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tempat Penandatanganan</label>
            <input type="text" id="input-pi-tempat" required value="${escapeHtml(pi.tempatCetak)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tanggal Penandatanganan</label>
            <input type="date" id="input-pi-tanggal" required value="${escapeHtml(pi.tanggalCetakIso)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Jabatan Penandatangan (Guru / Wali Kelas)</label>
          <input type="text" id="input-pi-jabatan" required value="${escapeHtml(pi.jabatanGuru)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Guru Penandatangan</label>
            <input type="text" id="input-pi-nama" required value="${escapeHtml(pi.namaGuru)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">NIP Guru</label>
            <input type="text" id="input-pi-nip" value="${escapeHtml(pi.nipGuru)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        <div class="flex flex-wrap gap-2 pt-2">
          <button type="submit" class="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold">
            Simpan Identitas Cetak
          </button>
          <button type="button" id="btn-reset-print-identity" class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-bold">
            Reset Default
          </button>
        </div>
      </form>
    </div>
  `;
}

export function bindPrintIdentityEvents() {
  document.getElementById("form-print-identity")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveUserPrintIdentity({
      tempatCetak: document.getElementById("input-pi-tempat")?.value.trim(),
      tanggalCetakIso: document.getElementById("input-pi-tanggal")?.value,
      jabatanGuru: document.getElementById("input-pi-jabatan")?.value.trim(),
      namaGuru: document.getElementById("input-pi-nama")?.value.trim(),
      nipGuru: document.getElementById("input-pi-nip")?.value.trim()
    });
    showToast("Identitas cetak berhasil disimpan.", "success");
    triggerRender();
  });

  document.getElementById("btn-reset-print-identity")?.addEventListener("click", async () => {
    await resetUserPrintIdentityToDefault();
    showToast("Identitas cetak dikembalikan ke default.", "info");
    triggerRender();
  });
}
