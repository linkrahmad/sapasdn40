import { FORCE_LOGOUT_PREFIX, storageKey, channelName } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { showToast, getTeacherExtraProfile } from "../utils/formatters.js";
import { fetchAllData, startAutoSync, stopAutoSync } from "./dataService.js";
import { loadUserPrintIdentityFromStorageOrProfile } from "./printIdentityService.js";
import { isAdminUser, isKepalaSekolah, isStudentActive } from "../utils/permissions.js";
import { applyInitialRouteFromLocation, syncBrowserUrl, MENU_ROUTE_PATHS } from "../router/navigation.js";

let heartbeatIntervalId = null;
let staffPresenceChannel = null;
let studentControlChannel = null;

function sanitizeProfile(profile) {
  if (!profile || typeof profile !== "object") return profile;
  const { password_plain, ...safeProfile } = profile;
  return safeProfile;
}

function isStaffAdmin(profile) {
  return isAdminUser(profile);
}

const ONLINE_HISTORY_KEY = storageKey("online_history_v1");
const SAFE_STAFF_PROFILE_COLUMNS =
  "id,nama_lengkap,email,nip,role,jenis_guru,kelas_ampuhan,mapel_ampuhan,status,avatar_url,foto_url,print_identity_json,tempat_tanggal_lahir,jenis_kelamin,pendidikan,no_hp,alamat,deskripsi,created_at";

export function getOnlineHistoryMap() {
  try {
    const raw = localStorage.getItem(ONLINE_HISTORY_KEY);
    return raw ? JSON.parse(raw) || {} : {};
  } catch (_) {
    return {};
  }
}

function recordOnlineHistory(entries) {
  try {
    const map = getOnlineHistoryMap();
    const nowIso = new Date().toISOString();
    entries.forEach((u) => {
      if (!u || !u.id) return;
      const key = String(u.id);
      const prev = map[key] || {};
      map[key] = {
        id: key,
        nama_lengkap: u.nama_lengkap || prev.nama_lengkap || "Pengguna",
        roleDisplay: u.roleDisplay || prev.roleDisplay || "Guru",
        onlineAt: u.onlineAt || prev.onlineAt || nowIso,
        lastOnlineAt: nowIso
      };
    });
    localStorage.setItem(ONLINE_HISTORY_KEY, JSON.stringify(map));
  } catch (_) {}
}

export async function sendAdminAccountControl(targetId, action) {
  if (!isAdminUser(state.session?.profile)) {
    showToast("Akses ditolak: hanya Administrator Sekolah yang diizinkan.", "error");
    return false;
  }
  const supabaseClient = getSupabaseClient();
  const idStr = String(targetId || "");
  if (!idStr || !supabaseClient) return false;

  try {
    if (action === "block" || action === "unblock") {
      const nextStatus = action === "block" ? "Nonaktif" : "Aktif";
      const { error } = await supabaseClient.from("profiles").update({ status: nextStatus }).eq("id", idStr);
      if (error) throw error;
      state.data.profiles = (state.data.profiles || []).map((p) =>
        String(p.id) === idStr ? { ...p, status: nextStatus } : p
      );
    }

    if ((action === "force_logout" || action === "block") && staffPresenceChannel) {
      await staffPresenceChannel.send({
        type: "broadcast",
        event: "admin-control",
        payload: {
          targetId: idStr,
          action,
          by: state.session?.profile?.nama_lengkap || "Administrator"
        }
      });
    }

    if (action === "force_logout" || action === "block") {
      const leaving = (state.onlineUsers || []).find((u) => String(u.id) === idStr);
      if (leaving) recordOnlineHistory([leaving]);
      state.onlineUsers = (state.onlineUsers || []).filter((u) => String(u.id) !== idStr);
    }

    const msgMap = {
      force_logout: "Akun berhasil di-logout secara paksa.",
      block: "Akun berhasil diblokir dan sesi aktifnya dihentikan.",
      unblock: "Blokir akun berhasil dibuka. Akun kini dapat login kembali."
    };
    showToast(msgMap[action] || "Tindakan berhasil dijalankan.", "success");
    triggerRender();
    return true;
  } catch (err) {
    showToast("Gagal memproses tindakan akun: " + (err.message || "Kesalahan jaringan"), "error");
    return false;
  }
}

