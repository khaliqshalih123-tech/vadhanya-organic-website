/* /admin/analytics — Real Supabase Aggregates (ZERO fabricated charts) */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const Charts = window.VadhanyaCharts;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'analytics', title: 'Analytics' });
  if (!shell) return;
  const { container, configured } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Analytics'); return; }

  let range = '30d';
  let reqSeq = 0;

  async function load() {
    const mySeq = ++reqSeq;
    const r = await API.get(`/api/admin/analytics?range=${range}`);
    if (mySeq !== reqSeq) return;
    if (!r.ok || !r.data) { UI.renderBackendRequired(container, 'Analytics', r.error); return; }
    const d = r.data;
    container.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Analytics</h1><p class="page-subtitle">Computed strictly from real non-cancelled Supabase orders.</p></div>
        <div class="page-actions">
          <div class="seg-tabs">${[['7d', '7D'], ['30d', '30D'], ['90d', '90D'], ['ytd', 'YTD']].map(([k, l]) => `<button class="seg-tab ${range === k ? 'active' : ''}" data-r="${k}">${l}</button>`).join('')}</div>
          <button class="btn btn-secondary btn-sm" id="anaRefresh">${icon('refresh-cw', 'lucide-sm')}Refresh</button>
        </div>
      </div>

      <section class="grid grid-kpi-4 mb-20">
        <div class="kpi-card"><div class="kpi-label">Order Revenue</div><div class="kpi-value tabular">${UI.fmtINR(d.totalRevenue)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Orders</div><div class="kpi-value tabular">${d.orderCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">Avg Order Value</div><div class="kpi-value tabular">${UI.fmtINR(d.aov)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Returning Buyers</div><div class="kpi-value tabular">${d.returningRate}%</div></div>
      </section>

      <section class="grid grid-main-aside mb-20">
        <div class="card"><div class="card-head"><h2 class="card-title">Revenue Timeline</h2></div><div class="chart-wrap" id="anaLine"></div></div>
        <div class="card"><div class="card-head"><h2 class="card-title">Payment Methods (COD vs Manual UPI)</h2></div><div id="anaPayDonut"></div></div>
      </section>

      <section class="grid grid-2">
        <div class="card"><div class="card-head"><h2 class="card-title">Revenue by Category</h2></div><div class="chart-wrap" id="anaCat"></div></div>
        <div class="card"><div class="card-head"><h2 class="card-title">Top Cities</h2></div>
          ${d.cities.length ? `<div class="hbar-list" style="padding-top:10px">${d.cities.map(c => `<div class="hbar-row"><div class="hbar-meta"><span class="hbar-label">${UI.esc(c.label)}</span><span class="hbar-val">${c.value} orders</span></div><div class="progress-track"><div class="progress-fill" style="width:${Math.round((c.value / Math.max(1, d.cities[0].value)) * 100)}%"></div></div></div>`).join('')}</div>` : `<div class="empty-state"><p>No city data yet.</p></div>`}
        </div>
      </section>
    `;

    if (d.timeline.length) Charts.areaChart(document.getElementById('anaLine'), { labels: d.timeline.map(x => x.label), current: d.timeline.map(x => x.value), previous: [], currentName: 'Revenue (INR)' });
    else document.getElementById('anaLine').innerHTML = `<div class="empty-state"><p>No orders in selected range yet.</p></div>`;

    const ps = d.paymentSplit.filter(x => x.value > 0);
    Charts.donutChart(document.getElementById('anaPayDonut'), {
      centerValue: d.orderCount, centerLabel: 'Orders',
      segments: ps.length ? ps.map((x, i) => ({ label: x.label, value: x.value, color: i === 0 ? '#1F5E3B' : '#d9a441' })) : [{ label: 'No orders yet', value: 1, color: '#e6decd' }]
    });

    if (d.categories.length) Charts.barChart(document.getElementById('anaCat'), { labels: d.categories.map(x => x.label), values: d.categories.map(x => x.value), seriesLabel: 'Category Revenue' });
    else document.getElementById('anaCat').innerHTML = `<div class="empty-state"><p>No category revenue yet.</p></div>`;

    container.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => { range = b.dataset.r; load(); }));
    document.getElementById('anaRefresh').addEventListener('click', load);
  }

  load();
})();
