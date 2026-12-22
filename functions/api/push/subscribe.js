/* POST /api/push/subscribe — Register or update caller's Web Push device subscription
   - Allows the same browser to hold BOTH a customer and an admin subscription safely
     via unique (endpoint, role_scope).
   - Transfers shared-device endpoint ownership to the newly authenticated caller within
     the same role_scope so prior account holders never receive new alerts.
   - Preserves role_scope & preferences on Service Worker auto_renew rotations.
   - Enforces a 10-device cap per (user_id, role_scope) to protect Supabase 500 MB free tier. */
import {
  requireCustomer,
  requireAdmin,
  supabaseService,
  readJsonResult,
  cleanText,
  isMissingColumnError,
  json
} from '../../_lib/supabase.js';
import {
  isVapidConfigured,
  isAllowedPushEndpoint,
  validatePushKeys,
  maskEndpoint
} from '../../_lib/webpush.js';

const VALID_PLATFORMS = new Set(['android', 'ios', 'desktop', 'web']);
const MAX_DEVICES_PER_USER_SCOPE = 10;

export async function onRequestPost({ request, env }) {
  const parsed = await readJsonResult(request, 8192);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = parsed.data;
  const scope = body.scope === 'admin' ? 'admin' : 'customer';

  let userId = null;
  if (scope === 'admin') {
    const auth = await requireAdmin(request, env);
    if (!auth.ok) return auth.response;
    userId = auth.admin.user_id;
  } else {
    const auth = await requireCustomer(request, env);
    if (!auth.ok) return auth.response;
    userId = auth.user.id;
  }

  if (!isVapidConfigured(env)) {
    return json({ error: 'Web Push keys are not configured on the server yet.', configured: false }, 503);
  }

  const sub = body.subscription;
  if (!sub || typeof sub !== 'object' || Array.isArray(sub)) {
    return json({ error: 'Push subscription object is required.' }, 400);
  }

  const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
  if (!isAllowedPushEndpoint(endpoint)) {
    return json({ error: 'Push subscription endpoint is not from an allowed browser push service.' }, 400);
  }

  const keys = sub.keys && typeof sub.keys === 'object' ? sub.keys : {};
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
  const authSecret = typeof keys.auth === 'string' ? keys.auth.trim() : '';
  const keyCheck = validatePushKeys(p256dh, authSecret);
  if (!keyCheck.ok) {
    return json({ error: keyCheck.error }, 400);
  }

  const oldEndpoint = (typeof body.old_endpoint === 'string' && isAllowedPushEndpoint(body.old_endpoint.trim()))
    ? body.old_endpoint.trim()
    : '';

  // Check existing devices for cap & preserve preferences on auto_renew / silent sync
  let existingRow = null;
  let existingCount = 0;
  try {
    const exRes = await supabaseService(
      env,
      `/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&role_scope=eq.${scope}&select=id,endpoint,device_label,platform,pref_orders,pref_payments,pref_stock,pref_offers,pref_admin_alerts`
    );
    const missingTable = isMissingColumnError(exRes) || String(exRes.data?.code || '') === '42P01' || String(exRes.data?.code || '') === 'PGRST205';
    if (missingTable) {
      return json({ error: 'Apply migration 0008_web_push_and_events.sql before enabling Web Push.', migration_required: true }, 409);
    }
    if (exRes.ok && Array.isArray(exRes.data)) {
      existingCount = exRes.data.length;
      existingRow = exRes.data.find(x => x.endpoint === endpoint)
        || (oldEndpoint ? exRes.data.find(x => x.endpoint === oldEndpoint) : null)
        || null;
    }
  } catch (_) {}

  if (!existingRow && existingCount >= MAX_DEVICES_PER_USER_SCOPE) {
    return json({ error: `Maximum of ${MAX_DEVICES_PER_USER_SCOPE} devices reached. Remove an old device first.` }, 429);
  }

  const preservePrefs = Boolean(body.preserve_prefs || body.auto_renew) && Boolean(existingRow);
  const deviceLabel = cleanText(body.device_label || existingRow?.device_label || 'Browser', 80) || 'Browser';
  const rawPlatform = typeof body.platform === 'string' ? body.platform.trim().toLowerCase() : (existingRow?.platform || 'web');
  const platform = VALID_PLATFORMS.has(rawPlatform) ? rawPlatform : 'web';
  const userAgent = cleanText(request.headers.get('User-Agent') || '', 240);
  const prefs = body.preferences && typeof body.preferences === 'object' ? body.preferences : {};

  const record = {
    user_id: userId,
    role_scope: scope,
    endpoint,
    p256dh,
    auth: authSecret,
    device_label: deviceLabel,
    platform,
    user_agent: userAgent,
    pref_orders: preservePrefs ? Boolean(existingRow.pref_orders) : (prefs.pref_orders === undefined ? true : Boolean(prefs.pref_orders)),
    pref_payments: preservePrefs ? Boolean(existingRow.pref_payments) : (prefs.pref_payments === undefined ? true : Boolean(prefs.pref_payments)),
    pref_stock: preservePrefs ? Boolean(existingRow.pref_stock) : (prefs.pref_stock === undefined ? true : Boolean(prefs.pref_stock)),
    // Explicit consent required for promotional offer pushes — default FALSE
    pref_offers: preservePrefs ? Boolean(existingRow.pref_offers) : Boolean(prefs.pref_offers),
    pref_admin_alerts: scope === 'admin'
      ? (preservePrefs ? Boolean(existingRow.pref_admin_alerts) : (prefs.pref_admin_alerts === undefined ? true : Boolean(prefs.pref_admin_alerts)))
      : false,
    failure_count: 0
  };

  // Remove old replaced endpoint owned by this caller within the same role_scope
  if (oldEndpoint && oldEndpoint !== endpoint) {
    await supabaseService(
      env,
      `/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&role_scope=eq.${scope}&endpoint=eq.${encodeURIComponent(oldEndpoint)}`,
      { method: 'DELETE' }
    ).catch(() => {});
  }

  let r;
  try {
    r = await supabaseService(env, '/rest/v1/push_subscriptions?on_conflict=endpoint,role_scope', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: record
    });
  } catch (_) {
    return json({ error: 'Unable to save push subscription right now.' }, 502);
  }

  const missingTable = isMissingColumnError(r) || String(r.data?.code || '') === '42P01' || String(r.data?.code || '') === 'PGRST205';
  if (missingTable) {
    return json({ error: 'Apply migration 0008_web_push_and_events.sql before enabling Web Push.', migration_required: true }, 409);
  }
  if (!r.ok || !Array.isArray(r.data) || !r.data[0]) {
    return json({ error: 'Could not save push subscription.' }, 502);
  }

  const saved = r.data[0];
  return json({
    ok: true,
    subscription: {
      id: saved.id,
      endpoint_masked: maskEndpoint(saved.endpoint),
      device_label: saved.device_label,
      platform: saved.platform,
      pref_orders: Boolean(saved.pref_orders),
      pref_payments: Boolean(saved.pref_payments),
      pref_stock: Boolean(saved.pref_stock),
      pref_offers: Boolean(saved.pref_offers),
      pref_admin_alerts: Boolean(saved.pref_admin_alerts)
    }
  }, 201);
}
