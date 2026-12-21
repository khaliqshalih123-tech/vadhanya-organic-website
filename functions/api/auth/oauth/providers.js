/* GET /api/auth/oauth/providers — Reports configured OAuth providers from Supabase Auth (no secrets) */
import {
  isConfigured,
  json,
  supabaseAuth,
  parseOAuthProviders
} from '../../../_lib/supabase.js';

export async function onRequestGet({ env }) {
  if (!isConfigured(env)) {
    return json({ configured: false, google_enabled: false, email_enabled: false });
  }
  try {
    const r = await supabaseAuth(env, '/settings');
    if (!r.ok || !r.data) {
      return json({ configured: true, google_enabled: false, email_enabled: true, error: 'Unable to query auth providers.' }, 502);
    }
    const providers = parseOAuthProviders(r.data);
    return json({ configured: true, ...providers });
  } catch (_) {
    return json({ configured: true, google_enabled: false, email_enabled: true, error: 'Auth service unreachable.' }, 502);
  }
}
