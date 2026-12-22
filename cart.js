/* ==========================================================================
   VADHANYA ORGANIC FARM — Secure Cart & Checkout Client (cart.js)
   - XSS-safe DOM rendering (all dynamic values escaped)
   - Payment methods: Cash on Delivery (COD) & Manual UPI ONLY (no Razorpay/Stripe)
   - Loads configurable UPI ID, Payee Name & QR Code from /api/store/payment-config
   - Submits item slugs & quantities to POST /api/orders (prices computed server-side)
   - NEVER marks manual UPI payments as verified; supports UTR reference submission
   - NEVER fakes order confirmations when backend is unavailable
   ========================================================================== */
let cart = [];
try {
    const rawCart = JSON.parse(localStorage.getItem('vadhanyaCart')) || [];
    if (Array.isArray(rawCart)) {
        cart = rawCart.reduce((acc, it) => {
            if (!it || typeof it !== 'object' || Array.isArray(it)) return acc;
            const id = String(it.id || '').trim().toLowerCase();
            const qty = Math.floor(Number(it.qty));
            const price = Number(it.price);
            if (!id || !/^[a-z0-9-]+$/.test(id)) return acc;
            if (!Number.isInteger(qty) || qty < 1) return acc;
            if (!Number.isFinite(price) || price < 0) return acc;
            const clampedQty = Math.min(100, qty);
            const existing = acc.find(x => x.id === id);
            if (existing) {
                existing.qty = Math.min(100, existing.qty + clampedQty);
            } else {
                acc.push({
                    id,
                    name: String(it.name || 'Product').slice(0, 140),
                    price,
                    img: String(it.img || ''),
                    qty: clampedQty
                });
            }
            return acc;
        }, []);
    }
} catch (_) {
    cart = [];
}

let paymentConfig = null;
let paymentConfigLoaded = false;
let appliedCoupon = null; // { code, discount_inr, shipping_inr, subtotal_inr, total_inr, title }
let orderInFlight = false;

function escHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeImgUrl(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    if (s.startsWith('https://') || s.startsWith('assets/') || s.startsWith('/assets/')) return s;
    return '';
}

function clearAppliedCoupon() {
    appliedCoupon = null;
}

function saveCart() {
    try { localStorage.setItem('vadhanyaCart', JSON.stringify(cart)); } catch (_) {}
    updateCartBadge();
}

function updateCartBadge() {
    const count = cart.reduce((s, i) => s + (Number(i.qty) || 0), 0);
    document.querySelectorAll('.cart-badge').forEach(b => {
        b.textContent = count;
        b.style.display = count > 0 ? 'flex' : 'none';
        b.classList.remove('pop');
        void b.offsetWidth;
        if (count > 0) b.classList.add('pop');
    });
}

function addToCart(name, price, img, id, qty) {
    qty = Math.max(1, Math.min(100, parseInt(qty, 10) || 1));
    const cleanId = String(id || name).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    const existing = cart.find(i => i.id === cleanId);
    if (existing) {
        existing.qty = Math.min(100, existing.qty + qty);
    } else {
        const priceInvalid = (typeof price !== 'number' && typeof price !== 'string')
            || (typeof price === 'string' && price.trim() === '');
        const parsedPrice = priceInvalid ? NaN : Number(price);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
            showToast('Unable to add item: invalid price.');
            return;
        }
        cart.push({ id: cleanId, name: String(name || 'Product'), price: parsedPrice, img: String(img || ''), qty });
    }
    clearAppliedCoupon();
    saveCart();
    showToast(name + ' added to cart');
}

function removeFromCart(id) {
    cart = cart.filter(i => i.id !== id);
    clearAppliedCoupon();
    saveCart();
    renderCart();
}

function updateQty(id, delta) {
    if (!Number.isInteger(delta)) return;
    const item = cart.find(i => i.id === id);
    if (!item) return;
    const nextQty = item.qty + delta;
    if (nextQty < 1) {
        removeFromCart(id);
        return;
    }
    if (nextQty > 100) {
        showToast('Maximum 100 units per item.');
        return;
    }
    item.qty = nextQty;
    clearAppliedCoupon();
    saveCart();
    renderCart();
}

function getTotal() {
    return cart.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
}

function getCount() {
    return cart.reduce((s, i) => s + (Number(i.qty) || 0), 0);
}

function renderCart() {
    const el = document.getElementById('cartItems');
    const totalEl = document.getElementById('cartTotal');
    const wrap = document.querySelector('.cart-checkout-wrap');
    if (!el || !totalEl) return;
    if (!cart.length) {
        el.innerHTML = '<div class="cart-empty">Your cart is empty</div>';
        totalEl.textContent = '₹0';
        if (wrap) wrap.style.display = 'none';
        return;
    }
    if (wrap) wrap.style.display = 'block';
    el.textContent = '';
    cart.forEach(i => {
        const row = document.createElement('div');
        row.className = 'cart-item';

        const img = document.createElement('img');
        img.src = safeImgUrl(i.img);
        img.alt = String(i.name || 'Product');

        const info = document.createElement('div');
        info.className = 'cart-item-info';

        const nameEl = document.createElement('div');
        nameEl.className = 'cart-item-name';
        nameEl.textContent = i.name;

        const priceEl = document.createElement('div');
        priceEl.className = 'cart-item-price';
        priceEl.textContent = '₹' + ((Number(i.price) || 0) * (Number(i.qty) || 0)).toFixed(2);

        const qtyWrap = document.createElement('div');
        qtyWrap.className = 'cart-qty';
        const minus = document.createElement('button');
        minus.type = 'button';
        minus.textContent = '−';
        minus.addEventListener('click', () => updateQty(i.id, -1));
        const span = document.createElement('span');
        span.textContent = String(i.qty);
        const plus = document.createElement('button');
        plus.type = 'button';
        plus.textContent = '+';
        plus.addEventListener('click', () => updateQty(i.id, 1));
        qtyWrap.append(minus, span, plus);

        info.append(nameEl, priceEl, qtyWrap);

        const rem = document.createElement('button');
        rem.type = 'button';
        rem.className = 'cart-remove';
        rem.textContent = '✕';
        rem.setAttribute('aria-label', 'Remove item');
        rem.addEventListener('click', () => removeFromCart(i.id));

        row.append(img, info, rem);
        el.appendChild(row);
    });
    totalEl.textContent = '₹' + getTotal().toFixed(2);
}

