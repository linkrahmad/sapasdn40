import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast } from "../utils/formatters.js";
import { isAdminUser } from "../utils/permissions.js";
import {
  BACKUP_MODULES,
  MAX_RESTORE_FILE_BYTES,
  getLiveBackupModuleCounts,
  buildBackupPayload,
  downloadJsonFile,
  loadBackupHistoryLogs,
  recordBackupRestoreLog,
  validateAndParseBackupFile,
  executeRestore
} from "../services/backupService.js";
import { navigateTo } from "../router/navigation.js";

function formatDateTimeId(isoStr) {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function renderBackupRestorePage(routeId = "backup_data") {
  const prof = state.session?.profile;
  if (!isAdminUser(prof)) {
    return `
      <div class="bg-white rounded-2xl border border-rose-200 p-6 sm:p-8 shadow-xs text-center space-y-3">
        <div class="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <i data-lucide="shield-alert" class="w-6 h-6"></i>
        </div>
        <h2 class="text-lg font-extrabold text-slate-900">Akses Khusus Administrator Sekolah</h2>
        <p class="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
          Fitur Backup dan Restore data sistem hanya dapat diakses oleh Administrator Sekolah demi menjaga keamanan data akademik.
        </p>
      </div>
    `;
  }

  const br = state.backupRestore;
  const activeTab = routeId === "restore_data" ? "restore_data" : "backup_data";
  const liveCounts = getLiveBackupModuleCounts();
  const totalLiveRecords = Object.values(liveCounts).reduce((s, n) => s + Number(n || 0), 0);
  const logs = loadBackupHistoryLogs();
  const lastBackupLog = logs.find((l) => l.action_type === "BACKUP") || null;

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900 flex items-center gap-2">
            <span>Backup &amp; Restore Data SAPA</span>
            <span class="sapa-badge-nowrap px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-bold">
              Khusus Admin
            </span>
          </h2>
          <p class="text-xs sm:text-sm text-slate-500">
            Cadangkan seluruh data sekolah secara aman dengan verifikasi checksum, atau pulihkan data dengan Safety Snapshot otomatis.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 font-semibold">
            Backup Terakhir: <span class="text-slate-900 font-bold">${escapeHtml(lastBackupLog ? formatDateTimeId(lastBackupLog.created_at) : "Belum pernah")}</span>
          </div>
          <div class="flex gap-1.5 bg-slate-100 p-1 rounded-2xl">
            <button type="button" data-br-tab="backup_data" class="px-3.5 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
              activeTab === "backup_data" ? "bg-[#0B192C] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
            }">
              <i data-lucide="download" class="w-3.5 h-3.5"></i>
              <span>Backup Data</span>
            </button>
            <button type="button" data-br-tab="restore_data" class="px-3.5 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
              activeTab === "restore_data" ? "bg-[#0B192C] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
            }">
              <i data-lucide="upload" class="w-3.5 h-3.5"></i>
              <span>Restore Data</span>
            </button>
          </div>
        </div>
      </div>

      ${activeTab === "backup_data" ? renderBackupTabHtml(br, liveCounts, totalLiveRecords, logs) : renderRestoreTabHtml(br, liveCounts)}
    </div>
  `;
}

function renderBackupTabHtml(br, liveCounts, totalLiveRecords, logs) {
  const selectedKeys = Array.isArray(br.selectedBackupModules) ? br.selectedBackupModules : [];

  return `
    <div class="space-y-6 sapa-tab-panel-enter">
      <!-- RINGKASAN DATA SIAP CADANG -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sapa-bento-stagger">
        ${BACKUP_MODULES.map((mod) => {
          const count = Number(liveCounts[mod.key] || 0);
          return `
            <div class="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200/80 flex items-start gap-3">
              <div class="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200/80 text-[#2563EB] flex items-center justify-center shrink-0">
                <i data-lucide="${mod.icon}" class="w-4 h-4"></i>
              </div>
              <div class="min-w-0 flex-1">
                <div class="text-xs font-bold text-slate-900 truncate" title="${escapeHtml(mod.label)}">${escapeHtml(mod.label)}</div>
                <div class="text-lg font-extrabold text-[#1D4ED8] sapa-tabular leading-tight mt-0.5">${count} <span class="text-[11px] font-semibold text-slate-500">rekaman</span></div>
              </div>
            </div>
          `;
        }).join("")}
      </div>

      <!-- 2 OPSI CAKUPAN BACKUP -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <!-- OPSI 1: FULL BACKUP -->
        <section class="lg:col-span-5 rounded-2xl border border-blue-200/90 bg-blue-50/60 p-5 space-y-4 flex flex-col justify-between">
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-bold">Direkomendasikan</span>
              <span class="text-xs font-bold text-blue-900 sapa-tabular">${totalLiveRecords} Total Rekaman</span>
            </div>
            <h3 class="text-base font-extrabold text-[#0B192C]">1. Backup Lengkap Seluruh Sistem</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Mencadangkan seluruh 8 modul SAPA (Identitas Sekolah, KKTP, Kelas, Mapel, Guru, Murid &amp; Token, Absensi, Bank Soal beserta gambar, serta Hasil Ujian &amp; Rekap Nilai) ke dalam satu file terverifikasi <strong>SHA-256 Checksum</strong>.
            </p>
            <div class="p-3 rounded-xl bg-white/80 border border-blue-200/70 text-[11px] text-slate-600 space-y-1">
              <div><strong>Format:</strong> <span class="font-mono">SAPA_BACKUP_V1 (.json)</span></div>
              <div><strong>Nama File Otomatis:</strong> <span class="font-mono">SAPA_FullBackup_SDN40BNA_YYYY-MM-DD_HH-mm.json</span></div>
            </div>
          </div>

          <button type="button" id="btn-run-full-backup" ${br.isBusy ? "disabled" : ""}
            class="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition">
            <i data-lucide="download-cloud" class="w-4 h-4"></i>
            <span>${br.isBusy ? "Menyiapkan File Backup..." : "Unduh Full Backup (.json)"}</span>
          </button>
        </section>

        <!-- OPSI 2: SELECTIVE BACKUP -->
        <section class="lg:col-span-7 rounded-2xl border border-slate-200/90 bg-slate-50/60 p-5 space-y-4 flex flex-col justify-between">
          <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-base font-extrabold text-[#0B192C]">2. Backup Selektif (Pilih Modul)</h3>
              <div class="flex items-center gap-1.5">
                <button type="button" id="btn-backup-select-all" class="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700">Pilih Semua</button>
                <button type="button" id="btn-backup-select-none" class="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700">Kosongkan</button>
              </div>
            </div>
            <p class="text-xs text-slate-500">Centang kategori modul tertentu saja yang ingin Anda cadangkan ke file terpisah.</p>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              ${BACKUP_MODULES.map((mod) => {
                const checked = selectedKeys.includes(mod.key);
                const cnt = Number(liveCounts[mod.key] || 0);
                return `
                  <label class="p-2.5 rounded-xl border cursor-pointer flex items-start gap-2.5 transition ${
                    checked ? "bg-blue-50/70 border-blue-300" : "bg-white border-slate-200 hover:border-slate-300"
                  }">
                    <input type="checkbox" class="chk-backup-module mt-0.5 rounded" value="${mod.key}" ${checked ? "checked" : ""} />
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-bold text-slate-900 leading-tight">${escapeHtml(mod.label)}</div>
                      <div class="text-[10px] text-slate-500 mt-0.5">${cnt} rekaman</div>
                    </div>
                  </label>
                `;
              }).join("")}
            </div>
          </div>

          <button type="button" id="btn-run-selective-backup" ${br.isBusy || selectedKeys.length === 0 ? "disabled" : ""}
            class="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-[#0B192C] hover:bg-blue-950 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition">
            <i data-lucide="package-check" class="w-4 h-4"></i>
            <span>Unduh Backup Selektif (${selectedKeys.length} Modul)</span>
          </button>
        </section>
      </div>

      <!-- RIWAYAT BACKUP & RESTORE -->
      <section class="space-y-3 pt-2 border-t border-slate-200/80">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-extrabold text-[#0B192C]">Riwayat Aktivitas Backup &amp; Restore</h3>
          <span class="text-[11px] text-slate-500">${logs.length} log tercatat</span>
        </div>
        <div class="sapa-table-wrap">
          <table class="sapa-table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Aksi</th>
                <th>Mode</th>
                <th>Nama File</th>
                <th>Oleh</th>
                <th class="text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              ${
                logs.length === 0
                  ? `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">Belum ada riwayat backup atau restore tercatat.</td></tr>`
                  : logs
                      .slice(0, 8)
                      .map((l) => `
                        <tr>
                          <td class="text-xs sapa-tabular">${escapeHtml(formatDateTimeId(l.created_at))}</td>
                          <td>
                            <span class="sapa-badge-nowrap px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                              l.action_type === "RESTORE" ? "bg-amber-100 text-amber-800" : "bg-blue-50 text-blue-700"
                            }">${escapeHtml(l.action_type)}</span>
                          </td>
                          <td class="text-xs font-semibold uppercase">${escapeHtml(l.mode || "-")}</td>
                          <td class="text-xs font-mono text-slate-600 max-w-[260px] truncate" title="${escapeHtml(l.file_name)}">${escapeHtml(l.file_name || "-")}</td>
                          <td class="text-xs">${escapeHtml(l.performed_by || "-")}</td>
                          <td class="text-center">
                            <span class="sapa-badge-nowrap px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-bold">${escapeHtml(l.status || "Berhasil")}</span>
                          </td>
                        </tr>
                      `)
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function renderRestoreTabHtml(br, liveCounts) {
  const parsed = br.restorePreview;
  const selectedRestoreKeys = Array.isArray(br.selectedRestoreModules) ? br.selectedRestoreModules : [];
  const mode = br.restoreMode === "replace" ? "replace" : "merge";

  return `
    <div class="space-y-5 sapa-tab-panel-enter">
      <!-- LANGKAH 1: UNGGAH & VALIDASI -->
      <section class="rounded-2xl border border-dashed border-blue-300 bg-blue-50/50 p-5 sm:p-6 text-center space-y-3">
        <div class="w-12 h-12 rounded-2xl bg-[#2563EB] text-white flex items-center justify-center mx-auto shadow-xs">
          <i data-lucide="file-up" class="w-6 h-6"></i>
        </div>
        <div class="space-y-1">
          <h3 class="text-base font-extrabold text-[#0B192C]">1. Unggah &amp; Validasi File Backup SAPA (.json)</h3>
          <p class="text-xs text-slate-600 max-w-xl mx-auto">
            Pilih file backup resmi SAPA (<span class="font-mono">SAPA_BACKUP_V1</span>). Sistem akan memvalidasi struktur schema dan checksum keamanan secara otomatis sebelum menampilkan pratinjau.
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2 pt-1">
          <input type="file" id="input-restore-file" accept=".json,application/json" class="hidden" />
          <button type="button" id="btn-pick-restore-file" ${br.isBusy ? "disabled" : ""}
            class="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-xs">
            <i data-lucide="folder-open" class="w-4 h-4"></i>
            <span>Pilih File Backup (.json)</span>
          </button>
          ${
            parsed
              ? `<button type="button" id="btn-clear-restore-file" class="min-h-[42px] px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold">Reset File</button>`
              : ""
          }
        </div>
        ${
          br.restoreError
            ? `<div class="max-w-xl mx-auto p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center justify-center gap-2">
                <i data-lucide="x-circle" class="w-4 h-4 shrink-0"></i>
                <span>${escapeHtml(br.restoreError)}</span>
              </div>`
            : ""
        }
      </section>

      ${
        br.isBusy
          ? `<section class="rounded-2xl border border-blue-200 bg-blue-50/70 p-5 space-y-3">
              <div class="flex items-center justify-between text-xs font-bold text-[#0B192C]">
                <span>${escapeHtml(br.progressLabel || "Memproses pemulihan data...")}</span>
                <span class="sapa-tabular text-[#2563EB]">${Number(br.progressPct || 0)}%</span>
              </div>
              <div class="h-3 w-full rounded-full bg-slate-200 overflow-hidden">
                <div class="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-emerald-500 sapa-chart-bar" style="width: ${Number(br.progressPct || 0)}%"></div>
              </div>
              <p class="text-[11px] text-slate-500">Harap tunggu hingga sinkronisasi ke server SAPA selesai. Jangan menutup tab browser.</p>
            </section>`
          : ""
      }

      ${
        br.lastRestoreReport
          ? `<section class="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-5 space-y-2">
              <div class="flex items-center gap-2 text-emerald-800 font-extrabold text-sm">
                <i data-lucide="check-circle-2" class="w-5 h-5"></i>
                <span>Pemulihan Data Berhasil Disinkronkan!</span>
              </div>
              <p class="text-xs text-emerald-900">
                Cadangan darurat (Safety Snapshot) otomatis telah diunduh dengan nama:
                <strong class="font-mono">${escapeHtml(br.lastRestoreReport.safetyFileName)}</strong>.
              </p>
              ${
                br.lastRestoreReport.warnings?.length > 0
                  ? `<div class="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 mt-2">
                      <strong>Catatan Skema:</strong> ${escapeHtml(br.lastRestoreReport.warnings.join(" "))}
                    </div>`
                  : ""
              }
            </section>`
          : ""
      }

      ${
        parsed
          ? `
        <!-- LANGKAH 2: PRATINJAU ISI FILE BACKUP -->
        <section class="rounded-2xl border border-slate-200/90 bg-slate-50/60 p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
            <div>
              <h3 class="text-base font-extrabold text-[#0B192C]">2. Pratinjau Isi File Backup</h3>
              <p class="text-xs text-slate-500 font-mono">${escapeHtml(parsed.fileName || "backup.json")}</p>
            </div>
            <span class="sapa-badge-nowrap px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="shield-check" class="w-4 h-4"></i>
              <span>Checksum Valid &amp; Terverifikasi</span>
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div class="p-3 rounded-xl bg-white border border-slate-200">
              <div class="text-slate-400 font-semibold">Asal Sekolah</div>
              <div class="font-bold text-slate-900 mt-0.5 truncate">${escapeHtml(parsed.schoolName || "-")}</div>
            </div>
            <div class="p-3 rounded-xl bg-white border border-slate-200">
              <div class="text-slate-400 font-semibold">Tanggal Backup</div>
              <div class="font-bold text-slate-900 mt-0.5">${escapeHtml(formatDateTimeId(parsed.createdAt))}</div>
            </div>
            <div class="p-3 rounded-xl bg-white border border-slate-200">
              <div class="text-slate-400 font-semibold">Dibuat Oleh</div>
              <div class="font-bold text-slate-900 mt-0.5 truncate">${escapeHtml(parsed.createdBy || "-")}</div>
            </div>
            <div class="p-3 rounded-xl bg-white border border-slate-200">
              <div class="text-slate-400 font-semibold">Jenis &amp; Versi</div>
              <div class="font-bold text-slate-900 mt-0.5 uppercase">${escapeHtml(parsed.backupType || "full")} &bull; v${escapeHtml(parsed.appVersion || "1")}</div>
            </div>
          </div>

          <div>
            <div class="text-xs font-bold text-slate-700 mb-2">Pilih Modul yang Akan Dipulihkan dari File Backup:</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              ${BACKUP_MODULES.filter((m) => (parsed.availableModules || []).includes(m.key))
                .map((mod) => {
                  const checked = selectedRestoreKeys.includes(mod.key);
                  const fileCnt = Number(parsed.counts?.[mod.key] || 0);
                  const curCnt = Number(liveCounts[mod.key] || 0);
                  return `
                    <label class="p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 transition ${
                      checked ? "bg-blue-50/70 border-blue-300" : "bg-white border-slate-200"
                    }">
                      <input type="checkbox" class="chk-restore-module mt-0.5 rounded" value="${mod.key}" ${checked ? "checked" : ""} />
                      <div class="min-w-0 flex-1">
                        <div class="text-xs font-bold text-slate-900 leading-tight">${escapeHtml(mod.label)}</div>
                        <div class="text-[11px] text-blue-700 font-bold mt-1">Di File: ${fileCnt}</div>
                        <div class="text-[10px] text-slate-400">Saat Ini: ${curCnt}</div>
                      </div>
                    </label>
                  `;
                })
                .join("")}
            </div>
          </div>
        </section>

        <!-- LANGKAH 3: MODE PEMULIHAN & SAFETY SNAPSHOT -->
        <section class="rounded-2xl border border-slate-200/90 bg-slate-50/60 p-5 space-y-4">
          <h3 class="text-base font-extrabold text-[#0B192C]">3. Mode Pemulihan &amp; Perlindungan Ganda</h3>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label class="p-4 rounded-2xl border cursor-pointer flex items-start gap-3 transition ${
              mode === "merge" ? "bg-blue-50/80 border-[#2563EB] ring-1 ring-blue-500/20" : "bg-white border-slate-200"
            }">
              <input type="radio" name="restore-mode" value="merge" ${mode === "merge" ? "checked" : ""} class="mt-1" />
              <div class="space-y-1">
                <div class="flex items-center gap-2">
                  <span class="text-xs sm:text-sm font-extrabold text-slate-900">Gabung &amp; Perbarui (Merge / Upsert)</span>
                  <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">Direkomendasikan</span>
                </div>
                <p class="text-xs text-slate-600 leading-relaxed">
                  Menambahkan data yang belum ada dan memperbarui data yang cocok berdasarkan ID tanpa menghapus data terbaru yang belum ada di file backup.
                </p>
              </div>
            </label>

            <label class="p-4 rounded-2xl border cursor-pointer flex items-start gap-3 transition ${
              mode === "replace" ? "bg-rose-50/80 border-rose-400 ring-1 ring-rose-500/20" : "bg-white border-slate-200"
            }">
              <input type="radio" name="restore-mode" value="replace" ${mode === "replace" ? "checked" : ""} class="mt-1" />
              <div class="space-y-1">
                <div class="flex items-center gap-2">
                  <span class="text-xs sm:text-sm font-extrabold text-rose-800">Timpa Penuh (Full Replace)</span>
                  <span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold">Hati-hati</span>
                </div>
                <p class="text-xs text-slate-600 leading-relaxed">
                  Menghapus data aktif pada modul yang dipilih dan menggantinya persis seperti isi file backup (akun Admin yang sedang login tetap dijaga).
                </p>
              </div>
            </label>
          </div>

          <div class="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <i data-lucide="shield" class="w-4 h-4 text-amber-600 shrink-0 mt-0.5"></i>
            <span>
              <strong>Pre-Restore Safety Snapshot Aktif:</strong> Sebelum menulis data apa pun ke Supabase, sistem otomatis mengunduh file cadangan kondisi database saat ini sebagai pengaman darurat.
            </span>
          </div>

          <div class="flex justify-end">
            <button type="button" id="btn-open-restore-confirm" ${br.isBusy || selectedRestoreKeys.length === 0 ? "disabled" : ""}
              class="min-h-[44px] px-5 py-2.5 rounded-xl ${
                mode === "replace" ? "bg-rose-600 hover:bg-rose-700" : "bg-[#2563EB] hover:bg-blue-700"
              } disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-sm transition">
              <i data-lucide="rotate-ccw" class="w-4 h-4"></i>
              <span>Jalankan Restore (${selectedRestoreKeys.length} Modul)</span>
            </button>
          </div>
        </section>
      `
          : ""
      }
    </div>
  `;
}

