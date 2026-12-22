// Konfigurasi Supabase, Identitas Sekolah Default, dan Konstanta SAPA
export const IS_PREVIEW = false;

export const SUPABASE_URL = "https://cqdotwuztsidmpubtyik.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_T5hn_QtLKylgEOgW-8P43w_HAG30E16";

export const STORAGE_PREFIX = "sapa_sdn40_";
export const CHANNEL_PREFIX = "sapa-sdn40-";
export const APP_BASE_PATH = "/";

export function appAssetUrl(relativePath) {
  const base = APP_BASE_PATH.endsWith("/") ? APP_BASE_PATH : `${APP_BASE_PATH}/`;
  const clean = String(relativePath || "").replace(/^\/+/, "");
  return `${base}${clean}`;
}

export function storageKey(suffix) {
  return `${STORAGE_PREFIX}${String(suffix || "")}`;
}

export function channelName(suffix) {
  return `${CHANNEL_PREFIX}${String(suffix || "")}`;
}

export const DEFAULT_SCHOOL_IDENTITY = {
  govLine1: "PEMERINTAH KOTA BANDA ACEH",
  govLine2: "DINAS PENDIDIKAN DAN KEBUDAYAAN",
  schoolName: "SD NEGERI 40 BANDA ACEH",
  schoolAddress: "Jl. Nyak Adam Kamil I, Neusu Jaya, Kec. Baiturrahman, Kota Banda Aceh",
  schoolCity: "Banda Aceh",
  maxImageSizeMB: 2,
  namaKepsek: "",
  nipKepsek: "",
  tahunPelajaran: "2026/2027",
  semesterAktif: "GANJIL"
};

export const COPYRIGHT_TEXT = "© 2026 SAPA — Rahmad, S.Pd.";

export const MAX_EXAM_VIOLATIONS = 5;
export const SESSION_TIMEOUT_SECONDS = 120;
export const FORCE_LOGOUT_PREFIX = "__FORCE_LOGOUT__";
export const DEFAULT_MAX_IMAGE_SIZE_MB = 2;
export const QUESTION_IMAGES_BUCKET = "question-images";

export const JENIS_GURU_OPTIONS = [
  "GURU KELAS",
  "GURU PAI",
  "GURU PJOK",
  "GURU BAHASA INGGRIS",
  "GURU BAHASA ACEH",
  "GURU MAPEL LAINNYA"
];

export const JENIS_SUMATIF_OPTIONS = [
  "Sumatif Lingkup Materi",
  "Sumatif Tengah Semester",
  "Sumatif Akhir Semester",
  "Lainnya"
];

export function normalizeJenisSumatif(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "sumatif akhir bab" || s === "sumatif lingkup materi") return "Sumatif Lingkup Materi";
  if (s === "sumatif tengah semester") return "Sumatif Tengah Semester";
  if (s === "sumatif akhir semester") return "Sumatif Akhir Semester";
  if (s === "lainnya") return "Lainnya";
  return raw || "Sumatif Lingkup Materi";
}

export const SUBJECT_OPTIONS = [
  "PENDIDIKAN AGAMA ISLAM",
  "PENDIDIKAN PANCASILA",
  "BAHASA INDONESIA",
  "MATEMATIKA",
  "IPAS",
  "SENI RUPA",
  "SENI MUSIK",
  "PJOK",
  "BAHASA INGGRIS",
  "BAHASA ACEH",
  "KODING DAN KECERDASAN ARTIFISIAL",
  "LAINNYA (ISI MANUAL)"
];

export const QUESTION_TYPES = [
  { code: "PG", label: "Pilihan Ganda" },
  { code: "PGK", label: "Pilihan Ganda Kompleks" },
  { code: "BS", label: "Benar / Salah" },
  { code: "ISIAN", label: "Isian Singkat" },
  { code: "JODOH", label: "Menjodohkan" }
];

export const ADMIN_DOC_TYPES = [
  "CP / Capaian Pembelajaran",
  "TP / Tujuan Pembelajaran",
  "ATP / Silabus",
  "Modul Ajar / RPP",
  "Prota",
  "Promes",
  "Jurnal Mengajar Harian",
  "Kisi-Kisi & Analisis Soal",
  "Jadwal Pelajaran",
  "Kalender Pendidikan",
  "Dokumen Lainnya"
];

export const ADMIN_DOC_STATUSES = ["Draft", "Lengkap", "Revisi"];