function openCart() {
    renderCart();
    const ov = document.getElementById('cartOverlay');
    if (ov) ov.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeCart() {
    const ov = document.getElementById('cartOverlay');
    const ck = document.getElementById('checkoutPanel');
    if (ov) ov.classList.remove('active');
    if (ck) ck.classList.remove('active');
    document.body.style.overflow = '';
}

function showToast(msg) {
    const t = document.createElement('div');
    t.className = 'cart-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, 2500);
}

let paymentConfigPromise = null;

async function loadPaymentConfig() {
    if (paymentConfigLoaded) return paymentConfig;
    if (paymentConfigPromise) return paymentConfigPromise;
    paymentConfigPromise = (async () => {
        try {
            const res = await fetch('/api/store/payment-config', { credentials: 'same-origin' });
            if (res.ok) {
                const data = await res.json().catch(() => null);
                if (data && typeof data === 'object' && !Array.isArray(data)) {
                    paymentConfig = data;
                    paymentConfigLoaded = true;
                    return paymentConfig;
                }
            }
        } catch (_) { /* static local preview without Functions */ }
        paymentConfig = {
            configured: false,
            cod_enabled: true,
            upi_enabled: false,
            upi_id: '',
            payee_name: 'Vadhanya Organic Farm',
            upi_instructions: 'Online checkout backend is not connected yet. Configure Supabase & Cloudflare Pages env vars to enable Manual UPI & real orders.',
            qr_url: ''
        };
        return paymentConfig;
    })().finally(() => { paymentConfigPromise = null; });
    return paymentConfigPromise;
}

function formatShippingLabel(cfg) {
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) || cfg.configured !== true) {
        return 'Shipping calculated at checkout';
    }
    const raw = cfg.free_shipping_threshold_inr;
    let threshold = NaN;
    if (typeof raw === 'number') {
        threshold = raw;
    } else if (typeof raw === 'string') {
        const s = raw.trim();
        if (s && /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) threshold = Number(s);
    }
    if (!Number.isFinite(threshold) || threshold < 0) {
        return 'Shipping calculated at checkout';
    }
    if (threshold === 0) {
        return 'Free Shipping';
    }
    const formatted = Number.isInteger(threshold) ? String(threshold) : threshold.toFixed(2);
    return 'Free Shipping on orders ₹' + formatted + '+';
}

function updateShippingBadges(cfg) {
    const nodes = document.querySelectorAll('.pd-free');
    if (!nodes.length) return;
    const text = formatShippingLabel(cfg);
    nodes.forEach(el => { el.textContent = text; });
}

function setPaymentOptionState(radioEl, enabled) {
    if (!radioEl) return;
    radioEl.disabled = !enabled;
    const opt = radioEl.closest('.ck-pay-option');
    if (opt) {
        opt.setAttribute('aria-disabled', enabled ? 'false' : 'true');
        opt.style.opacity = enabled ? '' : '0.55';
        opt.style.cursor = enabled ? '' : 'not-allowed';
    }
}

function syncUpiInfoVisibility() {
    const upiBox = document.getElementById('upiInfo');
    const payUpi = document.getElementById('payUPI');
    if (!upiBox) return;
    const upiDisabled = !payUpi || payUpi.disabled;
    const shouldShow = upiDisabled || Boolean(payUpi && payUpi.checked);
    upiBox.classList.toggle('show', shouldShow);
}

function bindPaymentOptionHandlers() {
    const payWrap = document.querySelector('.ck-payment');
    if (!payWrap || payWrap.dataset.paymentBound === '1') return;
    payWrap.dataset.paymentBound = '1';

    payWrap.querySelectorAll('.ck-pay-option').forEach(opt => {
        opt.addEventListener('click', e => {
            const radio = opt.querySelector('input[type="radio"][name="payment"]');
            if (!radio) return;
            if (radio.disabled) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (!radio.checked) {
                radio.checked = true;
                radio.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
                syncUpiInfoVisibility();
            }
        });
    });

    payWrap.querySelectorAll('input[type="radio"][name="payment"]').forEach(radio => {
        radio.addEventListener('change', () => {
            if (radio.disabled) {
                radio.checked = false;
            }
            syncUpiInfoVisibility();
        });
    });
}

