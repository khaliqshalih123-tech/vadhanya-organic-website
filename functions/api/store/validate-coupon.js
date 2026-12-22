/* POST /api/store/validate-coupon — Server-side coupon preview & pricing check
   SECURITY:
   - Never trusts browser prices/subtotals/discounts; reads active products & shipping rules from DB.
   - Only validates a single submitted code (never enumerates active coupon codes).
   - Mirrors create_order_atomic() math in supabase/migrations/0006_security_hardening.sql.
   - Final redemption & usage_limit enforcement still happens atomically in PostgreSQL FOR UPDATE. */
import {
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  readJsonResult,
  supabaseService,
  cleanText,
  isUuid,
  json
} from '../../_lib/supabase.js';

const COUPON_RE = /^[A-Z0-9_-]{2,40}$/;
const SLUG_RE = /^[a-z0-9-]+$/i;

function parsePosInt(raw) {
  if (typeof raw === 'number') return Number.isInteger(raw) && raw >= 1 && raw <= 100 ? raw : null;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return Number.isSafeInteger(n) && n >= 1 && n <= 100 ? n : null;
  }
  return null;
}

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 16384);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const body = parsed.data;
  const code = typeof body.code === 'string' ? cleanText(body.code, 40).toUpperCase() : '';
  if (!COUPON_RE.test(code)) {
    return json({ valid: false, error: 'Enter a valid coupon code.' }, 400);
  }

  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) {
    return json({ valid: false, error: 'Your cart must contain between 1 and 50 items.' }, 400);
  }

  const items = [];
  for (let i = 0; i < body.items.length; i++) {
    const it = body.items[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) {
      return json({ valid: false, error: 'Invalid cart item.' }, 400);
    }
    const rawSlug = it.slug !== undefined ? it.slug : it.id;
    const slug = rawSlug == null ? '' : (typeof rawSlug === 'string' ? rawSlug.trim().toLowerCase() : null);
    const productId = it.product_id == null ? '' : (typeof it.product_id === 'string' ? it.product_id.trim() : null);
    const qty = parsePosInt(it.quantity !== undefined ? it.quantity : it.qty);
    if (slug === null || (slug !== '' && (slug.length > 120 || !SLUG_RE.test(slug)))) {
      return json({ valid: false, error: 'Invalid product identifier.' }, 400);
    }
    if (productId === null || (productId !== '' && !isUuid(productId))) {
      return json({ valid: false, error: 'Invalid product ID.' }, 400);
    }
    if ((!slug && !productId) || qty === null) {
      return json({ valid: false, error: 'Invalid cart item quantity.' }, 400);
    }
    items.push({ slug, product_id: productId, quantity: qty });
  }

  const slugs = [...new Set(items.map(i => i.slug).filter(Boolean))];
  const pids = [...new Set(items.map(i => i.product_id).filter(Boolean))];
  const filters = [];
  if (slugs.length) filters.push(`slug.in.(${slugs.map(encodeURIComponent).join(',')})`);
  if (pids.length) filters.push(`id.in.(${pids.map(encodeURIComponent).join(',')})`);

  let offerRes, prodRes, shipRes;
  try {
    [offerRes, prodRes, shipRes] = await Promise.all([
      supabaseService(
        env,
        `/rest/v1/offers?code=eq.${encodeURIComponent(code)}&select=id,code,title,offer_type,value_num,min_order_inr,usage_limit,used_count,starts_at,ends_at,is_active&limit=1`
      ),
      supabaseService(
        env,
        `/rest/v1/products?is_active=eq.true&or=(${filters.join(',')})&select=id,slug,name,price_inr`
      ),
      supabaseService(
        env,
        '/rest/v1/store_settings?key=eq.shipping_rules&select=value&limit=1'
      )
    ]);
  } catch (_) {
    return json({ valid: false, error: 'Coupon verification service is unreachable right now.' }, 502);
  }

  if (!offerRes.ok || !prodRes.ok || !shipRes.ok) {
    return json({ valid: false, error: 'Unable to validate coupon right now.' }, 502);
  }

  const offer = Array.isArray(offerRes.data) && offerRes.data[0] ? offerRes.data[0] : null;
  const today = new Date().toISOString().slice(0, 10);
  if (!offer || !offer.is_active) {
    return json({ valid: false, error: 'Coupon code is invalid or inactive.' }, 400);
  }
  if (offer.starts_at && offer.starts_at > today) {
    return json({ valid: false, error: 'This coupon is not active yet.' }, 400);
  }
  if (offer.ends_at && offer.ends_at < today) {
    return json({ valid: false, error: 'This coupon has expired.' }, 400);
  }
  if (Number(offer.used_count || 0) >= Number(offer.usage_limit || 0)) {
    return json({ valid: false, error: 'This coupon has reached its usage limit.' }, 400);
  }

  const bySlug = new Map((Array.isArray(prodRes.data) ? prodRes.data : []).map(p => [p.slug, p]));
  const byId = new Map((Array.isArray(prodRes.data) ? prodRes.data : []).map(p => [p.id, p]));
  const aggQty = new Map();

  for (const it of items) {
    const pBySlug = it.slug ? bySlug.get(it.slug) : null;
    const pById = it.product_id ? byId.get(it.product_id) : null;
    if (it.slug && !pBySlug) return json({ valid: false, error: 'One or more cart products are unavailable.' }, 400);
    if (it.product_id && !pById) return json({ valid: false, error: 'One or more cart products are unavailable.' }, 400);
    if (pBySlug && pById && pBySlug.id !== pById.id) {
      return json({ valid: false, error: 'Product identifier mismatch in cart.' }, 400);
    }
    const prod = pById || pBySlug;
    aggQty.set(prod.id, (aggQty.get(prod.id) || 0) + it.quantity);
  }

  let subtotal = 0;
  for (const [id, qty] of aggQty.entries()) {
    const prod = byId.get(id);
    subtotal += Number(prod.price_inr || 0) * qty;
  }
  subtotal = Math.round(subtotal * 100) / 100;

  const minOrder = Number(offer.min_order_inr || 0);
  if (subtotal < minOrder) {
    return json({ valid: false, error: `Minimum order of ₹${minOrder.toFixed(0)} is required for ${offer.code}.` }, 400);
  }

  const valueNum = Number(offer.value_num || 0);
  let discount = 0;
  if (offer.offer_type === 'percentage') {
    discount = Math.min(subtotal, Math.round(subtotal * (Math.min(100, valueNum) / 100) * 100) / 100);
  } else if (offer.offer_type === 'fixed') {
    discount = Math.min(subtotal, valueNum);
  }

  const shipCfg = (Array.isArray(shipRes.data) && shipRes.data[0]?.value) || {};
  const freeThresh = Number(shipCfg.free_shipping_threshold_inr ?? 599);
  const flatShip = Number(shipCfg.flat_shipping_inr ?? 49);
  const shipping = offer.offer_type === 'free_shipping'
    ? 0
    : ((subtotal - discount) >= freeThresh ? 0 : flatShip);
  const total = Math.max(0, Math.round((subtotal - discount + shipping) * 100) / 100);

  return json({
    valid: true,
    code: offer.code,
    title: offer.title || offer.code,
    offer_type: offer.offer_type,
    value_num: valueNum,
    min_order_inr: minOrder,
    subtotal_inr: subtotal,
    discount_inr: discount,
    shipping_inr: shipping,
    total_inr: total
  });
}
