import { DEFAULT_SCHOOL_IDENTITY, storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state } from "../state/store.js";
import { fetchAllData } from "./dataService.js";
import { loadAllTeacherExtraProfiles } from "../utils/formatters.js";
import { isAdminUser } from "../utils/permissions.js";

export const BACKUP_FORMAT_VERSION = "SAPA_BACKUP_V1";
export const BACKUP_APP_VERSION = "2026.12";
export const MAX_RESTORE_FILE_BYTES = 25 * 1024 * 1024;
const BACKUP_LOGS_STORAGE_KEY = storageKey("backup_logs_v1");

const RESTORE_TABLE_ALLOWLIST = new Set([
  "classes",
  "subjects",
  "students",
  "profiles",
  "assessments",
  "questions",
  "exam_sessions",
  "attendance",
  "school_settings",
  "teacher_administrations",
  "student_manual_scores",
  "report_card_configs",
  "report_card_entries",
  "report_card_ledger_configs",
  "report_card_ledger_overrides",
  "backup_restore_logs"
]);

const RESTORE_COLUMN_ALLOWLIST = {
  classes: new Set(["id", "nama_kelas", "is_active", "created_at"]),
  subjects: new Set(["id", "nama_mapel", "kode_mapel", "is_active", "created_at"]),
  students: new Set([
    "id", "nama_lengkap", "jenis_kelamin", "kelas", "token", "access_code",
    "nisn", "nis", "foto_url", "is_active", "is_blocked", "active_session_id", "active_device_info",
    "last_active_at", "created_at"
  ]),
  profiles: new Set([
    "id", "nama_lengkap", "email", "nip", "role", "jenis_guru", "kelas_ampuhan",
    "mapel_ampuhan", "status", "avatar_url", "foto_url", "print_identity_json",
    "tempat_tanggal_lahir", "jenis_kelamin", "pendidikan", "no_hp", "alamat",
    "deskripsi", "created_at"
  ]),
  assessments: new Set([
    "id", "judul", "mata_pelajaran", "jenis_sumatif", "kelas_target", "semester",
    "tahun_pelajaran", "durasi", "kktp", "is_active", "jadwal_mulai", "jadwal_selesai",
    "created_by", "created_at"
  ]),
  questions: new Set([
    "id", "assessment_id", "urutan", "tipe", "stimulus_bacaan", "stimulus_img_url",
    "pertanyaan", "opsi_a", "opsi_b", "opsi_c", "opsi_d", "opsi_img_a", "opsi_img_b",
    "opsi_img_c", "opsi_img_d", "opsi_json", "kunci_jawaban", "poin", "gambar_url",
    "stimulus_group", "created_at"
  ]),
  exam_sessions: new Set([
    "id", "assessment_id", "student_id", "status", "jawaban_json",
    "pelanggaran_fokus", "skor", "started_at", "created_at"
  ]),
  attendance: new Set([
    "id", "student_id", "kelas", "tanggal", "status", "keterangan",
    "catatan_audit", "mata_pelajaran", "sesi", "created_at"
  ]),
  school_settings: new Set([
    "id", "gov_line1", "gov_line2", "nama_sekolah", "alamat_sekolah", "kota",
    "max_image_size_mb", "nama_kepsek", "nip_kepsek", "tahun_pelajaran", "semester_aktif", "kktp_per_kelas_json", "updated_at"
  ]),
  teacher_administrations: new Set([
    "id", "teacher_id", "owner_guru_id", "teacher_name", "judul", "jenis_dokumen", "mata_pelajaran",
    "kelas", "semester", "tahun_pelajaran", "status", "is_verified", "verified_by",
    "verified_by_name", "verified_by_role", "verified_at", "verification_note", "revision_note",
    "is_school_wide", "change_request_status", "change_request_note", "change_request_url",
    "change_request_title", "change_request_at", "change_request_by", "change_request_decision_note",
    "catatan", "file_url", "file_name", "created_at", "updated_at"
  ]),
  student_manual_scores: new Set([
    "id", "student_id", "kelas", "mata_pelajaran", "semester", "tahun_pelajaran",
    "nilai_guru", "updated_by", "history_json", "updated_at"
  ]),
  report_card_configs: new Set([
    "id", "tahun_pelajaran", "semester", "kelas", "mata_pelajaran",
    "kktp", "batas_layak", "batas_mahir",
    "bobot_slm", "bobot_sts", "bobot_sas", "bobot_kehadiran", "bobot_sikap",
    "normalize_weights", "allow_partial_score", "attendance_mode", "slm_order_json", "print_meta_json",
    "updated_by", "created_at", "updated_at"
  ]),
  report_card_entries: new Set([
    "id", "tahun_pelajaran", "semester", "kelas", "mata_pelajaran", "student_id",
    "sikap", "kehadiran_override", "catatan", "history_json",
    "updated_by", "created_at", "updated_at"
  ]),
  report_card_ledger_configs: new Set([
    "id", "tahun_pelajaran", "semester", "kelas", "rank_basis",
    "school_label", "kelas_label", "nama_kepsek", "nip_kepsek",
    "jabatan_wali", "nama_wali", "nip_wali", "tempat_cetak", "tanggal_cetak_iso",
    "print_meta_json", "updated_by", "created_at", "updated_at"
  ]),
  report_card_ledger_overrides: new Set([
    "id", "tahun_pelajaran", "semester", "kelas", "student_id",
    "sakit_override", "izin_override", "alpa_override",
    "nisn_override", "nis_override", "catatan", "history_json",
    "updated_by", "created_at", "updated_at"
  ])
};

