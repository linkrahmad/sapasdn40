import { appAssetUrl } from "../lib/config.js";
import { escapeHtml } from "./formatters.js";

export const MAX_QUESTION_IMPORT_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMPORT_EXTS = new Set(["xlsx", "xls", "docx"]);
const VALID_QUESTION_TYPES = new Set(["PG", "PGK", "BS", "ISIAN", "JODOH"]);
const IGNORED_EXCEL_SHEETS = new Set(["ringkasan_paket", "petunjuk_pengisian", "contoh_pengisian"]);

const TEMPLATE_FILES = {
  xlsx: {
    path: "templates/Template_Bank_Soal_SAPA_Profesional.xlsx",
    downloadName: "Template_Bank_Soal_SAPA_Profesional.xlsx"
  },
  docx: {
    path: "templates/Template_Bank_Soal_SAPA_Profesional.docx",
    downloadName: "Template_Bank_Soal_SAPA_Profesional.docx"
  }
};

const V1_PLACEHOLDER_PATTERNS = [
  /^pilih\s*\/\s*isi\s*:\s*pg/i,
  /^pg\s*\/\s*pgk\s*\/\s*bs\s*\/\s*isian\s*\/\s*jodoh$/i,
  /^ketik\s+pertanyaan\s+atau\s+instruksi/i,
  /^tulis\s+pokok\s+soal\s+atau\s+instruksi/i,
  /^ketik\s+teks\s+bacaan/i,
  /^kosongkan\s+bila\s+tidak\s+ada\s+bacaan/i,
  /^kosongkan\s+selain\s+tipe\s+pg/i,
  /^angka\s*>\s*0\s*\(/i,
  /^opsi\s+[a-d]\s*:/i
];

function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function generateFallbackExcelTemplate() {
  if (!window.XLSX) {
    throw new Error("Library XLSX belum siap. Muat ulang halaman dan coba lagi.");
  }
  const aoa = [
    [
      "Tipe (PG/PGK/BS/ISIAN/JODOH)",
      "Stimulus / Teks Bacaan (Opsional)",
      "Pertanyaan",
      "Opsi A / Pernyataan BS / Kiri Jodoh",
      "Opsi B / Kanan Jodoh",
      "Opsi C",
      "Opsi D",
      "Kunci Jawaban",
      "Poin"
    ]
  ];
  const ws = window.XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 28 },
    { wch: 36 },
    { wch: 42 },
    { wch: 36 },
    { wch: 28 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 10 }
  ];

  const guideAoa = [
    ["PANDUAN PENGISIAN TEMPLATE BANK SOAL SAPA", ""],
    ["Kolom", "Aturan Pengisian"],
    ["Tipe", "Pilih salah satu: PG, PGK, BS, ISIAN, atau JODOH."],
    ["Stimulus / Teks Bacaan", "Opsional. Soal dengan teks stimulus yang sama dikelompokkan & tidak diacak saat ujian."],
    ["Pertanyaan", "Wajib diisi. Tuliskan pokok pertanyaan secara jelas."],
    ["Opsi A - D", "PG/PGK: isi A–D | BS: pisahkan pernyataan di Kolom D dengan || | JODOH: isi kiri di Kolom D & kanan di Kolom E dipisah ||."],
    ["Kunci Jawaban", "PG: B | PGK: A,C | BS: B || S | ISIAN: jawaban1|jawaban2 | JODOH: OK"],
    ["Poin", "Wajib angka > 0 (contoh: 2, 4, atau 2.5)."]
  ];
  const wsGuide = window.XLSX.utils.aoa_to_sheet(guideAoa);
  wsGuide["!cols"] = [{ wch: 26 }, { wch: 85 }];

  const exampleAoa = [
    ["CONTOH PENGISIAN SEMUA TIPE SOAL — HANYA REFERENSI (TIDAK IKUT DIIMPOR)"],
    aoa[0],
    ["PG", "Bacalah teks berikut! Kota Banda Aceh dikenal sebagai Serambi Mekkah.", "Berdasarkan teks di atas, julukan Kota Banda Aceh adalah...", "Kota Pahlawan", "Serambi Mekkah", "Kota Hujan", "Kota Pelajar", "B", 2],
    ["PGK", "", "Pilih bilangan prima di bawah ini:", "2", "4", "5", "9", "A,C", 4],
    ["BS", "", "Tentukan Benar atau Salah untuk setiap pernyataan berikut:", "Jakarta adalah ibu kota Indonesia || Gunung Kerinci berada di Pulau Jawa", "", "", "", "B || S", 4],
    ["ISIAN", "", "Ibu kota Provinsi Aceh adalah...", "", "", "", "", "Banda Aceh|Kota Banda Aceh", 2],
    ["JODOH", "", "Jodohkan provinsi dan ibu kotanya dengan tepat:", "Aceh || Sumatera Utara", "Banda Aceh || Medan", "", "", "OK", 6]
  ];
  const wsExample = window.XLSX.utils.aoa_to_sheet(exampleAoa);
  wsExample["!cols"] = ws["!cols"];

  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Template_Soal_SAPA");
  window.XLSX.utils.book_append_sheet(wb, wsGuide, "Petunjuk_Pengisian");
  window.XLSX.utils.book_append_sheet(wb, wsExample, "Contoh_Pengisian");
  window.XLSX.writeFile(wb, TEMPLATE_FILES.xlsx.downloadName);
}

