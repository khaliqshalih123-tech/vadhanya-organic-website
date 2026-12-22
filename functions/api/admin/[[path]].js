/* ==========================================================================
   VADHANYA — Privileged Admin REST API (/api/admin/*)
   Every request verifies the HttpOnly session cookie against Supabase Auth
   AND checks active admin_users role in PostgreSQL BEFORE executing anything.
   All metrics come strictly from REAL Supabase rows (ZERO fabricated data).
   ========================================================================== */
import {
  requireAdmin,
  json,
  readJson,
  supabaseService,
  callRpc,
  getSupabaseUrl,
  buildSecretHeaders,
  isMissingColumnError,
  cleanText,
  isUuid,
  isAllowedStorageOrAssetUrl,
  buildOrderStatusNotificationCopy,
  enrichNotificationsWithOrders
} from '../../_lib/supabase.js';
import {
  isVapidConfigured,
  dispatchOrderStatusPush,
  dispatchPaymentPush,
  emitStockCrossingAlert,
  emitBackInStockAlerts,
  deliverToSubscriptions,
  sendPushToUsers
} from '../../_lib/webpush.js';

const ALL_ROLES = ['owner', 'order_manager', 'inventory_staff', 'support'];
const DECIMAL_NUM_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

function parseStrictNonNegNumber(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? (raw === 0 ? 0 : raw) : null;
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s || !DECIMAL_NUM_RE.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? (n === 0 ? 0 : n) : null;
  }
  return null;
}

function adminNotifFilter(admin) {
  const uid = encodeURIComponent(admin.user_id);
  return `recipient_scope=eq.admin&or=(recipient_user_id.eq.${uid},recipient_user_id.is.null)`;
}

function sanitizeAdminNotifs(items, role) {
  const arr = Array.isArray(items) ? items : [];
  if (role !== 'inventory_staff') return arr;
  return arr.map(n => {
    if (!n || !n.payload || (!('customer_name' in n.payload) && !('payment_reference' in n.payload))) return n;
    const { customer_name: _omitName, payment_reference: _omitRef, ...restPayload } = n.payload;
    return { ...n, payload: restPayload };
  });
}

function parseRangeStart(range) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  if (range === '7d') d.setUTCDate(d.getUTCDate() - 6);
  else if (range === '90d') d.setUTCDate(d.getUTCDate() - 89);
  else if (range === 'ytd') { d.setUTCMonth(0, 1); }
  else d.setUTCDate(d.getUTCDate() - 29); // default 30d
  return d;
}

function formatDayKey(iso) {
  return String(iso || '').slice(0, 10);
}

async function handleDashboard(env, admin) {
  const notifScope = adminNotifFilter(admin);
  let [ordRes, prodRes, notifRes, payRes, setRes] = await Promise.all([
    supabaseService(env, '/rest/v1/orders?select=id,order_number,shipping_name,shipping_city,total_inr,payment_method,payment_status,status,created_at,order_items(quantity,product_name_snapshot)&order=created_at.desc&limit=500'),
    supabaseService(env, '/rest/v1/products?select=id,sku,name,price_inr,is_active,categories(name,theme),inventory(quantity_on_hand,low_stock_threshold,batch_code)&order=name.asc'),
    supabaseService(env, `/rest/v1/notifications?${notifScope}&select=*&order=created_at.desc&limit=12`),
    supabaseService(env, '/rest/v1/payments?select=id,status,method,amount_inr'),
    supabaseService(env, '/rest/v1/store_settings?key=eq.agaram_mission&select=value&limit=1')
  ]);
  if (isMissingColumnError(notifRes)) {
    notifRes = { ok: true, data: [] };
  }

  if (!ordRes.ok || !prodRes.ok || !payRes.ok) {
    return json({ error: 'Failed to load dashboard data from database.' }, 502);
  }

  const orders = Array.isArray(ordRes.data) ? ordRes.data : [];
  const products = Array.isArray(prodRes.data) ? prodRes.data : [];
  const notifications = await enrichNotificationsWithOrders(env, sanitizeAdminNotifs(notifRes.data, admin.role));
  const payments = Array.isArray(payRes.data) ? payRes.data : [];
  const agaram = (setRes.ok && Array.isArray(setRes.data) && setRes.data[0]?.value) || { enabled: true, percent: 10 };

  const todayKey = new Date().toISOString().slice(0, 10);
  const activeOrders = orders.filter(o => o.status !== 'cancelled');
  const todayOrdersList = activeOrders.filter(o => formatDayKey(o.created_at) === todayKey);
  const todayRevenue = todayOrdersList.reduce((s, o) => s + Number(o.total_inr || 0), 0);
  const pendingOrders = orders.filter(o => o.status === 'pending').length;
  const awaitingUpiVerify = payments.filter(p => p.status === 'submitted').length;

  const lowStockItems = products
    .filter(p => {
      const inv = p.inventory || {};
      return p.is_active && Number(inv.quantity_on_hand ?? 0) <= Number(inv.low_stock_threshold ?? 15);
    })
    .map(p => ({
      id: p.id, sku: p.sku, name: p.name, theme: p.categories?.theme || 'health',
      stock: Number(p.inventory?.quantity_on_hand ?? 0),
      threshold: Number(p.inventory?.low_stock_threshold ?? 15)
    }))
    .sort((a, b) => a.stock - b.stock);

  const statusCounts = ['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'].map(st => ({
    status: st,
    count: orders.filter(o => o.status === st).length
  }));

  // Build real daily (last 8 hours/today buckets), weekly (last 7 days), monthly (12 months of current year)
  const dailyLabels = [];
  const dailyCurrent = [];
  for (let i = 7; i >= 0; i--) {
    const dt = new Date();
    dt.setMinutes(0, 0, 0);
    dt.setHours(dt.getHours() - i);
    const key = dt.toISOString().slice(0, 13);
    dailyLabels.push(`${dt.getUTCHours().toString().padStart(2, '0')}:00`);
    dailyCurrent.push(activeOrders.filter(o => String(o.created_at).slice(0, 13) === key).reduce((s, o) => s + Number(o.total_inr || 0), 0));
  }

  const weeklyLabels = [];
  const weeklyKeys = [];
  const weeklyCurrent = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date();
    dt.setUTCDate(dt.getUTCDate() - i);
    const key = dt.toISOString().slice(0, 10);
    weeklyKeys.push(key);
    weeklyLabels.push(key.slice(5));
    weeklyCurrent.push(activeOrders.filter(o => formatDayKey(o.created_at) === key).reduce((s, o) => s + Number(o.total_inr || 0), 0));
  }

  const year = new Date().getUTCFullYear();
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthlyCurrent = monthNames.map((_, mIdx) => {
    const prefix = `${year}-${String(mIdx + 1).padStart(2, '0')}`;
    return activeOrders.filter(o => String(o.created_at).startsWith(prefix)).reduce((s, o) => s + Number(o.total_inr || 0), 0);
  });

  // Top selling products from real order_items
  const soldMap = {};
  activeOrders.forEach(o => (o.order_items || []).forEach(it => {
    const k = it.product_name_snapshot || 'Item';
    soldMap[k] = (soldMap[k] || 0) + Number(it.quantity || 0);
  }));
  const topProducts = Object.entries(soldMap)
    .map(([name, units]) => ({ name, units }))
    .sort((a, b) => b.units - a.units)
    .slice(0, 5);

  const verifiedRevenue = activeOrders
    .filter(o => o.payment_status === 'verified' || o.payment_status === 'cod_collected')
    .reduce((s, o) => s + Number(o.total_inr || 0), 0);

  return json({
    kpis: {
      todayRevenue,
      todayOrders: todayOrdersList.length,
      totalOrders: orders.length,
      pendingOrders,
      awaitingUpiVerify,
      totalProducts: products.filter(p => p.is_active).length,
      lowStockCount: lowStockItems.length,
      verifiedRevenue,
      agaramPercent: Number(agaram.percent || 10),
      agaramEnabled: Boolean(agaram.enabled)
    },
    salesSeries: {
      daily: { labels: dailyLabels, current: dailyCurrent, orders: todayOrdersList.length, label: 'Real Orders — Last 8 Hours (UTC)' },
      weekly: { labels: weeklyLabels, current: weeklyCurrent, orders: activeOrders.filter(o => formatDayKey(o.created_at) >= weeklyKeys[0]).length, label: 'Real Orders — Last 7 Days' },
      monthly: { labels: monthNames, current: monthlyCurrent, orders: activeOrders.filter(o => String(o.created_at).startsWith(String(year))).length, label: `Real Orders — ${year} Monthly` }
    },
    statusCounts,
    lowStockItems: lowStockItems.slice(0, 6),
    topProducts,
    recentOrders: admin.role === 'inventory_staff'
      ? orders.slice(0, 8).map(({ shipping_name: _n, shipping_city: _c, ...safe }) => safe)
      : orders.slice(0, 8),
    recentActivity: notifications.slice(0, 8)
  });
}

