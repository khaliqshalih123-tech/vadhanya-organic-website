/* /admin/reports — Real Supabase CSV Exports & Print Previews */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'reports', title: 'Reports' });
  if (!shell) return;
  const { container, configured } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Reports'); return; }

  const TEMPLATES = [
    { key: 'orders', title: 'Orders Report', icon: 'shopping-bag', tone: 'info', desc: 'All live orders with separate order_status and payment_status.' },
    { key: 'payments', title: 'Manual UPI & COD Ledger', icon: 'credit-card', tone: 'gold', desc: 'Payment references, verification timestamps, and statuses.' },
    { key: 'inventory', title: 'Inventory & Stock Report', icon: 'warehouse', tone: 'danger', desc: 'Current quantities, thresholds, batch codes, and unit costs.' },
    { key: 'customers', title: 'Customers Directory Export', icon: 'users', tone: 'leaf', desc: 'Customer contacts and segments stored in Supabase.' }
  ];

  container.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Reports &amp; Exports</h1><p class="page-subtitle">Exports pull strictly from live Supabase records (zero fabricated rows).</p></div></div>
    <section class="grid grid-2 anim-stagger">
      ${TEMPLATES.map(t => `
        <div class="report-card">
          <div class="kpi-icon ${t.tone}">${icon(t.icon)}</div>
          <div><h3 class="card-title">${UI.esc(t.title)}</h3><p style="font-size:0.8rem;color:var(--sage-500);margin-top:4px">${UI.esc(t.desc)}</p></div>
          <div class="flex-center gap-6" style="margin-top:auto">
            <button class="btn btn-primary btn-xs" data-csv="${t.key}">${icon('download', 'lucide-sm', 13)}Export CSV</button>
          </div>
        </div>
      `).join('')}
    </section>
  `;

  container.querySelectorAll('[data-csv]').forEach(btn => btn.addEventListener('click', async () => {
    const type = btn.dataset.csv;
    btn.disabled = true;
    const r = await API.get(`/api/admin/reports/${type}`);
    btn.disabled = false;
    if (!r.ok || !Array.isArray(r.data?.rows)) { UI.toast(r.error || 'Export failed', 'danger'); return; }
    const rows = r.data.rows;
    if (!rows.length) { UI.toast('No records to export yet'); return; }
    const flat = rows.map(row => {
      const o = {};
      Object.entries(row).forEach(([k, v]) => {
        o[k] = v && typeof v === 'object' ? JSON.stringify(v) : v;
      });
      return o;
    });
    const headers = Object.keys(flat[0]);
    UI.exportCSV(`vadhanya-${type}-${new Date().toISOString().slice(0, 10)}.csv`, headers, flat.map(f => headers.map(h => f[h])));
  }));
})();