/**
 * Mengunduh file template statis resmi (.xlsx / .docx) menggunakan base path root agar aman di clean URL subpath.
 */
export async function downloadQuestionTemplate(kind = "xlsx") {
  const cfg = TEMPLATE_FILES[kind];
  if (!cfg) throw new Error("Format template tidak dikenali.");

  const url = appAssetUrl(cfg.path);
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) {
      throw new Error("Server mengembalikan halaman HTML (bukan file template).");
    }
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const isZipArchive = bytes.length > 64 && bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (!isZipArchive) {
      throw new Error("Isi file template tidak valid.");
    }

    const mime =
      kind === "xlsx"
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    triggerBlobDownload(new Blob([buf], { type: mime }), cfg.downloadName);
    return { usedFallback: false, fileName: cfg.downloadName };
  } catch (err) {
    if (kind === "xlsx") {
      console.warn("Static Excel template unavailable, using SheetJS fallback:", err?.message || err);
      generateFallbackExcelTemplate();
      return { usedFallback: true, fileName: cfg.downloadName };
    }
    throw new Error(
      `File ${cfg.downloadName} tidak ditemukan di /${cfg.path}. Pastikan folder templates/ sudah diunggah ke server.`
    );
  }
}

function cleanPlaceholderValue(rawVal) {
  const s = String(rawVal ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!s) return "";
  if (V1_PLACEHOLDER_PATTERNS.some((re) => re.test(s))) return "";
  return s;
}

function normalizeStimulusHash(text) {
  const normalized = String(text || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!normalized) return "";
  let h = 2166136261 >>> 0;
  for (let i = 0; i < normalized.length; i++) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return { normalized, groupId: `imp_stim_${(h >>> 0).toString(36)}` };
}

function textToSafeRichHtml(rawText) {
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) return "";
  return escapeHtml(trimmed).replace(/\r?\n/g, "<br>");
}

function buildExistingStimulusMap(existingQuestions = []) {
  const map = new Map();
  (existingQuestions || []).forEach((q) => {
    const info = normalizeStimulusHash(q?.stimulus_bacaan || "");
    if (!info || !info.normalized) return;
    const grp = String(q?.stimulus_group || "").trim();
    if (grp && !map.has(info.normalized)) {
      map.set(info.normalized, grp);
    }
  });
  return map;
}

