import { COPYRIGHT_TEXT } from "../lib/config.js";
import { escapeHtml, renderSapaLogoBadge } from "../utils/formatters.js";

export function renderAboutSapaPage() {
  const functions = [
    "Mengelola data identitas sekolah, kelas, mata pelajaran, guru, dan murid secara terintegrasi.",
    "Mendukung pengelolaan administrasi guru dan pembagian tugas mengajar.",
    "Mengatur Kriteria Ketercapaian Tujuan Pembelajaran (KKTP) berdasarkan kelas dan mata pelajaran.",
    "Menyediakan fasilitas pengelolaan bank soal dan pembuatan paket asesmen.",
    "Mendukung pelaksanaan asesmen berbasis komputer dengan sistem penyimpanan hasil pengerjaan.",
    "Mengelola absensi dan rekapitulasi kehadiran murid.",
    "Memantau pelaksanaan asesmen melalui fasilitas monitoring.",
    "Mengolah dan merekap nilai Sumatif Lingkup Materi, Sumatif Tengah Semester, Sumatif Akhir Semester, dan asesmen lainnya.",
    "Mengintegrasikan nilai asesmen dan nilai guru dalam penyusunan Laporan Hasil Belajar Murid.",
    "Menyediakan fasilitas pratinjau, pencetakan, dan ekspor dokumen administrasi serta hasil belajar."
  ];

  const benefits = [
    "Mempermudah sekolah dalam mengelola administrasi pendidikan secara terpusat dan terstruktur.",
    "Membantu guru melaksanakan administrasi pembelajaran dan penilaian secara lebih praktis.",
    "Meningkatkan ketelitian dan konsistensi dalam pengolahan serta rekapitulasi nilai.",
    "Mempercepat penyusunan laporan hasil belajar murid.",
    "Mendukung transparansi pengelolaan data dan hasil asesmen.",
    "Mengurangi pekerjaan administrasi yang berulang melalui integrasi dan otomatisasi data.",
    "Memudahkan pemantauan kegiatan pembelajaran dan pelaksanaan asesmen.",
    "Mendukung pengambilan keputusan sekolah berdasarkan data pendidikan yang lebih tertata."
  ];

  return `
    <div class="space-y-6">
      <section class="rounded-3xl bg-gradient-to-br from-[#0B192C] via-[#102542] to-[#17355E] text-white p-6 sm:p-8 shadow-md border border-blue-900/50 space-y-4">
        <div class="flex items-center gap-4">
          ${renderSapaLogoBadge("w-14 h-14")}
          <div>
            <h2 class="text-xl sm:text-2xl font-extrabold tracking-tight">SAPA — Sistem Administrasi Pembelajaran dan Asesmen</h2>
          </div>
        </div>
        <div class="space-y-3 text-xs sm:text-sm text-blue-100/95 leading-relaxed max-w-4xl">
          <p>
            SAPA (Sistem Administrasi Pembelajaran dan Asesmen) merupakan aplikasi berbasis web yang dikembangkan untuk mendukung pengelolaan administrasi pendidikan, pelaksanaan asesmen, serta pengolahan hasil belajar murid secara terintegrasi.
          </p>
          <p>
            Dirancang untuk membantu sekolah dan guru dalam mengelola berbagai kebutuhan administrasi dan evaluasi pembelajaran, SAPA menghadirkan sistem pengelolaan data yang lebih terstruktur, efisien, akurat, dan mudah diakses sesuai kewenangan pengguna.
          </p>
          <p>
            Melalui integrasi data sekolah, guru, murid, mata pelajaran, asesmen, kehadiran, dan pengolahan nilai, SAPA diharapkan menjadi sarana pendukung transformasi administrasi dan evaluasi pembelajaran di satuan pendidikan.
          </p>
        </div>
      </section>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-4 sapa-card-3d">
          <h3 class="text-base font-extrabold text-[#0B192C] flex items-center gap-2">
            <i data-lucide="layers" class="w-5 h-5 text-[#2563EB]"></i>
            <span>Fungsi dan Kegunaan SAPA</span>
          </h3>
          <ol class="space-y-2 text-xs sm:text-sm text-slate-700 list-decimal pl-5">
            ${functions.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
          </ol>
        </section>

        <section class="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-4 sapa-card-3d flex flex-col justify-between">
          <div class="space-y-4">
            <h3 class="text-base font-extrabold text-[#0B192C] flex items-center gap-2">
              <i data-lucide="check-circle-2" class="w-5 h-5 text-emerald-600"></i>
              <span>Manfaat SAPA</span>
            </h3>
            <ul class="space-y-2.5 text-xs sm:text-sm text-slate-700">
              ${benefits
                .map(
                  (b) => `
                <li class="flex items-start gap-2.5">
                  <span class="w-2 h-2 rounded-full bg-[#2563EB] mt-1.5 shrink-0"></span>
                  <span>${escapeHtml(b)}</span>
                </li>`
                )
                .join("")}
            </ul>
          </div>

          <div class="pt-4 mt-4 border-t border-slate-100 flex items-center justify-between text-xs">
            <span class="font-bold text-slate-500">Identitas Pemilik</span>
            <span class="font-extrabold text-[#0B192C]">${escapeHtml(COPYRIGHT_TEXT)}</span>
          </div>
        </section>
      </div>
    </div>
  `;
}
