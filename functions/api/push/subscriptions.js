/* GET /api/push/subscriptions?scope=customer|admin — Caller's own subscribed devices (masked, zero keys) */
import {
  requireCustomer,
  requireAdmin,
  supabaseService,
  isMissingColumnError,
  json
} from '../../_lib/supabase.js';
import { isVapidConfigured, maskEndpoint } from '../../_lib/webpush.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const scope = url.searchParams.get('scope') === 'admin' ? 'admin' : 'customer';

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

  let r;
  try {
    r = await supabaseService(
      env,
      `/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&role_scope=eq.${scope}&select=id,endpoint,device_label,platform,pref_orders,pref_payments,pref_stock,pref_offers,pref_admin_alerts,failure_count,last_used_at,created_at&order=created_at.desc&limit=25`
    );
  } catch (_) {
    return json({ error: 'Unable to load push devices right now.' }, 502);
  }

  const missingTable = isMissingColumnError(r) || String(r.data?.code || '') === '42P01' || String(r.data?.code || '') === 'PGRST205';
  if (missingTable) {
    return json({
      configured: isVapidConfigured(env),
      migration_required: true,
      items: []
    });
  }
  if (!r.ok || !Array.isArray(r.data)) {
    return json({ error: 'Unable to load subscribed devices.' }, 502);
  }

  // NEVER return p256dh, auth, or full unmasked endpoint URL
  const items = r.data.map(row => ({
    id: row.id,
    endpoint_masked: maskEndpoint(row.endpoint),
    device_label: row.device_label || 'Browser',
    platform: row.platform || 'web',
    pref_orders: Boolean(row.pref_orders),
    pref_payments: Boolean(row.pref_payments),
    pref_stock: Boolean(row.pref_stock),
    pref_offers: Boolean(row.pref_offers),
    pref_admin_alerts: Boolean(row.pref_admin_alerts),
    failure_count: Number(row.failure_count || 0),
    last_used_at: row.last_used_at || null,
    created_at: row.created_at || null
  }));

  return json({
    configured: isVapidConfigured(env),
    migration_required: false,
    items
  });
}
