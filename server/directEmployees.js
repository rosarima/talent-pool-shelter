const express = require('express');
const multer = require('multer');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { requireDirectAccessApi } = require('./auth');
const {
  buildContractSummary,
  buildSiteContractDetail,
  parseValidYmd
} = require('./contractMonitoring');
const { scanPkwtFile, validatePkwtExtraction, ScanServiceError, PdfReadError } = require('./pkwtScanner');
const { isSupabaseEnabled, getSupabase, throwIfError } = require('./supabaseClient');
const { saveUploadedFile, removeUploadedFile } = require('./fileStorage');
const {
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  VALID_CONTRACT_STATUS,
  VALID_BUSINESS_UNITS,
  normalizeContractStatusStrict,
  normalizeDefaultBisnisUnit,
  validateExcelUploadFile,
  validateEmployeeInput,
  parseAndValidateExcelBuffer,
  buildImportTemplateBuffer,
  getColumnGuide
} = require('./directEmployeeImport');

const router = express.Router();

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'direct-employees.json');
const DEPT_FILE = path.join(DATA_DIR, 'direct-departments.json');
const SCAN_TMP_DIR = path.join(os.tmpdir(), 'talentpool-pkwt-scan');

fs.mkdirSync(SCAN_TMP_DIR, { recursive: true });

const REQUIRED_DOCS = [
  { key: 'pkwt', label: 'PKWT' },
  { key: 'bpjsKesehatan', label: 'BPJS Kesehatan' },
  { key: 'bpjsKetenagakerjaan', label: 'BPJS Ketenagakerjaan' }
];

const DOC_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf'
};

const DEFAULT_DEPTS = ['Operasional', 'Labour Supply', 'Security', 'Cleaning Service', 'Driver & Logistik'];

function normalizeContractStatus(status) {
  const res = normalizeContractStatusStrict(status);
  return VALID_CONTRACT_STATUS.includes(res.value) ? res.value : 'Aktif';
}

