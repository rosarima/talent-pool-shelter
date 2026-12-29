const fs = require('fs');
const path = require('path');
const { isSupabaseEnabled, getSupabase, throwIfError } = require('./supabaseClient');

/**
 * Daftar bawaan posisi rekrutmen (urut abjad A-Z).
 */
const DEFAULT_POSITIONS = [
  'Admin Operasional',
  'Admin Return',
  'Baking',
  'Beauty Advisor',
  'Business Development',
  'Check Gudang',
  'Crew Store',
  'Customer service',
  'Cutting Packing',
  'Danru',
  'Driver Direksi',
  'Driver Expedisi',
  'Driver Logistik',
  'DSO',
  'DW Engineering',
  'Front Office',
  'Gardener',
  'General Affairs',
  'Hathery',
  'Helper',
  'HRD',
  'HRGA',
  'Kitchen',
  'Kurir',
  'Manager Store',
  'Office Boy / Cleaning Service',
  'Operator Laundry',
  'Operator Produksi',
  'Operator Reach Truck',
  'QC Incoming',
  'QC Line',
  'Resepsionis',
  'Sales',
  'Sales Merchandiser',
  'Sanitasi',
  'Security Guard',
  'Security Wanita',
  'Shift Leader',
  'Staff Admin',
  'TKBM',
  'Warehouse Helper',
  'Warehouse staff'
];

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'positions.json');

function sortPositions(list) {
  return [...list].sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
}

function normalizeUnique(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const clean = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return sortPositions(out);
}

function ensureFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    const initial = normalizeUnique(DEFAULT_POSITIONS);
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  return null;
}

async function getPositions() {
  if (!isSupabaseEnabled()) {
    const seeded = ensureFile();
    if (seeded) return seeded;
    try {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (Array.isArray(parsed)) return normalizeUnique(parsed);
    } catch {}
    return normalizeUnique(DEFAULT_POSITIONS);
  }

  const supabase = getSupabase();
  const { data, error } = await supabase.from('positions').select('name');
  throwIfError(error, 'Gagal mengambil data posisi');

  if (!data || data.length === 0) {
    const initial = normalizeUnique(DEFAULT_POSITIONS);
    const { error: seedErr } = await supabase
      .from('positions')
      .upsert(initial.map(name => ({ name })), { onConflict: 'name' });
    throwIfError(seedErr, 'Gagal seed data posisi awal');
    return initial;
  }

  return normalizeUnique(data.map(r => r.name));
}

async function savePositions(list) {
  const clean = normalizeUnique(list);
  if (!isSupabaseEnabled()) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(clean, null, 2), 'utf8');
    return clean;
  }

  const supabase = getSupabase();
  const { data: existing, error: fetchErr } = await supabase.from('positions').select('name');
  throwIfError(fetchErr, 'Gagal membaca data posisi');
  const existingNames = (existing || []).map(r => r.name);
  const nextSet = new Set(clean);
  const toDelete = existingNames.filter(n => !nextSet.has(n));

  if (toDelete.length > 0) {
    const { error: delErr } = await supabase.from('positions').delete().in('name', toDelete);
    throwIfError(delErr, 'Gagal menghapus posisi lama');
  }
  if (clean.length > 0) {
    const { error: upErr } = await supabase
      .from('positions')
      .upsert(clean.map(name => ({ name })), { onConflict: 'name' });
    throwIfError(upErr, 'Gagal menyimpan daftar posisi');
  }
  return clean;
}

async function addPosition(rawName) {
  const name = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 80) {
    return { ok: false, status: 400, message: 'Nama posisi wajib diisi (maks. 80 karakter).' };
  }
  const list = await getPositions();
  if (list.some(p => p.toLowerCase() === name.toLowerCase())) {
    return { ok: false, status: 409, message: `Posisi "${name}" sudah ada.` };
  }
  const next = await savePositions([...list, name]);
  return { ok: true, name, positions: next };
}

async function updatePosition(rawOld, rawNew) {
  const oldName = String(rawOld || '').trim().replace(/\s+/g, ' ');
  const newName = String(rawNew || '').trim().replace(/\s+/g, ' ');
  if (!oldName || !newName || newName.length > 80) {
    return { ok: false, status: 400, message: 'Nama posisi lama dan baru wajib diisi (maks. 80 karakter).' };
  }
  const list = await getPositions();
  const idx = list.findIndex(p => p.toLowerCase() === oldName.toLowerCase());
  if (idx === -1) {
    return { ok: false, status: 404, message: `Posisi "${oldName}" tidak ditemukan.` };
  }
  if (list.some((p, i) => i !== idx && p.toLowerCase() === newName.toLowerCase())) {
    return { ok: false, status: 409, message: `Posisi "${newName}" sudah terdaftar.` };
  }
  const actualOld = list[idx];
  list[idx] = newName;
  const next = await savePositions(list);
  return { ok: true, oldName: actualOld, newName, positions: next };
}

async function deletePosition(rawName) {
  const name = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!name) {
    return { ok: false, status: 400, message: 'Nama posisi wajib diisi.' };
  }
  const list = await getPositions();
  const idx = list.findIndex(p => p.toLowerCase() === name.toLowerCase());
  if (idx === -1) {
    return { ok: false, status: 404, message: `Posisi "${name}" tidak ditemukan.` };
  }
  const removed = list[idx];
  const next = await savePositions(list.filter((_, i) => i !== idx));
  return { ok: true, removed, positions: next };
}

module.exports = {
  DEFAULT_POSITIONS,
  RECRUITMENT_POSITIONS: DEFAULT_POSITIONS,
  getPositions,
  savePositions,
  addPosition,
  updatePosition,
  deletePosition
};
