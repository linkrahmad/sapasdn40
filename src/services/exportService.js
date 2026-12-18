import { state } from "../state/store.js";
import { formatScoreNumber, formatIndonesianFullDate, showToast, formatSemesterDisplayLabel } from "../utils/formatters.js";
import { getAllowedClasses, isStudentActive } from "../utils/permissions.js";
import { getResolvedPrintSignatureContext } from "./printIdentityService.js";

/**
 * Mencegah Excel/CSV Formula Injection dengan mengawali string berbahaya (=, +, -, @, \t, \r) dengan tanda kutip tunggal (').
 */
export function sanitizeSpreadsheetCell(val) {
  if (val === null || val === undefined) return "";
  if (typeof val === "number" || typeof val === "boolean") return val;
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
      const cellLen = String(r?.[colIdx] ?? "").length + 3;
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

  return exportStyledTableExcel({
    title: "DAFTAR DATA MURID & KODE TOKEN",
    subtitle: clsFilter ? `Kelas: ${clsFilter} | Total: ${students.length} Murid` : `Semua Kelas (${allowedClasses.length}) | Total: ${students.length} Murid`,
    headers: ["No", "Nama Lengkap Murid", "L/P", "Kelas", "Kode TOKEN", "Status"],
    rows: students.map((s, idx) => [
      idx + 1,
      s.nama_lengkap,
      s.jenis_kelamin || "L",
      s.kelas,
      s.token || s.access_code || "-",
      !isStudentActive(s) ? "Nonaktif" : s.is_blocked ? "Terblokir" : "Aktif"
    ]),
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

export function exportStudentReportExcel(report) {
  if (!window.XLSX) {
    showToast("Library XLSX belum siap.", "error");
    return false;
  }
  const { tahunPelajaran, semester, kelas, mapel, slmAsms, rows, columnAverages } = report;
  const school = state.settings.school || {};
  const slmCount = Math.max(1, slmAsms.length);
  const semTitle = semester === "ALL" ? "SEMUA SEMESTER" : semester.toLowerCase().includes("genap") ? "SEMESTER GENAP" : "SEMESTER GANJIL";

  const aoa = [
    ["LAPORAN HASIL BELAJAR MURID"],
    [semTitle],
    [`TAHUN PELAJARAN ${tahunPelajaran}`],
    [`NAMA SEKOLAH : ${school.schoolName || "SD NEGERI 40 BANDA ACEH"}`],
    [`MATA PELAJARAN : ${mapel}`],
    [`KELAS : ${kelas}`],
    [],
    [
      "NO",
      "NAMA MURID",
      "SUMATIF LINGKUP MATERI",
      ...Array(Math.max(0, slmCount - 1)).fill(""),
      "RATA-RATA SUMATIF LINGKUP MATERI",
      "SUMATIF TENGAH SEMESTER",
      "SUMATIF AKHIR SEMESTER",
      "NILAI RAPOR",
      "NILAI GURU",
      "NILAI AKHIR",
      "TAHAPAN CAPAIAN PEMBELAJARAN",
      "RANK"
    ],
    [
      "",
      "",
      ...(slmAsms.length > 0 ? slmAsms.map((_, i) => `SUMATIF ${i + 1}`) : ["SUMATIF 1"]),
      "", "", "", "", "", "", "", ""
    ]
  ];

  const dataStartRow = 10;
  const slmFirstCol = colIndexToLetter(2);
  const slmLastCol = colIndexToLetter(2 + slmCount - 1);
  const rataSlmCol = colIndexToLetter(2 + slmCount);
  const stsCol = colIndexToLetter(3 + slmCount);
  const sasCol = colIndexToLetter(4 + slmCount);
  const raporCol = colIndexToLetter(5 + slmCount);
  const guruCol = colIndexToLetter(6 + slmCount);

  rows.forEach((r, idx) => {
    const er = dataStartRow + idx;
    const slmVals = slmAsms.length > 0 ? r.slmScores.map((v) => (v !== null ? v : "")) : [""];
    aoa.push([
      r.no,
      r.namaLengkap,
      ...slmVals,
      { t: "n", f: `IF(COUNT(${slmFirstCol}${er}:${slmLastCol}${er})=0,"-",ROUND(AVERAGE(${slmFirstCol}${er}:${slmLastCol}${er}),2))` },
      r.nilaiSts !== null ? r.nilaiSts : "",
      r.nilaiSas !== null ? r.nilaiSas : "",
      { t: "n", f: `IF(COUNT(${rataSlmCol}${er},${stsCol}${er},${sasCol}${er})=0,"-",ROUND(AVERAGE(${rataSlmCol}${er},${stsCol}${er},${sasCol}${er}),2))` },
      r.nilaiGuru !== null ? r.nilaiGuru : "",
      { t: "n", f: `IF(${guruCol}${er}="",${raporCol}${er},IF(${raporCol}${er}="",${guruCol}${er},ROUND(AVERAGE(${raporCol}${er},${guruCol}${er}),2)))` },
      r.capaian,
      r.rank !== null ? r.rank : "-"
    ]);
  });

  const endRow = dataStartRow + Math.max(0, rows.length - 1);
  const avgRow = [
    "Rata-rata",
    "",
    ...(slmAsms.length > 0
      ? slmAsms.map((_, i) => {
          const col = colIndexToLetter(2 + i);
          return rows.length > 0 ? { t: "n", f: `IF(COUNT(${col}${dataStartRow}:${col}${endRow})=0,"-",ROUND(AVERAGE(${col}${dataStartRow}:${col}${endRow}),2))` } : "-";
        })
      : ["-"]),
    columnAverages.rataSlm !== null ? columnAverages.rataSlm : "-",
    columnAverages.nilaiSts !== null ? columnAverages.nilaiSts : "-",
    columnAverages.nilaiSas !== null ? columnAverages.nilaiSas : "-",
    columnAverages.nilaiRapor !== null ? columnAverages.nilaiRapor : "-",
    columnAverages.nilaiGuru !== null ? columnAverages.nilaiGuru : "-",
    columnAverages.nilaiAkhir !== null ? columnAverages.nilaiAkhir : "-",
    "",
    ""
  ];
  aoa.push(avgRow);

  const ws = safeAoaToSheet(aoa);
  const totalCols = 2 + slmCount + 8;
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: totalCols - 1 } },
    { s: { r: 7, c: 0 }, e: { r: 8, c: 0 } },
    { s: { r: 7, c: 1 }, e: { r: 8, c: 1 } },
    { s: { r: 7, c: 2 }, e: { r: 7, c: 2 + slmCount - 1 } },
    ...Array.from({ length: 8 }, (_, k) => ({
      s: { r: 7, c: 2 + slmCount + k },
      e: { r: 8, c: 2 + slmCount + k }
    })),
    { s: { r: 9 + rows.length, c: 0 }, e: { r: 9 + rows.length, c: 1 } }
  ];

  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Laporan Hasil Belajar");
  window.XLSX.writeFile(wb, `Laporan_Hasil_Belajar_${kelas}_${mapel.replace(/[^a-zA-Z0-9]/g, "_")}.xlsx`);
  return true;
}

