import { storageKey } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state } from "../state/store.js";
import { getTodayIso, formatIndonesianFullDate } from "../utils/formatters.js";

export function getDefaultPrintIdentityForProfile(prof) {
  const school = state.settings.school || {};
  const jg = String(prof?.jenis_guru || "Guru").trim();
  const kls = String(prof?.kelas_ampuhan || "").trim();
  const jabatanDefault = jg.toUpperCase() === "GURU KELAS" && kls ? `Guru ${kls}` : jg || "Guru";
  return {
    mengetahuiLabel: "Mengetahui,",
    jabatanKepsek: "Kepala Sekolah",
    namaKepsek: school.namaKepsek || "",
    nipKepsek: school.nipKepsek || "",
    tempatCetak: school.schoolCity || "Banda Aceh",
    tanggalCetakIso: getTodayIso(),
    jabatanGuru: jabatanDefault,
    namaGuru: prof?.nama_lengkap || "",
    nipGuru: prof?.nip || ""
  };
}

export function loadUserPrintIdentityFromStorageOrProfile(prof) {
  const defaults = getDefaultPrintIdentityForProfile(prof);
  if (!prof) return defaults;
  try {
    if (prof.print_identity_json && typeof prof.print_identity_json === "object") {
      return { ...defaults, ...prof.print_identity_json };
    }
    const raw = localStorage.getItem(storageKey(`print_identity_${prof.id || prof.email}`));
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch (_) {}
  return defaults;
}

export async function saveUserPrintIdentity(payload) {
  const prof = state.session?.profile;
  if (!prof) return;
  const merged = { ...getDefaultPrintIdentityForProfile(prof), ...payload };
  state.settings.printIdentity = merged;
  localStorage.setItem(storageKey(`print_identity_${prof.id || prof.email}`), JSON.stringify(merged));
  const supabaseClient = getSupabaseClient();
  if (supabaseClient && prof.id) {
    try {
      await supabaseClient.from("profiles").update({ print_identity_json: merged }).eq("id", prof.id);
    } catch (_) {}
  }
}

export async function resetUserPrintIdentityToDefault() {
  const prof = state.session?.profile;
  if (!prof) return;
  const def = getDefaultPrintIdentityForProfile(prof);
  state.settings.printIdentity = def;
  localStorage.removeItem(storageKey(`print_identity_${prof.id || prof.email}`));
  const supabaseClient = getSupabaseClient();
  if (supabaseClient && prof.id) {
    try {
      await supabaseClient.from("profiles").update({ print_identity_json: null }).eq("id", prof.id);
    } catch (_) {}
  }
}

export function getResolvedPrintSignatureContext(_docType, _params, fallbackKelas = "") {
  const prof = state.session?.profile;
  const pi = state.settings.printIdentity || loadUserPrintIdentityFromStorageOrProfile(prof);
  const school = state.settings.school || {};
  const tglFormatted = pi.tanggalCetakIso
    ? formatIndonesianFullDate(pi.tanggalCetakIso)
    : formatIndonesianFullDate(new Date());

  let jabGuru = pi.jabatanGuru || "Guru";
  if (fallbackKelas && String(prof?.jenis_guru || "").toUpperCase() === "GURU KELAS" && !state.settings.printIdentity) {
    jabGuru = `Guru ${fallbackKelas}`;
  }

  return {
    mengetahuiLabel: pi.mengetahuiLabel || "Mengetahui,",
    jabatanKepsek: pi.jabatanKepsek || "Kepala Sekolah",
    namaKepsek: pi.namaKepsek || school.namaKepsek || "",
    nipKepsek: pi.nipKepsek || school.nipKepsek || "",
    tempatCetak: pi.tempatCetak || school.schoolCity || "Banda Aceh",
    tanggalFormatted: tglFormatted,
    jabatanGuru: jabGuru,
    namaGuru: pi.namaGuru || prof?.nama_lengkap || "",
    nipGuru: pi.nipGuru || prof?.nip || ""
  };
}