function enhanceCheckoutPaymentUI(cfg) {
    const upiBox = document.getElementById('upiInfo');
    const payWrap = document.querySelector('.ck-payment');
    const payUpi = document.getElementById('payUPI');
    const payCod = document.getElementById('payCOD');
    const placeBtn = document.querySelector('.ck-place-btn');
    if (!upiBox || !payWrap) return;

    bindPaymentOptionHandlers();

    const codEnabled = !cfg || cfg.cod_enabled !== false;
    const upiEnabled = Boolean(cfg && cfg.upi_enabled && cfg.upi_id);

    setPaymentOptionState(payCod, codEnabled);
    setPaymentOptionState(payUpi, upiEnabled);

    // Never show hardcoded placeholder UPI ID — render admin-configured UPI details safely
    upiBox.textContent = '';
    if (upiEnabled) {
        const lbl = document.createElement('div');
        lbl.style.cssText = 'font-size:0.78rem;color:#5f6e58;margin-bottom:4px;';
        lbl.textContent = 'Pay to ' + (cfg.payee_name || 'Vadhanya Organic Farm') + ' (Manual UPI):';

        const idEl = document.createElement('div');
        idEl.className = 'ck-upi-id';
        idEl.textContent = cfg.upi_id;

        upiBox.append(lbl, idEl);

        if (cfg.qr_url && cfg.qr_url.startsWith('https://')) {
            const qr = document.createElement('img');
            qr.src = cfg.qr_url;
            qr.alt = 'Vadhanya UPI Payment QR Code';
            qr.style.cssText = 'display:block;width:160px;height:160px;object-fit:contain;margin:10px auto;border-radius:10px;border:1px solid #e2dac9;background:#fff;padding:6px;';
            upiBox.appendChild(qr);
        }

        const hint = document.createElement('div');
        hint.style.cssText = 'font-size:0.76rem;color:#5f6e58;margin-top:6px;line-height:1.45;';
        hint.textContent = cfg.upi_instructions || 'Enter your 12-digit UTR / payment reference below. Payments are verified manually by our admin team.';
        upiBox.appendChild(hint);

        const refWrap = document.createElement('div');
        refWrap.className = 'ck-field';
        refWrap.style.marginTop = '10px';
        refWrap.innerHTML = '<label for="ckUpiRef" style="font-size:0.78rem;color:#1F5E3B;font-weight:600;">UPI Payment Reference / UTR (optional now, or submit later)</label>' +
            '<input type="text" id="ckUpiRef" maxlength="64" placeholder="e.g. 412345678901" style="margin-top:4px;width:100%;padding:9px 10px;border:1px solid #cfd8cf;border-radius:8px;font-size:0.86rem;">';
        upiBox.appendChild(refWrap);
    } else {
        const msg = document.createElement('div');
        msg.style.cssText = 'font-size:0.78rem;color:#8c5e0f;background:#fbf2da;padding:10px;border-radius:8px;line-height:1.45;';
        msg.textContent = cfg && cfg.configured
            ? 'Manual UPI is currently disabled in Store Settings. Please select Cash on Delivery (COD).'
            : 'Checkout backend is not connected yet. Configure Supabase & Cloudflare Pages to load the live UPI ID, QR code, and save orders.';
        upiBox.appendChild(msg);
        if (payUpi) payUpi.checked = false;
    }

    if (!codEnabled && payCod) payCod.checked = false;
    if (codEnabled && payCod && (!payUpi || !payUpi.checked)) payCod.checked = true;
    else if (!codEnabled && upiEnabled && payUpi) payUpi.checked = true;

    syncUpiInfoVisibility();

    if (placeBtn) {
        placeBtn.disabled = !codEnabled && !upiEnabled;
    }

    if (!document.getElementById('ckErrorBox')) {
        const err = document.createElement('div');
        err.id = 'ckErrorBox';
        err.style.cssText = 'display:none;margin:10px 0;padding:10px 12px;border-radius:8px;background:#f9e6e3;color:#9c3428;font-size:0.8rem;line-height:1.45;';
        if (placeBtn && placeBtn.parentNode) placeBtn.parentNode.insertBefore(err, placeBtn);
    }

    if (!document.getElementById('ckStatusNote')) {
        const note = document.createElement('div');
        note.id = 'ckStatusNote';
        note.style.cssText = 'font-size:0.74rem;color:#5f6e58;margin-top:8px;text-align:center;line-height:1.4;';
        note.textContent = 'Final order totals are verified server-side. Manual UPI payments remain Pending until verified by an administrator.';
        if (placeBtn && placeBtn.parentNode) placeBtn.parentNode.appendChild(note);
    }
}

function setCheckoutError(msg) {
    const el = document.getElementById('ckErrorBox');
    if (!el) {
        if (msg) showToast(msg);
        return;
    }
    el.textContent = msg || '';
    el.style.display = msg ? 'block' : 'none';
}

function updateCheckoutTotals() {
    const totalEl = document.getElementById('orderTotal');
    const breakdownEl = document.getElementById('ckPriceBreakdown');
    if (!totalEl) return;
    const rawSub = getTotal();
    const freeThresh = Number(paymentConfig?.free_shipping_threshold_inr ?? 599);
    const flatShip = Number(paymentConfig?.flat_shipping_inr ?? 49);
    let sub = rawSub;
    let disc = 0;
    let ship = rawSub >= freeThresh ? 0 : flatShip;
    let grand = Math.max(0, sub - disc + ship);
    if (appliedCoupon) {
        sub = Number(appliedCoupon.subtotal_inr || rawSub);
        disc = Number(appliedCoupon.discount_inr || 0);
        ship = Number(appliedCoupon.shipping_inr || 0);
        grand = Number(appliedCoupon.total_inr || 0);
    }
    if (breakdownEl) {
        breakdownEl.innerHTML =
            '<div class="ck-item" style="font-size:0.8rem;color:#56665b"><span>Subtotal</span><span>₹' + escHtml(sub.toFixed(2)) + '</span></div>' +
            (disc > 0 ? '<div class="ck-item" style="font-size:0.8rem;color:#1F5E3B"><span>Coupon (' + escHtml(appliedCoupon.code) + ')</span><span>−₹' + escHtml(disc.toFixed(2)) + '</span></div>' : '') +
            '<div class="ck-item" style="font-size:0.8rem;color:#56665b"><span>Shipping</span><span>' + (ship === 0 ? 'FREE' : '₹' + escHtml(ship.toFixed(2))) + '</span></div>';
    }
    totalEl.textContent = '₹' + grand.toFixed(2) + (appliedCoupon ? ' (verified est.)' : ' (est.)');
}

