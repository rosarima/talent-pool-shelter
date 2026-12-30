const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isSupabaseEnabled } = require('./supabaseClient');

const router = express.Router();

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

function getDirSizeBytes(dirPath, ignoreDirs = new Set()) {
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && ignoreDirs.has(entry.name)) continue;
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += getDirSizeBytes(fullPath, ignoreDirs);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(fullPath).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = n / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

function getStorageAndMemoryStatus() {
  const isServerless = Boolean(
    process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.VERCEL_URL ||
    process.env.NOW_REGION ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  const uploadsBytes = getDirSizeBytes(UPLOADS_DIR);
  const dataBytes = getDirSizeBytes(DATA_DIR, new Set(['ocr-cache']));
  const appStorageBytes = uploadsBytes + dataBytes;

  let diskTotalBytes = 0;
  let diskFreeBytes = 0;
  let diskUsedBytes = 0;
  let diskUsedPercent = 0;

  if (!isServerless) {
    try {
      const stat = fs.statfsSync(ROOT_DIR);
      const bsize = Number(stat.bsize) || 4096;
      diskTotalBytes = Number(stat.blocks) * bsize;
      diskFreeBytes = Number(stat.bavail !== undefined ? stat.bavail : stat.bfree) * bsize;
      diskUsedBytes = Math.max(0, diskTotalBytes - diskFreeBytes);
      diskUsedPercent = diskTotalBytes > 0 ? Math.min(100, Math.round((diskUsedBytes / diskTotalBytes) * 1000) / 10) : 0;
    } catch {}
  }

  const quotaMb = parseFloat(process.env.STORAGE_QUOTA_MB || '');
  const hasQuota = Number.isFinite(quotaMb) && quotaMb > 0;
  const quotaTotalBytes = hasQuota ? quotaMb * 1024 * 1024 : 0;
  const quotaUsedPercent = hasQuota && quotaTotalBytes > 0
    ? Math.min(100, Math.round((appStorageBytes / quotaTotalBytes) * 1000) / 10)
    : null;

  const effectiveStoragePercent = quotaUsedPercent !== null
    ? Math.max(diskUsedPercent, quotaUsedPercent)
    : diskUsedPercent;

  const memTotalBytes = os.totalmem();
  const memFreeBytes = os.freemem();
  const memUsedBytes = Math.max(0, memTotalBytes - memFreeBytes);
  const memUsedPercent = memTotalBytes > 0 ? Math.min(100, Math.round((memUsedBytes / memTotalBytes) * 1000) / 10) : 0;
  const processRssBytes = process.memoryUsage().rss;

  let storageLevel = 'ok';
  if (
    (!isServerless && (effectiveStoragePercent >= 95 || (diskTotalBytes > 0 && diskFreeBytes < 100 * 1024 * 1024))) ||
    (hasQuota && appStorageBytes >= quotaTotalBytes)
  ) {
    storageLevel = 'full';
  } else if (
    (!isServerless && (effectiveStoragePercent >= 80 || (diskTotalBytes > 0 && diskFreeBytes < 500 * 1024 * 1024))) ||
    (hasQuota && quotaUsedPercent >= 80)
  ) {
    storageLevel = 'warning';
  }

  let memoryLevel = 'ok';
  if (memUsedPercent >= 95) {
    memoryLevel = 'full';
  } else if (memUsedPercent >= 85) {
    memoryLevel = 'warning';
  }

  const overallLevel = (storageLevel === 'full' || memoryLevel === 'full')
    ? 'full'
    : (storageLevel === 'warning' || memoryLevel === 'warning')
      ? 'warning'
      : 'ok';

  return {
    checkedAt: new Date().toISOString(),
    databaseMode: isSupabaseEnabled() ? 'supabase' : 'json',
    overallLevel,
    isFull: overallLevel === 'full',
    isWarning: overallLevel === 'warning',
    storage: {
      level: storageLevel,
      isServerless,
      diskTotalBytes,
      diskUsedBytes,
      diskFreeBytes,
      diskUsedPercent,
      diskTotalText: formatBytes(diskTotalBytes),
      diskUsedText: formatBytes(diskUsedBytes),
      diskFreeText: formatBytes(diskFreeBytes),
      uploadsBytes,
      dataBytes,
      appStorageBytes,
      uploadsText: formatBytes(uploadsBytes),
      dataText: formatBytes(dataBytes),
      appStorageText: formatBytes(appStorageBytes),
      hasQuota,
      quotaTotalBytes,
      quotaTotalText: hasQuota ? formatBytes(quotaTotalBytes) : null,
      quotaUsedPercent,
      effectivePercent: effectiveStoragePercent
    },
    memory: {
      level: memoryLevel,
      totalBytes: memTotalBytes,
      usedBytes: memUsedBytes,
      freeBytes: memFreeBytes,
      usedPercent: memUsedPercent,
      processRssBytes,
      totalText: formatBytes(memTotalBytes),
      usedText: formatBytes(memUsedBytes),
      freeText: formatBytes(memFreeBytes),
      processRssText: formatBytes(processRssBytes)
    }
  };
}

router.get('/storage-status', (req, res) => {
  res.json({
    success: true,
    data: getStorageAndMemoryStatus()
  });
});

module.exports = {
  router,
  getStorageAndMemoryStatus,
  formatBytes
};
