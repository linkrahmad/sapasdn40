import { state } from "../state/store.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { storageKey } from "../lib/config.js";
import { isStudentActive } from "./permissions.js";
import {
  computeStudentReportData,
  getStoredReportConfigs,
  normalizeSemesterKey,
  normalizeSemesterTitle,
  roundHalfUp
} from "./reportCard.js";
import { getResolvedPrintSignatureContext } from "../services/printIdentityService.js";

const LEDGER_CONFIG_LS_KEY = storageKey("report_card_ledger_configs_v1");
const LEDGER_OVERRIDES_LS_KEY = storageKey("report_card_ledger_overrides_v1");

/**
 * Pemetaan kode kanonik mata pelajaran sesuai REKAP Nilai Rapor_2.xlsx dan master SAPA.
 */
export const CANONICAL_LEDGER_SUBJECTS = [
  { code: "PAIBD", full: "Pendidikan Agama Islam dan Budi Pekerti", aliases: ["PENDIDIKAN AGAMA ISLAM", "PENDIDIKAN AGAMA ISLAM DAN BUDI PEKERTI", "PAI", "PAIBP", "PAIBD"] },
  { code: "PP", full: "Pendidikan Pancasila", aliases: ["PENDIDIKAN PANCASILA", "PP", "PPKN", "PANCASILA", "PENDIDIKAN PANCASILA DAN KEWARGANEGARAAN"] },
  { code: "BIND", full: "Bahasa Indonesia", aliases: ["BAHASA INDONESIA", "BIND", "B. INDONESIA", "B INDONESIA"] },
  { code: "MTK", full: "Matematika", aliases: ["MATEMATIKA", "MTK"] },
  { code: "IPAS", full: "Ilmu Pengetahuan Alam dan Sosial", aliases: ["IPAS", "ILMU PENGETAHUAN ALAM DAN SOSIAL"] },
  { code: "PJOK", full: "Pendidikan Jasmani, Olahraga, dan Kesehatan", aliases: ["PJOK", "PENDIDIKAN JASMANI OLAHRAGA DAN KESEHATAN", "PENDIDIKAN JASMANI, OLAHRAGA, DAN KESEHATAN", "PENJASKES"] },
  { code: "SR", full: "Seni Rupa", aliases: ["SENI RUPA", "SR", "SENI", "SENI MUSIK", "SENI BUDAYA", "SBDP"] },
  { code: "BING", full: "Bahasa Inggris", aliases: ["BAHASA INGGRIS", "BING", "B. INGGRIS", "B INGGRIS"] },
  { code: "BA", full: "Bahasa Aceh", aliases: ["BAHASA ACEH", "BA", "B.ACEH", "B. ACEH", "B ACEH"] }
];

export function resolveCanonicalSubjectCode(subjectName, subjectsMaster = []) {
  const upper = String(subjectName || "").trim().toUpperCase();
  if (!upper || upper === "LAINNYA (ISI MANUAL)") return null;

  for (const def of CANONICAL_LEDGER_SUBJECTS) {
    if (def.code === upper || def.aliases.includes(upper)) {
      return { code: def.code, full: def.full, canonical: true };
    }
  }

  const found = (subjectsMaster || []).find(
    (s) => String(s.nama_mapel || "").trim().toUpperCase() === upper || String(s.kode_mapel || "").trim().toUpperCase() === upper
  );
  if (found) {
    const k = String(found.kode_mapel || "").trim().toUpperCase();
    for (const def of CANONICAL_LEDGER_SUBJECTS) {
      if (def.code === k || def.aliases.includes(k)) {
        return { code: def.code, full: found.nama_mapel || def.full, canonical: true };
      }
    }
    const fallbackCode = k || upper.split(/\s+/).map((w) => w[0]).join("").slice(0, 6) || upper;
    return { code: fallbackCode, full: found.nama_mapel || upper, canonical: false };
  }

  const short = upper.split(/\s+/).map((w) => w[0]).join("").slice(0, 6) || upper;
  return { code: short, full: subjectName, canonical: false };
}

export function buildLedgerScopeKey({ tahunPelajaran, semester, kelas }) {
  return [
    String(tahunPelajaran || "2026/2027").trim(),
    normalizeSemesterKey(semester),
    String(kelas || "").trim()
  ].join("||");
}

