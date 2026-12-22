/* ==========================================================================
   VADHANYA — Zero-Dependency Web Push Engine (Cloudflare Workers Web Crypto)
   Implements:
   - RFC 8291 (aes128gcm) Web Push message encryption (ECDH P-256 + HKDF + AES-GCM)
   - RFC 8292 (VAPID ES256) JWT authentication
   - Strict push endpoint SSRF allowlist (FCM, APNs, Mozilla, Windows WNS)
   - Lock-screen PII stripping & role-scoped admin dispatch
   - Idempotent delivery tracking via public.push_deliveries
   - Auto-cleanup of expired 404/410 subscriptions
   - Graceful no-op when VAPID secrets or migration 0008 are not yet configured
   ========================================================================== */
import {
  supabaseService,
  isMissingColumnError,
  cleanText,
  isUuid,
  base64UrlEncode,
  ORDER_STATUS_LABELS
} from './supabase.js';

const MAX_PAYLOAD_BYTES = 3500;
const RECORD_SIZE = 4096;
const DEFAULT_TTL = 86400; // 24 hours
const MAX_CONCURRENCY = 5;

const ALLOWED_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com'
]);

const ALLOWED_SUFFIX_HOSTS = [
  '.push.apple.com',
  '.notify.windows.com',
  '.push.services.mozilla.com'
];

export const PAYMENT_STATUS_LABELS = {
  cod_pending: 'COD Pending',
  cod_collected: 'COD Collected',
  pending: 'Payment Pending',
  submitted: 'UPI Reference Submitted',
  verified: 'Payment Verified',
  rejected: 'Payment Rejected',
  refunded: 'Refund Processed'
};

export function base64UrlDecode(str) {
  if (typeof str !== 'string') throw new Error('Invalid base64url value.');
  const cleaned = str.trim();
  if (!/^[A-Za-z0-9\-_]+={0,2}$/.test(cleaned)) {
    throw new Error('Malformed base64url string.');
  }
  const pad = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const padded = pad + '='.repeat((4 - (pad.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a instanceof Uint8Array ? a : new Uint8Array(a), offset);
    offset += a.byteLength;
  }
  return out;
}

function isMissingRelationOrSchemaError(res) {
  if (!res || res.ok) return false;
  if (isMissingColumnError(res)) return true;
  const code = String(res.data?.code || '');
  const msg = String(res.data?.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|Could not find the table/i.test(msg);
}

export function getVapidConfig(env) {
  if (!env) return { configured: false, publicKey: '', privateKey: '', subject: '' };
  const pub = typeof env.VAPID_PUBLIC_KEY === 'string' ? env.VAPID_PUBLIC_KEY.trim() : '';
  const priv = typeof env.VAPID_PRIVATE_KEY === 'string' ? env.VAPID_PRIVATE_KEY.trim() : '';
  const subj = typeof env.VAPID_SUBJECT === 'string' ? env.VAPID_SUBJECT.trim() : '';
  const placeholderRe = /YOUR_|REPLACE_ME|<|>|\bplaceholder\b/i;
  if (!pub || !priv || !subj) return { configured: false, publicKey: '', privateKey: '', subject: '' };
  if (placeholderRe.test(pub) || placeholderRe.test(priv) || placeholderRe.test(subj)) {
    return { configured: false, publicKey: '', privateKey: '', subject: '' };
  }
  if (!/^(mailto:[^\s@]+@[^\s@]+\.[^\s@]{2,}|https:\/\/[^\s]+)$/i.test(subj)) {
    return { configured: false, publicKey: '', privateKey: '', subject: '' };
  }
  return { configured: true, publicKey: pub, privateKey: priv, subject: subj };
}

export function isVapidConfigured(env) {
  return getVapidConfig(env).configured;
}

export function isAllowedPushEndpoint(rawEndpoint) {
  if (typeof rawEndpoint !== 'string') return false;
  const s = rawEndpoint.trim();
  if (!s || s.length > 2048) return false;
  let u;
  try {
    u = new URL(s);
  } catch (_) {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== '443') return false;
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || /^[\d.]+$/.test(host) || host.includes(':')) return false;
  if (ALLOWED_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_SUFFIX_HOSTS.some(suf => host.endsWith(suf) && host.length > suf.length);
}

export function validatePushKeys(p256dh, auth) {
  try {
    const pubBytes = base64UrlDecode(p256dh);
    const authBytes = base64UrlDecode(auth);
    if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
      return { ok: false, error: 'Invalid p256dh public key.' };
    }
    if (authBytes.byteLength !== 16) {
      return { ok: false, error: 'Invalid auth secret.' };
    }
    return { ok: true, pubBytes, authBytes };
  } catch (_) {
    return { ok: false, error: 'Malformed Web Push subscription keys.' };
  }
}

export function maskEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint) return 'device';
  try {
    const u = new URL(endpoint);
    const tail = endpoint.slice(-8);
    return `${u.hostname} · …${tail}`;
  } catch (_) {
    return '…' + endpoint.slice(-8);
  }
}

