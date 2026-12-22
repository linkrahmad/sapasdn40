import { MAX_EXAM_VIOLATIONS, storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import {
  escapeHtml,
  formatDurationClock,
  formatQuestionTypeBadge,
  getProfileInitials,
  renderSapaLogoBadge,
  showToast,
  getAssessmentEffectiveStatus,
  getAssessmentSchedule,
  formatScheduleShortId,
  sanitizeRichHtml,
  sanitizeUrl
} from "../utils/formatters.js";
import { getSubjectCardTheme, renderIlkhoeriDeck, renderIlkhoeriLines } from "../utils/subjectCardTheme.js";
import { computeAssessmentScore, parseStructuredOptions } from "../utils/scoring.js";
import { fetchAllData } from "../services/dataService.js";
import { logoutSession, forceStudentLogoutToLogin } from "../services/authService.js";
import { syncBrowserUrl } from "../router/navigation.js";
import {
  extractStudentNis,
  extractStudentNisn,
  normalizeAssessmentCategoryKey,
  normalizeMapelKey,
  normalizeSemester
} from "../utils/reportKeys.js";

export function isExamAnswerFilled(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === "boolean") return true;
  if (typeof val === "number") return !Number.isNaN(val);
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") {
    return Object.values(val).some((v) => v !== null && v !== undefined && String(v).trim() !== "");
  }
  return String(val).trim() !== "";
}

/**
 * Menghitung ringkasan status soal secara saling eksklusif (sudahDijawab + raguRagu + belumDijawab === totalSoal).
 */
export function getExamAnswerSummary(questions = [], answers = {}, doubtfulMap = {}) {
  const list = Array.isArray(questions) ? questions : [];
  let sudahDijawab = 0;
  let raguRagu = 0;
  let belumDijawab = 0;
  let raguKosong = 0;
  const raguList = [];
  const belumList = [];

  list.forEach((q, idx) => {
    const no = idx + 1;
    const isDoubt = Boolean(doubtfulMap?.[q.id]);
    const answered = isExamAnswerFilled(answers?.[q.id]);
    if (isDoubt) {
      raguRagu += 1;
      raguList.push(no);
      if (!answered) raguKosong += 1;
    } else if (answered) {
      sudahDijawab += 1;
    } else {
      belumDijawab += 1;
      belumList.push(no);
    }
  });

  const firstFocusIndex =
    belumList.length > 0 ? belumList[0] - 1 : raguList.length > 0 ? raguList[0] - 1 : null;

  return {
    totalSoal: list.length,
    sudahDijawab,
    raguRagu,
    belumDijawab,
    raguKosong,
    raguList,
    belumList,
    firstFocusIndex
  };
}

let examTimerIntervalId = null;
let examVisibilityHandler = null;
let examBlurHandler = null;
let examKeydownHandler = null;
let examFullscreenHandler = null;
let examContextMenuHandler = null;
let examCopyPasteHandler = null;
let isSubmittingExam = false;

let portalTimerIntervalId = null;
let portalKeydownHandler = null;
let portalFullscreenHandler = null;
const autoSubmittedPortalSessions = new Set();

// Referensi sinkron real-time (setara useRef) agar auto-submit tidak pernah membaca state lama/kosong
const latestAnswersRef = { current: {}, studentId: "", assessmentId: "" };
const latestDoubtfulRef = { current: {}, studentId: "", assessmentId: "" };

function syncLatestExamRefs(studentId, assessmentId, answersObj, doubtfulObj) {
  if (!studentId || !assessmentId) return;
  if (answersObj) {
    latestAnswersRef.studentId = String(studentId);
    latestAnswersRef.assessmentId = String(assessmentId);
    latestAnswersRef.current = { ...answersObj };
  }
  if (doubtfulObj) {
    latestDoubtfulRef.studentId = String(studentId);
    latestDoubtfulRef.assessmentId = String(assessmentId);
    latestDoubtfulRef.current = { ...doubtfulObj };
  }
}

function getExamStartStorageKey(studentId, assessmentId) {
  return storageKey(`exam_start_${studentId}_${assessmentId}`);
}

function getExamAnswersStorageKey(studentId, assessmentId) {
  return storageKey(`exam_ans_${studentId}_${assessmentId}`);
}

function getExamDoubtfulStorageKey(studentId, assessmentId) {
  return storageKey(`exam_doubt_${studentId}_${assessmentId}`);
}

function getExamOrderStorageKey(studentId, assessmentId, studentToken = "") {
  const stuKey = String(studentId || studentToken || "anon").trim();
  return storageKey(`exam_order_${assessmentId}_${stuKey}`);
}

function loadExamDoubtfulLocally(studentId, assessmentId) {
  try {
    const raw = localStorage.getItem(getExamDoubtfulStorageKey(studentId, assessmentId));
    return raw ? JSON.parse(raw) || {} : {};
  } catch (_) {
    return {};
  }
}

function saveExamDoubtfulLocally(studentId, assessmentId, doubtfulMap) {
  try {
    localStorage.setItem(getExamDoubtfulStorageKey(studentId, assessmentId), JSON.stringify(doubtfulMap || {}));
  } catch (_) {}
}

function hasMeaningfulHtmlContent(html) {
  const raw = String(html || "").trim();
  if (!raw || /^(null|undefined)$/i.test(raw)) return false;
  const stripped = raw
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .trim();
  return stripped.length > 0 || /<(img|audio|video|iframe|svg)\b/i.test(raw);
}

function hasQuestionStimulus(q) {
  const grp = String(q?.stimulus_group || "").trim();
  const img = String(q?.stimulus_img_url || "").trim();
  return Boolean(
    hasMeaningfulHtmlContent(q?.stimulus_bacaan) ||
      (img && !/^(null|undefined)$/i.test(img)) ||
      (grp && !/^(null|undefined)$/i.test(grp))
  );
}

