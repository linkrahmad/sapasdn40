import { COPYRIGHT_TEXT } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state, triggerRender } from "../state/store.js";
import { escapeHtml, renderSapaLogoBadge, showToast } from "../utils/formatters.js";
import { handleStaffLogin, handleStudentLogin } from "../services/authService.js";

function isLoginConnected() {
  const browserOnline = typeof navigator === "undefined" ? true : navigator.onLine;
  return browserOnline && state.isOnline && state.serverConnected;
}

function updateLoginConnectionDOM() {
  const el = document.getElementById("sapa-login-conn-indicator");
  if (!el) return;
  const connected = isLoginConnected();
  el.className = `inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
    connected ? "text-emerald-600" : "text-red-600"
  }`;
  el.innerHTML = `
    <span class="w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-red-500 animate-pulse"}"></span>
    <span>${connected ? "Terhubung" : "Tidak Terhubung"}</span>
  `;
}

function renderLoginHeroIllustrationSvg() {
  return `
    <svg viewBox="0 0 460 220" class="w-full max-w-[420px] mx-auto h-auto drop-shadow-xl" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="28" y="18" width="404" height="184" rx="22" fill="rgba(255,255,255,0.07)" stroke="rgba(147,197,253,0.28)" stroke-width="1.5"/>
      <rect x="48" y="38" width="220" height="144" rx="14" fill="#0F172A" stroke="#3B82F6" stroke-width="1.5"/>
      <circle cx="64" cy="52" r="4" fill="#F87171"/>
      <circle cx="76" cy="52" r="4" fill="#FBBF24"/>
      <circle cx="88" cy="52" r="4" fill="#34D399"/>
      <rect x="64" y="68" width="120" height="10" rx="5" fill="#60A5FA"/>
      <rect x="64" y="86" width="184" height="8" rx="4" fill="#334155"/>
      <rect x="64" y="102" width="156" height="8" rx="4" fill="#334155"/>
      <rect x="64" y="124" width="84" height="22" rx="8" fill="#2563EB"/>
      <rect x="158" y="124" width="84" height="22" rx="8" fill="#10B981"/>
      <rect x="288" y="38" width="124" height="66" rx="14" fill="rgba(16,185,129,0.16)" stroke="#34D399" stroke-width="1.5"/>
      <text x="304" y="66" fill="#A7F3D0" font-size="11" font-weight="700">KETUNTASAN KKTP</text>
      <text x="304" y="90" fill="#FFFFFF" font-size="22" font-weight="800">100%</text>
      <rect x="288" y="116" width="124" height="66" rx="14" fill="rgba(59,130,246,0.18)" stroke="#60A5FA" stroke-width="1.5"/>
      <text x="304" y="144" fill="#BFDBFE" font-size="11" font-weight="700">CBT FOKUS</text>
      <text x="304" y="168" fill="#FFFFFF" font-size="18" font-weight="800">AKTIF</text>
    </svg>
  `;
}

