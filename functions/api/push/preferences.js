/* PATCH /api/push/preferences — Update opt-in/opt-out push preferences for caller's device(s) */
import {
  requireCustomer,
  requireAdmin,
  supabaseService,
  readJsonResult,
  isUuid,
  isMissingColumnError,
  json
} from '../../_lib/supabase.js';

export async function onRequestPatch({ request, env }) {
  const parsed = await readJsonResult(request, 4096);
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

  const patch = {};
  if (body.pref_orders !== undefined) patch.pref_orders = Boolean(body.pref_orders);
  if (body.pref_payments !== undefined) patch.pref_payments = Boolean(body.pref_payments);
  if (body.pref_stock !== undefined) patch.pref_stock = Boolean(body.pref_stock);
  if (body.pref_offers !== undefined) patch.pref_offers = Boolean(body.pref_offers);
  if (scope === 'admin' && body.pref_admin_alerts !== undefined) {
    patch.pref_admin_alerts = Boolean(body.pref_admin_alerts);
  }
  if (!Object.keys(patch).length) {
    return json({ error: 'No valid preference fields provided.' }, 400);
  }

  let path = `/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&role_scope=eq.${scope}`;
  if (body.id !== undefined && body.id !== null && body.id !== '') {
    if (!isUuid(body.id)) return json({ error: 'Invalid subscription ID.' }, 400);
    path += `&id=eq.${encodeURIComponent(body.id)}`;
  }

  let r;
  try {
    r = await supabaseService(env, path, { method: 'PATCH', body: patch });
  } catch (_) {
    return json({ error: 'Unable to update push preferences right now.' }, 502);
  }
  const missingTable = isMissingColumnError(r) || String(r.data?.code || '') === '42P01' || String(r.data?.code || '') === 'PGRST205';
  if (missingTable) {
    return json({ error: 'Apply migration 0008_web_push_and_events.sql first.', migration_required: true }, 409);
  }
  if (!r.ok) return json({ error: 'Failed to update push preferences.' }, 502);
  return json({ ok: true, updated: patch });
}
