const express = require('express');
const users = require('./users');

const router = express.Router();
const attempts = new Map(); // ip -> { n, until }

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
});

async function authenticateUser(username, password) {
  const cleanUser = String(username || '').trim();
  const rawPass = String(password || '');
  if (!cleanUser || !rawPass) return null;

  const list = await users.readAll();
  const matched = list.find(u => String(u.username || '').trim().toLowerCase() === cleanUser.toLowerCase()) || null;

  if (matched) {
    if (users.verifyPassword(rawPass, matched.password)) {
      return users.sanitizeUser(matched);
    }
    const envU = process.env.ADMIN_USER;
    const envP = process.env.ADMIN_PASSWORD;
    if (!matched.passwordUpdatedAt && envU && envP &&
        users.safeEqual(cleanUser.toLowerCase(), envU.trim().toLowerCase()) &&
        users.safeEqual(rawPass, envP)) {
      return users.sanitizeUser(matched);
    }
    return null;
  }

  // Fallback jika tabel users / data/users.json kosong dan kredensial .env dipakai
  if (list.length === 0 && process.env.ADMIN_USER && process.env.ADMIN_PASSWORD) {
    if (users.safeEqual(cleanUser.toLowerCase(), process.env.ADMIN_USER.trim().toLowerCase()) &&
        users.safeEqual(rawPass, process.env.ADMIN_PASSWORD)) {
      return {
        id: 'env-admin',
        username: process.env.ADMIN_USER.trim(),
        fullName: 'Administrator',
        role: 'admin'
      };
    }
  }

  return null;
}

router.post('/login', async (req, res) => {
  try {
    const rec = attempts.get(req.ip) || { n: 0, until: 0 };
    if (rec.until > Date.now()) {
      const menit = Math.ceil((rec.until - Date.now()) / 60000);
      return res.status(429).json({ success: false, message: `Terlalu banyak percobaan. Coba lagi dalam ${menit} menit.` });
    }

    const { username = '', password = '' } = req.body || {};
    const account = await authenticateUser(username, password);

    if (!account) {
      rec.n += 1;
      if (rec.n >= 5) { rec.until = Date.now() + 5 * 60 * 1000; rec.n = 0; }
      attempts.set(req.ip, rec);
      return res.status(401).json({ success: false, message: 'Username atau password salah.' });
    }

    attempts.delete(req.ip);
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ success: false, message: 'Gagal membuat sesi.' });
      req.session.user = account;
      res.json({ success: true, user: account });
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.json({ success: true });
  });
});

const DIRECT_ALLOWED_ROLES = ['operasional', 'admin'];

function canRoleAccessDirect(role) {
  return DIRECT_ALLOWED_ROLES.includes(String(role || '').toLowerCase());
}

/**
 * Refresh the authenticated session user from storage without repeating lookups.
 * Falls back to the signed session payload only if storage fails transiently.
 */
async function resolveSessionUser(req) {
  if (!req.session || !req.session.user) return { ok: false, reason: 'unauthenticated' };
  const sessionUser = req.session.user;
  if (sessionUser.id && sessionUser.id !== 'env-admin') {
    try {
      const fresh = await users.findById(sessionUser.id);
      if (!fresh) {
        return { ok: false, reason: 'deleted' };
      }
      const sanitized = users.sanitizeUser(fresh);
      req.session.user = sanitized;
      return { ok: true, user: sanitized, canAccessDirect: canRoleAccessDirect(sanitized.role) };
    } catch (err) {
      console.warn('⚠️  Gagal menyegarkan profil user sesi, memakai data sesi sementara:', err.message);
    }
  }
  return { ok: true, user: sessionUser, canAccessDirect: canRoleAccessDirect(sessionUser.role) };
}

