/* POST /api/push/test — Send a harmless test notification strictly to caller's OWN device(s) */
import {
  requireCustomer,
  requireAdmin,
  readJsonResult,
  json
} from '../../_lib/supabase.js';
import { isVapidConfigured, sendPushToUsers } from '../../_lib/webpush.js';

export async function onRequestPost({ request, env }) {
  const parsed = await readJsonResult(request, 2048);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  const body = (parsed.ok && parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data))
    ? parsed.data
    : {};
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
    return json({ error: 'VAPID keys are not configured yet on Cloudflare Pages.', configured: false }, 503);
  }

  const eventKey = `test_push:${userId}:${Date.now()}`;
  const res = await sendPushToUsers(env, [userId], scope, {
    title: scope === 'admin' ? 'Vadhanya Admin Push Active' : 'Vadhanya Alerts Active',
    body: scope === 'admin'
      ? 'You will receive live order, payment, stock, and enquiry alerts on this device.'
      : 'You will receive live order tracking and payment updates on this device.',
    url: scope === 'admin' ? '/admin/notifications/' : '/orders.html',
    category: 'system',
    event_key: eventKey,
    tag: 'vadhanya-test-push'
  }, eventKey, { skipIdempotency: true });

  if (res.migrationRequired) {
    return json({ error: 'Apply migration 0008_web_push_and_events.sql first.', migration_required: true }, 409);
  }
  return json({ ok: res.sent > 0, ...res });
}