export function stopStaffPresence() {
  if (staffPresenceChannel) {
    try {
      const supabaseClient = getSupabaseClient();
      staffPresenceChannel.untrack?.();
      supabaseClient?.removeChannel?.(staffPresenceChannel);
    } catch (_) {}
    staffPresenceChannel = null;
  }
  state.onlineUsers = [];
}

export function startStaffPresence(profile) {
  const supabaseClient = getSupabaseClient();
  if (!supabaseClient || typeof supabaseClient.channel !== "function" || !profile) return;

  stopStaffPresence();
  const userKey = String(profile.id || profile.email || "staff");
  const roleDisplay = isStaffAdmin(profile)
    ? "Administrator Sekolah"
    : String(profile.jenis_guru || "Guru").trim();

  recordOnlineHistory([{ id: userKey, nama_lengkap: profile.nama_lengkap || "Pengguna", roleDisplay, onlineAt: new Date().toISOString() }]);

  try {
    const channel = supabaseClient.channel(channelName("staff-presence"), {
      config: { presence: { key: userKey } }
    });

    channel.on("presence", { event: "sync" }, () => {
      try {
        const presenceState = channel.presenceState() || {};
        const byId = new Map();
        Object.values(presenceState).forEach((entries) => {
          if (!Array.isArray(entries)) return;
          entries.forEach((entry) => {
            if (!entry || !entry.id) return;
            byId.set(String(entry.id), entry);
          });
        });
        const nextList = Array.from(byId.values());
        recordOnlineHistory(nextList);

        const prevIds = (state.onlineUsers || []).map((u) => String(u.id)).sort().join(",");
        const nextIds = nextList.map((u) => String(u.id)).sort().join(",");
        state.onlineUsers = nextList;

        if (prevIds !== nextIds && state.activeMenu === "dashboard") {
          const activeEl = document.activeElement;
          const isEditing = activeEl && ["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName);
          if (!isEditing) triggerRender();
        }
      } catch (_) {}
    });

    channel.on("broadcast", { event: "admin-control" }, async ({ payload }) => {
      if (!payload || String(payload.targetId) !== userKey) return;
      if (payload.action === "force_logout" || payload.action === "block") {
        await logoutSession(true);
        state._authAlertModal = {
          open: true,
          title: payload.action === "block" ? "Akun Diblokir Administrator" : "Sesi Diakhiri Administrator",
          message:
            payload.action === "block"
              ? "Akun Anda telah diblokir sementara oleh Administrator Sekolah. Hubungi Admin untuk membuka blokir."
              : "Sesi login Anda telah diakhiri secara paksa oleh Administrator Sekolah."
        };
        triggerRender();
      }
    });

    channel.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        try {
          await channel.track({
            id: String(profile.id || userKey),
            nama_lengkap: profile.nama_lengkap || "Pengguna",
            roleDisplay,
            foto_url: getTeacherExtraProfile(profile).fotoUrl,
            onlineAt: new Date().toISOString()
          });
        } catch (_) {}
      }
    });

    staffPresenceChannel = channel;
  } catch (_) {}
}