async function handleUpload(request, env, admin) {
  const cl = Number(request.headers.get('Content-Length') || 0);
  if (Number.isFinite(cl) && cl > 3 * 1024 * 1024) {
    return json({ error: 'Upload request exceeds the maximum allowed size.' }, 413);
  }
  const form = await request.formData().catch(() => null);
  if (!form) return json({ error: 'Expected multipart form-data upload.' }, 400);
  const file = form.get('file');
  const bucket = String(form.get('bucket') || 'product-images');
  if (bucket !== 'product-images' && bucket !== 'store-assets') {
    return json({ error: 'Invalid storage bucket.' }, 400);
  }
  if (bucket === 'store-assets' && admin.role !== 'owner') {
    return json({ error: 'Only store owners can upload UPI QR codes.' }, 403);
  }
  if (!file || typeof file.arrayBuffer !== 'function') {
    return json({ error: 'No image file provided.' }, 400);
  }
  const allowedTypes = ['image/webp', 'image/jpeg', 'image/png'];
  if (!allowedTypes.includes(file.type)) {
    return json({ error: 'Only WebP, JPEG, or PNG images are permitted.' }, 400);
  }
  if (file.size > 2 * 1024 * 1024) {
    return json({ error: 'Image must be 2 MB or smaller.' }, 400);
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.length < 12) {
    return json({ error: 'File contents do not match a valid PNG, JPEG, or WebP image.' }, 400);
  }
  // Magic byte verification
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
  const isJpg = buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  const isWebp = buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
                 buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  if (!isPng && !isJpg && !isWebp) {
    return json({ error: 'File contents do not match a valid PNG, JPEG, or WebP image.' }, 400);
  }

  const ext = isWebp ? 'webp' : isPng ? 'png' : 'jpg';
  const verifiedMime = isWebp ? 'image/webp' : isPng ? 'image/png' : 'image/jpeg';
  const safePath = `${bucket === 'store-assets' ? 'qr' : 'prod'}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const supabaseUrl = getSupabaseUrl(env);
  const uploadUrl = `${supabaseUrl}/storage/v1/object/${bucket}/${safePath}`;

  const upRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: buildSecretHeaders(env, {
      'Content-Type': verifiedMime,
      'x-upsert': 'false'
    }),
    body: buf
  });
  if (!upRes.ok) {
    return json({ error: 'Storage upload failed. Verify storage buckets migration was run.' }, 502);
  }
  const publicUrl = `${supabaseUrl}/storage/v1/object/public/${bucket}/${safePath}`;
  return json({ ok: true, bucket, path: safePath, public_url: publicUrl }, 201);
}

export async function onRequest(context) {
  try {
  const { request, env, params } = context;
  const segments = Array.isArray(params.path) ? params.path : (params.path ? [params.path] : []);
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const resource = segments[0] || '';
  const id = segments[1] || '';
  const sub = segments[2] || '';

  // Base admin authentication check (no route bypasses this)
  const auth = await requireAdmin(request, env, ALL_ROLES);
  if (!auth.ok) return auth.response;
  const { admin } = auth;

  // ── Badges (sidebar counts) ──
  if (resource === 'badges' && method === 'GET') {
    const notifScope = adminNotifFilter(admin);
    let [ord, pay, inv, notif] = await Promise.all([
      supabaseService(env, '/rest/v1/orders?status=eq.pending&select=id'),
      supabaseService(env, '/rest/v1/payments?status=eq.submitted&select=id'),
      supabaseService(env, '/rest/v1/inventory?select=quantity_on_hand,low_stock_threshold'),
      supabaseService(env, `/rest/v1/notifications?${notifScope}&is_read=eq.false&select=id`)
    ]);
    if (isMissingColumnError(notif)) {
      notif = { ok: true, data: [] };
    }
    if (!ord.ok || !pay.ok || !inv.ok) {
      return json({ error: 'Failed to load badge counts.' }, 502);
    }
    const lowStock = (Array.isArray(inv.data) ? inv.data : []).filter(i => i.quantity_on_hand <= i.low_stock_threshold).length;
    return json({
      pendingOrders: Array.isArray(ord.data) ? ord.data.length : 0,
      pendingPayments: Array.isArray(pay.data) ? pay.data.length : 0,
      lowStock,
      unreadNotifs: notif.ok && Array.isArray(notif.data) ? notif.data.length : 0
    });
  }

  // ── Dashboard ──
  if (resource === 'dashboard' && method === 'GET') {
    return handleDashboard(env, admin);
  }

  // ── Upload (Supabase Storage) ──
  if (resource === 'upload' && method === 'POST') {
    if (!['owner', 'inventory_staff'].includes(admin.role)) return json({ error: 'Forbidden.' }, 403);
    return handleUpload(request, env, admin);
  }

  // ── Products ──
  if (resource === 'products') {
    const productSelect = '*,categories(id,name,slug,theme),inventory(quantity_on_hand,low_stock_threshold,batch_code,expires_on),product_images(id,public_url,is_primary,sort_order)';
    const safeImgUrl = (v) => {
      const s = cleanText(v, 400);
      if (!s) return '';
      return isAllowedStorageOrAssetUrl(env, s, { buckets: ['product-images'], allowAssets: true }) ? s : '';
    };
    const parseNonNegInt = (v) => {
      if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 2147483647 ? v : null;
      if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
        const n = Number(v.trim());
        return Number.isSafeInteger(n) && n >= 0 && n <= 2147483647 ? n : null;
      }
      return null;
    };
    if (method === 'GET') {
      const r = await supabaseService(env, `/rest/v1/products?select=${productSelect}&order=created_at.desc`);
      return r.ok ? json({ items: r.data || [] }) : json({ error: 'Failed to load products.' }, 502);
    }
    if (!['owner', 'inventory_staff'].includes(admin.role)) return json({ error: 'Forbidden.' }, 403);
    if (method === 'DELETE') {
      if (!isUuid(id)) return json({ error: 'Invalid product ID.' }, 400);
      const mvCheck = await supabaseService(
        env,
        `/rest/v1/inventory_movements?product_id=eq.${encodeURIComponent(id)}&select=id&limit=1`
      );
      if (!mvCheck.ok) {
        return json({ error: 'Unable to verify product stock history before deletion.' }, 502);
      }
      if (Array.isArray(mvCheck.data) && mvCheck.data.length > 0) {
        return json({ error: 'This product has stock movement history and cannot be deleted. Set it to Inactive (archive) instead to preserve the audit trail.' }, 409);
      }
      const r = await supabaseService(env, `/rest/v1/products?id=eq.${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=representation' }
      });
      if (!r.ok) {
        const msg = (r.data && (r.data.message || r.data.details || r.data.error)) || 'Delete failed.';
        return json({ error: msg }, r.status >= 400 && r.status < 600 ? r.status : 502);
      }
      if (!Array.isArray(r.data) || !r.data.length) {
        return json({ error: 'Product not found.' }, 404);
      }
      return json({ ok: true, deleted_id: r.data[0].id });
    }
    if (method !== 'POST' && method !== 'PATCH') {
      return json({ error: `Method ${method} not allowed for /api/admin/products.` }, 405);
    }
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }
    if (method === 'POST') {
      const name = cleanText(body.name, 140);
      if (!name) return json({ error: 'Product name is required.' }, 400);
      const priceVal = parseStrictNonNegNumber(body.price_inr);
      if (priceVal === null) return json({ error: 'Valid non-negative sale price is required.' }, 400);
      const mrpEmpty = body.mrp_inr === undefined || body.mrp_inr === null || (typeof body.mrp_inr === 'string' && body.mrp_inr.trim() === '');
      const mrpVal = mrpEmpty ? null : parseStrictNonNegNumber(body.mrp_inr);
      if (!mrpEmpty && mrpVal === null) return json({ error: 'MRP must be a valid non-negative number.' }, 400);
      const costVal = body.cost_inr === undefined ? 0 : parseStrictNonNegNumber(body.cost_inr);
      if (costVal === null) return json({ error: 'Cost price must be a valid non-negative number.' }, 400);
      const initQty = body.quantity_on_hand === '' || body.quantity_on_hand == null ? 0 : parseNonNegInt(body.quantity_on_hand);
      if (initQty === null) return json({ error: 'Initial stock quantity must be a valid non-negative integer.' }, 400);
      const initThresh = body.low_stock_threshold === '' || body.low_stock_threshold == null ? 15 : parseNonNegInt(body.low_stock_threshold);
      if (initThresh === null) return json({ error: 'Low-stock threshold must be a valid non-negative integer.' }, 400);
      const slug = cleanText(body.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), 120);
      if (!slug) return json({ error: 'Valid product slug could not be derived.' }, 400);
      const imgUrl = body.image_url ? safeImgUrl(body.image_url) : '';
      if (body.image_url && !imgUrl) return json({ error: 'Image URL must use local assets/ or this Supabase product-images storage bucket.' }, 400);

      const ins = await supabaseService(env, '/rest/v1/products', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: {
          name, slug,
          sku: cleanText(body.sku, 40) || ('VAD-' + Date.now().toString().slice(-5)),
          category_id: isUuid(body.category_id) ? body.category_id : null,
          description: cleanText(body.description, 1000),
          unit_label: cleanText(body.unit_label, 60) || 'Pack',
          price_inr: priceVal,
          mrp_inr: mrpVal,
          cost_inr: costVal,
          tags: Array.isArray(body.tags) ? body.tags.map(t => cleanText(t, 32)).filter(Boolean) : [],
          is_active: body.is_active !== false
        }
      });
      if (!ins.ok || !ins.data?.[0]) return json({ error: ins.data?.message || 'Could not create product.' }, 400);
      const created = ins.data[0];
      const invIns = await supabaseService(env, '/rest/v1/inventory', {
        method: 'POST', body: {
          product_id: created.id,
          quantity_on_hand: initQty,
          low_stock_threshold: initThresh,
          batch_code: cleanText(body.batch_code, 40)
        }
      });
      if (!invIns.ok) {
        return json({ error: invIns.data?.message || 'Product created, but inventory record failed to initialize.' }, 502);
      }
      if (imgUrl) {
        const imgIns = await supabaseService(env, '/rest/v1/product_images', {
          method: 'POST', body: { product_id: created.id, storage_path: cleanText(body.image_path, 200), public_url: imgUrl, alt_text: name, is_primary: true }
        });
        if (!imgIns.ok) {
          return json({ error: imgIns.data?.message || 'Product created, but image could not be attached.' }, 502);
        }
      }
      const fresh = await supabaseService(env, `/rest/v1/products?id=eq.${encodeURIComponent(created.id)}&select=${productSelect}&limit=1`);
      return json({ ok: true, item: (fresh.ok && fresh.data?.[0]) || created }, 201);
    }
    if (method === 'PATCH') {
      if (!isUuid(id)) return json({ error: 'Invalid product ID.' }, 400);
      const patch = {};
      if (body.name !== undefined) {
        const cleanName = cleanText(body.name, 140);
        if (!cleanName) return json({ error: 'Product name cannot be empty.' }, 400);
        patch.name = cleanName;
      }
      if (body.sku !== undefined) {
        const cleanSku = cleanText(body.sku, 40);
        if (!cleanSku) return json({ error: 'SKU cannot be empty.' }, 400);
        patch.sku = cleanSku;
      }
      if (body.category_id !== undefined) patch.category_id = isUuid(body.category_id) ? body.category_id : null;
      if (body.description !== undefined) patch.description = cleanText(body.description, 1000);
      if (body.unit_label !== undefined) patch.unit_label = cleanText(body.unit_label, 60);
      if (body.price_inr !== undefined) {
        const priceVal = parseStrictNonNegNumber(body.price_inr);
        if (priceVal === null) return json({ error: 'Sale price must be a valid non-negative number.' }, 400);
        patch.price_inr = priceVal;
      }
      if (body.mrp_inr !== undefined) {
        if (body.mrp_inr === null || (typeof body.mrp_inr === 'string' && body.mrp_inr.trim() === '')) patch.mrp_inr = null;
        else {
          const mrpVal = parseStrictNonNegNumber(body.mrp_inr);
          if (mrpVal === null) return json({ error: 'MRP must be a valid non-negative number.' }, 400);
          patch.mrp_inr = mrpVal;
        }
      }
      if (body.cost_inr !== undefined) {
        const costVal = parseStrictNonNegNumber(body.cost_inr);
        if (costVal === null) return json({ error: 'Cost price must be a valid non-negative number.' }, 400);
        patch.cost_inr = costVal;
      }
      if (body.tags !== undefined) patch.tags = Array.isArray(body.tags) ? body.tags.map(t => cleanText(t, 32)).filter(Boolean) : [];
      if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active);

      if (body.image_url !== undefined && body.image_url !== '') {
        if (!safeImgUrl(body.image_url)) return json({ error: 'Image URL must use local assets/ or this Supabase product-images storage bucket.' }, 400);
      }

      if (Object.keys(patch).length > 0) {
        const r = await supabaseService(env, `/rest/v1/products?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: patch
        });
        if (!r.ok) return json({ error: r.data?.message || 'Product update failed.' }, 400);
        if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Product not found.' }, 404);
      }

      if (body.low_stock_threshold !== undefined && body.low_stock_threshold !== '') {
        const thresh = parseNonNegInt(body.low_stock_threshold);
        if (thresh === null) return json({ error: 'Low-stock threshold must be a valid non-negative integer.' }, 400);
        const invUpd = await supabaseService(env, `/rest/v1/inventory?product_id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: { low_stock_threshold: thresh }
        });
        if (!invUpd.ok) return json({ error: invUpd.data?.message || 'Failed to update low-stock threshold.' }, 502);
        if (!Array.isArray(invUpd.data) || !invUpd.data.length) {
          const invIns = await supabaseService(env, '/rest/v1/inventory?on_conflict=product_id', {
            method: 'POST',
            headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
            body: { product_id: id, quantity_on_hand: 0, low_stock_threshold: thresh }
          });
          if (!invIns.ok) return json({ error: invIns.data?.message || 'Failed to initialize inventory record.' }, 502);
          if (!Array.isArray(invIns.data) || !invIns.data.length) {
            // Concurrent insert won the race — update threshold without touching quantity_on_hand
            const retryUpd = await supabaseService(env, `/rest/v1/inventory?product_id=eq.${encodeURIComponent(id)}`, {
              method: 'PATCH',
              body: { low_stock_threshold: thresh }
            });
            if (!retryUpd.ok) return json({ error: retryUpd.data?.message || 'Failed to update low-stock threshold.' }, 502);
          }
        }
      }

      if (body.quantity_on_hand !== undefined && body.quantity_on_hand !== '') {
        const targetQty = parseNonNegInt(body.quantity_on_hand);
        if (targetQty === null) return json({ error: 'Stock quantity must be a valid non-negative integer.' }, 400);
        const rpc = await callRpc(env, 'adjust_inventory_atomic', {
          p_product_id: id,
          p_admin_user_id: admin.user_id,
          p_mode: 'set',
          p_quantity: targetQty,
          p_reason: 'Admin Product Edit',
          p_batch_code: null,
          p_expires_on: null,
          p_note: 'Updated via Edit Product drawer'
        });
        if (!rpc.ok) return json({ error: rpc.data?.message || 'Failed to update stock quantity.' }, 400);
      }

      if (body.image_url) {
        const imgUrl = safeImgUrl(body.image_url);
        const oldImgs = await supabaseService(env, `/rest/v1/product_images?product_id=eq.${encodeURIComponent(id)}&select=id`);
        const oldIds = (oldImgs.ok && Array.isArray(oldImgs.data)) ? oldImgs.data.map(x => x.id).filter(Boolean) : [];
        // Insert new primary image BEFORE removing old records so a failed insert never loses the existing image
        const imgIns = await supabaseService(env, '/rest/v1/product_images', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: {
            product_id: id,
            storage_path: cleanText(body.image_path, 200),
            public_url: imgUrl,
            alt_text: patch.name || cleanText(body.name, 140) || 'Product image',
            is_primary: true
          }
        });
        if (!imgIns.ok || !Array.isArray(imgIns.data) || !imgIns.data.length) {
          return json({ error: imgIns.data?.message || 'Failed to save new product image.' }, 502);
        }
        const newImgId = imgIns.data[0].id;
        if (oldIds.length) {
          await supabaseService(
            env,
            `/rest/v1/product_images?product_id=eq.${encodeURIComponent(id)}&id=neq.${encodeURIComponent(newImgId)}`,
            { method: 'DELETE' }
          );
        }
      }

      const fresh = await supabaseService(env, `/rest/v1/products?id=eq.${encodeURIComponent(id)}&select=${productSelect}&limit=1`);
      if (!fresh.ok || !fresh.data?.[0]) return json({ error: 'Product not found after update.' }, 404);
      return json({ ok: true, item: fresh.data[0] });
    }
  }

  // ── Categories ──
  if (resource === 'categories') {
    if (method === 'GET') {
      const r = await supabaseService(env, '/rest/v1/categories?select=*,products(id,inventory(quantity_on_hand,low_stock_threshold))&order=sort_order.asc');
      return r.ok ? json({ items: r.data || [] }) : json({ error: 'Failed to load categories.' }, 502);
    }
    if (!['owner', 'inventory_staff'].includes(admin.role)) return json({ error: 'Forbidden.' }, 403);
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }
    if (method === 'POST') {
      const name = cleanText(body.name, 100);
      if (!name) return json({ error: 'Category name is required.' }, 400);
      const slug = cleanText(String(body.slug || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), 100);
      if (!slug) return json({ error: 'Valid category slug could not be derived.' }, 400);
      const sortOrder = body.sort_order === undefined ? 1 : parseStrictNonNegNumber(body.sort_order);
      if (sortOrder === null || !Number.isInteger(sortOrder) || sortOrder > 2147483647) {
        return json({ error: 'Sort order must be a valid non-negative integer.' }, 400);
      }
      const r = await supabaseService(env, '/rest/v1/categories', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: {
          name, slug,
          description: cleanText(body.description, 400),
          theme: ['oils', 'ghee', 'health', 'spices', 'gift'].includes(body.theme) ? body.theme : 'health',
          icon: cleanText(body.icon, 40) || 'leaf',
          sort_order: sortOrder,
          is_active: body.is_active !== false
        }
      });
      return r.ok ? json({ ok: true, item: r.data?.[0] }, 201) : json({ error: r.data?.message || 'Create failed.' }, 400);
    }
    if (method === 'PATCH' && isUuid(id)) {
      const patch = {};
      if (body.name !== undefined) {
        const cleanName = cleanText(body.name, 100);
        if (!cleanName) return json({ error: 'Category name cannot be empty.' }, 400);
        patch.name = cleanName;
      }
      if (body.slug !== undefined) {
        const cleanSlug = cleanText(String(body.slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), 100);
        if (!cleanSlug) return json({ error: 'Category slug cannot be empty.' }, 400);
        patch.slug = cleanSlug;
      }
      if (body.description !== undefined) patch.description = cleanText(body.description, 400);
      if (body.theme !== undefined && ['oils', 'ghee', 'health', 'spices', 'gift'].includes(body.theme)) patch.theme = body.theme;
      if (body.sort_order !== undefined) {
        const sortOrder = parseStrictNonNegNumber(body.sort_order);
        if (sortOrder === null || !Number.isInteger(sortOrder) || sortOrder > 2147483647) {
          return json({ error: 'Sort order must be a valid non-negative integer.' }, 400);
        }
        patch.sort_order = sortOrder;
      }
      if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active);
      if (!Object.keys(patch).length) return json({ error: 'No valid fields to update.' }, 400);
      const r = await supabaseService(env, `/rest/v1/categories?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: patch
      });
      if (!r.ok) return json({ error: r.data?.message || 'Update failed.' }, 400);
      if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Category not found.' }, 404);
      return json({ ok: true, item: r.data[0] });
    }
  }

  // ── Inventory ──
  if (resource === 'inventory') {
    if (method === 'GET') {
      const [prods, mvs] = await Promise.all([
        supabaseService(env, '/rest/v1/products?select=id,sku,name,cost_inr,price_inr,categories(name,theme),inventory(quantity_on_hand,low_stock_threshold,batch_code,expires_on)&order=name.asc'),
        supabaseService(env, '/rest/v1/inventory_movements?select=*,products(sku,name)&order=created_at.desc&limit=30')
      ]);
      if (!prods.ok || !Array.isArray(prods.data)) {
        return json({ error: 'Failed to load inventory.' }, 502);
      }
      return json({ items: prods.data, movements: (mvs.ok && Array.isArray(mvs.data)) ? mvs.data : [] });
    }
    if (id === 'adjust' && method === 'POST') {
      if (!['owner', 'inventory_staff'].includes(admin.role)) return json({ error: 'Forbidden.' }, 403);
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid JSON request body.' }, 400);
      if (!isUuid(body.product_id)) return json({ error: 'Valid product_id required.' }, 400);
      const mode = cleanText(body.mode, 10);
      if (!['add', 'sub', 'set'].includes(mode)) return json({ error: 'Mode must be add, sub, or set.' }, 400);
      const rawQty = body.quantity;
      const qtyValid = typeof rawQty === 'number'
        ? (Number.isInteger(rawQty) && rawQty >= 0 && rawQty <= 1000000)
        : (typeof rawQty === 'string' && /^\d+$/.test(rawQty.trim()) && Number(rawQty.trim()) <= 1000000);
      if (!qtyValid) return json({ error: 'Quantity must be a valid non-negative integer.' }, 400);
      const expRaw = body.expires_on ? cleanText(body.expires_on, 10) : null;
      if (expRaw && !/^\d{4}-\d{2}-\d{2}$/.test(expRaw)) {
        return json({ error: 'Expiry date must be YYYY-MM-DD.' }, 400);
      }
      let prodMeta = null;
      try {
        const pmRes = await supabaseService(
          env,
          `/rest/v1/products?id=eq.${encodeURIComponent(body.product_id)}&select=id,sku,name,slug,inventory(quantity_on_hand,low_stock_threshold)&limit=1`
        );
        if (pmRes.ok && Array.isArray(pmRes.data) && pmRes.data[0]) prodMeta = pmRes.data[0];
      } catch (_) {}

      const rpc = await callRpc(env, 'adjust_inventory_atomic', {
        p_product_id: body.product_id,
        p_admin_user_id: admin.user_id,
        p_mode: mode,
        p_quantity: Number(typeof rawQty === 'string' ? rawQty.trim() : rawQty),
        p_reason: cleanText(body.reason, 80) || 'Manual Adjustment',
        p_batch_code: cleanText(body.batch_code, 40) || null,
        p_expires_on: expRaw,
        p_note: cleanText(body.note, 300)
      });
      if (!rpc.ok) return json({ error: rpc.data?.message || 'Adjustment failed.' }, 400);

      if (prodMeta) {
        const invMeta = Array.isArray(prodMeta.inventory) ? (prodMeta.inventory[0] || {}) : (prodMeta.inventory || {});
        const prevQty = Number(rpc.data?.previous ?? invMeta.quantity_on_hand ?? 0);
        const nextQty = Number(rpc.data?.quantity_on_hand ?? prevQty);
        const thresh = Number(invMeta.low_stock_threshold ?? 15);
        const stockWork = Promise.all([
          emitStockCrossingAlert(env, {
            productId: prodMeta.id,
            productName: prodMeta.name,
            sku: prodMeta.sku,
            prevQty,
            nextQty,
            threshold: thresh
          }),
          emitBackInStockAlerts(env, {
            productId: prodMeta.id,
            productName: prodMeta.name,
            productSlug: prodMeta.slug,
            prevQty,
            nextQty
          })
        ]);
        if (typeof context.waitUntil === 'function') context.waitUntil(stockWork);
      }
      return json({ ok: true, result: rpc.data });
    }
  }

  // ── Orders ──
  if (resource === 'orders') {
    const canSeePii = ['owner', 'order_manager', 'support'].includes(admin.role);
    const orderSelect = canSeePii
      ? '*,customers(email,full_name),order_items(*),payments(*),order_status_history(*)'
      : 'id,order_number,status,payment_method,payment_status,subtotal_inr,discount_inr,shipping_inr,total_inr,coupon_code,created_at,updated_at,order_items(*),payments(id,method,amount_inr,status,submitted_at,verified_at),order_status_history(id,from_status,to_status,note,changed_by,created_at)';
    const enrichAdminOrders = async (rows) => {
      const list = Array.isArray(rows) ? rows : [];
      const actorIds = [...new Set(list.flatMap(o => (o.order_status_history || []).map(h => h.changed_by).filter(Boolean)))];
      const actorMap = {};
      if (actorIds.length) {
        const admRes = await supabaseService(env, `/rest/v1/admin_users?user_id=in.(${actorIds.map(encodeURIComponent).join(',')})&select=user_id,display_name,role`);
        if (admRes.ok && Array.isArray(admRes.data)) {
          admRes.data.forEach(a => { actorMap[a.user_id] = { display_name: a.display_name, role: a.role }; });
        }
      }
      return list.map(o => ({
        ...o,
        customer_email: canSeePii ? (o.shipping_email || (o.customers && o.customers.email) || '') : '',
        order_status_history: (o.order_status_history || [])
          .map(h => ({
            ...h,
            actor_name: h.changed_by && actorMap[h.changed_by] ? actorMap[h.changed_by].display_name : (h.changed_by ? 'Admin' : 'System'),
            actor_role: h.changed_by && actorMap[h.changed_by] ? actorMap[h.changed_by].role : (h.changed_by ? 'admin' : 'system')
          }))
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      }));
    };

    if (method === 'GET' && !id) {
      const r = await supabaseService(env, `/rest/v1/orders?select=${orderSelect}&order=created_at.desc&limit=300`);
      if (!r.ok) return json({ error: 'Failed to load orders.' }, 502);
      const items = await enrichAdminOrders(r.data);
      return json({ items, can_see_pii: canSeePii });
    }
    if (method === 'GET' && isUuid(id)) {
      const r = await supabaseService(env, `/rest/v1/orders?id=eq.${encodeURIComponent(id)}&select=${orderSelect}&limit=1`);
      if (!r.ok) return json({ error: 'Failed to load order.' }, 502);
      if (!Array.isArray(r.data) || !r.data[0]) return json({ error: 'Order not found.' }, 404);
      const [item] = await enrichAdminOrders(r.data);
      return json({ item, can_see_pii: canSeePii });
    }
    if (sub === 'status' && method === 'POST') {
      if (!isUuid(id)) return json({ error: 'Invalid order ID.' }, 400);
      if (!['owner', 'order_manager'].includes(admin.role)) return json({ error: 'Forbidden: requires role owner or order_manager.' }, 403);
      const body = await readJson(request);
      if (!body || typeof body !== 'object') return json({ error: 'Invalid JSON request body.' }, 400);
      const nextStatus = cleanText(body.status, 30);
      if (!['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'].includes(nextStatus)) {
        return json({ error: 'Invalid order status value.' }, 400);
      }
      const rpc = await callRpc(env, 'transition_order_status_atomic', {
        p_order_id: id,
        p_admin_user_id: admin.user_id,
        p_next_status: nextStatus,
        p_note: cleanText(body.note, 400)
      });
      if (!rpc.ok) {
        const errMsg = (rpc.data && rpc.data.message) || 'Invalid order status transition.';
        if (nextStatus === 'out_for_delivery' && /orders_status_check|order_status_history_to_status|Invalid order transition/i.test(errMsg)) {
          return json({ error: 'Out for Delivery requires applying migration 0008_web_push_and_events.sql first.' }, 409);
        }
        return json({ error: errMsg }, 400);
      }
      const internalSelect = canSeePii
        ? '*,customers(email,full_name,auth_user_id),order_items(*),payments(*),order_status_history(*)'
        : `${orderSelect},customer_id,customers(auth_user_id)`;
      const freshRes = await supabaseService(env, `/rest/v1/orders?id=eq.${encodeURIComponent(id)}&select=${internalSelect}&limit=1`);
      const rawFresh = (freshRes.ok && Array.isArray(freshRes.data) && freshRes.data.length) ? freshRes.data[0] : null;
      const custAuthUid = rawFresh?.customers?.auth_user_id || null;
      if (rawFresh && rawFresh.customers) {
        const { auth_user_id: _omitUid, ...safeCust } = rawFresh.customers;
        rawFresh.customers = safeCust;
      }
      if (rawFresh && !canSeePii) {
        delete rawFresh.customers;
        delete rawFresh.customer_id;
      }
      let notifEnsured = false;
      const prevStatus = rpc.data?.from_status || null;
      if (prevStatus && prevStatus !== nextStatus && custAuthUid && isUuid(custAuthUid)) {
        const orderNumber = rpc.data?.order_number || rawFresh?.order_number || '';
        const eventKey = `order_status:${id}:${nextStatus}`;
        try {
          const nCheck = await supabaseService(
            env,
            `/rest/v1/notifications?recipient_scope=eq.customer&recipient_user_id=eq.${encodeURIComponent(custAuthUid)}&event_key=eq.${encodeURIComponent(eventKey)}&select=id&limit=1`
          );
          if (!isMissingColumnError(nCheck) && nCheck.ok && Array.isArray(nCheck.data)) {
            if (nCheck.data.length > 0) {
              notifEnsured = true;
            } else {
              const copy = buildOrderStatusNotificationCopy(orderNumber, prevStatus, nextStatus, cleanText(body.note, 400));
              const sev = nextStatus === 'cancelled' ? 'danger' : (nextStatus === 'delivered' ? 'success' : 'info');
              const nIns = await supabaseService(env, '/rest/v1/notifications', {
                method: 'POST',
                headers: { Prefer: 'return=minimal' },
                body: {
                  recipient_scope: 'customer',
                  recipient_user_id: custAuthUid,
                  event_type: 'order_status_changed',
                  event_key: eventKey,
                  order_id: id,
                  category: 'order',
                  severity: sev,
                  title: copy.title,
                  body: copy.body,
                  link_route: 'orders',
                  payload: {
                    order_id: id,
                    order_number: orderNumber,
                    total_inr: Number(rawFresh?.total_inr ?? 0),
                    from_status: prevStatus,
                    status: nextStatus,
                    status_label: copy.status_label,
                    payment_status: rawFresh?.payment_status || null
                  }
                }
              });
              notifEnsured = nIns.ok || nIns.status === 409 || String(nIns.data?.code || '') === '23505';
            }
          }
        } catch (_) {
          // Non-fatal: order transition already committed atomically
        }
      }
      if (prevStatus && prevStatus !== nextStatus) {
        const orderNumber = rpc.data?.order_number || rawFresh?.order_number || '';
        const pushWork = (async () => {
          await dispatchOrderStatusPush(env, {
            orderId: id,
            orderNumber,
            nextStatus,
            custAuthUid,
            totalInr: rawFresh?.total_inr ?? 0,
            note: cleanText(body.note, 120)
          });
          if (nextStatus === 'cancelled') {
            try {
              const oiRes = await supabaseService(
                env,
                `/rest/v1/order_items?order_id=eq.${encodeURIComponent(id)}&select=product_id,quantity`
              );
              const oiRows = (oiRes.ok && Array.isArray(oiRes.data)) ? oiRes.data : [];
              const qtyMap = new Map();
              for (const row of oiRows) {
                if (row?.product_id && isUuid(row.product_id)) {
                  qtyMap.set(row.product_id, (qtyMap.get(row.product_id) || 0) + Number(row.quantity || 0));
                }
              }
              const pids = [...qtyMap.keys()];
              if (pids.length) {
                const pRes = await supabaseService(
                  env,
                  `/rest/v1/products?id=in.(${pids.map(encodeURIComponent).join(',')})&select=id,name,slug,inventory(quantity_on_hand)`
                );
                if (pRes.ok && Array.isArray(pRes.data)) {
                  for (const p of pRes.data) {
                    const inv = Array.isArray(p.inventory) ? (p.inventory[0] || {}) : (p.inventory || {});
                    const nextQty = Math.max(0, Number(inv.quantity_on_hand ?? 0));
                    const restored = qtyMap.get(p.id) || 0;
                    const prevQty = Math.max(0, nextQty - restored);
                    await emitBackInStockAlerts(env, {
                      productId: p.id,
                      productName: p.name,
                      productSlug: p.slug,
                      prevQty,
                      nextQty
                    });
                  }
                }
              }
            } catch (_) {}
          }
        })();
        if (typeof context.waitUntil === 'function') context.waitUntil(pushWork);
      }
      const [freshItem] = rawFresh ? await enrichAdminOrders([rawFresh]) : [null];
      return json({ ok: true, result: rpc.data, item: freshItem, notification_synced: notifEnsured });
    }
    if (sub === 'note' && method === 'PATCH') {
      if (!isUuid(id)) return json({ error: 'Invalid order ID.' }, 400);
      if (!['owner', 'order_manager', 'support'].includes(admin.role)) return json({ error: 'Forbidden.' }, 403);
      const body = await readJson(request);
      if (!body || typeof body !== 'object') return json({ error: 'Invalid JSON request body.' }, 400);
      const r = await supabaseService(env, `/rest/v1/orders?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { admin_note: cleanText(body.note, 1000) } });
      if (!r.ok) return json({ error: (r.data && r.data.message) || 'Could not save note.' }, 400);
      if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Order not found.' }, 404);
      return json({ ok: true });
    }
  }

  // ── Payments (Manual UPI verification & COD collection ONLY) ──
  if (resource === 'payments') {
    if (!['owner', 'order_manager', 'support'].includes(admin.role)) {
      return json({ error: 'Forbidden: requires role owner, order_manager, or support.' }, 403);
    }
    if (method === 'GET') {
      const [payRes, cfgRes] = await Promise.all([
        supabaseService(env, '/rest/v1/payments?select=*,orders(order_number,shipping_name,shipping_phone,status)&order=created_at.desc&limit=300'),
        supabaseService(env, '/rest/v1/store_settings?key=eq.payment_config&select=value&limit=1')
      ]);
      if (!payRes.ok || !Array.isArray(payRes.data)) {
        return json({ error: 'Failed to load payments.' }, 502);
      }
      return json({ items: payRes.data, config: (cfgRes.ok && cfgRes.data?.[0]?.value) || {} });
    }
    if (sub === 'verify' && method === 'POST' && isUuid(id)) {
      if (!['owner', 'order_manager'].includes(admin.role)) return json({ error: 'Forbidden: only owner or order_manager can verify payments.' }, 403);
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid JSON request body.' }, 400);
      const action = cleanText(body.action, 20);
      if (!['verify', 'reject', 'collect_cod', 'refund'].includes(action)) {
        return json({ error: 'Invalid action.' }, 400);
      }
      const rpc = await callRpc(env, 'verify_manual_payment_atomic', {
        p_payment_id: id,
        p_admin_user_id: admin.user_id,
        p_action: action,
        p_note: cleanText(body.note, 500)
      });
      if (!rpc.ok) return json({ error: rpc.data?.message || 'Verification failed.' }, 400);

      const payPushWork = (async () => {
        try {
          const pRes = await supabaseService(
            env,
            `/rest/v1/payments?id=eq.${encodeURIComponent(id)}&select=id,order_id,amount_inr,status,orders(id,order_number,total_inr,customers(auth_user_id))&limit=1`
          );
          const payRow = pRes.ok && Array.isArray(pRes.data) ? pRes.data[0] : null;
          const ord = payRow?.orders || null;
          if (ord && ord.id) {
            const pStatus = rpc.data?.payment_status || payRow.status;
            const eKey = rpc.data?.event_key || `payment_action:${id}:${pStatus}:${Date.now()}`;
            await dispatchPaymentPush(env, {
              orderId: ord.id,
              orderNumber: rpc.data?.order_number || ord.order_number || '',
              paymentStatus: pStatus,
              eventKey: eKey,
              custAuthUid: ord.customers?.auth_user_id || null,
              totalInr: ord.total_inr ?? payRow.amount_inr ?? 0,
              notifyAdmins: true
            });
          }
        } catch (_) {}
      })();
      if (typeof context.waitUntil === 'function') context.waitUntil(payPushWork);

      return json({ ok: true, result: rpc.data });
    }
  }

  // ── Customers (H-05: restrict PII reads and note writes to match RLS roles) ──
  if (resource === 'customers') {
    if (!['owner', 'order_manager', 'support'].includes(admin.role)) {
      return json({ error: 'Forbidden: requires role owner, order_manager, or support.' }, 403);
    }
    if (method === 'GET') {
      const r = await supabaseService(env, '/rest/v1/customers?select=*,orders(id,order_number,total_inr,status,payment_status,created_at)&order=created_at.desc&limit=300');
      return r.ok ? json({ items: r.data || [] }) : json({ error: 'Failed to load customers.' }, 502);
    }
    if (sub === 'note' && method === 'PATCH' && isUuid(id)) {
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid JSON request body.' }, 400);
      const r = await supabaseService(env, `/rest/v1/customers?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: { notes: cleanText(body.notes, 1000) }
      });
      if (!r.ok) return json({ error: 'Failed to save note.' }, 400);
      if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Customer not found.' }, 404);
      return json({ ok: true });
    }
  }

  // ── Reviews ──
  if (resource === 'reviews') {
    if (method === 'GET') {
      const r = await supabaseService(env, '/rest/v1/reviews?select=*,products(name)&order=created_at.desc&limit=200');
      return r.ok ? json({ items: r.data || [] }) : json({ error: 'Failed to load reviews.' }, 502);
    }
    if (method === 'PATCH' && isUuid(id)) {
      if (!['owner', 'support'].includes(admin.role)) return json({ error: 'Forbidden.' }, 403);
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid JSON request body.' }, 400);
      const patch = {};
      if (body.status !== undefined) {
        if (!['pending', 'published', 'hidden'].includes(body.status)) return json({ error: 'Invalid review status.' }, 400);
        patch.status = body.status;
      }
      if (body.admin_reply !== undefined) patch.admin_reply = cleanText(body.admin_reply, 800);
      if (!Object.keys(patch).length) return json({ error: 'No valid fields to update.' }, 400);
      const r = await supabaseService(env, `/rest/v1/reviews?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: patch
      });
      if (!r.ok) return json({ error: 'Failed to update review.' }, 400);
      if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Review not found.' }, 404);
      return json({ ok: true, item: r.data[0] });
    }
  }

  // ── Offers ──
  if (resource === 'offers') {
    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    if (method === 'GET') {
      const r = await supabaseService(env, '/rest/v1/offers?select=*,categories(name)&order=created_at.desc');
      return r.ok ? json({ items: r.data || [] }) : json({ error: 'Failed to load offers.' }, 502);
    }
    if (!['owner', 'order_manager'].includes(admin.role)) return json({ error: 'Forbidden.' }, 403);
    if (method === 'DELETE' && isUuid(id)) {
      const r = await supabaseService(env, `/rest/v1/offers?id=eq.${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=representation' }
      });
      if (!r.ok) return json({ error: (r.data && r.data.message) || 'Delete failed.' }, 400);
      if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Offer not found.' }, 404);
      return json({ ok: true, deleted_id: r.data[0].id });
    }
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }
    if (method === 'POST') {
      const code = cleanText(body.code, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (!code) return json({ error: 'Coupon code is required.' }, 400);
      if (body.offer_type !== undefined && !['percentage', 'fixed', 'free_shipping'].includes(body.offer_type)) {
        return json({ error: 'Offer type must be percentage, fixed, or free_shipping.' }, 400);
      }
      const offerType = body.offer_type === undefined ? 'percentage' : body.offer_type;
      const valNum = body.value_num === undefined ? 0 : parseStrictNonNegNumber(body.value_num);
      if (valNum === null) return json({ error: 'Offer value must be a valid non-negative number.' }, 400);
      if (offerType !== 'free_shipping' && valNum <= 0) return json({ error: 'Discount value must be greater than 0 for percentage and fixed coupons.' }, 400);
      if (offerType === 'percentage' && valNum > 100) return json({ error: 'Percentage discount cannot exceed 100%.' }, 400);
      const minOrder = body.min_order_inr === undefined ? 0 : parseStrictNonNegNumber(body.min_order_inr);
      if (minOrder === null) return json({ error: 'Minimum order amount must be a valid non-negative number.' }, 400);
      const usageLimit = body.usage_limit === undefined ? 100 : parseStrictNonNegNumber(body.usage_limit);
      if (usageLimit === null || !Number.isInteger(usageLimit) || usageLimit > 1000000) return json({ error: 'Usage limit must be a valid non-negative integer.' }, 400);
      const startsAt = body.starts_at ? cleanText(body.starts_at, 10) : new Date().toISOString().slice(0, 10);
      if (!DATE_RE.test(startsAt)) return json({ error: 'Start date must be YYYY-MM-DD.' }, 400);
      const endsAt = body.ends_at ? cleanText(body.ends_at, 10) : null;
      if (endsAt && !DATE_RE.test(endsAt)) return json({ error: 'End date must be YYYY-MM-DD.' }, 400);
      if (endsAt && endsAt < startsAt) return json({ error: 'End date cannot be earlier than start date.' }, 400);
      const r = await supabaseService(env, '/rest/v1/offers', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: {
          code,
          title: cleanText(body.title, 120) || code,
          description: cleanText(body.description, 400),
          offer_type: offerType,
          value_num: valNum,
          min_order_inr: minOrder,
          usage_limit: usageLimit,
          starts_at: startsAt,
          ends_at: endsAt,
          is_active: body.is_active !== false
        }
      });
      return r.ok ? json({ ok: true, item: r.data?.[0] }, 201) : json({ error: r.data?.message || 'Could not create offer.' }, 400);
    }
    if (sub === 'notify' && method === 'POST' && isUuid(id)) {
      if (!isVapidConfigured(env)) {
        return json({ error: 'VAPID keys are not configured on Cloudflare Pages yet.' }, 503);
      }
      const offRes = await supabaseService(env, `/rest/v1/offers?id=eq.${encodeURIComponent(id)}&select=id,code,title,description,offer_type,value_num,is_active&limit=1`);
      if (!offRes.ok || !Array.isArray(offRes.data) || !offRes.data[0]) {
        return json({ error: 'Offer not found.' }, 404);
      }
      const offer = offRes.data[0];
      if (!offer.is_active) {
        return json({ error: 'Activate this offer before notifying subscribers.' }, 409);
      }
      const nb = body;
      const offset = Math.max(0, Math.min(100000, Number.isInteger(nb.offset) ? nb.offset : 0));
      const batchSize = 10; // Small batch respects Cloudflare Free 10 ms CPU budget
      const subRes = await supabaseService(
        env,
        `/rest/v1/push_subscriptions?role_scope=eq.customer&pref_offers=eq.true&select=id,user_id,endpoint,p256dh,auth,failure_count&order=created_at.asc&limit=${batchSize}&offset=${offset}`
      );
      if (isMissingColumnError(subRes) || String(subRes.data?.code || '') === '42P01' || String(subRes.data?.code || '') === 'PGRST205') {
        return json({ error: 'Apply migration 0008_web_push_and_events.sql first.', migration_required: true }, 409);
      }
      if (!subRes.ok || !Array.isArray(subRes.data)) {
        return json({ error: 'Could not load opted-in offer subscribers.' }, 502);
      }
      const subs = subRes.data;
      const discountLabel = offer.offer_type === 'percentage'
        ? `${offer.value_num}% OFF`
        : (offer.offer_type === 'fixed' ? `₹${offer.value_num} OFF` : 'FREE SHIPPING');
      const eventKey = `offer_promo:${offer.id}`;
      // Emit in-app notification once per unique opted-in customer in this batch
      const uniqUids = [...new Set(subs.map(s => s.user_id).filter(isUuid))];
      if (uniqUids.length) {
        const inAppRows = uniqUids.map(uid => ({
          recipient_scope: 'customer',
          recipient_user_id: uid,
          event_type: 'offer_promo',
          event_key: eventKey,
          category: 'promo',
          severity: 'info',
          title: `${discountLabel}: ${offer.title}`,
          body: `Use code ${offer.code} on your next organic order.${offer.description ? ' ' + cleanText(offer.description, 140) : ''}`,
          link_route: '/all-products.html',
          payload: { offer_id: offer.id, code: offer.code }
        }));
        await supabaseService(env, '/rest/v1/notifications', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: inAppRows
        }).catch(() => {});
      }
      const result = await deliverToSubscriptions(env, subs, {
        title: `${discountLabel}: ${offer.title}`,
        body: `Use code ${offer.code} at checkout! Tap to shop now.`,
        url: '/all-products.html',
        category: 'promo',
        event_key: eventKey,
        tag: eventKey,
        actions: [{ action: 'shop', title: 'Shop Now' }],
        action_urls: { shop: '/all-products.html' }
      }, eventKey, { urgency: 'low' });
      const hasMore = subs.length === batchSize;
      return json({
        ok: true,
        ...result,
        batch_count: subs.length,
        has_more: hasMore,
        next_offset: hasMore ? offset + batchSize : null
      });
    }
    if (method === 'PATCH' && isUuid(id)) {
      const patch = {};
      if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active);
      if (body.title !== undefined) patch.title = cleanText(body.title, 120);
      if (body.description !== undefined) patch.description = cleanText(body.description, 400);
      if (body.offer_type !== undefined) {
        if (!['percentage', 'fixed', 'free_shipping'].includes(body.offer_type)) {
          return json({ error: 'Offer type must be percentage, fixed, or free_shipping.' }, 400);
        }
        patch.offer_type = body.offer_type;
      }
      let existingOffer = null;
      if (body.offer_type !== undefined || body.value_num !== undefined || body.ends_at !== undefined) {
        const exRes = await supabaseService(env, `/rest/v1/offers?id=eq.${encodeURIComponent(id)}&select=id,offer_type,value_num,starts_at&limit=1`);
        if (!exRes.ok) return json({ error: 'Failed to load offer for validation.' }, 502);
        if (!Array.isArray(exRes.data) || !exRes.data.length) return json({ error: 'Offer not found.' }, 404);
        existingOffer = exRes.data[0];
      }
      if (body.value_num !== undefined) {
        const valNum = parseStrictNonNegNumber(body.value_num);
        if (valNum === null) return json({ error: 'Offer value must be a valid non-negative number.' }, 400);
        patch.value_num = valNum;
      }
      if (body.offer_type !== undefined || body.value_num !== undefined) {
        const effType = patch.offer_type !== undefined ? patch.offer_type : existingOffer.offer_type;
        const effVal = patch.value_num !== undefined ? patch.value_num : parseStrictNonNegNumber(existingOffer.value_num);
        if (effVal === null) return json({ error: 'Offer value must be a valid non-negative number.' }, 400);
        if (effType !== 'free_shipping' && effVal <= 0) return json({ error: 'Discount value must be greater than 0 for percentage and fixed coupons.' }, 400);
        if (effType === 'percentage' && effVal > 100) return json({ error: 'Percentage discount cannot exceed 100%.' }, 400);
      }
      if (body.min_order_inr !== undefined) {
        const minOrder = parseStrictNonNegNumber(body.min_order_inr);
        if (minOrder === null) return json({ error: 'Minimum order amount must be a valid non-negative number.' }, 400);
        patch.min_order_inr = minOrder;
      }
      if (body.usage_limit !== undefined) {
        const usageLimit = parseStrictNonNegNumber(body.usage_limit);
        if (usageLimit === null || !Number.isInteger(usageLimit) || usageLimit > 1000000) return json({ error: 'Usage limit must be a valid non-negative integer.' }, 400);
        patch.usage_limit = usageLimit;
      }
      if (body.ends_at !== undefined) {
        if (body.ends_at === '' || body.ends_at == null) patch.ends_at = null;
        else {
          const endsAt = cleanText(body.ends_at, 10);
          if (!DATE_RE.test(endsAt)) return json({ error: 'End date must be YYYY-MM-DD.' }, 400);
          if (existingOffer && existingOffer.starts_at && endsAt < existingOffer.starts_at) {
            return json({ error: 'End date cannot be earlier than start date.' }, 400);
          }
          patch.ends_at = endsAt;
        }
      }
      if (!Object.keys(patch).length) return json({ error: 'No valid fields to update.' }, 400);
      const r = await supabaseService(env, `/rest/v1/offers?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: patch
      });
      if (!r.ok) return json({ error: 'Update failed.' }, 400);
      if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Offer not found.' }, 404);
      return json({ ok: true, item: r.data[0] });
    }
  }

  // ── Notifications (recipient-scoped per admin; only owner may modify/delete legacy NULL rows) ──
  if (resource === 'notifications') {
    const uid = encodeURIComponent(admin.user_id);
    const notifReadScope = adminNotifFilter(admin);
    const notifWriteScope = admin.role === 'owner'
      ? notifReadScope
      : `recipient_scope=eq.admin&recipient_user_id=eq.${uid}`;
    if (method === 'GET') {
      const r = await supabaseService(env, `/rest/v1/notifications?${notifReadScope}&select=*&order=created_at.desc&limit=100`);
      if (isMissingColumnError(r)) {
        return json({ items: [], unread_count: 0, migration_required: true });
      }
      if (!r.ok) return json({ error: 'Failed to load notifications.' }, 502);
      const items = await enrichNotificationsWithOrders(env, sanitizeAdminNotifs(r.data, admin.role));
      const unreadCount = items.filter(n => !n.is_read).length;
      return json({ items, unread_count: unreadCount });
    }
    if (id === 'mark-read' && method === 'POST') {
      const body = await readJson(request);
      if (body !== null && (typeof body !== 'object' || Array.isArray(body))) {
        return json({ error: 'Invalid JSON request body.' }, 400);
      }
      const markRead = body?.is_read === undefined ? true : Boolean(body.is_read);
      const patch = { is_read: markRead, read_at: markRead ? new Date().toISOString() : null };
      let target = `/rest/v1/notifications?${notifWriteScope}`;
      if (body?.id !== undefined && body?.id !== null && body?.id !== '') {
        if (!isUuid(body.id)) return json({ error: 'Invalid notification id.' }, 400);
        target += `&id=eq.${encodeURIComponent(body.id)}`;
      } else {
        target += `&is_read=eq.false`;
      }
      const r = await supabaseService(env, target, { method: 'PATCH', body: patch });
      if (isMissingColumnError(r)) {
        return json({ error: 'Apply migration 0004 before modifying notifications.' }, 409);
      }
      return r.ok ? json({ ok: true }) : json({ error: 'Failed to update notifications.' }, 502);
    }
    if (id === 'clear-read' && method === 'DELETE') {
      const r = await supabaseService(env, `/rest/v1/notifications?${notifWriteScope}&is_read=eq.true`, { method: 'DELETE' });
      if (isMissingColumnError(r)) {
        return json({ error: 'Apply migration 0004 before modifying notifications.' }, 409);
      }
      return r.ok ? json({ ok: true }) : json({ error: 'Failed to clear read notifications.' }, 502);
    }
    if (method === 'DELETE' && isUuid(id)) {
      const r = await supabaseService(env, `/rest/v1/notifications?${notifWriteScope}&id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (isMissingColumnError(r)) {
        return json({ error: 'Apply migration 0004 before modifying notifications.' }, 409);
      }
      return r.ok ? json({ ok: true }) : json({ error: 'Failed to dismiss notification.' }, 502);
    }
  }

  // ── Customer Enquiries (strictly owner & support roles — excludes inventory_staff) ──
  if (resource === 'enquiries') {
    if (!['owner', 'support'].includes(admin.role)) {
      return json({ error: 'Forbidden: requires role owner or support.' }, 403);
    }
    if (method === 'GET') {
      const r = await supabaseService(env, '/rest/v1/customer_enquiries?select=*&order=created_at.desc&limit=100');
      if (isMissingColumnError(r) || String(r.data?.code || '') === '42P01' || String(r.data?.code || '') === 'PGRST205') {
        return json({ items: [], migration_required: true });
      }
      return r.ok && Array.isArray(r.data) ? json({ items: r.data }) : json({ error: 'Failed to load enquiries.' }, 502);
    }
    if (method === 'PATCH' && isUuid(id)) {
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ error: 'Invalid JSON request body.' }, 400);
      }
      const patch = { handled_by: admin.user_id };
      if (body.status !== undefined) {
        if (!['open', 'replied', 'closed'].includes(body.status)) {
          return json({ error: 'Invalid enquiry status.' }, 400);
        }
        patch.status = body.status;
      }
      if (body.admin_note !== undefined) patch.admin_note = cleanText(body.admin_note, 1000);
      const r = await supabaseService(env, `/rest/v1/customer_enquiries?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: patch
      });
      if (!r.ok) return json({ error: 'Failed to update enquiry.' }, 400);
      if (!Array.isArray(r.data) || !r.data.length) return json({ error: 'Enquiry not found.' }, 404);
      const updated = r.data[0];
      if (updated.user_id && isUuid(updated.user_id) && (patch.status === 'replied' || patch.status === 'closed')) {
        const refNo = updated.enquiry_number || 'Support';
        const statusWord = patch.status === 'closed' ? 'Closed' : 'Replied';
        const replySnippet = updated.admin_note ? ` ${cleanText(updated.admin_note, 180)}` : '';
        const eventKey = `support_update:${updated.id}:${patch.status}`;
        const supportWork = (async () => {
          try {
            await supabaseService(env, '/rest/v1/notifications', {
              method: 'POST',
              headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
              body: {
                recipient_scope: 'customer',
                recipient_user_id: updated.user_id,
                event_type: 'support_update',
                event_key: eventKey,
                category: 'support',
                severity: patch.status === 'closed' ? 'success' : 'info',
                title: `Support ${statusWord} — ${refNo}`,
                body: `Your enquiry "${cleanText(updated.subject || 'Support', 80)}" is now ${statusWord.toLowerCase()}.${replySnippet}`,
                link_route: '/orders.html',
                payload: { enquiry_id: updated.id, enquiry_number: refNo, status: patch.status }
              }
            }).catch(() => {});
            await sendPushToUsers(env, [updated.user_id], 'customer', {
              title: `Support ${statusWord} — ${refNo}`,
              body: patch.status === 'closed'
                ? `Your enquiry (${refNo}) has been resolved and closed.`
                : `Our team replied to your enquiry (${refNo}). Check your notifications for details.`,
              url: '/orders.html',
              category: 'support',
              event_key: eventKey,
              tag: `support-${updated.id}`
            }, eventKey);
          } catch (_) {}
        })();
        if (typeof context.waitUntil === 'function') context.waitUntil(supportWork);
      }
      return json({ ok: true, item: updated });
    }
  }

  // ── Analytics (REAL aggregates from orders; zero fabrication) ──
  if (resource === 'analytics' && method === 'GET') {
    const range = url.searchParams.get('range') || '30d';
    const since = parseRangeStart(range).toISOString();
    const r = await supabaseService(
      env,
      `/rest/v1/orders?created_at=gte.${encodeURIComponent(since)}&select=id,total_inr,status,payment_method,payment_status,shipping_city,customer_id,created_at,order_items(quantity,line_total_inr,products(categories(name)))&order=created_at.asc`
    );
    if (!r.ok || !Array.isArray(r.data)) {
      return json({ error: 'Failed to load analytics data.' }, 502);
    }
    const all = r.data.filter(o => o.status !== 'cancelled');
    const totalRev = all.reduce((s, o) => s + Number(o.total_inr || 0), 0);
    const aov = all.length ? Math.round(totalRev / all.length) : 0;
    const custCounts = {};
    const cityCounts = {};
    const catRev = {};
    const dayRev = {};
    const hourBuckets = [0, 0, 0, 0, 0, 0];
    all.forEach(o => {
      if (o.customer_id) custCounts[o.customer_id] = (custCounts[o.customer_id] || 0) + 1;
      const city = o.shipping_city || 'Unspecified';
      cityCounts[city] = (cityCounts[city] || 0) + 1;
      const dk = formatDayKey(o.created_at);
      dayRev[dk] = (dayRev[dk] || 0) + Number(o.total_inr || 0);
      const hr = new Date(o.created_at).getUTCHours();
      hourBuckets[Math.min(5, Math.floor(hr / 4))] += 1;
      (o.order_items || []).forEach(it => {
        const cn = it.products?.categories?.name || 'Uncategorized';
        catRev[cn] = (catRev[cn] || 0) + Number(it.line_total_inr || 0);
      });
    });
    const uniqueCusts = Object.keys(custCounts).length;
    const returningCusts = Object.values(custCounts).filter(c => c > 1).length;
    return json({
      range,
      totalRevenue: totalRev,
      orderCount: all.length,
      aov,
      returningRate: uniqueCusts ? Math.round((returningCusts / uniqueCusts) * 100) : 0,
      paymentSplit: [
        { label: 'Manual UPI', value: all.filter(o => o.payment_method === 'upi_manual').length },
        { label: 'COD', value: all.filter(o => o.payment_method === 'cod').length }
      ],
      timeline: Object.entries(dayRev).map(([label, value]) => ({ label, value })),
      categories: Object.entries(catRev).map(([label, value]) => ({ label, value })),
      cities: Object.entries(cityCounts).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 6),
      hours: hourBuckets
    });
  }

  // ── Reports (real DB exports; H-05: enforce RBAC on PII/payment exports) ──
  if (resource === 'reports' && method === 'GET') {
    const type = id || 'orders';
    if (type === 'orders') {
      const cols = admin.role === 'inventory_staff'
        ? 'order_number,payment_method,payment_status,status,subtotal_inr,discount_inr,shipping_inr,total_inr,created_at'
        : 'order_number,shipping_name,shipping_city,payment_method,payment_status,status,subtotal_inr,discount_inr,shipping_inr,total_inr,created_at';
      const r = await supabaseService(env, `/rest/v1/orders?select=${cols}&order=created_at.desc&limit=1000`);
      return r.ok && Array.isArray(r.data) ? json({ type, rows: r.data }) : json({ error: 'Failed to export orders report.' }, 502);
    }
    if (type === 'inventory') {
      const r = await supabaseService(env, '/rest/v1/products?select=sku,name,price_inr,cost_inr,inventory(quantity_on_hand,low_stock_threshold,batch_code,expires_on)&order=name.asc');
      return r.ok && Array.isArray(r.data) ? json({ type, rows: r.data }) : json({ error: 'Failed to export inventory report.' }, 502);
    }
    if (type === 'payments') {
      if (!['owner', 'order_manager'].includes(admin.role)) {
        return json({ error: 'Forbidden: requires role owner or order_manager.' }, 403);
      }
      const r = await supabaseService(env, '/rest/v1/payments?select=method,amount_inr,status,payment_reference,verified_at,created_at,orders(order_number,shipping_name)&order=created_at.desc&limit=1000');
      return r.ok && Array.isArray(r.data) ? json({ type, rows: r.data }) : json({ error: 'Failed to export payments report.' }, 502);
    }
    if (type === 'customers') {
      if (!['owner', 'order_manager', 'support'].includes(admin.role)) {
        return json({ error: 'Forbidden: requires role owner, order_manager, or support.' }, 403);
      }
      const r = await supabaseService(env, '/rest/v1/customers?select=full_name,email,phone,city,segment,created_at&order=created_at.desc&limit=1000');
      return r.ok && Array.isArray(r.data) ? json({ type, rows: r.data }) : json({ error: 'Failed to export customers report.' }, 502);
    }
    return json({ error: 'Unknown report type.' }, 400);
  }

  // ── Settings (Owner-only writes; contains configurable Manual UPI ID & QR URL) ──
  if (resource === 'settings') {
    if (method === 'GET') {
      const r = await supabaseService(env, '/rest/v1/store_settings?select=key,value,is_public,updated_at');
      if (!r.ok || !Array.isArray(r.data)) {
        return json({ error: 'Failed to load store settings.' }, 502);
      }
      const map = {};
      r.data.forEach(row => { map[row.key] = row.value; });
      return json({ settings: map, role: admin.role });
    }
    if (method === 'PUT') {
      if (admin.role !== 'owner') return json({ error: 'Forbidden: only store owner can modify store settings.' }, 403);
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ error: 'Invalid JSON request body.' }, 400);
      }
      const key = cleanText(body.key, 40);
      if (!['store_profile', 'payment_config', 'shipping_rules', 'agaram_mission', 'alert_preferences'].includes(key)) {
        return json({ error: 'Invalid settings key.' }, 400);
      }
      const raw = body.value && typeof body.value === 'object' && !Array.isArray(body.value) ? body.value : {};
      let val = {};
      if (key === 'payment_config') {
        const upiId = cleanText(raw.upi_id, 100);
        const qrUrl = cleanText(raw.qr_url, 400);
        const upiEnabled = Boolean(raw.upi_enabled);
        if (upiEnabled && !/^[A-Za-z0-9.\-_]{2,64}@[A-Za-z]{2,64}$/.test(upiId)) {
          return json({ error: 'Enter a valid UPI ID (e.g. name@bank) before enabling Manual UPI.' }, 400);
        }
        if (qrUrl && !isAllowedStorageOrAssetUrl(env, qrUrl, { buckets: ['store-assets'], allowAssets: false })) {
          return json({ error: 'UPI QR URL must point to this Supabase project store-assets storage bucket.' }, 400);
        }
        val = {
          cod_enabled: Boolean(raw.cod_enabled),
          upi_enabled: upiEnabled,
          upi_id: upiId,
          payee_name: cleanText(raw.payee_name, 120) || 'Vadhanya Organic Farm',
          upi_instructions: cleanText(raw.upi_instructions, 600),
          qr_url: qrUrl
        };
      } else if (key === 'shipping_rules') {
        const freeRaw = parseStrictNonNegNumber(raw.free_shipping_threshold_inr);
        const flatRaw = parseStrictNonNegNumber(raw.flat_shipping_inr);
        if (freeRaw === null || flatRaw === null) {
          return json({ error: 'Shipping values must be valid non-negative numbers.' }, 400);
        }
        val = {
          free_shipping_threshold_inr: freeRaw,
          flat_shipping_inr: flatRaw,
          express_south_india: Boolean(raw.express_south_india)
        };
      } else if (key === 'agaram_mission') {
        const pctRaw = raw.percent === undefined ? 10 : parseStrictNonNegNumber(raw.percent);
        if (pctRaw === null || pctRaw < 1 || pctRaw > 50) {
          return json({ error: 'Agaram pledge percentage must be between 1 and 50.' }, 400);
        }
        val = {
          enabled: Boolean(raw.enabled),
          percent: pctRaw,
          note: cleanText(raw.note, 500)
        };
      } else if (key === 'store_profile') {
        val = {
          store_name: cleanText(raw.store_name, 120) || 'Vadhanya Organic Farm',
          contact_email: cleanText(raw.contact_email, 180),
          contact_phone: cleanText(raw.contact_phone, 40),
          address: cleanText(raw.address, 400),
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          fssai: cleanText(raw.fssai, 60),
          tagline: cleanText(raw.tagline, 300)
        };
      } else if (key === 'alert_preferences') {
        const parsedThresh = raw.default_low_stock_threshold === undefined ? 15 : parseStrictNonNegNumber(raw.default_low_stock_threshold);
        if (parsedThresh === null || !Number.isInteger(parsedThresh) || parsedThresh > 2147483647) {
          return json({ error: 'Default low-stock threshold must be a valid non-negative integer.' }, 400);
        }
        val = {
          alert_new_order: Boolean(raw.alert_new_order),
          alert_payment_submitted: Boolean(raw.alert_payment_submitted),
          alert_low_stock: Boolean(raw.alert_low_stock),
          alert_new_review: Boolean(raw.alert_new_review),
          default_low_stock_threshold: parsedThresh
        };
      }
      const r = await supabaseService(env, '/rest/v1/store_settings?on_conflict=key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: { key, value: val, is_public: key !== 'alert_preferences', updated_by: admin.user_id }
      });
      return r.ok ? json({ ok: true, key, value: val }) : json({ error: 'Failed to save settings.' }, 400);
    }
  }

  // ── Admin Team (READ-ONLY — no public or UI self-elevation) ──
  if (resource === 'team' && method === 'GET') {
    if (admin.role !== 'owner') return json({ items: [admin] });
    const r = await supabaseService(env, '/rest/v1/admin_users?select=user_id,email,display_name,role,is_active,created_at&order=created_at.asc');
    if (!r.ok || !Array.isArray(r.data)) {
      return json({ error: 'Failed to load admin team list.' }, 502);
    }
    return json({ items: r.data });
  }

  return json({ error: `Unknown admin API route: ${method} /api/admin/${segments.join('/')}` }, 404);
  } catch (_) {
    return json({ error: 'Upstream service error. Please try again.' }, 502);
  }
}