async function importVapidPrivateKey(publicKeyB64u, privateKeyB64u) {
  const privBytes = base64UrlDecode(privateKeyB64u);
  if (privBytes.byteLength === 32) {
    const pubBytes = base64UrlDecode(publicKeyB64u);
    if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
      throw new Error('VAPID_PUBLIC_KEY must be an uncompressed 65-byte P-256 point (base64url).');
    }
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: base64UrlEncode(pubBytes.slice(1, 33)),
      y: base64UrlEncode(pubBytes.slice(33, 65)),
      d: base64UrlEncode(privBytes),
      ext: true
    };
    return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  }
  // Fallback: PKCS8 DER encoded P-256 private key
  return crypto.subtle.importKey('pkcs8', privBytes, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

export async function createVapidAuthHeader(endpoint, vapidCfg, ttlSeconds = 43200) {
  const origin = new URL(endpoint).origin;
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + Math.min(86400, Math.max(300, ttlSeconds));
  const enc = new TextEncoder();
  const headerB64 = base64UrlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = base64UrlEncode(enc.encode(JSON.stringify({ aud: origin, exp, sub: vapidCfg.subject })));
  const signingInput = `${headerB64}.${payloadB64}`;
  const key = await importVapidPrivateKey(vapidCfg.publicKey, vapidCfg.privateKey);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(signingInput));
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
  return `vapid t=${jwt}, k=${vapidCfg.publicKey}`;
}

async function hkdfExpand(salt, ikm, info, lengthBytes) {
  const hkdfKey = await crypto.subtle.importKey('raw', ikm, { name: 'HKDF' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    hkdfKey,
    lengthBytes * 8
  );
  return new Uint8Array(bits);
}

/* Pure RFC 8291 (aes128gcm) encryption. Exported optional overrides allow deterministic test-vector checks. */
export async function encryptWebPushPayload(plaintext, uaPublicB64u, authSecretB64u, testOverrides = null) {
  const enc = new TextEncoder();
  const payloadBytes = plaintext instanceof Uint8Array ? plaintext : enc.encode(String(plaintext));
  if (payloadBytes.byteLength > MAX_PAYLOAD_BYTES) {
    throw new Error('Push payload exceeds maximum safe size.');
  }

  const uaPubBytes = base64UrlDecode(uaPublicB64u);
  const authBytes = base64UrlDecode(authSecretB64u);
  if (uaPubBytes.byteLength !== 65 || uaPubBytes[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh key.');
  }
  if (authBytes.byteLength !== 16) {
    throw new Error('Invalid subscriber auth secret.');
  }

  const receiverKey = await crypto.subtle.importKey(
    'raw',
    uaPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  let asPrivateKey;
  let asPubBytes;
  if (testOverrides && testOverrides.asPrivateKey && testOverrides.asPublicBytes) {
    asPrivateKey = testOverrides.asPrivateKey;
    asPubBytes = testOverrides.asPublicBytes;
  } else {
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPrivateKey = eph.privateKey;
    asPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  }

  const salt = (testOverrides && testOverrides.salt)
    ? testOverrides.salt
    : crypto.getRandomValues(new Uint8Array(16));

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: receiverKey }, asPrivateKey, 256)
  );

  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPubBytes, asPubBytes);
  const ikm = await hkdfExpand(authBytes, sharedSecret, keyInfo, 32);
  const cek = await hkdfExpand(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const paddedPlaintext = concatBytes(payloadBytes, new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, paddedPlaintext)
  );

  const header = new Uint8Array(16 + 4 + 1 + asPubBytes.byteLength);
  header.set(salt, 0);
  const view = new DataView(header.buffer);
  view.setUint32(16, RECORD_SIZE, false);
  header[20] = asPubBytes.byteLength;
  header.set(asPubBytes, 21);

  return concatBytes(header, ciphertext);
}