function assertBackupAdmin() {
  if (!isAdminUser(state.session?.profile)) {
    throw new Error("Akses ditolak: hanya Administrator Sekolah yang diizinkan melakukan Backup & Restore.");
  }
}

function stripDangerousKeys(val, depth = 0) {
  if (depth > 15 || val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map((item) => stripDangerousKeys(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = stripDangerousKeys(v, depth + 1);
  }
  return out;
}

function sanitizeBackupProfileRow(p) {
  const clean = stripDangerousKeys(p || {});
  delete clean.password_plain;
  delete clean.session_token_hash;
  return clean;
}

function sanitizeBackupStudentRow(s) {
  const clean = stripDangerousKeys(s || {});
  delete clean.session_token_hash;
  return clean;
}

function filterRestoreRowByAllowlist(table, row) {
  if (!RESTORE_TABLE_ALLOWLIST.has(table)) return null;
  const allowedCols = RESTORE_COLUMN_ALLOWLIST[table];
  const clean = stripDangerousKeys(row || {});
  if (!allowedCols) return clean;
  const filtered = {};
  for (const [k, v] of Object.entries(clean)) {
    if (allowedCols.has(k)) filtered[k] = v;
  }
  return filtered;
}

export const BACKUP_MODULES = [
  {
    key: "settings",
    label: "Identitas Sekolah, KKTP & Cetak",
    description: "Profil sekolah, kepala sekolah, rentang KKTP per kelas, bobot rapor, dan identitas cetak.",
    icon: "settings"
  },
  {
    key: "classes",
    label: "Data Kelas / Rombel",
    description: "Daftar rombongan belajar beserta status aktif/nonaktif kelas.",
    icon: "school"
  },
  {
    key: "subjects",
    label: "Data Mata Pelajaran",
    description: "Master mata pelajaran, kode/singkatan mapel, dan status aktif.",
    icon: "book-open"
  },
  {
    key: "teachers",
    label: "Data Akun & Administrasi Guru",
    description: "Akun guru/admin, penugasan mapel & kelas, foto/biodata, dan perangkat ajar guru.",
    icon: "user-check"
  },
  {
    key: "students",
    label: "Data Murid & Kartu Token",
    description: "Biodata lengkap murid, foto pas foto, kelas, kode TOKEN, dan status aktif/blokir.",
    icon: "users"
  },
  {
    key: "attendance",
    label: "Absensi & Kehadiran Murid",
    description: "Rekaman absensi harian murid (H/S/I/A), keterangan, dan riwayat audit.",
    icon: "calendar-check"
  },
  {
    key: "assessments",
    label: "Bank Soal, Paket Asesmen & Gambar",
    description: "Paket asesmen, butir soal semua tipe, stimulus bacaan, kunci jawaban, dan URL/data gambar.",
    icon: "file-text"
  },
  {
    key: "results",
    label: "Hasil Ujian & Rekap Nilai",
    description: "Sesi ujian CBT murid, jawaban, pelanggaran, skor, serta nilai guru manual.",
    icon: "award"
  }
];

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function formatBackupTimestampForFilename(date = new Date()) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  return `${y}-${m}-${d}_${hh}-${mm}`;
}

function sanitizeSchoolSlug(schoolName) {
  const raw = String(schoolName || "SAPA")
    .toUpperCase()
    .replace(/SD\s*NEGERI\s*/g, "SDN")
    .replace(/BANDA\s*ACEH/g, "BNA")
    .replace(/[^A-Z0-9]+/g, "");
  return (raw || "SAPA").slice(0, 14);
}

export function getLiveBackupModuleCounts() {
  const d = state.data || {};
  const kktpCount = Object.keys(state.settings?.classKktp || {}).length;
  return {
    settings: 1 + kktpCount,
    classes: (d.classes || []).length,
    subjects: (d.subjects || []).length,
    teachers: (d.profiles || []).length + (d.teacher_administrations || []).length,
    students: (d.students || []).length,
    attendance: (d.attendance || []).length,
    assessments: (d.assessments || []).length + (d.questions || []).length,
    results:
      (d.exam_sessions || []).length +
      (d.student_manual_scores || []).length +
      (d.report_card_configs || []).length +
      (d.report_card_entries || []).length +
      (d.report_card_ledger_configs || []).length +
      (d.report_card_ledger_overrides || []).length
  };
}

function getBackupCountsFromModules(modulesObj = {}) {
  return {
    settings:
      (modulesObj.settings?.school_settings ? 1 : 0) +
      Object.keys(modulesObj.settings?.class_kktp || {}).length,
    classes: Array.isArray(modulesObj.classes?.classes) ? modulesObj.classes.classes.length : 0,
    subjects: Array.isArray(modulesObj.subjects?.subjects) ? modulesObj.subjects.subjects.length : 0,
    teachers:
      (Array.isArray(modulesObj.teachers?.profiles) ? modulesObj.teachers.profiles.length : 0) +
      (Array.isArray(modulesObj.teachers?.teacher_administrations) ? modulesObj.teachers.teacher_administrations.length : 0),
    students: Array.isArray(modulesObj.students?.students) ? modulesObj.students.students.length : 0,
    attendance: Array.isArray(modulesObj.attendance?.attendance) ? modulesObj.attendance.attendance.length : 0,
    assessments:
      (Array.isArray(modulesObj.assessments?.assessments) ? modulesObj.assessments.assessments.length : 0) +
      (Array.isArray(modulesObj.assessments?.questions) ? modulesObj.assessments.questions.length : 0),
    results:
      (Array.isArray(modulesObj.results?.exam_sessions) ? modulesObj.results.exam_sessions.length : 0) +
      (Array.isArray(modulesObj.results?.student_manual_scores) ? modulesObj.results.student_manual_scores.length : 0) +
      (Array.isArray(modulesObj.results?.report_card_configs) ? modulesObj.results.report_card_configs.length : 0) +
      (Array.isArray(modulesObj.results?.report_card_entries) ? modulesObj.results.report_card_entries.length : 0) +
      (Array.isArray(modulesObj.results?.report_card_ledger_configs) ? modulesObj.results.report_card_ledger_configs.length : 0) +
      (Array.isArray(modulesObj.results?.report_card_ledger_overrides) ? modulesObj.results.report_card_ledger_overrides.length : 0)
  };
}

function stableStringify(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return "[" + val.map((v) => stableStringify(v)).join(",") + "]";
  const keys = Object.keys(val).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(val[k])).join(",") + "}";
}