function ensureCouponUI() {
    const summary = document.querySelector('.ck-order-summary');
    const totalRow = summary ? summary.querySelector('.ck-total') : null;
    if (!summary || !totalRow) return;

    if (!document.getElementById('ckPriceBreakdown')) {
        const bd = document.createElement('div');
        bd.id = 'ckPriceBreakdown';
        bd.style.cssText = 'border-top:1px dashed #e2dac9;margin-top:8px;padding-top:6px;';
        summary.insertBefore(bd, totalRow);
    }

    if (!document.getElementById('ckCouponWrap')) {
        const wrap = document.createElement('div');
        wrap.id = 'ckCouponWrap';
        wrap.style.cssText = 'margin-top:10px;padding-top:10px;border-top:1px solid #ece6d9;';
        wrap.innerHTML =
            '<label for="ckCouponInput" style="display:block;font-size:0.76rem;font-weight:600;color:#1F5E3B;margin-bottom:5px;">Have a coupon code?</label>' +
            '<div style="display:flex;gap:8px;">' +
            '<input type="text" id="ckCouponInput" maxlength="40" placeholder="Enter code" style="flex:1;padding:7px 10px;border:1px solid #cfd8cf;border-radius:8px;font-size:0.82rem;text-transform:uppercase;">' +
            '<button type="button" id="ckCouponBtn" style="padding:7px 14px;border:none;border-radius:8px;background:#1F5E3B;color:#fff;font-size:0.8rem;font-weight:600;cursor:pointer;">Apply</button>' +
            '</div>' +
            '<div id="ckCouponMsg" style="font-size:0.74rem;margin-top:5px;"></div>';
        summary.appendChild(wrap);

        const btn = wrap.querySelector('#ckCouponBtn');
        const inp = wrap.querySelector('#ckCouponInput');
        const msg = wrap.querySelector('#ckCouponMsg');

        btn.addEventListener('click', async () => {
            if (appliedCoupon) {
                clearAppliedCoupon();
                inp.value = '';
                inp.disabled = false;
                btn.textContent = 'Apply';
                msg.textContent = '';
                updateCheckoutTotals();
                return;
            }
            const code = inp.value.trim().toUpperCase();
            if (!code) {
                msg.textContent = 'Enter a coupon code first.';
                msg.style.color = '#9c3428';
                return;
            }
            btn.disabled = true;
            msg.textContent = 'Checking coupon...';
            msg.style.color = '#56665b';
            try {
                const res = await fetch('/api/store/validate-coupon', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({
                        code,
                        items: cart.map(i => ({ slug: i.id, quantity: i.qty }))
                    })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.valid) {
                    msg.textContent = data.error || 'Coupon could not be applied.';
                    msg.style.color = '#9c3428';
                    btn.disabled = false;
                    return;
                }
                appliedCoupon = data;
                inp.value = data.code;
                inp.disabled = true;
                btn.textContent = 'Remove';
                btn.disabled = false;
                msg.textContent = data.offer_type === 'free_shipping'
                    ? 'Applied ' + data.code + ': Free shipping!'
                    : 'Applied ' + data.code + ': Saved ₹' + Number(data.discount_inr || 0).toFixed(2) + '!';
                msg.style.color = '#1F5E3B';
                updateCheckoutTotals();
            } catch (_) {
                msg.textContent = 'Unable to reach coupon service right now.';
                msg.style.color = '#9c3428';
                btn.disabled = false;
            }
        });
    }

    const inp = document.getElementById('ckCouponInput');
    const btn = document.getElementById('ckCouponBtn');
    const msg = document.getElementById('ckCouponMsg');
    if (inp && btn && msg) {
        if (appliedCoupon) {
            inp.value = appliedCoupon.code;
            inp.disabled = true;
            btn.textContent = 'Remove';
        } else {
            inp.disabled = false;
            btn.textContent = 'Apply';
            msg.textContent = '';
        }
    }
}

async function showCheckout() {
    const panel = document.getElementById('checkoutPanel');
    const itemsEl = document.getElementById('orderItems');
    const totalEl = document.getElementById('orderTotal');
    if (!panel || !itemsEl || !totalEl) return;
    panel.classList.add('active');
    setCheckoutError('');

    itemsEl.textContent = '';
    cart.forEach(i => {
        const row = document.createElement('div');
        row.className = 'ck-item';
        const l = document.createElement('span');
        l.textContent = i.name + ' × ' + i.qty;
        const r = document.createElement('span');
        r.textContent = '₹' + ((Number(i.price) || 0) * (Number(i.qty) || 0)).toFixed(2);
        row.append(l, r);
        itemsEl.appendChild(row);
    });
    ensureCouponUI();
    updateCheckoutTotals();

    const cfg = await loadPaymentConfig();
    enhanceCheckoutPaymentUI(cfg);
    updateCheckoutTotals();
}

async function submitPaymentRefLater(orderNumber, phone) {
    const inp = document.getElementById('lateUpiRef');
    const msg = document.getElementById('lateUpiMsg');
    const btn = document.getElementById('lateUpiBtn');
    if (!inp || !msg) return;
    const ref = inp.value.trim();
    if (ref.length < 6) {
        msg.textContent = 'Enter a valid 6–64 character UPI / UTR reference.';
        msg.style.color = '#9c3428';
        return;
    }
    if (btn) btn.disabled = true;
    msg.textContent = 'Submitting reference...';
    msg.style.color = '#5f6e58';
    try {
        const res = await fetch('/api/orders/payment-reference', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ order_number: orderNumber, phone, payment_reference: ref })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            msg.textContent = data.error || 'Could not submit payment reference.';
            msg.style.color = '#9c3428';
            if (btn) btn.disabled = false;
            return;
        }
        msg.textContent = 'Reference submitted (' + ref + '). Payment status is now "Submitted — Awaiting Admin Verification".';
        msg.style.color = '#1F5E3B';
        inp.disabled = true;
    } catch (_) {
        msg.textContent = 'Network error — please try again.';
        msg.style.color = '#9c3428';
        if (btn) btn.disabled = false;
    }
}

