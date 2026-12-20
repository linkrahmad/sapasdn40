import { state } from "../state/store.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { storageKey } from "../lib/config.js";
import {
  isAdminUser,
  isStudentActive,
  isAssessmentForClass
} from "./permissions.js";
import {
  normalizeTahunPelajaran,
  normalizeSemester,
  toStorageSemester,
  normalizeKelasKey,
  normalizeMapelKey,
  matchesCanonicalMapel,
  matchStudentRecord,
  cleanIdentityCode,
  resolveEffectiveStudentNisn,
  resolveEffectiveStudentNis,
  stableSerialize
} from "./reportKeys.js";

function normalizeTeacherType(profile) {
  return String(profile?.jenis_guru || "").trim().toUpperCase();
}

const REPORT_CONFIG_LS_KEY = storageKey("report_card_configs_v1");
const REPORT_ENTRIES_LS_KEY = storageKey("report_card_entries_v1");

/**
 * Pembulatan matematika standar (half-up: 76.5 -> 77, 76.4 -> 76).
 */
export function roundHalfUp(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return num >= 0 ? Math.floor(num + 0.5) : Math.ceil(num - 0.5);
}

export function clampScore(value, min = 0, max = 100) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.max(min, Math.min(max, num));
}

export function normalizeSemesterKey(sem) {
  return toStorageSemester(sem);
}

export function normalizeSemesterTitle(sem) {
  return normalizeSemester(sem);
}

export function normalizeKeyPart(val) {
  return String(val || "").trim().toUpperCase();
}

export function buildReportScopeKey({ tahunPelajaran, semester, kelas, mataPelajaran }, dataSource = null) {
  const ds = dataSource || state.data || {};
  const mapelInfo = normalizeMapelKey(mataPelajaran, ds.subjects);
  return [
    normalizeTahunPelajaran(tahunPelajaran),
    normalizeSemester(semester),
    normalizeKelasKey(kelas, ds.classes),
    mapelInfo.key || normalizeKeyPart(mataPelajaran)
  ].join("||");
}

export function buildReportEntryKey({ tahunPelajaran, semester, kelas, mataPelajaran, studentId }, dataSource = null) {
  return [
    buildReportScopeKey({ tahunPelajaran, semester, kelas, mataPelajaran }, dataSource),
    String(studentId || "").trim()
  ].join("||");
}

export function getDefaultReportConfig({ tahunPelajaran, semester, kelas, mataPelajaran } = {}) {
  return {
    tahun_pelajaran: normalizeTahunPelajaran(tahunPelajaran),
    semester: normalizeSemesterKey(semester),
    kelas: String(kelas || "").trim(),
    mata_pelajaran: String(mataPelajaran || "").trim(),
    kktp: 73,
    batas_layak: null,
    batas_mahir: null,
    bobot_slm: 40,
    bobot_sts: 20,
    bobot_sas: 20,
    bobot_kehadiran: 10,
    bobot_sikap: 10,
    normalize_weights: false,
    allow_partial_score: false,
    attendance_mode: "auto",
    slm_order_json: [],
    print_meta_json: {},
    updated_by: "",
    updated_at: null
  };
}

/**
 * Snapshot kanonik tanpa field timestamp agar komparasi isDirty 100% akurat.
 */
export function buildReportBaselineSnapshot({ config, entriesMap = {} } = {}) {
  const c = config || {};
  const cleanConfig = {
    kktp: Number.isFinite(Number(c.kktp)) ? Number(c.kktp) : 73,
    batas_layak:
      c.batas_layak !== null && c.batas_layak !== undefined && c.batas_layak !== ""
        ? Number(c.batas_layak)
        : null,
    batas_mahir:
      c.batas_mahir !== null && c.batas_mahir !== undefined && c.batas_mahir !== ""
        ? Number(c.batas_mahir)
        : null,
    bobot_slm: Number.isFinite(Number(c.bobot_slm)) ? Number(c.bobot_slm) : 40,
    bobot_sts: Number.isFinite(Number(c.bobot_sts)) ? Number(c.bobot_sts) : 20,
    bobot_sas: Number.isFinite(Number(c.bobot_sas)) ? Number(c.bobot_sas) : 20,
    bobot_kehadiran: Number.isFinite(Number(c.bobot_kehadiran)) ? Number(c.bobot_kehadiran) : 10,
    bobot_sikap: Number.isFinite(Number(c.bobot_sikap)) ? Number(c.bobot_sikap) : 10,
    normalize_weights: Boolean(c.normalize_weights),
    allow_partial_score: Boolean(c.allow_partial_score),
    attendance_mode: ["auto", "daily", "subject"].includes(c.attendance_mode) ? c.attendance_mode : "auto"
  };

  const cleanEntries = {};
  Object.keys(entriesMap || {})
    .sort()
    .forEach((sid) => {
      const e = entriesMap[sid];
      if (!e) return;
      const sikap =
        e.sikap !== null && e.sikap !== undefined && e.sikap !== "" && Number.isFinite(Number(e.sikap))
          ? clampScore(e.sikap, 0, 100)
          : null;
      const ov =
        e.kehadiran_override !== null &&
        e.kehadiran_override !== undefined &&
        e.kehadiran_override !== "" &&
        Number.isFinite(Number(e.kehadiran_override))
          ? clampScore(e.kehadiran_override, 0, 100)
          : null;
      if (sikap !== null || ov !== null) {
        cleanEntries[String(sid).trim()] = { sikap, kehadiran_override: ov };
      }
    });

  return stableSerialize({ config: cleanConfig, entries: cleanEntries });
}

