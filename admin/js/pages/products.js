/* /admin/products — Live Supabase Catalog + Validated Storage Image Upload */
(async function () {
  const { icon } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  const shell = await UI.initShell({ route: 'products', title: 'Products' });
  if (!shell) return;
  const { container, configured, admin } = shell;
  if (!configured) { UI.renderBackendRequired(container, 'Products'); return; }

  const canWrite = ['owner', 'inventory_staff'].includes(admin?.role);
  let products = [];
  let categories = [];
  let state = { category: 'all', query: '' };

  async function load() {
    const [pRes, cRes] = await Promise.all([API.get('/api/admin/products'), API.get('/api/admin/categories')]);
    if (!pRes.ok) { UI.renderBackendRequired(container, 'Products', pRes.error); return; }
    products = pRes.data?.items || [];
    categories = cRes.ok ? (cRes.data?.items || []) : [];
    render();
  }

  function render() {
    const q = state.query.trim().toLowerCase();
    const list = products.filter(p => {
      if (state.category !== 'all' && p.category_id !== state.category) return false;
      if (q && !(String(p.name).toLowerCase().includes(q) || String(p.sku).toLowerCase().includes(q))) return false;
      return true;
    });

    container.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Product Catalog</h1><p class="page-subtitle">Connected to Supabase <code>products</code>, <code>inventory</code>, and <code>product-images</code> Storage.</p></div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-sm" id="prodRefresh">${icon('refresh-cw', 'lucide-sm')}Refresh</button>
          ${canWrite ? `<button class="btn btn-primary btn-sm" id="prodAdd">${icon('plus', 'lucide-sm')}Add Product</button>` : ''}
        </div>
      </div>

      <div class="card">
        <div class="card-head bordered">
          <div class="filter-pills">
            <button class="filter-pill ${state.category === 'all' ? 'active' : ''}" data-cat="all">All<span class="pill-count">${products.length}</span></button>
            ${categories.map(c => `<button class="filter-pill ${state.category === c.id ? 'active' : ''}" data-cat="${c.id}">${UI.esc(c.name)}</button>`).join('')}
          </div>
        </div>
        <div class="toolbar">
          <div class="input-search">${icon('search', 'lucide-sm')}<input type="text" id="prodSearch" placeholder="Search name or SKU..." value="${UI.esc(state.query)}"></div>
        </div>
        <div class="table-wrap">
          <table class="admin-table">
            <thead><tr><th>Product</th><th>SKU</th><th>Category</th><th class="text-right">Price</th><th>Stock</th><th>Active</th><th class="text-right">Actions</th></tr></thead>
            <tbody>
              ${list.length ? list.map(p => {
                const inv = p.inventory || {};
                const qty = Number(inv.quantity_on_hand ?? 0);
                const min = Number(inv.low_stock_threshold ?? 15);
                const img = (p.product_images || []).find(i => i.is_primary)?.public_url || p.product_images?.[0]?.public_url || '';
                const st = qty <= 0 ? 'Out of Stock' : qty <= min ? 'Low Stock' : 'In Stock';
                return `
                  <tr>
                    <td><div class="flex-center gap-10">${UI.prodThumb(p.categories?.theme || 'health', '', img)}<div><div class="cell-primary">${UI.esc(p.name)}</div><div class="cell-muted">${UI.esc(p.unit_label)}</div></div></div></td>
                    <td class="cell-mono" style="font-size:0.78rem">${UI.esc(p.sku)}</td>
                    <td>${UI.esc(p.categories?.name || '—')}</td>
                    <td class="text-right cell-mono">${UI.fmtINR(p.price_inr)}</td>
                    <td><div class="tabular" style="font-weight:600">${qty}</div>${UI.statusBadge(st)}</td>
                    <td><label class="toggle"><input type="checkbox" class="p-tog" data-id="${p.id}" ${p.is_active ? 'checked' : ''} ${canWrite ? '' : 'disabled'}><span class="toggle-track"></span></label></td>
                    <td class="text-right" style="white-space:nowrap">
                      ${canWrite ? `<button class="btn btn-secondary btn-xs" data-edit="${p.id}">Edit</button> <button class="btn btn-ghost btn-icon" data-del="${p.id}" title="Delete">${icon('trash', 'lucide-sm', 14)}</button>` : '—'}
                    </td>
                  </tr>
                `;
              }).join('') : `<tr><td colspan="7"><div class="empty-state"><h4>No products found</h4><p>Seed <code>supabase/seed/catalog_seed.sql</code> or click Add Product.</p></div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { state.category = b.dataset.cat; render(); }));
    document.getElementById('prodSearch').addEventListener('input', (e) => {
      const pos = e.target.selectionStart; state.query = e.target.value; render(); UI.refocus('prodSearch', pos);
    });
    document.getElementById('prodRefresh').addEventListener('click', load);
    const addBtn = document.getElementById('prodAdd');
    if (addBtn) addBtn.addEventListener('click', () => openDrawer(null));
    container.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openDrawer(b.dataset.edit)));
    container.querySelectorAll('.p-tog').forEach(chk => chk.addEventListener('change', async () => {
      chk.disabled = true;
      const r = await API.patch(`/api/admin/products/${encodeURIComponent(chk.dataset.id)}`, { is_active: chk.checked });
      chk.disabled = false;
      if (!r.ok || r.data?.ok === false) { chk.checked = !chk.checked; UI.toast(r.error || 'Update failed', 'danger'); }
      else {
        const p = products.find(x => x.id === chk.dataset.id);
        if (p) p.is_active = chk.checked;
        broadcastCatalogChange('toggle', chk.dataset.id, p?.slug);
        UI.toast('Product visibility updated', 'success');
      }
    }));
    container.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
      const p = products.find(x => x.id === b.dataset.del);
      if (!p) { UI.toast('Product not found. Refresh the list and try again.', 'danger'); return; }
      UI.confirmAction({
        title: `Delete "${p.name}"?`,
        message: 'Permanently removes this product from Supabase (existing order snapshots remain intact).',
        confirmText: 'Delete', danger: true,
        async onConfirm() {
          b.disabled = true;
          const r = await API.del(`/api/admin/products/${encodeURIComponent(p.id)}`);
          if (r.ok && r.data?.ok !== false) {
            broadcastCatalogChange('delete', p.id, p.slug);
            UI.toast('Product deleted', 'success');
            load();
          } else {
            b.disabled = false;
            UI.toast(r.error || 'Delete failed', 'danger');
          }
        }
      });
    }));
  }

  function broadcastCatalogChange(action, id, slug) {
    try {
      if (typeof BroadcastChannel === 'function') {
        const ch = new BroadcastChannel('vadhanya_catalog');
        ch.postMessage({ type: 'catalog_updated', action, id: id || null, slug: slug || null, at: Date.now() });
        ch.close();
      }
    } catch (_) {}
    try {
      localStorage.setItem('vadhanyaCatalogUpdatedAt', String(Date.now()));
    } catch (_) {}
  }

  function detailUrlFor(p) {
    const dedicated = {
      'natural-coconut-oil': 'product-coconut-oil.html',
      'groundnut-oil': 'product-groundnut-oil.html',
      'millet-kanji-mix': 'product-millet-kanji.html',
      'pure-cow-ghee': 'product-pure-cow-ghee.html',
      'sathu-maavu-mix': 'product-sathu-maavu.html'
    };
    if (dedicated[p.slug]) return `../../${dedicated[p.slug]}`;
    if (p.categories?.slug === 'spices-mixes') return `../../product-spice.html?p=${encodeURIComponent(p.slug)}`;
    return `../../product.html?slug=${encodeURIComponent(p.slug)}`;
  }

  function openDrawer(id) {
    const isNew = !id;
    const p = isNew
      ? { name: '', sku: '', category_id: categories[0]?.id || '', unit_label: '500 g Pack', price_inr: 0, mrp_inr: '', cost_inr: 0, description: '', tags: [], is_active: true, inventory: { quantity_on_hand: 0, low_stock_threshold: 15, batch_code: '' }, product_images: [] }
      : products.find(x => x.id === id);
    if (!p) { UI.toast('Product not found in current list. Refresh and try again.', 'danger'); return; }
    const imgs = Array.isArray(p.product_images) ? p.product_images : [];
    const curImg = imgs.find(i => i.is_primary)?.public_url || imgs[0]?.public_url || '';
    const origQty = Number(p.inventory?.quantity_on_hand ?? 0);
    let uploadedPath = '';
    let uploadedUrl = curImg;

    UI.openDrawer({
      title: isNew ? 'Add Product' : `Edit ${p.name}`,
      subtitle: 'Saved directly to Supabase PostgreSQL & Storage',
      body: `
        <div class="form-stack">
          <div id="pfErrBox" class="notice danger" style="display:none">${icon('alert-triangle', 'lucide-sm')}<span id="pfErrText"></span></div>
          <div class="field"><label class="field-label">Product Name</label><input class="input" id="pfName" value="${UI.esc(p.name)}" required></div>
          <div class="form-grid-2">
            <div class="field"><label class="field-label">SKU</label><input class="input" id="pfSku" value="${UI.esc(p.sku)}" placeholder="VAD-OL-003"></div>
            <div class="field"><label class="field-label">Category</label><select class="select" id="pfCat">${categories.map(c => `<option value="${c.id}" ${p.category_id === c.id ? 'selected' : ''}>${UI.esc(c.name)}</option>`).join('')}</select></div>
          </div>
          <div class="form-grid-3">
            <div class="field"><label class="field-label">Sale Price (₹)</label><input class="input" type="number" step="0.01" min="0" id="pfPrice" value="${p.price_inr}"></div>
            <div class="field"><label class="field-label">MRP (₹)</label><input class="input" type="number" step="0.01" min="0" id="pfMrp" value="${p.mrp_inr ?? ''}"></div>
            <div class="field"><label class="field-label">Pack / Unit</label><input class="input" id="pfUnit" value="${UI.esc(p.unit_label)}"></div>
          </div>
          <div class="form-grid-2">
            <div class="field"><label class="field-label">${isNew ? 'Initial Stock' : 'Stock On Hand'}</label><input class="input" type="number" min="0" step="1" id="pfStock" value="${origQty}"></div>
            <div class="field"><label class="field-label">Low-Stock Threshold</label><input class="input" type="number" min="0" step="1" id="pfThresh" value="${p.inventory?.low_stock_threshold ?? 15}"></div>
          </div>
          <div class="detail-box">
            <div class="detail-box-title">Product Image (WebP/JPEG/PNG ≤ 2 MB)</div>
            <div id="pfImgPreviewWrap" style="margin-bottom:8px;${curImg ? '' : 'display:none'}">
              <img id="pfImgPreview" src="${UI.esc(UI.resolveAssetUrl ? UI.resolveAssetUrl(curImg) : curImg)}" alt="Product preview" style="width:96px;height:96px;object-fit:cover;border-radius:10px;border:1px solid var(--cream-300)">
            </div>
            <input type="file" id="pfFile" accept="image/webp,image/jpeg,image/png" style="font-size:0.78rem;max-width:100%">
            <button type="button" class="btn btn-sage btn-xs" id="pfUpload" style="margin-top:8px">${icon('upload', 'lucide-sm', 13)}Upload to Storage</button>
            <div id="pfImgNote" class="field-hint" style="margin-top:6px">${curImg ? 'Current image attached.' : 'No Storage image uploaded yet (storefront keeps local asset fallback if available).'}</div>
          </div>
          <div class="field"><label class="field-label">Tags (comma separated)</label><input class="input" id="pfTags" value="${UI.esc((p.tags || []).join(', '))}"></div>
          <div class="field"><label class="field-label">Description</label><textarea class="textarea" id="pfDesc">${UI.esc(p.description || '')}</textarea></div>
          ${!isNew ? `<div class="field-hint">Live storefront page: <a class="link-accent" href="${detailUrlFor(p)}" target="_blank" rel="noopener">Open product page →</a></div>` : ''}
        </div>
      `,
      footer: `<button class="btn btn-secondary btn-sm" onclick="VadhanyaUI.closeDrawer()">Cancel</button><button class="btn btn-primary btn-sm" id="pfSave">${isNew ? 'Create Product' : 'Save Changes'}</button>`,
      onMount(panel) {
        const showFormErr = (msg) => {
          const box = panel.querySelector('#pfErrBox');
          const txt = panel.querySelector('#pfErrText');
          if (!box || !txt) return;
          txt.textContent = msg || '';
          box.style.display = msg ? 'flex' : 'none';
        };
        panel.querySelector('#pfUpload').addEventListener('click', async () => {
          showFormErr('');
          const f = panel.querySelector('#pfFile').files?.[0];
          if (!f) { UI.toast('Select an image file first', 'danger'); return; }
          const upBtn = panel.querySelector('#pfUpload');
          const note = panel.querySelector('#pfImgNote');
          upBtn.disabled = true;
          note.textContent = 'Uploading...';
          const up = await API.uploadImage(f, 'product-images');
          upBtn.disabled = false;
          if (!up.ok) {
            note.textContent = up.error || 'Upload failed';
            showFormErr(up.error || 'Image upload failed.');
            UI.toast(up.error || 'Upload failed', 'danger');
            return;
          }
          uploadedPath = up.data.path;
          uploadedUrl = up.data.public_url;
          const prevWrap = panel.querySelector('#pfImgPreviewWrap');
          const prevImg = panel.querySelector('#pfImgPreview');
          if (prevImg && prevWrap) { prevImg.src = uploadedUrl; prevWrap.style.display = ''; }
          note.textContent = 'Uploaded: ' + up.data.path + ' (click Save Changes to apply)';
          UI.toast('Image uploaded to Supabase Storage', 'success');
        });
        panel.querySelector('#pfSave').addEventListener('click', async () => {
          showFormErr('');
          const nameVal = panel.querySelector('#pfName').value.trim();
          const skuVal = panel.querySelector('#pfSku').value.trim();
          const priceRaw = panel.querySelector('#pfPrice').value.trim();
          const priceVal = Number(priceRaw);
          const mrpRaw = panel.querySelector('#pfMrp').value.trim();
          const mrpVal = mrpRaw === '' ? null : Number(mrpRaw);
          const stockRaw = panel.querySelector('#pfStock').value.trim();
          const threshRaw = panel.querySelector('#pfThresh').value.trim();
          if (stockRaw === '' || !/^\d+$/.test(stockRaw)) { showFormErr('Stock quantity must be a whole non-negative integer.'); return; }
          if (threshRaw === '' || !/^\d+$/.test(threshRaw)) { showFormErr('Low-stock threshold must be a whole non-negative integer.'); return; }
          const stockVal = Number(stockRaw);
          const threshVal = Number(threshRaw);

          if (!nameVal) { showFormErr('Product name is required.'); return; }
          if (priceRaw === '' || !Number.isFinite(priceVal) || priceVal < 0) { showFormErr('Enter a valid non-negative sale price.'); return; }
          if (mrpVal !== null && (!Number.isFinite(mrpVal) || mrpVal < 0)) { showFormErr('Enter a valid non-negative MRP.'); return; }

          const payload = {
            name: nameVal,
            ...(skuVal ? { sku: skuVal } : {}),
            category_id: panel.querySelector('#pfCat').value,
            price_inr: priceVal,
            mrp_inr: mrpVal,
            unit_label: panel.querySelector('#pfUnit').value.trim(),
            low_stock_threshold: threshVal,
            tags: panel.querySelector('#pfTags').value.split(',').map(s => s.trim()).filter(Boolean),
            description: panel.querySelector('#pfDesc').value.trim(),
            ...(uploadedUrl && uploadedUrl !== curImg ? { image_url: uploadedUrl, image_path: uploadedPath } : {})
          };
          if (isNew || stockVal !== origQty) {
            payload.quantity_on_hand = stockVal;
          }

          const saveBtn = panel.querySelector('#pfSave');
          const origLbl = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving...';

          const r = isNew
            ? await API.post('/api/admin/products', payload)
            : await API.patch(`/api/admin/products/${id}`, payload);

          if (!r.ok || !r.data?.ok) {
            saveBtn.disabled = false;
            saveBtn.textContent = origLbl;
            const errMsg = r.error || 'Save failed. Changes were not saved to Supabase.';
            showFormErr(errMsg);
            UI.toast(errMsg, 'danger');
            return;
          }

          broadcastCatalogChange(isNew ? 'create' : 'update', r.data.item?.id || id, r.data.item?.slug || p.slug);
          UI.closeDrawer();
          UI.updateNavBadges();
          UI.toast(isNew ? 'Product created & published to storefront' : 'Product updated & synced to storefront', 'success');
          load();
        });
      }
    });
  }

  load();
})();
