import { state } from "../state/store.js";
import { formatScoreNumber, formatIndonesianFullDate, showToast, formatSemesterDisplayLabel } from "../utils/formatters.js";
import { getAllowedClasses, isStudentActive } from "../utils/permissions.js";
import { getResolvedPrintSignatureContext } from "./printIdentityService.js";
import { computeStudentReportData, normalizeSemesterTitle } from "../utils/reportCard.js";
import { computeReportLedgerData } from "../utils/reportLedger.js";
import { extractStudentNis, extractStudentNisn, getEffectivePrintPeriod } from "../utils/reportKeys.js";

/**
 * Mencegah Excel/CSV Formula Injection dengan mengawali string berbahaya (=, +, -, @, \t, \r) dengan tanda kutip tunggal (').
 */
export function sanitizeSpreadsheetCell(val) {
  if (val === null || val === undefined) return "";
  if (typeof val === "number" || typeof val === "boolean") return val;
  if (typeof val === "object") {
    if (typeof val.v === "string" && /^[=+\-@\t\r]/.test(val.v)) {
      return { ...val, v: `'${val.v}` };
    }
    return val;
  }
  const s = String(val);
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function safeAoaToSheet(aoa) {
  const sanitized = (aoa || []).map((row) =>
    Array.isArray(row) ? row.map((cell) => sanitizeSpreadsheetCell(cell)) : row
  );
  return window.XLSX.utils.aoa_to_sheet(sanitized);
}

export function exportStyledTableExcel({ title, subtitle, headers, rows, filename }) {
  if (!window.XLSX) {
    showToast("Library XLSX belum siap.", "error");
    return false;
  }
  const s = state.settings.school || {};
  const aoa = [
    [String(s.govLine1 || "PEMERINTAH KOTA BANDA ACEH").toUpperCase()],
    [String(s.govLine2 || "DINAS PENDIDIKAN DAN KEBUDAYAAN").toUpperCase()],
    [String(s.schoolName || "SD NEGERI 40 BANDA ACEH").toUpperCase()],
    [String(s.schoolAddress || "")],
    [],
    [String(title || "LAPORAN SAPA").toUpperCase()],
    [String(subtitle || "")],
    [],
    headers,
    ...(rows || [])
  ];

  const ws = safeAoaToSheet(aoa);
  const colWidths = headers.map((h, colIdx) => {
    let maxLen = String(h || "").length + 4;
    (rows || []).forEach((r) => {
      const rawCell = r?.[colIdx];
      const displayCell = rawCell && typeof rawCell === "object" && "v" in rawCell ? rawCell.v : rawCell;
      const cellLen = String(displayCell ?? "").length + 3;
      if (cellLen > maxLen) maxLen = cellLen;
    });
    return { wch: Math.min(48, Math.max(8, maxLen)) };
  });
  ws["!cols"] = colWidths;

  const lastCol = Math.max(0, headers.length - 1);
  if (lastCol > 0) {
    ws["!merges"] = [0, 1, 2, 3, 5, 6].map((rIdx) => ({
      s: { r: rIdx, c: 0 },
      e: { r: rIdx, c: lastCol }
    }));
  }

  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Data_SAPA");
  window.XLSX.writeFile(wb, filename || "Dokumen_SAPA.xlsx");
  return true;
}

export function exportStudentListExcel(kelas = "ALL") {
  const allowedClasses = getAllowedClasses();
  const clsFilter = kelas && kelas !== "ALL" ? kelas : null;
  const students = state.data.students
    .filter((s) => allowedClasses.includes(s.kelas) && (!clsFilter || s.kelas === clsFilter))
    .sort((a, b) => {
      const cCmp = String(a.kelas || "").localeCompare(String(b.kelas || ""), "id");
      if (cCmp !== 0) return cCmp;
      return String(a.nama_lengkap || "").localeCompare(String(b.nama_lengkap || ""), "id");
    });

  const effPeriod = getEffectivePrintPeriod(state.settings.school);
  return exportStyledTableExcel({
    title: "DAFTAR DATA MURID & KODE TOKEN",
    subtitle: `${clsFilter ? `Kelas: ${clsFilter}` : `Semua Kelas (${allowedClasses.length})`} | Tahun Pelajaran ${effPeriod.tahunPelajaran} • Semester ${effPeriod.semesterLabel} | Total: ${students.length} Murid`,
    headers: ["No", "Nama Lengkap Murid", "NISN", "NIS", "L/P", "Kelas", "Kode TOKEN", "Status"],
    rows: students.map((s, idx) => {
      const nisnVal = extractStudentNisn(s);
      const nisVal = extractStudentNis(s);
      return [
        idx + 1,
        s.nama_lengkap,
        { t: "s", v: nisnVal || "-", z: "@" },
        { t: "s", v: nisVal || "-", z: "@" },
        s.jenis_kelamin || "L",
        s.kelas,
        s.token || s.access_code || "-",
        !isStudentActive(s) ? "Nonaktif" : s.is_blocked ? "Terblokir" : "Aktif"
      ];
    }),
    filename: `Daftar_Data_Murid_${clsFilter ? clsFilter.replace(/\s+/g, "_") : "Semua_Kelas"}.xlsx`
  });
}

export function exportCardsExcel(kelas = "ALL") {
  return exportStudentListExcel(kelas);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function exportAttendanceExcel(mode, params) {
  if (!window.XLSX) {
    showToast("Library XLSX belum siap.", "error");
    return;
  }
  const kelas = params.kelas || "";
  const students = state.data.students.filter((s) => s.kelas === kelas);

  if (mode === "daily") {
    const tanggal = params.tanggal || "";
    const aoa = [
      [`DAFTAR HADIR HARIAN - ${state.settings.school.schoolName}`],
      [`Kelas: ${kelas} | Tanggal: ${formatIndonesianFullDate(tanggal)}`],
      [],
      ["No", "Nama Murid", "L/P", "Status", "Keterangan"]
    ];
    students.forEach((s, idx) => {
      const rec = state.data.attendance.find(
        (a) => String(a.student_id) === String(s.id) && String(a.tanggal || "").slice(0, 10) === tanggal
      );
      aoa.push([idx + 1, s.nama_lengkap, s.jenis_kelamin || "L", rec?.status || "-", rec?.keterangan || ""]);
    });
    const ws = safeAoaToSheet(aoa);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, "Absensi_Harian");
    window.XLSX.writeFile(wb, `Absensi_Harian_${kelas}_${tanggal}.xlsx`);
    return;
  }

  const start = params.startDate || "";
  const end = params.endDate || "";
  const aoa = [
    [`REKAPITULASI ABSENSI - ${state.settings.school.schoolName}`],
    [`Kelas: ${kelas} | Periode: ${formatIndonesianFullDate(start)} s.d. ${formatIndonesianFullDate(end)}`],
    [],
    ["No", "Nama Murid", "Hadir (H)", "Sakit (S)", "Izin (I)", "Alpa (A)"]
  ];
  students.forEach((s, idx) => {
    const recs = state.data.attendance.filter((a) => {
      if (String(a.student_id) !== String(s.id)) return false;
      const tgl = String(a.tanggal || "").slice(0, 10);
      if (start && tgl < start) return false;
      if (end && tgl > end) return false;
      return true;
    });
    const c = (code) => recs.filter((r) => String(r.status || "").toUpperCase() === code).length;
    aoa.push([idx + 1, s.nama_lengkap, c("H"), c("S"), c("I"), c("A")]);
  });
  const ws = safeAoaToSheet(aoa);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Rekap_Absensi");
  window.XLSX.writeFile(wb, `Rekap_Absensi_${kelas}.xlsx`);
}

export function exportQuestionsExcel(assessmentId) {
  if (!window.XLSX) return;
  const asm = state.data.assessments.find((a) => String(a.id) === String(assessmentId));
  const questions = state.data.questions
    .filter((q) => String(q.assessment_id) === String(assessmentId))
    .sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0));

  const stripHtml = (html) => {
    const div = document.createElement("div");
    div.innerHTML = html || "";
    return div.textContent || div.innerText || "";
  };

  const aoa = [
    ["No", "Tipe", "Stimulus Bacaan", "Pertanyaan", "Opsi A", "Opsi B", "Opsi C", "Opsi D", "Kunci Jawaban", "Poin"]
  ];
  questions.forEach((q, idx) => {
    aoa.push([
      idx + 1,
      q.tipe || "PG",
      stripHtml(q.stimulus_bacaan),
      stripHtml(q.pertanyaan),
      q.opsi_a || "",
      q.opsi_b || "",
      q.opsi_c || "",
      q.opsi_d || "",
      q.kunci_jawaban || "",
      q.poin || 1
    ]);
  });

  const ws = safeAoaToSheet(aoa);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Bank_Soal");
  window.XLSX.writeFile(wb, `Bank_Soal_${(asm?.judul || "Asesmen").replace(/[^a-zA-Z0-9_-]/g, "_")}.xlsx`);
}

export function exportRekapExcel(kelas, assessmentId) {
  if (!window.XLSX) return;
  const asm = state.data.assessments.find((a) => String(a.id) === String(assessmentId));
  const kktp = Number(asm?.kktp || 75);
  const students = state.data.students.filter((s) => s.kelas === kelas);

  const aoa = [
    [`REKAPITULASI NILAI & KETUNTASAN KKTP - ${state.settings.school.schoolName}`],
    [`Asesmen: ${asm?.judul || "-"} | Mapel: ${asm?.mata_pelajaran || "-"} | Kelas: ${kelas} | Semester: ${formatSemesterDisplayLabel(asm?.semester || state.filters.rekapPackageSemester)} | KKTP: ${kktp}`],
    [],
    ["No", "Nama Murid", "L/P", "Nilai", "Status Ketuntasan"]
  ];

  students.forEach((s, idx) => {
    const ses = state.data.exam_sessions.find(
      (x) => String(x.assessment_id) === String(assessmentId) && String(x.student_id) === String(s.id)
    );
    const hasScore = ses && ses.status === "selesai";
    const nilai = hasScore ? Number(ses.skor || 0) : null;
    const status = !hasScore ? "Belum Ujian" : nilai >= kktp ? "Tuntas" : "Perlu Bimbingan";
    aoa.push([idx + 1, s.nama_lengkap, s.jenis_kelamin || "L", hasScore ? formatScoreNumber(nilai) : "-", status]);
  });

  const ws = safeAoaToSheet(aoa);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Rekap Nilai");
  window.XLSX.writeFile(wb, `Rekap_Nilai_${kelas}_${asm?.mata_pelajaran || "Asesmen"}.xlsx`);
}

export function exportTeacherAdminExcel(rows) {
  if (!window.XLSX) return;
  const aoa = [
    [`LAPORAN ADMINISTRASI GURU - ${state.settings.school.schoolName}`],
    [],
    ["No", "Judul Dokumen", "Jenis Dokumen", "Guru", "Mapel", "Kelas", "Semester", "Status", "Verifikasi Admin"]
  ];
  rows.forEach((r, idx) => {
    aoa.push([
      idx + 1,
      r.judul,
      r.jenis_dokumen,
      r.teacher_name,
      r.mata_pelajaran || "-",
      r.kelas || "-",
      r.semester || "-",
      r.status || "Draft",
      r.is_verified ? `Terverifikasi (${r.verified_by || "Admin"})` : "Belum"
    ]);
  });
  const ws = safeAoaToSheet(aoa);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Administrasi_Guru");
  window.XLSX.writeFile(wb, "Laporan_Administrasi_Guru_SAPA.xlsx");
}

