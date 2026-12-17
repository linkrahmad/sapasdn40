import { SUPABASE_URL, SUPABASE_ANON_KEY, IS_PREVIEW } from "./config.js";

let _supabaseClient = null;

/**
 * Menginisialisasi dan mengembalikan instance Supabase Client.
 * Mengembalikan null apabila IS_PREVIEW = true atau SDK belum termuat.
 */
export function getSupabaseClient() {
  if (IS_PREVIEW) return null;
  if (_supabaseClient) return _supabaseClient;

  try {
    if (window.supabase && typeof window.supabase.createClient === "function" && SUPABASE_URL && SUPABASE_ANON_KEY) {
      _supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
  } catch (err) {
    console.warn("Supabase initialization warning:", err);
  }
  return _supabaseClient;
}

/**
 * Registrasi Service Worker via Blob dinonaktifkan demi keamanan dan stabilitas.
 */
export function registerDynamicServiceWorker() {
  // Dinonaktifkan: registrasi Blob SW tidak didukung oleh standar browser & tidak diperlukan.
}
