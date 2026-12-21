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
  readJson,
  callRpc,
  cleanText,
  cleanPhone,
  sanitizeRpcError
} from '../../_lib/supabase.js';

const ORDER_NUMBER_RE = /^VDH-\d{4}-\d{4,}$/;
const PHONE_RAW_RE = /^[+\d\s\-()]{10,18}$/;
const UPI_REF_RE = /^[A-Za-z0-9\-_/\s]{6,64}$/;
const SAFE_REF_ERRS = [
  'valid UPI transaction',
  'Order not found',
  'Payment reference submission',
  'already finalized',
  'Payment record not found'
];

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const body = await readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const orderNumber = typeof body.order_number === 'string' ? cleanText(body.order_number, 40).toUpperCase() : '';
  const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const phone = PHONE_RAW_RE.test(rawPhone) ? cleanPhone(rawPhone) : '';
  const ref = typeof body.payment_reference === 'string' ? cleanText(body.payment_reference, 64) : '';
  const note = typeof body.customer_note === 'string' ? cleanText(body.customer_note, 400) : '';

  if (!ORDER_NUMBER_RE.test(orderNumber)) {
    return json({ error: 'Valid order number is required (e.g. VDH-2026-1001).' }, 400);
  }
  if (!/^[6-9]\d{9}$/.test(phone)) {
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

  return json({ ok: true, payment: rpcRes.data });
}
