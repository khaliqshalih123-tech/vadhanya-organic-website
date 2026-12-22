/* GET /api/customer/orders — Authenticated customer's own orders, thumbnails, pagination & tracking timeline
   SECURITY:
   - Never trusts email or customer_id supplied by query params.
   - Resolves ownership strictly from authenticated HttpOnly cookie -> auth.user.id -> customers.auth_user_id.
   - Unowned order ID lookups return 404 (prevents cross-customer enumeration). */
import {
  requireCustomer,
  supabaseService,
  isUuid,
  isSafeProductImageUrl,
  json
} from '../../_lib/supabase.js';

const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache'
};

const VALID_STATUS_FILTERS = new Set(['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'active']);

function safeImg(env, url) {
  const s = String(url || '').trim();
  if (!s) return '';
  return isSafeProductImageUrl(env, s) ? s : '';
}

function enrichOrder(env, order) {
  const items = Array.isArray(order.order_items) ? order.order_items : [];
  const enrichedItems = items.map(it => {
    const prod = it.products || null;
    const imgs = prod && Array.isArray(prod.product_images) ? [...prod.product_images] : [];
    imgs.sort((a, b) => (b?.is_primary ? 1 : 0) - (a?.is_primary ? 1 : 0) || Number(a?.sort_order || 0) - Number(b?.sort_order || 0));
    const image_url = imgs.map(i => safeImg(env, i?.public_url)).find(Boolean) || '';
    return {
      product_id: it.product_id || null,
      product_slug: (prod && prod.slug) || '',
      sku_snapshot: it.sku_snapshot || '',
      product_name_snapshot: it.product_name_snapshot,
      unit_price_inr: Number(it.unit_price_inr || 0),
      quantity: Number(it.quantity || 0),
      line_total_inr: Number(it.line_total_inr || 0),
      image_url
    };
  });
  const history = Array.isArray(order.order_status_history)
    ? [...order.order_status_history].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    : [];
  const { order_items: _i, order_status_history: _h, ...rest } = order;
  return {
    ...rest,
    order_items: enrichedItems,
    order_status_history: history
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const orderId = (url.searchParams.get('id') || '').trim();
  const statusFilter = (url.searchParams.get('status') || 'all').trim().toLowerCase();
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '10', 10) || 10));

  if (orderId && !isUuid(orderId)) {
    return json({ error: 'Invalid order id.' }, 400, NO_CACHE);
  }
  if (statusFilter !== 'all' && !VALID_STATUS_FILTERS.has(statusFilter)) {
    return json({ error: 'Invalid status filter.' }, 400, NO_CACHE);
  }

  let custRes;
  try {
    custRes = await supabaseService(
      env,
      `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(auth.user.id)}&select=id&limit=1`
    );
  } catch (_) {
    return json({ error: 'Unable to load customer profile right now.' }, 502, NO_CACHE);
  }
  if (!custRes.ok) {
    return json({ error: 'Unable to load customer profile.' }, 502, NO_CACHE);
  }
  const customerId = Array.isArray(custRes.data) && custRes.data[0]?.id;
  if (!customerId) {
    if (orderId) return json({ error: 'Order not found.' }, 404, NO_CACHE);
    return json({ items: [], page: 1, limit, total: 0, total_pages: 1, customer_id: null }, 200, NO_CACHE);
  }

  const select = 'id,order_number,customer_id,status,payment_method,payment_status,subtotal_inr,discount_inr,shipping_inr,total_inr,shipping_name,shipping_phone,shipping_email,shipping_address,shipping_city,shipping_state,shipping_pincode,created_at,updated_at,order_items(product_id,sku_snapshot,product_name_snapshot,unit_price_inr,quantity,line_total_inr,products(slug,product_images(public_url,is_primary,sort_order))),payments(status,method,payment_reference,submitted_at,verified_at),order_status_history(from_status,to_status,note,created_at)';

  if (orderId) {
    let singleRes;
    try {
      singleRes = await supabaseService(
        env,
        `/rest/v1/orders?customer_id=eq.${encodeURIComponent(customerId)}&id=eq.${encodeURIComponent(orderId)}&select=${select}&limit=1`
      );
    } catch (_) {
      return json({ error: 'Unable to load order right now.' }, 502, NO_CACHE);
    }
    if (!singleRes.ok || !Array.isArray(singleRes.data)) {
      return json({ error: 'Unable to load order.' }, 502, NO_CACHE);
    }
    if (!singleRes.data.length) {
      return json({ error: 'Order not found.' }, 404, NO_CACHE);
    }
    const item = enrichOrder(env, singleRes.data[0]);
    return json({ item, items: [item], customer_id: customerId }, 200, NO_CACHE);
  }

  let filterClause = `customer_id=eq.${encodeURIComponent(customerId)}`;
  if (statusFilter === 'active') {
    filterClause += '&status=in.(pending,confirmed,processing,shipped,out_for_delivery)';
  } else if (statusFilter !== 'all') {
    filterClause += `&status=eq.${encodeURIComponent(statusFilter)}`;
  }

  const offset = (page - 1) * limit;
  let listRes;
  try {
    listRes = await supabaseService(
      env,
      `/rest/v1/orders?${filterClause}&select=${select}&order=created_at.desc&limit=${limit}&offset=${offset}`,
      { headers: { Prefer: 'count=exact' } }
    );
  } catch (_) {
    return json({ error: 'Unable to load orders right now.' }, 502, NO_CACHE);
  }
  if (!listRes.ok || !Array.isArray(listRes.data)) {
    return json({ error: 'Unable to load orders.' }, 502, NO_CACHE);
  }

  const contentRange = listRes.headers ? (listRes.headers.get('content-range') || '') : '';
  const totalMatch = contentRange.match(/\/(\d+)$/);
  const total = totalMatch ? parseInt(totalMatch[1], 10) : listRes.data.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return json(
    {
      items: listRes.data.map(row => enrichOrder(env, row)),
      page,
      limit,
      total,
      total_pages: totalPages,
      customer_id: customerId
    },
    200,
    NO_CACHE
  );
}
