(function () {
  if (window.__HSI_FOOTER_INIT__) return;
  window.__HSI_FOOTER_INIT__ = true;

  var ICO_LINKEDIN =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z"/>' +
    '</svg>';

  var ICO_INSTAGRAM =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="2" y="2" width="20" height="20" rx="5" ry="5"/>' +
    '<path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/>' +
    '<line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/>' +
    '</svg>';

  var ICO_CLOSE =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>' +
    '</svg>';

  function tr(key, fallback) {
    return (window.HSI_I18N && window.HSI_I18N.t(key, fallback)) || fallback;
  }

  function safeUrl(url) {
    var s = String(url || '').trim();
    if (!s) return '';
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function safePhotoUrl(url) {
    var s = String(url || '').trim();
    if (!s) return '';
    if (/^\/(?!\/)/.test(s)) return s;
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function getInitials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function ensureStyle() {
    if (document.getElementById('hsi-footer-css')) return;
    var st = document.createElement('style');
    st.id = 'hsi-footer-css';
    st.textContent = [
      'body.hsi-has-footer{display:flex;flex-direction:column;min-height:100vh}',
      'body.hsi-has-footer>nav,body.hsi-has-footer>header{flex-shrink:0}',
      'body.hsi-has-footer>main{flex:1 0 auto;width:100%}',
      '[data-hsi-footer]{flex-shrink:0;width:100%;margin-top:auto;padding:18px 16px 84px;text-align:center;',
      'border-top:1px solid var(--line,rgba(0,102,204,.13));',
      'font-family:"IBM Plex Sans","Plus Jakarta Sans",system-ui,-apple-system,sans-serif;',
      'font-size:12.5px;line-height:1.5;color:#5B708F;background:transparent}',
      '.hsi-footer-inner{max-width:1280px;margin:0 auto}',
      '.hsi-footer-line{margin:0}',
      '.hsi-footer-sep{margin:0 6px;opacity:.55}',
      '.hsi-footer-btn{appearance:none;background:none;border:0;padding:1px 4px;margin:0;border-radius:6px;',
      'font:inherit;font-weight:600;color:var(--brand,#0066CC);cursor:pointer;text-decoration:underline;',
      'text-underline-offset:3px;text-decoration-color:rgba(0,102,204,.4);transition:color .18s,background-color .18s,text-decoration-color .18s}',
      '.hsi-footer-btn:hover,.hsi-footer-btn:focus-visible{color:var(--brand-dark,#044494);background:rgba(0,102,204,.08);text-decoration-color:currentColor;outline:none}',
      '.hsi-footer-btn:focus-visible{box-shadow:0 0 0 2px rgba(0,102,204,.35)}',
      '[data-theme="dark"] [data-hsi-footer]{border-top-color:var(--line,rgba(56,189,248,.18));color:#9AB3D6}',
      '[data-theme="dark"] .hsi-footer-btn{color:#7DD3FC;text-decoration-color:rgba(125,211,252,.45)}',
      '[data-theme="dark"] .hsi-footer-btn:hover,[data-theme="dark"] .hsi-footer-btn:focus-visible{color:#BAE6FD;background:rgba(56,189,248,.14)}',

      '[data-hsi-team-backdrop],[data-hsi-team-backdrop] *,[data-hsi-team-backdrop] *::before,[data-hsi-team-backdrop] *::after{box-sizing:border-box}',
      '[data-hsi-team-backdrop]{position:fixed;inset:0;z-index:2147483500;display:none;align-items:center;justify-content:center;padding:16px;',
      'background:rgba(4,18,48,.58);backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);',
      'font-family:"IBM Plex Sans","Plus Jakarta Sans",system-ui,-apple-system,sans-serif}',
      '[data-hsi-team-backdrop].is-open{display:flex;animation:hsiFadeIn .18s ease-out}',
      '@keyframes hsiFadeIn{from{opacity:0}to{opacity:1}}',
      '@keyframes hsiPopIn{from{opacity:0;transform:translateY(12px) scale(.96)}to{opacity:1;transform:none}}',
      '.hsi-team-dialog{position:relative;width:100%;max-width:760px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);',
      'display:flex;flex-direction:column;background:var(--surface,#FFFFFF);color:var(--bs-body-color,#0F1E36);',
      'border:1px solid var(--line,rgba(0,102,204,.18));border-radius:24px;',
      'box-shadow:var(--shadow-lg,0 28px 60px -14px rgba(4,30,99,.38));overflow:hidden;animation:hsiPopIn .24s cubic-bezier(.22,1,.36,1)}',
      '.hsi-team-dialog::before{content:"";display:block;height:4px;width:100%;flex:none;',
      'background:linear-gradient(90deg,#041E63 0%,#0066CC 50%,#009DF0 100%)}',
      '.hsi-team-head{position:relative;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:20px 24px 16px;',
      'background:radial-gradient(480px 140px at 10% 0%,rgba(0,157,240,.11),transparent 70%),linear-gradient(180deg,#F5F9FF 0%,#FFFFFF 100%);',
      'border-bottom:1px solid var(--line,rgba(0,102,204,.13))}',
      '.hsi-team-title{margin:0;font-size:1.25rem;font-weight:800;line-height:1.25;letter-spacing:-.015em;',
      'background:linear-gradient(135deg,#041E63 0%,#0058BD 52%,#009DF0 100%);-webkit-background-clip:text;background-clip:text;color:transparent}',
      '.hsi-team-sub{margin:5px 0 0;font-size:.76rem;font-weight:700;letter-spacing:.08em;color:#4B6488}',
      '.hsi-team-close{flex:none;width:36px;height:36px;border-radius:11px;border:1px solid var(--line,rgba(0,102,204,.18));',
      'background:#fff;color:#4B6488;display:grid;place-items:center;cursor:pointer;',
      'transition:background-color .18s,color .18s,transform .18s,border-color .18s,box-shadow .18s}',
      '.hsi-team-close:hover{background:#EBF4FF;color:#041E63;border-color:rgba(0,102,204,.38);transform:scale(1.05);box-shadow:0 4px 12px -4px rgba(0,102,204,.25)}',
      '.hsi-team-close:focus-visible{outline:2px solid #0066CC;outline-offset:2px}',
      '.hsi-team-body{padding:20px 24px 24px;overflow-y:auto;-webkit-overflow-scrolling:touch}',
      '.hsi-team-grid{display:grid;grid-template-columns:1fr;gap:12px}',
      '.hsi-member-card{position:relative;display:flex;flex-direction:row;align-items:center;gap:14px;padding:13px 15px;border-radius:18px;',
      'background:linear-gradient(180deg,#FFFFFF 0%,#F6FAFF 100%);border:1px solid rgba(0,102,204,.15);',
      'box-shadow:0 4px 14px -8px rgba(4,30,99,.12);',
      'transition:transform .22s cubic-bezier(.22,1,.36,1),box-shadow .22s ease,border-color .22s ease,background .22s ease}',
      '.hsi-member-card:hover{transform:translateY(-3px);box-shadow:0 16px 30px -12px rgba(4,30,99,.24);border-color:rgba(0,157,240,.42)}',
      '.hsi-member-avatar{width:64px;height:64px;padding:3px;border-radius:50%;flex:none;',
      'background:linear-gradient(135deg,#009DF0 0%,#0066CC 55%,#041E63 100%);',
      'box-shadow:0 8px 18px -6px rgba(0,102,204,.34);transition:transform .24s cubic-bezier(.22,1,.36,1)}',
      '.hsi-member-card:hover .hsi-member-avatar{transform:scale(1.05)}',
      '.hsi-member-avatar-inner{width:100%;height:100%;border-radius:50%;overflow:hidden;background:#FFFFFF;color:#0066CC;',
      'display:grid;place-items:center;font-weight:800;font-size:.95rem;letter-spacing:.02em}',
      '.hsi-member-photo{width:100%;height:100%;object-fit:cover;object-position:center 14%;display:block}',
      '.hsi-member-info{min-width:0;flex:1;display:flex;flex-direction:column;justify-content:center}',
      '.hsi-member-name{margin:0;font-size:.94rem;font-weight:700;color:#0F1E36;line-height:1.34;word-break:break-word}',
      '.hsi-member-socials{display:flex;align-items:center;gap:8px;margin-top:8px}',
      '.hsi-soc-link{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:10px;',
      'background:#FFFFFF;border:1px solid rgba(0,102,204,.18);color:#4B6488;text-decoration:none;',
      'transition:transform .2s cubic-bezier(.22,1,.36,1),background-color .18s,color .18s,border-color .18s,box-shadow .2s}',
      '.hsi-soc-link.is-li{color:#0A66C2;background:#F4F9FF;border-color:rgba(10,102,194,.22)}',
      '.hsi-soc-link.is-ig{color:#D62976;background:#FFF5F8;border-color:rgba(225,48,108,.22)}',
      '.hsi-soc-link:hover,.hsi-soc-link:focus-visible{transform:translateY(-2px) scale(1.07);outline:none}',
      '.hsi-soc-link.is-li:hover,.hsi-soc-link.is-li:focus-visible{color:#fff;background:#0A66C2;border-color:#0A66C2;box-shadow:0 6px 14px -4px rgba(10,102,194,.45)}',
      '.hsi-soc-link.is-ig:hover,.hsi-soc-link.is-ig:focus-visible{color:#fff;background:linear-gradient(135deg,#F58529 0%,#DD2A7B 55%,#8134AF 100%);border-color:transparent;box-shadow:0 6px 14px -4px rgba(221,42,123,.42)}',

      '@media(min-width:640px){',
      '.hsi-team-grid.is-multi{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}',
      '.hsi-team-grid.is-trio{grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}',
      '.hsi-team-grid.is-multi .hsi-member-card,.hsi-team-grid.is-trio .hsi-member-card{flex-direction:column;align-items:center;text-align:center;padding:22px 14px 18px;gap:12px}',
      '.hsi-team-grid.is-multi .hsi-member-avatar,.hsi-team-grid.is-trio .hsi-member-avatar{width:88px;height:88px}',
      '.hsi-team-grid.is-multi .hsi-member-avatar-inner,.hsi-team-grid.is-trio .hsi-member-avatar-inner{font-size:1.15rem}',
      '.hsi-team-grid.is-multi .hsi-member-info,.hsi-team-grid.is-trio .hsi-member-info{width:100%;align-items:center;justify-content:flex-start}',
      '.hsi-team-grid.is-multi .hsi-member-name,.hsi-team-grid.is-trio .hsi-member-name{display:flex;align-items:center;justify-content:center;font-size:.93rem}',
      '.hsi-team-grid.is-multi .hsi-member-socials,.hsi-team-grid.is-trio .hsi-member-socials{justify-content:center;margin-top:auto;padding-top:10px}',
      '}',

      '[data-theme="dark"] .hsi-team-dialog{background:#0C1B38;color:#E8F1FC;border-color:rgba(56,189,248,.24);box-shadow:0 28px 60px -12px rgba(2,8,24,.82)}',
      '[data-theme="dark"] .hsi-team-dialog::before{background:linear-gradient(90deg,#0066CC 0%,#38BDF8 50%,#009DF0 100%)}',
      '[data-theme="dark"] .hsi-team-head{background:radial-gradient(480px 140px at 10% 0%,rgba(56,189,248,.14),transparent 70%),#0F2245;border-bottom-color:rgba(56,189,248,.18)}',
      '[data-theme="dark"] .hsi-team-title{background:linear-gradient(135deg,#93C5FD 0%,#38BDF8 55%,#009DF0 100%);-webkit-background-clip:text;background-clip:text;color:transparent}',
      '[data-theme="dark"] .hsi-team-sub{color:#9AB3D6}',
      '[data-theme="dark"] .hsi-team-close{background:#11264D;border-color:rgba(56,189,248,.24);color:#9AB3D6}',
      '[data-theme="dark"] .hsi-team-close:hover{background:#18366B;color:#fff;border-color:rgba(56,189,248,.48)}',
      '[data-theme="dark"] .hsi-member-card{background:linear-gradient(180deg,#132A54 0%,#0E2042 100%);border-color:rgba(56,189,248,.2);box-shadow:0 8px 20px -10px rgba(2,8,24,.55)}',
      '[data-theme="dark"] .hsi-member-card:hover{border-color:rgba(56,189,248,.48);box-shadow:0 16px 30px -10px rgba(2,8,24,.75)}',
      '[data-theme="dark"] .hsi-member-avatar{background:linear-gradient(135deg,#38BDF8 0%,#009DF0 55%,#0066CC 100%);box-shadow:0 8px 20px -6px rgba(56,189,248,.32)}',
      '[data-theme="dark"] .hsi-member-avatar-inner{background:#FFFFFF;color:#0066CC}',
      '[data-theme="dark"] .hsi-member-name{color:#E8F1FC}',
      '[data-theme="dark"] .hsi-soc-link{background:#0C1B38;border-color:rgba(56,189,248,.24);color:#9AB3D6}',
      '[data-theme="dark"] .hsi-soc-link.is-li{color:#7DD3FC;background:rgba(10,102,194,.18);border-color:rgba(56,189,248,.3)}',
      '[data-theme="dark"] .hsi-soc-link.is-ig{color:#F9A8D4;background:rgba(225,48,108,.16);border-color:rgba(244,114,182,.3)}',
      '[data-theme="dark"] .hsi-soc-link.is-li:hover,[data-theme="dark"] .hsi-soc-link.is-li:focus-visible{color:#fff;background:#0A66C2;border-color:#38BDF8}',
      '[data-theme="dark"] .hsi-soc-link.is-ig:hover,[data-theme="dark"] .hsi-soc-link.is-ig:focus-visible{color:#fff;background:linear-gradient(135deg,#F58529 0%,#DD2A7B 55%,#8134AF 100%);border-color:transparent}',

      '@media(max-width:639px){',
      '[data-hsi-team-backdrop]{padding:12px}',
      '.hsi-team-dialog{max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);border-radius:20px}',
      '.hsi-team-head{padding:16px 16px 14px}',
      '.hsi-team-title{font-size:1.08rem}',
      '.hsi-team-sub{font-size:.72rem}',
      '.hsi-team-body{padding:14px 16px 18px}',
      '.hsi-member-avatar{width:60px;height:60px}',
      '.hsi-member-name{font-size:.92rem}',
      '}',
      '@media(max-width:560px){[data-hsi-footer]{padding:16px 12px 88px;font-size:11.5px}}',
      '@media print{[data-hsi-footer],[data-hsi-team-backdrop]{display:none!important}}',
      '@media(prefers-reduced-motion:reduce){[data-hsi-team-backdrop],.hsi-team-dialog,.hsi-member-card,.hsi-member-avatar,.hsi-soc-link,.hsi-team-close{animation:none!important;transition:none!important}}'
    ].join('');
    document.head.appendChild(st);
  }

  var footerEl = null;
  var backdropEl = null;
  var lastFocusedEl = null;
  var prevBodyOverflow = '';

  function getMembers() {
    if (!Array.isArray(window.teamMembers)) return [];
    return window.teamMembers
      .filter(function (m) {
        return m && String(m.name || '').trim();
      })
      .slice()
      .sort(function (a, b) {
        return String(a.name).trim().localeCompare(String(b.name).trim(), 'id', { sensitivity: 'base' });
      });
  }

  function renderFooterText() {
    if (!footerEl) return;
    var year = new Date().getFullYear();
    var devText = tr('footer.developedBy', 'Dikembangkan oleh AI & Digital Transformation Intern');
    var btnText = tr('footer.teamBtn', 'Tim Pengembang');
    var ariaText = tr('footer.teamAria', 'Buka daftar Tim Pengembang');

    footerEl.innerHTML =
      '<div class="hsi-footer-inner">' +
        '<p class="hsi-footer-line">' +
          '&copy; ' + esc(year) + ' PT SHELTER INDONESIA' +
          '<span class="hsi-footer-sep" aria-hidden="true">&middot;</span>' +
          '<span>' + esc(devText) + '</span>' +
          '<span class="hsi-footer-sep" aria-hidden="true">&middot;</span>' +
          '<button type="button" class="hsi-footer-btn" id="hsiOpenTeamBtn" aria-label="' + esc(ariaText) + '">' +
            esc(btnText) +
          '</button>' +
        '</p>' +
      '</div>';

    var btn = footerEl.querySelector('#hsiOpenTeamBtn');
    if (btn) btn.addEventListener('click', openModal);
  }

  function renderModalContent() {
    if (!backdropEl) return;
    var titleEl = backdropEl.querySelector('#hsiTeamModalTitle');
    var subEl = backdropEl.querySelector('#hsiTeamModalSub');
    var closeBtn = backdropEl.querySelector('#hsiTeamCloseBtn');
    var gridEl = backdropEl.querySelector('#hsiTeamGrid');

    if (titleEl) titleEl.textContent = tr('footer.modalTitle', 'AI & Digital Transformation Intern');
    if (subEl) subEl.textContent = tr('footer.modalSub', 'PT SHELTER INDONESIA');
    if (closeBtn) closeBtn.setAttribute('aria-label', tr('footer.closeModal', 'Tutup dialog tim pengembang'));

    var members = getMembers();
    if (gridEl) {
      gridEl.classList.toggle('is-multi', members.length === 2);
      gridEl.classList.toggle('is-trio', members.length >= 3);
      gridEl.innerHTML = members.map(function (m) {
        var name = String(m.name || '').trim();
        var photo = safePhotoUrl(m.photo);
        var li = safeUrl(m.linkedin);
        var ig = safeUrl(m.instagram);
        var socialsHtml = '';
        if (li || ig) {
          socialsHtml = '<div class="hsi-member-socials">' +
            (li
              ? '<a class="hsi-soc-link is-li" href="' + esc(li) + '" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn ' + esc(name) + '" title="LinkedIn">' + ICO_LINKEDIN + '</a>'
              : '') +
            (ig
              ? '<a class="hsi-soc-link is-ig" href="' + esc(ig) + '" target="_blank" rel="noopener noreferrer" aria-label="Instagram ' + esc(name) + '" title="Instagram">' + ICO_INSTAGRAM + '</a>'
              : '') +
          '</div>';
        }
        var avatarContent = photo
          ? '<img class="hsi-member-photo" src="' + esc(photo) + '" alt="Foto ' + esc(name) + '" data-initials="' + esc(getInitials(name)) + '" loading="lazy">'
          : '<span aria-hidden="true">' + esc(getInitials(name)) + '</span>';
        return (
          '<article class="hsi-member-card">' +
            '<div class="hsi-member-avatar">' +
              '<div class="hsi-member-avatar-inner">' + avatarContent + '</div>' +
            '</div>' +
            '<div class="hsi-member-info">' +
              '<h3 class="hsi-member-name">' + esc(name) + '</h3>' +
              socialsHtml +
            '</div>' +
          '</article>'
        );
      }).join('');

      var imgs = gridEl.querySelectorAll('.hsi-member-photo');
      Array.prototype.forEach.call(imgs, function (img) {
        img.addEventListener('error', function () {
          var parent = img.parentNode;
          if (!parent) return;
          var span = document.createElement('span');
          span.setAttribute('aria-hidden', 'true');
          span.textContent = img.getAttribute('data-initials') || '?';
          parent.replaceChild(span, img);
        });
      });
    }
  }

  function getFocusableElements() {
    if (!backdropEl) return [];
    var nodes = backdropEl.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    return Array.prototype.filter.call(nodes, function (el) {
      return el.offsetParent !== null || el === document.activeElement;
    });
  }

  function handleKeyDown(e) {
    if (!backdropEl || !backdropEl.classList.contains('is-open')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeModal();
      return;
    }
    if (e.key === 'Tab') {
      var focusables = getFocusableElements();
      if (!focusables.length) {
        e.preventDefault();
        return;
      }
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !backdropEl.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last || !backdropEl.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    }
  }

  function openModal() {
    if (!backdropEl) return;
    lastFocusedEl = document.activeElement;
    renderModalContent();
    prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    backdropEl.classList.add('is-open');
    backdropEl.setAttribute('aria-hidden', 'false');
    document.addEventListener('keydown', handleKeyDown, true);

    var closeBtn = backdropEl.querySelector('#hsiTeamCloseBtn');
    if (closeBtn) closeBtn.focus();
  }

  function closeModal() {
    if (!backdropEl || !backdropEl.classList.contains('is-open')) return;
    backdropEl.classList.remove('is-open');
    backdropEl.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = prevBodyOverflow;
    document.removeEventListener('keydown', handleKeyDown, true);
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
    }
    lastFocusedEl = null;
  }

  function mount() {
    if (document.querySelector('[data-hsi-footer]')) return;
    ensureStyle();
    document.body.classList.add('hsi-has-footer');

    footerEl = document.createElement('footer');
    footerEl.setAttribute('data-hsi-footer', '1');
    renderFooterText();

    var mainEl = document.querySelector('body > main');
    if (mainEl && mainEl.parentNode === document.body) {
      mainEl.insertAdjacentElement('afterend', footerEl);
    } else {
      document.body.appendChild(footerEl);
    }

    backdropEl = document.createElement('div');
    backdropEl.setAttribute('data-hsi-team-backdrop', '1');
    backdropEl.setAttribute('aria-hidden', 'true');
    backdropEl.innerHTML =
      '<div class="hsi-team-dialog" role="dialog" aria-modal="true" aria-labelledby="hsiTeamModalTitle" aria-describedby="hsiTeamModalSub">' +
        '<div class="hsi-team-head">' +
          '<div>' +
            '<h2 class="hsi-team-title" id="hsiTeamModalTitle"></h2>' +
            '<p class="hsi-team-sub" id="hsiTeamModalSub"></p>' +
          '</div>' +
          '<button type="button" class="hsi-team-close" id="hsiTeamCloseBtn">' + ICO_CLOSE + '</button>' +
        '</div>' +
        '<div class="hsi-team-body">' +
          '<div class="hsi-team-grid" id="hsiTeamGrid"></div>' +
        '</div>' +
      '</div>';

    backdropEl.addEventListener('click', function (e) {
      if (e.target === backdropEl) closeModal();
    });
    var closeBtn = backdropEl.querySelector('#hsiTeamCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    document.body.appendChild(backdropEl);
    renderModalContent();
  }

  function handleLangChange() {
    renderFooterText();
    renderModalContent();
  }

  window.addEventListener('hsi:langchange', handleLangChange);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
