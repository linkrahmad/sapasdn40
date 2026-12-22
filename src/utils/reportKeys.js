/**
 * Helper normalisasi kunci kanonik bersama antara "Laporan Hasil Belajar Murid" dan "Rekap Nilai Rapor".
 * Memastikan tahun pelajaran, semester ('GANJIL' / 'GENAP'), kelas, mata pelajaran, dan murid
 * selalu cocok secara konsisten meskipun format label berbeda.
 */

export const CANONICAL_LEDGER_SUBJECTS = [
  {
    code: "PAIBD",
    full: "Pendidikan Agama Islam dan Budi Pekerti",
    aliases: ["PAIBD", "PAIBP", "PAI", "PENDIDIKAN AGAMA ISLAM", "PENDIDIKAN AGAMA ISLAM DAN BUDI PEKERTI", "AGAMA ISLAM"]
  },
  {
    code: "PP",
    full: "Pendidikan Pancasila",
    aliases: ["PP", "PPKN", "PKN", "PANCASILA", "PENDIDIKAN PANCASILA", "PENDIDIKAN PANCASILA DAN KEWARGANEGARAAN"]
  },
  {
    code: "BIND",
    full: "Bahasa Indonesia",
    aliases: ["BIND", "B. INDONESIA", "B INDONESIA", "BINDO", "BAHASA INDONESIA"]
  },
  {
    code: "MTK",
    full: "Matematika",
    aliases: ["MTK", "MAT", "MATEMATIKA"]
  },
  {
    code: "IPAS",
    full: "Ilmu Pengetahuan Alam dan Sosial",
    aliases: ["IPAS", "IPA", "IPS", "ILMU PENGETAHUAN ALAM DAN SOSIAL"]
  },
  {
    code: "PJOK",
    full: "Pendidikan Jasmani, Olahraga, dan Kesehatan",
    aliases: [
      "PJOK",
      "PENJASKES",
      "PENJAS",
      "PENDIDIKAN JASMANI OLAHRAGA DAN KESEHATAN",
      "PENDIDIKAN JASMANI, OLAHRAGA, DAN KESEHATAN"
    ]
  },
  {
    code: "SR",
    full: "Seni Rupa",
    aliases: ["SR", "SENI RUPA", "SENI", "SBDP", "SENI BUDAYA", "SENI MUSIK", "SENI TARI"]
  },
  {
    code: "BING",
    full: "Bahasa Inggris",
    aliases: ["BING", "B. INGGRIS", "B INGGRIS", "BAHASA INGGRIS", "INGGRIS"]
  },
  {
    code: "BA",
    full: "Bahasa Aceh",
    aliases: ["BA", "B. ACEH", "B.ACEH", "B ACEH", "BAHASA ACEH"]
  },
  {
    code: "KKA",
    full: "Koding dan Kecerdasan Artifisial",
    aliases: ["KKA", "KDKA", "KODING", "KECERDASAN ARTIFISIAL", "KODING DAN KECERDASAN ARTIFISIAL"]
  }
];

export function normalizeTahunPelajaran(val) {
  const clean = String(val || "2026/2027")
    .trim()
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s*-\s*/g, "/");
  return clean || "2026/2027";
}

/**
 * Selalu menormalisasi semester menjadi 'GANJIL' atau 'GENAP' untuk perbandingan & penguncian key.
 */
export function normalizeSemester(val) {
  const raw = String(val || "").trim().toUpperCase();
  if (!raw) return "GANJIL";
  if (raw === "2" || raw.includes("2") || raw.includes("GENAP")) return "GENAP";
  return "GANJIL";
}

/**
 * Konversi ke label baku penyimpanan/select (`1 (Ganjil)` / `2 (Genap)`).
 */
export function toStorageSemester(val) {
  return normalizeSemester(val) === "GENAP" ? "2 (Genap)" : "1 (Ganjil)";
}

/**
 * Validasi format Tahun Pelajaran YYYY/YYYY dengan tahun kedua = tahun pertama + 1.
 */
export function isValidTahunPelajaranFormat(val) {
  const m = String(val || "").trim().match(/^(\d{4})\/(\d{4})$/);
  if (!m) return false;
  const y1 = Number(m[1]);
  const y2 = Number(m[2]);
  return Number.isInteger(y1) && Number.isInteger(y2) && y2 === y1 + 1 && y1 >= 2000 && y1 <= 2100;
}

