import { storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast, getProfileInitials, getTeacherExtraProfile, saveTeacherExtraProfile } from "../utils/formatters.js";
import { isAdminUser, isKepalaSekolah, getTeacherRoleChoices, getMasterSubjectNames } from "../utils/permissions.js";
import { fetchAllData } from "../services/dataService.js";
import { uploadImageToStorage } from "../services/imageService.js";
import { startStaffPresence } from "../services/authService.js";

export function renderTeachersPage() {
  const currentProf = state.session?.profile || {};
  const isCurrentAccount = (p) =>
    (currentProf.id && String(p.id) === String(currentProf.id)) ||
    (currentProf.email && String(p.email || "").toLowerCase() === String(currentProf.email).toLowerCase());

  const fMode = state.filters.teacherFilter || "ALL";
  let teachers = (state.data.profiles || []).filter((p) => !isAdminUser(p) || isCurrentAccount(p));
  if (fMode === "SELF") {
    teachers = teachers.filter((p) => isCurrentAccount(p));
  } else if (fMode === "ACTIVE") {
    teachers = teachers.filter((p) => String(p.status || "Aktif") === "Aktif");
  }
  // Urutkan akun yang sedang login ke paling atas
  teachers = [...teachers].sort((a, b) => (isCurrentAccount(b) ? 1 : 0) - (isCurrentAccount(a) ? 1 : 0));

  return `
    <div class="bg-white rounded-3xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900">Manajemen Akun Guru</h2>
          <p class="text-xs sm:text-sm text-slate-500">Atur penugasan kelas ampuhan, mata pelajaran, dan pantau akun yang sedang aktif login.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div class="inline-flex bg-slate-100 p-1 rounded-xl gap-1">
            <button type="button" data-teacher-filter="ALL" class="px-3 py-1.5 rounded-lg text-xs font-bold ${fMode === "ALL" ? "bg-[#0B192C] text-white" : "text-slate-600"}">Semua</button>
            <button type="button" data-teacher-filter="SELF" class="px-3 py-1.5 rounded-lg text-xs font-bold ${fMode === "SELF" ? "bg-[#2563EB] text-white" : "text-slate-600"}">Akun Anda</button>
            <button type="button" data-teacher-filter="ACTIVE" class="px-3 py-1.5 rounded-lg text-xs font-bold ${fMode === "ACTIVE" ? "bg-emerald-600 text-white" : "text-slate-600"}">Aktif</button>
          </div>
          <button type="button" id="btn-edit-my-profile" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-2">
            <i data-lucide="id-card" class="w-4 h-4"></i>
            <span>Profil Saya</span>
          </button>
          <button type="button" id="btn-open-add-teacher" class="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-xs">
            <i data-lucide="user-plus" class="w-4 h-4"></i>
            <span>Tambah Guru</span>
          </button>
        </div>
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table">
          <thead>
            <tr>
              <th>Nama Guru &amp; NIP</th>
              <th>Email Login</th>
              <th>Jenis / Mapel</th>
              <th>Kelas Ampuhan</th>
              <th class="text-center">Status</th>
              <th class="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${
              teachers.length === 0
                ? `<tr><td colspan="6" class="py-8 text-center text-slate-400">Belum ada data guru.</td></tr>`
                : teachers
                    .map((t) => {
                      const mapelList = Array.isArray(t.mapel_ampuhan) ? t.mapel_ampuhan : [];
                      const isSelf = isCurrentAccount(t);
                      const extra = getTeacherExtraProfile(t);
                      const initials = getProfileInitials(t.nama_lengkap);
                      return `
                        <tr class="${isSelf ? "bg-blue-50/70 ring-1 ring-inset ring-blue-300/60" : ""}">
                          <td>
                            <div class="flex items-center gap-3">
                              ${
                                extra.fotoUrl
                                  ? `<img src="${escapeHtml(extra.fotoUrl)}" alt="${escapeHtml(t.nama_lengkap)}" class="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0" />`
                                  : `<div class="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white font-bold text-xs flex items-center justify-center shrink-0">${escapeHtml(initials)}</div>`
                              }
                              <div class="min-w-0">
                                <div class="flex flex-wrap items-center gap-2">
                                  <span class="font-bold text-slate-900">${escapeHtml(t.nama_lengkap)}</span>
                                  ${
                                    isSelf
                                      ? `<span class="sapa-badge-nowrap gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-extrabold">
                                          <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                                          Sedang Aktif &bull; Akun Anda
                                        </span>`
                                      : ""
                                  }
                                </div>
                                <div class="text-xs text-slate-500">NIP. ${escapeHtml(t.nip || "-")}</div>
                                ${
                                  extra.noHp || extra.pendidikan
                                    ? `<div class="text-[11px] text-slate-400 mt-0.5 truncate">${escapeHtml([extra.pendidikan, extra.noHp].filter(Boolean).join(" • "))}</div>`
                                    : ""
                                }
                              </div>
                            </div>
                          </td>
                          <td class="text-xs font-mono">${escapeHtml(t.email)}</td>
                          <td>
                            ${
                              isKepalaSekolah(t)
                                ? `<span class="sapa-badge-nowrap px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-800 text-[11px] font-bold">Kepala Sekolah</span>`
                                : `<div class="text-xs font-semibold text-slate-800">${escapeHtml(t.jenis_guru || "GURU KELAS")}</div>`
                            }
                            ${
                              !isKepalaSekolah(t) && mapelList.length > 0
                                ? `<div class="text-[11px] text-blue-700 mt-0.5">${escapeHtml(mapelList.join(", "))}</div>`
                                : ""
                            }
                          </td>
                          <td class="text-xs">${escapeHtml(t.kelas_ampuhan || "Semua Kelas")}</td>
                          <td class="text-center">
                            <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg text-xs font-semibold ${
                              String(t.status || "Aktif") === "Aktif" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-700"
                            }">${escapeHtml(t.status || "Aktif")}</span>
                          </td>
                          <td class="text-right space-x-1.5 whitespace-nowrap">
                            <button type="button" data-edit-teacher="${t.id}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">Edit</button>
                            <button type="button" data-delete-teacher="${t.id}" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 text-xs font-semibold">Hapus</button>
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

export function renderTeacherModals() {
  let html = "";
  if (state.modals.teacherModal?.open) {
    const tm = state.modals.teacherModal;
    const roleChoices = getTeacherRoleChoices();
    const allClasses = state.data.classes.map((c) => c.nama_kelas).filter(Boolean);
    const subjectNames = getMasterSubjectNames().filter((s) => s !== "LAINNYA (ISI MANUAL)");
    const isGuruKelas = String(tm.jenisGuru || "").toUpperCase() === "GURU KELAS";
    const isKepsekRole = String(tm.accountRole || "guru") === "kepala_sekolah";
    const isSelfOnly = Boolean(tm.selfEditOnly);
    const previewInitials = getProfileInitials(tm.nama || "GR");

    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
        <form id="form-save-teacher" class="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-auto max-h-[92vh] overflow-y-auto">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-base font-extrabold text-[#0B192C]">${isSelfOnly ? "Pengaturan Profil Saya" : tm.editId ? "Edit Akun Guru" : "Tambah Akun Guru"}</h3>
            <span class="text-[11px] text-slate-400 font-medium">Foto &amp; biodata bersifat opsional</span>
          </div>

          <div class="flex flex-wrap items-center gap-4 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80">
            ${
              tm.fotoUrl
                ? `<img src="${escapeHtml(tm.fotoUrl)}" alt="Foto Profil" class="w-16 h-16 rounded-2xl object-cover border border-slate-200 shadow-xs shrink-0" />`
                : `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white font-extrabold text-lg flex items-center justify-center shadow-xs shrink-0">${escapeHtml(previewInitials)}</div>`
            }
            <div class="flex-1 min-w-[200px] space-y-1.5">
              <div class="text-xs font-bold text-slate-800">Foto Profil Akun (Opsional)</div>
              <p class="text-[11px] text-slate-500">Tampil di panel akun sidebar, tabel guru, dan widget akun online.</p>
              <div class="flex flex-wrap items-center gap-2 pt-0.5">
                <input type="file" id="input-teacher-foto" accept="image/*" class="hidden" />
                <button type="button" id="btn-upload-teacher-foto" class="px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5">
                  <i data-lucide="image-plus" class="w-3.5 h-3.5"></i>
                  <span>${tm.fotoUrl ? "Ganti Foto" : "Unggah Foto"}</span>
                </button>
                ${
                  tm.fotoUrl
                    ? `<button type="button" id="btn-remove-teacher-foto" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold">Hapus Foto</button>`
                    : ""
                }
              </div>
            </div>
          </div>

          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Nama Lengkap &amp; Gelar</label>
              <input type="text" id="input-teacher-nama" required value="${escapeHtml(tm.nama)}" placeholder="Contoh: Budi Santoso, S.Pd"
                class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Email Login</label>
                <input type="email" id="input-teacher-email" required ${isSelfOnly ? "readonly" : ""} value="${escapeHtml(tm.email)}" placeholder="guru@sekolah.sch.id"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm ${isSelfOnly ? "bg-slate-100 text-slate-500 cursor-not-allowed" : ""}" />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">NIP (Opsional)</label>
                <input type="text" id="input-teacher-nip" value="${escapeHtml(tm.nip)}" placeholder="NIP / NUPTK"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Kata Sandi ${tm.editId ? "(Kosongkan jika tetap)" : ""}</label>
                <input type="text" id="input-teacher-password" ${tm.editId ? "" : "required"} value="${escapeHtml(tm.password)}" placeholder="Minimal 6 karakter"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
              </div>
              ${
                isSelfOnly
                  ? `<div>
                      <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Guru / Jabatan</label>
                      <input type="text" readonly value="${escapeHtml(tm.jenisGuru || "GURU KELAS")}" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-slate-100 text-slate-500 cursor-not-allowed" />
                    </div>`
                  : `<div>
                      <label class="block text-xs font-bold text-slate-700 mb-1">Status Akun</label>
                      <select id="input-teacher-status" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                        <option value="Aktif" ${tm.status === "Aktif" ? "selected" : ""}>Aktif</option>
                        <option value="Nonaktif" ${tm.status === "Nonaktif" ? "selected" : ""}>Nonaktif</option>
                      </select>
                    </div>`
              }
            </div>

            ${
              isSelfOnly
                ? ""
                : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label class="block text-xs font-bold text-slate-700 mb-1">Role Akun</label>
                      <select id="input-teacher-role" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                        <option value="guru" ${!isKepsekRole ? "selected" : ""}>Guru</option>
                        <option value="kepala_sekolah" ${isKepsekRole ? "selected" : ""}>Kepala Sekolah</option>
                      </select>
                    </div>
                    ${
                      isKepsekRole
                        ? `<div class="flex items-end pb-1">
                            <span class="text-[11px] text-purple-700 bg-purple-50 border border-purple-200 rounded-xl px-3 py-2 font-semibold w-full">
                              Akses khusus supervisi &amp; verifikasi Administrasi Guru (Kelas &amp; Mapel opsional).
                            </span>
                          </div>`
                        : `<div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Guru</label>
                            <select id="input-teacher-jenis" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                              ${roleChoices.map((r) => `<option value="${escapeHtml(r)}" ${tm.jenisGuru === r ? "selected" : ""}>${escapeHtml(r)}</option>`).join("")}
                            </select>
                          </div>`
                    }
                  </div>`
            }

            ${
              !isSelfOnly && !isKepsekRole && tm.jenisGuru === "GURU MAPEL LAINNYA"
                ? `<div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Nama Jenis Guru Kustom</label>
                    <input type="text" id="input-teacher-custom-jenis" required value="${escapeHtml(tm.customJenisGuru)}" placeholder="Contoh: GURU SENI BUDAYA"
                      class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm uppercase" />
                  </div>`
                : ""
            }

            ${
              !isSelfOnly && !isKepsekRole && isGuruKelas
                ? `<div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Mata Pelajaran yang Diampu (Guru Kelas dapat pilih beberapa)</label>
                    <div class="max-h-36 overflow-y-auto p-2.5 rounded-xl border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      ${subjectNames
                        .map((m) => {
                          const checked = (tm.mapelAmpuhan || []).includes(m);
                          return `
                            <label class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                              <input type="checkbox" class="chk-teacher-mapel rounded" value="${escapeHtml(m)}" ${checked ? "checked" : ""} />
                              <span class="truncate">${escapeHtml(m)}</span>
                            </label>
                          `;
                        })
                        .join("")}
                    </div>
                  </div>`
                : ""
            }

            ${
              isSelfOnly || isKepsekRole
                ? ""
                : `<div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Ampuhan (Kosongkan untuk akses Semua Kelas)</label>
                    <div class="max-h-32 overflow-y-auto p-2.5 rounded-xl border border-slate-200 bg-slate-50 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      ${allClasses
                        .map((c) => {
                          const checked = (tm.kelasAmpuhan || []).includes(c);
                          return `
                            <label class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                              <input type="checkbox" class="chk-teacher-kelas rounded" value="${escapeHtml(c)}" ${checked ? "checked" : ""} />
                              <span class="truncate">${escapeHtml(c)}</span>
                            </label>
                          `;
                        })
                        .join("")}
                    </div>
                  </div>`
            }

            <div class="pt-2 border-t border-slate-200 space-y-3">
              <div class="text-xs font-extrabold text-[#0B192C] uppercase tracking-wider">Biodata Diri Guru (Opsional)</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Tempat &amp; Tanggal Lahir</label>
                  <input type="text" id="input-teacher-ttl" value="${escapeHtml(tm.ttl || "")}" placeholder="Contoh: Banda Aceh, 12 Mei 1988"
                    class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Kelamin</label>
                  <select id="input-teacher-jk" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                    <option value="" ${!tm.jenisKelamin ? "selected" : ""}>- Pilih (Opsional) -</option>
                    <option value="Laki-laki" ${tm.jenisKelamin === "Laki-laki" ? "selected" : ""}>Laki-laki</option>
                    <option value="Perempuan" ${tm.jenisKelamin === "Perempuan" ? "selected" : ""}>Perempuan</option>
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Pendidikan Terakhir</label>
                  <input type="text" id="input-teacher-pendidikan" value="${escapeHtml(tm.pendidikan || "")}" placeholder="Contoh: S1 PGSD / S2 Pendidikan"
                    class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">No. HP / WhatsApp</label>
                  <input type="text" id="input-teacher-nohp" value="${escapeHtml(tm.noHp || "")}" placeholder="Contoh: 0812xxxxxxxx"
                    class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Alamat</label>
                <input type="text" id="input-teacher-alamat" value="${escapeHtml(tm.alamat || "")}" placeholder="Alamat tempat tinggal (opsional)"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Deskripsi / Catatan Singkat</label>
                <textarea id="input-teacher-bio" rows="2" placeholder="Catatan singkat atau kompetensi guru (opsional)"
                  class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm resize-none">${escapeHtml(tm.bio || "")}</textarea>
              </div>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-teacher" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">Simpan Akun</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.modals.deleteTeacherModal?.open && state.modals.deleteTeacherModal.teacherObj) {
    const obj = state.modals.deleteTeacherModal.teacherObj;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-rose-700">Hapus Akun Guru?</h3>
          <p class="text-xs sm:text-sm text-slate-600">Anda yakin ingin menghapus akun <strong>${escapeHtml(obj.nama_lengkap)}</strong>?</p>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-delete-teacher" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-delete-teacher" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">Ya, Hapus</button>
          </div>
        </div>
      </div>
    `;
  }
  return html;
}

export function openTeacherProfileModal(t, selfEditOnly = false) {
  if (!t) return;
  const roleChoices = getTeacherRoleChoices();
  const isPreset = roleChoices.includes(t.jenis_guru);
  const mapelList = Array.isArray(t.mapel_ampuhan)
    ? t.mapel_ampuhan
    : typeof t.mapel_ampuhan === "string" && t.mapel_ampuhan.trim()
    ? t.mapel_ampuhan.split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  const extra = getTeacherExtraProfile(t);
  state.modals.teacherModal = {
    open: true,
    editId: t.id,
    nama: t.nama_lengkap || "",
    email: t.email || "",
    nip: t.nip || "",
    password: "",
    status: t.status || "Aktif",
    accountRole: isKepalaSekolah(t) ? "kepala_sekolah" : "guru",
    jenisGuru: isPreset ? t.jenis_guru : "GURU MAPEL LAINNYA",
    customJenisGuru: isPreset ? "" : t.jenis_guru || "",
    kelasAmpuhan: t.kelas_ampuhan ? String(t.kelas_ampuhan).split(",").map((s) => s.trim()).filter(Boolean) : [],
    mapelAmpuhan: mapelList,
    fotoUrl: extra.fotoUrl,
    ttl: extra.ttl,
    jenisKelamin: extra.jenisKelamin,
    pendidikan: extra.pendidikan,
    noHp: extra.noHp,
    alamat: extra.alamat,
    bio: extra.bio,
    selfEditOnly: Boolean(selfEditOnly)
  };
  triggerRender();
}

function syncTeacherModalDraftFromDom() {
  const tm = state.modals.teacherModal;
  if (!tm || !tm.open) return;
  const val = (id) => document.getElementById(id)?.value;
  if (val("input-teacher-nama") !== undefined) tm.nama = val("input-teacher-nama");
  if (val("input-teacher-email") !== undefined) tm.email = val("input-teacher-email");
  if (val("input-teacher-nip") !== undefined) tm.nip = val("input-teacher-nip");
  if (val("input-teacher-password") !== undefined) tm.password = val("input-teacher-password");
  if (val("input-teacher-status") !== undefined) tm.status = val("input-teacher-status");
  if (val("input-teacher-role") !== undefined) tm.accountRole = val("input-teacher-role");
  if (val("input-teacher-jenis") !== undefined) tm.jenisGuru = val("input-teacher-jenis");
  if (val("input-teacher-custom-jenis") !== undefined) tm.customJenisGuru = val("input-teacher-custom-jenis");
  if (val("input-teacher-ttl") !== undefined) tm.ttl = val("input-teacher-ttl");
  if (val("input-teacher-jk") !== undefined) tm.jenisKelamin = val("input-teacher-jk");
  if (val("input-teacher-pendidikan") !== undefined) tm.pendidikan = val("input-teacher-pendidikan");
  if (val("input-teacher-nohp") !== undefined) tm.noHp = val("input-teacher-nohp");
  if (val("input-teacher-alamat") !== undefined) tm.alamat = val("input-teacher-alamat");
  if (val("input-teacher-bio") !== undefined) tm.bio = val("input-teacher-bio");
  const checkedClasses = Array.from(document.querySelectorAll(".chk-teacher-kelas:checked")).map((c) => c.value);
  if (document.querySelectorAll(".chk-teacher-kelas").length > 0) tm.kelasAmpuhan = checkedClasses;
  const checkedMapel = Array.from(document.querySelectorAll(".chk-teacher-mapel:checked")).map((c) => c.value);
  if (document.querySelectorAll(".chk-teacher-mapel").length > 0) tm.mapelAmpuhan = checkedMapel;
}

export function bindTeachersEvents() {
  document.querySelectorAll("[data-teacher-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.teacherFilter = btn.getAttribute("data-teacher-filter");
      triggerRender();
    });
  });

  document.getElementById("btn-edit-my-profile")?.addEventListener("click", () => {
    const prof = state.session?.profile;
    if (prof) openTeacherProfileModal(prof, !isAdminUser(prof));
  });

  document.getElementById("btn-open-add-teacher")?.addEventListener("click", () => {
    state.modals.teacherModal = {
      open: true,
      editId: null,
      nama: "",
      email: "",
      nip: "",
      password: "",
      status: "Aktif",
      accountRole: "guru",
      jenisGuru: "GURU KELAS",
      customJenisGuru: "",
      kelasAmpuhan: [],
      mapelAmpuhan: [],
      fotoUrl: "",
      ttl: "",
      jenisKelamin: "",
      pendidikan: "",
      noHp: "",
      alamat: "",
      bio: "",
      selfEditOnly: false
    };
    triggerRender();
  });

  document.querySelectorAll("[data-edit-teacher]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = state.data.profiles.find((p) => String(p.id) === String(btn.getAttribute("data-edit-teacher")));
      if (t) openTeacherProfileModal(t, false);
    });
  });

  document.querySelectorAll("[data-delete-teacher]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = state.data.profiles.find((p) => String(p.id) === String(btn.getAttribute("data-delete-teacher")));
      if (t) {
        state.modals.deleteTeacherModal = { open: true, teacherObj: t };
        triggerRender();
      }
    });
  });

  document.getElementById("btn-upload-teacher-foto")?.addEventListener("click", () => {
    document.getElementById("input-teacher-foto")?.click();
  });

  document.getElementById("input-teacher-foto")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    syncTeacherModalDraftFromDom();
    const btn = document.getElementById("btn-upload-teacher-foto");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Mengunggah...";
    }
    try {
      const url = await uploadImageToStorage(file, "profiles", 600);
      if (url) {
        state.modals.teacherModal.fotoUrl = url;
        showToast("Foto profil siap disimpan.", "success");
        triggerRender();
      }
    } catch (err) {
      showToast("Gagal mengunggah foto: " + (err?.message || "Coba lagi."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("btn-remove-teacher-foto")?.addEventListener("click", () => {
    syncTeacherModalDraftFromDom();
    state.modals.teacherModal.fotoUrl = "";
    triggerRender();
  });

  document.getElementById("input-teacher-role")?.addEventListener("change", (e) => {
    syncTeacherModalDraftFromDom();
    state.modals.teacherModal.accountRole = e.target.value === "kepala_sekolah" ? "kepala_sekolah" : "guru";
    triggerRender();
  });

  document.getElementById("input-teacher-jenis")?.addEventListener("change", (e) => {
    syncTeacherModalDraftFromDom();
    state.modals.teacherModal.jenisGuru = e.target.value;
    triggerRender();
  });

  document.getElementById("btn-cancel-teacher")?.addEventListener("click", () => {
    state.modals.teacherModal.open = false;
    triggerRender();
  });

  document.getElementById("form-save-teacher")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) return;

    const tm = state.modals.teacherModal;
    const isSelfOnly = Boolean(tm.selfEditOnly);
    const extraData = {
      fotoUrl: String(tm.fotoUrl || "").trim(),
      ttl: document.getElementById("input-teacher-ttl")?.value.trim() || "",
      jenisKelamin: document.getElementById("input-teacher-jk")?.value || "",
      pendidikan: document.getElementById("input-teacher-pendidikan")?.value.trim() || "",
      noHp: document.getElementById("input-teacher-nohp")?.value.trim() || "",
      alamat: document.getElementById("input-teacher-alamat")?.value.trim() || "",
      bio: document.getElementById("input-teacher-bio")?.value.trim() || ""
    };

    let payload;
    if (isSelfOnly) {
      payload = {
        nama_lengkap: document.getElementById("input-teacher-nama")?.value.trim(),
        nip: document.getElementById("input-teacher-nip")?.value.trim() || null
      };
    } else {
      const accountRole = document.getElementById("input-teacher-role")?.value === "kepala_sekolah" ? "kepala_sekolah" : "guru";
      const isKepsek = accountRole === "kepala_sekolah";
      const jenisSel = document.getElementById("input-teacher-jenis")?.value || "GURU KELAS";
      const finalJenis = isKepsek
        ? "KEPALA SEKOLAH"
        : jenisSel === "GURU MAPEL LAINNYA"
          ? String(document.getElementById("input-teacher-custom-jenis")?.value || "GURU MAPEL").trim().toUpperCase()
          : jenisSel;

      const selectedClasses = isKepsek ? [] : Array.from(document.querySelectorAll(".chk-teacher-kelas:checked")).map((c) => c.value);
      const selectedMapel = isKepsek ? [] : Array.from(document.querySelectorAll(".chk-teacher-mapel:checked")).map((c) => c.value);

      payload = {
        nama_lengkap: document.getElementById("input-teacher-nama")?.value.trim(),
        email: document.getElementById("input-teacher-email")?.value.trim().toLowerCase(),
        nip: document.getElementById("input-teacher-nip")?.value.trim() || null,
        status: document.getElementById("input-teacher-status")?.value || "Aktif",
        role: accountRole,
        jenis_guru: finalJenis,
        kelas_ampuhan: selectedClasses.length > 0 ? selectedClasses.join(", ") : "Semua Kelas",
        mapel_ampuhan: selectedMapel
      };
    }

    const pw = document.getElementById("input-teacher-password")?.value.trim();
    if (pw) payload.password_plain = pw;

    // Sertakan kolom foto & biodata opsional (jika belum ada di skema DB, fallback di bawah akan otomatis menanganinya)
    const optionalCols = {
      foto_url: extraData.fotoUrl || null,
      tempat_tanggal_lahir: extraData.ttl || null,
      jenis_kelamin: extraData.jenisKelamin || null,
      pendidikan: extraData.pendidikan || null,
      no_hp: extraData.noHp || null,
      alamat: extraData.alamat || null,
      deskripsi: extraData.bio || null
    };
    Object.assign(payload, optionalCols);

    const editId = tm.editId;
    let res = editId
      ? await supabaseClient.from("profiles").update(payload).eq("id", editId).select().maybeSingle()
      : await supabaseClient.from("profiles").insert([payload]).select().maybeSingle();
    let error = res.error;

    // Jika ada kolom opsional yang belum tersedia di tabel profiles Supabase, hapus dan coba ulang
    const optionalColKeys = [
      "mapel_ampuhan",
      "foto_url",
      "tempat_tanggal_lahir",
      "jenis_kelamin",
      "pendidikan",
      "no_hp",
      "alamat",
      "deskripsi"
    ];
    let attempts = 0;
    while (error && attempts < 10) {
      attempts += 1;
      const msg = String(error.message || "");
      let removedAny = false;
      const missingMatch = msg.match(/'([^']+)' column/i) || msg.match(/column "([^"]+)"/i);
      if (missingMatch && missingMatch[1] && optionalColKeys.includes(missingMatch[1]) && missingMatch[1] in payload) {
        delete payload[missingMatch[1]];
        removedAny = true;
      }
      for (const col of optionalColKeys) {
        if (col in payload && new RegExp(`\\b${col}\\b`, "i").test(msg)) {
          delete payload[col];
          removedAny = true;
        }
      }
      if (!removedAny && (/schema cache/i.test(msg) || /column/i.test(msg))) {
        for (const col of optionalColKeys.slice(1)) {
          if (col in payload) {
            delete payload[col];
            removedAny = true;
          }
        }
      }
      if (!removedAny) break;
      res = editId
        ? await supabaseClient.from("profiles").update(payload).eq("id", editId).select().maybeSingle()
        : await supabaseClient.from("profiles").insert([payload]).select().maybeSingle();
      error = res.error;
    }

    if (error) {
      showToast("Gagal menyimpan akun guru: " + error.message, "error");
      return;
    }

    const savedId = res.data?.id || editId;
    const savedEmail = (res.data?.email || tm.email || payload.email || "").toLowerCase();
    saveTeacherExtraProfile([savedId, savedEmail], extraData);

    const currentProf = state.session?.profile;
    if (
      currentProf &&
      ((savedId && String(currentProf.id) === String(savedId)) ||
        (savedEmail && String(currentProf.email || "").toLowerCase() === savedEmail))
    ) {
      state.session.profile = {
        ...currentProf,
        ...(res.data || {}),
        nama_lengkap: payload.nama_lengkap || currentProf.nama_lengkap,
        nip: payload.nip ?? currentProf.nip,
        foto_url: extraData.fotoUrl || "",
        ttl: extraData.ttl,
        jenis_kelamin: extraData.jenisKelamin,
        pendidikan: extraData.pendidikan,
        no_hp: extraData.noHp,
        alamat: extraData.alamat,
        bio: extraData.bio
      };
      try {
        localStorage.setItem(storageKey("staff_session_v1"), JSON.stringify(state.session.profile));
      } catch {}
      startStaffPresence(state.session.profile);
    }

    state.modals.teacherModal.open = false;
    await fetchAllData(false);
    showToast(isSelfOnly ? "Profil & biodata Anda berhasil diperbarui." : "Akun guru berhasil disimpan.", "success");
  });

  document.getElementById("btn-cancel-delete-teacher")?.addEventListener("click", () => {
    state.modals.deleteTeacherModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-delete-teacher")?.addEventListener("click", async () => {
    const obj = state.modals.deleteTeacherModal.teacherObj;
    const supabaseClient = getSupabaseClient();
    if (!obj || !supabaseClient) return;
    const { error } = await supabaseClient.from("profiles").delete().eq("id", obj.id);
    if (error) {
      showToast("Gagal menghapus akun guru: " + error.message, "error");
      return;
    }
    state.modals.deleteTeacherModal.open = false;
    await fetchAllData(false);
    showToast("Akun guru berhasil dihapus.", "success");
  });
}
