/* GET & POST /api/store/reviews — Published product reviews & verified-purchase submission
   SECURITY:
   - GET returns ONLY status='published' reviews (zero customer_id or contact PII).
   - POST requires authenticated customer session (requireCustomer) + same-origin check.
   - Verifies customer has at least one DELIVERED order containing the reviewed product.
   - Enforces one review per (customer_id, product_id).
   - Always saves new reviews with status='pending' for admin moderation before publication. */
import {
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  requireCustomer,
  readJsonResult,
  supabaseService,
  isMissingColumnError,
  cleanText,
  json
} from '../../_lib/supabase.js';
import { sendPushToAdminRoles } from '../../_lib/webpush.js';

const SLUG_RE = /^[a-z0-9-]+$/;
const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache'
};

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) {
    return json({ configured: false, items: [], count: 0, average_rating: 0 }, 200, NO_CACHE);
  }
  const url = new URL(request.url);
  const slug = (url.searchParams.get('slug') || '').trim().toLowerCase();
  if (!slug || !SLUG_RE.test(slug)) {
    return json({ error: 'Valid product slug is required.' }, 400, NO_CACHE);
  }

  let prodRes;
  try {
    prodRes = await supabaseService(env, `/rest/v1/products?slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&select=id&limit=1`);
  } catch (_) {
    return json({ error: 'Reviews service unreachable right now.' }, 502, NO_CACHE);
  }
  if (!prodRes.ok) return json({ error: 'Unable to load product reviews.' }, 502, NO_CACHE);
  const productId = Array.isArray(prodRes.data) && prodRes.data[0]?.id;
  if (!productId) {
    return json({ configured: true, items: [], count: 0, average_rating: 0 }, 200, NO_CACHE);
  }

  let revRes;
  try {
    revRes = await supabaseService(
      env,
      `/rest/v1/reviews?product_id=eq.${encodeURIComponent(productId)}&status=eq.published&select=id,author_name,city,rating,title,body,admin_reply,verified_purchase,created_at&order=created_at.desc&limit=50`
    );
  } catch (_) {
    return json({ error: 'Reviews service unreachable right now.' }, 502, NO_CACHE);
  }
  if (!revRes.ok || !Array.isArray(revRes.data)) {
    return json({ error: 'Unable to load reviews.' }, 502, NO_CACHE);
  }

  const items = revRes.data;
  const count = items.length;
  const avg = count ? Math.round((items.reduce((s, r) => s + Number(r.rating || 0), 0) / count) * 10) / 10 : 0;

  return json({ configured: true, items, count, average_rating: avg }, 200, NO_CACHE);
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonResult(request, 8192);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = parsed.data;

  const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  const rating = (typeof body.rating === 'number' || (typeof body.rating === 'string' && /^\d+$/.test(body.rating.trim())))
    ? Number(typeof body.rating === 'string' ? body.rating.trim() : body.rating)
    : NaN;
  const title = typeof body.title === 'string' ? cleanText(body.title, 120) : '';
  const reviewBody = typeof body.body === 'string' ? cleanText(body.body, 1000) : '';
  const city = typeof body.city === 'string' ? cleanText(body.city, 80) : '';

  if (!slug || !SLUG_RE.test(slug)) {
    return json({ error: 'Valid product slug is required.' }, 400);
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return json({ error: 'Rating must be a whole number from 1 to 5.' }, 400);
  }
  if (reviewBody.length < 10) {
    return json({ error: 'Please write at least 10 characters in your review.' }, 400);
  }

  let prodRes, custRes;
  try {
    [prodRes, custRes] = await Promise.all([
      supabaseService(env, `/rest/v1/products?slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&select=id,name&limit=1`),
      supabaseService(env, `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(auth.user.id)}&select=id,full_name,city&limit=1`)
    ]);
  } catch (_) {
    return json({ error: 'Review service is unreachable right now.' }, 502);
  }
  if (!prodRes.ok || !custRes.ok) {
    return json({ error: 'Unable to process review right now.' }, 502);
  }
  const product = Array.isArray(prodRes.data) && prodRes.data[0] ? prodRes.data[0] : null;
  if (!product) {
    return json({ error: 'Product not found.' }, 404);
  }
  const customer = Array.isArray(custRes.data) && custRes.data[0] ? custRes.data[0] : null;
  if (!customer) {
    return json({ error: 'Only verified buyers with a delivered order can review this product.' }, 403);
  }

  let ordRes, dupRes;
  try {
    [ordRes, dupRes] = await Promise.all([
      supabaseService(
        env,
        `/rest/v1/orders?customer_id=eq.${encodeURIComponent(customer.id)}&status=eq.delivered&select=id,order_items!inner(product_id)&order_items.product_id=eq.${encodeURIComponent(product.id)}&limit=1`
      ),
      supabaseService(
        env,
        `/rest/v1/reviews?customer_id=eq.${encodeURIComponent(customer.id)}&product_id=eq.${encodeURIComponent(product.id)}&select=id&limit=1`
      )
    ]);
  } catch (_) {
    return json({ error: 'Unable to verify purchase eligibility right now.' }, 502);
  }
  if (!ordRes.ok || !dupRes.ok) {
    return json({ error: 'Unable to verify purchase eligibility right now.' }, 502);
  }
  if (!Array.isArray(ordRes.data) || !ordRes.data.length) {
    return json({ error: 'Reviews are restricted to customers with a delivered order for this product.' }, 403);
  }
  if (Array.isArray(dupRes.data) && dupRes.data.length) {
    return json({ error: 'You have already submitted a review for this product.' }, 409);
  }

  const authorName = cleanText(customer.full_name || auth.user.user_metadata?.full_name || 'Customer', 80);
  let insRes;
  try {
    insRes = await supabaseService(env, '/rest/v1/reviews', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        product_id: product.id,
        customer_id: customer.id,
        author_name: authorName,
        city: city || cleanText(customer.city || '', 80),
        rating,
        title,
        body: reviewBody,
        status: 'pending',
        verified_purchase: true
      }
    });
  } catch (_) {
    return json({ error: 'Could not submit review right now.' }, 502);
  }
  if (!insRes.ok || !Array.isArray(insRes.data) || !insRes.data[0]) {
    if (insRes.status === 409 || String(insRes.data?.code || '') === '23505') {
      return json({ error: 'You have already submitted a review for this product.' }, 409);
    }
    return json({ error: 'Could not save your review. Please try again.' }, 502);
  }

  const saved = insRes.data[0];

  // Best-effort role-scoped notification to owner & support admins
  try {
    const admRes = await supabaseService(
      env,
      '/rest/v1/admin_users?is_active=eq.true&role=in.(owner,support)&select=user_id'
    );
    if (admRes.ok && Array.isArray(admRes.data) && admRes.data.length) {
      const notifs = admRes.data.map(a => ({
        recipient_scope: 'admin',
        recipient_user_id: a.user_id,
        event_type: 'review_submitted',
        event_key: `review_submitted:${saved.id}`,
        category: 'review',
        severity: 'info',
        title: `New review pending: ${product.name}`,
        body: `${rating}/5 ★ verified-purchase review awaiting moderation.`,
        link_route: 'reviews',
        payload: { review_id: saved.id, product_id: product.id, rating }
      }));
      const nRes = await supabaseService(env, '/rest/v1/notifications', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: notifs
      });
      if (isMissingColumnError(nRes)) {
        // Older DB schema without migration 0004 columns; skip notification silently
      }
      const reviewPush = sendPushToAdminRoles(env, ['owner', 'support'], {
        title: `New Review Pending: ${product.name}`,
        body: `${rating}/5 ★ verified-purchase review awaiting moderation.`,
        url: '/admin/reviews/',
        category: 'review',
        event_key: `review_submitted:${saved.id}`,
        tag: `review-${saved.id}`
      }, `review_submitted:${saved.id}`);
      if (typeof waitUntil === 'function') waitUntil(reviewPush);
    }
  } catch (_) {}

  return json({
    ok: true,
    review: {
      id: saved.id,
      status: 'pending',
      verified_purchase: true
    },
    message: 'Thank you! Your verified review was submitted and is awaiting moderation.'
  }, 201);
}
