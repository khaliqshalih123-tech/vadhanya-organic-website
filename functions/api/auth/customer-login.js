/* POST /api/auth/customer-login — Customer storefront login (never grants admin access) */
import {
  CUST_COOKIE,
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  json,
  readJsonResult,
  isValidPassword,
  supabaseAuth,
  supabaseService,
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
    return json({ error: 'Enter a valid email address and password (min 6 characters).' }, 400);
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

  const user = authRes.data.user;
  let custRes = null;
  try {
    custRes = await supabaseService(
      env,
      `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(user.id)}&select=full_name,email,phone&limit=1`
    );
  } catch (_) {
    custRes = null;
  }
  const name = (custRes && Array.isArray(custRes.data) && custRes.data[0]?.full_name) || user.user_metadata?.full_name || email.split('@')[0];

  const ttl = Math.min(86400, Math.max(300, Number(authRes.data.expires_in) || 3600));
  return json(
    { ok: true, customer: { user_id: user.id, email: user.email, name } },
    200,
    { 'Set-Cookie': buildCookie(CUST_COOKIE, authRes.data.access_token, request, ttl) }
  );
}
