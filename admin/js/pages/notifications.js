/* /admin/notifications — Live Supabase Notification Center */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'notifications', title: 'Notifications' });
  if (!shell) return;
  const { container, configured } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Notifications'); return; }

  let items = [];
  let filter = 'all';

  async function load() {
    const r = await API.get('/api/admin/notifications');
    if (!r.ok) { UI.renderBackendRequired(container, 'Notifications', r.error); return; }
    items = r.data?.items || [];
    render();
  }

  function render() {
    const list = items.filter(n => {
      if (filter === 'unread') return !n.is_read;
      if (filter !== 'all') return n.category === filter;
      return true;
    });
    container.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Notifications</h1><p class="page-subtitle">Real order, manual UPI submission, inventory, and review alerts from Supabase.</p></div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-sm" id="nMarkAll">${icon('check-check', 'lucide-sm')}Mark all read</button>
          <button class="btn btn-ghost btn-sm" id="nClear">${icon('trash', 'lucide-sm')}Clear read</button>
        </div>
      </div>
      <div class="card">
        <div class="card-head bordered">
          <div class="filter-pills">
            ${[['all', 'All'], ['unread', 'Unread'], ['order', 'Orders'], ['payment', 'Payments'], ['inventory', 'Inventory'], ['review', 'Reviews']].map(([k, l]) => `<button class="filter-pill ${filter === k ? 'active' : ''}" data-nf="${k}">${l}</button>`).join('')}
          </div>
        </div>
        <div>
          ${list.length ? list.map(n => {
            const oid = n.order_id || (n.payload && n.payload.order_id) || '';
            const href = n.link_route === 'orders' && oid
              ? `${UI.routeHref('orders')}?order=${encodeURIComponent(oid)}`
              : (n.link_route ? UI.routeHref(n.link_route) : '');
            return `
            <div class="notif-row ${!n.is_read ? 'unread' : ''}">
              <div class="notif-ico" style="${UI.toneBgStyle(n.severity === 'danger' ? 'danger' : n.severity === 'warning' ? 'gold' : n.severity === 'success' ? 'leaf' : 'info')}">${icon(n.category === 'payment' ? 'credit-card' : n.category === 'inventory' ? 'alert-triangle' : n.category === 'review' ? 'star' : 'shopping-bag')}</div>
              <div style="flex:1;min-width:0">
                <div class="flex-between"><div class="cell-primary">${UI.esc(n.title)}</div><span class="cell-muted">${UI.esc(UI.fmtDate(n.created_at))}</span></div>
                <p style="font-size:0.82rem;color:var(--ink-500);margin-top:3px">${UI.esc(n.body)}</p>
                <div class="flex-center gap-10" style="margin-top:8px">
                  ${href ? `<a class="btn btn-sage btn-xs" href="${href}">${oid && n.link_route === 'orders' ? 'View order' : 'Open ' + UI.esc(n.link_route)}</a>` : ''}
                  <button class="btn btn-ghost btn-xs" data-tr="${n.id}" data-cur="${n.is_read ? '1' : '0'}">${n.is_read ? 'Mark unread' : 'Mark read'}</button>
                  <button class="btn btn-ghost btn-xs" data-del="${n.id}" style="color:var(--danger-fg)">Dismiss</button>
                </div>
              </div>
            </div>
          `; }).join('') : `<div class="empty-state"><h4>All caught up</h4><p>No notifications match this filter.</p></div>`}
        </div>
      </div>
    `;
    container.querySelectorAll('[data-nf]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.nf; render(); }));
    document.getElementById('nMarkAll').addEventListener('click', async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      const r = await API.post('/api/admin/notifications/mark-read', {});
      btn.disabled = false;
      if (!r.ok) { UI.toast(r.error || 'Failed to mark notifications read', 'danger'); return; }
      UI.toast('All notifications marked read', 'success');
      UI.updateNavBadges(); load();
    });
    document.getElementById('nClear').addEventListener('click', async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      const r = await API.del('/api/admin/notifications/clear-read');
      btn.disabled = false;
      if (!r.ok) { UI.toast(r.error || 'Failed to clear read notifications', 'danger'); return; }
      UI.toast('Cleared read notifications', 'success');
      UI.updateNavBadges(); load();
    });
    container.querySelectorAll('[data-tr]').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      const r = await API.post('/api/admin/notifications/mark-read', { id: b.dataset.tr, is_read: b.dataset.cur !== '1' });
      if (!r.ok) { b.disabled = false; UI.toast(r.error || 'Failed to update notification', 'danger'); return; }
      UI.updateNavBadges(); load();
    }));
    container.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      const r = await API.del(`/api/admin/notifications/${b.dataset.del}`);
      if (!r.ok) { b.disabled = false; UI.toast(r.error || 'Failed to dismiss notification', 'danger'); return; }
      UI.updateNavBadges(); load();
    }));
  }

  window.addEventListener('vadhanya:notification', (ev) => {
    const rec = ev.detail;
    if (!rec || !rec.id) return;
    items = [rec, ...items.filter(n => n.id !== rec.id)];
    render();
  });

  window.addEventListener('vadhanya:notification-update', (ev) => {
    const rec = ev.detail;
    if (!rec || !rec.id) return;
    items = items.map(n => n.id === rec.id ? { ...n, ...rec } : n);
    render();
  });

  window.addEventListener('vadhanya:notification-sync', load);

  load();
})();