export function exportTableToPdf({ title, subtitle, headers, rows, filename, orientation = "portrait" }) {
  const jsPdfNs = window.jspdf;
  if (!jsPdfNs || !jsPdfNs.jsPDF) {
    showToast("Library jsPDF belum termuat.", "error");
    return false;
  }
  const doc = new jsPdfNs.jsPDF({ orientation, unit: "mm", format: "a4" });
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext();

  doc.setFont("times", "bold");
  doc.setFontSize(11);
  doc.text(school.govLine1 || "PEMERINTAH KOTA BANDA ACEH", doc.internal.pageSize.getWidth() / 2, 12, { align: "center" });
  doc.text(school.govLine2 || "DINAS PENDIDIKAN DAN KEBUDAYAAN", doc.internal.pageSize.getWidth() / 2, 17, { align: "center" });
  doc.setFontSize(13);
  doc.text(school.schoolName || "SD NEGERI 40 BANDA ACEH", doc.internal.pageSize.getWidth() / 2, 23, { align: "center" });
  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text(school.schoolAddress || "", doc.internal.pageSize.getWidth() / 2, 28, { align: "center" });
  doc.setLineWidth(0.6);
  doc.line(14, 31, doc.internal.pageSize.getWidth() - 14, 31);

  doc.setFont("times", "bold");
  doc.setFontSize(11);
  doc.text(title, doc.internal.pageSize.getWidth() / 2, 38, { align: "center" });
  if (subtitle) {
    doc.setFont("times", "normal");
    doc.setFontSize(9);
    doc.text(subtitle, doc.internal.pageSize.getWidth() / 2, 43, { align: "center" });
  }

  if (typeof doc.autoTable === "function") {
    doc.autoTable({
      startY: subtitle ? 47 : 42,
      head: [headers],
      body: rows,
      styles: { font: "times", fontSize: 9, cellPadding: 2.5 },
      headStyles: { fillColor: [11, 25, 44], textColor: 255, fontStyle: "bold" }
    });
  }

  const finalY = (doc.lastAutoTable?.finalY || 120) + 12;
  const pageH = doc.internal.pageSize.getHeight();
  const sigY = finalY + 25 > pageH ? 25 : finalY;
  if (finalY + 25 > pageH) doc.addPage();

  const rightX = doc.internal.pageSize.getWidth() - 75;
  doc.setFont("times", "normal");
  doc.setFontSize(9.5);
  doc.text(sig.mengetahuiLabel, 20, sigY);
  doc.text(sig.jabatanKepsek, 20, sigY + 5);
  doc.setFont("times", "bold");
  doc.text(sig.namaKepsek || "______________________", 20, sigY + 22);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${sig.nipKepsek || "-"}`, 20, sigY + 27);

  doc.text(`${sig.tempatCetak}, ${sig.tanggalFormatted}`, rightX, sigY);
  doc.text(sig.jabatanGuru, rightX, sigY + 5);
  doc.setFont("times", "bold");
  doc.text(sig.namaGuru || "______________________", rightX, sigY + 22);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${sig.nipGuru || "-"}`, rightX, sigY + 27);

  doc.save(filename);
  return true;
}

export async function exportTableToDocx({ title, subtitle, headers, rows, filename }) {
  const docxNs = window.docx;
  if (!docxNs || !docxNs.Document || !docxNs.Packer) {
    showToast("Library DOCX belum termuat.", "error");
    return false;
  }
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType } = docxNs;
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext();

  const tableRows = [
    new TableRow({
      children: headers.map(
        (h) =>
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: String(h), bold: true, size: 20 })] })]
          })
      )
    }),
    ...rows.map(
      (row) =>
        new TableRow({
          children: row.map(
            (cell) =>
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: String(cell ?? ""), size: 20 })] })]
              })
          )
        })
    )
  ];

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: school.govLine1 || "", bold: true, size: 22 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: school.schoolName || "", bold: true, size: 26 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: school.schoolAddress || "", size: 18 })] }),
          new Paragraph({ text: "" }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: title, bold: true, size: 24 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: subtitle || "", size: 20 })] }),
          new Paragraph({ text: "" }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `${sig.tempatCetak}, ${sig.tanggalFormatted}`, size: 20 })] }),
          new Paragraph({ children: [new TextRun({ text: `${sig.jabatanGuru}: ${sig.namaGuru} (NIP. ${sig.nipGuru || "-"})`, size: 20 })] }),
          new Paragraph({ children: [new TextRun({ text: `${sig.jabatanKepsek}: ${sig.namaKepsek} (NIP. ${sig.nipKepsek || "-"})`, size: 20 })] })
        ]
      }
    ]
  });

  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, filename);
  return true;
}

function colIndexToLetter(idx) {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function exportSasRekapExcel(sasData) {
  if (!window.XLSX) {
    showToast("Library XLSX belum siap.", "error");
    return false;
  }
  const { kelas, semester, tahunPelajaran, kktpConfig, subjectCols, rows } = sasData;
  const school = state.settings.school || {};
  const subCount = Math.max(1, subjectCols.length);

  const aoa = [
    ["REKAP NILAI SUMATIF AKHIR SEMESTER"],
    [school.schoolName || "SD NEGERI 40 BANDA ACEH"],
    [`KELAS : ${kelas}`],
    [`SEMESTER : ${formatSemesterDisplayLabel(semester)}`],
    [`TAHUN PELAJARAN : ${tahunPelajaran}`],
    [`KKTP : ${kktpConfig.kktp} (Butuh Intervensi: ${kktpConfig.butuhMin}-${kktpConfig.butuhMax} | Berkembang: ${kktpConfig.berkMin}-${kktpConfig.berkMax} | Layak: ${kktpConfig.layakMin}-${kktpConfig.layakMax} | Mahir: ${kktpConfig.mahirMin}-${kktpConfig.mahirMax})`],
    [],
    [
      "NO",
      "NAMA MURID",
      "MATA PELAJARAN",
      ...Array(Math.max(0, subCount - 1)).fill(""),
      "JUMLAH",
      "RATA-RATA",
      "TAHAPAN CAPAIAN PEMBELAJARAN",
      "RANK"
    ],
    [
      "",
      "",
      ...(subjectCols.length > 0 ? subjectCols.map((c) => c.code) : ["-"]),
      "",
      "",
      "",
      ""
    ]
  ];

  const headerRow1Idx = 7;
  const headerRow2Idx = 8;
  const dataStartRowNum = 10; // 1-based Excel row

  rows.forEach((r, idx) => {
    const excelRow = dataStartRowNum + idx;
    const firstSubCol = colIndexToLetter(2);
    const lastSubCol = colIndexToLetter(2 + subCount - 1);
    const subValues =
      subjectCols.length > 0
        ? subjectCols.map((c) => (r.scores[c.name] !== null && r.scores[c.name] !== undefined ? r.scores[c.name] : ""))
        : [""];

    aoa.push([
      r.no,
      r.namaLengkap,
      ...subValues,
      { t: "n", f: `IF(COUNT(${firstSubCol}${excelRow}:${lastSubCol}${excelRow})=0,"-",SUM(${firstSubCol}${excelRow}:${lastSubCol}${excelRow}))` },
      { t: "n", f: `IF(COUNT(${firstSubCol}${excelRow}:${lastSubCol}${excelRow})=0,"-",ROUND(AVERAGE(${firstSubCol}${excelRow}:${lastSubCol}${excelRow}),2))` },
      r.capaian,
      r.rank !== null ? r.rank : "-"
    ]);
  });

  aoa.push([]);
  aoa.push(["Keterangan Mapel:"]);
  subjectCols.forEach((c) => {
    aoa.push([`${c.code} : ${c.full}`]);
  });

  const ws = safeAoaToSheet(aoa);
  const totalCols = 2 + subCount + 4;
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } },
    { s: { r: headerRow1Idx, c: 0 }, e: { r: headerRow2Idx, c: 0 } },
    { s: { r: headerRow1Idx, c: 1 }, e: { r: headerRow2Idx, c: 1 } },
    { s: { r: headerRow1Idx, c: 2 }, e: { r: headerRow1Idx, c: 2 + subCount - 1 } },
    { s: { r: headerRow1Idx, c: 2 + subCount }, e: { r: headerRow2Idx, c: 2 + subCount } },
    { s: { r: headerRow1Idx, c: 3 + subCount }, e: { r: headerRow2Idx, c: 3 + subCount } },
    { s: { r: headerRow1Idx, c: 4 + subCount }, e: { r: headerRow2Idx, c: 4 + subCount } },
    { s: { r: headerRow1Idx, c: 5 + subCount }, e: { r: headerRow2Idx, c: 5 + subCount } }
  ];

  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Rekap SAS");
  window.XLSX.writeFile(wb, `Rekap_Nilai_SAS_${kelas}_${semester.replace(/[^a-zA-Z0-9]/g, "_")}.xlsx`);
  return true;
}

export function exportSasRekapPdf(sasData) {
  const jsPdfNs = window.jspdf;
  if (!jsPdfNs || !jsPdfNs.jsPDF) {
    showToast("Library jsPDF belum termuat.", "error");
    return false;
  }
  const { kelas, semester, tahunPelajaran, kktpConfig, subjectCols, rows } = sasData;
  const doc = new jsPdfNs.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext("sas_rekap", { kelas }, kelas);
  const pageW = doc.internal.pageSize.getWidth();

  doc.setFont("times", "bold");
  doc.setFontSize(12);
  doc.text("REKAP NILAI SUMATIF AKHIR SEMESTER", pageW / 2, 13, { align: "center" });
  doc.setFontSize(10);
  doc.text(school.schoolName || "SD NEGERI 40 BANDA ACEH", pageW / 2, 18, { align: "center" });

  doc.setFont("times", "normal");
  doc.setFontSize(9.5);
  doc.text(`KELAS : ${kelas}`, 14, 25);
  doc.text(`SEMESTER : ${formatSemesterDisplayLabel(semester)}`, 14, 30);
  doc.text(`TAHUN PELAJARAN : ${tahunPelajaran}`, 14, 35);
  doc.text(`KKTP Kelas: ${kktpConfig.kktp} (BI: ${kktpConfig.butuhMin}-${kktpConfig.butuhMax}, B: ${kktpConfig.berkMin}-${kktpConfig.berkMax}, L: ${kktpConfig.layakMin}-${kktpConfig.layakMax}, M: ${kktpConfig.mahirMin}-${kktpConfig.mahirMax})`, pageW - 14, 35, { align: "right" });

  const subCount = Math.max(1, subjectCols.length);
  const headRow1 = [
    { content: "NO", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "NAMA MURID", rowSpan: 2, styles: { halign: "left", valign: "middle" } },
    { content: "MATA PELAJARAN", colSpan: subCount, styles: { halign: "center", valign: "middle" } },
    { content: "JUMLAH", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "RATA-RATA", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "TAHAPAN CAPAIAN PEMBELAJARAN", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "RANK", rowSpan: 2, styles: { halign: "center", valign: "middle" } }
  ];
  const headRow2 = (subjectCols.length > 0 ? subjectCols : [{ code: "-" }]).map((c) => ({
    content: c.code,
    styles: { halign: "center", valign: "middle" }
  }));

  const body = rows.map((r) => [
    r.no,
    r.namaLengkap,
    ...(subjectCols.length > 0 ? subjectCols.map((c) => (r.scores[c.name] !== null ? formatScoreNumber(r.scores[c.name]) : "-")) : ["-"]),
    r.jumlahDisplay,
    r.rataRataDisplay,
    r.capaian,
    r.rank !== null ? r.rank : "-"
  ]);

  if (typeof doc.autoTable === "function") {
    doc.autoTable({
      startY: 39,
      head: [headRow1, headRow2],
      body,
      theme: "grid",
      styles: { font: "times", fontSize: 8, cellPadding: 1.8, lineColor: [15, 23, 42], lineWidth: 0.2, textColor: [15, 23, 42] },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: "bold" },
      columnStyles: {
        0: { halign: "center", cellWidth: 10 },
        1: { halign: "left", cellWidth: 46 }
      }
    });
  }

  let curY = (doc.lastAutoTable?.finalY || 140) + 6;
  const pageH = doc.internal.pageSize.getHeight();
  if (curY + 42 > pageH) {
    doc.addPage();
    curY = 16;
  }

  doc.setFont("times", "bold");
  doc.setFontSize(8.5);
  doc.text("Keterangan Mapel:", 14, curY);
  doc.setFont("times", "normal");
  const legendText = subjectCols.map((c) => `${c.code} : ${c.full}`).join("   |   ");
  const splitLegend = doc.splitTextToSize(legendText, pageW - 28);
  doc.text(splitLegend, 14, curY + 4);

  const sigY = curY + 4 + splitLegend.length * 4 + 6;
  const rightX = pageW - 75;
  doc.text(sig.mengetahuiLabel, 20, sigY);
  doc.text(sig.jabatanKepsek, 20, sigY + 4);
  doc.setFont("times", "bold");
  doc.text(sig.namaKepsek || "______________________", 20, sigY + 18);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${sig.nipKepsek || "-"}`, 20, sigY + 22);

  doc.text(`${sig.tempatCetak}, ${sig.tanggalFormatted}`, rightX, sigY);
  doc.text(sig.jabatanGuru, rightX, sigY + 4);
  doc.setFont("times", "bold");
  doc.text(sig.namaGuru || "______________________", rightX, sigY + 18);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${sig.nipGuru || "-"}`, rightX, sigY + 22);

  doc.save(`Rekap_Nilai_SAS_${kelas}_${semester.replace(/[^a-zA-Z0-9]/g, "_")}.pdf`);
  return true;
}

