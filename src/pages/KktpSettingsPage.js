import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast } from "../utils/formatters.js";
import { getAllowedClasses, getAllowedSubjects, getSubjectShortLabel } from "../utils/permissions.js";
import {
  buildKktpKey,
  getClassKktpConfig,
  getDefaultClassKktpConfig,
  validateKktpConfig,
  saveClassKktpConfig
} from "../utils/sasRekap.js";

export function renderKktpSettingsPage() {
  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");

  if (!state.filters.kktpClass || !allowedClasses.includes(state.filters.kktpClass)) {
    state.filters.kktpClass = allowedClasses[0] || "";
  }
  if (!state.filters.kktpMapel || !allowedSubjects.includes(state.filters.kktpMapel)) {
    state.filters.kktpMapel = allowedSubjects[0] || "";
  }

  const kelas = state.filters.kktpClass;
  const mapel = state.filters.kktpMapel;
  const cfg = getClassKktpConfig(kelas, mapel);
  const specificKey = buildKktpKey(kelas, mapel);
  const savedMap = state.settings.classKktp || {};
  const isCustomSaved = Boolean(savedMap[specificKey]);
  const history = Array.isArray(savedMap[specificKey]?.history) ? savedMap[specificKey].history : [];

  return `
    <div class="space-y-6">
      <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 class="text-lg font-bold text-slate-900">Setting KKTP (Per Kelas &amp; Mata Pelajaran)</h2>
            <p class="text-xs sm:text-sm text-slate-500">Atur KKTP dan rentang kategori capaian pembelajaran. Otomatis menjadi acuan di Bank Soal &amp; Laporan Hasil Belajar.</p>
          </div>
          <span class="sapa-badge-nowrap px-3 py-1 rounded-full text-xs font-bold ${
            isCustomSaved ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
          }">
            ${isCustomSaved ? "Tersimpan Khusus Mapel" : "Menggunakan Default (70)"}
          </span>
        </div>

        <form id="form-page-kktp" class="space-y-4">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas</label>
              <select id="page-kktp-kelas" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
                ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Mata Pelajaran</label>
              <select id="page-kktp-mapel" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
                ${allowedSubjects.map((m) => `<option value="${escapeHtml(m)}" ${mapel === m ? "selected" : ""}>${escapeHtml(getSubjectShortLabel(m))}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Nilai KKTP</label>
              <div class="flex gap-2">
                <input type="number" id="page-kktp-val" min="1" max="99" value="${cfg.kktp}" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-extrabold text-[#0B192C]" />
                <button type="button" id="btn-page-kktp-auto" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 shrink-0">Auto Rentang</button>
              </div>
            </div>
          </div>

          <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div class="text-xs font-bold text-slate-700">Batas Rentang Kategori Capaian Pembelajaran (0–100, tanpa tumpang tindih):</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div class="p-3 rounded-xl bg-white border border-rose-200 space-y-1.5">
                <div class="text-xs font-bold text-rose-700">Butuh Intervensi</div>
                <div class="flex items-center gap-2">
                  <input type="number" id="pk-butuh-min" min="0" max="100" value="${cfg.butuhMin}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                  <span class="text-xs text-slate-400">–</span>
                  <input type="number" id="pk-butuh-max" min="0" max="100" value="${cfg.butuhMax}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                </div>
              </div>
              <div class="p-3 rounded-xl bg-white border border-amber-200 space-y-1.5">
                <div class="text-xs font-bold text-amber-800">Berkembang</div>
                <div class="flex items-center gap-2">
                  <input type="number" id="pk-berk-min" min="0" max="100" value="${cfg.berkMin}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                  <span class="text-xs text-slate-400">–</span>
                  <input type="number" id="pk-berk-max" min="0" max="100" value="${cfg.berkMax}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                </div>
              </div>
              <div class="p-3 rounded-xl bg-white border border-blue-200 space-y-1.5">
                <div class="text-xs font-bold text-blue-700">Layak</div>
                <div class="flex items-center gap-2">
                  <input type="number" id="pk-layak-min" min="0" max="100" value="${cfg.layakMin}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                  <span class="text-xs text-slate-400">–</span>
                  <input type="number" id="pk-layak-max" min="0" max="100" value="${cfg.layakMax}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                </div>
              </div>
              <div class="p-3 rounded-xl bg-white border border-emerald-200 space-y-1.5">
                <div class="text-xs font-bold text-emerald-700">Mahir</div>
                <div class="flex items-center gap-2">
                  <input type="number" id="pk-mahir-min" min="0" max="100" value="${cfg.mahirMin}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                  <span class="text-xs text-slate-400">–</span>
                  <input type="number" id="pk-mahir-max" min="0" max="100" value="${cfg.mahirMax}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-center font-bold" />
                </div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p class="text-[11px] text-slate-500">Perubahan KKTP tidak mengubah nilai asli murid dan hanya berlaku sebagai acuan capaian pembelajaran.</p>
            <button type="submit" class="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold shadow-xs transition">
              Simpan Pengaturan KKTP
            </button>
          </div>
        </form>
      </div>

      <!-- RIWAYAT PERUBAHAN KKTP -->
      <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-3">
        <h3 class="text-sm sm:text-base font-extrabold text-[#0B192C]">Riwayat Perubahan KKTP (${escapeHtml(kelas)} — ${escapeHtml(mapel)})</h3>
        <div class="sapa-table-wrap">
          <table class="sapa-table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Diubah Oleh</th>
                <th class="text-center">KKTP Lama</th>
                <th class="text-center">KKTP Baru</th>
              </tr>
            </thead>
            <tbody>
              ${
                history.length === 0
                  ? `<tr><td colspan="4" class="py-6 text-center text-xs text-slate-400">Belum ada riwayat perubahan untuk kombinasi kelas &amp; mapel ini.</td></tr>`
                  : history
                      .map(
                        (h) => `
                      <tr>
                        <td class="text-xs sapa-tabular">${escapeHtml(new Date(h.at).toLocaleString("id-ID"))}</td>
                        <td class="text-xs font-semibold text-slate-800">${escapeHtml(h.by || "-")}</td>
                        <td class="text-center text-xs sapa-tabular text-slate-500">${h.oldKktp ?? "-"}</td>
                        <td class="text-center text-xs font-extrabold text-[#2563EB] sapa-tabular">${h.newKktp}</td>
                      </tr>
                    `
                      )
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

export function bindKktpSettingsEvents() {
  document.getElementById("page-kktp-kelas")?.addEventListener("change", (e) => {
    state.filters.kktpClass = e.target.value;
    triggerRender();
  });
  document.getElementById("page-kktp-mapel")?.addEventListener("change", (e) => {
    state.filters.kktpMapel = e.target.value;
    triggerRender();
  });

  document.getElementById("btn-page-kktp-auto")?.addEventListener("click", () => {
    const val = Number(document.getElementById("page-kktp-val")?.value || 70);
    const def = getDefaultClassKktpConfig(val);
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v;
    };
    setVal("pk-butuh-min", def.butuhMin);
    setVal("pk-butuh-max", def.butuhMax);
    setVal("pk-berk-min", def.berkMin);
    setVal("pk-berk-max", def.berkMax);
    setVal("pk-layak-min", def.layakMin);
    setVal("pk-layak-max", def.layakMax);
    setVal("pk-mahir-min", def.mahirMin);
    setVal("pk-mahir-max", def.mahirMax);
  });

  document.getElementById("form-page-kktp")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const kelas = state.filters.kktpClass;
    const mapel = state.filters.kktpMapel;
    const cfg = {
      kktp: Number(document.getElementById("page-kktp-val")?.value),
      butuhMin: Number(document.getElementById("pk-butuh-min")?.value),
      butuhMax: Number(document.getElementById("pk-butuh-max")?.value),
      berkMin: Number(document.getElementById("pk-berk-min")?.value),
      berkMax: Number(document.getElementById("pk-berk-max")?.value),
      layakMin: Number(document.getElementById("pk-layak-min")?.value),
      layakMax: Number(document.getElementById("pk-layak-max")?.value),
      mahirMin: Number(document.getElementById("pk-mahir-min")?.value),
      mahirMax: Number(document.getElementById("pk-mahir-max")?.value)
    };
    const err = validateKktpConfig(cfg);
    if (err) {
      showToast(err, "warning");
      return;
    }
    const res = await saveClassKktpConfig(kelas, cfg, mapel);
    if (!res.ok) {
      showToast(res.error, "error");
      return;
    }
    showToast(`KKTP ${kelas} — ${mapel} berhasil disimpan (${cfg.kktp}).`, "success");
    triggerRender();
  });
}
