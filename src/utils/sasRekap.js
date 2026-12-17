import { storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state } from "../state/store.js";
import { formatScoreNumber, matchesSemesterFilter } from "./formatters.js";

const STORAGE_KEY_CLASS_KKTP = storageKey("class_kktp_settings_v1");

export function getDefaultClassKktpConfig(kktp = 70) {
  const k = Math.max(1, Math.min(95, Math.round(Number(kktp) || 70)));
  const span = Math.max(1, Math.floor((100 - k) / 3));
  const berkMin = k;
  const berkMax = Math.min(98, berkMin + span - 1);
  const layakMin = berkMax + 1;
  const layakMax = Math.min(99, layakMin + span - 1);
  const mahirMin = layakMax + 1;

  if (k === 70) {
    return {
      kktp: 70,
      butuhMin: 0,
      butuhMax: 69,
      berkMin: 70,
      berkMax: 79,
      layakMin: 80,
      layakMax: 89,
      mahirMin: 90,
      mahirMax: 100
    };
  }

  return {
    kktp: k,
    butuhMin: 0,
    butuhMax: k - 1,
    berkMin,
    berkMax,
    layakMin,
    layakMax,
    mahirMin,
    mahirMax: 100
  };
}

export function loadSavedClassKktpMap() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CLASS_KKTP);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch (_) {}
  return {};
}

export function buildKktpKey(kelas, mapel = "") {
  const k = String(kelas || "").trim();
  const m = String(mapel || "").trim().toUpperCase();
  return m && m !== "LAINNYA (ISI MANUAL)" ? `${k}::${m}` : k;
}

export function getClassKktpConfig(kelas, mapel = "") {
  const map = state.settings.classKktp || {};
  const specificKey = buildKktpKey(kelas, mapel);
  if (mapel && map[specificKey]) {
    return { ...getDefaultClassKktpConfig(map[specificKey].kktp || 70), ...map[specificKey] };
  }
  if (kelas && map[kelas]) {
    return { ...getDefaultClassKktpConfig(map[kelas].kktp || 70), ...map[kelas] };
  }
  return getDefaultClassKktpConfig(70);
}

export function validateKktpConfig(cfg) {
  const fields = [
    ["Butuh Intervensi Min", cfg.butuhMin],
    ["Butuh Intervensi Max", cfg.butuhMax],
    ["Berkembang Min", cfg.berkMin],
    ["Berkembang Max", cfg.berkMax],
    ["Layak Min", cfg.layakMin],
    ["Layak Max", cfg.layakMax],
    ["Mahir Min", cfg.mahirMin],
    ["Mahir Max", cfg.mahirMax]
  ];
  for (const [label, v] of fields) {
    if (!Number.isFinite(Number(v))) return `${label} harus berupa angka.`;
  }

  const bMin = Number(cfg.butuhMin);
  const bMax = Number(cfg.butuhMax);
  const kMin = Number(cfg.berkMin);
  const kMax = Number(cfg.berkMax);
  const lMin = Number(cfg.layakMin);
  const lMax = Number(cfg.layakMax);
  const mMin = Number(cfg.mahirMin);
  const mMax = Number(cfg.mahirMax);
  const kktp = Number(cfg.kktp);

  if (kktp < 1 || kktp > 99) return "Nilai KKTP harus antara 1 sampai 99.";
  if (bMin !== 0 || mMax !== 100) return "Rentang nilai keseluruhan harus dimulai dari 0 dan berakhir di 100.";
  if (bMin > bMax || kMin > kMax || lMin > lMax || mMin > mMax) {
    return "Batas minimum kategori tidak boleh lebih besar dari batas maksimumnya.";
  }
  if (bMax + 1 !== kMin || kMax + 1 !== lMin || lMax + 1 !== mMin) {
    return "Rentang antar kategori tidak boleh tumpang tindih atau menyisakan celah (mis. 0–69, 70–79, 80–89, 90–100).";
  }
  return null;
}

export async function saveClassKktpConfig(kelas, cfg, mapel = "", updatedBy = "") {
  if (!kelas) return { ok: false, error: "Kelas belum dipilih." };
  const err = validateKktpConfig(cfg);
  if (err) return { ok: false, error: err };

  const key = buildKktpKey(kelas, mapel);
  const prev = state.settings.classKktp?.[key];
  const prevHistory = Array.isArray(prev?.history) ? prev.history : [];
  const nextHistory = [
    {
      at: new Date().toISOString(),
      by: updatedBy || state.session?.profile?.nama_lengkap || "Staff",
      oldKktp: prev ? prev.kktp : null,
      newKktp: Number(cfg.kktp)
    },
    ...prevHistory
  ].slice(0, 15);

  const clean = {
    kktp: Number(cfg.kktp),
    butuhMin: Number(cfg.butuhMin),
    butuhMax: Number(cfg.butuhMax),
    berkMin: Number(cfg.berkMin),
    berkMax: Number(cfg.berkMax),
    layakMin: Number(cfg.layakMin),
    layakMax: Number(cfg.layakMax),
    mahirMin: Number(cfg.mahirMin),
    mahirMax: Number(cfg.mahirMax),
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || state.session?.profile?.nama_lengkap || "Staff",
    history: nextHistory
  };

  if (!state.settings.classKktp) state.settings.classKktp = {};
  state.settings.classKktp[key] = clean;

  try {
    localStorage.setItem(STORAGE_KEY_CLASS_KKTP, JSON.stringify(state.settings.classKktp));
  } catch (_) {}

  const supabaseClient = getSupabaseClient();
  if (supabaseClient) {
    try {
      await supabaseClient
        .from("school_settings")
        .upsert([{ id: 1, kktp_per_kelas_json: state.settings.classKktp }]);
    } catch (_) {}
  }

  return { ok: true, data: clean };
}

