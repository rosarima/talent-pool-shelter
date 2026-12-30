(function () {
  if (window.HSI_STORAGE) return;

  var POLL_MS = 60000;
  var latestData = null;
  var bannerDismissed = false;

  function tr(key, fallback) {
    return (window.HSI_I18N && window.HSI_I18N.t(key, fallback)) || fallback;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ensureStyles() {
    if (document.getElementById('hsi-storage-css')) return;
    var st = document.createElement('style');
    st.id = 'hsi-storage-css';
    st.textContent = [
      '.hsi-st-pill{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;font-size:12px;font-weight:600;',
      'border:1px solid rgba(0,102,204,.25);background:#EDF4FC;color:#0F1E36;cursor:pointer;line-height:1.2;',
      'font-family:"IBM Plex Sans","Plus Jakarta Sans",system-ui,sans-serif;transition:transform .18s ease,box-shadow .18s ease,background-color .18s ease}',
      '.hsi-st-pill:hover{transform:translateY(-1px);box-shadow:0 4px 12px -4px rgba(0,102,204,.3)}',
      '.hsi-st-dot{width:8px;height:8px;border-radius:50%;flex:none;background:#10B981}',
      '.hsi-st-pill.is-warning{background:#FEF3C7;border-color:#F59E0B;color:#92400E}',
      '.hsi-st-pill.is-warning .hsi-st-dot{background:#F59E0B}',
      '.hsi-st-pill.is-full{background:#FEE2E2;border-color:#EF4444;color:#991B1B;box-shadow:0 0 0 2px rgba(220,38,38,.18)}',
      '.hsi-st-pill.is-full .hsi-st-dot{background:#DC2626}',
      '[data-theme="dark"] .hsi-st-pill{background:#11264D;border-color:rgba(56,189,248,.32);color:#E8F1FC}',
      '[data-theme="dark"] .hsi-st-pill.is-warning{background:rgba(245,158,11,.2);border-color:rgba(252,211,77,.45);color:#FCD34D}',
      '[data-theme="dark"] .hsi-st-pill.is-full{background:rgba(220,38,38,.25);border-color:rgba(248,113,113,.55);color:#FCA5A5}',
      '.hsi-st-banner{position:sticky;top:0;z-index:1040;background:linear-gradient(90deg,#B91C1C,#DC2626);color:#fff;',
      'padding:8px 16px;font-size:12.5px;font-weight:600;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;',
      'box-shadow:0 4px 14px rgba(185,28,28,.3)}',
      '.hsi-st-banner.is-warning{background:linear-gradient(90deg,#B45309,#D97706);box-shadow:0 4px 14px rgba(180,83,9,.25)}',
      '.hsi-st-banner button.hsi-st-bclose{background:rgba(255,255,255,.2);border:0;color:#fff;border-radius:8px;padding:3px 9px;font-size:11.5px;cursor:pointer}',
      '.hsi-st-modal-backdrop{position:fixed;inset:0;background:rgba(4,16,42,.56);backdrop-filter:blur(4px);z-index:2147483100;',
      'display:none;align-items:center;justify-content:center;padding:16px}',
      '.hsi-st-modal-backdrop.open{display:flex}',
      '.hsi-st-modal{width:100%;max-width:460px;max-height:calc(100dvh - 32px);background:#fff;color:#0F1E36;border-radius:18px;border:1px solid rgba(0,102,204,.2);',
      'box-shadow:0 24px 50px -12px rgba(4,30,99,.45);overflow-y:auto;font-family:"IBM Plex Sans","Plus Jakarta Sans",system-ui,sans-serif}',
      '[data-theme="dark"] .hsi-st-modal{background:#0C1B38;color:#E8F1FC;border-color:rgba(56,189,248,.28)}',
      '.hsi-st-mhead{padding:14px 18px;border-bottom:1px solid rgba(148,163,184,.22);display:flex;align-items:center;justify-content:space-between;gap:10px}',
      '.hsi-st-mbody{padding:16px 18px;display:flex;flex-direction:column;gap:14px;font-size:13px}',
      '.hsi-st-bar{height:9px;border-radius:999px;background:#E2E8F0;overflow:hidden}',
      '[data-theme="dark"] .hsi-st-bar{background:#18315E}',
      '.hsi-st-bar-fill{height:100%;border-radius:999px;background:#0066CC;transition:width .35s ease}',
      '.hsi-st-bar-fill.is-warning{background:#F59E0B}',
      '.hsi-st-bar-fill.is-full{background:#DC2626}',
      '.hsi-st-box{padding:11px 13px;border-radius:12px;border:1px solid rgba(148,163,184,.25);background:#F8FAFC}',
      '[data-theme="dark"] .hsi-st-box{background:#11264D;border-color:rgba(56,189,248,.2)}',
      '@media(max-width:640px){.hsi-st-pill{padding:5px 9px;font-size:11.5px}.hsi-st-pill .hsi-st-txt-extra{display:none}.hsi-st-mhead{padding:12px 14px}.hsi-st-mbody{padding:14px}}'
    ].join('');
    document.head.appendChild(st);
  }

  function getOrCreateMount() {
    var explicit = document.querySelector('[data-hsi-storage-mount]');
    if (explicit) return explicit;
    var themeMount = document.querySelector('[data-hsi-theme-mount]');
    if (themeMount && themeMount.parentElement) {
      var wrap = document.createElement('div');
      wrap.setAttribute('data-hsi-storage-mount', '1');
      themeMount.parentElement.insertBefore(wrap, themeMount);
      return wrap;
    }
    var nav = document.querySelector('nav, header');
    if (nav) {
      var wrap2 = document.createElement('div');
      wrap2.setAttribute('data-hsi-storage-mount', '1');
      nav.appendChild(wrap2);
      return wrap2;
    }
    return null;
  }

  function ensureModal() {
    var el = document.getElementById('hsiStorageModal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'hsiStorageModal';
    el.className = 'hsi-st-modal-backdrop';
    el.innerHTML = [
      '<div class="hsi-st-modal" role="dialog" aria-modal="true" aria-labelledby="hsiStModalTitle">',
      '  <div class="hsi-st-mhead">',
      '    <strong id="hsiStModalTitle" style="font-size:15px">Kapasitas Penyimpanan &amp; Memori Server</strong>',
      '    <button type="button" id="hsiStClose" style="border:0;background:transparent;font-size:18px;line-height:1;cursor:pointer;color:inherit" aria-label="Tutup">&times;</button>',
      '  </div>',
      '  <div class="hsi-st-mbody" id="hsiStModalBody">Memuat...</div>',
      '  <div style="padding:10px 18px 14px;display:flex;justify-content:space-between;align-items:center;border-top:1px solid rgba(148,163,184,.18)">',
      '    <small id="hsiStCheckedAt" style="opacity:.7;font-size:11.5px">-</small>',
      '    <button type="button" id="hsiStRefreshBtn" style="border:1px solid rgba(0,102,204,.35);background:#E6F1FC;color:#0066CC;border-radius:8px;padding:5px 12px;font-size:12px;font-weight:600;cursor:pointer">Perbarui</button>',
      '  </div>',
      '</div>'
    ].join('');
    document.body.appendChild(el);
    el.addEventListener('click', function (e) {
      if (e.target === el) closeModal();
    });
    document.getElementById('hsiStClose').addEventListener('click', closeModal);
    document.getElementById('hsiStRefreshBtn').addEventListener('click', function () {
      refresh(true);
    });
    return el;
  }

  function openModal() {
    ensureModal().classList.add('open');
    renderModalBody();
  }

  function closeModal() {
    var el = document.getElementById('hsiStorageModal');
    if (el) el.classList.remove('open');
  }

  function barClass(level) {
    return level === 'full' ? 'is-full' : level === 'warning' ? 'is-warning' : '';
  }

  function statusBadgeText(level) {
    if (level === 'full') return 'PENUH';
    if (level === 'warning') return 'Hampir Penuh';
    return 'Normal';
  }

  function renderModalBody() {
    var body = document.getElementById('hsiStModalBody');
    var checkedEl = document.getElementById('hsiStCheckedAt');
    if (!body) return;
    if (!latestData) {
      body.innerHTML = '<div style="opacity:.75">Memuat status server...</div>';
      return;
    }
    var st = latestData.storage || {};
    var mem = latestData.memory || {};
    var warnHtml = '';
    if (latestData.isFull) {
      warnHtml = '<div style="padding:10px 12px;border-radius:10px;background:#FEE2E2;color:#991B1B;border:1px solid #FCA5A5;font-weight:600;font-size:12.5px">' +
        'Peringatan: Kapasitas penyimpanan atau memori server penuh! Segera kosongkan ruang atau bersihkan file upload yang tidak diperlukan.' +
        '</div>';
    } else if (latestData.isWarning) {
      warnHtml = '<div style="padding:10px 12px;border-radius:10px;background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;font-weight:600;font-size:12.5px">' +
        'Perhatian: Kapasitas penyimpanan atau memori server hampir penuh (' + esc(st.effectivePercent) + '% storage / ' + esc(mem.usedPercent) + '% RAM).' +
        '</div>';
    }

    var quotaHtml = st.hasQuota
      ? '<div style="margin-top:8px;font-size:12px">Kuota Aplikasi: <strong>' + esc(st.appStorageText) + ' / ' + esc(st.quotaTotalText) + '</strong> (' + esc(st.quotaUsedPercent) + '%)</div>' +
        '<div class="hsi-st-bar" style="margin-top:4px"><div class="hsi-st-bar-fill ' + barClass(st.level) + '" style="width:' + Math.min(100, st.quotaUsedPercent || 0) + '%"></div></div>'
      : '';

    var diskLineHtml = (st.isServerless || !st.diskTotalBytes)
      ? '<div style="margin-top:6px;font-size:12px;opacity:.85">Mode: <strong>Serverless (Vercel)</strong> · Penyimpanan file di <strong>' + esc(latestData.databaseMode === 'supabase' ? 'Supabase Storage' : 'Lokal') + '</strong></div>'
      : '<div style="display:flex;justify-content:space-between;margin-top:6px;font-size:12px;opacity:.85">' +
        '  <span>Terpakai: <strong>' + esc(st.diskUsedText) + '</strong> / ' + esc(st.diskTotalText) + '</span>' +
        '  <span>Sisa: <strong>' + esc(st.diskFreeText) + '</strong></span>' +
        '</div>';

    body.innerHTML = warnHtml +
      '<div class="hsi-st-box">' +
      '  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
      '    <strong>Penyimpanan Disk Server</strong>' +
      '    <span style="font-weight:700;font-size:12px">' + esc(st.diskUsedPercent) + '% · ' + esc(statusBadgeText(st.level)) + '</span>' +
      '  </div>' +
      '  <div class="hsi-st-bar"><div class="hsi-st-bar-fill ' + barClass(st.level) + '" style="width:' + Math.min(100, st.diskUsedPercent || 0) + '%"></div></div>' +
      diskLineHtml +
      '  <div style="margin-top:8px;padding-top:8px;border-top:1px dashed rgba(148,163,184,.35);font-size:12px;opacity:.9">' +
      '    Folder Upload: <strong>' + esc(st.uploadsText) + '</strong> · Database JSON: <strong>' + esc(st.dataText) + '</strong>' +
      '  </div>' +
      quotaHtml +
      '</div>' +
      '<div class="hsi-st-box">' +
      '  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
      '    <strong>Memori (RAM) Server</strong>' +
      '    <span style="font-weight:700;font-size:12px">' + esc(mem.usedPercent) + '% · ' + esc(statusBadgeText(mem.level)) + '</span>' +
      '  </div>' +
      '  <div class="hsi-st-bar"><div class="hsi-st-bar-fill ' + barClass(mem.level) + '" style="width:' + Math.min(100, mem.usedPercent || 0) + '%"></div></div>' +
      '  <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:12px;opacity:.85">' +
      '    <span>Terpakai: <strong>' + esc(mem.usedText) + '</strong> / ' + esc(mem.totalText) + '</span>' +
      '    <span>Tersedia: <strong>' + esc(mem.freeText) + '</strong></span>' +
      '  </div>' +
      '  <div style="margin-top:6px;font-size:11.5px;opacity:.78">Memori proses aplikasi (Node RSS): <strong>' + esc(mem.processRssText) + '</strong></div>' +
      '</div>';

    if (checkedEl && latestData.checkedAt) {
      checkedEl.textContent = 'Diperbarui: ' + new Date(latestData.checkedAt).toLocaleTimeString('id-ID');
    }
  }

  function renderBanner(data) {
    var existing = document.getElementById('hsiStorageBanner');
    if (bannerDismissed || (!data.isFull && !data.isWarning)) {
      if (existing) existing.remove();
      return;
    }
    if (!existing) {
      existing = document.createElement('div');
      existing.id = 'hsiStorageBanner';
      document.body.insertBefore(existing, document.body.firstChild);
    }
    var st = data.storage || {};
    var mem = data.memory || {};
    existing.className = 'hsi-st-banner' + (data.isFull ? '' : ' is-warning');
    var msg = data.isFull
      ? 'PERINGATAN PENUH: Penyimpanan/Memori server penuh (Storage ' + st.effectivePercent + '% · RAM ' + mem.usedPercent + '% · Sisa disk ' + st.diskFreeText + ').'
      : 'Perhatian: Kapasitas penyimpanan/memori server hampir penuh (Storage ' + st.effectivePercent + '% · RAM ' + mem.usedPercent + '% · Sisa disk ' + st.diskFreeText + ').';
    existing.innerHTML = '<span>' + esc(msg) + '</span>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
      '  <button type="button" class="hsi-st-bclose" id="hsiStBannerDetail">Detail</button>' +
      '  <button type="button" class="hsi-st-bclose" id="hsiStBannerClose">Tutup</button>' +
      '</div>';
    document.getElementById('hsiStBannerDetail').onclick = openModal;
    document.getElementById('hsiStBannerClose').onclick = function () {
      bannerDismissed = true;
      existing.remove();
    };
  }

  function renderPill(data) {
    var mount = getOrCreateMount();
    if (!mount) return;
    var btn = mount.querySelector('.hsi-st-pill');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hsi-st-pill';
      btn.title = tr('sys.storageTitle', 'Cek kapasitas penyimpanan & memori server');
      btn.addEventListener('click', openModal);
      mount.innerHTML = '';
      mount.appendChild(btn);
    }
    var st = data.storage || {};
    var mem = data.memory || {};
    btn.classList.remove('is-warning', 'is-full');
    if (data.isFull) btn.classList.add('is-full');
    else if (data.isWarning) btn.classList.add('is-warning');

    var label = data.isFull
      ? 'Storage/Memori Penuh!'
      : data.isWarning
        ? 'Hampir Penuh (' + st.effectivePercent + '%)'
        : 'Storage ' + st.effectivePercent + '%';
    var nextHtml = '<span class="hsi-st-dot"></span><span>' + esc(label) + '</span>' +
      '<span class="hsi-st-txt-extra" style="opacity:.75">· RAM ' + esc(mem.usedPercent) + '%</span>';
    if (btn.dataset.lastHtml !== nextHtml) {
      btn.dataset.lastHtml = nextHtml;
      btn.innerHTML = nextHtml;
    }
  }

  function refresh() {
    return fetch('/api/system/storage-status', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.success || !j.data) return null;
        latestData = j.data;
        renderPill(latestData);
        renderBanner(latestData);
        renderModalBody();
        return latestData;
      })
      .catch(function () { return null; });
  }

  window.HSI_STORAGE = {
    refresh: refresh,
    open: openModal,
    getLatest: function () { return latestData; }
  };

  function renderPlaceholderPill() {
    var mount = getOrCreateMount();
    if (!mount || mount.querySelector('.hsi-st-pill')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hsi-st-pill';
    btn.title = tr('sys.storageTitle', 'Cek kapasitas penyimpanan & memori server');
    btn.addEventListener('click', openModal);
    var nextHtml = '<span class="hsi-st-dot"></span><span>Storage –</span>';
    btn.dataset.lastHtml = nextHtml;
    btn.innerHTML = nextHtml;
    mount.innerHTML = '';
    mount.appendChild(btn);
  }

  function init() {
    ensureStyles();
    renderPlaceholderPill();
    refresh();
    setInterval(function () {
      if (!document.hidden) refresh();
    }, POLL_MS);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
