const path = require('path');
const XLSX = require('xlsx');
const { parseValidYmd } = require('./contractMonitoring');

const MAX_IMPORT_FILE_BYTES = 4 * 1024 * 1024; // 4 MB (aman untuk local & Vercel serverless)
const MAX_IMPORT_ROWS = 2500;
const VALID_CONTRACT_STATUS = ['Aktif', 'Mendekati', 'Habis'];
const VALID_BUSINESS_UNITS = ['SIG', 'GSU', 'RCI'];
const VALID_PTKP_VALUES = ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3'];

const GUIDE_SHEET_NAMES = new Set([
  'panduan', 'petunjuk', 'guide', 'instructions', 'readme', 'cara pakai', 'cara pengisian'
]);
const GENERIC_SHEET_NAME_RE = /^(data\s*karyawan|karyawan\s*direct|karyawan|sheet\s*\d*|template|data|rekap|export|daftar\s*karyawan|biodata)$/i;

const ALLOWED_EXCEL_EXTS = new Set(['.xlsx', '.xls']);
const ALLOWED_EXCEL_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/msexcel',
  'application/x-msexcel',
  'application/x-ms-excel',
  'application/x-excel',
  'application/x-dos_ms_excel',
  'application/xls',
  'application/x-xls',
  'application/octet-stream'
]);

/**
 * Definisi resmi kolom import Karyawan Direct (mengikuti form Tambah Karyawan & tabel direct_employees).
 */
