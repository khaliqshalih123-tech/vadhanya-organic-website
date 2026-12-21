/* POST /api/notifications/mark-read — Marks ONLY the authenticated customer's own notifications read */
import {
  requireCustomer,
  supabaseService,
  isMissingColumnError,
  readJson,
  isUuid,
  json
} from '../../_lib/supabase.js';

export async function onRequestPost({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const body = await readJson(request);
  const uid = encodeURIComponent(auth.user.id);
  const markRead = body?.is_read !== false;
  const patch = {
    is_read: markRead,
    read_at: markRead ? new Date().toISOString() : null
  };

  let path = `/rest/v1/notifications?recipient_scope=eq.customer&recipient_user_id=eq.${uid}`;
  if (body?.id) {
    if (!isUuid(body.id)) return json({ error: 'Invalid notification id.' }, 400);
    path += `&id=eq.${encodeURIComponent(body.id)}`;
  } else {
    path += `&is_read=eq.false`;
  }

  let r;
  try {
    r = await supabaseService(env, path, { method: 'PATCH', body: patch });
  } catch (_) {
    return json({ error: 'Unable to update notification status right now.' }, 502);
  }
  if (isMissingColumnError(r)) {
    return json({ ok: true, migration_required: true });
  }
  if (!r.ok) {
    return json({ error: 'Unable to update notification status.' }, 502);
  }
  return json({ ok: true });
}
