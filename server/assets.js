const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isSupabaseEnabled, getSupabase, throwIfError } = require('./supabaseClient');
const { saveUploadedFile, removeUploadedFile, getSignedUploadUrlMap } = require('./fileStorage');

const router = express.Router();

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'assets.json');
const SEQ_FILE = path.join(DATA_DIR, 'assets-seq.json');

const CODE_RE = /^AST-(?:[A-Z0-9]{1,8}-)?\d{4}-\d{4}$/;
const EXT = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/pjpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const MAX_PHOTOS = 10;
const KONDISI_VALID = ['Baik', 'Service', 'Tidak Baik', 'Tidak Terpakai'];

function readLocalAll() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return []; }
}
function writeLocalAll(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2));
}

function assetToRow(a) {
  return {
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
  };
}

function rowToAsset(r) {
  const obj = {
    code: r.code,
    name: r.name,
    category: r.category,
    quantity: Number(r.quantity) || 1,
    kondisi: r.kondisi || 'Baik',
    lokasi: r.lokasi || '',
    photoPath: r.photo_path || '',
    photos: Array.isArray(r.photos) ? r.photos : [],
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
    .from('assets')
    .select('*')
    .order('created_at', { ascending: false });
  throwIfError(error, 'Gagal mengambil data aset');
  return (data || []).map(rowToAsset);
}

async function findByCode(code) {
  if (!isSupabaseEnabled()) {
    return readLocalAll().find(a => a.code === code) || null;
  }
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('assets')
    .select('*')
    .eq('code', code)
    .maybeSingle();
  throwIfError(error, 'Gagal mencari data aset');
  return data ? rowToAsset(data) : null;
}

function getPhotos(asset) {
  if (!asset) return [];
  if (Array.isArray(asset.photos) && asset.photos.length) return asset.photos;
  return asset.photoPath ? [asset.photoPath] : [];
}
function formatCategoryLabel(raw) {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!clean) return 'Lainnya';
  return clean.replace(/\b\w/g, c => c.toUpperCase());
}
function inferCategory(category, name) {
  const c = String(category || '').trim();
  if (c) return formatCategoryLabel(c);
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (!n) return 'Lainnya';
  return formatCategoryLabel(n.split(' ')[0]);
}
function normalizeAsset(asset) {
  const photos = getPhotos(asset);
  const category = inferCategory(asset.category, asset.name);
  return {
    ...asset,
    category,
    photoPath: photos[0] || asset.photoPath || '',
    photos
  };
}
function abbreviateAssetName(name) {
  const words = String(name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return 'GEN';
  if (words.length >= 2) {
    return words.slice(0, 4).map(w => w[0]).join('');
  }
  const w = words[0];
  if (w.length <= 3) return w;
  const consonants = w[0] + w.slice(1).replace(/[AEIOU]/g, '');
  if (consonants.length >= 3) return consonants.slice(0, 3);
  return w.slice(0, 3);
}

async function nextCode(list, name) {
  const year = Math.max(new Date().getFullYear(), parseInt(process.env.ASSET_CODE_YEAR, 10) || 2027);
  const abbr = abbreviateAssetName(name);
  const prefix = `AST-${abbr}-${year}-`;
  const seqKey = `${abbr}-${year}`;
  const maxInList = list
    .filter(a => String(a.code || '').startsWith(prefix))
    .reduce((m, a) => Math.max(m, parseInt(String(a.code).slice(prefix.length), 10) || 0), 0);

  if (!isSupabaseEnabled()) {
    let seqData = {};
    try { seqData = JSON.parse(fs.readFileSync(SEQ_FILE, 'utf8')); } catch {}
    const lastSeq = maxInList === 0 ? 0 : (Number.isInteger(seqData[seqKey]) ? seqData[seqKey] : 0);
    const nextNum = Math.max(maxInList, lastSeq) + 1;
    seqData[seqKey] = nextNum;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SEQ_FILE, JSON.stringify(seqData, null, 2));
    return `${prefix}${String(nextNum).padStart(4, '0')}`;
  }

  const supabase = getSupabase();
  const { data: seqRow, error: seqErr } = await supabase
    .from('asset_sequences')
    .select('last_seq')
    .eq('seq_key', seqKey)
    .maybeSingle();
  throwIfError(seqErr, 'Gagal membaca sequence kode aset');

  const lastSeq = maxInList === 0 ? 0 : (seqRow && Number.isInteger(seqRow.last_seq) ? seqRow.last_seq : 0);
  const nextNum = Math.max(maxInList, lastSeq) + 1;
  const { error: upErr } = await supabase
    .from('asset_sequences')
    .upsert({ seq_key: seqKey, last_seq: nextNum }, { onConflict: 'seq_key' });
  throwIfError(upErr, 'Gagal memperbarui sequence kode aset');

  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

function makeUpload() {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: MAX_PHOTOS },
    fileFilter: (req, file, cb) => cb(null, !!EXT[file.mimetype])
  }).fields([{ name: 'photos', maxCount: MAX_PHOTOS }, { name: 'photo', maxCount: MAX_PHOTOS }]);
}