export function buildLedgerOverrideKey({ tahunPelajaran, semester, kelas, studentId }) {
  return [
    buildLedgerScopeKey({ tahunPelajaran, semester, kelas }),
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

export function getStoredLedgerConfigs() {
  const mem = Array.isArray(state.data.report_card_ledger_configs) ? state.data.report_card_ledger_configs : [];
  const loc = readLocalArray(LEDGER_CONFIG_LS_KEY);
  const map = new Map();
  loc.forEach((c) => {
    if (!c) return;
    map.set(buildLedgerScopeKey({ tahunPelajaran: c.tahun_pelajaran, semester: c.semester, kelas: c.kelas }), c);
  });
  mem.forEach((c) => {
    if (!c) return;
    map.set(buildLedgerScopeKey({ tahunPelajaran: c.tahun_pelajaran, semester: c.semester, kelas: c.kelas }), c);
  });
  return Array.from(map.values());
}

export function getStoredLedgerOverrides() {
  const mem = Array.isArray(state.data.report_card_ledger_overrides) ? state.data.report_card_ledger_overrides : [];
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
      }),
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
      }),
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
    tahun_pelajaran: String(tahunPelajaran || "2026/2027").trim(),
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

export function getLedgerConfig({ tahunPelajaran, semester, kelas }) {
  const key = buildLedgerScopeKey({ tahunPelajaran, semester, kelas });
  const found = getStoredLedgerConfigs().find(
    (c) =>
      buildLedgerScopeKey({
        tahunPelajaran: c.tahun_pelajaran,
        semester: c.semester,
        kelas: c.kelas
      }) === key
  );
  const def = getDefaultLedgerConfig({ tahunPelajaran, semester, kelas });
  if (!found) return def;
  return {
    ...def,
    ...found,
    rank_basis: found.rank_basis === "jumlah" ? "jumlah" : "rata_rata"
  };
}