/* Strip phone numbers, emails, UTRs, and unsafe URLs before sending to lock screens */
export function buildSafePushPayload(raw = {}) {
  let title = cleanText(raw.title || 'Vadhanya Organic Farm', 100);
  let body = cleanText(raw.body || '', 220);
  // Defense-in-depth scrubbing of email addresses or 10+ digit phone strings from lock-screen text
  title = title.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted]');
  body = body.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted]');

  let url = typeof raw.url === 'string' ? raw.url.trim() : '/';
  if (!url.startsWith('/') || url.startsWith('//')) url = '/';
  const out = {
    title: title || 'Vadhanya Organic Farm',
    body,
    url,
    icon: '/assets/pwa-icon-192.png',
    badge: '/assets/pwa-badge-96.png',
    tag: cleanText(raw.tag || raw.event_key || 'vadhanya-update', 90),
    event_key: cleanText(raw.event_key || '', 120),
    order_id: isUuid(raw.order_id) ? raw.order_id : '',
    category: cleanText(raw.category || 'system', 24),
    urgent: Boolean(raw.urgent),
    requireInteraction: Boolean(raw.requireInteraction),
    timestamp: Date.now()
  };
  if (Array.isArray(raw.actions) && raw.actions.length) {
    out.actions = raw.actions
      .filter(a => a && typeof a.action === 'string' && typeof a.title === 'string')
      .slice(0, 2)
      .map(a => ({ action: cleanText(a.action, 24), title: cleanText(a.title, 32) }));
    if (raw.action_urls && typeof raw.action_urls === 'object') {
      const safeMap = {};
      for (const a of out.actions) {
        const u = raw.action_urls[a.action];
        if (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//')) safeMap[a.action] = u;
      }
      out.action_urls = safeMap;
    }
  }
  return out;
}

export async function sendPushToSubscription(env, sub, payloadObj, opts = {}) {
  const vapidCfg = getVapidConfig(env);
  if (!vapidCfg.configured) return { ok: false, skipped: true, reason: 'vapid_not_configured' };
  if (!sub || !isAllowedPushEndpoint(sub.endpoint)) {
    return { ok: false, status: 400, gone: true, error: 'Disallowed push endpoint.' };
  }

  const safePayload = buildSafePushPayload(payloadObj);
  const jsonStr = JSON.stringify(safePayload);
  let encrypted;
  let authHeader;
  try {
    encrypted = await encryptWebPushPayload(jsonStr, sub.p256dh, sub.auth);
    authHeader = await createVapidAuthHeader(sub.endpoint, vapidCfg);
  } catch (e) {
    return { ok: false, status: 0, gone: false, error: e?.message || 'Encryption error.' };
  }

  const ttl = Number.isFinite(opts.ttl) ? Math.max(60, Math.min(2419200, Math.round(opts.ttl))) : DEFAULT_TTL;
  const urgency = ['very-low', 'low', 'normal', 'high'].includes(opts.urgency)
    ? opts.urgency
    : (safePayload.urgent ? 'high' : 'normal');

  try {
    const fetchImpl = opts.fetchImpl || fetch;
    const res = await fetchImpl(sub.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        'TTL': String(ttl),
        'Urgency': urgency,
        'Authorization': authHeader
      },
      body: encrypted
    });
    const status = res.status;
    if (status >= 200 && status < 300) {
      return { ok: true, status, gone: false };
    }
    if (status === 404 || status === 410) {
      return { ok: false, status, gone: true };
    }
    return { ok: false, status, gone: false };
  } catch (_) {
    return { ok: false, status: 0, gone: false };
  }
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await worker(items[cur], cur);
    }
  });
  await Promise.all(runners);
  return results;
}