export async function exportSasRekapDocx(sasData) {
  const docxNs = window.docx;
  if (!docxNs || !docxNs.Document || !docxNs.Packer) {
    showToast("Library DOCX belum termuat.", "error");
    return false;
  }
  const {
    Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
    WidthType, AlignmentType, VerticalMergeType, PageOrientation
  } = docxNs;
  const { kelas, semester, tahunPelajaran, kktpConfig, subjectCols, rows } = sasData;
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext("sas_rekap", { kelas }, kelas);
  const subCount = Math.max(1, subjectCols.length);

  const makeCell = (text, opts = {}) =>
    new TableCell({
      columnSpan: opts.colSpan,
      rowSpan: opts.rowSpan,
      verticalMerge: opts.vMerge,
      children: [
        new Paragraph({
          alignment: opts.left ? AlignmentType.LEFT : AlignmentType.CENTER,
          children: [new TextRun({ text: String(text ?? ""), bold: Boolean(opts.bold), size: 17 })]
        })
      ]
    });

  const headerRow1 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("NO", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NAMA MURID", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("MATA PELAJARAN", { bold: true, colSpan: subCount }),
      makeCell("JUMLAH", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("RATA-RATA", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("TAHAPAN CAPAIAN PEMBELAJARAN", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("RANK", { bold: true, vMerge: VerticalMergeType.RESTART })
    ]
  });

  const headerRow2 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      ...(subjectCols.length > 0 ? subjectCols : [{ code: "-" }]).map((c) => makeCell(c.code, { bold: true })),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE })
    ]
  });

  const dataRows = rows.map(
    (r) =>
      new TableRow({
        children: [
          makeCell(r.no),
          makeCell(r.namaLengkap, { left: true }),
          ...(subjectCols.length > 0
            ? subjectCols.map((c) => makeCell(r.scores[c.name] !== null ? formatScoreNumber(r.scores[c.name]) : "-"))
            : [makeCell("-")]),
          makeCell(r.jumlahDisplay, { bold: true }),
          makeCell(r.rataRataDisplay, { bold: true }),
          makeCell(r.capaian),
          makeCell(r.rank !== null ? r.rank : "-", { bold: true })
        ]
      })
  );

  const doc = new Document({
    sections: [
      {
        properties: {
          page: { size: { orientation: PageOrientation ? PageOrientation.LANDSCAPE : "landscape" } }
        },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "REKAP NILAI SUMATIF AKHIR SEMESTER", bold: true, size: 24 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: school.schoolName || "SD NEGERI 40 BANDA ACEH", bold: true, size: 20 })] }),
          new Paragraph({ children: [new TextRun({ text: `KELAS : ${kelas}   |   SEMESTER : ${formatSemesterDisplayLabel(semester)}   |   TAHUN PELAJARAN : ${tahunPelajaran}`, size: 18 })] }),
          new Paragraph({ children: [new TextRun({ text: `KKTP : ${kktpConfig.kktp} (Butuh Intervensi: ${kktpConfig.butuhMin}-${kktpConfig.butuhMax}, Berkembang: ${kktpConfig.berkMin}-${kktpConfig.berkMax}, Layak: ${kktpConfig.layakMin}-${kktpConfig.layakMax}, Mahir: ${kktpConfig.mahirMin}-${kktpConfig.mahirMax})`, size: 16 })] }),
          new Paragraph({ text: "" }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [headerRow1, headerRow2, ...dataRows] }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: "Keterangan Mapel:", bold: true, size: 17 })] }),
          ...subjectCols.map((c) => new Paragraph({ children: [new TextRun({ text: `- ${c.code} : ${c.full}`, size: 16 })] })),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `${sig.tempatCetak}, ${sig.tanggalFormatted} | ${sig.jabatanGuru}: ${sig.namaGuru} (NIP. ${sig.nipGuru || "-"})`, size: 17 })] }),
          new Paragraph({ children: [new TextRun({ text: `${sig.jabatanKepsek}: ${sig.namaKepsek} (NIP. ${sig.nipKepsek || "-"})`, size: 17 })] })
        ]
      }
    ]
  });

  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `Rekap_Nilai_SAS_${kelas}_${semester.replace(/[^a-zA-Z0-9]/g, "_")}.docx`);
  return true;
}

function resolveStudentReportPayload(input) {
  if (input && Array.isArray(input.rows) && Array.isArray(input.slmColumns) && input.config && input.bounds) {
    return input;
  }
  return computeStudentReportData(input || {});
}

function buildReportCapaianExcelFormula(raporRef, kktpRef, bounds, config) {
  const customLayak =
    config.batas_layak !== null && config.batas_layak !== undefined && config.batas_layak !== ""
      ? Number(bounds.batas_layak)
      : null;
  const customMahir =
    config.batas_mahir !== null && config.batas_mahir !== undefined && config.batas_mahir !== ""
      ? Number(bounds.batas_mahir)
      : null;

  const layakExpr =
    customLayak !== null
      ? `IF(${kktpRef}=${bounds.kktp},${customLayak},IF(${kktpRef}=73,81,${kktpRef}+ROUND((100-${kktpRef})/3,0)))`
      : `IF(${kktpRef}=73,81,${kktpRef}+ROUND((100-${kktpRef})/3,0))`;
  const mahirExpr =
    customMahir !== null
      ? `IF(${kktpRef}=${bounds.kktp},${customMahir},IF(${kktpRef}=73,90,${kktpRef}+ROUND(2*(100-${kktpRef})/3,0)))`
      : `IF(${kktpRef}=73,90,${kktpRef}+ROUND(2*(100-${kktpRef})/3,0))`;

  return `IF(${raporRef}="","",IF(${raporRef}<${kktpRef},"Butuh Intervensi",IF(${raporRef}<${layakExpr},"Berkembang",IF(${raporRef}<${mahirExpr},"Layak","Mahir"))))`;
}

function buildCustomReportStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="4">
    <numFmt numFmtId="164" formatCode="0"/>
    <numFmt numFmtId="165" formatCode="0%"/>
    <numFmt numFmtId="166" formatCode="0.00"/>
    <numFmt numFmtId="49" formatCode="@"/>
  </numFmts>
  <fonts count="4">
    <font><sz val="10"/><color theme="1"/><name val="Times New Roman"/></font>
    <font><b/><sz val="13"/><color rgb="FF0F172A"/><name val="Times New Roman"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Times New Roman"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Times New Roman"/></font>
  </fonts>
  <fills count="10">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFCD5B5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEBF1DE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFC6D9F1"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF2DCDB"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE6E0EC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FF0F172A"/></left>
      <right style="thin"><color rgb="FF0F172A"/></right>
      <top style="thin"><color rgb="FF0F172A"/></top>
      <bottom style="thin"><color rgb="FF0F172A"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="34">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="3" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="3" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="3" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="3" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="3" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

async function enhanceReportXlsxBuffer(rawArrayBuffer, meta) {
  if (!window.JSZip || typeof DOMParser === "undefined") {
    return new Uint8Array(rawArrayBuffer);
  }
  try {
    const zip = await window.JSZip.loadAsync(rawArrayBuffer);
    zip.file("xl/styles.xml", buildCustomReportStylesXml());

    const parser = new DOMParser();
    const serializer = new XMLSerializer();
    const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

    const sheetFile = zip.file("xl/worksheets/sheet1.xml");
    if (sheetFile) {
      const sheetXml = await sheetFile.async("string");
      const doc = parser.parseFromString(sheetXml, "application/xml");
      const wsEl = doc.documentElement;

      let sheetPr = wsEl.getElementsByTagName("sheetPr")[0];
      if (!sheetPr) {
        sheetPr = doc.createElementNS(NS, "sheetPr");
        wsEl.insertBefore(sheetPr, wsEl.firstChild);
      }
      if (!sheetPr.getElementsByTagName("pageSetUpPr")[0]) {
        const psp = doc.createElementNS(NS, "pageSetUpPr");
        psp.setAttribute("fitToPage", "1");
        sheetPr.appendChild(psp);
      }

      const cellStyleMap = meta.cellStyleMap || {};
      const cells = wsEl.getElementsByTagName("c");
      for (let i = 0; i < cells.length; i += 1) {
        const ref = cells[i].getAttribute("r");
        if (ref && ref in cellStyleMap) {
          cells[i].setAttribute("s", String(cellStyleMap[ref]));
        }
      }

      // Hapus pageMargins / pageSetup / dataValidations lama lalu sisipkan sesuai urutan skema ECMA-376
      ["dataValidations", "pageMargins", "pageSetup"].forEach((tag) => {
        const existing = wsEl.getElementsByTagName(tag);
        while (existing.length > 0) existing[0].parentNode.removeChild(existing[0]);
      });

      if (meta.hadRange && meta.sikRange) {
        const dvs = doc.createElementNS(NS, "dataValidations");
        dvs.setAttribute("count", "2");
        [meta.hadRange, meta.sikRange].forEach((sqref) => {
          const dv = doc.createElementNS(NS, "dataValidation");
          dv.setAttribute("type", "decimal");
          dv.setAttribute("operator", "between");
          dv.setAttribute("allowBlank", "1");
          dv.setAttribute("showErrorMessage", "1");
          dv.setAttribute("errorTitle", "Nilai Tidak Valid");
          dv.setAttribute("error", "Masukkan angka nilai antara 0 sampai 100.");
          dv.setAttribute("sqref", sqref);
          const f1 = doc.createElementNS(NS, "formula1");
          f1.textContent = "0";
          const f2 = doc.createElementNS(NS, "formula2");
          f2.textContent = "100";
          dv.appendChild(f1);
          dv.appendChild(f2);
          dvs.appendChild(dv);
        });
        wsEl.appendChild(dvs);
      }

      const pm = doc.createElementNS(NS, "pageMargins");
      pm.setAttribute("left", "0.35");
      pm.setAttribute("right", "0.35");
      pm.setAttribute("top", "0.45");
      pm.setAttribute("bottom", "0.45");
      pm.setAttribute("header", "0.25");
      pm.setAttribute("footer", "0.25");
      wsEl.appendChild(pm);

      const ps = doc.createElementNS(NS, "pageSetup");
      ps.setAttribute("orientation", "landscape");
      ps.setAttribute("paperSize", "9");
      ps.setAttribute("fitToWidth", "1");
      ps.setAttribute("fitToHeight", "0");
      wsEl.appendChild(ps);

      zip.file("xl/worksheets/sheet1.xml", serializer.serializeToString(doc));
    }

    const wbFile = zip.file("xl/workbook.xml");
    if (wbFile) {
      const wbXml = await wbFile.async("string");
      const wbDoc = parser.parseFromString(wbXml, "application/xml");
      const wbEl = wbDoc.documentElement;
      const oldDn = wbEl.getElementsByTagName("definedNames");
      while (oldDn.length > 0) oldDn[0].parentNode.removeChild(oldDn[0]);

      const dns = wbDoc.createElementNS(NS, "definedNames");
      const dn = wbDoc.createElementNS(NS, "definedName");
      dn.setAttribute("name", "_xlnm.Print_Titles");
      dn.setAttribute("localSheetId", "0");
      dn.textContent = `'${meta.sheetName || "Laporan Hasil Belajar"}'!$9:$11`;
      dns.appendChild(dn);

      if (meta.printAreaRange) {
        const dnArea = wbDoc.createElementNS(NS, "definedName");
        dnArea.setAttribute("name", "_xlnm.Print_Area");
        dnArea.setAttribute("localSheetId", "0");
        dnArea.textContent = meta.printAreaRange;
        dns.appendChild(dnArea);
      }

      const calcPr = wbEl.getElementsByTagName("calcPr")[0];
      if (calcPr) wbEl.insertBefore(dns, calcPr);
      else wbEl.appendChild(dns);

      zip.file("xl/workbook.xml", serializer.serializeToString(wbDoc));
    }

    return await zip.generateAsync({ type: "uint8array" });
  } catch (_) {
    return new Uint8Array(rawArrayBuffer);
  }
}

