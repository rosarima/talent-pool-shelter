const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isSupabaseEnabled, getSupabase, throwIfError } = require('./supabaseClient');
const { saveUploadedFile, removeUploadedFile, getSignedUploadUrlMap } = require('./fileStorage');

const router = express.Router();

const DATA_DIR = path.join(__dirname, '..', 'data');
const VEHICLES_FILE = path.join(DATA_DIR, 'vehicles.json');
const LOGS_FILE = path.join(DATA_DIR, 'vehicle-logs.json');

const EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};
const MAX_PHOTOS = 6;
const KONDISI_VALID = ['Baik', 'Service', 'Tidak Baik'];
const LOG_STATUS_VALID = ['Terjadwal', 'Sedang Dipakai', 'Selesai', 'Dibatalkan'];

function readLocalArray(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeLocalArray(file, list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');
}

function vehicleToRow(v) {
  return {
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
  };
}

function rowToVehicle(r) {
  const obj = {
    id: r.id,
    name: r.name,
    plate: r.plate,
    type: r.type || '',
    kondisi: r.kondisi || 'Baik',
    notes: r.notes || '',
    photoPath: r.photo_path || '',
    photos: Array.isArray(r.photos) ? r.photos : [],
    createdAt: r.created_at,
    createdBy: r.created_by || ''
  };
  if (r.updated_at) obj.updatedAt = r.updated_at;
  if (r.updated_by) obj.updatedBy = r.updated_by;
  return obj;
}

function logToRow(l) {
  return {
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
  };
}

function rowToLog(r) {
  const obj = {
    id: r.id,
    vehicleId: r.vehicle_id,
    vehicleName: r.vehicle_name || '',
    vehiclePlate: r.vehicle_plate || '',
    borrowerName: r.borrower_name,
    tanggal: r.tanggal,
    waktuMulai: r.waktu_mulai,
    waktuSelesai: r.waktu_selesai || '',
    keterangan: r.keterangan,
    status: r.status || 'Terjadwal',
    kondisiSebelum: r.kondisi_sebelum || 'Baik',
    beforePhotos: Array.isArray(r.before_photos) ? r.before_photos : [],
    kondisiSesudah: r.kondisi_sesudah || '',
    afterPhotos: Array.isArray(r.after_photos) ? r.after_photos : [],
    catatanSesudah: r.catatan_sesudah || '',
    createdAt: r.created_at,
    createdBy: r.created_by || ''
  };
  if (r.started_at) obj.startedAt = r.started_at;
  if (r.finished_at) obj.finishedAt = r.finished_at;
  if (r.updated_at) obj.updatedAt = r.updated_at;
  if (r.updated_by) obj.updatedBy = r.updated_by;
  return obj;
}

async function readVehicles() {
  if (!isSupabaseEnabled()) return readLocalArray(VEHICLES_FILE);
  const supabase = getSupabase();
  const { data, error } = await supabase.from('vehicles').select('*').order('created_at', { ascending: false });
  throwIfError(error, 'Gagal mengambil data mobil');
  return (data || []).map(rowToVehicle);
}

async function readLogs() {
  if (!isSupabaseEnabled()) return readLocalArray(LOGS_FILE);
  const supabase = getSupabase();
  const { data, error } = await supabase.from('vehicle_logs').select('*').order('created_at', { ascending: false });
  throwIfError(error, 'Gagal mengambil data log mobil');
  return (data || []).map(rowToLog);
}

function makeUpload() {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: MAX_PHOTOS },
    fileFilter: (req, file, cb) => cb(null, !!EXT[file.mimetype])
  }).fields([
    { name: 'photos', maxCount: MAX_PHOTOS },
    { name: 'beforePhotos', maxCount: MAX_PHOTOS },
    { name: 'afterPhotos', maxCount: MAX_PHOTOS }
  ]);
}

const uploadMany = makeUpload();

function collectFiles(req, preferredField) {
  if (!req.files) return [];
  if (preferredField && Array.isArray(req.files[preferredField])) {
    return req.files[preferredField];
  }
  return [
    ...(req.files.photos || []),
    ...(req.files.beforePhotos || []),
    ...(req.files.afterPhotos || [])
  ];
}

