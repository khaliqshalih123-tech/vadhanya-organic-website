/* /admin/orders — 6-State Order Lifecycle + Separate Payment Status + RBAC + Audit Trail */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'orders', title: 'Orders' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Orders'); return; }

  const role = admin?.role || '';
  let canSeePii = ['owner', 'order_manager', 'support'].includes(role);
  const canTransition = ['owner', 'order_manager'].includes(role);
  const canNote = ['owner', 'order_manager', 'support'].includes(role);

  const LIFECYCLE = ['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'];
  const FILTER_LABELS = {
    all: 'All Orders',
    pending: 'New Orders',
    confirmed: 'Confirmed',
    processing: 'Processing',
    shipped: 'Shipped',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled'
  };
  const NEXT_ALLOWED = {
    pending: ['confirmed', 'cancelled'],
    confirmed: ['processing', 'cancelled'],
    processing: ['shipped', 'out_for_delivery', 'cancelled'],
    shipped: ['out_for_delivery', 'delivered', 'cancelled'],
    out_for_delivery: ['delivered', 'cancelled'],
    delivered: [],
    cancelled: []
  };

  let allOrders = [];
  let activeOrderId = null;
  let state = { status: 'all', payFilter: 'all', query: '', dateFrom: '', dateTo: '' };

  function isDrawerOpen() {
    return Boolean(document.querySelector('.drawer-panel.open'));
  }

  function hasActiveFilters() {
    return state.status !== 'all' || state.payFilter !== 'all' || state.query.trim() !== '' || Boolean(state.dateFrom) || Boolean(state.dateTo);
  }

  function matchesDateRange(iso) {
    if (!state.dateFrom && !state.dateTo) return true;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return false;
    if (state.dateFrom) {
      const from = new Date(state.dateFrom + 'T00:00:00');
      if (d < from) return false;
    }
    if (state.dateTo) {
      const to = new Date(state.dateTo + 'T23:59:59.999');
      if (d > to) return false;
    }
    return true;
  }

  function getFilteredList() {
    const q = state.query.trim().toLowerCase();
    return allOrders.filter(o => {
      if (state.status !== 'all' && o.status !== state.status) return false;
      if (state.payFilter !== 'all' && o.payment_status !== state.payFilter && o.payment_method !== state.payFilter) return false;
      if (!matchesDateRange(o.created_at)) return false;
      if (q) {
        const hay = [
          o.order_number,
          canSeePii ? (o.shipping_name || o.customers?.full_name || '') : '',
          canSeePii ? (o.customer_email || o.shipping_email || o.customers?.email || '') : '',
          canSeePii ? (o.shipping_phone || '') : ''
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async function load() {
    const r = await API.get('/api/admin/orders');
    if (!r.ok) { UI.renderBackendRequired(container, 'Orders', r.error); return; }
    if (typeof r.data?.can_see_pii === 'boolean') canSeePii = r.data.can_see_pii;
    allOrders = Array.isArray(r.data?.items) ? r.data.items : [];
    render();
    if (activeOrderId && isDrawerOpen()) {
      if (allOrders.some(x => x.id === activeOrderId)) {
        openDrawer(activeOrderId);
      } else {
        activeOrderId = null;
        UI.closeDrawer();
      }
    }
  }

  function render() {
    const list = getFilteredList();

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Order Management</h1>
          <p class="page-subtitle">Lifecycle: Pending → Confirmed → Processing → Shipped → Delivered (or Cancelled with atomic restock). Payment status is tracked separately.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-sm" id="ordRefresh">${icon('refresh-cw', 'lucide-sm')}Refresh</button>
          <button class="btn btn-secondary btn-sm" id="ordExport">${icon('download', 'lucide-sm')}Export CSV</button>
        </div>
      </div>

      ${!canSeePii ? `<div class="notice info" style="margin-bottom:14px">${icon('shield', 'lucide-sm')}<span>Customer contact &amp; shipping details are hidden for the <strong>${UI.esc(UI.titleLabel(role))}</strong> role.</span></div>` : ''}

      <div class="card">
        <div class="card-head bordered">
          <div class="filter-pills">
            ${['all', ...LIFECYCLE].map(s => {
              const cnt = s === 'all' ? allOrders.length : allOrders.filter(o => o.status === s).length;
              return `<button class="filter-pill ${state.status === s ? 'active' : ''}" data-st="${s}">${UI.esc(FILTER_LABELS[s] || UI.titleLabel(s))}<span class="pill-count">${cnt}</span></button>`;
            }).join('')}
          </div>
        </div>
        <div class="toolbar" style="flex-wrap:wrap;gap:10px">
          <div class="input-search" style="flex:1;min-width:220px">${icon('search', 'lucide-sm')}<input type="text" id="ordSearch" placeholder="${canSeePii ? 'Search order #, name, email, or phone...' : 'Search order #...'}" value="${UI.esc(state.query)}"></div>
          <select class="select select-sm" id="ordPaySel">
            <option value="all">All Payments</option>
            <option value="cod" ${state.payFilter === 'cod' ? 'selected' : ''}>Method: COD</option>
            <option value="upi_manual" ${state.payFilter === 'upi_manual' ? 'selected' : ''}>Method: Manual UPI</option>
            <option value="submitted" ${state.payFilter === 'submitted' ? 'selected' : ''}>UPI Submitted (Review)</option>
            <option value="verified" ${state.payFilter === 'verified' ? 'selected' : ''}>UPI Verified</option>
            <option value="cod_pending" ${state.payFilter === 'cod_pending' ? 'selected' : ''}>COD Pending</option>
            <option value="cod_collected" ${state.payFilter === 'cod_collected' ? 'selected' : ''}>COD Collected</option>
            <option value="rejected" ${state.payFilter === 'rejected' ? 'selected' : ''}>Payment Rejected</option>
            <option value="refunded" ${state.payFilter === 'refunded' ? 'selected' : ''}>Refunded</option>
          </select>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <input type="date" class="input" id="ordDateFrom" aria-label="From date" value="${UI.esc(state.dateFrom)}" style="height:34px;padding:4px 10px;width:auto;font-size:0.8rem">
            <span class="cell-muted" style="margin:0">to</span>
            <input type="date" class="input" id="ordDateTo" aria-label="To date" value="${UI.esc(state.dateTo)}" style="height:34px;padding:4px 10px;width:auto;font-size:0.8rem">
            ${hasActiveFilters() ? `<button class="btn btn-ghost btn-xs" id="ordClearFilters">Clear</button>` : ''}
          </div>
        </div>
        <div class="table-wrap">
          <table class="admin-table">
            <thead><tr><th>Order #</th><th>Customer</th><th>Order Status</th><th>Method</th><th>Payment Status</th><th class="text-right">Total</th><th class="text-right">Action</th></tr></thead>
            <tbody>
              ${list.length ? list.map(o => {
                const email = o.customer_email || o.shipping_email || o.customers?.email || '';
                return `
                <tr class="clickable" data-oid="${UI.esc(o.id)}">
                  <td class="cell-mono" style="white-space:nowrap">${UI.esc(o.order_number)}</td>
                  <td>
                    ${canSeePii
                      ? `<div class="cell-primary">${UI.esc(o.shipping_name || o.customers?.full_name || '—')}</div>
                         <div class="cell-muted">${UI.esc(o.shipping_phone || '—')}${email ? ' · ' + UI.esc(email) : ''} · ${UI.esc(UI.fmtDate(o.created_at))}</div>`
                      : `<div class="cell-primary" style="color:var(--ink-400)">Restricted (inventory role)</div>
                         <div class="cell-muted">${UI.esc(UI.fmtDate(o.created_at))}</div>`}
                  </td>
                  <td>${UI.statusBadge(o.status)}</td>
                  <td><span class="badge badge-forest">${UI.esc(UI.titleLabel(o.payment_method))}</span></td>
                  <td>${UI.statusBadge(o.payment_status)}</td>
                  <td class="text-right cell-mono">${UI.fmtINR(o.total_inr)}</td>
                  <td class="text-right"><button class="btn btn-secondary btn-xs">${icon('eye', 'lucide-sm', 13)}Inspect</button></td>
                </tr>
              `;
              }).join('') : `<tr><td colspan="7"><div class="empty-state"><h4>No matching orders</h4><p>${hasActiveFilters() ? 'Try clearing or widening your search and date filters.' : 'Real storefront orders will appear here automatically.'}</p></div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => { state.status = b.dataset.st; render(); }));
    document.getElementById('ordSearch').addEventListener('input', (e) => {
      const pos = e.target.selectionStart; state.query = e.target.value; render(); UI.refocus('ordSearch', pos);
    });
    document.getElementById('ordPaySel').addEventListener('change', (e) => { state.payFilter = e.target.value; render(); });
    document.getElementById('ordDateFrom').addEventListener('change', (e) => { state.dateFrom = e.target.value; render(); });
    document.getElementById('ordDateTo').addEventListener('change', (e) => { state.dateTo = e.target.value; render(); });
    const clearBtn = document.getElementById('ordClearFilters');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        state = { status: 'all', payFilter: 'all', query: '', dateFrom: '', dateTo: '' };
        render();
      });
    }
    document.getElementById('ordRefresh').addEventListener('click', load);
    document.getElementById('ordExport').addEventListener('click', () => {
      if (canSeePii) {
        UI.exportCSV(
          'vadhanya-orders.csv',
          ['Order #', 'Customer', 'Phone', 'Email', 'Order Status', 'Payment Method', 'Payment Status', 'Total INR', 'Created At'],
          list.map(o => [o.order_number, o.shipping_name, o.shipping_phone, o.customer_email || o.shipping_email || o.customers?.email || '', o.status, o.payment_method, o.payment_status, o.total_inr, o.created_at])
        );
      } else {
        UI.exportCSV(
          'vadhanya-orders.csv',
          ['Order #', 'Order Status', 'Payment Method', 'Payment Status', 'Total INR', 'Created At'],
          list.map(o => [o.order_number, o.status, o.payment_method, o.payment_status, o.total_inr, o.created_at])
        );
      }
    });
    container.querySelectorAll('[data-oid]').forEach(tr => tr.addEventListener('click', () => openDrawer(tr.dataset.oid)));
  }

  function openDrawer(id) {
    const o = allOrders.find(x => x.id === id);
    if (!o) return;
    activeOrderId = o.id;
    const steps = ['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered'];
    const curIdx = steps.indexOf(o.status);
    const nextOpts = NEXT_ALLOWED[o.status] || [];
    const pay = Array.isArray(o.payments) ? o.payments[0] : o.payments;
    const hist = [...(o.order_status_history || [])].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const email = o.customer_email || o.shipping_email || o.customers?.email || '';

    UI.openDrawer({
      title: `Order ${o.order_number}`,
      subtitle: UI.fmtDate(o.created_at),
      body: `
        <div class="flex-between flex-wrap">
          <div class="flex-center gap-6"><span class="cell-muted" style="margin:0">Order:</span>${UI.statusBadge(o.status)}</div>
          <div class="flex-center gap-6"><span class="cell-muted" style="margin:0">Payment:</span>${UI.statusBadge(o.payment_status)}</div>
        </div>

        ${o.status !== 'cancelled' ? `
          <div class="detail-box">
            <div class="detail-box-title">Order Lifecycle</div>
            <div class="stepper">
              ${steps.map((s, i) => `
                <div class="step ${i < curIdx ? 'done' : ''} ${i === curIdx ? 'current' : ''}">
                  <div class="step-dot">${i < curIdx ? icon('check', 'lucide-sm', 12) : i + 1}</div>
                  <div class="step-lbl">${UI.titleLabel(s)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : `<div class="notice danger">${icon('ban', 'lucide-sm')}<span>Order cancelled — inventory quantities were restored atomically.</span></div>`}

        ${nextOpts.length ? (canTransition ? `
          <div class="detail-box">
            <div class="detail-box-title">Advance Order Status (Atomic Server Transition)</div>
            <div class="form-stack">
              <input class="input" id="ordTransNote" placeholder="Optional customer-visible note (e.g. dispatch update, cancellation reason)">
              <div class="flex-center gap-10 flex-wrap">
                ${nextOpts.map(ns => `<button class="btn ${ns === 'cancelled' ? 'btn-danger' : 'btn-primary'} btn-sm" data-next="${ns}">${ns === 'cancelled' ? 'Cancel Order & Restock' : 'Mark ' + UI.titleLabel(ns)}</button>`).join('')}
              </div>
            </div>
          </div>
        ` : `<div class="notice info">${icon('lock', 'lucide-sm')}<span>Status transitions require <strong>Owner</strong> or <strong>Order Manager</strong> role.</span></div>`) : ''}

        <div class="detail-box">
          <div class="detail-box-title">Payment Record (${UI.esc(UI.titleLabel(o.payment_method))})</div>
          <div class="kv-row"><span class="kv-k">Payment Status</span>${UI.statusBadge(o.payment_status)}</div>
          ${canSeePii && pay?.payment_reference ? `<div class="kv-row"><span class="kv-k">UPI Reference / UTR</span><span class="kv-v tabular">${UI.esc(pay.payment_reference)}</span></div>` : ''}
          ${pay?.submitted_at ? `<div class="kv-row"><span class="kv-k">Submitted At</span><span class="kv-v">${UI.esc(UI.fmtDate(pay.submitted_at))}</span></div>` : ''}
          ${pay?.verified_at ? `<div class="kv-row"><span class="kv-k">Verified At</span><span class="kv-v">${UI.esc(UI.fmtDate(pay.verified_at))}</span></div>` : ''}
          ${canSeePii ? `<a class="btn btn-sage btn-xs" style="margin-top:8px" href="${UI.routeHref('payments')}">Open Payments Verification →</a>` : ''}
        </div>

        <div class="detail-box">
          <div class="detail-box-title">Shipping Details</div>
          ${canSeePii ? `
            <div class="kv-row"><span class="kv-k">Name</span><span class="kv-v">${UI.esc(o.shipping_name || o.customers?.full_name || '—')}</span></div>
            <div class="kv-row"><span class="kv-k">Phone</span><span class="kv-v">${UI.esc(o.shipping_phone || '—')}</span></div>
            ${email ? `<div class="kv-row"><span class="kv-k">Email</span><span class="kv-v">${UI.esc(email)}</span></div>` : ''}
            <div class="kv-row"><span class="kv-k">Address</span><span class="kv-v" style="max-width:260px">${UI.esc([o.shipping_address, o.shipping_city, o.shipping_state, o.shipping_pincode].filter(Boolean).join(', ') || '—')}</span></div>
          ` : `<p class="cell-muted" style="margin:0">Restricted (inventory role) — customer contact and address details are protected.</p>`}
        </div>

        <div class="detail-box">
          <div class="detail-box-title">Items (Server-Verified Prices)</div>
          ${(o.order_items || []).map(it => `<div class="kv-row"><span class="kv-k">${UI.esc(it.product_name_snapshot)} × ${Number(it.quantity) || 0}</span><span class="kv-v tabular">${UI.fmtINR(it.line_total_inr)}</span></div>`).join('')}
          <div class="kv-row"><span class="kv-k">Subtotal / Discount / Shipping</span><span class="kv-v tabular">${UI.fmtINR(o.subtotal_inr)} / −${UI.fmtINR(o.discount_inr)} / ${UI.fmtINR(o.shipping_inr)}</span></div>
          <div class="kv-row"><strong>Total</strong><strong class="tabular">${UI.fmtINR(o.total_inr)}</strong></div>
        </div>

        ${canNote ? `
          <div class="detail-box">
            <div class="detail-box-title">Internal Admin Note</div>
            <textarea class="textarea" id="ordNoteBox">${UI.esc(o.admin_note || '')}</textarea>
            <button class="btn btn-sage btn-xs" style="margin-top:8px" id="ordSaveNote">Save Note</button>
          </div>
        ` : ''}

        ${hist.length ? `<div class="detail-box"><div class="detail-box-title">Status Audit Trail</div>
          ${hist.map(h => `
            <div class="kv-row" style="align-items:flex-start">
              <div style="min-width:0">
                <div class="kv-k" style="color:var(--forest-900);font-weight:600">${UI.esc(h.from_status ? UI.titleLabel(h.from_status) + ' → ' : '')}${UI.esc(UI.titleLabel(h.to_status))}</div>
                <div class="cell-muted" style="margin:2px 0 0">${UI.esc(h.actor_name || 'System')}${h.actor_role ? ` (${UI.esc(UI.titleLabel(h.actor_role))})` : ''}</div>
                ${h.note ? `<div class="cell-muted" style="margin:2px 0 0;color:var(--ink-700)">Note: ${UI.esc(h.note)}</div>` : ''}
              </div>
              <span class="cell-muted" style="margin:0;white-space:nowrap">${UI.esc(UI.fmtDate(h.created_at))}</span>
            </div>
          `).join('')}
        </div>` : ''}
      `,
      onMount(panel) {
        panel.querySelectorAll('[data-next]').forEach(btn => btn.addEventListener('click', async () => {
          const next = btn.dataset.next;
          const note = panel.querySelector('#ordTransNote')?.value.trim() || '';
          const allTransBtns = [...panel.querySelectorAll('[data-next]')];
          allTransBtns.forEach(b => { b.disabled = true; });
          const r = await API.post(`/api/admin/orders/${o.id}/status`, { status: next, note });
          if (!r.ok) {
            UI.toast(r.error || 'Could not update order status', 'danger');
            allTransBtns.forEach(b => { b.disabled = false; });
            return;
          }
          UI.toast(`Order ${o.order_number} moved to ${UI.titleLabel(next)}`, 'success', {
            orderNumber: o.order_number,
            status: next
          });
          if (r.data && r.data.item) {
            allOrders = allOrders.map(x => x.id === o.id ? r.data.item : x);
            render();
            UI.updateNavBadges();
            openDrawer(o.id);
          } else {
            await load();
            UI.updateNavBadges();
            if (allOrders.some(x => x.id === o.id)) openDrawer(o.id);
          }
        }));
        const saveNoteBtn = panel.querySelector('#ordSaveNote');
        if (saveNoteBtn) {
          saveNoteBtn.addEventListener('click', async () => {
            const note = panel.querySelector('#ordNoteBox').value.trim();
            saveNoteBtn.disabled = true;
            const r = await API.patch(`/api/admin/orders/${o.id}/note`, { note });
            saveNoteBtn.disabled = false;
            if (r.ok) {
              o.admin_note = note;
              UI.toast('Admin note saved', 'success');
            } else {
              UI.toast(r.error || 'Failed to save note', 'danger');
            }
          });
        }
        const closeBtn = panel.querySelector('#drawerCloseBtn');
        if (closeBtn) {
          closeBtn.addEventListener('click', () => { activeOrderId = null; });
        }
      }
    });
  }

  let focusedOnce = false;
  const focusOrderId = new URLSearchParams(window.location.search).get('order') || '';

  async function initOrders() {
    await load();
    if (focusOrderId && !focusedOnce) {
      focusedOnce = true;
      if (allOrders.some(o => o.id === focusOrderId)) {
        openDrawer(focusOrderId);
      }
    }
  }

  window.addEventListener('vadhanya:notification', (ev) => {
    const rec = ev.detail;
    if (rec && (rec.category === 'order' || rec.category === 'payment')) {
      load();
    }
  });
  window.addEventListener('vadhanya:notification-sync', () => {
    load();
  });

  initOrders();
})();
