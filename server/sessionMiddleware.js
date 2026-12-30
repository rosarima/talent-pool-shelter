const crypto = require('crypto');
const onHeaders = require('on-headers');

const COOKIE_NAME = 'connect.sid';
const DEFAULT_MAX_AGE_MS = 8 * 60 * 60 * 1000; // 8 jam
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionKey() {
  const rawSecret =
    process.env.SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.ADMIN_PASSWORD ||
    EPHEMERAL_SECRET;
  return crypto.createHash('sha256').update(String(rawSecret)).digest();
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  const parts = String(cookieHeader).split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function encryptSession(data, maxAgeMs) {
  const key = getSessionKey();
  const iv = crypto.randomBytes(12);
  const payload = JSON.stringify({
    d: data,
    exp: Date.now() + maxAgeMs
  });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptSession(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const encrypted = Buffer.from(dataB64, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;

    const decipher = crypto.createDecipheriv('aes-256-gcm', getSessionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted);
    if (!parsed || typeof parsed !== 'object' || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed.d && typeof parsed.d === 'object' ? parsed.d : null;
  } catch {
    return null;
  }
}

function isSecureRequest(req) {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function createServerlessSession({ maxAge = DEFAULT_MAX_AGE_MS } = {}) {
  if (
    !process.env.SESSION_SECRET &&
    !process.env.SUPABASE_SERVICE_ROLE_KEY &&
    !process.env.SUPABASE_ANON_KEY &&
    !process.env.ADMIN_PASSWORD
  ) {
    console.warn('⚠️  SESSION_SECRET belum diisi di environment — sesi tidak akan bertahan antar cold start/instance serverless.');
  } else if (!process.env.SESSION_SECRET) {
    console.warn('⚠️  SESSION_SECRET belum diisi di .env — memakai fallback secret.');
  }

  return function sessionMiddleware(req, res, next) {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[COOKIE_NAME];
    const hadCookie = Boolean(rawToken);
    const decoded = decryptSession(rawToken);
    const initialData = decoded ? { ...decoded } : {};
    const initialSnapshot = JSON.stringify(initialData);

    let destroyed = false;
    let regenerated = false;

    const attachMethods = (target) => {
      Object.defineProperty(target, 'regenerate', {
        enumerable: false,
        configurable: true,
        value: (cb) => {
          destroyed = false;
          regenerated = true;
          const fresh = {};
          attachMethods(fresh);
          req.session = fresh;
          if (typeof cb === 'function') cb(null);
        }
      });
      Object.defineProperty(target, 'destroy', {
        enumerable: false,
        configurable: true,
        value: (cb) => {
          destroyed = true;
          const empty = {};
          attachMethods(empty);
          req.session = empty;
          if (typeof cb === 'function') cb(null);
        }
      });
      Object.defineProperty(target, 'save', {
        enumerable: false,
        configurable: true,
        value: (cb) => {
          if (typeof cb === 'function') cb(null);
        }
      });
      return target;
    };

    req.session = attachMethods({ ...initialData });

    onHeaders(res, () => {
      const secure = isSecureRequest(req);
      const baseOpts = {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure
      };

      if (destroyed) {
        res.clearCookie(COOKIE_NAME, baseOpts);
        return;
      }

      const currentData = {};
      for (const [k, v] of Object.entries(req.session || {})) {
        if (v !== undefined) currentData[k] = v;
      }
      const currentSnapshot = JSON.stringify(currentData);
      const hasKeys = Object.keys(currentData).length > 0;

      if (!hasKeys && !decoded) {
        if (hadCookie) {
          res.clearCookie(COOKIE_NAME, baseOpts);
        }
        return;
      }

      if (!hasKeys && decoded) {
        res.clearCookie(COOKIE_NAME, baseOpts);
        return;
      }

      if (regenerated || currentSnapshot !== initialSnapshot) {
        const token = encryptSession(currentData, maxAge);
        res.cookie(COOKIE_NAME, token, {
          ...baseOpts,
          maxAge
        });
      }
    });

    next();
  };
}

module.exports = {
  COOKIE_NAME,
  createServerlessSession
};
