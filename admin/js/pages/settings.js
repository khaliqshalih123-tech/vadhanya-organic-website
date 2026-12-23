/* /admin/settings — Owner-Managed Store, Manual UPI ID & QR Code, Shipping, Team (NO Razorpay/Stripe) */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'settings', title: 'Settings' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Settings'); return; }

  const isOwner = admin?.role === 'owner';
  let tab = 'payments';
  let settings = {};
  let team = [];

  async function load() {
    const [sRes, tRes] = await Promise.all([API.get('/api/admin/settings'), API.get('/api/admin/team')]);
    if (!sRes.ok) { UI.renderBackendRequired(container, 'Settings', sRes.error); return; }
    settings = sRes.data?.settings || {};
    team = tRes.ok ? (tRes.data?.items || []) : [];
    render();
  }

  const TABS = [
    { key: 'payments', label: 'UPI & COD Payments', icon: 'wallet' },
    { key: 'profile', label: 'Store Profile', icon: 'store' },
    { key: 'shipping', label: 'Shipping Rules', icon: 'truck' },
    { key: 'mission', label: 'Agaram Mission', icon: 'heart-handshake' },
    { key: 'team', label: 'Admin Users', icon: 'user-cog' }
  ];

  function renderPanel() {
    const pay = settings.payment_config || { cod_enabled: true, upi_enabled: false, upi_id: '', payee_name: 'Vadhanya Organic Farm', upi_instructions: '', qr_url: '' };
    const prof = settings.store_profile || {};
    const ship = settings.shipping_rules || { free_shipping_threshold_inr: 599, flat_shipping_inr: 49, express_south_india: true };
    const ag = settings.agaram_mission || { enabled: true, percent: 10, note: '' };

    if (tab === 'payments') {
      return `
        <div class="card card-pad">
          <h2 class="card-title">Manual UPI &amp; Cash on Delivery (No Paid Gateways)</h2>
          <p class="card-desc mb-16">Configure your live UPI ID, payee name, instructions, and QR code image. Razorpay, Stripe, and paid gateways are intentionally not used.</p>
          ${!isOwner ? `<div class="notice gold mb-16">${icon('lock', 'lucide-sm')}<span>Read-only: only the Store Owner role can modify payment configuration.</span></div>` : ''}
          <div class="setting-row">
            <div><div class="cell-primary">Cash on Delivery (COD)</div><div class="cell-muted">Allow customers to pay upon delivery.</div></div>
            <label class="toggle"><input type="checkbox" id="stCod" ${pay.cod_enabled !== false ? 'checked' : ''} ${isOwner ? '' : 'disabled'}><span class="toggle-track"></span></label>
          </div>
          <div class="setting-row">
            <div><div class="cell-primary">Manual UPI Payments</div><div class="cell-muted">Shows your UPI ID &amp; QR code at checkout. Customers submit UTR for manual verification.</div></div>
            <label class="toggle"><input type="checkbox" id="stUpiOn" ${pay.upi_enabled ? 'checked' : ''} ${isOwner ? '' : 'disabled'}><span class="toggle-track"></span></label>
          </div>
          <div class="form-stack mt-18">
            <div class="form-grid-2">
              <div class="field"><label class="field-label">UPI ID</label><input class="input" id="stUpiId" placeholder="yourname@okbank" value="${UI.esc(pay.upi_id || '')}" ${isOwner ? '' : 'disabled'}></div>
              <div class="field"><label class="field-label">Payee Display Name</label><input class="input" id="stPayee" value="${UI.esc(pay.payee_name || 'Vadhanya Organic Farm')}" ${isOwner ? '' : 'disabled'}></div>
            </div>
            <div class="field"><label class="field-label">Checkout Payment Instructions</label><textarea class="textarea" id="stUpiInst" ${isOwner ? '' : 'disabled'}>${UI.esc(pay.upi_instructions || '')}</textarea></div>
            <div class="detail-box">
              <div class="detail-box-title">UPI QR Code Image (Supabase Storage: store-assets)</div>
              <div class="flex-center flex-wrap gap-12">
                ${pay.qr_url && String(pay.qr_url).startsWith('https://') ? `<img src="${UI.esc(pay.qr_url)}" alt="Configured UPI QR" id="qrPreviewImg" style="width:120px;height:120px;object-fit:contain;border-radius:10px;border:1px solid var(--cream-300);background:#fff;padding:6px">` : `<div id="qrPreviewPlaceholder" class="prod-thumb lg oils">${icon('wallet', 'lucide-lg')}</div>`}
                <div style="flex:1 1 200px;min-width:0;max-width:100%">
                  <input class="input" id="stQrUrl" placeholder="Uploaded QR URL appears here" value="${UI.esc(pay.qr_url || '')}" ${isOwner ? '' : 'disabled'}>
                  ${isOwner ? `<div class="flex-center flex-wrap gap-10" style="margin-top:8px"><input type="file" id="qrFileInput" accept="image/png,image/jpeg,image/webp" style="font-size:0.78rem;max-width:100%;min-width:0;flex:1 1 180px"><button type="button" class="btn btn-sage btn-xs" id="qrUploadBtn">${icon('upload', 'lucide-sm', 13)}Upload QR</button></div>` : ''}
                  <div class="field-hint" style="margin-top:4px">PNG, JPEG, or WebP · Max 2 MB · Validated server-side.</div>
                </div>
              </div>
            </div>
            ${isOwner ? `<div style="display:flex;justify-content:flex-end"><button class="btn btn-primary btn-sm" id="savePayBtn">${icon('check', 'lucide-sm')}Save Payment Settings</button></div>` : ''}
          </div>
        </div>
      `;
    }
    if (tab === 'profile') {
      return `
        <div class="card card-pad">
          <h2 class="card-title">Store Profile</h2>
          <div class="form-stack mt-18">
            <div class="form-grid-2">
              <div class="field"><label class="field-label">Store Name</label><input class="input" id="spName" value="${UI.esc(prof.store_name || '')}" ${isOwner ? '' : 'disabled'}></div>
              <div class="field"><label class="field-label">FSSAI Number</label><input class="input" id="spFssai" value="${UI.esc(prof.fssai || '')}" ${isOwner ? '' : 'disabled'}></div>
            </div>
            <div class="form-grid-2">
              <div class="field"><label class="field-label">Contact Email</label><input class="input" id="spEmail" value="${UI.esc(prof.contact_email || '')}" ${isOwner ? '' : 'disabled'}></div>
              <div class="field"><label class="field-label">Contact Phone</label><input class="input" id="spPhone" value="${UI.esc(prof.contact_phone || '')}" ${isOwner ? '' : 'disabled'}></div>
            </div>
            <div class="field"><label class="field-label">Address</label><input class="input" id="spAddr" value="${UI.esc(prof.address || '')}" ${isOwner ? '' : 'disabled'}></div>
            <div class="field"><label class="field-label">Tagline</label><textarea class="textarea" id="spTag" ${isOwner ? '' : 'disabled'}>${UI.esc(prof.tagline || '')}</textarea></div>
            ${isOwner ? `<div style="display:flex;justify-content:flex-end"><button class="btn btn-primary btn-sm" id="saveProfBtn">Save Profile</button></div>` : ''}
          </div>
        </div>
      `;
    }
    if (tab === 'shipping') {
      return `
        <div class="card card-pad">
          <h2 class="card-title">Shipping Rules</h2>
          <div class="form-grid-2 mt-18">
            <div class="field"><label class="field-label">Free Shipping Threshold (₹)</label><input class="input" type="number" id="shFree" value="${Number(ship.free_shipping_threshold_inr ?? 599)}" ${isOwner ? '' : 'disabled'}></div>
            <div class="field"><label class="field-label">Flat Shipping Fee (₹)</label><input class="input" type="number" id="shFlat" value="${Number(ship.flat_shipping_inr ?? 49)}" ${isOwner ? '' : 'disabled'}></div>
          </div>
          <div class="setting-row" style="margin-top:10px"><div><div class="cell-primary">Express South India Note</div></div><label class="toggle"><input type="checkbox" id="shExp" ${ship.express_south_india ? 'checked' : ''} ${isOwner ? '' : 'disabled'}><span class="toggle-track"></span></label></div>
          ${isOwner ? `<div style="display:flex;justify-content:flex-end;margin-top:14px"><button class="btn btn-primary btn-sm" id="saveShipBtn">Save Shipping</button></div>` : ''}
        </div>
      `;
    }
    if (tab === 'mission') {
      return `
        <div class="card card-pad">
          <h2 class="card-title">Agaram Foundation Social Impact</h2>
          <div class="setting-row"><div><div class="cell-primary">Display Verified-Revenue Pledge Card</div></div><label class="toggle"><input type="checkbox" id="agOn" ${ag.enabled ? 'checked' : ''} ${isOwner ? '' : 'disabled'}><span class="toggle-track"></span></label></div>
          <div class="field mt-18" style="max-width:200px"><label class="field-label">Pledge %</label><input class="input" type="number" id="agPct" min="1" max="50" value="${Number(ag.percent || 10)}" ${isOwner ? '' : 'disabled'}></div>
          <div class="field mt-18"><label class="field-label">Mission Note</label><textarea class="textarea" id="agNote" ${isOwner ? '' : 'disabled'}>${UI.esc(ag.note || '')}</textarea></div>
          ${isOwner ? `<div style="display:flex;justify-content:flex-end;margin-top:14px"><button class="btn btn-primary btn-sm" id="saveAgBtn">Save Mission</button></div>` : ''}
        </div>
      `;
    }
    return `
      <div class="card">
        <div class="card-head bordered"><div><h2 class="card-title">Authorized Admin Accounts</h2><p class="card-desc">Public admin registration is disabled. Manage rows directly via Supabase SQL Editor / Dashboard.</p></div></div>
        <div class="table-wrap"><table class="admin-table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th></tr></thead>
          <tbody>${team.map(t => `<tr><td class="cell-primary">${UI.esc(t.display_name)}</td><td>${UI.esc(t.email)}</td><td><span class="badge badge-forest">${UI.esc(UI.titleLabel(t.role))}</span></td><td>${UI.statusBadge(t.is_active ? 'Active' : 'Inactive')}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>
    `;
  }

  function render() {
    container.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">Settings</h1><p class="page-subtitle">Saved securely to Supabase <code>store_settings</code> (owner role required for edits).</p></div></div>
      <div class="settings-layout">
        <nav class="settings-nav">${TABS.map(t => `<button class="settings-nav-btn ${tab === t.key ? 'active' : ''}" data-t="${t.key}">${icon(t.icon, 'lucide-sm')}<span>${t.label}</span></button>`).join('')}</nav>
        <div>${renderPanel()}</div>
      </div>
    `;
    container.querySelectorAll('[data-t]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.t; render(); }));

    const saveKey = async (key, value, btnEl) => {
      if (btnEl) btnEl.disabled = true;
      const r = await API.put('/api/admin/settings', { key, value });
      if (btnEl) btnEl.disabled = false;
      if (!r.ok) { UI.toast(r.error || 'Failed to save settings', 'danger'); return; }
      settings[key] = r.data?.value || value;
      UI.toast('Settings saved to Supabase', 'success');
      render();
    };

    const qrBtn = document.getElementById('qrUploadBtn');
    if (qrBtn) qrBtn.addEventListener('click', async () => {
      const inp = document.getElementById('qrFileInput');
      const file = inp?.files?.[0];
      if (!file) { UI.toast('Choose a PNG, JPEG, or WebP QR code first', 'danger'); return; }
      qrBtn.disabled = true;
      const r = await API.uploadImage(file, 'store-assets');
      qrBtn.disabled = false;
      if (!r.ok) { UI.toast(r.error || 'QR upload failed', 'danger'); return; }
      const url = r.data?.public_url || '';
      document.getElementById('stQrUrl').value = url;
      if (url && url.startsWith('https://')) {
        let img = document.getElementById('qrPreviewImg');
        if (!img) {
          const ph = document.getElementById('qrPreviewPlaceholder');
          if (ph) {
            img = document.createElement('img');
            img.id = 'qrPreviewImg';
            img.alt = 'Configured UPI QR';
            img.style.cssText = 'width:120px;height:120px;object-fit:contain;border-radius:10px;border:1px solid var(--cream-300);background:#fff;padding:6px';
            ph.replaceWith(img);
          }
        }
        if (img) img.src = url;
      }
      UI.toast('QR uploaded — click Save Payment Settings to publish', 'success');
    });

    const b = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', () => fn(el)); };
    b('savePayBtn', (el) => saveKey('payment_config', {
      cod_enabled: document.getElementById('stCod').checked,
      upi_enabled: document.getElementById('stUpiOn').checked,
      upi_id: document.getElementById('stUpiId').value.trim(),
      payee_name: document.getElementById('stPayee').value.trim(),
      upi_instructions: document.getElementById('stUpiInst').value.trim(),
      qr_url: document.getElementById('stQrUrl').value.trim()
    }, el));
    b('saveProfBtn', (el) => saveKey('store_profile', {
      store_name: document.getElementById('spName').value.trim(),
      fssai: document.getElementById('spFssai').value.trim(),
      contact_email: document.getElementById('spEmail').value.trim(),
      contact_phone: document.getElementById('spPhone').value.trim(),
      address: document.getElementById('spAddr').value.trim(),
      tagline: document.getElementById('spTag').value.trim(),
      currency: 'INR', timezone: 'Asia/Kolkata'
    }, el));
    b('saveShipBtn', (el) => {
      const shFreeRaw = document.getElementById('shFree').value.trim();
      const shFlatRaw = document.getElementById('shFlat').value.trim();
      const shFree = shFreeRaw === '' ? NaN : Number(shFreeRaw);
      const shFlat = shFlatRaw === '' ? NaN : Number(shFlatRaw);
      if (!Number.isFinite(shFree) || shFree < 0 || !Number.isFinite(shFlat) || shFlat < 0) {
        UI.toast('Enter valid non-negative shipping amounts (0 allowed).', 'danger');
        return;
      }
      saveKey('shipping_rules', {
        free_shipping_threshold_inr: shFree,
        flat_shipping_inr: shFlat,
        express_south_india: document.getElementById('shExp').checked
      }, el);
    });
    b('saveAgBtn', (el) => {
      const pctRaw = document.getElementById('agPct').value.trim();
      const pct = pctRaw === '' ? NaN : Number(pctRaw);
      if (!Number.isFinite(pct) || pct < 1 || pct > 50) {
        UI.toast('Pledge percentage must be between 1 and 50.', 'danger');
        return;
      }
      saveKey('agaram_mission', {
        enabled: document.getElementById('agOn').checked,
        percent: pct,
        note: document.getElementById('agNote').value.trim()
      }, el);
    });
  }

  load();
})();