const IMPORT_COLUMNS = [
  {
    key: 'employeeId',
    header: 'ID Karyawan',
    required: false,
    width: 18,
    textFormat: true,
    format: 'Teks (opsional, dicek duplikat jika diisi)',
    example: 'DIR-2026-0115',
    aliases: ['id karyawan', 'employee id', 'employeeid', 'emp id', 'id pegawai', 'nip', 'nik karyawan', 'id']
  },
  {
    key: 'nikKtp',
    header: 'NIK KTP *',
    required: true,
    width: 22,
    textFormat: true,
    format: 'Wajib, 8–20 digit angka (disarankan format Text agar tidak jadi E+15)',
    example: '3273272011870001',
    aliases: ['nik ktp', 'nik', 'no ktp', 'nomor ktp', 'ktp', 'no. ktp', 'nikktp']
  },
  {
    key: 'fullName',
    header: 'Nama Lengkap *',
    required: true,
    width: 28,
    format: 'Wajib, teks maks. 120 karakter',
    example: 'Budi Santoso',
    aliases: ['nama lengkap', 'nama', 'full name', 'fullname', 'nama karyawan', 'nama pekerja']
  },
  {
    key: 'branch',
    header: 'Branch',
    required: false,
    width: 16,
    format: 'Teks (opsional)',
    example: 'West 2',
    aliases: ['branch', 'cabang', 'region']
  },
  {
    key: 'bisnisUnit',
    header: 'Bisnis Unit',
    required: false,
    width: 16,
    format: 'Teks (opsional)',
    example: 'SIG',
    aliases: ['bisnis unit', 'business unit', 'bisnisunit', 'bu', 'unit bisnis']
  },
  {
    key: 'siteBisnis',
    header: 'Site Bisnis *',
    required: true,
    width: 28,
    format: 'Wajib, teks',
    example: 'TAKA GEODRIL BANDUNG',
    aliases: ['site bisnis', 'sitebisnis', 'site', 'lokasi site', 'nama site', 'site unit']
  },
  {
    key: 'departemen',
    header: 'Departemen',
    required: false,
    width: 22,
    format: 'Teks (opsional, otomatis ditambahkan jika belum ada)',
    example: 'Operasional',
    aliases: ['departemen', 'department', 'dept', 'divisi']
  },
  {
    key: 'jabatan',
    header: 'Jabatan',
    required: false,
    width: 22,
    format: 'Teks (opsional, default mengikuti Departemen jika kosong)',
    example: 'Labour Supply',
    aliases: ['jabatan', 'posisi', 'position', 'role', 'job title']
  },
  {
    key: 'kotaKtp',
    header: 'Kota/Kabupaten KTP',
    required: false,
    width: 22,
    format: 'Teks (opsional)',
    example: 'Kota Bandung',
    aliases: ['kota kabupaten ktp', 'kota ktp', 'kabupaten ktp', 'kota kab ktp', 'kota kabupaten', 'kota', 'kabupaten', 'kotaktp']
  },
  {
    key: 'kecamatanKtp',
    header: 'Kecamatan KTP',
    required: false,
    width: 20,
    format: 'Teks (opsional)',
    example: 'Cicendo',
    aliases: ['kecamatan ktp', 'kecamatan', 'kecamatanktp']
  },
  {
    key: 'desaKtp',
    header: 'Desa/Kelurahan KTP',
    required: false,
    width: 22,
    format: 'Teks (opsional)',
    example: 'Pasir Kaliki',
    aliases: ['desa kelurahan ktp', 'desa ktp', 'kelurahan ktp', 'desa kelurahan', 'desa', 'kelurahan', 'desaktp']
  },
  {
    key: 'statusKontrak',
    header: 'Status Kontrak',
    required: false,
    width: 18,
    format: 'Aktif / Mendekati / Habis (mendukung active / expiring / expired, default: Aktif)',
    example: 'Aktif',
    aliases: ['status kontrak', 'statuskontrak', 'status']
  },
  {
    key: 'kontrakMulai',
    header: 'Mulai Kontrak',
    required: false,
    width: 16,
    format: 'YYYY-MM-DD atau DD/MM/YYYY (opsional)',
    example: '2026-01-01',
    aliases: ['mulai kontrak', 'kontrak mulai', 'kontrakmulai', 'tanggal mulai kontrak', 'tgl mulai kontrak', 'start date', 'awal kontrak', 'kontrak awal', 'tgl awal kontrak', 'tanggal awal kontrak']
  },
  {
    key: 'kontrakBerakhir',
    header: 'Akhir Kontrak',
    required: false,
    width: 16,
    format: 'YYYY-MM-DD atau DD/MM/YYYY (opsional)',
    example: '2026-12-31',
    aliases: ['akhir kontrak', 'kontrak berakhir', 'kontrakberakhir', 'berakhir kontrak', 'tanggal akhir kontrak', 'tgl akhir kontrak', 'end date', 'selesai kontrak', 'kontrak akhir', 'tgl berakhir kontrak', 'tanggal berakhir kontrak']
  },
  {
    key: 'statusPtkp',
    header: 'Status PTKP',
    required: false,
    width: 14,
    format: 'TK/0..TK/3 atau K/0..K/3 (opsional)',
    example: 'TK/0',
    aliases: ['status ptkp', 'statusptkp', 'ptkp']
  },
  {
    key: 'doj',
    header: 'Tanggal Masuk (DOJ)',
    required: false,
    width: 20,
    format: 'YYYY-MM-DD atau DD/MM/YYYY (opsional)',
    example: '2026-01-01',
    aliases: ['tanggal masuk doj', 'tanggal masuk', 'tgl masuk', 'doj', 'date of join', 'join date']
  },
  {
    key: 'tempatLahir',
    header: 'Tempat Lahir',
    required: false,
    width: 18,
    format: 'Teks (opsional)',
    example: 'Bandung',
    aliases: ['tempat lahir', 'tempatlahir', 'pob', 'place of birth']
  },
  {
    key: 'tanggalLahir',
    header: 'Tanggal Lahir',
    required: false,
    width: 16,
    format: 'YYYY-MM-DD atau DD/MM/YYYY (opsional)',
    example: '1995-08-17',
    aliases: ['tanggal lahir', 'tanggallahir', 'tgl lahir', 'dob', 'date of birth']
  },
  {
    key: 'jenisKelamin',
    header: 'Jenis Kelamin',
    required: false,
    width: 16,
    format: 'Laki-laki / Perempuan (atau L / P)',
    example: 'Laki-laki',
    aliases: ['jenis kelamin', 'jeniskelamin', 'jk', 'gender', 'kelamin']
  },
  {
    key: 'noHp',
    header: 'No. HP / WhatsApp',
    required: false,
    width: 20,
    textFormat: true,
    format: 'Teks nomor HP (opsional, disarankan format Text)',
    example: '081234567890',
    aliases: ['no hp whatsapp', 'no hp', 'no. hp', 'nohp', 'hp', 'nomor hp', 'whatsapp', 'no wa', 'telepon', 'no telepon', 'phone']
  },
  {
    key: 'alamat',
    header: 'Alamat KTP',
    required: false,
    width: 34,
    format: 'Teks alamat lengkap (opsional)',
    example: 'Jl. Pasir Kaliki No. 24, Kota Bandung',
    aliases: ['alamat ktp', 'alamat', 'alamat lengkap', 'address']
  }
];

const IGNORED_HEADER_ALIASES = new Set([
  'no', 'no.', 'nomor', 'dokumen lengkap', 'dokumen belum lengkap', 'dokumen lain', 'kelengkapan dokumen'
]);

