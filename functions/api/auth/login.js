/* POST /api/auth/login — Admin-only authentication with server-side role verification */
import {
  ADMIN_COOKIE,
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  json,
  readJsonResult,
  isValidPassword,
  supabaseAuth,
  getAdminRecordResult,
  buildCookie,
  cleanText
} from '../../_lib/supabase.js';

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 8192);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = parsed.data;
  const email = typeof body.email === 'string' ? cleanText(body.email, 180).toLowerCase() : '';
  const password = body.password;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !isValidPassword(password, 6, 256)) {
    return json({ error: 'Please enter a valid admin email and password.' }, 400);
  }

  let authRes;
  try {
    authRes = await supabaseAuth(env, '/token?grant_type=password', {
      method: 'POST',
      body: { email, password }
    });
  } catch (_) {
    return json({ error: 'Authentication service is unreachable right now. Please try again.' }, 502);
  }

  if (authRes.status >= 500 || authRes.status === 429) {
    return json({ error: 'Authentication service is temporarily unavailable. Please try again.' }, 502);
  }
  if (!authRes.ok || !authRes.data?.access_token || !authRes.data?.user?.id) {
    return json({ error: 'Invalid email or password.' }, 401);
  }

  // Strictly verify active admin role in PostgreSQL BEFORE issuing session cookie
  const adminLookup = await getAdminRecordResult(env, authRes.data.user.id);
  if (!adminLookup.ok) {
    return json(
      { error: 'Unable to verify admin authorization right now (database permission or connectivity error).' },
      502
    );
  }
  const admin = adminLookup.admin;
  if (!admin) {
    // Revoke session token so non-admins cannot retain a stray token
    try { await supabaseAuth(env, '/logout', { method: 'POST', bearer: authRes.data.access_token }); } catch (_) {}
    return json({ error: 'This account is not authorized to access the Vadhanya Admin Panel.' }, 403);
  }

  const ttl = Math.min(86400, Math.max(300, Number(authRes.data.expires_in) || 3600));
  return json(
    {
      ok: true,
      admin: {
        email: admin.email,
        display_name: admin.display_name,
        role: admin.role
      }
    },
    200,
    {
      'Set-Cookie': buildCookie(ADMIN_COOKIE, authRes.data.access_token, request, ttl)
    }
  );
}
