import { escapeHtml } from "./formatters.js";

/**
 * Single Source of Truth tema warna & ikon "card ilkhoeri" per Mata Pelajaran.
 * Dipakai bersama di Bank Soal & Ujian (4 submenu) dan Portal Murid (Daftar Asesmen Aktif).
 */

const SUBJECT_THEMES = {
  PAIBD: {
    code: "PAIBD",
    watermark: "PA",
    accent: "#059669",
    glowA: "#10B981",
    glowB: "#6EE7B7",
    badgeFg: "#065F46",
    badgeBg: "#D1FAE5",
    btnBg: "#047857",
    btnDarkBg: "#059669",
    grad1: "linear-gradient(135deg, #059669, #10B981)",
    grad2: "linear-gradient(135deg, #10B981, #34D399)",
    grad3: "linear-gradient(135deg, #047857, #6EE7B7)",
    darkBadgeFg: "#6EE7B7",
    darkBadgeBg: "#18362E"
  },
  PJOK: {
    code: "PJOK",
    watermark: "PJ",
    accent: "#2563EB",
    glowA: "#3B82F6",
    glowB: "#93C5FD",
    badgeFg: "#1E40AF",
    badgeBg: "#DBEAFE",
    btnBg: "#1D4ED8",
    btnDarkBg: "#2563EB",
    grad1: "linear-gradient(135deg, #2563EB, #3B82F6)",
    grad2: "linear-gradient(135deg, #3B82F6, #60A5FA)",
    grad3: "linear-gradient(135deg, #1D4ED8, #93C5FD)",
    darkBadgeFg: "#93C5FD",
    darkBadgeBg: "#202A45"
  },
  IPAS: {
    code: "IPAS",
    watermark: "IP",
    accent: "#0891B2",
    glowA: "#06B6D4",
    glowB: "#67E8F9",
    badgeFg: "#155E75",
    badgeBg: "#CFFAFE",
    btnBg: "#0E7490",
    btnDarkBg: "#0891B2",
    grad1: "linear-gradient(135deg, #0891B2, #06B6D4)",
    grad2: "linear-gradient(135deg, #06B6D4, #22D3EE)",
    grad3: "linear-gradient(135deg, #0E7490, #67E8F9)",
    darkBadgeFg: "#67E8F9",
    darkBadgeBg: "#1D3037"
  },
  MTK: {
    code: "MTK",
    watermark: "MT",
    accent: "#4F46E5",
    glowA: "#6366F1",
    glowB: "#A5B4FC",
    badgeFg: "#3730A3",
    badgeBg: "#E0E7FF",
    btnBg: "#4338CA",
    btnDarkBg: "#4F46E5",
    grad1: "linear-gradient(135deg, #4F46E5, #6366F1)",
    grad2: "linear-gradient(135deg, #6366F1, #818CF8)",
    grad3: "linear-gradient(135deg, #4338CA, #A5B4FC)",
    darkBadgeFg: "#A5B4FC",
    darkBadgeBg: "#262542"
  },
  BIND: {
    code: "BIND",
    watermark: "BI",
    accent: "#E11D48",
    glowA: "#F43F5E",
    glowB: "#FDA4AF",
    badgeFg: "#9F1239",
    badgeBg: "#FFE4E6",
    btnBg: "#BE123C",
    btnDarkBg: "#E11D48",
    grad1: "linear-gradient(135deg, #E11D48, #F43F5E)",
    grad2: "linear-gradient(135deg, #F43F5E, #FB7185)",
    grad3: "linear-gradient(135deg, #BE123C, #FDA4AF)",
    darkBadgeFg: "#FDA4AF",
    darkBadgeBg: "#441C28"
  },
  PP: {
    code: "PP",
    watermark: "PP",
    accent: "#EA580C",
    glowA: "#F97316",
    glowB: "#FDBA74",
    badgeFg: "#9A3412",
    badgeBg: "#FFEDD5",
    btnBg: "#C2410C",
    btnDarkBg: "#EA580C",
    grad1: "linear-gradient(135deg, #EA580C, #F97316)",
    grad2: "linear-gradient(135deg, #F97316, #FB923C)",
    grad3: "linear-gradient(135deg, #C2410C, #FDBA74)",
    darkBadgeFg: "#FDBA74",
    darkBadgeBg: "#40251C"
  },
  SR: {
    code: "SR",
    watermark: "SR",
    accent: "#C026D3",
    glowA: "#D946EF",
    glowB: "#F0ABFC",
    badgeFg: "#86198F",
    badgeBg: "#FAE8FF",
    btnBg: "#A21CAF",
    btnDarkBg: "#C026D3",
    grad1: "linear-gradient(135deg, #C026D3, #D946EF)",
    grad2: "linear-gradient(135deg, #D946EF, #E879F9)",
    grad3: "linear-gradient(135deg, #A21CAF, #F0ABFC)",
    darkBadgeFg: "#F0ABFC",
    darkBadgeBg: "#3C1F3E"
  },
  BING: {
    code: "BING",
    watermark: "EN",
    accent: "#CA8A04",
    glowA: "#EAB308",
    glowB: "#FDE047",
    badgeFg: "#854D0E",
    badgeBg: "#FEF9C3",
    btnBg: "#A16207",
    btnDarkBg: "#CA8A04",
    grad1: "linear-gradient(135deg, #CA8A04, #EAB308)",
    grad2: "linear-gradient(135deg, #EAB308, #FACC15)",
    grad3: "linear-gradient(135deg, #A16207, #FDE047)",
    darkBadgeFg: "#FDE047",
    darkBadgeBg: "#3C2B1C"
  },
  BA: {
    code: "BA",
    watermark: "BA",
    accent: "#65A30D",
    glowA: "#84CC16",
    glowB: "#BEF264",
    badgeFg: "#3F6212",
    badgeBg: "#ECFCCB",
    btnBg: "#4D7C0F",
    btnDarkBg: "#65A30D",
    grad1: "linear-gradient(135deg, #65A30D, #84CC16)",
    grad2: "linear-gradient(135deg, #84CC16, #A3E635)",
    grad3: "linear-gradient(135deg, #4D7C0F, #BEF264)",
    darkBadgeFg: "#BEF264",
    darkBadgeBg: "#28321D"
  },
  KKA: {
    code: "KKA",
    watermark: "KK",
    accent: "#475569",
    glowA: "#64748B",
    glowB: "#CBD5E1",
    badgeFg: "#334155",
    badgeBg: "#E2E8F0",
    btnBg: "#334155",
    btnDarkBg: "#475569",
    grad1: "linear-gradient(135deg, #475569, #64748B)",
    grad2: "linear-gradient(135deg, #64748B, #94A3B8)",
    grad3: "linear-gradient(135deg, #334155, #CBD5E1)",
    darkBadgeFg: "#CBD5E1",
    darkBadgeBg: "#272C33"
  }
};

