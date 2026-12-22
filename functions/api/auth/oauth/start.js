/* GET /api/auth/oauth/start?flow=customer|admin — Server-side PKCE Google OAuth initiation */
import {
  OAUTH_COOKIE,
  isConfigured,
  getSupabaseUrl,
  supabaseAuth,
  parseOAuthProviders,
  randomBase64Url,
  sha256Base64Url,
  buildCookie
} from '../../../_lib/supabase.js';

function redirectWith(url, path, errorCode) {
  const dest = new URL(path, url.origin);
  dest.searchParams.set('oauth_error', errorCode);
  return new Response(null, {
    status: 302,
    headers: {
      Location: dest.toString(),
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequestGet({ request, env }) {
  const reqUrl = new URL(request.url);
  const flow = reqUrl.searchParams.get('flow') === 'admin' ? 'admin' : 'customer';
  const loginPath = flow === 'admin' ? '/admin/login/' : '/login.html';

  if (!isConfigured(env)) {
    return redirectWith(reqUrl, loginPath, 'setup');
  }

  // Verify Google provider is enabled in Supabase Auth before redirecting
  try {
    const settingsRes = await supabaseAuth(env, '/settings');
    if (settingsRes.status >= 500 || settingsRes.status === 429) {
      return redirectWith(reqUrl, loginPath, 'server_error');
    }
    if (settingsRes.ok && settingsRes.data) {
      const providers = parseOAuthProviders(settingsRes.data);
      if (!providers.google_enabled) {
        return redirectWith(reqUrl, loginPath, 'google_disabled');
      }
    }
  } catch (_) {
    return redirectWith(reqUrl, loginPath, 'server_error');
  }

  const codeVerifier = randomBase64Url(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const callbackUrl = `${reqUrl.origin}/api/auth/oauth/callback`;

  const ALLOWED_NEXT = new Set([
    'index.html',
    'all-products.html',
    'orders.html',
    'profile.html',
    'profile.html#settings'
  ]);
  const rawNext = (reqUrl.searchParams.get('next') || '').trim().replace(/^\/+/, '');
  const safeNext = flow === 'customer' && ALLOWED_NEXT.has(rawNext) ? rawNext : '';

  const cookiePayload = JSON.stringify({
    flow,
    cv: codeVerifier,
    orig: reqUrl.origin,
    at: Date.now(),
    ...(safeNext ? { next: safeNext } : {})
  });

  const authUrl = new URL(`${getSupabaseUrl(env)}/auth/v1/authorize`);
  authUrl.searchParams.set('provider', 'google');
  authUrl.searchParams.set('redirect_to', callbackUrl);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 's256');
  // Encourage account chooser so admins/customers don't accidentally reuse wrong Google account
  authUrl.searchParams.set('prompt', 'select_account');

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': buildCookie(OAUTH_COOKIE, cookiePayload, request, 600),
      'Cache-Control': 'no-store'
    }
  });
}