/**
 * Menentukan semester kalender (Jul-Des = GANJIL, Jan-Jun = GENAP).
 */
export function getCalendarSemester(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return "GANJIL";
  return d.getMonth() >= 6 ? "GANJIL" : "GENAP";
}

/**
 * Menurunkan Tahun Pelajaran & Semester dari tanggal record lama (Jul-Des = Y/(Y+1) GANJIL, Jan-Jun = (Y-1)/Y GENAP).
 */
export function derivePeriodFromDate(dateInput) {
  if (!dateInput) return null;
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = d.getMonth();
  if (m >= 6) {
    return { tahunPelajaran: `${y}/${y + 1}`, semesterCode: "GANJIL" };
  }
  return { tahunPelajaran: `${y - 1}/${y}`, semesterCode: "GENAP" };
}

/**
 * Mengambil periode efektif dari Identitas Sekolah untuk dokumen cetak & default pembuatan data baru.
 * Tidak pernah mengembalikan "SEMUA" untuk dokumen cetak resmi.
 */
export function getEffectivePrintPeriod(school = {}) {
  const tahunPelajaran = normalizeTahunPelajaran(school?.tahunPelajaran || "2026/2027");
  const rawSem = String(school?.semesterAktif || "GANJIL").trim().toUpperCase();
  const semesterCode = rawSem === "SEMUA" || rawSem === "ALL" ? getCalendarSemester() : normalizeSemester(rawSem);
  return {
    tahunPelajaran,
    semesterCode,
    semesterLabel: semesterCode === "GENAP" ? "Genap" : "Ganjil",
    semesterStorage: semesterCode === "GENAP" ? "2 (Genap)" : "1 (Ganjil)"
  };
}

/**
 * Mengumpulkan daftar Tahun Pelajaran dinamis: (tahun_sekarang - 1) s.d. (tahun_sekarang + 6)
 * ditambah seluruh tahun unik yang tercatat di data SAPA.
 */
export function collectDynamicAcademicYears({
  assessments = [],
  administrations = [],
  attendance = [],
  reportConfigs = [],
  ledgerConfigs = [],
  schoolSettings = {}
} = {}) {
  const yearSet = new Set();
  const nowYear = new Date().getFullYear();
  const minStart = Math.min(2025, nowYear - 1);
  const maxStart = Math.max(2028, nowYear + 6);
  for (let y = minStart; y <= maxStart; y++) {
    yearSet.add(`${y}/${y + 1}`);
  }
  const addIfValid = (val) => {
    const clean = String(val || "").trim().replace(/\s*[-/]\s*/g, "/");
    if (isValidTahunPelajaranFormat(clean)) yearSet.add(clean);
  };
  addIfValid(schoolSettings?.tahunPelajaran);
  (assessments || []).forEach((a) => addIfValid(a?.tahun_pelajaran));
  (administrations || []).forEach((d) => addIfValid(d?.tahun_pelajaran));
  (reportConfigs || []).forEach((c) => addIfValid(c?.tahun_pelajaran));
  (ledgerConfigs || []).forEach((c) => addIfValid(c?.tahun_pelajaran));
  (attendance || []).forEach((att) => {
    if (att?.tahun_pelajaran) addIfValid(att.tahun_pelajaran);
    else if (att?.tanggal) {
      const der = derivePeriodFromDate(att.tanggal);
      if (der?.tahunPelajaran) yearSet.add(der.tahunPelajaran);
    }
  });
  return Array.from(yearSet).sort((a, b) => a.localeCompare(b));
}

const ROMAN_TO_GRADE = {
  VI: "6",
  IV: "4",
  V: "5",
  III: "3",
  II: "2",
  I: "1"
};

function stripClassTextToCanonical(raw) {
  let s = String(raw || "").trim().toUpperCase();
  if (!s) return "";
  s = s.replace(/^KELAS\s+/i, "").replace(/^KLS\.?\s*/i, "").trim();
  // Ganti angka romawi kelas SD (VI, IV, V, III, II, I) dengan angka arab
  const romMatch = s.match(/^(VI|IV|V|III|II|I)[\s/\-_.]*([A-Z0-9]*)$/);
  if (romMatch) {
    const arab = ROMAN_TO_GRADE[romMatch[1]] || romMatch[1];
    s = `${arab}${romMatch[2] || ""}`;
  }
  return s.replace(/[\s/\-_.]*/g, "");
}

