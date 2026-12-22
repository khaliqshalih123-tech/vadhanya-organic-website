/* POST /api/push/unsubscribe — Delete caller's own push subscription(s) */
import {
  requireCustomer,
  requireAdmin,
  supabaseService,
  readJsonResult,
  isUuid,
  isMissingColumnError,
  json
} from '../../_lib/supabase.js';

export async function onRequestPost({ request, env }) {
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

  let path = `/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&role_scope=eq.${scope}`;
  if (body.id) {
    if (!isUuid(body.id)) return json({ error: 'Invalid subscription ID.' }, 400);
    path += `&id=eq.${encodeURIComponent(body.id)}`;
  } else if (typeof body.endpoint === 'string' && body.endpoint.trim()) {
    path += `&endpoint=eq.${encodeURIComponent(body.endpoint.trim())}`;
  } else if (!body.all) {
    return json({ error: 'Provide id, endpoint, or all: true.' }, 400);
  }

  let r;
  try {
    r = await supabaseService(env, path, { method: 'DELETE' });
  } catch (_) {
    return json({ error: 'Unable to remove device right now.' }, 502);
  }
  const missingTable = isMissingColumnError(r) || String(r.data?.code || '') === '42P01' || String(r.data?.code || '') === 'PGRST205';
  if (missingTable) return json({ ok: true, migration_required: true });
  if (!r.ok) return json({ error: 'Could not remove push subscription.' }, 502);
  return json({ ok: true });
}