export async function exportStudentReportExcel(input, options = {}) {
  if (!window.XLSX) {
    showToast("Library XLSX belum siap.", "error");
    return false;
  }

  const report = resolveStudentReportPayload(input);
  const { config, bounds, totalWeight, slmColumns, rows } = report;
  const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
  const semester = config.semester || "1 (Ganjil)";
  const kelas = config.kelas || "";
  const mapel = config.mata_pelajaran || "";
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext(
    "student_report",
    { tahunPelajaran, semester, kelas, mataPelajaran: mapel },
    kelas
  );
  const faseLabel = sig.faseLabel || (/[456]/.test(kelas) ? "Fase C" : /[23]/.test(kelas) ? "Fase B" : "Fase A");

  const slmCount = Math.max(1, slmColumns.length);
  const slmStartColIdx = 4;
  const avgSlmColIdx = slmStartColIdx + slmCount;
  const stsColIdx = 5 + slmCount;
  const sasColIdx = 6 + slmCount;
  const hadColIdx = 7 + slmCount;
  const sikColIdx = 8 + slmCount;
  const raporColIdx = 9 + slmCount;
  const capColIdx = 10 + slmCount;
  const rankColIdx = 11 + slmCount;
  const totalCols = rankColIdx + 1;

  const slmFirstCol = colIndexToLetter(slmStartColIdx);
  const slmLastCol = colIndexToLetter(slmStartColIdx + slmCount - 1);
  const avgSlmCol = colIndexToLetter(avgSlmColIdx);
  const stsCol = colIndexToLetter(stsColIdx);
  const sasCol = colIndexToLetter(sasColIdx);
  const hadCol = colIndexToLetter(hadColIdx);
  const sikCol = colIndexToLetter(sikColIdx);
  const raporCol = colIndexToLetter(raporColIdx);
  const capCol = colIndexToLetter(capColIdx);
  const rankCol = colIndexToLetter(rankColIdx);
  const lastCol = rankCol;

  const semTitle = normalizeSemesterTitle(semester);
  const kktpRef = `$${rankCol}$7`;
  const weightSumRef = `$${raporCol}$7`;

  const emptyRow = () => Array(totalCols).fill("");

  // Baris 1..8
  const r1 = emptyRow();
  r1[0] = "LAPORAN HASIL BELAJAR MURID";
  const r2 = emptyRow();
  r2[0] = `TAHUN PELAJARAN ${tahunPelajaran} — SEMESTER ${semTitle}`;
  const r3 = emptyRow();
  const r4 = emptyRow();
  r4[0] = `NAMA SEKOLAH : ${(school.schoolName || "SD NEGERI 40 BANDA ACEH").toUpperCase()}`;
  const r5 = emptyRow();
  r5[0] = `MATA PELAJARAN : ${(mapel || "-").toUpperCase()}`;
  const r6 = emptyRow();
  r6[0] = `FASE / KELAS : ${faseLabel} / ${kelas || "-"}`;

  // Baris 7: Bobot % + Sum + KKTP aktif
  const r7 = emptyRow();
  r7[0] = "BOBOT PENILAIAN (%)";
  r7[avgSlmColIdx] = { t: "n", v: Number(config.bobot_slm || 0) / 100, z: "0%" };
  r7[stsColIdx] = { t: "n", v: Number(config.bobot_sts || 0) / 100, z: "0%" };
  r7[sasColIdx] = { t: "n", v: Number(config.bobot_sas || 0) / 100, z: "0%" };
  r7[hadColIdx] = { t: "n", v: Number(config.bobot_kehadiran || 0) / 100, z: "0%" };
  r7[sikColIdx] = { t: "n", v: Number(config.bobot_sikap || 0) / 100, z: "0%" };
  r7[raporColIdx] = { t: "n", f: `SUM(${avgSlmCol}7:${sikCol}7)`, v: totalWeight / 100, z: "0%" };
  r7[capColIdx] = "KKTP :";
  r7[rankColIdx] = { t: "n", v: bounds.kktp, z: "0" };

  const r8 = emptyRow();

  // Baris 9..11: 3-Row Header
  const r9 = emptyRow();
  r9[0] = "NO";
  r9[1] = "NAMA";
  r9[2] = "NISN";
  r9[3] = "NIS";
  r9[slmStartColIdx] = "SUMATIF LINGKUP MATERI";
  r9[avgSlmColIdx] = "RATA-RATA SUMATIF LINGKUP MATERI";
  r9[stsColIdx] = "SUMATIF TENGAH SEMESTER";
  r9[sasColIdx] = "SUMATIF AKHIR SEMESTER";
  r9[hadColIdx] = "KEHADIRAN";
  r9[sikColIdx] = "SIKAP";
  r9[raporColIdx] = "NILAI RAPOR";
  r9[capColIdx] = "TAHAPAN CAPAIAN PEMBELAJARAN";
  r9[rankColIdx] = "RANK";

  const r10 = emptyRow();
  const r11 = emptyRow();
  if (slmColumns.length > 0) {
    slmColumns.forEach((col, i) => {
      r10[slmStartColIdx + i] = col.title || `Sumatif ${i + 1}`;
      r11[slmStartColIdx + i] = col.shortLabel || `SUMATIF ${i + 1}`;
    });
  } else {
    r10[slmStartColIdx] = "Belum ada SLM";
    r11[slmStartColIdx] = "SUMATIF 1";
  }

  const aoa = [r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11];

  const dataStartRow = 12;
  const lastDataRow = rows.length > 0 ? dataStartRow + rows.length - 1 : dataStartRow;
  const denomExpr = config.normalize_weights
    ? `IF(${weightSumRef}=0,1,${weightSumRef})`
    : `1`;

  rows.forEach((r, idx) => {
    const er = dataStartRow + idx;
    const rowArr = emptyRow();
    rowArr[0] = r.no;
    rowArr[1] = r.namaLengkap;
    rowArr[2] = { t: "s", v: String(r.nisn || ""), z: "@" };
    rowArr[3] = { t: "s", v: String(r.nis || ""), z: "@" };
    if (slmColumns.length > 0) {
      slmColumns.forEach((col, cIdx) => {
        const val = r.slmScores[col.id];
        rowArr[slmStartColIdx + cIdx] = val !== null && val !== undefined ? Number(val) : "";
      });
    } else {
      rowArr[slmStartColIdx] = "";
    }

    rowArr[avgSlmColIdx] = {
      t: "n",
      f: `IF(COUNT(${slmFirstCol}${er}:${slmLastCol}${er})=0,"",ROUND(AVERAGE(${slmFirstCol}${er}:${slmLastCol}${er}),0))`
    };
    rowArr[stsColIdx] = r.sts !== null && r.sts !== undefined ? Number(r.sts) : "";
    rowArr[sasColIdx] = r.sas !== null && r.sas !== undefined ? Number(r.sas) : "";
    rowArr[hadColIdx] = r.kehadiran !== null && r.kehadiran !== undefined ? Number(r.kehadiran) : "";
    rowArr[sikColIdx] = r.sikap !== null && r.sikap !== undefined ? Number(r.sikap) : "";

    const missingCheck = `OR(IF($${avgSlmCol}$7>0,${avgSlmCol}${er}="",FALSE),IF($${stsCol}$7>0,${stsCol}${er}="",FALSE),IF($${sasCol}$7>0,${sasCol}${er}="",FALSE),IF($${hadCol}$7>0,${hadCol}${er}="",FALSE),IF($${sikCol}$7>0,${sikCol}${er}="",FALSE))`;
    const weightedExpr = `(N(${avgSlmCol}${er})*$${avgSlmCol}$7+N(${stsCol}${er})*$${stsCol}$7+N(${sasCol}${er})*$${sasCol}$7+N(${hadCol}${er})*$${hadCol}$7+N(${sikCol}${er})*$${sikCol}$7)/(${denomExpr})`;

    rowArr[raporColIdx] = {
      t: "n",
      f: `IF(${missingCheck},"",ROUND(${weightedExpr},0))`
    };
    rowArr[capColIdx] = {
      t: "s",
      f: buildReportCapaianExcelFormula(`${raporCol}${er}`, kktpRef, bounds, config)
    };
    rowArr[rankColIdx] = {
      t: "n",
      f: `IF(${raporCol}${er}="","",RANK(${raporCol}${er},$${raporCol}$${dataStartRow}:$${raporCol}$${lastDataRow},0))`
    };
    aoa.push(rowArr);
  });

  if (rows.length === 0) {
    const emptyMsg = emptyRow();
    emptyMsg[1] = "Belum ada murid aktif pada kelas ini.";
    aoa.push(emptyMsg);
  }

  // Baris Rata-rata
  const avgRowNum = lastDataRow + 1;
  const avgRow = emptyRow();
  avgRow[0] = "RATA-RATA";
  for (let c = slmStartColIdx; c <= raporColIdx; c += 1) {
    const colL = colIndexToLetter(c);
    avgRow[c] =
      rows.length > 0
        ? { t: "n", f: `IFERROR(AVERAGE(${colL}${dataStartRow}:${colL}${lastDataRow}),"")`, z: "0.00" }
        : "";
  }
  aoa.push(avgRow);

  // Keterangan KKTP Dinamis & Tanda Tangan
  aoa.push(emptyRow());
  const ketRow = emptyRow();
  ketRow[0] = { t: "s", f: `"KETERANGAN : KKTP = "&${kktpRef}` };
  aoa.push(ketRow);

  const tierRow = emptyRow();
  tierRow[0] = `Butuh Intervensi: < ${bounds.kktp} | Berkembang: ${bounds.berkMin}–${bounds.berkMax} | Layak: ${bounds.layakMin}–${bounds.layakMax} | Mahir: >= ${bounds.mahirMin}`;
  aoa.push(tierRow);

  aoa.push(emptyRow());
  const sigTop = emptyRow();
  sigTop[0] = "Mengetahui,";
  sigTop[Math.max(2, capColIdx)] = `${sig.tempatCetak}, ${sig.tanggalFormatted}`;
  aoa.push(sigTop);

  const sigRole = emptyRow();
  sigRole[0] = sig.jabatanKepsek;
  sigRole[Math.max(2, capColIdx)] = sig.jabatanGuru;
  aoa.push(sigRole);

  aoa.push(emptyRow());
  aoa.push(emptyRow());
  const sigName = emptyRow();
  sigName[0] = sig.namaKepsek || "______________________";
  sigName[Math.max(2, capColIdx)] = sig.namaGuru || "______________________";
  aoa.push(sigName);

  const sigNip = emptyRow();
  sigNip[0] = `NIP. ${sig.nipKepsek || "-"}`;
  sigNip[Math.max(2, capColIdx)] = `NIP. ${sig.nipGuru || "-"}`;
  aoa.push(sigNip);

  const ws = safeAoaToSheet(aoa);
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: totalCols - 1 } },
    { s: { r: 6, c: 0 }, e: { r: 6, c: slmStartColIdx + slmCount - 1 } },
    { s: { r: 8, c: 0 }, e: { r: 10, c: 0 } },
    { s: { r: 8, c: 1 }, e: { r: 10, c: 1 } },
    { s: { r: 8, c: 2 }, e: { r: 10, c: 2 } },
    { s: { r: 8, c: 3 }, e: { r: 10, c: 3 } },
    { s: { r: 8, c: slmStartColIdx }, e: { r: 8, c: slmStartColIdx + slmCount - 1 } },
    ...[avgSlmColIdx, stsColIdx, sasColIdx, hadColIdx, sikColIdx, raporColIdx, capColIdx, rankColIdx].map((c) => ({
      s: { r: 8, c },
      e: { r: 10, c }
    })),
    { s: { r: avgRowNum - 1, c: 0 }, e: { r: avgRowNum - 1, c: 3 } }
  ];

  ws["!cols"] = Array.from({ length: totalCols }, (_, idx) => {
    if (idx === 0) return { wch: 5 };
    if (idx === 1) return { wch: 26 };
    if (idx === 2) return { wch: 13 };
    if (idx === 3) return { wch: 8.5 };
    if (idx >= slmStartColIdx && idx < slmStartColIdx + slmCount) return { wch: 12 };
    if (idx === avgSlmColIdx) return { wch: 14 };
    if (idx === capColIdx) return { wch: 22 };
    if (idx === rankColIdx) return { wch: 8 };
    return { wch: 12 };
  });

  // Peta gaya sel untuk post-processor JSZip
  const cellStyleMap = {
    A1: 1,
    A2: 2,
    A4: 3,
    A5: 3,
    A6: 3
  };
  for (let c = 0; c <= slmStartColIdx + slmCount - 1; c += 1) {
    cellStyleMap[`${colIndexToLetter(c)}7`] = 4;
  }
  cellStyleMap[`${avgSlmCol}7`] = 5;
  cellStyleMap[`${stsCol}7`] = 6;
  cellStyleMap[`${sasCol}7`] = 7;
  cellStyleMap[`${hadCol}7`] = 8;
  cellStyleMap[`${sikCol}7`] = 9;
  cellStyleMap[`${raporCol}7`] = 10;
  cellStyleMap[`${capCol}7`] = 4;
  cellStyleMap[`${rankCol}7`] = 11;

  for (let r = 9; r <= 11; r += 1) {
    for (let c = 0; c < totalCols; c += 1) {
      let sIdx = 12;
      if (c === avgSlmColIdx) sIdx = 13;
      else if (c === stsColIdx) sIdx = 14;
      else if (c === sasColIdx) sIdx = 15;
      else if (c === hadColIdx) sIdx = 16;
      else if (c === sikColIdx) sIdx = 17;
      cellStyleMap[`${colIndexToLetter(c)}${r}`] = sIdx;
    }
  }

  for (let er = dataStartRow; er <= lastDataRow; er += 1) {
    for (let c = 0; c < totalCols; c += 1) {
      let sIdx = 18;
      if (c === 1) sIdx = 19;
      else if (c === 2 || c === 3) sIdx = 33;
      else if (c === avgSlmColIdx) sIdx = 20;
      else if (c === stsColIdx) sIdx = 21;
      else if (c === sasColIdx) sIdx = 22;
      else if (c === hadColIdx) sIdx = 23;
      else if (c === sikColIdx) sIdx = 24;
      else if (c === raporColIdx || c === rankColIdx) sIdx = 25;
      cellStyleMap[`${colIndexToLetter(c)}${er}`] = sIdx;
    }
  }

  for (let c = 0; c < totalCols; c += 1) {
    let sIdx = 27;
    if (c <= 3) sIdx = 26;
    else if (c === avgSlmColIdx) sIdx = 28;
    else if (c === stsColIdx) sIdx = 29;
    else if (c === sasColIdx) sIdx = 30;
    else if (c === hadColIdx) sIdx = 31;
    else if (c === sikColIdx) sIdx = 32;
    cellStyleMap[`${colIndexToLetter(c)}${avgRowNum}`] = sIdx;
  }

  const sheetName = "Laporan Hasil Belajar";
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, sheetName);

  const rawOut = window.XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const finalBytes = await enhanceReportXlsxBuffer(rawOut, {
    sheetName,
    cellStyleMap,
    hadRange: rows.length > 0 ? `${hadCol}${dataStartRow}:${hadCol}${lastDataRow}` : null,
    sikRange: rows.length > 0 ? `${sikCol}${dataStartRow}:${sikCol}${lastDataRow}` : null,
    printAreaRange: `'${sheetName}'!$A$1:$${lastCol}$${aoa.length}`
  });

  const safeKelas = String(kelas || "Kelas").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeMapel = String(mapel || "Mapel").replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `Laporan_Hasil_Belajar_${safeKelas}_${safeMapel}.xlsx`;

  if (!options.skipDownload) {
    const blob = new Blob([finalBytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    downloadBlob(blob, filename);
  }

  return options.returnBuffer ? finalBytes : true;
}

export function exportStudentReportPdf(input) {
  const jsPdfNs = window.jspdf;
  if (!jsPdfNs || !jsPdfNs.jsPDF) {
    showToast("Library jsPDF belum termuat.", "error");
    return false;
  }
  const report = resolveStudentReportPayload(input);
  const { config, bounds, totalWeight, slmColumns, rows, columnAverages } = report;
  const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
  const semester = config.semester || "1 (Ganjil)";
  const kelas = config.kelas || "";
  const mapel = config.mata_pelajaran || "";

  const doc = new jsPdfNs.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext(
    "student_report",
    { tahunPelajaran, semester, kelas, mataPelajaran: mapel },
    kelas
  );
  const faseLabel = sig.faseLabel || (/[456]/.test(kelas) ? "Fase C" : /[23]/.test(kelas) ? "Fase B" : "Fase A");
  const pageW = doc.internal.pageSize.getWidth();
  const slmCount = Math.max(1, slmColumns.length);
  const semTitle = normalizeSemesterTitle(semester);

  doc.setFont("times", "bold");
  doc.setFontSize(12);
  doc.text("LAPORAN HASIL BELAJAR MURID", pageW / 2, 12, { align: "center" });
  doc.setFontSize(10);
  doc.text(`TAHUN PELAJARAN ${tahunPelajaran} — SEMESTER ${semTitle}`, pageW / 2, 17, { align: "center" });

  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text(`NAMA SEKOLAH : ${(school.schoolName || "SD NEGERI 40 BANDA ACEH").toUpperCase()}`, 14, 24);
  doc.text(`MATA PELAJARAN : ${(mapel || "-").toUpperCase()}`, pageW / 2, 24, { align: "center" });
  doc.text(`FASE / KELAS : ${faseLabel} / ${kelas || "-"}`, pageW - 14, 24, { align: "right" });

  const weightRow = [
    { content: "Bobot (%)", colSpan: 4 + slmCount, styles: { halign: "right", fontStyle: "bold", fillColor: [241, 245, 249] } },
    { content: `${config.bobot_slm}%`, styles: { halign: "center", fontStyle: "bold", fillColor: [252, 213, 181] } },
    { content: `${config.bobot_sts}%`, styles: { halign: "center", fontStyle: "bold", fillColor: [235, 241, 222] } },
    { content: `${config.bobot_sas}%`, styles: { halign: "center", fontStyle: "bold", fillColor: [198, 217, 241] } },
    { content: `${config.bobot_kehadiran}%`, styles: { halign: "center", fontStyle: "bold", fillColor: [242, 220, 219] } },
    { content: `${config.bobot_sikap}%`, styles: { halign: "center", fontStyle: "bold", fillColor: [230, 224, 236] } },
    { content: `${totalWeight}%`, styles: { halign: "center", fontStyle: "bold", fillColor: [241, 245, 249] } },
    { content: `KKTP: ${bounds.kktp}`, colSpan: 2, styles: { halign: "center", fontStyle: "bold", fillColor: [254, 243, 199] } }
  ];

  const headRow1 = [
    { content: "NO", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "NAMA", rowSpan: 2, styles: { halign: "left", valign: "middle" } },
    { content: "NISN", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "NIS", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "SUMATIF LINGKUP MATERI", colSpan: slmCount, styles: { halign: "center", valign: "middle" } },
    { content: "RATA-RATA SLM", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [252, 213, 181] } },
    { content: "STS", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [235, 241, 222] } },
    { content: "SAS", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [198, 217, 241] } },
    { content: "KEHADIRAN", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [242, 220, 219] } },
    { content: "SIKAP", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [230, 224, 236] } },
    { content: "NILAI RAPOR", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "TAHAPAN CAPAIAN PEMBELAJARAN", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "RANK", rowSpan: 2, styles: { halign: "center", valign: "middle" } }
  ];
  const headRow2 = (slmColumns.length > 0 ? slmColumns : [{ shortLabel: "SUMATIF 1" }]).map((col) => ({
    content: col.shortLabel,
    styles: { halign: "center", valign: "middle" }
  }));

  const body = rows.map((r) => [
    String(r.no),
    r.namaLengkap,
    r.nisn || "-",
    r.nis || "-",
    ...(slmColumns.length > 0 ? slmColumns.map((col) => (r.slmScores[col.id] !== null && r.slmScores[col.id] !== undefined ? String(r.slmScores[col.id]) : "-")) : ["-"]),
    { content: r.avgSlm !== null ? String(r.avgSlm) : "-", styles: { fillColor: [252, 213, 181], fontStyle: "bold" } },
    { content: r.sts !== null ? String(r.sts) : "-", styles: { fillColor: [235, 241, 222] } },
    { content: r.sas !== null ? String(r.sas) : "-", styles: { fillColor: [198, 217, 241] } },
    { content: r.kehadiran !== null ? String(r.kehadiran) : "-", styles: { fillColor: [242, 220, 219] } },
    { content: r.sikap !== null ? String(r.sikap) : "-", styles: { fillColor: [230, 224, 236] } },
    { content: r.nilaiRapor !== null ? String(r.nilaiRapor) : "-", styles: { fontStyle: "bold" } },
    r.capaian?.label || "-",
    { content: r.rank !== null ? String(r.rank) : "-", styles: { fontStyle: "bold" } }
  ]);

  const fmtAvg = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v).toFixed(2) : "-");
  body.push([
    { content: "RATA-RATA", colSpan: 4, styles: { halign: "center", fontStyle: "bold", fillColor: [226, 232, 240] } },
    ...(slmColumns.length > 0
      ? slmColumns.map((col) => ({ content: fmtAvg(columnAverages.slm[col.id]), styles: { fontStyle: "bold", fillColor: [226, 232, 240] } }))
      : [{ content: "-", styles: { fillColor: [226, 232, 240] } }]),
    { content: fmtAvg(columnAverages.avgSlm), styles: { fontStyle: "bold", fillColor: [252, 213, 181] } },
    { content: fmtAvg(columnAverages.sts), styles: { fontStyle: "bold", fillColor: [235, 241, 222] } },
    { content: fmtAvg(columnAverages.sas), styles: { fontStyle: "bold", fillColor: [198, 217, 241] } },
    { content: fmtAvg(columnAverages.kehadiran), styles: { fontStyle: "bold", fillColor: [242, 220, 219] } },
    { content: fmtAvg(columnAverages.sikap), styles: { fontStyle: "bold", fillColor: [230, 224, 236] } },
    { content: fmtAvg(columnAverages.nilaiRapor), styles: { fontStyle: "bold", fillColor: [226, 232, 240] } },
    { content: "", colSpan: 2, styles: { fillColor: [226, 232, 240] } }
  ]);

  if (typeof doc.autoTable === "function") {
    doc.autoTable({
      startY: 28,
      margin: { left: 10, right: 10 },
      head: [weightRow, headRow1, headRow2],
      body,
      theme: "grid",
      styles: { font: "times", fontSize: slmCount > 4 ? 6.8 : 7.2, cellPadding: 1.3, lineColor: [15, 23, 42], lineWidth: 0.2, textColor: [15, 23, 42], halign: "center" },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: "bold" },
      columnStyles: {
        0: { halign: "center", cellWidth: 7 },
        1: { halign: "left", cellWidth: 33 },
        2: { halign: "center", cellWidth: 19 },
        3: { halign: "center", cellWidth: 12 }
      }
    });
  }

  let curY = (doc.lastAutoTable?.finalY || 140) + 6;
  doc.setFont("times", "bold");
  doc.setFontSize(8.5);
  doc.text(
    `KETERANGAN : KKTP = ${bounds.kktp}  |  Butuh Intervensi: < ${bounds.kktp}  |  Berkembang: ${bounds.berkMin}–${bounds.berkMax}  |  Layak: ${bounds.layakMin}–${bounds.layakMax}  |  Mahir: >= ${bounds.mahirMin}`,
    14,
    curY
  );

  curY += 8;
  const pageH = doc.internal.pageSize.getHeight();
  if (curY + 26 > pageH) {
    doc.addPage();
    curY = 18;
  }

  const rightX = pageW - 75;
  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text(sig.mengetahuiLabel, 20, curY);
  doc.text(sig.jabatanKepsek, 20, curY + 4);
  doc.setFont("times", "bold");
  doc.text(sig.namaKepsek || "______________________", 20, curY + 18);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${sig.nipKepsek || "-"}`, 20, curY + 22);

  doc.text(`${sig.tempatCetak}, ${sig.tanggalFormatted}`, rightX, curY);
  doc.text(sig.jabatanGuru, rightX, curY + 4);
  doc.setFont("times", "bold");
  doc.text(sig.namaGuru || "______________________", rightX, curY + 18);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${sig.nipGuru || "-"}`, rightX, curY + 22);

  doc.save(`Laporan_Hasil_Belajar_${kelas}_${mapel.replace(/[^a-zA-Z0-9]/g, "_")}.pdf`);
  return true;
}