export async function handleStaffLogin(identifierInput, passwordInput) {
  const idClean = String(identifierInput || "").trim();
  const pwClean = String(passwordInput || "").trim();
  if (!idClean || !pwClean) return;

  const supabaseClient = getSupabaseClient();
  state.loading = true;
  triggerRender();

  try {
    if (!supabaseClient) throw new Error("Koneksi database belum dikonfigurasi.");

    let matched = null;

    const rpcRes = await supabaseClient.rpc("verify_staff_login", {
      p_identifier: idClean,
      p_password: pwClean
    });
    if (rpcRes.error) {
      throw rpcRes.error;
    }
    if (rpcRes.data) {
      const row = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
      if (row && row.id) {
        matched = row;
      }
    }

    if (!matched && idClean.includes("@") && supabaseClient.auth && typeof supabaseClient.auth.signInWithPassword === "function") {
      const { error: authErr } = await supabaseClient.auth.signInWithPassword({
        email: idClean,
        password: pwClean
      });
      if (!authErr) {
        const safeEmailPattern = idClean.replace(/[\\%_]/g, "\\$&");
        const { data: profRows, error: profErr } = await supabaseClient
          .from("profiles")
          .select(SAFE_STAFF_PROFILE_COLUMNS)
          .ilike("email", safeEmailPattern)
          .limit(1);
        if (!profErr && Array.isArray(profRows) && profRows[0]?.id) {
          matched = profRows[0];
        } else {
          try {
            await supabaseClient.auth.signOut();
          } catch (_) {}
        }
      }
    }

    if (!matched) {
      state._authAlertModal = {
        open: true,
        title: "Gagal Masuk",
        message: "Email/NIP atau kata sandi tidak sesuai."
      };
      return;
    }

    if (String(matched.status || "Aktif") === "Nonaktif") {
      if (supabaseClient.auth && typeof supabaseClient.auth.signOut === "function") {
        try {
          await supabaseClient.auth.signOut();
        } catch (_) {}
      }
      state._authAlertModal = {
        open: true,
        title: "Akun Dinonaktifkan",
        message: "Akun Anda saat ini berstatus Nonaktif. Silakan hubungi Administrator sekolah."
      };
      return;
    }

    const safeMatched = sanitizeProfile(matched);
    const defaultMenu = isKepalaSekolah(safeMatched) ? "administrations" : "dashboard";
    state.session = { role: "staff", profile: safeMatched };
    state.activeMenu = defaultMenu;
    state.settings.printIdentity = loadUserPrintIdentityFromStorageOrProfile(safeMatched);
    localStorage.setItem(storageKey("staff_session_v1"), JSON.stringify(safeMatched));
    syncBrowserUrl(MENU_ROUTE_PATHS[defaultMenu] || MENU_ROUTE_PATHS.dashboard);
    startStaffPresence(safeMatched);
    startAutoSync();
    await fetchAllData(false);
    showToast(`Selamat datang, ${safeMatched.nama_lengkap}!`, "success");
  } catch (err) {
    state._authAlertModal = {
      open: true,
      title: "Gagal Masuk",
      message: err.message || "Terjadi kendala saat menghubungkan ke server."
    };
  } finally {
    state.loading = false;
    triggerRender();
  }
}