export function isReportDirty(baselineSnapshot, currentParams) {
  if (!baselineSnapshot) return false;
  return buildReportBaselineSnapshot(currentParams) !== baselineSnapshot;
}

/**
 * Menghitung batas Tahapan Capaian Pembelajaran berdasarkan KKTP dinamis
 * atau override manual guru (batas_layak, batas_mahir).
 */
export function computeCapaianBounds(kktpRaw = 73, customLayakRaw = null, customMahirRaw = null) {
  const kktpParsed = Number(kktpRaw);
  const kktp = Number.isFinite(kktpParsed)
    ? roundHalfUp(Math.max(0, Math.min(100, kktpParsed)))
    : 73;

  const hasCustomLayak =
    customLayakRaw !== null &&
    customLayakRaw !== undefined &&
    customLayakRaw !== "" &&
    Number.isFinite(Number(customLayakRaw));
  const hasCustomMahir =
    customMahirRaw !== null &&
    customMahirRaw !== undefined &&
    customMahirRaw !== "" &&
    Number.isFinite(Number(customMahirRaw));

  let batasLayak;
  let batasMahir;

  if (!hasCustomLayak && !hasCustomMahir && kktp === 73) {
    batasLayak = 81;
    batasMahir = 90;
  } else {
    const autoLayak = Math.min(100, kktp + roundHalfUp((100 - kktp) / 3));
    const autoMahir = Math.min(100, kktp + roundHalfUp((2 * (100 - kktp)) / 3));
    batasLayak = hasCustomLayak ? roundHalfUp(Number(customLayakRaw)) : autoLayak;
    batasMahir = hasCustomMahir ? roundHalfUp(Number(customMahirRaw)) : autoMahir;
  }

  batasLayak = Math.max(kktp, Math.min(100, batasLayak));
  batasMahir = Math.max(batasLayak, Math.min(100, batasMahir));

  return {
    kktp,
    batas_layak: batasLayak,
    batas_mahir: batasMahir,
    butuhMax: Math.max(0, kktp - 1),
    berkMin: kktp,
    berkMax: Math.max(kktp, batasLayak - 1),
    layakMin: batasLayak,
    layakMax: Math.max(batasLayak, batasMahir - 1),
    mahirMin: batasMahir,
    mahirMax: 100
  };
}

export function determineReportCapaian(nilai, boundsOrKktp = 73) {
  if (nilai === null || nilai === undefined || nilai === "" || !Number.isFinite(Number(nilai))) {
    return { label: "-", shortLabel: "-", tone: "slate" };
  }
  const n = Number(nilai);
  const bounds =
    boundsOrKktp && typeof boundsOrKktp === "object" && "batas_layak" in boundsOrKktp
      ? boundsOrKktp
      : computeCapaianBounds(boundsOrKktp);

  if (n < bounds.kktp) {
    return { label: "Butuh Intervensi", shortLabel: "Butuh Intervensi", tone: "rose" };
  }
  if (n < bounds.batas_layak) {
    return { label: "Berkembang", shortLabel: "Berkembang", tone: "amber" };
  }
  if (n < bounds.batas_mahir) {
    return { label: "Layak", shortLabel: "Layak", tone: "sky" };
  }
  return { label: "Mahir", shortLabel: "Mahir", tone: "emerald" };
}

/**
 * Menghitung skor Kehadiran 0-100 secara dual-scope (Harian Kelas vs Mapel)
 * dengan deduplikasi dan dukungan Override Manual guru.
 */
