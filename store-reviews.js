/* ==========================================================================
   VADHANYA — Live Product Reviews & Verified Buyer Submission (store-reviews.js)
   - Loads published reviews from GET /api/store/reviews?slug=<slug>.
   - Allows authenticated customers with a delivered order containing the
     product to submit one review (saved as 'pending' for admin moderation).
   - XSS-safe DOM rendering (all user strings escaped).
   ========================================================================== */
(function (global) {
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function starsText(rating) {
    const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    return '★'.repeat(n) + '☆'.repeat(5 - n);
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function detectSlug() {
    const p = (window.location.pathname || '/').split('/').pop().toLowerCase();
    const dedicated = {
      'product-coconut-oil.html': 'natural-coconut-oil',
      'product-groundnut-oil.html': 'groundnut-oil',
      'product-millet-kanji.html': 'millet-kanji-mix',
      'product-pure-cow-ghee.html': 'pure-cow-ghee',
      'product-sathu-maavu.html': 'sathu-maavu-mix'
    };
    if (dedicated[p]) return dedicated[p];
    if (p === 'product-spice.html') {
      const sp = (new URLSearchParams(window.location.search).get('p') || 'fish-curry-masala').trim().toLowerCase();
      return sp === 'murungai-keerai-idli-podi' ? 'murungai-keerai-leaf-idli-podi' : sp;
    }
    if (p === 'product.html') {
      return (new URLSearchParams(window.location.search).get('slug') || '').trim().toLowerCase();
    }
    return '';
  }

  function getContainer() {
    return document.getElementById('tab-reviews') || document.getElementById('vdnProductReviews');
  }

  function updateTabCount(count) {
    const link = document.querySelector('.pd-tab-links a[data-tab="reviews"]');
    if (link) link.textContent = `Reviews (${count})`;
  }

  let inFlightSlug = '';
  let loadedSlug = '';

  async function load(slugOverride, opts) {
    if (window.location.protocol === 'file:') return;
    const force = Boolean(opts && opts.force);
    const slug = (slugOverride || detectSlug()).trim().toLowerCase();
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) return;
    const box = getContainer();
    if (!box) return;
    if (!force && (inFlightSlug === slug || (loadedSlug === slug && box.dataset.vdnLoadedSlug === slug))) return;
    inFlightSlug = slug;

    let data = null;
    let sess = null;
    try {
      const [revRes, sessRes] = await Promise.all([
        fetch('/api/store/reviews?slug=' + encodeURIComponent(slug), { cache: 'no-store', credentials: 'same-origin' }),
        fetch('/api/auth/customer-session', { cache: 'no-store', credentials: 'same-origin' }).catch(() => null)
      ]);
      data = revRes.ok ? await revRes.json().catch(() => null) : null;
      sess = sessRes && sessRes.ok ? await sessRes.json().catch(() => null) : null;
    } catch (_) {
      if (inFlightSlug === slug) inFlightSlug = '';
      return;
    }
    if (inFlightSlug === slug) inFlightSlug = '';
    if (!data || !data.configured) return;
    loadedSlug = slug;
    box.dataset.vdnLoadedSlug = slug;

    const items = Array.isArray(data.items) ? data.items : [];
    const count = Number(data.count || items.length);
    const avg = Number(data.average_rating || 0);
    const isAuth = Boolean(sess && sess.authenticated);
    updateTabCount(count);

    const listHtml = items.length
      ? items.map(r => `
          <div style="border:1px solid #e6e0d4;border-radius:12px;padding:14px 16px;background:#fff;margin-bottom:12px">
            <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
              <div>
                <strong style="color:#1a3a1a;font-size:0.9rem">${esc(r.author_name)}</strong>
                ${r.city ? `<span style="color:#6e7b72;font-size:0.78rem"> · ${esc(r.city)}</span>` : ''}
                ${r.verified_purchase ? `<span style="margin-left:8px;font-size:0.7rem;font-weight:600;color:#1F5E3B;background:#eaf5ed;padding:2px 8px;border-radius:999px">Verified Buyer</span>` : ''}
              </div>
              <span style="color:#c79025;font-size:0.9rem" aria-label="${esc(r.rating)} out of 5 stars">${starsText(r.rating)}</span>
            </div>
            ${r.title ? `<div style="font-weight:600;font-size:0.88rem;color:#26312a;margin-top:6px">${esc(r.title)}</div>` : ''}
            <p style="font-size:0.84rem;color:#4f5c54;line-height:1.6;margin:6px 0 4px">${esc(r.body)}</p>
            <div style="font-size:0.72rem;color:#829186">${esc(fmtDate(r.created_at))}</div>
            ${r.admin_reply ? `<div style="margin-top:10px;padding:10px 12px;border-left:3px solid #1F5E3B;background:#f5faf6;border-radius:0 8px 8px 0;font-size:0.8rem;color:#2f4736"><strong>Vadhanya Farm:</strong> ${esc(r.admin_reply)}</div>` : ''}
          </div>
        `).join('')
      : `<p style="font-size:0.88rem;color:#666;margin-bottom:16px">No published reviews yet. Verified buyers with a delivered order can be the first to review!</p>`;

    const summaryHtml = count > 0
      ? `<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;padding:12px 16px;background:#f5faf6;border:1px solid #d5e5d8;border-radius:12px">
          <span style="font-size:1.5rem;font-weight:700;color:#1F5E3B">${esc(avg.toFixed(1))}</span>
          <div>
            <div style="color:#c79025;font-size:1rem;line-height:1">${starsText(avg)}</div>
            <div style="font-size:0.76rem;color:#56665b;margin-top:2px">Based on ${count} published review${count === 1 ? '' : 's'}</div>
          </div>
        </div>`
      : '';

    const formHtml = isAuth
      ? `<form id="vdnRevForm" style="margin-top:18px;padding:16px;border:1px solid #e4dfd3;border-radius:12px;background:#fcfaf5">
          <h3 style="font-size:0.95rem;color:#1a3a1a;margin:0 0 6px">Write a Verified Review</h3>
          <p style="font-size:0.76rem;color:#5f6e58;margin:0 0 12px">Available to customers with a delivered order for this product. Reviews are moderated before appearing publicly.</p>
          <div class="vdn-rev-grid" style="display:grid;grid-template-columns:minmax(0,115px) minmax(0,1fr);gap:10px;margin-bottom:10px">
            <select id="vdnRevRating" required style="min-width:0;width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #cfd8cf;border-radius:8px;font-family:inherit;background:#fff">
              <option value="5">5 ★ Excellent</option>
              <option value="4">4 ★ Good</option>
              <option value="3">3 ★ Average</option>
              <option value="2">2 ★ Fair</option>
              <option value="1">1 ★ Poor</option>
            </select>
            <input type="text" id="vdnRevTitle" maxlength="120" placeholder="Short title (optional)" style="min-width:0;width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #cfd8cf;border-radius:8px;font-family:inherit">
          </div>
          <div style="margin-bottom:10px">
            <textarea id="vdnRevBody" rows="3" maxlength="1000" required placeholder="Share your experience with quality, freshness, and taste (min 10 characters)..." style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #cfd8cf;border-radius:8px;font-family:inherit;resize:vertical"></textarea>
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="submit" id="vdnRevBtn" style="padding:9px 20px;border:none;border-radius:999px;background:#1F5E3B;color:#fff;font-weight:600;font-size:0.84rem;cursor:pointer;font-family:inherit">Submit Review</button>
            <span id="vdnRevMsg" style="font-size:0.78rem"></span>
          </div>
        </form>`
      : `<div style="margin-top:16px;padding:12px 16px;border-radius:10px;background:#faf5e6;border:1px solid #eadbb2;font-size:0.82rem;color:#74541a">
          Purchased this item? <a href="login.html" style="color:#1F5E3B;font-weight:600">Sign in</a> to submit a verified-buyer review.
        </div>`;

    const heading = box.id === 'vdnProductReviews'
      ? `<h2 style="font-size:1.25rem;color:#1a3a1a;margin:0 0 14px">Customer Reviews</h2>`
      : '';
    box.innerHTML = heading + summaryHtml + listHtml + formHtml;

    const form = box.querySelector('#vdnRevForm');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = box.querySelector('#vdnRevBtn');
        const msg = box.querySelector('#vdnRevMsg');
        const rating = parseInt(box.querySelector('#vdnRevRating').value, 10);
        const title = box.querySelector('#vdnRevTitle').value.trim();
        const body = box.querySelector('#vdnRevBody').value.trim();
        if (body.length < 10) {
          msg.textContent = 'Please write at least 10 characters.';
          msg.style.color = '#9c3428';
          return;
        }
        btn.disabled = true;
        msg.textContent = 'Submitting...';
        msg.style.color = '#56665b';
        try {
          const r = await fetch('/api/store/reviews', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ slug, rating, title, body })
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) {
            msg.textContent = d.error || 'Could not submit review.';
            msg.style.color = '#9c3428';
            btn.disabled = false;
            return;
          }
          msg.textContent = d.message || 'Submitted! Awaiting moderation.';
          msg.style.color = '#1F5E3B';
          box.querySelector('#vdnRevTitle').value = '';
          box.querySelector('#vdnRevBody').value = '';
        } catch (_) {
          msg.textContent = 'Network error — please try again.';
          msg.style.color = '#9c3428';
          btn.disabled = false;
        }
      });
    }
  }

  global.VadhanyaReviews = { load };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (getContainer()) load();
    });
  } else if (getContainer()) {
    load();
  }
})(window);
