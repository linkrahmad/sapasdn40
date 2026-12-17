-- ============================================================================
-- SAPA — Skema SQL Lengkap & Aditif (Idempoten & Non-Destruktif)
-- Aman dijalankan pada database Supabase baru MAUPUN yang sudah berjalan.
-- Tidak menghapus atau merusak tabel, kolom, atau data yang sudah ada.
-- ============================================================================

BEGIN;

-- 1. Pastikan seluruh tabel dasar tersedia (CREATE TABLE IF NOT EXISTS)
CREATE TABLE IF NOT EXISTS public.classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nama_kelas TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nama_mapel TEXT NOT NULL,
  kode_mapel TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nama_lengkap TEXT NOT NULL,
  jenis_kelamin TEXT DEFAULT 'L',
  kelas TEXT NOT NULL DEFAULT '',
  token TEXT NOT NULL DEFAULT '',
  access_code TEXT DEFAULT '',
  foto_url TEXT DEFAULT '',
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  active_session_id TEXT,
  active_device_info TEXT,
  last_active_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nama_lengkap TEXT NOT NULL,
  email TEXT NOT NULL,
  nip TEXT DEFAULT '',
  password_plain TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'guru',
  jenis_guru TEXT DEFAULT 'GURU KELAS',
  kelas_ampuhan TEXT DEFAULT 'Semua Kelas',
  mapel_ampuhan JSONB DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'Aktif',
  avatar_url TEXT DEFAULT '',
  foto_url TEXT DEFAULT '',
  print_identity_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  judul TEXT NOT NULL,
  mata_pelajaran TEXT NOT NULL DEFAULT '',
  jenis_sumatif TEXT DEFAULT 'Sumatif Akhir Bab',
  kelas_target TEXT DEFAULT 'Semua Kelas',
  semester TEXT DEFAULT '1 (Ganjil)',
  tahun_pelajaran TEXT DEFAULT '2026/2027',
  durasi INTEGER NOT NULL DEFAULT 60,
  kktp INTEGER NOT NULL DEFAULT 75,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  jadwal_mulai TIMESTAMPTZ,
  jadwal_selesai TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL,
  urutan INTEGER NOT NULL DEFAULT 1,
  tipe TEXT NOT NULL DEFAULT 'PG',
  stimulus_bacaan TEXT DEFAULT '',
  stimulus_img_url TEXT DEFAULT '',
  pertanyaan TEXT NOT NULL DEFAULT '',
  opsi_a TEXT DEFAULT '',
  opsi_b TEXT DEFAULT '',
  opsi_c TEXT DEFAULT '',
  opsi_d TEXT DEFAULT '',
  opsi_img_a TEXT DEFAULT '',
  opsi_img_b TEXT DEFAULT '',
  opsi_img_c TEXT DEFAULT '',
  opsi_img_d TEXT DEFAULT '',
  opsi_json JSONB DEFAULT '{}'::jsonb,
  kunci_jawaban TEXT DEFAULT '',
  poin NUMERIC NOT NULL DEFAULT 2,
  gambar_url TEXT DEFAULT '',
  stimulus_group TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.exam_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL,
  student_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'berlangsung',
  jawaban_json JSONB DEFAULT '{}'::jsonb,
  pelanggaran_fokus INTEGER NOT NULL DEFAULT 0,
  skor NUMERIC NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL,
  kelas TEXT NOT NULL DEFAULT '',
  tanggal DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'H',
  keterangan TEXT DEFAULT '',
  catatan_audit JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.school_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  gov_line1 TEXT DEFAULT 'PEMERINTAH KOTA BANDA ACEH',
  gov_line2 TEXT DEFAULT 'DINAS PENDIDIKAN DAN KEBUDAYAAN',
  nama_sekolah TEXT DEFAULT 'SD NEGERI 40 BANDA ACEH',
  alamat_sekolah TEXT DEFAULT 'Jl. Nyak Adam Kamil I, Neusu Jaya, Kec. Baiturrahman, Kota Banda Aceh',
  kota TEXT DEFAULT 'Banda Aceh',
  max_image_size_mb INTEGER DEFAULT 2,
  nama_kepsek TEXT DEFAULT '',
  nip_kepsek TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.teacher_administrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id TEXT,
  teacher_name TEXT NOT NULL DEFAULT '',
  judul TEXT NOT NULL,
  jenis_dokumen TEXT NOT NULL DEFAULT 'Dokumen Lainnya',
  mata_pelajaran TEXT DEFAULT '',
  kelas TEXT DEFAULT '',
  semester TEXT DEFAULT '1 (Ganjil)',
  tahun_pelajaran TEXT DEFAULT '2026/2027',
  status TEXT NOT NULL DEFAULT 'Draft',
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_by TEXT DEFAULT '',
  verified_at TIMESTAMPTZ,
  catatan TEXT DEFAULT '',
  file_url TEXT DEFAULT '',
  file_name TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.student_manual_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL,
  kelas TEXT NOT NULL DEFAULT '',
  mata_pelajaran TEXT NOT NULL DEFAULT '',
  semester TEXT NOT NULL DEFAULT '1 (Ganjil)',
  tahun_pelajaran TEXT NOT NULL DEFAULT '2026/2027',
  nilai_guru NUMERIC,
  updated_by TEXT DEFAULT '',
  history_json JSONB DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (student_id, kelas, mata_pelajaran, semester, tahun_pelajaran)
);

