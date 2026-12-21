/* GET /api/store/payment-config — Public checkout config (COD + Admin-configured Manual UPI & QR) */
import { isConfigured, json, supabaseService } from '../../_lib/supabase.js';

export async function onRequestGet({ env }) {
  if (!isConfigured(env)) {
    return json({
      configured: false,
      cod_enabled: true,
      upi_enabled: false,
      upi_id: '',
      payee_name: 'Vadhanya Organic Farm',
      upi_instructions: 'Online checkout backend is not configured yet.',
      qr_url: '',
      free_shipping_threshold_inr: 599,
      flat_shipping_inr: 49
    });
  }

  const r = await supabaseService(
    env,
    `/rest/v1/store_settings?key=in.(payment_config,shipping_rules)&is_public=eq.true&select=key,value`
  );
  if (!r.ok || !Array.isArray(r.data)) {
    return json({ error: 'Unable to load payment configuration.' }, 502);
  }
  const map = {};
  r.data.forEach(row => { map[row.key] = row.value || {}; });
  const pay = map.payment_config || {};
  const ship = map.shipping_rules || {};

  return json({
    configured: true,
    cod_enabled: Boolean(pay.cod_enabled ?? true),
    upi_enabled: Boolean(pay.upi_enabled && pay.upi_id),
    upi_id: String(pay.upi_id || ''),
    payee_name: String(pay.payee_name || 'Vadhanya Organic Farm'),
    upi_instructions: String(pay.upi_instructions || ''),
    qr_url: String(pay.qr_url || ''),
    free_shipping_threshold_inr: Number(ship.free_shipping_threshold_inr ?? 599),
    flat_shipping_inr: Number(ship.flat_shipping_inr ?? 49)
  });
}
