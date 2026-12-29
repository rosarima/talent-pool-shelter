require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { isSupabaseEnabled, getSupabase, getStorageBucket, ensureStorageBucket, throwIfError } = require('../server/supabaseClient');
const { getMimeTypeFromFilename } = require('../server/fileStorage');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

function readJson(filename, fallback) {
  const full = path.join(DATA_DIR, filename);
  if (!fs.existsSync(full)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (err) {
    console.warn(`⚠️  Gagal membaca ${filename}:`, err.message);
    return fallback;
  }
}

async function upsertInBatches(table, rows, conflictCol, batchSize = 100) {
  if (!rows.length) return 0;
  const supabase = getSupabase();
  let total = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict: conflictCol });
    throwIfError(error, `Gagal migrasi tabel "${table}"`);
    total += chunk.length;
  }
  return total;
}

async function migrateUploadsFolder(folder) {
  const dir = path.join(UPLOADS_DIR, folder);
  if (!fs.existsSync(dir)) return { uploaded: 0, skipped: 0 };
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const supabase = getSupabase();
  const bucket = getStorageBucket();
  let uploaded = 0;
  let skipped = 0;

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    // Template HTML lokal & logo tetap dilayani dari folder lokal
    if (entry.name.endsWith('.html') || entry.name === 'logo.jpg' || entry.name === 'logo.png') {
      skipped += 1;
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    const buffer = fs.readFileSync(fullPath);
    const objectPath = `${folder}/${entry.name}`;
    const { error } = await supabase.storage.from(bucket).upload(objectPath, buffer, {
      contentType: getMimeTypeFromFilename(entry.name),
      upsert: true
    });
    if (error) {
      throw new Error(`Gagal upload "${objectPath}": ${error.message}`);
    }
    uploaded += 1;
  }
  return { uploaded, skipped };
}

