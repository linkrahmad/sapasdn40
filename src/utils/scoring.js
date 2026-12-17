/**
 * Engine Penilaian Terpadu SAPA (Skala 0 - 100)
 * Mendukung 5 tipe soal: PG, PGK, BS (tunggal/multi-butir), ISIAN (multi-kunci case-insensitive), JODOH (multi-pasangan).
 */

export function parseStructuredOptions(q) {
  if (!q) return {};
  if (q.opsi_json && typeof q.opsi_json === "object") return q.opsi_json;
  if (typeof q.opsi_json === "string" && q.opsi_json.trim()) {
    try {
      return JSON.parse(q.opsi_json);
    } catch (_) {}
  }
  return {};
}

export function normalizeTextAnswer(val) {
  return String(val ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function getQuestionPoin(q) {
  const p = Number(q?.poin ?? 1);
  return Number.isFinite(p) && p > 0 ? p : 1;
}

export function evaluateQuestionScore(q, rawUserAnswer) {
  const tipe = String(q?.tipe || "PG").toUpperCase();
  const maxPoin = getQuestionPoin(q);
  const meta = parseStructuredOptions(q);

  if (rawUserAnswer === undefined || rawUserAnswer === null || rawUserAnswer === "") {
    return { earned: 0, max: maxPoin, isCorrect: false };
  }

  // 1. PG (Pilihan Ganda)
  if (tipe === "PG") {
    const u = String(rawUserAnswer).trim().toUpperCase();
    const k = String(q.kunci_jawaban || "").trim().toUpperCase();
    const ok = Boolean(u && k && u === k);
    return { earned: ok ? maxPoin : 0, max: maxPoin, isCorrect: ok };
  }

  // 2. PGK (Pilihan Ganda Kompleks)
  if (tipe === "PGK") {
    const userArr = Array.isArray(rawUserAnswer)
      ? rawUserAnswer.map((x) => String(x).trim().toUpperCase()).filter(Boolean)
      : String(rawUserAnswer).split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
    const keyArr = String(q.kunci_jawaban || "")
      .split(",")
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);

    if (keyArr.length === 0 || userArr.length === 0) {
      return { earned: 0, max: maxPoin, isCorrect: false };
    }

    const userSet = new Set(userArr);
    const keySet = new Set(keyArr);
    const mode = String(meta.pgkScoringMode || "proporsional").toLowerCase();

    let correctPicked = 0;
    let wrongPicked = 0;
    userSet.forEach((opt) => {
      if (keySet.has(opt)) correctPicked++;
      else wrongPicked++;
    });

    if (mode === "semua_benar") {
      const exact = correctPicked === keySet.size && wrongPicked === 0;
      return { earned: exact ? maxPoin : 0, max: maxPoin, isCorrect: exact };
    }

    if (mode === "penalti") {
      const rawRatio = Math.max(0, (correctPicked - wrongPicked) / keySet.size);
      const earned = maxPoin * rawRatio;
      return { earned, max: maxPoin, isCorrect: correctPicked === keySet.size && wrongPicked === 0 };
    }

    // Default: proporsional (jika ada pilihan salah, tidak mendapat penuh; proporsi benar dikurangi salah secara halus)
    const ratio = Math.max(0, (correctPicked - wrongPicked * 0.5) / keySet.size);
    const earned = Math.min(maxPoin, maxPoin * ratio);
    return { earned, max: maxPoin, isCorrect: correctPicked === keySet.size && wrongPicked === 0 };
  }

  // 3. BS (Benar / Salah — mendukung 1 butir atau multi-butir pernyataan)
  if (tipe === "BS") {
    const statements = Array.isArray(meta.bsItems) ? meta.bsItems : [];
    if (statements.length > 0) {
      let userObj = rawUserAnswer;
      if (typeof rawUserAnswer === "string") {
        try {
          userObj = JSON.parse(rawUserAnswer);
        } catch (_) {
          userObj = {};
        }
      }
      let correctCount = 0;
      statements.forEach((st, idx) => {
        const expected = String(st.kunci || "B").trim().toUpperCase();
        const actual = String((userObj && userObj[idx]) || "").trim().toUpperCase();
        if (actual && actual === expected) correctCount++;
      });
      const earned = (correctCount / statements.length) * maxPoin;
      return { earned, max: maxPoin, isCorrect: correctCount === statements.length };
    }

    const u = String(rawUserAnswer).trim().toUpperCase();
    const k = String(q.kunci_jawaban || "").trim().toUpperCase();
    const ok = Boolean(u && k && u === k);
    return { earned: ok ? maxPoin : 0, max: maxPoin, isCorrect: ok };
  }

  // 4. ISIAN SINGKAT & URAIAN (case-insensitive, toleran spasi ganda, mendukung alternatif kunci | ; tanpa memotong koma desimal)
  if (tipe === "ISIAN" || tipe === "URAIAN") {
    const u = normalizeTextAnswer(rawUserAnswer);
    const alternatives = String(q.kunci_jawaban || "")
      .split(/[|;]/)
      .map((s) => normalizeTextAnswer(s))
      .filter(Boolean);
    if (alternatives.length === 0) {
      return { earned: 0, max: maxPoin, isCorrect: false };
    }
    const ok = Boolean(u && alternatives.includes(u));
    return { earned: ok ? maxPoin : 0, max: maxPoin, isCorrect: ok };
  }

  // 5. JODOH (Menjodohkan — multi-pasangan)
  if (tipe === "JODOH") {
    const pairs = Array.isArray(meta.jodohItems) ? meta.jodohItems : [];
    if (pairs.length === 0) return { earned: 0, max: maxPoin, isCorrect: false };

    let userObj = rawUserAnswer;
    if (typeof rawUserAnswer === "string") {
      try {
        userObj = JSON.parse(rawUserAnswer);
      } catch (_) {
        userObj = {};
      }
    }
    let correctCount = 0;
    pairs.forEach((p, idx) => {
      const expected = normalizeTextAnswer(p.kanan || "");
      const actual = normalizeTextAnswer((userObj && userObj[idx]) || "");
      if (actual && expected && actual === expected) correctCount++;
    });
    const earned = (correctCount / pairs.length) * maxPoin;
    return { earned, max: maxPoin, isCorrect: correctCount === pairs.length };
  }

  // Fallback (case-insensitive)
  const u = normalizeTextAnswer(rawUserAnswer);
  const k = normalizeTextAnswer(q.kunci_jawaban || "");
  const ok = Boolean(u && k && u === k);
  return { earned: ok ? maxPoin : 0, max: maxPoin, isCorrect: ok };
}

/**
 * Menghitung nilai akhir skala 0 - 100 dengan rumus:
 * ((Nilai yang diperoleh) / (Total nilai maksimum)) * 100
 */
export function computeAssessmentScore(questions, answersMap) {
  if (!Array.isArray(questions) || questions.length === 0) return 0;
  let totalEarned = 0;
  let totalMax = 0;

  questions.forEach((q) => {
    const res = evaluateQuestionScore(q, answersMap ? answersMap[q.id] : undefined);
    totalEarned += res.earned;
    totalMax += res.max;
  });

  if (totalMax <= 0) return 0;
  const pct = (totalEarned / totalMax) * 100;
  return Math.min(100, Math.max(0, Math.round(pct * 100) / 100));
}

export function countAnsweredQuestions(questions, answersMap) {
  if (!Array.isArray(questions) || !answersMap) return 0;
  let count = 0;
  questions.forEach((q) => {
    const val = answersMap[q.id];
    if (val === undefined || val === null || val === "") return;
    if (Array.isArray(val) && val.length === 0) return;
    if (typeof val === "object" && !Array.isArray(val) && Object.keys(val).length === 0) return;
    count++;
  });
  return count;
}
