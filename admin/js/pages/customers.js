/* /admin/customers — Live Supabase Customers */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'customers', title: 'Customers' });
  if (!shell) return;
  const { container, configured } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Customers'); return; }

  let items = [];
  let query = '';

  async function load() {
    const r = await API.get('/api/admin/customers');
    if (!r.ok) { UI.renderBackendRequired(container, 'Customers', r.error); return; }
    items = r.data?.items || [];
    render();
  }

  function render() {
    const q = query.trim().toLowerCase();
    const list = items.filter(c => !q || String(c.full_name).toLowerCase().includes(q) || String(c.phone).includes(q) || String(c.email || '').toLowerCase().includes(q));
    container.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Customers</h1><p class="page-subtitle">Real customer records created via signup or checkout.</p></div>
        <div class="page-actions"><button class="btn btn-secondary btn-sm" id="cusRefresh">${icon('refresh-cw', 'lucide-sm')}Refresh</button></div>
      </div>
      <div class="card">
        <div class="toolbar"><div class="input-search">${icon('search', 'lucide-sm')}<input type="text" id="cusSearch" placeholder="Search name, phone, or email..." value="${UI.esc(query)}"></div></div>
        <div class="table-wrap">
          <table class="admin-table">
            <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>City</th><th class="text-right">Orders</th><th class="text-right">Total Spend</th></tr></thead>
            <tbody>
              ${list.length ? list.map(c => {
                const ords = (c.orders || []).filter(o => o.status !== 'cancelled');
                const spend = ords.reduce((s, o) => s + Number(o.total_inr || 0), 0);
                return `<tr class="clickable" data-cid="${c.id}">
                  <td class="cell-primary">${UI.esc(c.full_name)}</td>
                  <td class="tabular">${UI.esc(c.phone)}</td>
                  <td>${UI.esc(c.email || '—')}</td>
                  <td>${UI.esc(c.city || '—')}</td>
                  <td class="text-right cell-mono">${ords.length}</td>
                  <td class="text-right cell-mono">${UI.fmtINR(spend)}</td>
                </tr>`;
              }).join('') : `<tr><td colspan="6"><div class="empty-state"><h4>No customers yet</h4><p>Customers appear after signing up or placing an order.</p></div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;
    document.getElementById('cusSearch').addEventListener('input', (e) => {
      const pos = e.target.selectionStart; query = e.target.value; render(); UI.refocus('cusSearch', pos);
    });
    document.getElementById('cusRefresh').addEventListener('click', load);
    container.querySelectorAll('[data-cid]').forEach(tr => tr.addEventListener('click', () => {
      const c = items.find(x => x.id === tr.dataset.cid);
      if (!c) return;
      UI.openDrawer({
        title: c.full_name,
        subtitle: c.phone,
        body: `
          <div class="detail-box">
            <div class="detail-box-title">Contact</div>
            <div class="kv-row"><span class="kv-k">Email</span><span class="kv-v">${UI.esc(c.email || '—')}</span></div>
            <div class="kv-row"><span class="kv-k">Address</span><span class="kv-v" style="max-width:250px">${UI.esc(c.default_address || '—')}</span></div>
          </div>
          <div class="detail-box">
            <div class="detail-box-title">Admin Notes</div>
            <textarea class="textarea" id="cNote">${UI.esc(c.notes || '')}</textarea>
            <button class="btn btn-sage btn-xs" style="margin-top:8px" id="cSaveNote">Save Note</button>
          </div>
        `,
        onMount(panel) {
          const saveBtn = panel.querySelector('#cSaveNote');
          saveBtn.addEventListener('click', async () => {
            const notes = panel.querySelector('#cNote').value.trim();
            saveBtn.disabled = true;
            const r = await API.patch(`/api/admin/customers/${c.id}/note`, { notes });
            saveBtn.disabled = false;
            if (r.ok) { c.notes = notes; UI.toast('Note saved', 'success'); }
            else UI.toast(r.error || 'Failed to save note', 'danger');
          });
        }
      });
    }));
  }

  load();
})();
