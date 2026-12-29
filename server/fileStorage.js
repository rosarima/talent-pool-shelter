const fs = require('fs');
const path = require('path');
const { isSupabaseEnabled, getSupabase, getStorageBucket, ensureStorageBucket } = require('./supabaseClient');

const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');
const ALLOWED_FOLDERS = new Set(['assets', 'cvs', 'direct-docs', 'vehicles']);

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

module.exports = {
  UPLOADS_ROOT,
  ALLOWED_FOLDERS,
  getMimeTypeFromFilename,
  saveUploadedFile,
  removeUploadedFile,
  readUploadedFileBuffer
};