export async function exportStudentReportDocx(input) {
  const docxNs = window.docx;
  if (!docxNs || !docxNs.Document || !docxNs.Packer) {
    showToast("Library DOCX belum termuat.", "error");
    return false;
  }
  const {
    Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
    WidthType, AlignmentType, VerticalMergeType, PageOrientation
  } = docxNs;
  const report = resolveStudentReportPayload(input);
  const { config, bounds, totalWeight, slmColumns, rows, columnAverages } = report;
  const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
  const semester = config.semester || "1 (Ganjil)";
  const kelas = config.kelas || "";
  const mapel = config.mata_pelajaran || "";
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext(
    "student_report",
    { tahunPelajaran, semester, kelas, mataPelajaran: mapel },
    kelas
  );
  const faseLabel = sig.faseLabel || (/[456]/.test(kelas) ? "Fase C" : /[23]/.test(kelas) ? "Fase B" : "Fase A");
  const slmCount = Math.max(1, slmColumns.length);
  const semTitle = normalizeSemesterTitle(semester);

  const makeCell = (text, opts = {}) =>
    new TableCell({
      columnSpan: opts.colSpan,
      verticalMerge: opts.vMerge,
      shading: opts.fill ? { fill: opts.fill } : undefined,
      children: [
        new Paragraph({
          alignment: opts.left ? AlignmentType.LEFT : AlignmentType.CENTER,
          children: [new TextRun({ text: String(text ?? ""), bold: Boolean(opts.bold), size: 15, font: "Times New Roman" })]
        })
      ]
    });

  const hWeight = new TableRow({
    tableHeader: true,
    children: [
      makeCell("BOBOT (%)", { bold: true, colSpan: 4 + slmCount, fill: "F1F5F9" }),
      makeCell(`${config.bobot_slm}%`, { bold: true, fill: "FCD5B5" }),
      makeCell(`${config.bobot_sts}%`, { bold: true, fill: "EBF1DE" }),
      makeCell(`${config.bobot_sas}%`, { bold: true, fill: "C6D9F1" }),
      makeCell(`${config.bobot_kehadiran}%`, { bold: true, fill: "F2DCDB" }),
      makeCell(`${config.bobot_sikap}%`, { bold: true, fill: "E6E0EC" }),
      makeCell(`${totalWeight}%`, { bold: true, fill: "F1F5F9" }),
      makeCell(`KKTP: ${bounds.kktp}`, { bold: true, colSpan: 2, fill: "FEF3C7" })
    ]
  });

  const h1 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("NO", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NAMA", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NISN", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NIS", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("SUMATIF LINGKUP MATERI", { bold: true, colSpan: slmCount }),
      makeCell("RATA-RATA SLM", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "FCD5B5" }),
      makeCell("STS", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "EBF1DE" }),
      makeCell("SAS", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "C6D9F1" }),
      makeCell("KEHADIRAN", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "F2DCDB" }),
      makeCell("SIKAP", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "E6E0EC" }),
      makeCell("NILAI RAPOR", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("TAHAPAN CAPAIAN PEMBELAJARAN", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("RANK", { bold: true, vMerge: VerticalMergeType.RESTART })
    ]
  });

  const h2 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      ...(slmColumns.length > 0 ? slmColumns : [{ shortLabel: "SUMATIF 1" }]).map((col) => makeCell(col.shortLabel, { bold: true })),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE })
    ]
  });

  const dataRows = rows.map(
    (r) =>
      new TableRow({
        children: [
          makeCell(String(r.no)),
          makeCell(r.namaLengkap, { left: true }),
          makeCell(r.nisn || "-"),
          makeCell(r.nis || "-"),
          ...(slmColumns.length > 0
            ? slmColumns.map((col) => makeCell(r.slmScores[col.id] !== null && r.slmScores[col.id] !== undefined ? String(r.slmScores[col.id]) : "-"))
            : [makeCell("-")]),
          makeCell(r.avgSlm !== null ? String(r.avgSlm) : "-", { bold: true, fill: "FCD5B5" }),
          makeCell(r.sts !== null ? String(r.sts) : "-", { fill: "EBF1DE" }),
          makeCell(r.sas !== null ? String(r.sas) : "-", { fill: "C6D9F1" }),
          makeCell(r.kehadiran !== null ? String(r.kehadiran) : "-", { fill: "F2DCDB" }),
          makeCell(r.sikap !== null ? String(r.sikap) : "-", { fill: "E6E0EC" }),
          makeCell(r.nilaiRapor !== null ? String(r.nilaiRapor) : "-", { bold: true }),
          makeCell(r.capaian?.label || "-"),
          makeCell(r.rank !== null ? String(r.rank) : "-", { bold: true })
        ]
      })
  );

  const fmtAvg = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v).toFixed(2) : "-");
  const avgRow = new TableRow({
    children: [
      makeCell("RATA-RATA", { bold: true, colSpan: 4, fill: "E2E8F0" }),
      ...(slmColumns.length > 0
        ? slmColumns.map((col) => makeCell(fmtAvg(columnAverages.slm[col.id]), { bold: true, fill: "E2E8F0" }))
        : [makeCell("-", { fill: "E2E8F0" })]),
      makeCell(fmtAvg(columnAverages.avgSlm), { bold: true, fill: "FCD5B5" }),
      makeCell(fmtAvg(columnAverages.sts), { bold: true, fill: "EBF1DE" }),
      makeCell(fmtAvg(columnAverages.sas), { bold: true, fill: "C6D9F1" }),
      makeCell(fmtAvg(columnAverages.kehadiran), { bold: true, fill: "F2DCDB" }),
      makeCell(fmtAvg(columnAverages.sikap), { bold: true, fill: "E6E0EC" }),
      makeCell(fmtAvg(columnAverages.nilaiRapor), { bold: true, fill: "E2E8F0" }),
      makeCell("", { colSpan: 2, fill: "E2E8F0" })
    ]
  });

  const doc = new Document({
    sections: [
      {
        properties: { page: { size: { orientation: PageOrientation ? PageOrientation.LANDSCAPE : "landscape" } } },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "LAPORAN HASIL BELAJAR MURID", bold: true, size: 24, font: "Times New Roman" })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `TAHUN PELAJARAN ${tahunPelajaran} — SEMESTER ${semTitle}`, bold: true, size: 20, font: "Times New Roman" })] }),
          new Paragraph({ children: [new TextRun({ text: `NAMA SEKOLAH : ${(school.schoolName || "SD NEGERI 40 BANDA ACEH").toUpperCase()}   |   MATA PELAJARAN : ${mapel}   |   FASE / KELAS : ${faseLabel} / ${kelas}`, size: 18, font: "Times New Roman" })] }),
          new Paragraph({ text: "" }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [hWeight, h1, h2, ...dataRows, avgRow] }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `KETERANGAN : KKTP = ${bounds.kktp}  |  Butuh Intervensi: < ${bounds.kktp}  |  Berkembang: ${bounds.berkMin}–${bounds.berkMax}  |  Layak: ${bounds.layakMin}–${bounds.layakMax}  |  Mahir: >= ${bounds.mahirMin}`, bold: true, size: 16, font: "Times New Roman" })] }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `${sig.tempatCetak}, ${sig.tanggalFormatted} | ${sig.jabatanGuru}: ${sig.namaGuru} (NIP. ${sig.nipGuru || "-"})`, size: 17, font: "Times New Roman" })] }),
          new Paragraph({ children: [new TextRun({ text: `${sig.jabatanKepsek}: ${sig.namaKepsek} (NIP. ${sig.nipKepsek || "-"})`, size: 17, font: "Times New Roman" })] })
        ]
      }
    ]
  });

  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `Laporan_Hasil_Belajar_${kelas}_${mapel.replace(/[^a-zA-Z0-9]/g, "_")}.docx`);
  return true;
}

function buildLedgerStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="0"/>
    <numFmt numFmtId="165" formatCode="0.0"/>
    <numFmt numFmtId="49" formatCode="@"/>
  </numFmts>
  <fonts count="4">
    <font><sz val="10"/><color rgb="FF000000"/><name val="Times New Roman"/></font>
    <font><b/><sz val="13"/><color rgb="FF000000"/><name val="Times New Roman"/></font>
    <font><b/><sz val="11"/><color rgb="FF000000"/><name val="Times New Roman"/></font>
    <font><b/><sz val="10"/><color rgb="FF000000"/><name val="Times New Roman"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEEF4"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FF000000"/></left>
      <right style="thin"><color rgb="FF000000"/></right>
      <top style="thin"><color rgb="FF000000"/></top>
      <bottom style="thin"><color rgb="FF000000"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="11">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

async function enhanceLedgerXlsxBuffer(rawArrayBuffer, meta) {
  if (!window.JSZip || typeof DOMParser === "undefined") {
    return new Uint8Array(rawArrayBuffer);
  }
  try {
    const zip = await window.JSZip.loadAsync(rawArrayBuffer);
    zip.file("xl/styles.xml", buildLedgerStylesXml());

    const parser = new DOMParser();
    const serializer = new XMLSerializer();
    const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

    const sheetFile = zip.file("xl/worksheets/sheet1.xml");
    if (sheetFile) {
      const sheetXml = await sheetFile.async("string");
      const doc = parser.parseFromString(sheetXml, "application/xml");
      const wsEl = doc.documentElement;

      let sheetPr = wsEl.getElementsByTagName("sheetPr")[0];
      if (!sheetPr) {
        sheetPr = doc.createElementNS(NS, "sheetPr");
        wsEl.insertBefore(sheetPr, wsEl.firstChild);
      }
      if (!sheetPr.getElementsByTagName("pageSetUpPr")[0]) {
        const psp = doc.createElementNS(NS, "pageSetUpPr");
        psp.setAttribute("fitToPage", "1");
        sheetPr.appendChild(psp);
      }

      const cellStyleMap = meta.cellStyleMap || {};
      const cells = wsEl.getElementsByTagName("c");
      for (let i = 0; i < cells.length; i += 1) {
        const ref = cells[i].getAttribute("r");
        if (ref && ref in cellStyleMap) {
          cells[i].setAttribute("s", String(cellStyleMap[ref]));
        }
      }

      ["pageMargins", "pageSetup"].forEach((tag) => {
        const existing = wsEl.getElementsByTagName(tag);
        while (existing.length > 0) existing[0].parentNode.removeChild(existing[0]);
      });

      const pm = doc.createElementNS(NS, "pageMargins");
      pm.setAttribute("left", "0.35");
      pm.setAttribute("right", "0.35");
      pm.setAttribute("top", "0.45");
      pm.setAttribute("bottom", "0.45");
      pm.setAttribute("header", "0.25");
      pm.setAttribute("footer", "0.25");
      wsEl.appendChild(pm);

      const ps = doc.createElementNS(NS, "pageSetup");
      ps.setAttribute("orientation", "landscape");
      ps.setAttribute("paperSize", "9");
      ps.setAttribute("fitToWidth", "1");
      ps.setAttribute("fitToHeight", "0");
      wsEl.appendChild(ps);

      zip.file("xl/worksheets/sheet1.xml", serializer.serializeToString(doc));
    }

    const wbFile = zip.file("xl/workbook.xml");
    if (wbFile) {
      const wbXml = await wbFile.async("string");
      const wbDoc = parser.parseFromString(wbXml, "application/xml");
      const wbEl = wbDoc.documentElement;
      const oldDn = wbEl.getElementsByTagName("definedNames");
      while (oldDn.length > 0) oldDn[0].parentNode.removeChild(oldDn[0]);

      const dns = wbDoc.createElementNS(NS, "definedNames");
      const dn = wbDoc.createElementNS(NS, "definedName");
      dn.setAttribute("name", "_xlnm.Print_Titles");
      dn.setAttribute("localSheetId", "0");
      dn.textContent = `'${meta.sheetName || "REKAP NILAI RAPOR"}'!$7:$10`;
      dns.appendChild(dn);

      const calcPr = wbEl.getElementsByTagName("calcPr")[0];
      if (calcPr) wbEl.insertBefore(dns, calcPr);
      else wbEl.appendChild(dns);

      zip.file("xl/workbook.xml", serializer.serializeToString(wbDoc));
    }

    return await zip.generateAsync({ type: "uint8array" });
  } catch (_) {
    return new Uint8Array(rawArrayBuffer);
  }
}

