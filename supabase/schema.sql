CREATE TABLE IF NOT EXISTS public.applicants (
  id TEXT PRIMARY KEY,
  sender_name TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  received_date TIMESTAMPTZ,
  received_date_formatted TEXT,
  body_text TEXT DEFAULT '',
  cv_file_name TEXT,
  cv_file_path TEXT,
  status TEXT DEFAULT 'Diterima',
  is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
  stage TEXT NOT NULL DEFAULT 'Baru',
  cv_view_count INTEGER NOT NULL DEFAULT 0,
  position TEXT,
  ai_score INTEGER DEFAULT 0,
  ai_reason TEXT,
  detected_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  qualification_match JSONB,
  rejected_at_stage TEXT,
  rejection_note TEXT,
  rejected_at TIMESTAMPTZ,
  rejected_by TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_applicants_received_date ON public.applicants (received_date DESC);
CREATE INDEX IF NOT EXISTS idx_applicants_sender_email ON public.applicants (sender_email);
CREATE INDEX IF NOT EXISTS idx_applicants_stage ON public.applicants (stage);

CREATE TABLE IF NOT EXISTS public.positions (
  name TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.custom_qualifications (
  position TEXT PRIMARY KEY,
  aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
  education JSONB,
  gender TEXT NOT NULL DEFAULT 'any',
  age JSONB,
  experience JSONB,
  criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  created_by TEXT,
  updated_at TIMESTAMPTZ,
  updated_by TEXT,
  password_updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.assets (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  kondisi TEXT NOT NULL DEFAULT 'Baik',
  lokasi TEXT NOT NULL DEFAULT '',
  photo_path TEXT NOT NULL DEFAULT '',
  photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  updated_at TIMESTAMPTZ,
  updated_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_assets_created_at ON public.assets (created_at DESC);

CREATE TABLE IF NOT EXISTS public.asset_sequences (
  seq_key TEXT PRIMARY KEY,
  last_seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.vehicles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  plate TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL DEFAULT '',
  kondisi TEXT NOT NULL DEFAULT 'Baik',
  notes TEXT NOT NULL DEFAULT '',
  photo_path TEXT NOT NULL DEFAULT '',
  photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  updated_at TIMESTAMPTZ,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS public.vehicle_logs (
  id TEXT PRIMARY KEY,
  vehicle_id TEXT NOT NULL,
  vehicle_name TEXT,
  vehicle_plate TEXT,
  borrower_name TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  waktu_mulai TEXT NOT NULL,
  waktu_selesai TEXT NOT NULL DEFAULT '',
  keterangan TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Terjadwal',
  kondisi_sebelum TEXT NOT NULL DEFAULT 'Baik',
  before_photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  kondisi_sesudah TEXT NOT NULL DEFAULT '',
  after_photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  catatan_sesudah TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  updated_at TIMESTAMPTZ,
  updated_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_vehicle_logs_vehicle_id ON public.vehicle_logs (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_logs_created_at ON public.vehicle_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.direct_employees (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL DEFAULT '',
  nik_ktp TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  bisnis_unit TEXT NOT NULL DEFAULT '',
  site_bisnis TEXT NOT NULL,
  jabatan TEXT NOT NULL DEFAULT '',
  departemen TEXT NOT NULL DEFAULT '',
  kota_ktp TEXT NOT NULL DEFAULT '',
  kecamatan_ktp TEXT NOT NULL DEFAULT '',
  desa_ktp TEXT NOT NULL DEFAULT '',
  tempat_lahir TEXT NOT NULL DEFAULT '',
  tanggal_lahir TEXT NOT NULL DEFAULT '',
  jenis_kelamin TEXT NOT NULL DEFAULT '',
  status_kontrak TEXT NOT NULL DEFAULT 'Aktif',
  status_ptkp TEXT NOT NULL DEFAULT '',
  doj TEXT NOT NULL DEFAULT '',
  tanda_tangan TEXT NOT NULL DEFAULT '',
  kontrak_mulai TEXT NOT NULL DEFAULT '',
  kontrak_berakhir TEXT NOT NULL DEFAULT '',
  no_hp TEXT NOT NULL DEFAULT '',
  alamat TEXT NOT NULL DEFAULT '',
  docs JSONB NOT NULL DEFAULT '{}'::jsonb,
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  updated_at TIMESTAMPTZ,
  updated_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_direct_employees_site ON public.direct_employees (site_bisnis);

CREATE TABLE IF NOT EXISTS public.direct_departments (
  name TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