function normalizeEmploymentStatus(val, fallbackContractStatus = 'Aktif') {
  const s = String(val || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (s === 'active' || s === 'aktif') return 'Active';
  if (s === 'non active' || s === 'nonactive' || s === 'non aktif' || s === 'inactive' || s === 'nonaktif') {
    return 'Non Active';
  }
  const contractSt = normalizeContractStatus(fallbackContractStatus);
  return contractSt === 'Habis' ? 'Non Active' : 'Active';
}

function readLocalAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeLocalAll(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function readLocalDepts() {
  try {
    const raw = JSON.parse(fs.readFileSync(DEPT_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [...DEFAULT_DEPTS];
  }
}

function writeLocalDepts(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DEPT_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function employeeToRow(e) {
  return {
    id: String(e.id),
    employee_id: e.employeeId || '',
    nik_ktp: String(e.nikKtp || ''),
    full_name: e.fullName || '',
    branch: e.branch || '',
    bisnis_unit: e.bisnisUnit || '',
    site_bisnis: e.siteBisnis || '',
    jabatan: e.jabatan || '',
    departemen: e.departemen || '',
    kota_ktp: e.kotaKtp || '',
    kecamatan_ktp: e.kecamatanKtp || '',
    desa_ktp: e.desaKtp || '',
    tempat_lahir: e.tempatLahir || '',
    tanggal_lahir: e.tanggalLahir || '',
    jenis_kelamin: e.jenisKelamin || '',
    status_kontrak: e.statusKontrak || 'Aktif',
    status_ptkp: e.statusPtkp || '',
    doj: e.doj || '',
    tanda_tangan: e.tandaTangan || '',
    kontrak_mulai: e.kontrakMulai || '',
    kontrak_berakhir: e.kontrakBerakhir || '',
    no_hp: e.noHp || '',
    alamat: e.alamat || '',
    docs: e.docs || {},
    history: Array.isArray(e.history) ? e.history : [],
    created_at: e.createdAt || new Date().toISOString(),
    created_by: e.createdBy || null,
    updated_at: e.updatedAt || null,
    updated_by: e.updatedBy || null
  };
}

function rowToEmployee(r) {
  const obj = {
    id: r.id,
    employeeId: r.employee_id || '',
    nikKtp: r.nik_ktp || '',
    fullName: r.full_name || '',
    branch: r.branch || '',
    bisnisUnit: r.bisnis_unit || '',
    siteBisnis: r.site_bisnis || '',
    jabatan: r.jabatan || '',
    departemen: r.departemen || '',
    kotaKtp: r.kota_ktp || '',
    kecamatanKtp: r.kecamatan_ktp || '',
    desaKtp: r.desa_ktp || '',
    tempatLahir: r.tempat_lahir || '',
    tanggalLahir: r.tanggal_lahir || '',
    jenisKelamin: r.jenis_kelamin || '',
    statusKontrak: r.status_kontrak || 'Aktif',
    statusPtkp: r.status_ptkp || '',
    doj: r.doj || '',
    tandaTangan: r.tanda_tangan || '',
    kontrakMulai: r.kontrak_mulai || '',
    kontrakBerakhir: r.kontrak_berakhir || '',
    noHp: r.no_hp || '',
    alamat: r.alamat || '',
    docs: r.docs || {},
    history: Array.isArray(r.history) ? r.history : [],
    createdAt: r.created_at,
    createdBy: r.created_by || ''
  };
  if (r.updated_at) obj.updatedAt = r.updated_at;
  if (r.updated_by) obj.updatedBy = r.updated_by;
  return obj;
}

async function readAll() {
  if (!isSupabaseEnabled()) return readLocalAll();
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('direct_employees')
    .select('*')
    .order('created_at', { ascending: false });
  throwIfError(error, 'Gagal mengambil data karyawan direct');
  return (data || []).map(rowToEmployee);
}

async function readDepts() {
  if (!isSupabaseEnabled()) return readLocalDepts();
  const supabase = getSupabase();
  const { data, error } = await supabase.from('direct_departments').select('name').order('name', { ascending: true });
  throwIfError(error, 'Gagal mengambil data departemen');
  if (!data || data.length === 0) {
    const { error: seedErr } = await supabase
      .from('direct_departments')
      .upsert(DEFAULT_DEPTS.map(name => ({ name })), { onConflict: 'name' });
    if (!seedErr) return [...DEFAULT_DEPTS];
  }
  return (data || []).map(r => r.name);
}

async function addDeptIfMissing(name) {
  if (!name) return;
  await addDeptsIfMissing([name]);
}

async function addDeptsIfMissing(names) {
  const unique = [];
  const seenInput = new Set();
  for (const raw of (Array.isArray(names) ? names : [])) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (seenInput.has(low)) continue;
    seenInput.add(low);
    unique.push(clean);
  }
  if (!unique.length) return;

  const depts = await readDepts();
  const existingSet = new Set(depts.map(d => d.toLowerCase()));
  const missing = unique.filter(n => !existingSet.has(n.toLowerCase()));
  if (!missing.length) return;

  if (!isSupabaseEnabled()) {
    writeLocalDepts([...depts, ...missing]);
    return;
  }
  const supabase = getSupabase();
  const { error } = await supabase
    .from('direct_departments')
    .upsert(missing.map(name => ({ name })), { onConflict: 'name' });
  throwIfError(error, 'Gagal menambah departemen');
}

/**
 * Ambil seluruh key unik (id, employeeId, nikKtp, fullName) dari Supabase secara terpaginasi
 * agar pengecekan duplikat tetap akurat meski jumlah karyawan > 1.000 baris.
 */
async function readAllEmployeeKeys() {
  if (!isSupabaseEnabled()) {
    return readLocalAll().map(e => ({
      id: e.id,
      employeeId: e.employeeId || '',
      nikKtp: String(e.nikKtp || ''),
      fullName: e.fullName || ''
    }));
  }
  const supabase = getSupabase();
  const pageSize = 1000;
  const all = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('direct_employees')
      .select('id, employee_id, nik_ktp, full_name')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    throwIfError(error, 'Gagal memeriksa data karyawan existing');
    const batch = data || [];
    for (const r of batch) {
      all.push({
        id: r.id,
        employeeId: r.employee_id || '',
        nikKtp: String(r.nik_ktp || ''),
        fullName: r.full_name || ''
      });
    }
    if (batch.length < pageSize) break;
  }
  return all;
}

function getMaxEmpIdNumber(list) {
  return list.reduce((m, e) => {
    const match = /^emp-(\d+)$/.exec(String(e.id || ''));
    return match ? Math.max(m, parseInt(match[1], 10)) : m;
  }, 0);
}

function buildEmployeeRecord(fields, id, username, now, action = 'Data Karyawan Ditambahkan', extraNote = '') {
  const siteNote = `Site: ${fields.siteBisnis}${fields.jabatan ? ` • Posisi: ${fields.jabatan}` : ''}`;
  const statusKontrak = fields.statusKontrak || 'Aktif';
  const statusKepegawaian = normalizeEmploymentStatus(fields.statusKepegawaian, statusKontrak);
  return {
    id,
    employeeId: fields.employeeId || '',
    nikKtp: fields.nikKtp,
    fullName: fields.fullName,
    branch: fields.branch || '',
    bisnisUnit: fields.bisnisUnit || '',
    siteBisnis: fields.siteBisnis,
    jabatan: fields.jabatan || '',
    departemen: fields.departemen || '',
    kotaKtp: fields.kotaKtp || '',
    kecamatanKtp: fields.kecamatanKtp || '',
    desaKtp: fields.desaKtp || '',
    tempatLahir: fields.tempatLahir || '',
    tanggalLahir: fields.tanggalLahir || '',
    jenisKelamin: fields.jenisKelamin || '',
    statusKontrak,
    statusPtkp: fields.statusPtkp || '',
    doj: fields.doj || '',
    tandaTangan: fields.tandaTangan || '',
    kontrakMulai: fields.kontrakMulai || '',
    kontrakBerakhir: fields.kontrakBerakhir || '',
    noHp: fields.noHp || '',
    alamat: fields.alamat || '',
    docs: {
      pkwt: null,
      bpjsKesehatan: null,
      bpjsKetenagakerjaan: null,
      signature: null,
      lainnya: [],
      statusKepegawaian
    },
    history: [
      {
        date: now,
        action,
        note: extraNote ? `${siteNote} • ${extraNote}` : siteNote,
        by: username
      }
    ],
    createdAt: now,
    createdBy: username
  };
}

function computeCompleteness(emp) {
  const docs = emp.docs || {};
  const missing = [];
  const complete = [];
  const missingItems = [];
  const completeItems = [];
  for (const d of REQUIRED_DOCS) {
    if (docs[d.key] && (docs[d.key].path || docs[d.key].originalName)) {
      complete.push(d.label);
      completeItems.push({ key: d.key, label: d.label });
    } else {
      missing.push(d.label);
      missingItems.push({ key: d.key, label: d.label });
    }
  }
  const extraCount = Array.isArray(docs.lainnya) ? docs.lainnya.length : 0;
  return {
    missing,
    complete,
    missingItems,
    completeItems,
    extraCount,
    isComplete: missing.length === 0
  };
}

function normalizeEmployee(emp) {
  const docs = emp.docs && typeof emp.docs === 'object' ? emp.docs : {};
  const normalizedDocs = {
    pkwt: docs.pkwt || null,
    bpjsKesehatan: docs.bpjsKesehatan || null,
    bpjsKetenagakerjaan: docs.bpjsKetenagakerjaan || null,
    signature: docs.signature || null,
    lainnya: Array.isArray(docs.lainnya) ? docs.lainnya : []
  };
  const statusKontrak = normalizeContractStatus(emp.statusKontrak);
  const rawEmpStatus = emp.statusKepegawaian !== undefined ? emp.statusKepegawaian : docs.statusKepegawaian;
  const statusKepegawaian = normalizeEmploymentStatus(rawEmpStatus, statusKontrak);
  const completeness = computeCompleteness({ ...emp, docs: normalizedDocs });
  const tandaTangan = String(emp.tandaTangan || (normalizedDocs.signature && normalizedDocs.signature.path) || '').trim();
  const doj = parseValidYmd(emp.doj) || '';
  const tanggalLahir = parseValidYmd(emp.tanggalLahir) || '';
  return {
    ...emp,
    statusKontrak,
    statusKepegawaian,
    statusPtkp: String(emp.statusPtkp || '').trim(),
    tempatLahir: String(emp.tempatLahir || '').trim(),
    tanggalLahir,
    jenisKelamin: String(emp.jenisKelamin || '').trim(),
    doj,
    tandaTangan,
    docs: normalizedDocs,
    history: Array.isArray(emp.history) ? emp.history : [],
    completeness
  };
}

function nextId(list) {
  const max = list.reduce((m, e) => {
    const match = /^emp-(\d+)$/.exec(String(e.id || ''));
    return match ? Math.max(m, parseInt(match[1], 10)) : m;
  }, 0);
  return `emp-${String(max + 1).padStart(3, '0')}`;
}

const uploadDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, !!DOC_EXT[file.mimetype])
}).single('file');

const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMPORT_FILE_BYTES, files: 1 }
}).single('file');

