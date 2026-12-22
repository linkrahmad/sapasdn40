import { state, triggerRender } from "../state/store.js";
import { escapeHtml, formatIndonesianFullDate, formatScoreNumber, showToast, formatSemesterDisplayLabel, sanitizeRichHtml, sanitizeUrl } from "../utils/formatters.js";
import { getResolvedPrintSignatureContext } from "../services/printIdentityService.js";
import {
  exportTableToPdf,
  exportTableToDocx,
  exportSasRekapPdf,
  exportSasRekapDocx,
  exportStudentReportPdf,
  exportStudentReportDocx,
  exportReportLedgerPdf,
  exportReportLedgerDocx,
  exportAttendanceExcel,
  exportQuestionsExcel,
  exportRekapExcel,
  exportTeacherAdminExcel,
  exportSasRekapExcel,
  exportStudentReportExcel,
  exportReportLedgerExcel,
  exportStudentListExcel,
  exportCardsExcel,
  exportStyledTableExcel
} from "../services/exportService.js";
import { computeSasRekapData } from "../utils/sasRekap.js";
import { computeStudentReportData, normalizeSemesterTitle } from "../utils/reportCard.js";
import { computeReportLedgerData } from "../utils/reportLedger.js";
import { extractStudentNis, extractStudentNisn, getEffectivePrintPeriod } from "../utils/reportKeys.js";
import { parseStructuredOptions, evaluateQuestionScore } from "../utils/scoring.js";
import { getAllowedClasses, isStudentActive } from "../utils/permissions.js";

function buildOfficialKopHtml() {
  const s = state.settings.school || {};
  return `
    <div style="text-align:center; border-bottom: 3px double #0f172a; padding-bottom: 8px; margin-bottom: 14px;">
      <div style="font-size:11pt; font-weight:bold; text-transform:uppercase;">${escapeHtml(s.govLine1 || "PEMERINTAH KOTA BANDA ACEH")}</div>
      <div style="font-size:11pt; font-weight:bold; text-transform:uppercase;">${escapeHtml(s.govLine2 || "DINAS PENDIDIKAN DAN KEBUDAYAAN")}</div>
      <div style="font-size:14pt; font-weight:bold; text-transform:uppercase; margin-top:2px;">${escapeHtml(s.schoolName || "SD NEGERI 40 BANDA ACEH")}</div>
      <div style="font-size:9pt; margin-top:2px;">${escapeHtml(s.schoolAddress || "")}</div>
    </div>
  `;
}

function buildOfficialSignatureHtml(fallbackKelas = "") {
  const sig = getResolvedPrintSignatureContext(state.previewModal.type, state.previewModal.params, fallbackKelas);
  return `
    <div class="doc-signature-block" style="display:flex; justify-content:space-between; margin-top:28px; font-size:10.5pt;">
      <div style="width:45%;">
        <div>${escapeHtml(sig.mengetahuiLabel)}</div>
        <div>${escapeHtml(sig.jabatanKepsek)}</div>
        <div style="height:56px;"></div>
        <div style="font-weight:bold; text-decoration:underline;">${escapeHtml(sig.namaKepsek || "______________________")}</div>
        <div>NIP. ${escapeHtml(sig.nipKepsek || "-")}</div>
      </div>
      <div style="width:45%;">
        <div>${escapeHtml(sig.tempatCetak)}, ${escapeHtml(sig.tanggalFormatted)}</div>
        <div>${escapeHtml(sig.jabatanGuru)}</div>
        <div style="height:56px;"></div>
        <div style="font-weight:bold; text-decoration:underline;">${escapeHtml(sig.namaGuru || "______________________")}</div>
        <div>NIP. ${escapeHtml(sig.nipGuru || "-")}</div>
      </div>
    </div>
  `;
}

function extractTabularDataForPreview() {
  const pm = state.previewModal;
  const params = pm.params || {};

  if (pm.type === "daily_attendance") {
    const kelas = params.kelas || "";
    const tanggal = params.tanggal || "";
    const students = state.data.students.filter((s) => s.kelas === kelas);
    return {
      title: "DAFTAR HADIR HARIAN MURID",
      subtitle: `Kelas: ${kelas} | Tanggal: ${formatIndonesianFullDate(tanggal)}`,
      headers: ["No", "Nama Murid", "L/P", "Status", "Keterangan"],
      rows: students.map((s, idx) => {
        const rec = state.data.attendance.find(
          (a) => String(a.student_id) === String(s.id) && String(a.tanggal || "").slice(0, 10) === tanggal
        );
        return [idx + 1, s.nama_lengkap, s.jenis_kelamin || "L", rec?.status || "-", rec?.keterangan || "-"];
      }),
      kelas
    };
  }

  if (pm.type === "rekap_attendance") {
    const kelas = params.kelas || "";
    const start = params.startDate || "";
    const end = params.endDate || "";
    const students = state.data.students.filter((s) => s.kelas === kelas);
    return {
      title: "REKAPITULASI KEHADIRAN MURID",
      subtitle: `Kelas: ${kelas} | Periode: ${formatIndonesianFullDate(start)} s.d. ${formatIndonesianFullDate(end)}`,
      headers: ["No", "Nama Murid", "Hadir (H)", "Sakit (S)", "Izin (I)", "Alpa (A)"],
      rows: students.map((s, idx) => {
        const recs = state.data.attendance.filter((a) => {
          if (String(a.student_id) !== String(s.id)) return false;
          const tgl = String(a.tanggal || "").slice(0, 10);
          if (start && tgl < start) return false;
          if (end && tgl > end) return false;
          return true;
        });
        const c = (code) => recs.filter((r) => String(r.status || "").toUpperCase() === code).length;
        return [idx + 1, s.nama_lengkap, c("H"), c("S"), c("I"), c("A")];
      }),
      kelas
    };
  }

  if (pm.type === "rekap") {
    const kelas = params.kelas || "";
    const asmId = params.assessmentId || "";
    const asm = state.data.assessments.find((a) => String(a.id) === String(asmId));
    const kktp = Number(asm?.kktp || 75);
    const students = state.data.students.filter((s) => s.kelas === kelas);
    return {
      title: "REKAPITULASI NILAI & KETUNTASAN KKTP",
      subtitle: `Asesmen: ${asm?.judul || "-"} | Mapel: ${asm?.mata_pelajaran || "-"} | Kelas: ${kelas} | Semester: ${formatSemesterDisplayLabel(asm?.semester || state.filters.rekapPackageSemester)} | KKTP: ${kktp}`,
      headers: ["No", "Nama Murid", "L/P", "Nilai", "Status Ketuntasan"],
      rows: students.map((s, idx) => {
        const ses = state.data.exam_sessions.find(
          (x) => String(x.assessment_id) === String(asmId) && String(x.student_id) === String(s.id)
        );
        const done = ses && ses.status === "selesai";
        const val = done ? Number(ses.skor || 0) : null;
        const st = !done ? "Belum Ujian" : val >= kktp ? "Tuntas" : "Perlu Bimbingan";
        return [idx + 1, s.nama_lengkap, s.jenis_kelamin || "L", done ? formatScoreNumber(val) : "-", st];
      }),
      kelas
    };
  }

  if (pm.type === "teacher_admin") {
    const rows = params.rows || [];
    const effPeriod = getEffectivePrintPeriod(state.settings.school);
    return {
      title: "LAPORAN ADMINISTRASI GURU",
      subtitle: `Tahun Pelajaran ${effPeriod.tahunPelajaran} • Semester ${effPeriod.semesterLabel} | Total Dokumen: ${rows.length}`,
      headers: ["No", "Judul Dokumen", "Jenis", "Guru", "Mapel", "Kelas", "Status"],
      rows: rows.map((r, idx) => [
        idx + 1,
        r.judul,
        r.jenis_dokumen,
        r.teacher_name,
        r.mata_pelajaran || "-",
        r.kelas || "-",
        r.status || "Draft"
      ]),
      kelas: ""
    };
  }

  if (pm.type === "student_list") {
    const allowedClasses = getAllowedClasses();
    const clsFilter = params.kelas && params.kelas !== "ALL" ? params.kelas : null;
    const students = state.data.students
      .filter((s) => allowedClasses.includes(s.kelas) && (!clsFilter || s.kelas === clsFilter))
      .sort((a, b) => {
        const cCmp = String(a.kelas || "").localeCompare(String(b.kelas || ""), "id");
        if (cCmp !== 0) return cCmp;
        return String(a.nama_lengkap || "").localeCompare(String(b.nama_lengkap || ""), "id");
      });
    const effPeriod = getEffectivePrintPeriod(state.settings.school);
    return {
      title: "DAFTAR DATA MURID & KODE TOKEN",
      subtitle: `${clsFilter ? `Kelas: ${clsFilter}` : `Semua Kelas (${allowedClasses.length})`} | Tahun Pelajaran ${effPeriod.tahunPelajaran} • Semester ${effPeriod.semesterLabel} | Total: ${students.length} Murid`,
      headers: ["No", "Nama Lengkap Murid", "NISN", "NIS", "L/P", "Kelas", "Kode TOKEN", "Status"],
      rows: students.map((s, idx) => {
        const statusLabel = !isStudentActive(s) ? "Nonaktif" : s.is_blocked ? "Terblokir" : "Aktif";
        return [
          idx + 1,
          s.nama_lengkap,
          extractStudentNisn(s) || "-",
          extractStudentNis(s) || "-",
          s.jenis_kelamin || "L",
          s.kelas,
          s.token || s.access_code || "-",
          statusLabel
        ];
      }),
      kelas: clsFilter || ""
    };
  }

  return null;
}

