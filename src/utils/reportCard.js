import { normalizeJenisSumatif, storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state } from "../state/store.js";
import { formatScoreNumber, matchesSemesterFilter } from "./formatters.js";
import { getClassKktpConfig, determineCapaianKategori } from "./sasRekap.js";

function averageValid(nums) {
  const valid = (nums || []).filter((n) => n !== null && n !== undefined && Number.isFinite(Number(n)));
  if (valid.length === 0) return null;
  const sum = valid.reduce((a, b) => a + Number(b), 0);
  return Math.round((sum / valid.length) * 100) / 100;
}

function getStudentSessionScore(studentId, assessmentIds) {
  const valid = [];
  assessmentIds.forEach((asmId) => {
    const ses = (state.data.exam_sessions || []).find(
      (x) =>
        String(x.assessment_id) === String(asmId) &&
        String(x.student_id) === String(studentId) &&
        x.status === "selesai"
    );
    if (ses && ses.skor !== null && ses.skor !== undefined && Number.isFinite(Number(ses.skor))) {
      valid.push(Number(ses.skor));
    }
  });
  return averageValid(valid);
}

export function getManualScoreRecord(studentId, { kelas, mapel, semester, tahunPelajaran }) {
  const upperMapel = String(mapel || "").trim().toUpperCase();
  return (state.data.student_manual_scores || []).find(
    (m) =>
      String(m.student_id) === String(studentId) &&
      String(m.kelas || "") === String(kelas || "") &&
      String(m.mata_pelajaran || "").trim().toUpperCase() === upperMapel &&
      String(m.semester || "") === String(semester || "") &&
      String(m.tahun_pelajaran || "") === String(tahunPelajaran || "")
  );
}

export async function saveStudentManualScore({ studentId, kelas, mapel, semester, tahunPelajaran, nilaiGuru, updatedBy }) {
  const cleanVal = nilaiGuru === "" || nilaiGuru === null || nilaiGuru === undefined ? null : Number(nilaiGuru);
  if (cleanVal !== null && (!Number.isFinite(cleanVal) || cleanVal < 0 || cleanVal > 100)) {
    return { ok: false, error: "Nilai Guru harus berada di rentang 0 sampai 100." };
  }

  const upperMapel = String(mapel || "").trim().toUpperCase();
  const actor = updatedBy || state.session?.profile?.nama_lengkap || "Guru";
  const existing = getManualScoreRecord(studentId, { kelas, mapel: upperMapel, semester, tahunPelajaran });
  const prevHistory = Array.isArray(existing?.history_json) ? existing.history_json : [];
  const nextHistory = [
    { at: new Date().toISOString(), by: actor, oldVal: existing?.nilai_guru ?? null, newVal: cleanVal },
    ...prevHistory
  ].slice(0, 10);

  const payload = {
    student_id: studentId,
    kelas,
    mata_pelajaran: upperMapel,
    semester,
    tahun_pelajaran: tahunPelajaran,
    nilai_guru: cleanVal,
    updated_by: actor,
    history_json: nextHistory,
    updated_at: new Date().toISOString()
  };

  if (!Array.isArray(state.data.student_manual_scores)) state.data.student_manual_scores = [];
  if (existing) {
    Object.assign(existing, payload);
  } else {
    state.data.student_manual_scores.push({ id: "local_ms_" + Date.now(), ...payload });
  }

  try {
    localStorage.setItem(storageKey("manual_scores_v1"), JSON.stringify(state.data.student_manual_scores));
  } catch (_) {}

  const supabaseClient = getSupabaseClient();
  if (supabaseClient) {
    try {
      const { error } = await supabaseClient
        .from("student_manual_scores")
        .upsert([payload], { onConflict: "student_id,kelas,mata_pelajaran,semester,tahun_pelajaran" });
      if (error && /no unique|constraint/i.test(String(error.message || ""))) {
        if (existing && !String(existing.id).startsWith("local_ms_")) {
          await supabaseClient.from("student_manual_scores").update(payload).eq("id", existing.id);
        } else {
          await supabaseClient.from("student_manual_scores").insert([payload]);
        }
      }
    } catch (_) {}
  }

  return { ok: true, value: cleanVal };
}

/**
 * Menghitung Laporan Hasil Belajar Murid per Mata Pelajaran (terpisah ketat antar mapel).
 */