export async function handleStudentLogin(tokenInput) {
  const tk = String(tokenInput || "").trim().toUpperCase();
  if (!tk) return;
  if (!/^[A-Z0-9_-]{3,32}$/.test(tk)) {
    state._authAlertModal = {
      open: true,
      title: "Format TOKEN Tidak Valid",
      message: "Kode TOKEN hanya boleh berisi huruf, angka, tanda hubung (-), atau garis bawah (_) sepanjang 3–32 karakter."
    };
    triggerRender();
    return;
  }

  const supabaseClient = getSupabaseClient();
  state.loading = true;
  triggerRender();

  try {
    if (!supabaseClient) throw new Error("Koneksi database belum dikonfigurasi.");

    const { data: students, error } = await supabaseClient
      .from("students")
      .select("*")
      .or(`token.ilike.${tk},access_code.ilike.${tk}`);

    if (error) throw error;

    const matched = (students || []).find(
      (s) =>
        String(s.token || "").trim().toUpperCase() === tk ||
        String(s.access_code || "").trim().toUpperCase() === tk
    );

    if (!matched) {
      state._authAlertModal = {
        open: true,
        title: "Kode TOKEN Tidak Valid",
        message: "Kode TOKEN yang Anda masukkan tidak ditemukan. Periksa kembali kartu peserta ujian Anda."
      };
      return;
    }

    if (!isStudentActive(matched)) {
      state._authAlertModal = {
        open: true,
        title: "Akun Murid Dinonaktifkan",
        message: "Akun murid Anda sedang dinonaktifkan oleh sekolah. Silakan hubungi Admin atau Guru Anda."
      };
      return;
    }

    if (matched.is_blocked) {
      state._authAlertModal = {
        open: true,
        title: "Akun Ujian Terblokir",
        message: "Akses ujian Anda sedang dikunci oleh pengawas. Silakan lapor kepada guru/pengawas ruangan."
      };
      return;
    }

    const deviceSid = "dev_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
    const deviceLabel = navigator.userAgent.includes("Mobile") ? "Perangkat Seluler" : "Komputer / Laptop";

    await supabaseClient
      .from("students")
      .update({
        active_session_id: deviceSid,
        active_device_info: deviceLabel,
        last_active_at: new Date().toISOString()
      })
      .eq("id", matched.id);

    matched.active_session_id = deviceSid;
    matched.active_device_info = deviceLabel;

    state.session = { role: "student", student: matched, deviceSid };
    localStorage.setItem(storageKey("student_session_v1"), JSON.stringify({ student: matched, deviceSid }));
    syncBrowserUrl("/portalmurid/");
    startStudentHeartbeat();
    await fetchAllData(false);
    showToast(`Halo, ${matched.nama_lengkap}!`, "success");
  } catch (err) {
    state._authAlertModal = {
      open: true,
      title: "Gagal Masuk Portal Murid",
      message: err.message || "Terjadi gangguan jaringan."
    };
  } finally {
    state.loading = false;
    triggerRender();
  }
}

export function stopStudentRealtimeControl() {
  if (studentControlChannel) {
    try {
      const supabaseClient = getSupabaseClient();
      supabaseClient?.removeChannel?.(studentControlChannel);
    } catch (_) {}
    studentControlChannel = null;
  }
}

export async function forceStudentLogoutToLogin(title, message, { clearAssessmentId = "" } = {}) {
  stopStudentRealtimeControl();
  if (heartbeatIntervalId) {
    clearInterval(heartbeatIntervalId);
    heartbeatIntervalId = null;
  }
  const stuId = state.session?.student?.id;
  if (stuId && clearAssessmentId) {
    try {
      localStorage.removeItem(storageKey(`exam_start_${stuId}_${clearAssessmentId}`));
      localStorage.removeItem(storageKey(`exam_ans_${stuId}_${clearAssessmentId}`));
    } catch (_) {}
  }
  document.body.classList.remove("sapa-focus-exam-active");
  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen();
    }
  } catch (_) {}

  localStorage.removeItem(storageKey("student_session_v1"));
  try { sessionStorage.clear(); } catch (_) {}

  state.session = null;
  state.activeMenu = "dashboard";
  state.expandedSidebarGroups = {
    assessments: false,
    rekap: false,
    settings_group: false,
    backup_restore: false
  };
  state._activeExam = null;
  state._isAuthorizedExamExit = false;
  state._submitConfirmOpen = false;
  state._violationModal = { open: false, reason: "", timestamp: "", count: 0, max: 5 };
  state._portalFullscreenAlert = { open: false, reason: "" };
  state._preExamPrayerModal = { open: false, assessmentId: "", title: "", mapel: "", durasi: 60, isResume: false };
  state._postExamThanksModal = { open: false, title: "", mapel: "", isAutoTimeout: false };
  state.loginTab = "student";
  state._authAlertModal = { open: true, title, message };
  if (state.modals) {
    if (state.modals.moveStudentsModal) state.modals.moveStudentsModal.open = false;
    if (state.modals.bulkDeleteStudentsModal) state.modals.bulkDeleteStudentsModal.open = false;
    if (state.modals.studentToolbarMenus) state.modals.studentToolbarMenus = { move: false, del: false, print: false };
  }
  syncBrowserUrl("/login/", { replace: true });
  triggerRender();
}

