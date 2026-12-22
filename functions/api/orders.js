/* POST /api/orders — Atomic server-verified order creation (COD & Manual UPI only)
   SECURITY:
   - Prices, discounts, shipping, totals, and combined stock are computed ONLY in PostgreSQL.
   - Strict input validation: never coerces invalid/decimal/zero/negative quantities to 1.
   - Rate limiting NOTE: Cloudflare Pages wrangler.toml currently has NO shared rate-limiting,
     KV, Durable Object, or Turnstile binding configured. Do NOT add an in-memory Map here.
     Configure Cloudflare WAF Rate Limiting rules on POST /api/orders before production launch. */
import {
  CUST_COOKIE,
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  json,
  readJsonResult,
  parseCookies,
  getVerifiedUserResult,
  supabaseService,
  callRpc,
  cleanText,
  normalizeIndianPhone,
  isUuid,
  sanitizeRpcError
} from '../_lib/supabase.js';
import { dispatchOrderPlacedPush } from '../_lib/webpush.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PINCODE_RE = /^[1-9]\d{5}$/;
const SLUG_RE = /^[a-z0-9-]+$/i;
const COUPON_RE = /^[A-Z0-9_-]{2,40}$/;
const UPI_REF_RE = /^[A-Za-z0-9\-_/\s]{6,64}$/;

