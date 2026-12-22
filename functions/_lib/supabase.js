/* ==========================================================================
   VADHANYA — Shared Supabase Server Helper (Cloudflare Pages Functions)
   SECURITY:
   - SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) is read ONLY from env (server secret).
   - sb_secret_ and sb_publishable_ keys are sent ONLY via the `apikey` header (NEVER Authorization: Bearer).
   - Authorization: Bearer is reserved strictly for user session JWTs or legacy JWT service_role keys.
   - NEVER trust client/localStorage role values; always verify JWT + admin_users.
   - Session tokens are stored strictly in HttpOnly; Secure; SameSite=Lax cookies.
   ========================================================================== */

export const ADMIN_COOKIE = 'vadhanya_admin_token';
export const CUST_COOKIE = 'vadhanya_cust_token';
export const OAUTH_COOKIE = 'vadhanya_oauth_pkce';

function isRealValue(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s) return false;
  if (/YOUR_|REPLACE_ME|<|>|\bplaceholder\b/i.test(s)) return false;
  return true;
}

export function getSupabaseUrl(env) {
  if (!env || typeof env.SUPABASE_URL !== 'string') return '';
  return env.SUPABASE_URL.trim().replace(/\/$/, '');
}

export function getSupabasePublishableKey(env) {
  if (!env) return '';
  if (isRealValue(env.SUPABASE_PUBLISHABLE_KEY)) return env.SUPABASE_PUBLISHABLE_KEY.trim();
  if (isRealValue(env.SUPABASE_ANON_KEY)) return env.SUPABASE_ANON_KEY.trim();
  return '';
}

export function getSupabaseSecretKey(env) {
  if (!env) return '';
  if (isRealValue(env.SUPABASE_SECRET_KEY)) return env.SUPABASE_SECRET_KEY.trim();
  if (isRealValue(env.SUPABASE_SERVICE_ROLE_KEY)) return env.SUPABASE_SERVICE_ROLE_KEY.trim();
  return '';
}

export function isLegacyJwt(key) {
  if (typeof key !== 'string') return false;
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key.trim());
}

export function isValidPublishableKey(key) {
  if (!isRealValue(key)) return false;
  const k = key.trim();
  if (k.length <= 20) return false;
  if (k.startsWith('sb_secret_')) return false;
  return k.startsWith('sb_publishable_') || isLegacyJwt(k);
}

export function isValidSecretKey(key) {
  if (!isRealValue(key)) return false;
  const k = key.trim();
  if (k.length <= 20) return false;
  if (k.startsWith('sb_publishable_')) return false;
  return k.startsWith('sb_secret_') || isLegacyJwt(k);
}

export function buildSecretHeaders(env, extra = {}) {
  const secretKey = getSupabaseSecretKey(env);
  if (!isValidSecretKey(secretKey)) {
    throw new Error('Invalid or missing Supabase secret key configuration.');
  }
  const headers = {
    ...extra,
    apikey: secretKey
  };
  // Opaque sb_secret_ keys MUST ONLY use the apikey header — NEVER Authorization: Bearer.
  // Legacy JWT service_role keys (eyJ...) preserve Authorization: Bearer behavior.
  if (isLegacyJwt(secretKey)) {
    if (!('Authorization' in headers) && !('authorization' in headers)) {
      headers.Authorization = `Bearer ${secretKey}`;
    }
  } else {
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === 'authorization' && /^Bearer\s+sb_(publishable|secret)_/i.test(String(headers[k] || ''))) {
        delete headers[k];
      }
    }
  }
  return headers;
}

