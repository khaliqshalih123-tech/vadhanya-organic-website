/* /admin/offers — Live Supabase Coupons & Promotions */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'offers', title: 'Offers & Coupons' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Offers & Coupons'); return; }

  const canWrite = ['owner', 'order_manager'].includes(admin?.role);
  let items = [];

  async function load() {
    const r = await API.get('/api/admin/offers');
    if (!r.ok) { UI.renderBackendRequired(container, 'Offers & Coupons', r.error); return; }
    items = r.data?.items || [];
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Offers &amp; Coupons</h1><p class="page-subtitle">Coupon discounts are validated exclusively server-side inside <code>create_order_atomic()</code>.</p></div>
        <div class="page-actions">${canWrite ? `<button class="btn btn-primary btn-sm" id="addOffer">${icon('plus', 'lucide-sm')}Create Offer</button>` : ''}</div>
      </div>
      <section class="grid grid-3 anim-stagger">
        ${items.length ? items.map(o => `
          <div class="coupon-card">
            <div class="flex-between">
              <span class="badge badge-gold">${o.offer_type === 'percentage' ? o.value_num + '% OFF' : o.offer_type === 'fixed' ? '₹' + o.value_num + ' OFF' : 'FREE SHIPPING'}</span>
              ${UI.statusBadge(o.is_active ? 'Active' : 'Inactive')}
            </div>
            <div><h3 class="card-title">${UI.esc(o.title)}</h3><p style="font-size:0.78rem;color:var(--sage-500);margin-top:4px">${UI.esc(o.description)}</p></div>
            <div class="coupon-code-strip"><span class="coupon-code-text">${UI.esc(o.code)}</span><button class="btn btn-ghost btn-xs" data-copy="${UI.esc(o.code)}">Copy</button></div>
            <div style="font-size:0.75rem;color:var(--ink-500)">Used: <strong>${o.used_count} / ${o.usage_limit}</strong> · Min: ${UI.fmtINR(o.min_order_inr)}</div>
            ${canWrite ? `<div class="flex-between" style="padding-top:8px;border-top:1px solid var(--cream-150)">
              <label class="toggle"><input type="checkbox" class="o-tog" data-id="${o.id}" ${o.is_active ? 'checked' : ''}><span class="toggle-track"></span></label>
              <button class="btn btn-ghost btn-icon" data-del="${o.id}">${icon('trash', 'lucide-sm', 14)}</button>
            </div>` : ''}
          </div>
        `).join('') : `<div class="card card-pad empty-state"><h4>No offers created yet</h4><p>Click Create Offer to launch a server-verified coupon.</p></div>`}
      </section>
    `;
    const add = document.getElementById('addOffer');
    if (add) add.addEventListener('click', openCreate);
    container.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => {
      navigator.clipboard?.writeText(b.dataset.copy).catch(() => {}); UI.toast(`Copied ${b.dataset.copy}`, 'success');
    }));
    container.querySelectorAll('.o-tog').forEach(chk => chk.addEventListener('change', async () => {
      const r = await API.patch(`/api/admin/offers/${chk.dataset.id}`, { is_active: chk.checked });
      if (!r.ok) { chk.checked = !chk.checked; UI.toast(r.error || 'Failed', 'danger'); }
      else UI.toast('Offer updated', 'success');
    }));
    container.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      const r = await API.del(`/api/admin/offers/${b.dataset.del}`);
      if (r.ok) { UI.toast('Offer deleted', 'success'); load(); }
      else UI.toast(r.error || 'Failed', 'danger');
    }));
  }

  function openCreate() {
    UI.openModal({
      title: 'Create Coupon Offer',
      body: `<div class="form-stack">
        <div class="form-grid-2">
          <div class="field"><label class="field-label">Code</label><input class="input" id="oCode" placeholder="HARVEST10" style="text-transform:uppercase"></div>
          <div class="field"><label class="field-label">Type</label><select class="select" id="oType"><option value="percentage">Percentage</option><option value="fixed">Fixed INR</option><option value="free_shipping">Free Shipping</option></select></div>
        </div>
        <div class="field"><label class="field-label">Title</label><input class="input" id="oTitle" placeholder="Harvest Offer"></div>
        <div class="form-grid-3">
          <div class="field"><label class="field-label">Value</label><input class="input" type="number" id="oVal" value="10"></div>
          <div class="field"><label class="field-label">Min Order (₹)</label><input class="input" type="number" id="oMin" value="599"></div>
          <div class="field"><label class="field-label">Usage Limit</label><input class="input" type="number" id="oLim" value="100"></div>
        </div>
        <div class="field"><label class="field-label">End Date (optional)</label><input class="input" type="date" id="oEnd"></div>
        <div class="field"><label class="field-label">Description</label><textarea class="textarea" id="oDesc"></textarea></div>
      </div>`,
      footer: `<button class="btn btn-secondary btn-sm" onclick="VadhanyaUI.closeModal()">Cancel</button><button class="btn btn-primary btn-sm" id="oSave">Create</button>`,
      onMount(box) {
        box.querySelector('#oSave').addEventListener('click', async () => {
          const r = await API.post('/api/admin/offers', {
            code: box.querySelector('#oCode').value.trim(),
            offer_type: box.querySelector('#oType').value,
            title: box.querySelector('#oTitle').value.trim(),
            value_num: Number(box.querySelector('#oVal').value) || 0,
            min_order_inr: Number(box.querySelector('#oMin').value) || 0,
            usage_limit: Number(box.querySelector('#oLim').value) || 100,
            ends_at: box.querySelector('#oEnd').value || null,
            description: box.querySelector('#oDesc').value.trim()
          });
          if (!r.ok) { UI.toast(r.error || 'Create failed', 'danger'); return; }
          UI.closeModal(); UI.toast('Offer created', 'success'); load();
        });
      }
    });
  }

  load();
})();