export async function exportReportLedgerExcel(input, options = {}) {
  if (!window.XLSX) {
    showToast("Library XLSX belum siap.", "error");
    return false;
  }

  const ledger =
    input && Array.isArray(input.rows) && Array.isArray(input.subjectCols) && input.config
      ? input
      : computeReportLedgerData(input || {});
  const { config, subjectCols, rows } = ledger;

  const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
  const semTitle = normalizeSemesterTitle(config.semester || "1 (Ganjil)");
  const kelas = config.kelas || "";
  const subCount = Math.max(1, subjectCols.length);

  const subFirstColIdx = 4;
  const subLastColIdx = subFirstColIdx + subCount - 1;
  const jumColIdx = subLastColIdx + 1;
  const rataColIdx = jumColIdx + 1;
  const sakitColIdx = rataColIdx + 1;
  const izinColIdx = sakitColIdx + 1;
  const alpaColIdx = izinColIdx + 1;
  const rankColIdx = alpaColIdx + 1;
  const totalCols = rankColIdx + 1;

  const subFirstCol = colIndexToLetter(subFirstColIdx);
  const subLastCol = colIndexToLetter(subLastColIdx);
  const jumCol = colIndexToLetter(jumColIdx);
  const rataCol = colIndexToLetter(rataColIdx);
  const sakitCol = colIndexToLetter(sakitColIdx);
  const izinCol = colIndexToLetter(izinColIdx);
  const alpaCol = colIndexToLetter(alpaColIdx);
  const rankCol = colIndexToLetter(rankColIdx);
  const rankRefCol = config.rank_basis === "jumlah" ? jumCol : rataCol;

  const emptyRow = () => Array(totalCols).fill("");

  // Baris 1..6 (identik REKAP Nilai Rapor_2.xlsx)
  const r1 = emptyRow();
  r1[0] = "LEGER NILAI RAPOR MURID";
  const r2 = emptyRow();
  r2[0] = `SEMESTER ${semTitle}`;
  const r3 = emptyRow();
  r3[0] = `TAHUN PELAJARAN ${tahunPelajaran}`;
  const r4 = emptyRow();
  const r5 = emptyRow();
  r5[0] = "SEKOLAH";
  r5[2] = `: ${config.school_label || "SD NEGERI 40 BANDA ACEH"}`;
  const r6 = emptyRow();
  r6[0] = "Kelas";
  r6[2] = `: ${config.kelas_label || kelas}`;

  // Baris 7..10 (Header bertingkat)
  const r7 = emptyRow();
  r7[0] = "NO";
  r7[1] = "NAMA SISWA";
  r7[2] = "NISN";
  r7[3] = "NIS";
  r7[subFirstColIdx] = "MATA PELAJARAN";
  r7[sakitColIdx] = "Ketidakhadiran";
  r7[rankColIdx] = "RANK";

  const r8 = emptyRow();
  if (subjectCols.length > 0) {
    subjectCols.forEach((col, i) => {
      r8[subFirstColIdx + i] = col.code;
    });
  } else {
    r8[subFirstColIdx] = "-";
  }
  r8[jumColIdx] = "JUMLAH";
  r8[rataColIdx] = "RATA-RATA";

  const r9 = emptyRow();
  const r10 = emptyRow();
  r10[sakitColIdx] = "Sakit";
  r10[izinColIdx] = "Izin";
  r10[alpaColIdx] = "Alpa";

  const aoa = [r1, r2, r3, r4, r5, r6, r7, r8, r9, r10];

  const dataStartRow = 11;
  const lastDataRow = rows.length > 0 ? dataStartRow + rows.length - 1 : dataStartRow;

  rows.forEach((r, idx) => {
    const er = dataStartRow + idx;
    const rowArr = emptyRow();
    rowArr[0] = r.no;
    rowArr[1] = r.namaLengkap;
    rowArr[2] = { t: "s", v: String(r.nisn || ""), z: "@" };
    rowArr[3] = { t: "s", v: String(r.nis || ""), z: "@" };

    if (subjectCols.length > 0) {
      subjectCols.forEach((col, cIdx) => {
        const val = r.scores[col.code];
        rowArr[subFirstColIdx + cIdx] = val !== null && val !== undefined ? Number(val) : "";
      });
    } else {
      rowArr[subFirstColIdx] = "";
    }

    rowArr[jumColIdx] = {
      t: "n",
      f: `IF(COUNT(${subFirstCol}${er}:${subLastCol}${er})=0,"",SUM(${subFirstCol}${er}:${subLastCol}${er}))`
    };
    rowArr[rataColIdx] = {
      t: "n",
      f: `IF(COUNT(${subFirstCol}${er}:${subLastCol}${er})=0,"",AVERAGE(${subFirstCol}${er}:${subLastCol}${er}))`,
      z: "0.0"
    };
    rowArr[sakitColIdx] = Number.isFinite(Number(r.sakit)) ? Number(r.sakit) : 0;
    rowArr[izinColIdx] = Number.isFinite(Number(r.izin)) ? Number(r.izin) : 0;
    rowArr[alpaColIdx] = Number.isFinite(Number(r.alpa)) ? Number(r.alpa) : 0;
    rowArr[rankColIdx] = {
      t: "n",
      f: `IF(${rankRefCol}${er}="","",RANK(${rankRefCol}${er},$${rankRefCol}$${dataStartRow}:$${rankRefCol}$${lastDataRow},0))`
    };
    aoa.push(rowArr);
  });

  if (rows.length === 0) {
    const emptyMsg = emptyRow();
    emptyMsg[1] = "Belum ada murid aktif pada kelas ini.";
    aoa.push(emptyMsg);
  }

  // Baris Footer RATA-RATA (JUMLAH = AVERAGE, bukan SUM; Ketidakhadiran = SUM)
  const footerRowNum = lastDataRow + 1;
  const fRow = emptyRow();
  fRow[1] = "RATA-RATA";
  if (rows.length > 0) {
    for (let c = subFirstColIdx; c <= rataColIdx; c += 1) {
      const colL = colIndexToLetter(c);
      fRow[c] = {
        t: "n",
        f: `IFERROR(AVERAGE(${colL}${dataStartRow}:${colL}${lastDataRow}),"")`,
        z: "0.0"
      };
    }
    [sakitColIdx, izinColIdx, alpaColIdx].forEach((c) => {
      const colL = colIndexToLetter(c);
      fRow[c] = {
        t: "n",
        f: `SUM(${colL}${dataStartRow}:${colL}${lastDataRow})`,
        z: "0"
      };
    });
  }
  aoa.push(fRow);

  // Blok tanda tangan
  const tglLabel = config.tanggal_cetak_iso
    ? formatIndonesianFullDate(config.tanggal_cetak_iso)
    : formatIndonesianFullDate(new Date());

  aoa.push(emptyRow());
  const sigTop = emptyRow();
  sigTop[1] = "Mengetahui,";
  sigTop[Math.max(subLastColIdx, jumColIdx - 1)] = `${config.tempat_cetak || "Banda Aceh"}, ${tglLabel}`;
  aoa.push(sigTop);

  const sigRole = emptyRow();
  sigRole[1] = "Kepala Sekolah";
  sigRole[Math.max(subLastColIdx, jumColIdx - 1)] = config.jabatan_wali || `Wali ${config.kelas_label || kelas}`;
  aoa.push(sigRole);

  aoa.push(emptyRow());
  aoa.push(emptyRow());
  aoa.push(emptyRow());

  const sigName = emptyRow();
  sigName[1] = config.nama_kepsek || "______________________";
  sigName[Math.max(subLastColIdx, jumColIdx - 1)] = config.nama_wali || "______________________";
  aoa.push(sigName);

  const sigNip = emptyRow();
  sigNip[1] = `NIP. ${config.nip_kepsek || "-"}`;
  sigNip[Math.max(subLastColIdx, jumColIdx - 1)] = `NIP. ${config.nip_wali || "-"}`;
  aoa.push(sigNip);

  const ws = safeAoaToSheet(aoa);
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: totalCols - 1 } },
    { s: { r: 6, c: 0 }, e: { r: 9, c: 0 } },
    { s: { r: 6, c: 1 }, e: { r: 9, c: 1 } },
    { s: { r: 6, c: 2 }, e: { r: 9, c: 2 } },
    { s: { r: 6, c: 3 }, e: { r: 9, c: 3 } },
    { s: { r: 6, c: subFirstColIdx }, e: { r: 6, c: rataColIdx } },
    { s: { r: 6, c: sakitColIdx }, e: { r: 8, c: alpaColIdx } },
    { s: { r: 6, c: rankColIdx }, e: { r: 9, c: rankColIdx } },
    ...Array.from({ length: subCount + 2 }, (_, offset) => ({
      s: { r: 7, c: subFirstColIdx + offset },
      e: { r: 9, c: subFirstColIdx + offset }
    }))
  ];

  ws["!cols"] = Array.from({ length: totalCols }, (_, idx) => {
    if (idx === 0) return { wch: 4.5 };
    if (idx === 1) return { wch: 28 };
    if (idx === 2) return { wch: 13 };
    if (idx === 3) return { wch: 8 };
    if (idx >= subFirstColIdx && idx <= subLastColIdx) return { wch: 7.5 };
    if (idx === jumColIdx) return { wch: 9.5 };
    if (idx === rataColIdx) return { wch: 10.5 };
    if (idx >= sakitColIdx && idx <= alpaColIdx) return { wch: 6.5 };
    if (idx === rankColIdx) return { wch: 7.5 };
    return { wch: 8 };
  });

  const cellStyleMap = {
    A1: 1,
    A2: 2,
    A3: 2,
    A5: 3,
    C5: 3,
    A6: 3,
    C6: 3
  };
  for (let r = 7; r <= 10; r += 1) {
    for (let c = 0; c < totalCols; c += 1) {
      cellStyleMap[`${colIndexToLetter(c)}${r}`] = 4;
    }
  }
  for (let er = dataStartRow; er <= lastDataRow; er += 1) {
    for (let c = 0; c < totalCols; c += 1) {
      let sIdx = 5;
      if (c === 1) sIdx = 6;
      else if (c === 2 || c === 3) sIdx = 7;
      else if (c === rataColIdx) sIdx = 8;
      cellStyleMap[`${colIndexToLetter(c)}${er}`] = sIdx;
    }
  }
  for (let c = 0; c < totalCols; c += 1) {
    let sIdx = 4;
    if (c >= subFirstColIdx && c <= rataColIdx) sIdx = 9;
    else if (c >= sakitColIdx && c <= alpaColIdx) sIdx = 10;
    cellStyleMap[`${colIndexToLetter(c)}${footerRowNum}`] = sIdx;
  }

  const sheetName = "REKAP NILAI RAPOR";
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, sheetName);

  const rawOut = window.XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const finalBytes = await enhanceLedgerXlsxBuffer(rawOut, {
    sheetName,
    cellStyleMap
  });

  const safeKelas = String(kelas || "Kelas").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeSem = semTitle;
  const filename = `REKAP_Nilai_Rapor_${safeKelas}_${safeSem}.xlsx`;

  if (!options.skipDownload) {
    const blob = new Blob([finalBytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    downloadBlob(blob, filename);
  }

  return options.returnBuffer ? finalBytes : true;
}

export function exportReportLedgerPdf(input) {
  const jsPdfNs = window.jspdf;
  if (!jsPdfNs || !jsPdfNs.jsPDF) {
    showToast("Library jsPDF belum termuat.", "error");
    return false;
  }
  const ledger =
    input && Array.isArray(input.rows) && Array.isArray(input.subjectCols) && input.config
      ? input
      : computeReportLedgerData(input || {});
  const { config, subjectCols, rows, footer } = ledger;
  const semTitle = normalizeSemesterTitle(config.semester || "1 (Ganjil)");
  const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
  const kelas = config.kelas || "";

  const doc = new jsPdfNs.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();

  doc.setFont("times", "bold");
  doc.setFontSize(12);
  doc.text("LEGER NILAI RAPOR MURID", pageW / 2, 12, { align: "center" });
  doc.setFontSize(10);
  doc.text(`SEMESTER ${semTitle}`, pageW / 2, 17, { align: "center" });
  doc.text(`TAHUN PELAJARAN ${tahunPelajaran}`, pageW / 2, 22, { align: "center" });

  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text(`SEKOLAH : ${config.school_label || "SD NEGERI 40 BANDA ACEH"}`, 14, 29);
  doc.text(`Kelas : ${config.kelas_label || kelas}`, 14, 34);

  const subCount = Math.max(1, subjectCols.length);
  const h1 = [
    { content: "NO", rowSpan: 3, styles: { halign: "center", valign: "middle" } },
    { content: "NAMA SISWA", rowSpan: 3, styles: { halign: "left", valign: "middle" } },
    { content: "NISN", rowSpan: 3, styles: { halign: "center", valign: "middle" } },
    { content: "NIS", rowSpan: 3, styles: { halign: "center", valign: "middle" } },
    { content: "MATA PELAJARAN", colSpan: subCount + 2, styles: { halign: "center", valign: "middle" } },
    { content: "Ketidakhadiran", colSpan: 3, rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "RANK", rowSpan: 3, styles: { halign: "center", valign: "middle" } }
  ];
  const h2 = [
    ...(subjectCols.length > 0 ? subjectCols : [{ code: "-" }]).map((c) => ({
      content: c.code,
      rowSpan: 2,
      styles: { halign: "center", valign: "middle" }
    })),
    { content: "JUMLAH", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "RATA-RATA", rowSpan: 2, styles: { halign: "center", valign: "middle" } }
  ];
  const h3 = [
    { content: "Sakit", styles: { halign: "center", valign: "middle" } },
    { content: "Izin", styles: { halign: "center", valign: "middle" } },
    { content: "Alpa", styles: { halign: "center", valign: "middle" } }
  ];

  const fmtAvg1 = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v).toFixed(1) : "-");
  const body = rows.map((r) => [
    String(r.no),
    r.namaLengkap,
    r.nisn || "-",
    r.nis || "-",
    ...(subjectCols.length > 0
      ? subjectCols.map((c) => (r.scores[c.code] !== null ? String(r.scores[c.code]) : "-"))
      : ["-"]),
    { content: r.jumlah !== null ? String(r.jumlah) : "-", styles: { fontStyle: "bold" } },
    { content: r.rataRata !== null ? fmtAvg1(r.rataRata) : "-", styles: { fontStyle: "bold" } },
    String(r.sakit ?? 0),
    String(r.izin ?? 0),
    String(r.alpa ?? 0),
    { content: r.rank !== null ? String(r.rank) : "-", styles: { fontStyle: "bold" } }
  ]);

  body.push([
    { content: "RATA-RATA", colSpan: 4, styles: { halign: "center", fontStyle: "bold", fillColor: [219, 238, 244] } },
    ...(subjectCols.length > 0
      ? subjectCols.map((c) => ({ content: fmtAvg1(footer.subjects[c.code]), styles: { fontStyle: "bold", fillColor: [219, 238, 244] } }))
      : [{ content: "-", styles: { fillColor: [219, 238, 244] } }]),
    { content: fmtAvg1(footer.jumlahAvg), styles: { fontStyle: "bold", fillColor: [219, 238, 244] } },
    { content: fmtAvg1(footer.rataRataAvg), styles: { fontStyle: "bold", fillColor: [219, 238, 244] } },
    { content: String(footer.sakitSum), styles: { fontStyle: "bold", fillColor: [219, 238, 244] } },
    { content: String(footer.izinSum), styles: { fontStyle: "bold", fillColor: [219, 238, 244] } },
    { content: String(footer.alpaSum), styles: { fontStyle: "bold", fillColor: [219, 238, 244] } },
    { content: "", styles: { fillColor: [219, 238, 244] } }
  ]);

  if (typeof doc.autoTable === "function") {
    doc.autoTable({
      startY: 38,
      head: [h1, h2, h3],
      body,
      theme: "grid",
      styles: { font: "times", fontSize: 7.5, cellPadding: 1.4, lineColor: [0, 0, 0], lineWidth: 0.2, textColor: [0, 0, 0], halign: "center" },
      headStyles: { fillColor: [219, 238, 244], textColor: [0, 0, 0], fontStyle: "bold" },
      columnStyles: {
        0: { cellWidth: 8 },
        1: { halign: "left", cellWidth: 42 }
      }
    });
  }

  let curY = (doc.lastAutoTable?.finalY || 140) + 10;
  const pageH = doc.internal.pageSize.getHeight();
  if (curY + 26 > pageH) {
    doc.addPage();
    curY = 18;
  }

  const tglLabel = config.tanggal_cetak_iso
    ? formatIndonesianFullDate(config.tanggal_cetak_iso)
    : formatIndonesianFullDate(new Date());
  const rightX = pageW - 75;
  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text("Mengetahui,", 20, curY);
  doc.text("Kepala Sekolah", 20, curY + 4);
  doc.setFont("times", "bold");
  doc.text(config.nama_kepsek || "______________________", 20, curY + 18);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${config.nip_kepsek || "-"}`, 20, curY + 22);

  doc.text(`${config.tempat_cetak || "Banda Aceh"}, ${tglLabel}`, rightX, curY);
  doc.text(config.jabatan_wali || `Wali ${config.kelas_label || kelas}`, rightX, curY + 4);
  doc.setFont("times", "bold");
  doc.text(config.nama_wali || "______________________", rightX, curY + 18);
  doc.setFont("times", "normal");
  doc.text(`NIP. ${config.nip_wali || "-"}`, rightX, curY + 22);

  doc.save(`REKAP_Nilai_Rapor_${String(kelas || "Kelas").replace(/[^a-zA-Z0-9]/g, "_")}_${semTitle}.pdf`);
  return true;
}

export async function exportReportLedgerDocx(input) {
  const docxNs = window.docx;
  if (!docxNs || !docxNs.Document || !docxNs.Packer) {
    showToast("Library DOCX belum termuat.", "error");
    return false;
  }
  const {
    Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
    WidthType, AlignmentType, VerticalMergeType, PageOrientation
  } = docxNs;

  const ledger =
    input && Array.isArray(input.rows) && Array.isArray(input.subjectCols) && input.config
      ? input
      : computeReportLedgerData(input || {});
  const { config, subjectCols, rows, footer } = ledger;
  const semTitle = normalizeSemesterTitle(config.semester || "1 (Ganjil)");
  const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
  const kelas = config.kelas || "";
  const subCount = Math.max(1, subjectCols.length);

  const makeCell = (text, opts = {}) =>
    new TableCell({
      columnSpan: opts.colSpan,
      verticalMerge: opts.vMerge,
      shading: opts.fill ? { fill: opts.fill } : undefined,
      children: [
        new Paragraph({
          alignment: opts.left ? AlignmentType.LEFT : AlignmentType.CENTER,
          children: [new TextRun({ text: String(text ?? ""), bold: Boolean(opts.bold), size: 15, font: "Times New Roman" })]
        })
      ]
    });

  const h1 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("NO", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" }),
      makeCell("NAMA SISWA", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" }),
      makeCell("NISN", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" }),
      makeCell("NIS", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" }),
      makeCell("MATA PELAJARAN", { bold: true, colSpan: subCount + 2, fill: "DBEEF4" }),
      makeCell("Ketidakhadiran", { bold: true, colSpan: 3, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" }),
      makeCell("RANK", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" })
    ]
  });

  const h2 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      ...(subjectCols.length > 0 ? subjectCols : [{ code: "-" }]).map((c) => makeCell(c.code, { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" })),
      makeCell("JUMLAH", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" }),
      makeCell("RATA-RATA", { bold: true, vMerge: VerticalMergeType.RESTART, fill: "DBEEF4" }),
      makeCell("", { colSpan: 3, vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" })
    ]
  });

  const h3 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      ...(subjectCols.length > 0 ? subjectCols : [{ code: "-" }]).map(() => makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" })),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" }),
      makeCell("Sakit", { bold: true, fill: "DBEEF4" }),
      makeCell("Izin", { bold: true, fill: "DBEEF4" }),
      makeCell("Alpa", { bold: true, fill: "DBEEF4" }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE, fill: "DBEEF4" })
    ]
  });

  const fmtAvg1 = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v).toFixed(1) : "-");
  const dataRows = rows.map(
    (r) =>
      new TableRow({
        children: [
          makeCell(String(r.no)),
          makeCell(r.namaLengkap, { left: true }),
          makeCell(r.nisn || "-"),
          makeCell(r.nis || "-"),
          ...(subjectCols.length > 0
            ? subjectCols.map((c) => makeCell(r.scores[c.code] !== null ? String(r.scores[c.code]) : "-"))
            : [makeCell("-")]),
          makeCell(r.jumlah !== null ? String(r.jumlah) : "-", { bold: true }),
          makeCell(r.rataRata !== null ? fmtAvg1(r.rataRata) : "-", { bold: true }),
          makeCell(String(r.sakit ?? 0)),
          makeCell(String(r.izin ?? 0)),
          makeCell(String(r.alpa ?? 0)),
          makeCell(r.rank !== null ? String(r.rank) : "-", { bold: true })
        ]
      })
  );

  const fRow = new TableRow({
    children: [
      makeCell("RATA-RATA", { bold: true, colSpan: 4, fill: "DBEEF4" }),
      ...(subjectCols.length > 0
        ? subjectCols.map((c) => makeCell(fmtAvg1(footer.subjects[c.code]), { bold: true, fill: "DBEEF4" }))
        : [makeCell("-", { fill: "DBEEF4" })]),
      makeCell(fmtAvg1(footer.jumlahAvg), { bold: true, fill: "DBEEF4" }),
      makeCell(fmtAvg1(footer.rataRataAvg), { bold: true, fill: "DBEEF4" }),
      makeCell(String(footer.sakitSum), { bold: true, fill: "DBEEF4" }),
      makeCell(String(footer.izinSum), { bold: true, fill: "DBEEF4" }),
      makeCell(String(footer.alpaSum), { bold: true, fill: "DBEEF4" }),
      makeCell("", { fill: "DBEEF4" })
    ]
  });

  const tglLabel = config.tanggal_cetak_iso
    ? formatIndonesianFullDate(config.tanggal_cetak_iso)
    : formatIndonesianFullDate(new Date());

  const doc = new Document({
    sections: [
      {
        properties: { page: { size: { orientation: PageOrientation ? PageOrientation.LANDSCAPE : "landscape" } } },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "LEGER NILAI RAPOR MURID", bold: true, size: 24, font: "Times New Roman" })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `SEMESTER ${semTitle}`, bold: true, size: 20, font: "Times New Roman" })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `TAHUN PELAJARAN ${tahunPelajaran}`, bold: true, size: 20, font: "Times New Roman" })] }),
          new Paragraph({ children: [new TextRun({ text: `SEKOLAH : ${config.school_label || "SD NEGERI 40 BANDA ACEH"}   |   Kelas : ${config.kelas_label || kelas}`, size: 18, font: "Times New Roman" })] }),
          new Paragraph({ text: "" }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [h1, h2, h3, ...dataRows, fRow] }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `${config.tempat_cetak || "Banda Aceh"}, ${tglLabel} | ${config.jabatan_wali || `Wali ${config.kelas_label || kelas}`}: ${config.nama_wali || "-"} (NIP. ${config.nip_wali || "-"})`, size: 17, font: "Times New Roman" })] }),
          new Paragraph({ children: [new TextRun({ text: `Kepala Sekolah: ${config.nama_kepsek || "-"} (NIP. ${config.nip_kepsek || "-"})`, size: 17, font: "Times New Roman" })] })
        ]
      }
    ]
  });

  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `REKAP_Nilai_Rapor_${String(kelas || "Kelas").replace(/[^a-zA-Z0-9]/g, "_")}_${semTitle}.docx`);
  return true;
}