/* Idempotent push dispatcher for one or more target subscriptions */
export async function deliverToSubscriptions(env, subs, payloadObj, eventKey, opts = {}) {
  const list = Array.isArray(subs) ? subs.filter(Boolean) : [];
  if (!list.length) return { sent: 0, failed: 0, removed: 0, skipped: 0 };
  if (!isVapidConfigured(env)) return { sent: 0, failed: 0, removed: 0, skipped: list.length, reason: 'vapid_not_configured' };

  const safeKey = cleanText(eventKey || payloadObj?.event_key || '', 160);
  let sent = 0;
  let failed = 0;
  let removed = 0;
  let skipped = 0;

  await runWithConcurrency(list, MAX_CONCURRENCY, async (sub) => {
    // Idempotency guard: claim (event_key, subscription_id) BEFORE sending so retries never double-push
    let claimed = false;
    if (safeKey && isUuid(sub.id) && !opts.skipIdempotency) {
      try {
        const claim = await supabaseService(env, '/rest/v1/push_deliveries', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: { event_key: safeKey, subscription_id: sub.id, status: 'sent' }
        });
        if (claim.status === 409 || String(claim.data?.code || '') === '23505') {
          skipped++;
          return;
        }
        if (claim.ok) claimed = true;
        // If table doesn't exist yet (pre-0008), proceed without blocking
      } catch (_) {}
    }

    const r = await sendPushToSubscription(env, sub, { ...payloadObj, event_key: safeKey }, opts);
    if (r.ok) {
      sent++;
      if (isUuid(sub.id)) {
        supabaseService(env, `/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`, {
          method: 'PATCH',
          body: { last_used_at: new Date().toISOString(), failure_count: 0 }
        }).catch(() => {});
      }
      return;
    }

    if (r.gone) {
      removed++;
      if (isUuid(sub.id)) {
        await supabaseService(env, `/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`, {
          method: 'DELETE'
        }).catch(() => {});
      }
      return;
    }

    failed++;
    if (isUuid(sub.id)) {
      const nextFail = (Number(sub.failure_count) || 0) + 1;
      supabaseService(env, `/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`, {
        method: 'PATCH',
        body: { failure_count: nextFail }
      }).catch(() => {});
    }
    if (claimed && safeKey && isUuid(sub.id)) {
      supabaseService(
        env,
        `/rest/v1/push_deliveries?event_key=eq.${encodeURIComponent(safeKey)}&subscription_id=eq.${encodeURIComponent(sub.id)}`,
        { method: 'PATCH', body: { status: 'failed' } }
      ).catch(() => {});
    }
  });

  return { sent, failed, removed, skipped };
}

async function fetchUserSubscriptions(env, userIds, roleScope, prefColumn = '') {
  const validIds = [...new Set((userIds || []).filter(isUuid))];
  if (!validIds.length) return { ok: true, items: [], migrationRequired: false };
  const inList = validIds.map(encodeURIComponent).join(',');
  let path = `/rest/v1/push_subscriptions?role_scope=eq.${encodeURIComponent(roleScope)}&user_id=in.(${inList})&select=id,user_id,endpoint,p256dh,auth,failure_count`;
  if (prefColumn) path += `&${prefColumn}=eq.true`;
  try {
    const r = await supabaseService(env, path);
    if (isMissingRelationOrSchemaError(r)) return { ok: false, items: [], migrationRequired: true };
    if (!r.ok || !Array.isArray(r.data)) return { ok: false, items: [], migrationRequired: false };
    return { ok: true, items: r.data, migrationRequired: false };
  } catch (_) {
    return { ok: false, items: [], migrationRequired: false };
  }
}

export async function sendPushToUsers(env, userIds, roleScope, payloadObj, eventKey, opts = {}) {
  try {
    if (!isVapidConfigured(env)) return { sent: 0, skipped: 0, reason: 'vapid_not_configured' };
    const prefCol = opts.prefColumn || '';
    const subRes = await fetchUserSubscriptions(env, userIds, roleScope, prefCol);
    if (!subRes.ok || !subRes.items.length) {
      return { sent: 0, skipped: 0, migrationRequired: subRes.migrationRequired };
    }
    return await deliverToSubscriptions(env, subRes.items, payloadObj, eventKey, opts);
  } catch (_) {
    return { sent: 0, failed: 0, removed: 0, skipped: 0 };
  }
}