function validateAndBuildQuestionRecord(raw, { refLabel, assessmentId, existingStimulusMap }) {
  const tipeRaw = cleanPlaceholderValue(raw.tipe).toUpperCase();
  const stimulusText = cleanPlaceholderValue(raw.stimulus);
  const pertanyaanText = cleanPlaceholderValue(raw.pertanyaan);
  const colA = cleanPlaceholderValue(raw.opsiA);
  const colB = cleanPlaceholderValue(raw.opsiB);
  const colC = cleanPlaceholderValue(raw.opsiC);
  const colD = cleanPlaceholderValue(raw.opsiD);
  const kunciRaw = cleanPlaceholderValue(raw.kunci);
  const poinStr = cleanPlaceholderValue(raw.poin);

  // Kartu / baris kosong sepenuhnya -> dilewati tanpa error
  if (!tipeRaw && !pertanyaanText && !kunciRaw && !poinStr && !stimulusText && !colA && !colB && !colC && !colD) {
    return { status: "empty" };
  }

  if (!tipeRaw || !VALID_QUESTION_TYPES.has(tipeRaw)) {
    return {
      status: "rejected",
      ref: refLabel,
      reason: `Tipe soal '${tipeRaw || "(kosong)"}' tidak valid (harus PG, PGK, BS, ISIAN, atau JODOH).`
    };
  }

  if (!pertanyaanText) {
    return { status: "rejected", ref: refLabel, reason: "Kolom Pertanyaan wajib diisi." };
  }

  const poinNum = Number(String(poinStr).replace(",", "."));
  if (!poinStr || !Number.isFinite(poinNum) || poinNum <= 0) {
    return { status: "rejected", ref: refLabel, reason: `Nilai Poin '${poinStr || "(kosong)"}' harus berupa angka > 0.` };
  }

  const opsiJson = {};
  let finalKunci = kunciRaw;
  let saveOpsiA = colA;
  let saveOpsiB = colB;
  let saveOpsiC = colC;
  let saveOpsiD = colD;

  if (tipeRaw === "PG") {
    const cleanKey = kunciRaw.replace(/\.$/, "").trim().toUpperCase();
    if (!/^[A-D]$/.test(cleanKey)) {
      return { status: "rejected", ref: refLabel, reason: `Kunci jawaban PG '${kunciRaw || "(kosong)"}' harus huruf A, B, C, atau D.` };
    }
    finalKunci = cleanKey;
  } else if (tipeRaw === "PGK") {
    const parts = kunciRaw
      .split(",")
      .map((s) => s.replace(/\.$/, "").trim().toUpperCase())
      .filter(Boolean);
    const uniqueParts = Array.from(new Set(parts));
    if (uniqueParts.length === 0 || uniqueParts.some((k) => !/^[A-D]$/.test(k))) {
      return { status: "rejected", ref: refLabel, reason: `Kunci jawaban PGK '${kunciRaw || "(kosong)"}' harus kombinasi A–D dipisah koma (mis. A,C).` };
    }
    finalKunci = uniqueParts.join(",");
  } else if (tipeRaw === "BS") {
    const statements = colA
      .split("||")
      .map((s) => s.trim())
      .filter(Boolean);
    const rawKeys = kunciRaw
      .split(/\|\||,/)
      .map((s) => {
        const u = s.trim().toUpperCase();
        if (u === "BENAR") return "B";
        if (u === "SALAH") return "S";
        return u;
      })
      .filter(Boolean);

    if (rawKeys.length === 0 || rawKeys.some((k) => k !== "B" && k !== "S")) {
      return { status: "rejected", ref: refLabel, reason: `Kunci jawaban BS '${kunciRaw || "(kosong)"}' harus B atau S (dipisah ||).` };
    }
    if (statements.length > 0 && rawKeys.length !== statements.length) {
      return {
        status: "rejected",
        ref: refLabel,
        reason: `Jumlah kunci B/S (${rawKeys.length}) tidak sama dengan jumlah pernyataan BS (${statements.length}).`
      };
    }
    if (statements.length > 0) {
      opsiJson.bsItems = statements.map((pernyataan, idx) => ({
        pernyataan,
        kunci: rawKeys[idx] || "B"
      }));
    }
    finalKunci = rawKeys.join(" || ");
    saveOpsiC = "";
    saveOpsiD = "";
  } else if (tipeRaw === "ISIAN") {
    const alts = kunciRaw
      .split(/[|;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (alts.length === 0) {
      return { status: "rejected", ref: refLabel, reason: "Kunci jawaban ISIAN wajib diisi." };
    }
    finalKunci = alts.join("|");
    saveOpsiA = "";
    saveOpsiB = "";
    saveOpsiC = "";
    saveOpsiD = "";
  } else if (tipeRaw === "JODOH") {
    const lefts = colA
      .split("||")
      .map((s) => s.trim())
      .filter(Boolean);
    const rights = colB
      .split("||")
      .map((s) => s.trim())
      .filter(Boolean);
    if (lefts.length === 0 || rights.length === 0) {
      return {
        status: "rejected",
        ref: refLabel,
        reason: "Soal JODOH wajib mengisi daftar kiri (Opsi A) dan kanan (Opsi B) yang dipisah ||."
      };
    }
    if (lefts.length !== rights.length) {
      return {
        status: "rejected",
        ref: refLabel,
        reason: `Jumlah pasangan kiri (${lefts.length}) dan kanan (${rights.length}) pada JODOH harus sama.`
      };
    }
    if (kunciRaw.trim().toUpperCase() !== "OK") {
      return {
        status: "rejected",
        ref: refLabel,
        reason: `Kunci jawaban JODOH '${kunciRaw || "(kosong)"}' harus diisi kode OK.`
      };
    }
    opsiJson.jodohItems = lefts.map((kiri, idx) => ({ kiri, kanan: rights[idx] }));
    finalKunci = "OK";
    saveOpsiC = "";
    saveOpsiD = "";
  }

  let stimulusGroup = "";
  if (stimulusText) {
    const stimInfo = normalizeStimulusHash(stimulusText);
    if (stimInfo && stimInfo.normalized) {
      if (existingStimulusMap.has(stimInfo.normalized)) {
        stimulusGroup = existingStimulusMap.get(stimInfo.normalized);
      } else {
        stimulusGroup = stimInfo.groupId;
        existingStimulusMap.set(stimInfo.normalized, stimulusGroup);
      }
    }
  }

  return {
    status: "valid",
    record: {
      assessment_id: assessmentId,
      tipe: tipeRaw,
      stimulus_bacaan: textToSafeRichHtml(stimulusText),
      stimulus_group: stimulusGroup,
      pertanyaan: textToSafeRichHtml(pertanyaanText),
      opsi_a: saveOpsiA,
      opsi_b: saveOpsiB,
      opsi_c: saveOpsiC,
      opsi_d: saveOpsiD,
      opsi_json: opsiJson,
      kunci_jawaban: finalKunci,
      poin: Math.round(poinNum * 100) / 100
    }
  };
}

function detectExcelColumnMap(headerRow = []) {
  const normalized = (headerRow || []).map((cell) => String(cell || "").trim().toLowerCase());
  const findCol = (predicate) => normalized.findIndex((h) => predicate(h));

  const idxTipe = findCol((h) => h.startsWith("tipe"));
  const idxPertanyaan = findCol((h) => h.startsWith("pertanyaan"));
  if (idxTipe === -1 && idxPertanyaan === -1) return null;

  return {
    tipe: idxTipe >= 0 ? idxTipe : 0,
    stimulus: findCol((h) => h.startsWith("stimulus") || h.includes("teks bacaan")),
    pertanyaan: idxPertanyaan >= 0 ? idxPertanyaan : 2,
    opsiA: findCol((h) => h.startsWith("opsi a") || h.includes("pernyataan bs") || h.includes("kiri jodoh")),
    opsiB: findCol((h) => h.startsWith("opsi b") || h.includes("kanan jodoh")),
    opsiC: findCol((h) => h.startsWith("opsi c")),
    opsiD: findCol((h) => h.startsWith("opsi d")),
    kunci: findCol((h) => h.startsWith("kunci")),
    poin: findCol((h) => h.startsWith("poin") || h.startsWith("bobot"))
  };
}

function parseExcelQuestionWorkbook(arrayBuffer, { assessmentId, existingQuestions }) {
  if (!window.XLSX) {
    throw new Error("Library XLSX belum siap. Muat ulang halaman dan coba lagi.");
  }
  const wb = window.XLSX.read(arrayBuffer, { type: "array" });
  const sheetNames = wb.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error("Workbook Excel tidak memiliki sheet.");
  }

  const exactMainSheet = sheetNames.find((n) => n.trim().toLowerCase() === "template_soal_sapa");
  const firstNonIgnored = sheetNames.find((n) => !IGNORED_EXCEL_SHEETS.has(n.trim().toLowerCase()));
  const chosenSheetName = exactMainSheet || firstNonIgnored;

  if (!chosenSheetName) {
    throw new Error("Sheet soal tidak ditemukan (sheet Ringkasan_Paket / Petunjuk_Pengisian / Contoh_Pengisian otomatis diabaikan).");
  }

  const ws = wb.Sheets[chosenSheetName];
  const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  let headerRowIdx = 0;
  let colMap = detectExcelColumnMap(rows[0] || []);
  if (!colMap) {
    for (let i = 1; i < Math.min(rows.length, 6); i++) {
      const candidate = detectExcelColumnMap(rows[i] || []);
      if (candidate) {
        headerRowIdx = i;
        colMap = candidate;
        break;
      }
    }
  }
  if (!colMap) {
    colMap = { tipe: 0, stimulus: 1, pertanyaan: 2, opsiA: 3, opsiB: 4, opsiC: 5, opsiD: 6, kunci: 7, poin: 8 };
  }

  const existingStimulusMap = buildExistingStimulusMap(existingQuestions);
  const validRecords = [];
  const rejected = [];
  let skippedEmpty = 0;

  for (let i = headerRowIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!Array.isArray(r)) {
      skippedEmpty++;
      continue;
    }
    const getCell = (colIdx) => (colIdx >= 0 && colIdx < r.length ? r[colIdx] : "");
    const raw = {
      tipe: getCell(colMap.tipe),
      stimulus: getCell(colMap.stimulus),
      pertanyaan: getCell(colMap.pertanyaan),
      opsiA: getCell(colMap.opsiA),
      opsiB: getCell(colMap.opsiB),
      opsiC: getCell(colMap.opsiC),
      opsiD: getCell(colMap.opsiD),
      kunci: getCell(colMap.kunci),
      poin: getCell(colMap.poin)
    };

    const res = validateAndBuildQuestionRecord(raw, {
      refLabel: `Baris ${i + 1}`,
      assessmentId,
      existingStimulusMap
    });
    if (res.status === "empty") skippedEmpty++;
    else if (res.status === "rejected") rejected.push({ ref: res.ref, reason: res.reason });
    else validRecords.push(res.record);
  }

  return { validRecords, skippedEmpty, rejected, sourceType: "xlsx", sheetName: chosenSheetName };
}