function normalizeStimulusSignature(html) {
  return String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function getQuestionStimulusGroupKey(q) {
  const grpRaw = String(q?.stimulus_group || "").trim();
  const grp = grpRaw && !/^(null|undefined)$/i.test(grpRaw) ? grpRaw : "";
  if (grp) return "grp:" + grp;

  const hasText = hasMeaningfulHtmlContent(q?.stimulus_bacaan);
  const imgRaw = String(q?.stimulus_img_url || "").trim();
  const imgUrl = imgRaw && !/^(null|undefined)$/i.test(imgRaw) ? imgRaw : "";
  if (hasText || imgUrl) {
    const textSig = hasText ? normalizeStimulusSignature(q.stimulus_bacaan) : "";
    if (textSig || imgUrl) {
      return `stim:${textSig}|${imgUrl}`;
    }
  }
  return "";
}

function hashStringSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createSeededRng(seedStr) {
  let a = hashStringSeed(seedStr) || 1;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fisherYatesShuffleUnits(units, rng) {
  const arr = [...units];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Pengacakan soal unik per murid & per sesi menggunakan Seeded Fisher-Yates Shuffle lintas semua tipe soal:
 * 1. Mengelompokkan HANYA soal yang benar-benar berbagi Stimulus / Teks Bacaan valid ke dalam 1 blok utuh terkunci (tidak diacak internal & tidak dipisah).
 * 2. Soal tanpa stimulus menjadi unit mandiri dan diacak bebas lintas tipe soal (PG, PGK, BS, Menjodohkan, Isian, Uraian) bersama blok stimulus.
 * 3. Dijamin berbeda dari urutan asli guru (bila >= 2 unit) dan tersimpan per murid + paket + sesi agar konsisten saat refresh.
 */
function orderAndShuffleQuestionsForExam(rawQuestions, student = null, asm = null, ses = null) {
  const sorted = [...(rawQuestions || [])].sort(
    (a, b) => Number(a.urutan || 0) - Number(b.urutan || 0)
  );
  if (sorted.length <= 1) return sorted;

  const stuId = String(student?.id || "");
  const stuToken = String(student?.token || student?.access_code || "");
  const stuName = String(student?.nama_lengkap || "");
  const asmId = String(asm?.id || "");
  const sesId = String(ses?.id || "");
  const orderStorageKey = (stuId || stuToken) && asmId ? getExamOrderStorageKey(stuId, asmId, stuToken) : "";

  // Cek urutan tersimpan khusus murid & sesi ini agar konsisten saat refresh
  if (orderStorageKey) {
    try {
      const rawSaved = localStorage.getItem(orderStorageKey);
      if (rawSaved) {
        const parsed = JSON.parse(rawSaved);
        if (parsed && (!sesId || String(parsed.sessionId || "") === sesId) && Array.isArray(parsed.order)) {
          const byId = new Map(sorted.map((q) => [String(q.id), q]));
          const restored = [];
          const seen = new Set();
          parsed.order.forEach((qid) => {
            const qObj = byId.get(String(qid));
            if (qObj && !seen.has(String(qid))) {
              seen.add(String(qid));
              restored.push(qObj);
            }
          });
          sorted.forEach((q) => {
            if (!seen.has(String(q.id))) restored.push(q);
          });
          if (restored.length === sorted.length) return restored;
        }
      }
    } catch (_) {}
  }

  // Bentuk daftar unit/blok lintas seluruh tipe soal:
  // - Soal dengan stimulus valid yang sama -> digabung 1 blok terkunci (urutan internal tetap sesuai guru)
  // - Soal tanpa stimulus -> unit mandiri bebas teracak
  const units = [];
  const stimBlockMap = new Map();

  sorted.forEach((q) => {
    const stimKey = getQuestionStimulusGroupKey(q);
    if (stimKey) {
      if (!stimBlockMap.has(stimKey)) {
        const block = { key: stimKey, items: [] };
        stimBlockMap.set(stimKey, block);
        units.push(block);
      }
      stimBlockMap.get(stimKey).items.push(q);
    } else {
      units.push({ key: `q:${q.id}`, items: [q] });
    }
  });

  const seedSource = `${stuId}|${stuToken}|${stuName}|${asmId}|${sesId || ses?.started_at || ses?.created_at || ""}`;
  const rng = createSeededRng(seedSource);

  let arrangedUnits = [...units];
  if (units.length >= 2) {
    const origKeys = units.map((u) => u.key).join("||");
    for (let attempt = 0; attempt < 8; attempt++) {
      arrangedUnits = fisherYatesShuffleUnits(units, rng);
      if (arrangedUnits.map((u) => u.key).join("||") !== origKeys) break;
    }
    if (arrangedUnits.map((u) => u.key).join("||") === origKeys) {
      // Rotasi deterministik 1 langkah bila semua percobaan acak kebetulan sama persis dengan urutan awal
      arrangedUnits = [...arrangedUnits.slice(1), arrangedUnits[0]];
    }
  }

  const result = [];
  arrangedUnits.forEach((unit) => result.push(...unit.items));

  if (orderStorageKey) {
    try {
      localStorage.setItem(
        orderStorageKey,
        JSON.stringify({ sessionId: sesId, order: result.map((q) => String(q.id)) })
      );
    } catch (_) {}
  }

  return result;
}

function saveExamAnswersLocally(studentId, assessmentId, answersObj) {
  try {
    localStorage.setItem(getExamAnswersStorageKey(studentId, assessmentId), JSON.stringify(answersObj || {}));
  } catch (_) {}
}

function loadExamAnswersLocally(studentId, assessmentId) {
  try {
    const raw = localStorage.getItem(getExamAnswersStorageKey(studentId, assessmentId));
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function clearExamStartStorage(studentId, assessmentId, studentToken = "") {
  try {
    localStorage.removeItem(getExamStartStorageKey(studentId, assessmentId));
    localStorage.removeItem(getExamAnswersStorageKey(studentId, assessmentId));
    localStorage.removeItem(getExamDoubtfulStorageKey(studentId, assessmentId));
    localStorage.removeItem(getExamOrderStorageKey(studentId, assessmentId, studentToken));
    localStorage.removeItem(storageKey(`exam_order_${studentId}_${assessmentId}`));
  } catch (_) {}
}

function resolveExamSessionTiming(studentId, asm, ses) {
  const durasiMin = Math.max(5, Number(asm?.durasi || 60));
  const durasiMs = durasiMin * 60 * 1000;
  let startMs = 0;

  if (ses?.started_at) startMs = new Date(ses.started_at).getTime();
  else if (ses?.created_at) startMs = new Date(ses.created_at).getTime();

  if (!startMs || isNaN(startMs)) {
    const stored = localStorage.getItem(getExamStartStorageKey(studentId, asm.id));
    startMs = stored ? Number(stored) : Date.now();
  }
  localStorage.setItem(getExamStartStorageKey(studentId, asm.id), String(startMs));

  const durasiEndMs = startMs + durasiMs;
  const sched = getAssessmentSchedule(asm);
  const hasScheduleCap = sched.endMs > 0 && sched.endMs < durasiEndMs;
  const endMs = sched.endMs > 0 ? Math.min(durasiEndMs, sched.endMs) : durasiEndMs;
  const remainingSeconds = Math.max(0, Math.floor((endMs - Date.now()) / 1000));
  return { startMs, endMs, remainingSeconds, closedBySchedule: hasScheduleCap };
}

async function enterExamFullscreenSafe() {
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
  } catch (_) {}
}

async function exitExamFullscreenSafe() {
  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen();
    }
  } catch (_) {}
}

export function stopPortalTimersAndGuards() {
  if (portalTimerIntervalId) { clearInterval(portalTimerIntervalId); portalTimerIntervalId = null; }
  if (portalKeydownHandler) { document.removeEventListener("keydown", portalKeydownHandler, true); portalKeydownHandler = null; }
  if (portalFullscreenHandler) { document.removeEventListener("fullscreenchange", portalFullscreenHandler); portalFullscreenHandler = null; }
}

async function autoSubmitExpiredPortalSession(assessmentId, sessionId) {
  const key = `${assessmentId}_${sessionId}`;
  if (autoSubmittedPortalSessions.has(key)) return;
  autoSubmittedPortalSessions.add(key);

  const student = state.session?.student;
  const supabaseClient = getSupabaseClient();
  const asm = state.data.assessments.find((a) => String(a.id) === String(assessmentId));
  const ses = state.data.exam_sessions.find((s) => String(s.id) === String(sessionId));
  if (!student || !asm || !ses || ses.status === "selesai") return;

  let savedAnswers = {};
  try {
    savedAnswers = typeof ses.jawaban_json === "string" ? JSON.parse(ses.jawaban_json) : ses.jawaban_json || {};
  } catch (_) {}
  const refAnswers =
    String(latestAnswersRef.studentId) === String(student.id) &&
    String(latestAnswersRef.assessmentId) === String(asm.id)
      ? latestAnswersRef.current
      : {};
  savedAnswers = { ...savedAnswers, ...loadExamAnswersLocally(student.id, asm.id), ...refAnswers };

  let qList = state.data.questions.filter((q) => String(q.assessment_id) === String(asm.id));
  const hasKeysInClient = qList.some((q) => q.kunci_jawaban !== undefined);
  if (!hasKeysInClient && supabaseClient) {
    try {
      const { data: qWithKeys } = await supabaseClient.from("questions").select("*").eq("assessment_id", asm.id);
      if (Array.isArray(qWithKeys) && qWithKeys.length > 0) qList = qWithKeys;
    } catch (_) {}
  }

  const totalScore = computeAssessmentScore(qList, savedAnswers);
  const roundedScore = Math.round(totalScore);
  if (supabaseClient) {
    await supabaseClient
      .from("exam_sessions")
      .update({ status: "selesai", jawaban_json: savedAnswers, skor: roundedScore })
      .eq("id", ses.id);
  }
  const sesIdx = (state.data.exam_sessions || []).findIndex((s) => String(s.id) === String(ses.id));
  if (sesIdx >= 0) {
    state.data.exam_sessions[sesIdx] = {
      ...state.data.exam_sessions[sesIdx],
      status: "selesai",
      jawaban_json: savedAnswers,
      skor: roundedScore
    };
  }
  clearExamStartStorage(student.id, asm.id);
  state._postExamThanksModal = {
    open: true,
    title: asm.judul || "Asesmen",
    mapel: asm.mata_pelajaran || "",
    isAutoTimeout: true,
    isScheduleClosed: getAssessmentEffectiveStatus(asm).state === "expired"
  };
  await fetchAllData(false);
  triggerRender();
}

function startPortalTimersAndFullscreenGuard() {
  stopPortalTimersAndGuards();

  const tickPortalTimers = () => {
    if (state._activeExam || state.session?.role !== "student") return;
    const nowMs = Date.now();
    let shouldRefreshScheduleUi = false;

    document.querySelectorAll("[data-portal-open-at]").forEach((el) => {
      const openAt = Number(el.getAttribute("data-portal-open-at") || 0);
      if (openAt && nowMs >= openAt) shouldRefreshScheduleUi = true;
    });
    document.querySelectorAll("[data-portal-close-at]").forEach((el) => {
      const closeAt = Number(el.getAttribute("data-portal-close-at") || 0);
      if (closeAt && nowMs >= closeAt) shouldRefreshScheduleUi = true;
    });

    document.querySelectorAll("[data-portal-timer-asm]").forEach((el) => {
      const endMs = Number(el.getAttribute("data-end-ms") || 0);
      const asmId = el.getAttribute("data-portal-timer-asm");
      const sesId = el.getAttribute("data-ses-id");
      if (!endMs) return;
      const rem = Math.max(0, Math.floor((endMs - nowMs) / 1000));
      el.textContent = `Sisa Waktu: ${formatDurationClock(rem)}`;
      if (rem <= 0 && asmId && sesId) {
        autoSubmitExpiredPortalSession(asmId, sesId);
      }
    });

    if (shouldRefreshScheduleUi) {
      triggerRender();
    }
  };

  tickPortalTimers();
  portalTimerIntervalId = setInterval(tickPortalTimers, 1000);

  // Kunci tombol Esc/F11 & shortcut browser di Portal Awal TANPA menghitung pelanggaran ujian
  portalKeydownHandler = (e) => {
    if (state._activeExam || state.session?.role !== "student") return;
    const key = String(e.key || "").toLowerCase();
    const isEsc = key === "escape" || key === "esc" || e.keyCode === 27;
    const isF11 = key === "f11" || e.keyCode === 122;
    const isF5 = key === "f5" || e.keyCode === 116;
    const isF12 = key === "f12" || e.keyCode === 123;
    const isCtrlOrMeta = Boolean(e.ctrlKey || e.metaKey);
    const isBlocked = isEsc || isF11 || isF5 || isF12 || (isCtrlOrMeta && ["r", "w", "t", "u"].includes(key));
    if (isBlocked) {
      e.preventDefault();
      e.stopPropagation();
      enterExamFullscreenSafe();
    }
  };

  portalFullscreenHandler = () => {
    if (state._activeExam || state.session?.role !== "student") return;
    const reminder = document.getElementById("portal-fullscreen-reminder");
    if (reminder) {
      reminder.classList.toggle("hidden", Boolean(document.fullscreenElement));
    }
  };

  document.addEventListener("keydown", portalKeydownHandler, true);
  document.addEventListener("fullscreenchange", portalFullscreenHandler);
}

export function stopExamTimersAndListeners() {
  document.body.classList.remove("sapa-focus-exam-active");
  if (examTimerIntervalId) { clearInterval(examTimerIntervalId); examTimerIntervalId = null; }
  if (examKeydownHandler) { document.removeEventListener("keydown", examKeydownHandler, true); examKeydownHandler = null; }
  if (examFullscreenHandler) { document.removeEventListener("fullscreenchange", examFullscreenHandler); examFullscreenHandler = null; }
  if (examVisibilityHandler) { document.removeEventListener("visibilitychange", examVisibilityHandler); examVisibilityHandler = null; }
  if (examBlurHandler) { window.removeEventListener("blur", examBlurHandler); examBlurHandler = null; }
  if (examContextMenuHandler) { document.removeEventListener("contextmenu", examContextMenuHandler, true); examContextMenuHandler = null; }
  if (examCopyPasteHandler) {
    document.removeEventListener("copy", examCopyPasteHandler, true);
    document.removeEventListener("cut", examCopyPasteHandler, true);
    document.removeEventListener("paste", examCopyPasteHandler, true);
    examCopyPasteHandler = null;
  }
}

async function saveActiveExamProgressToServer() {
  const ex = state._activeExam;
  const supabaseClient = getSupabaseClient();
  if (!ex) return;
  const stuId = state.session?.student?.id;
  const asmId = ex.assessment?.id;
  syncLatestExamRefs(stuId, asmId, ex.answers, ex.doubtful);
  if (stuId && asmId) {
    saveExamAnswersLocally(stuId, asmId, latestAnswersRef.current);
  }
  if (!supabaseClient || !ex.session?.id) return;
  try {
    await supabaseClient.from("exam_sessions").update({ jawaban_json: latestAnswersRef.current }).eq("id", ex.session.id);
  } catch (_) {}
}

async function finishAndSubmitActiveExam(isAutoTimeout = false, isScheduleClosed = false) {
  const ex = state._activeExam;
  const supabaseClient = getSupabaseClient();
  if (!ex || isSubmittingExam) return;
  isSubmittingExam = true;
  try {
  const stuId = state.session?.student?.id;
  const asmId = ex.assessment?.id;

  // Tangkap langsung input teks yang sedang diketik saat detik terakhir waktu habis
  const activeQ = ex.questions?.[ex.currentIndex];
  const liveTextInput = document.getElementById("input-exam-isian");
  if (activeQ && liveTextInput) {
    ex.answers = { ...(ex.answers || {}), [activeQ.id]: liveTextInput.value };
    syncLatestExamRefs(stuId, asmId, ex.answers, ex.doubtful);
  }

  const refAnswers =
    stuId && asmId && String(latestAnswersRef.studentId) === String(stuId) && String(latestAnswersRef.assessmentId) === String(asmId)
      ? latestAnswersRef.current
      : {};
  const finalAnswers = {
    ...(stuId && asmId ? loadExamAnswersLocally(stuId, asmId) : {}),
    ...(refAnswers || {}),
    ...(ex.answers || {})
  };
  ex.answers = finalAnswers;
  syncLatestExamRefs(stuId, asmId, finalAnswers, ex.doubtful);

  // Hitung skor skala 0 - 100 via scoring engine (soal berstatus Ragu-ragu tetap sah & dinilai penuh)
  let totalScore = computeAssessmentScore(ex.questions, finalAnswers);

  const hasKeysInClient = ex.questions.some((q) => q.kunci_jawaban !== undefined);
  if (!hasKeysInClient && supabaseClient) {
    try {
      const { data: qWithKeys } = await supabaseClient
        .from("questions")
        .select("*")
        .eq("assessment_id", ex.assessment.id);
      if (Array.isArray(qWithKeys) && qWithKeys.length > 0) {
        totalScore = computeAssessmentScore(qWithKeys, finalAnswers);
      }
    } catch (_) {}
  }

  const completedAsmTitle = ex.assessment?.judul || "Asesmen";
  const completedAsmMapel = ex.assessment?.mata_pelajaran || "";
  const roundedScore = Math.round(totalScore);

  if (supabaseClient && ex.session?.id) {
    await supabaseClient
      .from("exam_sessions")
      .update({ status: "selesai", jawaban_json: finalAnswers, skor: roundedScore })
      .eq("id", ex.session.id);
  }

  // Perbarui state sesi lokal langsung agar status kartu di Portal segera menjadi "Selesai Dikerjakan"
  const sesIdx = (state.data.exam_sessions || []).findIndex((s) => String(s.id) === String(ex.session?.id));
  if (sesIdx >= 0) {
    state.data.exam_sessions[sesIdx] = {
      ...state.data.exam_sessions[sesIdx],
      status: "selesai",
      jawaban_json: finalAnswers,
      skor: roundedScore
    };
  }

  if (stuId && asmId) {
    clearExamStartStorage(stuId, asmId);
  }

  state._isAuthorizedExamExit = true;
  stopExamTimersAndListeners();
  document.body.classList.remove("sapa-focus-exam-active");

  state._submitConfirmOpen = false;
  state._violationModal = { open: false, reason: "", timestamp: "", count: 0, max: MAX_EXAM_VIOLATIONS };
  state._preExamPrayerModal = { open: false, assessmentId: "", title: "", mapel: "", durasi: 60, isResume: false };
  state._activeExam = null;
  state._postExamThanksModal = {
    open: true,
    title: completedAsmTitle,
    mapel: completedAsmMapel,
    isAutoTimeout: Boolean(isAutoTimeout),
    isScheduleClosed: Boolean(isScheduleClosed)
  };
  await fetchAllData(false);
  triggerRender();
  } finally {
    isSubmittingExam = false;
  }
}

function renderExamTimeToastDom(alertObj) {
  const host = document.getElementById("sapa-exam-time-toast");
  if (!host) return;
  if (!alertObj) {
    host.className = "fixed top-[66px] left-1/2 -translate-x-1/2 z-40 max-w-lg w-[92vw] pointer-events-none opacity-0 transition-all duration-300";
    host.innerHTML = "";
    return;
  }
  const isCritical = alertObj.level === "rose";
  const boxCls = isCritical ? "sapa-exam-time-toast-rose" : "sapa-exam-time-toast-amber";
  host.className = `fixed top-[66px] left-1/2 -translate-x-1/2 z-40 max-w-lg w-[92vw] pointer-events-auto opacity-100 transition-all duration-300`;
  host.innerHTML = `
    <div role="status" class="${boxCls} rounded-2xl border px-4 py-2.5 shadow-lg backdrop-blur-md flex items-center gap-3">
      <div class="w-8 h-8 rounded-xl ${isCritical ? "bg-rose-500/20 text-rose-600" : "bg-amber-500/20 text-amber-600"} flex items-center justify-center shrink-0 animate-pulse">
        <i data-lucide="alarm-clock" class="w-4 h-4"></i>
      </div>
      <p class="text-xs sm:text-[13px] font-bold leading-snug flex-1">${escapeHtml(alertObj.text)}</p>
      <button type="button" id="btn-close-exam-time-toast" aria-label="Tutup Peringatan"
        class="w-7 h-7 rounded-lg hover:bg-black/10 flex items-center justify-center text-sm font-extrabold shrink-0 transition">&times;</button>
    </div>
  `;
  if (window.lucide?.createIcons) window.lucide.createIcons();
  document.getElementById("btn-close-exam-time-toast")?.addEventListener("click", () => {
    if (state._activeExam) state._activeExam.activeTimeAlert = null;
    renderExamTimeToastDom(null);
  });
}

function showExamTimeWarningBanner(level, text) {
  if (!state._activeExam) return;
  const alertObj = { level, text };
  state._activeExam.activeTimeAlert = alertObj;
  renderExamTimeToastDom(alertObj);
  if (window.__sapaExamTimeToastTimer) clearTimeout(window.__sapaExamTimeToastTimer);
  window.__sapaExamTimeToastTimer = setTimeout(() => {
    if (state._activeExam) state._activeExam.activeTimeAlert = null;
    renderExamTimeToastDom(null);
  }, 9000);
}

function startExamTimersAndListeners() {
  stopExamTimersAndListeners();

  const syncRemainingClock = () => {
    const ex = state._activeExam;
    if (!ex) return;
    const eff = getAssessmentEffectiveStatus(ex.assessment);
    if (!eff.openNow && eff.state === "expired") {
      finishAndSubmitActiveExam(true, true);
      return;
    }
    const rem = Math.max(0, Math.floor((ex.examEndMs - Date.now()) / 1000));
    ex.remainingSeconds = rem;
    const timerEl = document.getElementById("exam-timer-display");
    if (timerEl) timerEl.textContent = formatDurationClock(rem);

    if (rem > 60 && rem <= 300 && !ex.warned5Min) {
      ex.warned5Min = true;
      showExamTimeWarningBanner(
        "amber",
        "Waktu ujian tersisa 5 menit lagi. Periksa kembali jawaban Anda sebelum asesmen ditutup otomatis."
      );
    } else if (rem > 0 && rem <= 60 && !ex.warned1Min) {
      ex.warned1Min = true;
      showExamTimeWarningBanner(
        "rose",
        "Waktu ujian tersisa 1 menit lagi! Jawaban akan otomatis disimpan saat waktu habis."
      );
    }

    if (rem <= 0) {
      finishAndSubmitActiveExam(true, Boolean(ex.closedBySchedule));
    }
  };

  syncRemainingClock();
  examTimerIntervalId = setInterval(syncRemainingClock, 500);

  const triggerFocusViolation = async (reason) => {
    const ex = state._activeExam;
    const supabaseClient = getSupabaseClient();
    if (!ex || state._isAuthorizedExamExit || state._violationModal.open || state._submitConfirmOpen) return;

    ex.violations++;
    const nowTime = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    if (supabaseClient && ex.session?.id) {
      await supabaseClient.from("exam_sessions").update({ pelanggaran_fokus: ex.violations }).eq("id", ex.session.id);
    }

    if (ex.violations >= MAX_EXAM_VIOLATIONS) {
      if (supabaseClient) {
        await supabaseClient.from("students").update({ is_blocked: true }).eq("id", state.session.student.id);
        if (ex.session?.id) {
          await supabaseClient.from("exam_sessions").update({ status: "terkunci_pelanggaran" }).eq("id", ex.session.id);
        }
      }
      stopPortalTimersAndGuards();
      stopExamTimersAndListeners();
      await forceStudentLogoutToLogin(
        "Akun Diblokir Otomatis",
        `Anda telah melampaui batas maksimal ${MAX_EXAM_VIOLATIONS} kali pelanggaran fokus. Akun Anda diblokir dan sesi diakhiri. Silakan hubungi pengawas ruangan untuk membuka blokir.`
      );
      return;
    }

    state._violationModal = { open: true, reason, timestamp: nowTime, count: ex.violations, max: MAX_EXAM_VIOLATIONS };
    triggerRender();
  };

  examKeydownHandler = (e) => {
    if (!state._activeExam || state.session?.role !== "student") return;
    const key = String(e.key || "").toLowerCase();
    const isEsc = key === "escape" || key === "esc" || e.keyCode === 27;
    const isF11 = key === "f11" || e.keyCode === 122;
    const isF5 = key === "f5" || e.keyCode === 116;
    const isF12 = key === "f12" || e.keyCode === 123;
    const isCtrlOrMeta = Boolean(e.ctrlKey || e.metaKey);
    const isBlockedCombo =
      (isCtrlOrMeta && ["r", "w", "t", "u", "c", "v", "x"].includes(key)) ||
      (isCtrlOrMeta && e.shiftKey && ["i", "j", "c"].includes(key));

    if (isEsc || isF11 || isF5 || isF12 || isBlockedCombo) {
      e.preventDefault();
      e.stopPropagation();
      if (isEsc || isF11 || isF12 || (isCtrlOrMeta && ["w", "t"].includes(key)) || (isCtrlOrMeta && e.shiftKey && ["i", "j"].includes(key))) {
        triggerFocusViolation(
          isEsc
            ? "Menekan Tombol Esc (Keluar Layar Penuh)"
            : isF11
            ? "Menekan Tombol F11"
            : "Mencoba Membuka Pintasan / Alat Pengembang Browser"
        );
      }
    }
  };

  examContextMenuHandler = (e) => {
    if (!state._activeExam || state.session?.role !== "student") return;
    e.preventDefault();
  };

  examCopyPasteHandler = (e) => {
    if (!state._activeExam || state.session?.role !== "student") return;
    e.preventDefault();
  };

  examFullscreenHandler = () => {
    if (!state._activeExam || state.session?.role !== "student" || state._isAuthorizedExamExit) return;
    if (!document.fullscreenElement) triggerFocusViolation("Keluar dari Mode Layar Penuh");
  };

  examVisibilityHandler = () => {
    if (!state._activeExam || state.session?.role !== "student" || state._isAuthorizedExamExit) return;
    if (document.hidden) triggerFocusViolation("Berpindah Tab / Meminimalkan Browser");
  };

  examBlurHandler = () => {
    if (!state._activeExam || state.session?.role !== "student" || state._isAuthorizedExamExit) return;
    triggerFocusViolation("Keluar dari Jendela Fokus Ujian");
  };

  document.addEventListener("keydown", examKeydownHandler, true);
  document.addEventListener("contextmenu", examContextMenuHandler, true);
  document.addEventListener("copy", examCopyPasteHandler, true);
  document.addEventListener("cut", examCopyPasteHandler, true);
  document.addEventListener("paste", examCopyPasteHandler, true);
  document.addEventListener("fullscreenchange", examFullscreenHandler);
  document.addEventListener("visibilitychange", examVisibilityHandler);
  window.addEventListener("blur", examBlurHandler);
}

async function startOrResumeStudentExam(assessmentId) {
  const student = state.session?.student;
  const supabaseClient = getSupabaseClient();
  if (!student || !supabaseClient) return;

  const asm = state.data.assessments.find((a) => String(a.id) === String(assessmentId));
  if (!asm) return;

  const eff = getAssessmentEffectiveStatus(asm);
  if (!eff.openNow) {
    showToast(
      eff.state === "scheduled"
        ? `Asesmen ini baru dibuka pada ${formatScheduleShortId(eff.startIso)}.`
        : "Waktu jadwal asesmen ini telah berakhir dan ditutup otomatis.",
      "warning"
    );
    triggerRender();
    return;
  }

  const rawQuestions = state.data.questions
    .filter((q) => String(q.assessment_id) === String(asm.id))
    .sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0));

  if (rawQuestions.length === 0) {
    showToast("Paket asesmen ini belum memiliki butir soal.", "warning");
    return;
  }

  let ses = state.data.exam_sessions.find(
    (s) => String(s.assessment_id) === String(asm.id) && String(s.student_id) === String(student.id)
  );

  if (!ses) {
    const startedIso = new Date().toISOString();
    const insertPayload = {
      assessment_id: asm.id,
      student_id: student.id,
      status: "berlangsung",
      jawaban_json: {},
      pelanggaran_fokus: 0,
      skor: 0,
      started_at: startedIso
    };
    let { data, error } = await supabaseClient.from("exam_sessions").insert([insertPayload]).select().single();
    if (error && /started_at/i.test(String(error.message || ""))) {
      delete insertPayload.started_at;
      const retry = await supabaseClient.from("exam_sessions").insert([insertPayload]).select().single();
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      showToast("Gagal memulai sesi ujian: " + error.message, "error");
      return;
    }
    ses = data;
    if (!ses.started_at && !ses.created_at) ses.started_at = startedIso;
    state.data.exam_sessions.push(ses);
  }

  const questions = orderAndShuffleQuestionsForExam(rawQuestions, student, asm, ses);

  let savedAnswers = {};
  try {
    savedAnswers = typeof ses.jawaban_json === "string" ? JSON.parse(ses.jawaban_json) : ses.jawaban_json || {};
  } catch (_) {}
  savedAnswers = { ...savedAnswers, ...loadExamAnswersLocally(student.id, asm.id) };
  saveExamAnswersLocally(student.id, asm.id, savedAnswers);

  const savedDoubtful = loadExamDoubtfulLocally(student.id, asm.id);
  syncLatestExamRefs(student.id, asm.id, savedAnswers, savedDoubtful);
  const timing = resolveExamSessionTiming(student.id, asm, ses);
  state._isAuthorizedExamExit = false;
  state._activeExam = {
    assessment: asm,
    session: ses,
    questions,
    currentIndex: 0,
    answers: savedAnswers,
    doubtful: savedDoubtful,
    jodohShuffledRight: {},
    jodohSelectedLeft: null,
    jodohSelectedRight: null,
    violations: Number(ses.pelanggaran_fokus || 0),
    examStartMs: timing.startMs,
    examEndMs: timing.endMs,
    remainingSeconds: timing.remainingSeconds,
    closedBySchedule: Boolean(timing.closedBySchedule),
    warned5Min: false,
    warned1Min: false,
    activeTimeAlert: null
  };

  if (timing.remainingSeconds <= 0) {
    await finishAndSubmitActiveExam(true, Boolean(timing.closedBySchedule));
    return;
  }

  stopPortalTimersAndGuards();
  document.body.classList.add("sapa-focus-exam-active");
  enterExamFullscreenSafe().catch(() => {});
  startExamTimersAndListeners();
  syncBrowserUrl("/portalmurid/ujian/");
  triggerRender();
}

