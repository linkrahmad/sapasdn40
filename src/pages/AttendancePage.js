import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import {
  escapeHtml,
  getTodayIso,
  getDefaultMonthStartIso,
  formatIndonesianFullDate,
  formatAttendanceStatusLabel,
  showToast
} from "../utils/formatters.js";
import { getAllowedClasses } from "../utils/permissions.js";
import { fetchAllData } from "../services/dataService.js";
import { exportAttendanceExcel } from "../services/exportService.js";

function parseAttendanceAuditLog(rec) {
  if (!rec || !rec.catatan_audit) return [];
  try {
    const parsed = typeof rec.catatan_audit === "string" ? JSON.parse(rec.catatan_audit) : rec.catatan_audit;
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

async function saveOrUpdateSingleAttendanceRecord({ studentId, kelas, tanggal, newStatus, keterangan = "", explicitRecordId = null }) {
  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) return;
  const existing = explicitRecordId
    ? state.data.attendance.find((a) => String(a.id) === String(explicitRecordId))
    : state.data.attendance.find(
        (a) => String(a.student_id) === String(studentId) && String(a.tanggal || "").slice(0, 10) === tanggal
      );

  const payload = { status: newStatus, keterangan: newStatus === "S" || newStatus === "I" ? keterangan : "" };
  let error = null;

  if (existing) {
    const res = await supabaseClient.from("attendance").update(payload).eq("id", existing.id);
    error = res.error;
    if (error && /keterangan/i.test(String(error.message || ""))) {
      const retry = await supabaseClient.from("attendance").update({ status: newStatus }).eq("id", existing.id);
      error = retry.error;
    }
  } else {
    const insPayload = { student_id: studentId, kelas, tanggal, ...payload };
    const res = await supabaseClient.from("attendance").insert([insPayload]);
    error = res.error;
    if (error && /keterangan/i.test(String(error.message || ""))) {
      const retry = await supabaseClient.from("attendance").insert([{ student_id: studentId, kelas, tanggal, status: newStatus }]);
      error = retry.error;
    }
  }

  if (error) {
    showToast("Gagal menyimpan absensi: " + error.message, "error");
    return;
  }
  await fetchAllData(false);
}

async function executeMarkAllPresentForClassAndDate(kelas, tanggal) {
  const supabaseClient = getSupabaseClient();
  if (!supabaseClient || !kelas || !tanggal) return;
  state.savingAttendance = true;
  triggerRender();
  try {
    const stus = state.data.students.filter((s) => s.kelas === kelas);
    for (const stu of stus) {
      const existing = state.data.attendance.find(
        (a) => String(a.student_id) === String(stu.id) && String(a.tanggal || "").slice(0, 10) === tanggal
      );
      if (existing) {
        if (existing.status !== "H") {
          await supabaseClient.from("attendance").update({ status: "H" }).eq("id", existing.id);
        }
      } else {
        await supabaseClient.from("attendance").insert([{ student_id: stu.id, kelas, tanggal, status: "H" }]);
      }
    }
    state.modals.presentAllConfirmModal.open = false;
    await fetchAllData(false);
    showToast(`Seluruh murid ${kelas} berhasil dicatat Hadir.`, "success");
  } catch (err) {
    showToast("Gagal memproses hadir semua: " + (err.message || ""), "error");
  } finally {
    state.savingAttendance = false;
    triggerRender();
  }
}

export function renderAttendancePage() {
  const allowedClasses = getAllowedClasses();
  if (!state.filters.attendanceClass || !allowedClasses.includes(state.filters.attendanceClass)) {
    state.filters.attendanceClass = allowedClasses[0] || "";
  }
  if (!state.filters.attendanceDate) {
    state.filters.attendanceDate = getTodayIso();
  }
  if (!state.filters.attHistClass || !allowedClasses.includes(state.filters.attHistClass)) {
    state.filters.attHistClass = allowedClasses[0] || "";
  }
  if (!state.filters.attHistStartDate) {
    state.filters.attHistStartDate = getDefaultMonthStartIso();
  }
  if (!state.filters.attHistEndDate) {
    state.filters.attHistEndDate = getTodayIso();
  }
  if (!state.filters.attRekapClass || !allowedClasses.includes(state.filters.attRekapClass)) {
    state.filters.attRekapClass = allowedClasses[0] || "";
  }
  if (!state.filters.attRekapStartDate) {
    state.filters.attRekapStartDate = getDefaultMonthStartIso();
  }
  if (!state.filters.attRekapEndDate) {
    state.filters.attRekapEndDate = getTodayIso();
  }

  const activeTab = state.filters.attendanceTab || "input";
  const selectedClass = state.filters.attendanceClass;
  const selectedDate = state.filters.attendanceDate;
  const classStudents = state.data.students.filter((s) => s.kelas === selectedClass);

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900">Absensi &amp; Rekap Kehadiran Murid</h2>
          <p class="text-xs sm:text-sm text-slate-500">Catat kehadiran harian (termasuk keterangan Sakit/Izin), pantau riwayat, dan cetak laporan.</p>
        </div>
        <div class="flex flex-wrap gap-2 bg-slate-100 p-1 rounded-2xl">
          <button type="button" data-att-tab="input" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${
            activeTab === "input" ? "bg-[#0B192C] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
          }">Input Harian</button>
          <button type="button" data-att-tab="history" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${
            activeTab === "history" ? "bg-[#0B192C] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
          }">Riwayat &amp; Edit</button>
          <button type="button" data-att-tab="rekap" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${
            activeTab === "rekap" ? "bg-[#0B192C] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
          }">Rekap Periode</button>
        </div>
      </div>

      ${
        activeTab === "input"
          ? `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Pilih Kelas</label>
            <select id="att-input-class" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold">
              ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${selectedClass === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tanggal Absensi</label>
            <input type="date" id="att-input-date" value="${escapeHtml(selectedDate)}" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-semibold" />
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-mark-all-present" class="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5">
              <i data-lucide="check-check" class="w-4 h-4"></i>
              <span>Hadir Semua</span>
            </button>
            <button type="button" id="btn-preview-daily-attendance" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="printer" class="w-4 h-4"></i>
              <span>Cetak / PDF / Word</span>
            </button>
            <button type="button" id="btn-export-daily-att-excel" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5">
              <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
              <span>Excel</span>
            </button>
          </div>
        </div>

        <div class="sapa-table-wrap">
          <table class="sapa-table">
            <thead>
              <tr>
                <th class="w-12 text-center">No</th>
                <th>Nama Murid</th>
                <th class="text-center">Status Kehadiran</th>
                <th>Catatan / Keterangan (Sakit / Izin)</th>
              </tr>
            </thead>
            <tbody>
              ${
                classStudents.length === 0
                  ? `<tr><td colspan="4" class="py-8 text-center text-slate-400">Belum ada murid pada kelas ini.</td></tr>`
                  : classStudents
                      .map((stu, idx) => {
                        const rec = state.data.attendance.find(
                          (a) => String(a.student_id) === String(stu.id) && String(a.tanggal || "").slice(0, 10) === selectedDate
                        );
                        const st = String(rec?.status || "").toUpperCase();
                        const ket = String(rec?.keterangan || "");
                        const btnCls = (code, activeBg) =>
                          `px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                            st === code ? activeBg : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                          }`;
                        return `
                          <tr>
                            <td class="text-center sapa-tabular">${idx + 1}</td>
                            <td class="font-semibold text-slate-900">${escapeHtml(stu.nama_lengkap)}</td>
                            <td class="text-center">
                              <div class="inline-flex flex-wrap gap-1.5 justify-center">
                                <button type="button" data-att-set="${stu.id}" data-att-status="H" class="${btnCls("H", "bg-emerald-600 text-white border-emerald-600")}">Hadir</button>
                                <button type="button" data-att-set="${stu.id}" data-att-status="S" class="${btnCls("S", "bg-amber-500 text-slate-950 border-amber-500")}">Sakit</button>
                                <button type="button" data-att-set="${stu.id}" data-att-status="I" class="${btnCls("I", "bg-blue-600 text-white border-blue-600")}">Izin</button>
                                <button type="button" data-att-set="${stu.id}" data-att-status="A" class="${btnCls("A", "bg-rose-600 text-white border-rose-600")}">Alpa</button>
                              </div>
                            </td>
                            <td>
                              <div class="flex items-center gap-1.5">
                                <input type="text" data-att-note-input="${stu.id}" value="${escapeHtml(ket)}"
                                  placeholder="${st === "S" || st === "I" ? "Tulis keterangan sakit/izin..." : "Catatan opsional..."}"
                                  class="w-full min-w-[180px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:border-[#2563EB]" />
                                <button type="button" data-att-save-note="${stu.id}" class="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-[#0B192C] hover:text-white text-slate-700 text-xs font-bold shrink-0">
                                  Simpan
                                </button>
                              </div>
                            </td>
                          </tr>
                        `;
                      })
                      .join("")
              }
            </tbody>
          </table>
        </div>
      `
          : activeTab === "history"
          ? renderAttendanceHistoryTab(allowedClasses)
          : renderAttendanceRekapTab(allowedClasses)
      }
    </div>
  `;
}

function renderAttendanceHistoryTab(allowedClasses) {
  const cls = state.filters.attHistClass;
  const stId = state.filters.attHistStudentId;
  const start = state.filters.attHistStartDate;
  const end = state.filters.attHistEndDate;
  const classStudents = state.data.students.filter((s) => s.kelas === cls);

  const records = state.data.attendance.filter((a) => {
    const stu = state.data.students.find((s) => String(s.id) === String(a.student_id));
    if (!stu || stu.kelas !== cls) return false;
    if (stId !== "ALL" && String(a.student_id) !== String(stId)) return false;
    const tgl = String(a.tanggal || "").slice(0, 10);
    if (start && tgl < start) return false;
    if (end && tgl > end) return false;
    return true;
  });

  return `
    <div class="space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <select id="att-hist-class" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${cls === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
        </select>
        <select id="att-hist-student" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
          <option value="ALL">Semua Murid</option>
          ${classStudents.map((s) => `<option value="${s.id}" ${String(stId) === String(s.id) ? "selected" : ""}>${escapeHtml(s.nama_lengkap)}</option>`).join("")}
        </select>
        <input type="date" id="att-hist-start" value="${escapeHtml(start)}" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold" />
        <input type="date" id="att-hist-end" value="${escapeHtml(end)}" class="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold" />
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Nama Murid</th>
              <th class="text-center">Status</th>
              <th>Keterangan</th>
              <th class="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${
              records.length === 0
                ? `<tr><td colspan="5" class="py-8 text-center text-slate-400">Belum ada riwayat absensi pada periode ini.</td></tr>`
                : records
                    .map((r) => {
                      const stu = state.data.students.find((s) => String(s.id) === String(r.student_id));
                      return `
                        <tr>
                          <td class="text-xs font-semibold sapa-tabular">${escapeHtml(formatIndonesianFullDate(r.tanggal))}</td>
                          <td class="font-semibold text-slate-900">${escapeHtml(stu?.nama_lengkap || "-")}</td>
                          <td class="text-center"><span class="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-bold">${escapeHtml(formatAttendanceStatusLabel(r.status))}</span></td>
                          <td class="text-xs text-slate-600">${escapeHtml(r.keterangan || "-")}</td>
                          <td class="text-right">
                            <button type="button" data-edit-att-rec="${r.id}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">Edit</button>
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

function renderAttendanceRekapTab(allowedClasses) {
  const cls = state.filters.attRekapClass;
  const start = state.filters.attRekapStartDate;
  const end = state.filters.attRekapEndDate;
  const classStudents = state.data.students.filter((s) => s.kelas === cls);

  return `
    <div class="space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Kelas</label>
          <select id="att-rekap-class" class="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${cls === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Dari Tanggal</label>
          <input type="date" id="att-rekap-start" value="${escapeHtml(start)}" class="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold" />
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Sampai Tanggal</label>
          <input type="date" id="att-rekap-end" value="${escapeHtml(end)}" class="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold" />
        </div>
        <div class="flex gap-2">
          <button type="button" id="btn-preview-rekap-att" class="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#0B192C] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5">
            <i data-lucide="printer" class="w-4 h-4"></i>
            <span>Cetak / PDF / Word</span>
          </button>
          <button type="button" id="btn-export-rekap-att-excel" class="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5">
            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
            <span>Excel</span>
          </button>
        </div>
      </div>

      <div class="sapa-table-wrap">
        <table class="sapa-table">
          <thead>
            <tr>
              <th class="w-12 text-center">No</th>
              <th>Nama Murid</th>
              <th class="text-center">Hadir (H)</th>
              <th class="text-center">Sakit (S)</th>
              <th class="text-center">Izin (I)</th>
              <th class="text-center">Alpa (A)</th>
            </tr>
          </thead>
          <tbody>
            ${
              classStudents.length === 0
                ? `<tr><td colspan="6" class="py-8 text-center text-slate-400">Tidak ada murid.</td></tr>`
                : classStudents
                    .map((s, idx) => {
                      const recs = state.data.attendance.filter((a) => {
                        if (String(a.student_id) !== String(s.id)) return false;
                        const tgl = String(a.tanggal || "").slice(0, 10);
                        if (start && tgl < start) return false;
                        if (end && tgl > end) return false;
                        return true;
                      });
                      const count = (code) => recs.filter((r) => String(r.status || "").toUpperCase() === code).length;
                      return `
                        <tr>
                          <td class="text-center sapa-tabular">${idx + 1}</td>
                          <td class="font-semibold text-slate-900">${escapeHtml(s.nama_lengkap)}</td>
                          <td class="text-center font-bold text-emerald-700 sapa-tabular">${count("H")}</td>
                          <td class="text-center font-bold text-amber-700 sapa-tabular">${count("S")}</td>
                          <td class="text-center font-bold text-blue-700 sapa-tabular">${count("I")}</td>
                          <td class="text-center font-bold text-rose-700 sapa-tabular">${count("A")}</td>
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

export function renderAttendanceModals() {
  let html = "";
  if (state.modals.presentAllConfirmModal?.open) {
    const pm = state.modals.presentAllConfirmModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-[#0B192C]">Tandai Semua Hadir?</h3>
          <p class="text-xs sm:text-sm text-slate-600">
            Seluruh <strong>${pm.totalStudents} murid</strong> di kelas <strong>${escapeHtml(pm.kelas)}</strong> pada tanggal <strong>${escapeHtml(formatIndonesianFullDate(pm.tanggal))}</strong> akan dicatat <strong>Hadir (H)</strong>.
          </p>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-present-all" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-present-all" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Ya, Hadir Semua</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modals.editAttendanceModal?.open) {
    const em = state.modals.editAttendanceModal;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <form id="form-edit-att-modal" class="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
          <h3 class="text-base font-extrabold text-[#0B192C]">Edit Absensi Murid</h3>
          <p class="text-xs text-slate-500">${escapeHtml(em.studentName)} &bull; ${escapeHtml(formatIndonesianFullDate(em.tanggal))}</p>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Status Kehadiran</label>
              <select id="input-edit-att-status" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
                <option value="H" ${em.newStatus === "H" ? "selected" : ""}>Hadir (H)</option>
                <option value="S" ${em.newStatus === "S" ? "selected" : ""}>Sakit (S)</option>
                <option value="I" ${em.newStatus === "I" ? "selected" : ""}>Izin (I)</option>
                <option value="A" ${em.newStatus === "A" ? "selected" : ""}>Alpa (A)</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Catatan / Keterangan</label>
              <input type="text" id="input-edit-att-note" value="${escapeHtml(em.keterangan || "")}" placeholder="Keterangan Sakit/Izin..."
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" id="btn-cancel-edit-att" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold">Simpan Perubahan</button>
          </div>
        </form>
      </div>
    `;
  }
  return html;
}

export function bindAttendanceEvents() {
  document.querySelectorAll("[data-att-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.attendanceTab = btn.getAttribute("data-att-tab");
      triggerRender();
    });
  });

  document.getElementById("att-input-class")?.addEventListener("change", (e) => {
    state.filters.attendanceClass = e.target.value;
    triggerRender();
  });

  document.getElementById("att-input-date")?.addEventListener("change", (e) => {
    state.filters.attendanceDate = e.target.value;
    triggerRender();
  });

  document.querySelectorAll("[data-att-set]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const studentId = btn.getAttribute("data-att-set");
      const newStatus = btn.getAttribute("data-att-status");
      const noteEl = document.querySelector(`[data-att-note-input="${studentId}"]`);
      const keterangan = noteEl ? noteEl.value.trim() : "";
      await saveOrUpdateSingleAttendanceRecord({
        studentId,
        kelas: state.filters.attendanceClass,
        tanggal: state.filters.attendanceDate,
        newStatus,
        keterangan
      });
    });
  });

  document.querySelectorAll("[data-att-save-note]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const studentId = btn.getAttribute("data-att-save-note");
      const noteEl = document.querySelector(`[data-att-note-input="${studentId}"]`);
      const keterangan = noteEl ? noteEl.value.trim() : "";
      const existing = state.data.attendance.find(
        (a) => String(a.student_id) === String(studentId) && String(a.tanggal || "").slice(0, 10) === state.filters.attendanceDate
      );
      const status = existing?.status || "I";
      await saveOrUpdateSingleAttendanceRecord({
        studentId,
        kelas: state.filters.attendanceClass,
        tanggal: state.filters.attendanceDate,
        newStatus: status,
        keterangan,
        explicitRecordId: existing?.id || null
      });
      showToast("Catatan absensi disimpan.", "success");
    });
  });

  document.getElementById("btn-mark-all-present")?.addEventListener("click", () => {
    const kelas = state.filters.attendanceClass;
    const tanggal = state.filters.attendanceDate;
    const totalStudents = state.data.students.filter((s) => s.kelas === kelas).length;
    state.modals.presentAllConfirmModal = { open: true, kelas, tanggal, totalStudents, existingCount: 0, changedCount: 0 };
    triggerRender();
  });

  document.getElementById("btn-cancel-present-all")?.addEventListener("click", () => {
    state.modals.presentAllConfirmModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-confirm-present-all")?.addEventListener("click", () => {
    executeMarkAllPresentForClassAndDate(
      state.modals.presentAllConfirmModal.kelas,
      state.modals.presentAllConfirmModal.tanggal
    );
  });

  document.getElementById("btn-preview-daily-attendance")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "daily_attendance",
      params: { kelas: state.filters.attendanceClass, tanggal: state.filters.attendanceDate }
    };
    triggerRender();
  });

  document.getElementById("btn-export-daily-att-excel")?.addEventListener("click", () => {
    exportAttendanceExcel("daily", { kelas: state.filters.attendanceClass, tanggal: state.filters.attendanceDate });
  });

  document.getElementById("att-hist-class")?.addEventListener("change", (e) => {
    state.filters.attHistClass = e.target.value;
    state.filters.attHistStudentId = "ALL";
    triggerRender();
  });
  document.getElementById("att-hist-student")?.addEventListener("change", (e) => {
    state.filters.attHistStudentId = e.target.value;
    triggerRender();
  });
  document.getElementById("att-hist-start")?.addEventListener("change", (e) => {
    state.filters.attHistStartDate = e.target.value;
    triggerRender();
  });
  document.getElementById("att-hist-end")?.addEventListener("change", (e) => {
    state.filters.attHistEndDate = e.target.value;
    triggerRender();
  });

  document.querySelectorAll("[data-edit-att-rec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rec = state.data.attendance.find((a) => String(a.id) === String(btn.getAttribute("data-edit-att-rec")));
      const stu = rec ? state.data.students.find((s) => String(s.id) === String(rec.student_id)) : null;
      if (rec) {
        state.modals.editAttendanceModal = {
          open: true,
          recordId: rec.id,
          studentId: rec.student_id,
          studentName: stu?.nama_lengkap || "-",
          kelas: rec.kelas || stu?.kelas || "",
          tanggal: rec.tanggal,
          oldStatus: rec.status,
          newStatus: rec.status,
          keterangan: rec.keterangan || "",
          auditHistory: parseAttendanceAuditLog(rec)
        };
        triggerRender();
      }
    });
  });

  document.getElementById("btn-cancel-edit-att")?.addEventListener("click", () => {
    state.modals.editAttendanceModal.open = false;
    triggerRender();
  });

  document.getElementById("form-edit-att-modal")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const em = state.modals.editAttendanceModal;
    const newStatus = document.getElementById("input-edit-att-status")?.value || "H";
    const keterangan = document.getElementById("input-edit-att-note")?.value.trim() || "";
    await saveOrUpdateSingleAttendanceRecord({
      studentId: em.studentId,
      kelas: em.kelas,
      tanggal: String(em.tanggal || "").slice(0, 10),
      newStatus,
      keterangan,
      explicitRecordId: em.recordId
    });
    state.modals.editAttendanceModal.open = false;
    showToast("Absensi diperbarui.", "success");
  });

  document.getElementById("att-rekap-class")?.addEventListener("change", (e) => {
    state.filters.attRekapClass = e.target.value;
    triggerRender();
  });
  document.getElementById("att-rekap-start")?.addEventListener("change", (e) => {
    state.filters.attRekapStartDate = e.target.value;
    triggerRender();
  });
  document.getElementById("att-rekap-end")?.addEventListener("change", (e) => {
    state.filters.attRekapEndDate = e.target.value;
    triggerRender();
  });

  document.getElementById("btn-preview-rekap-att")?.addEventListener("click", () => {
    state.previewModal = {
      ...state.previewModal,
      open: true,
      type: "rekap_attendance",
      params: {
        kelas: state.filters.attRekapClass,
        startDate: state.filters.attRekapStartDate,
        endDate: state.filters.attRekapEndDate
      }
    };
    triggerRender();
  });

  document.getElementById("btn-export-rekap-att-excel")?.addEventListener("click", () => {
    exportAttendanceExcel("rekap", {
      kelas: state.filters.attRekapClass,
      startDate: state.filters.attRekapStartDate,
      endDate: state.filters.attRekapEndDate
    });
  });
}