function getDirectChildrenByLocalName(el, localName) {
  return Array.from(el?.childNodes || []).filter((n) => n.nodeType === 1 && n.localName === localName);
}

function getDocxParagraphText(pEl) {
  if (!pEl) return "";
  let out = "";
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 1) {
      const ln = node.localName;
      if (ln === "instrText" || ln === "delText") return;
      if (ln === "br" || ln === "cr") {
        out += "\n";
        return;
      }
      if (ln === "tab") {
        out += " ";
        return;
      }
      if (ln === "t") {
        out += node.textContent || "";
        return;
      }
      for (const ch of Array.from(node.childNodes || [])) {
        walk(ch);
      }
    }
  };
  walk(pEl);
  return out.replace(/\u00a0/g, " ");
}

function getDocxCellParagraphs(tcEl) {
  const ps = getDirectChildrenByLocalName(tcEl, "p");
  return ps.map((p) => getDocxParagraphText(p).trim());
}

function getDocxElementAllText(el) {
  const ps = [];
  const collectP = (node) => {
    for (const ch of Array.from(node?.childNodes || [])) {
      if (ch.nodeType !== 1) continue;
      if (ch.localName === "p") ps.push(getDocxParagraphText(ch).trim());
      else collectP(ch);
    }
  };
  collectP(el);
  return ps.filter(Boolean).join(" ").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function matchDocxCardFieldLabel(labelRaw) {
  const lbl = String(labelRaw || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!lbl) return "";
  if (lbl.startsWith("tipe soal") || lbl === "tipe" || lbl.startsWith("tipe (")) return "tipe";
  if (lbl.startsWith("stimulus") || lbl.includes("teks bacaan")) return "stimulus";
  if (lbl.startsWith("pertanyaan")) return "pertanyaan";
  if (
    lbl.startsWith("opsi a") ||
    lbl.includes("pernyataan bs") ||
    lbl.includes("pernyataan (bs)") ||
    lbl.includes("daftar kiri") ||
    lbl.includes("kiri jodoh")
  ) {
    return "opsiA";
  }
  if (lbl.startsWith("opsi b") || lbl.includes("daftar kanan") || lbl.includes("kanan jodoh")) return "opsiB";
  if (lbl.startsWith("opsi c")) return "opsiC";
  if (lbl.startsWith("opsi d")) return "opsiD";
  if (lbl.startsWith("kunci jawaban") || lbl === "kunci") return "kunci";
  if (lbl.startsWith("poin") || lbl.startsWith("bobot")) return "poin";
  return "";
}

function flattenDocxBodyFlowNodes(bodyEl) {
  const nodes = [];
  const visit = (parentEl) => {
    for (const child of Array.from(parentEl?.childNodes || [])) {
      if (child.nodeType !== 1) continue;
      if (child.localName === "p" || child.localName === "tbl") {
        nodes.push(child);
      } else if (child.localName === "sdt") {
        const sdtContent = getDirectChildrenByLocalName(child, "sdtContent")[0];
        if (sdtContent) visit(sdtContent);
      }
    }
  };
  visit(bodyEl);
  return nodes;
}

function extractDocxCardRawFields(trs, startRowIdx = 0) {
  const rawFields = {};
  let matchedLabelsCount = 0;
  for (let i = startRowIdx; i < trs.length; i++) {
    const tcs = getDirectChildrenByLocalName(trs[i], "tc");
    if (tcs.length < 2) continue;
    const leftParagraphs = getDocxCellParagraphs(tcs[0]);
    const leftLabel = (leftParagraphs[0] || "").replace(/\s+/g, " ").trim();
    const fieldKey = matchDocxCardFieldLabel(leftLabel);
    if (!fieldKey) continue;
    matchedLabelsCount++;
    const rightParagraphs = getDocxCellParagraphs(tcs[1]);
    const rightVal = rightParagraphs.join("\n").trim();
    rawFields[fieldKey] = rightVal;
  }
  return { rawFields, matchedLabelsCount };
}

async function parseDocxQuestionDocument(arrayBuffer, { assessmentId, existingQuestions }) {
  if (!window.JSZip) {
    throw new Error("Library JSZip belum siap untuk membaca file .docx. Muat ulang halaman dan coba lagi.");
  }
  const zip = await window.JSZip.loadAsync(arrayBuffer);
  const docEntry = zip.file("word/document.xml");
  if (!docEntry) {
    throw new Error("File .docx tidak valid (word/document.xml tidak ditemukan).");
  }
  const xmlText = await docEntry.async("string");
  const xmlDoc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (xmlDoc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("Struktur XML dokumen Word (.docx) rusak atau tidak valid.");
  }

  const bodyEl = Array.from(xmlDoc.documentElement?.childNodes || []).find(
    (n) => n.nodeType === 1 && n.localName === "body"
  );
  if (!bodyEl) {
    throw new Error("Elemen <w:body> tidak ditemukan pada dokumen Word.");
  }

  const existingStimulusMap = buildExistingStimulusMap(existingQuestions);
  const validRecords = [];
  const rejected = [];
  let skippedEmpty = 0;

  let pendingCardHeader = null;
  let inExampleZone = false;

  const flowNodes = flattenDocxBodyFlowNodes(bodyEl);
  for (const child of flowNodes) {
    if (child.localName === "p") {
      const pText = getDocxParagraphText(child).replace(/\s+/g, " ").trim();
      if (!pText) continue;

      const hdrMatch = pText.match(/^BUTIR\s+SOAL(?:\s+(\d+))?\b/i);
      if (hdrMatch) {
        inExampleZone = false;
        pendingCardHeader = hdrMatch[0].toUpperCase();
        continue;
      }

      if (/CONTOH\s+PENGISIAN|TIDAK\s+IKUT\s+DIIMPOR|CONTOH\s+TAMPILAN\s+KARTU\s+SOAL/i.test(pText)) {
        pendingCardHeader = null;
        inExampleZone = true;
        continue;
      }

      pendingCardHeader = null;
      continue;
    }

    if (child.localName === "tbl") {
      const trs = getDirectChildrenByLocalName(child, "tr");
      if (trs.length === 0) continue;

      const firstRowCells = getDirectChildrenByLocalName(trs[0], "tc");
      const firstCellText = firstRowCells[0]
        ? getDocxCellParagraphs(firstRowCells[0]).filter(Boolean).join(" ").replace(/\s+/g, " ").trim()
        : "";
      const tblHdrMatch = firstCellText.match(/^BUTIR\s+SOAL(?:\s+(\d+))?\b/i);

      // Kasus A: Tabel gabungan MS Word (header BUTIR SOAL XX berada di Baris 0, Baris 1..9 = Label-Nilai dalam 1 tabel 10x2)
      if (tblHdrMatch && trs.length > 2) {
        inExampleZone = false;
        pendingCardHeader = null;
        const cardLabel = tblHdrMatch[0].toUpperCase();
        const { rawFields, matchedLabelsCount } = extractDocxCardRawFields(trs, 1);
        if (matchedLabelsCount < 4) continue;

        const res = validateAndBuildQuestionRecord(rawFields, {
          refLabel: cardLabel,
          assessmentId,
          existingStimulusMap
        });
        if (res.status === "empty") skippedEmpty++;
        else if (res.status === "rejected") rejected.push({ ref: res.ref, reason: res.reason });
        else validRecords.push(res.record);
        continue;
      }

      // Kasus B1: Tabel header terpisah v2 (1x2 navy yang diawali BUTIR SOAL XX, diikuti tabel 9x2 di elemen berikutnya)
      if (tblHdrMatch && trs.length <= 2) {
        inExampleZone = false;
        pendingCardHeader = tblHdrMatch[0].toUpperCase();
        continue;
      }

      const fullTblText = getDocxElementAllText(child);
      if (/CONTOH\s+PENGISIAN|TIDAK\s+IKUT\s+DIIMPOR/i.test(fullTblText)) {
        pendingCardHeader = null;
        inExampleZone = true;
        continue;
      }

      // Kasus B2: Tabel isi 9x2 terpisah yang langsung didahului penanda BUTIR SOAL XX
      if (inExampleZone || !pendingCardHeader) {
        pendingCardHeader = null;
        continue;
      }

      const cardLabel = pendingCardHeader;
      pendingCardHeader = null;
      const { rawFields, matchedLabelsCount } = extractDocxCardRawFields(trs, 0);
      if (matchedLabelsCount < 4) continue;

      const res = validateAndBuildQuestionRecord(rawFields, {
        refLabel: cardLabel,
        assessmentId,
        existingStimulusMap
      });
      if (res.status === "empty") skippedEmpty++;
      else if (res.status === "rejected") rejected.push({ ref: res.ref, reason: res.reason });
      else validRecords.push(res.record);
    }
  }

  return { validRecords, skippedEmpty, rejected, sourceType: "docx" };
}

/**
 * Memvalidasi & mem-parsing file impor soal (.xlsx, .xls, .docx) menjadi payload siap simpan ke Supabase.
 */
export async function parseImportedQuestionsFile(file, { assessmentId, existingQuestions = [] } = {}) {
  if (!file) throw new Error("Pilih file soal (.xlsx, .xls, atau .docx) terlebih dahulu.");

  const fileName = String(file.name || "");
  const ext = fileName.includes(".") ? fileName.split(".").pop().toLowerCase() : "";
  if (!ALLOWED_IMPORT_EXTS.has(ext)) {
    throw new Error("Format file tidak didukung. Gunakan file template .xlsx, .xls, atau .docx.");
  }
  if (file.size > MAX_QUESTION_IMPORT_BYTES) {
    throw new Error("Ukuran file melebihi batas maksimal 5 MB.");
  }

  const arrayBuffer = await file.arrayBuffer();
  if (ext === "docx") {
    return await parseDocxQuestionDocument(arrayBuffer, { assessmentId, existingQuestions });
  }
  return parseExcelQuestionWorkbook(arrayBuffer, { assessmentId, existingQuestions });
}
