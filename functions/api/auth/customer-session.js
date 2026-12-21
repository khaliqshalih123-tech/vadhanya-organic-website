/* GET /api/auth/customer-session — Verifies authenticated customer HttpOnly session cookie */
import {
  isConfigured,
  requireCustomer,
  supabaseService,
  json
} from '../../_lib/supabase.js';

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) {
    return json({ configured: false, authenticated: false }, 200);
  }
  const check = await requireCustomer(request, env);
  if (!check.ok) {
    const status = check.response.status;
    const setCookie = check.response.headers.get('Set-Cookie');
    const extra = setCookie ? { 'Set-Cookie': setCookie } : {};
    return json({ configured: true, authenticated: false }, status, extra);
  }

  let custRes = null;
  try {
    custRes = await supabaseService(
      env,
      `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(check.user.id)}&select=id,full_name,email,phone&limit=1`
    );
  } catch (_) {
    custRes = null;
  }
  const cust = custRes && Array.isArray(custRes.data) && custRes.data[0] ? custRes.data[0] : null;
  const fallbackName = (check.user.email || 'Customer').split('@')[0];
  const name = (cust && cust.full_name) || check.user.user_metadata?.full_name || check.user.user_metadata?.name || fallbackName;

  return json({
    configured: true,
    authenticated: true,
    customer: {
      user_id: check.user.id,
      email: check.user.email,
      name,
      phone: (cust && cust.phone) || ''
    }
  });
}
