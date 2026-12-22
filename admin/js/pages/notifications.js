/* /admin/notifications — Live Supabase Notification Center + Mobile Push + Enquiries Inbox */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'notifications', title: 'Notifications' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Notifications'); return; }

  const canSeeEnquiries = ['owner', 'support'].includes(admin?.role);
  const urlParams = new URLSearchParams(window.location.search);
  let activeTab = (urlParams.get('tab') === 'enquiries' && canSeeEnquiries) ? 'enquiries' : 'alerts';
  let items = [];
  let enquiries = [];
  let filter = 'all';

  function categoryIcon(cat) {
    if (cat === 'payment') return 'credit-card';
    if (cat === 'inventory') return 'alert-triangle';
    if (cat === 'review') return 'star';
    if (cat === 'support') return 'message-square';
    if (cat === 'promo') return 'tag';
    if (cat === 'system') return 'bell';
    return 'shopping-bag';
  }

  async function load() {
    const tasks = [API.get('/api/admin/notifications')];
    if (canSeeEnquiries) tasks.push(API.get('/api/admin/enquiries'));
    const [nRes, eRes] = await Promise.all(tasks);
    if (!nRes.ok) { UI.renderBackendRequired(container, 'Notifications', nRes.error); return; }
    items = nRes.data?.items || [];
    if (eRes && eRes.ok) enquiries = eRes.data?.items || [];
    render();
  }

  function renderEnquiries() {
    if (!enquiries.length) {
      return `<div class="empty-state"><h4>No enquiries yet</h4><p>Customer enquiries submitted on the storefront will appear here in real time.</p></div>`;
    }
    return enquiries.map(e => `
      <div class="notif-row ${e.status === 'open' ? 'unread' : ''}">
        <div class="notif-ico" style="${UI.toneBgStyle(e.status === 'open' ? 'gold' : e.status === 'replied' ? 'info' : 'leaf')}">${icon('message-square')}</div>
        <div style="flex:1;min-width:0">
          <div class="notif-row-head">
            <div class="cell-primary" style="overflow-wrap:anywhere">${UI.esc(e.enquiry_number || 'Enquiry')} — ${UI.esc(e.subject)}</div>
            <span class="cell-muted" style="white-space:nowrap">${UI.esc(UI.fmtDate(e.created_at))}</span>
          </div>
          <p class="notif-row-body" style="margin-top:4px">${UI.esc(e.message)}</p>
          <div class="cell-muted" style="margin-top:6px">
            From <strong>${UI.esc(e.name)}</strong> · <a href="mailto:${UI.esc(e.email)}" style="color:var(--forest-700)">${UI.esc(e.email)}</a>${e.phone ? ` · ${UI.esc(e.phone)}` : ''}${e.order_number ? ` · Order <strong>${UI.esc(e.order_number)}</strong>` : ''}
          </div>
          ${e.admin_note ? `<div class="cell-muted" style="margin-top:4px"><strong>Saved reply:</strong> ${UI.esc(e.admin_note)}</div>` : ''}
          <div class="flex-center flex-wrap gap-10" style="margin-top:8px">
            <span class="badge ${e.status === 'open' ? 'badge-warning' : e.status === 'replied' ? 'badge-info' : 'badge-success'}">${UI.esc(UI.titleLabel(e.status))}</span>
            <input class="input" style="height:30px;padding:4px 10px;font-size:0.76rem;max-width:260px" id="enqNote-${UI.esc(e.id)}" placeholder="Optional reply note for customer..." value="${UI.esc(e.admin_note || '')}" maxlength="400">
            ${e.status !== 'replied' ? `<button class="btn btn-sage btn-xs" data-enq-st="replied" data-enq-id="${UI.esc(e.id)}">Mark Replied</button>` : ''}
            ${e.status !== 'closed' ? `<button class="btn btn-ghost btn-xs" data-enq-st="closed" data-enq-id="${UI.esc(e.id)}">Close</button>` : ''}
          </div>
        </div>
      </div>
    `).join('');
  }

  function render() {
    const list = items.filter(n => {
      if (filter === 'unread') return !n.is_read;
      if (filter !== 'all') return n.category === filter;
      return true;
    });
    const openEnqCount = enquiries.filter(e => e.status === 'open').length;

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Notifications</h1>
          <p class="page-subtitle">Real order, payment, stock, customer registration, enquiry, and review alerts.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary btn-sm" id="nMobilePush">${icon('bell', 'lucide-sm')}Mobile Push</button>
          ${activeTab === 'alerts' ? `
            <button class="btn btn-secondary btn-sm" id="nMarkAll">${icon('check-check', 'lucide-sm')}Mark all read</button>
            <button class="btn btn-ghost btn-sm" id="nClear">${icon('trash', 'lucide-sm')}Clear read</button>
          ` : ''}
        </div>
      </div>
      <div class="card">
        <div class="card-head bordered" style="justify-content:space-between">
          <div class="seg-tabs">
            <button class="seg-tab ${activeTab === 'alerts' ? 'active' : ''}" data-ntab="alerts">Alerts (${items.length})</button>
            ${canSeeEnquiries ? `<button class="seg-tab ${activeTab === 'enquiries' ? 'active' : ''}" data-ntab="enquiries">Enquiries (${openEnqCount} open)</button>` : ''}
          </div>
          ${activeTab === 'alerts' ? `
            <div class="filter-pills">
              ${[['all', 'All'], ['unread', 'Unread'], ['order', 'Orders'], ['payment', 'Payments'], ['inventory', 'Inventory'], ['review', 'Reviews'], ['support', 'Enquiries'], ['system', 'System']].map(([k, l]) => `<button class="filter-pill ${filter === k ? 'active' : ''}" data-nf="${k}">${l}</button>`).join('')}
            </div>
          ` : ''}
        </div>
        <div>
          ${activeTab === 'enquiries' ? renderEnquiries() : (list.length ? list.map(n => {
            const meta = UI.extractOrderMeta ? UI.extractOrderMeta(n) : { orderId: n.order_id || (n.payload && n.payload.order_id) || '' };
            const oid = meta.orderId || n.order_id || (n.payload && n.payload.order_id) || '';
            const href = n.link_route === 'orders' && oid
              ? `${UI.routeHref('orders')}?order=${encodeURIComponent(oid)}`
              : (n.link_route ? UI.routeHref(n.link_route) : '');
            return `
            <div class="notif-row ${!n.is_read ? 'unread' : ''}">
              <div class="notif-ico" style="${UI.toneBgStyle(n.severity === 'danger' ? 'danger' : n.severity === 'warning' ? 'gold' : n.severity === 'success' ? 'leaf' : 'info')}">${icon(categoryIcon(n.category))}</div>
              <div style="flex:1;min-width:0">
                ${UI.renderNotifMetaHtml ? UI.renderNotifMetaHtml(meta) : ''}
                <div class="notif-row-head"><div class="cell-primary" style="overflow-wrap:anywhere;word-break:break-word;min-width:0">${UI.esc(n.title)}</div><span class="cell-muted" style="white-space:nowrap">${UI.esc(UI.fmtDate(n.created_at))}</span></div>
                <p class="notif-row-body">${UI.esc(n.body)}</p>
                <div class="flex-center flex-wrap gap-10" style="margin-top:8px">
                  ${n.category === 'support' && canSeeEnquiries ? `<button class="btn btn-sage btn-xs" data-open-enq="1">Open Enquiries</button>` : (href ? `<a class="btn btn-sage btn-xs" href="${href}">${oid && n.link_route === 'orders' ? 'View order' : 'Open ' + UI.esc(n.link_route)}</a>` : '')}
                  <button class="btn btn-ghost btn-xs" data-tr="${UI.esc(n.id)}" data-cur="${n.is_read ? '1' : '0'}">${n.is_read ? 'Mark unread' : 'Mark read'}</button>
                  <button class="btn btn-ghost btn-xs" data-del="${UI.esc(n.id)}" style="color:var(--danger-fg)">Dismiss</button>
                </div>
              </div>
            </div>
          `; }).join('') : `<div class="empty-state"><h4>All caught up</h4><p>No notifications match this filter.</p></div>`)}
        </div>
      </div>
    `;

    const mp = document.getElementById('nMobilePush');
    if (mp) mp.addEventListener('click', () => {
      if (UI.openPushModal) UI.openPushModal();
    });

    container.querySelectorAll('[data-ntab]').forEach(b => b.addEventListener('click', () => {
      activeTab = b.dataset.ntab;
      render();
    }));
    container.querySelectorAll('[data-open-enq]').forEach(b => b.addEventListener('click', () => {
      activeTab = 'enquiries';
      render();
    }));
    container.querySelectorAll('[data-nf]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.nf; render(); }));

    const ma = document.getElementById('nMarkAll');
    if (ma) ma.addEventListener('click', async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      const r = await API.post('/api/admin/notifications/mark-read', {});
      btn.disabled = false;
      if (!r.ok) { UI.toast(r.error || 'Failed to mark notifications read', 'danger'); return; }
      UI.toast('All notifications marked read', 'success');
      UI.updateNavBadges(); load();
    });
    const cl = document.getElementById('nClear');
    if (cl) cl.addEventListener('click', async (e) => {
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
    container.querySelectorAll('[data-enq-st]').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      const noteEl = document.getElementById(`enqNote-${b.dataset.enqId}`);
      const payload = { status: b.dataset.enqSt };
      if (noteEl && noteEl.value.trim()) payload.admin_note = noteEl.value.trim();
      const r = await API.patch(`/api/admin/enquiries/${b.dataset.enqId}`, payload);
      if (!r.ok) { b.disabled = false; UI.toast(r.error || 'Failed to update enquiry', 'danger'); return; }
      UI.toast(`Enquiry marked ${b.dataset.enqSt}`, 'success');
      load();
    }));
  }

  window.addEventListener('vadhanya:notification', (ev) => {
    const rec = ev.detail;
    if (!rec || !rec.id) return;
    items = [rec, ...items.filter(n => n.id !== rec.id)];
    if (rec.category === 'support' && canSeeEnquiries) load();
    else render();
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
