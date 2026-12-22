/* POST /api/auth/customer-signup — Public CUSTOMER-ONLY registration (never creates admins!) */
import {
  CUST_COOKIE,
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  json,
  readJsonResult,
  isValidPassword,
  supabaseAuth,
  ensureCustomerProfile,
  buildCookie,
  cleanText,
  normalizeIndianPhone
} from '../../_lib/supabase.js';
import { emitAdminAlert } from '../../_lib/webpush.js';

export async function onRequestPost({ request, env, waitUntil }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 8192);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = parsed.data;
  // Explicitly reject any attempt to request an admin role via public signup
  if (body.role || body.is_admin) {
    return json({ error: 'Public admin registration is disabled.' }, 403);
  }

  const name = typeof body.name === 'string' ? cleanText(body.name, 120) : '';
  const email = typeof body.email === 'string' ? cleanText(body.email, 180).toLowerCase() : '';
  const phone = normalizeIndianPhone(body.phone);
  const password = body.password;

  if (name.length < 2) return json({ error: 'Please enter your full name.' }, 400);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: 'Please enter a valid email address.' }, 400);
  if (!phone) return json({ error: 'Please enter a valid 10-digit mobile number.' }, 400);
  if (!isValidPassword(password, 8, 256)) return json({ error: 'Password must be 8–256 characters.' }, 400);

  let authRes;
  try {
    authRes = await supabaseAuth(env, '/signup', {
      method: 'POST',
      body: { email, password, data: { full_name: name, phone } }
    });
  } catch (_) {
    return json({ error: 'Authentication service is unreachable right now. Please try again.' }, 502);
  }

  if (authRes.status >= 500 || authRes.status === 429) {
    return json({ error: 'Authentication service is temporarily unavailable. Please try again.' }, 502);
  }
  if (!authRes.ok || !authRes.data?.user?.id) {
    return json({ error: authRes.data?.msg || authRes.data?.error_description || 'Could not create account.' }, 400);
  }

  const user = authRes.data.user;
  // When email confirmation is enabled and the email already exists, Supabase GoTrue
  // returns an obfuscated 200 user with identities: [] and no session. Skip profile
  // insertion so we never trigger FK/conflict errors or leak account existence.
  const isObfuscatedDuplicate = Array.isArray(user.identities) && user.identities.length === 0;
  if (!isObfuscatedDuplicate) {
    const profileUser = {
      ...user,
      email,
      user_metadata: {
        ...(user.user_metadata || {}),
        full_name: name,
        phone
      }
    };
    const prof = await ensureCustomerProfile(env, profileUser);
    if (!prof.ok) {
      return json({ error: 'Account created, but profile initialization failed. Please contact support before ordering.' }, 502);
    }
    if (prof.created) {
      const regWork = emitAdminAlert(env, {
        roles: ['owner', 'support'],
        category: 'system',
        severity: 'info',
        eventType: 'customer_registered',
        eventKey: `customer_registered:${user.id}`,
        title: 'New Customer Registered',
        body: 'A new customer account was created on Vadhanya storefront.',
        linkRoute: 'customers',
        payload: { customer_id: prof.customer?.id || null, channel: 'email' },
        pushTitle: 'New Customer Registered',
        pushBody: 'A new customer joined Vadhanya Organic Farm.',
        pushUrl: '/admin/customers/'
      });
      if (typeof waitUntil === 'function') waitUntil(regWork);
    }
  }

  const token = authRes.data.access_token || authRes.data.session?.access_token;
  const ttl = Math.min(86400, Math.max(300, Number(authRes.data.expires_in || authRes.data.session?.expires_in) || 3600));
  const headers = token ? { 'Set-Cookie': buildCookie(CUST_COOKIE, token, request, ttl) } : {};

  return json(
    {
      ok: true,
      needs_verification: !token,
      customer: { name, email }
    },
    201,
    headers
  );
}