async function placeOrder() {
    if (orderInFlight) return;
    setCheckoutError('');
    const nameEl = document.getElementById('ckName');
    const phoneEl = document.getElementById('ckPhone');
    const addrEl = document.getElementById('ckAddr');
    const name = nameEl ? nameEl.value.trim() : '';
    const phoneRaw = phoneEl ? phoneEl.value.trim() : '';
    const phoneDigits = phoneRaw.replace(/[\s\-()]/g, '');
    const phoneMatch = phoneDigits.match(/^(?:\+?91|0)?([6-9]\d{9})$/);
    const phone = phoneMatch ? phoneMatch[1] : '';
    const addr = addrEl ? addrEl.value.trim() : '';

    if (!cart.length) { setCheckoutError('Your cart is empty.'); return; }
    if (name.length < 2) { setCheckoutError('Please enter your full name.'); return; }
    if (!phone) { setCheckoutError('Please enter a valid 10-digit Indian mobile number.'); return; }
    if (addr.length < 6) { setCheckoutError('Please enter your complete delivery address.'); return; }

    const cfg = paymentConfigLoaded ? paymentConfig : await loadPaymentConfig();
    const codEnabled = !cfg || cfg.cod_enabled !== false;
    const upiEnabled = Boolean(cfg && cfg.upi_enabled && cfg.upi_id);
    const payUpi = document.getElementById('payUPI');
    const payCod = document.getElementById('payCOD');
    const methodEl = document.querySelector('input[name="payment"]:checked');
    if (!methodEl || methodEl.disabled) {
        setCheckoutError('Please select an available payment method.');
        return;
    }
    const method = methodEl.value === 'upi' ? 'upi_manual' : 'cod';
    if (method === 'upi_manual' && (!upiEnabled || (payUpi && payUpi.disabled))) {
        setCheckoutError('Manual UPI payment is currently unavailable. Please choose Cash on Delivery (COD).');
        return;
    }
    if (method === 'cod' && (!codEnabled || (payCod && payCod.disabled))) {
        setCheckoutError('Cash on Delivery is currently unavailable. Please choose another available payment method.');
        return;
    }
    const refEl = document.getElementById('ckUpiRef');
    const upiRef = (method === 'upi_manual' && refEl) ? refEl.value.trim() : '';

    if (method === 'upi_manual' && upiRef && upiRef.length < 6) {
        setCheckoutError('UPI payment reference must be at least 6 characters (or leave blank to submit after paying).');
        return;
    }

    const btn = document.querySelector('.ck-place-btn');
    const origText = btn ? btn.textContent : 'Place Order';
    orderInFlight = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Submitting order...'; }

    try {
        // Send ONLY product identifiers & quantities — prices are computed authoritatively in PostgreSQL
        const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
                shipping: { name, phone, address: addr },
                items: cart.map(i => ({ slug: i.id, quantity: i.qty })),
                payment_method: method,
                payment_reference: upiRef || null,
                coupon_code: appliedCoupon ? appliedCoupon.code : null
            })
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.order) {
            const errMsg = (data && data.error)
                ? data.error
                : 'Order backend is not connected yet (Cloudflare Functions / Supabase required). Your cart has been preserved — no order was placed.';
            setCheckoutError(errMsg);
            return;
        }

        const ord = data.order;
        const p = document.querySelector('.confirm-modal p');
        if (p) {
            p.textContent = '';
            const statusText = ord.payment_status === 'submitted'
                ? 'Submitted — Awaiting Admin Verification'
                : ord.payment_status === 'cod_pending'
                    ? 'COD Pending (pay on delivery)'
                    : 'Pending (please complete UPI transfer and submit reference)';
            const trackHref = (data.authenticated_customer && ord.order_id)
                ? 'track-order.html?order=' + encodeURIComponent(ord.order_id)
                : 'track-order.html';
            const summary = document.createElement('div');
            summary.innerHTML =
                'Order <strong>' + escHtml(ord.order_number) + '</strong> has been recorded.<br>' +
                (Number(ord.discount_inr || 0) > 0 ? 'Discount Applied: <strong>−₹' + escHtml(Number(ord.discount_inr).toFixed(2)) + '</strong><br>' : '') +
                'Shipping: <strong>' + (Number(ord.shipping_inr || 0) === 0 ? 'FREE' : '₹' + escHtml(Number(ord.shipping_inr).toFixed(2))) + '</strong><br>' +
                'Server-Verified Total: <strong>₹' + escHtml(Number(ord.total_inr).toFixed(2)) + '</strong><br>' +
                'Order Status: <strong>Pending</strong><br>' +
                'Payment Status: <strong>' + escHtml(statusText) + '</strong><br>' +
                'We will contact you at <strong>' + escHtml(phone) + '</strong>.<br>' +
                '<a href="' + escHtml(trackHref) + '" style="display:inline-block;margin-top:10px;color:#1F5E3B;font-weight:600;text-decoration:underline;">Track Order Status →</a>';
            p.appendChild(summary);

            if (ord.payment_method === 'upi_manual' && ord.payment_status === 'pending') {
                const box = document.createElement('div');
                box.style.cssText = 'margin-top:14px;padding:12px;border-radius:10px;background:#f5faf6;border:1px solid #cfe0d2;text-align:left;';
                box.innerHTML =
                    '<label for="lateUpiRef" style="display:block;font-size:0.78rem;font-weight:600;color:#1F5E3B;margin-bottom:6px;">Submit UPI Reference / UTR</label>' +
                    '<div style="display:flex;gap:8px;">' +
                    '<input id="lateUpiRef" type="text" maxlength="64" placeholder="12-digit UTR" style="flex:1;padding:8px;border:1px solid #ccc;border-radius:6px;">' +
                    '<button type="button" id="lateUpiBtn" style="padding:8px 14px;border:none;border-radius:6px;background:#1F5E3B;color:#fff;font-weight:600;cursor:pointer;">Submit</button>' +
                    '</div><div id="lateUpiMsg" style="font-size:0.75rem;margin-top:6px;"></div>';
                p.appendChild(box);
                box.querySelector('#lateUpiBtn').addEventListener('click', () => submitPaymentRefLater(ord.order_number, phone));
            }
        }

        document.getElementById('checkoutPanel').classList.remove('active');
        document.getElementById('cartOverlay').classList.remove('active');
        document.body.style.overflow = '';
        if (nameEl) nameEl.value = '';
        if (phoneEl) phoneEl.value = '';
        if (addrEl) addrEl.value = '';
        clearAppliedCoupon();
        cart = [];
        saveCart();
        renderCart();
        document.getElementById('orderConfirm').classList.add('active');

        // Instant toast ONLY after server confirms DB commit
        if (typeof window.vadhanyaOnOrderCommitted === 'function') {
            window.vadhanyaOnOrderCommitted(ord, Boolean(data.authenticated_customer));
        }
    } catch (_) {
        setCheckoutError('Order backend is not reachable right now. Your cart has been preserved — no order was placed.');
    } finally {
        orderInFlight = false;
        if (btn) { btn.disabled = false; btn.textContent = origText; }
    }
}