export function determineCapaianKategori(avgScore, cfg) {
  if (avgScore === null || avgScore === undefined || !Number.isFinite(Number(avgScore))) {
    return "Belum Lengkap";
  }
  const n = Number(avgScore);
  if (n <= Number(cfg.butuhMax)) return "Butuh Intervensi";
  if (n <= Number(cfg.berkMax)) return "Berkembang";
  if (n <= Number(cfg.layakMax)) return "Layak";
  return "Mahir";
}

export function getSubjectShortInfo(fullName, subjectsMaster = []) {
  const upper = String(fullName || "").trim().toUpperCase();
  const known = {
    "PENDIDIKAN AGAMA ISLAM": { code: "PAIBP", full: "Pendidikan Agama Islam dan Budi Pekerti" },
    "PENDIDIKAN AGAMA ISLAM DAN BUDI PEKERTI": { code: "PAIBP", full: "Pendidikan Agama Islam dan Budi Pekerti" },
    "PAI": { code: "PAIBP", full: "Pendidikan Agama Islam dan Budi Pekerti" },
    "PAIBP": { code: "PAIBP", full: "Pendidikan Agama Islam dan Budi Pekerti" },
    "PENDIDIKAN PANCASILA": { code: "PANCASILA", full: "Pendidikan Pancasila" },
    "PPKN": { code: "PANCASILA", full: "Pendidikan Pancasila" },
    "BAHASA INDONESIA": { code: "BIND", full: "Bahasa Indonesia" },
    "MATEMATIKA": { code: "MTK", full: "Matematika" },
    "IPAS": { code: "IPAS", full: "Ilmu Pengetahuan Alam dan Sosial" },
    "ILMU PENGETAHUAN ALAM DAN SOSIAL": { code: "IPAS", full: "Ilmu Pengetahuan Alam dan Sosial" },
    "PJOK": { code: "PJOK", full: "Pendidikan Jasmani, Olahraga, dan Kesehatan" },
    "SENI RUPA": { code: "SENI RUPA", full: "Seni Rupa" },
    "SENI MUSIK": { code: "SENI MUSIK", full: "Seni Musik" },
    "SENI": { code: "SENI", full: "Seni" },
    "BAHASA INGGRIS": { code: "BING", full: "Bahasa Inggris" },
    "BAHASA ACEH": { code: "B.ACEH", full: "Bahasa Aceh" },
    "KODING DAN KECERDASAN ARTIFISIAL": { code: "KKA", full: "Koding dan Kecerdasan Artifisial" }
  };

  if (known[upper]) {
    return { name: upper, code: known[upper].code, full: known[upper].full };
  }

  const found = (subjectsMaster || []).find((s) => String(s.nama_mapel || "").trim().toUpperCase() === upper);
  const code = found?.kode_mapel
    ? String(found.kode_mapel).trim().toUpperCase()
    : upper.split(/\s+/).map((w) => w[0]).join("").slice(0, 8) || upper;

  return { name: upper, code, full: fullName };
}

export function getSasAssessmentsForContext({ kelas, semester, tahunPelajaran }) {
  return (state.data.assessments || []).filter((a) => {
    if (String(a.jenis_sumatif || "").trim().toLowerCase() !== "sumatif akhir semester") return false;
    if (!matchesSemesterFilter(a.semester, semester)) return false;
    if (tahunPelajaran && String(a.tahun_pelajaran || "").trim() !== String(tahunPelajaran).trim()) return false;
    const target = String(a.kelas_target || "Semua Kelas").trim();
    if (target.toLowerCase() === "semua kelas") return true;
    return target.split(",").map((s) => s.trim()).includes(kelas);
  });
}

export function getAvailableSasSubjects({ kelas, semester, tahunPelajaran }) {
  const sasAsms = getSasAssessmentsForContext({ kelas, semester, tahunPelajaran });
  const asmMapels = sasAsms.map((a) => String(a.mata_pelajaran || "").trim().toUpperCase()).filter(Boolean);
  const masterMapels = (state.data.subjects || [])
    .map((s) => String(s.nama_mapel || "").trim().toUpperCase())
    .filter((m) => m && m !== "LAINNYA (ISI MANUAL)");

  const combined = Array.from(new Set([...asmMapels, ...masterMapels]));
  return combined.map((name) => getSubjectShortInfo(name, state.data.subjects));
}

