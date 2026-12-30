require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const storage = require('./server/storage');
const { processApplicantWithAI } = require('./server/aiFilter');
const {
  getPositions,
  addPosition,
  updatePosition,
  deletePosition
} = require('./server/positions');
const {
  getAllQualifications,
  getQualificationByPosition,
  upsertCustomQualification,
  renameCustomQualification,
  deleteCustomQualification,
  formatQualificationSummary
} = require('./server/qualifications');
const { extractTextFromBuffer } = (() => {
  return {
    extractTextFromBuffer: (...args) => require('./server/pdfExtractor').extractTextFromBuffer(...args)
  };
})();
function formatDateIndo(dateObj) {
  try {
    const d = new Date(dateObj);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const day = String(d.getDate()).padStart(2, '0');
    const month = months[d.getMonth()];
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${month} ${year}, ${hours}:${minutes} WIB`;
  } catch {
    return String(dateObj);
  }
}
const crypto = require('crypto');
const fs = require('fs');
const { createServerlessSession } = require('./server/sessionMiddleware');
const { router: authRouter, requireAuthPage, requireAuthApi, requireDirectAccessPage, requireDirectAccessApi, resolveSessionUser } = require('./server/auth');
const assetsRouter = require('./server/assets');
const vehiclesRouter = require('./server/vehicles');
const adminsRouter = require('./server/admins');
const directEmployeesRouter = require('./server/directEmployees');
const { router: systemStatusRouter } = require('./server/systemStatus');
const { isSupabaseEnabled, getSupabase, ensureStorageBucket } = require('./server/supabaseClient');
const usersStore = require('./server/users');
const { ALLOWED_FOLDERS, readUploadedFileBuffer, getSignedUploadUrl, getMimeTypeFromFilename } = require('./server/fileStorage');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// =================== SESSION & AUTH ===================
app.use(createServerlessSession({ maxAge: 8 * 60 * 60 * 1000 }));

app.use('/api/auth', authRouter);

// Halaman HTML yang wajib login (blokir akses langsung ke file-nya)
const PROTECTED_PAGES = ['/index.html', '/portal.html', '/ga.html', '/admins.html'];
app.use((req, res, next) => {
  if (req.path === '/karyawan-direct.html' || req.path === '/daftar-kontrak-habis.html') {
    return requireDirectAccessPage(req, res, next);
  }
  return PROTECTED_PAGES.includes(req.path) ? requireAuthPage(req, res, next) : next();
});

// Serve frontend static files (index:false -> "/" ditangani route di bawah)
app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
    }
  }
}));
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'legacy', 'build')));
app.use('/vendor/pdfjs/cmaps', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'cmaps')));
app.use('/vendor/pdfjs/standard_fonts', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'standard_fonts')));

// Semua API lain & file upload (CV, foto aset, dokumen karyawan direct) wajib login
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
}, requireAuthApi);
app.use('/uploads/direct-docs', requireDirectAccessApi);
app.get('/uploads/:folder/:filename', requireAuthApi, async (req, res, next) => {
  try {
    const folder = String(req.params.folder || '');
    const filename = path.basename(String(req.params.filename || ''));
    if (!ALLOWED_FOLDERS.has(folder) || !filename || filename !== req.params.filename) {
      return res.status(404).end();
    }
    // File template HTML lokal (preview.html) & logo dilayani dari server/templates/cv jika belum ada di disk lokal
    if (folder === 'cvs' && (filename === 'preview.html' || filename === 'logo.jpg' || filename === 'logo.png')) {
      const localUpload = path.join(__dirname, 'uploads', 'cvs', filename);
      if (fs.existsSync(localUpload)) return res.sendFile(localUpload);
      const bundledTemplate = path.join(__dirname, 'server', 'templates', 'cv', filename);
      if (fs.existsSync(bundledTemplate)) return res.sendFile(bundledTemplate);
    }
    if (isSupabaseEnabled()) {
      const signedUrl = await getSignedUploadUrl(folder, filename, 3600);
      if (signedUrl) {
        res.setHeader('Cache-Control', 'private, max-age=1800');
        return res.redirect(302, signedUrl);
      }
      const buf = await readUploadedFileBuffer(folder, filename);
      if (buf) {
        res.setHeader('Content-Type', getMimeTypeFromFilename(filename));
        res.setHeader('Cache-Control', 'private, max-age=3600');
        return res.send(buf);
      }
    }
    return next();
  } catch (err) {
    return next(err);
  }
});
app.use('/uploads', requireAuthApi, express.static(path.join(__dirname, 'uploads')));

// =================== HALAMAN ===================
const page = (file) => (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', file));
};
app.get('/login', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (req.query.reauth === '1') {
      if (req.session && req.session.user) {
        return req.session.destroy(() => page('login.html')(req, res, next));
      }
      return page('login.html')(req, res, next);
    }
    if (req.session && req.session.user) {
      const resolved = await resolveSessionUser(req);
      if (resolved.ok) {
        return res.redirect('/');
      }
      return req.session.destroy(() => page('login.html')(req, res, next));
    }
    return page('login.html')(req, res, next);
  } catch (err) {
    return next(err);
  }
});
app.get('/favicon.ico', (req, res) => {
  res.set('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'public', 'logo.jpeg'));
});
app.get('/', requireAuthPage, page('portal.html'));
// Halaman rekrutmen: sisipkan dock navigasi kanan-bawah tanpa mengubah index.html
app.get('/recruitment', requireAuthPage, (req, res) => {
  fs.readFile(path.join(__dirname, 'public', 'index.html'), 'utf8', (err, html) => {
    if (err) return res.status(500).send('public/index.html tidak ditemukan');
    const tag = '<script src="/nav-dock.js"></script>';
    res.type('html').set('Cache-Control', 'no-store')
      .send(html.includes('</body>') ? html.replace('</body>', tag + '</body>') : html + tag);
  });
});
app.get('/ga', requireAuthPage, page('ga.html'));
app.get('/admins', requireAuthPage, page('admins.html'));
app.get('/karyawan-direct', requireDirectAccessPage, page('karyawan-direct.html'));
app.get('/daftar-kontrak-habis', requireDirectAccessPage, page('daftar-kontrak-habis.html'));

// API aset kantor & mobil (GA), kelola admin, karyawan direct, & status sistem
app.use('/api/assets', assetsRouter);
app.use('/api/vehicles', vehiclesRouter);
app.use('/api/admins', adminsRouter);
app.use('/api/direct-employees', directEmployeesRouter);
app.use('/api/system', systemStatusRouter);

/**
 * Helper baca jumlah baris tabel Supabase via HEAD count (ringan & tidak terkena batas 1000 baris).
 */
async function countSupabaseTable(tableName) {
  const supabase = getSupabase();
  const { count, error } = await supabase
    .from(tableName)
    .select('*', { count: 'exact', head: true });
  if (error) throw error;
  return typeof count === 'number' ? count : 0;
}

function readJsonArrayLength(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

/**
 * GET /api/portal/summary
 * Ringkasan akun login & total semua modul untuk halaman Portal dalam 1 request ringan.
 */
app.get('/api/portal/summary', async (req, res) => {
  try {
    const resolved = await resolveSessionUser(req);
    if (!resolved.ok) {
      if (resolved.reason === 'deleted') {
        return req.session.destroy(() => {
          res.status(401).json({ success: false, message: 'Sesi habis. Silakan login lagi.' });
        });
      }
      return res.status(401).json({ success: false, message: 'Sesi habis. Silakan login lagi.' });
    }

    const useSupabase = isSupabaseEnabled();
    const settledVal = (r) => (r && r.status === 'fulfilled' && typeof r.value === 'number' ? r.value : null);

    const tasks = useSupabase
      ? [
          countSupabaseTable('applicants'),
          countSupabaseTable('assets'),
          countSupabaseTable('users'),
          resolved.canAccessDirect ? countSupabaseTable('direct_employees') : Promise.resolve(null)
        ]
      : [
          storage.getApplicants().then(list => (Array.isArray(list) ? list.length : 0)),
          Promise.resolve(readJsonArrayLength(path.join(__dirname, 'data', 'assets.json'))),
          usersStore.readAll().then(list => (Array.isArray(list) ? list.length : 0)),
          resolved.canAccessDirect
            ? Promise.resolve(readJsonArrayLength(path.join(__dirname, 'data', 'direct-employees.json')))
            : Promise.resolve(null)
        ];

    const [appRes, astRes, admRes, dirRes] = await Promise.allSettled(tasks);

    res.json({
      success: true,
      user: resolved.user,
      canAccessDirect: resolved.canAccessDirect,
      counts: {
        applicants: settledVal(appRes),
        assets: settledVal(astRes),
        admins: settledVal(admRes),
        directEmployees: resolved.canAccessDirect ? settledVal(dirRes) : null
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== API ENDPOINTS ===================

/**
 * GET /api/config
 * Info konfigurasi email terintegrasi & mode database
 */
app.get('/api/config', (req, res) => {
  const email = process.env.GMAIL_USER || 'habibishelterindonesia@gmail.com';
  const hasPassword = !!(process.env.GMAIL_PASSWORD || (process.env.GMAIL_APP_PASSWORD && process.env.GMAIL_APP_PASSWORD !== 'your_gmail_app_password_here'));
  res.json({
    targetEmail: email,
    isConfigured: hasPassword,
    databaseMode: isSupabaseEnabled() ? 'supabase' : 'json',
    serverTime: new Date().toISOString()
  });
});

/**
 * GET /api/applicants
 * Ambil daftar semua pelamar + ringkasan statistik
 */
app.get('/api/applicants', async (req, res) => {
  try {
    const [applicants, positions] = await Promise.all([
      storage.getApplicants(),
      getPositions()
    ]);

    const total = applicants.length;
    const accepted = applicants.filter(a => !a.isDuplicate).length;
    const duplicateFiltered = applicants.filter(a => a.isDuplicate).length;

    res.json({
      success: true,
      stats: {
        total,
        accepted,
        duplicateFiltered,
        positionsCount: positions.length
      },
      positions,
      data: applicants
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// CRUD Posisi Rekrutmen
app.get('/api/positions', async (req, res) => {
  try {
    const positions = await getPositions();
    res.json({ success: true, positions, positionsCount: positions.length });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/positions', async (req, res) => {
  try {
    const { name, qualification } = req.body || {};
    const result = await addPosition(name);
    if (!result.ok) {
      return res.status(result.status || 400).json({ success: false, message: result.message });
    }
    if (qualification && typeof qualification === 'object') {
      await upsertCustomQualification(result.name, qualification);
    }
    res.status(201).json({
      success: true,
      message: `Posisi "${result.name}" & kualifikasinya ditambahkan.`,
      positions: result.positions,
      positionsCount: result.positions.length
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.put('/api/positions', async (req, res) => {
  try {
    const { oldName, newName, qualification } = req.body || {};
    const result = await updatePosition(oldName, newName);
    if (!result.ok) {
      return res.status(result.status || 400).json({ success: false, message: result.message });
    }
    if (qualification && typeof qualification === 'object') {
      await renameCustomQualification(result.oldName, result.newName, qualification);
    } else if (result.oldName.toLowerCase() !== result.newName.toLowerCase()) {
      const existingQual = await getQualificationByPosition(result.oldName);
      if (existingQual) await renameCustomQualification(result.oldName, result.newName, {});
    }
    res.json({
      success: true,
      message: `Posisi "${result.oldName}" diubah menjadi "${result.newName}".`,
      positions: result.positions,
      positionsCount: result.positions.length
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/positions', async (req, res) => {
  try {
    const targetName = (req.body && req.body.name) || req.query.name;
    const result = await deletePosition(targetName);
    if (!result.ok) {
      return res.status(result.status || 400).json({ success: false, message: result.message });
    }
    await deleteCustomQualification(result.removed);
    res.json({
      success: true,
      message: `Posisi "${result.removed}" dihapus.`,
      positions: result.positions,
      positionsCount: result.positions.length
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/positions/qualification', async (req, res) => {
  try {
    const name = String(req.query.name || '').trim();
    if (!name) return res.status(400).json({ success: false, message: 'Nama posisi wajib diisi.' });
    const q = await getQualificationByPosition(name);
    res.json({ success: true, data: q ? formatQualificationSummary(q) : null });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/applicants/:id
 * Detail pelamar tunggal
 */
app.get('/api/applicants/:id', async (req, res) => {
  try {
    const applicants = await storage.getApplicants();
    const applicant = applicants.find(a => a.id === req.params.id);
    if (!applicant) {
      return res.status(404).json({ success: false, message: 'Pelamar tidak ditemukan' });
    }
    res.json({ success: true, data: applicant });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * PATCH /api/applicants/:id/stage
 * Update status seleksi (Baru, Screening, Psikotes, Interview, Diterima, Ditolak)
 */
app.patch('/api/applicants/:id/stage', async (req, res) => {
  try {
    const { stage, rejectedAtStage, rejectionNote } = req.body || {};
    const allowedStages = ['Baru', 'Screening', 'Psikotes', 'Interview', 'Diterima', 'Ditolak'];
    if (!stage || !allowedStages.includes(stage)) {
      return res.status(400).json({
        success: false,
        message: `Status tidak valid. Harus salah satu dari: ${allowedStages.join(', ')}`
      });
    }

    let rejectionMeta = null;
    if (stage === 'Ditolak') {
      const cleanStage = String(rejectedAtStage || '').trim();
      const cleanNote = String(rejectionNote || '').trim();
      if (cleanNote.length > 500) {
        return res.status(400).json({ success: false, message: 'Catatan penolakan maksimal 500 karakter.' });
      }
      rejectionMeta = {
        rejectedAtStage: cleanStage,
        rejectionNote: cleanNote,
        rejectedBy: req.session?.user?.username || ''
      };
    }

    const updated = await storage.updateApplicantStage(req.params.id, stage, rejectionMeta);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Pelamar tidak ditemukan' });
    }

    res.json({
      success: true,
      message: `Status kandidat berhasil diubah menjadi "${stage}"`,
      data: updated
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/applicants/:id/view-cv
 * Tambah counter berapa kali CV pelamar sudah dibuka
 */
app.post('/api/applicants/:id/view-cv', async (req, res) => {
  try {
    const updated = await storage.incrementCvViewCount(req.params.id);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Pelamar tidak ditemukan' });
    }
    res.json({
      success: true,
      cvViewCount: updated.cvViewCount,
      message: `CV dibuka sebanyak ${updated.cvViewCount} kali`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * DELETE /api/applicants/:id
 * Hapus pelamar dari talent pool
 */
app.delete('/api/applicants/:id', async (req, res) => {
  try {
    const deleted = await storage.deleteApplicant(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Pelamar tidak ditemukan' });
    }

    res.json({
      success: true,
      message: 'Data pelamar berhasil dihapus dari talent pool.'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/sync-email
 * Tarik email nyata dari habibishelterindonesia@gmail.com via IMAP
 */
app.post('/api/sync-email', async (req, res) => {
  try {
    const password = req.body.password || req.body.appPassword;
    const customConfig = password ? {
      user: req.body.email || process.env.GMAIL_USER || 'habibishelterindonesia@gmail.com',
      pass: password
    } : null;

    const { syncEmailsFromGmail } = require('./server/emailService');
    const result = await syncEmailsFromGmail(customConfig);
    const applicants = await storage.getApplicants();
    res.json({
      ...result,
      totalApplicants: applicants.length,
      data: applicants
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/sync-demo
 * Cadangan Pintar: Simulasikan penarikan email baru secara instan
 */
app.post('/api/sync-demo', async (req, res) => {
  try {
    const demoPool = [
      {
        senderName: 'Rian Pratama',
        senderEmail: 'rian.pratama.dev@gmail.com',
        subject: 'Lamaran Pekerjaan: Fullstack Developer - Rian Pratama',
        bodyText: 'Halo Tim HR Shelter Indonesia, saya mengirimkan lamaran untuk posisi Fullstack Developer dengan penguasaan React, Node.js, Express, dan PostgreSQL. Portofolio dan CV terlampir.'
      },
      {
        senderName: 'Dina Lestari',
        senderEmail: 'dina.lestari.ux@gmail.com',
        subject: 'Lamaran Pekerjaan: UI/UX Designer - Dina Lestari',
        bodyText: 'Kepada Yth. HRD Shelter Indonesia, perkenalkan saya Dina Lestari berpengalaman 2 tahun membuat design system, wireframe, dan prototype di Figma. Terlampir CV saya.'
      },
      {
        senderName: 'Budi Santoso',
        senderEmail: 'budi.santoso@gmail.com',
        subject: 'Lamaran Pekerjaan - Frontend Developer - Budi Santoso',
        bodyText: 'Izin mengirimkan kembali berkas lamaran Frontend Developer saya.'
      },
      {
        senderName: 'Mega Utami',
        senderEmail: 'mega.utami.mkt@gmail.com',
        subject: 'Application: Digital Marketing & Social Media Specialist',
        bodyText: 'Dear HR Team, I am eager to contribute as a Digital Marketing Specialist. Experienced in SEO, copywriting, and social media campaign management.'
      }
    ];

    const currentApplicants = await storage.getApplicants();
    const candidate = demoPool.find(d => !currentApplicants.some(a => a.senderEmail === d.senderEmail && a.subject === d.subject)) || demoPool[Math.floor(Math.random() * demoPool.length)];

    const aiResult = await processApplicantWithAI({
      from: candidate.senderEmail,
      subject: candidate.subject,
      bodyText: candidate.bodyText
    }, currentApplicants);

    const now = new Date();
    const safeName = candidate.senderName.replace(/\s+/g, '_');

    const newApp = {
      id: `mail-${Date.now()}`,
      senderName: candidate.senderName,
      senderEmail: candidate.senderEmail,
      subject: candidate.subject,
      receivedDate: now.toISOString(),
      receivedDateFormatted: formatDateIndo(now),
      bodyText: candidate.bodyText,
      cvFileName: `CV_${safeName}.pdf`,
      cvFilePath: `/uploads/cvs/preview.html?name=${encodeURIComponent(candidate.senderName)}&email=${encodeURIComponent(candidate.senderEmail)}&subject=${encodeURIComponent(candidate.subject)}`,
      status: aiResult.status,
      isDuplicate: aiResult.isDuplicate,
      stage: aiResult.isDuplicate ? 'Ditolak' : 'Baru',
      cvViewCount: 0,
      position: aiResult.position,
      aiScore: aiResult.aiScore,
      aiReason: aiResult.aiReason,
      detectedSkills: aiResult.detectedSkills,
      qualificationMatch: aiResult.qualificationMatch
    };

    await storage.addApplicant(newApp);

    res.json({
      success: true,
      message: `Berhasil menarik 1 email lamaran baru dari "${candidate.senderName}"!`,
      data: newApp
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/simulate-applicant
 * Fitur demo interaktif: Simulasikan pengiriman email pelamar baru
 */
app.post('/api/simulate-applicant', async (req, res) => {
  try {
    const { senderName, senderEmail, subject, bodyText, cvText } = req.body;

    if (!senderName || !senderEmail || !subject) {
      return res.status(400).json({
        success: false,
        message: 'Nama, Email pengirim, dan Subject wajib diisi.'
      });
    }

    const currentApplicants = await storage.getApplicants();

    const aiResult = await processApplicantWithAI({
      from: senderEmail,
      subject: subject,
      bodyText: bodyText || '',
      cvText: cvText || ''
    }, currentApplicants);

    const now = new Date();
    const safeName = senderName.replace(/\s+/g, '_');

    const newApplicant = {
      id: `sim-${Date.now()}`,
      senderName,
      senderEmail,
      subject,
      receivedDate: now.toISOString(),
      receivedDateFormatted: formatDateIndo(now),
      bodyText: bodyText || 'Surat lamaran pekerjaan terlampir.',
      cvFileName: `CV_${safeName}.pdf`,
      cvFilePath: `/uploads/cvs/preview.html?name=${encodeURIComponent(senderName)}&email=${encodeURIComponent(senderEmail)}&subject=${encodeURIComponent(subject)}`,
      status: aiResult.status,
      isDuplicate: aiResult.isDuplicate,
      stage: aiResult.isDuplicate ? 'Ditolak' : 'Baru',
      cvViewCount: 0,
      position: aiResult.position,
      aiScore: aiResult.aiScore,
      aiReason: aiResult.aiReason,
      detectedSkills: aiResult.detectedSkills,
      qualificationMatch: aiResult.qualificationMatch
    };

    await storage.addApplicant(newApplicant);

    res.json({
      success: true,
      message: aiResult.isDuplicate
        ? 'Lamaran berhasil diproses! AI mendeteksi duplikasi karena Subject sama.'
        : 'Lamaran baru berhasil diterima dan dicocokkan dengan kualifikasi HRD oleh AI.',
      data: newApplicant
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Helper aman membaca teks CV dari Supabase Storage atau disk lokal
 */
async function readCvTextForApplicant(applicant) {
  const rawPath = String(applicant?.cvFilePath || '').split('?')[0];
  if (!rawPath.startsWith('/uploads/cvs/')) return '';
  const baseName = path.basename(rawPath);
  if (!baseName || baseName.endsWith('.html')) return '';
  const buf = await readUploadedFileBuffer('cvs', baseName);
  if (!buf || buf.length > 20 * 1024 * 1024) return '';
  return extractTextFromBuffer(buf, baseName);
}

/**
 * GET /api/qualifications
 * Daftar standar kualifikasi HRD untuk seluruh posisi aktif
 */
app.get('/api/qualifications', async (req, res) => {
  try {
    const [positions, allQuals] = await Promise.all([getPositions(), getAllQualifications()]);
    const activePositions = new Set(positions.map(p => p.toLowerCase()));
    const list = allQuals
      .filter(q => activePositions.has(String(q.position || '').toLowerCase()))
      .map(formatQualificationSummary);
    res.json({ success: true, total: list.length, data: list });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/applicants/:id/reanalyze
 * Cocokkan ulang 1 pelamar terhadap standar kualifikasi HRD
 */
app.post('/api/applicants/:id/reanalyze', async (req, res) => {
  try {
    const applicants = await storage.getApplicants();
    const target = applicants.find(a => a.id === req.params.id);
    if (!target) {
      return res.status(404).json({ success: false, message: 'Pelamar tidak ditemukan' });
    }

    const others = applicants.filter(a => a.id !== target.id && (!target.receivedDate || a.receivedDate <= target.receivedDate));
    const cvText = await readCvTextForApplicant(target);

    const aiResult = await processApplicantWithAI({
      from: target.senderEmail,
      subject: target.subject,
      bodyText: target.bodyText,
      cvText
    }, others);

    if (target.isDuplicate) {
      aiResult.aiScore = Math.min(35, aiResult.aiScore);
      aiResult.aiReason = target.aiReason;
    }

    const updated = await storage.updateApplicantAnalysis(target.id, aiResult);
    res.json({
      success: true,
      message: `Kualifikasi "${target.senderName}" berhasil dicocokkan ulang (${updated.aiScore}%).`,
      data: updated
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/reanalyze-all
 * Cocokkan ulang semua pelamar di Talent Pool terhadap standar kualifikasi HRD
 */
app.post('/api/reanalyze-all', async (req, res) => {
  try {
    const [applicants, allQuals] = await Promise.all([
      storage.getApplicants(),
      getAllQualifications()
    ]);

    const updatedList = await Promise.all(applicants.map(async (appItem) => {
      const earlier = applicants.filter(a => a.id !== appItem.id && (!appItem.receivedDate || a.receivedDate <= appItem.receivedDate));
      const cvText = await readCvTextForApplicant(appItem);
      const aiResult = await processApplicantWithAI({
        from: appItem.senderEmail,
        subject: appItem.subject,
        bodyText: appItem.bodyText,
        cvText
      }, earlier, allQuals);

      return {
        ...appItem,
        position: aiResult.position,
        aiScore: appItem.isDuplicate ? Math.min(35, aiResult.aiScore) : aiResult.aiScore,
        aiReason: appItem.isDuplicate ? appItem.aiReason : aiResult.aiReason,
        detectedSkills: aiResult.detectedSkills,
        qualificationMatch: aiResult.qualificationMatch,
        processedAt: aiResult.processedAt
      };
    }));

    await storage.saveApplicants(updatedList);
    res.json({
      success: true,
      message: `Berhasil mencocokkan ulang ${updatedList.length} pelamar dengan standar kualifikasi HRD.`,
      data: updatedList
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/reset-sample
 * Kembalikan data ke contoh awal untuk kemudahan presentasi tugas
 */
app.post('/api/reset-sample', async (req, res) => {
  try {
    const data = await storage.resetToSampleData();
    res.json({
      success: true,
      message: 'Data Talent Pool berhasil di-reset ke sample awal.',
      data
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Fallback: URL tidak dikenal -> 404 untuk API/asset, balik ke portal untuk halaman
app.get('*', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (
    req.path.startsWith('/api/') ||
    req.path.startsWith('/uploads/') ||
    req.path.startsWith('/vendor/') ||
    /\.(css|js|mjs|map|json|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|pdf)$/i.test(req.path)
  ) {
    return res.status(404).end();
  }
  return res.redirect('/');
});

// Jalankan server
async function startServer() {
  if (isSupabaseEnabled()) {
    await ensureStorageBucket();
  }
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`====================================================`);
    console.log(`🚀 Talent Pool Dashboard Server aktif!`);
    console.log(`🌐 Buka di browser: http://localhost:${PORT}`);
    console.log(`📡 Server LAN: http://0.0.0.0:${PORT}`);
    console.log(`🗄️  Database: ${isSupabaseEnabled() ? 'Supabase (PostgreSQL + Storage)' : 'JSON Lokal (fallback)'}`);
    console.log(`📧 Target Email: ${process.env.GMAIL_USER || 'habibishelterindonesia@gmail.com'}`);
    console.log(`====================================================`);
  });
}

if (require.main === module) {
  startServer().catch(err => {
    console.error('❌ Gagal menjalankan server:', err);
    process.exit(1);
  });
}

module.exports = app;