CREATE TABLE IF NOT EXISTS public.backup_restore_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action_type TEXT NOT NULL DEFAULT 'BACKUP',
  mode TEXT DEFAULT 'full',
  file_name TEXT DEFAULT '',
  modules_json JSONB DEFAULT '[]'::jsonb,
  record_counts_json JSONB DEFAULT '{}'::jsonb,
  checksum TEXT DEFAULT '',
  performed_by TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Berhasil',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Perluasan kolom aditif (aman bila tabel sudah ada dari versi sebelumnya)
ALTER TABLE public.classes
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS jadwal_mulai TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS jadwal_selesai TIMESTAMPTZ;

ALTER TABLE public.subjects
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.school_settings
  ADD COLUMN IF NOT EXISTS gov_line1 TEXT DEFAULT 'PEMERINTAH KOTA BANDA ACEH',
  ADD COLUMN IF NOT EXISTS gov_line2 TEXT DEFAULT 'DINAS PENDIDIKAN DAN KEBUDAYAAN',
  ADD COLUMN IF NOT EXISTS nama_sekolah TEXT DEFAULT 'SD NEGERI 40 BANDA ACEH',
  ADD COLUMN IF NOT EXISTS alamat_sekolah TEXT DEFAULT 'Jl. Nyak Adam Kamil I, Neusu Jaya, Kec. Baiturrahman, Kota Banda Aceh',
  ADD COLUMN IF NOT EXISTS kota TEXT DEFAULT 'Banda Aceh',
  ADD COLUMN IF NOT EXISTS max_image_size_mb INTEGER DEFAULT 2,
  ADD COLUMN IF NOT EXISTS nama_kepsek TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS nip_kepsek TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS kktp_per_kelas_json JSONB DEFAULT '{}'::jsonb;

ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS keterangan TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS catatan_audit JSONB DEFAULT '[]'::jsonb;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS mapel_ampuhan JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS print_identity_json JSONB,
  ADD COLUMN IF NOT EXISTS foto_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS tempat_tanggal_lahir TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS jenis_kelamin TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS pendidikan TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS no_hp TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS alamat TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS deskripsi TEXT DEFAULT '';

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS foto_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS stimulus_bacaan TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS stimulus_img_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS opsi_img_a TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS opsi_img_b TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS opsi_img_c TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS opsi_img_d TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS opsi_json JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS gambar_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS stimulus_group TEXT DEFAULT '';