async function saveVehicleFiles(files) {
  const urls = [];
  for (const f of files) {
    const fname = crypto.randomBytes(12).toString('hex') + (EXT[f.mimetype] || '.jpg');
    urls.push(await saveUploadedFile('vehicles', fname, f.buffer, f.mimetype));
  }
  return urls;
}

function nextId(list, prefix) {
  const max = list.reduce((m, item) => {
    const re = new RegExp(`^${prefix}-(\\d+)$`);
    const match = re.exec(String(item.id || ''));
    return match ? Math.max(m, parseInt(match[1], 10)) : m;
  }, 0);
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

function parseYmd(val) {
  const s = String(val || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function parseHm(val) {
  const s = String(val || '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : '';
}

function timeRangesOverlap(startA, endA, startB, endB) {
  const a1 = startA || '00:00';
  const a2 = endA || '23:59';
  const b1 = startB || '00:00';
  const b2 = endB || '23:59';
  return a1 < b2 && b1 < a2;
}

function findScheduleConflict(logs, vehicleId, tanggal, waktuMulai, waktuSelesai, ignoreLogId = '') {
  return logs.find(l => {
    if (l.id === ignoreLogId) return false;
    if (l.vehicleId !== vehicleId) return false;
    if (l.tanggal !== tanggal) return false;
    if (!['Terjadwal', 'Sedang Dipakai'].includes(l.status)) return false;
    return timeRangesOverlap(waktuMulai, waktuSelesai, l.waktuMulai, l.waktuSelesai);
  });
}

async function enrichVehiclesAndLogs() {
  const [vehicles, logs] = await Promise.all([readVehicles(), readLogs()]);
  const activeByVehicle = new Map();
  for (const log of logs) {
    if (log.status === 'Sedang Dipakai' && !activeByVehicle.has(log.vehicleId)) {
      activeByVehicle.set(log.vehicleId, log);
    }
  }
  const enrichedVehicles = vehicles.map(v => {
    const photos = Array.isArray(v.photos) ? v.photos : (v.photoPath ? [v.photoPath] : []);
    const activeLog = activeByVehicle.get(v.id) || null;
    return {
      ...v,
      kondisi: KONDISI_VALID.includes(v.kondisi) ? v.kondisi : 'Baik',
      photos,
      photoPath: photos[0] || '',
      inUse: !!activeLog,
      activeUsage: activeLog
        ? {
            logId: activeLog.id,
            borrowerName: activeLog.borrowerName,
            tanggal: activeLog.tanggal,
            waktuMulai: activeLog.waktuMulai,
            waktuSelesai: activeLog.waktuSelesai,
            keterangan: activeLog.keterangan
          }
        : null
    };
  });
  const vehicleMap = new Map(enrichedVehicles.map(v => [v.id, v]));
  const enrichedLogs = logs
    .map(l => {
      const veh = vehicleMap.get(l.vehicleId);
      return {
        ...l,
        status: LOG_STATUS_VALID.includes(l.status) ? l.status : 'Terjadwal',
        vehicleName: veh ? veh.name : (l.vehicleName || 'Mobil Dihapus'),
        vehiclePlate: veh ? veh.plate : (l.vehiclePlate || '-'),
        beforePhotos: Array.isArray(l.beforePhotos) ? l.beforePhotos : [],
        afterPhotos: Array.isArray(l.afterPhotos) ? l.afterPhotos : []
      };
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return { vehicles: enrichedVehicles, logs: enrichedLogs };
}

// GET /api/vehicles
router.get('/', async (req, res) => {
  try {
    const { vehicles, logs } = await enrichVehiclesAndLogs();
    const photoPaths = [];
    for (const v of vehicles) {
      if (Array.isArray(v.photos)) photoPaths.push(...v.photos);
      else if (v.photoPath) photoPaths.push(v.photoPath);
    }
    for (const l of logs) {
      if (Array.isArray(l.beforePhotos)) photoPaths.push(...l.beforePhotos);
      if (Array.isArray(l.afterPhotos)) photoPaths.push(...l.afterPhotos);
    }
    const photoUrls = await getSignedUploadUrlMap('vehicles', photoPaths, 3600);
    const today = new Date().toISOString().slice(0, 10);
    res.json({
      success: true,
      vehicles,
      logs,
      photoUrls,
      stats: {
        totalVehicles: vehicles.length,
        availableVehicles: vehicles.filter(v => v.kondisi === 'Baik' && !v.inUse).length,
        inUseCount: vehicles.filter(v => v.inUse).length,
        scheduledCount: logs.filter(l => l.status === 'Terjadwal' && l.tanggal >= today).length,
        historyCount: logs.length
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/vehicles (Tambah unit mobil)
router.post('/', (req, res) => {
  uploadMany(req, res, async (err) => {
    const files = collectFiles(req, 'photos');
    let uploadedUrls = [];
    const cleanup = async () => {
      await Promise.all(uploadedUrls.map(u => removeUploadedFile('vehicles', u)));
    };
    const fail = async (status, message) => {
      await cleanup();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'Ukuran setiap foto maksimal 5 MB.');
        return fail(400, `Gagal mengunggah foto: ${err.message || 'kesalahan server'}`);
      }

      const name = String(req.body.name || '').trim();
      const plate = String(req.body.plate || '').trim().toUpperCase();
      const type = String(req.body.type || '').trim();
      const kondisi = String(req.body.kondisi || 'Baik').trim();
      const notes = String(req.body.notes || '').trim();

      if (!name || name.length > 100) return fail(400, 'Nama/merk mobil wajib diisi (maks. 100 karakter).');
      if (!plate || plate.length > 25) return fail(400, 'Nomor polisi (plat) wajib diisi.');
      if (!KONDISI_VALID.includes(kondisi)) return fail(400, 'Kondisi mobil tidak valid.');

      const list = await readVehicles();
      if (list.some(v => String(v.plate || '').toUpperCase() === plate)) {
        return fail(409, `Plat nomor ${plate} sudah terdaftar.`);
      }

      uploadedUrls = await saveVehicleFiles(files);
      const now = new Date().toISOString();
      const vehicle = {
        id: nextId(list, 'veh'),
        name,
        plate,
        type,
        kondisi,
        notes,
        photoPath: uploadedUrls[0] || '',
        photos: uploadedUrls,
        createdAt: now,
        createdBy: req.session.user.username
      };

      if (!isSupabaseEnabled()) {
        list.push(vehicle);
        writeLocalArray(VEHICLES_FILE, list);
      } else {
        const supabase = getSupabase();
        const { error: insErr } = await supabase.from('vehicles').insert(vehicleToRow(vehicle));
        throwIfError(insErr, 'Gagal menyimpan unit mobil');
      }

      res.status(201).json({ success: true, message: `Unit mobil ${name} (${plate}) ditambahkan.`, data: vehicle });
    } catch (e) {
      await cleanup();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// PATCH /api/vehicles/:id (Edit unit / ubah kondisi mobil)
router.patch('/:id', (req, res) => {
  uploadMany(req, res, async (err) => {
    const files = collectFiles(req, 'photos');
    let uploadedUrls = [];
    const cleanup = async () => {
      await Promise.all(uploadedUrls.map(u => removeUploadedFile('vehicles', u)));
    };
    const fail = async (status, message) => {
      await cleanup();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'Ukuran setiap foto maksimal 5 MB.');
        return fail(400, `Gagal mengunggah foto: ${err.message || 'kesalahan server'}`);
      }

      const list = await readVehicles();
      const idx = list.findIndex(v => v.id === req.params.id);
      if (idx === -1) return fail(404, 'Unit mobil tidak ditemukan.');

      const prev = list[idx];
      const name = String(req.body.name !== undefined ? req.body.name : prev.name).trim();
      const plate = String(req.body.plate !== undefined ? req.body.plate : prev.plate).trim().toUpperCase();
      const type = String(req.body.type !== undefined ? req.body.type : prev.type || '').trim();
      const kondisi = String(req.body.kondisi !== undefined ? req.body.kondisi : prev.kondisi || 'Baik').trim();
      const notes = String(req.body.notes !== undefined ? req.body.notes : prev.notes || '').trim();

      if (!name || name.length > 100) return fail(400, 'Nama mobil wajib diisi.');
      if (!plate || plate.length > 25) return fail(400, 'Plat nomor wajib diisi.');
      if (!KONDISI_VALID.includes(kondisi)) return fail(400, 'Kondisi mobil tidak valid.');
      if (list.some((v, i) => i !== idx && String(v.plate || '').toUpperCase() === plate)) {
        return fail(409, `Plat nomor ${plate} sudah digunakan unit lain.`);
      }

      uploadedUrls = await saveVehicleFiles(files);
      const prevPhotos = Array.isArray(prev.photos) ? prev.photos : (prev.photoPath ? [prev.photoPath] : []);
      let nextPhotos = prevPhotos;

      if (req.body.keepPhotos !== undefined) {
        try {
          const kept = JSON.parse(req.body.keepPhotos);
          if (!Array.isArray(kept)) return fail(400, 'Format foto tidak valid.');
          nextPhotos = [...kept.filter(p => prevPhotos.includes(p)), ...uploadedUrls];
        } catch {
          return fail(400, 'Format foto tidak valid.');
        }
      } else if (uploadedUrls.length) {
        nextPhotos = [...prevPhotos, ...uploadedUrls];
      }

      if (nextPhotos.length > MAX_PHOTOS) return fail(400, `Maksimal ${MAX_PHOTOS} foto per unit mobil.`);
      await Promise.all(prevPhotos.filter(p => !nextPhotos.includes(p)).map(p => removeUploadedFile('vehicles', p)));

      const updated = {
        ...prev,
        name,
        plate,
        type,
        kondisi,
        notes,
        photos: nextPhotos,
        photoPath: nextPhotos[0] || '',
        updatedAt: new Date().toISOString(),
        updatedBy: req.session.user.username
      };

      if (!isSupabaseEnabled()) {
        list[idx] = updated;
        writeLocalArray(VEHICLES_FILE, list);
      } else {
        const supabase = getSupabase();
        const { error: upErr } = await supabase.from('vehicles').update(vehicleToRow(updated)).eq('id', req.params.id);
        throwIfError(upErr, 'Gagal memperbarui unit mobil');
      }

      res.json({ success: true, message: `Data mobil ${name} diperbarui.`, data: updated });
    } catch (e) {
      await cleanup();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// DELETE /api/vehicles/:id
router.delete('/:id', async (req, res) => {
  try {
    const list = await readVehicles();
    const idx = list.findIndex(v => v.id === req.params.id);
    if (idx === -1) return res.status(404).json({ success: false, message: 'Unit mobil tidak ditemukan.' });
    const [removed] = list.splice(idx, 1);

    if (!isSupabaseEnabled()) {
      writeLocalArray(VEHICLES_FILE, list);
    } else {
      const supabase = getSupabase();
      const { error: delErr } = await supabase.from('vehicles').delete().eq('id', req.params.id);
      throwIfError(delErr, 'Gagal menghapus unit mobil');
    }

    const photos = Array.isArray(removed.photos) ? removed.photos : (removed.photoPath ? [removed.photoPath] : []);
    await Promise.all(photos.map(p => removeUploadedFile('vehicles', p)));
    res.json({ success: true, message: `Unit mobil ${removed.name} (${removed.plate}) dihapus.` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/vehicles/bookings (Buat jadwal pemakaian mobil)
router.post('/bookings', async (req, res) => {
  try {
    const b = req.body || {};
    const vehicleId = String(b.vehicleId || '').trim();
    const borrowerName = String(b.borrowerName || '').trim();
    const tanggal = parseYmd(b.tanggal);
    const waktuMulai = parseHm(b.waktuMulai);
    const waktuSelesai = parseHm(b.waktuSelesai);
    const keterangan = String(b.keterangan || '').trim();

    const vehicles = await readVehicles();
    const veh = vehicles.find(v => v.id === vehicleId);
    if (!veh) return res.status(404).json({ success: false, message: 'Unit mobil tidak ditemukan.' });
    if (!borrowerName || borrowerName.length > 100) {
      return res.status(400).json({ success: false, message: 'Nama peminjam wajib diisi.' });
    }
    if (!tanggal) return res.status(400).json({ success: false, message: 'Tanggal pemakaian wajib diisi (YYYY-MM-DD).' });
    if (!waktuMulai) return res.status(400).json({ success: false, message: 'Waktu mulai wajib diisi (HH:MM).' });
    if (waktuSelesai && waktuSelesai <= waktuMulai) {
      return res.status(400).json({ success: false, message: 'Waktu selesai harus lebih akhir dari waktu mulai.' });
    }
    if (!keterangan) return res.status(400).json({ success: false, message: 'Keterangan peminjaman wajib diisi.' });

    const logs = await readLogs();
    const conflict = findScheduleConflict(logs, vehicleId, tanggal, waktuMulai, waktuSelesai);
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Jadwal bentrok dengan pemakaian oleh ${conflict.borrowerName} (${conflict.tanggal} ${conflict.waktuMulai}–${conflict.waktuSelesai || 'selesai'}).`
      });
    }

    const now = new Date().toISOString();
    const log = {
      id: nextId(logs, 'vlog'),
      vehicleId,
      vehicleName: veh.name,
      vehiclePlate: veh.plate,
      borrowerName,
      tanggal,
      waktuMulai,
      waktuSelesai: waktuSelesai || '',
      keterangan,
      status: 'Terjadwal',
      kondisiSebelum: veh.kondisi || 'Baik',
      beforePhotos: [],
      kondisiSesudah: '',
      afterPhotos: [],
      catatanSesudah: '',
      createdAt: now,
      createdBy: req.session.user.username
    };

    if (!isSupabaseEnabled()) {
      logs.unshift(log);
      writeLocalArray(LOGS_FILE, logs);
    } else {
      const supabase = getSupabase();
      const { error: insErr } = await supabase.from('vehicle_logs').insert(logToRow(log));
      throwIfError(insErr, 'Gagal menyimpan jadwal pemakaian mobil');
    }

    res.status(201).json({ success: true, message: `Jadwal pemakaian ${veh.name} untuk ${borrowerName} tersimpan.`, data: log });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/vehicles/bookings/:logId (Edit jadwal)
router.patch('/bookings/:logId', async (req, res) => {
  try {
    const logs = await readLogs();
    const idx = logs.findIndex(l => l.id === req.params.logId);
    if (idx === -1) return res.status(404).json({ success: false, message: 'Data pemakaian tidak ditemukan.' });

    const prev = logs[idx];
    const b = req.body || {};
    const vehicleId = String(b.vehicleId !== undefined ? b.vehicleId : prev.vehicleId).trim();
    const borrowerName = String(b.borrowerName !== undefined ? b.borrowerName : prev.borrowerName).trim();
    const tanggal = b.tanggal !== undefined ? parseYmd(b.tanggal) : prev.tanggal;
    const waktuMulai = b.waktuMulai !== undefined ? parseHm(b.waktuMulai) : prev.waktuMulai;
    const waktuSelesai = b.waktuSelesai !== undefined ? (b.waktuSelesai ? parseHm(b.waktuSelesai) : '') : (prev.waktuSelesai || '');
    const keterangan = String(b.keterangan !== undefined ? b.keterangan : prev.keterangan).trim();

    const vehicles = await readVehicles();
    const veh = vehicles.find(v => v.id === vehicleId);
    if (!veh) return res.status(404).json({ success: false, message: 'Unit mobil tidak ditemukan.' });
    if (!borrowerName) return res.status(400).json({ success: false, message: 'Nama peminjam wajib diisi.' });
    if (!tanggal || !waktuMulai) return res.status(400).json({ success: false, message: 'Tanggal dan waktu mulai wajib valid.' });
    if (waktuSelesai && waktuSelesai <= waktuMulai) {
      return res.status(400).json({ success: false, message: 'Waktu selesai harus lebih akhir dari waktu mulai.' });
    }
    if (!keterangan) return res.status(400).json({ success: false, message: 'Keterangan peminjaman wajib diisi.' });

    if (prev.status === 'Terjadwal') {
      const conflict = findScheduleConflict(logs, vehicleId, tanggal, waktuMulai, waktuSelesai, prev.id);
      if (conflict) {
        return res.status(409).json({
          success: false,
          message: `Jadwal bentrok dengan ${conflict.borrowerName} (${conflict.waktuMulai}–${conflict.waktuSelesai || 'selesai'}).`
        });
      }
    }

    const updated = {
      ...prev,
      vehicleId,
      vehicleName: veh.name,
      vehiclePlate: veh.plate,
      borrowerName,
      tanggal,
      waktuMulai,
      waktuSelesai,
      keterangan,
      updatedAt: new Date().toISOString(),
      updatedBy: req.session.user.username
    };

    if (!isSupabaseEnabled()) {
      logs[idx] = updated;
      writeLocalArray(LOGS_FILE, logs);
    } else {
      const supabase = getSupabase();
      const { error: upErr } = await supabase.from('vehicle_logs').update(logToRow(updated)).eq('id', req.params.logId);
      throwIfError(upErr, 'Gagal memperbarui jadwal mobil');
    }

    res.json({ success: true, message: 'Jadwal pemakaian mobil diperbarui.', data: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/vehicles/usage/start (Mulai pakai mobil langsung + foto sebelum pakai)
router.post('/usage/start', (req, res) => {
  uploadMany(req, res, async (err) => {
    const files = collectFiles(req, 'beforePhotos');
    let uploadedUrls = [];
    const cleanup = async () => {
      await Promise.all(uploadedUrls.map(u => removeUploadedFile('vehicles', u)));
    };
    const fail = async (status, message) => {
      await cleanup();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'Ukuran setiap foto maksimal 5 MB.');
        return fail(400, `Gagal mengunggah foto kondisi sebelum pakai: ${err.message || 'kesalahan server'}`);
      }

      const vehicleId = String(req.body.vehicleId || '').trim();
      const borrowerName = String(req.body.borrowerName || '').trim();
      const tanggal = parseYmd(req.body.tanggal) || new Date().toISOString().slice(0, 10);
      const waktuMulai = parseHm(req.body.waktuMulai);
      const waktuSelesai = req.body.waktuSelesai ? parseHm(req.body.waktuSelesai) : '';
      const keterangan = String(req.body.keterangan || '').trim();
      const kondisiSebelum = String(req.body.kondisiSebelum || 'Baik').trim();

      const vehicles = await readVehicles();
      const vehIdx = vehicles.findIndex(v => v.id === vehicleId);
      if (vehIdx === -1) return fail(404, 'Unit mobil tidak ditemukan.');
      if (!borrowerName) return fail(400, 'Nama peminjam wajib diisi.');
      if (!waktuMulai) return fail(400, 'Waktu mulai wajib diisi (HH:MM).');
      if (!keterangan) return fail(400, 'Keterangan peminjaman wajib diisi.');
      if (!KONDISI_VALID.includes(kondisiSebelum)) return fail(400, 'Kondisi mobil sebelum pakai tidak valid.');
      if (!files.length) return fail(400, 'Minimal 1 foto kondisi mobil sebelum pakai wajib diunggah.');

      const logs = await readLogs();
      if (logs.some(l => l.vehicleId === vehicleId && l.status === 'Sedang Dipakai')) {
        return fail(409, `Mobil ${vehicles[vehIdx].name} sedang dipakai. Selesaikan pemakaian aktif terlebih dahulu.`);
      }

      uploadedUrls = await saveVehicleFiles(files);
      const now = new Date().toISOString();
      const log = {
        id: nextId(logs, 'vlog'),
        vehicleId,
        vehicleName: vehicles[vehIdx].name,
        vehiclePlate: vehicles[vehIdx].plate,
        borrowerName,
        tanggal,
        waktuMulai,
        waktuSelesai,
        keterangan,
        status: 'Sedang Dipakai',
        kondisiSebelum,
        beforePhotos: uploadedUrls,
        kondisiSesudah: '',
        afterPhotos: [],
        catatanSesudah: '',
        startedAt: now,
        createdAt: now,
        createdBy: req.session.user.username
      };

      const updatedVehicle = {
        ...vehicles[vehIdx],
        kondisi: kondisiSebelum,
        updatedAt: now,
        updatedBy: req.session.user.username
      };

      if (!isSupabaseEnabled()) {
        logs.unshift(log);
        writeLocalArray(LOGS_FILE, logs);
        vehicles[vehIdx] = updatedVehicle;
        writeLocalArray(VEHICLES_FILE, vehicles);
      } else {
        const supabase = getSupabase();
        const { error: insErr } = await supabase.from('vehicle_logs').insert(logToRow(log));
        throwIfError(insErr, 'Gagal memulai pemakaian mobil');
        const { error: vErr } = await supabase.from('vehicles').update(vehicleToRow(updatedVehicle)).eq('id', vehicleId);
        throwIfError(vErr, 'Gagal memperbarui kondisi mobil');
      }

      res.status(201).json({ success: true, message: `Pemakaian mobil ${vehicles[vehIdx].name} dimulai.`, data: log });
    } catch (e) {
      await cleanup();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// POST /api/vehicles/bookings/:logId/start (Mulai pakai dari jadwal + foto sebelum pakai)
router.post('/bookings/:logId/start', (req, res) => {
  uploadMany(req, res, async (err) => {
    const files = collectFiles(req, 'beforePhotos');
    let uploadedUrls = [];
    const cleanup = async () => {
      await Promise.all(uploadedUrls.map(u => removeUploadedFile('vehicles', u)));
    };
    const fail = async (status, message) => {
      await cleanup();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'Ukuran setiap foto maksimal 5 MB.');
        return fail(400, `Gagal mengunggah foto: ${err.message || 'kesalahan server'}`);
      }

      const logs = await readLogs();
      const idx = logs.findIndex(l => l.id === req.params.logId);
      if (idx === -1) return fail(404, 'Jadwal pemakaian tidak ditemukan.');

      const prev = logs[idx];
      if (prev.status !== 'Terjadwal') {
        return fail(400, 'Hanya jadwal berstatus Terjadwal yang dapat dimulai.');
      }
      if (logs.some(l => l.id !== prev.id && l.vehicleId === prev.vehicleId && l.status === 'Sedang Dipakai')) {
        return fail(409, 'Mobil ini masih sedang dipakai pada pemakaian lain.');
      }
      if (!files.length) return fail(400, 'Minimal 1 foto kondisi mobil sebelum pakai wajib diunggah.');

      const kondisiSebelum = String(req.body.kondisiSebelum || prev.kondisiSebelum || 'Baik').trim();
      if (!KONDISI_VALID.includes(kondisiSebelum)) return fail(400, 'Kondisi mobil tidak valid.');

      const waktuMulai = req.body.waktuMulai ? (parseHm(req.body.waktuMulai) || prev.waktuMulai) : prev.waktuMulai;
      const keterangan = req.body.keterangan !== undefined ? (String(req.body.keterangan).trim() || prev.keterangan) : prev.keterangan;
      const now = new Date().toISOString();
      uploadedUrls = await saveVehicleFiles(files);

      const updatedLog = {
        ...prev,
        waktuMulai,
        keterangan,
        status: 'Sedang Dipakai',
        kondisiSebelum,
        beforePhotos: uploadedUrls,
        startedAt: now,
        updatedAt: now,
        updatedBy: req.session.user.username
      };

      const vehicles = await readVehicles();
      const vIdx = vehicles.findIndex(v => v.id === prev.vehicleId);

      if (!isSupabaseEnabled()) {
        logs[idx] = updatedLog;
        writeLocalArray(LOGS_FILE, logs);
        if (vIdx !== -1) {
          vehicles[vIdx] = { ...vehicles[vIdx], kondisi: kondisiSebelum, updatedAt: now, updatedBy: req.session.user.username };
          writeLocalArray(VEHICLES_FILE, vehicles);
        }
      } else {
        const supabase = getSupabase();
        const { error: upErr } = await supabase.from('vehicle_logs').update(logToRow(updatedLog)).eq('id', req.params.logId);
        throwIfError(upErr, 'Gagal memulai pemakaian jadwal');
        if (vIdx !== -1) {
          const updatedVeh = { ...vehicles[vIdx], kondisi: kondisiSebelum, updatedAt: now, updatedBy: req.session.user.username };
          const { error: vErr } = await supabase.from('vehicles').update(vehicleToRow(updatedVeh)).eq('id', prev.vehicleId);
          throwIfError(vErr, 'Gagal memperbarui kondisi mobil');
        }
      }

      res.json({ success: true, message: 'Pemakaian mobil dimulai & foto kondisi awal tersimpan.', data: updatedLog });
    } catch (e) {
      await cleanup();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// POST /api/vehicles/bookings/:logId/finish (Selesai pakai + foto kondisi sesudah pakai)
router.post('/bookings/:logId/finish', (req, res) => {
  uploadMany(req, res, async (err) => {
    const files = collectFiles(req, 'afterPhotos');
    let uploadedUrls = [];
    const cleanup = async () => {
      await Promise.all(uploadedUrls.map(u => removeUploadedFile('vehicles', u)));
    };
    const fail = async (status, message) => {
      await cleanup();
      return res.status(status).json({ success: false, message });
    };

    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail(400, 'Ukuran setiap foto maksimal 5 MB.');
        return fail(400, `Gagal mengunggah foto kondisi sesudah pakai: ${err.message || 'kesalahan server'}`);
      }

      const logs = await readLogs();
      const idx = logs.findIndex(l => l.id === req.params.logId);
      if (idx === -1) return fail(404, 'Data pemakaian mobil tidak ditemukan.');

      const prev = logs[idx];
      if (prev.status !== 'Sedang Dipakai') {
        return fail(400, 'Hanya pemakaian berstatus Sedang Dipakai yang dapat diselesaikan.');
      }
      if (!files.length) return fail(400, 'Minimal 1 foto kondisi mobil sesudah pakai wajib diunggah.');

      const waktuSelesai = parseHm(req.body.waktuSelesai) || prev.waktuSelesai || new Date().toTimeString().slice(0, 5);
      const kondisiSesudah = String(req.body.kondisiSesudah || 'Baik').trim();
      const catatanSesudah = String(req.body.catatanSesudah || '').trim();
      if (!KONDISI_VALID.includes(kondisiSesudah)) return fail(400, 'Kondisi mobil sesudah pakai tidak valid.');

      const now = new Date().toISOString();
      uploadedUrls = await saveVehicleFiles(files);

      const updatedLog = {
        ...prev,
        waktuSelesai,
        status: 'Selesai',
        kondisiSesudah,
        afterPhotos: uploadedUrls,
        catatanSesudah,
        finishedAt: now,
        updatedAt: now,
        updatedBy: req.session.user.username
      };

      const vehicles = await readVehicles();
      const vIdx = vehicles.findIndex(v => v.id === prev.vehicleId);

      if (!isSupabaseEnabled()) {
        logs[idx] = updatedLog;
        writeLocalArray(LOGS_FILE, logs);
        if (vIdx !== -1) {
          vehicles[vIdx] = {
            ...vehicles[vIdx],
            kondisi: kondisiSesudah,
            notes: catatanSesudah || vehicles[vIdx].notes || '',
            updatedAt: now,
            updatedBy: req.session.user.username
          };
          writeLocalArray(VEHICLES_FILE, vehicles);
        }
      } else {
        const supabase = getSupabase();
        const { error: upErr } = await supabase.from('vehicle_logs').update(logToRow(updatedLog)).eq('id', req.params.logId);
        throwIfError(upErr, 'Gagal menyelesaikan pemakaian mobil');
        if (vIdx !== -1) {
          const updatedVeh = {
            ...vehicles[vIdx],
            kondisi: kondisiSesudah,
            notes: catatanSesudah || vehicles[vIdx].notes || '',
            updatedAt: now,
            updatedBy: req.session.user.username
          };
          const { error: vErr } = await supabase.from('vehicles').update(vehicleToRow(updatedVeh)).eq('id', prev.vehicleId);
          throwIfError(vErr, 'Gagal memperbarui kondisi mobil');
        }
      }

      res.json({ success: true, message: 'Pemakaian mobil selesai & foto kondisi sesudah tersimpan.', data: updatedLog });
    } catch (e) {
      await cleanup();
      res.status(500).json({ success: false, message: e.message });
    }
  });
});

// DELETE /api/vehicles/bookings/:logId
router.delete('/bookings/:logId', async (req, res) => {
  try {
    const logs = await readLogs();
    const idx = logs.findIndex(l => l.id === req.params.logId);
    if (idx === -1) return res.status(404).json({ success: false, message: 'Data pemakaian tidak ditemukan.' });
    const [removed] = logs.splice(idx, 1);

    if (!isSupabaseEnabled()) {
      writeLocalArray(LOGS_FILE, logs);
    } else {
      const supabase = getSupabase();
      const { error: delErr } = await supabase.from('vehicle_logs').delete().eq('id', req.params.logId);
      throwIfError(delErr, 'Gagal menghapus log pemakaian mobil');
    }

    await Promise.all([
      ...(removed.beforePhotos || []).map(p => removeUploadedFile('vehicles', p)),
      ...(removed.afterPhotos || []).map(p => removeUploadedFile('vehicles', p))
    ]);
    res.json({ success: true, message: 'Data jadwal/histori pemakaian mobil dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