export function buildPublishableHeaders(env, bearerToken = '', extra = {}) {
  const publishableKey = getSupabasePublishableKey(env);
  if (!isValidPublishableKey(publishableKey)) {
    throw new Error('Invalid or missing Supabase publishable key configuration.');
  }
  const headers = {
    ...extra,
    apikey: publishableKey
  };
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === 'authorization' && /^Bearer\s+sb_(publishable|secret)_/i.test(String(headers[k] || ''))) {
      delete headers[k];
    }
  }
  // Authorization: Bearer is strictly for actual user session JWTs (never sb_publishable_ / sb_secret_).
  const bearer = typeof bearerToken === 'string' ? bearerToken.trim() : '';
  if (bearer && !bearer.startsWith('sb_publishable_') && !bearer.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${bearer}`;
  }
  return headers;
}

export function isConfigured(env) {
  if (!env || !isRealValue(env.SUPABASE_URL)) return false;
  const url = getSupabaseUrl(env);
  if (!url.startsWith('https://')) return false;
  const publishableKey = getSupabasePublishableKey(env);
  const secretKey = getSupabaseSecretKey(env);
  if (!isValidPublishableKey(publishableKey) || !isValidSecretKey(secretKey)) return false;
  if (publishableKey === secretKey) return false;
  return true;
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      ...extraHeaders
    }
  });
}

export function notConfiguredResponse() {
  return json(
    {
      configured: false,
      error: 'Backend not configured yet. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY (or legacy SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY) in Cloudflare Pages environment variables (or .dev.vars locally).'
    },
    503
  );
}

export function parseCookies(request) {
  const raw = request.headers.get('Cookie') || '';
  const out = {};
  raw.split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
  });
  return out;
}

export function buildCookie(name, value, request, maxAge = 60 * 60 * 8) {
  const isHttps = new URL(request.url).protocol === 'https:';
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearCookie(name, request) {
  return buildCookie(name, '', request, 0);
}

export function checkSameOrigin(request, env) {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const reqOrigin = new URL(request.url).origin;
  const allowed = (env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const origin = request.headers.get('Origin');
  if (origin) {
    return origin === reqOrigin || allowed.includes(origin);
  }
  const fetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (fetchSite === 'cross-site') return false;
  const referer = request.headers.get('Referer');
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      return refOrigin === reqOrigin || allowed.includes(refOrigin);
    } catch (_) {
      return false;
    }
  }
  return true; // non-browser / same-origin client without Origin or Referer
}

export function isAllowedStorageOrAssetUrl(env, value, options = {}) {
  const s = String(value || '').trim();
  if (!s) return false;
  const allowAssets = options.allowAssets !== false;
  const buckets = Array.isArray(options.buckets) && options.buckets.length
    ? options.buckets
    : ['product-images', 'store-assets'];
  if (allowAssets && (s.startsWith('assets/') || s.startsWith('/assets/'))) {
    return !s.includes('..') && !/[\r\n"'<>]/.test(s);
  }
  const baseUrl = getSupabaseUrl(env);
  if (!baseUrl) return false;
  try {
    const parsed = new URL(s);
    const base = new URL(baseUrl);
    if (parsed.protocol !== 'https:' || parsed.origin !== base.origin) return false;
    return buckets.some(b => parsed.pathname.startsWith(`/storage/v1/object/public/${b}/`));
  } catch (_) {
    return false;
  }
}

export function sanitizeRpcError(rawMessage, fallback, allowedPrefixes = []) {
  const msg = String(rawMessage || '').trim();
  if (!msg) return fallback;
  if (allowedPrefixes.some(p => msg.toLowerCase().includes(p.toLowerCase()))) {
    return msg;
  }
  return fallback;
}

export async function supabaseService(env, path, opts = {}) {
  const url = `${getSupabaseUrl(env)}${path}`;
  const headers = buildSecretHeaders(env, {
    ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    ...(opts.headers || {})
  });
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  return { ok: res.ok, status: res.status, data, headers: res.headers };
}

export async function supabaseAuth(env, path, opts = {}) {
  const url = `${getSupabaseUrl(env)}/auth/v1${path}`;
  const headers = buildPublishableHeaders(env, opts.bearer, {
    ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    ...(opts.headers || {})
  });
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  return { ok: res.ok, status: res.status, data };
}

export async function callRpc(env, fnName, args) {
  return supabaseService(env, `/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    body: args
  });
}

export async function getVerifiedUserResult(env, token) {
  if (!token) return { ok: false, status: 401, user: null, error: 'Missing token.' };
  let r;
  try {
    r = await supabaseAuth(env, '/user', { bearer: token });
  } catch (_) {
    return { ok: false, status: 502, user: null, error: 'Authentication service is temporarily unreachable.' };
  }
  if (r.status >= 500 || r.status === 429) {
    return { ok: false, status: 502, user: null, error: 'Authentication service is temporarily unavailable.' };
  }
  if (!r.ok || !r.data || !r.data.id) {
    return { ok: false, status: 401, user: null, error: 'Invalid or expired session.' };
  }
  return { ok: true, status: 200, user: r.data, error: null };
}