export function calculateStudentAttendanceScore({
  studentId,
  kelas,
  mataPelajaran,
  attendanceRecords = [],
  viewerRole = "ADMIN",
  attendanceMode = "auto",
  manualOverride = null,
  subjectsMaster = null,
  classesMaster = null
}) {
  const sid = String(studentId || "").trim();
  const targetKelasKey = normalizeKelasKey(kelas, classesMaster || state.data?.classes);
  const subMaster = subjectsMaster || state.data?.subjects;

  const matchingRecords = (attendanceRecords || []).filter((r) => {
    if (!r || String(r.student_id || "").trim() !== sid) return false;
    if (targetKelasKey && r.kelas) {
      const recKelasKey = normalizeKelasKey(r.kelas, classesMaster || state.data?.classes);
      if (recKelasKey && recKelasKey !== targetKelasKey) return false;
    }
    return true;
  });

  const subjectRecords = matchingRecords.filter(
    (r) => String(r.mata_pelajaran || "").trim() !== "" && matchesCanonicalMapel(r.mata_pelajaran, mataPelajaran, subMaster)
  );
  const dailyRecords = matchingRecords.filter((r) => String(r.mata_pelajaran || "").trim() === "");

  let selectedRecords = [];
  let source = "Belum ada data";

  if (attendanceMode === "daily") {
    selectedRecords = dailyRecords;
    source = dailyRecords.length > 0 ? "Harian Kelas" : "Belum ada data";
  } else if (attendanceMode === "subject") {
    selectedRecords = subjectRecords;
    source = subjectRecords.length > 0 ? "Mapel" : "Belum ada data";
  } else {
    if (viewerRole === "GURU_KELAS") {
      selectedRecords = dailyRecords;
      source = dailyRecords.length > 0 ? "Harian Kelas" : "Belum ada data";
    } else if (subjectRecords.length > 0) {
      selectedRecords = subjectRecords;
      source = "Mapel";
    } else if (dailyRecords.length > 0) {
      selectedRecords = dailyRecords;
      source = "Harian Kelas";
    }
  }

  const dedupMap = new Map();
  selectedRecords.forEach((rec) => {
    const tgl = String(rec.tanggal || "").slice(0, 10) || String(rec.id || "");
    const sesi = source === "Mapel" ? String(rec.sesi || "").trim() : "";
    const key = source === "Mapel" ? `${tgl}::${sesi}` : tgl;
    dedupMap.set(key, rec);
  });

  const deduped = Array.from(dedupMap.values());
  let hadir = 0;
  let sakit = 0;
  let izin = 0;
  let alpa = 0;

  deduped.forEach((rec) => {
    const st = String(rec.status || "").trim().toUpperCase();
    if (st === "H" || st === "HADIR") hadir += 1;
    else if (st === "S" || st === "SAKIT") sakit += 1;
    else if (st === "I" || st === "IZIN") izin += 1;
    else if (st === "A" || st === "ALPA" || st === "ALPHA") alpa += 1;
  });

  const total = deduped.length;
  let autoScore = 100;
  if (total === 0 || alpa === 0) {
    autoScore = 100;
  } else {
    autoScore = Math.max(0, Math.min(100, roundHalfUp(((total - alpa) / total) * 100)));
  }

  const hasOverride =
    manualOverride !== null &&
    manualOverride !== undefined &&
    manualOverride !== "" &&
    Number.isFinite(Number(manualOverride));

  const finalScore = hasOverride
    ? Math.max(0, Math.min(100, roundHalfUp(Number(manualOverride))))
    : autoScore;

  return {
    score: finalScore,
    autoScore,
    isOverride: hasOverride,
    source: hasOverride ? "Override Manual" : source,
    autoSource: source,
    stats: { total, hadir, sakit, izin, alpa }
  };
}

export function getViewerAttendanceRole(profile = state.session?.profile) {
  if (isAdminUser(profile)) return "ADMIN";
  const jenis = normalizeTeacherType(profile);
  if (jenis.includes("KELAS")) return "GURU_KELAS";
  return "GURU_MAPEL";
}

function readLocalArray(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writeLocalArray(key, arr) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.isArray(arr) ? arr : []));
  } catch (_) {}
}

export function getStoredReportConfigs(dataSource = null) {
  const ds = dataSource || state.data || {};
  const inMemory = Array.isArray(ds.report_card_configs) ? ds.report_card_configs : [];
  const inLocal = readLocalArray(REPORT_CONFIG_LS_KEY);
  const map = new Map();
  inLocal.forEach((c) => {
    if (!c) return;
    map.set(
      buildReportScopeKey(
        {
          tahunPelajaran: c.tahun_pelajaran,
          semester: c.semester,
          kelas: c.kelas,
          mataPelajaran: c.mata_pelajaran
        },
        ds
      ),
      c
    );
  });
  inMemory.forEach((c) => {
    if (!c) return;
    map.set(
      buildReportScopeKey(
        {
          tahunPelajaran: c.tahun_pelajaran,
          semester: c.semester,
          kelas: c.kelas,
          mataPelajaran: c.mata_pelajaran
        },
        ds
      ),
      c
    );
  });
  return Array.from(map.values());
}

export function getStoredReportEntries(dataSource = null) {
  const ds = dataSource || state.data || {};
  const inMemory = Array.isArray(ds.report_card_entries) ? ds.report_card_entries : [];
  const inLocal = readLocalArray(REPORT_ENTRIES_LS_KEY);
  const map = new Map();
  inLocal.forEach((e) => {
    if (!e) return;
    map.set(
      buildReportEntryKey(
        {
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          mataPelajaran: e.mata_pelajaran,
          studentId: e.student_id
        },
        ds
      ),
      e
    );
  });
  inMemory.forEach((e) => {
    if (!e) return;
    map.set(
      buildReportEntryKey(
        {
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          mataPelajaran: e.mata_pelajaran,
          studentId: e.student_id
        },
        ds
      ),
      e
    );
  });
  return Array.from(map.values());
}

