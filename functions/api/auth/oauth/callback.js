/* GET /api/auth/oauth/callback — Server-side PKCE exchange + strict HttpOnly cookie & RBAC enforcement */
import {
  ADMIN_COOKIE,
  CUST_COOKIE,
  OAUTH_COOKIE,
  isConfigured,
  parseCookies,
  clearCookie,
  buildCookie,
  supabaseAuth,
  getAdminRecordResult,
  ensureCustomerProfile
} from '../../../_lib/supabase.js';

function redirectClear(request, targetUrl, extraSetCookie = null) {
  const headers = new Headers({
    Location: targetUrl,
    'Cache-Control': 'no-store'
  });
  headers.append('Set-Cookie', clearCookie(OAUTH_COOKIE, request));
  if (extraSetCookie) headers.append('Set-Cookie', extraSetCookie);
  return new Response(null, { status: 302, headers });
}

export async function onRequestGet({ request, env }) {
  const reqUrl = new URL(request.url);
  const cookies = parseCookies(request);
  let pkce = null;
  try {
    pkce = cookies[OAUTH_COOKIE] ? JSON.parse(cookies[OAUTH_COOKIE]) : null;
  } catch (_) {
    pkce = null;
  }

  const flow = pkce && pkce.flow === 'admin' ? 'admin' : 'customer';
  const loginPath = flow === 'admin' ? '/admin/login/' : '/login.html';

  const makeLoginRedirect = (key, val) => {
    const dest = new URL(loginPath, reqUrl.origin);
    dest.searchParams.set(key, val);
    return dest.toString();
  };

  if (!isConfigured(env)) {
    return redirectClear(request, makeLoginRedirect('oauth_error', 'setup'));
  }

  const providerError = reqUrl.searchParams.get('error');
  if (providerError) {
    const code = providerError === 'access_denied' ? 'access_denied' : 'exchange_failed';
    return redirectClear(request, makeLoginRedirect('oauth_error', code));
  }

  const authCode = reqUrl.searchParams.get('code');
  if (!authCode || !pkce || typeof pkce.cv !== 'string' || pkce.cv.length < 20) {
    return redirectClear(request, makeLoginRedirect('oauth_error', 'exchange_failed'));
  }

  if (!pkce.orig || pkce.orig !== reqUrl.origin) {
    return redirectClear(request, makeLoginRedirect('oauth_error', 'exchange_failed'));
  }

  const now = Date.now();
  if (typeof pkce.at !== 'number' || now - pkce.at > 10 * 60 * 1000 || pkce.at - now > 60000) {
    return redirectClear(request, makeLoginRedirect('oauth_error', 'exchange_failed'));
  }

  // Exchange one-time PKCE authorization code server-side using publishable key ONLY via apikey header
  let tokenRes;
  try {
    tokenRes = await supabaseAuth(env, '/token?grant_type=pkce', {
      method: 'POST',
      body: {
        auth_code: authCode,
        code_verifier: pkce.cv
      }
    });
  } catch (_) {
    return redirectClear(request, makeLoginRedirect('oauth_error', 'server_error'));
  }

  if (!tokenRes.ok || !tokenRes.data?.access_token || !tokenRes.data?.user?.id) {
    return redirectClear(request, makeLoginRedirect('oauth_error', 'exchange_failed'));
  }

  const accessToken = tokenRes.data.access_token;
  const user = tokenRes.data.user;
  const ttl = Math.min(86400, Math.max(300, Number(tokenRes.data.expires_in) || 3600));

  if (flow === 'admin') {
    // STRICT SECURITY: Google login NEVER auto-creates or elevates an admin account!
    const adminLookup = await getAdminRecordResult(env, user.id);
    if (!adminLookup.ok) {
      return redirectClear(request, makeLoginRedirect('oauth_error', 'server_error'));
    }
    if (!adminLookup.admin) {
      // Revoke session immediately so non-admin Google accounts retain zero admin access
      try { await supabaseAuth(env, '/logout', { method: 'POST', bearer: accessToken }); } catch (_) {}
      return redirectClear(request, makeLoginRedirect('reason', 'forbidden'));
    }
    const dashUrl = new URL('/admin/dashboard/', reqUrl.origin);
    dashUrl.searchParams.set('welcome', '1');
    return redirectClear(
      request,
      dashUrl.toString(),
      buildCookie(ADMIN_COOKIE, accessToken, request, ttl)
    );
  }

  // Customer flow: ensure profile row in public.customers (NEVER touches public.admin_users)
  let prof;
  try {
    prof = await ensureCustomerProfile(env, user);
  } catch (_) {
    try { await supabaseAuth(env, '/logout', { method: 'POST', bearer: accessToken }); } catch (_) {}
    return redirectClear(request, makeLoginRedirect('oauth_error', 'server_error'));
  }
  if (!prof.ok) {
    try { await supabaseAuth(env, '/logout', { method: 'POST', bearer: accessToken }); } catch (_) {}
    return redirectClear(request, makeLoginRedirect('oauth_error', 'profile_failed'));
  }

  const homeUrl = new URL('/index.html', reqUrl.origin);
  homeUrl.searchParams.set('welcome', '1');
  homeUrl.searchParams.set('auth', 'google');
  return redirectClear(
    request,
    homeUrl.toString(),
    buildCookie(CUST_COOKIE, accessToken, request, ttl)
  );
}