export async function getVerifiedUser(env, token) {
  const res = await getVerifiedUserResult(env, token);
  return res.ok ? res.user : null;
}

export function isMissingColumnError(res) {
  return Boolean(res && !res.ok && res.data && (res.data.code === '42703' || res.data.code === 'PGRST204'));
}

export async function getAdminRecordResult(env, userId) {
  if (!userId) return { ok: true, admin: null };
  try {
    const r = await supabaseService(
      env,
      `/rest/v1/admin_users?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true&select=user_id,email,display_name,role,is_active&limit=1`
    );
    if (!r.ok) {
      return {
        ok: false,
        status: r.status,
        code: (r.data && r.data.code) || null,
        error: 'Database error while verifying administrator record.'
      };
    }
    if (!Array.isArray(r.data) || !r.data.length) {
      return { ok: true, admin: null };
    }
    return { ok: true, admin: r.data[0] };
  } catch (_) {
    return {
      ok: false,
      status: 502,
      code: 'FETCH_ERROR',
      error: 'Connectivity error while verifying administrator record.'
    };
  }
}

export async function getAdminRecord(env, userId) {
  const res = await getAdminRecordResult(env, userId);
  return res.ok ? res.admin : null;
}

export async function requireAdmin(request, env, allowedRoles = null) {
  if (!isConfigured(env)) {
    return { ok: false, response: notConfiguredResponse() };
  }
  if (!checkSameOrigin(request, env)) {
    return { ok: false, response: json({ error: 'Cross-origin request blocked.' }, 403) };
  }
  const cookies = parseCookies(request);
  const authHeader = request.headers.get('Authorization') || '';
  const token = cookies[ADMIN_COOKIE] || (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '');
  if (!token) {
    return { ok: false, response: json({ error: 'Authentication required.' }, 401) };
  }
  const userLookup = await getVerifiedUserResult(env, token);
  if (!userLookup.ok) {
    if (userLookup.status === 502) {
      return {
        ok: false,
        response: json({ error: userLookup.error }, 502)
      };
    }
    return {
      ok: false,
      response: json({ error: 'Invalid or expired session.' }, 401, {
        'Set-Cookie': clearCookie(ADMIN_COOKIE, request)
      })
    };
  }
  const user = userLookup.user;
  const adminLookup = await getAdminRecordResult(env, user.id);
  if (!adminLookup.ok) {
    return {
      ok: false,
      response: json({ error: 'Unable to verify admin authorization right now (database error).' }, 502)
    };
  }
  const admin = adminLookup.admin;
  if (!admin) {
    return {
      ok: false,
      response: json({ error: 'Forbidden: account is not an authorized administrator.' }, 403)
    };
  }
  if (allowedRoles && !allowedRoles.includes(admin.role)) {
    return {
      ok: false,
      response: json({ error: `Forbidden: requires role ${allowedRoles.join(' or ')}.` }, 403)
    };
  }
  return { ok: true, user, admin, token };
}

export async function requireCustomer(request, env) {
  if (!isConfigured(env)) {
    return { ok: false, response: notConfiguredResponse() };
  }
  if (!checkSameOrigin(request, env)) {
    return { ok: false, response: json({ error: 'Cross-origin request blocked.' }, 403) };
  }
  const cookies = parseCookies(request);
  const authHeader = request.headers.get('Authorization') || '';
  const token = cookies[CUST_COOKIE] || (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '');
  if (!token) {
    return { ok: false, response: json({ error: 'Authentication required.' }, 401) };
  }
  const userLookup = await getVerifiedUserResult(env, token);
  if (!userLookup.ok) {
    if (userLookup.status === 502) {
      return {
        ok: false,
        response: json({ error: userLookup.error }, 502)
      };
    }
    return {
      ok: false,
      response: json({ error: 'Invalid or expired customer session.' }, 401, {
        'Set-Cookie': clearCookie(CUST_COOKIE, request)
      })
    };
  }
  return { ok: true, user: userLookup.user, token };
}

