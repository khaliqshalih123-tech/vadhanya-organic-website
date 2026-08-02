let cart = JSON.parse(localStorage.getItem('vadhanyaCart')) || [];

function saveCart() {
    localStorage.setItem('vadhanyaCart', JSON.stringify(cart));
    updateCartBadge();
}

function updateCartBadge() {
    const count = cart.reduce((s, i) => s + i.qty, 0);
    document.querySelectorAll('.cart-badge').forEach(b => {
        b.textContent = count;
        b.style.display = count > 0 ? 'flex' : 'none';
        b.classList.remove('pop');
        void b.offsetWidth;
        if (count > 0) b.classList.add('pop');
    });
}

function addToCart(name, price, img, id, qty) {
    qty = qty || 1;
    const existing = cart.find(i => i.id === id);
    if (existing) {
        existing.qty += qty;
    } else {
        cart.push({ id, name, price, img, qty });
    }
    saveCart();
    showToast(name + ' added to cart');
}

function removeFromCart(id) {
    cart = cart.filter(i => i.id !== id);
    saveCart();
    renderCart();
}

function updateQty(id, delta) {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    item.qty += delta;
    if (item.qty < 1) {
        removeFromCart(id);
        return;
    }
    saveCart();
    renderCart();
}

function getTotal() {
    return cart.reduce((s, i) => s + i.price * i.qty, 0);
}

function getCount() {
    return cart.reduce((s, i) => s + i.qty, 0);
}

function renderCart() {
    const el = document.getElementById('cartItems');
    const totalEl = document.getElementById('cartTotal');
    if (!el) return;
    if (!cart.length) {
        el.innerHTML = '<div class="cart-empty">Your cart is empty</div>';
        totalEl.textContent = '₹0';
        document.querySelector('.cart-checkout-wrap').style.display = 'none';
        return;
    }
    document.querySelector('.cart-checkout-wrap').style.display = 'block';
    let html = '';
    cart.forEach(i => {
        html += '<div class="cart-item">';
        html += '<img src="' + i.img + '" alt="' + i.name + '">';
        html += '<div class="cart-item-info">';
        html += '<div class="cart-item-name">' + i.name + '</div>';
        html += '<div class="cart-item-price">₹' + (i.price * i.qty).toFixed(2) + '</div>';
        html += '<div class="cart-qty">';
        html += '<button onclick="updateQty(\'' + i.id + '\',-1)">−</button>';
        html += '<span>' + i.qty + '</span>';
        html += '<button onclick="updateQty(\'' + i.id + '\',1)">+</button>';
        html += '</div></div>';
        html += '<button class="cart-remove" onclick="removeFromCart(\'' + i.id + '\')">✕</button>';
        html += '</div>';
    });
    el.innerHTML = html;
    totalEl.textContent = '₹' + getTotal().toFixed(2);
}

function openCart() {
    renderCart();
    document.getElementById('cartOverlay').classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeCart() {
    document.getElementById('cartOverlay').classList.remove('active');
    document.getElementById('checkoutPanel').classList.remove('active');
    document.body.style.overflow = '';
}

function showToast(msg) {
    let t = document.createElement('div');
    t.className = 'cart-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, 2500);
}

function showCheckout() {
    document.getElementById('checkoutPanel').classList.add('active');
    document.getElementById('orderItems').innerHTML = cart.map(i =>
        '<div class="ck-item"><span>' + i.name + ' × ' + i.qty + '</span><span>₹' + (i.price * i.qty).toFixed(2) + '</span></div>'
    ).join('');
    document.getElementById('orderTotal').textContent = '₹' + getTotal().toFixed(2);
}

function placeOrder() {
    const name = document.getElementById('ckName').value.trim();
    const phone = document.getElementById('ckPhone').value.trim();
    const addr = document.getElementById('ckAddr').value.trim();
    if (!name || !phone || !addr) { alert('Please fill in all fields'); return; }
    const method = document.querySelector('input[name="payment"]:checked');
    const methodName = method ? (method.value === 'upi' ? 'UPI Payment' : 'Cash on Delivery') : 'Cash on Delivery';
    document.querySelector('.confirm-modal p').innerHTML = 'Your order has been placed successfully.<br>Payment: <strong>' + methodName + '</strong><br>We will contact you at <strong>' + phone + '</strong> to confirm.';
    document.getElementById('checkoutPanel').classList.remove('active');
    document.getElementById('cartOverlay').classList.remove('active');
    document.body.style.overflow = '';
    document.getElementById('ckName').value = '';
    document.getElementById('ckPhone').value = '';
    document.getElementById('ckAddr').value = '';
    cart = [];
    saveCart();
    renderCart();
    document.getElementById('orderConfirm').classList.add('active');
}

function closeConfirm() {
    document.getElementById('orderConfirm').classList.remove('active');
}

document.addEventListener('DOMContentLoaded', () => {
    updateCartBadge();
    const cartIcon = document.getElementById('cartBtn');
    const cartOverlay = document.getElementById('cartOverlay');
    const cartClose = document.getElementById('cartClose');
    if (cartIcon) cartIcon.addEventListener('click', openCart);
    if (cartClose) cartClose.addEventListener('click', closeCart);
    if (cartOverlay) cartOverlay.addEventListener('click', e => {
        if (e.target === cartOverlay && !document.getElementById('checkoutPanel').classList.contains('active')) closeCart();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeCart(); closeConfirm(); } });
});
