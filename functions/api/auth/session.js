/* GET /api/auth/session — Server-side admin session & role verification */
import { requireAdmin, isConfigured, json } from '../../_lib/supabase.js';

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) {
    return json({ configured: false, authenticated: false }, 200);
  }
  const check = await requireAdmin(request, env);
  if (!check.ok) {
    const status = check.response.status;
    const setCookie = check.response.headers.get('Set-Cookie');
    const extra = setCookie ? { 'Set-Cookie': setCookie } : {};
    return json({ configured: true, authenticated: false, forbidden: status === 403 }, status, extra);
  }
  return json({
    configured: true,
    authenticated: true,
    admin: {
      user_id: check.admin.user_id,
      email: check.admin.email,
      display_name: check.admin.display_name,
      role: check.admin.role
    }
  });
}