function handleExcelUpload(req, res, handler) {
  uploadExcel(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: `Ukuran file terlalu besar. Maksimal ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB.`
        });
      }
      return res.status(400).json({
        success: false,
        message: `Gagal membaca file unggahan: ${err.message || 'kesalahan server'}`
      });
    }
    const fileCheck = validateExcelUploadFile(req.file);
    if (!fileCheck.ok) {
      return res.status(400).json({ success: false, message: fileCheck.message });
    }
    try {
      await handler(req, res);
    } catch (procErr) {
      const msg = procErr && procErr.message ? procErr.message : 'Gagal memproses file Excel.';
      const isUserInputErr = /Header kolom|Sheet Excel|File Excel|Tidak ada baris|Jumlah baris|tidak memiliki sheet/i.test(msg);
      return res.status(isUserInputErr ? 400 : 500).json({ success: false, message: msg });
    }
  });
}

function isAllowedScanFile(file) {
  if (!file) return false;
  if (DOC_EXT[file.mimetype]) return true;
  const lower = String(file.originalname || '').toLowerCase();
  if (file.mimetype === 'application/x-pdf' || (file.mimetype === 'application/octet-stream' && lower.endsWith('.pdf'))) {
    return true;
  }
  return /\.(pdf|jpe?g|png|webp)$/i.test(lower);
}

