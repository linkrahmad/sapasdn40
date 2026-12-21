import { JENIS_GURU_OPTIONS, SUBJECT_OPTIONS, SESSION_TIMEOUT_SECONDS, FORCE_LOGOUT_PREFIX, storageKey } from "../lib/config.js";
import { state } from "../state/store.js";

export function isKepalaSekolah(profile) {
  if (!profile) return false;
  const role = String(profile.role || "").trim().toLowerCase();
  const jenis = String(profile.jenis_guru || "").trim().toLowerCase();
  if (role === "admin" || role === "administrator" || role === "superadmin") return false;
  return role === "kepala_sekolah" || role === "kepsek" || jenis === "kepala sekolah" || jenis.includes("kepala sekolah");
}

export function isAdminUser(profile) {
  if (!profile) return false;
  if (isKepalaSekolah(profile)) return false;
  const role = String(profile.role || "").trim().toLowerCase();
  const jenis = String(profile.jenis_guru || "").trim().toLowerCase();
  return role === "admin" || role === "administrator" || role === "superadmin" || jenis.includes("admin");
}

export function canVerifyAdminDocs(profile) {
  return isAdminUser(profile) || isKepalaSekolah(profile);
}

export function getInactiveIdSet(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch (_) {
    return new Set();
  }
}

export function setLocalEntityActive(storageKey, id, isActive) {
  const set = getInactiveIdSet(storageKey);
  const key = String(id);
  if (isActive) set.delete(key);
  else set.add(key);
  try {
    localStorage.setItem(storageKey, JSON.stringify(Array.from(set)));
  } catch (_) {}
}

export function isClassActive(cls) {
  if (!cls) return false;
  if (cls.is_active === false || String(cls.status || "Aktif") === "Nonaktif") return false;
  return !getInactiveIdSet(storageKey("inactive_classes_v1")).has(String(cls.id));
}

export function isSubjectActive(sub) {
  if (!sub) return false;
  if (sub.is_active === false || String(sub.status || "Aktif") === "Nonaktif") return false;
  return !getInactiveIdSet(storageKey("inactive_subjects_v1")).has(String(sub.id));
}

export function isStudentActive(stu) {
  if (!stu) return false;
  if (stu.is_active === false || String(stu.status || "Aktif") === "Nonaktif") return false;
  return !getInactiveIdSet(storageKey("inactive_students_v1")).has(String(stu.id));
}

export function getAllowedClasses() {
  const all = state.data.classes.filter((c) => isClassActive(c)).map((c) => c.nama_kelas).filter(Boolean);
  const prof = state.session?.profile;
  if (!prof || isAdminUser(prof)) return all;
  const rawAmpuhan = String(prof.kelas_ampuhan || "").trim();
  if (!rawAmpuhan || rawAmpuhan.toLowerCase() === "semua kelas") return all;
  const allowed = rawAmpuhan.split(",").map((s) => s.trim()).filter(Boolean);
  return all.filter((c) => allowed.includes(c));
}

export function getMasterSubjectNames() {
  if (Array.isArray(state.data.subjects) && state.data.subjects.length > 0) {
    const list = state.data.subjects
      .filter((s) => isSubjectActive(s))
      .map((s) => String(s.nama_mapel || "").trim().toUpperCase())
      .filter(Boolean);
    const uniqueList = Array.from(new Set(list));
    if (!uniqueList.includes("LAINNYA (ISI MANUAL)")) {
      uniqueList.push("LAINNYA (ISI MANUAL)");
    }
    return uniqueList;
  }
  return SUBJECT_OPTIONS;
}

export function getTeacherRoleChoices() {
  const base = [...JENIS_GURU_OPTIONS];
  if (Array.isArray(state.data.subjects) && state.data.subjects.length > 0) {
    state.data.subjects.forEach((s) => {
      const nm = String(s.nama_mapel || "").trim().toUpperCase();
      if (!nm) return;
      const roleLabel = nm.startsWith("GURU ") ? nm : `GURU ${nm}`;
      if (!base.includes(roleLabel)) {
        const otherIdx = base.indexOf("GURU MAPEL LAINNYA");
        if (otherIdx >= 0) base.splice(otherIdx, 0, roleLabel);
        else base.push(roleLabel);
      }
    });
  }
  return Array.from(new Set(base));
}