export function renderStudentPortalPage() {
  if (state._activeExam) {
    return renderFocusExamScreen() + renderStudentExamModals();
  }

  const stu = state.session?.student || {};
  const schoolName = state.settings.school?.schoolName || "SD NEGERI 40 BANDA ACEH";
  const kelasClean = String(stu.kelas || "").replace(/^kelas\s+/i, "").trim();
  const jkLabel = String(stu.jenis_kelamin || "L").toUpperCase() === "P" ? "Perempuan" : "Laki-laki";
  const initials = getProfileInitials(stu.nama_lengkap);
  const nisnVal = extractStudentNisn(stu);
  const nisVal = extractStudentNis(stu);
  const subjectsMaster = Array.isArray(state.data.subjects) ? state.data.subjects : [];

  const allMyAssessments = (state.data.assessments || []).filter((a) => {
    if (!a.is_active) return false;
    const target = String(a.kelas_target || "Semua Kelas").trim();
    if (target.toLowerCase() === "semua kelas") return true;
    return target.split(",").map((s) => s.trim()).includes(stu.kelas);
  });

  // Susun daftar mapel dinamis berbasis kode kanonik dari master Data Mata Pelajaran (+ mapel di paket aktif)
  const mapelOptionMap = new Map();
  subjectsMaster.forEach((s) => {
    const info = normalizeMapelKey(s, subjectsMaster);
    if (!info.key || mapelOptionMap.has(info.key)) return;
    mapelOptionMap.set(info.key, { key: info.key, code: info.code || info.key, name: s.nama_mapel || info.name });
  });
  allMyAssessments.forEach((a) => {
    const info = normalizeMapelKey(a.mata_pelajaran, subjectsMaster);
    if (!info.key || mapelOptionMap.has(info.key)) return;
    mapelOptionMap.set(info.key, { key: info.key, code: info.code || info.key, name: a.mata_pelajaran || info.name });
  });
  const mapelOptions = Array.from(mapelOptionMap.values());

  const fMapel = state.filters.portalMapel || "ALL";
  const fSem = state.filters.portalSemester || "ALL";
  const fJenis = state.filters.portalJenis || "ALL";
  const hasActiveFilter = fMapel !== "ALL" || fSem !== "ALL" || fJenis !== "ALL";

  const sortByPortalPriority = (a, b) => {
    const getPriority = (asmObj) => {
      const ses = (state.data.exam_sessions || []).find(
        (s) => String(s.assessment_id) === String(asmObj.id) && String(s.student_id) === String(stu.id)
      );
      const st = ses?.status || "belum";
      if (st === "berlangsung") return 0;
      if (st === "belum") return 1;
      if (st === "terkunci_pelanggaran") return 2;
      return 3;
    };
    return getPriority(a) - getPriority(b);
  };

  const myAssessments = allMyAssessments
    .filter((a) => {
      if (fMapel !== "ALL") {
        const info = normalizeMapelKey(a.mata_pelajaran, subjectsMaster);
        if (info.key !== fMapel) return false;
      }
      if (fSem !== "ALL") {
        if (normalizeSemester(a.semester) !== fSem) return false;
      }
      if (fJenis !== "ALL") {
        if (normalizeAssessmentCategoryKey(a.jenis_sumatif) !== fJenis) return false;
      }
      return true;
    })
    .sort(sortByPortalPriority);

  const countStatus = (list, targetStatus) =>
    list.filter((a) =>
      (state.data.exam_sessions || []).some(
        (s) => String(s.assessment_id) === String(a.id) && String(s.student_id) === String(stu.id) && s.status === targetStatus
      )
    ).length;

  const ongoingCount = countStatus(myAssessments, "berlangsung");
  const doneCount = countStatus(myAssessments, "selesai");
  const totalOngoingCount = countStatus(allMyAssessments, "berlangsung");
  const totalDoneCount = countStatus(allMyAssessments, "selesai");
  const isFullscreenNow = typeof document !== "undefined" ? Boolean(document.fullscreenElement) : true;

  const PORTAL_CATEGORIES = [
    {
      key: "SLM",
      title: "Sumatif Lingkup Materi",
      desc: "Penilaian harian/akhir lingkup materi pembelajaran.",
      icon: "book-open",
      blockCls: "sapa-portal-block-slm"
    },
    {
      key: "STS",
      title: "Sumatif Tengah Semester",
      desc: "Evaluasi capaian pembelajaran tengah semester.",
      icon: "calendar-clock",
      blockCls: "sapa-portal-block-sts"
    },
    {
      key: "SAS",
      title: "Sumatif Akhir Semester",
      desc: "Asesmen sumatif akhir semester seluruh materi.",
      icon: "award",
      blockCls: "sapa-portal-block-sas"
    },
    {
      key: "TAMBAHAN",
      title: "Asesmen Tambahan",
      desc: "Program remedial, pengayaan, dan asesmen khusus.",
      icon: "sparkles",
      blockCls: "sapa-portal-block-tambahan"
    }
  ];

  const categoriesToRender =
    fJenis !== "ALL" ? PORTAL_CATEGORIES.filter((c) => c.key === fJenis) : PORTAL_CATEGORIES;

  const renderAssessmentCard = (a, btnPrimaryCls) => {
    const ses = (state.data.exam_sessions || []).find(
      (s) => String(s.assessment_id) === String(a.id) && String(s.student_id) === String(stu.id)
    );
    const status = ses?.status || "belum";
    const qCount = (state.data.questions || []).filter((q) => String(q.assessment_id) === String(a.id)).length;
    const isOngoing = status === "berlangsung";
    const timing = isOngoing ? resolveExamSessionTiming(stu.id, a, ses) : null;
    const eff = getAssessmentEffectiveStatus(a);
    const cardTheme = getSubjectCardTheme(a.mata_pelajaran || a.mapel_id, subjectsMaster);
    const mapelInfo = normalizeMapelKey(a.mata_pelajaran, subjectsMaster);
    const mapelShort = cardTheme.code || mapelInfo.code || a.mata_pelajaran || "-";
    const semText = normalizeSemester(a.semester) === "GENAP" ? "Genap" : "Ganjil";
    const isScheduledLocked = status !== "selesai" && eff.state === "scheduled";
    const isScheduleExpired = status !== "selesai" && eff.state === "expired";

    const statusBadge =
      status === "selesai"
        ? `<span class="sapa-badge-nowrap px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 text-[10px] font-bold inline-flex items-center gap-1">
            <i data-lucide="check-circle-2" class="w-3 h-3"></i>
            <span>Selesai</span>
          </span>`
        : status === "terkunci_pelanggaran"
        ? `<span class="sapa-badge-nowrap px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 text-[10px] font-bold">Terkunci</span>`
        : isScheduleExpired
        ? `<span class="sapa-badge-nowrap px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 text-[10px] font-bold">Jadwal Berakhir</span>`
        : isScheduledLocked
        ? `<span class="sapa-badge-nowrap px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 text-[10px] font-bold inline-flex items-center gap-1">
            <i data-lucide="clock" class="w-3 h-3"></i>
            <span>Terjadwal</span>
          </span>`
        : isOngoing
        ? `<span class="sapa-badge-nowrap px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 text-[10px] font-bold inline-flex items-center gap-1">
            <span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
            <span>Berlangsung</span>
          </span>`
        : `<span class="sapa-badge-nowrap px-2 py-0.5 rounded-md bg-white/90 text-slate-700 border border-slate-200/80 dark:bg-zinc-800 dark:text-slate-200 dark:border-zinc-700 text-[10px] font-bold">Aktif</span>`;

    return `
      <div class="sapa-portal-card-item sapa-pkt-card ${
        isOngoing && !isScheduleExpired
          ? "ring-2 ring-amber-400/70"
          : status === "selesai"
          ? "opacity-90"
          : ""
      }"
        style="${escapeHtml(cardTheme.cssVars)}"
        ${isScheduledLocked && eff.startMs ? `data-portal-open-at="${eff.startMs}"` : ""}
        ${status !== "selesai" && status !== "terkunci_pelanggaran" && !isScheduleExpired && eff.endMs ? `data-portal-close-at="${eff.endMs}"` : ""}>
        <div class="sapa-pkt-head">
          <div class="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
            <span class="sapa-pkt-badge" title="${escapeHtml(a.mata_pelajaran)}">
              <span class="sapa-pkt-dot"></span>
              <span>${escapeHtml(mapelShort)}</span>
            </span>
            ${statusBadge}
          </div>
          ${renderIlkhoeriDeck({ theme: cardTheme, variant: "mini" })}
          ${renderIlkhoeriLines()}
        </div>

        <div class="sapa-pkt-body">
          <div class="space-y-2">
            <h4 class="text-sm font-extrabold text-slate-900 dark:text-slate-100 leading-snug line-clamp-2">${escapeHtml(a.judul)}</h4>

            <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 font-medium">
              <span>${qCount} Soal</span>
              <span>&bull;</span>
              <span>${a.durasi || 60} Menit</span>
              <span>&bull;</span>
              <span class="sapa-pkt-chip px-1.5 py-0.2 rounded text-[10px] font-semibold">${escapeHtml(semText)}</span>
            </div>

            ${
              eff.hasSchedule
                ? `<div class="sapa-pkt-chip px-2.5 py-1.5 rounded-lg text-[10px] space-y-0.5">
                    ${eff.startIso ? `<div>Buka: <strong>${escapeHtml(formatScheduleShortId(eff.startIso))}</strong></div>` : ""}
                    ${eff.endIso ? `<div>Tutup: <strong>${escapeHtml(formatScheduleShortId(eff.endIso))}</strong></div>` : ""}
                  </div>`
                : ""
            }

            ${
              isOngoing && timing
                ? `<div class="px-2.5 py-1.5 rounded-lg bg-amber-100/85 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-[11px] font-extrabold inline-flex items-center gap-1.5 w-full">
                    <span class="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0"></span>
                    <span data-portal-timer-asm="${a.id}" data-end-ms="${timing.endMs}" data-ses-id="${ses.id}" class="sapa-tabular">
                      Sisa Waktu: ${formatDurationClock(timing.remainingSeconds)}
                    </span>
                  </div>`
                : ""
            }
          </div>

          ${
            status === "selesai"
              ? `<div class="py-2 px-3 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold text-center border border-emerald-200 dark:border-emerald-800">✓ Selesai Dikerjakan</div>`
              : status === "terkunci_pelanggaran"
              ? `<div class="py-2 px-3 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 text-[11px] font-bold text-center border border-rose-200 dark:border-rose-800">Terkunci Pengawas</div>`
              : isScheduleExpired
              ? `<div class="py-2 px-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[11px] font-bold text-center border border-rose-200 dark:border-rose-800">Asesmen Sudah Ditutup</div>`
              : isScheduledLocked
              ? `<button type="button" disabled class="w-full py-2 px-3 rounded-xl bg-blue-100/80 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 text-[11px] font-bold text-center border border-blue-200 dark:border-blue-800 cursor-not-allowed">Belum Dibuka (Terjadwal)</button>`
              : `<button type="button" data-student-start-exam="${a.id}" data-is-resume="${isOngoing ? "1" : "0"}"
                  class="w-full py-2 px-3 rounded-xl ${
                    isOngoing
                      ? "bg-amber-500 hover:bg-amber-600 text-white"
                      : "sapa-pkt-btn-primary"
                  } text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer">
                  <i data-lucide="${isOngoing ? "play-circle" : "arrow-right-circle"}" class="w-3.5 h-3.5"></i>
                  <span>${isOngoing ? "Lanjutkan Ujian" : "Mulai Ujian"}</span>
                </button>`
          }
        </div>
      </div>
    `;
  };

  return `
    <div id="sapa-portal-home" class="min-h-screen bg-[#f6f5f0] p-3 sm:p-5 transition-colors duration-300">
      <div class="max-w-6xl mx-auto space-y-3.5 sapa-page-enter">
        <!-- HEADER PROFIL MURID (Nama, NISN, NIS, Jenis Kelamin, Kelas) -->
        <header class="relative overflow-hidden rounded-2xl sapa-banner-aurora text-white p-4 sm:p-5 shadow-soft border border-blue-700/40">
          <div class="sapa-aurora-orb sapa-aurora-orb-1 pointer-events-none"></div>
          <div class="sapa-aurora-orb sapa-aurora-orb-2 pointer-events-none"></div>

          <div class="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="flex items-center gap-3.5 min-w-0">
              <div class="relative shrink-0">
                ${
                  sanitizeUrl(stu.foto_url)
                    ? `<img src="${escapeHtml(sanitizeUrl(stu.foto_url))}" alt="${escapeHtml(stu.nama_lengkap)}" class="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl object-cover border-2 border-white/30 shadow-md" />`
                    : `<div class="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-blue-400 to-indigo-600 text-white font-extrabold text-base flex items-center justify-center border-2 border-white/30 shadow-md">
                        ${escapeHtml(initials)}
                      </div>`
                }
                <span class="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 ring-2 ring-[#102344]" title="Portal Aktif"></span>
              </div>

              <div class="min-w-0 space-y-1.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="sapa-badge-nowrap px-2 py-0.5 rounded-full bg-white/15 border border-white/20 text-[10px] font-bold uppercase tracking-wider text-blue-100">
                    ${escapeHtml(schoolName)}
                  </span>
                  <span class="sapa-badge-nowrap px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-300/30 text-[10px] font-semibold text-emerald-200 inline-flex items-center gap-1">
                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    <span>Portal CBT</span>
                  </span>
                </div>

                <h1 class="text-lg sm:text-xl font-extrabold tracking-tight text-white truncate">
                  ${escapeHtml(stu.nama_lengkap || "Peserta Ujian")}
                </h1>

                <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-blue-100">
                  <span id="portal-stu-nisn" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 border border-white/15 font-mono font-semibold">
                    <span>NISN: ${escapeHtml(nisnVal || "-")}</span>
                  </span>
                  <span id="portal-stu-nis" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 border border-white/15 font-mono font-semibold">
                    <span>NIS: ${escapeHtml(nisVal || "-")}</span>
                  </span>
                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 border border-white/15 font-semibold">
                    <i data-lucide="user" class="w-3 h-3 text-blue-200"></i>
                    <span>${escapeHtml(jkLabel)}</span>
                  </span>
                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 border border-white/15 font-semibold">
                    <i data-lucide="graduation-cap" class="w-3 h-3 text-blue-200"></i>
                    <span>Kelas ${escapeHtml(kelasClean || "-")}</span>
                  </span>
                </div>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <button type="button" data-set-theme="${state.theme === "dark" ? "light" : "dark"}" aria-label="Ganti Tema Light atau Dark" title="${state.theme === "dark" ? "Beralih ke Light Mode" : "Beralih ke Dark Mode"}"
                class="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 backdrop-blur-xs transition">
                <i data-lucide="${state.theme === "dark" ? "sun" : "moon"}" class="w-3.5 h-3.5 ${state.theme === "dark" ? "text-amber-300" : "text-blue-100"}"></i>
                <span>${state.theme === "dark" ? "Light" : "Dark"}</span>
              </button>
              <button type="button" id="btn-logout-student"
                class="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-600 text-rose-100 hover:text-white border border-rose-400/35 text-xs font-bold inline-flex items-center gap-1.5 transition">
                <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
                <span>Keluar Portal</span>
              </button>
            </div>
          </div>
        </header>

        <!-- BILAH FILTER ASESMEN (TEPAT DI BAWAH HEADER IDENTITAS) -->
        <section class="bg-white rounded-xl border border-slate-200/90 p-2.5 sm:p-3 shadow-2xs">
          <div class="flex flex-wrap items-center gap-2">
            <div class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 px-1">
              <i data-lucide="filter" class="w-3.5 h-3.5 text-blue-600"></i>
              <span>Filter:</span>
            </div>
            <select id="portal-filter-mapel" class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold min-w-[140px]">
              <option value="ALL" ${fMapel === "ALL" ? "selected" : ""}>Semua Mapel</option>
              ${mapelOptions
                .map(
                  (m) =>
                    `<option value="${escapeHtml(m.key)}" ${fMapel === m.key ? "selected" : ""}>${escapeHtml(m.code)}${
                      m.name && m.name.toUpperCase() !== m.code.toUpperCase() ? ` — ${escapeHtml(m.name)}` : ""
                    }</option>`
                )
                .join("")}
            </select>
            <select id="portal-filter-semester" class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold">
              <option value="ALL" ${fSem === "ALL" ? "selected" : ""}>Semua Semester</option>
              <option value="GANJIL" ${fSem === "GANJIL" ? "selected" : ""}>Ganjil</option>
              <option value="GENAP" ${fSem === "GENAP" ? "selected" : ""}>Genap</option>
            </select>
            <select id="portal-filter-jenis" class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold">
              <option value="ALL" ${fJenis === "ALL" ? "selected" : ""}>Semua Jenis Asesmen</option>
              <option value="SLM" ${fJenis === "SLM" ? "selected" : ""}>Sumatif Lingkup Materi</option>
              <option value="STS" ${fJenis === "STS" ? "selected" : ""}>Sumatif Tengah Semester</option>
              <option value="SAS" ${fJenis === "SAS" ? "selected" : ""}>Sumatif Akhir Semester</option>
              <option value="TAMBAHAN" ${fJenis === "TAMBAHAN" ? "selected" : ""}>Asesmen Tambahan</option>
            </select>
            ${
              hasActiveFilter
                ? `<button type="button" id="btn-portal-reset-filter" class="h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1 transition">
                    <i data-lucide="rotate-ccw" class="w-3 h-3"></i>
                    <span>Reset Filter</span>
                  </button>`
                : ""
            }
          </div>
        </section>

        <!-- BANNER PENGINGAT LAYAR PENUH HALUS (HANYA TAMPIL JIKA BELUM FULLSCREEN) -->
        <div id="portal-fullscreen-reminder" class="${isFullscreenNow ? "hidden" : ""} rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-xs text-amber-900">
            <i data-lucide="maximize" class="w-3.5 h-3.5 text-amber-600 shrink-0"></i>
            <span>Gunakan tampilan <strong>Layar Penuh (Fullscreen)</strong> untuk kesiapan ujian CBT.</span>
          </div>
          <button type="button" id="btn-portal-reenter-fullscreen"
            class="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition">
            Aktifkan Layar Penuh
          </button>
        </div>

        <!-- RINGKASAN STATUS COMPACT -->
        <section class="grid grid-cols-3 gap-2.5 sm:gap-3">
          <div class="bg-white rounded-xl px-3.5 py-2.5 border border-slate-200/90 shadow-2xs flex items-center justify-between gap-2">
            <div>
              <div class="text-[11px] font-semibold text-slate-500">Tersedia</div>
              <div class="flex items-baseline gap-1.5">
                <span id="portal-stat-total" class="text-lg sm:text-xl font-extrabold text-[#0B192C] sapa-tabular leading-tight">${myAssessments.length}</span>
                ${hasActiveFilter ? `<span class="text-[10px] text-slate-400">dari ${allMyAssessments.length} total</span>` : ""}
              </div>
            </div>
            <div class="w-8 h-8 rounded-lg bg-blue-50 text-[#2563EB] flex items-center justify-center shrink-0">
              <i data-lucide="book-open-check" class="w-4 h-4"></i>
            </div>
          </div>
          <div class="bg-white rounded-xl px-3.5 py-2.5 border border-slate-200/90 shadow-2xs flex items-center justify-between gap-2">
            <div>
              <div class="text-[11px] font-semibold text-slate-500">Berlangsung</div>
              <div class="flex items-baseline gap-1.5">
                <span id="portal-stat-ongoing" class="text-lg sm:text-xl font-extrabold text-amber-600 sapa-tabular leading-tight">${ongoingCount}</span>
                ${hasActiveFilter ? `<span class="text-[10px] text-slate-400">dari ${totalOngoingCount} total</span>` : ""}
              </div>
            </div>
            <div class="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <i data-lucide="clock" class="w-4 h-4"></i>
            </div>
          </div>
          <div class="bg-white rounded-xl px-3.5 py-2.5 border border-slate-200/90 shadow-2xs flex items-center justify-between gap-2">
            <div>
              <div class="text-[11px] font-semibold text-slate-500">Selesai</div>
              <div class="flex items-baseline gap-1.5">
                <span id="portal-stat-done" class="text-lg sm:text-xl font-extrabold text-emerald-600 sapa-tabular leading-tight">${doneCount}</span>
                ${hasActiveFilter ? `<span class="text-[10px] text-slate-400">dari ${totalDoneCount} total</span>` : ""}
              </div>
            </div>
            <div class="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <i data-lucide="check-circle-2" class="w-4 h-4"></i>
            </div>
          </div>
        </section>

        <!-- DAFTAR ASESMEN AKTIF (4 BLOK KATEGORI BERWARNA) -->
        <section class="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-[#0B192C]">Daftar Asesmen Aktif Kelas ${escapeHtml(kelasClean || "-")}</h2>
              <p class="text-[11px] sm:text-xs text-slate-500">Dikelompokkan per jenis asesmen; ujian berlangsung &amp; aktif tampil paling atas.</p>
            </div>
            <div class="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1.5">
              <i data-lucide="shield-check" class="w-3.5 h-3.5 text-emerald-600"></i>
              <span>Mode CBT Terawasi</span>
            </div>
          </div>

          ${
            allMyAssessments.length === 0
              ? `<div class="py-10 text-center text-sm text-slate-400 border border-dashed border-slate-200 rounded-2xl">Belum ada asesmen aktif untuk kelas Anda.</div>`
              : myAssessments.length === 0
              ? `<div class="py-10 px-4 text-center space-y-3 border border-dashed border-slate-200 rounded-2xl">
                  <div class="text-sm font-semibold text-slate-600 dark:text-slate-300">Tidak ada asesmen yang cocok dengan filter yang dipilih.</div>
                  <button type="button" id="btn-portal-show-all" class="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition">
                    <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i>
                    <span>Tampilkan Semua Asesmen</span>
                  </button>
                </div>`
              : `<div class="space-y-4">
                  ${categoriesToRender
                    .map((cat) => {
                      const items = myAssessments.filter(
                        (a) => normalizeAssessmentCategoryKey(a.jenis_sumatif) === cat.key
                      );
                      return `
                        <div data-portal-cat-block="${cat.key}" class="sapa-portal-block ${cat.blockCls}">
                          <div class="sapa-portal-block-head px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div class="flex items-center gap-2 min-w-0">
                              <i data-lucide="${cat.icon}" class="w-4 h-4 shrink-0"></i>
                              <div class="min-w-0">
                                <h3 class="text-xs sm:text-sm font-extrabold leading-tight">${escapeHtml(cat.title)}</h3>
                                <p class="text-[11px] opacity-80 truncate">${escapeHtml(cat.desc)}</p>
                              </div>
                            </div>
                            <span class="px-2 py-0.5 rounded-full bg-white/75 dark:bg-slate-900/50 text-[11px] font-extrabold shrink-0">
                              ${items.length} Asesmen
                            </span>
                          </div>
                          ${
                            items.length === 0
                              ? `<div class="px-3.5 py-2 text-[11px] opacity-75 italic">Belum ada asesmen aktif pada kategori ini.</div>`
                              : `<div class="p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                                  ${items.map((a) => renderAssessmentCard(a, "sapa-portal-btn-primary")).join("")}
                                </div>`
                          }
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>
      </div>
    </div>
    ${renderStudentExamModals()}
  `;
}

function renderFocusExamScreen() {
  const ex = state._activeExam;
  const q = ex.questions[ex.currentIndex];
  const badge = formatQuestionTypeBadge(q.tipe);
  const meta = parseStructuredOptions(q);
  const ans = ex.answers[q.id];
  const tipe = String(q.tipe || "PG").toUpperCase();

  return `
    <div class="min-h-screen bg-[#f6f5f0] flex flex-col sapa-page-enter transition-colors duration-300">
      <header class="sticky top-0 z-30 bg-[#0B192C] text-white px-4 sm:px-6 py-3 flex items-center justify-between gap-3 shadow-md">
        <div class="min-w-0">
          <div class="text-[11px] text-blue-300 font-semibold truncate">${escapeHtml(ex.assessment.mata_pelajaran)}</div>
          <div class="text-sm font-extrabold truncate">${escapeHtml(ex.assessment.judul)}</div>
        </div>
        <div class="flex items-center gap-2 sm:gap-3 shrink-0">
          <button type="button" data-set-theme="${state.theme === "dark" ? "light" : "dark"}" aria-label="Ganti Tema Light atau Dark" title="${state.theme === "dark" ? "Beralih ke Light Mode" : "Beralih ke Dark Mode"}"
            class="min-h-[34px] px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 transition">
            <i data-lucide="${state.theme === "dark" ? "sun" : "moon"}" class="w-3.5 h-3.5 ${state.theme === "dark" ? "text-amber-300" : "text-blue-200"}"></i>
            <span class="hidden sm:inline">${state.theme === "dark" ? "Light" : "Dark"}</span>
          </button>
          <div class="px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs font-mono font-bold">
            ⏱ <span id="exam-timer-display">${formatDurationClock(ex.remainingSeconds)}</span>
          </div>
          <div class="hidden sm:block px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-200 text-xs font-bold">
            Pelanggaran: ${ex.violations}/${MAX_EXAM_VIOLATIONS}
          </div>
        </div>
      </header>

      <div id="sapa-exam-time-toast" class="fixed top-[66px] left-1/2 -translate-x-1/2 z-40 max-w-lg w-[92vw] pointer-events-none opacity-0 transition-all duration-300"></div>

      <div class="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 ${
        state._violationModal?.open ? "opacity-0 invisible pointer-events-none select-none" : ""
      }" ${state._violationModal?.open ? 'style="visibility:hidden;opacity:0;" aria-hidden="true"' : ""}>
        <div class="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5 flex flex-col justify-between">
          <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-100 pb-3">
              <div class="flex items-center gap-2">
                <span class="px-3 py-1 rounded-xl bg-[#0B192C] text-white text-xs font-extrabold">Soal No. ${ex.currentIndex + 1}</span>
                <span class="px-2.5 py-1 rounded-lg border text-[11px] font-bold ${badge.cls}">${badge.label}</span>
              </div>
              <span class="text-[11px] font-semibold text-slate-400">${ex.currentIndex + 1} / ${ex.questions.length}</span>
            </div>

            ${(() => {
              const hasStimText = hasMeaningfulHtmlContent(q.stimulus_bacaan);
              const hasStimImg = Boolean(String(q.stimulus_img_url || "").trim());
              if (!hasStimText && !hasStimImg) return "";
              return `<div class="sapa-exam-stimulus p-4 rounded-2xl bg-blue-50/60 border border-blue-100 text-sm text-slate-800 space-y-2">
                ${hasStimText ? `<div>${sanitizeRichHtml(q.stimulus_bacaan)}</div>` : ""}
                ${hasStimImg && sanitizeUrl(q.stimulus_img_url) ? `<img src="${escapeHtml(sanitizeUrl(q.stimulus_img_url))}" class="max-h-60 rounded-xl border border-slate-200" />` : ""}
              </div>`;
            })()}

            <div class="sapa-exam-question-text text-sm sm:text-base text-slate-900 leading-relaxed">${sanitizeRichHtml(q.pertanyaan || "")}</div>
            ${sanitizeUrl(q.gambar_url) ? `<img src="${escapeHtml(sanitizeUrl(q.gambar_url))}" class="max-h-64 rounded-xl border border-slate-200" />` : ""}

            <div class="sapa-exam-options pt-2 space-y-2.5">
              ${renderExamQuestionInput(q, tipe, meta, ans)}
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-100">
            <button type="button" id="btn-exam-prev" ${ex.currentIndex === 0 ? "disabled" : ""}
              class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 text-xs font-bold">
              ← Sebelumnya
            </button>
            <label class="px-4 py-2.5 rounded-xl border text-xs font-bold cursor-pointer inline-flex items-center gap-2 transition ${
              ex.doubtful[q.id]
                ? "bg-amber-400 text-slate-950 border-amber-500 shadow-xs"
                : "bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300"
            }">
              <input type="checkbox" id="chk-exam-doubtful" ${ex.doubtful[q.id] ? "checked" : ""} class="rounded border-amber-400 text-amber-600" />
              <span>Ragu-ragu</span>
            </label>
            ${
              ex.currentIndex < ex.questions.length - 1
                ? `<button type="button" id="btn-exam-next" class="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">
                    Selanjutnya →
                  </button>`
                : `<button type="button" id="btn-exam-finish" class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
                    Kumpulkan Jawaban ✓
                  </button>`
            }
          </div>
        </div>

        <aside class="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 h-fit">
          <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">Navigasi Nomor Soal</h3>
          <div class="grid grid-cols-5 gap-2">
            ${ex.questions
              .map((item, i) => {
                const isCur = i === ex.currentIndex;
                const isDoubt = Boolean(ex.doubtful[item.id]);
                const val = ex.answers[item.id];
                const isAns = val !== undefined && val !== null && val !== "" && !(Array.isArray(val) && val.length === 0);
                let cls = "bg-slate-100 text-slate-700 border-slate-200";
                if (isDoubt) cls = "bg-amber-400 text-slate-950 border-amber-500";
                else if (isAns) cls = "bg-emerald-600 text-white border-emerald-600";
                if (isCur) cls += " ring-2 ring-[#2563EB] ring-offset-1";
                const btnTitle = isDoubt && isAns
                  ? "Sudah dijawab (Ditandai Ragu-ragu)"
                  : isDoubt
                  ? "Ditandai Ragu-ragu (Belum dijawab)"
                  : isAns
                  ? "Sudah dijawab"
                  : "Belum dijawab";
                return `<button type="button" data-exam-jump="${i}" title="${btnTitle}" class="relative h-10 rounded-xl border text-xs font-extrabold ${cls}">
                  ${i + 1}
                  ${isDoubt && isAns ? `<span class="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-600" title="Jawaban tersimpan"></span>` : ""}
                </button>`;
              })
              .join("")}
          </div>
          <button type="button" id="btn-exam-finish-side" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
            Selesai &amp; Kumpulkan
          </button>
        </aside>
      </div>
    </div>
  `;
}

function renderExamQuestionInput(q, tipe, meta, ans) {
  if (tipe === "PG" || tipe === "PGK") {
    const selectedArr = Array.isArray(ans) ? ans : ans ? String(ans).split(",") : [];
    return ["A", "B", "C", "D"]
      .map((opt) => {
        const txt = q[`opsi_${opt.toLowerCase()}`];
        const img = sanitizeUrl(q[`opsi_img_${opt.toLowerCase()}`]);
        if (!txt && !img) return "";
        const isChecked = tipe === "PG" ? String(ans || "") === opt : selectedArr.includes(opt);
        return `
          <label class="flex items-start gap-3 p-3.5 rounded-2xl border cursor-pointer transition ${
            isChecked ? "bg-blue-50 border-[#2563EB] text-[#0B192C]" : "bg-white border-slate-200 hover:bg-slate-50"
          }">
            <input type="${tipe === "PG" ? "radio" : "checkbox"}" name="exam-ans-${q.id}" data-exam-opt="${opt}" ${isChecked ? "checked" : ""} class="mt-0.5" />
            <div class="text-sm space-y-1.5">
              <div><strong class="mr-1.5">${opt}.</strong> ${escapeHtml(txt || "")}</div>
              ${img ? `<img src="${escapeHtml(img)}" class="max-h-28 rounded-lg border border-slate-200" />` : ""}
            </div>
          </label>`;
      })
      .join("");
  }

  if (tipe === "BS") {
    const items = Array.isArray(meta.bsItems) && meta.bsItems.length > 0 ? meta.bsItems : [{ pernyataan: "Pernyataan sesuai soal di atas" }];
    const ansObj = typeof ans === "object" && ans !== null ? ans : {};
    return items
      .map((st, idx) => {
        const val = items.length === 1 && typeof ans === "string" ? ans : ansObj[idx] || "";
        return `
          <div class="p-3.5 rounded-2xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="text-sm font-medium text-slate-800">${idx + 1}. ${escapeHtml(st.pernyataan)}</div>
            <div class="flex gap-2 shrink-0">
              <button type="button" data-exam-bs-idx="${idx}" data-exam-bs-val="B" class="px-4 py-1.5 rounded-xl text-xs font-bold border ${
                val === "B" ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-slate-700 border-slate-300"
              }">Benar</button>
              <button type="button" data-exam-bs-idx="${idx}" data-exam-bs-val="S" class="px-4 py-1.5 rounded-xl text-xs font-bold border ${
                val === "S" ? "bg-rose-600 text-white border-rose-600" : "bg-white text-slate-700 border-slate-300"
              }">Salah</button>
            </div>
          </div>`;
      })
      .join("");
  }

  if (tipe === "ISIAN" || tipe === "URAIAN") {
    return `
      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1.5">${
          tipe === "URAIAN" ? "Ketik Jawaban Uraian Anda:" : "Ketik Jawaban Singkat Anda:"
        }</label>
        ${
          tipe === "URAIAN"
            ? `<textarea id="input-exam-isian" rows="4" placeholder="Tulis jawaban uraian di sini..."
                class="w-full px-4 py-3 rounded-xl border border-slate-300 text-sm font-semibold focus:outline-none focus:border-[#2563EB]">${escapeHtml(ans || "")}</textarea>`
            : `<input type="text" id="input-exam-isian" value="${escapeHtml(ans || "")}" placeholder="Tulis jawaban di sini..."
                class="w-full px-4 py-3 rounded-xl border border-slate-300 text-sm font-semibold focus:outline-none focus:border-[#2563EB]" />`
        }
      </div>
    `;
  }

  if (tipe === "JODOH") {
    const pairs = Array.isArray(meta.jodohItems) ? meta.jodohItems : [];
    const ansObj = typeof ans === "object" && ans !== null ? ans : {};
    const ex = state._activeExam;
    if (ex && !ex.jodohShuffledRight[q.id]) {
      const pool = pairs
        .filter((p) => String(p.kanan || "").trim())
        .map((p) => ({ value: p.kanan, img: p.kananImg || "" }));
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      ex.jodohShuffledRight[q.id] = pool;
    }
    const rightChoices = (ex?.jodohShuffledRight?.[q.id] || pairs.map((p) => ({ value: p.kanan, img: p.kananImg || "" }))).filter((r) => r.value);
    const pairColors = ["#2563EB", "#10B981", "#F59E0B", "#EC4899", "#8B5CF6", "#06B6D4"];
    const selLeft = ex?.jodohSelectedLeft;
    const selRight = ex?.jodohSelectedRight;

    const getColorForLeft = (lIdx) => pairColors[lIdx % pairColors.length];
    const pairedLeftForRight = (rVal) => {
      const found = Object.entries(ansObj).find(([, v]) => String(v) === String(rVal));
      return found ? Number(found[0]) : -1;
    };

    return `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="text-slate-500 font-medium">Klik item di <strong>Kolom Kiri</strong> lalu klik pasangannya di <strong>Kolom Kanan</strong> untuk menarik garis.</span>
          <button type="button" id="btn-reset-jodoh-all" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[11px] font-bold inline-flex items-center gap-1 transition">
            <i data-lucide="rotate-ccw" class="w-3 h-3"></i>
            <span>Reset Semua Pasangan</span>
          </button>
        </div>

        <div id="exam-jodoh-board" class="relative grid grid-cols-2 gap-8 sm:gap-14 items-start py-2">
          <svg id="exam-jodoh-svg" class="absolute inset-0 w-full h-full pointer-events-none z-10"></svg>

          <!-- KOLOM KIRI -->
          <div class="space-y-2.5 relative z-20">
            <div class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 px-1">Pernyataan (Kiri)</div>
            ${pairs
              .map((p, idx) => {
                const isPaired = Boolean(ansObj[idx]);
                const isSel = selLeft === idx;
                const color = getColorForLeft(idx);
                return `
                  <div class="relative flex items-center">
                    <button type="button" data-jodoh-left-idx="${idx}"
                      style="${isPaired ? `border-color:${color};` : ""}"
                      class="w-full text-left p-3 pr-5 rounded-xl border text-xs sm:text-sm font-semibold transition flex flex-col gap-1.5 ${
                        isSel
                          ? "bg-blue-50 border-[#2563EB] ring-2 ring-[#2563EB]/30"
                          : isPaired
                          ? "bg-white border-2 shadow-2xs"
                          : "bg-white border-slate-200 hover:border-blue-300"
                      }">
                      <div class="flex items-start justify-between gap-2">
                        <span>${idx + 1}. ${escapeHtml(p.kiri)}</span>
                        ${
                          isPaired
                            ? `<span data-jodoh-unlink-idx="${idx}" title="Lepas pasangan" class="shrink-0 w-5 h-5 rounded-full bg-rose-100 hover:bg-rose-600 text-rose-700 hover:text-white text-[11px] font-extrabold inline-flex items-center justify-center cursor-pointer">×</span>`
                            : ""
                        }
                      </div>
                      ${sanitizeUrl(p.kiriImg) ? `<img src="${escapeHtml(sanitizeUrl(p.kiriImg))}" class="max-h-20 rounded-lg border border-slate-200" />` : ""}
                    </button>
                    <span data-jodoh-left-dot="${idx}"
                      style="background-color:${isPaired || isSel ? color : "#cbd5e1"};"
                      class="w-3.5 h-3.5 rounded-full border-2 border-white shadow-xs -ml-2 shrink-0 z-30"></span>
                  </div>
                `;
              })
              .join("")}
          </div>

          <!-- KOLOM KANAN -->
          <div class="space-y-2.5 relative z-20">
            <div class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 px-1 text-right">Pasangan (Kanan)</div>
            ${rightChoices
              .map((r) => {
                const pairedIdx = pairedLeftForRight(r.value);
                const isPaired = pairedIdx >= 0;
                const isSel = selRight === r.value;
                const color = isPaired ? getColorForLeft(pairedIdx) : "#2563EB";
                return `
                  <div class="relative flex items-center">
                    <span data-jodoh-right-dot="${escapeHtml(r.value)}"
                      style="background-color:${isPaired || isSel ? color : "#cbd5e1"};"
                      class="w-3.5 h-3.5 rounded-full border-2 border-white shadow-xs -mr-2 shrink-0 z-30"></span>
                    <button type="button" data-jodoh-right-val="${escapeHtml(r.value)}"
                      style="${isPaired ? `border-color:${color};` : ""}"
                      class="w-full text-left p-3 pl-5 rounded-xl border text-xs sm:text-sm font-semibold transition flex flex-col gap-1.5 ${
                        isSel
                          ? "bg-blue-50 border-[#2563EB] ring-2 ring-[#2563EB]/30"
                          : isPaired
                          ? "bg-white border-2 shadow-2xs"
                          : "bg-white border-slate-200 hover:border-blue-300"
                      }">
                      <span>${escapeHtml(r.value)}</span>
                      ${sanitizeUrl(r.img) ? `<img src="${escapeHtml(sanitizeUrl(r.img))}" class="max-h-20 rounded-lg border border-slate-200" />` : ""}
                    </button>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;
  }

  return "";
}