export function getReportConfig({ tahunPelajaran, semester, kelas, mataPelajaran }, dataSource = null) {
  const ds = dataSource || state.data || {};
  const scopeKey = buildReportScopeKey({ tahunPelajaran, semester, kelas, mataPelajaran }, ds);
  const existing = getStoredReportConfigs(ds).find(
    (c) =>
      buildReportScopeKey(
        {
          tahunPelajaran: c.tahun_pelajaran,
          semester: c.semester,
          kelas: c.kelas,
          mataPelajaran: c.mata_pelajaran
        },
        ds
      ) === scopeKey
  );
  const defaults = getDefaultReportConfig({ tahunPelajaran, semester, kelas, mataPelajaran });
  if (!existing) return defaults;
  return {
    ...defaults,
    ...existing,
    kktp: Number.isFinite(Number(existing.kktp)) ? Number(existing.kktp) : defaults.kktp,
    batas_layak:
      existing.batas_layak !== null && existing.batas_layak !== undefined && existing.batas_layak !== ""
        ? Number(existing.batas_layak)
        : null,
    batas_mahir:
      existing.batas_mahir !== null && existing.batas_mahir !== undefined && existing.batas_mahir !== ""
        ? Number(existing.batas_mahir)
        : null,
    bobot_slm: Number.isFinite(Number(existing.bobot_slm)) ? Number(existing.bobot_slm) : 40,
    bobot_sts: Number.isFinite(Number(existing.bobot_sts)) ? Number(existing.bobot_sts) : 20,
    bobot_sas: Number.isFinite(Number(existing.bobot_sas)) ? Number(existing.bobot_sas) : 20,
    bobot_kehadiran: Number.isFinite(Number(existing.bobot_kehadiran)) ? Number(existing.bobot_kehadiran) : 10,
    bobot_sikap: Number.isFinite(Number(existing.bobot_sikap)) ? Number(existing.bobot_sikap) : 10,
    normalize_weights: Boolean(existing.normalize_weights),
    allow_partial_score: Boolean(existing.allow_partial_score),
    attendance_mode: existing.attendance_mode || "auto",
    slm_order_json: Array.isArray(existing.slm_order_json) ? existing.slm_order_json : [],
    print_meta_json:
      existing.print_meta_json && typeof existing.print_meta_json === "object"
        ? existing.print_meta_json
        : {}
  };
}

export function getSavedEntriesMapForScope({ tahunPelajaran, semester, kelas, mataPelajaran }, dataSource = null) {
  const ds = dataSource || state.data || {};
  const scopeKey = buildReportScopeKey({ tahunPelajaran, semester, kelas, mataPelajaran }, ds);
  const map = {};
  getStoredReportEntries(ds).forEach((e) => {
    const eScope = buildReportScopeKey(
      {
        tahunPelajaran: e.tahun_pelajaran,
        semester: e.semester,
        kelas: e.kelas,
        mataPelajaran: e.mata_pelajaran
      },
      ds
    );
    if (eScope !== scopeKey) return;
    const sid = String(e.student_id || "").trim();
    if (!sid) return;
    map[sid] = {
      sikap:
        e.sikap !== null && e.sikap !== undefined && e.sikap !== "" && Number.isFinite(Number(e.sikap))
          ? clampScore(e.sikap, 0, 100)
          : null,
      kehadiran_override:
        e.kehadiran_override !== null &&
        e.kehadiran_override !== undefined &&
        e.kehadiran_override !== "" &&
        Number.isFinite(Number(e.kehadiran_override))
          ? clampScore(e.kehadiran_override, 0, 100)
          : null
    };
  });
  return map;
}

function getManualFallbackEntry({ student, kelas, mataPelajaran, semester, tahunPelajaran }, dataSource = null) {
  const ds = dataSource || state.data || {};
  const normSem = normalizeSemester(semester);
  const normTahun = normalizeTahunPelajaran(tahunPelajaran);
  const normKelas = normalizeKelasKey(kelas, ds.classes);
  const legacyList = Array.isArray(ds.student_manual_scores) ? ds.student_manual_scores : [];
  return legacyList.find(
    (m) =>
      matchStudentRecord(m, student) &&
      (!m.kelas || normalizeKelasKey(m.kelas, ds.classes) === normKelas) &&
      matchesCanonicalMapel(m.mata_pelajaran, mataPelajaran, ds.subjects) &&
      normalizeSemester(m.semester) === normSem &&
      (!m.tahun_pelajaran || normalizeTahunPelajaran(m.tahun_pelajaran) === normTahun)
  );
}

