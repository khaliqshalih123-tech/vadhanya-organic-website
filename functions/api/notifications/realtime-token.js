/* GET /api/notifications/realtime-token?scope=customer|admin
   Issues the authenticated caller's OWN short-lived Supabase access token (in memory only)
   plus public Supabase URL & publishable key so Realtime WebSocket respects RLS
   while persistent sessions remain strictly inside HttpOnly cookies.
   NEVER returns SUPABASE_SECRET_KEY or refresh tokens. */
import {
  requireAdmin,
  requireCustomer,
  supabaseService,
  getSupabaseUrl,
  getSupabasePublishableKey,
  parseJwtExp,
  json
} from '../../_lib/supabase.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const scope = url.searchParams.get('scope') === 'admin' ? 'admin' : 'customer';

  if (scope === 'admin') {
    const auth = await requireAdmin(request, env);
    if (!auth.ok) return auth.response;
    return json({
      configured: true,
      scope: 'admin',
      supabase_url: getSupabaseUrl(env),
      publishable_key: getSupabasePublishableKey(env),
      access_token: auth.token,
      user_id: auth.admin.user_id,
      role: auth.admin.role,
      expires_at: parseJwtExp(auth.token)
    });
  }

  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;
  let custRes = null;
  try {
    custRes = await supabaseService(
      env,
      `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(auth.user.id)}&select=id&limit=1`
    );
  } catch (_) {
    custRes = null;
  }
  const customerId = custRes && custRes.ok && Array.isArray(custRes.data) && custRes.data[0]?.id ? custRes.data[0].id : null;
  return json({
    configured: true,
    scope: 'customer',
    supabase_url: getSupabaseUrl(env),
    publishable_key: getSupabasePublishableKey(env),
    access_token: auth.token,
    user_id: auth.user.id,
    customer_id: customerId,
    expires_at: parseJwtExp(auth.token)
  });
}
