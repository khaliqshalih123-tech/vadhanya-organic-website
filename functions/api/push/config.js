/* GET /api/push/config — Public VAPID configuration (NEVER exposes private key!) */
import { json, isConfigured } from '../../_lib/supabase.js';
import { getVapidConfig } from '../../_lib/webpush.js';

export async function onRequestGet({ env }) {
  if (!isConfigured(env)) {
    return json({ configured: false, public_key: '', reason: 'backend_not_configured' });
  }
  const vapid = getVapidConfig(env);
  if (!vapid.configured) {
    return json({ configured: false, public_key: '', reason: 'vapid_not_configured' });
  }
  return json({
    configured: true,
    public_key: vapid.publicKey
  });
}