async function main() {
  if (!isSupabaseEnabled()) {
    console.error('❌ SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum diisi di file .env.');
    console.error('   Silakan lengkapi .env terlebih dahulu, jalankan supabase/schema.sql di SQL Editor Supabase, lalu jalankan ulang skrip ini.');
    process.exit(1);
  }

  console.log('🚀 Memulai migrasi data JSON & file uploads/ ke Supabase...');
  await ensureStorageBucket();

  // 1. Applicants
  const applicants = readJson('applicants.json', []);
  const applicantRows = (Array.isArray(applicants) ? applicants : []).map(a => ({
    id: String(a.id),
    sender_name: a.senderName || '',
    sender_email: a.senderEmail || '',
    subject: a.subject || '',
    received_date: a.receivedDate || null,
    received_date_formatted: a.receivedDateFormatted || '',
    body_text: a.bodyText || '',
    cv_file_name: a.cvFileName || null,
    cv_file_path: a.cvFilePath || null,
    status: a.status || 'Diterima',
    is_duplicate: Boolean(a.isDuplicate),
    stage: a.stage || 'Baru',
    cv_view_count: Number(a.cvViewCount) || 0,
    position: a.position || null,
    ai_score: a.aiScore !== undefined && a.aiScore !== null ? Number(a.aiScore) : null,
    ai_reason: a.aiReason || null,
    detected_skills: Array.isArray(a.detectedSkills) ? a.detectedSkills : [],
    qualification_match: a.qualificationMatch || null,
    rejected_at_stage: a.rejectedAtStage || null,
    rejection_note: a.rejectionNote || null,
    rejected_at: a.rejectedAt || null,
    rejected_by: a.rejectedBy || null,
    processed_at: a.processedAt || null
  }));
  console.log(`• applicants: ${await upsertInBatches('applicants', applicantRows, 'id')} baris`);

  // 2. Positions
  const positions = readJson('positions.json', []);
  const posRows = [...new Set((Array.isArray(positions) ? positions : []).map(p => String(p || '').trim()).filter(Boolean))]
    .map(name => ({ name }));
  console.log(`• positions: ${await upsertInBatches('positions', posRows, 'name')} baris`);

  // 3. Custom Qualifications
  const customQuals = readJson('custom-qualifications.json', []);
  const qualRows = (Array.isArray(customQuals) ? customQuals : [])
    .filter(q => q && q.position)
    .map(q => ({
      position: String(q.position).trim(),
      aliases: Array.isArray(q.aliases) ? q.aliases : [],
      education: q.education || null,
      gender: q.gender || 'any',
      age: q.age || null,
      experience: q.experience || null,
      criteria: Array.isArray(q.criteria) ? q.criteria : [],
      raw_requirements: Array.isArray(q.rawRequirements) ? q.rawRequirements : [],
      updated_at: new Date().toISOString()
    }));
  console.log(`• custom_qualifications: ${await upsertInBatches('custom_qualifications', qualRows, 'position')} baris`);

  // 4. Users
  const users = readJson('users.json', []);
  const userRows = (Array.isArray(users) ? users : []).map(u => ({
    id: String(u.id),
    username: String(u.username || '').trim(),
    password: String(u.password || ''),
    full_name: u.fullName || u.username || '',
    role: u.role || 'admin',
    created_at: u.createdAt || null,
    created_by: u.createdBy || null,
    updated_at: u.updatedAt || null,
    updated_by: u.updatedBy || null,
    password_updated_at: u.passwordUpdatedAt || null
  }));
  console.log(`• users: ${await upsertInBatches('users', userRows, 'id')} baris`);

  // 5. Assets & Sequences
  const assets = readJson('assets.json', []);
  const assetRows = (Array.isArray(assets) ? assets : []).map(a => ({
    code: String(a.code),
    name: a.name || '',
    category: a.category || 'Lainnya',
    quantity: Number(a.quantity) || 1,
    kondisi: a.kondisi || 'Baik',
    lokasi: a.lokasi || '',
    photo_path: a.photoPath || '',
    photos: Array.isArray(a.photos) ? a.photos : [],
    created_at: a.createdAt || new Date().toISOString(),
    created_by: a.createdBy || null,
    updated_at: a.updatedAt || null,
    updated_by: a.updatedBy || null
  }));
  console.log(`• assets: ${await upsertInBatches('assets', assetRows, 'code')} baris`);

  const seqObj = readJson('assets-seq.json', {});
  const seqRows = Object.entries(seqObj && typeof seqObj === 'object' ? seqObj : {})
    .map(([seq_key, last_seq]) => ({ seq_key, last_seq: Number(last_seq) || 0 }));
  console.log(`• asset_sequences: ${await upsertInBatches('asset_sequences', seqRows, 'seq_key')} baris`);

  // 6. Vehicles & Vehicle Logs
  const vehicles = readJson('vehicles.json', []);
  const vehicleRows = (Array.isArray(vehicles) ? vehicles : []).map(v => ({
    id: String(v.id),
    name: v.name || '',
    plate: v.plate || '',
    type: v.type || '',
    kondisi: v.kondisi || 'Baik',
    notes: v.notes || '',
    photo_path: v.photoPath || '',
    photos: Array.isArray(v.photos) ? v.photos : [],
    created_at: v.createdAt || new Date().toISOString(),
    created_by: v.createdBy || null,
    updated_at: v.updatedAt || null,
    updated_by: v.updatedBy || null
  }));
  console.log(`• vehicles: ${await upsertInBatches('vehicles', vehicleRows, 'id')} baris`);

  const vlogs = readJson('vehicle-logs.json', []);
  const vlogRows = (Array.isArray(vlogs) ? vlogs : []).map(l => ({
    id: String(l.id),
    vehicle_id: String(l.vehicleId),
    vehicle_name: l.vehicleName || '',
    vehicle_plate: l.vehiclePlate || '',
    borrower_name: l.borrowerName || '',
    tanggal: l.tanggal || '',
    waktu_mulai: l.waktuMulai || '',
    waktu_selesai: l.waktuSelesai || '',
    keterangan: l.keterangan || '',
    status: l.status || 'Terjadwal',
    kondisi_sebelum: l.kondisiSebelum || 'Baik',
    before_photos: Array.isArray(l.beforePhotos) ? l.beforePhotos : [],
    kondisi_sesudah: l.kondisiSesudah || '',
    after_photos: Array.isArray(l.afterPhotos) ? l.afterPhotos : [],
    catatan_sesudah: l.catatanSesudah || '',
    started_at: l.startedAt || null,
    finished_at: l.finishedAt || null,
    created_at: l.createdAt || new Date().toISOString(),
    created_by: l.createdBy || null,
    updated_at: l.updatedAt || null,
    updated_by: l.updatedBy || null
  }));
  console.log(`• vehicle_logs: ${await upsertInBatches('vehicle_logs', vlogRows, 'id')} baris`);

  // 7. Direct Employees & Departments
  const employees = readJson('direct-employees.json', []);
  const empRows = (Array.isArray(employees) ? employees : []).map(e => ({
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
  }));
  console.log(`• direct_employees: ${await upsertInBatches('direct_employees', empRows, 'id')} baris`);

  const depts = readJson('direct-departments.json', []);
  const deptRows = [...new Set((Array.isArray(depts) ? depts : []).map(d => String(d || '').trim()).filter(Boolean))]
    .map(name => ({ name }));
  console.log(`• direct_departments: ${await upsertInBatches('direct_departments', deptRows, 'name')} baris`);

  // 8. Upload files in uploads/* ke Supabase Storage
  console.log(`\n📦 Mengunggah file uploads/ ke Supabase Storage bucket "${getStorageBucket()}"...`);
  for (const folder of ['assets', 'cvs', 'direct-docs', 'vehicles']) {
    const res = await migrateUploadsFolder(folder);
    console.log(`• uploads/${folder}: ${res.uploaded} file diunggah${res.skipped ? ` (${res.skipped} template dilewati)` : ''}`);
  }

  console.log('\n✅ Migrasi selesai! Aplikasi siap dijalankan dengan Supabase.');
}

main().catch(err => {
  console.error('❌ Migrasi gagal:', err);
  process.exit(1);
});
