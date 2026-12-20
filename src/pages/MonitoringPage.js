import { FORCE_LOGOUT_PREFIX, channelName } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, showToast, matchesSemesterFilter } from "../utils/formatters.js";
import { normalizeJenisSumatif } from "../lib/config.js";
import { getAllowedClasses, getAllowedSubjects, getAllowedAssessmentsForStaff, getStudentDeviceConnectionStatus, isAssessmentForClass, getSubjectShortLabel, isStudentActive } from "../utils/permissions.js";
import { countAnsweredQuestions, evaluateQuestionScore } from "../utils/scoring.js";
import { fetchAllData } from "../services/dataService.js";

function isAnswerProvided(val) {
  if (val === undefined || val === null || val === "") return false;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") {
    return Object.values(val).some((v) => v !== undefined && v !== null && String(v).trim() !== "");
  }
  return true;
}

function computeQuestionBreakdown(qList, ansMap) {
  const total = qList.length;
  let correct = 0;
  let wrong = 0;
  let unanswered = 0;
  qList.forEach((q) => {
    const rawAns = ansMap ? ansMap[q.id] : undefined;
    if (!isAnswerProvided(rawAns)) {
      unanswered++;
      return;
    }
    const res = evaluateQuestionScore(q, rawAns);
    if (res.isCorrect) correct++;
    else wrong++;
  });
  return { correct, wrong, unanswered, total };
}

