/* /admin/inventory — Live Atomic Inventory Adjustments & Movement Log */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'inventory', title: 'Inventory' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Inventory'); return; }

  const canWrite = ['owner', 'inventory_staff'].includes(admin?.role);
  let items = [];
  let movements = [];
  let filter = 'all';
  let query = '';

  async function load() {
    const r = await API.get('/api/admin/inventory');
    if (!r.ok) { UI.renderBackendRequired(container, 'Inventory', r.error); return; }
    items = r.data?.items || [];
    movements = r.data?.movements || [];
    render();
  }

  function render() {
    const q = query.trim().toLowerCase();
    const list = items.filter(p => {
      const qty = Number(p.inventory?.quantity_on_hand ?? 0);
      const min = Number(p.inventory?.low_stock_threshold ?? 15);
      if (filter === 'low' && !(qty > 0 && qty <= min)) return false;
      if (filter === 'out' && qty > 0) return false;
      if (q && !(String(p.name).toLowerCase().includes(q) || String(p.sku).toLowerCase().includes(q))) return false;
      return true;
    });

    container.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Inventory &amp; Movements</h1><p class="page-subtitle">Stock changes execute atomically in PostgreSQL and record an immutable audit movement.</p></div>
        <div class="page-actions"><button class="btn btn-secondary btn-sm" id="invRefresh">${icon('refresh-cw', 'lucide-sm')}Refresh</button></div>
      </div>

      <section class="grid grid-main-aside">
        <div class="card">
          <div class="card-head bordered">
            <div class="filter-pills">
              <button class="filter-pill ${filter === 'all' ? 'active' : ''}" data-f="all">All (${items.length})</button>
              <button class="filter-pill ${filter === 'low' ? 'active' : ''}" data-f="low">Low Stock</button>
              <button class="filter-pill ${filter === 'out' ? 'active' : ''}" data-f="out">Out of Stock</button>
            </div>
          </div>
          <div class="toolbar"><div class="input-search">${icon('search', 'lucide-sm')}<input type="text" id="invSearch" placeholder="Search SKU or product..." value="${UI.esc(query)}"></div></div>
          <div class="table-wrap">
            <table class="admin-table">
              <thead><tr><th>Product</th><th>Batch</th><th>Qty</th><th>Threshold</th><th>Status</th><th class="text-right">Action</th></tr></thead>
              <tbody>
                ${list.length ? list.map(p => {
                  const qty = Number(p.inventory?.quantity_on_hand ?? 0);
                  const min = Number(p.inventory?.low_stock_threshold ?? 15);
                  const st = qty <= 0 ? 'Out of Stock' : qty <= min ? 'Low Stock' : 'Healthy';
                  return `<tr>
                    <td><div class="cell-primary">${UI.esc(p.name)}</div><div class="cell-muted">${UI.esc(p.sku)}</div></td>
                    <td class="cell-mono" style="font-size:0.78rem">${UI.esc(p.inventory?.batch_code || '—')}</td>
                    <td class="cell-mono">${qty}</td>
                    <td class="tabular">${min}</td>
                    <td>${UI.statusBadge(st)}</td>
                    <td class="text-right">${canWrite ? `<button class="btn btn-sage btn-xs" data-adj="${p.id}">Adjust</button>` : '—'}</td>
                  </tr>`;
                }).join('') : `<tr><td colspan="6"><div class="empty-state"><p>No inventory rows match.</p></div></td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head bordered"><div><h2 class="card-title">Recent Movements</h2><p class="card-desc">Immutable database ledger</p></div></div>
          <div class="timeline" style="padding-top:14px">
            ${movements.length ? movements.slice(0, 12).map(m => `
              <div class="tl-item">
                <div class="tl-ico" style="${UI.toneBgStyle(m.delta > 0 ? 'leaf' : 'danger')}">${icon(m.delta > 0 ? 'arrow-up' : 'arrow-down', 'lucide-sm')}</div>
                <div class="tl-body">
                  <div class="tl-title">${m.delta > 0 ? '+' : ''}${m.delta} · ${UI.esc(m.products?.name || 'SKU')}</div>
                  <div class="tl-desc">${UI.esc(m.reason)} ${m.note ? '· ' + UI.esc(m.note) : ''}</div>
                  <div class="tl-time">${UI.esc(UI.fmtDate(m.created_at))}</div>
                </div>
              </div>
            `).join('') : `<div class="empty-state"><p>No stock movements yet.</p></div>`}
          </div>
        </div>
      </section>
    `;

    container.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; render(); }));
    document.getElementById('invSearch').addEventListener('input', (e) => {
      const pos = e.target.selectionStart; query = e.target.value; render(); UI.refocus('invSearch', pos);
    });
    document.getElementById('invRefresh').addEventListener('click', load);
    container.querySelectorAll('[data-adj]').forEach(b => b.addEventListener('click', () => openAdj(b.dataset.adj)));
  }

  function openAdj(id) {
    const p = items.find(x => x.id === id);
    if (!p) return;
    UI.openModal({
      title: `Adjust Stock — ${p.name}`,
      body: `<div class="form-stack">
        <div class="notice sage"><span>Current stock: <strong>${p.inventory?.quantity_on_hand ?? 0}</strong></span></div>
        <div class="form-grid-2">
          <div class="field"><label class="field-label">Mode</label><select class="select" id="adjMode"><option value="add">Add (+)</option><option value="sub">Remove (−)</option><option value="set">Set Exact</option></select></div>
          <div class="field"><label class="field-label">Quantity</label><input class="input" type="number" id="adjQty" value="10" min="0"></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label class="field-label">Reason</label><input class="input" id="adjReason" value="Fresh Harvest Batch"></div>
          <div class="field"><label class="field-label">Batch Code</label><input class="input" id="adjBatch" value="${UI.esc(p.inventory?.batch_code || '')}"></div>
        </div>
        <div class="field"><label class="field-label">Note</label><input class="input" id="adjNote" placeholder="Optional reference"></div>
      </div>`,
      footer: `<button class="btn btn-secondary btn-sm" onclick="VadhanyaUI.closeModal()">Cancel</button><button class="btn btn-primary btn-sm" id="adjSave">Apply</button>`,
      onMount(box) {
        const saveBtn = box.querySelector('#adjSave');
        saveBtn.addEventListener('click', async () => {
          const rawQty = box.querySelector('#adjQty').value.trim();
          if (!/^\d+$/.test(rawQty)) {
            UI.toast('Enter a valid whole non-negative quantity.', 'danger');
            return;
          }
          saveBtn.disabled = true;
          const r = await API.post('/api/admin/inventory/adjust', {
            product_id: id,
            mode: box.querySelector('#adjMode').value,
            quantity: Number(rawQty),
            reason: box.querySelector('#adjReason').value.trim(),
            batch_code: box.querySelector('#adjBatch').value.trim(),
            note: box.querySelector('#adjNote').value.trim()
          });
          if (!r.ok) {
            saveBtn.disabled = false;
            UI.toast(r.error || 'Adjustment failed', 'danger');
            return;
          }
          UI.closeModal(); UI.updateNavBadges(); UI.toast('Inventory updated atomically', 'success'); load();
        });
      }
    });
  }

  load();
})();