export function computeSasRekapData({ kelas, semester, tahunPelajaran, selectedSubjects = [], kktpConfig }) {
  const cfg = kktpConfig || getClassKktpConfig(kelas);
  const sasAsms = getSasAssessmentsForContext({ kelas, semester, tahunPelajaran });

  // Tentukan daftar mapel yang ditampilkan (dinamis)
  const asmMapelSet = Array.from(
    new Set(sasAsms.map((a) => String(a.mata_pelajaran || "").trim().toUpperCase()).filter(Boolean))
  );
  const masterMapelSet = (state.data.subjects || [])
    .map((s) => String(s.nama_mapel || "").trim().toUpperCase())
    .filter((m) => m && m !== "LAINNYA (ISI MANUAL)");

  let subjectNames = [];
  if (Array.isArray(selectedSubjects) && selectedSubjects.length > 0) {
    subjectNames = Array.from(new Set(selectedSubjects.map((s) => String(s).trim().toUpperCase())));
  } else if (asmMapelSet.length > 0) {
    // Urutkan sesuai master subjects jika ada, lalu sisanya
    const ordered = masterMapelSet.filter((m) => asmMapelSet.includes(m));
    const extra = asmMapelSet.filter((m) => !ordered.includes(m));
    subjectNames = [...ordered, ...extra];
  } else {
    subjectNames = masterMapelSet;
  }

  const subjectCols = subjectNames.map((name) => getSubjectShortInfo(name, state.data.subjects));

  // Ambil murid unik berdasarkan kelas, urut alfabetis
  const seenIds = new Set();
  const students = (state.data.students || [])
    .filter((s) => {
      if (s.kelas !== kelas) return false;
      const sid = String(s.id);
      if (seenIds.has(sid)) return false;
      seenIds.add(sid);
      return true;
    })
    .sort((a, b) => String(a.nama_lengkap || "").localeCompare(String(b.nama_lengkap || ""), "id"));

  const rows = students.map((stu) => {
    const scores = {};
    let jumlah = 0;
    let validCount = 0;

    subjectCols.forEach((col) => {
      const matchingAsms = sasAsms.filter(
        (a) => String(a.mata_pelajaran || "").trim().toUpperCase() === col.name
      );
      const validScores = [];
      matchingAsms.forEach((asm) => {
        const ses = (state.data.exam_sessions || []).find(
          (x) =>
            String(x.assessment_id) === String(asm.id) &&
            String(x.student_id) === String(stu.id) &&
            x.status === "selesai"
        );
        if (ses && ses.skor !== null && ses.skor !== undefined && Number.isFinite(Number(ses.skor))) {
          validScores.push(Number(ses.skor));
        }
      });

      if (validScores.length > 0) {
        const val = validScores.reduce((acc, v) => acc + v, 0) / validScores.length;
        const rounded = Math.round(val * 100) / 100;
        scores[col.name] = rounded;
        jumlah += rounded;
        validCount++;
      } else {
        scores[col.name] = null;
      }
    });

    const jumlahRounded = validCount > 0 ? Math.round(jumlah * 100) / 100 : null;
    const rataRata = validCount > 0 ? Math.round((jumlah / validCount) * 100) / 100 : null;
    const isComplete = subjectCols.length > 0 && validCount === subjectCols.length;
    const capaian = isComplete ? determineCapaianKategori(rataRata, cfg) : "Belum Lengkap";

    return {
      studentId: stu.id,
      namaLengkap: stu.nama_lengkap,
      scores,
      validCount,
      totalMapel: subjectCols.length,
      jumlah: jumlahRounded,
      rataRata,
      isComplete,
      capaian,
      rank: null
    };
  });

  // Perangkingan kompetisi (1, 2, 2, 4) hanya untuk murid yang nilainya lengkap
  const rankable = rows
    .filter((r) => r.isComplete && r.rataRata !== null)
    .sort((a, b) => b.rataRata - a.rataRata);

  let currentRank = 0;
  let lastAvg = null;
  rankable.forEach((r, idx) => {
    if (lastAvg === null || r.rataRata !== lastAvg) {
      currentRank = idx + 1;
      lastAvg = r.rataRata;
    }
    r.rank = currentRank;
  });

  return {
    kelas,
    semester,
    tahunPelajaran,
    kktpConfig: cfg,
    subjectCols,
    rows: rows.map((r, idx) => ({
      ...r,
      no: idx + 1,
      jumlahDisplay: r.jumlah !== null ? formatScoreNumber(r.jumlah) : "-",
      rataRataDisplay: r.rataRata !== null ? formatScoreNumber(r.rataRata) : "-"
    }))
  };
}
