import { SUPABASE_URL, SUPABASE_ANON_KEY, IS_PREVIEW } from "./config.js";

let _supabaseClient = null;

/**
 * Menginisialisasi dan mengembalikan instance Supabase Client.
 * Mengembalikan null apabila IS_PREVIEW = true atau SDK belum termuat.
 */
export function getSupabaseClient() {
  if (IS_PREVIEW) return null;
  if (_supabaseClient) return _supabaseClient;

  const resolvedUrl =
    window.SAPA_SUPABASE_URL || localStorage.getItem("sapa_supabase_url") || SUPABASE_URL;
  const resolvedKey =
    window.SAPA_SUPABASE_ANON_KEY || localStorage.getItem("sapa_supabase_key") || SUPABASE_ANON_KEY;

  try {
    if (window.supabase && typeof window.supabase.createClient === "function" && resolvedUrl && resolvedKey) {
      _supabaseClient = window.supabase.createClient(resolvedUrl, resolvedKey);
    }
  } catch (err) {
    console.warn("Supabase initialization warning:", err);
  }
  return _supabaseClient;
}

/**
 * Mendaftarkan Service Worker dinamis via Blob untuk dukungan PWA 1-file/static.
 */
export function registerDynamicServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const swCode = `
      const CACHE_NAME = 'sapa-pwa-v1';
      self.addEventListener('install', (event) => {
        self.skipWaiting();
      });
      self.addEventListener('activate', (event) => {
        event.waitUntil(self.clients.claim());
      });
      self.addEventListener('fetch', (event) => {
        // Network-first agar data Supabase dan aset selalu mutakhir
        if (event.request.method !== 'GET') return;
        event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
      });
    `;
    const blob = new Blob([swCode], { type: "application/javascript" });
    const swUrl = URL.createObjectURL(blob);
    navigator.serviceWorker.register(swUrl).catch(() => {});
  } catch (_) {}
}
