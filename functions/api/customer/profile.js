/* GET & PATCH /api/customer/profile — Authenticated customer's own profile & delivery address
   SECURITY:
   - Strictly derives ownership from verified HttpOnly customer cookie -> auth.user.id.
   - GET returns only safe customer-editable fields (never notes, segment, tokens, or internal flags).
   - PATCH strictly allowlists (full_name, phone, default_address, city, state, pincode) and
     rejects protected account columns (id, auth_user_id, email, segment, notes, created_at, role). */
import {
  requireCustomer,
  supabaseService,
  ensureCustomerProfile,
  readJsonResult,
  cleanText,
  normalizeIndianPhone,
  json
} from '../../_lib/supabase.js';

const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache'
};

const EDITABLE_FIELDS = new Set(['full_name', 'phone', 'default_address', 'city', 'state', 'pincode']);
const PROTECTED_FIELDS = new Set(['id', 'auth_user_id', 'email', 'segment', 'notes', 'created_at', 'updated_at', 'role', 'is_active']);
const SELECT_COLS = 'id,full_name,email,phone,default_address,city,state,pincode,created_at,updated_at';
const PINCODE_RE = /^[1-9]\d{5}$/;

function formatProfileResponse(user, row) {
  const meta = user?.user_metadata || {};
  const fallbackName = cleanText((user?.email || 'Customer').split('@')[0], 120) || 'Customer';
  const authProvider = cleanText(user?.app_metadata?.provider || 'email', 32).toLowerCase() || 'email';
  return {
    user_id: user.id,
    email: user.email || (row && row.email) || '',
    full_name: (row && row.full_name) || cleanText(meta.full_name || meta.name || fallbackName, 120) || 'Customer',
    phone: (row && row.phone) || '',
    default_address: (row && row.default_address) || '',
    city: (row && row.city) || '',
    state: (row && row.state) || '',
    pincode: (row && row.pincode) || '',
    auth_provider: authProvider,
    member_since: (row && row.created_at) || user.created_at || null,
    updated_at: (row && row.updated_at) || null,
    has_record: Boolean(row && row.id)
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  let custRes;
  try {
    custRes = await supabaseService(
      env,
      `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(auth.user.id)}&select=${SELECT_COLS}&limit=1`
    );
  } catch (_) {
    return json({ error: 'Unable to load your profile right now.' }, 502, NO_CACHE);
  }
  if (!custRes.ok) {
    return json({ error: 'Unable to load your profile right now.' }, 502, NO_CACHE);
  }
  const row = Array.isArray(custRes.data) && custRes.data[0] ? custRes.data[0] : null;
  return json({ ok: true, profile: formatProfileResponse(auth.user, row) }, 200, NO_CACHE);
}

export async function onRequestPatch({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonResult(request, 8192);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413, NO_CACHE);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400, NO_CACHE);
  }
  const body = parsed.data;
  const keys = Object.keys(body);
  if (!keys.length) {
    return json({ error: 'No profile fields provided to update.' }, 400, NO_CACHE);
  }

  for (const k of keys) {
    if (PROTECTED_FIELDS.has(k)) {
      return json({ error: 'Protected account fields cannot be modified.' }, 403, NO_CACHE);
    }
    if (!EDITABLE_FIELDS.has(k)) {
      return json({ error: `Unsupported profile field: ${k}` }, 400, NO_CACHE);
    }
  }

  const patch = {};
  if ('full_name' in body) {
    if (typeof body.full_name !== 'string') {
      return json({ error: 'Full name must be text.' }, 400, NO_CACHE);
    }
    const name = cleanText(body.full_name, 120);
    if (name.length < 2) {
      return json({ error: 'Please enter your full name (at least 2 characters).' }, 400, NO_CACHE);
    }
    patch.full_name = name;
  }

  if ('phone' in body) {
    if (typeof body.phone !== 'string') {
      return json({ error: 'Phone number must be text.' }, 400, NO_CACHE);
    }
    const rawPhone = body.phone.trim();
    if (!rawPhone) {
      patch.phone = '';
    } else {
      const normalized = normalizeIndianPhone(rawPhone);
      if (!normalized) {
        return json({ error: 'Enter a valid 10-digit Indian mobile number.' }, 400, NO_CACHE);
      }
      patch.phone = normalized;
    }
  }

  if ('default_address' in body) {
    if (typeof body.default_address !== 'string') {
      return json({ error: 'Address must be text.' }, 400, NO_CACHE);
    }
    patch.default_address = cleanText(body.default_address, 400);
  }

  if ('city' in body) {
    if (typeof body.city !== 'string') {
      return json({ error: 'City must be text.' }, 400, NO_CACHE);
    }
    patch.city = cleanText(body.city, 80);
  }

  if ('state' in body) {
    if (typeof body.state !== 'string') {
      return json({ error: 'State must be text.' }, 400, NO_CACHE);
    }
    patch.state = cleanText(body.state, 80);
  }

  if ('pincode' in body) {
    if (typeof body.pincode !== 'string') {
      return json({ error: 'Pincode must be text.' }, 400, NO_CACHE);
    }
    const pin = body.pincode.trim();
    if (!pin) {
      patch.pincode = '';
    } else if (!PINCODE_RE.test(pin)) {
      return json({ error: 'Enter a valid 6-digit Indian pincode.' }, 400, NO_CACHE);
    } else {
      patch.pincode = pin;
    }
  }

  const ensured = await ensureCustomerProfile(env, auth.user);
  if (!ensured.ok) {
    return json({ error: 'Unable to update your profile right now.' }, 502, NO_CACHE);
  }

  let updRes;
  try {
    updRes = await supabaseService(
      env,
      `/rest/v1/customers?auth_user_id=eq.${encodeURIComponent(auth.user.id)}&select=${SELECT_COLS}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: patch
      }
    );
  } catch (_) {
    return json({ error: 'Unable to save your profile right now.' }, 502, NO_CACHE);
  }
  if (!updRes.ok || !Array.isArray(updRes.data) || !updRes.data[0]) {
    return json({ error: 'Unable to save your profile changes.' }, 502, NO_CACHE);
  }

  return json(
    { ok: true, profile: formatProfileResponse(auth.user, updRes.data[0]) },
    200,
    NO_CACHE
  );
}
