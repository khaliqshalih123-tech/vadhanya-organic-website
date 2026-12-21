/* /admin/reviews — Live Supabase Review Moderation */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'reviews', title: 'Reviews' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Reviews'); return; }

  const canMod = ['owner', 'support'].includes(admin?.role);
  let items = [];
  let filter = 'all';

  async function load() {
    const r = await API.get('/api/admin/reviews');
    if (!r.ok) { UI.renderBackendRequired(container, 'Reviews', r.error); return; }
    items = r.data?.items || [];
    render();
  }

  function render() {
    const list = items.filter(r => filter === 'all' || r.status === filter);
    container.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">Reviews &amp; Moderation</h1><p class="page-subtitle">Approve, hide, or reply to real customer reviews stored in Supabase.</p></div></div>
      <div class="card">
        <div class="card-head bordered">
          <div class="filter-pills">
            ${['all', 'pending', 'published', 'hidden'].map(s => `<button class="filter-pill ${filter === s ? 'active' : ''}" data-rs="${s}">${s === 'all' ? 'All' : UI.titleLabel(s)}<span class="pill-count">${s === 'all' ? items.length : items.filter(r => r.status === s).length}</span></button>`).join('')}
          </div>
        </div>
        <div style="padding:18px;display:flex;flex-direction:column;gap:14px">
          ${list.length ? list.map(r => `
            <div class="review-card">
              <div class="flex-between flex-wrap">
                <div><div class="cell-primary">${UI.esc(r.author_name)} ${r.city ? '· ' + UI.esc(r.city) : ''}</div><div class="cell-muted">${r.rating}/5 ★ · ${UI.esc(UI.fmtDate(r.created_at))}</div></div>
                <div class="flex-center gap-6">${r.products?.name ? `<span class="badge badge-forest">${UI.esc(r.products.name)}</span>` : ''}${UI.statusBadge(r.status)}</div>
              </div>
              <div><strong>${UI.esc(r.title)}</strong><p style="font-size:0.83rem;margin-top:4px">${UI.esc(r.body)}</p></div>
              ${r.admin_reply ? `<div class="reply-box"><strong>Vadhanya Reply:</strong> ${UI.esc(r.admin_reply)}</div>` : ''}
              ${canMod ? `<div class="flex-center gap-6">
                ${r.status !== 'published' ? `<button class="btn btn-sage btn-xs" data-st="published" data-id="${r.id}">Approve</button>` : ''}
                ${r.status !== 'hidden' ? `<button class="btn btn-secondary btn-xs" data-st="hidden" data-id="${r.id}">Hide</button>` : ''}
                <button class="btn btn-secondary btn-xs" data-rep="${r.id}">${r.admin_reply ? 'Edit Reply' : 'Reply'}</button>
              </div>` : ''}
            </div>
          `).join('') : `<div class="empty-state"><h4>No reviews yet</h4><p>Customer reviews will appear here for moderation.</p></div>`}
        </div>
      </div>
    `;
    container.querySelectorAll('[data-rs]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.rs; render(); }));
    container.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      const r = await API.patch(`/api/admin/reviews/${b.dataset.id}`, { status: b.dataset.st });
      if (r.ok) { UI.toast('Review updated', 'success'); load(); }
      else { b.disabled = false; UI.toast(r.error || 'Failed', 'danger'); }
    }));
    container.querySelectorAll('[data-rep]').forEach(b => b.addEventListener('click', () => {
      const rev = items.find(x => x.id === b.dataset.rep);
      if (!rev) return;
      UI.openModal({
        title: `Reply to ${rev.author_name}`,
        body: `<textarea class="textarea" id="repTxt">${UI.esc(rev.admin_reply || '')}</textarea>`,
        footer: `<button class="btn btn-secondary btn-sm" onclick="VadhanyaUI.closeModal()">Cancel</button><button class="btn btn-primary btn-sm" id="repSave">Save</button>`,
        onMount(box) {
          const saveBtn = box.querySelector('#repSave');
          saveBtn.addEventListener('click', async () => {
            saveBtn.disabled = true;
            const r = await API.patch(`/api/admin/reviews/${rev.id}`, { admin_reply: box.querySelector('#repTxt').value.trim() });
            if (r.ok) { UI.closeModal(); UI.toast('Reply saved', 'success'); load(); }
            else { saveBtn.disabled = false; UI.toast(r.error || 'Failed', 'danger'); }
          });
        }
      });
    }));
  }

  load();
})();
