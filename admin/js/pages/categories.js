/* /admin/categories — Live Supabase Categories */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'categories', title: 'Categories' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Categories'); return; }

  const canWrite = ['owner', 'inventory_staff'].includes(admin?.role);
  let items = [];

  async function load() {
    const r = await API.get('/api/admin/categories');
    if (!r.ok) { UI.renderBackendRequired(container, 'Categories', r.error); return; }
    items = r.data?.items || [];
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Categories</h1><p class="page-subtitle">Manage storefront category hierarchy directly in Supabase.</p></div>
        <div class="page-actions">${canWrite ? `<button class="btn btn-primary btn-sm" id="addCat">${icon('plus', 'lucide-sm')}Add Category</button>` : ''}</div>
      </div>
      <section class="grid grid-3 anim-stagger">
        ${items.length ? items.map(c => `
          <div class="cat-card">
            <div class="flex-between">
              <div class="prod-thumb lg ${UI.esc(c.theme)}">${icon(c.icon || 'leaf', 'lucide-lg')}</div>
              <label class="toggle"><input type="checkbox" class="c-tog" data-id="${c.id}" ${c.is_active ? 'checked' : ''} ${canWrite ? '' : 'disabled'}><span class="toggle-track"></span></label>
            </div>
            <div>
              <div class="flex-between"><h3 class="card-title">${UI.esc(c.name)}</h3>${UI.statusBadge(c.is_active ? 'Active' : 'Hidden')}</div>
              <p style="font-size:0.8rem;color:var(--sage-500);margin-top:6px;line-height:1.5">${UI.esc(c.description)}</p>
            </div>
            <div class="flex-between" style="padding-top:8px;border-top:1px solid var(--cream-150)">
              <span class="cell-muted">${(c.products || []).length} products · /${UI.esc(c.slug)}</span>
              ${canWrite ? `<button class="btn btn-secondary btn-xs" data-edit="${c.id}">Edit</button>` : ''}
            </div>
          </div>
        `).join('') : `<div class="card card-pad empty-state"><h4>No categories yet</h4><p>Seed your catalog or click Add Category.</p></div>`}
      </section>
    `;
    const add = document.getElementById('addCat');
    if (add) add.addEventListener('click', () => openModal(null));
    container.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openModal(b.dataset.edit)));
    container.querySelectorAll('.c-tog').forEach(chk => chk.addEventListener('change', async () => {
      chk.disabled = true;
      const r = await API.patch(`/api/admin/categories/${chk.dataset.id}`, { is_active: chk.checked });
      chk.disabled = false;
      if (!r.ok) { chk.checked = !chk.checked; UI.toast(r.error || 'Update failed', 'danger'); }
      else UI.toast('Category updated', 'success');
    }));
  }

  function openModal(id) {
    const isNew = !id;
    const c = isNew ? { name: '', slug: '', theme: 'health', description: '', sort_order: items.length + 1 } : items.find(x => x.id === id);
    if (!c) { UI.toast('Category not found. Refresh and try again.', 'danger'); return; }
    UI.openModal({
      title: isNew ? 'Add Category' : `Edit ${c.name}`,
      body: `<div class="form-stack">
        <div class="field"><label class="field-label">Name</label><input class="input" id="cfName" value="${UI.esc(c.name)}"></div>
        <div class="form-grid-2">
          <div class="field"><label class="field-label">Slug</label><input class="input" id="cfSlug" value="${UI.esc(c.slug)}"></div>
          <div class="field"><label class="field-label">Theme</label><select class="select" id="cfTheme">${['oils', 'ghee', 'health', 'spices', 'gift'].map(t => `<option value="${t}" ${c.theme === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label class="field-label">Description</label><textarea class="textarea" id="cfDesc">${UI.esc(c.description || '')}</textarea></div>
      </div>`,
      footer: `<button class="btn btn-secondary btn-sm" onclick="VadhanyaUI.closeModal()">Cancel</button><button class="btn btn-primary btn-sm" id="cfSave">Save</button>`,
      onMount(box) {
        const saveBtn = box.querySelector('#cfSave');
        saveBtn.addEventListener('click', async () => {
          const nameVal = box.querySelector('#cfName').value.trim();
          if (!nameVal) { UI.toast('Category name is required.', 'danger'); return; }
          const slugVal = box.querySelector('#cfSlug').value.trim();
          const payload = {
            name: nameVal,
            ...(slugVal ? { slug: slugVal } : {}),
            theme: box.querySelector('#cfTheme').value,
            description: box.querySelector('#cfDesc').value.trim()
          };
          saveBtn.disabled = true;
          const r = isNew ? await API.post('/api/admin/categories', payload) : await API.patch(`/api/admin/categories/${id}`, payload);
          if (!r.ok) { saveBtn.disabled = false; UI.toast(r.error || 'Save failed', 'danger'); return; }
          UI.closeModal(); UI.toast('Category saved', 'success'); load();
        });
      }
    });
  }

  load();
})();