export async function saveLedgerConfig(configObj) {
  const clean = {
    tahun_pelajaran: String(configObj.tahun_pelajaran || "2026/2027").trim(),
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
  const normSem = normalizeSemesterKey(semester);
  const nowIso = new Date().toISOString();
  const actor = state.session?.profile?.nama_lengkap || "Admin/Guru";
  const rowsToUpsert = [];

  if (!Array.isArray(state.data.report_card_ledger_overrides)) state.data.report_card_ledger_overrides = [];
  const loc = readLocalArray(LEDGER_OVERRIDES_LS_KEY);

  Object.entries(overridesMap || {}).forEach(([studentId, draft]) => {
    if (!studentId || !draft) return;
    const sid = String(studentId).trim();
    const oKey = buildLedgerOverrideKey({ tahunPelajaran, semester: normSem, kelas, studentId: sid });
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
      tahun_pelajaran: String(tahunPelajaran || "2026/2027").trim(),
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
  const mYear = String(tahunPelajaran || "").match(/^(\d{4})\s*\/\s*(\d{4})$/);
  if (!t || !mYear) return true;
  const startYear = Number(mYear[1]);
  const endYear = Number(mYear[2]);
  const dt = t.match(/^(\d{4})-(\d{2})-/);
  if (!dt) return true;
  const yr = Number(dt[1]);
  const mo = Number(dt[2]);
  const isGenap = normalizeSemesterTitle(semester) === "GENAP";
  if (isGenap) {
    return yr === endYear && mo >= 1 && mo <= 6;
  }
  return yr === startYear && mo >= 7 && mo <= 12;
}

/**
 * Menghitung jumlah Sakit, Izin, Alpa otomatis dari absensi harian kelas
 * (deduplikasi 1 status per (student_id, tanggal)), terisolasi dari Laporan Hasil Belajar Murid.
 */
export function computeAutoAbsenceCounts({ studentId, kelas, semester, tahunPelajaran, attendanceRecords = [] }) {
  const sid = String(studentId || "").trim();
  const targetKelas = String(kelas || "").trim();

  const dailyRecords = (attendanceRecords || []).filter((r) => {
    if (!r || String(r.student_id || "").trim() !== sid) return false;
    if (targetKelas && r.kelas && String(r.kelas).trim() !== targetKelas) return false;
    if (String(r.mata_pelajaran || "").trim() !== "") return false;
    return true;
  });

  // Prioritaskan filter jendela tanggal semester jika ada catatan pada semester tersebut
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
 * Menyusun kolom mata pelajaran kanonik untuk leger & memetakan masing-masing ke nama mapel persis di SAPA
 * agar pemanggilan computeStudentReportData() 100% akurat & single source of truth.
 */
export function buildLedgerSubjectColumns({ kelas, semester, tahunPelajaran, dataSource = null }) {
  const ds = dataSource || state.data;
  const masterSubjects = Array.isArray(ds.subjects) ? ds.subjects : [];
  const assessments = Array.isArray(ds.assessments) ? ds.assessments : [];
  const configs = getStoredReportConfigs().filter(
    (c) =>
      String(c.kelas || "").trim() === String(kelas || "").trim() &&
      normalizeSemesterKey(c.semester) === normalizeSemesterKey(semester) &&
      String(c.tahun_pelajaran || "").trim() === String(tahunPelajaran || "").trim()
  );

  const candidatesByCode = new Map();
  const addCandidate = (rawName) => {
    const upper = String(rawName || "").trim().toUpperCase();
    if (!upper || upper === "LAINNYA (ISI MANUAL)") return;
    const resolved = resolveCanonicalSubjectCode(upper, masterSubjects);
    if (!resolved) return;
    if (!candidatesByCode.has(resolved.code)) {
      candidatesByCode.set(resolved.code, {
        code: resolved.code,
        full: resolved.full,
        candidates: []
      });
    }
    const entry = candidatesByCode.get(resolved.code);
    if (!entry.candidates.includes(upper)) entry.candidates.push(upper);
  };

  masterSubjects.forEach((s) => addCandidate(s.nama_mapel));
  configs.forEach((c) => addCandidate(c.mata_pelajaran));
  assessments.forEach((a) => addCandidate(a.mata_pelajaran));

  const cols = CANONICAL_LEDGER_SUBJECTS.map((def) => {
    const hit = candidatesByCode.get(def.code);
    return {
      code: def.code,
      full: hit?.full || def.full,
      candidates: hit?.candidates || def.aliases
    };
  });

  // Tambahkan mapel ekstra di luar 9 mapel kanonik bila ada di master/asesmen aktif
  candidatesByCode.forEach((val, code) => {
    if (!CANONICAL_LEDGER_SUBJECTS.some((d) => d.code === code)) {
      cols.push(val);
    }
  });

  return cols;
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
  const ds = dataSource || state.data;
  const normSem = normalizeSemesterKey(semester);
  const storedCfg = getLedgerConfig({ tahunPelajaran, semester: normSem, kelas });
  const config = configOverride ? { ...storedCfg, ...configOverride } : storedCfg;

  const subjectCols = buildLedgerSubjectColumns({
    kelas,
    semester: normSem,
    tahunPelajaran,
    dataSource: ds
  });

  const students = (ds.students || [])
    .filter((s) => isStudentActive(s) && (!kelas || s.kelas === kelas))
    .sort((a, b) => String(a.nama_lengkap || "").localeCompare(String(b.nama_lengkap || ""), "id"));

  // Hitung report data per kolom mapel menggunakan computeStudentReportData() (Single Source of Truth)
  const reportByColCode = new Map();
  subjectCols.forEach((col) => {
    // Pilih kandidat mata_pelajaran yang punya konfigurasi/data paling lengkap agar matching tepat
    let chosenReport = null;
    for (const candidateName of col.candidates) {
      const rep = computeStudentReportData({
        kelas,
        mataPelajaran: candidateName,
        semester: normSem,
        tahunPelajaran,
        dataSource: ds
      });
      const hasAnyValue = rep.rows.some(
        (r) => r.nilaiRapor !== null || r.avgSlm !== null || r.sts !== null || r.sas !== null || r.sikap !== null
      );
      if (hasAnyValue) {
        chosenReport = {
          subjectName: candidateName,
          report: rep
        };
        break;
      }
      if (!chosenReport) {
        chosenReport = {
          subjectName: candidateName,
          report: rep
        };
      }
    }
    if (chosenReport) {
      reportByColCode.set(col.code, chosenReport);
    }
  });

  const storedOverrides = getStoredLedgerOverrides();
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
        kehadiran: repRow?.kehadiran ?? null
      };
    });

    const totalSum = validCount > 0 ? jumlah : null;
    const avgScore = validCount > 0 ? Math.round((jumlah / validCount) * 10) / 10 : null;

    const oKey = buildLedgerOverrideKey({ tahunPelajaran, semester: normSem, kelas, studentId: stu.id });
    const storedOv = storedOverrides.find(
      (o) =>
        buildLedgerOverrideKey({
          tahunPelajaran: o.tahun_pelajaran,
          semester: o.semester,
          kelas: o.kelas,
          studentId: o.student_id
        }) === oKey
    );
    const draftOv = draftOverrides && draftOverrides[stu.id] ? draftOverrides[stu.id] : null;

    const autoAbs = computeAutoAbsenceCounts({
      studentId: stu.id,
      kelas,
      semester: normSem,
      tahunPelajaran,
      attendanceRecords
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

    const nisn =
      (draftOv && "nisn_override" in draftOv ? draftOv.nisn_override : storedOv?.nisn_override) ||
      stu.nisn ||
      "";
    const nis =
      (draftOv && "nis_override" in draftOv ? draftOv.nis_override : storedOv?.nis_override) ||
      stu.nis ||
      "";

    return {
      no: idx + 1,
      studentId: stu.id,
      namaLengkap: stu.nama_lengkap,
      nisn: String(nisn || "").trim(),
      nis: String(nis || "").trim(),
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

  // Ranking kompetisi (1, 1, 3) berdasarkan rata_rata (default) atau jumlah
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

  // Footer: mapel = AVERAGE, JUMLAH = AVERAGE (bukan SUM!), RATA-RATA = AVERAGE, Ketidakhadiran = SUM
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