export function buildDocumentPreviewSheetHtml() {
  const pm = state.previewModal;
  const sizeCls = `${pm.paperSize || "a4"}-${pm.orientation || "portrait"}`;
  const params = pm.params || {};

  if (pm.type === "cards") {
    const allowedClasses = getAllowedClasses();
    const clsFilter = params.kelas && params.kelas !== "ALL" ? params.kelas : null;
    const students = state.data.students.filter(
      (s) => allowedClasses.includes(s.kelas) && (!clsFilter || s.kelas === clsFilter)
    );
    const effPeriod = getEffectivePrintPeriod(state.settings.school);
    return `
      <div class="doc-paper-sheet ${sizeCls}">
        ${buildOfficialKopHtml()}
        <div style="text-align:center; font-weight:bold; font-size:12pt; margin-bottom:4px;">KARTU PESERTA ASESMEN BERBASIS KOMPUTER</div>
        <div style="text-align:center; font-size:9.5pt; margin-bottom:14px;">${clsFilter ? `Kelas: ${escapeHtml(clsFilter)}` : `Semua Kelas (${allowedClasses.length})`} &bull; Tahun Pelajaran ${escapeHtml(effPeriod.tahunPelajaran)} &bull; Semester ${escapeHtml(effPeriod.semesterLabel)}</div>
        <div style="display:grid; grid-template-columns: repeat(2, 1fr); gap:12px;">
          ${students
            .map((s) => {
              const foto = sanitizeUrl(s.foto_url);
              const initial = String(s.nama_lengkap || "M").trim().charAt(0).toUpperCase();
              return `
            <div class="doc-question-item" style="border:1.5px solid #0f172a; padding:10px; border-radius:6px; font-size:9pt; break-inside:avoid; page-break-inside:avoid;">
              <div style="font-weight:bold; border-bottom:1px solid #cbd5e1; padding-bottom:4px; margin-bottom:6px; text-align:center; font-size:8.5pt;">
                KARTU PESERTA SAPA — ${escapeHtml(state.settings.school.schoolName)}
              </div>
              <table style="width:100%; border-collapse:collapse; font-size:9pt;">
                <tr>
                  <td style="width:66px; vertical-align:top; padding-right:8px;">
                    ${
                      foto
                        ? `<img src="${escapeHtml(foto)}" alt="${escapeHtml(s.nama_lengkap)}" style="width:58px; height:76px; object-fit:cover; border:1px solid #64748b; border-radius:4px; display:block;" />`
                        : `<div style="width:58px; height:76px; border:1px dashed #94a3b8; border-radius:4px; background:#f8fafc; display:flex; align-items:center; justify-content:center; font-weight:bold; font-size:16pt; color:#64748b; text-align:center; line-height:76px;">${escapeHtml(initial)}</div>`
                    }
                  </td>
                  <td style="vertical-align:top;">
                    <table style="width:100%; font-size:9pt; line-height:1.45;">
                      <tr><td style="width:52px;">Nama</td><td>: <strong>${escapeHtml(s.nama_lengkap)}</strong></td></tr>
                      <tr><td>Kelas</td><td>: ${escapeHtml(s.kelas)}</td></tr>
                      <tr><td>L/P</td><td>: ${escapeHtml(s.jenis_kelamin || "L")}</td></tr>
                      <tr><td>TOKEN</td><td>: <strong style="font-family:monospace; font-size:10.5pt; letter-spacing:1px;">${escapeHtml(s.token || s.access_code || "-")}</strong></td></tr>
                    </table>
                  </td>
                </tr>
              </table>
            </div>`;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  if (pm.type === "questions") {
    const asm = state.data.assessments.find((a) => String(a.id) === String(params.assessmentId));
    const questions = state.data.questions
      .filter((q) => String(q.assessment_id) === String(params.assessmentId))
      .sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0));
    const showKeys = pm.questionPrintMode === "with_key";

    return `
      <div class="doc-paper-sheet ${sizeCls}">
        ${buildOfficialKopHtml()}
        <div style="text-align:center; margin-bottom:12px;">
          <div style="font-weight:bold; font-size:12pt; text-transform:uppercase;">NASKAH SOAL ${escapeHtml(asm?.jenis_sumatif || "ASESMEN")}</div>
          <div style="font-weight:bold; font-size:10.5pt; margin-top:2px;">${escapeHtml(asm?.mata_pelajaran || "")} &mdash; ${escapeHtml(asm?.judul || "")}</div>
          <div style="font-size:9.5pt; color:#334155; margin-top:2px;">
            Kelas: ${escapeHtml(asm?.kelas_target || "Semua Kelas")} &bull; Semester ${escapeHtml(asm?.semester || "1")} &bull; Tahun Pelajaran ${escapeHtml(asm?.tahun_pelajaran || "2026/2027")} &bull; Alokasi Waktu: ${Number(asm?.durasi || 60)} Menit
          </div>
          ${showKeys ? `<div style="display:inline-block; margin-top:4px; padding:2px 10px; border:1px solid #0f172a; font-size:8.5pt; font-weight:bold; background:#fef3c7;">VERSI GURU (DENGAN KUNCI JAWABAN &amp; BOBOT POIN)</div>` : ""}
        </div>

        ${
          !showKeys
            ? `<table style="width:100%; border-collapse:collapse; font-size:9.5pt; margin-bottom:12px;">
                <tr>
                  <td style="border:1px solid #0f172a; padding:5px 8px; width:55%;"><strong>Nama Peserta:</strong> .....................................................</td>
                  <td style="border:1px solid #0f172a; padding:5px 8px; width:45%;"><strong>Kelas / No. Ujian:</strong> ...........................</td>
                </tr>
                <tr>
                  <td style="border:1px solid #0f172a; padding:5px 8px;"><strong>Hari / Tanggal:</strong> .....................................................</td>
                  <td style="border:1px solid #0f172a; padding:5px 8px;"><strong>Nilai:</strong> ....................</td>
                </tr>
              </table>
              <div style="border:1px solid #94a3b8; background:#f8fafc; padding:6px 10px; font-size:8.5pt; margin-bottom:14px; line-height:1.45;">
                <strong>Petunjuk Pengerjaan:</strong> (1) Berdoalah sebelum mengerjakan soal. (2) Tuliskan identitas Anda pada kolom di atas. (3) Bacalah setiap soal dan teks bacaan dengan cermat sebelum menjawab. (4) Periksa kembali jawaban Anda sebelum dikumpulkan.
              </div>`
            : ""
        }

        <div style="font-size:10pt; line-height:1.5;">
          ${questions
            .map((q, idx) => {
              const meta = parseStructuredOptions(q);
              const tipe = String(q.tipe || "PG").toUpperCase();
              let optionsHtml = "";

              if (tipe === "PG" || tipe === "PGK") {
                optionsHtml = `
                  <table style="width:100%; border-collapse:collapse; margin-top:4px; margin-left:14px; font-size:9.5pt;">
                    ${["A", "B", "C", "D"]
                      .map((o) => {
                        const t = q[`opsi_${o.toLowerCase()}`];
                        const img = sanitizeUrl(q[`opsi_img_${o.toLowerCase()}`]);
                        if (!t && !img) return "";
                        return `
                          <tr>
                            <td style="width:22px; vertical-align:top; font-weight:bold; padding:1.5px 0;">${o}.</td>
                            <td style="vertical-align:top; padding:1.5px 0;">
                              ${t ? escapeHtml(t) : ""}
                              ${img ? `<div><img src="${escapeHtml(img)}" style="max-height:70px; margin-top:2px;" /></div>` : ""}
                            </td>
                          </tr>
                        `;
                      })
                      .join("")}
                  </table>
                `;
              } else if (tipe === "BS" && Array.isArray(meta.bsItems) && meta.bsItems.length > 0) {
                optionsHtml = `
                  <table style="width:96%; border-collapse:collapse; margin-top:6px; margin-left:16px; font-size:9pt;">
                    <thead>
                      <tr style="background:#f1f5f9;">
                        <th style="border:1px solid #334155; padding:3px 6px; text-align:left;">Pernyataan</th>
                        <th style="border:1px solid #334155; padding:3px 6px; width:55px; text-align:center;">Benar</th>
                        <th style="border:1px solid #334155; padding:3px 6px; width:55px; text-align:center;">Salah</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${meta.bsItems
                        .map(
                          (st) => `
                        <tr>
                          <td style="border:1px solid #334155; padding:3px 6px;">${escapeHtml(st.teks || "")}</td>
                          <td style="border:1px solid #334155; padding:3px 6px; text-align:center;">${showKeys && String(st.kunci).toUpperCase() === "B" ? "&#10003;" : "&#9744;"}</td>
                          <td style="border:1px solid #334155; padding:3px 6px; text-align:center;">${showKeys && String(st.kunci).toUpperCase() === "S" ? "&#10003;" : "&#9744;"}</td>
                        </tr>
                      `
                        )
                        .join("")}
                    </tbody>
                  </table>
                `;
              } else if (tipe === "JODOH" && Array.isArray(meta.jodohItems) && meta.jodohItems.length > 0) {
                optionsHtml = `
                  <table style="width:96%; border-collapse:collapse; margin-top:6px; margin-left:16px; font-size:9pt;">
                    <thead>
                      <tr style="background:#f1f5f9;">
                        <th style="border:1px solid #334155; padding:3px 6px; text-align:left;">Premis (Kiri)</th>
                        <th style="border:1px solid #334155; padding:3px 6px; text-align:left;">${showKeys ? "Pasangan Benar" : "Pasangan (Kanan)"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${meta.jodohItems
                        .map(
                          (p) => `
                        <tr>
                          <td style="border:1px solid #334155; padding:3px 6px;">${escapeHtml(p.kiri || "")}</td>
                          <td style="border:1px solid #334155; padding:3px 6px;">${escapeHtml(p.kanan || "")}</td>
                        </tr>
                      `
                        )
                        .join("")}
                    </tbody>
                  </table>
                `;
              } else if (tipe === "ISIAN") {
                optionsHtml = `<div style="margin-left:16px; margin-top:6px; font-size:9.5pt;">Jawaban: ........................................................................</div>`;
              }

              return `
                <div class="doc-question-item" style="margin-bottom:13px; break-inside:avoid; page-break-inside:avoid;">
                  ${
                    q.stimulus_bacaan || q.stimulus_img_url
                      ? `<div style="padding:7px 10px; border:1px solid #94a3b8; background:#f8fafc; margin-bottom:6px; font-size:9.5pt;">
                          ${q.stimulus_bacaan ? `<div>${sanitizeRichHtml(q.stimulus_bacaan)}</div>` : ""}
                          ${sanitizeUrl(q.stimulus_img_url) ? `<img src="${escapeHtml(sanitizeUrl(q.stimulus_img_url))}" style="max-height:130px; margin-top:4px;" />` : ""}
                        </div>`
                      : ""
                  }
                  <div style="display:flex; gap:6px; align-items:flex-start;">
                    <span style="font-weight:bold; min-width:20px;">${idx + 1}.</span>
                    <div style="flex:1;">${sanitizeRichHtml(q.pertanyaan || "")}</div>
                  </div>
                  ${sanitizeUrl(q.gambar_url) ? `<div style="margin-left:26px;"><img src="${escapeHtml(sanitizeUrl(q.gambar_url))}" style="max-height:130px; margin:5px 0;" /></div>` : ""}
                  ${optionsHtml}
                  ${
                    showKeys
                      ? `<div style="margin-left:16px; margin-top:4px; padding:3px 8px; background:#ecfdf5; border:1px solid #6ee7b7; font-size:8.5pt; font-weight:bold; display:inline-block;">
                          Kunci: ${escapeHtml(q.kunci_jawaban || "-")} &bull; Bobot: ${Number(q.poin || 1)} Poin
                        </div>`
                      : ""
                  }
                </div>
              `;
            })
            .join("")}
        </div>
        ${buildOfficialSignatureHtml()}
      </div>
    `;
  }

  if (pm.type === "report_ledger") {
    const ledger = computeReportLedgerData(params);
    const { config, subjectCols, rows, footer } = ledger;
    const semTitle = normalizeSemesterTitle(config.semester || "1 (Ganjil)");
    const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
    const kelas = config.kelas || "";
    const fmtAvg1 = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v).toFixed(1) : "-");
    const sheetCls = sizeCls.includes("landscape") ? sizeCls : sizeCls.replace("portrait", "landscape");
    const tglLabel = config.tanggal_cetak_iso
      ? formatIndonesianFullDate(config.tanggal_cetak_iso)
      : formatIndonesianFullDate(new Date());

    return `
      <div class="doc-paper-sheet ${sheetCls}">
        <div style="text-align:center; font-weight:bold; font-size:12pt;">LEGER NILAI RAPOR MURID</div>
        <div style="text-align:center; font-weight:bold; font-size:10.5pt;">SEMESTER ${escapeHtml(semTitle)}</div>
        <div style="text-align:center; font-weight:bold; font-size:10.5pt; margin-bottom:10px;">TAHUN PELAJARAN ${escapeHtml(tahunPelajaran)}</div>
        <div style="font-size:9.5pt; margin-bottom:8px; line-height:1.5;">
          <div><strong>SEKOLAH</strong> : ${escapeHtml(config.school_label || "SD NEGERI 40 BANDA ACEH")}</div>
          <div><strong>Kelas</strong> : ${escapeHtml(config.kelas_label || kelas)}</div>
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:8pt;">
          <thead>
            <tr style="background:#DBEEF4;">
              <th rowspan="3" style="border:1px solid #0f172a; padding:4px; text-align:center;">NO</th>
              <th rowspan="3" style="border:1px solid #0f172a; padding:4px; text-align:left;">NAMA SISWA</th>
              <th rowspan="3" style="border:1px solid #0f172a; padding:4px; text-align:center;">NISN</th>
              <th rowspan="3" style="border:1px solid #0f172a; padding:4px; text-align:center;">NIS</th>
              <th colspan="${subjectCols.length + 2}" style="border:1px solid #0f172a; padding:4px; text-align:center;">MATA PELAJARAN</th>
              <th colspan="3" rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">Ketidakhadiran</th>
              <th rowspan="3" style="border:1px solid #0f172a; padding:4px; text-align:center;">RANK</th>
            </tr>
            <tr style="background:#DBEEF4;">
              ${subjectCols.map((c) => `<th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(c.code)}</th>`).join("")}
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">JUMLAH</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">RATA-RATA</th>
            </tr>
            <tr style="background:#DBEEF4;">
              <th style="border:1px solid #0f172a; padding:3px; text-align:center;">Sakit</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center;">Izin</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center;">Alpa</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.no}</td>
                <td style="border:1px solid #0f172a; padding:4px; white-space:nowrap;">${escapeHtml(r.namaLengkap)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(r.nisn || "-")}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(r.nis || "-")}</td>
                ${subjectCols.map((c) => `<td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.scores[c.code] !== null ? escapeHtml(String(r.scores[c.code])) : "-"}</td>`).join("")}
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${r.jumlah !== null ? escapeHtml(String(r.jumlah)) : "-"}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${r.rataRata !== null ? escapeHtml(fmtAvg1(r.rataRata)) : "-"}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.sakit ?? 0}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.izin ?? 0}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.alpa ?? 0}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${r.rank !== null ? r.rank : "-"}</td>
              </tr>`
              )
              .join("")}
            <tr style="background:#DBEEF4; font-weight:bold;">
              <td colspan="4" style="border:1px solid #0f172a; padding:4px; text-align:center;">RATA-RATA</td>
              ${subjectCols.map((c) => `<td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(fmtAvg1(footer.subjects[c.code]))}</td>`).join("")}
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(fmtAvg1(footer.jumlahAvg))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(fmtAvg1(footer.rataRataAvg))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${footer.sakitSum}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${footer.izinSum}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${footer.alpaSum}</td>
              <td style="border:1px solid #0f172a; padding:4px;"></td>
            </tr>
          </tbody>
        </table>
        <div style="display:flex; justify-content:space-between; margin-top:20px; font-size:9pt;">
          <div>
            <div>Mengetahui,</div>
            <div>Kepala Sekolah</div>
            <div style="height:48px;"></div>
            <div style="font-weight:bold; text-decoration:underline;">${escapeHtml(config.nama_kepsek || "______________________")}</div>
            <div>NIP. ${escapeHtml(config.nip_kepsek || "-")}</div>
          </div>
          <div style="text-align:right;">
            <div>${escapeHtml(config.tempat_cetak || "Banda Aceh")}, ${escapeHtml(tglLabel)}</div>
            <div>${escapeHtml(config.jabatan_wali || `Wali ${config.kelas_label || kelas}`)}</div>
            <div style="height:48px;"></div>
            <div style="font-weight:bold; text-decoration:underline;">${escapeHtml(config.nama_wali || "______________________")}</div>
            <div>NIP. ${escapeHtml(config.nip_wali || "-")}</div>
          </div>
        </div>
      </div>
    `;
  }

  if (pm.type === "student_report") {
    const report = computeStudentReportData(params);
    const { config, bounds, totalWeight, slmColumns, rows, columnAverages } = report;
    const tahunPelajaran = config.tahun_pelajaran || "2026/2027";
    const semester = config.semester || "1 (Ganjil)";
    const kelas = config.kelas || "";
    const mapel = config.mata_pelajaran || "";
    const sig = getResolvedPrintSignatureContext(
      "student_report",
      { tahunPelajaran, semester, kelas, mataPelajaran: mapel },
      kelas
    );
    const faseLabel = sig.faseLabel || (/[456]/.test(kelas) ? "Fase C" : /[23]/.test(kelas) ? "Fase B" : "Fase A");
    const slmCount = Math.max(1, slmColumns.length);
    const semTitle = normalizeSemesterTitle(semester);
    const fmtAvg = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v).toFixed(2) : "-");
    const fmtCell = (v) => (v !== null && v !== undefined && v !== "" ? escapeHtml(String(v)) : "-");
    const sheetCls = sizeCls.includes("landscape") ? sizeCls : sizeCls.replace("portrait", "landscape");

    return `
      <div class="doc-paper-sheet ${sheetCls}">
        <div style="text-align:center; font-weight:bold; font-size:12pt;">LAPORAN HASIL BELAJAR MURID</div>
        <div style="text-align:center; font-weight:bold; font-size:10.5pt; margin-bottom:10px;">TAHUN PELAJARAN ${escapeHtml(tahunPelajaran)} — SEMESTER ${escapeHtml(semTitle)}</div>
        <div style="display:flex; justify-content:space-between; gap:12px; font-size:9pt; margin-bottom:10px;">
          <div><strong>NAMA SEKOLAH</strong> : ${escapeHtml((state.settings.school?.schoolName || "SD NEGERI 40 BANDA ACEH").toUpperCase())}</div>
          <div><strong>MATA PELAJARAN</strong> : ${escapeHtml((mapel || "-").toUpperCase())}</div>
          <div><strong>FASE / KELAS</strong> : ${escapeHtml(faseLabel)} / ${escapeHtml(kelas || "-")}</div>
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:8pt;">
          <thead>
            <tr>
              <th colspan="${4 + slmCount}" style="border:1px solid #0f172a; padding:3px 6px; text-align:right; background:#f1f5f9;">BOBOT PENILAIAN (%)</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center; background:#FCD5B5;">${escapeHtml(String(config.bobot_slm))}%</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center; background:#EBF1DE;">${escapeHtml(String(config.bobot_sts))}%</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center; background:#C6D9F1;">${escapeHtml(String(config.bobot_sas))}%</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center; background:#F2DCDB;">${escapeHtml(String(config.bobot_kehadiran))}%</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center; background:#E6E0EC;">${escapeHtml(String(config.bobot_sikap))}%</th>
              <th style="border:1px solid #0f172a; padding:3px; text-align:center; background:#f1f5f9;">${escapeHtml(String(totalWeight))}%</th>
              <th colspan="2" style="border:1px solid #0f172a; padding:3px; text-align:center; background:#FEF3C7;">KKTP: ${bounds.kktp}</th>
            </tr>
            <tr>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">NO</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:left;">NAMA</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">NISN</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">NIS</th>
              <th colspan="${slmCount}" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#f1f5f9;">SUMATIF LINGKUP MATERI</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#FCD5B5;">RATA-RATA<br>SLM</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#EBF1DE;">STS</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#C6D9F1;">SAS</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#F2DCDB;">KEHADIRAN</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#E6E0EC;">SIKAP</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#f1f5f9;">NILAI<br>RAPOR</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#f1f5f9;">TAHAPAN CAPAIAN<br>PEMBELAJARAN</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; background:#f1f5f9;">RANK</th>
            </tr>
            <tr>
              ${(slmColumns.length > 0 ? slmColumns : [{ shortLabel: "SUMATIF 1", title: "" }]).map((col) => `<th style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(col.shortLabel)}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.no}</td>
                <td style="border:1px solid #0f172a; padding:4px; white-space:nowrap;">${escapeHtml(r.namaLengkap)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-family:monospace;">${escapeHtml(r.nisn || "-")}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-family:monospace;">${escapeHtml(r.nis || "-")}</td>
                ${(slmColumns.length > 0 ? slmColumns : [null]).map((col) => `<td style="border:1px solid #0f172a; padding:4px; text-align:center;">${col ? fmtCell(r.slmScores[col.id]) : "-"}</td>`).join("")}
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold; background:#FCD5B5;">${fmtCell(r.avgSlm)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#EBF1DE;">${fmtCell(r.sts)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#C6D9F1;">${fmtCell(r.sas)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#F2DCDB;">${fmtCell(r.kehadiran)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#E6E0EC;">${fmtCell(r.sikap)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${fmtCell(r.nilaiRapor)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(r.capaian?.label || "-")}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${r.rank !== null ? r.rank : "-"}</td>
              </tr>`
              )
              .join("")}
            <tr style="background:#e2e8f0; font-weight:bold;">
              <td colspan="4" style="border:1px solid #0f172a; padding:4px; text-align:center;">RATA-RATA</td>
              ${(slmColumns.length > 0 ? slmColumns : [null]).map((col) => `<td style="border:1px solid #0f172a; padding:4px; text-align:center;">${col ? escapeHtml(fmtAvg(columnAverages.slm[col.id])) : "-"}</td>`).join("")}
              <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#FCD5B5;">${escapeHtml(fmtAvg(columnAverages.avgSlm))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#EBF1DE;">${escapeHtml(fmtAvg(columnAverages.sts))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#C6D9F1;">${escapeHtml(fmtAvg(columnAverages.sas))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#F2DCDB;">${escapeHtml(fmtAvg(columnAverages.kehadiran))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center; background:#E6E0EC;">${escapeHtml(fmtAvg(columnAverages.sikap))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(fmtAvg(columnAverages.nilaiRapor))}</td>
              <td colspan="2" style="border:1px solid #0f172a; padding:4px;"></td>
            </tr>
          </tbody>
        </table>
        <div style="margin-top:8px; font-size:8.5pt; font-weight:bold;">
          KETERANGAN : KKTP = ${bounds.kktp} &nbsp;|&nbsp; Butuh Intervensi: &lt; ${bounds.kktp} &nbsp;|&nbsp; Berkembang: ${bounds.berkMin}–${bounds.berkMax} &nbsp;|&nbsp; Layak: ${bounds.layakMin}–${bounds.layakMax} &nbsp;|&nbsp; Mahir: &ge; ${bounds.mahirMin}
        </div>
        ${buildOfficialSignatureHtml(kelas)}
      </div>
    `;
  }

  if (pm.type === "student_answer_sheets") {
    const kelas = params.kelas || "";
    const asmId = params.assessmentId || "";
    const targetStudentId = params.studentId || "ALL";
    const asm = state.data.assessments.find((a) => String(a.id) === String(asmId));
    const kktp = Number(asm?.kktp || 75);
    const questions = state.data.questions
      .filter((q) => String(q.assessment_id) === String(asmId))
      .sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0));

    const classStudents = state.data.students.filter((s) => s.kelas === kelas);
    const targetStudents =
      targetStudentId === "ALL"
        ? classStudents.filter((s) =>
            state.data.exam_sessions.some(
              (x) => String(x.assessment_id) === String(asmId) && String(x.student_id) === String(s.id) && x.status === "selesai"
            )
          )
        : classStudents.filter((s) => String(s.id) === String(targetStudentId));

    if (targetStudents.length === 0) {
      return `
        <div class="doc-paper-sheet ${sizeCls}">
          ${buildOfficialKopHtml()}
          <div style="text-align:center; padding:40px 20px; color:#64748b; font-size:10.5pt;">
            Belum ada murid pada kelas <strong>${escapeHtml(kelas)}</strong> yang menyelesaikan ujian untuk paket ini.
          </div>
        </div>
      `;
    }

    const formatUserAnswerText = (q, rawAns) => {
      if (rawAns === undefined || rawAns === null || rawAns === "") return "-";
      const tipe = String(q.tipe || "PG").toUpperCase();
      if (tipe === "PGK" && Array.isArray(rawAns)) return rawAns.join(", ") || "-";
      if (tipe === "BS" || tipe === "JODOH") {
        let obj = rawAns;
        if (typeof rawAns === "string") {
          try {
            obj = JSON.parse(rawAns);
          } catch (_) {
            return String(rawAns);
          }
        }
        if (obj && typeof obj === "object") {
          return Object.entries(obj)
            .map(([k, v]) => `${Number(k) + 1}:${v}`)
            .join(" | ") || "-";
        }
      }
      return String(rawAns);
    };

    const stripHtml = (html) => String(html || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

    return targetStudents
      .map((stu, stuIdx) => {
        const ses = state.data.exam_sessions.find(
          (x) => String(x.assessment_id) === String(asmId) && String(x.student_id) === String(stu.id)
        );
        let answersMap = {};
        try {
          answersMap = typeof ses?.jawaban_json === "string" ? JSON.parse(ses.jawaban_json) : ses?.jawaban_json || {};
        } catch (_) {}

        let totalEarned = 0;
        let totalMax = 0;
        const itemRows = questions.map((q, idx) => {
          const rawAns = answersMap[q.id];
          const res = evaluateQuestionScore(q, rawAns);
          totalEarned += res.earned;
          totalMax += res.max;
          const statusLabel = res.isCorrect
            ? "Benar"
            : res.earned > 0
            ? "Sebagian"
            : "Salah";
          const statusColor = res.isCorrect
            ? "#166534"
            : res.earned > 0
            ? "#92400e"
            : "#991b1b";
          const statusBg = res.isCorrect
            ? "#dcfce7"
            : res.earned > 0
            ? "#fef3c7"
            : "#fee2e2";
          const qText = stripHtml(q.pertanyaan || "");
          return `
            <tr>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${idx + 1}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(String(q.tipe || "PG").toUpperCase())}</td>
              <td style="border:1px solid #0f172a; padding:4px;">${escapeHtml(qText.length > 90 ? qText.slice(0, 90) + "..." : qText)}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${escapeHtml(formatUserAnswerText(q, rawAns))}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(q.kunci_jawaban || "-")}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold; color:${statusColor}; background:${statusBg};">${statusLabel}</td>
              <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${Math.round(res.earned * 100) / 100} / ${res.max}</td>
            </tr>
          `;
        });

        const finalScore = ses?.skor !== undefined && ses?.skor !== null
          ? Number(ses.skor)
          : totalMax > 0
          ? Math.round((totalEarned / totalMax) * 100)
          : 0;
        const tuntas = finalScore >= kktp;

        return `
          <div class="doc-paper-sheet ${sizeCls}" ${stuIdx < targetStudents.length - 1 ? 'style="page-break-after:always; margin-bottom:24px;"' : ""}>
            ${buildOfficialKopHtml()}
            <div style="text-align:center; font-weight:bold; font-size:12pt; margin-bottom:2px;">LEMBAR JAWABAN MURID (HASIL UJIAN)</div>
            <div style="text-align:center; font-size:9.5pt; margin-bottom:10px;">
              ${escapeHtml(asm?.jenis_sumatif || "ASESMEN")} &bull; ${escapeHtml(asm?.mata_pelajaran || "-")} &bull; ${escapeHtml(asm?.judul || "-")}
            </div>

            <table style="width:100%; border-collapse:collapse; font-size:9pt; margin-bottom:10px;">
              <tr>
                <td style="border:1px solid #0f172a; padding:4px 8px; width:55%;"><strong>Nama Murid:</strong> ${escapeHtml(stu.nama_lengkap)}</td>
                <td style="border:1px solid #0f172a; padding:4px 8px; width:45%;"><strong>Kelas:</strong> ${escapeHtml(kelas)}</td>
              </tr>
              <tr>
                <td style="border:1px solid #0f172a; padding:4px 8px;"><strong>Skor Poin:</strong> ${Math.round(totalEarned * 100) / 100} / ${Math.round(totalMax * 100) / 100}</td>
                <td style="border:1px solid #0f172a; padding:4px 8px;">
                  <strong>Nilai Akhir:</strong> <span style="font-size:10.5pt; font-weight:bold;">${escapeHtml(formatScoreNumber(finalScore))}</span>
                  (KKTP ${kktp} &mdash; <strong>${tuntas ? "Tuntas" : "Perlu Bimbingan"}</strong>)
                </td>
              </tr>
            </table>

            <table style="width:100%; border-collapse:collapse; font-size:8.5pt;">
              <thead>
                <tr style="background:#f1f5f9;">
                  <th style="border:1px solid #0f172a; padding:4px; width:26px; text-align:center;">No</th>
                  <th style="border:1px solid #0f172a; padding:4px; width:46px; text-align:center;">Tipe</th>
                  <th style="border:1px solid #0f172a; padding:4px; text-align:left;">Butir Soal</th>
                  <th style="border:1px solid #0f172a; padding:4px; width:82px; text-align:center;">Jawaban Murid</th>
                  <th style="border:1px solid #0f172a; padding:4px; width:76px; text-align:center;">Kunci</th>
                  <th style="border:1px solid #0f172a; padding:4px; width:64px; text-align:center;">Status</th>
                  <th style="border:1px solid #0f172a; padding:4px; width:56px; text-align:center;">Poin</th>
                </tr>
              </thead>
              <tbody>
                ${itemRows.join("")}
              </tbody>
            </table>
            ${buildOfficialSignatureHtml(kelas)}
          </div>
        `;
      })
      .join("");
  }

  if (pm.type === "sas_rekap") {
    const sasData = computeSasRekapData(params);
    const { kelas, semester, tahunPelajaran, kktpConfig, subjectCols, rows } = sasData;
    const subCount = Math.max(1, subjectCols.length);
    return `
      <div class="doc-paper-sheet ${sizeCls}">
        ${buildOfficialKopHtml()}
        <div style="text-align:center; font-weight:bold; font-size:12pt; margin-bottom:8px;">LAPORAN HASIL SUMATIF AKHIR SEMESTER</div>
        <table style="font-size:9.5pt; margin-bottom:8px; width:100%;">
          <tr>
            <td style="width:140px; font-weight:bold;">KELAS</td><td style="width:220px;">: ${escapeHtml(kelas)}</td>
            <td style="text-align:right; font-size:8.5pt;">KKTP: <strong>${kktpConfig.kktp}</strong> (BI: ${kktpConfig.butuhMin}-${kktpConfig.butuhMax}, B: ${kktpConfig.berkMin}-${kktpConfig.berkMax}, L: ${kktpConfig.layakMin}-${kktpConfig.layakMax}, M: ${kktpConfig.mahirMin}-${kktpConfig.mahirMax})</td>
          </tr>
          <tr><td style="font-weight:bold;">SEMESTER</td><td colspan="2">: ${escapeHtml(formatSemesterDisplayLabel(semester))}</td></tr>
          <tr><td style="font-weight:bold;">TAHUN PELAJARAN</td><td colspan="2">: ${escapeHtml(tahunPelajaran)}</td></tr>
        </table>
        <table style="width:100%; border-collapse:collapse; font-size:8.5pt;">
          <thead>
            <tr style="background:#f1f5f9;">
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; width:28px;">NO</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:left;">NAMA MURID</th>
              <th colspan="${subCount}" style="border:1px solid #0f172a; padding:4px; text-align:center;">MATA PELAJARAN</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">JUMLAH</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">RATA-RATA</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center;">TAHAPAN CAPAIAN PEMBELAJARAN</th>
              <th rowspan="2" style="border:1px solid #0f172a; padding:4px; text-align:center; width:38px;">RANK</th>
            </tr>
            <tr style="background:#f8fafc;">
              ${(subjectCols.length > 0 ? subjectCols : [{ code: "-" }]).map((c) => `<th style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(c.code)}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.no}</td>
                <td style="border:1px solid #0f172a; padding:4px; white-space:nowrap;">${escapeHtml(r.namaLengkap)}</td>
                ${(subjectCols.length > 0 ? subjectCols : [{ name: "" }])
                  .map((c) => `<td style="border:1px solid #0f172a; padding:4px; text-align:center;">${r.scores[c.name] !== null && r.scores[c.name] !== undefined ? escapeHtml(formatScoreNumber(r.scores[c.name])) : "-"}</td>`)
                  .join("")}
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${escapeHtml(r.jumlahDisplay)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${escapeHtml(r.rataRataDisplay)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center;">${escapeHtml(r.capaian)}</td>
                <td style="border:1px solid #0f172a; padding:4px; text-align:center; font-weight:bold;">${r.rank !== null ? r.rank : "-"}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
        <div style="margin-top:10px; font-size:8.5pt;">
          <strong>Keterangan Mapel:</strong>
          <div style="display:flex; flex-wrap:wrap; gap:6px 18px; margin-top:3px;">
            ${subjectCols.map((c) => `<span><strong>${escapeHtml(c.code)}</strong> : ${escapeHtml(c.full)}</span>`).join("")}
          </div>
        </div>
        ${buildOfficialSignatureHtml(kelas)}
      </div>
    `;
  }

  const tab = extractTabularDataForPreview();
  if (!tab) return `<div class="doc-paper-sheet ${sizeCls}">Dokumen tidak tersedia.</div>`;

  return `
    <div class="doc-paper-sheet ${sizeCls}">
      ${buildOfficialKopHtml()}
      <div style="text-align:center; font-weight:bold; font-size:12pt;">${escapeHtml(tab.title)}</div>
      <div style="text-align:center; font-size:10pt; margin-bottom:14px;">${escapeHtml(tab.subtitle)}</div>
      <table style="width:100%; border-collapse:collapse; font-size:10pt;">
        <thead>
          <tr>
            ${tab.headers.map((h) => `<th style="border:1px solid #0f172a; padding:6px; background:#f1f5f9;">${escapeHtml(h)}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${tab.rows
            .map(
              (r) => `
            <tr>
              ${r.map((c) => `<td style="border:1px solid #0f172a; padding:5px 6px;">${escapeHtml(c)}</td>`).join("")}
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
      ${buildOfficialSignatureHtml(tab.kelas)}
    </div>
  `;
}

export function renderDocumentPreviewModal() {
  if (!state.previewModal?.open) return "";
  const pm = state.previewModal;
  return `
    <div class="fixed inset-0 z-[100030] bg-slate-950/80 backdrop-blur-xs flex flex-col">
      <div class="bg-[#0B192C] text-white px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-blue-900/50">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-sm font-extrabold">Pratinjau &amp; Ekspor Dokumen Resmi</span>
          <select id="sel-preview-paper" class="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold text-white">
            <option value="a4" class="text-slate-900" ${pm.paperSize === "a4" ? "selected" : ""}>Kertas A4</option>
            <option value="f4" class="text-slate-900" ${pm.paperSize === "f4" ? "selected" : ""}>Kertas F4</option>
          </select>
          <select id="sel-preview-orient" class="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold text-white">
            <option value="portrait" class="text-slate-900" ${pm.orientation === "portrait" ? "selected" : ""}>Portrait</option>
            <option value="landscape" class="text-slate-900" ${pm.orientation === "landscape" ? "selected" : ""}>Landscape</option>
          </select>
          ${
            pm.type === "student_list" || pm.type === "cards"
              ? (() => {
                  const allowedClasses = getAllowedClasses();
                  const curScope = pm.params?.kelas || "ALL";
                  return `<select id="sel-preview-student-scope" class="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold text-white">
                    <option value="ALL" class="text-slate-900" ${curScope === "ALL" ? "selected" : ""}>Semua Murid (${allowedClasses.length} Kelas)</option>
                    ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" class="text-slate-900" ${curScope === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
                  </select>`;
                })()
              : ""
          }
          ${
            pm.type === "questions"
              ? `<select id="sel-preview-qmode" class="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold text-white">
                  <option value="soal_only" class="text-slate-900" ${pm.questionPrintMode === "soal_only" ? "selected" : ""}>Tanpa Kunci</option>
                  <option value="with_key" class="text-slate-900" ${pm.questionPrintMode === "with_key" ? "selected" : ""}>Dengan Kunci</option>
                </select>`
              : ""
          }
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="btn-preview-export-xlsx" class="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold">Unduh XLSX</button>
          <button type="button" id="btn-preview-export-word" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">Unduh DOCX</button>
          <button type="button" id="btn-preview-export-pdf" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Unduh PDF</button>
          <button type="button" id="btn-preview-print-now" class="px-4 py-1.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold">Cetak</button>
          <button type="button" id="btn-close-preview-modal" class="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-rose-600 text-white text-xs font-bold">Tutup</button>
        </div>
      </div>
      <div class="flex-1 overflow-auto p-4 sm:p-8 bg-slate-700/60">
        ${buildDocumentPreviewSheetHtml()}
      </div>
    </div>
  `;
}

export function bindDocumentPreviewEvents() {
  if (!state.previewModal?.open) return;

  document.getElementById("sel-preview-paper")?.addEventListener("change", (e) => {
    state.previewModal.paperSize = e.target.value;
    triggerRender();
  });
  document.getElementById("sel-preview-orient")?.addEventListener("change", (e) => {
    state.previewModal.orientation = e.target.value;
    triggerRender();
  });
  document.getElementById("sel-preview-qmode")?.addEventListener("change", (e) => {
    state.previewModal.questionPrintMode = e.target.value;
    triggerRender();
  });
  document.getElementById("sel-preview-student-scope")?.addEventListener("change", (e) => {
    state.previewModal.params = { ...(state.previewModal.params || {}), kelas: e.target.value };
    triggerRender();
  });
  document.getElementById("btn-close-preview-modal")?.addEventListener("click", () => {
    state.previewModal.open = false;
    triggerRender();
  });

  document.getElementById("btn-preview-print-now")?.addEventListener("click", () => {
    const printArea = document.getElementById("sapa-print-area");
    if (!printArea) return;
    printArea.innerHTML = buildDocumentPreviewSheetHtml();
    setTimeout(() => window.print(), 120);
  });

  document.getElementById("btn-preview-export-xlsx")?.addEventListener("click", () => {
    const t = state.previewModal.type;
    const p = state.previewModal.params || {};
    if (t === "student_list") {
      exportStudentListExcel(p.kelas || "ALL");
      return;
    }
    if (t === "cards") {
      exportCardsExcel(p.kelas || "ALL");
      return;
    }
    if (t === "daily_attendance") {
      exportAttendanceExcel("daily", p);
      return;
    }
    if (t === "rekap_attendance") {
      exportAttendanceExcel("rekap", p);
      return;
    }
    if (t === "questions") {
      exportQuestionsExcel(p.assessmentId);
      return;
    }
    if (t === "rekap") {
      exportRekapExcel(p.kelas, p.assessmentId);
      return;
    }
    if (t === "sas_rekap") {
      exportSasRekapExcel(computeSasRekapData(p));
      return;
    }
    if (t === "student_report") {
      exportStudentReportExcel(computeStudentReportData(p));
      return;
    }
    if (t === "report_ledger") {
      exportReportLedgerExcel(computeReportLedgerData(p));
      return;
    }
    if (t === "teacher_admin") {
      exportTeacherAdminExcel(p.rows || []);
      return;
    }
    if (t === "student_answer_sheets") {
      const kelas = p.kelas || "";
      const asmId = p.assessmentId || "";
      const targetStuId = p.studentId || "ALL";
      const asm = state.data.assessments.find((a) => String(a.id) === String(asmId));
      const kktp = Number(asm?.kktp || 75);
      const classStudents = state.data.students.filter((s) => s.kelas === kelas);
      const targetStudents =
        targetStuId === "ALL"
          ? classStudents.filter((s) =>
              state.data.exam_sessions.some(
                (x) => String(x.assessment_id) === String(asmId) && String(x.student_id) === String(s.id) && x.status === "selesai"
              )
            )
          : classStudents.filter((s) => String(s.id) === String(targetStuId));
      const rows = targetStudents.map((stu, idx) => {
        const ses = state.data.exam_sessions.find(
          (x) => String(x.assessment_id) === String(asmId) && String(x.student_id) === String(stu.id)
        );
        const nilai = Number(ses?.skor || 0);
        return [idx + 1, stu.nama_lengkap, kelas, asm?.judul || "-", nilai, nilai >= kktp ? "Tuntas" : "Perlu Bimbingan"];
      });
      exportStyledTableExcel({
        title: "REKAP LEMBAR JAWABAN MURID (HASIL UJIAN)",
        subtitle: `Asesmen: ${asm?.judul || "-"} | Mapel: ${asm?.mata_pelajaran || "-"} | Kelas: ${kelas}`,
        headers: ["No", "Nama Murid", "Kelas", "Paket Asesmen", "Nilai Akhir", "Status KKTP"],
        rows,
        filename: `Lembar_Jawaban_${kelas.replace(/\s+/g, "_")}.xlsx`
      });
      return;
    }
    const tab = extractTabularDataForPreview();
    if (tab) {
      exportStyledTableExcel({
        title: tab.title,
        subtitle: tab.subtitle,
        headers: tab.headers,
        rows: tab.rows,
        filename: `Dokumen_SAPA_${t}.xlsx`
      });
    }
  });

  document.getElementById("btn-preview-export-pdf")?.addEventListener("click", () => {
    if (state.previewModal.type === "student_report") {
      if (exportStudentReportPdf(computeStudentReportData(state.previewModal.params || {}))) return;
    }
    if (state.previewModal.type === "report_ledger") {
      if (exportReportLedgerPdf(computeReportLedgerData(state.previewModal.params || {}))) return;
    }
    if (state.previewModal.type === "sas_rekap") {
      const sasData = computeSasRekapData(state.previewModal.params || {});
      if (exportSasRekapPdf(sasData)) return;
    }
    const tab = extractTabularDataForPreview();
    if (tab) {
      const ok = exportTableToPdf({
        title: tab.title,
        subtitle: tab.subtitle,
        headers: tab.headers,
        rows: tab.rows,
        filename: `Dokumen_SAPA_${state.previewModal.type}.pdf`,
        orientation: state.previewModal.orientation || "portrait"
      });
      if (ok) return;
    }
    const printArea = document.getElementById("sapa-print-area");
    if (!printArea) return;
    printArea.innerHTML = buildDocumentPreviewSheetHtml();
    showToast("Pilih 'Save as PDF' pada jendela cetak.", "info");
    setTimeout(() => window.print(), 150);
  });

  document.getElementById("btn-preview-export-word")?.addEventListener("click", async () => {
    if (state.previewModal.type === "student_report" && window.docx) {
      if (await exportStudentReportDocx(computeStudentReportData(state.previewModal.params || {}))) return;
    }
    if (state.previewModal.type === "report_ledger" && window.docx) {
      if (await exportReportLedgerDocx(computeReportLedgerData(state.previewModal.params || {}))) return;
    }
    if (state.previewModal.type === "sas_rekap" && window.docx) {
      const sasData = computeSasRekapData(state.previewModal.params || {});
      if (await exportSasRekapDocx(sasData)) return;
    }
    const tab = extractTabularDataForPreview();
    if (tab && window.docx) {
      const ok = await exportTableToDocx({
        title: tab.title,
        subtitle: tab.subtitle,
        headers: tab.headers,
        rows: tab.rows,
        filename: `Dokumen_SAPA_${state.previewModal.type}.docx`
      });
      if (ok) return;
    }
    const content = buildDocumentPreviewSheetHtml();
    const docHtml = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'><title>Dokumen SAPA</title></head><body style="font-family: 'Times New Roman', serif;">${content}</body></html>`;
    const blob = new Blob(["\ufeff", docHtml], { type: "application/msword" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Dokumen_SAPA_${state.previewModal.type}.doc`;
    a.click();
    URL.revokeObjectURL(url);
  });
}