router.get('/me', async (req, res) => {
  try {
    const resolved = await resolveSessionUser(req);
    if (!resolved.ok) {
      if (resolved.reason === 'deleted') {
        return req.session.destroy(() => {
          res.status(401).json({ success: false });
        });
      }
      return res.status(401).json({ success: false });
    }
    res.json({ success: true, user: resolved.user, canAccessDirect: resolved.canAccessDirect });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

async function getEffectiveRole(sessionUser) {
  if (!sessionUser) return null;
  if (sessionUser.id && sessionUser.id !== 'env-admin') {
    const live = await users.findById(sessionUser.id);
    if (live) return String(live.role || '').toLowerCase();
  }
  return String(sessionUser.role || '').toLowerCase();
}

async function hasDirectAccess(sessionUser) {
  return DIRECT_ALLOWED_ROLES.includes(await getEffectiveRole(sessionUser));
}

// Untuk halaman HTML: belum login -> redirect ke /login
async function requireAuthPage(req, res, next) {
  try {
    const resolved = await resolveSessionUser(req);
    if (resolved.ok) return next();
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (resolved.reason === 'deleted') {
      return req.session.destroy(() => res.redirect('/login?reauth=1'));
    }
    return res.redirect('/login');
  } catch (err) {
    return next(err);
  }
}

// Untuk API & file upload: belum login -> 401
function requireAuthApi(req, res, next) {
  if (req.session && req.session.user) return next();
  res.status(401).json({ success: false, message: 'Sesi habis. Silakan login lagi.' });
}

// Khusus halaman Karyawan Direct: hanya Divisi Operasional (& Administrator), HRD & GA ditolak (403)
async function requireDirectAccessPage(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    const resolved = await resolveSessionUser(req);
    if (!resolved.ok) {
      if (resolved.reason === 'deleted') {
        return req.session.destroy(() => res.redirect('/login?reauth=1'));
      }
      return res.redirect('/login');
    }
    if (resolved.canAccessDirect) return next();
    const roleNames = { hrd: 'Staff HRD', ga: 'General Affair', admin: 'Administrator', operasional: 'Divisi Operasional' };
    const effRole = String((resolved.user && resolved.user.role) || '').toLowerCase();
    const roleLabel = roleNames[effRole] || effRole || '-';
    res.status(403).type('html').send(`<!DOCTYPE html>
<html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Akses Ditolak – PT SHELTER INDONESIA</title>
<link rel="icon" type="image/jpeg" href="/logo.jpeg">
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet">
<link href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css" rel="stylesheet">
<link rel="stylesheet" href="/portal.css"><script src="/theme.js"></script></head>
<body class="d-flex align-items-center justify-content-center min-vh-100 p-3">
<div class="panel-card bg-white border rounded-4 p-4 p-sm-5 text-center shadow" style="max-width:460px">
  <div class="mx-auto mb-3 d-grid place-items-center rounded-circle" style="width:68px;height:68px;background:#FEE2E2;color:#DC2626;font-size:2rem;display:grid;place-items:center"><i class="bi bi-shield-lock-fill"></i></div>
  <h1 class="h4 fw-bold mb-2">Akses Ditolak</h1>
  <p class="text-secondary mb-3">Halaman <strong>Karyawan Direct</strong> hanya dapat diakses oleh posisi <strong>Divisi Operasional</strong> dan <strong>Administrator</strong>. Akun Anda saat ini terdaftar sebagai <strong>${roleLabel}</strong>.</p>
  <a href="/" class="btn btn-primary px-4"><i class="bi bi-arrow-left me-2"></i>Kembali ke Portal</a>
</div></body></html>`);
  } catch (err) {
    next(err);
  }
}

// Khusus API Karyawan Direct: belum login -> 401, HRD & GA -> 403
async function requireDirectAccessApi(req, res, next) {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ success: false, message: 'Sesi habis. Silakan login lagi.' });
    }
    if (!(await hasDirectAccess(req.session.user))) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak. Halaman Karyawan Direct hanya untuk Divisi Operasional (HRD & General Affair tidak diizinkan).'
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  router,
  requireAuthPage,
  requireAuthApi,
  requireDirectAccessPage,
  requireDirectAccessApi,
  hasDirectAccess,
  getEffectiveRole,
  resolveSessionUser
};