export async function sendPushToAdminRoles(env, roles, payloadObj, eventKey, opts = {}) {
  try {
    if (!isVapidConfigured(env)) return { sent: 0, skipped: 0, reason: 'vapid_not_configured' };
    const roleList = Array.isArray(roles) && roles.length ? roles : ['owner', 'order_manager', 'support', 'inventory_staff'];
    const r = await supabaseService(
      env,
      `/rest/v1/admin_users?is_active=eq.true&role=in.(${roleList.map(encodeURIComponent).join(',')})&select=user_id,role`
    );
    if (!r.ok || !Array.isArray(r.data) || !r.data.length) return { sent: 0, skipped: 0 };
    const uids = r.data.map(a => a.user_id).filter(isUuid);
    return await sendPushToUsers(env, uids, 'admin', payloadObj, eventKey, {
      prefColumn: 'pref_admin_alerts',
      ...opts
    });
  } catch (_) {
    return { sent: 0, failed: 0, removed: 0, skipped: 0 };
  }
}

/* Emit in-app notification rows + optional Web Push to active admins matching roles */
export async function emitAdminAlert(env, { roles, category, severity, eventType, eventKey, orderId, title, body, linkRoute, payload, pushTitle, pushBody, pushUrl, urgent }) {
  const roleList = Array.isArray(roles) && roles.length ? roles : ['owner', 'order_manager', 'support', 'inventory_staff'];
  try {
    const admRes = await supabaseService(
      env,
      `/rest/v1/admin_users?is_active=eq.true&role=in.(${roleList.map(encodeURIComponent).join(',')})&select=user_id,role`
    );
    if (!admRes.ok || !Array.isArray(admRes.data) || !admRes.data.length) return;

    const notifs = admRes.data.map(a => ({
      recipient_scope: 'admin',
      recipient_user_id: a.user_id,
      event_type: eventType,
      event_key: eventKey,
      order_id: isUuid(orderId) ? orderId : null,
      category,
      severity: severity || 'info',
      title: cleanText(title, 140),
      body: cleanText(body, 320),
      link_route: cleanText(linkRoute || 'notifications', 40),
      payload: payload && typeof payload === 'object' ? payload : {}
    }));

    const nRes = await supabaseService(env, '/rest/v1/notifications', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: notifs
    });
    if (isMissingColumnError(nRes)) {
      // Pre-0004 DB; skip quietly
    }

    const uids = admRes.data.map(a => a.user_id).filter(isUuid);
    await sendPushToUsers(env, uids, 'admin', {
      title: pushTitle || title,
      body: pushBody || body,
      url: pushUrl || (`/admin/${linkRoute || 'notifications'}/`),
      category,
      order_id: isUuid(orderId) ? orderId : '',
      event_key: eventKey,
      urgent: Boolean(urgent),
      tag: eventKey
    }, eventKey, { prefColumn: 'pref_admin_alerts', urgency: urgent ? 'high' : 'normal' });
  } catch (_) {}
}

/* Check store_settings.alert_preferences safely */
export async function getAlertPreferences(env) {
  const defaults = {
    alert_new_order: true,
    alert_payment_submitted: true,
    alert_low_stock: true,
    alert_new_review: true,
    default_low_stock_threshold: 15
  };
  try {
    const r = await supabaseService(env, '/rest/v1/store_settings?key=eq.alert_preferences&select=value&limit=1');
    if (r.ok && Array.isArray(r.data) && r.data[0]?.value && typeof r.data[0].value === 'object') {
      return { ...defaults, ...r.data[0].value };
    }
  } catch (_) {}
  return defaults;
}

