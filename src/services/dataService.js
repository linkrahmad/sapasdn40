import { SUBJECT_OPTIONS, DEFAULT_SCHOOL_IDENTITY, storageKey, channelName } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { showToast } from "../utils/formatters.js";
import { isAssessmentForClass } from "../utils/permissions.js";
import { updateLiveStatusDOM } from "../layouts/StaffShell.js";

const STAFF_PROFILE_COLUMNS =
  "id,nama_lengkap,email,nip,role,jenis_guru,kelas_ampuhan,mapel_ampuhan,status,avatar_url,foto_url,print_identity_json,tempat_tanggal_lahir,jenis_kelamin,pendidikan,no_hp,alamat,deskripsi,created_at";

let autoSyncChannel = null;
let autoSyncIntervalId = null;
let autoSyncDebounceTimer = null;
let autoSyncListenersBound = false;

function isUserTypingInForm() {
  const activeEl = document.activeElement;
  if (!activeEl) return false;
  const tag = activeEl.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || activeEl.isContentEditable;
}

function scheduleBackgroundAutoSync(delayMs = 700) {
  if (!state.session || state.syncing) return;
  if (autoSyncDebounceTimer) clearTimeout(autoSyncDebounceTimer);
  autoSyncDebounceTimer = setTimeout(() => {
    autoSyncDebounceTimer = null;
    if (state.session && !state.syncing) {
      fetchAllData(false, { background: true });
    }
  }, delayMs);
}

export function stopAutoSync() {
  if (autoSyncDebounceTimer) {
    clearTimeout(autoSyncDebounceTimer);
    autoSyncDebounceTimer = null;
  }
  if (autoSyncIntervalId) {
    clearInterval(autoSyncIntervalId);
    autoSyncIntervalId = null;
  }
  if (autoSyncChannel) {
    try {
      const supabaseClient = getSupabaseClient();
      supabaseClient?.removeChannel?.(autoSyncChannel);
    } catch (_) {}
    autoSyncChannel = null;
  }
}

export function startAutoSync() {
  const supabaseClient = getSupabaseClient();
  if (!supabaseClient || !state.session) return;

  stopAutoSync();

  // 1. Supabase Realtime Postgres Changes: otomatis sinkron saat ada tambah/ubah/hapus data
  if (typeof supabaseClient.channel === "function") {
    try {
      const tables = [
        "classes",
        "subjects",
        "students",
        "profiles",
        "assessments",
        "questions",
        "exam_sessions",
        "attendance",
        "teacher_administrations",
        "student_manual_scores",
        "school_settings"
      ];
      let ch = supabaseClient.channel(channelName("db-autosync"));
      tables.forEach((table) => {
        ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, () => {
          scheduleBackgroundAutoSync(650);
        });
      });
      ch.subscribe();
      autoSyncChannel = ch;
    } catch (_) {}
  }

  // 2. Auto-sync berkala setiap 45 detik saat tab aktif
  autoSyncIntervalId = setInterval(() => {
    if (document.visibilityState === "visible" && state.session && !state.syncing && !isUserTypingInForm()) {
      fetchAllData(false, { background: true });
    }
  }, 45000);

  // 3. Auto-sync saat koneksi online/offline berubah atau tab kembali aktif
  if (!autoSyncListenersBound) {
    autoSyncListenersBound = true;
    window.addEventListener("offline", () => {
      state.isOnline = false;
      state.serverConnected = false;
      state.syncing = false;
      state.syncJustCompleted = false;
      updateLiveStatusDOM();
    });
    window.addEventListener("online", () => {
      state.isOnline = true;
      updateLiveStatusDOM();
      scheduleBackgroundAutoSync(350);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.session && navigator.onLine) {
        scheduleBackgroundAutoSync(500);
      }
    });
  }
}

/**
 * Sinkronisasi data dari Supabase secara role-aware.
 * Mode background: 100% silent state update tanpa triggerRender() agar scroll, animasi, dan fokus input tidak terganggu.
 */