export function startStudentHeartbeat() {
  if (heartbeatIntervalId) clearInterval(heartbeatIntervalId);
  stopStudentRealtimeControl();

  const supabaseClientInit = getSupabaseClient();
  const stuInit = state.session?.student;
  if (supabaseClientInit && typeof supabaseClientInit.channel === "function" && stuInit?.id) {
    try {
      const stuIdStr = String(stuInit.id);
      const ch = supabaseClientInit
        .channel(channelName("student-control"))
        .on("broadcast", { event: "student-control" }, async ({ payload }) => {
          if (!payload || String(payload.studentId) !== stuIdStr || state.session?.role !== "student") return;
          if (payload.action === "block") {
            await forceStudentLogoutToLogin(
              "Akses Ujian Diblokir Pengawas",
              "Akun Anda sedang diblokir oleh pengawas/guru. Silakan hubungi pengawas ruangan."
            );
          } else if (payload.action === "reset_session") {
            await forceStudentLogoutToLogin(
              "Sesi Login Direset Pengawas",
              "Sesi login Anda telah direset oleh pengawas. Silakan login kembali menggunakan TOKEN untuk melanjutkan ujian."
            );
          } else if (payload.action === "reset_exam") {
            await forceStudentLogoutToLogin(
              "Ujian Direset Pengawas",
              "Ujian Anda telah direset oleh pengawas. Silakan login kembali menggunakan TOKEN untuk memulai ulang dari awal.",
              { clearAssessmentId: payload.assessmentId || "" }
            );
          }
        })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "students", filter: `id=eq.${stuIdStr}` }, async ({ new: row }) => {
          if (!row || state.session?.role !== "student") return;
          const devInfo = String(row.active_device_info || "");
          if (row.is_blocked) {
            await forceStudentLogoutToLogin(
              "Akses Ujian Diblokir Pengawas",
              "Akun Anda sedang diblokir oleh pengawas/guru. Silakan hubungi pengawas ruangan."
            );
          } else if (devInfo.startsWith(FORCE_LOGOUT_PREFIX)) {
            const isResetExam = devInfo.includes("RESET_EXAM_");
            await forceStudentLogoutToLogin(
              isResetExam ? "Ujian Direset Pengawas" : "Sesi Login Direset Pengawas",
              isResetExam
                ? "Ujian Anda telah direset oleh pengawas. Silakan login kembali menggunakan TOKEN untuk memulai ulang dari awal."
                : "Sesi login Anda telah direset oleh pengawas. Silakan login kembali menggunakan TOKEN untuk melanjutkan ujian."
            );
          }
        })
        .on("postgres_changes", { event: "DELETE", schema: "public", table: "exam_sessions", filter: `student_id=eq.${stuIdStr}` }, async () => {
          if (state.session?.role !== "student") return;
          await forceStudentLogoutToLogin(
            "Ujian Direset Pengawas",
            "Ujian Anda telah direset oleh pengawas. Silakan login kembali menggunakan TOKEN untuk memulai ulang dari awal."
          );
        })
        .subscribe();
      studentControlChannel = ch;
    } catch (_) {}
  }

  heartbeatIntervalId = setInterval(async () => {
    const supabaseClient = getSupabaseClient();
    if (!state.session || state.session.role !== "student" || !supabaseClient) return;
    const stu = state.session.student;
    try {
      const { data } = await supabaseClient
        .from("students")
        .select("id,is_blocked,active_device_info,active_session_id")
        .eq("id", stu.id)
        .maybeSingle();
      if (data) {
        const devInfo = String(data.active_device_info || "");
        if (devInfo.startsWith(FORCE_LOGOUT_PREFIX) || data.is_blocked) {
          const isResetExam = devInfo.includes("RESET_EXAM_");
          await forceStudentLogoutToLogin(
            data.is_blocked
              ? "Akses Ujian Diblokir Pengawas"
              : isResetExam
              ? "Ujian Direset Pengawas"
              : "Sesi Login Direset Pengawas",
            data.is_blocked
              ? "Akun Anda sedang diblokir oleh pengawas/guru. Silakan hubungi pengawas ruangan."
              : isResetExam
              ? "Ujian Anda telah direset oleh pengawas. Silakan login kembali menggunakan TOKEN untuk memulai ulang dari awal."
              : "Sesi login Anda telah direset oleh pengawas. Silakan login kembali menggunakan TOKEN untuk melanjutkan ujian."
          );
          return;
        }
      }
      await supabaseClient
        .from("students")
        .update({ last_active_at: new Date().toISOString() })
        .eq("id", stu.id);
    } catch (_) {}
  }, 25000);
}

