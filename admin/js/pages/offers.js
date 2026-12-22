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
              <span class="badge badge-gold">${o.offer_type === 'percentage' ? UI.esc(o.value_num) + '% OFF' : o.offer_type === 'fixed' ? '₹' + UI.esc(o.value_num) + ' OFF' : 'FREE SHIPPING'}</span>
              ${UI.statusBadge(o.is_active ? 'Active' : 'Inactive')}
            </div>
            <div><h3 class="card-title">${UI.esc(o.title)}</h3><p style="font-size:0.78rem;color:var(--sage-500);margin-top:4px">${UI.esc(o.description)}</p></div>
            <div class="coupon-code-strip"><span class="coupon-code-text">${UI.esc(o.code)}</span><button class="btn btn-ghost btn-xs" data-copy="${UI.esc(o.code)}">Copy</button></div>
            <div style="font-size:0.75rem;color:var(--ink-500)">Used: <strong>${Number(o.used_count) || 0} / ${Number(o.usage_limit) || 0}</strong> · Min: ${UI.fmtINR(o.min_order_inr)}</div>
            ${canWrite ? `<div class="flex-between flex-wrap gap-6" style="padding-top:8px;border-top:1px solid var(--cream-150)">
              <label class="toggle"><input type="checkbox" class="o-tog" data-id="${o.id}" ${o.is_active ? 'checked' : ''}><span class="toggle-track"></span></label>
              <div class="flex-center gap-6">
                ${o.is_active ? `<button class="btn btn-sage btn-xs" data-push="${o.id}" title="Push to opted-in customers">${icon('bell', 'lucide-sm', 13)}Notify Opt-in</button>` : ''}
                <button class="btn btn-ghost btn-icon" data-del="${o.id}" title="Delete offer">${icon('trash', 'lucide-sm', 14)}</button>
              </div>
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
    container.querySelectorAll('[data-push]').forEach(b => b.addEventListener('click', () => {
      const offer = items.find(x => x.id === b.dataset.push);
      if (!offer) return;
      UI.confirmAction({
        title: `Notify opted-in subscribers about "${offer.code}"?`,
        message: 'Sends an in-app and Web Push offer alert ONLY to customers who explicitly opted into promotional offers.',
        confirmText: 'Send Alerts',
        async onConfirm() {
          b.disabled = true;
          let offset = 0;
          let totalSent = 0;
          let totalSkipped = 0;
          for (let guard = 0; guard < 50; guard++) {
            const r = await API.post(`/api/admin/offers/${offer.id}/notify`, { offset });
            if (!r.ok) {
              b.disabled = false;
              UI.toast(r.error || 'Could not send offer notifications.', 'danger');
              return;
            }
            totalSent += Number(r.data?.sent || 0);
            totalSkipped += Number(r.data?.skipped || 0);
            if (!r.data?.has_more || r.data?.next_offset == null) break;
            offset = r.data.next_offset;
          }
          b.disabled = false;
          UI.toast(`Offer alerts sent: ${totalSent} delivered, ${totalSkipped} skipped/already sent.`, 'success');
        }
      });
    }));
    container.querySelectorAll('.o-tog').forEach(chk => chk.addEventListener('change', async () => {
      chk.disabled = true;
      const r = await API.patch(`/api/admin/offers/${chk.dataset.id}`, { is_active: chk.checked });
      chk.disabled = false;
      if (!r.ok) { chk.checked = !chk.checked; UI.toast(r.error || 'Failed', 'danger'); }
      else UI.toast('Offer updated', 'success');
    }));
    container.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
      const offer = items.find(x => x.id === b.dataset.del);
      UI.confirmAction({
        title: `Delete coupon "${offer?.code || 'offer'}"?`,
        message: 'This permanently deletes the coupon from Supabase.',
        confirmText: 'Delete', danger: true,
        async onConfirm() {
          b.disabled = true;
          const r = await API.del(`/api/admin/offers/${b.dataset.del}`);
          if (r.ok) { UI.toast('Offer deleted', 'success'); load(); }
          else { b.disabled = false; UI.toast(r.error || 'Failed', 'danger'); }
        }
      });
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
          <div class="field"><label class="field-label">Value</label><input class="input" type="number" min="0" step="0.01" id="oVal" value="10"></div>
          <div class="field"><label class="field-label">Min Order (₹)</label><input class="input" type="number" min="0" step="0.01" id="oMin" value="599"></div>
          <div class="field"><label class="field-label">Usage Limit</label><input class="input" type="number" min="0" step="1" id="oLim" value="100"></div>
        </div>
        <div class="field"><label class="field-label">End Date (optional)</label><input class="input" type="date" id="oEnd"></div>
        <div class="field"><label class="field-label">Description</label><textarea class="textarea" id="oDesc"></textarea></div>
      </div>`,
      footer: `<button class="btn btn-secondary btn-sm" onclick="VadhanyaUI.closeModal()">Cancel</button><button class="btn btn-primary btn-sm" id="oSave">Create</button>`,
      onMount(box) {
        const saveBtn = box.querySelector('#oSave');
        saveBtn.addEventListener('click', async () => {
          const code = box.querySelector('#oCode').value.trim();
          const offerType = box.querySelector('#oType').value;
          const valRaw = box.querySelector('#oVal').value.trim();
          const minRaw = box.querySelector('#oMin').value.trim();
          const limRaw = box.querySelector('#oLim').value.trim();
          const valNum = offerType === 'free_shipping' && valRaw === '' ? 0 : Number(valRaw);
          const minNum = minRaw === '' ? 0 : Number(minRaw);
          const limNum = limRaw === '' ? 100 : Number(limRaw);
          if (!code) { UI.toast('Coupon code is required.', 'danger'); return; }
          if (offerType !== 'free_shipping' && (valRaw === '' || !Number.isFinite(valNum) || valNum <= 0)) { UI.toast('Discount value must be greater than 0 for percentage and fixed coupons.', 'danger'); return; }
          if (!Number.isFinite(valNum) || valNum < 0) { UI.toast('Offer value must be a valid non-negative number.', 'danger'); return; }
          if (offerType === 'percentage' && valNum > 100) { UI.toast('Percentage discount cannot exceed 100%.', 'danger'); return; }
          if (!Number.isFinite(minNum) || minNum < 0) { UI.toast('Minimum order must be non-negative.', 'danger'); return; }
          if (!Number.isInteger(limNum) || limNum < 0) { UI.toast('Usage limit must be a non-negative integer.', 'danger'); return; }
          saveBtn.disabled = true;
          const r = await API.post('/api/admin/offers', {
            code,
            offer_type: offerType,
            title: box.querySelector('#oTitle').value.trim(),
            value_num: valNum,
            min_order_inr: minNum,
            usage_limit: limNum,
            ends_at: box.querySelector('#oEnd').value || null,
            description: box.querySelector('#oDesc').value.trim()
          });
          if (!r.ok) { saveBtn.disabled = false; UI.toast(r.error || 'Create failed', 'danger'); return; }
          UI.closeModal(); UI.toast('Offer created', 'success'); load();
        });
      }
    });
  }

  load();
})();
