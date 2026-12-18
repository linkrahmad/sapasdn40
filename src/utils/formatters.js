import { storageKey } from "../lib/config.js";

export function escapeHtml(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatScoreNumber(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "0";
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, "");
}

export function showToast(message, type = "info") {
  const container = document.getElementById("sapa-toast-container");
  if (!container) return;
  const colors = {
    success: "bg-emerald-600 text-white border-emerald-500",
    error: "bg-rose-600 text-white border-rose-500",
    warning: "bg-amber-500 text-slate-950 border-amber-400",
    info: "bg-slate-900 text-white border-slate-700"
  };
  const el = document.createElement("div");
  el.className = `pointer-events-auto px-4 py-3 rounded-2xl shadow-xl border text-xs sm:text-sm font-semibold transition-all duration-200 ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 250);
  }, 3400);
}

export function renderSapaLogoBadge(sizeClass = "w-12 h-12") {
  return `
    <div class="${sizeClass} rounded-2xl bg-gradient-to-br from-blue-500 via-indigo-600 to-emerald-500 p-0.5 shadow-lg shrink-0 flex items-center justify-center">
      <div class="w-full h-full rounded-[14px] bg-slate-950/90 flex items-center justify-center text-white font-extrabold tracking-tighter text-base sm:text-lg">
        S<span class="text-amber-300">P</span>
      </div>
    </div>
  `;
}

export function generateRandomToken() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "SP";
  for (let i = 0; i < 5; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export function getTodayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getDefaultMonthStartIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

export function formatIndonesianFullDate(input) {
  if (!input) return "-";
  const months = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  if (input instanceof Date) {
    return `${input.getDate()} ${months[input.getMonth()]} ${input.getFullYear()}`;
  }
  const clean = String(input).slice(0, 10);
  const parts = clean.split("-");
  if (parts.length === 3) {
    const y = Number(parts[0]);
    const m = Number(parts[1]) - 1;
    const d = Number(parts[2]);
    if (!isNaN(y) && months[m] && !isNaN(d)) {
      return `${d} ${months[m]} ${y}`;
    }
  }
  return String(input);
}

export function formatDurationClock(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatAttendanceStatusLabel(code) {
  const c = String(code || "").toUpperCase();
  if (c === "H") return "Hadir (H)";
  if (c === "S") return "Sakit (S)";
  if (c === "I") return "Izin (I)";
  if (c === "A") return "Alpa (A)";
  return "Belum Diabsen";
}

export function formatQuestionTypeBadge(rawType) {
  const t = String(rawType || "PG").toUpperCase();
  if (t === "PG") return { code: "PG", label: "Pilihan Ganda", cls: "bg-blue-50 text-blue-700 border-blue-200/80" };
  if (t === "PGK") return { code: "PGK", label: "Pilihan Ganda Kompleks", cls: "bg-indigo-50 text-indigo-700 border-indigo-200/80" };
  if (t === "BS") return { code: "BS", label: "Benar / Salah", cls: "bg-purple-50 text-purple-700 border-purple-200/80" };
  if (t === "ISIAN") return { code: "ISIAN", label: "Isian Singkat", cls: "bg-amber-50 text-amber-800 border-amber-200/80" };
  if (t === "JODOH") return { code: "JODOH", label: "Menjodohkan", cls: "bg-emerald-50 text-emerald-800 border-emerald-200/80" };
  if (t === "URAIAN") return { code: "URAIAN", label: "Uraian", cls: "bg-teal-50 text-teal-800 border-teal-200/80" };
  return { code: t, label: t, cls: "bg-slate-100 text-slate-700 border-slate-200" };
}

export function getProfileInitials(fullName) {
  const parts = String(fullName || "S").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const TEACHER_BIODATA_KEY = storageKey("teacher_biodata_v1");

export function loadAllTeacherExtraProfiles() {
  try {
    const raw = localStorage.getItem(TEACHER_BIODATA_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function getTeacherExtraProfile(profile) {
  if (!profile) return { fotoUrl: "", ttl: "", jenisKelamin: "", pendidikan: "", noHp: "", alamat: "", bio: "" };
  const map = loadAllTeacherExtraProfiles();
  const byId = profile.id ? map[String(profile.id)] : null;
  const byEmail = profile.email ? map[String(profile.email).toLowerCase()] : null;
  const local = byId || byEmail || {};
  return {
    fotoUrl: String(profile.foto_url || profile.avatar_url || local.fotoUrl || "").trim(),
    ttl: String(profile.tempat_tanggal_lahir || profile.ttl || local.ttl || "").trim(),
    jenisKelamin: String(profile.jenis_kelamin || local.jenisKelamin || "").trim(),
    pendidikan: String(profile.pendidikan || local.pendidikan || "").trim(),
    noHp: String(profile.no_hp || local.noHp || "").trim(),
    alamat: String(profile.alamat || local.alamat || "").trim(),
    bio: String(profile.deskripsi || profile.bio || local.bio || "").trim()
  };
}

export function saveTeacherExtraProfile(profileKeyList, extraData) {
  try {
    const map = loadAllTeacherExtraProfiles();
    profileKeyList.filter(Boolean).forEach((k) => {
      map[String(k)] = { ...(map[String(k)] || {}), ...extraData };
    });
    localStorage.setItem(TEACHER_BIODATA_KEY, JSON.stringify(map));
  } catch {}
}

const ASSESSMENT_SCHEDULE_KEY = storageKey("assessment_schedules_v1");

export function loadLocalAssessmentSchedules() {
  try {
    const raw = localStorage.getItem(ASSESSMENT_SCHEDULE_KEY);
    return raw ? JSON.parse(raw) || {} : {};
  } catch {
    return {};
  }
}

export function saveLocalAssessmentSchedule(assessmentId, jadwalMulai, jadwalSelesai) {
  if (!assessmentId) return;
  try {
    const map = loadLocalAssessmentSchedules();
    if (!jadwalMulai && !jadwalSelesai) {
      delete map[String(assessmentId)];
    } else {
      map[String(assessmentId)] = {
        jadwalMulai: jadwalMulai || "",
        jadwalSelesai: jadwalSelesai || ""
      };
    }
    localStorage.setItem(ASSESSMENT_SCHEDULE_KEY, JSON.stringify(map));
  } catch {}
}

export function getAssessmentSchedule(asm) {
  if (!asm) return { hasSchedule: false, startIso: "", endIso: "", startMs: 0, endMs: 0 };
  const localMap = loadLocalAssessmentSchedules();
  const local = asm.id ? localMap[String(asm.id)] : null;
  const startIso = String(asm.jadwal_mulai || local?.jadwalMulai || "").trim();
  const endIso = String(asm.jadwal_selesai || local?.jadwalSelesai || "").trim();
  const startMs = startIso ? new Date(startIso).getTime() : 0;
  const endMs = endIso ? new Date(endIso).getTime() : 0;
  const validStart = Number.isFinite(startMs) && startMs > 0 ? startMs : 0;
  const validEnd = Number.isFinite(endMs) && endMs > 0 ? endMs : 0;
  return {
    hasSchedule: Boolean(validStart || validEnd),
    startIso: validStart ? startIso : "",
    endIso: validEnd ? endIso : "",
    startMs: validStart,
    endMs: validEnd
  };
}

export function getAssessmentEffectiveStatus(asm, nowMs = Date.now()) {
  if (!asm) return { state: "inactive", label: "Nonaktif", openNow: false, hasSchedule: false, startMs: 0, endMs: 0 };
  const sched = getAssessmentSchedule(asm);
  if (!asm.is_active) {
    return { state: "inactive", label: "Nonaktif", openNow: false, ...sched };
  }
  if (!sched.hasSchedule) {
    return { state: "active", label: "Aktif", openNow: true, ...sched };
  }
  if (sched.startMs && nowMs < sched.startMs) {
    return { state: "scheduled", label: "Terjadwal", openNow: false, ...sched };
  }
  if (sched.endMs && nowMs >= sched.endMs) {
    return { state: "expired", label: "Jadwal Berakhir", openNow: false, ...sched };
  }
  return { state: "active", label: "Aktif", openNow: true, ...sched };
}

export function toLocalDateTimeInputValue(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatScheduleShortId(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

const EXTRA_SUBJECT_PALETTE_KEYS = ["indigo", "cyan", "fuchsia", "emerald", "amber"];

/**
 * Pemetaan tema warna khas per Mata Pelajaran (Light & Dark Mode) untuk kartu paket asesmen.
 */
export function getSubjectColorTheme(namaMapel) {
  const raw = String(namaMapel || "").trim().toUpperCase();
  let key = "";

  if (/\bPJOK\b|JASMANI|OLAHRAGA/.test(raw)) {
    key = "sky";
  } else if (/\bPAI(?:BP|BD)?\b|AGAMA\s+ISLAM|BUDI\s+PEKERTI/.test(raw)) {
    key = "lime";
  } else if (/\bBIND\b|BAHASA\s+INDONESIA/.test(raw)) {
    key = "yellow";
  } else if (/\bMTK\b|MATEMATIKA/.test(raw)) {
    key = "violet";
  } else if (/\bIPAS?\b|ALAM\s+DAN\s+SOSIAL|PENGETAHUAN\s+ALAM/.test(raw)) {
    key = "teal";
  } else if (/\bPPKN\b|\bPKN\b|PANCASILA/.test(raw)) {
    key = "rose";
  } else if (/\bBING\b|BAHASA\s+INGGRIS|ENGLISH/.test(raw)) {
    key = "orange";
  } else if (/\bKKA\b|KODING|KECERDASAN\s+ARTIFISIAL|INFORMATIKA/.test(raw)) {
    key = "cyan";
  } else if (/SENI|SBDP/.test(raw)) {
    key = "fuchsia";
  } else if (/ACEH|\bBA\b/.test(raw)) {
    key = "emerald";
  } else {
    let h = 0;
    for (let i = 0; i < raw.length; i++) {
      h = (h * 31 + raw.charCodeAt(i)) >>> 0;
    }
    key = EXTRA_SUBJECT_PALETTE_KEYS[h % EXTRA_SUBJECT_PALETTE_KEYS.length] || "indigo";
  }

  return {
    key,
    cardCls: `sapa-subj-card sapa-subj-${key}`,
    badgeCls: `sapa-subj-badge sapa-subj-badge-${key}`,
    dotCls: `sapa-subj-dot sapa-subj-dot-${key}`
  };
}

/**
 * Normalisasi nilai semester menjadi "ALL", "1", atau "2".
 */
export function normalizeSemesterKey(val) {
  const s = String(val || "").trim().toLowerCase();
  if (!s || s === "all" || s === "semua" || s === "semua semester") return "ALL";
  if (s === "1" || s.includes("ganjil") || /\b1\b/.test(s)) return "1";
  if (s === "2" || s.includes("genap") || /\b2\b/.test(s)) return "2";
  return s;
}

/**
 * Cek apakah nilai semester asesmen cocok dengan filter semester yang dipilih.
 */
export function matchesSemesterFilter(assessmentSemester, selectedFilter) {
  const target = normalizeSemesterKey(selectedFilter);
  if (!target || target === "ALL") return true;
  const asmKey = normalizeSemesterKey(assessmentSemester);
  return asmKey === target;
}

/**
 * Format label semester yang konsisten untuk tampilan UI, pratinjau cetak, dan ekspor dokumen.
 */
export function formatSemesterDisplayLabel(val) {
  const key = normalizeSemesterKey(val);
  if (key === "ALL") return "Semua Semester";
  if (key === "1") return "1 (Ganjil)";
  if (key === "2") return "2 (Genap)";
  return String(val || "").trim() || "Semua Semester";
}

/**
 * Validasi URL gambar/dokumen/tautan: hanya mengizinkan https:, http:, blob:, atau data:image/(jpeg|png|webp);base64,
 */
export function sanitizeUrl(rawUrl, { allowBlob = true } = {}) {
  const raw = String(rawUrl ?? "").replace(/[\u0000-\u001f\u007f]+/g, "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (allowBlob && /^blob:/i.test(raw)) return raw;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
  return "";
}

const SAFE_RICH_HTML_TAGS = new Set([
  "p", "br", "b", "strong", "i", "em", "u", "s", "strike", "sub", "sup",
  "ul", "ol", "li", "blockquote", "pre", "code", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "div", "span", "img", "a"
]);

const FORBIDDEN_RICH_HTML_TAGS = new Set([
  "script", "iframe", "object", "embed", "svg", "math", "form", "input", "button",
  "textarea", "select", "option", "meta", "link", "base", "style", "noscript", "template"
]);

/**
 * Sanitasi HTML rich-text (stimulus/pertanyaan) menggunakan DOMParser dengan whitelist tag & atribut aman.
 */
export function sanitizeRichHtml(rawHtml) {
  const str = String(rawHtml ?? "");
  if (!str.trim()) return "";
  if (typeof DOMParser === "undefined") return escapeHtml(str);

  try {
    const doc = new DOMParser().parseFromString(str, "text/html");
    const cleanNode = (node) => {
      const children = Array.from(node.childNodes || []);
      for (const child of children) {
        if (child.nodeType === 8) {
          child.remove();
          continue;
        }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName.toLowerCase();
        if (FORBIDDEN_RICH_HTML_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        if (!SAFE_RICH_HTML_TAGS.has(tag)) {
          cleanNode(child);
          const frag = doc.createDocumentFragment();
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.replaceWith(frag);
          continue;
        }

        const attrs = Array.from(child.attributes || []);
        for (const attr of attrs) {
          const name = attr.name.toLowerCase();
          const val = attr.value;
          if (name.startsWith("on") || name === "srcdoc" || name === "formaction") {
            child.removeAttribute(attr.name);
            continue;
          }
          if (name === "href") {
            const safeHref = sanitizeUrl(val, { allowBlob: false });
            if (!safeHref) {
              child.removeAttribute("href");
            } else {
              child.setAttribute("href", safeHref);
              child.setAttribute("rel", "noopener noreferrer");
            }
            continue;
          }
          if (name === "src") {
            const safeSrc = sanitizeUrl(val);
            if (!safeSrc) child.removeAttribute("src");
            else child.setAttribute("src", safeSrc);
            continue;
          }
          if (name === "style") {
            if (/(expression\s*\(|url\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:)/i.test(val)) {
              child.removeAttribute("style");
            } else {
              const safeProps = val
                .split(";")
                .map((s) => s.trim())
                .filter((s) => /^(color|background-color|text-align|font-weight|font-style|text-decoration|vertical-align)\s*:/i.test(s));
              if (safeProps.length) child.setAttribute("style", safeProps.join("; "));
              else child.removeAttribute("style");
            }
            continue;
          }
          if (
            !["alt", "title", "colspan", "rowspan", "align", "target"].includes(name)
          ) {
            child.removeAttribute(attr.name);
          } else if (name === "target" && val === "_blank") {
            child.setAttribute("rel", "noopener noreferrer");
          }
        }
        cleanNode(child);
      }
    };
    cleanNode(doc.body);
    return doc.body.innerHTML;
  } catch (_) {
    return escapeHtml(str);
  }
}
