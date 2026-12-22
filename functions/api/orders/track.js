/* POST /api/orders/track — Privacy-preserving guest order status lookup
   SECURITY:
   - Uses POST so order_number and phone are NEVER placed in query strings or server URL logs.
   - Requires exact order_number (VDH-YYYY-NNNN) + matching 10-digit mobile number.
   - Uniform 404 response on miss prevents order enumeration.
   - Returns ZERO customer PII (no name, phone, email, address, city, state, pincode, or internal notes).
   - Masks UPI UTR reference to last 4 characters only.
   - Rate limiting NOTE: Configure Cloudflare WAF Rate Limiting rules on POST /api/orders/track
     before heavy promotion (no KV/DO binding configured in wrangler.toml). */
import {
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  readJsonResult,
  supabaseService,
  cleanText,
  normalizeIndianPhone,
  json
} from '../../_lib/supabase.js';

const ORDER_NUMBER_RE = /^VDH-\d{4}-\d{4,}$/;

function maskRef(ref) {
  const s = String(ref || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return '••••' + s.slice(-4);
}

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 4096);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const orderNumber = typeof parsed.data.order_number === 'string'
    ? cleanText(parsed.data.order_number, 40).toUpperCase()
    : '';
  const phone = normalizeIndianPhone(parsed.data.phone);

  if (!ORDER_NUMBER_RE.test(orderNumber)) {
    return json({ error: 'Enter a valid order number (e.g. VDH-2026-1001).' }, 400);
  }
  if (!phone) {
    return json({ error: 'Enter the 10-digit mobile number used at checkout.' }, 400);
  }

  const select = 'order_number,status,payment_method,payment_status,subtotal_inr,discount_inr,shipping_inr,total_inr,created_at,updated_at,order_items(product_name_snapshot,unit_price_inr,quantity,line_total_inr),payments(method,status,payment_reference,submitted_at,verified_at),order_status_history(from_status,to_status,note,created_at)';
  let r;
  try {
    r = await supabaseService(
      env,
      `/rest/v1/orders?order_number=eq.${encodeURIComponent(orderNumber)}&shipping_phone=eq.${encodeURIComponent(phone)}&select=${select}&limit=1`
    );
  } catch (_) {
    return json({ error: 'Order tracking service is unreachable right now.' }, 502);
  }

  if (!r.ok || !Array.isArray(r.data)) {
    return json({ error: 'Unable to look up order right now.' }, 502);
  }
  if (!r.data.length) {
    return json({ error: 'Order not found for the provided order number and mobile number.' }, 404);
  }

  const o = r.data[0];
  const pay = Array.isArray(o.payments) ? o.payments[0] : o.payments;
  const history = Array.isArray(o.order_status_history)
    ? [...o.order_status_history].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    : [];

  return json({
    ok: true,
    guest_view: true,
    order: {
      order_number: o.order_number,
      status: o.status,
      payment_method: o.payment_method,
      payment_status: o.payment_status,
      subtotal_inr: Number(o.subtotal_inr || 0),
      discount_inr: Number(o.discount_inr || 0),
      shipping_inr: Number(o.shipping_inr || 0),
      total_inr: Number(o.total_inr || 0),
      created_at: o.created_at,
      updated_at: o.updated_at,
      can_submit_utr: o.payment_method === 'upi_manual' && ['pending', 'rejected'].includes(o.payment_status),
      payment: pay ? {
        method: pay.method,
        status: pay.status,
        has_reference: Boolean(pay.payment_reference),
        reference_masked: maskRef(pay.payment_reference),
        submitted_at: pay.submitted_at || null,
        verified_at: pay.verified_at || null
      } : null,
      order_items: (Array.isArray(o.order_items) ? o.order_items : []).map(it => ({
        product_name_snapshot: it.product_name_snapshot,
        unit_price_inr: Number(it.unit_price_inr || 0),
        quantity: Number(it.quantity || 0),
        line_total_inr: Number(it.line_total_inr || 0)
      })),
      order_status_history: history.map(h => ({
        from_status: h.from_status,
        to_status: h.to_status,
        note: h.note || '',
        created_at: h.created_at
      }))
    }
  });
}
