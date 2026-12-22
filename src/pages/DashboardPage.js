import { state, triggerRender } from "../state/store.js";
import { escapeHtml, formatIndonesianFullDate, getTodayIso, getTeacherExtraProfile } from "../utils/formatters.js";
import { normalizeTahunPelajaran, normalizeSemester, derivePeriodFromDate, getEffectivePrintPeriod } from "../utils/reportKeys.js";
import { isAdminUser, getAllowedClasses, getAllowedSubjects, getAllowedAssessmentsForStaff, isStudentActive, getSubjectShortLabel } from "../utils/permissions.js";
import { getSubjectCardTheme } from "../utils/subjectCardTheme.js";
import { navigateTo } from "../router/navigation.js";
import { getOnlineHistoryMap, sendAdminAccountControl } from "../services/authService.js";

function formatShortActivityTime(isoStr) {
  if (!isoStr) return "Belum tercatat";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "Belum tercatat";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const timePart = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Hari ini, ${timePart}`;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short" }) + `, ${timePart}`;
}

export function renderDashboardPage() {
  const prof = state.session?.profile || {};
  const admin = isAdminUser(prof);
  const roleDisplay = admin ? "Administrator Sekolah" : String(prof.jenis_guru || "Guru").trim();
  const schoolName = state.settings.school?.schoolName || "SD NEGERI 40 BANDA ACEH";

  const allowedClasses = getAllowedClasses();
  const allowedSubjects = getAllowedSubjects().filter((s) => s !== "LAINNYA (ISI MANUAL)");
  const studentsCount = state.data.students.filter((s) => isStudentActive(s) && allowedClasses.includes(s.kelas)).length;

  const todayIso = getTodayIso();
  const allowedStudentIds = new Set(
    state.data.students.filter((s) => allowedClasses.includes(s.kelas)).map((s) => String(s.id))
  );
  const todayPresentCount = state.data.attendance.filter(
    (a) =>
      String(a.tanggal || "").slice(0, 10) === todayIso &&
      String(a.status || "").toUpperCase() === "H" &&
      (allowedStudentIds.has(String(a.student_id)) || allowedClasses.includes(a.kelas))
  ).length;

  const allowedAsms = getAllowedAssessmentsForStaff();
  const schoolEff = getEffectivePrintPeriod(state.settings.school);
  const dashTahunRaw = state.filters.dashTahun || schoolEff.tahunPelajaran || "2026/2027";
  const dashTahun = dashTahunRaw === "ALL" ? "ALL" : normalizeTahunPelajaran(dashTahunRaw);
  const dashSemRaw = String(state.filters.dashSemester || schoolEff.semesterCode || "GANJIL").toUpperCase();
  const dashSemester = dashSemRaw === "ALL" || dashSemRaw === "SEMUA" ? "ALL" : dashSemRaw === "GENAP" ? "GENAP" : "GANJIL";

  const matchesDashPeriod = (recTahun, recSem, fallbackDate) => {
    const derived = derivePeriodFromDate(fallbackDate);
    const tp = recTahun ? normalizeTahunPelajaran(recTahun) : derived?.tahunPelajaran || "";
    const sem = recSem ? normalizeSemester(recSem) : derived?.semesterCode || "";
    if (dashTahun !== "ALL" && tp !== dashTahun) return false;
    if (dashSemester !== "ALL" && sem !== dashSemester) return false;
    return true;
  };

  const filteredAsms = allowedAsms.filter((a) => matchesDashPeriod(a.tahun_pelajaran, a.semester, a.created_at));
  const activeAsms = filteredAsms.filter((a) => a.is_active);
  const filteredAsmIds = new Set(filteredAsms.map((a) => String(a.id)));
  const completedSessions = state.data.exam_sessions.filter(
    (s) => s.status === "selesai" && filteredAsmIds.has(String(s.assessment_id))
  ).length;

  const todayPeriod = derivePeriodFromDate(todayIso) || schoolEff;
  const coversToday =
    (dashTahun === "ALL" || dashTahun === schoolEff.tahunPelajaran || dashTahun === todayPeriod.tahunPelajaran) &&
    (dashSemester === "ALL" || dashSemester === schoolEff.semesterCode || dashSemester === todayPeriod.semesterCode);

  let attCount = todayPresentCount;
  let attPct = studentsCount > 0 ? Math.min(100, Math.round((todayPresentCount / studentsCount) * 100)) : 0;
  let attKpiTitle = "Hadir Hari Ini";
  let attKpiSub = "Murid hadir";
  let attRadialTitle = "Kehadiran Hari Ini";
  let attRadialSub = `${todayPresentCount} dari ${studentsCount} murid`;
  let attTooltip = `Kehadiran hari ini: ${todayPresentCount} dari ${studentsCount} murid (${attPct}%)`;

  if (!coversToday) {
    const periodAttRows = state.data.attendance.filter(
      (a) =>
        (allowedStudentIds.has(String(a.student_id)) || allowedClasses.includes(a.kelas)) &&
        matchesDashPeriod(a.tahun_pelajaran, a.semester, a.tanggal || a.created_at)
    );
    const periodPresent = periodAttRows.filter((a) => String(a.status || "").toUpperCase() === "H").length;
    attCount = periodPresent;
    attPct = periodAttRows.length > 0 ? Math.min(100, Math.round((periodPresent / periodAttRows.length) * 100)) : 0;
    attKpiTitle = "Kehadiran Periode";
    attKpiSub = periodAttRows.length > 0 ? "Kehadiran tercatat" : "Di luar hari ini";
    attRadialTitle = "Kehadiran Periode";
    attRadialSub = periodAttRows.length > 0 ? `${periodPresent} dari ${periodAttRows.length} entri` : "Di luar hari ini";
    attTooltip = periodAttRows.length > 0 ? `Kehadiran periode: ${periodPresent} dari ${periodAttRows.length} entri (${attPct}%)` : "Tidak ada data kehadiran pada periode ini";
  }

  const activeYearPill = dashTahun === "ALL" ? "Semua Tahun" : `Tahun Pelajaran ${dashTahun}`;
  const activeSemPill =
    dashSemester === "ALL"
      ? "Semua Semester"
      : dashSemester === "GENAP"
      ? "Semester Genap"
      : "Semester Ganjil";
  const todayFormatted = formatIndonesianFullDate(new Date());

  return `
    <div class="space-y-4">
      <!-- EXECUTIVE HEADER BANNER COMPACT -->
      <section class="relative overflow-hidden sapa-hero-compact sapa-banner-aurora text-white shadow-soft border border-blue-700/40">
        <div class="sapa-aurora-orb sapa-aurora-orb-1 pointer-events-none"></div>
        <div class="sapa-aurora-orb sapa-aurora-orb-2 pointer-events-none"></div>

        <div class="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="space-y-1.5 min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5 mb-1 sapa-stagger-1">
              <span class="sapa-badge-nowrap px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-white text-[11px] font-bold tracking-wide uppercase backdrop-blur-xs">
                ${escapeHtml(schoolName)}
              </span>
              <span class="sapa-badge-nowrap px-2.5 py-0.5 rounded-full bg-blue-500/25 border border-blue-300/30 text-blue-100 text-[11px] font-semibold backdrop-blur-xs">
                ${escapeHtml(activeYearPill)}
              </span>
              <span class="sapa-badge-nowrap px-2.5 py-0.5 rounded-full bg-indigo-500/25 border border-indigo-300/30 text-indigo-100 text-[11px] font-semibold backdrop-blur-xs">
                ${escapeHtml(activeSemPill)}
              </span>
              <span class="sapa-badge-nowrap px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-300/30 text-emerald-200 text-[11px] font-semibold backdrop-blur-xs">
                ${escapeHtml(todayFormatted)}
              </span>
            </div>

            <div>
              ${(() => {
                const rawName = String(prof.nama_lengkap || "").trim().replace(/\s+/g, " ");
                const greetingName = admin ? (rawName || "Admin") : (rawName || "Pengguna");
                const fullGreeting = `Selamat Datang, ${greetingName}`;
                return `<div class="sapa-greeting-row"><div class="sapa-goo-badge" aria-hidden="true"><div class="sapa-goo-scale"><div class="sapa-goo-loader"><div class="sapa-goo-dot sapa-goo-dot-1"></div><div class="sapa-goo-dot sapa-goo-dot-2"></div><div class="sapa-goo-dot sapa-goo-dot-3"></div></div></div></div><div class="sapa-greeting-wrap"><h1 class="sapa-greeting-text" id="sapaGreetingHeading" data-greeting-name="${escapeHtml(greetingName)}" aria-label="${escapeHtml(fullGreeting)}"><span class="sapa-typewriter-stack"><span class="sapa-typewriter-ghost" id="sapaGreetingGhost" aria-hidden="true">${escapeHtml(fullGreeting)}</span><span class="sapa-typewriter-live" aria-hidden="true"><span id="sapaGreetingChars">${escapeHtml(fullGreeting)}</span><span class="sapa-typewriter-cursor" id="sapaGreetingCursor"></span></span></span></h1></div></div>`;
              })()}
              <p class="text-xs leading-snug text-blue-100/90 max-w-2xl mt-1">
                Anda masuk sebagai <strong class="text-white font-semibold">${escapeHtml(roleDisplay)}</strong>. Pantau ringkasan rombongan belajar, mata pelajaran, kehadiran murid, pelaksanaan asesmen, dan ketuntasan nilai secara real-time.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            ${(() => {
              const isConnected = state.isOnline && state.serverConnected;
              return `
                <div id="sapa-system-status-card" class="${
                  isConnected
                    ? "sapa-status-shimmer relative overflow-hidden px-3.5 py-2 rounded-xl bg-white/10 border border-white/20 backdrop-blur-xs shadow-xs transition-colors"
                    : "relative overflow-hidden px-3.5 py-2 rounded-xl bg-rose-500/25 border border-rose-300/60 backdrop-blur-xs shadow-xs transition-colors"
                }">
                  <div class="text-[10px] uppercase tracking-wider ${isConnected ? "text-blue-200" : "text-rose-100"} font-semibold leading-none">Status Sistem</div>
                  <div class="flex items-center gap-1.5 text-xs font-semibold text-white mt-1">
                    <span class="relative flex h-2 w-2 shrink-0">
                      <span class="animate-ping absolute inline-flex h-full w-full rounded-full ${isConnected ? "bg-emerald-400" : "bg-rose-400"} opacity-75"></span>
                      <span class="relative inline-flex rounded-full h-2 w-2 ${isConnected ? "bg-emerald-400" : "bg-rose-500"}"></span>
                    </span>
                    <span class="whitespace-nowrap">${isConnected ? "Terhubung Ke Server SAPA" : "Tidak Terhubung Ke Server SAPA"}</span>
                  </div>
                </div>
              `;
            })()}
          </div>
        </div>
      </section>

      <!-- BARIS BENTO GRID 2 KOLOM COMPACT: KIRI 3x2 KARTU METRIK + KANAN 3 DIAGRAM RADIAL -->
      ${(() => {
        const activeAsmPct = filteredAsms.length > 0 ? Math.min(100, Math.round((activeAsms.length / filteredAsms.length) * 100)) : 0;
        const totalTargetSessions = studentsCount * activeAsms.length;
        const donePct = totalTargetSessions > 0 ? Math.min(100, Math.round((completedSessions / totalTargetSessions) * 100)) : 0;
        const ringCirc = 2 * Math.PI * 30;
        const renderRadialGauge = ({ id, title, pct, subtext, gradStart, gradEnd, textCls, boxCls, tooltip }) => {
          const targetOffset = ringCirc * (1 - pct / 100);
          return `
            <div class="sapa-radial-card rounded-xl p-2.5 border ${boxCls} flex flex-col items-center justify-between text-center gap-1.5 h-full" title="${escapeHtml(tooltip)}">
              <div class="relative w-[68px] h-[68px] flex items-center justify-center shrink-0">
                <svg viewBox="0 0 76 76" class="w-full h-full">
                  <defs>
                    <linearGradient id="${id}" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stop-color="${gradStart}" />
                      <stop offset="100%" stop-color="${gradEnd}" />
                    </linearGradient>
                  </defs>
                  <circle cx="38" cy="38" r="30" fill="none" stroke-width="6.5" class="sapa-radial-track" />
                  <circle cx="38" cy="38" r="30" fill="none" stroke="url(#${id})" stroke-width="6.5"
                    stroke-linecap="round"
                    stroke-dasharray="${ringCirc.toFixed(2)}"
                    stroke-dashoffset="${ringCirc.toFixed(2)}"
                    data-target-offset="${targetOffset.toFixed(2)}"
                    class="sapa-radial-ring"
                    transform="rotate(-90 38 38)" />
                </svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span class="sapa-radial-pct text-sm font-extrabold sapa-tabular ${textCls}" data-target-pct="${pct}">0%</span>
                </div>
              </div>
              <div class="min-w-0 w-full flex flex-col items-center flex-1 justify-between gap-0.5">
                <div class="text-[11px] font-bold text-slate-800 leading-tight min-h-[2.4em] flex items-center justify-center">${escapeHtml(title)}</div>
                <div class="text-[10px] text-slate-500 font-medium leading-tight truncate w-full mt-auto">${escapeHtml(subtext)}</div>
              </div>
            </div>
          `;
        };

        return `
          <section class="grid grid-cols-1 xl:grid-cols-12 gap-3 items-stretch">
            <!-- KOLOM KIRI: GRID 3x2 KARTU METRIK COMPACT -->
            <div class="xl:col-span-7 grid grid-cols-2 md:grid-cols-3 gap-2.5 items-stretch sapa-bento-stagger">
              <div class="sapa-kpi-card sapa-kpi-indigo rounded-xl p-3 border shadow-xs sapa-card-3d flex items-center justify-between gap-2 h-full">
                <div class="min-w-0 flex-1">
                  <div class="text-[11px] font-medium text-slate-700 leading-tight truncate">Kelas Kewenangan</div>
                  <div class="text-xl font-extrabold text-indigo-700 sapa-kpi-num sapa-tabular leading-tight mt-0.5">${allowedClasses.length}</div>
                  <div class="text-[11px] text-slate-500 opacity-85 truncate mt-0.5">${coversToday ? "Rombel aktif" : "Master aktif"}</div>
                </div>
                <div class="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <i data-lucide="school" class="w-4 h-4"></i>
                </div>
              </div>

              <div class="sapa-kpi-card sapa-kpi-cyan rounded-xl p-3 border shadow-xs sapa-card-3d flex items-center justify-between gap-2 h-full">
                <div class="min-w-0 flex-1">
                  <div class="text-[11px] font-medium text-slate-700 leading-tight truncate">Mata Pelajaran</div>
                  <div class="text-xl font-extrabold text-cyan-700 sapa-kpi-num sapa-tabular leading-tight mt-0.5">${allowedSubjects.length}</div>
                  <div class="text-[11px] text-slate-500 opacity-85 truncate mt-0.5">${coversToday ? "Mapel diampu" : "Master aktif"}</div>
                </div>
                <div class="w-8 h-8 rounded-lg bg-cyan-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <i data-lucide="book-open" class="w-4 h-4"></i>
                </div>
              </div>

              <div class="sapa-kpi-card sapa-kpi-violet rounded-xl p-3 border shadow-xs sapa-card-3d flex items-center justify-between gap-2 h-full">
                <div class="min-w-0 flex-1">
                  <div class="text-[11px] font-medium text-slate-700 leading-tight truncate">Total Murid</div>
                  <div class="text-xl font-extrabold text-violet-700 sapa-kpi-num sapa-tabular leading-tight mt-0.5">${studentsCount}</div>
                  <div class="text-[11px] text-slate-500 opacity-85 truncate mt-0.5">${coversToday ? "Murid" : "Master aktif"}</div>
                </div>
                <div class="w-8 h-8 rounded-lg bg-violet-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <i data-lucide="users" class="w-4 h-4"></i>
                </div>
              </div>

              <div class="sapa-kpi-card sapa-kpi-emerald rounded-xl p-3 border shadow-xs sapa-card-3d flex items-center justify-between gap-2 h-full">
                <div class="min-w-0 flex-1">
                  <div class="text-[11px] font-medium text-slate-700 leading-tight truncate">${escapeHtml(attKpiTitle)}</div>
                  <div class="text-xl font-extrabold text-emerald-700 sapa-kpi-num sapa-tabular leading-tight mt-0.5">${attCount}</div>
                  <div class="text-[11px] text-slate-500 opacity-85 truncate mt-0.5">${escapeHtml(attKpiSub)}</div>
                </div>
                <div class="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <i data-lucide="calendar-check" class="w-4 h-4"></i>
                </div>
              </div>

              <div class="sapa-kpi-card sapa-kpi-amber rounded-xl p-3 border shadow-xs sapa-card-3d flex items-center justify-between gap-2 h-full">
                <div class="min-w-0 flex-1">
                  <div class="text-[11px] font-medium text-slate-700 leading-tight truncate">Paket Asesmen</div>
                  <div class="text-xl font-extrabold text-amber-700 sapa-kpi-num sapa-tabular leading-tight mt-0.5">${filteredAsms.length}</div>
                  <div class="text-[11px] text-slate-500 opacity-85 truncate mt-0.5">${activeAsms.length} aktif</div>
                </div>
                <div class="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <i data-lucide="file-check-2" class="w-4 h-4"></i>
                </div>
              </div>

              <div class="sapa-kpi-card sapa-kpi-sky rounded-xl p-3 border shadow-xs sapa-card-3d flex items-center justify-between gap-2 h-full">
                <div class="min-w-0 flex-1">
                  <div class="text-[11px] font-medium text-slate-700 leading-tight truncate">Ujian Selesai</div>
                  <div class="text-xl font-extrabold text-sky-700 sapa-kpi-num sapa-tabular leading-tight mt-0.5">${completedSessions}</div>
                  <div class="text-[11px] text-slate-500 opacity-85 truncate mt-0.5">Sesi tersimpan</div>
                </div>
                <div class="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <i data-lucide="award" class="w-4 h-4"></i>
                </div>
              </div>
            </div>

            <!-- KOLOM KANAN: PANEL 3 DIAGRAM PERSENTASE RADIAL HIDUP -->
            <div class="xl:col-span-5 bg-white rounded-xl p-3.5 border border-slate-200/90 shadow-xs flex flex-col justify-between gap-2 h-full">
              <div class="min-w-0">
                <h2 class="text-xs font-bold text-[#0B192C] flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-[#2563EB] animate-pulse shrink-0"></span>
                  <span>Analitik Progres Real-Time</span>
                </h2>
                <p class="text-[11px] text-slate-500 truncate mt-0.5">Ringkasan persentase kehadiran, kesiapan asesmen, &amp; penyelesaian ujian.</p>
              </div>

              <div class="grid grid-cols-3 gap-2 flex-1 items-stretch justify-items-center">
                ${renderRadialGauge({
                  id: "sapaGradAtt",
                  title: attRadialTitle,
                  pct: attPct,
                  subtext: attRadialSub,
                  gradStart: "#2563EB",
                  gradEnd: "#6366F1",
                  textCls: "text-indigo-700 sapa-kpi-num",
                  boxCls: "bg-indigo-50/70 border-indigo-200/80 w-full",
                  tooltip: attTooltip
                })}
                ${renderRadialGauge({
                  id: "sapaGradAsm",
                  title: "Kesiapan Asesmen",
                  pct: activeAsmPct,
                  subtext: `${activeAsms.length} dari ${filteredAsms.length} paket`,
                  gradStart: "#0284C7",
                  gradEnd: "#22D3EE",
                  textCls: "text-cyan-700 sapa-kpi-num",
                  boxCls: "bg-sky-50/80 border-sky-200/80 w-full",
                  tooltip: `Paket asesmen aktif: ${activeAsms.length} dari ${filteredAsms.length} paket (${activeAsmPct}%)`
                })}
                ${renderRadialGauge({
                  id: "sapaGradDone",
                  title: "Ujian Selesai",
                  pct: donePct,
                  subtext: `${completedSessions} sesi selesai`,
                  gradStart: "#059669",
                  gradEnd: "#34D399",
                  textCls: "text-emerald-700 sapa-kpi-num",
                  boxCls: "bg-emerald-50/80 border-emerald-200/80 w-full",
                  tooltip: `Progres penyelesaian ujian: ${completedSessions} sesi tersimpan (${donePct}%)`
                })}
              </div>
            </div>
          </section>
        `;
      })()}

      <!-- AKSES CEPAT ADMINISTRASI & EVALUASI (MINI-CARD HORIZONTAL KOMPAK) -->
      <section class="bg-white rounded-xl p-3.5 border border-slate-200/90 shadow-xs">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div>
            <h2 class="text-sm font-bold text-[#0B192C]">Akses Cepat Administrasi &amp; Evaluasi</h2>
            <p class="text-[11px] text-slate-500">Navigasi langsung ke modul operasional utama pembelajaran dan asesmen.</p>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sapa-bento-stagger">
          <button type="button" data-quick-nav="assessments"
            class="sapa-quick-card sapa-quick-indigo group px-3 py-2.5 rounded-xl border text-left transition-all flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-2xs transition group-hover:scale-105">
              <i data-lucide="file-text" class="w-4 h-4"></i>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-semibold text-slate-900 leading-tight truncate">Bank Soal &amp; Ujian</div>
              <div class="text-[11px] text-slate-500 line-clamp-1 mt-0.5">Susun paket &amp; butir soal</div>
            </div>
            <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-indigo-500 shrink-0 opacity-75 group-hover:opacity-100"></i>
          </button>

          <button type="button" data-quick-nav="attendance"
            class="sapa-quick-card sapa-quick-sky group px-3 py-2.5 rounded-xl border text-left transition-all flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-2xs transition group-hover:scale-105">
              <i data-lucide="calendar-check" class="w-4 h-4"></i>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-semibold text-slate-900 leading-tight truncate">Absensi Murid</div>
              <div class="text-[11px] text-slate-500 line-clamp-1 mt-0.5">Input harian &amp; rekap</div>
            </div>
            <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-sky-500 shrink-0 opacity-75 group-hover:opacity-100"></i>
          </button>

          <button type="button" data-quick-nav="monitoring"
            class="sapa-quick-card sapa-quick-amber group px-3 py-2.5 rounded-xl border text-left transition-all flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-2xs transition group-hover:scale-105">
              <i data-lucide="monitor-check" class="w-4 h-4"></i>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-semibold text-slate-900 leading-tight truncate">Monitoring Asesmen</div>
              <div class="text-[11px] text-slate-500 line-clamp-1 mt-0.5">Pantau online &amp; blokir</div>
            </div>
            <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-amber-500 shrink-0 opacity-75 group-hover:opacity-100"></i>
          </button>

          <button type="button" data-quick-nav="rekap"
            class="sapa-quick-card sapa-quick-emerald group px-3 py-2.5 rounded-xl border text-left transition-all flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-2xs transition group-hover:scale-105">
              <i data-lucide="award" class="w-4 h-4"></i>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-semibold text-slate-900 leading-tight truncate">Rekap Nilai</div>
              <div class="text-[11px] text-slate-500 line-clamp-1 mt-0.5">Cetak leger &amp; Excel</div>
            </div>
            <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-emerald-500 shrink-0 opacity-75 group-hover:opacity-100"></i>
          </button>
        </div>
      </section>

      <!-- DAFTAR AKUN YANG SEDANG ONLINE (KHUSUS ROLE ADMIN) -->
      ${(() => {
        if (!admin) return "";
        const currentId = String(prof.id || prof.email || "");
        const historyMap = getOnlineHistoryMap();
        const profileById = new Map((state.data.profiles || []).map((p) => [String(p.id), p]));

        const onlineMap = new Map();
        (state.onlineUsers || []).forEach((u) => {
          if (u && u.id) onlineMap.set(String(u.id), u);
        });
        if (currentId) {
          onlineMap.set(currentId, {
            id: currentId,
            nama_lengkap: prof.nama_lengkap || "Pengguna",
            roleDisplay,
            foto_url: getTeacherExtraProfile(prof).fotoUrl,
            onlineAt: onlineMap.get(currentId)?.onlineAt || new Date().toISOString()
          });
        }
        const onlineList = Array.from(onlineMap.values()).sort((a, b) => {
          const aSelf = String(a.id) === currentId ? 0 : 1;
          const bSelf = String(b.id) === currentId ? 0 : 1;
          if (aSelf !== bSelf) return aSelf - bSelf;
          return String(a.nama_lengkap || "").localeCompare(String(b.nama_lengkap || ""), "id");
        });

        const getInitialsText = (name) => {
          const parts = String(name || "U").trim().split(/\s+/).filter(Boolean);
          if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
          return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
        };

        return `
          <section class="bg-white rounded-xl p-3.5 border border-slate-200/90 shadow-xs space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <div class="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
                  <i data-lucide="users" class="w-4 h-4"></i>
                </div>
                <div class="min-w-0">
                  <h2 class="text-sm font-bold text-[#0B192C] leading-tight">Akun yang Sedang Online</h2>
                  <p class="text-[11px] text-slate-500 truncate">Pantau aktivitas online pengguna, riwayat login terakhir, serta kontrol sesi Admin.</p>
                </div>
              </div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button type="button" id="btn-open-online-history"
                  class="sapa-badge-nowrap inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-[#0B192C] text-slate-700 hover:text-white border border-slate-200/90 text-[11px] font-bold transition">
                  <i data-lucide="history" class="w-3.5 h-3.5"></i>
                  <span>Riwayat Online</span>
                </button>
                <span class="sapa-badge-nowrap inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold">
                  <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span>${onlineList.length} Akun Online</span>
                </span>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              ${onlineList
                .map((u) => {
                  const uid = String(u.id);
                  const isMe = uid === currentId;
                  const initials = getInitialsText(u.nama_lengkap);
                  const dbProfile = profileById.get(uid);
                  const avatarPhoto = u.foto_url || getTeacherExtraProfile(dbProfile).fotoUrl;
                  const isBlocked = String(dbProfile?.status || "Aktif") === "Nonaktif";
                  const shortTime = u.onlineAt
                    ? `Online ${new Date(u.onlineAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`
                    : historyMap[uid]?.lastOnlineAt
                    ? formatShortActivityTime(historyMap[uid].lastOnlineAt)
                    : "Aktif";

                  return `
                    <div class="px-3 py-2 rounded-xl border ${
                      isBlocked
                        ? "bg-rose-50/70 border-rose-200/90"
                        : isMe
                        ? "bg-blue-50/70 border-blue-200/90 ring-1 ring-inset ring-blue-300/50"
                        : "bg-slate-50/70 border-slate-200/80"
                    } flex items-center justify-between gap-2 transition">
                      <div class="flex items-center gap-2.5 min-w-0 flex-1">
                        <div class="relative shrink-0">
                          ${
                            avatarPhoto
                              ? `<img src="${escapeHtml(avatarPhoto)}" alt="${escapeHtml(u.nama_lengkap)}" class="w-8 h-8 rounded-lg object-cover border border-slate-200" />`
                              : `<div class="w-8 h-8 rounded-lg bg-gradient-to-br from-[#1C3766] to-[#2563EB] text-white font-bold text-[11px] flex items-center justify-center shadow-2xs">
                                  ${escapeHtml(initials)}
                                </div>`
                          }
                          <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ${
                            isBlocked ? "bg-rose-500" : "bg-emerald-500 animate-pulse"
                          } ring-2 ring-white" title="${isBlocked ? "Diblokir" : "Online"}"></span>
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5 min-w-0">
                            <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(u.nama_lengkap || "Pengguna")}</span>
                            ${
                              isBlocked
                                ? `<span class="sapa-badge-nowrap px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold shrink-0">Diblokir</span>`
                                : isMe
                                ? `<span class="sapa-badge-nowrap px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold shrink-0">Anda &bull; Aktif</span>`
                                : `<span class="sapa-badge-nowrap px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-semibold shrink-0">Aktif</span>`
                            }
                          </div>
                          <div class="text-[11px] text-slate-500 opacity-85 truncate mt-0.5">${escapeHtml(u.roleDisplay || "Guru")} &bull; ${escapeHtml(shortTime)}</div>
                        </div>
                      </div>
                      ${
                        !isMe
                          ? `<div class="flex items-center gap-1 shrink-0">
                              <button type="button" data-admin-account-action="force_logout" data-target-id="${escapeHtml(uid)}" data-target-name="${escapeHtml(u.nama_lengkap || "Pengguna")}"
                                class="px-2 py-1 rounded-md bg-amber-50 hover:bg-amber-500 text-amber-700 hover:text-white border border-amber-200 text-[11px] font-bold whitespace-nowrap transition">
                                Logoutkan
                              </button>
                              ${
                                isBlocked
                                  ? `<button type="button" data-admin-account-action="unblock" data-target-id="${escapeHtml(uid)}" data-target-name="${escapeHtml(u.nama_lengkap || "Pengguna")}"
                                      class="px-2 py-1 rounded-md bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 text-[11px] font-bold whitespace-nowrap transition">
                                      Buka
                                    </button>`
                                  : `<button type="button" data-admin-account-action="block" data-target-id="${escapeHtml(uid)}" data-target-name="${escapeHtml(u.nama_lengkap || "Pengguna")}"
                                      class="px-2 py-1 rounded-md bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[11px] font-bold whitespace-nowrap transition">
                                      Blokir
                                    </button>`
                              }
                            </div>`
                          : ""
                      }
                    </div>
                  `;
                })
                .join("")}
            </div>
          </section>
        `;
      })()}

      <!-- DAFTAR PAKET ASESMEN TERBARU DENGAN FILTER KOMPAK -->
      ${(() => {
        const fKelas = state.filters.dashRecentKelas || "ALL";
        const fSem = state.filters.dashRecentSemester || "ALL";
        const fMapel = state.filters.dashRecentMapel || "ALL";
        const fStatus = state.filters.dashRecentStatus || "ALL";
        const fSearch = String(state.filters.dashRecentSearch || "").trim().toLowerCase();
        const hasLocalFilter =
          fKelas !== "ALL" || fSem !== "ALL" || fMapel !== "ALL" || fStatus !== "ALL" || Boolean(fSearch);

        const basePool = fSem !== "ALL" ? allowedAsms.filter((a) => dashTahun === "ALL" || normalizeTahunPelajaran(a.tahun_pelajaran || derivePeriodFromDate(a.created_at)?.tahunPelajaran) === dashTahun) : filteredAsms;

        const recentFiltered = basePool.filter((a) => {
          if (fKelas !== "ALL") {
            const target = String(a.kelas_target || "Semua Kelas");
            if (target.toLowerCase() !== "semua kelas") {
              const clsArr = target.split(",").map((s) => s.trim());
              if (!clsArr.includes(fKelas)) return false;
            }
          }
          if (fSem !== "ALL" && normalizeSemester(a.semester) !== fSem) return false;
          if (fMapel !== "ALL") {
            const cTheme = getSubjectCardTheme(a.mata_pelajaran || a.mapel_id, state.data.subjects || []);
            if (cTheme.code !== fMapel && String(a.mata_pelajaran || "").toUpperCase() !== fMapel) return false;
          }
          if (fStatus === "ACTIVE" && !a.is_active) return false;
          if (fStatus === "INACTIVE" && a.is_active) return false;
          if (fSearch) {
            const hay = `${a.judul || ""} ${a.mata_pelajaran || ""} ${a.kelas_target || ""}`.toLowerCase();
            if (!hay.includes(fSearch)) return false;
          }
          return true;
        });

        const mapelCodeOptions = Array.from(
          new Map(
            allowedSubjects.map((m) => {
              const ct = getSubjectCardTheme(m, state.data.subjects || []);
              return [ct.code, { code: ct.code, label: getSubjectShortLabel(m) || ct.code }];
            })
          ).values()
        );
        const displayRows = recentFiltered.slice(0, 10);

        return `
          <section class="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200/90 shadow-xs space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 class="text-sm font-bold text-[#0B192C]">Daftar Paket Asesmen Terbaru</h2>
                <p class="text-[11px] text-slate-500">Ringkasan paket asesmen terkini beserta akses langsung ke pengelolaan soal.</p>
              </div>
              <div class="flex items-center gap-2">
                <span class="text-[11px] font-semibold text-slate-500">Menampilkan <strong class="text-slate-800">${displayRows.length}</strong> dari <strong class="text-slate-800">${recentFiltered.length}</strong> paket</span>
                <button type="button" data-quick-nav="assessments"
                  class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#0B192C] text-slate-700 hover:text-white text-xs font-semibold inline-flex items-center gap-1 transition">
                  <span>Lihat Semua Paket</span>
                  <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            </div>

            <!-- TOOLBAR FILTER KOMPAK -->
            <div class="flex flex-wrap items-center gap-2">
              <input type="text" id="dash-recent-search" value="${escapeHtml(state.filters.dashRecentSearch)}" placeholder="Cari judul/mapel..."
                class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs flex-1 min-w-[140px] max-w-[220px]" />
              <select id="dash-recent-kelas" aria-label="Filter Kelas Paket Terbaru" class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium">
                <option value="ALL">Semua Kelas</option>
                ${allowedClasses.map((c) => `<option value="${escapeHtml(c)}" ${fKelas === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
              </select>
              <select id="dash-recent-semester" aria-label="Filter Semester Paket Terbaru" class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium">
                <option value="ALL" ${fSem === "ALL" ? "selected" : ""}>Semua Semester</option>
                <option value="GANJIL" ${fSem === "GANJIL" ? "selected" : ""}>Ganjil</option>
                <option value="GENAP" ${fSem === "GENAP" ? "selected" : ""}>Genap</option>
              </select>
              <select id="dash-recent-mapel" aria-label="Filter Mapel Paket Terbaru" class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium">
                <option value="ALL">Semua Mapel</option>
                ${mapelCodeOptions.map((m) => `<option value="${escapeHtml(m.code)}" ${fMapel === m.code ? "selected" : ""}>${escapeHtml(m.label)}</option>`).join("")}
              </select>
              <select id="dash-recent-status" aria-label="Filter Status Paket Terbaru" class="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium">
                <option value="ALL" ${fStatus === "ALL" ? "selected" : ""}>Semua Status</option>
                <option value="ACTIVE" ${fStatus === "ACTIVE" ? "selected" : ""}>Aktif</option>
                <option value="INACTIVE" ${fStatus === "INACTIVE" ? "selected" : ""}>Nonaktif</option>
              </select>
              ${
                hasLocalFilter
                  ? `<button type="button" id="btn-dash-recent-reset" class="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold inline-flex items-center gap-1 transition">
                      <i data-lucide="rotate-ccw" class="w-3 h-3"></i>
                      <span>Reset</span>
                    </button>`
                  : ""
              }
            </div>

            <!-- TAMPILAN MOBILE -->
            <div class="space-y-2.5 md:hidden">
              ${
                displayRows.length === 0
                  ? `<div class="py-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl space-y-2">
                      <div>${hasLocalFilter ? "Tidak ada paket asesmen yang sesuai filter." : "Belum ada paket asesmen."}</div>
                      ${hasLocalFilter ? `<button type="button" class="btn-dash-recent-reset-empty px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold">Reset Filter</button>` : ""}
                    </div>`
                  : displayRows
                      .map((a) => {
                        const ct = getSubjectCardTheme(a.mata_pelajaran || a.mapel_id, state.data.subjects || []);
                        const semLbl = normalizeSemester(a.semester) === "GENAP" ? "Genap" : "Ganjil";
                        return `
                        <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
                          <div class="flex items-start justify-between gap-2">
                            <span class="sapa-pkt-badge" style="${escapeHtml(ct.cssVars)}" title="${escapeHtml(a.mata_pelajaran)}">
                              <span class="sapa-pkt-dot"></span>
                              <span>${escapeHtml(ct.code)}</span>
                            </span>
                            <span class="sapa-badge-nowrap px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              a.is_active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
                            }">${a.is_active ? "Aktif" : "Nonaktif"}</span>
                          </div>
                          <div>
                            <div class="text-xs font-bold text-slate-900 leading-snug">${escapeHtml(a.judul)}</div>
                            <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(a.jenis_sumatif || "Sumatif")} &bull; ${escapeHtml(semLbl)} &bull; ${escapeHtml(a.tahun_pelajaran || "2026/2027")}</div>
                            <div class="text-[11px] text-slate-500">Target: <strong class="text-slate-700">${escapeHtml(a.kelas_target || "Semua Kelas")}</strong></div>
                          </div>
                          <button type="button" data-open-assessment-questions="${a.id}"
                            class="w-full py-1.5 px-3 rounded-lg bg-[#0B192C] hover:bg-[#2563EB] text-white text-xs font-semibold transition">
                            Kelola Soal
                          </button>
                        </div>
                      `;
                      })
                      .join("")
              }
            </div>

            <!-- TAMPILAN DESKTOP / TABLET -->
            <div class="hidden md:block overflow-x-auto sapa-table-wrap">
              <table class="sapa-table w-full">
                <thead>
                  <tr>
                    <th class="py-2 px-3 text-[11px]">Judul Paket Asesmen</th>
                    <th class="py-2 px-3 text-[11px]">Mata Pelajaran</th>
                    <th class="py-2 px-3 text-[11px]">Target Kelas</th>
                    <th class="py-2 px-3 text-[11px] text-center w-24">Status</th>
                    <th class="py-2 px-3 text-[11px] text-right w-32 whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    displayRows.length === 0
                      ? `<tr>
                          <td colspan="5" class="py-8 text-center">
                            <div class="flex flex-col items-center justify-center gap-2 text-slate-500">
                              <i data-lucide="file-plus-2" class="w-7 h-7 text-slate-300"></i>
                              <div class="text-xs font-bold text-slate-700">${hasLocalFilter ? "Tidak ada paket asesmen yang sesuai filter" : "Belum ada paket asesmen"}</div>
                              ${
                                hasLocalFilter
                                  ? `<button type="button" class="btn-dash-recent-reset-empty px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition">Reset Filter</button>`
                                  : `<button type="button" data-quick-nav="asm_slm" class="px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold transition">Buat Paket Asesmen</button>`
                              }
                            </div>
                          </td>
                        </tr>`
                      : displayRows
                          .map((a) => {
                            const ct = getSubjectCardTheme(a.mata_pelajaran || a.mapel_id, state.data.subjects || []);
                            const semLbl = normalizeSemester(a.semester) === "GENAP" ? "Genap" : "Ganjil";
                            return `
                              <tr>
                                <td class="py-2 px-3 text-xs">
                                  <div class="font-semibold text-slate-900">${escapeHtml(a.judul)}</div>
                                  <div class="text-[11px] text-slate-500 opacity-85">${escapeHtml(a.jenis_sumatif || "Sumatif")} &bull; ${escapeHtml(semLbl)} &bull; ${escapeHtml(a.tahun_pelajaran || "2026/2027")}</div>
                                </td>
                                <td class="py-2 px-3 text-xs">
                                  <span class="sapa-pkt-badge" style="${escapeHtml(ct.cssVars)}" title="${escapeHtml(a.mata_pelajaran)}">
                                    <span class="sapa-pkt-dot"></span>
                                    <span>${escapeHtml(ct.code)}</span>
                                  </span>
                                </td>
                                <td class="py-2 px-3 text-xs text-slate-700 font-medium">${escapeHtml(a.kelas_target || "Semua Kelas")}</td>
                                <td class="py-2 px-3 text-xs text-center">
                                  <span class="sapa-badge-nowrap px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                    a.is_active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                                  }">${a.is_active ? "Aktif" : "Nonaktif"}</span>
                                </td>
                                <td class="py-2 px-3 text-xs text-right whitespace-nowrap">
                                  <button type="button" data-open-assessment-questions="${a.id}"
                                    class="px-3 py-1 rounded-lg bg-[#0B192C] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-2xs transition">
                                    Kelola Soal
                                  </button>
                                </td>
                              </tr>
                            `;
                          })
                          .join("")
                  }
                </tbody>
              </table>
            </div>
          </section>
        `;
      })()}
    </div>

    ${(() => {
      if (!admin) return "";
      const currentId = String(prof.id || prof.email || "");
      const historyMap = getOnlineHistoryMap();
      const onlineIds = new Set((state.onlineUsers || []).map((u) => String(u.id)));
      if (currentId) onlineIds.add(currentId);

      const historyModalHtml = state.modals.onlineHistoryModal?.open
        ? (() => {
            const allAccounts = (state.data.profiles || []).map((p) => {
              const pid = String(p.id);
              const hist = historyMap[pid] || {};
              const isOnlineNow = onlineIds.has(pid);
              const isBlocked = String(p.status || "Aktif") === "Nonaktif";
              const roleText = isAdminUser(p) ? "Administrator Sekolah" : String(p.jenis_guru || "Guru").trim();
              return {
                id: pid,
                nama: p.nama_lengkap || hist.nama_lengkap || "Pengguna",
                roleText,
                isOnlineNow,
                isBlocked,
                isMe: pid === currentId,
                lastOnlineAt: isOnlineNow ? new Date().toISOString() : hist.lastOnlineAt || ""
              };
            });

            allAccounts.sort((a, b) => {
              if (a.isMe !== b.isMe) return a.isMe ? -1 : 1;
              if (a.isOnlineNow !== b.isOnlineNow) return a.isOnlineNow ? -1 : 1;
              if (a.isBlocked !== b.isBlocked) return a.isBlocked ? 1 : -1;
              return String(b.lastOnlineAt || "").localeCompare(String(a.lastOnlineAt || ""));
            });

            return `
              <div id="modal-online-history-backdrop" class="fixed inset-0 z-[100000] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
                <div class="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
                  <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5">
                      <div class="w-9 h-9 rounded-xl bg-blue-50 text-[#2563EB] flex items-center justify-center">
                        <i data-lucide="history" class="w-4 h-4"></i>
                      </div>
                      <div>
                        <h3 class="text-sm sm:text-base font-extrabold text-[#0B192C]">Riwayat Aktivitas &amp; Status Online Akun</h3>
                        <p class="text-[11px] text-slate-500">Pantau waktu online terakhir setiap akun staf/guru serta kelola aksesnya.</p>
                      </div>
                    </div>
                    <button type="button" id="btn-close-online-history" class="min-w-[36px] min-h-[36px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition">
                      <i data-lucide="x" class="w-4 h-4"></i>
                    </button>
                  </div>

                  <div class="p-4 sm:p-5 overflow-y-auto space-y-2.5">
                    ${
                      allAccounts.length === 0
                        ? `<div class="py-8 text-center text-xs text-slate-400">Belum ada data akun terdaftar.</div>`
                        : allAccounts
                            .map(
                              (acc) => `
                            <div class="p-3 rounded-2xl border border-slate-200/90 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div class="min-w-0">
                                <div class="flex items-center gap-2 flex-wrap">
                                  <span class="text-xs sm:text-sm font-bold text-slate-900">${escapeHtml(acc.nama)}</span>
                                  ${
                                    acc.isBlocked
                                      ? `<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold">Diblokir</span>`
                                      : acc.isOnlineNow
                                      ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold">Online</span>`
                                      : `<span class="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-600 text-[10px] font-semibold">Offline</span>`
                                  }
                                  ${acc.isMe ? `<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold">Akun Anda</span>` : ""}
                                </div>
                                <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(acc.roleText)}</div>
                                <div class="text-[10px] text-slate-400 mt-0.5">
                                  ${
                                    acc.isOnlineNow
                                      ? "Aktif sekarang"
                                      : `Terakhir online: ${escapeHtml(formatShortActivityTime(acc.lastOnlineAt))}`
                                  }
                                </div>
                              </div>
                              ${
                                !acc.isMe
                                  ? `<div class="flex items-center gap-1.5 shrink-0">
                                      ${
                                        acc.isOnlineNow
                                          ? `<button type="button" data-admin-account-action="force_logout" data-target-id="${escapeHtml(acc.id)}" data-target-name="${escapeHtml(acc.nama)}"
                                              class="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-500 text-amber-700 hover:text-white border border-amber-200 text-[11px] font-bold transition">
                                              Logoutkan
                                            </button>`
                                          : ""
                                      }
                                      ${
                                        acc.isBlocked
                                          ? `<button type="button" data-admin-account-action="unblock" data-target-id="${escapeHtml(acc.id)}" data-target-name="${escapeHtml(acc.nama)}"
                                              class="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 text-[11px] font-bold transition">
                                              Buka Blokir
                                            </button>`
                                          : `<button type="button" data-admin-account-action="block" data-target-id="${escapeHtml(acc.id)}" data-target-name="${escapeHtml(acc.nama)}"
                                              class="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[11px] font-bold transition">
                                              Blokir
                                            </button>`
                                      }
                                    </div>`
                                  : ""
                              }
                            </div>
                          `
                            )
                            .join("")
                    }
                  </div>
                </div>
              </div>
            `;
          })()
        : "";

      const confirmModal = state.modals.adminAccountConfirm;
      const confirmModalHtml = confirmModal?.open
        ? (() => {
            const isBlock = confirmModal.action === "block";
            return `
              <div class="fixed inset-0 z-[100001] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
                <div class="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full p-5 sm:p-6 space-y-4">
                  <div class="flex items-start gap-3">
                    <div class="w-10 h-10 rounded-2xl ${
                      isBlock ? "bg-rose-100 text-rose-600" : "bg-amber-100 text-amber-600"
                    } flex items-center justify-center shrink-0">
                      <i data-lucide="${isBlock ? "ban" : "log-out"}" class="w-5 h-5"></i>
                    </div>
                    <div class="space-y-1">
                      <h3 class="text-base font-extrabold text-slate-900">
                        ${isBlock ? "Blokir Akun Pengguna?" : "Logoutkan Akun Secara Paksa?"}
                      </h3>
                      <p class="text-xs text-slate-600 leading-relaxed">
                        ${
                          isBlock
                            ? `Akun <strong>${escapeHtml(confirmModal.targetName)}</strong> akan langsung dikeluarkan dari sesi aktif dan diblokir hingga Admin membuka blokirnya.`
                            : `Sesi login aktif milik <strong>${escapeHtml(confirmModal.targetName)}</strong> akan langsung dihentikan dan statusnya berubah menjadi Offline.`
                        }
                      </p>
                    </div>
                  </div>
                  <div class="flex items-center justify-end gap-2 pt-2">
                    <button type="button" id="btn-cancel-admin-account-confirm"
                      class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition">
                      Batal
                    </button>
                    <button type="button" id="btn-confirm-admin-account-action"
                      class="px-4 py-2 rounded-xl ${
                        isBlock ? "bg-rose-600 hover:bg-rose-700" : "bg-amber-600 hover:bg-amber-700"
                      } text-white text-xs font-bold transition">
                      ${isBlock ? "Ya, Blokir Akun" : "Ya, Logoutkan"}
                    </button>
                  </div>
                </div>
              </div>
            `;
          })()
        : "";

      return historyModalHtml + confirmModalHtml;
    })()}
  `;
}

function initSapaGreetingTypewriter(displayName) {
  if (typeof window.__sapaGreetingCleanup === "function") {
    window.__sapaGreetingCleanup();
    window.__sapaGreetingCleanup = null;
  }

  const headingEl = document.getElementById("sapaGreetingHeading");
  const ghostEl = document.getElementById("sapaGreetingGhost");
  const charsEl = document.getElementById("sapaGreetingChars");
  const cursorEl = document.getElementById("sapaGreetingCursor");

  if (!headingEl || !ghostEl || !charsEl || !cursorEl) return;

  const cleanName = String(displayName || "Pengguna").trim().replace(/\s+/g, " ") || "Pengguna";
  const fullText = `Selamat Datang, ${cleanName}`;
  const chars = Array.from(fullText);

  headingEl.setAttribute("aria-label", fullText);
  ghostEl.textContent = fullText;

  const prefersReduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (prefersReduced) {
    charsEl.textContent = fullText;
    cursorEl.style.display = "none";
    return;
  }

  cursorEl.style.display = "inline-block";
  const TYPE_MS = 75;
  const DELETE_MS = 38;
  const HOLD_FULL_MS = 2400;
  const HOLD_EMPTY_MS = 450;

  let index = 0;
  let phase = "typing";
  let timerId = null;
  let stopped = false;

  const schedule = (fn, delay) => {
    if (stopped) return;
    if (timerId !== null) clearTimeout(timerId);
    timerId = setTimeout(fn, delay);
  };

  const cleanup = () => {
    stopped = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };

  const tick = () => {
    if (stopped || !document.body.contains(charsEl)) {
      cleanup();
      return;
    }
    if (document.hidden) return;

    if (phase === "typing") {
      cursorEl.classList.add("is-typing");
      index += 1;
      charsEl.textContent = chars.slice(0, index).join("");
      if (index < chars.length) {
        schedule(tick, TYPE_MS);
      } else {
        phase = "deleting";
        cursorEl.classList.remove("is-typing");
        schedule(tick, HOLD_FULL_MS);
      }
    } else {
      cursorEl.classList.add("is-typing");
      index -= 1;
      charsEl.textContent = chars.slice(0, Math.max(0, index)).join("");
      if (index > 0) {
        schedule(tick, DELETE_MS);
      } else {
        phase = "typing";
        cursorEl.classList.remove("is-typing");
        schedule(tick, HOLD_EMPTY_MS);
      }
    }
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    } else if (!stopped) {
      schedule(tick, 200);
    }
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.__sapaGreetingCleanup = cleanup;

  charsEl.textContent = "";
  cursorEl.classList.remove("is-typing");
  schedule(tick, 250);
}

export function bindDashboardEvents() {
  const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  const headingEl = document.getElementById("sapaGreetingHeading");
  if (headingEl) {
    const prof = state.session?.profile || {};
    const admin = isAdminUser(prof);
    const rawName = String(prof.nama_lengkap || "").trim();
    const greetingName = headingEl.getAttribute("data-greeting-name") || (admin ? (rawName || "Admin") : (rawName || "Pengguna"));
    initSapaGreetingTypewriter(greetingName);
  }

  const rings = document.querySelectorAll(".sapa-radial-ring[data-target-offset]");
  const pctLabels = document.querySelectorAll(".sapa-radial-pct[data-target-pct]");

  if (reducedMotion) {
    rings.forEach((el) => el.setAttribute("stroke-dashoffset", el.getAttribute("data-target-offset") || "0"));
    pctLabels.forEach((el) => {
      el.textContent = `${el.getAttribute("data-target-pct") || 0}%`;
    });
  } else {
    requestAnimationFrame(() => {
      rings.forEach((el) => {
        el.setAttribute("stroke-dashoffset", el.getAttribute("data-target-offset") || "0");
      });
    });
    pctLabels.forEach((el) => {
      const target = Number(el.getAttribute("data-target-pct") || 0);
      if (target <= 0) {
        el.textContent = "0%";
        return;
      }
      const startTime = performance.now();
      const duration = 650;
      const tick = (now) => {
        const t = Math.min(1, (now - startTime) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        el.textContent = `${Math.round(target * eased)}%`;
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  document.querySelectorAll("[data-quick-nav]").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.getAttribute("data-quick-nav")));
  });

  document.getElementById("dash-recent-search")?.addEventListener("input", (e) => {
    state.filters.dashRecentSearch = e.target.value;
    triggerRender();
  });
  document.getElementById("dash-recent-kelas")?.addEventListener("change", (e) => {
    state.filters.dashRecentKelas = e.target.value;
    triggerRender();
  });
  document.getElementById("dash-recent-semester")?.addEventListener("change", (e) => {
    state.filters.dashRecentSemester = e.target.value;
    triggerRender();
  });
  document.getElementById("dash-recent-mapel")?.addEventListener("change", (e) => {
    state.filters.dashRecentMapel = e.target.value;
    triggerRender();
  });
  document.getElementById("dash-recent-status")?.addEventListener("change", (e) => {
    state.filters.dashRecentStatus = e.target.value;
    triggerRender();
  });
  const resetRecentFilters = () => {
    state.filters.dashRecentKelas = "ALL";
    state.filters.dashRecentSemester = "ALL";
    state.filters.dashRecentMapel = "ALL";
    state.filters.dashRecentStatus = "ALL";
    state.filters.dashRecentSearch = "";
    triggerRender();
  };
  document.getElementById("btn-dash-recent-reset")?.addEventListener("click", resetRecentFilters);
  document.querySelectorAll(".btn-dash-recent-reset-empty").forEach((btn) => {
    btn.addEventListener("click", resetRecentFilters);
  });

  document.querySelectorAll("[data-open-assessment-questions]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.selectedAssessmentId = btn.getAttribute("data-open-assessment-questions");
      state.filters.assessmentViewMode = "detail";
      navigateTo("assessments");
      triggerRender();
    });
  });

  document.getElementById("btn-open-online-history")?.addEventListener("click", () => {
    state.modals.onlineHistoryModal = { open: true };
    triggerRender();
  });

  document.getElementById("btn-close-online-history")?.addEventListener("click", () => {
    state.modals.onlineHistoryModal = { open: false };
    triggerRender();
  });

  document.getElementById("modal-online-history-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-online-history-backdrop") {
      state.modals.onlineHistoryModal = { open: false };
      triggerRender();
    }
  });

  document.querySelectorAll("[data-admin-account-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.getAttribute("data-admin-account-action");
      const targetId = btn.getAttribute("data-target-id");
      const targetName = btn.getAttribute("data-target-name") || "Pengguna";
      if (!targetId || !action) return;

      if (action === "unblock") {
        await sendAdminAccountControl(targetId, "unblock");
        return;
      }

      state.modals.adminAccountConfirm = {
        open: true,
        action,
        targetId,
        targetName
      };
      triggerRender();
    });
  });

  document.getElementById("btn-cancel-admin-account-confirm")?.addEventListener("click", () => {
    state.modals.adminAccountConfirm = { open: false, action: "", targetId: "", targetName: "" };
    triggerRender();
  });

  document.getElementById("btn-confirm-admin-account-action")?.addEventListener("click", async () => {
    const cm = state.modals.adminAccountConfirm;
    if (!cm?.open || !cm.targetId) return;
    state.modals.adminAccountConfirm = { open: false, action: "", targetId: "", targetName: "" };
    await sendAdminAccountControl(cm.targetId, cm.action);
  });
}
