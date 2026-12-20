import { state } from "../state/store.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { storageKey } from "../lib/config.js";
import { isStudentActive } from "./permissions.js";
import {
  computeStudentReportData,
  getStoredReportConfigs,
  normalizeSemesterKey,
  normalizeSemesterTitle
} from "./reportCard.js";
import {
  CANONICAL_LEDGER_SUBJECTS,
  normalizeTahunPelajaran,
  normalizeSemester,
  normalizeKelasKey,
  normalizeMapelKey,
  extractStudentNisn,
  extractStudentNis,
  cleanIdentityCode,
  resolveEffectiveStudentNisn,
  resolveEffectiveStudentNis,
  matchStudentRecord,
  stableSerialize
} from "./reportKeys.js";
import { getResolvedPrintSignatureContext } from "../services/printIdentityService.js";

const LEDGER_CONFIG_LS_KEY = storageKey("report_card_ledger_configs_v1");
const LEDGER_OVERRIDES_LS_KEY = storageKey("report_card_ledger_overrides_v1");

export { CANONICAL_LEDGER_SUBJECTS };

export function resolveCanonicalSubjectCode(subjectName, subjectsMaster = []) {
  const info = normalizeMapelKey(subjectName, subjectsMaster);
  if (!info.key) return null;
  return { code: info.code, full: info.name, canonical: true };
}

export function buildLedgerScopeKey({ tahunPelajaran, semester, kelas }, dataSource = null) {
  const ds = dataSource || state.data || {};
  return [
    normalizeTahunPelajaran(tahunPelajaran),
    normalizeSemester(semester),
    normalizeKelasKey(kelas, ds.classes)
  ].join("||");
}