const HEADER_ALIAS_MAP = new Map();
for (const col of IMPORT_COLUMNS) {
  HEADER_ALIAS_MAP.set(normalizeHeader(col.header), col.key);
  HEADER_ALIAS_MAP.set(normalizeHeader(col.key), col.key);
  for (const alias of col.aliases) {
    HEADER_ALIAS_MAP.set(normalizeHeader(alias), col.key);
  }
}

function normalizeHeader(str) {
  return String(str || '')
    .replace(/\*/g, ' ')
    .replace(/[()\/\\,.;:_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Validasi signature (magic bytes) file Excel agar file palsu tidak lolos.
 * - .xlsx (OOXML ZIP): 50 4B 03 04 / 50 4B 05 06 / 50 4B 07 08
 * - .xls (BIFF OLE2 CFB): D0 CF 11 E0 A1 B1 1A E1
 */
function hasValidExcelMagicBytes(buffer, ext) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return false;
  if (ext === '.xlsx') {
    const isZip = buffer[0] === 0x50 && buffer[1] === 0x4B
      && ((buffer[2] === 0x03 && buffer[3] === 0x04)
        || (buffer[2] === 0x05 && buffer[3] === 0x06)
        || (buffer[2] === 0x07 && buffer[3] === 0x08));
    return isZip;
  }
  if (ext === '.xls') {
    const sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    return sig.every((b, i) => buffer[i] === b);
  }
  return false;
}

function validateExcelUploadFile(file) {
  if (!file) {
    return { ok: false, message: 'File Excel wajib dipilih (.xlsx atau .xls).' };
  }
  const origName = String(file.originalname || '').trim();
  const ext = path.extname(origName).toLowerCase();
  if (!ALLOWED_EXCEL_EXTS.has(ext)) {
    return { ok: false, message: 'Format file tidak didukung. Gunakan file Excel (.xlsx atau .xls).' };
  }
  if (file.mimetype && !ALLOWED_EXCEL_MIMES.has(String(file.mimetype).toLowerCase())) {
    return { ok: false, message: 'Tipe file tidak valid. Hanya file Excel (.xlsx atau .xls) yang diperbolehkan.' };
  }
  if (!file.buffer || file.buffer.length === 0) {
    return { ok: false, message: 'File Excel kosong atau tidak dapat dibaca.' };
  }
  if (file.buffer.length > MAX_IMPORT_FILE_BYTES) {
    return { ok: false, message: `Ukuran file terlalu besar. Maksimal ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB.` };
  }
  if (!hasValidExcelMagicBytes(file.buffer, ext)) {
    return { ok: false, message: 'Isi file bukan file Excel (.xlsx / .xls) yang valid atau file rusak.' };
  }
  return { ok: true, ext };
}

function cellToString(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    // Hindari notasi ilmiah untuk angka bulat seperti NIK KTP 16 digit
    if (Number.isInteger(val)) return val.toFixed(0);
    return String(val);
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val).replace(/^\uFEFF/, '').trim();
}

function cleanNikValue(val) {
  let s = cellToString(val).replace(/^'+/, '').trim();
  if (!s) return '';
  // Tangani kasus NIK tertulis notasi ilmiah string seperti "3.27327E+15"
  if (/^\d+(?:\.\d+)?e\+?\d+$/i.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num)) s = num.toFixed(0);
  }
  // Hapus spasi atau tanda hubung pemisah jika admin mengetik "3273-2720-..."
  return s.replace(/[\s\-]+/g, '');
}

function cleanPhoneValue(val) {
  return cellToString(val).replace(/^'+/, '').trim();
}

function parseExcelDateValue(val) {
  if (val === null || val === undefined || val === '') return { value: '', invalid: false };
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return { value: '', invalid: true };
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    const parsed = parseValidYmd(`${y}-${m}-${d}`);
    return parsed ? { value: parsed, invalid: false } : { value: '', invalid: true };
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    // Excel serial date (mis. 46023 -> 2026-01-01)
    if (val > 20000 && val < 90000) {
      const dc = XLSX.SSF.parse_date_code(val);
      if (dc && dc.y && dc.m && dc.d) {
        const ymd = `${String(dc.y).padStart(4, '0')}-${String(dc.m).padStart(2, '0')}-${String(dc.d).padStart(2, '0')}`;
        const parsed = parseValidYmd(ymd);
        if (parsed) return { value: parsed, invalid: false };
      }
    }
    return { value: '', invalid: true };
  }
  const raw = String(val).replace(/^'+/, '').trim();
  if (!raw || raw === '-') return { value: '', invalid: false };

  // Cek DD-MM-YYYY atau DD.MM.YYYY atau D/M/YYYY
  const dmyFlex = /^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/.exec(raw);
  if (dmyFlex) {
    const candidate = `${dmyFlex[3]}-${dmyFlex[2].padStart(2, '0')}-${dmyFlex[1].padStart(2, '0')}`;
    const parsed = parseValidYmd(candidate);
    return parsed ? { value: parsed, invalid: false } : { value: '', invalid: true };
  }

  // Cek YYYY/MM/DD atau YYYY-MM-DD
  const ymdFlex = /^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})(?:[T\s].*)?$/.exec(raw);
  if (ymdFlex) {
    const candidate = `${ymdFlex[1]}-${ymdFlex[2].padStart(2, '0')}-${ymdFlex[3].padStart(2, '0')}`;
    const parsed = parseValidYmd(candidate);
    return parsed ? { value: parsed, invalid: false } : { value: '', invalid: true };
  }

  const direct = parseValidYmd(raw);
  return direct ? { value: direct, invalid: false } : { value: '', invalid: true };
}