export function getAllowedSubjects() {
  const masterList = getMasterSubjectNames();
  const prof = state.session?.profile;
  if (!prof || isAdminUser(prof)) return masterList;

  // Jika akun guru memiliki penugasan mapel_ampuhan eksplisit (mis. Guru Kelas memilih beberapa mapel)
  if (Array.isArray(prof.mapel_ampuhan) && prof.mapel_ampuhan.length > 0) {
    const explicit = prof.mapel_ampuhan.map((m) => String(m).trim().toUpperCase()).filter(Boolean);
    return Array.from(new Set([...explicit, "LAINNYA (ISI MANUAL)"]));
  }
  if (typeof prof.mapel_ampuhan === "string" && prof.mapel_ampuhan.trim()) {
    const explicit = prof.mapel_ampuhan.split(",").map((m) => m.trim().toUpperCase()).filter(Boolean);
    if (explicit.length > 0) return Array.from(new Set([...explicit, "LAINNYA (ISI MANUAL)"]));
  }

  const jg = String(prof.jenis_guru || "").toUpperCase().trim();
  if (!jg || jg === "GURU KELAS" || jg === "GURU MAPEL LAINNYA") {
    return masterList;
  }
  if (jg.includes("PAI")) {
    const matched = masterList.filter((m) => m.includes("AGAMA ISLAM") || m === "PAI");
    return [...(matched.length ? matched : ["PENDIDIKAN AGAMA ISLAM"]), "LAINNYA (ISI MANUAL)"];
  }
  const strippedRole = jg.replace(/^GURU\s+/, "").trim();
  const matchedDynamic = masterList.filter(
    (m) => m !== "LAINNYA (ISI MANUAL)" && m === strippedRole
  );
  if (matchedDynamic.length > 0) {
    return Array.from(new Set([...matchedDynamic, "LAINNYA (ISI MANUAL)"]));
  }
  return masterList;
}

export function isAssessmentForClass(assessment, kelas) {
  if (!assessment) return false;
  const k = String(kelas || "").trim();
  if (!k || k === "ALL") return true;
  const target = String(assessment.kelas_target || "Semua Kelas").trim();
  if (!target || target.toLowerCase() === "semua kelas" || target.toLowerCase() === "semua") return true;
  const targets = target.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return targets.includes(k.toLowerCase());
}

export function getSubjectShortLabel(subjectName) {
  const raw = String(subjectName || "").trim();
  if (!raw) return "";
  if (raw.toUpperCase() === "LAINNYA (ISI MANUAL)") return "LAINNYA";
  const found = (state.data.subjects || []).find(
    (s) => String(s.nama_mapel || "").trim().toUpperCase() === raw.toUpperCase()
  );
  const kode = String(found?.kode_mapel || "").trim();
  if (kode) return kode.toUpperCase();
  const words = raw.split(/\s+/).filter((w) => w.length > 0 && !["DAN", "YANG", "DI", "KE", "DARI"].includes(w.toUpperCase()));
  if (words.length <= 1) return raw.toUpperCase();
  return words.map((w) => w[0]).join("").toUpperCase();
}

export function getAllowedAssessmentsForStaff() {
  const prof = state.session?.profile;
  if (!prof || isAdminUser(prof)) return state.data.assessments;
  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");
  const jg = String(prof.jenis_guru || "").toUpperCase().trim();
  const hasExplicitMapel =
    (Array.isArray(prof.mapel_ampuhan) && prof.mapel_ampuhan.length > 0) ||
    (typeof prof.mapel_ampuhan === "string" && prof.mapel_ampuhan.trim().length > 0);
  const filterBySubject = hasExplicitMapel || (jg && jg !== "GURU KELAS" && jg !== "GURU MAPEL LAINNYA");

  return state.data.assessments.filter((a) => {
    const target = String(a.kelas_target || "Semua Kelas").trim();
    const classOk =
      target.toLowerCase() === "semua kelas" ||
      target.split(",").map((s) => s.trim()).some((t) => allowedClasses.includes(t));
    if (!classOk) return false;
    if (filterBySubject) {
      const mapel = String(a.mata_pelajaran || "").trim().toUpperCase();
      return allowedSubjects.some((m) => mapel === m || mapel.includes(m) || m.includes(mapel));
    }
    return true;
  });
}

export function getStudentDeviceConnectionStatus(stu) {
  const sid = String(stu?.active_session_id || "").trim();
  const devInfo = String(stu?.active_device_info || "").trim();
  const isForceLoggedOut = devInfo.startsWith(FORCE_LOGOUT_PREFIX);
  const hasDeviceLock = Boolean(sid && !isForceLoggedOut);

  let isOnline = false;
  if (hasDeviceLock) {
    if (stu?.last_active_at) {
      const diffSec = (Date.now() - new Date(stu.last_active_at).getTime()) / 1000;
      isOnline = diffSec <= SESSION_TIMEOUT_SECONDS * 2.5;
    } else {
      isOnline = true;
    }
  }

  const cleanDeviceInfo = isForceLoggedOut
    ? "Sesi Direset Pengawas"
    : devInfo || (hasDeviceLock ? "Perangkat Terhubung" : "Perangkat Bebas");

  return {
    isOnline,
    hasDeviceLock,
    deviceInfo: cleanDeviceInfo
  };
}