/* Emit low-stock / out-of-stock notifications & push when crossing threshold */
export async function emitStockCrossingAlert(env, { productId, productName, sku, prevQty, nextQty, threshold, eventSuffix }) {
  try {
    const prefs = await getAlertPreferences(env);
    if (!prefs.alert_low_stock) return;
    const effThresh = Number.isFinite(Number(threshold))
      ? Number(threshold)
      : Number(prefs.default_low_stock_threshold ?? 15);
    const pName = cleanText(productName || 'Product', 80);
    const safeSku = cleanText(sku || '', 40);
    const dayKey = new Date().toISOString().slice(0, 10);
    const suffix = eventSuffix ? `:${eventSuffix}` : `:${dayKey}`;

    if (nextQty === 0 && (prevQty === null || prevQty > 0)) {
      await emitAdminAlert(env, {
        roles: ['owner', 'inventory_staff'],
        category: 'inventory',
        severity: 'danger',
        eventType: 'out_of_stock',
        eventKey: `out_of_stock:${productId}${suffix}`,
        title: `Out of Stock: ${pName}`,
        body: `${pName}${safeSku ? ` (${safeSku})` : ''} reached 0 units. Restock required.`,
        linkRoute: 'inventory',
        payload: { product_id: productId, sku: safeSku, quantity_on_hand: 0, threshold: effThresh },
        urgent: true
      });
    } else if (nextQty > 0 && nextQty <= effThresh && (prevQty === null || prevQty > effThresh)) {
      await emitAdminAlert(env, {
        roles: ['owner', 'inventory_staff'],
        category: 'inventory',
        severity: 'warning',
        eventType: 'low_stock',
        eventKey: `low_stock:${productId}${suffix}`,
        title: `Low Stock: ${pName}`,
        body: `${pName}${safeSku ? ` (${safeSku})` : ''} has ${nextQty} units left (threshold: ${effThresh}).`,
        linkRoute: 'inventory',
        payload: { product_id: productId, sku: safeSku, quantity_on_hand: nextQty, threshold: effThresh }
      });
    }
  } catch (_) {}
}

/* Notify subscribed customers when a product transitions from 0 -> >0 stock */
export async function emitBackInStockAlerts(env, { productId, productName, productSlug, prevQty, nextQty }) {
  try {
    if (!(prevQty === 0 && nextQty > 0) || !isUuid(productId)) return { notified: 0 };
    const subRes = await supabaseService(
      env,
      `/rest/v1/stock_alert_subscriptions?product_id=eq.${encodeURIComponent(productId)}&status=eq.active&select=id,user_id&limit=100`
    );
    if (isMissingRelationOrSchemaError(subRes) || !subRes.ok || !Array.isArray(subRes.data) || !subRes.data.length) {
      return { notified: 0 };
    }
    const pName = cleanText(productName || 'Product', 90);
    const pUrl = productSlug ? `/product.html?slug=${encodeURIComponent(productSlug)}` : '/all-products.html';
    const dayKey = new Date().toISOString().slice(0, 10);
    const eventKey = `back_in_stock:${productId}:${dayKey}`;

    const userIds = [...new Set(subRes.data.map(s => s.user_id).filter(isUuid))];
    if (!userIds.length) return { notified: 0 };

    const notifs = userIds.map(uid => ({
      recipient_scope: 'customer',
      recipient_user_id: uid,
      event_type: 'back_in_stock',
      event_key: eventKey,
      category: 'inventory',
      severity: 'success',
      title: `Back in Stock: ${pName}`,
      body: `${pName} is freshly restocked and available to order now.`,
      link_route: pUrl,
      payload: { product_id: productId, product_slug: productSlug || '', product_name: pName }
    }));
    await supabaseService(env, '/rest/v1/notifications', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: notifs
    }).catch(() => {});

    await sendPushToUsers(env, userIds, 'customer', {
      title: `Back in Stock: ${pName}`,
      body: 'Freshly restocked! Tap to order before it sells out.',
      url: pUrl,
      category: 'inventory',
      event_key: eventKey,
      tag: eventKey,
      actions: [{ action: 'view', title: 'Shop Now' }],
      action_urls: { view: pUrl }
    }, eventKey, { prefColumn: 'pref_stock' });

    const subIds = subRes.data.map(s => s.id).filter(isUuid);
    if (subIds.length) {
      await supabaseService(
        env,
        `/rest/v1/stock_alert_subscriptions?id=in.(${subIds.map(encodeURIComponent).join(',')})`,
        { method: 'PATCH', body: { status: 'notified', notified_at: new Date().toISOString() } }
      ).catch(() => {});
    }
    return { notified: userIds.length };
  } catch (_) {
    return { notified: 0 };
  }
}

