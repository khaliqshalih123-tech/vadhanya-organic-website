/* GET /api/notifications — Authenticated customer's own notifications ONLY */
import {
  requireCustomer,
  supabaseService,
  isMissingColumnError,
  enrichNotificationsWithOrders,
  json
} from '../../_lib/supabase.js';

const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache'
};

export async function onRequestGet({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const uid = encodeURIComponent(auth.user.id);
  let r, custRes;
  try {
    [r, custRes] = await Promise.all([
      supabaseService(
        env,
        `/rest/v1/notifications?recipient_scope=eq.customer&recipient_user_id=eq.${uid}&select=id,category,severity,event_type,title,body,link_route,order_id,payload,is_read,read_at,created_at&order=created_at.desc&limit=50`
      ),
      supabaseService(
        env,
        `/rest/v1/customers?auth_user_id=eq.${uid}&select=id&limit=1`
      ).catch(() => null)
    ]);
  } catch (_) {
    return json({ error: 'Unable to load notifications right now.' }, 502, NO_CACHE);
  }

  if (isMissingColumnError(r)) {
    return json({ items: [], unread_count: 0, migration_required: true }, 200, NO_CACHE);
  }
  if (!r.ok || !Array.isArray(r.data)) {
    return json({ error: 'Unable to load notifications.' }, 502, NO_CACHE);
  }

  const customerId = custRes && custRes.ok && Array.isArray(custRes.data) && custRes.data[0]?.id
    ? custRes.data[0].id
    : null;
  const items = await enrichNotificationsWithOrders(env, r.data, { customerId });
  const unreadCount = items.filter(n => !n.is_read).length;
  return json({
    items,
    unread_count: unreadCount
  }, 200, NO_CACHE);
}