export function renderMonitoringPage() {
  const allowedClasses = getAllowedClasses();
  const allowedAsms = getAllowedAssessmentsForStaff();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");
  const dynamicMapels = Array.from(
    new Set([
      ...allowedSubjects,
      ...allowedAsms.map((a) => String(a.mata_pelajaran || "").trim().toUpperCase()).filter(Boolean)
    ])
  ).sort((a, b) => a.localeCompare(b, "id"));

  const fClass = state.filters.monClass || "ALL";
  const fSemester = state.filters.monSemester || "ALL";
  const fMapel = state.filters.monMapel || "ALL";
  const fJenis = state.filters.monJenis || "ALL";
  let fJudul = state.filters.monJudul || "ALL";
  const fOnline = state.filters.monOnlineStatus || "ALL";
  const fSearch = String(state.filters.monSearch || "").trim().toLowerCase();

  const filteredAsms = allowedAsms.filter((a) => {
    if (fClass !== "ALL" && !isAssessmentForClass(a, fClass)) return false;
    if (fSemester !== "ALL" && !matchesSemesterFilter(a.semester, fSemester)) return false;
    if (fMapel !== "ALL" && String(a.mata_pelajaran || "").trim().toUpperCase() !== String(fMapel).trim().toUpperCase()) return false;
    if (fJenis !== "ALL" && normalizeJenisSumatif(a.jenis_sumatif) !== fJenis) return false;
    return true;
  });

  if (fJudul !== "ALL" && !filteredAsms.some((a) => String(a.id) === String(fJudul))) {
    fJudul = "ALL";
    state.filters.monJudul = "ALL";
  }

  const hasSpecificAsmFilter = fSemester !== "ALL" || fMapel !== "ALL" || fJenis !== "ALL" || fJudul !== "ALL";
  const targetAsms =
    fJudul === "ALL"
      ? filteredAsms.filter((a) => a.is_active)
      : filteredAsms.filter((a) => String(a.id) === String(fJudul));

  const rows = [];
  const students = state.data.students.filter((s) => {
    if (!isStudentActive(s)) return false;
    if (!allowedClasses.includes(s.kelas)) return false;
    if (fClass !== "ALL" && s.kelas !== fClass) return false;
    if (fSearch && !String(s.nama_lengkap || "").toLowerCase().includes(fSearch)) return false;
    return true;
  });

  students.forEach((stu) => {
    const dev = getStudentDeviceConnectionStatus(stu);
    if (fOnline === "ONLINE" && !dev.isOnline) return;
    if (fOnline === "OFFLINE" && dev.isOnline) return;

    const stuAsms = targetAsms.filter((a) => isAssessmentForClass(a, stu.kelas));

    if (stuAsms.length === 0) {
      if (!hasSpecificAsmFilter) {
        rows.push({ stu, dev, asm: null, ses: null, answered: 0, totalQ: 0, breakdown: { correct: 0, wrong: 0, unanswered: 0, total: 0 } });
      }
    } else {
      stuAsms.forEach((asm) => {
        const ses = state.data.exam_sessions.find(
          (x) => String(x.assessment_id) === String(asm.id) && String(x.student_id) === String(stu.id)
        );
        const qList = state.data.questions.filter((q) => String(q.assessment_id) === String(asm.id));
        let ansMap = {};
        try {
          ansMap = typeof ses?.jawaban_json === "string" ? JSON.parse(ses.jawaban_json) : ses?.jawaban_json || {};
        } catch (_) {}
        const answered = ses ? countAnsweredQuestions(qList, ansMap) : 0;
        const breakdown = computeQuestionBreakdown(qList, ses ? ansMap : {});
        rows.push({ stu, dev, asm, ses, answered, totalQ: qList.length, breakdown });
      });
    }
  });

  return `
    <div class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
      <div class="sapa-sticky-inner space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-lg font-bold text-slate-900">Monitoring Asesmen Real-Time</h2>
            <p class="text-xs sm:text-sm text-slate-500">Pantau rincian progres soal, status online, pelanggaran, blokir, dan reset sesi/ujian.</p>
          </div>
          <div class="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200/90 text-[11px] font-semibold flex flex-wrap items-center gap-1.5">
            <span class="text-slate-500">Progres:</span>
            <span class="sapa-mon-correct text-emerald-600 font-bold">Benar</span>
            <span class="text-slate-400">/</span>
            <span class="sapa-mon-wrong text-rose-600 font-bold">Salah</span>
            <span class="text-slate-400">/</span>
            <span class="sapa-mon-unanswered text-blue-600 font-bold">Belum Dijawab</span>
            <span class="text-slate-400">/</span>
            <span class="sapa-mon-total text-slate-900 font-bold">Total</span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <select id="mon-filter-class" class="min-h-[40px] min-w-[130px] flex-1 sm:flex-initial px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL">Semua Kelas</option>
            ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${fClass === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
          </select>
          <select id="mon-filter-semester" class="min-h-[40px] min-w-[135px] flex-1 sm:flex-initial px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL" ${fSemester === "ALL" ? "selected" : ""}>Semua Semester</option>
            <option value="1 (Ganjil)" ${fSemester === "1 (Ganjil)" ? "selected" : ""}>Ganjil</option>
            <option value="2 (Genap)" ${fSemester === "2 (Genap)" ? "selected" : ""}>Genap</option>
          </select>
          <select id="mon-filter-mapel" class="min-h-[40px] min-w-[150px] flex-1 sm:flex-initial px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL" ${fMapel === "ALL" ? "selected" : ""}>Semua Mapel</option>
            ${dynamicMapels
              .map((m) => {
                const shortLbl = getSubjectShortLabel(m);
                const lbl = shortLbl && shortLbl !== m ? `${shortLbl} — ${m}` : m;
                return `<option value="${escapeHtml(m)}" ${fMapel === m ? "selected" : ""}>${escapeHtml(lbl)}</option>`;
              })
              .join("")}
          </select>
          <select id="mon-filter-jenis" class="min-h-[40px] min-w-[150px] flex-1 sm:flex-initial px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL" ${fJenis === "ALL" ? "selected" : ""}>Semua Asesmen</option>
            <option value="Sumatif Lingkup Materi" ${fJenis === "Sumatif Lingkup Materi" ? "selected" : ""}>Lingkup Materi</option>
            <option value="Sumatif Tengah Semester" ${fJenis === "Sumatif Tengah Semester" ? "selected" : ""}>Tengah Semester</option>
            <option value="Sumatif Akhir Semester" ${fJenis === "Sumatif Akhir Semester" ? "selected" : ""}>Akhir Semester</option>
            <option value="Lainnya" ${fJenis === "Lainnya" ? "selected" : ""}>Asesmen Tambahan</option>
          </select>
          <select id="mon-filter-judul" class="min-h-[40px] min-w-[185px] flex-1 sm:flex-initial px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL">Semua Asesmen Aktif</option>
            ${filteredAsms
              .map((a) => `<option value="${a.id}" ${String(fJudul) === String(a.id) ? "selected" : ""}>${escapeHtml(getSubjectShortLabel(a.mata_pelajaran))} — ${escapeHtml(a.judul)}</option>`)
              .join("")}
          </select>
          <select id="mon-filter-online" class="min-h-[40px] min-w-[165px] flex-1 sm:flex-initial px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold">
            <option value="ALL" ${fOnline === "ALL" ? "selected" : ""}>Semua Status Perangkat</option>
            <option value="ONLINE" ${fOnline === "ONLINE" ? "selected" : ""}>Online</option>
            <option value="OFFLINE" ${fOnline === "OFFLINE" ? "selected" : ""}>Offline</option>
          </select>
          <input type="text" id="mon-filter-search" value="${escapeHtml(state.filters.monSearch)}" placeholder="Cari nama murid..."
            class="min-h-[40px] min-w-[180px] flex-1 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs" />
        </div>
      </div>

      <div class="w-full overflow-x-auto rounded-xl border border-slate-200/80">
        <table class="sapa-table w-full min-w-[780px]">
          <thead>
            <tr>
              <th class="px-3 py-2.5">Murid &amp; Kelas</th>
              <th class="px-3 py-2.5">Paket Asesmen</th>
              <th class="px-2.5 py-2.5 text-center whitespace-nowrap">Progres Soal</th>
              <th class="px-2.5 py-2.5 text-center whitespace-nowrap">Status Ujian</th>
              <th class="px-2.5 py-2.5 text-center whitespace-nowrap">Pelanggaran</th>
              <th class="px-3 py-2.5 text-right min-w-[235px] whitespace-nowrap">Kontrol Pengawas</th>
            </tr>
          </thead>
          <tbody>
            ${
              rows.length === 0
                ? `<tr><td colspan="6" class="py-8 text-center text-slate-400">Tidak ada data sesi monitoring yang cocok dengan filter.</td></tr>`
                : rows
                    .map(({ stu, dev, asm, ses, totalQ, breakdown }) => {
                      const bd = breakdown || { correct: 0, wrong: 0, unanswered: totalQ, total: totalQ };
                      const st = ses?.status || "belum_mulai";
                      const stBadge =
                        st === "selesai"
                          ? "bg-emerald-100 text-emerald-800"
                          : st === "berlangsung"
                          ? "bg-blue-100 text-blue-800"
                          : st === "terkunci_pelanggaran"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-slate-100 text-slate-600";
                      return `
                        <tr>
                          <td class="px-3 py-2.5">
                            <div class="font-bold text-slate-900">${escapeHtml(stu.nama_lengkap)}</div>
                            <div class="text-[11px] text-slate-500">${escapeHtml(stu.kelas)} &bull; <span class="${dev.isOnline ? "text-emerald-600 font-semibold" : ""}">${dev.isOnline ? "Online" : "Offline"}</span></div>
                          </td>
                          <td class="px-3 py-2.5 text-xs font-medium text-slate-700">
                            ${
                              asm
                                ? `<div>${escapeHtml(asm.judul || "-")}</div><div class="text-[10px] text-slate-400">${escapeHtml(getSubjectShortLabel(asm.mata_pelajaran))}</div>`
                                : "-"
                            }
                          </td>
                          <td class="px-2.5 py-2.5 text-center">
                            <span title="Benar: ${bd.correct} | Salah: ${bd.wrong} | Belum Dijawab: ${bd.unanswered} | Total Soal: ${bd.total}"
                              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-extrabold sapa-tabular">
                              <span class="sapa-mon-correct text-emerald-600">${bd.correct}</span>
                              <span class="text-slate-400">/</span>
                              <span class="sapa-mon-wrong text-rose-600">${bd.wrong}</span>
                              <span class="text-slate-400">/</span>
                              <span class="sapa-mon-unanswered text-blue-600">${bd.unanswered}</span>
                              <span class="text-slate-400">/</span>
                              <span class="sapa-mon-total text-slate-900">${bd.total}</span>
                            </span>
                          </td>
                          <td class="px-2.5 py-2.5 text-center">
                            <span class="sapa-badge-nowrap px-2.5 py-1 rounded-lg text-[11px] font-bold ${stBadge}">
                              ${escapeHtml(st.replace(/_/g, " ").toUpperCase())}
                            </span>
                            ${stu.is_blocked ? `<div class="text-[10px] font-bold text-rose-600 mt-0.5">AKUN TERBLOKIR</div>` : ""}
                          </td>
                          <td class="px-2.5 py-2.5 text-center font-bold sapa-tabular ${Number(ses?.pelanggaran_fokus || 0) > 0 ? "text-rose-600" : "text-slate-500"}">
                            ${ses?.pelanggaran_fokus || 0}x
                          </td>
                          <td class="px-3 py-2.5 text-right whitespace-nowrap">
                            <div class="inline-flex items-center justify-end gap-1.5 flex-nowrap">
                              <button type="button" data-mon-block="${stu.id}" class="px-2.5 py-1.5 rounded-xl ${
                                stu.is_blocked ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"
                              } text-xs font-semibold shrink-0">${stu.is_blocked ? "Buka Blokir" : "Blokir"}</button>
                              <button type="button" data-mon-reset-dev="${stu.id}" title="Reset sesi login/perangkat tanpa menghapus jawaban ujian"
                                class="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold shrink-0">Reset Sesi</button>
                              ${
                                ses
                                  ? `<button type="button" data-mon-reset-exam="${ses.id}" data-mon-stu="${stu.id}" data-mon-asm="${asm?.id || ""}" title="Hapus jawaban & hasil khusus pada paket asesmen ini saja"
                                      class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 text-xs font-semibold shrink-0">Reset Ujian</button>`
                                  : ""
                              }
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
    </div>
  `;
}

export function renderMonitoringModals() {
  let html = "";
  if (state.modals.resetDeviceModal?.open && state.modals.resetDeviceModal.studentObj) {
    const stu = state.modals.resetDeviceModal.studentObj;
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
          <h3 class="text-base font-extrabold text-[#0B192C]">Reset Sesi Login Murid?</h3>
          <p class="text-xs sm:text-sm text-slate-600">Sesi login / kunci perangkat <strong>${escapeHtml(stu.nama_lengkap)}</strong> akan direset agar murid dapat masuk kembali di perangkat yang sama atau perangkat lain. <strong>Seluruh jawaban yang sudah tersimpan tetap aman dan tidak dihapus.</strong></p>
          <div class="flex justify-end gap-2">
            <button type="button" id="btn-cancel-reset-dev" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-reset-dev" class="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold">Ya, Reset Sesi</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modals.resetExamModal?.open && state.modals.resetExamModal.studentObj) {
    const stu = state.modals.resetExamModal.studentObj;
    const targetAsm = state.data.assessments.find((a) => String(a.id) === String(state.modals.resetExamModal.assessmentId));
    html += `
      <div class="fixed inset-0 z-[100020] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
          <h3 class="text-base font-extrabold text-rose-700">Reset Ujian Paket Ini?</h3>
          <p class="text-xs sm:text-sm text-slate-600">Seluruh jawaban, progres, pelanggaran, dan hasil ujian <strong>${escapeHtml(stu.nama_lengkap)}</strong> khusus pada paket <strong>${escapeHtml(targetAsm?.judul || "yang dipilih")}</strong> akan dihapus agar murid dapat mengulang dari awal. Hasil pada paket asesmen lain tetap aman.</p>
          <div class="flex justify-end gap-2">
            <button type="button" id="btn-cancel-reset-exam" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">Batal</button>
            <button type="button" id="btn-confirm-reset-exam" class="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold">Ya, Reset Ujian</button>
          </div>
        </div>
      </div>
    `;
  }
  return html;
}

async function broadcastStudentControl(supabaseClient, studentId, action, extra = {}) {
  if (!supabaseClient || typeof supabaseClient.channel !== "function" || !studentId) return;
  try {
    const ch = supabaseClient.channel(channelName("student-control"));
    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        try {
          await ch.send({
            type: "broadcast",
            event: "student-control",
            payload: { studentId: String(studentId), action, ...extra }
          });
        } catch (_) {}
        setTimeout(() => {
          try { supabaseClient.removeChannel?.(ch); } catch (_) {}
        }, 800);
      }
    });
  } catch (_) {}
}

export function bindMonitoringEvents() {
  document.getElementById("mon-filter-class")?.addEventListener("change", (e) => {
    state.filters.monClass = e.target.value;
    state.filters.monJudul = "ALL";
    triggerRender();
  });
  document.getElementById("mon-filter-semester")?.addEventListener("change", (e) => {
    state.filters.monSemester = e.target.value;
    state.filters.monJudul = "ALL";
    triggerRender();
  });
  document.getElementById("mon-filter-mapel")?.addEventListener("change", (e) => {
    state.filters.monMapel = e.target.value;
    state.filters.monJudul = "ALL";
    triggerRender();
  });
  document.getElementById("mon-filter-jenis")?.addEventListener("change", (e) => {
    state.filters.monJenis = e.target.value;
    state.filters.monJudul = "ALL";
    triggerRender();
  });
  document.getElementById("mon-filter-judul")?.addEventListener("change", (e) => { state.filters.monJudul = e.target.value; triggerRender(); });
  document.getElementById("mon-filter-online")?.addEventListener("change", (e) => { state.filters.monOnlineStatus = e.target.value; triggerRender(); });
  document.getElementById("mon-filter-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.filters.monSearch = e.target.value;
    triggerRender();
    const inp = document.getElementById("mon-filter-search");
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  });

  document.querySelectorAll("[data-mon-block]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const supabaseClient = getSupabaseClient();
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-mon-block")));
      if (!stu || !supabaseClient) return;
      const next = !stu.is_blocked;
      const stuUpdate = next ? { is_blocked: true } : { is_blocked: false, active_device_info: null, active_session_id: null };
      await supabaseClient.from("students").update(stuUpdate).eq("id", stu.id);

      if (next) {
        await broadcastStudentControl(supabaseClient, stu.id, "block");
      } else {
        const lockedSessions = (state.data.exam_sessions || []).filter(
          (x) => String(x.student_id) === String(stu.id) && (x.status === "terkunci_pelanggaran" || Number(x.pelanggaran_fokus || 0) >= 5)
        );
        await Promise.all(
          lockedSessions.map((x) =>
            supabaseClient
              .from("exam_sessions")
              .update({ status: "berlangsung", pelanggaran_fokus: 0 })
              .eq("id", x.id)
          )
        );
      }

      await fetchAllData(false);
      showToast(next ? `${stu.nama_lengkap} diblokir.` : `Blokir ${stu.nama_lengkap} dibuka. Murid dapat login & melanjutkan ujian.`, "success");
    });
  });

  document.querySelectorAll("[data-mon-reset-dev]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-mon-reset-dev")));
      if (stu) { state.modals.resetDeviceModal = { open: true, studentObj: stu }; triggerRender(); }
    });
  });
  document.getElementById("btn-cancel-reset-dev")?.addEventListener("click", () => { state.modals.resetDeviceModal.open = false; triggerRender(); });
  document.getElementById("btn-confirm-reset-dev")?.addEventListener("click", async () => {
    const stu = state.modals.resetDeviceModal.studentObj;
    const supabaseClient = getSupabaseClient();
    if (!stu || !supabaseClient) return;
    await supabaseClient.from("students").update({ active_session_id: null, active_device_info: FORCE_LOGOUT_PREFIX + Date.now() }).eq("id", stu.id);
    await broadcastStudentControl(supabaseClient, stu.id, "reset_session");
    state.modals.resetDeviceModal.open = false;
    await fetchAllData(false);
    showToast("Sesi login murid berhasil direset. Jawaban ujian tetap tersimpan.", "success");
  });

  document.querySelectorAll("[data-mon-reset-exam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stu = state.data.students.find((s) => String(s.id) === String(btn.getAttribute("data-mon-stu")));
      if (stu) {
        state.modals.resetExamModal = {
          open: true,
          studentObj: stu,
          sessionId: btn.getAttribute("data-mon-reset-exam"),
          assessmentId: btn.getAttribute("data-mon-asm")
        };
        triggerRender();
      }
    });
  });
  document.getElementById("btn-cancel-reset-exam")?.addEventListener("click", () => { state.modals.resetExamModal.open = false; triggerRender(); });
  document.getElementById("btn-confirm-reset-exam")?.addEventListener("click", async () => {
    const rm = state.modals.resetExamModal;
    const supabaseClient = getSupabaseClient();
    if (!rm.sessionId || !supabaseClient) return;
    await supabaseClient.from("exam_sessions").delete().eq("id", rm.sessionId);
    if (rm.studentObj?.id) {
      await supabaseClient
        .from("students")
        .update({ active_session_id: null, active_device_info: FORCE_LOGOUT_PREFIX + "RESET_EXAM_" + Date.now() })
        .eq("id", rm.studentObj.id);
      await broadcastStudentControl(supabaseClient, rm.studentObj.id, "reset_exam", { assessmentId: rm.assessmentId || "" });
    }
    state.modals.resetExamModal.open = false;
    await fetchAllData(false);
    showToast("Ujian murid pada paket ini telah direset dari awal.", "success");
  });
}
