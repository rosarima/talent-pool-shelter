(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const modal = (id) => bootstrap.Modal.getOrCreateInstance(document.getElementById(id));
  const $ = (id) => document.getElementById(id);

  let vehicles = [];
  let logs = [];
  let vehiclePhotoUrls = {};
  const mediaUrl = (src) => (src && vehiclePhotoUrls[src]) || src || '';
  let subTab = 'kondisi'; // 'kondisi' | 'jadwal' | 'pemakaian' | 'histori'
  let vehEditId = null;
  let vehKeepPhotos = [];
  let bookingEditId = null;
  let startLogId = null;
  let finishLogId = null;

  function toast(msg, type = 'success') {
    if (typeof window.toast === 'function') return window.toast(msg, type);
    const wrap = $('toasts');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = `toast align-items-center text-bg-${type} border-0`;
    el.innerHTML = '<div class="d-flex"><div class="toast-body"></div><button class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Tutup"></button></div>';
    el.querySelector('.toast-body').textContent = msg;
    wrap.appendChild(el);
    el.addEventListener('hidden.bs.toast', () => el.remove());
    new bootstrap.Toast(el, { delay: 3500 }).show();
  }

  function redirectToReauth() {
    if (window.__hsiRedirectingAuth) return;
    window.__hsiRedirectingAuth = true;
    location.replace('/login?reauth=1');
  }

  async function api(url, opt) {
    const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...(opt || {}) });
    if (r.status === 401) { redirectToReauth(); throw new Error('401'); }
    return r.json();
  }

  function kondBadge(k) {
    if (k === 'Service') return '<span class="badge-kondisi badge-service">🔧 Service</span>';
    if (k === 'Tidak Baik') return '<span class="badge-kondisi badge-tidak">❌ Tidak Baik</span>';
    return '<span class="badge-kondisi badge-baik">✅ Baik</span>';
  }

  function logStatusBadge(st) {
    if (st === 'Sedang Dipakai') return '<span class="badge text-bg-primary">Sedang Dipakai</span>';
    if (st === 'Selesai') return '<span class="badge text-bg-success">Selesai</span>';
    if (st === 'Dibatalkan') return '<span class="badge text-bg-secondary">Dibatalkan</span>';
    return '<span class="badge text-bg-warning text-dark">Terjadwal</span>';
  }

  function ensureModals() {
    if ($('mVehUnit')) return;
    const wrap = document.createElement('div');
    wrap.id = 'gaVehicleModals';
    wrap.innerHTML = `
      <!-- Tambah / Edit Unit Mobil -->
      <div class="modal fade" id="mVehUnit" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
          <form class="modal-content" id="fVehUnit" novalidate>
            <div class="modal-header">
              <h2 class="modal-title h5" id="mVehUnitTitle"><i class="bi bi-car-front me-2 text-primary"></i>Tambah Unit Mobil</h2>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Tutup"></button>
            </div>
            <div class="modal-body">
              <div class="row g-3">
                <div class="col-sm-7">
                  <label class="form-label fw-semibold small">Nama / Merk Mobil *</label>
                  <input id="vName" class="form-control" maxlength="100" placeholder="mis. Toyota Avanza Hitam" required>
                </div>
                <div class="col-sm-5">
                  <label class="form-label fw-semibold small">Plat Nomor *</label>
                  <input id="vPlate" class="form-control text-uppercase" maxlength="25" placeholder="mis. D 1234 ABC" required>
                </div>
                <div class="col-sm-6">
                  <label class="form-label fw-semibold small">Jenis / Tipe</label>
                  <input id="vType" class="form-control" maxlength="60" placeholder="mis. MPV / Operasional">
                </div>
                <div class="col-sm-6">
                  <label class="form-label fw-semibold small">Kondisi Mobil *</label>
                  <select id="vKondisi" class="form-select">
                    <option value="Baik">✅ Baik</option>
                    <option value="Service">🔧 Service</option>
                    <option value="Tidak Baik">❌ Tidak Baik</option>
                  </select>
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Catatan Kondisi / Lokasi</label>
                  <input id="vNotes" class="form-control" maxlength="200" placeholder="mis. Parkir Basement / KM 42.100">
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Foto Unit Mobil (maks. 6)</label>
                  <input id="vPhotos" type="file" class="form-control form-control-sm" accept="image/jpeg,image/png,image/webp" multiple>
                  <div id="vKeepWrap" class="previews d-none"></div>
                </div>
              </div>
              <div id="vErr" class="alert alert-danger py-2 mt-3 mb-0 d-none small"></div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Batal</button>
              <button type="submit" class="btn btn-primary btn-sm fw-semibold" id="vSaveBtn">Simpan Unit</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Buat / Edit Jadwal Pemakaian Mobil -->
      <div class="modal fade" id="mVehBook" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
          <form class="modal-content" id="fVehBook" novalidate>
            <div class="modal-header">
              <h2 class="modal-title h5" id="mVehBookTitle"><i class="bi bi-calendar-plus me-2 text-primary"></i>Jadwal Pemakaian Mobil</h2>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Tutup"></button>
            </div>
            <div class="modal-body">
              <div class="row g-3">
                <div class="col-12">
                  <label class="form-label fw-semibold small">Pilih Mobil *</label>
                  <select id="vbVeh" class="form-select" required></select>
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Nama Peminjam / Driver *</label>
                  <input id="vbName" class="form-control" maxlength="100" placeholder="mis. Budi Santoso" required>
                </div>
                <div class="col-sm-4">
                  <label class="form-label fw-semibold small">Tanggal *</label>
                  <input id="vbDate" type="date" class="form-control" required>
                </div>
                <div class="col-sm-4">
                  <label class="form-label fw-semibold small">Waktu Mulai *</label>
                  <input id="vbStart" type="time" class="form-control" required>
                </div>
                <div class="col-sm-4">
                  <label class="form-label fw-semibold small">Waktu Selesai</label>
                  <input id="vbEnd" type="time" class="form-control">
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Keterangan Peminjaman *</label>
                  <textarea id="vbKet" class="form-control" rows="2" placeholder="mis. Kunjungan client ke Site Bandung" required></textarea>
                </div>
              </div>
              <div id="vbErr" class="alert alert-danger py-2 mt-3 mb-0 d-none small"></div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Batal</button>
              <button type="submit" class="btn btn-primary btn-sm fw-semibold" id="vbSaveBtn">Simpan Jadwal</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Mulai Pakai Mobil (Foto Kondisi Sebelum Pakai) -->
      <div class="modal fade" id="mVehStart" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
          <form class="modal-content" id="fVehStart" novalidate>
            <div class="modal-header">
              <h2 class="modal-title h5"><i class="bi bi-play-circle me-2 text-primary"></i>Sebelum Pakai Mobil</h2>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Tutup"></button>
            </div>
            <div class="modal-body">
              <div class="row g-3">
                <div class="col-12">
                  <label class="form-label fw-semibold small">Unit Mobil *</label>
                  <select id="vsVeh" class="form-select" required></select>
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Nama Peminjam / Driver *</label>
                  <input id="vsName" class="form-control" maxlength="100" required>
                </div>
                <div class="col-sm-4">
                  <label class="form-label fw-semibold small">Tanggal *</label>
                  <input id="vsDate" type="date" class="form-control" required>
                </div>
                <div class="col-sm-4">
                  <label class="form-label fw-semibold small">Waktu Mulai *</label>
                  <input id="vsStart" type="time" class="form-control" required>
                </div>
                <div class="col-sm-4">
                  <label class="form-label fw-semibold small">Est. Selesai</label>
                  <input id="vsEnd" type="time" class="form-control">
                </div>
                <div class="col-sm-6">
                  <label class="form-label fw-semibold small">Kondisi Mobil Sebelum Pakai *</label>
                  <select id="vsKondisi" class="form-select">
                    <option value="Baik">✅ Baik</option>
                    <option value="Service">🔧 Service</option>
                    <option value="Tidak Baik">❌ Tidak Baik</option>
                  </select>
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Keterangan Peminjaman *</label>
                  <textarea id="vsKet" class="form-control" rows="2" required></textarea>
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Foto Kondisi Mobil Sebelum Pakai * (maks. 6)</label>
                  <input id="vsPhotos" type="file" class="form-control form-control-sm" accept="image/jpeg,image/png,image/webp" multiple required>
                  <div class="form-text small">Upload foto kondisi bodi, interior, atau odometer sebelum mobil berangkat.</div>
                </div>
              </div>
              <div id="vsErr" class="alert alert-danger py-2 mt-3 mb-0 d-none small"></div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Batal</button>
              <button type="submit" class="btn btn-primary btn-sm fw-semibold" id="vsSaveBtn">Mulai Pemakaian</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Selesai Pakai Mobil (Foto Kondisi Sesudah Pakai) -->
      <div class="modal fade" id="mVehFinish" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
          <form class="modal-content" id="fVehFinish" novalidate>
            <div class="modal-header">
              <h2 class="modal-title h5"><i class="bi bi-check2-circle me-2 text-success"></i>Selesai Pakai · Kondisi Sesudah</h2>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Tutup"></button>
            </div>
            <div class="modal-body">
              <div class="alert alert-light border small mb-3" id="vfSummary">-</div>
              <div class="row g-3">
                <div class="col-sm-6">
                  <label class="form-label fw-semibold small">Waktu Selesai / Kembali *</label>
                  <input id="vfEnd" type="time" class="form-control" required>
                </div>
                <div class="col-sm-6">
                  <label class="form-label fw-semibold small">Kondisi Mobil Sesudah Pakai *</label>
                  <select id="vfKondisi" class="form-select">
                    <option value="Baik">✅ Baik</option>
                    <option value="Service">🔧 Service</option>
                    <option value="Tidak Baik">❌ Tidak Baik</option>
                  </select>
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Catatan Kondisi Akhir (Opsional)</label>
                  <input id="vfNote" class="form-control" placeholder="mis. BBM terisi penuh, tidak ada lecet">
                </div>
                <div class="col-12">
                  <label class="form-label fw-semibold small">Foto Kondisi Mobil Sesudah Pakai * (maks. 6)</label>
                  <input id="vfPhotos" type="file" class="form-control form-control-sm" accept="image/jpeg,image/png,image/webp" multiple required>
                </div>
              </div>
              <div id="vfErr" class="alert alert-danger py-2 mt-3 mb-0 d-none small"></div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Batal</button>
              <button type="submit" class="btn btn-success btn-sm fw-semibold" id="vfSaveBtn">Selesaikan Pemakaian</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Detail Pemakaian & Bandingkan Foto Sebelum vs Sesudah -->
      <div class="modal fade" id="mVehDetail" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered modal-xl">
          <div class="modal-content">
            <div class="modal-header">
              <h2 class="modal-title h5"><i class="bi bi-images me-2 text-primary"></i>Detail &amp; Foto Kondisi Mobil (Sebelum vs Sesudah)</h2>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Tutup"></button>
            </div>
            <div class="modal-body" id="vdBody"></div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    bindModalForms();
  }

  function fillVehicleSelect(selId, selectedId = '') {
    const sel = $(selId);
    if (!sel) return;
    sel.innerHTML = vehicles.length
      ? vehicles.map(v => `<option value="${esc(v.id)}">${esc(v.name)} (${esc(v.plate)}) — ${esc(v.kondisi)}</option>`).join('')
      : '<option value="">Belum ada unit mobil</option>';
    if (selectedId) sel.value = selectedId;
  }

  function openUnitModal(veh = null) {
    ensureModals();
    vehEditId = veh ? veh.id : null;
    vehKeepPhotos = veh && Array.isArray(veh.photos) ? [...veh.photos] : [];
    $('mVehUnitTitle').innerHTML = veh
      ? '<i class="bi bi-pencil-square me-2 text-primary"></i>Edit Unit &amp; Kondisi Mobil'
      : '<i class="bi bi-car-front me-2 text-primary"></i>Tambah Unit Mobil';
    $('vName').value = veh ? veh.name : '';
    $('vPlate').value = veh ? veh.plate : '';
    $('vType').value = veh ? (veh.type || '') : '';
    $('vKondisi').value = veh ? (veh.kondisi || 'Baik') : 'Baik';
    $('vNotes').value = veh ? (veh.notes || '') : '';
    $('vPhotos').value = '';
    $('vErr').classList.add('d-none');
    renderVehKeepPreviews();
    modal('mVehUnit').show();
  }

  function renderVehKeepPreviews() {
    const box = $('vKeepWrap');
    if (!box) return;
    if (!vehKeepPhotos.length) {
      box.classList.add('d-none');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('d-none');
    box.innerHTML = vehKeepPhotos.map((p, idx) => `
      <div class="prev-item">
        <img src="${esc(mediaUrl(p))}" alt="" decoding="async">
        <button type="button" class="rm" data-rm-vphoto="${idx}" title="Hapus foto">&times;</button>
      </div>`).join('');
  }

  function openBookingModal(log = null, preselectVehicleId = '') {
    ensureModals();
    bookingEditId = log ? log.id : null;
    fillVehicleSelect('vbVeh', log ? log.vehicleId : preselectVehicleId);
    $('mVehBookTitle').innerHTML = log
      ? '<i class="bi bi-pencil-square me-2 text-primary"></i>Edit Jadwal Pemakaian Mobil'
      : '<i class="bi bi-calendar-plus me-2 text-primary"></i>Jadwal Pemakaian Mobil';
    $('vbName').value = log ? log.borrowerName : '';
    $('vbDate').value = log ? log.tanggal : new Date().toISOString().slice(0, 10);
    $('vbStart').value = log ? log.waktuMulai : '08:00';
    $('vbEnd').value = log ? (log.waktuSelesai || '') : '17:00';
    $('vbKet').value = log ? log.keterangan : '';
    $('vbErr').classList.add('d-none');
    modal('mVehBook').show();
  }

  function openStartModal(log = null, preselectVehicleId = '') {
    ensureModals();
    startLogId = log ? log.id : null;
    fillVehicleSelect('vsVeh', log ? log.vehicleId : preselectVehicleId);
    $('vsVeh').disabled = !!log;
    $('vsName').value = log ? log.borrowerName : '';
    $('vsName').readOnly = !!log;
    $('vsDate').value = log ? log.tanggal : new Date().toISOString().slice(0, 10);
    $('vsDate').readOnly = !!log;
    $('vsStart').value = log ? log.waktuMulai : new Date().toTimeString().slice(0, 5);
    $('vsEnd').value = log ? (log.waktuSelesai || '') : '';
    const v = vehicles.find(x => x.id === (log ? log.vehicleId : $('vsVeh').value));
    $('vsKondisi').value = v ? v.kondisi : 'Baik';
    $('vsKet').value = log ? log.keterangan : '';
    $('vsPhotos').value = '';
    $('vsErr').classList.add('d-none');
    modal('mVehStart').show();
  }

  function openFinishModal(log) {
    ensureModals();
    finishLogId = log.id;
    $('vfSummary').innerHTML = `<strong>${esc(log.vehicleName)} (${esc(log.vehiclePlate)})</strong><br>Peminjam: <strong>${esc(log.borrowerName)}</strong> · ${esc(log.tanggal)} (${esc(log.waktuMulai)})<br>Keterangan: ${esc(log.keterangan)}`;
    $('vfEnd').value = new Date().toTimeString().slice(0, 5);
    $('vfKondisi').value = log.kondisiSebelum || 'Baik';
    $('vfNote').value = '';
    $('vfPhotos').value = '';
    $('vfErr').classList.add('d-none');
    modal('mVehFinish').show();
  }

  function openDetailModal(log) {
    ensureModals();
    const renderPhotoGrid = (arr, emptyText) => arr && arr.length
      ? `<div class="row g-2">${arr.map(src => `<div class="col-6"><a href="${esc(mediaUrl(src))}" target="_blank"><img src="${esc(mediaUrl(src))}" class="img-fluid rounded-3 border" style="aspect-ratio:4/3;width:100%;object-fit:cover" alt="" loading="lazy" decoding="async"></a></div>`).join('')}</div>`
      : `<div class="p-3 text-center text-secondary small border rounded-3">${esc(emptyText)}</div>`;

    $('vdBody').innerHTML = `
      <div class="row g-3 mb-3 small">
        <div class="col-md-6">
          <div class="p-3 border rounded-3 h-100">
            <div><span class="text-secondary">Mobil:</span> <strong>${esc(log.vehicleName)} (${esc(log.vehiclePlate)})</strong></div>
            <div><span class="text-secondary">Nama Peminjam:</span> <strong>${esc(log.borrowerName)}</strong></div>
            <div><span class="text-secondary">Tanggal &amp; Waktu:</span> <strong>${esc(log.tanggal)} · ${esc(log.waktuMulai)}${log.waktuSelesai ? ` – ${esc(log.waktuSelesai)}` : ''}</strong></div>
          </div>
        </div>
        <div class="col-md-6">
          <div class="p-3 border rounded-3 h-100">
            <div><span class="text-secondary">Status:</span> ${logStatusBadge(log.status)}</div>
            <div class="mt-1"><span class="text-secondary">Keterangan:</span> ${esc(log.keterangan)}</div>
            ${log.catatanSesudah ? `<div class="mt-1"><span class="text-secondary">Catatan Akhir:</span> ${esc(log.catatanSesudah)}</div>` : ''}
          </div>
        </div>
      </div>
      <div class="row g-3">
        <div class="col-md-6">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <h3 class="h6 fw-bold mb-0">Foto Kondisi Sebelum Pakai</h3>
            ${log.kondisiSebelum ? kondBadge(log.kondisiSebelum) : ''}
          </div>
          ${renderPhotoGrid(log.beforePhotos, 'Belum ada foto kondisi sebelum pakai.')}
        </div>
        <div class="col-md-6">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <h3 class="h6 fw-bold mb-0">Foto Kondisi Sesudah Pakai</h3>
            ${log.kondisiSesudah ? kondBadge(log.kondisiSesudah) : '<span class="badge text-bg-light text-secondary border">Menunggu selesai</span>'}
          </div>
          ${renderPhotoGrid(log.afterPhotos, 'Belum ada foto kondisi sesudah pakai.')}
        </div>
      </div>`;
    modal('mVehDetail').show();
  }

  function bindModalForms() {
    $('vKeepWrap').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rm-vphoto]');
      if (!btn) return;
      vehKeepPhotos.splice(Number(btn.dataset.rmVphoto), 1);
      renderVehKeepPreviews();
    });

    $('fVehUnit').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('vErr').classList.add('d-none');
      const fd = new FormData();
      fd.append('name', $('vName').value.trim());
      fd.append('plate', $('vPlate').value.trim());
      fd.append('type', $('vType').value.trim());
      fd.append('kondisi', $('vKondisi').value);
      fd.append('notes', $('vNotes').value.trim());
      if (vehEditId) fd.append('keepPhotos', JSON.stringify(vehKeepPhotos));
      [...$('vPhotos').files].forEach(f => fd.append('photos', f));

      $('vSaveBtn').disabled = true;
      try {
        const j = await api(vehEditId ? `/api/vehicles/${encodeURIComponent(vehEditId)}` : '/api/vehicles', {
          method: vehEditId ? 'PATCH' : 'POST',
          body: fd
        });
        if (!j.success) { $('vErr').textContent = j.message; $('vErr').classList.remove('d-none'); return; }
        modal('mVehUnit').hide();
        await load();
        if (window.HSI_STORAGE) window.HSI_STORAGE.refresh();
        toast(j.message);
      } finally {
        $('vSaveBtn').disabled = false;
      }
    });

    $('fVehBook').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('vbErr').classList.add('d-none');
      const payload = {
        vehicleId: $('vbVeh').value,
        borrowerName: $('vbName').value.trim(),
        tanggal: $('vbDate').value,
        waktuMulai: $('vbStart').value,
        waktuSelesai: $('vbEnd').value,
        keterangan: $('vbKet').value.trim()
      };
      $('vbSaveBtn').disabled = true;
      try {
        const j = await api(bookingEditId ? `/api/vehicles/bookings/${encodeURIComponent(bookingEditId)}` : '/api/vehicles/bookings', {
          method: bookingEditId ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!j.success) { $('vbErr').textContent = j.message; $('vbErr').classList.remove('d-none'); return; }
        modal('mVehBook').hide();
        await load();
        toast(j.message);
      } finally {
        $('vbSaveBtn').disabled = false;
      }
    });

    $('fVehStart').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('vsErr').classList.add('d-none');
      const files = [...$('vsPhotos').files];
      if (!files.length) {
        $('vsErr').textContent = 'Minimal 1 foto kondisi mobil sebelum pakai wajib diunggah.';
        $('vsErr').classList.remove('d-none');
        return;
      }
      const fd = new FormData();
      fd.append('vehicleId', $('vsVeh').value);
      fd.append('borrowerName', $('vsName').value.trim());
      fd.append('tanggal', $('vsDate').value);
      fd.append('waktuMulai', $('vsStart').value);
      fd.append('waktuSelesai', $('vsEnd').value);
      fd.append('kondisiSebelum', $('vsKondisi').value);
      fd.append('keterangan', $('vsKet').value.trim());
      files.forEach(f => fd.append('beforePhotos', f));

      $('vsSaveBtn').disabled = true;
      try {
        const url = startLogId
          ? `/api/vehicles/bookings/${encodeURIComponent(startLogId)}/start`
          : '/api/vehicles/usage/start';
        const j = await api(url, { method: 'POST', body: fd });
        if (!j.success) { $('vsErr').textContent = j.message; $('vsErr').classList.remove('d-none'); return; }
        modal('mVehStart').hide();
        await load();
        if (window.HSI_STORAGE) window.HSI_STORAGE.refresh();
        toast(j.message);
      } finally {
        $('vsSaveBtn').disabled = false;
      }
    });

    $('fVehFinish').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('vfErr').classList.add('d-none');
      const files = [...$('vfPhotos').files];
      if (!files.length) {
        $('vfErr').textContent = 'Minimal 1 foto kondisi mobil sesudah pakai wajib diunggah.';
        $('vfErr').classList.remove('d-none');
        return;
      }
      const fd = new FormData();
      fd.append('waktuSelesai', $('vfEnd').value);
      fd.append('kondisiSesudah', $('vfKondisi').value);
      fd.append('catatanSesudah', $('vfNote').value.trim());
      files.forEach(f => fd.append('afterPhotos', f));

      $('vfSaveBtn').disabled = true;
      try {
        const j = await api(`/api/vehicles/bookings/${encodeURIComponent(finishLogId)}/finish`, { method: 'POST', body: fd });
        if (!j.success) { $('vfErr').textContent = j.message; $('vfErr').classList.remove('d-none'); return; }
        modal('mVehFinish').hide();
        await load();
        if (window.HSI_STORAGE) window.HSI_STORAGE.refresh();
        toast(j.message);
      } finally {
        $('vfSaveBtn').disabled = false;
      }
    });
  }

  function renderSubView() {
    const body = $('vehSubBody');
    if (!body) return;
    const q = ($('vehSearch') ? $('vehSearch').value : '').trim().toLowerCase();

    if (subTab === 'kondisi') {
      const rows = vehicles.filter(v => !q || v.name.toLowerCase().includes(q) || v.plate.toLowerCase().includes(q) || (v.notes || '').toLowerCase().includes(q));
      if (!rows.length) {
        body.innerHTML = '<div class="text-center text-secondary bg-white border rounded-4 p-5">Belum ada unit mobil. Klik <strong>Tambah Unit Mobil</strong> untuk mulai mencatat kondisi mobil.</div>';
        return;
      }
      body.innerHTML = '<div class="row row-cols-1 row-cols-md-2 row-cols-xl-3 g-3">' + rows.map(v => `
        <div class="col"><div class="acard" style="cursor:default">
          <div class="ph">${v.photoPath ? `<img src="${esc(mediaUrl(v.photoPath))}" alt="${esc(v.name)}" loading="lazy" decoding="async">` : '<div class="w-100 h-100 d-grid place-items-center text-primary fs-1"><i class="bi bi-car-front-fill"></i></div>'}
            <span class="photob">${esc(v.plate)}</span>
            <span class="qtyb">${v.inUse ? 'Sedang Dipakai' : 'Tersedia'}</span>
          </div>
          <div class="p-3 d-flex flex-column flex-grow-1">
            <div class="d-flex justify-content-between align-items-start gap-2 mb-1">
              <h3 class="h6 fw-bold mb-0">${esc(v.name)}</h3>
              ${kondBadge(v.kondisi)}
            </div>
            ${v.type ? `<div class="small text-secondary">${esc(v.type)}</div>` : ''}
            ${v.notes ? `<div class="small text-secondary mt-1"><i class="bi bi-info-circle me-1"></i>${esc(v.notes)}</div>` : ''}
            ${v.activeUsage ? `<div class="alert alert-primary py-1 px-2 small mt-2 mb-2">Dipakai: <strong>${esc(v.activeUsage.borrowerName)}</strong> (${esc(v.activeUsage.waktuMulai)})</div>` : ''}
            <div class="d-flex flex-wrap gap-1 mt-auto pt-2">
              <button type="button" class="btn btn-outline-primary btn-sm" data-veh-book="${esc(v.id)}"><i class="bi bi-calendar-plus me-1"></i>Jadwalkan</button>
              ${v.inUse
                ? `<button type="button" class="btn btn-success btn-sm" data-veh-finish="${esc(v.activeUsage.logId)}"><i class="bi bi-check2-circle me-1"></i>Selesai</button>`
                : `<button type="button" class="btn btn-primary btn-sm" data-veh-start="${esc(v.id)}"><i class="bi bi-play-fill me-1"></i>Pakai</button>`}
              <button type="button" class="btn btn-outline-secondary btn-sm" data-veh-edit="${esc(v.id)}"><i class="bi bi-pencil"></i></button>
              <button type="button" class="btn btn-outline-danger btn-sm" data-veh-del="${esc(v.id)}"><i class="bi bi-trash3"></i></button>
            </div>
          </div>
        </div></div>`).join('') + '</div>';
      return;
    }

    if (subTab === 'jadwal') {
      const rows = logs.filter(l => l.status === 'Terjadwal')
        .filter(l => !q || l.borrowerName.toLowerCase().includes(q) || l.vehicleName.toLowerCase().includes(q) || l.vehiclePlate.toLowerCase().includes(q) || l.keterangan.toLowerCase().includes(q))
        .sort((a, b) => `${a.tanggal} ${a.waktuMulai}`.localeCompare(`${b.tanggal} ${b.waktuMulai}`));
      if (!rows.length) {
        body.innerHTML = '<div class="text-center text-secondary bg-white border rounded-4 p-5">Belum ada jadwal pemakaian mobil.</div>';
        return;
      }
      body.innerHTML = `<div class="table-responsive bg-white border rounded-4 p-2"><table class="table table-hover align-middle mb-0 small">
        <thead><tr><th>Mobil</th><th>Nama</th><th>Tanggal</th><th>Waktu</th><th>Keterangan Peminjaman</th><th class="text-end">Aksi</th></tr></thead>
        <tbody>${rows.map(l => `<tr>
          <td><strong>${esc(l.vehicleName)}</strong><div class="text-secondary">${esc(l.vehiclePlate)}</div></td>
          <td class="fw-semibold">${esc(l.borrowerName)}</td>
          <td>${esc(l.tanggal)}</td>
          <td>${esc(l.waktuMulai)}${l.waktuSelesai ? ` – ${esc(l.waktuSelesai)}` : ''}</td>
          <td>${esc(l.keterangan)}</td>
          <td class="text-end text-nowrap">
            <button type="button" class="btn btn-primary btn-sm" data-log-start="${esc(l.id)}"><i class="bi bi-camera me-1"></i>Mulai (Foto Sebelum)</button>
            <button type="button" class="btn btn-outline-secondary btn-sm" data-log-edit="${esc(l.id)}"><i class="bi bi-pencil"></i></button>
            <button type="button" class="btn btn-outline-danger btn-sm" data-log-del="${esc(l.id)}"><i class="bi bi-trash3"></i></button>
          </td>
        </tr>`).join('')}</tbody></table></div>`;
      return;
    }

    if (subTab === 'pemakaian') {
      const active = logs.filter(l => l.status === 'Sedang Dipakai');
      if (!active.length) {
        body.innerHTML = '<div class="text-center text-secondary bg-white border rounded-4 p-5">Tidak ada mobil yang sedang dipakai saat ini. Klik <strong>Mulai Pakai (Foto Sebelum)</strong> untuk mencatat pemakaian.</div>';
        return;
      }
      body.innerHTML = '<div class="row row-cols-1 row-cols-md-2 g-3">' + active.map(l => `
        <div class="col"><div class="border rounded-4 bg-white p-3 h-100">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
            <div>
              <h3 class="h6 fw-bold mb-0">${esc(l.vehicleName)} (${esc(logPlate(l))})</h3>
              <div class="small text-secondary">Peminjam: <strong>${esc(l.borrowerName)}</strong></div>
            </div>
            ${logStatusBadge(l.status)}
          </div>
          <div class="small mb-2"><i class="bi bi-calendar-event me-1"></i>${esc(l.tanggal)} · ${esc(l.waktuMulai)}${l.waktuSelesai ? ` – Est. ${esc(l.waktuSelesai)}` : ''}</div>
          <div class="small text-secondary mb-2">${esc(l.keterangan)}</div>
          <div class="d-flex gap-2 mb-2 flex-wrap">
            ${(l.beforePhotos || []).slice(0, 3).map(src => `<img src="${esc(mediaUrl(src))}" class="rounded-3 border" style="width:72px;height:54px;object-fit:cover" alt="" loading="lazy" decoding="async">`).join('')}
          </div>
          <div class="d-flex flex-wrap gap-2 justify-content-end">
            <button type="button" class="btn btn-outline-info btn-sm" data-log-detail="${esc(l.id)}">Detail Foto</button>
            <button type="button" class="btn btn-success btn-sm" data-log-finish="${esc(l.id)}"><i class="bi bi-camera me-1"></i>Selesai (Foto Sesudah)</button>
          </div>
        </div></div>`).join('') + '</div>';
      return;
    }

    // Histori pemakaian mobil
    const rows = logs.filter(l => !q || l.borrowerName.toLowerCase().includes(q) || l.vehicleName.toLowerCase().includes(q) || l.vehiclePlate.toLowerCase().includes(q) || l.keterangan.toLowerCase().includes(q));
    if (!rows.length) {
      body.innerHTML = '<div class="text-center text-secondary bg-white border rounded-4 p-5">Belum ada histori pemakaian mobil.</div>';
      return;
    }
    body.innerHTML = `<div class="table-responsive bg-white border rounded-4 p-2"><table class="table table-hover align-middle mb-0 small">
      <thead><tr><th>Mobil</th><th>Nama</th><th>Tanggal &amp; Waktu</th><th>Keterangan</th><th>Kondisi Sebelum / Sesudah</th><th>Status</th><th class="text-end">Foto &amp; Aksi</th></tr></thead>
      <tbody>${rows.map(l => `<tr>
        <td><strong>${esc(l.vehicleName)}</strong><div class="text-secondary">${esc(l.vehiclePlate)}</div></td>
        <td class="fw-semibold">${esc(l.borrowerName)}</td>
        <td>${esc(l.tanggal)}<div class="text-secondary">${esc(l.waktuMulai)}${l.waktuSelesai ? ` – ${esc(l.waktuSelesai)}` : ''}</div></td>
        <td>${esc(l.keterangan)}</td>
        <td>
          <div>Sebelum: ${l.kondisiSebelum ? kondBadge(l.kondisiSebelum) : '-'} (${(l.beforePhotos || []).length} foto)</div>
          <div class="mt-1">Sesudah: ${l.kondisiSesudah ? kondBadge(l.kondisiSesudah) : '-'} (${(l.afterPhotos || []).length} foto)</div>
        </td>
        <td>${logStatusBadge(l.status)}</td>
        <td class="text-end text-nowrap">
          <button type="button" class="btn btn-outline-primary btn-sm" data-log-detail="${esc(l.id)}"><i class="bi bi-images me-1"></i>Foto</button>
          <button type="button" class="btn btn-outline-danger btn-sm" data-log-del="${esc(l.id)}"><i class="bi bi-trash3"></i></button>
        </td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function logPlate(l) {
    return l.vehiclePlate || '-';
  }

  function renderSection() {
    const sec = $('gaVehiclesSection');
    if (!sec) return;
    if (!sec.dataset.initialized) {
      sec.dataset.initialized = '1';
      sec.innerHTML = `
        <div class="row g-3 mb-3">
          <div class="col-6 col-lg-3"><div class="stat"><span class="si" style="background:#E6F1FC;color:var(--brand)"><i class="bi bi-car-front-fill"></i></span><div><b id="vStatTotal">0</b><div class="small text-secondary">unit mobil</div></div></div></div>
          <div class="col-6 col-lg-3"><div class="stat"><span class="si" style="background:#D1FAE5;color:#065F46"><i class="bi bi-check-circle"></i></span><div><b id="vStatAvail">0</b><div class="small text-secondary">siap pakai</div></div></div></div>
          <div class="col-6 col-lg-3"><div class="stat"><span class="si" style="background:#FEF3C7;color:#92400E"><i class="bi bi-calendar-event"></i></span><div><b id="vStatSched">0</b><div class="small text-secondary">jadwal aktif</div></div></div></div>
          <div class="col-6 col-lg-3"><div class="stat"><span class="si" style="background:#E0F4FF;color:#0082CC"><i class="bi bi-clock-history"></i></span><div><b id="vStatHist">0</b><div class="small text-secondary">histori pemakaian</div></div></div></div>
        </div>
        <div class="folder-bar mb-3">
          <div class="d-flex flex-wrap gap-1 w-100 w-lg-auto" role="group" aria-label="Menu Pemakaian Mobil">
            <button type="button" class="btn btn-sm btn-primary flex-fill flex-sm-grow-0" data-vtab="kondisi"><i class="bi bi-car-front me-1"></i>Kondisi Mobil</button>
            <button type="button" class="btn btn-sm btn-outline-primary flex-fill flex-sm-grow-0" data-vtab="jadwal"><i class="bi bi-calendar-week me-1"></i>Jadwal Pemakaian</button>
            <button type="button" class="btn btn-sm btn-outline-primary flex-fill flex-sm-grow-0" data-vtab="pemakaian"><i class="bi bi-camera me-1"></i>Sebelum / Sesudah Pakai</button>
            <button type="button" class="btn btn-sm btn-outline-primary flex-fill flex-sm-grow-0" data-vtab="histori"><i class="bi bi-clock-history me-1"></i>Histori Pemakaian</button>
          </div>
          <div class="d-flex flex-wrap gap-2 align-items-center w-100 w-lg-auto">
            <input id="vehSearch" class="form-control form-control-sm" style="min-width:170px;flex:1 1 200px" placeholder="Cari mobil, nama, keterangan...">
            <button type="button" class="btn btn-outline-primary btn-sm flex-fill flex-sm-grow-0" id="btnAddVehUnit"><i class="bi bi-plus-lg me-1"></i>Tambah Mobil</button>
            <button type="button" class="btn btn-outline-primary btn-sm flex-fill flex-sm-grow-0" id="btnAddVehBook"><i class="bi bi-calendar-plus me-1"></i>Buat Jadwal</button>
            <button type="button" class="btn btn-primary btn-sm fw-semibold flex-fill flex-sm-grow-0" id="btnStartVehUse"><i class="bi bi-play-fill me-1"></i>Mulai Pakai</button>
          </div>
        </div>
        <div id="vehSubBody"></div>
      `;

      sec.addEventListener('click', async (e) => {
        const tb = e.target.closest('[data-vtab]');
        if (tb) {
          subTab = tb.dataset.vtab;
          sec.querySelectorAll('[data-vtab]').forEach(b => {
            const on = b.dataset.vtab === subTab;
            b.className = `btn btn-sm ${on ? 'btn-primary' : 'btn-outline-primary'}`;
          });
          renderSubView();
          return;
        }
        const vb = e.target.closest('[data-veh-book]');
        if (vb) return openBookingModal(null, vb.dataset.vehBook);
        const vs = e.target.closest('[data-veh-start]');
        if (vs) return openStartModal(null, vs.dataset.vehStart);
        const vf = e.target.closest('[data-veh-finish]');
        if (vf) {
          const log = logs.find(l => l.id === vf.dataset.vehFinish);
          if (log) openFinishModal(log);
          return;
        }
        const ve = e.target.closest('[data-veh-edit]');
        if (ve) {
          const v = vehicles.find(x => x.id === ve.dataset.vehEdit);
          if (v) openUnitModal(v);
          return;
        }
        const vd = e.target.closest('[data-veh-del]');
        if (vd) {
          const v = vehicles.find(x => x.id === vd.dataset.vehDel);
          if (!v || !confirm(`Hapus unit mobil ${v.name} (${v.plate})?`)) return;
          const j = await api(`/api/vehicles/${encodeURIComponent(v.id)}`, { method: 'DELETE' });
          if (j.success) { await load(); toast(j.message); }
          return;
        }
        const ls = e.target.closest('[data-log-start]');
        if (ls) {
          const log = logs.find(x => x.id === ls.dataset.logStart);
          if (log) openStartModal(log);
          return;
        }
        const le = e.target.closest('[data-log-edit]');
        if (le) {
          const log = logs.find(x => x.id === le.dataset.logEdit);
          if (log) openBookingModal(log);
          return;
        }
        const lf = e.target.closest('[data-log-finish]');
        if (lf) {
          const log = logs.find(x => x.id === lf.dataset.logFinish);
          if (log) openFinishModal(log);
          return;
        }
        const ldt = e.target.closest('[data-log-detail]');
        if (ldt) {
          const log = logs.find(x => x.id === ldt.dataset.logDetail);
          if (log) openDetailModal(log);
          return;
        }
        const ldel = e.target.closest('[data-log-del]');
        if (ldel) {
          if (!confirm('Hapus data jadwal/histori pemakaian ini?')) return;
          const j = await api(`/api/vehicles/bookings/${encodeURIComponent(ldel.dataset.logDel)}`, { method: 'DELETE' });
          if (j.success) { await load(); if (window.HSI_STORAGE) window.HSI_STORAGE.refresh(); toast(j.message); }
        }
      });

      $('vehSearch').addEventListener('input', renderSubView);
      $('btnAddVehUnit').addEventListener('click', () => openUnitModal(null));
      $('btnAddVehBook').addEventListener('click', () => openBookingModal(null));
      $('btnStartVehUse').addEventListener('click', () => openStartModal(null));
    }

    $('vStatTotal').textContent = vehicles.length;
    $('vStatAvail').textContent = vehicles.filter(v => v.kondisi === 'Baik' && !v.inUse).length;
    $('vStatSched').textContent = logs.filter(l => l.status === 'Terjadwal').length;
    $('vStatHist').textContent = logs.length;
    renderSubView();
  }

  async function load() {
    const j = await api('/api/vehicles');
    if (!j.success) return;
    vehicles = j.vehicles || [];
    logs = j.logs || [];
    vehiclePhotoUrls = j.photoUrls || {};
    renderSection();
  }

  window.GA_VEHICLES = { load };
})();