export function computeStudentReportData({ tahunPelajaran, semester, kelas, mapel, kktpConfig, weights }) {
  const upperMapel = String(mapel || "").trim().toUpperCase();
  const cfg = kktpConfig || getClassKktpConfig(kelas, upperMapel);

  const wCfg = weights || state.settings.reportWeights || { rapor: 50, guru: 50 };
  const wRapor = Number(wCfg.rapor ?? 50);
  const wGuru = Number(wCfg.guru ?? 50);

  // Filter asesmen STRICT sesuai (kelas, mapel, semester, tahunPelajaran)
  const matchedAsms = (state.data.assessments || []).filter((a) => {
    if (String(a.mata_pelajaran || "").trim().toUpperCase() !== upperMapel) return false;
    if (!matchesSemesterFilter(a.semester, semester)) return false;
    if (tahunPelajaran && String(a.tahun_pelajaran || "").trim() !== String(tahunPelajaran).trim()) return false;
    const target = String(a.kelas_target || "Semua Kelas").trim();
    if (target.toLowerCase() === "semua kelas") return true;
    return target.split(",").map((s) => s.trim()).includes(kelas);
  });

  const slmAsms = matchedAsms
    .filter((a) => normalizeJenisSumatif(a.jenis_sumatif) === "Sumatif Lingkup Materi")
    .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));

  const stsAsms = matchedAsms.filter((a) => normalizeJenisSumatif(a.jenis_sumatif) === "Sumatif Tengah Semester");
  const sasAsms = matchedAsms.filter((a) => normalizeJenisSumatif(a.jenis_sumatif) === "Sumatif Akhir Semester");

  const stsIds = stsAsms.map((a) => a.id);
  const sasIds = sasAsms.map((a) => a.id);

  // Daftar murid unik di kelas terpilih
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

  const rows = students.map((stu, idx) => {
    const slmScores = slmAsms.map((asm) => getStudentSessionScore(stu.id, [asm.id]));
    const rataSlm = averageValid(slmScores);
    const nilaiSts = stsIds.length > 0 ? getStudentSessionScore(stu.id, stsIds) : null;
    const nilaiSas = sasIds.length > 0 ? getStudentSessionScore(stu.id, sasIds) : null;

    // NILAI RAPOR = AVERAGE(rataSlm, STS jika ada, SAS jika ada)
    const raporParts = [rataSlm, nilaiSts, nilaiSas].filter((v) => v !== null);
    const nilaiRapor = averageValid(raporParts);

    const manualRec = getManualScoreRecord(stu.id, { kelas, mapel: upperMapel, semester, tahunPelajaran });
    const nilaiGuru =
      manualRec && manualRec.nilai_guru !== null && manualRec.nilai_guru !== undefined && Number.isFinite(Number(manualRec.nilai_guru))
        ? Number(manualRec.nilai_guru)
        : null;

    let nilaiAkhir = null;
    if (nilaiRapor !== null && nilaiGuru !== null) {
      nilaiAkhir = Math.round(((nilaiRapor * wRapor + nilaiGuru * wGuru) / (wRapor + wGuru)) * 100) / 100;
    } else if (nilaiRapor !== null) {
      nilaiAkhir = nilaiRapor;
    } else if (nilaiGuru !== null) {
      nilaiAkhir = nilaiGuru;
    }
    if (nilaiAkhir !== null) {
      nilaiAkhir = Math.min(100, Math.max(0, nilaiAkhir));
    }

    const capaian = nilaiAkhir !== null ? determineCapaianKategori(nilaiAkhir, cfg) : "Belum Lengkap";

    return {
      no: idx + 1,
      studentId: stu.id,
      namaLengkap: stu.nama_lengkap,
      slmScores,
      rataSlm,
      nilaiSts,
      nilaiSas,
      nilaiRapor,
      nilaiGuru,
      nilaiAkhir,
      capaian,
      rank: null,
      manualHistory: manualRec?.history_json || []
    };
  });

  // Ranking kompetisi (1, 2, 2, 4) berdasarkan NILAI AKHIR
  const rankable = rows
    .filter((r) => r.nilaiAkhir !== null)
    .sort((a, b) => b.nilaiAkhir - a.nilaiAkhir);

  let curRank = 0;
  let lastVal = null;
  rankable.forEach((r, i) => {
    if (lastVal === null || r.nilaiAkhir !== lastVal) {
      curRank = i + 1;
      lastVal = r.nilaiAkhir;
    }
    r.rank = curRank;
  });

  // Baris Rata-rata setiap kolom
  const columnAverages = {
    slm: slmAsms.map((_, colIdx) => averageValid(rows.map((r) => r.slmScores[colIdx]))),
    rataSlm: averageValid(rows.map((r) => r.rataSlm)),
    nilaiSts: averageValid(rows.map((r) => r.nilaiSts)),
    nilaiSas: averageValid(rows.map((r) => r.nilaiSas)),
    nilaiRapor: averageValid(rows.map((r) => r.nilaiRapor)),
    nilaiGuru: averageValid(rows.map((r) => r.nilaiGuru)),
    nilaiAkhir: averageValid(rows.map((r) => r.nilaiAkhir))
  };

  return {
    tahunPelajaran,
    semester,
    kelas,
    mapel: upperMapel,
    kktpConfig: cfg,
    slmAsms,
    hasSts: stsAsms.length > 0,
    hasSas: sasAsms.length > 0,
    rows: rows.map((r) => ({
      ...r,
      rataSlmDisplay: r.rataSlm !== null ? formatScoreNumber(r.rataSlm) : "-",
      stsDisplay: r.nilaiSts !== null ? formatScoreNumber(r.nilaiSts) : "-",
      sasDisplay: r.nilaiSas !== null ? formatScoreNumber(r.nilaiSas) : "-",
      raporDisplay: r.nilaiRapor !== null ? formatScoreNumber(r.nilaiRapor) : "-",
      guruDisplay: r.nilaiGuru !== null ? formatScoreNumber(r.nilaiGuru) : "-",
      akhirDisplay: r.nilaiAkhir !== null ? formatScoreNumber(r.nilaiAkhir) : "-"
    })),
    columnAverages
  };
}