function renderStudentExamModals() {
  let html = "";

  if (state._preExamPrayerModal?.open) {
    const pm = state._preExamPrayerModal;
    html += `
      <div id="modal-pre-exam-backdrop" class="fixed inset-0 z-[100050] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 pointer-events-auto">
        <div class="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-center pointer-events-auto relative z-10">
          <div class="w-12 h-12 rounded-2xl bg-blue-50 text-[#2563EB] flex items-center justify-center mx-auto">
            <i data-lucide="book-open-check" class="w-6 h-6"></i>
          </div>
          <h3 class="text-lg font-extrabold text-[#0B192C]">${pm.isResume ? "Lanjutkan Asesmen" : "Persiapan & Doa Sebelum Ujian"}</h3>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            <strong>${escapeHtml(pm.title)}</strong> (${escapeHtml(pm.mapel)}) &bull; Durasi ${pm.durasi} menit.<br/>
            Berdoalah sebelum memulai dan kerjakan dengan jujur dalam mode layar penuh.
          </p>
          <div class="flex gap-2.5 pt-2">
            <button type="button" id="btn-cancel-pre-exam" class="flex-1 min-h-[44px] py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer pointer-events-auto transition">Batal</button>
            <button type="button" id="btn-confirm-pre-exam" class="flex-1 min-h-[44px] py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer pointer-events-auto shadow-xs transition">
              ${pm.isResume ? "Lanjutkan" : "Mulai Sekarang"}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  if (state._submitConfirmOpen && state._activeExam) {
    const ex = state._activeExam;
    const isDark =
      state.theme === "dark" ||
      (typeof document !== "undefined" && document.body.classList.contains("sapa-dark"));
    const sum = getExamAnswerSummary(ex.questions, ex.answers, ex.doubtful);
    const hasPending = sum.belumDijawab > 0 || sum.raguRagu > 0;

    const raguEmptyNote =
      sum.raguKosong > 0
        ? ` (termasuk <strong>${sum.raguKosong} soal ragu-ragu yang belum dipilih jawaban</strong>)`
        : "";

    let noticeHtml = "";
    let noticeStyle = "";
    if (sum.belumDijawab > 0 && sum.raguRagu > 0) {
      noticeStyle = isDark
        ? "background:#2F1E12;border:1px solid #92400E;color:#FDE68A;"
        : "background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;";
      noticeHtml = `Perhatian: masih ada <strong>${sum.belumDijawab} soal belum dijawab</strong>, <strong>${sum.raguRagu} soal masih ragu-ragu</strong>${raguEmptyNote}, dan <strong>${sum.sudahDijawab} soal sudah dijawab</strong>. Periksa kembali sebelum mengumpulkan.`;
    } else if (sum.belumDijawab > 0) {
      noticeStyle = isDark
        ? "background:#3B181A;border:1px solid #991B1B;color:#FECACA;"
        : "background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;";
      noticeHtml = `Perhatian: masih ada <strong>${sum.belumDijawab} soal belum dijawab</strong> dan <strong>${sum.sudahDijawab} soal sudah dijawab</strong>. Sebaiknya lengkapi dulu sebelum mengumpulkan.`;
    } else if (sum.raguRagu > 0) {
      noticeStyle = isDark
        ? "background:#33260F;border:1px solid #92400E;color:#FDE68A;"
        : "background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;";
      noticeHtml = `Perhatian: semua soal sudah dibuka, namun masih ada <strong>${sum.raguRagu} soal masih ragu-ragu</strong>${raguEmptyNote} dan <strong>${sum.sudahDijawab} soal sudah dijawab</strong>. Pastikan kembali jawabanmu.`;
    } else {
      noticeStyle = isDark
        ? "background:#0E2D23;border:1px solid #047857;color:#A7F3D0;"
        : "background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;";
      noticeHtml = `Hebat! Semua <strong>${sum.sudahDijawab} soal sudah dijawab</strong> dan tidak ada soal yang ragu-ragu.`;
    }

    const cardBg = isDark ? "background:#1E293B;color:#F8FAFC;border:1px solid #334155;" : "background:#FFFFFF;color:#0F172A;border:1px solid #E2E8F0;";
    const subColor = isDark ? "color:#CBD5E1;" : "color:#475569;";
    const statDoneStyle = isDark ? "background:#0E2D23;color:#6EE7B7;border:1px solid #065F46;" : "background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;";
    const statRaguStyle = isDark ? "background:#33260F;color:#FCD34D;border:1px solid #92400E;" : "background:#FFFBEB;color:#92400E;border:1px solid #FDE68A;";
    const statBelumStyle = isDark ? "background:#3B181A;color:#FCA5A5;border:1px solid #991B1B;" : "background:#FEF2F2;color:#991B1B;border:1px solid #FECACA;";
    const cancelBtnStyle = isDark ? "background:#334155;color:#F8FAFC;" : "background:#F1F5F9;color:#0F172A;";
    const confirmBtnStyle = hasPending ? "background:#B45309;color:#FFFFFF;" : "background:#047857;color:#FFFFFF;";

    const chipBelumStyle = isDark ? "background:#451A1D;color:#FCA5A5;border:1px solid #991B1B;" : "background:#FEE2E2;color:#991B1B;border:1px solid #FECACA;";
    const chipRaguStyle = isDark ? "background:#422E0D;color:#FCD34D;border:1px solid #92400E;" : "background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;";

    html += `
      <div id="modal-submit-confirm-backdrop" class="fixed inset-0 z-[100030] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3">
        <div role="dialog" aria-modal="true" aria-labelledby="submit-confirm-title"
          class="rounded-2xl max-w-md w-[calc(100%-24px)] max-h-[85vh] overflow-y-auto p-5 space-y-3.5 shadow-2xl"
          style="${cardBg}">
          <div class="flex items-start justify-between gap-2">
            <h3 id="submit-confirm-title" class="text-base font-extrabold leading-snug" style="color:${isDark ? "#F8FAFC" : "#0F172A"}">Kumpulkan Jawaban Ujian?</h3>
            <span class="text-[11px] font-bold px-2 py-0.5 rounded-md shrink-0" style="${isDark ? "background:#334155;color:#E2E8F0;" : "background:#F1F5F9;color:#334155;"}">${sum.totalSoal} Soal</span>
          </div>

          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="rounded-xl p-2" style="${statDoneStyle}">
              <div class="text-lg font-extrabold leading-tight sapa-tabular" id="submit-stat-done">${sum.sudahDijawab}</div>
              <div class="text-[10px] font-bold mt-0.5">Sudah Dijawab</div>
            </div>
            <div class="rounded-xl p-2" style="${statRaguStyle}">
              <div class="text-lg font-extrabold leading-tight sapa-tabular" id="submit-stat-ragu">${sum.raguRagu}</div>
              <div class="text-[10px] font-bold mt-0.5">Ragu-ragu</div>
            </div>
            <div class="rounded-xl p-2" style="${statBelumStyle}">
              <div class="text-lg font-extrabold leading-tight sapa-tabular" id="submit-stat-belum">${sum.belumDijawab}</div>
              <div class="text-[10px] font-bold mt-0.5">Belum Dijawab</div>
            </div>
          </div>

          <div id="submit-confirm-notice" class="rounded-xl p-3 text-xs leading-relaxed" style="${noticeStyle}">
            ${noticeHtml}
          </div>

          ${
            sum.belumList.length > 0 || sum.raguList.length > 0
              ? `<div class="space-y-2 max-h-24 overflow-y-auto pr-1">
                  ${
                    sum.raguList.length > 0
                      ? `<div class="flex flex-wrap items-center gap-1.5">
                          <span class="text-[11px] font-bold mr-0.5" style="${subColor}">Ragu-ragu:</span>
                          ${sum.raguList
                            .map(
                              (no) =>
                                `<button type="button" data-submit-jump="${no - 1}" title="Buka Soal No. ${no}" class="px-2 py-0.5 rounded-md text-[11px] font-extrabold cursor-pointer transition hover:opacity-85" style="${chipRaguStyle}">${no}</button>`
                            )
                            .join("")}
                        </div>`
                      : ""
                  }
                  ${
                    sum.belumList.length > 0
                      ? `<div class="flex flex-wrap items-center gap-1.5">
                          <span class="text-[11px] font-bold mr-0.5" style="${subColor}">Belum dijawab:</span>
                          ${sum.belumList
                            .map(
                              (no) =>
                                `<button type="button" data-submit-jump="${no - 1}" title="Buka Soal No. ${no}" class="px-2 py-0.5 rounded-md text-[11px] font-extrabold cursor-pointer transition hover:opacity-85" style="${chipBelumStyle}">${no}</button>`
                            )
                            .join("")}
                        </div>`
                      : ""
                  }
                </div>`
              : ""
          }

          <p class="text-[11px] font-medium" style="${subColor}">Setelah dikumpulkan, ujian tidak dapat diulang.</p>

          <div class="flex justify-end gap-2 pt-1">
            <button type="button" id="btn-cancel-submit-exam" class="px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition hover:opacity-90" style="${cancelBtnStyle}">Periksa Lagi</button>
            <button type="button" id="btn-confirm-submit-exam" class="px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition hover:opacity-90" style="${confirmBtnStyle}">Ya, Kumpulkan</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state._violationModal?.open) {
    const vm = state._violationModal;
    html += `
      <div class="fixed inset-0 z-[100040] bg-[#090d16] flex items-center justify-center p-4">
        <div class="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 space-y-4 shadow-2xl border-2 border-rose-500 text-center">
          <div class="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
            <i data-lucide="shield-alert" class="w-6 h-6"></i>
          </div>
          <h3 class="text-base sm:text-lg font-extrabold text-rose-700">Peringatan Fokus Ujian (${vm.count}/${vm.max})</h3>
          <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">${escapeHtml(vm.reason)} pada ${escapeHtml(vm.timestamp)}.<br/>Soal disembunyikan demi keamanan ujian. Tetap berada di layar penuh ujian.</p>
          <button type="button" id="btn-ack-violation" class="w-full py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-bold shadow-sm transition">Kembali ke Ujian</button>
        </div>
      </div>
    `;
  }

  if (state._postExamThanksModal?.open) {
    const tm = state._postExamThanksModal;
    html += `
      <div id="modal-post-exam-backdrop" class="fixed inset-0 z-[100060] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 pointer-events-auto">
        <div class="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl text-center pointer-events-auto relative z-10">
          <div class="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
            <i data-lucide="check-circle-2" class="w-7 h-7"></i>
          </div>
          <h3 class="text-lg font-extrabold text-[#0B192C]">Ujian Telah Diselesaikan</h3>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Terima kasih! Jawaban Anda untuk <strong>${escapeHtml(tm.title)}</strong> (${escapeHtml(tm.mapel)}) telah berhasil dikumpulkan${
              tm.isScheduleClosed
                ? " secara otomatis karena waktu jadwal asesmen telah berakhir"
                : tm.isAutoTimeout
                ? " secara otomatis karena waktu habis"
                : ""
            }.
          </p>
          <button type="button" id="btn-close-post-exam" class="w-full min-h-[44px] py-2.5 rounded-xl bg-[#0B192C] hover:bg-[#2563EB] text-white text-xs font-bold cursor-pointer pointer-events-auto relative z-10 transition">Kembali ke Portal Murid</button>
        </div>
      </div>
    `;
  }

  return html;
}