function fallbackDeterministicHash(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return "FNV-" + (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

export async function computeBackupChecksum(modulesObj) {
  const canonical = stableStringify(modulesObj || {});
  try {
    if (typeof window !== "undefined" && window.crypto?.subtle && typeof TextEncoder !== "undefined") {
      const bytes = new TextEncoder().encode(canonical);
      const digest = await window.crypto.subtle.digest("SHA-256", bytes);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      return "SHA256-" + hex;
    }
  } catch (_) {}
  return fallbackDeterministicHash(canonical);
}

function readLocalJsonSafe(key, fallbackVal = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallbackVal;
  } catch (_) {
    return fallbackVal;
  }
}

export async function buildBackupPayload(selectedModuleKeys, backupType = "full") {
  assertBackupAdmin();
  await fetchAllData(false, { background: true });
  const keys = Array.isArray(selectedModuleKeys) && selectedModuleKeys.length > 0
    ? selectedModuleKeys
    : BACKUP_MODULES.map((m) => m.key);

  const d = state.data || {};
  const school = state.settings?.school || { ...DEFAULT_SCHOOL_IDENTITY };
  const modules = {};

  if (keys.includes("settings")) {
    modules.settings = {
      school_settings: {
        id: 1,
        gov_line1: school.govLine1 || DEFAULT_SCHOOL_IDENTITY.govLine1,
        gov_line2: school.govLine2 || DEFAULT_SCHOOL_IDENTITY.govLine2,
        nama_sekolah: school.schoolName || DEFAULT_SCHOOL_IDENTITY.schoolName,
        alamat_sekolah: school.schoolAddress || DEFAULT_SCHOOL_IDENTITY.schoolAddress,
        kota: school.schoolCity || DEFAULT_SCHOOL_IDENTITY.schoolCity,
        max_image_size_mb: Number(school.maxImageSizeMB || 2),
        nama_kepsek: school.namaKepsek || "",
        nip_kepsek: school.nipKepsek || "",
        tahun_pelajaran: school.tahunPelajaran || DEFAULT_SCHOOL_IDENTITY.tahunPelajaran,
        semester_aktif: school.semesterAktif || DEFAULT_SCHOOL_IDENTITY.semesterAktif,
        kktp_per_kelas_json: state.settings?.classKktp || {}
      },
      class_kktp: state.settings?.classKktp || {},
      report_weights: state.settings?.reportWeights || { rapor: 50, guru: 50 },
      print_identity: readLocalJsonSafe("sapa_print_identity_v1", null)
    };
  }
  if (keys.includes("classes")) {
    modules.classes = { classes: d.classes || [] };
  }
  if (keys.includes("subjects")) {
    modules.subjects = { subjects: d.subjects || [] };
  }
  if (keys.includes("teachers")) {
    modules.teachers = {
      profiles: (d.profiles || []).map(sanitizeBackupProfileRow),
      teacher_administrations: d.teacher_administrations || [],
      teacher_biodata_local: loadAllTeacherExtraProfiles()
    };
  }
  if (keys.includes("students")) {
    modules.students = { students: (d.students || []).map(sanitizeBackupStudentRow) };
  }
  if (keys.includes("attendance")) {
    modules.attendance = { attendance: d.attendance || [] };
  }
  if (keys.includes("assessments")) {
    modules.assessments = {
      assessments: d.assessments || [],
      questions: d.questions || []
    };
  }
  if (keys.includes("results")) {
    modules.results = {
      exam_sessions: d.exam_sessions || [],
      student_manual_scores: d.student_manual_scores || [],
      report_card_configs: d.report_card_configs || [],
      report_card_entries: d.report_card_entries || [],
      report_card_ledger_configs: d.report_card_ledger_configs || [],
      report_card_ledger_overrides: d.report_card_ledger_overrides || []
    };
  }

  const counts = getBackupCountsFromModules(modules);
  const checksum = await computeBackupChecksum(modules);
  const now = new Date();
  const schoolSlug = sanitizeSchoolSlug(school.schoolName);
  const prefix = backupType === "full" ? "SAPA_FullBackup" : "SAPA_SelectiveBackup";
  const fileName = `${prefix}_${schoolSlug}_${formatBackupTimestampForFilename(now)}.json`;

  const payload = {
    format: BACKUP_FORMAT_VERSION,
    appVersion: BACKUP_APP_VERSION,
    backupType,
    schoolName: school.schoolName || DEFAULT_SCHOOL_IDENTITY.schoolName,
    createdAt: now.toISOString(),
    createdBy: state.session?.profile?.nama_lengkap || "Administrator Sekolah",
    selectedModules: keys,
    counts,
    checksum,
    modules
  };

  return { fileName, payload };
}

export function downloadJsonFile(fileName, dataObj) {
  const jsonText = JSON.stringify(dataObj, null, 2);
  const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function loadBackupHistoryLogs() {
  try {
    const raw = localStorage.getItem(BACKUP_LOGS_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
}

export async function recordBackupRestoreLog(entry) {
  const record = {
    id: crypto?.randomUUID ? crypto.randomUUID() : "log_" + Date.now(),
    action_type: entry.action_type || "BACKUP",
    mode: entry.mode || "full",
    file_name: entry.file_name || "",
    modules_json: entry.modules_json || [],
    record_counts_json: entry.record_counts_json || {},
    checksum: entry.checksum || "",
    performed_by: entry.performed_by || state.session?.profile?.nama_lengkap || "Admin",
    status: entry.status || "Berhasil",
    created_at: new Date().toISOString()
  };

  try {
    const existing = loadBackupHistoryLogs();
    const next = [record, ...existing].slice(0, 25);
    localStorage.setItem(BACKUP_LOGS_STORAGE_KEY, JSON.stringify(next));
  } catch (_) {}

  try {
    const supabaseClient = getSupabaseClient();
    if (supabaseClient) {
      await supabaseClient.from("backup_restore_logs").insert([record]);
    }
  } catch (_) {}

  return record;
}

export async function validateAndParseBackupFile(fileText, fileName = "") {
  if (String(fileText || "").length > MAX_RESTORE_FILE_BYTES) {
    return { valid: false, error: "Ukuran isi file backup melebihi batas maksimal 25 MB." };
  }
  let parsed = null;
  try {
    parsed = stripDangerousKeys(JSON.parse(String(fileText || "")));
  } catch (_) {
    return { valid: false, error: "File bukan JSON yang valid atau struktur file rusak." };
  }

  if (!parsed || typeof parsed !== "object") {
    return { valid: false, error: "Isi file backup kosong atau tidak dikenali." };
  }
  if (parsed.format !== BACKUP_FORMAT_VERSION) {
    return { valid: false, error: "Format file tidak sesuai standar Backup resmi SAPA (SAPA_BACKUP_V1)." };
  }
  if (!parsed.modules || typeof parsed.modules !== "object" || Object.keys(parsed.modules).length === 0) {
    return { valid: false, error: "File backup tidak memiliki data modul yang dapat dipulihkan." };
  }

  const expectedChecksum = String(parsed.checksum || "");
  if (!expectedChecksum) {
    return { valid: false, error: "Checksum keamanan tidak ditemukan pada file backup." };
  }

  const computed = await computeBackupChecksum(parsed.modules);
  // Verifikasi integritas checksum SHA-256 secara ketat (hanya izinkan FNV bila checksum asli berawalan FNV-)
  if (computed !== expectedChecksum) {
    const allowFnv = expectedChecksum.startsWith("FNV-");
    const fallbackComputed = allowFnv ? fallbackDeterministicHash(stableStringify(parsed.modules)) : "";
    if (!allowFnv || fallbackComputed !== expectedChecksum) {
      return {
        valid: false,
        error: "Validasi checksum SHA-256 gagal! File backup mungkin sudah dimodifikasi atau korup."
      };
    }
  }

  const availableModules = BACKUP_MODULES.map((m) => m.key).filter((k) => Boolean(parsed.modules[k]));
  if (availableModules.length === 0) {
    return { valid: false, error: "Tidak ada modul SAPA yang dikenali di dalam file backup ini." };
  }

  return {
    valid: true,
    fileName,
    payload: {
      ...parsed,
      availableModules,
      counts: getBackupCountsFromModules(parsed.modules)
    }
  };
}

async function upsertRowsWithFallback(supabaseClient, table, rows, chunkSize = 40) {
  if (!RESTORE_TABLE_ALLOWLIST.has(table)) {
    throw new Error(`Tabel '${table}' tidak termasuk dalam daftar tabel resmi SAPA.`);
  }
  if (!Array.isArray(rows) || rows.length === 0) return { count: 0, warnings: [] };
  const warnings = [];
  let workingRows = rows
    .map((r) => filterRestoreRowByAllowlist(table, r))
    .filter((r) => r && Object.keys(r).length > 0);
  if (workingRows.length === 0) return { count: 0, warnings: [] };
  let successCount = 0;

  for (let i = 0; i < workingRows.length; i += chunkSize) {
    let chunk = workingRows.slice(i, i + chunkSize);
    let attempts = 0;
    let done = false;

    while (!done && attempts < 12) {
      attempts += 1;
      const { error } = await supabaseClient.from(table).upsert(chunk, { onConflict: "id" });
      if (!error) {
        successCount += chunk.length;
        done = true;
        break;
      }
      const msg = String(error.message || "");
      const missingMatch = msg.match(/'([^']+)' column/i) || msg.match(/column "([^"]+)"/i);
      if (missingMatch && missingMatch[1]) {
        const col = missingMatch[1];
        chunk = chunk.map((row) => {
          const copy = { ...row };
          delete copy[col];
          return copy;
        });
        workingRows = workingRows.map((row) => {
          const copy = { ...row };
          delete copy[col];
          return copy;
        });
        warnings.push(`Kolom '${col}' pada '${table}' dilewati (belum ada di skema DB).`);
      } else {
        throw new Error(`Gagal memulihkan tabel '${table}': ${msg}`);
      }
    }
  }
  return { count: successCount, warnings: Array.from(new Set(warnings)) };
}

async function clearTableBeforeReplace(supabaseClient, table, { preserveProfileId = null } = {}) {
  if (!RESTORE_TABLE_ALLOWLIST.has(table)) {
    throw new Error(`Tabel '${table}' tidak diizinkan untuk operasi pemulihan.`);
  }
  let query = supabaseClient.from(table).delete();
  if (table === "profiles" && preserveProfileId) {
    query = query.neq("id", preserveProfileId);
  } else if (table === "school_settings") {
    query = query.gte("id", 0);
  } else {
    query = query.not("id", "is", null);
  }
  const { error } = await query;
  if (error) {
    throw new Error(`Gagal membersihkan tabel '${table}' sebelum timpa penuh: ${error.message}`);
  }
}

export async function executeRestore(parsedBackup, { selectedModules, mode = "merge", onProgress }) {
  assertBackupAdmin();
  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    throw new Error("Koneksi server SAPA (Supabase) tidak tersedia.");
  }

  const modulesToRestore = Array.isArray(selectedModules) && selectedModules.length > 0
    ? selectedModules
    : parsedBackup.availableModules || [];
  if (modulesToRestore.length === 0) {
    throw new Error("Pilih minimal satu modul data untuk dipulihkan.");
  }

  const report = (pct, label) => {
    if (typeof onProgress === "function") onProgress(pct, label);
  };

  // 1. Pre-Restore Safety Snapshot otomatis sebelum penulisan data apa pun
  report(8, "Membuat cadangan darurat (Pre-Restore Safety Snapshot)...");
  const safety = await buildBackupPayload(
    BACKUP_MODULES.map((m) => m.key),
    "full"
  );
  const safetyFileName = `SAPA_SafetySnapshot_BeforeRestore_${formatBackupTimestampForFilename(new Date())}.json`;
  downloadJsonFile(safetyFileName, safety.payload);

  const mods = parsedBackup.modules || {};
  const warnings = [];
  const restoredCounts = {};
  const currentAdminId = state.session?.profile?.id || null;

  // 2. Jika mode "replace", hapus isi tabel terpilih dalam urutan aman (child terlebih dahulu)
  if (mode === "replace") {
    report(18, "Menyiapkan pembersihan data lama (Mode Timpa Penuh)...");
    if (modulesToRestore.includes("results")) {
      await clearTableBeforeReplace(supabaseClient, "exam_sessions");
      await clearTableBeforeReplace(supabaseClient, "student_manual_scores");
      await clearTableBeforeReplace(supabaseClient, "report_card_entries");
      await clearTableBeforeReplace(supabaseClient, "report_card_configs");
      await clearTableBeforeReplace(supabaseClient, "report_card_ledger_overrides");
      await clearTableBeforeReplace(supabaseClient, "report_card_ledger_configs");
    }
    if (modulesToRestore.includes("attendance")) {
      await clearTableBeforeReplace(supabaseClient, "attendance");
    }
    if (modulesToRestore.includes("assessments")) {
      await clearTableBeforeReplace(supabaseClient, "questions");
      await clearTableBeforeReplace(supabaseClient, "assessments");
    }
    if (modulesToRestore.includes("students")) {
      await clearTableBeforeReplace(supabaseClient, "students");
    }
    if (modulesToRestore.includes("teachers")) {
      await clearTableBeforeReplace(supabaseClient, "teacher_administrations");
      await clearTableBeforeReplace(supabaseClient, "profiles", { preserveProfileId: currentAdminId });
    }
    if (modulesToRestore.includes("subjects")) {
      await clearTableBeforeReplace(supabaseClient, "subjects");
    }
    if (modulesToRestore.includes("classes")) {
      await clearTableBeforeReplace(supabaseClient, "classes");
    }
  }

  // 3. Pulihkan data modul dalam urutan induk -> anak
  let step = 0;
  const totalSteps = modulesToRestore.length;
  const nextStepPct = () => {
    step += 1;
    return Math.min(92, 24 + Math.round((step / Math.max(1, totalSteps)) * 66));
  };

  if (modulesToRestore.includes("settings") && mods.settings) {
    report(nextStepPct(), "Memulihkan Identitas Sekolah, KKTP & Pengaturan Cetak...");
    const ss = mods.settings.school_settings;
    if (ss) {
      const res = await upsertRowsWithFallback(supabaseClient, "school_settings", [{ ...ss, id: 1 }]);
      warnings.push(...res.warnings);
      try {
        localStorage.setItem(
          storageKey("principal_settings_v1"),
          JSON.stringify({
            govLine1: ss.gov_line1 || DEFAULT_SCHOOL_IDENTITY.govLine1,
            govLine2: ss.gov_line2 || DEFAULT_SCHOOL_IDENTITY.govLine2,
            schoolName: ss.nama_sekolah || DEFAULT_SCHOOL_IDENTITY.schoolName,
            schoolAddress: ss.alamat_sekolah || DEFAULT_SCHOOL_IDENTITY.schoolAddress,
            schoolCity: ss.kota || DEFAULT_SCHOOL_IDENTITY.schoolCity,
            maxImageSizeMB: Number(ss.max_image_size_mb || 2),
            namaKepsek: ss.nama_kepsek || "",
            nipKepsek: ss.nip_kepsek || ""
          })
        );
      } catch (_) {}
    }
    if (mods.settings.class_kktp) {
      try {
        const mergedKktp = mode === "merge"
          ? { ...(state.settings?.classKktp || {}), ...mods.settings.class_kktp }
          : mods.settings.class_kktp;
        localStorage.setItem(storageKey("class_kktp_settings_v1"), JSON.stringify(mergedKktp));
        state.settings.classKktp = mergedKktp;
      } catch (_) {}
    }
    if (mods.settings.report_weights) {
      try {
        localStorage.setItem(storageKey("report_weights_v1"), JSON.stringify(mods.settings.report_weights));
        state.settings.reportWeights = mods.settings.report_weights;
      } catch (_) {}
    }
    if (mods.settings.print_identity) {
      try {
        localStorage.setItem(storageKey("print_identity_v1"), JSON.stringify(mods.settings.print_identity));
      } catch (_) {}
    }
    restoredCounts.settings = 1;
  }

  if (modulesToRestore.includes("classes") && mods.classes) {
    report(nextStepPct(), "Memulihkan Data Kelas...");
    const res = await upsertRowsWithFallback(supabaseClient, "classes", mods.classes.classes || []);
    warnings.push(...res.warnings);
    restoredCounts.classes = res.count;
  }

  if (modulesToRestore.includes("subjects") && mods.subjects) {
    report(nextStepPct(), "Memulihkan Data Mata Pelajaran...");
    const res = await upsertRowsWithFallback(supabaseClient, "subjects", mods.subjects.subjects || []);
    warnings.push(...res.warnings);
    restoredCounts.subjects = res.count;
  }

  if (modulesToRestore.includes("teachers") && mods.teachers) {
    report(nextStepPct(), "Memulihkan Data Akun & Administrasi Guru...");
    const resProf = await upsertRowsWithFallback(supabaseClient, "profiles", mods.teachers.profiles || []);
    const resAdm = await upsertRowsWithFallback(supabaseClient, "teacher_administrations", mods.teachers.teacher_administrations || []);
    warnings.push(...resProf.warnings, ...resAdm.warnings);
    if (mods.teachers.teacher_biodata_local && typeof mods.teachers.teacher_biodata_local === "object") {
      try {
        const existingBio = loadAllTeacherExtraProfiles();
        const mergedBio = mode === "merge"
          ? { ...existingBio, ...mods.teachers.teacher_biodata_local }
          : mods.teachers.teacher_biodata_local;
        localStorage.setItem(storageKey("teacher_biodata_v1"), JSON.stringify(mergedBio));
      } catch (_) {}
    }
    restoredCounts.teachers = resProf.count + resAdm.count;
  }

  if (modulesToRestore.includes("students") && mods.students) {
    report(nextStepPct(), "Memulihkan Data Murid & Token...");
    const res = await upsertRowsWithFallback(supabaseClient, "students", mods.students.students || []);
    warnings.push(...res.warnings);
    restoredCounts.students = res.count;
  }

  if (modulesToRestore.includes("attendance") && mods.attendance) {
    report(nextStepPct(), "Memulihkan Data Absensi Murid...");
    const res = await upsertRowsWithFallback(supabaseClient, "attendance", mods.attendance.attendance || []);
    warnings.push(...res.warnings);
    restoredCounts.attendance = res.count;
  }

  if (modulesToRestore.includes("assessments") && mods.assessments) {
    report(nextStepPct(), "Memulihkan Paket Asesmen & Butir Soal...");
    const resAsm = await upsertRowsWithFallback(supabaseClient, "assessments", mods.assessments.assessments || []);
    const resQ = await upsertRowsWithFallback(supabaseClient, "questions", mods.assessments.questions || []);
    warnings.push(...resAsm.warnings, ...resQ.warnings);
    restoredCounts.assessments = resAsm.count + resQ.count;
  }

  if (modulesToRestore.includes("results") && mods.results) {
    report(nextStepPct(), "Memulihkan Hasil Ujian & Rekap Nilai...");
    const resSes = await upsertRowsWithFallback(supabaseClient, "exam_sessions", mods.results.exam_sessions || []);
    const resManual = await upsertRowsWithFallback(supabaseClient, "student_manual_scores", mods.results.student_manual_scores || []);
    const resRcCfg = await upsertRowsWithFallback(supabaseClient, "report_card_configs", mods.results.report_card_configs || []);
    const resRcEnt = await upsertRowsWithFallback(supabaseClient, "report_card_entries", mods.results.report_card_entries || []);
    const resLgCfg = await upsertRowsWithFallback(supabaseClient, "report_card_ledger_configs", mods.results.report_card_ledger_configs || []);
    const resLgOv = await upsertRowsWithFallback(supabaseClient, "report_card_ledger_overrides", mods.results.report_card_ledger_overrides || []);
    warnings.push(...resSes.warnings, ...resManual.warnings, ...resRcCfg.warnings, ...resRcEnt.warnings, ...resLgCfg.warnings, ...resLgOv.warnings);
    try {
      localStorage.setItem(storageKey("manual_scores_v1"), JSON.stringify(mods.results.student_manual_scores || []));
      if (Array.isArray(mods.results.report_card_configs)) {
        localStorage.setItem(storageKey("report_card_configs_v1"), JSON.stringify(mods.results.report_card_configs));
      }
      if (Array.isArray(mods.results.report_card_entries)) {
        localStorage.setItem(storageKey("report_card_entries_v1"), JSON.stringify(mods.results.report_card_entries));
      }
      if (Array.isArray(mods.results.report_card_ledger_configs)) {
        localStorage.setItem(storageKey("report_card_ledger_configs_v1"), JSON.stringify(mods.results.report_card_ledger_configs));
      }
      if (Array.isArray(mods.results.report_card_ledger_overrides)) {
        localStorage.setItem(storageKey("report_card_ledger_overrides_v1"), JSON.stringify(mods.results.report_card_ledger_overrides));
      }
    } catch (_) {}
    restoredCounts.results = resSes.count + resManual.count + resRcCfg.count + resRcEnt.count + resLgCfg.count + resLgOv.count;
  }

  report(95, "Menyegarkan data aplikasi dari server SAPA...");
  await recordBackupRestoreLog({
    action_type: "RESTORE",
    mode,
    file_name: parsedBackup.fileName || "",
    modules_json: modulesToRestore,
    record_counts_json: restoredCounts,
    checksum: parsedBackup.checksum || "",
    status: "Berhasil"
  });
  await fetchAllData(false);
  report(100, "Pemulihan data selesai!");

  return {
    safetyFileName,
    restoredCounts,
    warnings: Array.from(new Set(warnings))
  };
}
