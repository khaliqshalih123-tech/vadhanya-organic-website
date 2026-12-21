/* GET /api/notifications — Authenticated customer's own notifications ONLY */
import {
  requireCustomer,
  supabaseService,
  isMissingColumnError,
  json
} from '../../_lib/supabase.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const uid = encodeURIComponent(auth.user.id);
  let r;
  try {
    r = await supabaseService(
      env,
      `/rest/v1/notifications?recipient_scope=eq.customer&recipient_user_id=eq.${uid}&select=id,category,severity,event_type,title,body,link_route,order_id,payload,is_read,read_at,created_at&order=created_at.desc&limit=50`
    );
  } catch (_) {
    return json({ error: 'Unable to load notifications right now.' }, 502);
  }

  if (isMissingColumnError(r)) {
    return json({ items: [], unread_count: 0, migration_required: true });
  }
  if (!r.ok || !Array.isArray(r.data)) {
    return json({ error: 'Unable to load notifications.' }, 502);
  }

  const unreadCount = r.data.filter(n => !n.is_read).length;
  return json({
    items: r.data,
    unread_count: unreadCount
  });
}