const CUSTOM_FALLBACK_PALETTES = [
  {
    accent: "#7C3AED",
    glowA: "#8B5CF6",
    glowB: "#C4B5FD",
    badgeFg: "#5B21B6",
    badgeBg: "#EDE9FE",
    btnBg: "#6D28D9",
    btnDarkBg: "#7C3AED",
    grad1: "linear-gradient(135deg, #7C3AED, #8B5CF6)",
    grad2: "linear-gradient(135deg, #8B5CF6, #A78BFA)",
    grad3: "linear-gradient(135deg, #6D28D9, #C4B5FD)",
    darkBadgeFg: "#C4B5FD",
    darkBadgeBg: "#2E214B"
  },
  {
    accent: "#0D9488",
    glowA: "#14B8A6",
    glowB: "#5EEAD4",
    badgeFg: "#115E59",
    badgeBg: "#CCFBF1",
    btnBg: "#0F766E",
    btnDarkBg: "#0D9488",
    grad1: "linear-gradient(135deg, #0D9488, #14B8A6)",
    grad2: "linear-gradient(135deg, #14B8A6, #2DD4BF)",
    grad3: "linear-gradient(135deg, #0F766E, #5EEAD4)",
    darkBadgeFg: "#5EEAD4",
    darkBadgeBg: "#183634"
  },
  {
    accent: "#DB2777",
    glowA: "#EC4899",
    glowB: "#F9A8D4",
    badgeFg: "#9D174D",
    badgeBg: "#FCE7F3",
    btnBg: "#BE185D",
    btnDarkBg: "#DB2777",
    grad1: "linear-gradient(135deg, #DB2777, #EC4899)",
    grad2: "linear-gradient(135deg, #EC4899, #F472B6)",
    grad3: "linear-gradient(135deg, #BE185D, #F9A8D4)",
    darkBadgeFg: "#F9A8D4",
    darkBadgeBg: "#421B31"
  },
  {
    accent: "#0284C7",
    glowA: "#0EA5E9",
    glowB: "#7DD3FC",
    badgeFg: "#075985",
    badgeBg: "#E0F2FE",
    btnBg: "#0369A1",
    btnDarkBg: "#0284C7",
    grad1: "linear-gradient(135deg, #0284C7, #0EA5E9)",
    grad2: "linear-gradient(135deg, #0EA5E9, #38BDF8)",
    grad3: "linear-gradient(135deg, #0369A1, #7DD3FC)",
    darkBadgeFg: "#7DD3FC",
    darkBadgeBg: "#1A3245"
  },
  {
    accent: "#D97706",
    glowA: "#F59E0B",
    glowB: "#FCD34D",
    badgeFg: "#92400E",
    badgeBg: "#FEF3C7",
    btnBg: "#B45309",
    btnDarkBg: "#D97706",
    grad1: "linear-gradient(135deg, #D97706, #F59E0B)",
    grad2: "linear-gradient(135deg, #F59E0B, #FBBF24)",
    grad3: "linear-gradient(135deg, #B45309, #FCD34D)",
    darkBadgeFg: "#FCD34D",
    darkBadgeBg: "#3E2B18"
  }
];