-- 3. View questions_student (tanpa kunci_jawaban agar aman untuk portal murid)
CREATE OR REPLACE VIEW public.questions_student AS
SELECT
  id,
  assessment_id,
  urutan,
  tipe,
  stimulus_bacaan,
  stimulus_img_url,
  pertanyaan,
  opsi_a,
  opsi_b,
  opsi_c,
  opsi_d,
  opsi_img_a,
  opsi_img_b,
  opsi_img_c,
  opsi_img_d,
  opsi_json,
  poin,
  gambar_url,
  stimulus_group
FROM public.questions;

-- 4. RPC verify_staff_login (verifikasi login staff di sisi server tanpa password_plain)
DROP FUNCTION IF EXISTS public.verify_staff_login(TEXT, TEXT);

CREATE FUNCTION public.verify_staff_login(
  p_identifier TEXT,
  p_password TEXT
)
RETURNS TABLE (
  id UUID,
  nama_lengkap TEXT,
  email TEXT,
  nip TEXT,
  role TEXT,
  jenis_guru TEXT,
  kelas_ampuhan TEXT,
  mapel_ampuhan JSONB,
  status TEXT,
  avatar_url TEXT,
  foto_url TEXT,
  print_identity_json JSONB,
  tempat_tanggal_lahir TEXT,
  jenis_kelamin TEXT,
  pendidikan TEXT,
  no_hp TEXT,
  alamat TEXT,
  deskripsi TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TRIM(COALESCE(p_identifier, '')) = '' OR COALESCE(p_password, '') = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.nama_lengkap,
    p.email,
    p.nip,
    p.role,
    p.jenis_guru,
    p.kelas_ampuhan,
    p.mapel_ampuhan,
    p.status,
    p.avatar_url,
    p.foto_url,
    p.print_identity_json,
    p.tempat_tanggal_lahir,
    p.jenis_kelamin,
    p.pendidikan,
    p.no_hp,
    p.alamat,
    p.deskripsi,
    p.created_at
  FROM public.profiles AS p
  WHERE (LOWER(TRIM(COALESCE(p.email, ''))) = LOWER(TRIM(p_identifier))
     OR TRIM(COALESCE(p.nip, '')) = TRIM(p_identifier))
    AND COALESCE(p.password_plain, '') <> ''
    AND COALESCE(p.password_plain, '') = p_password
    AND COALESCE(p.status, 'Aktif') <> 'Nonaktif'
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_staff_login(TEXT, TEXT) TO anon, authenticated;

-- Pastikan akun admin utama memiliki role = 'admin'
UPDATE public.profiles
SET role = 'admin'
WHERE LOWER(TRIM(COALESCE(email, ''))) = 'sd40bna@gmail.com'
  AND LOWER(TRIM(COALESCE(role, ''))) <> 'admin';

-- 5. RLS Policies untuk seluruh tabel (mendukung arsitektur Hybrid Login anon + authenticated)
DO $$
DECLARE
  tbl TEXT;
  pol TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'classes',
    'subjects',
    'students',
    'profiles',
    'assessments',
    'questions',
    'exam_sessions',
    'attendance',
    'school_settings',
    'teacher_administrations',
    'student_manual_scores',
    'backup_restore_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    pol := 'sapa_' || tbl || '_all';
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl AND policyname = pol
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);',
        pol, tbl
      );
    END IF;
  END LOOP;
END $$;

-- 6. Storage bucket question-images (opsional, dibuat jika belum ada)
INSERT INTO storage.buckets (id, name, public)
VALUES ('question-images', 'question-images', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'sapa_question_images_all'
  ) THEN
    CREATE POLICY sapa_question_images_all
      ON storage.objects
      FOR ALL
      TO anon, authenticated
      USING (bucket_id = 'question-images')
      WITH CHECK (bucket_id = 'question-images');
  END IF;
END $$;

-- 7. Reload PostgREST schema cache agar kolom baru langsung terbaca API
NOTIFY pgrst, 'reload schema';

COMMIT;