export function renderLoginPage() {
  const isStaff = state.loginTab === "staff";
  return `
    <div class="min-h-screen w-full bg-gradient-to-br from-slate-200 via-slate-100 to-blue-100/70 flex items-center justify-center p-4 sm:p-6">
      <div class="w-full max-w-[1140px] bg-white rounded-3xl shadow-soft border border-slate-200/90 overflow-hidden grid grid-cols-1 lg:grid-cols-12">

        <!-- PANEL KIRI: IDENTITAS APLIKASI & ILUSTRASI -->
        <div class="lg:col-span-6 bg-gradient-to-br from-[#0B192C] via-blue-950 to-indigo-950 text-white p-6 sm:p-8 flex flex-col justify-between gap-5 relative overflow-hidden sapa-login-panel-left">
          <div class="sapa-aurora-orb sapa-aurora-orb-1 pointer-events-none"></div>
          <div class="sapa-aurora-orb sapa-aurora-orb-2 pointer-events-none"></div>
          <div class="absolute inset-0 opacity-10 pointer-events-none" style="background-image: radial-gradient(#93C5FD 1px, transparent 1px); background-size: 20px 20px;"></div>

          <div class="relative z-10 flex items-center justify-between gap-3 sapa-stagger-1">
            <div class="flex items-center gap-3.5 min-w-0">
              ${renderSapaLogoBadge("w-12 h-12 sm:w-14 sm:h-14")}
              <div class="min-w-0">
                <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight leading-none text-white">SAPA</h1>
                <p class="text-xs sm:text-sm text-blue-200 font-medium mt-1.5">Sistem Administrasi Pembelajaran &amp; Asesmen</p>
              </div>
            </div>

            <div class="sapa-badge-nowrap gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-semibold">
              <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>Server Aktif</span>
            </div>
          </div>

          <div class="relative z-10 space-y-4 my-auto">
            <div class="w-full px-2 sapa-stagger-2">
              ${renderLoginHeroIllustrationSvg()}
            </div>

            <div class="text-center lg:text-left space-y-1.5 sapa-stagger-2">
              <h2 class="text-lg sm:text-xl font-bold text-white leading-snug">
                Kelola Pembelajaran, Optimalkan Asesmen, Pantau Capaian.
              </h2>
              <p class="text-xs sm:text-sm text-blue-200/90 leading-relaxed">
                Platform digital terpadu untuk administrasi sekolah, pengelolaan pembelajaran, asesmen berbasis komputer, serta pemantauan hasil belajar dan ketuntasan KKTP secara real-time.
              </p>
            </div>

            <div class="grid grid-cols-3 gap-2.5 pt-1 sapa-stagger-3">
              <div class="p-3 rounded-2xl bg-white/10 border border-white/15 text-center">
                <div class="text-amber-300 font-bold text-xs sm:text-sm">CBT Fokus</div>
                <div class="text-xs text-blue-100 mt-0.5">Full Screen</div>
              </div>
              <div class="p-3 rounded-2xl bg-white/10 border border-white/15 text-center">
                <div class="text-emerald-300 font-bold text-xs sm:text-sm">Auto-Save</div>
                <div class="text-xs text-blue-100 mt-0.5">Sinkron Cloud</div>
              </div>
              <div class="p-3 rounded-2xl bg-white/10 border border-white/15 text-center">
                <div class="text-sky-300 font-bold text-xs sm:text-sm">Rekap KKTP</div>
                <div class="text-xs text-blue-100 mt-0.5">PDF, DOCX, XLS</div>
              </div>
            </div>
          </div>

          <div class="relative z-10 pt-3 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span class="font-semibold text-amber-300">© 2026 SAPA — Rahmad, S.Pd.</span>
            <span class="text-blue-300/80">Kurikulum Merdeka</span>
          </div>
        </div>

        <!-- PANEL KANAN: FORMULIR AUTENTIKASI PENGGUNA -->
        <div class="lg:col-span-6 bg-white p-6 sm:p-8 lg:p-10 flex flex-col justify-center sapa-login-panel-right">
          <div class="w-full max-w-md mx-auto space-y-6">
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="sapa-badge-nowrap px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold tracking-wide">
                  Autentikasi Pengguna
                </span>
                ${(() => {
                  const connected = isLoginConnected();
                  return `
                    <span id="sapa-login-conn-indicator" class="inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
                      connected ? "text-emerald-600" : "text-red-600"
                    }">
                      <span class="w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-red-500 animate-pulse"}"></span>
                      <span>${connected ? "Terhubung" : "Tidak Terhubung"}</span>
                    </span>
                  `;
                })()}
              </div>
              <h2 class="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight pt-1">
                Masuk ke Aplikasi SAPA
              </h2>
              <p class="text-sm text-slate-500 leading-relaxed">
                Pilih jenis akses masuk di bawah ini sesuai dengan peran Anda.
              </p>
            </div>

            <div class="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-slate-100 border border-slate-200/80" role="tablist" aria-label="Pilih Peran Login">
              <button type="button" id="tab-login-staff" role="tab" aria-selected="${isStaff ? "true" : "false"}"
                class="min-h-[44px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition ${
                  isStaff
                    ? "bg-[#2563EB] text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
                }">
                <i data-lucide="shield-check" class="w-4 h-4 shrink-0"></i>
                <span>Admin / Guru</span>
              </button>

              <button type="button" id="tab-login-student" role="tab" aria-selected="${!isStaff ? "true" : "false"}"
                class="min-h-[44px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition ${
                  !isStaff
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
                }">
                <i data-lucide="graduation-cap" class="w-4 h-4 shrink-0"></i>
                <span>Portal Murid</span>
              </button>
            </div>

            ${
              isStaff
                ? `
              <form id="form-staff-login" class="space-y-4 sapa-tab-panel-enter">
                <div class="p-3.5 rounded-2xl bg-blue-50/80 border border-blue-100 text-xs text-blue-900 leading-relaxed flex items-start gap-2.5 sapa-login-info-box">
                  <i data-lucide="info" class="w-4 h-4 text-blue-600 shrink-0 mt-0.5"></i>
                  <span>Sistem otomatis mengenali peran <strong class="font-semibold">Administrator</strong> atau <strong class="font-semibold">Guru</strong> berdasarkan akun Email / NIP yang Anda masukkan.</span>
                </div>

                <div>
                  <label for="input-staff-email" class="block text-xs font-semibold text-slate-700 mb-1.5">
                    Email atau NIP
                  </label>
                  <div class="relative">
                    <span class="absolute inset-y-0 left-3.5 flex items-center text-slate-400">
                      <i data-lucide="mail" class="w-4 h-4"></i>
                    </span>
                    <input type="text" id="input-staff-email" required autocomplete="username"
                      placeholder="Contoh: sd40bna@gmail.com atau NIP"
                      class="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#2563EB] focus:ring-4 focus:ring-blue-500/10 text-sm text-slate-900 outline-none transition" />
                  </div>
                </div>

                <div>
                  <label for="input-staff-password" class="block text-xs font-semibold text-slate-700 mb-1.5">
                    Kata Sandi
                  </label>
                  <div class="relative">
                    <span class="absolute inset-y-0 left-3.5 flex items-center text-slate-400">
                      <i data-lucide="lock" class="w-4 h-4"></i>
                    </span>
                    <input type="${state.showStaffPassword ? "text" : "password"}" id="input-staff-password" required autocomplete="current-password"
                      placeholder="Masukkan kata sandi"
                      class="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#2563EB] focus:ring-4 focus:ring-blue-500/10 text-sm text-slate-900 outline-none transition" />
                    <button type="button" id="btn-toggle-staff-pw" aria-label="Tampilkan Kata Sandi"
                      class="absolute inset-y-0 right-2.5 px-2 flex items-center text-slate-400 hover:text-slate-700">
                      <i data-lucide="${state.showStaffPassword ? "eye-off" : "eye"}" class="w-4 h-4"></i>
                    </button>
                  </div>
                  <div class="flex justify-end pt-1.5">
                    <button type="button" id="btn-forgot-password"
                      class="text-xs font-semibold text-[#2563EB] hover:text-blue-800 hover:underline transition cursor-pointer">
                      Lupa Password?
                    </button>
                  </div>
                </div>

                <div id="sapa-forgot-pw-banner" class="hidden p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium leading-relaxed items-start gap-2">
                  <i data-lucide="alert-circle" class="w-4 h-4 text-amber-600 shrink-0 mt-0.5"></i>
                  <span>Lupa kata sandi? Harap hubungi Admin untuk melakukan reset password akun Anda</span>
                </div>

                <button type="submit" ${state.loading ? "disabled" : ""}
                  class="w-full min-h-[46px] py-3 px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm shadow-md shadow-blue-600/20 flex items-center justify-center gap-2 transition">
                  ${
                    state.loading
                      ? `<span>Memverifikasi Akun...</span>`
                      : `<i data-lucide="log-in" class="w-4 h-4"></i><span>Masuk sebagai Admin / Guru</span>`
                  }
                </button>
              </form>
            `
                : `
              <form id="form-student-login" class="space-y-4 sapa-tab-panel-enter">
                <div class="p-3.5 rounded-2xl bg-emerald-50/90 border border-emerald-100 text-xs text-emerald-900 leading-relaxed flex items-start gap-2.5">
                  <i data-lucide="key-round" class="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"></i>
                  <span>Masukkan <strong class="font-semibold">Kode TOKEN</strong> yang tertera pada kartu peserta asesmen atau yang dibagikan oleh wali kelas Anda.</span>
                </div>

                <div>
                  <label for="input-student-token" class="block text-xs font-semibold text-slate-700 mb-1.5">
                    Kode TOKEN Peserta Ujian
                  </label>
                  <div class="relative">
                    <span class="absolute inset-y-0 left-3.5 flex items-center text-slate-400">
                      <i data-lucide="hash" class="w-4 h-4"></i>
                    </span>
                    <input type="text" id="input-student-token" required autocomplete="off"
                      placeholder="Contoh: SP4A1B2"
                      class="w-full min-h-[46px] pl-10 pr-4 py-3 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-emerald-600 focus:ring-4 focus:ring-emerald-500/10 text-base font-bold tracking-widest uppercase text-slate-900 outline-none transition" />
                  </div>
                </div>

                <button type="submit" ${state.loading ? "disabled" : ""}
                  class="w-full min-h-[46px] py-3 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2 transition">
                  ${
                    state.loading
                      ? `<span>Memeriksa Kode TOKEN...</span>`
                      : `<i data-lucide="arrow-right-circle" class="w-4 h-4"></i><span>Masuk ke Portal Murid</span>`
                  }
                </button>
              </form>
            `
            }
          </div>
        </div>

      </div>
    </div>
  `;
}

