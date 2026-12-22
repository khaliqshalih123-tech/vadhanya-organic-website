/* POST /api/auth/logout — Revokes active Supabase session and clears HttpOnly cookies */
import {
  ADMIN_COOKIE,
  CUST_COOKIE,
  OAUTH_COOKIE,
  isConfigured,
  checkSameOrigin,
  json,
  parseCookies,
  clearCookie,
  supabaseAuth
} from '../../_lib/supabase.js';

export async function onRequestPost({ request, env }) {
  if (!checkSameOrigin(request, env)) {
    return json({ error: 'Cross-origin request blocked.' }, 403);
  }
  const cookies = parseCookies(request);
  if (isConfigured(env)) {
    const tokens = [cookies[ADMIN_COOKIE], cookies[CUST_COOKIE]].filter(Boolean);
    for (const t of tokens) {
      try { await supabaseAuth(env, '/logout', { method: 'POST', bearer: t }); } catch (_) {}
    }
  }
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow'
  });
  headers.append('Set-Cookie', clearCookie(ADMIN_COOKIE, request));
  headers.append('Set-Cookie', clearCookie(CUST_COOKIE, request));
  headers.append('Set-Cookie', clearCookie(OAUTH_COOKIE, request));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
