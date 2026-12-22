/* POST /api/newsletter — Real Supabase newsletter signup (public_newsletter table, server-only insert) */
import {
  isConfigured,
  notConfiguredResponse,
  checkSameOrigin,
  json,
  readJsonResult,
  supabaseService,
  cleanText
} from '../_lib/supabase.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return notConfiguredResponse();
  if (!checkSameOrigin(request, env)) return json({ error: 'Cross-origin request blocked.' }, 403);

  const parsed = await readJsonResult(request, 2048);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const email = typeof parsed.data.email === 'string' ? cleanText(parsed.data.email, 180).toLowerCase() : '';
  if (!email || !EMAIL_RE.test(email)) {
    return json({ error: 'Please enter a valid email address.' }, 400);
  }

  let r;
  try {
    r = await supabaseService(env, '/rest/v1/newsletter_subscribers?on_conflict=email', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: { email }
    });
  } catch (_) {
    return json({ error: 'Subscription service is unreachable right now. Please try again later.' }, 502);
  }

  if (!r.ok) {
    return json({ error: 'Could not save your subscription right now. Please try again later.' }, 502);
  }

  // Uniform response avoids leaking whether an email was already subscribed
  return json({ ok: true, message: 'Thank you for subscribing!' }, 200);
}