function resolveCanonicalSubjectCode(mapelInput, subjectsMaster = []) {
  let raw = String(mapelInput || "").trim();
  if (!raw) return { code: "MAPEL", fullName: "Mata Pelajaran" };

  if (Array.isArray(subjectsMaster) && subjectsMaster.length > 0) {
    const match = subjectsMaster.find(
      (s) =>
        String(s.id || "") === raw ||
        String(s.kode || "").trim().toUpperCase() === raw.toUpperCase() ||
        String(s.nama_mapel || "").trim().toUpperCase() === raw.toUpperCase()
    );
    if (match) {
      raw = String(match.nama_mapel || match.kode || raw).trim();
    }
  }

  const upper = raw.toUpperCase().replace(/\s+/g, " ");

  if (/\bPAI(?:BP|BD)?\b|AGAMA\s+ISLAM|BUDI\s+PEKERTI/.test(upper)) {
    return { code: "PAIBD", fullName: raw };
  }
  if (/\bPJOK\b|JASMANI|OLAHRAGA/.test(upper)) {
    return { code: "PJOK", fullName: raw };
  }
  if (/\bIPAS?\b|ALAM\s+DAN\s+SOSIAL|PENGETAHUAN\s+ALAM/.test(upper)) {
    return { code: "IPAS", fullName: raw };
  }
  if (/\bMTK\b|MATEMATIKA/.test(upper)) {
    return { code: "MTK", fullName: raw };
  }
  if (/\bBIND\b|BAHASA\s+INDONESIA/.test(upper)) {
    return { code: "BIND", fullName: raw };
  }
  if (/\bPP\b|\bPPKN\b|\bPKN\b|PENDIDIKAN\s+PANCASILA|PANCASILA/.test(upper)) {
    return { code: "PP", fullName: raw };
  }
  if (/\bSR\b|SENI|SBDP/.test(upper)) {
    return { code: "SR", fullName: raw };
  }
  if (/\bBING\b|BAHASA\s+INGGRIS|ENGLISH/.test(upper)) {
    return { code: "BING", fullName: raw };
  }
  if (/\bBA\b|BAHASA\s+ACEH|\bACEH\b/.test(upper)) {
    return { code: "BA", fullName: raw };
  }
  if (/\bKKA\b|KODING|KECERDASAN\s+ARTIFISIAL|INFORMATIKA/.test(upper)) {
    return { code: "KKA", fullName: raw };
  }

  const initials = upper
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 5);
  const shortCode = upper.length <= 5 && !upper.includes(" ") ? upper : initials || upper.slice(0, 4);
  return { code: shortCode || "MAPEL", fullName: raw };
}

function deterministicHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Mengembalikan objek tema lengkap & string CSS custom properties untuk kartu paket asesmen.
 */
export function getSubjectCardTheme(mapelInput, subjectsMaster = []) {
  const { code, fullName } = resolveCanonicalSubjectCode(mapelInput, subjectsMaster);
  const preset = SUBJECT_THEMES[code];

  let theme;
  if (preset) {
    theme = { ...preset, fullName };
  } else {
    const hashKey = `${code}:${String(mapelInput || "").trim().toUpperCase()}`;
    const pal = CUSTOM_FALLBACK_PALETTES[deterministicHash(hashKey) % CUSTOM_FALLBACK_PALETTES.length];
    const watermark = code.replace(/[^A-Z0-9]/g, "").slice(0, 2) || "MP";
    theme = {
      code,
      watermark,
      fullName,
      ...pal
    };
  }

  const cssVars = [
    `--mk-accent:${theme.accent}`,
    `--mk-glow-a:${theme.glowA}`,
    `--mk-glow-b:${theme.glowB}`,
    `--mk-badge-fg:${theme.badgeFg}`,
    `--mk-badge-bg:${theme.badgeBg}`,
    `--mk-btn-bg:${theme.btnBg}`,
    `--mk-btn-dark-bg:${theme.btnDarkBg}`,
    `--mk-grad-1:${theme.grad1}`,
    `--mk-grad-2:${theme.grad2}`,
    `--mk-grad-3:${theme.grad3}`,
    `--mk-dark-badge-bg:${theme.darkBadgeBg}`,
    `--mk-dark-badge-fg:${theme.darkBadgeFg}`
  ].join(";");

  return {
    ...theme,
    cssVars
  };
}

/**
 * Render komponen dekorasi "card ilkhoeri" 3-kartu kipas (varian "mini" untuk kartu paket, "hero" untuk banner).
 * Menggunakan <defs> SVG tunggal di root (#sapa-ilkhoeri-grad-full / #sapa-ilkhoeri-grad-half).
 */
export function renderIlkhoeriDeck({ theme, variant = "mini" } = {}) {
  const t = theme || getSubjectCardTheme("PJOK");
  const isHero = variant === "hero";
  const wrapCls = isHero ? "sapa-ilkhoeri-wrap sapa-ilkhoeri-wrap--hero" : "sapa-ilkhoeri-wrap sapa-ilkhoeri-wrap--mini";

  const bookSvg = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16.5a1.5 1.5 0 0 1-1.5 1.5H6.5A2.5 2.5 0 0 1 4 18.5v-13Z" fill="url(#sapa-ilkhoeri-grad-full)"/><path d="M7.5 7.5h8M7.5 11h6" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  const sparkSvg = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.5 14.4 9.6 21.5 12l-7.1 2.4L12 21.5l-2.4-7.1L2.5 12l7.1-2.4L12 2.5Z" fill="url(#sapa-ilkhoeri-grad-half)"/></svg>`;

  return `
    <div class="${wrapCls}" style="${escapeHtml(t.cssVars)}" aria-hidden="true">
      <div class="sapa-ilkhoeri-card">
        <div class="sapa-ilkhoeri-content">
          <span>${escapeHtml(t.watermark)}</span>
        </div>
      </div>
      <div class="sapa-ilkhoeri-card">
        <div class="sapa-ilkhoeri-content">
          ${bookSvg}
        </div>
      </div>
      <div class="sapa-ilkhoeri-card">
        <div class="sapa-ilkhoeri-content">
          ${sparkSvg}
        </div>
      </div>
    </div>
  `;
}

/**
 * Render garis neon ganda pembatas header kartu (.sapa-ilkhoeri-lines).
 */
export function renderIlkhoeriLines() {
  return `
    <div class="sapa-ilkhoeri-lines" aria-hidden="true">
      <div class="sapa-ilkhoeri-line"></div>
      <div class="sapa-ilkhoeri-line"></div>
    </div>
  `;
}