function normalizeContractStatusStrict(val) {
  const raw = cellToString(val);
  if (!raw || raw === '-') return { value: 'Aktif', invalid: false };
  const low = raw.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (['aktif', 'active', 'on going', 'ongoing', 'berjalan', 'masih aktif'].includes(low)) {
    return { value: 'Aktif', invalid: false };
  }
  if ([
    'mendekati', 'mendekati habis', 'akan habis', 'hampir habis',
    'expiring', 'expiring soon', 'near expiry', 'near expired',
    'almost expired', 'ending soon', 'almost end', 'soon', 'warning', 'reminder'
  ].includes(low)) {
    return { value: 'Mendekati', invalid: false };
  }
  if ([
    'habis', 'kontrak habis', 'expired', 'end', 'ended', 'finish', 'finished',
    'selesai', 'inactive', 'in active', 'not active', 'non active', 'nonactive',
    'nonaktif', 'non aktif', 'deactivated', 'off',
    'cut off', 'cutoff', 'resign', 'terminated', 'putus'
  ].includes(low)) {
    return { value: 'Habis', invalid: false };
  }
  return { value: raw, invalid: true };
}

function normalizeDefaultBisnisUnit(val) {
  const clean = String(val || '').trim().toUpperCase();
  if (!clean) return '';
  return VALID_BUSINESS_UNITS.includes(clean) ? clean : '';
}

function normalizePtkpStrict(val) {
  const raw = cellToString(val);
  if (!raw || raw === '-') return { value: '', invalid: false };
  const compact = raw.toUpperCase().replace(/\s+/g, '');
  if (VALID_PTKP_VALUES.includes(compact)) return { value: compact, invalid: false };
  const m = /^(TK|K)\/?([0-3])$/.exec(compact);
  if (m) return { value: `${m[1]}/${m[2]}`, invalid: false };
  return { value: raw, invalid: true };
}

function normalizeGenderStrict(val) {
  const raw = cellToString(val);
  if (!raw || raw === '-') return { value: '', invalid: false };
  const low = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (['l', 'lk', 'lakilaki', 'pria', 'male', 'm', 'cowok'].includes(low)) {
    return { value: 'Laki-laki', invalid: false };
  }
  if (['p', 'pr', 'perempuan', 'wanita', 'female', 'f', 'cewek'].includes(low)) {
    return { value: 'Perempuan', invalid: false };
  }
  return { value: raw, invalid: true };
}

/**
 * Validasi & normalisasi 1 data karyawan (dipakai bersama oleh form manual & import Excel).
 */