export function renderBackupRestoreModals() {
  const modal = state.modals.restoreConfirmModal;
  if (!modal?.open) return "";

  const br = state.backupRestore;
  const isReplace = br.restoreMode === "replace";
  const countMods = (br.selectedRestoreModules || []).length;

  return `
    <div class="fixed inset-0 z-[100025] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div class="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border ${isReplace ? "border-rose-300" : "border-slate-200"}">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-2xl ${isReplace ? "bg-rose-100 text-rose-700" : "bg-blue-100 text-[#2563EB]"} flex items-center justify-center shrink-0">
            <i data-lucide="${isReplace ? "alert-triangle" : "shield-check"}" class="w-5 h-5"></i>
          </div>
          <div>
            <h3 class="text-base font-extrabold text-[#0B192C]">Konfirmasi Restore Data</h3>
            <p class="text-xs text-slate-500">${countMods} modul &bull; Mode ${isReplace ? "Timpa Penuh (Full Replace)" : "Gabung & Perbarui (Merge)"}</p>
          </div>
        </div>

        <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
          ${
            isReplace
              ? "Perhatian! Mode <strong>Timpa Penuh</strong> akan mengganti seluruh isi modul terpilih dengan data dari file backup. <strong>Safety Snapshot</strong> kondisi saat ini akan diunduh otomatis terlebih dahulu."
              : "Data pada modul terpilih akan digabung dan diperbarui sesuai file backup. <strong>Safety Snapshot</strong> kondisi saat ini akan diunduh otomatis sebelum penulisan dimulai."
          }
        </p>

        ${
          isReplace
            ? `<div>
                <label class="block text-xs font-bold text-rose-700 mb-1">Ketik <span class="font-mono bg-rose-50 px-1.5 py-0.5 rounded">RESTORE</span> untuk melanjutkan:</label>
                <input type="text" id="input-confirm-restore-phrase" value="${escapeHtml(modal.phrase || "")}" placeholder="RESTORE"
                  class="w-full px-3.5 py-2 rounded-xl border border-rose-300 text-sm font-bold uppercase tracking-wider" />
              </div>`
            : `<label class="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 cursor-pointer">
                <input type="checkbox" id="chk-confirm-restore-merge" class="mt-0.5 rounded" ${modal.agreed ? "checked" : ""} />
                <span>Saya sudah memeriksa pratinjau file backup dan siap memulihkan data ke server SAPA.</span>
              </label>`
        }

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" id="btn-cancel-restore-confirm" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Batal</button>
          <button type="button" id="btn-execute-restore-confirm" class="px-4 py-2 rounded-xl ${
            isReplace ? "bg-rose-600 hover:bg-rose-700" : "bg-[#2563EB] hover:bg-blue-700"
          } text-white text-xs font-bold">Ya, Mulai Restore</button>
        </div>
      </div>
    </div>
  `;
}