export async function ensureCustomerProfile(env, user) {
  if (!user || !user.id) return { ok: false, customer: null };
  try {
    const existing = await supabaseService(
      env,
      `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(user.id)}&select=id,full_name,email,phone&limit=1`
    );
    if (existing.ok && Array.isArray(existing.data) && existing.data.length) {
      return { ok: true, customer: existing.data[0], created: false };
    }
    const meta = user.user_metadata || {};
    const fallbackName = (user.email || 'Customer').split('@')[0];
    const fullName = cleanText(meta.full_name || meta.name || fallbackName, 120) || 'Customer';
    const email = cleanText(user.email || '', 180).toLowerCase() || null;
    const ins = await supabaseService(env, '/rest/v1/customers', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        auth_user_id: user.id,
        full_name: fullName,
        email,
        phone: normalizeIndianPhone(meta.phone || '')
      }
    });
    if (!ins.ok || !Array.isArray(ins.data) || !ins.data.length) {
      // Re-check in case a concurrent tab created the row simultaneously
      const retry = await supabaseService(
        env,
        `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(user.id)}&select=id,full_name,email,phone&limit=1`
      );
      if (retry.ok && Array.isArray(retry.data) && retry.data.length) {
        return { ok: true, customer: retry.data[0], created: false };
      }
      return { ok: false, customer: null, created: false };
    }
    return { ok: true, customer: ins.data[0], created: true };
  } catch (_) {
    return { ok: false, customer: null, created: false, networkError: true };
  }
}

export function base64UrlEncode(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomBase64Url(byteLen = 32) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function sha256Base64Url(text) {
  const encoded = new TextEncoder().encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

export function parseJwtExp(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const pad = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(pad + '='.repeat((4 - (pad.length % 4)) % 4)));
    return typeof decoded.exp === 'number' ? decoded.exp : null;
  } catch (_) {
    return null;
  }
}

export function parseOAuthProviders(settingsData) {
  const ext = (settingsData && settingsData.external) || {};
  return {
    google_enabled: Boolean(ext.google),
    email_enabled: Boolean(ext.email ?? true)
  };
}

export const MAX_JSON_BYTES = 65536; // 64 KiB safe limit for JSON API payloads

export async function readJsonResult(request, maxBytes = MAX_JSON_BYTES) {
  const cl = Number(request.headers.get('Content-Length') || 0);
  if (Number.isFinite(cl) && cl > maxBytes) {
    return { ok: false, data: null, tooLarge: true, error: 'Request payload is too large.' };
  }
  try {
    const text = await request.text();
    if (!text || !text.trim()) {
      return { ok: true, data: null, tooLarge: false, error: null };
    }
    const byteLen = new TextEncoder().encode(text).byteLength;
    if (byteLen > maxBytes) {
      return { ok: false, data: null, tooLarge: true, error: 'Request payload is too large.' };
    }
    return { ok: true, data: JSON.parse(text), tooLarge: false, error: null };
  } catch (_) {
    return { ok: false, data: null, tooLarge: false, error: 'Invalid JSON request body.' };
  }
}

export async function readJson(request, maxBytes = MAX_JSON_BYTES) {
  const res = await readJsonResult(request, maxBytes);
  return res.ok ? res.data : null;
}

export function isValidPassword(password, minLen = 6, maxLen = 256) {
  return typeof password === 'string' && password.length >= minLen && password.length <= maxLen;
}

export function isSafeProductImageUrl(env, url) {
  return isAllowedStorageOrAssetUrl(env, url, { buckets: ['product-images'], allowAssets: true });
}

export function cleanText(v, maxLen = 500) {
  return String(v == null ? '' : v).trim().slice(0, maxLen);
}

export function cleanPhone(v) {
  return String(v == null ? '' : v).replace(/\D/g, '').slice(-10);
}

export function normalizeIndianPhone(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^[+\d\s\-()]{10,18}$/.test(trimmed)) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return digits;
  if (/^0[6-9]\d{9}$/.test(digits)) return digits.slice(1);
  if (/^91[6-9]\d{9}$/.test(digits)) return digits.slice(2);
  return '';
}

export function isUuid(v) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
}

export const ORDER_STATUS_LABELS = {
  pending: 'Order Placed',
  confirmed: 'Order Confirmed',
  processing: 'Packed & Processing',
  shipped: 'Shipped',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled'
};

export const ORDER_NUMBER_MATCH_RE = /\b(VDH-\d{4}-\d{4,})\b/i;