function getScanExt(file) {
  if (DOC_EXT[file.mimetype]) return DOC_EXT[file.mimetype];
  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  if (['.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return ext === '.jpeg' ? '.jpg' : ext;
  return '.bin';
}

const uploadScan = multer({
  storage: multer.diskStorage({
    destination: SCAN_TMP_DIR,
    filename: (req, file, cb) => cb(null, 'scan_' + crypto.randomBytes(12).toString('hex') + getScanExt(file))
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 11 },
  fileFilter: (req, file, cb) => cb(null, isAllowedScanFile(file))
}).fields([
  { name: 'file', maxCount: 1 },
  { name: 'ocrImages', maxCount: 10 }
]);

// Semua endpoint Karyawan Direct wajib login & khusus Divisi Operasional (+ Administrator)
router.use(requireDirectAccessApi);

// GET /api/direct-employees
router.get('/', async (req, res) => {
  try {
    const [rawList, departments] = await Promise.all([readAll(), readDepts()]);
    const list = rawList.map(normalizeEmployee);
    const incomplete = list.filter(e => !e.completeness.isComplete).length;
    const complete = list.length - incomplete;
    const activeContract = list.filter(e => e.statusKontrak === 'Aktif').length;
    const expiringContract = list.filter(e => e.statusKontrak === 'Mendekati').length;
    const expiredContract = list.filter(e => e.statusKontrak === 'Habis').length;

    res.json({
      success: true,
      data: list,
      departments,
      stats: {
        total: list.length,
        incomplete,
        complete,
        activeContract,
        expiringContract,
        expiredContract
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/direct-employees/contracts/summary (3 kartu + agregasi Level 1 per site)
router.get('/contracts/summary', async (req, res) => {
  try {
    const list = (await readAll()).map(normalizeEmployee);
    const summary = buildContractSummary(list, {
      windowDays: req.query.windowDays
    });
    res.json({ success: true, ...summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/direct-employees/contracts/site (Level 2 detail karyawan pada satu site)
router.get('/contracts/site', async (req, res) => {
  try {
    const list = (await readAll()).map(normalizeEmployee);
    const detail = buildSiteContractDetail(list, {
      siteBisnis: req.query.siteBisnis,
      bisnisUnit: req.query.bisnisUnit,
      branch: req.query.branch,
      status: req.query.status
    }, {
      windowDays: req.query.windowDays
    });
    res.json({ success: true, ...detail });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/direct-employees/contracts/renew (Perpanjang PKWT satuan / massal)
router.post('/contracts/renew', async (req, res) => {
  try {
    const b = req.body || {};
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(x => String(x || '').trim()).filter(Boolean))] : [];
    const kontrakMulai = parseValidYmd(b.kontrakMulai);
    const kontrakBerakhir = parseValidYmd(b.kontrakBerakhir);
    const note = String(b.note || '').trim();

    if (!ids.length) {
      return res.status(400).json({ success: false, message: 'Pilih minimal 1 karyawan untuk diperpanjang PKWT-nya.' });
    }
    if (!kontrakMulai || !kontrakBerakhir) {
      return res.status(400).json({ success: false, message: 'Tanggal mulai dan akhir kontrak baru wajib diisi dengan format valid.' });
    }
    if (kontrakBerakhir < kontrakMulai) {
      return res.status(400).json({ success: false, message: 'Tanggal akhir kontrak baru tidak boleh lebih awal dari tanggal mulai.' });
    }

    const list = await readAll();
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    const updatedRows = [];
    const changedItems = [];

    for (let i = 0; i < list.length; i++) {
      if (!idSet.has(list[i].id)) continue;
      const prev = list[i];
      const prevPeriod = `${prev.kontrakMulai || '-'} s/d ${prev.kontrakBerakhir || '-'}`;
      const newPeriod = `${kontrakMulai} s/d ${kontrakBerakhir}`;
      const history = Array.isArray(prev.history) ? [...prev.history] : [];
      history.unshift({
        date: now,
        action: 'Perpanjangan PKWT',
        note: `Periode: ${prevPeriod} → ${newPeriod}${note ? ` | ${note}` : ''}`,
        by: req.session.user.username
      });
      list[i] = {
        ...prev,
        statusKontrak: 'Aktif',
        kontrakMulai,
        kontrakBerakhir,
        history: history.slice(0, 50),
        updatedAt: now,
        updatedBy: req.session.user.username
      };
      changedItems.push(list[i]);
      updatedRows.push(normalizeEmployee(list[i]));
    }

    if (!updatedRows.length) {
      return res.status(404).json({ success: false, message: 'Data karyawan yang dipilih tidak ditemukan.' });
    }

    if (!isSupabaseEnabled()) {
      writeLocalAll(list);
    } else {
      const supabase = getSupabase();
      const { error: upErr } = await supabase
        .from('direct_employees')
        .upsert(changedItems.map(employeeToRow), { onConflict: 'id' });
      throwIfError(upErr, 'Gagal memperbarui kontrak karyawan');
    }

    const summary = buildContractSummary(list.map(normalizeEmployee));

    res.json({
      success: true,
      message: `Perpanjangan PKWT berhasil untuk ${updatedRows.length} karyawan.`,
      updatedCount: updatedRows.length,
      updated: updatedRows,
      summary
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/direct-employees
router.post('/', async (req, res) => {
  try {
    const b = req.body || {};
    const { data: fields } = validateEmployeeInput(b, { strictImport: false });

    if (!fields.fullName || fields.fullName.length > 120) {
      return res.status(400).json({ success: false, message: 'Nama lengkap wajib diisi (maks. 120 karakter).' });
    }
    if (!fields.nikKtp || !/^\d{8,20}$/.test(fields.nikKtp)) {
      return res.status(400).json({ success: false, message: 'NIK KTP wajib diisi berupa 8–20 digit angka.' });
    }
    if (!fields.siteBisnis) {
      return res.status(400).json({ success: false, message: 'Site Bisnis wajib diisi.' });
    }

    const list = await readAll();
    if (list.some(e => String(e.nikKtp) === fields.nikKtp)) {
      return res.status(409).json({ success: false, message: `NIK KTP ${fields.nikKtp} sudah terdaftar.` });
    }

    const now = new Date().toISOString();
    if (b.statusKepegawaian !== undefined) {
      fields.statusKepegawaian = normalizeEmploymentStatus(b.statusKepegawaian, fields.statusKontrak);
    }
    const created = buildEmployeeRecord(fields, nextId(list), req.session.user.username, now, 'Data Karyawan Ditambahkan');

    if (!isSupabaseEnabled()) {
      list.unshift(created);
      writeLocalAll(list);
    } else {
      const supabase = getSupabase();
      const { error: insErr } = await supabase.from('direct_employees').insert(employeeToRow(created));
      throwIfError(insErr, 'Gagal menambah karyawan direct');
    }

    if (fields.departemen) {
      await addDeptIfMissing(fields.departemen);
    }

    res.status(201).json({
      success: true,
      message: `Karyawan "${fields.fullName}" berhasil ditambahkan.`,
      data: normalizeEmployee(created)
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ================= IMPORT DATA KARYAWAN DARI EXCEL =================

// GET /api/direct-employees/import/columns
router.get('/import/columns', (req, res) => {
  res.json({
    success: true,
    maxFileBytes: MAX_IMPORT_FILE_BYTES,
    maxRows: MAX_IMPORT_ROWS,
    businessUnits: VALID_BUSINESS_UNITS,
    columns: getColumnGuide()
  });
});

// GET /api/direct-employees/import/template
router.get('/import/template', (req, res) => {
  try {
    const buffer = buildImportTemplateBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="template-import-karyawan-direct.xlsx"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, message: `Gagal membuat template Excel: ${err.message}` });
  }
});

// POST /api/direct-employees/import/preview
router.post('/import/preview', (req, res) => {
  handleExcelUpload(req, res, async () => {
    const rawBu = String((req.body && req.body.bisnisUnit) || '').trim();
    const defaultBisnisUnit = normalizeDefaultBisnisUnit(rawBu);
    if (rawBu && !defaultBisnisUnit) {
      return res.status(400).json({
        success: false,
        message: `Bisnis Unit "${rawBu}" tidak valid. Pilih salah satu: ${VALID_BUSINESS_UNITS.join(', ')}.`
      });
    }
    const existingKeys = await readAllEmployeeKeys();
    const parsed = parseAndValidateExcelBuffer(req.file.buffer, existingKeys, { defaultBisnisUnit });
    res.json({
      success: true,
      fileName: req.file.originalname,
      storageMode: isSupabaseEnabled() ? 'supabase' : 'json',
      ...parsed
    });
  });
});

// POST /api/direct-employees/import/commit
router.post('/import/commit', (req, res) => {
  handleExcelUpload(req, res, async () => {
    const rawBu = String((req.body && req.body.bisnisUnit) || '').trim();
    const defaultBisnisUnit = normalizeDefaultBisnisUnit(rawBu);
    if (rawBu && !defaultBisnisUnit) {
      return res.status(400).json({
        success: false,
        message: `Bisnis Unit "${rawBu}" tidak valid. Pilih salah satu: ${VALID_BUSINESS_UNITS.join(', ')}.`
      });
    }
    const existingKeys = await readAllEmployeeKeys();
    const parsed = parseAndValidateExcelBuffer(req.file.buffer, existingKeys, { defaultBisnisUnit });
    const username = req.session.user.username;
    const now = new Date().toISOString();

    const imported = [];
    const duplicates = [];
    const failed = [];
    const toInsert = [];

    let seq = getMaxEmpIdNumber(existingKeys);

    for (const row of parsed.rows) {
      if (row.status === 'invalid') {
        failed.push({
          sheetName: row.sheetName || '',
          rowNumber: row.rowNumber,
          nikKtp: row.data.nikKtp || '',
          employeeId: row.data.employeeId || '',
          fullName: row.data.fullName || '',
          reason: row.errors.join(' ')
        });
        continue;
      }
      if (row.status === 'duplicate') {
        duplicates.push({
          sheetName: row.sheetName || '',
          rowNumber: row.rowNumber,
          nikKtp: row.data.nikKtp || '',
          employeeId: row.data.employeeId || '',
          fullName: row.data.fullName || '',
          reason: row.duplicateReasons.join(' ')
        });
        continue;
      }

      seq += 1;
      const newId = `emp-${String(seq).padStart(3, '0')}`;
      const record = buildEmployeeRecord(
        row.data,
        newId,
        username,
        now,
        'Import Data Excel',
        `File: ${req.file.originalname} (sheet ${row.sheetName || '-'}, baris ${row.rowNumber})`
      );
      toInsert.push({ sheetName: row.sheetName || '', rowNumber: row.rowNumber, record });
    }

    if (toInsert.length > 0) {
      if (!isSupabaseEnabled()) {
        const currentList = readLocalAll();
        const existingNik = new Set(currentList.map(e => String(e.nikKtp || '').trim()));
        const existingEmpId = new Set(
          currentList.map(e => String(e.employeeId || '').trim().toLowerCase()).filter(Boolean)
        );
        const insertedLocal = [];
        for (const item of toInsert) {
          const rec = item.record;
          const empIdLow = String(rec.employeeId || '').trim().toLowerCase();
          if (existingNik.has(rec.nikKtp)) {
            duplicates.push({
              sheetName: item.sheetName,
              rowNumber: item.rowNumber,
              nikKtp: rec.nikKtp,
              employeeId: rec.employeeId,
              fullName: rec.fullName,
              reason: `NIK KTP ${rec.nikKtp} sudah terdaftar.`
            });
            continue;
          }
          if (empIdLow && existingEmpId.has(empIdLow)) {
            duplicates.push({
              sheetName: item.sheetName,
              rowNumber: item.rowNumber,
              nikKtp: rec.nikKtp,
              employeeId: rec.employeeId,
              fullName: rec.fullName,
              reason: `ID Karyawan ${rec.employeeId} sudah terdaftar.`
            });
            continue;
          }
          insertedLocal.push(rec);
          existingNik.add(rec.nikKtp);
          if (empIdLow) existingEmpId.add(empIdLow);
          imported.push({
            sheetName: item.sheetName,
            rowNumber: item.rowNumber,
            id: rec.id,
            nikKtp: rec.nikKtp,
            employeeId: rec.employeeId,
            fullName: rec.fullName,
            siteBisnis: rec.siteBisnis
          });
        }
        if (insertedLocal.length > 0) {
          writeLocalAll([...insertedLocal.reverse(), ...currentList]);
        }
      } else {
        const supabase = getSupabase();
        const CHUNK_SIZE = 50;
        for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
          const chunk = toInsert.slice(i, i + CHUNK_SIZE);
          const rowsPayload = chunk.map(item => employeeToRow(item.record));
          const { error: batchErr } = await supabase.from('direct_employees').insert(rowsPayload);

          if (!batchErr) {
            for (const item of chunk) {
              imported.push({
                sheetName: item.sheetName,
                rowNumber: item.rowNumber,
                id: item.record.id,
                nikKtp: item.record.nikKtp,
                employeeId: item.record.employeeId,
                fullName: item.record.fullName,
                siteBisnis: item.record.siteBisnis
              });
            }
          } else {
            // Fallback per baris agar baris valid lain tetap tersimpan dan baris bermasalah terlaporkan akurat
            for (const item of chunk) {
              const { error: singleErr } = await supabase
                .from('direct_employees')
                .insert(employeeToRow(item.record));
              if (!singleErr) {
                imported.push({
                  sheetName: item.sheetName,
                  rowNumber: item.rowNumber,
                  id: item.record.id,
                  nikKtp: item.record.nikKtp,
                  employeeId: item.record.employeeId,
                  fullName: item.record.fullName,
                  siteBisnis: item.record.siteBisnis
                });
              } else {
                const isUniqueConflict = singleErr.code === '23505'
                  || /duplicate key|unique constraint/i.test(String(singleErr.message || ''));
                if (isUniqueConflict) {
                  duplicates.push({
                    sheetName: item.sheetName,
                    rowNumber: item.rowNumber,
                    nikKtp: item.record.nikKtp,
                    employeeId: item.record.employeeId,
                    fullName: item.record.fullName,
                    reason: `NIK KTP ${item.record.nikKtp} atau ID sudah terdaftar di database (dilewati).`
                  });
                } else {
                  failed.push({
                    sheetName: item.sheetName,
                    rowNumber: item.rowNumber,
                    nikKtp: item.record.nikKtp,
                    employeeId: item.record.employeeId,
                    fullName: item.record.fullName,
                    reason: singleErr.message || 'Gagal menyimpan baris ke Supabase.'
                  });
                }
              }
            }
          }
        }
      }

      // Sinkronkan departemen baru dari baris yang berhasil diimport
      const importedDepts = imported
        .map(imp => toInsert.find(t => t.rowNumber === imp.rowNumber)?.record?.departemen || '')
        .filter(Boolean);
      if (importedDepts.length > 0) {
        try {
          await addDeptsIfMissing(importedDepts);
        } catch (deptErr) {
          console.warn('⚠️  Gagal sinkronisasi departemen hasil import Excel:', deptErr.message);
        }
      }
    }

    const total = parsed.summary.total;
    const msg = `Import selesai: ${imported.length} berhasil, ${duplicates.length} duplikat dilewati, ${failed.length} gagal dari total ${total} baris.`;

    res.json({
      success: true,
      message: msg,
      fileName: req.file.originalname,
      storageMode: isSupabaseEnabled() ? 'supabase' : 'json',
      summary: {
        total,
        imported: imported.length,
        skippedDuplicate: duplicates.length,
        failed: failed.length
      },
      results: {
        imported,
        duplicates,
        failed
      }
    });
  });
});

// PATCH /api/direct-employees/:id
router.patch('/:id', async (req, res) => {
  try {
    const list = await readAll();
    const idx = list.findIndex(e => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ success: false, message: 'Data karyawan tidak ditemukan.' });

    const prev = list[idx];
    const b = req.body || {};
    const fullName = String(b.fullName !== undefined ? b.fullName : prev.fullName).trim();
    const nikKtp = String(b.nikKtp !== undefined ? b.nikKtp : prev.nikKtp).trim();
    const siteBisnis = String(b.siteBisnis !== undefined ? b.siteBisnis : prev.siteBisnis).trim();

    if (!fullName || fullName.length > 120) {
      return res.status(400).json({ success: false, message: 'Nama lengkap wajib diisi.' });
    }
    if (!nikKtp || !/^\d{8,20}$/.test(nikKtp)) {
      return res.status(400).json({ success: false, message: 'NIK KTP harus berupa 8–20 digit angka.' });
    }
    if (list.some((e, i) => i !== idx && String(e.nikKtp) === nikKtp)) {
      return res.status(409).json({ success: false, message: `NIK KTP ${nikKtp} sudah digunakan karyawan lain.` });
    }

    const nextStatus = b.statusKontrak !== undefined
      ? normalizeContractStatus(b.statusKontrak)
      : normalizeContractStatus(prev.statusKontrak);

    const prevDocs = prev.docs && typeof prev.docs === 'object' ? prev.docs : {};
    const prevEmpStatus = normalizeEmploymentStatus(prevDocs.statusKepegawaian, prev.statusKontrak);
    const nextEmpStatus = b.statusKepegawaian !== undefined
      ? normalizeEmploymentStatus(b.statusKepegawaian, nextStatus)
      : prevEmpStatus;
    const nextDocs = { ...prevDocs, statusKepegawaian: nextEmpStatus };

    const nextDept = b.departemen !== undefined ? String(b.departemen).trim() : (prev.departemen || '');
    const now = new Date().toISOString();
    const changes = [];
    if (nextEmpStatus !== prevEmpStatus) changes.push(`Status kepegawaian: ${prevEmpStatus} → ${nextEmpStatus}`);
    if (nextStatus !== prev.statusKontrak) changes.push(`Status kontrak: ${prev.statusKontrak} → ${nextStatus}`);
    if (siteBisnis !== prev.siteBisnis) changes.push(`Site: ${prev.siteBisnis || '-'} → ${siteBisnis || '-'}`);
    if ((b.jabatan !== undefined ? String(b.jabatan).trim() : prev.jabatan) !== prev.jabatan) {
      changes.push(`Posisi: ${prev.jabatan || '-'} → ${String(b.jabatan).trim() || '-'}`);
    }

    const history = Array.isArray(prev.history) ? [...prev.history] : [];
    history.unshift({
      date: now,
      action: 'Perubahan Data Karyawan',
      note: changes.length ? changes.join(' | ') : (String(b.historyNote || '').trim() || 'Pembaruan profil karyawan'),
      by: req.session.user.username
    });

    const updated = {
      ...prev,
      employeeId: b.employeeId !== undefined ? String(b.employeeId).trim() : (prev.employeeId || ''),
      nikKtp,
      fullName,
      branch: b.branch !== undefined ? String(b.branch).trim() : (prev.branch || ''),
      bisnisUnit: b.bisnisUnit !== undefined ? String(b.bisnisUnit).trim() : (prev.bisnisUnit || ''),
      siteBisnis,
      jabatan: b.jabatan !== undefined ? String(b.jabatan).trim() : (prev.jabatan || ''),
      departemen: nextDept,
      kotaKtp: b.kotaKtp !== undefined ? String(b.kotaKtp).trim() : (prev.kotaKtp || ''),
      kecamatanKtp: b.kecamatanKtp !== undefined ? String(b.kecamatanKtp).trim() : (prev.kecamatanKtp || ''),
      desaKtp: b.desaKtp !== undefined ? String(b.desaKtp).trim() : (prev.desaKtp || ''),
      tempatLahir: b.tempatLahir !== undefined ? String(b.tempatLahir).trim() : (prev.tempatLahir || ''),
      tanggalLahir: b.tanggalLahir !== undefined ? (parseValidYmd(b.tanggalLahir) || '') : (parseValidYmd(prev.tanggalLahir) || ''),
      jenisKelamin: b.jenisKelamin !== undefined ? String(b.jenisKelamin).trim() : (prev.jenisKelamin || ''),
      statusKontrak: nextStatus,
      statusPtkp: b.statusPtkp !== undefined ? String(b.statusPtkp).trim() : (prev.statusPtkp || ''),
      doj: b.doj !== undefined ? (parseValidYmd(b.doj) || '') : (parseValidYmd(prev.doj) || ''),
      tandaTangan: b.tandaTangan !== undefined ? String(b.tandaTangan).trim() : (prev.tandaTangan || ''),
      kontrakMulai: b.kontrakMulai !== undefined ? (parseValidYmd(b.kontrakMulai) || '') : (prev.kontrakMulai || ''),
      kontrakBerakhir: b.kontrakBerakhir !== undefined ? (parseValidYmd(b.kontrakBerakhir) || '') : (prev.kontrakBerakhir || ''),
      noHp: b.noHp !== undefined ? String(b.noHp).trim() : (prev.noHp || ''),
      alamat: b.alamat !== undefined ? String(b.alamat).trim() : (prev.alamat || ''),
      docs: nextDocs,
      history: history.slice(0, 50),
      updatedAt: now,
      updatedBy: req.session.user.username
    };

    if (!isSupabaseEnabled()) {
      list[idx] = updated;
      writeLocalAll(list);
    } else {
      const supabase = getSupabase();
      const { error: upErr } = await supabase.from('direct_employees').update(employeeToRow(updated)).eq('id', req.params.id);
      throwIfError(upErr, 'Gagal memperbarui data karyawan');
    }

    if (nextDept) {
      await addDeptIfMissing(nextDept);
    }

    res.json({
      success: true,
      message: `Data karyawan "${fullName}" berhasil diperbarui.`,
      data: normalizeEmployee(updated)
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/direct-employees/scan-pkwt (Scan foto/PDF PKWT via Gemini Vision/OCR dan validasi ketidaksesuaian)
router.post('/scan-pkwt', (req, res) => {
  uploadScan(req, res, async (err) => {
    const uploadedMain = req.files && Array.isArray(req.files.file) ? req.files.file[0] : null;
    const uploadedOcrImages = req.files && Array.isArray(req.files.ocrImages) ? req.files.ocrImages : [];
    const cleanup = () => {
      if (uploadedMain && uploadedMain.path) fs.unlink(uploadedMain.path, () => {});
      for (const img of uploadedOcrImages) {
        if (img && img.path) fs.unlink(img.path, () => {});
      }
    };
    if (err) {
      cleanup();
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ success: false, errorCode: 'FILE_TOO_LARGE', message: 'File terlalu besar (maks 15 MB)' });
      }
      return res.status(400).json({ success: false, errorCode: 'UPLOAD_ERROR', message: `Gagal memproses file scan: ${err.message || 'kesalahan server'}` });
    }
    if (!uploadedMain) {
      cleanup();
      return res.status(400).json({ success: false, errorCode: 'FILE_CORRUPT', message: 'File tidak dapat dibuka / rusak / terproteksi password' });
    }
    if (uploadedMain.size === 0) {
      cleanup();
      return res.status(400).json({ success: false, errorCode: 'FILE_CORRUPT', message: 'File tidak dapat dibuka / rusak / terproteksi password' });
    }

    try {
      const employeeId = String((req.body && req.body.employeeId) || '').trim();
      const clientText = String((req.body && req.body.clientText) || '');
      const startPage = parseInt(req.body && req.body.startPage, 10) || 1;
      const endPage = parseInt(req.body && req.body.endPage, 10) || 3;
      const list = (await readAll()).map(normalizeEmployee);
      const targetEmployee = employeeId ? list.find(e => e.id === employeeId) || null : null;

      const isPdfFile = uploadedMain.mimetype === 'application/pdf'
        || uploadedMain.mimetype === 'application/x-pdf'
        || /\.pdf$/i.test(uploadedMain.originalname || '');

      const scanResult = await scanPkwtFile(
        uploadedMain.path,
        isPdfFile ? 'application/pdf' : uploadedMain.mimetype,
        {
          ocrImagePaths: uploadedOcrImages.map(f => f.path),
          clientText,
          startPage,
          endPage
        }
      );
      const validation = validatePkwtExtraction(scanResult.extracted, scanResult.rawText, targetEmployee, list);

      res.json({
        success: true,
        engine: scanResult.engine,
        extracted: scanResult.extracted,
        structuredJson: scanResult.structuredJson,
        pdfMeta: scanResult.pdfMeta || null,
        rawText: scanResult.rawText,
        validation,
        targetEmployee: targetEmployee
          ? { id: targetEmployee.id, fullName: targetEmployee.fullName, nikKtp: targetEmployee.nikKtp }
          : null
      });
    } catch (scanErr) {
      const code = scanErr?.code || 'OCR_SERVICE_ERROR';
      console.error(`[PKWT-SCAN] Error (${code}):`, scanErr?.message || scanErr);
      if (scanErr instanceof PdfReadError || code === 'FILE_CORRUPT') {
        return res.status(400).json({
          success: false,
          errorCode: 'FILE_CORRUPT',
          message: 'File tidak dapat dibuka / rusak / terproteksi password'
        });
      }
      if (scanErr instanceof ScanServiceError || code === 'OCR_TIMEOUT' || code === 'OCR_SERVICE_ERROR') {
        return res.status(503).json({
          success: false,
          errorCode: 'OCR_SERVICE_ERROR',
          message: 'Layanan OCR gagal / timeout / kuota habis, coba lagi'
        });
      }
      res.status(500).json({
        success: false,
        errorCode: 'OCR_SERVICE_ERROR',
        message: 'Layanan OCR gagal / timeout / kuota habis, coba lagi'
      });
    } finally {
      cleanup();
    }
  });
});

// POST /api/direct-employees/:id/docs (Upload dokumen karyawan)
router.post('/:id/docs', (req, res) => {
  uploadDoc(req, res, async (err) => {
    let savedUrl = '';
    const cleanup = async () => {
      if (savedUrl) await removeUploadedFile('direct-docs', savedUrl);
    };
    const fail = async (status, message) => {
      await cleanup();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'File terlalu besar (maks 15 MB)');
        return fail(400, `Gagal mengunggah dokumen: ${err.message || 'kesalahan server'}`);
      }

      const list = await readAll();
      const idx = list.findIndex(e => e.id === req.params.id);
      if (idx === -1) return fail(404, 'Data karyawan tidak ditemukan.');

      const docType = String((req.body && req.body.docType) || '').trim();
      const docLabel = String((req.body && req.body.docLabel) || '').trim();
      const validKeys = [...REQUIRED_DOCS.map(d => d.key), 'signature', 'lainnya'];

      if (!validKeys.includes(docType)) {
        return fail(400, 'Jenis dokumen tidak valid.');
      }
      if (!req.file) {
        return fail(400, 'File dokumen wajib dipilih (PDF, JPG, PNG, atau WEBP).');
      }

      const fname = crypto.randomBytes(12).toString('hex') + (DOC_EXT[req.file.mimetype] || '.bin');
      savedUrl = await saveUploadedFile('direct-docs', fname, req.file.buffer, req.file.mimetype);

      const emp = list[idx];
      const docs = emp.docs && typeof emp.docs === 'object' ? { ...emp.docs } : {};
      const now = new Date().toISOString();
      const fileInfo = {
        path: savedUrl,
        originalName: req.file.originalname,
        label: docType === 'lainnya'
          ? (docLabel || req.file.originalname)
          : (docType === 'signature' ? 'Tanda Tangan' : (REQUIRED_DOCS.find(d => d.key === docType)?.label || docType)),
        uploadedAt: now,
        uploadedBy: req.session.user.username
      };

      let nextTandaTangan = emp.tandaTangan || '';
      if (docType === 'lainnya') {
        const replacePath = String((req.body && req.body.replacePath) || '').trim();
        const arr = Array.isArray(docs.lainnya) ? [...docs.lainnya] : [];
        const repIdx = replacePath ? arr.findIndex(d => d.path === replacePath) : -1;
        if (repIdx !== -1) {
          if (arr[repIdx].path) await removeUploadedFile('direct-docs', arr[repIdx].path);
          arr[repIdx] = fileInfo;
          docs.lainnya = arr;
        } else {
          docs.lainnya = [...arr, fileInfo];
        }
      } else {
        if (docs[docType] && docs[docType].path) await removeUploadedFile('direct-docs', docs[docType].path);
        docs[docType] = fileInfo;
        if (docType === 'signature') nextTandaTangan = fileInfo.path;
      }

      const history = Array.isArray(emp.history) ? [...emp.history] : [];
      history.unshift({
        date: now,
        action: 'Upload Dokumen',
        note: `${fileInfo.label} (${req.file.originalname})`,
        by: req.session.user.username
      });

      const updated = {
        ...emp,
        tandaTangan: nextTandaTangan,
        docs,
        history: history.slice(0, 50),
        updatedAt: now,
        updatedBy: req.session.user.username
      };

      if (!isSupabaseEnabled()) {
        list[idx] = updated;
        writeLocalAll(list);
      } else {
        const supabase = getSupabase();
        const { error: upErr } = await supabase.from('direct_employees').update(employeeToRow(updated)).eq('id', req.params.id);
        throwIfError(upErr, 'Gagal menyimpan dokumen karyawan');
      }

      res.json({
        success: true,
        message: `Dokumen "${fileInfo.label}" berhasil diunggah.`,
        data: normalizeEmployee(updated)
      });
    } catch (e) {
      await cleanup();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// PATCH /api/direct-employees/:id/docs/:docType (Edit nama/label atau catatan dokumen)
router.patch('/:id/docs/:docType', async (req, res) => {
  try {
    const list = await readAll();
    const idx = list.findIndex(e => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ success: false, message: 'Data karyawan tidak ditemukan.' });

    const emp = list[idx];
    const docs = emp.docs && typeof emp.docs === 'object' ? { ...emp.docs } : {};
    const docType = req.params.docType;
    const label = String((req.body && req.body.label) || '').trim();
    const note = String((req.body && req.body.note) || '').trim();
    const now = new Date().toISOString();

    if (docType === 'lainnya') {
      const targetPath = String((req.body && req.body.path) || '');
      const arr = Array.isArray(docs.lainnya) ? [...docs.lainnya] : [];
      const dIdx = arr.findIndex(d => d.path === targetPath);
      if (dIdx === -1) return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan.' });
      arr[dIdx] = {
        ...arr[dIdx],
        label: label || arr[dIdx].label,
        note,
        updatedAt: now,
        updatedBy: req.session.user.username
      };
      docs.lainnya = arr;
    } else if (REQUIRED_DOCS.some(d => d.key === docType)) {
      if (!docs[docType]) return res.status(404).json({ success: false, message: 'Dokumen belum diunggah.' });
      docs[docType] = {
        ...docs[docType],
        note,
        updatedAt: now,
        updatedBy: req.session.user.username
      };
    } else {
      return res.status(400).json({ success: false, message: 'Jenis dokumen tidak valid.' });
    }

    const history = Array.isArray(emp.history) ? [...emp.history] : [];
    history.unshift({
      date: now,
      action: 'Edit Info Dokumen',
      note: `${label || docType}${note ? ` (${note})` : ''}`,
      by: req.session.user.username
    });

    const updated = { ...emp, docs, history: history.slice(0, 50), updatedAt: now, updatedBy: req.session.user.username };
    if (!isSupabaseEnabled()) {
      list[idx] = updated;
      writeLocalAll(list);
    } else {
      const supabase = getSupabase();
      const { error: upErr } = await supabase.from('direct_employees').update(employeeToRow(updated)).eq('id', req.params.id);
      throwIfError(upErr, 'Gagal memperbarui info dokumen');
    }

    res.json({ success: true, message: 'Info dokumen diperbarui.', data: normalizeEmployee(updated) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/direct-employees/:id/docs/:docType
router.delete('/:id/docs/:docType', async (req, res) => {
  try {
    const list = await readAll();
    const idx = list.findIndex(e => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ success: false, message: 'Data karyawan tidak ditemukan.' });

    const emp = list[idx];
    const docs = emp.docs && typeof emp.docs === 'object' ? { ...emp.docs } : {};
    const docType = req.params.docType;
    const now = new Date().toISOString();

    let nextTandaTangan = emp.tandaTangan || '';
    if (docType === 'lainnya') {
      const targetPath = String(req.query.path || '');
      const arr = Array.isArray(docs.lainnya) ? docs.lainnya : [];
      const found = arr.find(d => d.path === targetPath);
      if (!found) return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan.' });
      await removeUploadedFile('direct-docs', found.path);
      docs.lainnya = arr.filter(d => d.path !== targetPath);
    } else if (REQUIRED_DOCS.some(d => d.key === docType) || docType === 'signature') {
      if (docs[docType] && docs[docType].path) await removeUploadedFile('direct-docs', docs[docType].path);
      docs[docType] = null;
      if (docType === 'signature') nextTandaTangan = '';
    } else {
      return res.status(400).json({ success: false, message: 'Jenis dokumen tidak valid.' });
    }

    const history = Array.isArray(emp.history) ? [...emp.history] : [];
    history.unshift({
      date: now,
      action: 'Hapus Dokumen',
      note: `Dokumen ${docType} dihapus`,
      by: req.session.user.username
    });

    const updated = { ...emp, tandaTangan: nextTandaTangan, docs, history: history.slice(0, 50), updatedAt: now, updatedBy: req.session.user.username };
    if (!isSupabaseEnabled()) {
      list[idx] = updated;
      writeLocalAll(list);
    } else {
      const supabase = getSupabase();
      const { error: upErr } = await supabase.from('direct_employees').update(employeeToRow(updated)).eq('id', req.params.id);
      throwIfError(upErr, 'Gagal menghapus dokumen');
    }

    res.json({ success: true, message: 'Dokumen dihapus.', data: normalizeEmployee(updated) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

async function removeAllEmployeeDocs(emp) {
  const d = (emp && emp.docs) || {};
  const tasks = [];
  REQUIRED_DOCS.forEach(r => d[r.key] && d[r.key].path && tasks.push(removeUploadedFile('direct-docs', d[r.key].path)));
  if (d.signature && d.signature.path) tasks.push(removeUploadedFile('direct-docs', d.signature.path));
  if (Array.isArray(d.lainnya)) d.lainnya.forEach(x => x.path && tasks.push(removeUploadedFile('direct-docs', x.path)));
  await Promise.all(tasks);
}

// POST /api/direct-employees/bulk-delete
router.post('/bulk-delete', async (req, res) => {
  try {
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids : [];
    if (!ids.length) return res.status(400).json({ success: false, message: 'Pilih minimal 1 karyawan.' });
    const idSet = new Set(ids);
    const list = await readAll();
    const removedList = [];
    const kept = [];
    for (const emp of list) {
      if (idSet.has(emp.id)) {
        removedList.push(emp);
      } else {
        kept.push(emp);
      }
    }

    if (!isSupabaseEnabled()) {
      writeLocalAll(kept);
    } else if (removedList.length > 0) {
      const supabase = getSupabase();
      const { error: delErr } = await supabase.from('direct_employees').delete().in('id', removedList.map(e => e.id));
      throwIfError(delErr, 'Gagal menghapus karyawan secara massal');
    }

    await Promise.all(removedList.map(removeAllEmployeeDocs));
    res.json({ success: true, message: `${removedList.length} data karyawan berhasil dihapus.` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/direct-employees/:id
router.delete('/:id', async (req, res) => {
  try {
    const list = await readAll();
    const idx = list.findIndex(e => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ success: false, message: 'Data karyawan tidak ditemukan.' });

    const [removed] = list.splice(idx, 1);
    if (!isSupabaseEnabled()) {
      writeLocalAll(list);
    } else {
      const supabase = getSupabase();
      const { error: delErr } = await supabase.from('direct_employees').delete().eq('id', req.params.id);
      throwIfError(delErr, 'Gagal menghapus data karyawan');
    }

    await removeAllEmployeeDocs(removed);
    res.json({ success: true, message: `Karyawan "${removed.fullName}" berhasil dihapus.` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Kelola Departemen
router.get('/departments', async (req, res) => {
  try {
    res.json({ success: true, data: await readDepts() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/departments', async (req, res) => {
  try {
    const name = String((req.body && req.body.name) || '').trim();
    if (!name || name.length > 60) {
      return res.status(400).json({ success: false, message: 'Nama departemen wajib diisi (maks. 60 karakter).' });
    }
    const depts = await readDepts();
    if (depts.some(d => d.toLowerCase() === name.toLowerCase())) {
      return res.status(409).json({ success: false, message: `Departemen "${name}" sudah ada.` });
    }
    if (!isSupabaseEnabled()) {
      depts.push(name);
      writeLocalDepts(depts);
      return res.status(201).json({ success: true, message: `Departemen "${name}" ditambahkan.`, data: depts });
    }
    const supabase = getSupabase();
    const { error } = await supabase.from('direct_departments').insert({ name });
    throwIfError(error, 'Gagal menambah departemen');
    const updated = await readDepts();
    res.status(201).json({ success: true, message: `Departemen "${name}" ditambahkan.`, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/departments/:name', async (req, res) => {
  try {
    const target = decodeURIComponent(req.params.name || '').trim().toLowerCase();
    const depts = await readDepts();
    const matched = depts.find(d => d.toLowerCase() === target);
    if (!matched) {
      return res.status(404).json({ success: false, message: 'Departemen tidak ditemukan.' });
    }
    if (!isSupabaseEnabled()) {
      const next = depts.filter(d => d.toLowerCase() !== target);
      writeLocalDepts(next);
      return res.json({ success: true, message: 'Departemen dihapus.', data: next });
    }
    const supabase = getSupabase();
    const { error } = await supabase.from('direct_departments').delete().eq('name', matched);
    throwIfError(error, 'Gagal menghapus departemen');
    const updated = await readDepts();
    res.json({ success: true, message: 'Departemen dihapus.', data: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
