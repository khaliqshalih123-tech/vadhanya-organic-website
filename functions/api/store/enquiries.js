/* POST /api/store/enquiries — Customer support enquiry submission (notifies owner & support admins)
   SECURITY:
   - Same-origin validation, strict field length & email/phone checks.
   - Zero PII exposed in lock-screen Web Push payload.
   - Configure Cloudflare WAF rate limiting on POST /api/store/enquiries before production launch. */
import {
  CUST_COOKIE,
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  readJsonResult,
  parseCookies,
  getVerifiedUserResult,
  supabaseService,
  cleanText,
  normalizeIndianPhone,
  isMissingColumnError,
  json
} from '../../_lib/supabase.js';
import { emitAdminAlert } from '../../_lib/webpush.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ORDER_NUM_RE = /^VDH-\d{4}-\d{4,}$/i;

export async function onRequestPost({ request, env, waitUntil }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 8192);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = parsed.data;

  // Silent honeypot check for basic bots
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return json({ ok: true, message: 'Thank you! Our team will respond shortly.' }, 201);
  }

  const name = typeof body.name === 'string' ? cleanText(body.name, 100) : '';
  const email = typeof body.email === 'string' ? cleanText(body.email, 180).toLowerCase() : '';
  const phone = body.phone ? normalizeIndianPhone(String(body.phone)) : '';
  const orderNumber = typeof body.order_number === 'string' ? cleanText(body.order_number, 40).toUpperCase() : '';
  const subject = typeof body.subject === 'string' ? cleanText(body.subject, 120) : '';
  const message = typeof body.message === 'string' ? cleanText(body.message, 1500) : '';

  if (name.length < 2) return json({ error: 'Please enter your name.' }, 400);
  if (!email || !EMAIL_RE.test(email)) return json({ error: 'Please enter a valid email address.' }, 400);
  if (body.phone && !phone) return json({ error: 'Please enter a valid 10-digit Indian mobile number.' }, 400);
  if (orderNumber && !ORDER_NUM_RE.test(orderNumber)) {
    return json({ error: 'Order ID format should look like VDH-2026-1001.' }, 400);
  }
  if (subject.length < 3) return json({ error: 'Please enter a short subject.' }, 400);
  if (message.length < 10) return json({ error: 'Please describe your enquiry (at least 10 characters).' }, 400);

  let userId = null;
  const cookies = parseCookies(request);
  if (cookies[CUST_COOKIE]) {
    const uRes = await getVerifiedUserResult(env, cookies[CUST_COOKIE]);
    if (uRes.ok && uRes.user?.id) userId = uRes.user.id;
  }

  let ins;
  try {
    ins = await supabaseService(env, '/rest/v1/customer_enquiries', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        user_id: userId,
        name,
        email,
        phone,
        order_number: orderNumber,
        subject,
        message,
        status: 'open'
      }
    });
  } catch (_) {
    return json({ error: 'Enquiry service is unreachable right now. Please try again.' }, 502);
  }

  const missingTable = isMissingColumnError(ins) || String(ins.data?.code || '') === '42P01' || String(ins.data?.code || '') === 'PGRST205';
  if (missingTable) {
    return json({ error: 'Enquiry inbox requires migration 0008_web_push_and_events.sql. Please email Info@vadhanya.com for now.', migration_required: true }, 409);
  }
  if (!ins.ok || !Array.isArray(ins.data) || !ins.data[0]) {
    return json({ error: 'Could not save your enquiry right now.' }, 502);
  }

  const saved = ins.data[0];
  const refNo = saved.enquiry_number || saved.id;
  const alertWork = emitAdminAlert(env, {
    roles: ['owner', 'support'],
    category: 'support',
    severity: 'info',
    eventType: 'customer_enquiry',
    eventKey: `customer_enquiry:${saved.id}`,
    title: `New Enquiry — ${refNo}`,
    body: `${subject}${orderNumber ? ` (Order ${orderNumber})` : ''}`,
    linkRoute: 'notifications',
    payload: { enquiry_id: saved.id, enquiry_number: refNo, order_number: orderNumber || null },
    pushTitle: `New Customer Enquiry — ${refNo}`,
    pushBody: `${orderNumber ? `Order ${orderNumber} · ` : ''}${cleanText(subject, 90)}. Open Admin to reply.`,
    pushUrl: '/admin/notifications/?tab=enquiries',
    urgent: true
  });

  if (typeof waitUntil === 'function') waitUntil(alertWork);
  else await alertWork;

  return json({
    ok: true,
    enquiry_number: refNo,
    message: `Thank you! Your enquiry (${refNo}) has been received. Our team will contact you soon.`
  }, 201);
}
