/* /admin/payments — Manual UPI Verification & COD Tracking (NO Razorpay / NO Stripe) */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'payments', title: 'Payments' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Payments'); return; }

  let items = [];
  let payCfg = {};
  let filter = 'all';
  let query = '';
  const canVerify = ['owner', 'order_manager'].includes(admin?.role);

  async function load() {
    const r = await API.get('/api/admin/payments');
    if (!r.ok) { UI.renderBackendRequired(container, 'Payments', r.error); return; }
    items = r.data?.items || [];
    payCfg = r.data?.config || {};
    render();
  }

  function render() {
    const q = query.trim().toLowerCase();
    const list = items.filter(p => {
      if (filter !== 'all' && p.status !== filter) return false;
      const ordNum = p.orders?.order_number || '';
      const cust = p.orders?.shipping_name || '';
      if (q && !(ordNum.toLowerCase().includes(q) || cust.toLowerCase().includes(q) || String(p.payment_reference || '').toLowerCase().includes(q))) return false;
      return true;
    });

    const verifiedTotal = items.filter(p => p.status === 'verified' || p.status === 'cod_collected').reduce((s, p) => s + Number(p.amount_inr || 0), 0);
    const submittedCount = items.filter(p => p.status === 'submitted').length;
    const codPending = items.filter(p => p.status === 'cod_pending').reduce((s, p) => s + Number(p.amount_inr || 0), 0);
    const awaitingUpiAmt = items.filter(p => p.status === 'pending' || p.status === 'submitted').reduce((s, p) => s + Number(p.amount_inr || 0), 0);

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Manual UPI &amp; COD Payments</h1>
          <p class="page-subtitle">No paid gateway (Razorpay/Stripe) is used. Manual UPI payments remain unverified until explicitly approved by an authorized administrator.</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary btn-sm" href="${UI.routeHref('settings')}">${icon('settings', 'lucide-sm')}Configure UPI ID &amp; QR</a>
          <button class="btn btn-secondary btn-sm" id="payRefresh">${icon('refresh-cw', 'lucide-sm')}Refresh</button>
        </div>
      </div>

      ${!payCfg.upi_enabled ? `
        <div class="notice gold mb-20">${icon('info', 'lucide-sm')}<span>Manual UPI is currently disabled or missing a UPI ID. Configure it in <a class="link-accent" href="${UI.routeHref('settings')}">Settings → Payments (UPI &amp; COD)</a>.</span></div>
      ` : ''}

      <section class="grid grid-kpi-4 mb-20 anim-stagger">
        <div class="kpi-card gold-accent"><div class="kpi-top"><div><div class="kpi-label">Awaiting Verification</div><div class="kpi-value tabular">${submittedCount}</div></div><div class="kpi-icon gold">${icon('clock')}</div></div><div class="kpi-subnote">Customer UTR submitted</div></div>
        <div class="kpi-card"><div class="kpi-top"><div><div class="kpi-label">Verified / Collected</div><div class="kpi-value tabular">${UI.fmtINR(verifiedTotal)}</div></div><div class="kpi-icon leaf">${icon('check-circle')}</div></div><div class="kpi-subnote">Admin-verified UPI + COD</div></div>
        <div class="kpi-card"><div class="kpi-top"><div><div class="kpi-label">Pending Manual UPI</div><div class="kpi-value tabular">${UI.fmtINR(awaitingUpiAmt)}</div></div><div class="kpi-icon info">${icon('wallet')}</div></div><div class="kpi-subnote">Not counted as verified</div></div>
        <div class="kpi-card"><div class="kpi-top"><div><div class="kpi-label">COD Pending</div><div class="kpi-value tabular">${UI.fmtINR(codPending)}</div></div><div class="kpi-icon forest">${icon('truck')}</div></div><div class="kpi-subnote">Collect upon delivery</div></div>
      </section>

      <div class="card">
        <div class="card-head bordered">
          <div class="filter-pills">
            ${['all', 'submitted', 'pending', 'verified', 'rejected', 'cod_pending', 'cod_collected', 'refunded'].map(s => {
              const cnt = s === 'all' ? items.length : items.filter(p => p.status === s).length;
              return `<button class="filter-pill ${filter === s ? 'active' : ''}" data-pf="${s}">${s === 'all' ? 'All' : UI.titleLabel(s)}<span class="pill-count">${cnt}</span></button>`;
            }).join('')}
          </div>
        </div>
        <div class="toolbar">
          <div class="input-search">${icon('search', 'lucide-sm')}<input type="text" id="paySearch" placeholder="Search order #, customer, or UTR reference..." value="${UI.esc(query)}"></div>
        </div>
        <div class="table-wrap">
          <table class="admin-table">
            <thead><tr><th>Order #</th><th>Customer</th><th>Method</th><th>Payment Reference / UTR</th><th>Payment Status</th><th>Order Status</th><th class="text-right">Amount</th><th class="text-right">Action</th></tr></thead>
            <tbody>
              ${list.length ? list.map(p => `
                <tr class="clickable" data-pid="${p.id}">
                  <td class="cell-mono">${UI.esc(p.orders?.order_number || '—')}</td>
                  <td>${UI.esc(p.orders?.shipping_name || '—')}</td>
                  <td><span class="badge badge-forest">${UI.esc(UI.titleLabel(p.method))}</span></td>
                  <td class="cell-mono" style="font-size:0.78rem">${UI.esc(p.payment_reference || 'Not submitted')}</td>
                  <td>${UI.statusBadge(p.status)}</td>
                  <td>${UI.statusBadge(p.orders?.status || 'pending')}</td>
                  <td class="text-right cell-mono">${UI.fmtINR(p.amount_inr)}</td>
                  <td class="text-right"><button class="btn btn-secondary btn-xs">Review</button></td>
                </tr>
              `).join('') : `<tr><td colspan="8"><div class="empty-state"><h4>No payment records</h4><p>Real COD and Manual UPI payment rows appear here when orders are placed.</p></div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-pf]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.pf; render(); }));
    document.getElementById('paySearch').addEventListener('input', (e) => {
      const pos = e.target.selectionStart; query = e.target.value; render(); UI.refocus('paySearch', pos);
    });
    document.getElementById('payRefresh').addEventListener('click', load);
    container.querySelectorAll('[data-pid]').forEach(tr => tr.addEventListener('click', () => openVerifyDrawer(tr.dataset.pid)));
  }

  function openVerifyDrawer(id) {
    const p = items.find(x => x.id === id);
    if (!p) return;
    UI.openDrawer({
      title: `Payment — ${p.orders?.order_number || p.id.slice(0, 8)}`,
      subtitle: `${UI.titleLabel(p.method)} · ${UI.fmtINR(p.amount_inr)}`,
      body: `
        <div class="detail-box">
          <div class="detail-box-title">Payment Details</div>
          <div class="kv-row"><span class="kv-k">Status</span>${UI.statusBadge(p.status)}</div>
          <div class="kv-row"><span class="kv-k">Customer</span><span class="kv-v">${UI.esc(p.orders?.shipping_name || '—')} (${UI.esc(p.orders?.shipping_phone || '')})</span></div>
          <div class="kv-row"><span class="kv-k">Method</span><span class="kv-v">${UI.esc(UI.titleLabel(p.method))}</span></div>
          <div class="kv-row"><span class="kv-k">Amount</span><span class="kv-v tabular">${UI.fmtINR(p.amount_inr)}</span></div>
          ${p.upi_id_snapshot ? `<div class="kv-row"><span class="kv-k">UPI ID Used</span><span class="kv-v">${UI.esc(p.upi_id_snapshot)}</span></div>` : ''}
          <div class="kv-row"><span class="kv-k">UTR / Reference</span><span class="kv-v tabular">${UI.esc(p.payment_reference || 'Not submitted yet')}</span></div>
          ${p.submitted_at ? `<div class="kv-row"><span class="kv-k">Submitted At</span><span class="kv-v">${UI.esc(UI.fmtDate(p.submitted_at))}</span></div>` : ''}
          ${p.verified_at ? `<div class="kv-row"><span class="kv-k">Verified / Updated</span><span class="kv-v">${UI.esc(UI.fmtDate(p.verified_at))}</span></div>` : ''}
          ${p.verification_note ? `<div class="kv-row"><span class="kv-k">Admin Note</span><span class="kv-v">${UI.esc(p.verification_note)}</span></div>` : ''}
        </div>

        ${canVerify ? `
          <div class="detail-box">
            <div class="detail-box-title">Authorized Verification Action</div>
            <p class="cell-muted" style="margin-bottom:10px">Verify only AFTER confirming the exact INR amount in your bank/UPI statement.</p>
            <textarea class="textarea" id="verNote" placeholder="Verification note (e.g. Matched HDFC bank statement)...">${UI.esc(p.verification_note || '')}</textarea>
            <div class="flex-center flex-wrap gap-10" style="margin-top:12px">
              ${p.method === 'upi_manual' && p.payment_reference && ['submitted', 'rejected'].includes(p.status) ? `<button class="btn btn-primary btn-sm" data-va="verify">${icon('check-circle', 'lucide-sm')}Verify UPI Payment</button>` : ''}
              ${p.method === 'upi_manual' && ['pending', 'submitted'].includes(p.status) ? `<button class="btn btn-danger btn-sm" data-va="reject">${icon('x', 'lucide-sm')}Reject Reference</button>` : ''}
              ${p.method === 'cod' && p.status === 'cod_pending' ? `<button class="btn btn-primary btn-sm" data-va="collect_cod">${icon('check', 'lucide-sm')}Mark COD Collected</button>` : ''}
              ${(p.status === 'verified' || p.status === 'cod_collected') ? `<button class="btn btn-danger btn-sm" data-va="refund">Record Refund</button>` : ''}
            </div>
          </div>
        ` : `<div class="notice gold">${icon('lock', 'lucide-sm')}<span>Only Owner or Order Manager roles can verify or reject payments.</span></div>`}
      `,
      onMount(panel) {
        const allVaBtns = [...panel.querySelectorAll('[data-va]')];
        allVaBtns.forEach(btn => btn.addEventListener('click', async () => {
          const action = btn.dataset.va;
          const note = panel.querySelector('#verNote')?.value.trim() || '';
          allVaBtns.forEach(b => { b.disabled = true; });
          const r = await API.post(`/api/admin/payments/${p.id}/verify`, { action, note });
          if (!r.ok) {
            UI.toast(r.error || 'Action failed', 'danger');
            allVaBtns.forEach(b => { b.disabled = false; });
            return;
          }
          UI.toast(`Payment updated: ${UI.titleLabel(r.data.result.payment_status)}`, 'success');
          UI.closeDrawer();
          UI.updateNavBadges();
          load();
        }));
      }
    });
  }

  load();
})();