export function bindLoginEvents() {
  const probeServerConnectivity = async () => {
    const browserOnline = typeof navigator === "undefined" ? true : navigator.onLine;
    state.isOnline = browserOnline;
    if (!browserOnline) {
      state.serverConnected = false;
      updateLoginConnectionDOM();
      return;
    }
    try {
      const supabaseClient = getSupabaseClient();
      if (supabaseClient) {
        const { error } = await supabaseClient.from("classes").select("id").limit(1);
        state.serverConnected = !error || !/fetch|network|offline|timeout/i.test(String(error?.message || ""));
      } else {
        state.serverConnected = false;
      }
    } catch (_) {
      state.serverConnected = false;
    }
    updateLoginConnectionDOM();
  };

  window.removeEventListener("online", window.__sapaLoginOnlineHandler);
  window.removeEventListener("offline", window.__sapaLoginOfflineHandler);
  window.__sapaLoginOnlineHandler = () => {
    state.isOnline = true;
    probeServerConnectivity();
  };
  window.__sapaLoginOfflineHandler = () => {
    state.isOnline = false;
    state.serverConnected = false;
    updateLoginConnectionDOM();
  };
  window.addEventListener("online", window.__sapaLoginOnlineHandler);
  window.addEventListener("offline", window.__sapaLoginOfflineHandler);
  probeServerConnectivity();

  document.getElementById("btn-forgot-password")?.addEventListener("click", () => {
    const msg = "Lupa kata sandi? Harap hubungi Admin untuk melakukan reset password akun Anda";
    showToast(msg, "warning");
    const banner = document.getElementById("sapa-forgot-pw-banner");
    if (banner) {
      banner.classList.remove("hidden");
      banner.classList.add("flex");
    }
  });

  document.getElementById("tab-login-staff")?.addEventListener("click", () => {
    state.loginTab = "staff";
    triggerRender();
  });
  document.getElementById("tab-login-student")?.addEventListener("click", () => {
    state.loginTab = "student";
    triggerRender();
  });
  document.getElementById("btn-toggle-staff-pw")?.addEventListener("click", () => {
    state.showStaffPassword = !state.showStaffPassword;
    triggerRender();
  });
  document.getElementById("form-staff-login")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const idVal = document.getElementById("input-staff-email")?.value;
    const pwVal = document.getElementById("input-staff-password")?.value;
    handleStaffLogin(idVal, pwVal);
  });
  document.getElementById("form-student-login")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const tkVal = document.getElementById("input-student-token")?.value;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } catch (_) {}
    await handleStudentLogin(tkVal);
  });
}