export async function saveReportCardConfig(configObj) {
  const clean = {
    tahun_pelajaran: normalizeTahunPelajaran(configObj.tahun_pelajaran),
    semester: normalizeSemesterKey(configObj.semester),
    kelas: String(configObj.kelas || "").trim(),
    mata_pelajaran: String(configObj.mata_pelajaran || "").trim(),
    kktp: clampScore(configObj.kktp, 0, 100) ?? 73,
    batas_layak:
      configObj.batas_layak !== null && configObj.batas_layak !== undefined && configObj.batas_layak !== ""
        ? clampScore(configObj.batas_layak, 0, 100)
        : null,
    batas_mahir:
      configObj.batas_mahir !== null && configObj.batas_mahir !== undefined && configObj.batas_mahir !== ""
        ? clampScore(configObj.batas_mahir, 0, 100)
        : null,
    bobot_slm: Math.max(0, Number(configObj.bobot_slm) || 0),
    bobot_sts: Math.max(0, Number(configObj.bobot_sts) || 0),
    bobot_sas: Math.max(0, Number(configObj.bobot_sas) || 0),
    bobot_kehadiran: Math.max(0, Number(configObj.bobot_kehadiran) || 0),
    bobot_sikap: Math.max(0, Number(configObj.bobot_sikap) || 0),
    normalize_weights: Boolean(configObj.normalize_weights),
    allow_partial_score: Boolean(configObj.allow_partial_score),
    attendance_mode: ["auto", "daily", "subject"].includes(configObj.attendance_mode)
      ? configObj.attendance_mode
      : "auto",
    slm_order_json: Array.isArray(configObj.slm_order_json) ? configObj.slm_order_json : [],
    print_meta_json:
      configObj.print_meta_json && typeof configObj.print_meta_json === "object"
        ? configObj.print_meta_json
        : {},
    updated_by: state.session?.profile?.nama_lengkap || "Admin/Guru",
    updated_at: new Date().toISOString()
  };

  const scopeKey = buildReportScopeKey({
    tahunPelajaran: clean.tahun_pelajaran,
    semester: clean.semester,
    kelas: clean.kelas,
    mataPelajaran: clean.mata_pelajaran
  });

  const existingLocal = readLocalArray(REPORT_CONFIG_LS_KEY).filter(
    (c) =>
      buildReportScopeKey({
        tahunPelajaran: c.tahun_pelajaran,
        semester: c.semester,
        kelas: c.kelas,
        mataPelajaran: c.mata_pelajaran
      }) !== scopeKey
  );
  existingLocal.push(clean);
  writeLocalArray(REPORT_CONFIG_LS_KEY, existingLocal);

  if (!Array.isArray(state.data.report_card_configs)) state.data.report_card_configs = [];
  const idx = state.data.report_card_configs.findIndex(
    (c) =>
      buildReportScopeKey({
        tahunPelajaran: c.tahun_pelajaran,
        semester: c.semester,
        kelas: c.kelas,
        mataPelajaran: c.mata_pelajaran
      }) === scopeKey
  );
  if (idx >= 0) {
    state.data.report_card_configs[idx] = { ...state.data.report_card_configs[idx], ...clean };
  } else {
    state.data.report_card_configs.push(clean);
  }

  let syncedRemote = false;
  let errorMessage = "";
  try {
    const supabaseClient = getSupabaseClient();
    if (supabaseClient) {
      let { data, error } = await supabaseClient
        .from("report_card_configs")
        .upsert([clean], { onConflict: "tahun_pelajaran,semester,kelas,mata_pelajaran" })
        .select()
        .single();

      // Safe fallback jika kolom allow_partial_score belum ditambahkan ke tabel live Supabase
      if (error && /allow_partial_score/i.test(String(error.message || ""))) {
        const legacyPayload = { ...clean };
        delete legacyPayload.allow_partial_score;
        const retry = await supabaseClient
          .from("report_card_configs")
          .upsert([legacyPayload], { onConflict: "tahun_pelajaran,semester,kelas,mata_pelajaran" })
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (!error && data) {
        syncedRemote = true;
        const mergedSaved = { ...clean, ...data, allow_partial_score: clean.allow_partial_score };
        const mIdx = state.data.report_card_configs.findIndex(
          (c) =>
            buildReportScopeKey({
              tahunPelajaran: c.tahun_pelajaran,
              semester: c.semester,
              kelas: c.kelas,
              mataPelajaran: c.mata_pelajaran
            }) === scopeKey
        );
        if (mIdx >= 0) state.data.report_card_configs[mIdx] = mergedSaved;
      } else if (error) {
        errorMessage = error.message || "Gagal sinkronisasi konfigurasi ke server.";
      }
    }
  } catch (err) {
    errorMessage = err?.message || "Offline / server belum tersedia.";
  }

  return { config: clean, syncedRemote, errorMessage };
}

export async function saveReportCardEntriesBatch({
  tahunPelajaran,
  semester,
  kelas,
  mataPelajaran,
  entriesMap = {}
}) {
  const normTahun = normalizeTahunPelajaran(tahunPelajaran);
  const normSem = normalizeSemesterKey(semester);
  const nowIso = new Date().toISOString();
  const actor = state.session?.profile?.nama_lengkap || "Admin/Guru";
  const rowsToUpsert = [];

  if (!Array.isArray(state.data.report_card_entries)) state.data.report_card_entries = [];
  const localEntries = readLocalArray(REPORT_ENTRIES_LS_KEY);

  Object.entries(entriesMap || {}).forEach(([studentId, draft]) => {
    if (!studentId || !draft) return;
    const sid = String(studentId).trim();
    const sikapVal =
      draft.sikap !== null && draft.sikap !== undefined && draft.sikap !== ""
        ? clampScore(draft.sikap, 0, 100)
        : null;
    const overrideVal =
      draft.kehadiran_override !== null &&
      draft.kehadiran_override !== undefined &&
      draft.kehadiran_override !== ""
        ? clampScore(draft.kehadiran_override, 0, 100)
        : null;

    const entryKey = buildReportEntryKey({
      tahunPelajaran: normTahun,
      semester: normSem,
      kelas,
      mataPelajaran,
      studentId: sid
    });

    const existing = state.data.report_card_entries.find(
      (e) =>
        buildReportEntryKey({
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          mataPelajaran: e.mata_pelajaran,
          studentId: e.student_id
        }) === entryKey
    );

    const history = Array.isArray(existing?.history_json) ? [...existing.history_json] : [];
    const prevSikap = existing?.sikap ?? null;
    const prevOverride = existing?.kehadiran_override ?? null;
    if (prevSikap !== sikapVal || prevOverride !== overrideVal) {
      history.unshift({
        sikap_lama: prevSikap,
        sikap_baru: sikapVal,
        kehadiran_override_lama: prevOverride,
        kehadiran_override_baru: overrideVal,
        oleh: actor,
        waktu: nowIso
      });
      if (history.length > 20) history.length = 20;
    }

    const row = {
      tahun_pelajaran: normTahun,
      semester: normSem,
      kelas: String(kelas || "").trim(),
      mata_pelajaran: String(mataPelajaran || "").trim(),
      student_id: sid,
      sikap: sikapVal,
      kehadiran_override: overrideVal,
      catatan: String(draft.catatan || "").trim(),
      history_json: history,
      updated_by: actor,
      updated_at: nowIso
    };

    rowsToUpsert.push(row);

    const idxMem = state.data.report_card_entries.findIndex(
      (e) =>
        buildReportEntryKey({
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          mataPelajaran: e.mata_pelajaran,
          studentId: e.student_id
        }) === entryKey
    );
    if (idxMem >= 0) {
      state.data.report_card_entries[idxMem] = { ...state.data.report_card_entries[idxMem], ...row };
    } else {
      state.data.report_card_entries.push(row);
    }

    const idxLoc = localEntries.findIndex(
      (e) =>
        buildReportEntryKey({
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          mataPelajaran: e.mata_pelajaran,
          studentId: e.student_id
        }) === entryKey
    );
    if (idxLoc >= 0) localEntries[idxLoc] = row;
    else localEntries.push(row);
  });

  writeLocalArray(REPORT_ENTRIES_LS_KEY, localEntries);

  let syncedRemote = false;
  let errorMessage = "";
  if (rowsToUpsert.length > 0) {
    try {
      const supabaseClient = getSupabaseClient();
      if (supabaseClient) {
        const { data, error } = await supabaseClient
          .from("report_card_entries")
          .upsert(rowsToUpsert, {
            onConflict: "tahun_pelajaran,semester,kelas,mata_pelajaran,student_id"
          })
          .select();
        if (!error) {
          syncedRemote = true;
          if (Array.isArray(data) && data.length > 0) {
            data.forEach((savedRow) => {
              const ek = buildReportEntryKey({
                tahunPelajaran: savedRow.tahun_pelajaran,
                semester: savedRow.semester,
                kelas: savedRow.kelas,
                mataPelajaran: savedRow.mata_pelajaran,
                studentId: savedRow.student_id
              });
              const idxMem = state.data.report_card_entries.findIndex(
                (e) =>
                  buildReportEntryKey({
                    tahunPelajaran: e.tahun_pelajaran,
                    semester: e.semester,
                    kelas: e.kelas,
                    mataPelajaran: e.mata_pelajaran,
                    studentId: e.student_id
                  }) === ek
              );
              if (idxMem >= 0) state.data.report_card_entries[idxMem] = savedRow;
            });
          }
        } else {
          errorMessage = error.message || "Gagal menyimpan nilai laporan ke server.";
        }
      }
    } catch (err) {
      errorMessage = err?.message || "Offline / server belum tersedia.";
    }
  } else {
    syncedRemote = true;
  }

  return { count: rowsToUpsert.length, syncedRemote, errorMessage };
}

/**
 * Menghitung seluruh tabel Laporan Hasil Belajar Murid sesuai model 5-komponen CONTOH REKAP.
 * Digunakan bersama (Single Source of Truth) oleh Laporan Hasil Belajar Murid DAN Rekap Nilai Rapor.
 */
export function computeStudentReportData({
  kelas,
  mataPelajaran,
  semester,
  tahunPelajaran,
  configOverride = null,
  draftEntries = null,
  draftIdentities = null,
  previewIncomplete = false,
  dataSource = null
}) {
  const ds = dataSource || state.data || {};
  const normSem = normalizeSemester(semester);
  const normTahun = normalizeTahunPelajaran(tahunPelajaran);
  const normKelas = normalizeKelasKey(kelas, ds.classes);
  const viewerRole = getViewerAttendanceRole(state.session?.profile);

  const storedConfig = getReportConfig(
    {
      tahunPelajaran: normTahun,
      semester,
      kelas,
      mataPelajaran
    },
    ds
  );
  const config = configOverride ? { ...storedConfig, ...configOverride } : storedConfig;
  const allowPartial = Boolean(previewIncomplete || config.allow_partial_score);
  const bounds = computeCapaianBounds(config.kktp, config.batas_layak, config.batas_mahir);

  const wSlm = Math.max(0, Number(config.bobot_slm) || 0);
  const wSts = Math.max(0, Number(config.bobot_sts) || 0);
  const wSas = Math.max(0, Number(config.bobot_sas) || 0);
  const wHad = Math.max(0, Number(config.bobot_kehadiran) || 0);
  const wSik = Math.max(0, Number(config.bobot_sikap) || 0);
  const totalWeight = wSlm + wSts + wSas + wHad + wSik;
  const weightValid = totalWeight === 100 || (config.normalize_weights && totalWeight > 0);
  const weightDenom = config.normalize_weights && totalWeight > 0 ? totalWeight : 100;

  const classAssessments = (ds.assessments || []).filter((a) => {
    const targetOk =
      !normKelas ||
      (Array.isArray(a.kelas_target)
        ? a.kelas_target.some((k) => normalizeKelasKey(k, ds.classes) === normKelas)
        : isAssessmentForClass(a, kelas) || normalizeKelasKey(a.kelas_target, ds.classes) === normKelas);
    const matchMapel = !mataPelajaran || matchesCanonicalMapel(a.mata_pelajaran, mataPelajaran, ds.subjects);
    const matchSem = !semester || normalizeSemester(a.semester) === normSem;
    const matchTahun =
      !normTahun || !a.tahun_pelajaran || normalizeTahunPelajaran(a.tahun_pelajaran) === normTahun;
    return targetOk && matchMapel && matchSem && matchTahun;
  });

  const slmAssessments = classAssessments
    .filter((a) => {
      const jenis = String(a.jenis_sumatif || "").toUpperCase();
      return !jenis.includes("TENGAH") && !jenis.includes("AKHIR SEMESTER") && !jenis.includes("SAS");
    })
    .sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());

  const stsAssessments = classAssessments
    .filter((a) => String(a.jenis_sumatif || "").toUpperCase().includes("TENGAH"))
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

  const sasAssessments = classAssessments
    .filter((a) => {
      const j = String(a.jenis_sumatif || "").toUpperCase();
      return j.includes("AKHIR SEMESTER") || j === "SAS";
    })
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

  const slmColumns = slmAssessments.map((a, idx) => ({
    id: a.id,
    shortLabel: `SUMATIF ${idx + 1}`,
    title: a.judul || `Sumatif ${idx + 1}`
  }));

  const students = (ds.students || [])
    .filter((s) => isStudentActive(s) && (!normKelas || normalizeKelasKey(s.kelas, ds.classes) === normKelas))
    .sort((a, b) => String(a.nama_lengkap || "").localeCompare(String(b.nama_lengkap || ""), "id"));

  const sessions = Array.isArray(ds.exam_sessions) ? ds.exam_sessions : [];
  const attendanceRecords = Array.isArray(ds.attendance) ? ds.attendance : [];
  const storedEntries = getStoredReportEntries(ds);
  const storedLedgerOverrides = Array.isArray(ds.report_card_ledger_overrides)
    ? ds.report_card_ledger_overrides
    : [];

  function getLatestScoreForStudent(studentId, assessments) {
    for (const asm of assessments) {
      const matched = sessions
        .filter(
          (ses) =>
            String(ses.assessment_id || "") === String(asm.id) &&
            String(ses.student_id || "") === String(studentId) &&
            String(ses.status || "").toLowerCase() === "selesai" &&
            ses.skor !== null &&
            ses.skor !== undefined &&
            Number.isFinite(Number(ses.skor))
        )
        .sort(
          (a, b) =>
            new Date(b.created_at || b.started_at || 0).getTime() -
            new Date(a.created_at || a.started_at || 0).getTime()
        );
      if (matched.length > 0) return Number(matched[0].skor);
    }
    return null;
  }

  const rows = students.map((st, idx) => {
    const slmScores = {};
    const slmValues = [];
    slmAssessments.forEach((asm) => {
      const val = getLatestScoreForStudent(st.id, [asm]);
      slmScores[asm.id] = val;
      if (val !== null) slmValues.push(val);
    });

    const avgSlm =
      slmValues.length > 0
        ? roundHalfUp(slmValues.reduce((acc, v) => acc + v, 0) / slmValues.length)
        : null;
    const sts = stsAssessments.length > 0 ? getLatestScoreForStudent(st.id, stsAssessments) : null;
    const sas = sasAssessments.length > 0 ? getLatestScoreForStudent(st.id, sasAssessments) : null;

    const targetScope = buildReportScopeKey(
      { tahunPelajaran: normTahun, semester, kelas, mataPelajaran },
      ds
    );
    const storedEntry = storedEntries.find((e) => {
      const eScope = buildReportScopeKey(
        {
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          mataPelajaran: e.mata_pelajaran
        },
        ds
      );
      return eScope === targetScope && matchStudentRecord(e, st);
    });
    const draftEntry = draftEntries && draftEntries[st.id] ? draftEntries[st.id] : null;
    const draftIdn = draftIdentities && draftIdentities[st.id] ? draftIdentities[st.id] : null;
    const ledgerOv = storedLedgerOverrides.find(
      (o) =>
        (!o.tahun_pelajaran || normalizeTahunPelajaran(o.tahun_pelajaran) === normTahun) &&
        (!o.semester || normalizeSemester(o.semester) === normSem) &&
        (!o.kelas || normalizeKelasKey(o.kelas, ds.classes) === normKelas) &&
        matchStudentRecord(o, st)
    );
    const nisnResolved = resolveEffectiveStudentNisn(st, ledgerOv);
    const nisResolved = resolveEffectiveStudentNis(st, ledgerOv);
    const effectiveNisn =
      draftIdn && "nisn" in draftIdn ? cleanIdentityCode(draftIdn.nisn) : nisnResolved.value;
    const effectiveNis =
      draftIdn && "nis" in draftIdn ? cleanIdentityCode(draftIdn.nis) : nisResolved.value;
    const legacyEntry = getManualFallbackEntry(
      {
        student: st,
        kelas,
        mataPelajaran,
        semester,
        tahunPelajaran: normTahun
      },
      ds
    );

    const effectiveSikapRaw =
      draftEntry && "sikap" in draftEntry
        ? draftEntry.sikap
        : storedEntry && storedEntry.sikap !== null && storedEntry.sikap !== undefined
          ? storedEntry.sikap
          : legacyEntry?.nilai_guru ?? null;
    const sikap =
      effectiveSikapRaw !== null &&
      effectiveSikapRaw !== undefined &&
      effectiveSikapRaw !== "" &&
      Number.isFinite(Number(effectiveSikapRaw))
        ? clampScore(Number(effectiveSikapRaw), 0, 100)
        : null;

    const effectiveOverrideRaw =
      draftEntry && "kehadiran_override" in draftEntry
        ? draftEntry.kehadiran_override
        : storedEntry?.kehadiran_override ?? null;

    const attendanceInfo = calculateStudentAttendanceScore({
      studentId: st.id,
      kelas,
      mataPelajaran,
      attendanceRecords,
      viewerRole,
      attendanceMode: config.attendance_mode || "auto",
      manualOverride: effectiveOverrideRaw,
      subjectsMaster: ds.subjects,
      classesMaster: ds.classes
    });

    const kehadiran = attendanceInfo.score;

    const missingComponents = [];
    if (wSlm > 0 && avgSlm === null) missingComponents.push("SLM belum ada");
    if (wSts > 0 && sts === null) missingComponents.push("STS belum ada");
    if (wSas > 0 && sas === null) missingComponents.push("SAS belum ada");
    if (wSik > 0 && sikap === null) missingComponents.push("Sikap belum diisi");

    let nilaiRapor = null;
    let isPreviewRapor = false;

    if (weightValid) {
      if (missingComponents.length === 0) {
        const weighted =
          (avgSlm ?? 0) * wSlm +
          (sts ?? 0) * wSts +
          (sas ?? 0) * wSas +
          (kehadiran ?? 0) * wHad +
          (sikap ?? 0) * wSik;
        nilaiRapor = roundHalfUp(weighted / weightDenom);
      } else if (allowPartial) {
        let presentWeight = 0;
        let presentWeightedSum = 0;
        if (wSlm > 0 && avgSlm !== null) {
          presentWeight += wSlm;
          presentWeightedSum += avgSlm * wSlm;
        }
        if (wSts > 0 && sts !== null) {
          presentWeight += wSts;
          presentWeightedSum += sts * wSts;
        }
        if (wSas > 0 && sas !== null) {
          presentWeight += wSas;
          presentWeightedSum += sas * wSas;
        }
        if (wHad > 0 && kehadiran !== null) {
          presentWeight += wHad;
          presentWeightedSum += kehadiran * wHad;
        }
        if (wSik > 0 && sikap !== null) {
          presentWeight += wSik;
          presentWeightedSum += sikap * wSik;
        }
        if (presentWeight > 0) {
          nilaiRapor = roundHalfUp(presentWeightedSum / presentWeight);
          isPreviewRapor = true;
        }
      }
    }

    const capaian = determineReportCapaian(nilaiRapor, bounds);

    return {
      no: idx + 1,
      studentId: st.id,
      namaLengkap: st.nama_lengkap,
      nisn: effectiveNisn,
      nis: effectiveNis,
      hasMasterNisn: nisnResolved.hasMaster,
      hasMasterNis: nisResolved.hasMaster,
      jenisKelamin: st.jenis_kelamin || "L",
      slmScores,
      avgSlm,
      sts,
      sas,
      kehadiran,
      attendanceInfo,
      sikap,
      nilaiRapor,
      isPreviewRapor,
      missingComponents,
      capaian,
      rank: null
    };
  });

  const rankedList = rows
    .filter((r) => r.nilaiRapor !== null && Number.isFinite(r.nilaiRapor))
    .sort((a, b) => b.nilaiRapor - a.nilaiRapor);

  let lastScore = null;
  let lastRank = 0;
  rankedList.forEach((r, idx) => {
    if (lastScore !== r.nilaiRapor) {
      lastRank = idx + 1;
      lastScore = r.nilaiRapor;
    }
    r.rank = lastRank;
  });

  const calcColAvg = (getter) => {
    const vals = rows.map(getter).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + Number(b), 0) / vals.length;
  };

  const columnAverages = {
    slm: {},
    avgSlm: calcColAvg((r) => r.avgSlm),
    sts: calcColAvg((r) => r.sts),
    sas: calcColAvg((r) => r.sas),
    kehadiran: calcColAvg((r) => r.kehadiran),
    sikap: calcColAvg((r) => r.sikap),
    nilaiRapor: calcColAvg((r) => r.nilaiRapor)
  };
  slmColumns.forEach((c) => {
    columnAverages.slm[c.id] = calcColAvg((r) => r.slmScores[c.id]);
  });

  const capaianCounts = {
    "Butuh Intervensi": 0,
    Berkembang: 0,
    Layak: 0,
    Mahir: 0
  };
  rows.forEach((r) => {
    if (r.capaian?.label && r.capaian.label in capaianCounts) {
      capaianCounts[r.capaian.label] += 1;
    }
  });

  return {
    config,
    bounds,
    totalWeight,
    weightValid,
    weightDenom,
    viewerRole,
    slmColumns,
    hasSts: stsAssessments.length > 0,
    hasSas: sasAssessments.length > 0,
    rows,
    columnAverages,
    capaianCounts
  };
}

export function bulkFillEmptySikapEntries({
  rows,
  draftEntries = {},
  fillValue = 85
}) {
  const numericVal = clampScore(fillValue, 0, 100);
  if (numericVal === null) return { nextDraft: { ...draftEntries }, updatedCount: 0 };
  const nextDraft = { ...draftEntries };
  let updatedCount = 0;

  (rows || []).forEach((r) => {
    const curDraft = nextDraft[r.studentId] || {};
    const effectiveSikap =
      "sikap" in curDraft ? curDraft.sikap : r.sikap;
    if (effectiveSikap === null || effectiveSikap === undefined || effectiveSikap === "") {
      nextDraft[r.studentId] = {
        ...curDraft,
        sikap: numericVal
      };
      updatedCount += 1;
    }
  });

  return { nextDraft, updatedCount };
}