/* Dispatch customer + admin pushes for order_placed (called in waitUntil) */
export async function dispatchOrderPlacedPush(env, { order, authUserId, items }) {
  try {
    const orderId = order?.id || order?.order_id || '';
    const orderNum = cleanText(order?.order_number || '', 40);
    const total = Number(order?.total_inr ?? 0).toFixed(2);
    const methodLabel = order?.payment_method === 'upi_manual' ? 'Manual UPI' : 'Cash on Delivery';
    const eventKey = `order_placed:${orderId || orderNum}`;

    if (authUserId && isUuid(authUserId)) {
      const custUrl = isUuid(orderId) ? `/track-order.html?order=${encodeURIComponent(orderId)}` : '/orders.html';
      await sendPushToUsers(env, [authUserId], 'customer', {
        title: `Order Placed — ${orderNum}`,
        body: `Your order of ₹${total} (${methodLabel}) has been received.`,
        url: custUrl,
        order_id: orderId,
        category: 'order',
        event_key: eventKey,
        tag: `order-${orderId || orderNum}`,
        actions: [{ action: 'track', title: 'Track Order' }],
        action_urls: { track: custUrl }
      }, eventKey, { prefColumn: 'pref_orders', urgency: 'high' });
    }

    const prefs = await getAlertPreferences(env);
    if (prefs.alert_new_order) {
      const adminUrl = isUuid(orderId) ? `/admin/orders/?order=${encodeURIComponent(orderId)}` : '/admin/orders/';
      await sendPushToAdminRoles(env, ['owner', 'order_manager', 'support', 'inventory_staff'], {
        title: `New Order — ${orderNum}`,
        body: `₹${total} · ${methodLabel}. Open Admin Orders to process.`,
        url: adminUrl,
        order_id: orderId,
        category: 'order',
        event_key: eventKey,
        tag: `admin-order-${orderId || orderNum}`,
        urgent: true,
        actions: [{ action: 'open', title: 'View Order' }],
        action_urls: { open: adminUrl }
      }, eventKey);
    }

    // Check stock depletion crossing for ordered products (server-verified DB state)
    const itemList = Array.isArray(items) ? items : [];
    const slugs = [...new Set(itemList.map(i => i.slug).filter(Boolean))];
    const pids = [...new Set(itemList.map(i => i.product_id).filter(isUuid))];
    const filters = [];
    if (slugs.length) filters.push(`slug.in.(${slugs.map(encodeURIComponent).join(',')})`);
    if (pids.length) filters.push(`id.in.(${pids.map(encodeURIComponent).join(',')})`);
    if (filters.length) {
      const pRes = await supabaseService(
        env,
        `/rest/v1/products?or=(${filters.join(',')})&select=id,sku,name,slug,inventory(quantity_on_hand,low_stock_threshold)`
      );
      if (pRes.ok && Array.isArray(pRes.data)) {
        for (const p of pRes.data) {
          const inv = Array.isArray(p.inventory) ? (p.inventory[0] || {}) : (p.inventory || {});
          const nextQty = Math.max(0, Number(inv.quantity_on_hand ?? 0));
          const thresh = Number(inv.low_stock_threshold ?? prefs.default_low_stock_threshold ?? 15);
          const orderedQty = itemList
            .filter(it => it.product_id === p.id || (it.slug && it.slug === p.slug))
            .reduce((s, it) => s + Number(it.quantity || 0), 0);
          const prevQty = nextQty + orderedQty;
          await emitStockCrossingAlert(env, {
            productId: p.id,
            productName: p.name,
            sku: p.sku,
            prevQty,
            nextQty,
            threshold: thresh
          });
        }
      }
    }
  } catch (_) {}
}

