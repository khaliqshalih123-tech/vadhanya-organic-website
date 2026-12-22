/* ==========================================================================
   VADHANYA — Edge Middleware for /admin/* Routes
   Enforces server-side authentication & admin role verification BEFORE
   serving any protected admin HTML document.
   - Public static assets (/admin/css/*, /admin/js/*) and /admin/login/ pass through.
   - Unauthorized or unauthenticated visitors receive HTTP 302 to /admin/login/.
   ========================================================================== */
import {
  ADMIN_COOKIE,
  isConfigured,
  parseCookies,
  getVerifiedUserResult,
  getAdminRecordResult,
  clearCookie
} from '../_lib/supabase.js';

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  // Always allow admin login page & static assets needed to render it
  if (
    path === '/admin/login' ||
    path.startsWith('/admin/login/') ||
    path.startsWith('/admin/css/') ||
    path.startsWith('/admin/js/')
  ) {
    const res = await next();
    const out = new Response(res.body, res);
    out.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return out;
  }

  // If Supabase backend isn't configured yet, fail closed to /admin/login/
  if (!isConfigured(env)) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL('/admin/login/?reason=setup', url).toString(),
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }

  const cookies = parseCookies(request);
  const token = cookies[ADMIN_COOKIE];
  if (!token) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL('/admin/login/', url).toString(),
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }

  const userLookup = await getVerifiedUserResult(env, token);
  if (!userLookup.ok) {
    if (userLookup.status === 502) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: new URL('/admin/login/?oauth_error=server_error', url).toString(),
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      });
    }
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL('/admin/login/?reason=expired', url).toString(),
        'Set-Cookie': clearCookie(ADMIN_COOKIE, request),
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }
  const user = userLookup.user;

  const adminLookup = await getAdminRecordResult(env, user.id);
  if (!adminLookup.ok) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL('/admin/login/?oauth_error=server_error', url).toString(),
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }
  if (!adminLookup.admin) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL('/admin/login/?reason=forbidden', url).toString(),
        'Set-Cookie': clearCookie(ADMIN_COOKIE, request),
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }

  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return out;
}