export function buildLedgerOverrideKey({ tahunPelajaran, semester, kelas, studentId }, dataSource = null) {
  return [
    buildLedgerScopeKey({ tahunPelajaran, semester, kelas }, dataSource),
    String(studentId || "").trim()
  ].join("||");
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

export function getStoredLedgerConfigs(dataSource = null) {
  const ds = dataSource || state.data || {};
  const mem = Array.isArray(ds.report_card_ledger_configs) ? ds.report_card_ledger_configs : [];
  const loc = readLocalArray(LEDGER_CONFIG_LS_KEY);
  const map = new Map();
  loc.forEach((c) => {
    if (!c) return;
    map.set(buildLedgerScopeKey({ tahunPelajaran: c.tahun_pelajaran, semester: c.semester, kelas: c.kelas }, ds), c);
  });
  mem.forEach((c) => {
    if (!c) return;
    map.set(buildLedgerScopeKey({ tahunPelajaran: c.tahun_pelajaran, semester: c.semester, kelas: c.kelas }, ds), c);
  });
  return Array.from(map.values());
}

export function getStoredLedgerOverrides(dataSource = null) {
  const ds = dataSource || state.data || {};
  const mem = Array.isArray(ds.report_card_ledger_overrides) ? ds.report_card_ledger_overrides : [];
  const loc = readLocalArray(LEDGER_OVERRIDES_LS_KEY);
  const map = new Map();
  loc.forEach((o) => {
    if (!o) return;
    map.set(
      buildLedgerOverrideKey({
        tahunPelajaran: o.tahun_pelajaran,
        semester: o.semester,
        kelas: o.kelas,
        studentId: o.student_id
      }, ds),
      o
    );
  });
  mem.forEach((o) => {
    if (!o) return;
    map.set(
      buildLedgerOverrideKey({
        tahunPelajaran: o.tahun_pelajaran,
        semester: o.semester,
        kelas: o.kelas,
        studentId: o.student_id
      }, ds),
      o
    );
  });
  return Array.from(map.values());
}

export function getDefaultLedgerConfig({ tahunPelajaran, semester, kelas } = {}) {
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext(
    "report_ledger",
    { tahunPelajaran, semester, kelas },
    kelas
  );
  const cleanKelas = String(kelas || "").trim();
  const romanMap = { "1": "I", "2": "II", "3": "III", "4": "IV", "5": "V", "6": "VI" };
  let prettyKelas = cleanKelas;
  const m = cleanKelas.match(/(\d+)\s*([A-Za-z]+)?/);
  if (m) {
    const rom = romanMap[m[1]] || m[1];
    prettyKelas = `Kelas ${rom}${m[2] ? "/" + m[2].toUpperCase() : ""}`;
  }

  return {
    tahun_pelajaran: normalizeTahunPelajaran(tahunPelajaran),
    semester: normalizeSemesterKey(semester),
    kelas: cleanKelas,
    rank_basis: "rata_rata",
    school_label: (school.schoolName || "SD NEGERI 40 BANDA ACEH").toUpperCase(),
    kelas_label: prettyKelas || cleanKelas,
    nama_kepsek: sig.namaKepsek || school.namaKepsek || "",
    nip_kepsek: sig.nipKepsek || school.nipKepsek || "",
    jabatan_wali: cleanKelas ? `Wali ${prettyKelas}` : "Wali Kelas",
    nama_wali: sig.namaGuru || "",
    nip_wali: sig.nipGuru || "",
    tempat_cetak: sig.tempatCetak || school.schoolCity || "Banda Aceh",
    tanggal_cetak_iso: new Date().toISOString().slice(0, 10),
    print_meta_json: {},
    updated_by: "",
    updated_at: null
  };
}

export function getLedgerConfig({ tahunPelajaran, semester, kelas }, dataSource = null) {
  const ds = dataSource || state.data || {};
  const key = buildLedgerScopeKey({ tahunPelajaran, semester, kelas }, ds);
  const found = getStoredLedgerConfigs(ds).find(
    (c) =>
      buildLedgerScopeKey(
        {
          tahunPelajaran: c.tahun_pelajaran,
          semester: c.semester,
          kelas: c.kelas
        },
        ds
      ) === key
  );
  const def = getDefaultLedgerConfig({ tahunPelajaran, semester, kelas });
  if (!found) return def;
  return {
    ...def,
    ...found,
    rank_basis: found.rank_basis === "jumlah" ? "jumlah" : "rata_rata"
  };
}

export function getSavedLedgerOverridesMapForScope({ tahunPelajaran, semester, kelas }, dataSource = null) {
  const ds = dataSource || state.data || {};
  const scopeKey = buildLedgerScopeKey({ tahunPelajaran, semester, kelas }, ds);
  const map = {};
  getStoredLedgerOverrides(ds).forEach((o) => {
    const oScope = buildLedgerScopeKey({
      tahunPelajaran: o.tahun_pelajaran,
      semester: o.semester,
      kelas: o.kelas
    }, ds);
    if (oScope !== scopeKey) return;
    const sid = String(o.student_id || "").trim();
    if (!sid) return;
    const sOv = parseNonNegIntOrNull(o.sakit_override);
    const iOv = parseNonNegIntOrNull(o.izin_override);
    const aOv = parseNonNegIntOrNull(o.alpa_override);
    const nisnOv = cleanIdentityCode(o.nisn_override);
    const nisOv = cleanIdentityCode(o.nis_override);
    if (sOv !== null || iOv !== null || aOv !== null || nisnOv || nisOv) {
      map[sid] = {
        sakit_override: sOv,
        izin_override: iOv,
        alpa_override: aOv,
        nisn_override: nisnOv,
        nis_override: nisOv
      };
    }
  });
  return map;
}

export function buildLedgerBaselineSnapshot({ config, overridesMap = {} } = {}) {
  const c = config || {};
  const cleanConfig = {
    rank_basis: c.rank_basis === "jumlah" ? "jumlah" : "rata_rata",
    school_label: String(c.school_label || "").trim(),
    kelas_label: String(c.kelas_label || "").trim(),
    nama_kepsek: String(c.nama_kepsek || "").trim(),
    nip_kepsek: String(c.nip_kepsek || "").trim(),
    jabatan_wali: String(c.jabatan_wali || "").trim(),
    nama_wali: String(c.nama_wali || "").trim(),
    nip_wali: String(c.nip_wali || "").trim(),
    tempat_cetak: String(c.tempat_cetak || "").trim(),
    tanggal_cetak_iso: String(c.tanggal_cetak_iso || "").slice(0, 10)
  };
  const cleanOverrides = {};
  Object.keys(overridesMap || {})
    .sort()
    .forEach((sid) => {
      const o = overridesMap[sid];
      if (!o) return;
      const s = parseNonNegIntOrNull(o.sakit_override);
      const i = parseNonNegIntOrNull(o.izin_override);
      const a = parseNonNegIntOrNull(o.alpa_override);
      const nisn = cleanIdentityCode(o.nisn_override);
      const nis = cleanIdentityCode(o.nis_override);
      if (s !== null || i !== null || a !== null || nisn || nis) {
        cleanOverrides[String(sid).trim()] = {
          sakit_override: s,
          izin_override: i,
          alpa_override: a,
          nisn_override: nisn,
          nis_override: nis
        };
      }
    });
  return stableSerialize({ config: cleanConfig, overrides: cleanOverrides });
}

export function isLedgerDirty(baselineSnapshot, currentParams) {
  if (!baselineSnapshot) return false;
  return buildLedgerBaselineSnapshot(currentParams) !== baselineSnapshot;
}

export async function saveLedgerConfig(configObj) {
  const clean = {
    tahun_pelajaran: normalizeTahunPelajaran(configObj.tahun_pelajaran),
    semester: normalizeSemesterKey(configObj.semester),
    kelas: String(configObj.kelas || "").trim(),
    rank_basis: configObj.rank_basis === "jumlah" ? "jumlah" : "rata_rata",
    school_label: String(configObj.school_label || "").trim(),
    kelas_label: String(configObj.kelas_label || "").trim(),
    nama_kepsek: String(configObj.nama_kepsek || "").trim(),
    nip_kepsek: String(configObj.nip_kepsek || "").trim(),
    jabatan_wali: String(configObj.jabatan_wali || "").trim(),
    nama_wali: String(configObj.nama_wali || "").trim(),
    nip_wali: String(configObj.nip_wali || "").trim(),
    tempat_cetak: String(configObj.tempat_cetak || "").trim(),
    tanggal_cetak_iso: String(configObj.tanggal_cetak_iso || "").slice(0, 10),
    print_meta_json:
      configObj.print_meta_json && typeof configObj.print_meta_json === "object"
        ? configObj.print_meta_json
        : {},
    updated_by: state.session?.profile?.nama_lengkap || "Admin/Guru",
    updated_at: new Date().toISOString()
  };

  const scopeKey = buildLedgerScopeKey({
    tahunPelajaran: clean.tahun_pelajaran,
    semester: clean.semester,
    kelas: clean.kelas
  });

  const loc = readLocalArray(LEDGER_CONFIG_LS_KEY).filter(
    (c) => buildLedgerScopeKey({ tahunPelajaran: c.tahun_pelajaran, semester: c.semester, kelas: c.kelas }) !== scopeKey
  );
  loc.push(clean);
  writeLocalArray(LEDGER_CONFIG_LS_KEY, loc);

  if (!Array.isArray(state.data.report_card_ledger_configs)) state.data.report_card_ledger_configs = [];
  const idx = state.data.report_card_ledger_configs.findIndex(
    (c) => buildLedgerScopeKey({ tahunPelajaran: c.tahun_pelajaran, semester: c.semester, kelas: c.kelas }) === scopeKey
  );
  if (idx >= 0) state.data.report_card_ledger_configs[idx] = { ...state.data.report_card_ledger_configs[idx], ...clean };
  else state.data.report_card_ledger_configs.push(clean);

  let syncedRemote = false;
  let errorMessage = "";
  try {
    const supabaseClient = getSupabaseClient();
    if (supabaseClient) {
      const { data, error } = await supabaseClient
        .from("report_card_ledger_configs")
        .upsert([clean], { onConflict: "tahun_pelajaran,semester,kelas" })
        .select()
        .single();
      if (!error && data) {
        syncedRemote = true;
        const mIdx = state.data.report_card_ledger_configs.findIndex(
          (c) => buildLedgerScopeKey({ tahunPelajaran: c.tahun_pelajaran, semester: c.semester, kelas: c.kelas }) === scopeKey
        );
        if (mIdx >= 0) state.data.report_card_ledger_configs[mIdx] = data;
      } else if (error) {
        errorMessage = error.message || "Gagal menyinkronkan pengaturan leger.";
      }
    }
  } catch (err) {
    errorMessage = err?.message || "Offline / server belum tersedia.";
  }

  return { config: clean, syncedRemote, errorMessage };
}

function parseNonNegIntOrNull(val) {
  if (val === null || val === undefined || String(val).trim() === "") return null;
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export async function saveLedgerOverridesBatch({ tahunPelajaran, semester, kelas, overridesMap = {} }) {
  const normTahun = normalizeTahunPelajaran(tahunPelajaran);
  const normSem = normalizeSemesterKey(semester);
  const nowIso = new Date().toISOString();
  const actor = state.session?.profile?.nama_lengkap || "Admin/Guru";
  const rowsToUpsert = [];

  if (!Array.isArray(state.data.report_card_ledger_overrides)) state.data.report_card_ledger_overrides = [];
  const loc = readLocalArray(LEDGER_OVERRIDES_LS_KEY);

  Object.entries(overridesMap || {}).forEach(([studentId, draft]) => {
    if (!studentId || !draft) return;
    const sid = String(studentId).trim();
    const oKey = buildLedgerOverrideKey({ tahunPelajaran: normTahun, semester: normSem, kelas, studentId: sid });
    const existing = state.data.report_card_ledger_overrides.find(
      (e) =>
        buildLedgerOverrideKey({
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          studentId: e.student_id
        }) === oKey
    );

    const sakitVal = "sakit_override" in draft ? parseNonNegIntOrNull(draft.sakit_override) : (existing?.sakit_override ?? null);
    const izinVal = "izin_override" in draft ? parseNonNegIntOrNull(draft.izin_override) : (existing?.izin_override ?? null);
    const alpaVal = "alpa_override" in draft ? parseNonNegIntOrNull(draft.alpa_override) : (existing?.alpa_override ?? null);
    const nisnVal = "nisn_override" in draft ? String(draft.nisn_override || "").trim() : String(existing?.nisn_override || "");
    const nisVal = "nis_override" in draft ? String(draft.nis_override || "").trim() : String(existing?.nis_override || "");

    const history = Array.isArray(existing?.history_json) ? [...existing.history_json] : [];
    history.unshift({
      sakit: sakitVal,
      izin: izinVal,
      alpa: alpaVal,
      oleh: actor,
      waktu: nowIso
    });
    if (history.length > 20) history.length = 20;

    const row = {
      tahun_pelajaran: normTahun,
      semester: normSem,
      kelas: String(kelas || "").trim(),
      student_id: sid,
      sakit_override: sakitVal,
      izin_override: izinVal,
      alpa_override: alpaVal,
      nisn_override: nisnVal,
      nis_override: nisVal,
      catatan: String(draft.catatan || existing?.catatan || "").trim(),
      history_json: history,
      updated_by: actor,
      updated_at: nowIso
    };
    rowsToUpsert.push(row);

    const idxMem = state.data.report_card_ledger_overrides.findIndex(
      (e) =>
        buildLedgerOverrideKey({
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          studentId: e.student_id
        }) === oKey
    );
    if (idxMem >= 0) state.data.report_card_ledger_overrides[idxMem] = { ...state.data.report_card_ledger_overrides[idxMem], ...row };
    else state.data.report_card_ledger_overrides.push(row);

    const idxLoc = loc.findIndex(
      (e) =>
        buildLedgerOverrideKey({
          tahunPelajaran: e.tahun_pelajaran,
          semester: e.semester,
          kelas: e.kelas,
          studentId: e.student_id
        }) === oKey
    );
    if (idxLoc >= 0) loc[idxLoc] = row;
    else loc.push(row);
  });

  writeLocalArray(LEDGER_OVERRIDES_LS_KEY, loc);

  let syncedRemote = false;
  let errorMessage = "";
  if (rowsToUpsert.length > 0) {
    try {
      const supabaseClient = getSupabaseClient();
      if (supabaseClient) {
        const { data, error } = await supabaseClient
          .from("report_card_ledger_overrides")
          .upsert(rowsToUpsert, {
            onConflict: "tahun_pelajaran,semester,kelas,student_id"
          })
          .select();
        if (!error) {
          syncedRemote = true;
          if (Array.isArray(data) && data.length > 0) {
            data.forEach((savedRow) => {
              const ok = buildLedgerOverrideKey({
                tahunPelajaran: savedRow.tahun_pelajaran,
                semester: savedRow.semester,
                kelas: savedRow.kelas,
                studentId: savedRow.student_id
              });
              const idxMem = state.data.report_card_ledger_overrides.findIndex(
                (e) =>
                  buildLedgerOverrideKey({
                    tahunPelajaran: e.tahun_pelajaran,
                    semester: e.semester,
                    kelas: e.kelas,
                    studentId: e.student_id
                  }) === ok
              );
              if (idxMem >= 0) state.data.report_card_ledger_overrides[idxMem] = savedRow;
            });
          }
        } else {
          errorMessage = error.message || "Gagal menyimpan override ketidakhadiran.";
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

function isDateInSemesterScope(tanggalIso, tahunPelajaran, semester) {
  const t = String(tanggalIso || "").slice(0, 10);
  const mYear = normalizeTahunPelajaran(tahunPelajaran).match(/^(\d{4})\/(\d{4})$/);
  if (!t || !mYear) return true;
  const startYear = Number(mYear[1]);
  const endYear = Number(mYear[2]);
  const dt = t.match(/^(\d{4})-(\d{2})-/);
  if (!dt) return true;
  const yr = Number(dt[1]);
  const mo = Number(dt[2]);
  const isGenap = normalizeSemester(semester) === "GENAP";
  if (isGenap) {
    return yr === endYear && mo >= 1 && mo <= 6;
  }
  return yr === startYear && mo >= 7 && mo <= 12;
}

/**
 * Menghitung jumlah Sakit, Izin, Alpa otomatis dari absensi harian kelas
 * (deduplikasi 1 status per (student_id, tanggal)), terisolasi dari Laporan Hasil Belajar Murid.
 */
export function computeAutoAbsenceCounts({ studentId, kelas, semester, tahunPelajaran, attendanceRecords = [], classesMaster = null }) {
  const sid = String(studentId || "").trim();
  const targetKelasKey = normalizeKelasKey(kelas, classesMaster || state.data?.classes);

  const dailyRecords = (attendanceRecords || []).filter((r) => {
    if (!r || String(r.student_id || "").trim() !== sid) return false;
    if (targetKelasKey && r.kelas) {
      const recKelasKey = normalizeKelasKey(r.kelas, classesMaster || state.data?.classes);
      if (recKelasKey && recKelasKey !== targetKelasKey) return false;
    }
    if (String(r.mata_pelajaran || "").trim() !== "") return false;
    return true;
  });

  const scoped = dailyRecords.filter((r) => isDateInSemesterScope(r.tanggal, tahunPelajaran, semester));
  const targetList = scoped.length > 0 ? scoped : dailyRecords;

  const dedupByDate = new Map();
  targetList.forEach((rec) => {
    const dateKey = String(rec.tanggal || "").slice(0, 10) || String(rec.id || "");
    dedupByDate.set(dateKey, rec);
  });

  let sakit = 0;
  let izin = 0;
  let alpa = 0;
  let hadir = 0;
  dedupByDate.forEach((rec) => {
    const st = String(rec.status || "").trim().toUpperCase();
    if (st === "S" || st === "SAKIT") sakit += 1;
    else if (st === "I" || st === "IZIN") izin += 1;
    else if (st === "A" || st === "ALPA" || st === "ALPHA") alpa += 1;
    else if (st === "H" || st === "HADIR") hadir += 1;
  });

  return {
    total: dedupByDate.size,
    hadir,
    sakit,
    izin,
    alpa,
    hasData: dedupByDate.size > 0
  };
}

/**
 * Menyusun kolom mata pelajaran kanonik untuk leger (termasuk KKA & seluruh mapel master SAPA)
 * agar selalu tepat sasaran ke computeStudentReportData() milik Laporan Hasil Belajar Murid.
 */
export function buildLedgerSubjectColumns({ kelas, semester, tahunPelajaran, dataSource = null }) {
  const ds = dataSource || state.data || {};
  const masterSubjects = Array.isArray(ds.subjects) ? ds.subjects : [];
  const assessments = Array.isArray(ds.assessments) ? ds.assessments : [];
  const normKelas = normalizeKelasKey(kelas, ds.classes);
  const normSem = normalizeSemester(semester);
  const normTahun = normalizeTahunPelajaran(tahunPelajaran);

  const configs = getStoredReportConfigs(ds).filter(
    (c) =>
      (!normKelas || normalizeKelasKey(c.kelas, ds.classes) === normKelas) &&
      normalizeSemester(c.semester) === normSem &&
      normalizeTahunPelajaran(c.tahun_pelajaran) === normTahun
  );

  const mapByCode = new Map();
  const registerSubject = (rawName, mapelObj = null) => {
    const info = normalizeMapelKey(mapelObj || rawName, masterSubjects);
    if (!info.key) return;
    if (!mapByCode.has(info.code)) {
      mapByCode.set(info.code, {
        code: info.code,
        mapelId: info.mapelId || "",
        full: info.name,
        primaryName: info.name,
        aliases: [...info.aliases]
      });
    } else {
      const existing = mapByCode.get(info.code);
      if (!existing.mapelId && info.mapelId) existing.mapelId = info.mapelId;
      info.aliases.forEach((al) => {
        if (!existing.aliases.includes(al)) existing.aliases.push(al);
      });
      const rawUp = String(rawName || "").trim().toUpperCase();
      if (rawUp && !existing.aliases.includes(rawUp)) existing.aliases.push(rawUp);
    }
  };

  // Urutkan 10 mapel kanonik terlebih dahulu (PAIBD, PP, BIND, MTK, IPAS, PJOK, SR, BING, BA, KKA)
  const core9Codes = ["PAIBD", "PP", "BIND", "MTK", "IPAS", "PJOK", "SR", "BING", "BA"];
  core9Codes.forEach((code) => {
    const def = CANONICAL_LEDGER_SUBJECTS.find((d) => d.code === code);
    if (def) {
      mapByCode.set(def.code, {
        code: def.code,
        mapelId: "",
        full: def.full,
        primaryName: def.full.toUpperCase(),
        aliases: [...def.aliases]
      });
    }
  });

  masterSubjects.forEach((s) => registerSubject(s.nama_mapel, s));
  configs.forEach((c) => registerSubject(c.mata_pelajaran));
  assessments.forEach((a) => registerSubject(a.mata_pelajaran));

  return Array.from(mapByCode.values());
}

/**
 * Menghitung seluruh data Rekap Nilai Rapor (Leger) dengan menarik Nilai Rapor langsung
 * dari computeStudentReportData() milik Laporan Hasil Belajar Murid.
 */
export function computeReportLedgerData({
  kelas,
  semester,
  tahunPelajaran,
  configOverride = null,
  draftOverrides = null,
  dataSource = null
}) {
  const ds = dataSource || state.data || {};
  const normSem = normalizeSemesterKey(semester);
  const normTahun = normalizeTahunPelajaran(tahunPelajaran);
  const normKelas = normalizeKelasKey(kelas, ds.classes);
  const storedCfg = getLedgerConfig({ tahunPelajaran: normTahun, semester: normSem, kelas }, ds);
  const config = configOverride ? { ...storedCfg, ...configOverride } : storedCfg;

  const subjectCols = buildLedgerSubjectColumns({
    kelas,
    semester: normSem,
    tahunPelajaran: normTahun,
    dataSource: ds
  });

  const students = (ds.students || [])
    .filter((s) => isStudentActive(s) && (!normKelas || normalizeKelasKey(s.kelas, ds.classes) === normKelas))
    .sort((a, b) => String(a.nama_lengkap || "").localeCompare(String(b.nama_lengkap || ""), "id"));

  // Single Source of Truth: panggil computeStudentReportData() per mapel dengan isolasi try/catch
  const reportByColCode = new Map();
  subjectCols.forEach((col) => {
    try {
      const targetSubjectName = col.primaryName || col.full || col.code;
      const rep = computeStudentReportData({
        kelas,
        mataPelajaran: targetSubjectName,
        semester: normSem,
        tahunPelajaran: normTahun,
        dataSource: ds
      });
      reportByColCode.set(col.code, {
        subjectName: targetSubjectName,
        report: rep,
        error: null
      });
    } catch (err) {
      if (typeof console !== "undefined" && typeof console.warn === "function") {
        console.warn("[Rekap Nilai Rapor] Gagal menghitung mapel", col.code, err);
      }
      reportByColCode.set(col.code, {
        subjectName: col.full || col.code,
        report: null,
        error: err?.message || "Gagal memuat mapel"
      });
    }
  });

  const storedOverrides = getStoredLedgerOverrides(ds);
  const attendanceRecords = Array.isArray(ds.attendance) ? ds.attendance : [];

  const rows = students.map((stu, idx) => {
    const scores = {};
    const scoreDetails = {};
    let jumlah = 0;
    let validCount = 0;

    subjectCols.forEach((col) => {
      const holder = reportByColCode.get(col.code);
      const repRow = holder?.report?.rows?.find((r) => String(r.studentId) === String(stu.id));
      const val = repRow?.nilaiRapor ?? null;
      scores[col.code] = val !== null && val !== undefined && Number.isFinite(Number(val)) ? Number(val) : null;
      if (scores[col.code] !== null) {
        jumlah += scores[col.code];
        validCount += 1;
      }
      scoreDetails[col.code] = {
        subjectName: holder?.subjectName || col.full,
        missingComponents: repRow?.missingComponents || [],
        avgSlm: repRow?.avgSlm ?? null,
        sts: repRow?.sts ?? null,
        sas: repRow?.sas ?? null,
        sikap: repRow?.sikap ?? null,
        kehadiran: repRow?.kehadiran ?? null,
        error: holder?.error || null
      };
    });

    const totalSum = validCount > 0 ? jumlah : null;
    const avgScore = validCount > 0 ? Math.round((jumlah / validCount) * 10) / 10 : null;

    const targetScopeKey = buildLedgerScopeKey({ tahunPelajaran: normTahun, semester: normSem, kelas }, ds);
    const storedOv = storedOverrides.find((o) => {
      const oScope = buildLedgerScopeKey(
        { tahunPelajaran: o.tahun_pelajaran, semester: o.semester, kelas: o.kelas },
        ds
      );
      return oScope === targetScopeKey && matchStudentRecord(o, stu);
    });
    const draftOv = draftOverrides && draftOverrides[stu.id] ? draftOverrides[stu.id] : null;

    const autoAbs = computeAutoAbsenceCounts({
      studentId: stu.id,
      kelas,
      semester: normSem,
      tahunPelajaran: normTahun,
      attendanceRecords,
      classesMaster: ds.classes
    });

    const effSakitOv =
      draftOv && "sakit_override" in draftOv ? draftOv.sakit_override : storedOv?.sakit_override ?? null;
    const effIzinOv =
      draftOv && "izin_override" in draftOv ? draftOv.izin_override : storedOv?.izin_override ?? null;
    const effAlpaOv =
      draftOv && "alpa_override" in draftOv ? draftOv.alpa_override : storedOv?.alpa_override ?? null;

    const sakit = effSakitOv !== null && effSakitOv !== undefined && effSakitOv !== "" ? Number(effSakitOv) : autoAbs.sakit;
    const izin = effIzinOv !== null && effIzinOv !== undefined && effIzinOv !== "" ? Number(effIzinOv) : autoAbs.izin;
    const alpa = effAlpaOv !== null && effAlpaOv !== undefined && effAlpaOv !== "" ? Number(effAlpaOv) : autoAbs.alpa;
    const isAbsOverride =
      (effSakitOv !== null && effSakitOv !== undefined && effSakitOv !== "") ||
      (effIzinOv !== null && effIzinOv !== undefined && effIzinOv !== "") ||
      (effAlpaOv !== null && effAlpaOv !== undefined && effAlpaOv !== "");

    const nisnResolved = resolveEffectiveStudentNisn(stu, storedOv);
    const nisResolved = resolveEffectiveStudentNis(stu, storedOv);
    const hasDraftNisn = Boolean(draftOv && "nisn_override" in draftOv);
    const hasDraftNis = Boolean(draftOv && "nis_override" in draftOv);
    const nisn = nisnResolved.hasMaster
      ? nisnResolved.value
      : hasDraftNisn
        ? cleanIdentityCode(draftOv.nisn_override)
        : nisnResolved.value;
    const nis = nisResolved.hasMaster
      ? nisResolved.value
      : hasDraftNis
        ? cleanIdentityCode(draftOv.nis_override)
        : nisResolved.value;

    return {
      no: idx + 1,
      studentId: stu.id,
      namaLengkap: stu.nama_lengkap,
      nisn,
      nis,
      hasMasterNisn: nisnResolved.hasMaster,
      hasMasterNis: nisResolved.hasMaster,
      scores,
      scoreDetails,
      validCount,
      jumlah: totalSum,
      rataRata: avgScore,
      sakit,
      izin,
      alpa,
      autoAbsence: autoAbs,
      isAbsOverride,
      rank: null
    };
  });

  const rankBasis = config.rank_basis === "jumlah" ? "jumlah" : "rata_rata";
  const rankable = rows
    .filter((r) => (rankBasis === "jumlah" ? r.jumlah !== null : r.rataRata !== null))
    .sort((a, b) => {
      const va = rankBasis === "jumlah" ? a.jumlah : a.rataRata;
      const vb = rankBasis === "jumlah" ? b.jumlah : b.rataRata;
      return vb - va;
    });

  let lastVal = null;
  let lastRank = 0;
  rankable.forEach((r, idx) => {
    const val = rankBasis === "jumlah" ? r.jumlah : r.rataRata;
    if (lastVal !== val) {
      lastRank = idx + 1;
      lastVal = val;
    }
    r.rank = lastRank;
  });

  const calcAvg = (getter) => {
    const vals = rows.map(getter).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    if (vals.length === 0) return null;
    return vals.reduce((acc, v) => acc + Number(v), 0) / vals.length;
  };
  const calcSum = (getter) => {
    const vals = rows.map(getter).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    if (vals.length === 0) return 0;
    return vals.reduce((acc, v) => acc + Number(v), 0);
  };

  const footer = {
    subjects: {},
    jumlahAvg: calcAvg((r) => r.jumlah),
    rataRataAvg: calcAvg((r) => r.rataRata),
    sakitSum: calcSum((r) => r.sakit),
    izinSum: calcSum((r) => r.izin),
    alpaSum: calcSum((r) => r.alpa)
  };
  subjectCols.forEach((col) => {
    footer.subjects[col.code] = calcAvg((r) => r.scores[col.code]);
  });

  return {
    config,
    subjectCols,
    rows,
    footer
  };
}
