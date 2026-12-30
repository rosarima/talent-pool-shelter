const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { isSupabaseEnabled, getSupabase, throwIfError } = require('./supabaseClient');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'users.json');

const ALLOWED_ROLES = ['admin', 'hrd', 'ga', 'operasional'];

function buildEnvSeedUser() {
  if (!process.env.ADMIN_USER || !process.env.ADMIN_PASSWORD) return null;
  return {
    id: 'usr-001',
    username: String(process.env.ADMIN_USER).trim(),
    password: hashPassword(process.env.ADMIN_PASSWORD),
    fullName: 'Administrator',
    role: 'admin',
    createdAt: new Date().toISOString()
  };
}

function ensureDataFile() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
      const seedUser = buildEnvSeedUser();
      const seed = seedUser ? [seedUser] : [];
      fs.writeFileSync(DATA_FILE, JSON.stringify(seed, null, 2), 'utf8');
    }
  } catch (err) {
    console.warn('⚠️  Tidak dapat menulis data/users.json (read-only filesystem):', err.message);
  }
}

function userToRow(u) {
  return {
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
  };
}

function rowToUser(r) {
  const u = {
    id: r.id,
    username: r.username,
    password: r.password,
    fullName: r.full_name || r.username,
    role: r.role || 'admin'
  };
  if (r.created_at) u.createdAt = r.created_at;
  if (r.created_by) u.createdBy = r.created_by;
  if (r.updated_at) u.updatedAt = r.updated_at;
  if (r.updated_by) u.updatedBy = r.updated_by;
  if (r.password_updated_at) u.passwordUpdatedAt = r.password_updated_at;
  return u;
}

async function readAll() {
  if (!isSupabaseEnabled()) {
    ensureDataFile();
    try {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch {
      const seedUser = buildEnvSeedUser();
      return seedUser ? [seedUser] : [];
    }
  }

  const supabase = getSupabase();
  const { data, error } = await supabase.from('users').select('*').order('id', { ascending: true });
  throwIfError(error, 'Gagal mengambil data akun');

  if ((!data || data.length === 0) && process.env.ADMIN_USER && process.env.ADMIN_PASSWORD) {
    const seedUser = {
      id: 'usr-001',
      username: String(process.env.ADMIN_USER).trim(),
      password: hashPassword(process.env.ADMIN_PASSWORD),
      fullName: 'Administrator',
      role: 'admin',
      createdAt: new Date().toISOString()
    };
    const { error: insErr } = await supabase
      .from('users')
      .upsert(userToRow(seedUser), { onConflict: 'id' });
    if (!insErr) return [seedUser];
  }

  return (data || []).map(rowToUser);
}

async function writeAll(users) {
  if (!isSupabaseEnabled()) {
    ensureDataFile();
    fs.writeFileSync(DATA_FILE, JSON.stringify(users, null, 2), 'utf8');
    return;
  }

  const supabase = getSupabase();
  const { data: existing, error: fetchErr } = await supabase.from('users').select('id');
  throwIfError(fetchErr, 'Gagal membaca akun');
  const nextIds = new Set(users.map(u => u.id));
  const toDelete = (existing || []).map(r => r.id).filter(id => !nextIds.has(id));
  if (toDelete.length > 0) {
    const { error: delErr } = await supabase.from('users').delete().in('id', toDelete);
    throwIfError(delErr, 'Gagal menghapus akun');
  }
  if (users.length > 0) {
    const { error: upErr } = await supabase.from('users').upsert(users.map(userToRow), { onConflict: 'id' });
    throwIfError(upErr, 'Gagal menyimpan akun');
  }
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(input, stored) {
  if (!stored) return false;
  const s = String(stored);
  if (s.startsWith('scrypt:')) {
    const parts = s.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(String(input), salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return safeEqual(input, s);
}

function sanitizeUser(user) {
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName || user.username,
    role: user.role || 'admin',
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null
  };
}

async function findByUsername(username) {
  const target = String(username || '').trim().toLowerCase();
  if (!target) return null;
  const list = await readAll();
  return list.find(u => String(u.username || '').trim().toLowerCase() === target) || null;
}

async function findById(id) {
  if (!id) return null;
  if (!isSupabaseEnabled()) {
    const list = await readAll();
    return list.find(u => u.id === id) || null;
  }
  const supabase = getSupabase();
  const { data, error } = await supabase.from('users').select('*').eq('id', id).maybeSingle();
  throwIfError(error, 'Gagal mencari akun');
  return data ? rowToUser(data) : null;
}

function nextId(users) {
  const max = users.reduce((m, u) => {
    const match = /^usr-(\d+)$/.exec(String(u.id || ''));
    return match ? Math.max(m, parseInt(match[1], 10)) : m;
  }, 0);
  return `usr-${String(max + 1).padStart(3, '0')}`;
}

module.exports = {
  ALLOWED_ROLES,
  readAll,
  writeAll,
  safeEqual,
  hashPassword,
  verifyPassword,
  sanitizeUser,
  findByUsername,
  findById,
  nextId
};