function parseStrictPositiveInt(raw, min, max) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < min || raw > max) return null;
    return raw;
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n < min || n > max) return null;
    return n;
  }
  return null;
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 32768);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = parsed.data;

  const paymentMethod = body.payment_method;
  if (paymentMethod !== 'cod' && paymentMethod !== 'upi_manual') {
    return json({ error: 'Unsupported payment method. Only Cash on Delivery (COD) and Manual UPI are accepted.' }, 400);
  }

  if (!body.shipping || typeof body.shipping !== 'object' || Array.isArray(body.shipping)) {
    return json({ error: 'Shipping details are required.' }, 400);
  }

  const rawEmail = body.shipping.email == null ? '' : (typeof body.shipping.email === 'string' ? body.shipping.email.trim() : null);
  if (rawEmail === null || rawEmail.length > 180 || (rawEmail !== '' && !EMAIL_RE.test(rawEmail))) {
    return json({ error: 'Please enter a valid email address.' }, 400);
  }

  const rawPincode = body.shipping.pincode == null ? '' : (typeof body.shipping.pincode === 'string' || typeof body.shipping.pincode === 'number' ? String(body.shipping.pincode).trim() : null);
  if (rawPincode === null || (rawPincode !== '' && !PINCODE_RE.test(rawPincode))) {
    return json({ error: 'PIN code must be exactly 6 digits.' }, 400);
  }

  const phone = normalizeIndianPhone(body.shipping.phone);
  const shipping = {
    name: typeof body.shipping.name === 'string' ? cleanText(body.shipping.name, 120) : '',
    phone,
    email: rawEmail.toLowerCase(),
    address: typeof body.shipping.address === 'string' ? cleanText(body.shipping.address, 400) : '',
    city: typeof body.shipping.city === 'string' ? cleanText(body.shipping.city, 80) : '',
    state: typeof body.shipping.state === 'string' ? cleanText(body.shipping.state, 80) : '',
    pincode: rawPincode
  };
  if (shipping.name.length < 2) return json({ error: 'Full name is required.' }, 400);
  if (!shipping.phone) return json({ error: 'Valid 10-digit mobile number is required.' }, 400);
  if (shipping.address.length < 6) return json({ error: 'Delivery address is required.' }, 400);

  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) {
    return json({ error: 'Cart must contain between 1 and 50 items.' }, 400);
  }

  // Strip any client-supplied price/total/discount/stock fields; reject malformed items instead of coercing or filtering
  const safeItems = [];
  for (let i = 0; i < body.items.length; i++) {
    const it = body.items[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) {
      return json({ error: `Invalid cart item at position ${i + 1}.` }, 400);
    }
    const rawSlug = it.slug !== undefined ? it.slug : it.id;
    const slug = rawSlug == null ? '' : (typeof rawSlug === 'string' ? rawSlug.trim().toLowerCase() : null);
    const rawPid = it.product_id;
    const productId = rawPid == null ? '' : (typeof rawPid === 'string' ? rawPid.trim() : null);

    if (slug === null || (slug !== '' && (slug.length > 120 || !SLUG_RE.test(slug)))) {
      return json({ error: `Invalid product identifier at item ${i + 1}.` }, 400);
    }
    if (productId === null || (productId !== '' && !isUuid(productId))) {
      return json({ error: `Invalid product_id at item ${i + 1}.` }, 400);
    }
    if (!slug && !productId) {
      return json({ error: `Missing product identifier at item ${i + 1}.` }, 400);
    }

    const rawQty = it.quantity !== undefined ? it.quantity : it.qty;
    const quantity = parseStrictPositiveInt(rawQty, 1, 100);
    if (quantity === null) {
      return json({ error: `Item ${i + 1} quantity must be a whole number between 1 and 100.` }, 400);
    }

    safeItems.push({ slug, product_id: productId, quantity });
  }

  let upiRef = null;
  if (paymentMethod === 'upi_manual' && body.payment_reference != null && body.payment_reference !== '') {
    if (typeof body.payment_reference !== 'string') {
      return json({ error: 'UPI payment reference must be a string.' }, 400);
    }
    upiRef = cleanText(body.payment_reference, 64);
    if (upiRef && (upiRef.replace(/\s+/g, '').length < 6 || !UPI_REF_RE.test(upiRef))) {
      return json({ error: 'UPI payment reference must be 6–64 alphanumeric characters.' }, 400);
    }
    if (!upiRef) upiRef = null;
  }

  // Optional authenticated customer association
  const cookies = parseCookies(request);
  let user = null;
  if (cookies[CUST_COOKIE]) {
    const userLookup = await getVerifiedUserResult(env, cookies[CUST_COOKIE]);
    if (!userLookup.ok && userLookup.status === 502) {
      return json({ error: 'Authentication service is temporarily unavailable. Please try again.' }, 502);
    }
    user = userLookup.ok ? userLookup.user : null;
  }

  const SAFE_ORDER_ERRS = [
    'Unsupported payment method',
    'Order must contain',
    'Customer name is required',
    'Valid 10-digit phone',
    'Delivery address is required',
    'PIN code must be',
    'Valid email address',
    'Cash on Delivery is currently disabled',
    'Manual UPI payment is not enabled',
    'Invalid cart item',
    'Item quantity must be',
    'Invalid item quantity',
    'Each cart item must include',
    'Product unavailable',
    'Invalid product_id',
    'Product identifier mismatch',
    'Inventory record missing',
    'Insufficient stock',
    'Unable to resolve customer account',
    'Invalid aggregated quantity'
  ];

  let couponCode = null;
  if (body.coupon_code != null && body.coupon_code !== '') {
    if (typeof body.coupon_code !== 'string') {
      return json({ error: 'Coupon code must be a string.' }, 400);
    }
    const candidate = cleanText(body.coupon_code, 40).toUpperCase();
    if (!COUPON_RE.test(candidate)) {
      return json({ error: 'Invalid coupon code format.' }, 400);
    }
    let offRes;
    try {
      offRes = await supabaseService(
        env,
        `/rest/v1/offers?code=eq.${encodeURIComponent(candidate)}&select=code,is_active,starts_at,ends_at,used_count,usage_limit,min_order_inr&limit=1`
      );
    } catch (_) {
      return json({ error: 'Unable to verify coupon right now. Please try again.' }, 502);
    }
    if (!offRes.ok) {
      return json({ error: 'Unable to verify coupon right now.' }, 502);
    }
    const offer = Array.isArray(offRes.data) && offRes.data[0] ? offRes.data[0] : null;
    const today = new Date().toISOString().slice(0, 10);
    if (!offer || !offer.is_active) {
      return json({ error: 'This coupon code is invalid or inactive.' }, 400);
    }
    if (offer.starts_at && offer.starts_at > today) {
      return json({ error: 'This coupon code is not active yet.' }, 400);
    }
    if (offer.ends_at && offer.ends_at < today) {
      return json({ error: 'This coupon code has expired.' }, 400);
    }
    if (Number(offer.used_count || 0) >= Number(offer.usage_limit || 0)) {
      return json({ error: 'This coupon code has reached its usage limit.' }, 400);
    }
    const minOrder = Number(offer.min_order_inr || 0);
    if (minOrder > 0) {
      const slugs = [...new Set(safeItems.map(i => i.slug).filter(Boolean))];
      const pids = [...new Set(safeItems.map(i => i.product_id).filter(Boolean))];
      const filters = [];
      if (slugs.length) filters.push(`slug.in.(${slugs.map(encodeURIComponent).join(',')})`);
      if (pids.length) filters.push(`id.in.(${pids.map(encodeURIComponent).join(',')})`);
      if (filters.length) {
        let pRes;
        try {
          pRes = await supabaseService(env, `/rest/v1/products?is_active=eq.true&or=(${filters.join(',')})&select=id,slug,price_inr`);
        } catch (_) {
          return json({ error: 'Unable to verify coupon minimum right now. Please try again.' }, 502);
        }
        if (pRes.ok && Array.isArray(pRes.data)) {
          const bySlug = new Map(pRes.data.map(p => [p.slug, p]));
          const byId = new Map(pRes.data.map(p => [p.id, p]));
          let sub = 0;
          let allMatched = true;
          for (const it of safeItems) {
            const p = (it.product_id && byId.get(it.product_id)) || (it.slug && bySlug.get(it.slug));
            if (!p) { allMatched = false; break; }
            sub += Number(p.price_inr || 0) * it.quantity;
          }
          if (allMatched && Math.round(sub * 100) / 100 < minOrder) {
            return json({ error: `Minimum order of ₹${minOrder.toFixed(0)} is required for coupon ${offer.code}.` }, 400);
          }
        }
      }
    }
    couponCode = offer.code;
  }

  let rpcRes;
  try {
    rpcRes = await callRpc(env, 'create_order_atomic', {
      p_auth_user_id: user ? user.id : null,
      p_shipping: shipping,
      p_items: safeItems,
      p_payment_method: paymentMethod,
      p_payment_reference: upiRef,
      p_customer_note: typeof body.customer_note === 'string' ? cleanText(body.customer_note, 400) : '',
      p_coupon_code: couponCode
    });
  } catch (_) {
    return json({ error: 'Order service is unreachable right now. Please try again.' }, 502);
  }

  if (!rpcRes.ok) {
    const msg = sanitizeRpcError(rpcRes.data?.message, 'Could not place order. Please review your cart and try again.', SAFE_ORDER_ERRS);
    return json({ error: msg }, 400);
  }

  const pushWork = dispatchOrderPlacedPush(env, {
    order: rpcRes.data,
    authUserId: user ? user.id : null,
    items: safeItems
  });
  if (typeof waitUntil === 'function') waitUntil(pushWork);

  return json({ ok: true, order: rpcRes.data, authenticated_customer: Boolean(user) }, 201);
}