/**
 * Normalisasi kelas lewat ID master kelas atau bentuk kanonik ('Kelas 6B', '6B', 'Kelas VI/B' -> '6B').
 */
export function normalizeKelasKey(val, classesMaster = []) {
  const raw = String(val || "").trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  const list = Array.isArray(classesMaster) ? classesMaster : [];

  const byId = list.find((c) => String(c?.id || "").trim() === raw);
  if (byId) {
    return stripClassTextToCanonical(byId.nama_kelas || raw) || String(byId.id);
  }

  const byName = list.find((c) => String(c?.nama_kelas || "").trim().toLowerCase() === lower);
  if (byName) {
    return stripClassTextToCanonical(byName.nama_kelas || raw);
  }

  return stripClassTextToCanonical(raw);
}

/**
 * Normalisasi mata pelajaran lewat master mapel SAPA (id / kode_mapel / nama_mapel)
 * dan fallback ke pemetaan kode kanonik (PAIBD, PP, BIND, MTK, IPAS, PJOK, SR, BING, BA, KKA).
 */
export function normalizeMapelKey(mapel, subjectsMaster = []) {
  const rawStr =
    mapel && typeof mapel === "object"
      ? String(mapel.id || mapel.nama_mapel || mapel.kode_mapel || "").trim()
      : String(mapel || "").trim();
  const upper = rawStr.toUpperCase();
  if (!upper || upper === "LAINNYA (ISI MANUAL)") {
    return { key: "", mapelId: "", code: "", name: "", aliases: [] };
  }

  const list = Array.isArray(subjectsMaster) ? subjectsMaster : [];
  const masterMatch = list.find((s) => {
    if (!s) return false;
    const sId = String(s.id || "").trim().toUpperCase();
    const sName = String(s.nama_mapel || "").trim().toUpperCase();
    const sCode = String(s.kode_mapel || "").trim().toUpperCase();
    return sId === upper || sName === upper || (sCode && sCode === upper);
  });

  const masterName = masterMatch ? String(masterMatch.nama_mapel || "").trim().toUpperCase() : "";
  const masterCode = masterMatch ? String(masterMatch.kode_mapel || "").trim().toUpperCase() : "";
  const masterId = masterMatch ? String(masterMatch.id || "").trim() : "";

  const searchTerms = [upper, masterName, masterCode].filter(Boolean);
  for (const def of CANONICAL_LEDGER_SUBJECTS) {
    if (searchTerms.some((t) => def.code === t || def.aliases.includes(t))) {
      const aliases = Array.from(
        new Set([...def.aliases, masterName, masterCode, upper].filter(Boolean))
      );
      return {
        key: def.code,
        mapelId: masterId,
        code: def.code,
        name: masterName || def.full.toUpperCase(),
        aliases
      };
    }
  }

  if (masterMatch) {
    const code =
      masterCode ||
      masterName
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 8) ||
      masterName;
    const aliases = Array.from(new Set([masterName, masterCode, upper].filter(Boolean)));
    return {
      key: code || masterName,
      mapelId: masterId,
      code: code || masterName,
      name: masterName || upper,
      aliases
    };
  }

  const fallbackCode =
    upper
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 8) || upper;
  return {
    key: upper.length <= 8 ? upper : fallbackCode,
    mapelId: "",
    code: upper.length <= 8 ? upper : fallbackCode,
    name: upper,
    aliases: [upper]
  };
}

export function matchesCanonicalMapel(a, b, subjectsMaster = []) {
  const ka = normalizeMapelKey(a, subjectsMaster);
  const kb = normalizeMapelKey(b, subjectsMaster);
  if (!ka.key || !kb.key) return false;
  if (ka.mapelId && kb.mapelId && ka.mapelId === kb.mapelId) return true;
  return ka.key === kb.key;
}

const STUDENT_IDENTITY_FALLBACK_KEY = "sapa_student_identity_fallback_v1";

