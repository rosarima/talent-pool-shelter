const { createClient } = require('@supabase/supabase-js');

let cachedClient = null;
let bucketEnsured = false;

function getSupabaseUrl() {
  return String(process.env.SUPABASE_URL || '').trim();
}

function getSupabaseKey() {
  return String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
}

function getStorageBucket() {
  return String(process.env.SUPABASE_STORAGE_BUCKET || 'talentpool-uploads').trim() || 'talentpool-uploads';
}

function isSupabaseEnabled() {
  return Boolean(getSupabaseUrl() && getSupabaseKey());
}

async function resilientFetch(url, options = {}) {
  const method = String((options && options.method) || 'GET').toUpperCase();
  const canRetry = method === 'GET' || method === 'HEAD';
  const maxAttempts = canRetry ? 3 : 1;

  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, options);
      if (canRetry && res.status >= 502 && res.status <= 504 && attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, 200 * attempt));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (!canRetry || attempt >= maxAttempts) throw err;
      await new Promise(r => setTimeout(r, 200 * attempt));
    }
  }
  throw lastErr;
}

function getSupabase() {
  if (!isSupabaseEnabled()) return null;
  if (!cachedClient) {
    cachedClient = createClient(getSupabaseUrl(), getSupabaseKey(), {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      },
      global: {
        fetch: resilientFetch
      }
    });
  }
  return cachedClient;
}

async function ensureStorageBucket() {
  if (bucketEnsured || !isSupabaseEnabled()) return;
  const supabase = getSupabase();
  const bucket = getStorageBucket();
  try {
    const { data, error } = await supabase.storage.getBucket(bucket);
    if (error || !data) {
      const { error: createErr } = await supabase.storage.createBucket(bucket, {
        public: false
      });
      if (createErr && !String(createErr.message || '').toLowerCase().includes('already exists')) {
        console.warn(`⚠️  Supabase Storage bucket "${bucket}" belum bisa dibuat otomatis:`, createErr.message);
        return;
      }
    }
    bucketEnsured = true;
  } catch (err) {
    console.warn(`⚠️  Gagal mengecek bucket "${bucket}":`, err.message);
  }
}

function throwIfError(error, context = 'Supabase error') {
  if (error) {
    const err = new Error(`${context}: ${error.message || JSON.stringify(error)}`);
    err.cause = error;
    throw err;
  }
}

module.exports = {
  isSupabaseEnabled,
  getSupabase,
  getStorageBucket,
  ensureStorageBucket,
  throwIfError
};