function collectFiles(req) {
  if (req.file) return [req.file];
  if (!req.files) return [];
  return [...(req.files.photos || []), ...(req.files.photo || [])];
}

const uploadMany = makeUpload();

// Daftar aset
router.get('/', async (req, res) => {
  try {
    const list = await readAll();
    const data = list.map(normalizeAsset).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const photoPaths = [];
    for (const a of data) {
      if (Array.isArray(a.photos)) photoPaths.push(...a.photos);
      else if (a.photoPath) photoPaths.push(a.photoPath);
    }
    const photoUrls = await getSignedUploadUrlMap('assets', photoPaths, 3600);
    res.json({ success: true, data, photoUrls });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Tambah aset (multipart: name, quantity, kondisi, lokasi, photos[])
router.post('/', (req, res) => {
  uploadMany(req, res, async (err) => {
    const files = collectFiles(req);
    const uploadedUrls = [];
    const cleanupUploaded = async () => {
      await Promise.all(uploadedUrls.map(u => removeUploadedFile('assets', u)));
    };
    const fail = async (status, message) => {
      await cleanupUploaded();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        console.error('Upload aset error:', err);
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'Ukuran setiap foto maksimal 5 MB.');
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
          return fail(400, `Maksimal ${MAX_PHOTOS} foto per aset.`);
        }
        return fail(400, `Gagal mengunggah foto: ${err.message || 'kesalahan server'}`);
      }

      const name = String(req.body.name || '').trim();
      const category = inferCategory(req.body.category, name);
      const quantity = parseInt(req.body.quantity, 10);
      const kondisi = String(req.body.kondisi || 'Baik').trim();
      const lokasi = String(req.body.lokasi || '').trim();

      if (!name || name.length > 100) return fail(400, 'Nama aset wajib diisi (maksimal 100 karakter).');
      if (category.length > 50) return fail(400, 'Jenis aset maksimal 50 karakter.');
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) return fail(400, 'Jumlah harus berupa angka bulat minimal 1.');
      if (!KONDISI_VALID.includes(kondisi)) return fail(400, 'Kondisi tidak valid.');
      if (!files.length) return fail(400, 'Minimal 1 foto aset wajib diunggah (JPG, PNG, atau WEBP).');
      if (files.length > MAX_PHOTOS) return fail(400, `Maksimal ${MAX_PHOTOS} foto per aset.`);

      for (const f of files) {
        const fname = crypto.randomBytes(12).toString('hex') + (EXT[f.mimetype] || '.jpg');
        const url = await saveUploadedFile('assets', fname, f.buffer, f.mimetype);
        uploadedUrls.push(url);
      }

      const list = await readAll();
      const asset = {
        code: await nextCode(list, category),
        name,
        category,
        quantity,
        kondisi,
        lokasi,
        photoPath: uploadedUrls[0],
        photos: uploadedUrls,
        createdAt: new Date().toISOString(),
        createdBy: req.session.user.username
      };

      if (!isSupabaseEnabled()) {
        list.push(asset);
        writeLocalAll(list);
      } else {
        const supabase = getSupabase();
        const { error: insErr } = await supabase.from('assets').insert(assetToRow(asset));
        throwIfError(insErr, 'Gagal menyimpan aset');
      }

      res.json({ success: true, message: `Aset tersimpan dengan kode ${asset.code}`, data: normalizeAsset(asset) });
    } catch (e) {
      await cleanupUploaded();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// Gambar QR (PNG) -> isi QR = kode aset
router.get('/:code/qr', async (req, res) => {
  try {
    const { code } = req.params;
    if (!CODE_RE.test(code) || !(await findByCode(code))) return res.status(404).end();
    const png = await QRCode.toBuffer(code, { width: 480, margin: 2, errorCorrectionLevel: 'M' });
    res.type('png').send(png);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Cari aset by kode (dipakai fitur scan)
router.get('/:code', async (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const asset = CODE_RE.test(code) ? await findByCode(code) : null;
    if (!asset) return res.status(404).json({ success: false, message: `Aset dengan kode ${code} tidak ditemukan.` });
    res.json({ success: true, data: normalizeAsset(asset) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Edit aset (PATCH - mendukung tambah/hapus beberapa foto)
router.patch('/:code', (req, res) => {
  uploadMany(req, res, async (err) => {
    const files = collectFiles(req);
    const uploadedUrls = [];
    const cleanupUploaded = async () => {
      await Promise.all(uploadedUrls.map(u => removeUploadedFile('assets', u)));
    };
    const fail = async (status, message) => {
      await cleanupUploaded();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        console.error('Upload aset error:', err);
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'Ukuran setiap foto maksimal 5 MB.');
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
          return fail(400, `Maksimal ${MAX_PHOTOS} foto per aset.`);
        }
        return fail(400, `Gagal mengunggah foto: ${err.message || 'kesalahan server'}`);
      }

      const code = String(req.params.code).trim().toUpperCase();
      const existing = await findByCode(code);
      if (!existing) return fail(404, 'Aset tidak ditemukan.');

      const name = String(req.body.name || '').trim();
      const category = inferCategory(
        req.body.category !== undefined ? req.body.category : existing.category,
        name
      );
      const quantity = parseInt(req.body.quantity, 10);
      const kondisi = String(req.body.kondisi || existing.kondisi || 'Baik').trim();
      const lokasi = String(req.body.lokasi !== undefined ? req.body.lokasi : existing.lokasi || '').trim();

      if (!name || name.length > 100) return fail(400, 'Nama aset wajib diisi.');
      if (category.length > 50) return fail(400, 'Jenis aset maksimal 50 karakter.');
      if (!Number.isInteger(quantity) || quantity < 1) return fail(400, 'Jumlah tidak valid.');
      if (!KONDISI_VALID.includes(kondisi)) return fail(400, 'Kondisi tidak valid.');

      for (const f of files) {
        const fname = crypto.randomBytes(12).toString('hex') + (EXT[f.mimetype] || '.jpg');
        const url = await saveUploadedFile('assets', fname, f.buffer, f.mimetype);
        uploadedUrls.push(url);
      }

      const prevPhotos = getPhotos(existing);
      let nextPhotos = prevPhotos;

      if (req.body.keepPhotos !== undefined) {
        let kept = [];
        try {
          const parsed = JSON.parse(req.body.keepPhotos);
          if (!Array.isArray(parsed)) return fail(400, 'Format foto tidak valid.');
          kept = parsed.filter(p => prevPhotos.includes(p));
        } catch {
          return fail(400, 'Format foto tidak valid.');
        }
        nextPhotos = [...kept, ...uploadedUrls];
      } else if (uploadedUrls.length) {
        nextPhotos = uploadedUrls;
      }

      if (!nextPhotos.length) return fail(400, 'Minimal harus ada 1 foto aset.');
      if (nextPhotos.length > MAX_PHOTOS) return fail(400, `Maksimal ${MAX_PHOTOS} foto per aset.`);

      await Promise.all(prevPhotos.filter(p => !nextPhotos.includes(p)).map(p => removeUploadedFile('assets', p)));

      const updated = {
        ...existing,
        name,
        category,
        quantity,
        kondisi,
        lokasi,
        photoPath: nextPhotos[0],
        photos: nextPhotos,
        updatedAt: new Date().toISOString(),
        updatedBy: req.session.user.username
      };

      if (!isSupabaseEnabled()) {
        const list = readLocalAll();
        const idx = list.findIndex(a => a.code === code);
        if (idx !== -1) list[idx] = updated;
        writeLocalAll(list);
      } else {
        const supabase = getSupabase();
        const row = assetToRow(updated);
        const { error: upErr } = await supabase.from('assets').update(row).eq('code', code);
        throwIfError(upErr, 'Gagal memperbarui aset');
      }

      res.json({ success: true, message: `Aset ${code} berhasil diperbarui.`, data: normalizeAsset(updated) });
    } catch (e) {
      await cleanupUploaded();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// Hapus seluruh aset dalam 1 folder (berdasarkan jenis/category)
router.delete('/folder/:category', async (req, res) => {
  try {
    const rawCat = decodeURIComponent(req.params.category || '');
    const target = inferCategory(rawCat, '').toLowerCase();
    const list = await readAll();
    const removed = [];
    const kept = [];
    for (const item of list) {
      if (inferCategory(item.category, item.name).toLowerCase() === target) {
        removed.push(item);
      } else {
        kept.push(item);
      }
    }
    if (!removed.length) {
      return res.status(404).json({ success: false, message: 'Folder aset tidak ditemukan.' });
    }

    if (!isSupabaseEnabled()) {
      writeLocalAll(kept);
    } else {
      const supabase = getSupabase();
      const codes = removed.map(r => r.code);
      const { error: delErr } = await supabase.from('assets').delete().in('code', codes);
      throwIfError(delErr, 'Gagal menghapus folder aset');
    }

    await Promise.all(removed.flatMap(item => getPhotos(item).map(p => removeUploadedFile('assets', p))));
    res.json({
      success: true,
      deletedCount: removed.length,
      message: `Folder "${inferCategory(rawCat, '')}" (${removed.length} data aset) berhasil dihapus.`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Hapus aset
router.delete('/:code', async (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const removed = await findByCode(code);
    if (!removed) return res.status(404).json({ success: false, message: 'Aset tidak ditemukan.' });

    if (!isSupabaseEnabled()) {
      const list = readLocalAll().filter(a => a.code !== code);
      writeLocalAll(list);
    } else {
      const supabase = getSupabase();
      const { error: delErr } = await supabase.from('assets').delete().eq('code', code);
      throwIfError(delErr, 'Gagal menghapus aset');
    }

    await Promise.all(getPhotos(removed).map(p => removeUploadedFile('assets', p)));
    res.json({ success: true, message: 'Aset dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