export function normalizeAssessmentCategoryKey(jenisSumatif) {
  const raw = String(jenisSumatif || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  if (!raw) return "SLM";
  if (
    raw === "TAMBAHAN" ||
    raw.includes("TAMBAHAN") ||
    raw.includes("REMEDIAL") ||
    raw.includes("KHUSUS") ||
    raw.includes("PENGAYAAN")
  ) {
    return "TAMBAHAN";
  }
  if (
    raw === "SAS" ||
    raw === "PAS" ||
    raw.includes("AKHIR SEMESTER") ||
    raw.includes("SUMATIF AKHIR")
  ) {
    return "SAS";
  }
  if (
    raw === "STS" ||
    raw === "PTS" ||
    raw.includes("TENGAH SEMESTER") ||
    raw.includes("SUMATIF TENGAH")
  ) {
    return "STS";
  }
  if (
    raw === "LM" ||
    raw === "SLM" ||
    raw.includes("LINGKUP MATERI") ||
    raw.includes("AKHIR BAB")
  ) {
    return "SLM";
  }
  return "SLM";
}

export function cleanIdentityCode(val) {
  if (val === null || val === undefined) return "";
  const s = String(val).trim();
  if (!s || s === "-" || s === "—" || s.toLowerCase() === "null" || s.toLowerCase() === "undefined") {
    return "";
  }
  return s;
}

export function getLocalStudentIdentityFallbackMap() {
  try {
    const raw = localStorage.getItem(STUDENT_IDENTITY_FALLBACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function setLocalStudentIdentityFallback(studentId, fields = {}) {
  const sid = String(studentId || "").trim();
  if (!sid) return;
  try {
    const map = getLocalStudentIdentityFallbackMap();
    const prev = map[sid] && typeof map[sid] === "object" ? map[sid] : {};
    const next = { ...prev };
    if ("nisn" in fields) next.nisn = cleanIdentityCode(fields.nisn);
    if ("nis" in fields) next.nis = cleanIdentityCode(fields.nis);
    if (!next.nisn && !next.nis) {
      delete map[sid];
    } else {
      map[sid] = next;
    }
    localStorage.setItem(STUDENT_IDENTITY_FALLBACK_KEY, JSON.stringify(map));
  } catch (_) {}
}

export function extractStudentNisn(stu) {
  if (!stu || typeof stu !== "object") return "";
  const direct = cleanIdentityCode(stu.nisn ?? stu.NISN ?? stu.no_nisn ?? stu.nisn_murid ?? "");
  if (direct) return direct;
  const sid = String(stu.id || stu.student_id || "").trim();
  if (sid) {
    const fb = getLocalStudentIdentityFallbackMap()[sid];
    if (fb && fb.nisn) return cleanIdentityCode(fb.nisn);
  }
  return "";
}

export function extractStudentNis(stu) {
  if (!stu || typeof stu !== "object") return "";
  const direct = cleanIdentityCode(stu.nis ?? stu.NIS ?? stu.no_nis ?? stu.no_induk ?? stu.nis_murid ?? "");
  if (direct) return direct;
  const sid = String(stu.id || stu.student_id || "").trim();
  if (sid) {
    const fb = getLocalStudentIdentityFallbackMap()[sid];
    if (fb && fb.nis) return cleanIdentityCode(fb.nis);
  }
  return "";
}

export function resolveEffectiveStudentNisn(stu, ledgerOverride = null) {
  const master = extractStudentNisn(stu);
  if (master) return { value: master, source: "master", hasMaster: true };
  const ov = cleanIdentityCode(ledgerOverride?.nisn_override ?? ledgerOverride?.nisn ?? "");
  if (ov) return { value: ov, source: "override", hasMaster: false };
  return { value: "", source: "empty", hasMaster: false };
}

export function resolveEffectiveStudentNis(stu, ledgerOverride = null) {
  const master = extractStudentNis(stu);
  if (master) return { value: master, source: "master", hasMaster: true };
  const ov = cleanIdentityCode(ledgerOverride?.nis_override ?? ledgerOverride?.nis ?? "");
  if (ov) return { value: ov, source: "override", hasMaster: false };
  return { value: "", source: "empty", hasMaster: false };
}

/**
 * Menyimpan perubahan opsional NISN/NIS ke tabel master `students` (dan state lokal) secara aman.
 * Mendukung fallback jika kolom `nisn`/`nis` belum tersedia di schema cache Supabase.
 */
export async function saveStudentIdentityFieldsBatch({ supabaseClient, studentsList = [], updates = [] }) {
  const list = Array.isArray(updates) ? updates : [];
  if (list.length === 0) return { savedToStudents: 0, fallbackSaved: 0, error: null };

  let savedToStudents = 0;
  let fallbackSaved = 0;
  let lastError = null;

  for (const item of list) {
    const sid = String(item?.student_id || item?.id || "").trim();
    if (!sid) continue;
    const payload = {};
    if ("nisn" in item) payload.nisn = cleanIdentityCode(item.nisn);
    if ("nis" in item) payload.nis = cleanIdentityCode(item.nis);
    if (Object.keys(payload).length === 0) continue;

    // Update memory state immediately
    const stuObj = Array.isArray(studentsList)
      ? studentsList.find((s) => String(s?.id || "").trim() === sid)
      : null;
    if (stuObj) {
      if ("nisn" in payload) stuObj.nisn = payload.nisn;
      if ("nis" in payload) stuObj.nis = payload.nis;
    }

    if (supabaseClient) {
      try {
        const { error } = await supabaseClient.from("students").update(payload).eq("id", sid);
        if (!error) {
          savedToStudents += 1;
          setLocalStudentIdentityFallback(sid, {
            nisn: "nisn" in payload ? "" : undefined,
            nis: "nis" in payload ? "" : undefined
          });
          // Bersihkan fallback lama untuk field yang sudah tersimpan di master
          const existingFb = getLocalStudentIdentityFallbackMap()[sid] || {};
          const nextFb = { ...existingFb };
          if ("nisn" in payload) delete nextFb.nisn;
          if ("nis" in payload) delete nextFb.nis;
          try {
            const map = getLocalStudentIdentityFallbackMap();
            if (Object.keys(nextFb).length === 0) delete map[sid];
            else map[sid] = nextFb;
            localStorage.setItem(STUDENT_IDENTITY_FALLBACK_KEY, JSON.stringify(map));
          } catch (_) {}
          continue;
        }
        if (/(nisn|nis|schema cache|column)/i.test(String(error.message || ""))) {
          setLocalStudentIdentityFallback(sid, payload);
          fallbackSaved += 1;
          continue;
        }
        lastError = error;
      } catch (err) {
        lastError = err;
        setLocalStudentIdentityFallback(sid, payload);
        fallbackSaved += 1;
      }
    } else {
      setLocalStudentIdentityFallback(sid, payload);
      fallbackSaved += 1;
    }
  }

  return { savedToStudents, fallbackSaved, error: lastError };
}

export function normalizeStudentKey(student) {
  if (!student) return "";
  if (typeof student === "string") return student.trim();
  const id = String(student.id || student.student_id || "").trim();
  if (id) return id;
  const nisn = extractStudentNisn(student);
  if (nisn) return `NISN:${nisn}`;
  const nm = String(student.nama_lengkap || student.nama || "").trim().toUpperCase().replace(/\s+/g, " ");
  return nm ? `NAME:${nm}` : "";
}

export function matchStudentRecord(row, student) {
  if (!row || !student) return false;
  const rowSid = String(row.student_id || row.id || "").trim();
  const stuId = String(student.id || "").trim();
  if (rowSid && stuId && rowSid === stuId) return true;

  const rowNisn = extractStudentNisn(row);
  const stuNisn = extractStudentNisn(student);
  if (rowNisn && stuNisn && rowNisn === stuNisn) return true;

  const rowName = String(row.nama_lengkap || row.student_name || "").trim().toUpperCase().replace(/\s+/g, " ");
  const stuName = String(student.nama_lengkap || "").trim().toUpperCase().replace(/\s+/g, " ");
  return Boolean(rowName && stuName && rowName === stuName);
}

export function stableSerialize(val) {
  if (val === null || val === undefined) return "null";
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "null";
  if (typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return "[" + val.map((x) => stableSerialize(x)).join(",") + "]";
  const keys = Object.keys(val).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableSerialize(val[k])).join(",") + "}";
}