export function bindStudentPortalEvents() {
  if (!state._activeExam && state.session?.role === "student") {
    startPortalTimersAndFullscreenGuard();
    document.getElementById("sapa-portal-home")?.addEventListener("click", (e) => {
      if (e.target.closest("#btn-logout-student")) return;
      if (!document.fullscreenElement) {
        enterExamFullscreenSafe();
      }
    });
  }

  document.querySelectorAll("[data-set-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextTheme = btn.getAttribute("data-set-theme") === "dark" ? "dark" : "light";
      state.theme = nextTheme;
      localStorage.setItem(storageKey("theme_v1"), nextTheme);
      document.body.classList.toggle("sapa-dark", nextTheme === "dark");
      triggerRender();
    });
  });

  document.getElementById("portal-filter-mapel")?.addEventListener("change", (e) => {
    state.filters.portalMapel = e.target.value;
    triggerRender();
  });
  document.getElementById("portal-filter-semester")?.addEventListener("change", (e) => {
    state.filters.portalSemester = e.target.value;
    triggerRender();
  });
  document.getElementById("portal-filter-jenis")?.addEventListener("change", (e) => {
    state.filters.portalJenis = e.target.value;
    triggerRender();
  });
  const resetPortalFilters = () => {
    state.filters.portalMapel = "ALL";
    state.filters.portalSemester = "ALL";
    state.filters.portalJenis = "ALL";
    triggerRender();
  };
  document.getElementById("btn-portal-reset-filter")?.addEventListener("click", resetPortalFilters);
  document.getElementById("btn-portal-show-all")?.addEventListener("click", resetPortalFilters);

  document.getElementById("btn-portal-reenter-fullscreen")?.addEventListener("click", async () => {
    await enterExamFullscreenSafe();
    const reminder = document.getElementById("portal-fullscreen-reminder");
    if (reminder && document.fullscreenElement) reminder.classList.add("hidden");
  });

  document.getElementById("btn-logout-student")?.addEventListener("click", () => {
    stopPortalTimersAndGuards();
    stopExamTimersAndListeners();
    exitExamFullscreenSafe();
    logoutSession(false);
  });

  document.querySelectorAll("[data-student-start-exam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-student-start-exam");
      const asm = state.data.assessments.find((a) => String(a.id) === String(id));
      if (!asm) return;
      state._preExamPrayerModal = {
        open: true,
        assessmentId: asm.id,
        title: asm.judul,
        mapel: asm.mata_pelajaran,
        durasi: asm.durasi || 60,
        isResume: btn.getAttribute("data-is-resume") === "1"
      };
      triggerRender();
    });
  });

  document.getElementById("btn-cancel-pre-exam")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state._preExamPrayerModal = { open: false, assessmentId: "", title: "", mapel: "", durasi: 60, isResume: false };
    triggerRender();
  });

  document.getElementById("btn-confirm-pre-exam")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const id = state._preExamPrayerModal.assessmentId;
    state._preExamPrayerModal = { open: false, assessmentId: "", title: "", mapel: "", durasi: 60, isResume: false };
    try {
      await startOrResumeStudentExam(id);
    } catch (err) {
      state._activeExam = null;
      showToast("Gagal membuka halaman ujian: " + (err?.message || "Kesalahan sistem"), "error");
      triggerRender();
    }
  });

  const closePostExamModal = (e) => {
    if (e) e.stopPropagation();
    state._postExamThanksModal = { open: false, title: "", mapel: "", isAutoTimeout: false, isScheduleClosed: false };
    state._activeExam = null;
    state._submitConfirmOpen = false;
    state._preExamPrayerModal = { open: false, assessmentId: "", title: "", mapel: "", durasi: 60, isResume: false };
    state._violationModal = { open: false, reason: "", timestamp: "", count: 0, max: MAX_EXAM_VIOLATIONS };
    document.body.classList.remove("sapa-focus-exam-active");
    syncBrowserUrl("/portalmurid/");
    triggerRender();
  };
  document.getElementById("btn-close-post-exam")?.addEventListener("click", closePostExamModal);
  document.getElementById("modal-post-exam-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-post-exam-backdrop") closePostExamModal(e);
  });

  const ex = state._activeExam;
  if (!ex) return;
  if (ex.activeTimeAlert) renderExamTimeToastDom(ex.activeTimeAlert);
  const q = ex.questions[ex.currentIndex];
  const tipe = String(q.tipe || "PG").toUpperCase();

  document.getElementById("chk-exam-doubtful")?.addEventListener("change", (e) => {
    ex.doubtful[q.id] = e.target.checked;
    syncLatestExamRefs(state.session?.student?.id, ex.assessment?.id, ex.answers, ex.doubtful);
    if (state.session?.student?.id && ex.assessment?.id) {
      saveExamDoubtfulLocally(state.session.student.id, ex.assessment.id, ex.doubtful);
    }
    triggerRender();
  });

  document.querySelectorAll("[data-exam-opt]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const opt = inp.getAttribute("data-exam-opt");
      if (tipe === "PG") {
        ex.answers[q.id] = opt;
      } else {
        const prev = Array.isArray(ex.answers[q.id]) ? ex.answers[q.id] : [];
        ex.answers[q.id] = inp.checked ? Array.from(new Set([...prev, opt])) : prev.filter((x) => x !== opt);
      }
      saveActiveExamProgressToServer();
      triggerRender();
    });
  });

  document.querySelectorAll("[data-exam-bs-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = btn.getAttribute("data-exam-bs-idx");
      const val = btn.getAttribute("data-exam-bs-val");
      const meta = parseStructuredOptions(q);
      if (!Array.isArray(meta.bsItems) || meta.bsItems.length <= 1) {
        ex.answers[q.id] = val;
      } else {
        const cur = typeof ex.answers[q.id] === "object" && ex.answers[q.id] ? ex.answers[q.id] : {};
        ex.answers[q.id] = { ...cur, [idx]: val };
      }
      saveActiveExamProgressToServer();
      triggerRender();
    });
  });

  document.getElementById("input-exam-isian")?.addEventListener("input", (e) => {
    ex.answers[q.id] = e.target.value;
    syncLatestExamRefs(state.session?.student?.id, ex.assessment?.id, ex.answers, ex.doubtful);
    if (state.session?.student?.id && ex.assessment?.id) {
      saveExamAnswersLocally(state.session.student.id, ex.assessment.id, latestAnswersRef.current);
    }
    if (window.__sapaSaveIsianTimer) clearTimeout(window.__sapaSaveIsianTimer);
    window.__sapaSaveIsianTimer = setTimeout(() => {
      saveActiveExamProgressToServer();
    }, 350);
  });

  const drawJodohConnectionLines = () => {
    const board = document.getElementById("exam-jodoh-board");
    const svg = document.getElementById("exam-jodoh-svg");
    if (!board || !svg) return;
    const boardRect = board.getBoundingClientRect();
    const ansObj = typeof ex.answers[q.id] === "object" && ex.answers[q.id] ? ex.answers[q.id] : {};
    const pairColors = ["#2563EB", "#10B981", "#F59E0B", "#EC4899", "#8B5CF6", "#06B6D4"];
    let pathsHtml = "";

    Object.entries(ansObj).forEach(([lIdxStr, rVal]) => {
      if (!rVal) return;
      const lIdx = Number(lIdxStr);
      const lDot = board.querySelector(`[data-jodoh-left-dot="${lIdx}"]`);
      const rDot = Array.from(board.querySelectorAll("[data-jodoh-right-dot]")).find(
        (el) => el.getAttribute("data-jodoh-right-dot") === String(rVal)
      );
      if (!lDot || !rDot) return;
      const lr = lDot.getBoundingClientRect();
      const rr = rDot.getBoundingClientRect();
      const x1 = lr.left + lr.width / 2 - boardRect.left;
      const y1 = lr.top + lr.height / 2 - boardRect.top;
      const x2 = rr.left + rr.width / 2 - boardRect.left;
      const y2 = rr.top + rr.height / 2 - boardRect.top;
      const dx = Math.max(30, Math.abs(x2 - x1) * 0.45);
      const color = pairColors[lIdx % pairColors.length];
      pathsHtml += `<path d="M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}" stroke="${color}" stroke-width="3" fill="none" stroke-linecap="round" />`;
      pathsHtml += `<circle cx="${x1}" cy="${y1}" r="4.5" fill="${color}" />`;
      pathsHtml += `<circle cx="${x2}" cy="${y2}" r="4.5" fill="${color}" />`;
    });
    svg.innerHTML = pathsHtml;
  };

  if (tipe === "JODOH") {
    requestAnimationFrame(drawJodohConnectionLines);
    window.addEventListener("resize", drawJodohConnectionLines, { once: true });
  }

  document.querySelectorAll("[data-jodoh-unlink-idx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = btn.getAttribute("data-jodoh-unlink-idx");
      const cur = typeof ex.answers[q.id] === "object" && ex.answers[q.id] ? { ...ex.answers[q.id] } : {};
      delete cur[idx];
      ex.answers[q.id] = cur;
      ex.jodohSelectedLeft = null;
      ex.jodohSelectedRight = null;
      saveActiveExamProgressToServer();
      triggerRender();
    });
  });

  document.getElementById("btn-reset-jodoh-all")?.addEventListener("click", () => {
    ex.answers[q.id] = {};
    ex.jodohSelectedLeft = null;
    ex.jodohSelectedRight = null;
    saveActiveExamProgressToServer();
    triggerRender();
  });

  document.querySelectorAll("[data-jodoh-left-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-jodoh-left-idx"));
      if (ex.jodohSelectedRight) {
        const cur = typeof ex.answers[q.id] === "object" && ex.answers[q.id] ? { ...ex.answers[q.id] } : {};
        Object.keys(cur).forEach((k) => {
          if (cur[k] === ex.jodohSelectedRight) delete cur[k];
        });
        cur[idx] = ex.jodohSelectedRight;
        ex.answers[q.id] = cur;
        ex.jodohSelectedLeft = null;
        ex.jodohSelectedRight = null;
        saveActiveExamProgressToServer();
      } else {
        ex.jodohSelectedLeft = ex.jodohSelectedLeft === idx ? null : idx;
      }
      triggerRender();
    });
  });

  document.querySelectorAll("[data-jodoh-right-val]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rVal = btn.getAttribute("data-jodoh-right-val");
      if (ex.jodohSelectedLeft !== null && ex.jodohSelectedLeft !== undefined) {
        const cur = typeof ex.answers[q.id] === "object" && ex.answers[q.id] ? { ...ex.answers[q.id] } : {};
        Object.keys(cur).forEach((k) => {
          if (cur[k] === rVal) delete cur[k];
        });
        cur[ex.jodohSelectedLeft] = rVal;
        ex.answers[q.id] = cur;
        ex.jodohSelectedLeft = null;
        ex.jodohSelectedRight = null;
        saveActiveExamProgressToServer();
      } else {
        ex.jodohSelectedRight = ex.jodohSelectedRight === rVal ? null : rVal;
      }
      triggerRender();
    });
  });

  document.getElementById("btn-exam-prev")?.addEventListener("click", () => {
    if (ex.currentIndex > 0) { ex.currentIndex--; triggerRender(); }
  });
  document.getElementById("btn-exam-next")?.addEventListener("click", () => {
    if (ex.currentIndex < ex.questions.length - 1) { ex.currentIndex++; triggerRender(); }
  });
  document.querySelectorAll("[data-exam-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ex.currentIndex = Number(btn.getAttribute("data-exam-jump"));
      triggerRender();
    });
  });

  const openSubmitConfirm = () => { state._submitConfirmOpen = true; triggerRender(); };
  document.getElementById("btn-exam-finish")?.addEventListener("click", openSubmitConfirm);
  document.getElementById("btn-exam-finish-side")?.addEventListener("click", openSubmitConfirm);

  document.querySelectorAll("[data-submit-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetIdx = Number(btn.getAttribute("data-submit-jump"));
      state._submitConfirmOpen = false;
      if (!Number.isNaN(targetIdx) && targetIdx >= 0 && targetIdx < ex.questions.length) {
        ex.currentIndex = targetIdx;
      }
      triggerRender();
    });
  });

  document.getElementById("btn-cancel-submit-exam")?.addEventListener("click", () => {
    const sum = getExamAnswerSummary(ex.questions, ex.answers, ex.doubtful);
    state._submitConfirmOpen = false;
    if (sum.firstFocusIndex !== null && sum.firstFocusIndex >= 0 && sum.firstFocusIndex < ex.questions.length) {
      ex.currentIndex = sum.firstFocusIndex;
    }
    triggerRender();
  });

  document.getElementById("modal-submit-confirm-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-submit-confirm-backdrop") {
      state._submitConfirmOpen = false;
      triggerRender();
    }
  });

  if (window.__sapaSubmitConfirmEscHandler) {
    window.removeEventListener("keydown", window.__sapaSubmitConfirmEscHandler);
    window.__sapaSubmitConfirmEscHandler = null;
  }
  if (state._submitConfirmOpen) {
    window.__sapaSubmitConfirmEscHandler = (e) => {
      if (e.key === "Escape" && state._submitConfirmOpen) {
        state._submitConfirmOpen = false;
        triggerRender();
      }
    };
    window.addEventListener("keydown", window.__sapaSubmitConfirmEscHandler);
  }

  document.getElementById("btn-confirm-submit-exam")?.addEventListener("click", () => finishAndSubmitActiveExam(false));

  document.getElementById("btn-ack-violation")?.addEventListener("click", async () => {
    state._violationModal.open = false;
    await enterExamFullscreenSafe();
    triggerRender();
  });
}
