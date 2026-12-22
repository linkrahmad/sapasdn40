import { storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast } from "../utils/formatters.js";
import {
  collectDynamicAcademicYears,
  isValidTahunPelajaranFormat,
  normalizeTahunPelajaran
} from "../utils/reportKeys.js";
import { fetchAllData } from "../services/dataService.js";

export function renderSchoolSettingsPage() {
  const s = state.settings.school || {};
  const dynamicYears = collectDynamicAcademicYears({
    assessments: state.data?.assessments,
    administrations: state.data?.teacher_administrations,
    attendance: state.data?.attendance,
    reportConfigs: state.data?.report_card_configs,
    ledgerConfigs: state.data?.report_card_ledger_configs,
    schoolSettings: s
  });
  const activeTahun = normalizeTahunPelajaran(s.tahunPelajaran || "2026/2027");
  const activeSem = String(s.semesterAktif || "GANJIL").trim().toUpperCase();

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs max-w-3xl space-y-5">
      <div>
        <h2 class="text-lg font-bold text-slate-900">Setting Identitas Sekolah</h2>
        <p class="text-xs sm:text-sm text-slate-500">Pengaturan instansi, identitas sekolah, tahun pelajaran &amp; semester aktif, batas ukuran unggah gambar, serta data Kepala Sekolah untuk seluruh aplikasi &amp; dokumen cetak.</p>
      </div>

      <form id="form-school-settings" class="space-y-4">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Identitas Instansi Baris 1</label>
            <input type="text" id="input-sch-gov1" required value="${escapeHtml(s.govLine1)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Identitas Instansi Baris 2</label>
            <input type="text" id="input-sch-gov2" required value="${escapeHtml(s.govLine2)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Nama Sekolah</label>
          <input type="text" id="input-sch-name" required value="${escapeHtml(s.schoolName)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold" />
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label for="input-sch-tahun" class="block text-xs font-bold text-slate-700 mb-1">Tahun Pelajaran</label>
            <input type="text" id="input-sch-tahun" list="sapa-sch-tahun-list" required
              placeholder="Contoh: 2026/2027"
              value="${escapeHtml(activeTahun)}"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold" />
            <datalist id="sapa-sch-tahun-list">
              ${dynamicYears.map((y) => `<option value="${escapeHtml(y)}"></option>`).join("")}
            </datalist>
            <p class="text-[11px] text-slate-500 mt-1">Pilih dari daftar atau ketik manual (format <code>YYYY/YYYY</code>, mis. <code>2028/2029</code>).</p>
          </div>
          <div>
            <label for="input-sch-semester" class="block text-xs font-bold text-slate-700 mb-1">Semester</label>
            <select id="input-sch-semester" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold bg-white">
              <option value="GANJIL" ${activeSem === "GANJIL" ? "selected" : ""}>Ganjil</option>
              <option value="GENAP" ${activeSem === "GENAP" ? "selected" : ""}>Genap</option>
              <option value="SEMUA" ${activeSem === "SEMUA" || activeSem === "ALL" ? "selected" : ""}>Semua Semester</option>
            </select>
            <p class="text-[11px] text-slate-500 mt-1">Untuk dokumen resmi (Rapor/Leger/Kartu), opsi &ldquo;Semua Semester&rdquo; otomatis memakai Ganjil (Jul&ndash;Des) atau Genap (Jan&ndash;Jun).</p>
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Alamat Sekolah</label>
          <input type="text" id="input-sch-addr" required value="${escapeHtml(s.schoolAddress)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Kota / Kabupaten</label>
            <input type="text" id="input-sch-city" required value="${escapeHtml(s.schoolCity)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Batas Ukuran Gambar (MB)</label>
            <input type="number" id="input-sch-maxmb" min="1" max="10" value="${Number(s.maxImageSizeMB || 2)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Kepala Sekolah</label>
            <input type="text" id="input-sch-kepsek" value="${escapeHtml(s.namaKepsek)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">NIP Kepala Sekolah</label>
            <input type="text" id="input-sch-nip" value="${escapeHtml(s.nipKepsek)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        <div class="pt-2">
          <button type="submit" ${state.savingSchoolSettings ? "disabled" : ""} class="px-5 py-2.5 rounded-xl bg-[#0B192C] hover:bg-blue-900 text-white text-xs sm:text-sm font-bold transition">
            ${state.savingSchoolSettings ? "Menyimpan..." : "Simpan Identitas Sekolah"}
          </button>
        </div>
      </form>
    </div>
  `;
}

export function bindSchoolSettingsEvents() {
  document.getElementById("form-school-settings")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const rawTahun = String(document.getElementById("input-sch-tahun")?.value || "").trim().replace(/\s+/g, "");
    if (!isValidTahunPelajaranFormat(rawTahun)) {
      showToast("Format Tahun Pelajaran tidak valid. Gunakan YYYY/YYYY dengan tahun kedua = tahun pertama + 1 (contoh: 2026/2027).", "error");
      document.getElementById("input-sch-tahun")?.focus();
      return;
    }
    const rawSem = String(document.getElementById("input-sch-semester")?.value || "GANJIL").trim().toUpperCase();
    const semesterAktif = rawSem === "GENAP" ? "GENAP" : rawSem === "SEMUA" ? "SEMUA" : "GANJIL";

    const updated = {
      govLine1: document.getElementById("input-sch-gov1")?.value.trim() || "",
      govLine2: document.getElementById("input-sch-gov2")?.value.trim() || "",
      schoolName: document.getElementById("input-sch-name")?.value.trim() || "",
      schoolAddress: document.getElementById("input-sch-addr")?.value.trim() || "",
      schoolCity: document.getElementById("input-sch-city")?.value.trim() || "",
      maxImageSizeMB: Number(document.getElementById("input-sch-maxmb")?.value || 2),
      namaKepsek: document.getElementById("input-sch-kepsek")?.value.trim() || "",
      nipKepsek: document.getElementById("input-sch-nip")?.value.trim() || "",
      tahunPelajaran: rawTahun,
      semesterAktif
    };

    state.settings.school = { ...state.settings.school, ...updated };
    state.settings.maxImageSizeMB = updated.maxImageSizeMB;
    localStorage.setItem(storageKey("principal_settings_v1"), JSON.stringify(state.settings.school));

    // Sinkronkan filter awal modul yang belum diubah user pada sesi ini (tanpa mengubah data lama)
    const activeSemStorage = semesterAktif === "GENAP" ? "2 (Genap)" : "1 (Ganjil)";
    const activeDashSem = semesterAktif === "GENAP" ? "GENAP" : semesterAktif === "SEMUA" ? "ALL" : "GANJIL";
    const touched = state._periodFilterTouched || {};
    if (!touched.dash) {
      state.filters.dashTahun = rawTahun;
      state.filters.dashSemester = activeDashSem;
    }
    if (!touched.report) {
      state.filters.reportTahun = rawTahun;
      state.filters.reportSemester = activeSemStorage;
    }
    if (!touched.ledger) {
      state.filters.ledgerTahun = rawTahun;
      state.filters.ledgerSemester = activeSemStorage;
    }
    if (!touched.sas) {
      state.filters.sasTahunPelajaran = rawTahun;
      state.filters.sasSemester = activeSemStorage;
      state.filters.rekapTahunPelajaran = rawTahun;
      state.filters.rekapSemester = activeSemStorage;
    }

    const supabaseClient = getSupabaseClient();
    if (supabaseClient) {
      state.savingSchoolSettings = true;
      triggerRender();
      const dbPayload = {
        id: 1,
        gov_line1: updated.govLine1,
        gov_line2: updated.govLine2,
        nama_sekolah: updated.schoolName,
        alamat_sekolah: updated.schoolAddress,
        kota: updated.schoolCity,
        max_image_size_mb: updated.maxImageSizeMB,
        nama_kepsek: updated.namaKepsek,
        nip_kepsek: updated.nipKepsek,
        tahun_pelajaran: updated.tahunPelajaran,
        semester_aktif: updated.semesterAktif
      };
      let { error } = await supabaseClient.from("school_settings").upsert([dbPayload]);
      if (error && /column .* does not exist|schema cache/i.test(String(error.message || ""))) {
        const { tahun_pelajaran: _tp, semester_aktif: _sa, ...legacyPayload } = dbPayload;
        const retry = await supabaseClient.from("school_settings").upsert([legacyPayload]);
        error = retry.error;
      }
      state.savingSchoolSettings = false;
      if (error) {
        showToast("Gagal menyimpan ke server: " + error.message, "error");
        triggerRender();
        return;
      }
      await fetchAllData(false);
    }
    showToast("Identitas sekolah berhasil disimpan.", "success");
    triggerRender();
  });
}