export function buildOrderStatusNotificationCopy(orderNumber, fromStatus, nextStatus, note = '') {
  const safeNum = cleanText(orderNumber, 40).toUpperCase();
  const nextLabel = ORDER_STATUS_LABELS[nextStatus] || cleanText(nextStatus, 40) || 'Updated';
  const fromLabel = ORDER_STATUS_LABELS[fromStatus] || cleanText(fromStatus, 40) || '';
  const cleanNote = cleanText(note, 240);
  const title = safeNum
    ? `${nextLabel} — ${safeNum}`
    : `${nextLabel}`;
  const parts = [];
  if (safeNum) parts.push(`Order ${safeNum}`);
  if (fromLabel && nextStatus !== 'cancelled') {
    parts.push(`moved from ${fromLabel} to ${nextLabel}.`);
  } else if (nextStatus === 'cancelled') {
    parts.push('has been cancelled.');
  } else {
    parts.push(`status is now ${nextLabel}.`);
  }
  let body = parts.join(' ');
  if (cleanNote) body += ` Note: ${cleanNote}`;
  return { title, body, status_label: nextLabel };
}

export async function enrichNotificationsWithOrders(env, items, options = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return [];

  const lookupIds = new Set();
  for (const n of list) {
    if (!n || typeof n !== 'object') continue;
    const payload = n.payload && typeof n.payload === 'object' ? n.payload : {};
    const oid = isUuid(n.order_id) ? n.order_id : (isUuid(payload.order_id) ? payload.order_id : null);
    const hasNum = typeof payload.order_number === 'string' && payload.order_number.trim() !== '';
    const hasStatus = typeof payload.status === 'string' && payload.status.trim() !== '';
    if (oid && (!hasNum || !hasStatus)) {
      lookupIds.add(oid);
    }
  }

  const orderMap = new Map();
  if (lookupIds.size > 0 && env) {
    const idList = [...lookupIds].slice(0, 100).map(encodeURIComponent).join(',');
    const custFilter = options.customerId && isUuid(options.customerId)
      ? `&customer_id=eq.${encodeURIComponent(options.customerId)}`
      : '';
    try {
      const ordRes = await supabaseService(
        env,
        `/rest/v1/orders?id=in.(${idList})${custFilter}&select=id,order_number,status,payment_status`
      );
      if (ordRes.ok && Array.isArray(ordRes.data)) {
        for (const o of ordRes.data) {
          if (o && o.id) orderMap.set(o.id, o);
        }
      }
    } catch (_) {
      // Non-fatal fallback: still normalize payload & text-extracted order_number
    }
  }

  return list.map(n => {
    if (!n || typeof n !== 'object') return n;
    const payload = n.payload && typeof n.payload === 'object' && !Array.isArray(n.payload) ? n.payload : {};
    const oid = isUuid(n.order_id) ? n.order_id : (isUuid(payload.order_id) ? payload.order_id : null);
    const ord = oid ? orderMap.get(oid) : null;
    const textMatch = `${n.title || ''} ${n.body || ''}`.match(ORDER_NUMBER_MATCH_RE);
    const rawNum = (payload.order_number && String(payload.order_number).trim())
      || (ord && ord.order_number ? String(ord.order_number).trim() : '')
      || (textMatch ? textMatch[1].toUpperCase() : '');
    const orderNumber = rawNum && /^VDH-\d{4}-\d{4,}$/i.test(rawNum) ? rawNum.toUpperCase() : (rawNum || null);
    const orderStatus = (typeof payload.status === 'string' && payload.status.trim())
      ? payload.status.trim().toLowerCase()
      : (ord && ord.status ? String(ord.status).toLowerCase() : null);
    const paymentStatus = (typeof payload.payment_status === 'string' && payload.payment_status.trim())
      ? payload.payment_status.trim().toLowerCase()
      : (ord && ord.payment_status ? String(ord.payment_status).toLowerCase() : null);

    const enrichedPayload = { ...payload };
    if (oid && !enrichedPayload.order_id) enrichedPayload.order_id = oid;
    if (orderNumber && !enrichedPayload.order_number) enrichedPayload.order_number = orderNumber;
    if (orderStatus && !enrichedPayload.status) enrichedPayload.status = orderStatus;
    if (paymentStatus && !enrichedPayload.payment_status) enrichedPayload.payment_status = paymentStatus;

    return {
      ...n,
      order_id: oid,
      order_number: orderNumber,
      order_status: orderStatus,
      payment_status: paymentStatus,
      payload: enrichedPayload
    };
  });
}
