const fs = require('fs');
const path = require('path');
const { isSupabaseEnabled, getSupabase, getStorageBucket, ensureStorageBucket } = require('./supabaseClient');

const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');
const ALLOWED_FOLDERS = new Set(['assets', 'cvs', 'direct-docs', 'vehicles']);
const SIGNED_URL_CACHE = new Map(); // key -> { url, exp }
const SIGNED_URL_CACHE_MAX = 2000;

function getCachedSignedUrl(cacheKey) {
  const entry = SIGNED_URL_CACHE.get(cacheKey);
  if (!entry) return null;
  if (entry.exp <= Date.now()) {
    SIGNED_URL_CACHE.delete(cacheKey);
    return null;
  }
  return entry.url;
}

function setCachedSignedUrl(cacheKey, url, expiresInSec) {
  if (!url) return;
  if (SIGNED_URL_CACHE.size >= SIGNED_URL_CACHE_MAX) {
    const oldestKey = SIGNED_URL_CACHE.keys().next().value;
    if (oldestKey !== undefined) SIGNED_URL_CACHE.delete(oldestKey);
  }
  // Cache shorter than actual expiry so URLs never expire mid-use
  const ttlMs = Math.max(60, Number(expiresInSec) - 300) * 1000;
  SIGNED_URL_CACHE.set(cacheKey, { url, exp: Date.now() + ttlMs });
}

const MIME_MAP = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

function getMimeTypeFromFilename(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

function safeBaseName(urlOrPath) {
  const clean = String(urlOrPath || '').split('?')[0].trim();
  if (!clean) return '';
  return path.basename(clean);
}

async function saveUploadedFile(folder, filename, buffer, contentType = '') {
  if (!ALLOWED_FOLDERS.has(folder)) {
    throw new Error(`Folder upload tidak valid: ${folder}`);
  }
  const cleanName = path.basename(filename);
  const publicUrl = `/uploads/${folder}/${cleanName}`;

  if (isSupabaseEnabled()) {
    await ensureStorageBucket();
    const supabase = getSupabase();
    const bucket = getStorageBucket();
    const objectPath = `${folder}/${cleanName}`;
    const mime = contentType || getMimeTypeFromFilename(cleanName);

    const { error } = await supabase.storage
      .from(bucket)
      .upload(objectPath, buffer, {
        contentType: mime,
        upsert: true
      });
    if (error) {
      throw new Error(`Gagal upload ke Supabase Storage (${objectPath}): ${error.message}`);
    }
    SIGNED_URL_CACHE.delete(objectPath);
    return publicUrl;
  }

  const targetDir = path.join(UPLOADS_ROOT, folder);
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, cleanName), buffer);
  return publicUrl;
}

async function removeUploadedFile(folder, urlOrPath) {
  if (!ALLOWED_FOLDERS.has(folder)) return;
  const baseName = safeBaseName(urlOrPath);
  if (!baseName || baseName.endsWith('.html')) return;

  if (isSupabaseEnabled()) {
    SIGNED_URL_CACHE.delete(`${folder}/${baseName}`);
    try {
      const supabase = getSupabase();
      const bucket = getStorageBucket();
      await supabase.storage.from(bucket).remove([`${folder}/${baseName}`]);
    } catch (err) {
      console.warn(`⚠️  Gagal hapus file Supabase Storage (${folder}/${baseName}):`, err.message);
    }
  }

  const localPath = path.join(UPLOADS_ROOT, folder, baseName);
  fs.unlink(localPath, () => {});
}

async function readUploadedFileBuffer(folder, urlOrPath) {
  if (!ALLOWED_FOLDERS.has(folder)) return null;
  const baseName = safeBaseName(urlOrPath);
  if (!baseName) return null;

  if (isSupabaseEnabled()) {
    SIGNED_URL_CACHE.delete(`${folder}/${baseName}`);
    try {
      const supabase = getSupabase();
      const bucket = getStorageBucket();
      const { data, error } = await supabase.storage.from(bucket).download(`${folder}/${baseName}`);
      if (!error && data) {
        const ab = await data.arrayBuffer();
        return Buffer.from(ab);
      }
    } catch {}
  }

  const localPath = path.join(UPLOADS_ROOT, folder, baseName);
  try {
    if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
      return fs.readFileSync(localPath);
    }
  } catch {}
  return null;
}

async function getSignedUploadUrl(folder, urlOrPath, expiresInSec = 3600) {
  if (!ALLOWED_FOLDERS.has(folder) || !isSupabaseEnabled()) return null;
  const baseName = safeBaseName(urlOrPath);
  if (!baseName) return null;
  const objectPath = `${folder}/${baseName}`;
  const cached = getCachedSignedUrl(objectPath);
  if (cached) return cached;

  try {
    const supabase = getSupabase();
    const bucket = getStorageBucket();
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(objectPath, expiresInSec);
    if (!error && data && data.signedUrl) {
      setCachedSignedUrl(objectPath, data.signedUrl, expiresInSec);
      return data.signedUrl;
    }
  } catch {}
  return null;
}

async function getSignedUploadUrlMap(folder, paths = [], expiresInSec = 3600) {
  const out = {};
  if (!ALLOWED_FOLDERS.has(folder) || !isSupabaseEnabled() || !Array.isArray(paths) || !paths.length) {
    return out;
  }

  const prefix = `/uploads/${folder}/`;
  const missingByObjectPath = new Map();

  for (const raw of paths) {
    const clean = String(raw || '').trim();
    if (!clean.startsWith(prefix)) continue;
    const baseName = safeBaseName(clean);
    if (!baseName || baseName.endsWith('.html')) continue;
    const objectPath = `${folder}/${baseName}`;
    const cached = getCachedSignedUrl(objectPath);
    if (cached) {
      out[clean] = cached;
    } else if (!missingByObjectPath.has(objectPath)) {
      missingByObjectPath.set(objectPath, [clean]);
    } else {
      missingByObjectPath.get(objectPath).push(clean);
    }
  }

  const missingKeys = [...missingByObjectPath.keys()];
  if (!missingKeys.length) return out;

  try {
    const supabase = getSupabase();
    const bucket = getStorageBucket();
    const CHUNK = 100;
    for (let i = 0; i < missingKeys.length; i += CHUNK) {
      const chunk = missingKeys.slice(i, i + CHUNK);
      const { data, error } = await supabase.storage.from(bucket).createSignedUrls(chunk, expiresInSec);
      if (error || !Array.isArray(data)) continue;
      for (const item of data) {
        if (!item || !item.signedUrl || !item.path) continue;
        setCachedSignedUrl(item.path, item.signedUrl, expiresInSec);
        const origList = missingByObjectPath.get(item.path) || [];
        for (const orig of origList) {
          out[orig] = item.signedUrl;
        }
      }
    }
  } catch {}

  return out;
}

module.exports = {
  UPLOADS_ROOT,
  ALLOWED_FOLDERS,
  getMimeTypeFromFilename,
  saveUploadedFile,
  removeUploadedFile,
  readUploadedFileBuffer,
  getSignedUploadUrl,
  getSignedUploadUrlMap
};