export async function logoutSession(silent = false) {
  stopStaffPresence();
  stopStudentRealtimeControl();
  stopAutoSync();
  if (heartbeatIntervalId) {
    clearInterval(heartbeatIntervalId);
    heartbeatIntervalId = null;
  }
  const supabaseClient = getSupabaseClient();
  if (state.session?.role === "student" && state.session.student && supabaseClient) {
    try {
      await supabaseClient
        .from("students")
        .update({ active_session_id: null, active_device_info: null })
        .eq("id", state.session.student.id);
    } catch (_) {}
  }
  if (supabaseClient?.auth && typeof supabaseClient.auth.signOut === "function") {
    try {
      await supabaseClient.auth.signOut();
    } catch (_) {}
  }
  localStorage.removeItem(storageKey("staff_session_v1"));
  localStorage.removeItem(storageKey("student_session_v1"));
  state.session = null;
  state.activeMenu = "dashboard";
  state.expandedSidebarGroups = {
    assessments: false,
    rekap: false,
    settings_group: false,
    backup_restore: false
  };
  state._activeExam = null;
  state._portalFullscreenAlert = { open: false, reason: "" };
  state._preExamPrayerModal = { open: false, assessmentId: "", title: "", mapel: "", durasi: 60, isResume: false };
  state._postExamThanksModal = { open: false, title: "", mapel: "", isAutoTimeout: false };
  if (state.modals) {
    if (state.modals.moveStudentsModal) state.modals.moveStudentsModal.open = false;
    if (state.modals.bulkDeleteStudentsModal) state.modals.bulkDeleteStudentsModal.open = false;
    if (state.modals.studentToolbarMenus) state.modals.studentToolbarMenus = { move: false, del: false, print: false };
  }
  if (!silent) showToast("Anda telah keluar dari aplikasi.", "info");
  syncBrowserUrl("/login/");
  triggerRender();
}

export async function restoreSavedSession() {
  try {
    const savedStaff = localStorage.getItem(storageKey("staff_session_v1"));
    if (savedStaff) {
      const parsedProf = JSON.parse(savedStaff);
      if (parsedProf && parsedProf.id) {
        const prof = sanitizeProfile(parsedProf);
        if (parsedProf.password_plain !== undefined) {
          localStorage.setItem(storageKey("staff_session_v1"), JSON.stringify(prof));
        }
        state.session = { role: "staff", profile: prof };
        state.settings.printIdentity = loadUserPrintIdentityFromStorageOrProfile(prof);
        applyInitialRouteFromLocation();
        startStaffPresence(prof);
        startAutoSync();
        triggerRender();
        await fetchAllData(false);
        return true;
      }
    }

    const savedStu = localStorage.getItem(storageKey("student_session_v1"));
    if (savedStu) {
      const parsed = JSON.parse(savedStu);
      if (parsed?.student?.id) {
        state.session = { role: "student", student: parsed.student, deviceSid: parsed.deviceSid };
        applyInitialRouteFromLocation();
        startStudentHeartbeat();
        triggerRender();
        await fetchAllData(false);
        return true;
      }
    }
  } catch (_) {}
  return false;
}