function closeConfirm() {
    const el = document.getElementById('orderConfirm');
    if (el) el.classList.remove('active');
}

/* ─── Storefront Customer Notifications, Welcome Toast & Realtime Sync ─── */
(function () {
    let custUser = null;
    let custNotifs = [];
    let rtClient = null;
    let ddOpen = false;
    let liveState = 'offline';
    const announcedOrderIds = new Set();
    const shownToastIds = new Set();

    function getToastStack() {
        let s = document.getElementById('vdnToastStack');
        if (!s) {
            s = document.createElement('div');
            s.id = 'vdnToastStack';
            s.className = 'vdn-toast-stack';
            s.setAttribute('aria-live', 'polite');
            document.body.appendChild(s);
        }
        return s;
    }

    function showRichToast({ id = '', title, message = '', tone = 'default', href = '', duration = 5200 }) {
        if (id && shownToastIds.has(id)) return;
        if (id) shownToastIds.add(id);
        const stack = getToastStack();
        const el = document.createElement('div');
        el.className = 'vdn-toast' + (tone === 'gold' ? ' gold' : tone === 'danger' ? ' danger' : '') + (href ? ' clickable' : '');
        el.setAttribute('role', 'status');
        el.innerHTML =
            '<div class="vdn-toast-body">' +
            '<div class="vdn-toast-title">' + escHtml(title) + '</div>' +
            (message ? '<div class="vdn-toast-msg">' + escHtml(message) + '</div>' : '') +
            '</div>' +
            '<button type="button" class="vdn-toast-close" aria-label="Dismiss notification">×</button>';
        const dismiss = () => {
            el.classList.add('out');
            setTimeout(() => el.remove(), 260);
        };
        el.querySelector('.vdn-toast-close').addEventListener('click', (e) => {
            e.stopPropagation();
            dismiss();
        });
        if (href) {
            el.addEventListener('click', () => { window.location.href = href; });
        }
        stack.appendChild(el);
        if (duration > 0) setTimeout(dismiss, duration);
    }

    function fmtRelTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        const diff = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
        if (diff < 60) return 'Just now';
        if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
        if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    }

    function ensureBellUI() {
        let wrap = document.getElementById('vdnBellWrap');
        if (wrap) return wrap;
        const cartBtn = document.getElementById('cartBtn');
        if (!cartBtn || !cartBtn.parentNode) return null;
        wrap = document.createElement('div');
        wrap.id = 'vdnBellWrap';
        wrap.className = 'vdn-bell-wrap';
        wrap.innerHTML =
            '<a href="orders.html" class="vdn-orders-nav-link" aria-label="My Orders" style="font-size:0.8rem;font-weight:600;color:#1F5E3B;text-decoration:none;padding:6px 12px;border-radius:999px;border:1px solid rgba(31,94,59,0.28);background:#f5faf6;margin-right:6px;white-space:nowrap;">My Orders</a>' +
            '<button type="button" class="vdn-bell-btn" id="vdnBellBtn" aria-label="Notifications" aria-expanded="false" aria-haspopup="menu">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/>' +
            '<path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>' +
            '</svg>' +
            '<span class="vdn-bell-badge" id="vdnBellBadge">0</span>' +
            '</button>' +
            '<div class="vdn-dropdown" id="vdnBellDropdown" role="menu" aria-label="Order notifications">' +
            '<div class="vdn-dd-head">' +
            '<span class="vdn-dd-title"><span class="vdn-live-dot" id="vdnLiveDot" title="Realtime status"></span>Notifications</span>' +
            '<button type="button" class="vdn-dd-markall" id="vdnMarkAllBtn">Mark all read</button>' +
            '</div>' +
            '<div class="vdn-dd-list" id="vdnNotifList"><div class="vdn-dd-empty">Loading notifications...</div></div>' +
            '<div class="vdn-dd-foot">' +
            '<a href="orders.html">My Orders →</a>' +
            '<button type="button" id="vdnLogoutBtn">Sign out</button>' +
            '</div>' +
            '</div>';
        cartBtn.parentNode.insertBefore(wrap, cartBtn);

        const btn = wrap.querySelector('#vdnBellBtn');
        const dd = wrap.querySelector('#vdnBellDropdown');
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            ddOpen = !ddOpen;
            dd.classList.toggle('open', ddOpen);
            btn.setAttribute('aria-expanded', ddOpen ? 'true' : 'false');
            if (ddOpen) renderBellList();
        });
        document.addEventListener('click', (e) => {
            if (ddOpen && !wrap.contains(e.target)) {
                ddOpen = false;
                dd.classList.remove('open');
                btn.setAttribute('aria-expanded', 'false');
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && ddOpen) {
                ddOpen = false;
                dd.classList.remove('open');
                btn.setAttribute('aria-expanded', 'false');
            }
        });
        wrap.querySelector('#vdnMarkAllBtn').addEventListener('click', async () => {
            await fetch('/api/notifications/mark-read', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({})
            }).catch(() => {});
            custNotifs = custNotifs.map(n => ({ ...n, is_read: true }));
            renderBellList();
        });
        wrap.querySelector('#vdnLogoutBtn').addEventListener('click', async () => {
            await window.vadhanyaCustomerLogout();
            window.location.href = 'login.html';
        });
        return wrap;
    }

    function updateLiveDot(state) {
        liveState = state;
        const dot = document.getElementById('vdnLiveDot');
        if (!dot) return;
        dot.classList.remove('live', 'reconnecting');
        if (state === 'live') { dot.classList.add('live'); dot.title = 'Live updates connected'; }
        else if (state === 'reconnecting' || state === 'connecting') { dot.classList.add('reconnecting'); dot.title = 'Reconnecting live updates...'; }
        else dot.title = 'Live updates paused';
    }

    function renderBellList(popBadge = false) {
        const badge = document.getElementById('vdnBellBadge');
        const list = document.getElementById('vdnNotifList');
        const unread = custNotifs.filter(n => !n.is_read).length;
        if (badge) {
            badge.textContent = unread > 99 ? '99+' : String(unread);
            badge.classList.toggle('show', unread > 0);
            if (popBadge && unread > 0) {
                badge.classList.remove('pop');
                void badge.offsetWidth;
                badge.classList.add('pop');
            }
        }
        if (!list) return;
        if (!custNotifs.length) {
            list.innerHTML = '<div class="vdn-dd-empty">No notifications yet. Order updates will appear here live!</div>';
            return;
        }
        list.innerHTML = custNotifs.slice(0, 20).map(n => {
            const targetOrder = n.order_id || (n.payload && n.payload.order_id) || '';
            return '<button type="button" class="vdn-dd-item ' + (n.is_read ? 'read' : 'unread') + '" data-nid="' + escHtml(n.id) + '" data-oid="' + escHtml(targetOrder) + '">' +
                '<span class="vdn-dd-item-title">' + escHtml(n.title) + '</span>' +
                '<span class="vdn-dd-item-body">' + escHtml(n.body) + '</span>' +
                '<span class="vdn-dd-item-time">' + escHtml(fmtRelTime(n.created_at)) + '</span>' +
                '</button>';
        }).join('');
        list.querySelectorAll('.vdn-dd-item').forEach(btn => {
            btn.addEventListener('click', async () => {
                const nid = btn.dataset.nid;
                const oid = btn.dataset.oid;
                if (nid) {
                    fetch('/api/notifications/mark-read', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'include',
                        keepalive: true,
                        body: JSON.stringify({ id: nid, is_read: true })
                    }).catch(() => {});
                    custNotifs = custNotifs.map(x => x.id === nid ? { ...x, is_read: true } : x);
                    renderBellList();
                }
                window.location.href = oid ? 'track-order.html?order=' + encodeURIComponent(oid) : 'orders.html';
            });
        });
    }

    async function fetchCustomerNotifications() {
        if (!custUser) return;
        try {
            const r = await fetch('/api/notifications', { credentials: 'include', cache: 'no-store' });
            if (r.status === 401) {
                destroyCustomerRealtime();
                custUser = null;
                const w = document.getElementById('vdnBellWrap');
                if (w) w.remove();
                return;
            }
            if (!r.ok) return;
            const data = await r.json().catch(() => null);
            if (!data || !Array.isArray(data.items)) return;
            custNotifs = data.items;
            if (rtClient) rtClient.seedSeen(custNotifs);
            renderBellList();
        } catch (_) {}
    }

    function loadRealtimeScript() {
        return new Promise((resolve) => {
            if (window.VadhanyaRealtime) { resolve(true); return; }
            const existing = document.querySelector('script[data-vdn-rt]');
            if (existing) {
                existing.addEventListener('load', () => resolve(Boolean(window.VadhanyaRealtime)));
                existing.addEventListener('error', () => resolve(false));
                return;
            }
            const s = document.createElement('script');
            s.src = 'realtime.js';
            s.dataset.vdnRt = '1';
            s.onload = () => resolve(Boolean(window.VadhanyaRealtime));
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
        });
    }

    function destroyCustomerRealtime() {
        if (rtClient) {
            rtClient.destroy();
            rtClient = null;
        }
        updateLiveDot('offline');
    }

    function consumeCustomerWelcome(customerName) {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = params.get('welcome') === '1';
        let fromStorage = null;
        try {
            const raw = sessionStorage.getItem('vadhanyaCustomerWelcome');
            if (raw) {
                fromStorage = JSON.parse(raw);
                sessionStorage.removeItem('vadhanyaCustomerWelcome');
            }
        } catch (_) {}
        if (fromUrl) {
            params.delete('welcome');
            params.delete('auth');
            const qs = params.toString();
            const cleanUrl = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
            try { window.history.replaceState({}, '', cleanUrl); } catch (_) {}
        }
        if (!fromUrl && !fromStorage) return;
        const name = (fromStorage && fromStorage.name) || customerName || '';
        const first = name ? String(name).trim().split(/\s+/)[0] : '';
        showRichToast({
            id: 'cust-welcome',
            title: first ? 'Welcome back, ' + first + '!' : 'Welcome back!',
            message: "You're logged in successfully.",
            tone: 'default',
            duration: 5500
        });
    }

    async function initCustomerNotifications() {
        if (window.location.protocol === 'file:') return;
        try {
            const res = await fetch('/api/auth/customer-session', { credentials: 'include', cache: 'no-store' });
            if (!res.ok) return;
            const sess = await res.json().catch(() => null);
            if (!sess || !sess.configured || !sess.authenticated || !sess.customer?.user_id) {
                return;
            }
            custUser = sess.customer;
            ensureBellUI();
            consumeCustomerWelcome(custUser.name);
            await fetchCustomerNotifications();

            const loaded = await loadRealtimeScript();
            if (loaded && window.VadhanyaRealtime && !rtClient) {
                rtClient = window.VadhanyaRealtime.createRealtimeClient({
                    scope: 'customer',
                    userId: custUser.user_id,
                    onStatus: updateLiveDot,
                    onSync: () => {
                        fetchCustomerNotifications();
                        window.dispatchEvent(new CustomEvent('vadhanya:realtime-sync'));
                    },
                    onInsert: (rec) => {
                        custNotifs = [rec, ...custNotifs.filter(n => n.id !== rec.id)];
                        renderBellList(true);
                        window.dispatchEvent(new CustomEvent('vadhanya:customer-notification', { detail: rec }));
                        const oid = rec.order_id || (rec.payload && rec.payload.order_id) || '';
                        // Skip duplicate toast if placeOrder() already announced this order commit
                        if (rec.event_type === 'order_placed' && oid && announcedOrderIds.has(oid)) {
                            return;
                        }
                        showRichToast({
                            id: 'notif-' + rec.id,
                            title: rec.title || 'Order Update',
                            message: rec.body || '',
                            tone: rec.severity === 'warning' ? 'gold' : rec.severity === 'danger' ? 'danger' : 'default',
                            href: oid ? 'track-order.html?order=' + encodeURIComponent(oid) : 'orders.html'
                        });
                    },
                    onUpdate: (rec) => {
                        custNotifs = custNotifs.map(n => n.id === rec.id ? { ...n, ...rec } : n);
                        renderBellList();
                    },
                    onOrderUpdate: (ord) => {
                        window.dispatchEvent(new CustomEvent('vadhanya:order-update', { detail: ord }));
                    },
                    onSessionExpired: () => {
                        destroyCustomerRealtime();
                    }
                });
                if (custNotifs.length) rtClient.seedSeen(custNotifs);
            }
        } catch (_) {}
    }

    window.vadhanyaOnOrderCommitted = function (ord, isAuthenticated) {
        if (!ord || !ord.order_number) return;
        if (ord.order_id) announcedOrderIds.add(ord.order_id);
        const targetHref = (isAuthenticated || custUser) && ord.order_id
            ? 'track-order.html?order=' + encodeURIComponent(ord.order_id)
            : '';
        showRichToast({
            id: 'order-placed-' + (ord.order_id || ord.order_number),
            title: 'Order Confirmed: ' + ord.order_number,
            message: 'Total ₹' + Number(ord.total_inr || 0).toFixed(2) + ' · Status: Order Placed.' + (targetHref ? ' Tap to track order.' : ''),
            tone: 'default',
            href: targetHref,
            duration: 6500
        });
        if (custUser) {
            setTimeout(fetchCustomerNotifications, 350);
        }
    };

    window.vadhanyaCustomerLogout = async function () {
        destroyCustomerRealtime();
        custUser = null;
        custNotifs = [];
        try { sessionStorage.removeItem('vadhanyaCustomerWelcome'); } catch (_) {}
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
        const w = document.getElementById('vdnBellWrap');
        if (w) w.remove();
    };

    window.vadhanyaShowToast = showRichToast;

    document.addEventListener('DOMContentLoaded', initCustomerNotifications);
})();

document.addEventListener('DOMContentLoaded', () => {
    updateCartBadge();
    bindPaymentOptionHandlers();
    const cartIcon = document.getElementById('cartBtn');
    const cartOverlay = document.getElementById('cartOverlay');
    const cartClose = document.getElementById('cartClose');
    if (cartIcon) cartIcon.addEventListener('click', openCart);
    if (cartClose) cartClose.addEventListener('click', closeCart);
    if (cartOverlay) cartOverlay.addEventListener('click', e => {
        const ck = document.getElementById('checkoutPanel');
        if (e.target === cartOverlay && (!ck || !ck.classList.contains('active'))) closeCart();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeCart(); closeConfirm(); } });
    if (window.location.protocol !== 'file:' && document.querySelector('.pd-free')) {
        loadPaymentConfig().then(updateShippingBadges);
    }
    if (window.location.protocol !== 'file:' && !window.vadhanyaCatalog && !document.querySelector('script[data-vdc-cat]')) {
        const sc = document.createElement('script');
        sc.src = 'store-catalog.js';
        sc.dataset.vdcCat = '1';
        document.head.appendChild(sc);
    }
});
