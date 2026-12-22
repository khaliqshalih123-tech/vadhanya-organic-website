/* GET/POST/DELETE /api/store/stock-alerts — Authenticated customer Back-in-Stock subscriptions */
import {
  requireCustomer,
  supabaseService,
  readJsonResult,
  isUuid,
  isMissingColumnError,
  cleanText,
  json
} from '../../_lib/supabase.js';

function isMissingTable(res) {
  if (!res || res.ok) return false;
  return isMissingColumnError(res) || String(res.data?.code || '') === '42P01' || String(res.data?.code || '') === 'PGRST205';
}

export async function onRequestGet({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const r = await supabaseService(
    env,
    `/rest/v1/stock_alert_subscriptions?user_id=eq.${encodeURIComponent(auth.user.id)}&status=eq.active&select=id,product_id,products(slug,name),created_at`
  );
  if (isMissingTable(r)) return json({ items: [], migration_required: true });
  if (!r.ok || !Array.isArray(r.data)) return json({ error: 'Unable to load stock alerts.' }, 502);
  return json({ items: r.data });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonResult(request, 2048);
  if (parsed.tooLarge) return json({ error: parsed.error }, 413);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const rawSlug = typeof parsed.data.slug === 'string' ? cleanText(parsed.data.slug, 120).toLowerCase() : '';
  const rawPid = typeof parsed.data.product_id === 'string' ? parsed.data.product_id.trim() : '';
  if (!rawPid && (!rawSlug || !/^[a-z0-9-]+$/.test(rawSlug))) {
    return json({ error: 'Valid product identifier is required.' }, 400);
  }
  if (rawPid && !isUuid(rawPid)) {
    return json({ error: 'Invalid product_id.' }, 400);
  }

  const filter = rawPid ? `id=eq.${encodeURIComponent(rawPid)}` : `slug=eq.${encodeURIComponent(rawSlug)}`;
  const pRes = await supabaseService(env, `/rest/v1/products?${filter}&is_active=eq.true&select=id,name,slug,inventory(quantity_on_hand)&limit=1`);
  if (!pRes.ok || !Array.isArray(pRes.data) || !pRes.data[0]) {
    return json({ error: 'Product not found.' }, 404);
  }
  const prod = pRes.data[0];
  const inv = Array.isArray(prod.inventory) ? (prod.inventory[0] || {}) : (prod.inventory || {});
  if (Number(inv.quantity_on_hand ?? 0) > 0) {
    return json({ error: 'This product is currently in stock and ready to order!' }, 409);
  }

  const ins = await supabaseService(env, '/rest/v1/stock_alert_subscriptions', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: {
      product_id: prod.id,
      user_id: auth.user.id,
      status: 'active'
    }
  });
  if (isMissingTable(ins)) {
    return json({ error: 'Back-in-stock alerts require migration 0008_web_push_and_events.sql.', migration_required: true }, 409);
  }
  if (ins.status === 409 || String(ins.data?.code || '') === '23505') {
    return json({ ok: true, already_subscribed: true, message: `You're already subscribed to restock alerts for ${prod.name}.` });
  }
  if (!ins.ok) return json({ error: 'Could not save back-in-stock alert right now.' }, 502);

  return json({
    ok: true,
    message: `We'll alert you as soon as ${prod.name} is back in stock!`
  }, 201);
}

export async function onRequestDelete({ request, env }) {
  const auth = await requireCustomer(request, env);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const pid = url.searchParams.get('product_id') || '';
  if (!isUuid(pid)) return json({ error: 'Valid product_id required.' }, 400);

  const r = await supabaseService(
    env,
    `/rest/v1/stock_alert_subscriptions?user_id=eq.${encodeURIComponent(auth.user.id)}&product_id=eq.${encodeURIComponent(pid)}&status=eq.active`,
    { method: 'PATCH', body: { status: 'cancelled' } }
  );
  if (isMissingTable(r)) return json({ ok: true, migration_required: true });
  return r.ok ? json({ ok: true }) : json({ error: 'Could not cancel alert.' }, 502);
}