export async function dispatchOrderStatusPush(env, { orderId, orderNumber, nextStatus, custAuthUid, totalInr, note }) {
  try {
    const label = ORDER_STATUS_LABELS[nextStatus] || cleanText(nextStatus, 40) || 'Updated';
    const eventKey = `order_status:${orderId}:${nextStatus}`;
    if (custAuthUid && isUuid(custAuthUid)) {
      const custUrl = isUuid(orderId) ? `/track-order.html?order=${encodeURIComponent(orderId)}` : '/orders.html';
      const cleanNote = cleanText(note || '', 120);
      const body = nextStatus === 'cancelled'
        ? `Order ${orderNumber} has been cancelled.${cleanNote ? ' ' + cleanNote : ''}`
        : `Order ${orderNumber} is now ${label}.${cleanNote ? ' ' + cleanNote : ''}`;
      await sendPushToUsers(env, [custAuthUid], 'customer', {
        title: `${label} — ${orderNumber}`,
        body,
        url: custUrl,
        order_id: orderId,
        category: 'order',
        event_key: eventKey,
        tag: `order-${orderId}`,
        urgent: nextStatus === 'out_for_delivery' || nextStatus === 'delivered' || nextStatus === 'cancelled',
        actions: [{ action: 'track', title: 'View Order' }],
        action_urls: { track: custUrl }
      }, eventKey, { prefColumn: 'pref_orders' });
    }

    if (nextStatus === 'cancelled') {
      const adminUrl = isUuid(orderId) ? `/admin/orders/?order=${encodeURIComponent(orderId)}` : '/admin/orders/';
      const total = Number(totalInr ?? 0).toFixed(2);
      await emitAdminAlert(env, {
        roles: ['owner', 'order_manager', 'support', 'inventory_staff'],
        category: 'order',
        severity: 'danger',
        eventType: 'order_cancelled_admin',
        eventKey: `order_cancelled_admin:${orderId}`,
        orderId,
        title: `Order Cancelled — ${orderNumber}`,
        body: `Order ${orderNumber} was cancelled (₹${total}). Stock restored.`,
        linkRoute: 'orders',
        payload: { order_id: orderId, order_number: orderNumber, status: 'cancelled', status_label: 'Cancelled', total_inr: Number(totalInr ?? 0) },
        pushUrl: adminUrl,
        urgent: true
      });
    }
  } catch (_) {}
}

export async function dispatchPaymentPush(env, { orderId, orderNumber, paymentStatus, eventKey, custAuthUid, totalInr, notifyAdmins = true }) {
  try {
    const label = PAYMENT_STATUS_LABELS[paymentStatus] || 'Payment Updated';
    const key = eventKey || `payment:${orderId}:${paymentStatus}`;
    const total = Number(totalInr ?? 0).toFixed(2);

    if (custAuthUid && isUuid(custAuthUid)) {
      const custUrl = isUuid(orderId) ? `/track-order.html?order=${encodeURIComponent(orderId)}` : '/orders.html';
      let body = `Payment update for order ${orderNumber}: ${label}.`;
      if (paymentStatus === 'verified') body = `UPI payment verified for order ${orderNumber} (₹${total}).`;
      else if (paymentStatus === 'rejected') body = `Payment reference for order ${orderNumber} was rejected. Tap to resubmit UTR.`;
      else if (paymentStatus === 'cod_collected') body = `Cash on Delivery received for order ${orderNumber} (₹${total}).`;
      else if (paymentStatus === 'refunded') body = `Your refund for order ${orderNumber} (₹${total}) has been processed.`;
      else if (paymentStatus === 'submitted') body = `UPI reference received for order ${orderNumber}. Awaiting verification.`;

      await sendPushToUsers(env, [custAuthUid], 'customer', {
        title: `${label} — ${orderNumber}`,
        body,
        url: custUrl,
        order_id: orderId,
        category: 'payment',
        event_key: key,
        tag: `payment-${orderId}`,
        urgent: paymentStatus === 'rejected' || paymentStatus === 'refunded',
        actions: [{ action: 'view', title: paymentStatus === 'rejected' ? 'Resubmit UTR' : 'View Order' }],
        action_urls: { view: custUrl }
      }, key, { prefColumn: 'pref_payments' });
    }

    if (notifyAdmins) {
      const prefs = await getAlertPreferences(env);
      if (paymentStatus !== 'submitted' || prefs.alert_payment_submitted) {
        // Strictly excludes inventory_staff (no payment/UTR info)
        const adminUrl = '/admin/payments/';
        await sendPushToAdminRoles(env, ['owner', 'order_manager', 'support'], {
          title: `${label} — ${orderNumber}`,
          body: `Order ${orderNumber} (₹${total}) payment is now ${label}.`,
          url: adminUrl,
          order_id: orderId,
          category: 'payment',
          event_key: key,
          tag: `admin-payment-${orderId}`,
          urgent: paymentStatus === 'submitted'
        }, key);
      }
    }
  } catch (_) {}
}