function validateEmployeeInput(rawInput = {}, options = {}) {
  const strict = Boolean(options.strictImport);
  const errors = [];

  const employeeId = cellToString(rawInput.employeeId).replace(/^'+/, '');
  const nikKtp = cleanNikValue(rawInput.nikKtp);
  const fullName = cellToString(rawInput.fullName);
  const branch = cellToString(rawInput.branch);
  const bisnisUnit = cellToString(rawInput.bisnisUnit);
  const siteBisnis = cellToString(rawInput.siteBisnis);
  const departemen = cellToString(rawInput.departemen);
  const rawJabatan = cellToString(rawInput.jabatan);
  const jabatan = rawJabatan || departemen;
  const kotaKtp = cellToString(rawInput.kotaKtp);
  const kecamatanKtp = cellToString(rawInput.kecamatanKtp);
  const desaKtp = cellToString(rawInput.desaKtp);
  const tempatLahir = cellToString(rawInput.tempatLahir);
  const noHp = cleanPhoneValue(rawInput.noHp);
  const alamat = cellToString(rawInput.alamat);
  const tandaTangan = cellToString(rawInput.tandaTangan);

  // Wajib
  if (!fullName) {
    errors.push('Nama Lengkap wajib diisi.');
  } else if (fullName.length > 120) {
    errors.push('Nama Lengkap maksimal 120 karakter.');
  }

  if (!nikKtp) {
    errors.push('NIK KTP wajib diisi.');
  } else if (!/^\d{8,20}$/.test(nikKtp)) {
    errors.push(`NIK KTP "${nikKtp}" harus berupa 8–20 digit angka.`);
  }

  if (!siteBisnis) {
    errors.push('Site Bisnis wajib diisi.');
  }

  if (employeeId && employeeId.length > 60) {
    errors.push('ID Karyawan maksimal 60 karakter.');
  }

  // Tanggal
  const tglLahirRes = parseExcelDateValue(rawInput.tanggalLahir);
  if (strict && tglLahirRes.invalid) {
    errors.push(`Format Tanggal Lahir "${cellToString(rawInput.tanggalLahir)}" tidak valid (gunakan YYYY-MM-DD atau DD/MM/YYYY).`);
  }
  const dojRes = parseExcelDateValue(rawInput.doj);
  if (strict && dojRes.invalid) {
    errors.push(`Format DOJ "${cellToString(rawInput.doj)}" tidak valid (gunakan YYYY-MM-DD atau DD/MM/YYYY).`);
  }
  const mulaiRes = parseExcelDateValue(rawInput.kontrakMulai);
  if (strict && mulaiRes.invalid) {
    errors.push(`Format Mulai Kontrak "${cellToString(rawInput.kontrakMulai)}" tidak valid (gunakan YYYY-MM-DD atau DD/MM/YYYY).`);
  }
  const akhirRes = parseExcelDateValue(rawInput.kontrakBerakhir);
  if (strict && akhirRes.invalid) {
    errors.push(`Format Akhir Kontrak "${cellToString(rawInput.kontrakBerakhir)}" tidak valid (gunakan YYYY-MM-DD atau DD/MM/YYYY).`);
  }
  if (mulaiRes.value && akhirRes.value && akhirRes.value < mulaiRes.value) {
    errors.push('Tanggal Akhir Kontrak tidak boleh lebih awal dari Mulai Kontrak.');
  }

  // Enum
  const statusRes = normalizeContractStatusStrict(rawInput.statusKontrak);
  if (strict && statusRes.invalid) {
    errors.push(`Status Kontrak "${statusRes.value}" tidak valid (gunakan: Aktif, Mendekati, atau Habis / active, expiring, expired).`);
  }
  const statusKontrak = VALID_CONTRACT_STATUS.includes(statusRes.value) ? statusRes.value : 'Aktif';

  const ptkpRes = normalizePtkpStrict(rawInput.statusPtkp);
  if (strict && ptkpRes.invalid) {
    errors.push(`Status PTKP "${ptkpRes.value}" tidak valid (contoh: TK/0, K/1).`);
  }

  const jkRes = normalizeGenderStrict(rawInput.jenisKelamin);
  if (strict && jkRes.invalid) {
    errors.push(`Jenis Kelamin "${jkRes.value}" tidak valid (gunakan: Laki-laki atau Perempuan).`);
  }

  return {
    data: {
      employeeId,
      nikKtp,
      fullName,
      branch,
      bisnisUnit,
      siteBisnis,
      jabatan,
      departemen,
      kotaKtp,
      kecamatanKtp,
      desaKtp,
      tempatLahir,
      tanggalLahir: tglLahirRes.value,
      jenisKelamin: jkRes.invalid ? '' : jkRes.value,
      statusKontrak,
      statusPtkp: ptkpRes.invalid ? '' : ptkpRes.value,
      doj: dojRes.value,
      tandaTangan,
      kontrakMulai: mulaiRes.value,
      kontrakBerakhir: akhirRes.value,
      noHp,
      alamat
    },
    errors
  };
}

function isGuideSheetName(name) {
  return GUIDE_SHEET_NAMES.has(normalizeHeader(name));
}

function isGenericSheetName(name) {
  return GENERIC_SHEET_NAME_RE.test(String(name || '').trim());
}

function mapSheetHeaders(matrix) {
  let headerRowIdx = -1;
  let bestScore = 0;
  let bestResult = null;

  // Cari baris header terbaik dalam 10 baris pertama (mendukung sheet yang punya baris judul di atas header)
  const limit = Math.min(matrix.length, 10);
  for (let i = 0; i < limit; i++) {
    const rawHeaders = (matrix[i] || []).map(h => cellToString(h));
    const filled = rawHeaders.filter(Boolean).length;
    if (filled < 2) continue;

    const colMapping = [];
    const detectedColumns = [];
    const unmappedColumns = [];
    const mappedKeySet = new Set();

    for (let c = 0; c < rawHeaders.length; c++) {
      const origHeader = rawHeaders[c];
      if (!origHeader) continue;
      const norm = normalizeHeader(origHeader);
      if (IGNORED_HEADER_ALIASES.has(norm)) continue;
      const key = HEADER_ALIAS_MAP.get(norm);
      if (key && !mappedKeySet.has(key)) {
        mappedKeySet.add(key);
        colMapping.push({ index: c, key, header: origHeader });
        detectedColumns.push({ header: origHeader, field: key });
      } else if (!key) {
        unmappedColumns.push(origHeader);
      }
    }

    const score = colMapping.length * 10
      + (mappedKeySet.has('nikKtp') ? 15 : 0)
      + (mappedKeySet.has('fullName') ? 15 : 0);

    if (colMapping.length > 0 && score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
      bestResult = { headerRowIdx: i, colMapping, detectedColumns, unmappedColumns, mappedKeySet };
    }
  }

  return bestResult;
}

/**
 * Baca SEMUA sheet di file Excel dan petakan ke daftar baris + deteksi error validasi & duplikat.
 * Jika suatu sheet tidak memiliki kolom "Site Bisnis" (atau nilainya kosong pada baris tertentu),
 * nama sheet otomatis dipakai sebagai Site Bisnis (kecuali nama sheet generik seperti "Sheet1" / "Data Karyawan").
 */
function parseAndValidateExcelBuffer(buffer, existingEmployees = [], options = {}) {
  const defaultBisnisUnit = normalizeDefaultBisnisUnit(options.defaultBisnisUnit);
  let workbook;
  try {
    workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: false,
      cellNF: false,
      cellText: false,
      sheetRows: MAX_IMPORT_ROWS + 15
    });
  } catch (err) {
    throw new Error('File Excel tidak dapat dibaca (rusak atau terproteksi password).');
  }

  const sheetNames = Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
  if (!sheetNames.length) {
    throw new Error('File Excel tidak memiliki sheet yang dapat dibaca.');
  }

  // Indeks duplikat dari database existing
  const existingNikMap = new Map();
  const existingEmpIdMap = new Map();
  for (const emp of existingEmployees) {
    const nik = cleanNikValue(emp.nikKtp);
    if (nik) existingNikMap.set(nik, emp);
    const eid = cellToString(emp.employeeId).toLowerCase();
    if (eid) existingEmpIdMap.set(eid, emp);
  }

  // Lacak duplikat antar baris di SELURUH sheet file Excel
  const seenNikInFile = new Map(); // nik -> { sheetName, rowNumber }
  const seenEmpIdInFile = new Map(); // empIdLower -> { sheetName, rowNumber }

  const rows = [];
  const sheetsProcessed = [];
  const skippedSheets = [];
  const detectedColumnMap = new Map();
  const unmappedColumnSet = new Set();
  const missingRequiredSet = new Set();
  let autoSiteFromSheetCount = 0;
  let autoBuFromDropdownCount = 0;

  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  let totalDataRows = 0;

  const requiredCols = IMPORT_COLUMNS.filter(c => c.required);

  for (const rawSheetName of sheetNames) {
    const cleanSheetName = String(rawSheetName || '').trim();
    if (isGuideSheetName(cleanSheetName)) {
      skippedSheets.push({ name: cleanSheetName, reason: 'Sheet panduan / petunjuk' });
      continue;
    }

    const sheet = workbook.Sheets[rawSheetName];
    if (!sheet) {
      skippedSheets.push({ name: cleanSheetName, reason: 'Sheet tidak dapat dibaca' });
      continue;
    }

    const matrix = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: '',
      raw: true,
      blankrows: false
    });

    if (!matrix.length) {
      skippedSheets.push({ name: cleanSheetName, reason: 'Sheet kosong' });
      continue;
    }

    const headerInfo = mapSheetHeaders(matrix);
    if (!headerInfo) {
      skippedSheets.push({ name: cleanSheetName, reason: 'Header kolom tidak dikenali' });
      continue;
    }

    const { headerRowIdx, colMapping, detectedColumns, unmappedColumns, mappedKeySet } = headerInfo;
    const dataMatrix = matrix.slice(headerRowIdx + 1).filter(row => {
      if (!Array.isArray(row)) return false;
      return row.some(cell => cellToString(cell) !== '');
    });

    if (!dataMatrix.length) {
      skippedSheets.push({ name: cleanSheetName, reason: 'Tidak ada baris data' });
      continue;
    }

    totalDataRows += dataMatrix.length;
    if (totalDataRows > MAX_IMPORT_ROWS) {
      throw new Error(`Jumlah total baris dari semua sheet melebihi batas maksimal (${MAX_IMPORT_ROWS} baris per file).`);
    }

    const canUseSheetNameAsSite = Boolean(cleanSheetName) && !isGenericSheetName(cleanSheetName);
    const hasSiteColumn = mappedKeySet.has('siteBisnis');

    for (const d of detectedColumns) {
      if (!detectedColumnMap.has(d.field)) detectedColumnMap.set(d.field, d);
    }
    for (const u of unmappedColumns) unmappedColumnSet.add(u);
    for (const rc of requiredCols) {
      if (mappedKeySet.has(rc.key)) continue;
      if (rc.key === 'siteBisnis' && canUseSheetNameAsSite) continue;
      missingRequiredSet.add(rc.header.replace(/\s*\*$/, ''));
    }

    let sheetValid = 0;
    let sheetInvalid = 0;
    let sheetDuplicate = 0;
    let sheetUsedAutoSite = false;

    for (let i = 0; i < dataMatrix.length; i++) {
      const rawRow = dataMatrix[i];
      const rowNumber = headerRowIdx + 2 + i; // 1-based Excel row number
      const rawObj = Object.create(null);
      for (const m of colMapping) {
        rawObj[m.key] = rawRow[m.index];
      }

      // Gunakan nama sheet sebagai Site Bisnis jika kolom Site Bisnis tidak ada / sel kosong
      let siteFromSheet = false;
      if ((!hasSiteColumn || !cellToString(rawObj.siteBisnis)) && canUseSheetNameAsSite) {
        rawObj.siteBisnis = cleanSheetName;
        siteFromSheet = true;
        sheetUsedAutoSite = true;
        autoSiteFromSheetCount += 1;
      }

      // Gunakan pilihan dropdown Bisnis Unit (SIG / GSU / RCI) jika dipilih
      let buFromDropdown = false;
      if (defaultBisnisUnit) {
        rawObj.bisnisUnit = defaultBisnisUnit;
        buFromDropdown = true;
        autoBuFromDropdownCount += 1;
      }

      const { data, errors } = validateEmployeeInput(rawObj, { strictImport: true });
      const duplicateReasons = [];

      // Cek duplikat NIK KTP
      if (data.nikKtp && /^\d{8,20}$/.test(data.nikKtp)) {
        if (existingNikMap.has(data.nikKtp)) {
          const existing = existingNikMap.get(data.nikKtp);
          duplicateReasons.push(`NIK KTP ${data.nikKtp} sudah terdaftar di database (${existing.fullName || existing.id}).`);
        } else if (seenNikInFile.has(data.nikKtp)) {
          const prev = seenNikInFile.get(data.nikKtp);
          const loc = prev.sheetName === cleanSheetName
            ? `baris ${prev.rowNumber}`
            : `sheet "${prev.sheetName}" baris ${prev.rowNumber}`;
          duplicateReasons.push(`NIK KTP ${data.nikKtp} duplikat dengan ${loc} di file Excel.`);
        }
      }

      // Cek duplikat ID Karyawan (jika diisi)
      const empIdKey = data.employeeId ? data.employeeId.toLowerCase() : '';
      if (empIdKey) {
        if (existingEmpIdMap.has(empIdKey)) {
          const existing = existingEmpIdMap.get(empIdKey);
          duplicateReasons.push(`ID Karyawan ${data.employeeId} sudah terdaftar di database (${existing.fullName || existing.id}).`);
        } else if (seenEmpIdInFile.has(empIdKey)) {
          const prev = seenEmpIdInFile.get(empIdKey);
          const loc = prev.sheetName === cleanSheetName
            ? `baris ${prev.rowNumber}`
            : `sheet "${prev.sheetName}" baris ${prev.rowNumber}`;
          duplicateReasons.push(`ID Karyawan ${data.employeeId} duplikat dengan ${loc} di file Excel.`);
        }
      }

      let status = 'valid';
      if (errors.length > 0) {
        status = 'invalid';
        invalidCount += 1;
        sheetInvalid += 1;
      } else if (duplicateReasons.length > 0) {
        status = 'duplicate';
        duplicateCount += 1;
        sheetDuplicate += 1;
      } else {
        validCount += 1;
        sheetValid += 1;
        if (data.nikKtp) seenNikInFile.set(data.nikKtp, { sheetName: cleanSheetName, rowNumber });
        if (empIdKey) seenEmpIdInFile.set(empIdKey, { sheetName: cleanSheetName, rowNumber });
      }

      rows.push({
        sheetName: cleanSheetName,
        siteFromSheet,
        buFromDropdown,
        rowNumber,
        status,
        errors,
        duplicateReasons,
        data
      });
    }

    sheetsProcessed.push({
      name: cleanSheetName,
      total: dataMatrix.length,
      valid: sheetValid,
      invalid: sheetInvalid,
      duplicate: sheetDuplicate,
      siteFromSheet: sheetUsedAutoSite
    });
  }

  if (!sheetsProcessed.length) {
    throw new Error('Tidak ada sheet berisi data karyawan yang dapat dibaca. Pastikan minimal ada kolom NIK KTP dan Nama Lengkap di bawah header.');
  }

  return {
    sheetName: sheetsProcessed.map(s => s.name).join(', '),
    totalSheets: sheetNames.length,
    processedSheetsCount: sheetsProcessed.length,
    sheets: sheetsProcessed,
    skippedSheets,
    defaultBisnisUnit,
    autoBuFromDropdownCount,
    autoSiteFromSheetCount,
    detectedColumns: [...detectedColumnMap.values()],
    unmappedColumns: [...unmappedColumnSet],
    missingRequiredColumns: [...missingRequiredSet],
    maxRows: MAX_IMPORT_ROWS,
    summary: {
      total: rows.length,
      valid: validCount,
      invalid: invalidCount,
      duplicate: duplicateCount
    },
    rows
  };
}

