/* /admin/dashboard — Live Supabase Executive Overview (ZERO fabricated analytics) */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const Charts = window.VadhanyaCharts;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'dashboard', title: 'Dashboard' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Dashboard'); return; }

  let salesPeriod = 'monthly';
  let latest = null;

  async function loadAndRender() {
    container.innerHTML = `<div class="empty-state"><p>Loading live store overview...</p></div>`;
    const r = await API.get('/api/admin/dashboard');
    if (!r.ok || !r.data) {
      UI.renderBackendRequired(container, 'Dashboard', r.error);
      return;
    }
    latest = r.data;
    render();
  }

  function render() {
    const { kpis, salesSeries, statusCounts, lowStockItems, topProducts, recentOrders, recentActivity } = latest;
    const maxSold = Math.max(1, ...topProducts.map(p => p.units));
    const agaramEst = Math.round(kpis.verifiedRevenue * 0.28 * ((kpis.agaramPercent || 10) / 100));

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Welcome back, ${UI.esc(admin?.display_name || 'Admin')}</h1>
          <p class="page-subtitle">Live Vadhanya Organic Farm store metrics from Supabase PostgreSQL.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-sm" id="dashRefreshBtn">${icon('refresh-cw', 'lucide-sm')}Refresh</button>
          <a class="btn btn-secondary btn-sm" href="${UI.routeHref('payments')}">${icon('credit-card', 'lucide-sm')}Verify Payments (${kpis.awaitingUpiVerify})</a>
          <a class="btn btn-primary btn-sm" href="${UI.routeHref('products')}">${icon('plus', 'lucide-sm')}Manage Products</a>
        </div>
      </div>

      ${kpis.awaitingUpiVerify > 0 ? `
        <div class="notice gold mb-20">
          ${icon('alert-triangle', 'lucide-sm')}
          <span><strong>${kpis.awaitingUpiVerify} Manual UPI payment(s) submitted</strong> awaiting authorized admin verification. <a class="link-accent" href="${UI.routeHref('payments')}">Open Payments →</a></span>
        </div>
      ` : ''}

      <section class="grid grid-kpi-6 anim-stagger">
        <div class="kpi-card gold-accent">
          <div class="kpi-top"><div><div class="kpi-label">Today's Revenue</div><div class="kpi-value tabular">${UI.fmtINR(kpis.todayRevenue)}</div></div><div class="kpi-icon gold">${icon('indian-rupee')}</div></div>
          <div class="kpi-subnote">Excludes cancelled orders</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><div><div class="kpi-label">Today's Orders</div><div class="kpi-value tabular">${kpis.todayOrders}</div></div><div class="kpi-icon forest">${icon('shopping-bag')}</div></div>
          <div class="kpi-subnote">Live database count</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><div><div class="kpi-label">Total Orders</div><div class="kpi-value tabular">${kpis.totalOrders}</div></div><div class="kpi-icon leaf">${icon('package-check')}</div></div>
          <div class="kpi-subnote">All recorded orders</div>
        </div>
        <a href="${UI.routeHref('orders')}" class="kpi-card">
          <div class="kpi-top"><div><div class="kpi-label">Pending Orders</div><div class="kpi-value tabular">${kpis.pendingOrders}</div></div><div class="kpi-icon info">${icon('clock')}</div></div>
          <div class="kpi-subnote">Awaiting confirmation</div>
        </a>
        <a href="${UI.routeHref('products')}" class="kpi-card">
          <div class="kpi-top"><div><div class="kpi-label">Total Active Products</div><div class="kpi-value tabular">${kpis.totalProducts}</div></div><div class="kpi-icon forest">${icon('package')}</div></div>
          <div class="kpi-subnote">Active in Supabase catalog</div>
        </a>
        <a href="${UI.routeHref('inventory')}" class="kpi-card warn-accent">
          <div class="kpi-top"><div><div class="kpi-label">Low-Stock Alerts</div><div class="kpi-value tabular">${kpis.lowStockCount}</div></div><div class="kpi-icon danger">${icon('alert-triangle')}</div></div>
          <div class="kpi-subnote">At or below reorder level</div>
        </a>
      </section>

      <section class="grid grid-main-aside mt-24">
        <div class="card">
          <div class="card-head">
            <div><h2 class="card-title">Sales Overview</h2><p class="card-desc" id="salesChartDesc">${UI.esc(salesSeries[salesPeriod].label)}</p></div>
            <div class="seg-tabs">
              <button class="seg-tab ${salesPeriod === 'daily' ? 'active' : ''}" data-period="daily">Daily</button>
              <button class="seg-tab ${salesPeriod === 'weekly' ? 'active' : ''}" data-period="weekly">Weekly</button>
              <button class="seg-tab ${salesPeriod === 'monthly' ? 'active' : ''}" data-period="monthly">Monthly</button>
            </div>
          </div>
          <div class="chart-wrap" id="salesAreaChart"></div>
        </div>

        <div class="grid" style="gap:18px;align-content:start">
          <div class="card">
            <div class="card-head"><div><h2 class="card-title">Order Lifecycle Mix</h2><p class="card-desc">6-stage order statuses</p></div><a class="link-accent" href="${UI.routeHref('orders')}">Orders ${icon('arrow-right', 'lucide-sm', 14)}</a></div>
            <div id="orderStatusDonut"></div>
          </div>
          ${kpis.agaramEnabled ? `
            <div class="impact-card">
              <span class="badge" style="background:rgba(228,193,113,0.2);color:#f8efd8;border:1px solid rgba(228,193,113,0.35)">${icon('heart-handshake', 'lucide-sm', 13)} Verified Revenue Pledge Est.</span>
              <div class="impact-val tabular">${UI.fmtINR(agaramEst)}</div>
              <p>Based strictly on verified/COD-collected revenue (${UI.fmtINR(kpis.verifiedRevenue)}) × 28% est. margin × ${kpis.agaramPercent}%.</p>
            </div>
          ` : ''}
        </div>
      </section>

      <section class="grid grid-main-aside mt-24">
        <div class="card">
          <div class="card-head bordered">
            <div><h2 class="card-title">Recent Orders</h2><p class="card-desc">Order status and payment status tracked separately</p></div>
            <a class="link-accent" href="${UI.routeHref('orders')}">View all ${icon('arrow-right', 'lucide-sm', 14)}</a>
          </div>
          <div class="table-wrap">
            <table class="admin-table">
              <thead><tr><th>Order</th><th>Customer</th><th>Order Status</th><th>Payment</th><th class="text-right">Total</th></tr></thead>
              <tbody>
                ${recentOrders.length ? recentOrders.map(o => `
                  <tr class="clickable" data-nav-href="${UI.esc(`${UI.routeHref('orders')}?order=${encodeURIComponent(o.id)}`)}">
                    <td class="cell-mono" style="white-space:nowrap">${UI.esc(o.order_number)}</td>
                    <td>${admin?.role === 'inventory_staff'
                      ? `<div class="cell-primary" style="color:var(--ink-400)">Restricted (inventory role)</div><div class="cell-muted">${UI.esc(UI.fmtDate(o.created_at))}</div>`
                      : `<div class="cell-primary">${UI.esc(o.shipping_name || '—')}</div><div class="cell-muted">${UI.esc(o.shipping_city || '—')} · ${UI.esc(UI.fmtDate(o.created_at))}</div>`}</td>
                    <td>${UI.statusBadge(o.status)}</td>
                    <td>${UI.statusBadge(o.payment_status)}</td>
                    <td class="text-right cell-mono" style="white-space:nowrap">${UI.fmtINR(o.total_inr)}</td>
                  </tr>
                `).join('') : `<tr><td colspan="5"><div class="empty-state"><h4>No real orders yet</h4><p>Orders submitted through the storefront checkout will appear here immediately.</p></div></td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head bordered"><div><h2 class="card-title">Recent Activity</h2><p class="card-desc">Orders, payments, and alerts</p></div><a class="link-accent" href="${UI.routeHref('notifications')}">All ${icon('arrow-right', 'lucide-sm', 14)}</a></div>
          <div class="timeline" style="padding-top:16px">
            ${recentActivity.length ? recentActivity.map(n => {
              const meta = UI.extractOrderMeta ? UI.extractOrderMeta(n) : { orderId: n.order_id || (n.payload && n.payload.order_id) || '' };
              const oid = meta.orderId || n.order_id || (n.payload && n.payload.order_id) || '';
              const actHref = n.link_route === 'orders' && oid ? `${UI.routeHref('orders')}?order=${encodeURIComponent(oid)}` : (n.link_route ? UI.routeHref(n.link_route) : '');
              return `
              <div class="tl-item" ${actHref ? `style="cursor:pointer" data-nav-href="${UI.esc(actHref)}"` : ''}>
                <div class="tl-ico" style="${UI.toneBgStyle(n.severity === 'danger' ? 'danger' : n.severity === 'warning' ? 'gold' : n.severity === 'success' ? 'leaf' : 'info')}">${icon(n.category === 'payment' ? 'credit-card' : n.category === 'inventory' ? 'alert-triangle' : 'shopping-bag', 'lucide-sm')}</div>
                <div class="tl-body" style="min-width:0">
                  ${UI.renderNotifMetaHtml ? UI.renderNotifMetaHtml(meta) : ''}
                  <div class="tl-title" style="overflow-wrap:anywhere;word-break:break-word">${UI.esc(n.title)}</div>
                  <div class="tl-desc" style="overflow-wrap:anywhere;word-break:break-word">${UI.esc(n.body)}</div>
                  <div class="tl-time">${UI.esc(UI.fmtDate(n.created_at))}</div>
                </div>
              </div>
            `; }).join('') : `<div class="empty-state"><p>No activity recorded yet.</p></div>`}
          </div>
        </div>
      </section>

      <section class="grid grid-2 mt-24">
        <div class="card">
          <div class="card-head bordered"><div><h2 class="card-title">Low-Stock Alerts</h2><p class="card-desc">${kpis.lowStockCount} SKU(s) at or below threshold</p></div><a class="link-accent" href="${UI.routeHref('inventory')}">Inventory ${icon('arrow-right', 'lucide-sm', 14)}</a></div>
          <div class="alert-list">
            ${lowStockItems.length ? lowStockItems.map(p => `
              <div class="alert-row">
                ${UI.prodThumb(p.theme)}
                <div class="alert-row-info">
                  <div class="alert-row-name">${UI.esc(p.name)}</div>
                  <div class="alert-row-sub">${UI.esc(p.sku)} · Stock: ${p.stock} / Min: ${p.threshold}</div>
                </div>
                <a class="btn btn-sage btn-xs" href="${UI.routeHref('inventory')}">Adjust</a>
              </div>
            `).join('') : `<div class="empty-state"><p>No low-stock products right now.</p></div>`}
          </div>
        </div>
        <div class="card">
          <div class="card-head bordered"><div><h2 class="card-title">Top Selling Products</h2><p class="card-desc">Computed from real non-cancelled orders</p></div></div>
          ${topProducts.length ? `<div class="hbar-list" style="padding-top:16px">
            ${topProducts.map((p, i) => `
              <div class="hbar-row">
                <div class="hbar-meta"><span class="hbar-label">#${i + 1} ${UI.esc(p.name)}</span><span class="hbar-val">${p.units} units</span></div>
                <div class="progress-track" style="height:9px"><div class="progress-fill ${i === 0 ? 'gold' : ''}" style="width:${Math.round((p.units / maxSold) * 100)}%"></div></div>
              </div>
            `).join('')}
          </div>` : `<div class="empty-state"><p>Sales rankings populate automatically after real orders are placed.</p></div>`}
        </div>
      </section>
    `;

    const s = salesSeries[salesPeriod];
    if (s.current.some(v => v > 0)) {
      Charts.areaChart(document.getElementById('salesAreaChart'), {
        labels: s.labels, current: s.current, previous: [], currentName: 'Revenue (INR)'
      });
    } else {
      document.getElementById('salesAreaChart').innerHTML = `<div class="empty-state"><p>No sales recorded in this period yet — real order totals will plot here automatically.</p></div>`;
    }

    const activeSegs = statusCounts.filter(x => x.count > 0);
    const colors = { pending: '#d9a441', confirmed: '#266f46', processing: '#2d8294', shipped: '#5ea962', delivered: '#1F5E3B', cancelled: '#c94c3d' };
    Charts.donutChart(document.getElementById('orderStatusDonut'), {
      centerValue: kpis.totalOrders,
      centerLabel: 'Orders',
      segments: activeSegs.length ? activeSegs.map(x => ({ label: UI.titleLabel(x.status), value: x.count, color: colors[x.status] })) : [{ label: 'No orders yet', value: 1, color: '#e6decd' }]
    });

    container.querySelectorAll('[data-nav-href]').forEach(el => el.addEventListener('click', () => {
      const target = el.dataset.navHref;
      if (target) window.location.href = target;
    }));
    container.querySelectorAll('[data-period]').forEach(btn => btn.addEventListener('click', () => {
      salesPeriod = btn.dataset.period; render();
    }));
    document.getElementById('dashRefreshBtn').addEventListener('click', loadAndRender);
  }

  let rtRefreshTimer = null;
  window.addEventListener('vadhanya:notification', () => {
    if (rtRefreshTimer) return;
    rtRefreshTimer = setTimeout(async () => {
      rtRefreshTimer = null;
      const r = await API.get('/api/admin/dashboard');
      if (r.ok && r.data) { latest = r.data; render(); }
    }, 350);
  });

  loadAndRender();
})();