export function bindBackupRestoreEvents() {
  const br = state.backupRestore;

  document.querySelectorAll("[data-br-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      navigateTo(btn.getAttribute("data-br-tab"));
    });
  });

  document.getElementById("btn-backup-select-all")?.addEventListener("click", () => {
    br.selectedBackupModules = BACKUP_MODULES.map((m) => m.key);
    triggerRender();
  });

  document.getElementById("btn-backup-select-none")?.addEventListener("click", () => {
    br.selectedBackupModules = [];
    triggerRender();
  });

  document.querySelectorAll(".chk-backup-module").forEach((chk) => {
    chk.addEventListener("change", () => {
      br.selectedBackupModules = Array.from(document.querySelectorAll(".chk-backup-module:checked")).map((el) => el.value);
      triggerRender();
    });
  });

  const runBackup = async (keys, modeType) => {
    if (!isAdminUser(state.session?.profile)) {
      showToast("Akses ditolak: fitur Backup hanya untuk Administrator Sekolah.", "error");
      return;
    }
    if (br.isBusy) return;
    br.isBusy = true;
    triggerRender();
    try {
      const { fileName, payload } = await buildBackupPayload(keys, modeType);
      downloadJsonFile(fileName, payload);
      await recordBackupRestoreLog({
        action_type: "BACKUP",
        mode: modeType,
        file_name: fileName,
        modules_json: payload.selectedModules,
        record_counts_json: payload.counts,
        checksum: payload.checksum,
        status: "Berhasil"
      });
      showToast(`Backup berhasil diunduh: ${fileName}`, "success");
    } catch (err) {
      showToast("Gagal membuat file backup: " + (err?.message || "Coba lagi."), "error");
    } finally {
      br.isBusy = false;
      triggerRender();
    }
  };

  document.getElementById("btn-run-full-backup")?.addEventListener("click", () => {
    runBackup(BACKUP_MODULES.map((m) => m.key), "full");
  });

  document.getElementById("btn-run-selective-backup")?.addEventListener("click", () => {
    if (!br.selectedBackupModules?.length) {
      showToast("Pilih minimal satu modul untuk backup selektif.", "error");
      return;
    }
    runBackup(br.selectedBackupModules, "selective");
  });

  document.getElementById("btn-pick-restore-file")?.addEventListener("click", () => {
    document.getElementById("input-restore-file")?.click();
  });

  document.getElementById("btn-clear-restore-file")?.addEventListener("click", () => {
    br.restorePreview = null;
    br.restoreError = "";
    br.selectedRestoreModules = [];
    br.lastRestoreReport = null;
    triggerRender();
  });

  document.getElementById("input-restore-file")?.addEventListener("change", async (e) => {
    if (!isAdminUser(state.session?.profile)) {
      showToast("Akses ditolak: fitur Restore hanya untuk Administrator Sekolah.", "error");
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.json$/i.test(file.name || "") || (file.type && !/json|text\/plain/i.test(file.type))) {
      br.restorePreview = null;
      br.restoreError = "Format file tidak valid. Harap pilih file backup berekstensi .json.";
      showToast(br.restoreError, "error");
      triggerRender();
      return;
    }
    if (file.size > MAX_RESTORE_FILE_BYTES) {
      br.restorePreview = null;
      br.restoreError = "Ukuran file backup melebihi batas maksimal 25 MB.";
      showToast(br.restoreError, "error");
      triggerRender();
      return;
    }
    br.restoreError = "";
    br.lastRestoreReport = null;
    try {
      const text = await file.text();
      const result = await validateAndParseBackupFile(text, file.name);
      if (!result.valid) {
        br.restorePreview = null;
        br.selectedRestoreModules = [];
        br.restoreError = result.error;
        showToast(result.error, "error");
      } else {
        br.restorePreview = result.payload;
        br.selectedRestoreModules = [...(result.payload.availableModules || [])];
        showToast("File backup valid dan siap dipulihkan.", "success");
      }
    } catch (err) {
      br.restorePreview = null;
      br.restoreError = "Gagal membaca file: " + (err?.message || "Kesalahan berkas.");
    }
    triggerRender();
  });

  document.querySelectorAll(".chk-restore-module").forEach((chk) => {
    chk.addEventListener("change", () => {
      br.selectedRestoreModules = Array.from(document.querySelectorAll(".chk-restore-module:checked")).map((el) => el.value);
      triggerRender();
    });
  });

  document.querySelectorAll('input[name="restore-mode"]').forEach((rad) => {
    rad.addEventListener("change", () => {
      br.restoreMode = rad.value === "replace" ? "replace" : "merge";
      triggerRender();
    });
  });

  document.getElementById("btn-open-restore-confirm")?.addEventListener("click", () => {
    if (!br.restorePreview || !br.selectedRestoreModules?.length) {
      showToast("Pilih file backup dan minimal satu modul terlebih dahulu.", "error");
      return;
    }
    state.modals.restoreConfirmModal = { open: true, phrase: "", agreed: false };
    triggerRender();
  });

  document.getElementById("btn-cancel-restore-confirm")?.addEventListener("click", () => {
    state.modals.restoreConfirmModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-execute-restore-confirm")?.addEventListener("click", async () => {
    const isReplace = br.restoreMode === "replace";
    if (isReplace) {
      const phrase = String(document.getElementById("input-confirm-restore-phrase")?.value || "").trim().toUpperCase();
      if (phrase !== "RESTORE") {
        showToast("Ketik kata RESTORE dengan benar untuk konfirmasi timpa penuh.", "error");
        return;
      }
    } else {
      const agreed = Boolean(document.getElementById("chk-confirm-restore-merge")?.checked);
      if (!agreed) {
        showToast("Centang persetujuan konfirmasi terlebih dahulu.", "error");
        return;
      }
    }

    state.modals.restoreConfirmModal.open = false;
    br.isBusy = true;
    br.progressPct = 5;
    br.progressLabel = "Memulai pemulihan data...";
    br.lastRestoreReport = null;
    triggerRender();

    try {
      const report = await executeRestore(br.restorePreview, {
        selectedModules: br.selectedRestoreModules,
        mode: br.restoreMode,
        onProgress: (pct, label) => {
          br.progressPct = pct;
          br.progressLabel = label;
          triggerRender();
        }
      });
      br.lastRestoreReport = report;
      showToast("Restore data selesai & Safety Snapshot berhasil disimpan!", "success");
    } catch (err) {
      showToast("Restore gagal: " + (err?.message || "Kesalahan sinkronisasi."), "error");
    } finally {
      br.isBusy = false;
      triggerRender();
    }
  });
}