export async function fetchAllData(notify = false, { background = false } = {}) {
  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) return;

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    state.isOnline = false;
    state.serverConnected = false;
    state.syncing = false;
    updateLiveStatusDOM();
    if (notify) showToast("Jaringan terputus (Offline). Periksa koneksi internet Anda.", "error");
    return;
  }

  state.isOnline = true;
  state.syncing = true;
  if (background) {
    updateLiveStatusDOM();
  } else {
    triggerRender();
  }

  const isStudent = state.session?.role === "student";

  try {
    const [clsRes, subRes, stuRes, profRes, asmRes, sesRes, attRes] = await Promise.all([
      supabaseClient.from("classes").select("*").order("nama_kelas", { ascending: true }),
      supabaseClient.from("subjects").select("*").order("nama_mapel", { ascending: true }),
      isStudent
        ? supabaseClient
            .from("students")
            .select("id,nama_lengkap,kelas,jenis_kelamin,nisn,nis,foto_url,is_blocked,active_session_id,active_device_info,last_active_at")
            .eq("id", state.session.student.id)
        : supabaseClient.from("students").select("*").order("nama_lengkap", { ascending: true }),
      isStudent
        ? Promise.resolve({ data: [], error: null })
        : supabaseClient.from("profiles").select(STAFF_PROFILE_COLUMNS).order("nama_lengkap", { ascending: true }),
      isStudent
        ? supabaseClient.from("assessments").select("*").eq("is_active", true).order("created_at", { ascending: false })
        : supabaseClient.from("assessments").select("*").order("created_at", { ascending: false }),
      isStudent
        ? supabaseClient.from("exam_sessions").select("*").eq("student_id", state.session.student.id)
        : supabaseClient.from("exam_sessions").select("*"),
      isStudent
        ? Promise.resolve({ data: [], error: null })
        : supabaseClient.from("attendance").select("*").order("tanggal", { ascending: false })
    ]);

    if (Array.isArray(clsRes.data)) state.data.classes = clsRes.data;

    if (!subRes.error && Array.isArray(subRes.data)) {
      state.data.subjects = subRes.data;
    } else {
      try {
        const cachedSub = localStorage.getItem(storageKey("subjects_fallback_v1"));
        if (cachedSub) {
          state.data.subjects = JSON.parse(cachedSub);
        } else if (state.data.subjects.length === 0) {
          state.data.subjects = SUBJECT_OPTIONS
            .filter((s) => s !== "LAINNYA (ISI MANUAL)")
            .map((s, idx) => ({
              id: "local_sub_" + (idx + 1),
              nama_mapel: s,
              kode_mapel: s.split(/\s+/).map((w) => w[0]).join("").slice(0, 6)
            }));
        }
      } catch (_) {}
    }

    let studentRows = Array.isArray(stuRes.data) ? stuRes.data : null;
    if (isStudent && stuRes.error && /(nisn|nis)/i.test(String(stuRes.error.message || ""))) {
      const retryStu = await supabaseClient
        .from("students")
        .select("id,nama_lengkap,kelas,jenis_kelamin,foto_url,is_blocked,active_session_id,active_device_info,last_active_at")
        .eq("id", state.session.student.id);
      if (Array.isArray(retryStu.data)) studentRows = retryStu.data;
    }

    if (Array.isArray(studentRows)) {
      state.data.students = studentRows;
      if (isStudent && studentRows[0]) {
        state.session.student = { ...state.session.student, ...studentRows[0] };
        try {
          localStorage.setItem(
            storageKey("student_session_v1"),
            JSON.stringify({ student: state.session.student, deviceSid: state.session.deviceSid })
          );
        } catch (_) {}
      }
    }
    if (!isStudent && Array.isArray(profRes.data)) state.data.profiles = profRes.data;

    let allowedAsmIds = [];
    if (Array.isArray(asmRes.data)) {
      if (isStudent) {
        const stuKelas = state.session?.student?.kelas || "";
        const studentAsms = asmRes.data.filter(
          (a) => Boolean(a.is_active) && isAssessmentForClass(a, stuKelas)
        );
        state.data.assessments = studentAsms;
        allowedAsmIds = studentAsms.map((a) => a.id).filter(Boolean);
      } else {
        state.data.assessments = asmRes.data;
      }
    }

    // Muat soal sesuai peran: murid hanya memuat soal milik paket aktif/terjadwal di kelasnya
    if (isStudent) {
      if (allowedAsmIds.length === 0) {
        state.data.questions = [];
      } else {
        const qRes = await supabaseClient
          .from("questions_student")
          .select("*")
          .in("assessment_id", allowedAsmIds)
          .order("urutan", { ascending: true });
        if (!qRes.error && Array.isArray(qRes.data)) {
          state.data.questions = qRes.data;
        } else if (qRes.error) {
          const fallbackQ = await supabaseClient
            .from("questions")
            .select("id,assessment_id,urutan,tipe,stimulus_bacaan,stimulus_img_url,pertanyaan,opsi_a,opsi_b,opsi_c,opsi_d,opsi_img_a,opsi_img_b,opsi_img_c,opsi_img_d,opsi_json,poin,gambar_url,stimulus_group")
            .in("assessment_id", allowedAsmIds)
            .order("urutan", { ascending: true });
          if (Array.isArray(fallbackQ.data)) {
            state.data.questions = fallbackQ.data;
          }
        }
      }
    } else {
      const qRes = await supabaseClient.from("questions").select("*").order("urutan", { ascending: true });
      if (!qRes.error && Array.isArray(qRes.data)) {
        state.data.questions = qRes.data;
      }
    }

    if (Array.isArray(sesRes.data)) state.data.exam_sessions = sesRes.data;
    if (!isStudent && Array.isArray(attRes.data)) state.data.attendance = attRes.data;

    // Muat teacher_administrations & student_manual_scores secara graceful (opsional jika tabel belum ada)
    if (!isStudent) {
      try {
        const admRes = await supabaseClient
          .from("teacher_administrations")
          .select("*")
          .order("updated_at", { ascending: false });
        if (!admRes.error && Array.isArray(admRes.data)) {
          state.data.teacher_administrations = admRes.data;
        }
      } catch (_) {}

      try {
        const msRes = await supabaseClient.from("student_manual_scores").select("*");
        if (!msRes.error && Array.isArray(msRes.data)) {
          state.data.student_manual_scores = msRes.data;
        } else {
          const rawMs = localStorage.getItem(storageKey("manual_scores_v1"));
          if (rawMs) state.data.student_manual_scores = JSON.parse(rawMs) || [];
        }
      } catch (_) {
        try {
          const rawMs = localStorage.getItem(storageKey("manual_scores_v1"));
          if (rawMs) state.data.student_manual_scores = JSON.parse(rawMs) || [];
        } catch (_) {}
      }

      // Muat report_card_configs & report_card_entries secara graceful
      try {
        const rcCfgRes = await supabaseClient.from("report_card_configs").select("*");
        if (!rcCfgRes.error && Array.isArray(rcCfgRes.data)) {
          state.data.report_card_configs = rcCfgRes.data;
          localStorage.setItem(storageKey("report_card_configs_v1"), JSON.stringify(rcCfgRes.data));
        } else {
          const rawCfg = localStorage.getItem(storageKey("report_card_configs_v1"));
          if (rawCfg) state.data.report_card_configs = JSON.parse(rawCfg) || [];
        }
      } catch (_) {
        try {
          const rawCfg = localStorage.getItem(storageKey("report_card_configs_v1"));
          if (rawCfg) state.data.report_card_configs = JSON.parse(rawCfg) || [];
        } catch (_) {}
      }

      try {
        const rcEntRes = await supabaseClient.from("report_card_entries").select("*");
        if (!rcEntRes.error && Array.isArray(rcEntRes.data)) {
          state.data.report_card_entries = rcEntRes.data;
          localStorage.setItem(storageKey("report_card_entries_v1"), JSON.stringify(rcEntRes.data));
        } else {
          const rawEnt = localStorage.getItem(storageKey("report_card_entries_v1"));
          if (rawEnt) state.data.report_card_entries = JSON.parse(rawEnt) || [];
        }
      } catch (_) {
        try {
          const rawEnt = localStorage.getItem(storageKey("report_card_entries_v1"));
          if (rawEnt) state.data.report_card_entries = JSON.parse(rawEnt) || [];
        } catch (_) {}
      }

      // Muat report_card_ledger_configs & report_card_ledger_overrides secara graceful
      try {
        const lgCfgRes = await supabaseClient.from("report_card_ledger_configs").select("*");
        if (!lgCfgRes.error && Array.isArray(lgCfgRes.data)) {
          state.data.report_card_ledger_configs = lgCfgRes.data;
          localStorage.setItem(storageKey("report_card_ledger_configs_v1"), JSON.stringify(lgCfgRes.data));
        } else {
          const rawLgCfg = localStorage.getItem(storageKey("report_card_ledger_configs_v1"));
          if (rawLgCfg) state.data.report_card_ledger_configs = JSON.parse(rawLgCfg) || [];
        }
      } catch (_) {
        try {
          const rawLgCfg = localStorage.getItem(storageKey("report_card_ledger_configs_v1"));
          if (rawLgCfg) state.data.report_card_ledger_configs = JSON.parse(rawLgCfg) || [];
        } catch (_) {}
      }

      try {
        const lgOvRes = await supabaseClient.from("report_card_ledger_overrides").select("*");
        if (!lgOvRes.error && Array.isArray(lgOvRes.data)) {
          state.data.report_card_ledger_overrides = lgOvRes.data;
          localStorage.setItem(storageKey("report_card_ledger_overrides_v1"), JSON.stringify(lgOvRes.data));
        } else {
          const rawLgOv = localStorage.getItem(storageKey("report_card_ledger_overrides_v1"));
          if (rawLgOv) state.data.report_card_ledger_overrides = JSON.parse(rawLgOv) || [];
        }
      } catch (_) {
        try {
          const rawLgOv = localStorage.getItem(storageKey("report_card_ledger_overrides_v1"));
          if (rawLgOv) state.data.report_card_ledger_overrides = JSON.parse(rawLgOv) || [];
        } catch (_) {}
      }
    }

    // Muat school_settings
    try {
      const setRes = await supabaseClient.from("school_settings").select("*").eq("id", 1).maybeSingle();
      if (setRes.data) {
        const d = setRes.data;
        state.settings.school = {
          ...DEFAULT_SCHOOL_IDENTITY,
          ...state.settings.school,
          govLine1: d.gov_line1 || state.settings.school.govLine1 || DEFAULT_SCHOOL_IDENTITY.govLine1,
          govLine2: d.gov_line2 || state.settings.school.govLine2 || DEFAULT_SCHOOL_IDENTITY.govLine2,
          schoolName: d.nama_sekolah || state.settings.school.schoolName || DEFAULT_SCHOOL_IDENTITY.schoolName,
          schoolAddress: d.alamat_sekolah || state.settings.school.schoolAddress || DEFAULT_SCHOOL_IDENTITY.schoolAddress,
          schoolCity: d.kota || state.settings.school.schoolCity || DEFAULT_SCHOOL_IDENTITY.schoolCity,
          maxImageSizeMB: Number(d.max_image_size_mb || state.settings.school.maxImageSizeMB || 2),
          namaKepsek: d.nama_kepsek ?? state.settings.school.namaKepsek ?? "",
          nipKepsek: d.nip_kepsek ?? state.settings.school.nipKepsek ?? "",
          tahunPelajaran: d.tahun_pelajaran || state.settings.school.tahunPelajaran || DEFAULT_SCHOOL_IDENTITY.tahunPelajaran,
          semesterAktif: String(d.semester_aktif || state.settings.school.semesterAktif || DEFAULT_SCHOOL_IDENTITY.semesterAktif).toUpperCase()
        };
        state.settings.maxImageSizeMB = state.settings.school.maxImageSizeMB;
        localStorage.setItem(storageKey("principal_settings_v1"), JSON.stringify(state.settings.school));

        const activeTp = state.settings.school.tahunPelajaran || "2026/2027";
        const rawSem = String(state.settings.school.semesterAktif || "GANJIL").toUpperCase();
        const activeSemStorage = rawSem === "GENAP" ? "2 (Genap)" : "1 (Ganjil)";
        const activeDashSem = rawSem === "GENAP" ? "GENAP" : rawSem === "SEMUA" ? "ALL" : "GANJIL";
        const touched = state._periodFilterTouched || {};
        if (!touched.dash) {
          state.filters.dashTahun = activeTp;
          state.filters.dashSemester = activeDashSem;
        }
        if (!touched.report) {
          state.filters.reportTahun = activeTp;
          state.filters.reportSemester = activeSemStorage;
        }
        if (!touched.ledger) {
          state.filters.ledgerTahun = activeTp;
          state.filters.ledgerSemester = activeSemStorage;
        }
        if (!touched.sas) {
          state.filters.sasTahunPelajaran = activeTp;
          state.filters.sasSemester = activeSemStorage;
          state.filters.rekapTahunPelajaran = activeTp;
          state.filters.rekapSemester = activeSemStorage;
        }
        if (d.kktp_per_kelas_json && typeof d.kktp_per_kelas_json === "object") {
          state.settings.classKktp = { ...(state.settings.classKktp || {}), ...d.kktp_per_kelas_json };
          localStorage.setItem(storageKey("class_kktp_settings_v1"), JSON.stringify(state.settings.classKktp));
        }
      }
    } catch (_) {}

    const coreErrors = [clsRes.error, asmRes.error].filter(Boolean);
    const hasNetworkFailure =
      coreErrors.length === 2 &&
      coreErrors.some((e) => /fetch|network|offline|timeout/i.test(String(e?.message || "")));

    if (hasNetworkFailure) {
      throw new Error(coreErrors[0]?.message || "Tidak dapat terhubung ke server SAPA");
    }

    state.isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
    state.serverConnected = true;
    state.lastSyncAt = new Date().toISOString();
    state.syncJustCompleted = true;
    setTimeout(() => {
      state.syncJustCompleted = false;
      updateLiveStatusDOM();
    }, 2500);

    if (notify) showToast("Data berhasil disinkronkan dari server.", "success");
  } catch (err) {
    state.serverConnected = false;
    if (typeof navigator !== "undefined") state.isOnline = navigator.onLine;
    if (notify) showToast("Gagal menyinkronkan data: " + (err.message || "Kesalahan jaringan"), "error");
  } finally {
    state.syncing = false;
    if (background) {
      updateLiveStatusDOM();
    } else {
      triggerRender();
    }
  }
}
