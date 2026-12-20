import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, generateRandomToken, showToast } from "../utils/formatters.js";
import { getAllowedClasses, getStudentDeviceConnectionStatus, isStudentActive, setLocalEntityActive } from "../utils/permissions.js";
import { cleanIdentityCode, extractStudentNis, extractStudentNisn, setLocalStudentIdentityFallback } from "../utils/reportKeys.js";
import { fetchAllData } from "../services/dataService.js";
import { uploadImageToStorage } from "../services/imageService.js";

function generateUniqueStudentToken(usedTokensSet) {
  let candidate = generateRandomToken();
  let guard = 0;
  while (usedTokensSet.has(candidate.toUpperCase()) && guard < 100) {
    candidate = generateRandomToken();
    guard++;
  }
  usedTokensSet.add(candidate.toUpperCase());
  return candidate;
}

export function renderStudentsPage() {
  const allowedClasses = getAllowedClasses();
  const clsFilter = state.filters.studentClass || "ALL";
  const qSearch = String(state.filters.studentSearch || "").trim().toLowerCase();

  const filtered = state.data.students.filter((s) => {
    if (!allowedClasses.includes(s.kelas)) return false;
    if (clsFilter !== "ALL" && s.kelas !== clsFilter) return false;
    if (qSearch) {
      const nm = String(s.nama_lengkap || "").toLowerCase();
      const tk = String(s.token || s.access_code || "").toLowerCase();
      const nisnQ = extractStudentNisn(s).toLowerCase();
      const nisQ = extractStudentNis(s).toLowerCase();
      if (!nm.includes(qSearch) && !tk.includes(qSearch) && !nisnQ.includes(qSearch) && !nisQ.includes(qSearch)) return false;
    }
    return true;
  });

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner space-y-4">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 class="text-lg font-bold text-slate-900">Data Murid &amp; Kartu TOKEN Ujian</h2>
            <p class="text-xs sm:text-sm text-slate-500">Kelola biodata murid, foto, kode TOKEN akses ujian, status blokir, info perangkat, dan cetak kartu peserta.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-reset-token-class" class="min-h-[40px] px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 transition">
              <i data-lucide="key-round" class="w-4 h-4"></i>
              <span>Reset Token Kelas</span>
            </button>
            <button type="button" id="btn-reset-token-all" class="min-h-[40px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 transition">
              <i data-lucide="refresh-cw" class="w-4 h-4"></i>
              <span>Reset Semua Token</span>
            </button>
            <button type="button" id="btn-open-print-student-list" class="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-semibold inline-flex items-center gap-1.5 transition">
              <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
              <span>Cetak Daftar Data Murid</span>
            </button>
            <button type="button" id="btn-open-print-cards" class="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5">
              <i data-lucide="printer" class="w-4 h-4"></i>
              <span>Cetak / PDF Kartu</span>
            </button>
            <button type="button" id="btn-open-bulk-student" class="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5">
              <i data-lucide="upload" class="w-4 h-4"></i>
              <span>Import Excel / Massal</span>
            </button>
            <button type="button" id="btn-open-add-student" class="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs">
              <i data-lucide="user-plus" class="w-4 h-4"></i>
              <span>Tambah Murid</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <select id="filter-student-class" class="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
            <option value="ALL" ${clsFilter === "ALL" ? "selected" : ""}>Semua Kelas (${allowedClasses.length})</option>
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${clsFilter === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
          <input type="text" id="filter-student-search" value="${escapeHtml(state.filters.studentSearch)}" placeholder="Cari nama murid, NISN, NIS, atau kode TOKEN..."
            class="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm" />
        </div>
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table">
          <thead>
            <tr>
              <th class="w-12 text-center">No</th>
              <th>Nama Lengkap Murid</th>
              <th class="w-16 text-center">L/P</th>
              <th class="w-28 text-center">Kelas</th>
              <th class="w-32 text-center">Kode TOKEN</th>
              <th class="text-center">Perangkat &amp; Blokir</th>
              <th class="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${
              filtered.length === 0
                ? `<tr><td colspan="7" class="py-8 text-center text-slate-400">Tidak ada data murid ditemukan.</td></tr>`
                : filtered
                    .map((s, idx) => {
                      const dev = getStudentDeviceConnectionStatus(s);
                      const foto = String(s.foto_url || "").trim();
                      const isActive = isStudentActive(s);
                      const nisnVal = extractStudentNisn(s);
                      const nisVal = extractStudentNis(s);
                      return `
                        <tr>
                          <td class="text-center sapa-tabular">${idx + 1}</td>
                          <td>
                            <div class="flex items-center gap-2.5">
                              ${
                                foto
                                  ? `<img src="${escapeHtml(foto)}" alt="${escapeHtml(s.nama_lengkap)}" class="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0" />`
                                  : `<div class="w-8 h-8 rounded-lg bg-slate-100 text-slate-500 text-xs font-bold flex items-center justify-center shrink-0">${escapeHtml(String(s.nama_lengkap || "M").charAt(0).toUpperCase())}</div>`
                              }
                              <div class="min-w-0">
                                <div class="font-semibold text-slate-900">${escapeHtml(s.nama_lengkap)}</div>
                                <div class="text-[11px] text-slate-500 font-mono mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5">
                                  <span>NISN: <strong class="text-slate-700">${escapeHtml(nisnVal || "-")}</strong></span>
                                  <span>NIS: <strong class="text-slate-700">${escapeHtml(nisVal || "-")}</strong></span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td class="text-center">${escapeHtml(s.jenis_kelamin || "L")}</td>
                          <td class="text-center font-medium">${escapeHtml(s.kelas)}</td>
                          <td class="text-center">
                            <span class="px-2.5 py-1 rounded-lg bg-[#0B192C] text-amber-300 font-mono text-xs font-bold tracking-wider">
                              ${escapeHtml(s.token || s.access_code || "-")}
                            </span>
                          </td>
                          <td class="text-center space-y-1">
                            <div class="text-[11px] font-medium ${dev.isOnline ? "text-emerald-700" : "text-slate-500"}">
                              ${dev.isOnline ? "● Online" : "○"} ${escapeHtml(dev.deviceInfo)}
                            </div>
                            <div class="flex items-center justify-center gap-1 flex-wrap">
                              <span class="sapa-badge-nowrap px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-200 text-slate-600"
                              }">${isActive ? "Aktif" : "Nonaktif"}</span>
                              ${
                                s.is_blocked
                                  ? `<span class="sapa-badge-nowrap px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 text-[10px] font-bold">Terblokir</span>`
                                  : ""
                              }
                            </div>
                          </td>
                          <td class="text-right space-x-1 whitespace-nowrap">
                            <button type="button" data-reset-token-student="${s.id}" title="Reset & buat ulang kode TOKEN murid ini"
                              class="px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200/80 text-xs font-semibold transition">Reset Token</button>
                            <button type="button" data-toggle-active-student="${s.id}" class="px-2.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                              isActive
                                ? "bg-emerald-50 hover:bg-amber-100 text-emerald-700 hover:text-amber-800 border border-emerald-200"
                                : "bg-amber-50 hover:bg-emerald-600 text-amber-800 hover:text-white border border-amber-200"
                            }">${isActive ? "Nonaktifkan" : "Aktifkan"}</button>
                            <button type="button" data-toggle-block-student="${s.id}" class="px-2.5 py-1.5 rounded-xl ${
                              s.is_blocked ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "bg-amber-50 text-amber-800 hover:bg-amber-100"
                            } text-xs font-semibold">${s.is_blocked ? "Buka Blokir" : "Blokir"}</button>
                            <button type="button" data-edit-student="${s.id}" class="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">Edit</button>
                            <button type="button" data-delete-student="${s.id}" class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 text-xs font-semibold">Hapus</button>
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

export function renderStudentModals() {
  let html = "";
  const allowedClasses = getAllowedClasses();

  if (state.modals.studentModal?.open) {
    const sm = state.modals.studentModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <form id="form-save-student" class="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <h3 class="text-base font-extrabold text-[#0B192C]">${sm.editId ? "Edit Data Murid" : "Tambah Murid Baru"}</h3>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Nama Lengkap Murid</label>
              <input type="text" id="input-student-nama" required value="${escapeHtml(sm.nama)}" placeholder="Masukkan nama lengkap"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#2563EB]" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Kelamin</label>
                <select id="input-student-jk" class="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
                  <option value="L" ${sm.jk === "L" ? "selected" : ""}>Laki-laki (L)</option>
                  <option value="P" ${sm.jk === "P" ? "selected" : ""}>Perempuan (P)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Kelas</label>
                <select id="input-student-kelas" required class="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
                  ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${sm.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
                </select>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">NISN (Opsional)</label>
                <input type="text" inputmode="numeric" id="input-student-nisn" value="${escapeHtml(cleanIdentityCode(sm.nisn))}" placeholder="Contoh: 0148501684"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#2563EB]" />
                <p id="hint-student-nisn" class="text-[10px] mt-1 ${
                  cleanIdentityCode(sm.nisn) && !/^\d{10}$/.test(cleanIdentityCode(sm.nisn)) ? "text-amber-600" : "text-slate-400"
                }">${
                  cleanIdentityCode(sm.nisn) && !/^\d{10}$/.test(cleanIdentityCode(sm.nisn))
                    ? "Catatan: NISN umumnya 10 digit angka (tetap dapat disimpan)."
                    : "Boleh dikosongkan; angka nol di depan tetap terjaga."
                }</p>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">NIS (Opsional)</label>
                <input type="text" inputmode="numeric" id="input-student-nis" value="${escapeHtml(cleanIdentityCode(sm.nis))}" placeholder="Contoh: 2336"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#2563EB]" />
                <p class="text-[10px] text-slate-400 mt-1">Boleh dikosongkan jika belum ada.</p>
              </div>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Kode TOKEN Ujian</label>
              <div class="flex gap-2">
                <input type="text" id="input-student-token" required value="${escapeHtml(sm.token)}"
                  class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono font-bold uppercase" />
                <button type="button" id="btn-gen-student-token" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700">Acak</button>
              </div>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Foto Murid (Opsional)</label>
              <div class="flex items-center gap-3">
                ${
                  sm.fotoUrl
                    ? `<img src="${escapeHtml(sm.fotoUrl)}" alt="Foto Murid" class="w-12 h-12 rounded-xl object-cover border border-slate-200" />`
                    : `<div class="w-12 h-12 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center text-xs font-bold">Foto</div>`
                }
                <input type="file" id="input-student-photo" accept="image/*" class="text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 file:font-semibold" />
              </div>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-student" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">Simpan</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.modals.bulkStudentModal?.open) {
    const bm = state.modals.bulkStudentModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <form id="form-bulk-student" class="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto">
          <div class="flex items-center justify-between">
            <h3 class="text-base font-extrabold text-[#0B192C]">Import Data Murid (Excel / Massal)</h3>
            <button type="button" id="btn-download-student-template" class="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
              Unduh Template Excel
            </button>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Tujuan</label>
            <select id="input-bulk-kelas" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
              ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${bm.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Pilih File Excel (.xlsx / .xls)</label>
            <input type="file" id="input-bulk-excel-file" accept=".xlsx,.xls,.csv" class="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-blue-50 file:text-blue-700 file:font-semibold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Daftar Murid (Format: Nama Lengkap; L/P; NISN opsional; NIS opsional)</label>
            <textarea id="input-bulk-raw" rows="6" placeholder="Ahmad Fauzi; L; 0148501684; 2336&#10;Siti Aisyah; P"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-mono focus:outline-none focus:border-[#2563EB]">${escapeHtml(bm.rawText)}</textarea>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-bulk" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">Import Sekarang</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.modals.deleteStudentModal?.open && state.modals.deleteStudentModal.studentObj) {
    const obj = state.modals.deleteStudentModal.studentObj;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-rose-700">Hapus Data Murid?</h3>
          <p class="text-xs sm:text-sm text-slate-600">Anda yakin ingin menghapus murid <strong>${escapeHtml(obj.nama_lengkap)}</strong> (${escapeHtml(obj.kelas)})?</p>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-delete-student" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-delete-student" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">Ya, Hapus</button>
          </div>
        </div>
      </div>
    `;
  }
  if (state.modals.resetTokenModal?.open) {
    const rm = state.modals.resetTokenModal;
    const isAll = rm.scope === "all";
    const isClass = rm.scope === "class";
    const targetCount = isAll
      ? state.data.students.filter((s) => allowedClasses.includes(s.kelas)).length
      : isClass
      ? state.data.students.filter((s) => s.kelas === rm.kelas).length
      : 1;
    html += `
      <div class="fixed inset-0 z-[100025] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <i data-lucide="key-round" class="w-5 h-5"></i>
            </div>
            <div>
              <h3 class="text-base font-extrabold text-[#0B192C]">
                ${isAll ? "Reset Semua Kode TOKEN?" : isClass ? "Reset Kode TOKEN Per Kelas?" : "Reset Kode TOKEN Murid?"}
              </h3>
              <p class="text-[11px] text-slate-500">Kode TOKEN baru akan dibuat acak &amp; unik.</p>
            </div>
          </div>

          ${
            isClass
              ? `<div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas Target</label>
                  <select id="sel-reset-token-class" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white">
                    ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${rm.kelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
                  </select>
                </div>`
              : ""
          }

          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            ${
              isAll
                ? `Anda akan membuat ulang kode TOKEN untuk <strong>seluruh ${targetCount} murid</strong> di semua kelas. Token lama tidak dapat dipakai lagi.`
                : isClass
                ? `Anda akan membuat ulang kode TOKEN untuk <strong>${targetCount} murid</strong> pada kelas <strong>${escapeHtml(rm.kelas || "-")}</strong>.`
                : `Kode TOKEN baru akan dibuat untuk murid <strong>${escapeHtml(rm.studentObj?.nama_lengkap || "-")}</strong> (${escapeHtml(rm.studentObj?.kelas || "-")}).`
            }
          </p>

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-reset-token" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-reset-token" ${targetCount === 0 ? "disabled" : ""} class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold">Ya, Reset Token</button>
          </div>
        </div>
      </div>
    `;
  }
  return html;
}

export function bindStudentsEvents() {
  document.getElementById("filter-student-class")?.addEventListener("change", (e) => {
    state.filters.studentClass = e.target.value;
    triggerRender();
  });

  document.getElementById("filter-student-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.filters.studentSearch = e.target.value;
    triggerRender();
    const inp = document.getElementById("filter-student-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.getElementById("btn-open-add-student")?.addEventListener("click", () => {
    const allowedClasses = getAllowedClasses();
    state.modals.studentModal = {
      open: true,
      editId: null,
      nama: "",
      jk: "L",
      kelas: allowedClasses[0] || "",
      nisn: "",
      nis: "",
      token: generateRandomToken(),
      fotoUrl: ""
    };
    triggerRender();
  });

  document.querySelectorAll("[data-edit-student]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-edit-student")));
      if (stu) {
        state.modals.studentModal = {
          open: true,
          editId: stu.id,
          nama: stu.nama_lengkap || "",
          jk: stu.jenis_kelamin || "L",
          kelas: stu.kelas || "",
          nisn: extractStudentNisn(stu),
          nis: extractStudentNis(stu),
          token: stu.token || stu.access_code || generateRandomToken(),
          fotoUrl: stu.foto_url || ""
        };
        triggerRender();
      }
    });
  });

  document.querySelectorAll("[data-toggle-block-student]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-toggle-block-student")));
      if (!stu || !supabaseClient) return;
      const nextBlocked = !stu.is_blocked;
      const { error } = await supabaseClient.from("students").update({ is_blocked: nextBlocked }).eq("id", stu.id);
      if (error) {
        showToast("Gagal mengubah status blokir: " + error.message, "error");
        return;
      }
      await fetchAllData(false);
      showToast(nextBlocked ? `${stu.nama_lengkap} diblokir.` : `Blokir ${stu.nama_lengkap} dibuka.`, "success");
    });
  });

  document.querySelectorAll("[data-delete-student]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-delete-student")));
      if (stu) {
        state.modals.deleteStudentModal = { open: true, studentObj: stu };
        triggerRender();
      }
    });
  });

  document.getElementById("btn-gen-student-token")?.addEventListener("click", () => {
    const inp = document.getElementById("input-student-token");
    if (inp) inp.value = generateRandomToken();
  });

  document.getElementById("input-student-photo")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadImageToStorage(file, "students", 600);
      state.modals.studentModal.fotoUrl = url;
      triggerRender();
    } catch (err) {
      showToast(err.message || "Gagal mengunggah foto murid.", "error");
    }
  });

  document.getElementById("input-student-nisn")?.addEventListener("input", (e) => {
    const val = cleanIdentityCode(e.target.value);
    const hint = document.getElementById("hint-student-nisn");
    if (!hint) return;
    if (val && !/^\d{10}$/.test(val)) {
      hint.className = "text-[10px] mt-1 text-amber-600";
      hint.textContent = "Catatan: NISN umumnya 10 digit angka (tetap dapat disimpan).";
    } else {
      hint.className = "text-[10px] mt-1 text-slate-400";
      hint.textContent = "Boleh dikosongkan; angka nol di depan tetap terjaga.";
    }
  });

  document.getElementById("btn-cancel-student")?.addEventListener("click", () => {
    state.modals.studentModal.open = false;
    triggerRender();
  });

  document.getElementById("form-save-student")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) return;
    const cleanNisn = cleanIdentityCode(document.getElementById("input-student-nisn")?.value);
    const cleanNis = cleanIdentityCode(document.getElementById("input-student-nis")?.value);
    const payload = {
      nama_lengkap: document.getElementById("input-student-nama")?.value.trim(),
      jenis_kelamin: document.getElementById("input-student-jk")?.value || "L",
      kelas: document.getElementById("input-student-kelas")?.value,
      nisn: cleanNisn,
      nis: cleanNis,
      token: document.getElementById("input-student-token")?.value.trim().toUpperCase(),
      foto_url: state.modals.studentModal.fotoUrl || null
    };
    const editId = state.modals.studentModal.editId;
    let savedRowId = editId;
    let usedIdentityFallback = false;
    let { data: savedRows, error } = editId
      ? await supabaseClient.from("students").update(payload).eq("id", editId).select("id")
      : await supabaseClient.from("students").insert([payload]).select("id");

    // Fallback jika kolom foto_url / nisn / nis belum ada di tabel students Supabase
    if (error && /(foto_url|nisn|nis)/i.test(String(error.message || ""))) {
      if (/foto_url/i.test(String(error.message || ""))) delete payload.foto_url;
      if (/nisn/i.test(String(error.message || ""))) {
        delete payload.nisn;
        usedIdentityFallback = true;
      }
      if (/nis\b/i.test(String(error.message || ""))) {
        delete payload.nis;
        usedIdentityFallback = true;
      }
      const retry = editId
        ? await supabaseClient.from("students").update(payload).eq("id", editId).select("id")
        : await supabaseClient.from("students").insert([payload]).select("id");
      savedRows = retry.data;
      error = retry.error;
    }

    if (error) {
      showToast("Gagal menyimpan murid: " + error.message, "error");
      return;
    }
    if (!savedRowId && Array.isArray(savedRows) && savedRows[0]?.id) {
      savedRowId = savedRows[0].id;
    }
    if (savedRowId) {
      if (usedIdentityFallback) {
        setLocalStudentIdentityFallback(savedRowId, { nisn: cleanNisn, nis: cleanNis });
      } else {
        setLocalStudentIdentityFallback(savedRowId, { nisn: "", nis: "" });
      }
    }
    state.modals.studentModal.open = false;
    await fetchAllData(false);
    showToast("Data murid berhasil disimpan.", "success");
  });

  document.getElementById("btn-cancel-delete-student")?.addEventListener("click", () => {
    state.modals.deleteStudentModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-delete-student")?.addEventListener("click", async () => {
    const obj = state.modals.deleteStudentModal.studentObj;
    const supabaseClient = getSupabaseClient();
    if (!obj || !supabaseClient) return;
    const { error } = await supabaseClient.from("students").delete().eq("id", obj.id);
    if (error) {
      showToast("Gagal menghapus murid: " + error.message, "error");
      return;
    }
    state.modals.deleteStudentModal.open = false;
    await fetchAllData(false);
    showToast("Data murid berhasil dihapus.", "success");
  });

  document.getElementById("btn-open-bulk-student")?.addEventListener("click", () => {
    const allowedClasses = getAllowedClasses();
    state.modals.bulkStudentModal = { open: true, kelas: allowedClasses[0] || "", rawText: "" };
    triggerRender();
  });

  document.getElementById("btn-cancel-bulk")?.addEventListener("click", () => {
    state.modals.bulkStudentModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-download-student-template")?.addEventListener("click", () => {
    if (!window.XLSX) return;
    const textCell = (val) => ({ t: "s", v: String(val || ""), z: "@" });
    const aoa = [
      ["Nama Lengkap", "L/P", "NISN", "NIS"],
      ["Ahmad Fauzi", "L", textCell("0148501684"), textCell("2336")],
      ["Siti Aisyah", "P", textCell(""), textCell("")]
    ];
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 28 }, { wch: 8 }, { wch: 16 }, { wch: 12 }];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, "Template_Murid");
    window.XLSX.writeFile(wb, "Template_Import_Murid_SAPA.xlsx");
  });

  document.getElementById("input-bulk-excel-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !window.XLSX) return;
    const buf = await file.arrayBuffer();
    const wb = window.XLSX.read(buf, { type: "array", cellText: true, cellNF: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
    let nameIdx = 0;
    let jkIdx = 1;
    let nisnIdx = 2;
    let nisIdx = 3;
    const lines = [];
    rows.forEach((r, idx) => {
      if (!Array.isArray(r) || r.length === 0) return;
      const cells = r.map((c) => String(c ?? "").trim());
      if (idx === 0 && cells.some((c) => /nama/i.test(c))) {
        const foundName = cells.findIndex((c) => /nama/i.test(c));
        const foundJk = cells.findIndex((c) => /^(l\/p|jk|jenis\s*kelamin)$/i.test(c));
        const foundNisn = cells.findIndex((c) => /\bnisn\b/i.test(c));
        const foundNis = cells.findIndex((c) => /\bnis\b/i.test(c) && !/\bnisn\b/i.test(c));
        if (foundName >= 0) nameIdx = foundName;
        if (foundJk >= 0) jkIdx = foundJk;
        if (foundNisn >= 0) nisnIdx = foundNisn;
        if (foundNis >= 0) nisIdx = foundNis;
        return;
      }
      const nama = cells[nameIdx] || "";
      if (!nama) return;
      const jk = (cells[jkIdx] || "L").toUpperCase().startsWith("P") ? "P" : "L";
      const nisn = cleanIdentityCode(cells[nisnIdx] || "");
      const nis = cleanIdentityCode(cells[nisIdx] || "");
      if (nisn || nis) {
        lines.push(`${nama}; ${jk}; ${nisn}; ${nis}`);
      } else {
        lines.push(`${nama}; ${jk}`);
      }
    });
    const ta = document.getElementById("input-bulk-raw");
    if (ta) ta.value = lines.join("\n");
  });

  document.getElementById("form-bulk-student")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) return;
    const kelas = document.getElementById("input-bulk-kelas")?.value;
    const raw = document.getElementById("input-bulk-raw")?.value || "";
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const inserts = lines
      .map((line) => {
        const parts = line.split(/[;,\t]/);
        const nama = String(parts[0] || "").trim();
        if (!nama) return null;
        const jkRaw = String(parts[1] || "L").trim().toUpperCase();
        const jk = jkRaw.startsWith("P") ? "P" : "L";
        const nisn = cleanIdentityCode(parts[2] || "");
        const nis = cleanIdentityCode(parts[3] || "");
        return {
          nama_lengkap: nama,
          jenis_kelamin: jk,
          kelas,
          nisn,
          nis,
          token: generateRandomToken()
        };
      })
      .filter(Boolean);
    if (inserts.length > 0) {
      let { data: insertedRows, error } = await supabaseClient.from("students").insert(inserts).select("id");
      let usedIdentityFallback = false;
      if (error && /(nisn|nis)/i.test(String(error.message || ""))) {
        usedIdentityFallback = true;
        const fallbackInserts = inserts.map(({ nisn, nis, ...rest }) => rest);
        const retry = await supabaseClient.from("students").insert(fallbackInserts).select("id");
        insertedRows = retry.data;
        error = retry.error;
      }
      if (error) {
        showToast("Gagal import murid: " + error.message, "error");
        return;
      }
      if (usedIdentityFallback && Array.isArray(insertedRows)) {
        insertedRows.forEach((row, idx) => {
          const src = inserts[idx];
          if (row?.id && src && (src.nisn || src.nis)) {
            setLocalStudentIdentityFallback(row.id, { nisn: src.nisn, nis: src.nis });
          }
        });
      }
      state.modals.bulkStudentModal.open = false;
      await fetchAllData(false);
      showToast(`${inserts.length} murid berhasil diimpor.`, "success");
    }
  });

  document.getElementById("btn-open-print-cards")?.addEventListener("click", () => {
    state.previewModal = { ...state.previewModal, open: true, type: "cards", params: { kelas: state.filters.studentClass || "ALL" } };
    triggerRender();
  });

  document.getElementById("btn-open-print-student-list")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "student_list",
      paperSize: "a4",
      orientation: "portrait",
      params: { kelas: state.filters.studentClass || "ALL" }
    };
    triggerRender();
  });

  document.querySelectorAll("[data-toggle-active-student]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-toggle-active-student")));
      if (!stu) return;
      const next = !isStudentActive(stu);
      const supabaseClient = getSupabaseClient();
      if (supabaseClient) {
        try {
          await supabaseClient.from("students").update({ is_active: next }).eq("id", stu.id);
        } catch (_) {}
      }
      setLocalEntityActive("sapa_inactive_students_v1", stu.id, next);
      stu.is_active = next;
      triggerRender();
      showToast(`Akun murid ${stu.nama_lengkap} ${next ? "diaktifkan" : "dinonaktifkan"}.`, "success");
    });
  });

  document.querySelectorAll("[data-reset-token-student]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-reset-token-student")));
      if (stu) {
        state.modals.resetTokenModal = { open: true, scope: "single", studentObj: stu, kelas: stu.kelas };
        triggerRender();
      }
    });
  });

  document.getElementById("btn-reset-token-class")?.addEventListener("click", () => {
    const allowedClasses = getAllowedClasses();
    const curFilter = state.filters.studentClass;
    const targetKelas = curFilter && curFilter !== "ALL" ? curFilter : allowedClasses[0] || "";
    state.modals.resetTokenModal = { open: true, scope: "class", studentObj: null, kelas: targetKelas };
    triggerRender();
  });

  document.getElementById("btn-reset-token-all")?.addEventListener("click", () => {
    state.modals.resetTokenModal = { open: true, scope: "all", studentObj: null, kelas: "ALL" };
    triggerRender();
  });

  document.getElementById("sel-reset-token-class")?.addEventListener("change", (e) => {
    if (state.modals.resetTokenModal) {
      state.modals.resetTokenModal.kelas = e.target.value;
      triggerRender();
    }
  });

  document.getElementById("btn-cancel-reset-token")?.addEventListener("click", () => {
    state.modals.resetTokenModal = { open: false, scope: "single", studentObj: null, kelas: "" };
    triggerRender();
  });

  document.getElementById("btn-confirm-reset-token")?.addEventListener("click", async () => {
    const rm = state.modals.resetTokenModal;
    const supabaseClient = getSupabaseClient();
    if (!rm?.open || !supabaseClient) return;

    const allowedClasses = getAllowedClasses();
    const targetStudents =
      rm.scope === "all"
        ? state.data.students.filter((s) => allowedClasses.includes(s.kelas))
        : rm.scope === "class"
        ? state.data.students.filter((s) => s.kelas === rm.kelas)
        : rm.studentObj
        ? [rm.studentObj]
        : [];

    if (targetStudents.length === 0) return;

    const usedTokens = new Set(
      state.data.students
        .map((s) => String(s.token || s.access_code || "").trim().toUpperCase())
        .filter(Boolean)
    );

    try {
      await Promise.all(
        targetStudents.map((s) => {
          const newTok = generateUniqueStudentToken(usedTokens);
          return supabaseClient.from("students").update({ token: newTok }).eq("id", s.id);
        })
      );
      state.modals.resetTokenModal = { open: false, scope: "single", studentObj: null, kelas: "" };
      await fetchAllData(false);
      showToast(`${targetStudents.length} kode TOKEN berhasil diperbarui.`, "success");
    } catch (err) {
      showToast("Gagal mereset token: " + (err.message || "Kesalahan jaringan"), "error");
    }
  });
}
