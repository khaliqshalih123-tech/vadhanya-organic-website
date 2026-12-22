/* POST /api/orders/payment-reference — Customer submits Manual UPI UTR / Reference
   SECURITY:
   - Never marks payment as verified; sets payment_status='submitted' awaiting admin review.
   - Same-origin validation + strict order number, phone, and UTR format checks.
   - Rate limiting NOTE: Cloudflare Pages wrangler.toml currently has NO shared rate-limiting,
     KV, Durable Object, or Turnstile binding configured. Do NOT add an in-memory Map here.
     Configure Cloudflare WAF Rate Limiting rules on POST /api/orders/payment-reference
     before production launch to mitigate brute-force and notification-spam abuse. */
import {
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  json,
  readJsonResult,
  callRpc,
  cleanText,
  normalizeIndianPhone,
  sanitizeRpcError
} from '../../_lib/supabase.js';
import { supabaseService } from '../../_lib/supabase.js';
import { dispatchPaymentPush } from '../../_lib/webpush.js';

const ORDER_NUMBER_RE = /^VDH-\d{4}-\d{4,}$/;
const UPI_REF_RE = /^[A-Za-z0-9\-_/\s]{6,64}$/;
const SAFE_REF_ERRS = [
  'valid UPI transaction',
  'Order not found',
  'Payment reference submission',
  'already finalized',
  'Payment record not found'
];

export async function onRequestPost({ request, env, waitUntil }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 4096);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = parsed.data;

  const orderNumber = typeof body.order_number === 'string' ? cleanText(body.order_number, 40).toUpperCase() : '';
  const phone = normalizeIndianPhone(body.phone);
  const ref = typeof body.payment_reference === 'string' ? cleanText(body.payment_reference, 64) : '';
  const note = typeof body.customer_note === 'string' ? cleanText(body.customer_note, 400) : '';

  if (!ORDER_NUMBER_RE.test(orderNumber)) {
    return json({ error: 'Valid order number is required (e.g. VDH-2026-1001).' }, 400);
  }
  if (!phone) {
    return json({ error: 'Matching 10-digit mobile number is required.' }, 400);
  }
  if (ref.replace(/\s+/g, '').length < 6 || !UPI_REF_RE.test(ref)) {
    return json({ error: 'Enter a valid UPI transaction / UTR reference (6–64 characters).' }, 400);
  }

  let rpcRes;
  try {
    rpcRes = await callRpc(env, 'submit_payment_reference_atomic', {
      p_order_number: orderNumber,
      p_phone: phone,
      p_payment_reference: ref,
      p_customer_note: note
    });
  } catch (_) {
    return json({ error: 'Payment service is unreachable right now. Please try again.' }, 502);
  }

  if (!rpcRes.ok) {
    return json({ error: sanitizeRpcError(rpcRes.data?.message, 'Unable to submit payment reference.', SAFE_REF_ERRS) }, 400);
  }

  const pushWork = (async () => {
    try {
      const ordRes = await supabaseService(
        env,
        `/rest/v1/orders?order_number=eq.${encodeURIComponent(orderNumber)}&select=id,order_number,total_inr,customers(auth_user_id),payments(verified_at)&limit=1`
      );
      const ord = ordRes.ok && Array.isArray(ordRes.data) ? ordRes.data[0] : null;
      if (ord && ord.id) {
        const payRow = Array.isArray(ord.payments) ? ord.payments[0] : ord.payments;
        const cycle = (payRow && payRow.verified_at) ? String(payRow.verified_at).replace(/[^0-9]/g, '') : 'init';
        const refTag = ref.replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase() || 'REF';
        await dispatchPaymentPush(env, {
          orderId: ord.id,
          orderNumber: ord.order_number || orderNumber,
          paymentStatus: 'submitted',
          eventKey: `payment_submitted_push:${ord.id}:${cycle}:${refTag}`,
          custAuthUid: ord.customers?.auth_user_id || null,
          totalInr: ord.total_inr,
          notifyAdmins: true
        });
      }
    } catch (_) {}
  })();
  if (typeof waitUntil === 'function') waitUntil(pushWork);

  return json({ ok: true, payment: rpcRes.data });
}