/**
 * Buat file template Excel (.xlsx) dengan 2 sheet:
 * - "Data Karyawan": header bersih siap isi (format Text pada kolom ID, NIK, No. HP)
 * - "Panduan": penjelasan kolom wajib/opsional, format, dan contoh nilai
 */
function buildImportTemplateBuffer() {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Data Karyawan (Header only agar admin tidak lupa menghapus data dummy)
  const headers = IMPORT_COLUMNS.map(c => c.header);
  const wsData = XLSX.utils.aoa_to_sheet([headers]);
  wsData['!cols'] = IMPORT_COLUMNS.map(c => ({ wch: c.width }));
  wsData['!rows'] = [{ hpt: 24 }];
  wsData['!freeze'] = { xSplit: 0, ySplit: 1 };

  // Format text pada 200 baris pertama untuk kolom NIK, ID Karyawan, No. HP
  for (let ci = 0; ci < IMPORT_COLUMNS.length; ci++) {
    if (!IMPORT_COLUMNS[ci].textFormat) continue;
    const colRef = XLSX.utils.encode_col(ci);
    for (let r = 2; r <= 201; r++) {
      const addr = `${colRef}${r}`;
      if (!wsData[addr]) {
        wsData[addr] = { t: 's', v: '', z: '@' };
      } else {
        wsData[addr].z = '@';
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, wsData, 'Data Karyawan');

  // Sheet 2: Panduan Pengisian
  const guideRows = [
    ['Nama Kolom', 'Wajib / Opsional', 'Format & Aturan', 'Contoh Nilai'],
    ...IMPORT_COLUMNS.map(c => [
      c.header,
      c.required ? 'WAJIB' : 'Opsional',
      c.format,
      c.example
    ]),
    [],
    ['CATATAN PENTING:'],
    ['1. Isi data karyawan pada sheet "Data Karyawan" mulai baris ke-2 (baris ke-1 adalah judul kolom).'],
    ['2. Kolom bertanda * (NIK KTP, Nama Lengkap, Site Bisnis) wajib diisi pada setiap baris.'],
    ['3. Data duplikat (NIK KTP atau ID Karyawan yang sudah terdaftar) akan otomatis dilewati dan tidak menimpa data lama.'],
    ['4. File yang didukung: .xlsx atau .xls (maksimal 4 MB dan 2.500 baris total dari semua sheet).'],
    ['5. Jika file memiliki banyak sheet per site (mis. AWI, DJARUM, dll.), semua sheet akan dibaca dan nama sheet otomatis dipakai sebagai Site Bisnis jika kolom Site Bisnis kosong/tidak ada.'],
    ['6. Anda juga bisa mengunggah kembali file Excel hasil Export dari halaman Karyawan Direct.']
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 58 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Panduan');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function getColumnGuide() {
  return IMPORT_COLUMNS.map(c => ({
    key: c.key,
    header: c.header,
    required: c.required,
    format: c.format,
    example: c.example
  }));
}

module.exports = {
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  VALID_CONTRACT_STATUS,
  VALID_BUSINESS_UNITS,
  IMPORT_COLUMNS,
  normalizeContractStatusStrict,
  normalizeDefaultBisnisUnit,
  validateExcelUploadFile,
  validateEmployeeInput,
  parseAndValidateExcelBuffer,
  buildImportTemplateBuffer,
  getColumnGuide
};
