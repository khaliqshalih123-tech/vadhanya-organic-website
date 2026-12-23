/* ==========================================================================
   VADHANYA — Live Storefront Catalog Hydrator (store-catalog.js)
   - Fetches active products from GET /api/store/products (cache: 'no-store').
   - Updates ALL existing listing cards, category pages, and product detail
     pages in place with live Supabase name, description, price, MRP, category,
     stock, and Storage image (preserving existing local assets/ fallback when
     product_images is empty).
   - Appends newly added active Supabase products onto all-products.html and
     matching category pages without requiring manual HTML edits.
   - Intercepts Add-to-Cart clicks in capture phase so live DB price/name/img
     always reach cart.js even on pages with inline static JS closures.
   - Automatically refreshes on pageshow (bfcache), tab focus, and cross-tab
     admin edits (BroadcastChannel + localStorage event).
   ========================================================================== */
(function (global) {
  const SLUG_ALIASES = {
    'millet-kanji-masala': 'millet-kanji-mix',
    'murungai-keerai-idli-podi': 'murungai-keerai-leaf-idli-podi',
    'sathu-maavu': 'sathu-maavu-mix',
    'coconut-oil': 'natural-coconut-oil'
  };

  const DEDICATED_PAGES = {
    'product-coconut-oil.html': 'natural-coconut-oil',
    'product-groundnut-oil.html': 'groundnut-oil',
    'product-millet-kanji.html': 'millet-kanji-mix',
    'product-pure-cow-ghee.html': 'pure-cow-ghee',
    'product-sathu-maavu.html': 'sathu-maavu-mix'
  };

  const CATEGORY_PAGES = {
    'traditional-oils.html': ['cold-pressed-oils', 'traditional-oils'],
    'spices-mixes.html': ['spices-mixes'],
    'health-mixes.html': ['health-mixes']
  };

  let bySlug = new Map();
  let allItems = [];
  let loadedOnce = false;
  let fetching = false;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeImg(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    if (s.startsWith('https://') || s.startsWith('assets/') || s.startsWith('/assets/')) return s;
    return '';
  }

  function slugify(str) {
    return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function resolveSlug(raw) {
    const clean = slugify(raw);
    return SLUG_ALIASES[clean] || clean;
  }

  function fmtPrice(n, withDecimals = false) {
    const val = Number(n || 0);
    const dec = withDecimals || Math.abs(val % 1) > 0.001 ? 2 : 0;
    return '₹' + val.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function savePct(price, mrp) {
    if (!mrp || mrp <= price) return 0;
    return Math.round(((mrp - price) / mrp) * 100);
  }

  function pageName() {
    const p = (window.location.pathname || '/').split('/').pop() || 'index.html';
    if (!p || p === '/') return 'index.html';
    return p.includes('.') ? p.toLowerCase() : (p.toLowerCase() + '.html');
  }

  function productHref(p) {
    if (p.slug === 'natural-coconut-oil') return 'product-coconut-oil.html';
    if (p.slug === 'groundnut-oil') return 'product-groundnut-oil.html';
    if (p.slug === 'millet-kanji-mix') return 'product-millet-kanji.html';
    if (p.slug === 'pure-cow-ghee') return 'product-pure-cow-ghee.html';
    if (p.slug === 'sathu-maavu-mix') return 'product-sathu-maavu.html';
    return 'product.html?slug=' + encodeURIComponent(p.slug);
  }

  function setStockBadge(parentEl, p, insertAfterEl) {
    if (!parentEl || !p) return;
    let badge = parentEl.querySelector('.vdc-stock-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'vdc-stock-badge';
      if (insertAfterEl && insertAfterEl.parentNode === parentEl) {
        insertAfterEl.insertAdjacentElement('afterend', badge);
      } else {
        parentEl.appendChild(badge);
      }
    }
    if (p.stock_qty > 0) {
      badge.className = 'vdc-stock-badge in';
      badge.textContent = p.stock_qty <= 10 ? `Only ${p.stock_qty} left` : `In stock (${p.stock_qty})`;
      const oldBtn = parentEl.querySelector('.vdc-notify-btn');
      if (oldBtn) oldBtn.remove();
    } else {
      badge.className = 'vdc-stock-badge out';
      badge.textContent = 'Out of stock';
      let notifyBtn = parentEl.querySelector('.vdc-notify-btn');
      if (!notifyBtn && p.slug) {
        notifyBtn = document.createElement('button');
        notifyBtn.type = 'button';
        notifyBtn.className = 'vdc-notify-btn';
        notifyBtn.textContent = 'Notify Me';
        notifyBtn.dataset.slug = p.slug;
        notifyBtn.addEventListener('click', async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          notifyBtn.disabled = true;
          const prevLabel = notifyBtn.textContent;
          notifyBtn.textContent = 'Saving...';
          try {
            const r = await fetch('/api/store/stock-alerts', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ slug: p.slug })
            });
            const d = await r.json().catch(() => ({}));
            if (r.status === 401) {
              notifyBtn.disabled = false;
              notifyBtn.textContent = prevLabel;
              if (typeof window.vadhanyaShowToast === 'function') {
                window.vadhanyaShowToast({
                  title: 'Sign in for Restock Alerts',
                  message: 'Log in to get notified when ' + p.name + ' is back in stock.',
                  href: 'login.html',
                  tone: 'gold'
                });
              } else {
                window.location.href = 'login.html';
              }
              return;
            }
            if (!r.ok) {
              notifyBtn.disabled = false;
              notifyBtn.textContent = prevLabel;
              if (typeof window.vadhanyaShowToast === 'function') {
                window.vadhanyaShowToast({ title: 'Restock Alert', message: d.error || 'Could not subscribe.', tone: 'danger' });
              }
              return;
            }
            notifyBtn.textContent = 'Alert Set ✓';
            if (typeof window.vadhanyaShowToast === 'function') {
              window.vadhanyaShowToast({ title: 'Back-in-Stock Alert Set', message: d.message || ('We will notify you when ' + p.name + ' returns.') });
            }
          } catch (_) {
            notifyBtn.disabled = false;
            notifyBtn.textContent = prevLabel;
          }
        });
        badge.insertAdjacentElement('afterend', notifyBtn);
      }
    }
  }

  function resolveProductFromCard(card, h3El, quickBtn) {
    if (card.dataset.vdcSlug && bySlug.has(card.dataset.vdcSlug)) {
      return { slug: card.dataset.vdcSlug, product: bySlug.get(card.dataset.vdcSlug) };
    }
    const rawKey = (quickBtn && quickBtn.dataset.id) || (h3El && h3El.textContent) || '';
    const slug = resolveSlug(rawKey);
    if (!card.dataset.vdcSlug) card.dataset.vdcSlug = slug;
    return { slug, product: bySlug.get(slug) || null };
  }

  function hydrateIndexCards() {
    const cards = document.querySelectorAll('.product-grid .product-card');
    cards.forEach(card => {
      const h3 = card.querySelector('h3');
      const btn = card.querySelector('.quick-add');
      const img = card.querySelector('.product-img img');
      const { slug, product: p } = resolveProductFromCard(card, h3, btn);
      if (!loadedOnce) return;
      if (!p) {
        if (bySlug.size > 0 && card.dataset.vdcOrigSlug) card.style.display = 'none';
        return;
      }
      card.dataset.vdcOrigSlug = slug;
      card.style.display = '';
      if (h3) h3.textContent = p.name;
      const liveImg = safeImg(p.image_url);
      applyLiveImg(img, liveImg, p.name);
      const priceEl = card.querySelector('.bs-price');
      if (priceEl) {
        const pct = savePct(p.price_inr, p.mrp_inr);
        priceEl.innerHTML =
          (p.mrp_inr && p.mrp_inr > p.price_inr ? '<s>' + esc(fmtPrice(p.mrp_inr)) + '</s> ' : '') +
          '<span>' + esc(fmtPrice(p.price_inr)) + '</span>' +
          (pct > 0 ? ' <em class="save-tag">Save ' + pct + '%</em>' : '');
        setStockBadge(card.querySelector('.product-info'), p, priceEl);
      }
      if (btn) {
        btn.dataset.name = p.name;
        btn.dataset.price = String(p.price_inr);
        btn.dataset.id = p.slug;
        if (liveImg) btn.dataset.img = liveImg;
      }
    });
  }

  function hydrateAllProductsGrid() {
    const grid = document.querySelector('.prod-grid');
    if (!grid) return;
    const matched = new Set();

    grid.querySelectorAll('.prod-card').forEach(card => {
      if (card.dataset.vdcDynamic === '1') return;
      const h3 = card.querySelector('h3');
      const img = card.querySelector('.prod-img img');
      const priceRow = card.querySelector('.price-row');
      const { slug, product: p } = resolveProductFromCard(card, h3, null);
      if (!p) {
        if (bySlug.size > 0) card.style.display = 'none';
        return;
      }
      matched.add(p.slug);
      card.style.display = '';
      card.dataset.vdcSlug = p.slug;
      if (h3) h3.textContent = p.name;
      const liveImg = safeImg(p.image_url);
      applyLiveImg(img, liveImg, p.name);
      if (priceRow) {
        priceRow.innerHTML =
          (p.mrp_inr && p.mrp_inr > p.price_inr ? '<span class="orig">' + esc(fmtPrice(p.mrp_inr)) + '</span> ' : '') +
          '<span class="sale">' + esc(fmtPrice(p.price_inr)) + '</span>';
        setStockBadge(card.querySelector('.prod-info'), p, priceRow);
      }
      const addBtn = card.querySelector('.add-cart');
      if (addBtn) {
        addBtn.dataset.vdcSlug = p.slug;
        if (!addBtn.dataset.vdcBound) {
          addBtn.dataset.vdcBound = '1';
          addBtn.addEventListener('click', (e) => {
            const cur = bySlug.get(addBtn.dataset.vdcSlug);
            if (!cur) return;
            e.preventDefault();
            e.stopPropagation();
            const useImg = safeImg(cur.image_url) || (img ? img.getAttribute('src') : '');
            if (typeof global.addToCart === 'function') global.addToCart(cur.name, cur.price_inr, useImg, cur.slug, 1);
          }, true);
        }
      }
      if (h3 && !h3.querySelector('a')) {
        const href = productHref(p);
        h3.style.cursor = 'pointer';
        if (!h3.dataset.vdcLink) {
          h3.dataset.vdcLink = '1';
          h3.addEventListener('click', () => { window.location.href = href; });
        }
      }
    });

    // Remove previously appended dynamic cards before re-rendering
    grid.querySelectorAll('.prod-card[data-vdc-dynamic="1"]').forEach(el => el.remove());

    // Append active DB products not already present in the static HTML (e.g. newly added products)
    allItems.forEach(p => {
      if (matched.has(p.slug)) return;
      const card = document.createElement('div');
      card.className = 'prod-card';
      card.dataset.vdcDynamic = '1';
      card.dataset.vdcSlug = p.slug;
      const imgUrl = safeImg(p.image_url) || 'assets/vadhanya-organic-farm-product-images-2.webp';
      const href = productHref(p);
      card.innerHTML =
        '<a href="' + esc(href) + '" class="prod-img" style="display:block"><img src="' + esc(imgUrl) + '" alt="' + esc(p.name) + '"></a>' +
        '<div class="prod-info">' +
          '<h3><a href="' + esc(href) + '" style="color:inherit;text-decoration:none">' + esc(p.name) + '</a></h3>' +
          '<div class="price-row">' +
            (p.mrp_inr && p.mrp_inr > p.price_inr ? '<span class="orig">' + esc(fmtPrice(p.mrp_inr)) + '</span> ' : '') +
            '<span class="sale">' + esc(fmtPrice(p.price_inr)) + '</span>' +
          '</div>' +
          '<a href="#" class="add-cart" data-vdc-slug="' + esc(p.slug) + '">Add to Cart</a>' +
        '</div>';
      setStockBadge(card.querySelector('.prod-info'), p, card.querySelector('.price-row'));
      card.querySelector('.add-cart').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof global.addToCart === 'function') global.addToCart(p.name, p.price_inr, imgUrl, p.slug, 1);
      });
      grid.appendChild(card);
    });
  }

  function hydrateCategoryList() {
    const list = document.querySelector('.product-list');
    if (!list) return;
    const pg = pageName();
    const catSlugs = CATEGORY_PAGES[pg] || null;
    const matched = new Set();

    list.querySelectorAll('.list-card').forEach(card => {
      if (card.dataset.vdcDynamic === '1') return;
      const h3 = card.querySelector('h3');
      const link = h3 ? h3.querySelector('a') : null;
      const img = card.querySelector('.list-img img');
      const { product: p } = resolveProductFromCard(card, h3, null);
      if (!p) {
        if (bySlug.size > 0) card.style.display = 'none';
        return;
      }
      matched.add(p.slug);
      card.style.display = '';
      card.dataset.vdcSlug = p.slug;
      if (link) link.textContent = p.name;
      else if (h3) h3.textContent = p.name;
      const catLbl = card.querySelector('.cat-label');
      if (catLbl && p.category?.name) catLbl.textContent = p.category.name;
      const desc = card.querySelector('.desc');
      if (desc && p.description) desc.textContent = p.description;
      const liveImg = safeImg(p.image_url);
      applyLiveImg(img, liveImg, p.name);
      const priceWrap = card.querySelector('.price-wrap');
      if (priceWrap) {
        priceWrap.innerHTML =
          (p.mrp_inr && p.mrp_inr > p.price_inr ? '<span class="orig">' + esc(fmtPrice(p.mrp_inr, true)) + '</span>' : '') +
          '<div class="sale">' + esc(fmtPrice(p.price_inr, true)) + '</div>';
        setStockBadge(card.querySelector('.list-info'), p, desc);
      }
      const addBtn = card.querySelector('.add-cart');
      if (addBtn) {
        addBtn.dataset.vdcSlug = p.slug;
        if (!addBtn.dataset.vdcBound) {
          addBtn.dataset.vdcBound = '1';
          addBtn.addEventListener('click', (e) => {
            const cur = bySlug.get(addBtn.dataset.vdcSlug);
            if (!cur) return;
            e.preventDefault();
            e.stopPropagation();
            const useImg = safeImg(cur.image_url) || (img ? img.getAttribute('src') : '');
            if (typeof global.addToCart === 'function') global.addToCart(cur.name, cur.price_inr, useImg, cur.slug, 1);
          }, true);
        }
      }
    });

    list.querySelectorAll('.list-card[data-vdc-dynamic="1"]').forEach(el => el.remove());

    if (catSlugs) {
      allItems.forEach(p => {
        if (matched.has(p.slug)) return;
        const pCatSlug = p.category?.slug || '';
        if (!catSlugs.includes(pCatSlug)) return;
        const card = document.createElement('div');
        card.className = 'list-card';
        card.dataset.vdcDynamic = '1';
        card.dataset.vdcSlug = p.slug;
        const imgUrl = safeImg(p.image_url) || 'assets/vadhanya-organic-farm-product-images-2.webp';
        const href = productHref(p);
        card.innerHTML =
          '<a href="' + esc(href) + '" class="list-img"><img src="' + esc(imgUrl) + '" alt="' + esc(p.name) + '"></a>' +
          '<div class="list-info">' +
            '<span class="cat-label">' + esc(p.category?.name || 'Organic') + '</span>' +
            '<h3><a href="' + esc(href) + '">' + esc(p.name) + '</a></h3>' +
            '<p class="desc">' + esc(p.description || p.unit_label || '') + '</p>' +
          '</div>' +
          '<div class="list-right">' +
            '<div class="price-wrap">' +
              (p.mrp_inr && p.mrp_inr > p.price_inr ? '<span class="orig">' + esc(fmtPrice(p.mrp_inr, true)) + '</span>' : '') +
              '<div class="sale">' + esc(fmtPrice(p.price_inr, true)) + '</div>' +
            '</div>' +
            '<a href="#" class="add-cart" data-vdc-slug="' + esc(p.slug) + '">Add to Cart</a>' +
          '</div>';
        setStockBadge(card.querySelector('.list-info'), p, card.querySelector('.desc'));
        card.querySelector('.add-cart').addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (typeof global.addToCart === 'function') global.addToCart(p.name, p.price_inr, imgUrl, p.slug, 1);
        });
        list.appendChild(card);
      });
    }
  }

  function applyLiveImg(img, liveImg, altText) {
    if (!img) return;
    if (liveImg) {
      if (img.parentElement && img.parentElement.tagName === 'PICTURE') {
        img.parentElement.querySelectorAll('source').forEach(s => s.remove());
      }
      img.src = liveImg;
    }
    if (altText) img.alt = altText;
  }

  function hydrateDetailPage() {
    const pg = pageName();
    let slug = DEDICATED_PAGES[pg] || '';
    if (pg === 'product-spice.html') {
      const params = new URLSearchParams(window.location.search);
      slug = resolveSlug(params.get('p') || 'fish-curry-masala');
    } else if (!slug) {
      return;
    }

    const p = bySlug.get(slug);
    if (!p) return;

    const h1 = document.querySelector('.pd-info h1');
    const cat = document.querySelector('.pd-cat');
    const priceRow = document.querySelector('.pd-price-row');
    const desc = document.querySelector('.pd-desc');
    const img = document.getElementById('pdImg') || document.querySelector('.pd-gallery img');
    const meta = document.querySelector('.pd-meta');
    const addBtn = document.getElementById('pdAddCart') || document.querySelector('.pd-add-cart');
    const qtySel = document.getElementById('pdQty') || document.querySelector('.pd-qty select');

    if (h1) h1.textContent = p.name;
    document.title = p.name + ' — Vadhanya';
    if (cat && p.category?.name) cat.textContent = p.category.name;
    if (meta && p.category?.name) meta.innerHTML = '<span>Category:</span> ' + esc(p.category.name) + (p.unit_label ? ' · <span>Pack:</span> ' + esc(p.unit_label) : '');
    if (desc && p.description) desc.textContent = p.description;
    if (priceRow) {
      let origEl = priceRow.querySelector('.orig');
      let saleEl = priceRow.querySelector('.sale');
      if (!saleEl) {
        priceRow.innerHTML = '<span class="orig"></span><span class="sale"></span>';
        origEl = priceRow.querySelector('.orig');
        saleEl = priceRow.querySelector('.sale');
      }
      if (p.mrp_inr && p.mrp_inr > p.price_inr) {
        origEl.textContent = fmtPrice(p.mrp_inr, true);
        origEl.style.display = '';
      } else if (origEl) {
        origEl.style.display = 'none';
      }
      saleEl.textContent = fmtPrice(p.price_inr, true);
      setStockBadge(document.querySelector('.pd-info'), p, priceRow);
    }
    const liveImg = safeImg(p.image_url);
    applyLiveImg(img, liveImg, p.name);

    if (addBtn && !addBtn.dataset.vdcBound) {
      addBtn.dataset.vdcBound = '1';
      addBtn.addEventListener('click', (e) => {
        const cur = bySlug.get(slug);
        if (!cur) return;
        e.preventDefault();
        e.stopPropagation();
        const qty = qtySel ? (parseInt(qtySel.value, 10) || 1) : 1;
        const useImg = safeImg(cur.image_url) || (img ? img.getAttribute('src') : '');
        if (typeof global.addToCart === 'function') global.addToCart(cur.name, cur.price_inr, useImg, cur.slug, qty);
      }, true);
    }
  }

  function applyCatalog() {
    hydrateIndexCards();
    hydrateAllProductsGrid();
    hydrateCategoryList();
    hydrateDetailPage();
    global.dispatchEvent(new CustomEvent('vadhanya:catalog-loaded', { detail: { items: allItems, bySlug } }));
  }

  async function refreshCatalog() {
    if (fetching || window.location.protocol === 'file:') return;
    fetching = true;
    try {
      const res = await fetch('/api/store/products?_ts=' + Date.now(), {
        cache: 'no-store',
        credentials: 'same-origin'
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || !data.configured || !Array.isArray(data.items)) return;
      allItems = data.items;
      bySlug = new Map(allItems.map(p => [p.slug, p]));
      loadedOnce = true;
      global.vadhanyaCatalog = { items: allItems, bySlug, refresh: refreshCatalog };
      applyCatalog();
    } catch (_) {
      // Keep existing static HTML fallback quietly when offline or previewing without Functions
    } finally {
      fetching = false;
    }
  }

  global.vadhanyaCatalog = { items: [], bySlug, refresh: refreshCatalog };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', refreshCatalog);
  } else {
    refreshCatalog();
  }

  // Always refresh on bfcache restore (Back/Forward navigation)
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) refreshCatalog();
  });

  // Refresh when returning to this tab after editing products in Admin tab
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshCatalog();
  });

  // Instant cross-tab refresh when Admin saves/toggles/deletes a product
  try {
    if (typeof BroadcastChannel === 'function') {
      const ch = new BroadcastChannel('vadhanya_catalog');
      ch.addEventListener('message', (ev) => {
        if (ev.data && ev.data.type === 'catalog_updated') refreshCatalog();
      });
    }
  } catch (_) {}
  window.addEventListener('storage', (ev) => {
    if (ev.key === 'vadhanyaCatalogUpdatedAt') refreshCatalog();
  });

  // Wire pincode input validation on product detail pages (no fabricated courier ETA)
  const pinBox = document.querySelector('.pd-pincode');
  if (pinBox && !pinBox.dataset.vdcBound) {
    pinBox.dataset.vdcBound = '1';
    const pinInp = pinBox.querySelector('input');
    const pinBtn = pinBox.querySelector('button');
    if (pinInp && pinBtn) {
      const msgEl = document.createElement('div');
      msgEl.className = 'pd-pin-msg';
      msgEl.style.cssText = 'font-size:0.78rem;margin:-14px 0 18px;line-height:1.45;';
      pinBox.insertAdjacentElement('afterend', msgEl);
      const checkPin = () => {
        const val = pinInp.value.trim();
        if (!/^[1-9]\d{5}$/.test(val)) {
          msgEl.textContent = 'Please enter a valid 6-digit Indian PIN code.';
          msgEl.style.color = '#9c3428';
          return;
        }
        msgEl.textContent = 'PIN code ' + val + ' format looks valid. Delivery availability is confirmed when we review your order.';
        msgEl.style.color = '#1F5E3B';
      };
      pinBtn.type = 'button';
      pinBtn.addEventListener('click', checkPin);
      pinInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); checkPin(); } });
    }
  }

  // Load verified-buyer reviews widget strictly on product detail pages
  const curPg = pageName();
  if (
    window.location.protocol !== 'file:' &&
    (DEDICATED_PAGES[curPg] || curPg === 'product-spice.html' || curPg === 'product.html') &&
    !window.VadhanyaReviews &&
    !document.querySelector('script[data-vdn-rev]')
  ) {
    const rs = document.createElement('script');
    rs.src = 'store-reviews.js';
    rs.dataset.vdnRev = '1';
    document.head.appendChild(rs);
  }
})(window);