export function exportStudentReportPdf(report) {
  const jsPdfNs = window.jspdf;
  if (!jsPdfNs || !jsPdfNs.jsPDF) {
    showToast("Library jsPDF belum termuat.", "error");
    return false;
  }
  const { tahunPelajaran, semester, kelas, mapel, slmAsms, rows, columnAverages } = report;
  const doc = new jsPdfNs.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext("student_report", { kelas }, kelas);
  const pageW = doc.internal.pageSize.getWidth();
  const slmCount = Math.max(1, slmAsms.length);
  const semTitle = semester === "ALL" ? "SEMUA SEMESTER" : semester.toLowerCase().includes("genap") ? "SEMESTER GENAP" : "SEMESTER GANJIL";

  doc.setFont("times", "bold");
  doc.setFontSize(12);
  doc.text("LAPORAN HASIL BELAJAR MURID", pageW / 2, 12, { align: "center" });
  doc.setFontSize(10);
  doc.text(semTitle, pageW / 2, 17, { align: "center" });
  doc.text(`TAHUN PELAJARAN ${tahunPelajaran}`, pageW / 2, 22, { align: "center" });

  doc.setFont("times", "normal");
  doc.setFontSize(9.5);
  doc.text(`NAMA SEKOLAH : ${school.schoolName || "SD NEGERI 40 BANDA ACEH"}`, 14, 29);
  doc.text(`MATA PELAJARAN : ${mapel}`, 14, 34);
  doc.text(`KELAS : ${kelas}`, 14, 39);

  const headRow1 = [
    { content: "NO", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "NAMA MURID", rowSpan: 2, styles: { halign: "left", valign: "middle" } },
    { content: "SUMATIF LINGKUP MATERI", colSpan: slmCount, styles: { halign: "center", valign: "middle", fillColor: [252, 213, 180] } },
    { content: "RATA-RATA SUMATIF LINGKUP MATERI", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [252, 213, 180] } },
    { content: "SUMATIF TENGAH SEMESTER", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "SUMATIF AKHIR SEMESTER", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [216, 228, 188] } },
    { content: "NILAI RAPOR", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "NILAI GURU", rowSpan: 2, styles: { halign: "center", valign: "middle", fillColor: [217, 237, 247] } },
    { content: "NILAI AKHIR", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "TAHAPAN CAPAIAN PEMBELAJARAN", rowSpan: 2, styles: { halign: "center", valign: "middle" } },
    { content: "RANK", rowSpan: 2, styles: { halign: "center", valign: "middle" } }
  ];
  const headRow2 = (slmAsms.length > 0 ? slmAsms : [{}]).map((_, i) => ({
    content: `SUMATIF ${i + 1}`,
    styles: { halign: "center", valign: "middle" }
  }));

  const body = rows.map((r) => [
    `${r.no}.`,
    r.namaLengkap,
    ...(slmAsms.length > 0 ? r.slmScores.map((v) => (v !== null ? formatScoreNumber(v) : "-")) : ["-"]),
    r.rataSlmDisplay,
    r.stsDisplay,
    r.sasDisplay,
    r.raporDisplay,
    r.guruDisplay,
    r.akhirDisplay,
    r.capaian,
    r.rank !== null ? r.rank : "-"
  ]);

  body.push([
    { content: "Rata-rata", colSpan: 2, styles: { halign: "center", fontStyle: "bold", fillColor: [241, 245, 249] } },
    ...(slmAsms.length > 0 ? columnAverages.slm.map((v) => (v !== null ? formatScoreNumber(v) : "-")) : ["-"]),
    columnAverages.rataSlm !== null ? formatScoreNumber(columnAverages.rataSlm) : "-",
    columnAverages.nilaiSts !== null ? formatScoreNumber(columnAverages.nilaiSts) : "-",
    columnAverages.nilaiSas !== null ? formatScoreNumber(columnAverages.nilaiSas) : "-",
    columnAverages.nilaiRapor !== null ? formatScoreNumber(columnAverages.nilaiRapor) : "-",
    columnAverages.nilaiGuru !== null ? formatScoreNumber(columnAverages.nilaiGuru) : "-",
    columnAverages.nilaiAkhir !== null ? formatScoreNumber(columnAverages.nilaiAkhir) : "-",
    "",
    ""
  ]);

  if (typeof doc.autoTable === "function") {
    doc.autoTable({
      startY: 43,
      head: [headRow1, headRow2],
      body,
      theme: "grid",
      styles: { font: "times", fontSize: 7.5, cellPadding: 1.6, lineColor: [15, 23, 42], lineWidth: 0.2, textColor: [15, 23, 42] },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: "bold" },
      columnStyles: {
        0: { halign: "center", cellWidth: 9 },
        1: { halign: "left", cellWidth: 40 }
      }
    });
  }

  let curY = (doc.lastAutoTable?.finalY || 140) + 10;
  const pageH = doc.internal.pageSize.getHeight();
  if (curY + 30 > pageH) {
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

export async function exportStudentReportDocx(report) {
  const docxNs = window.docx;
  if (!docxNs || !docxNs.Document || !docxNs.Packer) {
    showToast("Library DOCX belum termuat.", "error");
    return false;
  }
  const {
    Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
    WidthType, AlignmentType, VerticalMergeType, PageOrientation
  } = docxNs;
  const { tahunPelajaran, semester, kelas, mapel, slmAsms, rows, columnAverages } = report;
  const school = state.settings.school || {};
  const sig = getResolvedPrintSignatureContext("student_report", { kelas }, kelas);
  const slmCount = Math.max(1, slmAsms.length);
  const semTitle = semester === "ALL" ? "SEMUA SEMESTER" : semester.toLowerCase().includes("genap") ? "SEMESTER GENAP" : "SEMESTER GANJIL";

  const makeCell = (text, opts = {}) =>
    new TableCell({
      columnSpan: opts.colSpan,
      verticalMerge: opts.vMerge,
      children: [
        new Paragraph({
          alignment: opts.left ? AlignmentType.LEFT : AlignmentType.CENTER,
          children: [new TextRun({ text: String(text ?? ""), bold: Boolean(opts.bold), size: 16 })]
        })
      ]
    });

  const h1 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("NO", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NAMA MURID", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("SUMATIF LINGKUP MATERI", { bold: true, colSpan: slmCount }),
      makeCell("RATA-RATA SUMATIF LINGKUP MATERI", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("SUMATIF TENGAH SEMESTER", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("SUMATIF AKHIR SEMESTER", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NILAI RAPOR", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NILAI GURU", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("NILAI AKHIR", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("TAHAPAN CAPAIAN PEMBELAJARAN", { bold: true, vMerge: VerticalMergeType.RESTART }),
      makeCell("RANK", { bold: true, vMerge: VerticalMergeType.RESTART })
    ]
  });

  const h2 = new TableRow({
    tableHeader: true,
    children: [
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      makeCell("", { vMerge: VerticalMergeType.CONTINUE }),
      ...(slmAsms.length > 0 ? slmAsms : [{}]).map((_, i) => makeCell(`SUMATIF ${i + 1}`, { bold: true })),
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
          makeCell(`${r.no}.`),
          makeCell(r.namaLengkap, { left: true }),
          ...(slmAsms.length > 0 ? r.slmScores.map((v) => makeCell(v !== null ? formatScoreNumber(v) : "-")) : [makeCell("-")]),
          makeCell(r.rataSlmDisplay, { bold: true }),
          makeCell(r.stsDisplay),
          makeCell(r.sasDisplay),
          makeCell(r.raporDisplay, { bold: true }),
          makeCell(r.guruDisplay),
          makeCell(r.akhirDisplay, { bold: true }),
          makeCell(r.capaian),
          makeCell(r.rank !== null ? r.rank : "-", { bold: true })
        ]
      })
  );

  const avgRow = new TableRow({
    children: [
      makeCell("Rata-rata", { bold: true, colSpan: 2 }),
      ...(slmAsms.length > 0 ? columnAverages.slm.map((v) => makeCell(v !== null ? formatScoreNumber(v) : "-", { bold: true })) : [makeCell("-")]),
      makeCell(columnAverages.rataSlm !== null ? formatScoreNumber(columnAverages.rataSlm) : "-", { bold: true }),
      makeCell(columnAverages.nilaiSts !== null ? formatScoreNumber(columnAverages.nilaiSts) : "-", { bold: true }),
      makeCell(columnAverages.nilaiSas !== null ? formatScoreNumber(columnAverages.nilaiSas) : "-", { bold: true }),
      makeCell(columnAverages.nilaiRapor !== null ? formatScoreNumber(columnAverages.nilaiRapor) : "-", { bold: true }),
      makeCell(columnAverages.nilaiGuru !== null ? formatScoreNumber(columnAverages.nilaiGuru) : "-", { bold: true }),
      makeCell(columnAverages.nilaiAkhir !== null ? formatScoreNumber(columnAverages.nilaiAkhir) : "-", { bold: true }),
      makeCell(""),
      makeCell("")
    ]
  });

  const doc = new Document({
    sections: [
      {
        properties: { page: { size: { orientation: PageOrientation ? PageOrientation.LANDSCAPE : "landscape" } } },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "LAPORAN HASIL BELAJAR MURID", bold: true, size: 24 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: semTitle, bold: true, size: 20 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `TAHUN PELAJARAN ${tahunPelajaran}`, bold: true, size: 20 })] }),
          new Paragraph({ children: [new TextRun({ text: `NAMA SEKOLAH : ${school.schoolName || "SD NEGERI 40 BANDA ACEH"}   |   MATA PELAJARAN : ${mapel}   |   KELAS : ${kelas}`, size: 18 })] }),
          new Paragraph({ text: "" }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [h1, h2, ...dataRows, avgRow] }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `${sig.tempatCetak}, ${sig.tanggalFormatted} | ${sig.jabatanGuru}: ${sig.namaGuru} (NIP. ${sig.nipGuru || "-"})`, size: 17 })] }),
          new Paragraph({ children: [new TextRun({ text: `${sig.jabatanKepsek}: ${sig.namaKepsek} (NIP. ${sig.nipKepsek || "-"})`, size: 17 })] })
        ]
      }
    ]
  });

  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `Laporan_Hasil_Belajar_${kelas}_${mapel.replace(/[^a-zA-Z0-9]/g, "_")}.docx`);
  return true;
}
