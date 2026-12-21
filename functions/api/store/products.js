/* GET /api/store/products — Public active product catalog (live Supabase, NO caching, NO cost_inr/PII) */
import { isConfigured, supabaseService, json } from '../../_lib/supabase.js';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0'
};

function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (s.startsWith('https://') || s.startsWith('assets/') || s.startsWith('/assets/')) return s;
  return '';
}

function normalizeProduct(row) {
  const imgs = Array.isArray(row.product_images) ? [...row.product_images] : [];
  imgs.sort((a, b) => {
    const ap = a && a.is_primary ? 1 : 0;
    const bp = b && b.is_primary ? 1 : 0;
    if (ap !== bp) return bp - ap;
    return Number(a?.sort_order || 0) - Number(b?.sort_order || 0);
  });
  const primaryImage = imgs.map(i => safeImageUrl(i?.public_url)).find(Boolean) || '';
  const inv = Array.isArray(row.inventory) ? (row.inventory[0] || {}) : (row.inventory || {});
  const qty = Math.max(0, Number(inv.quantity_on_hand ?? 0));
  const cat = row.categories || null;

  return {
    id: row.id,
    sku: row.sku,
    slug: row.slug,
    name: row.name,
    description: row.description || '',
    unit_label: row.unit_label || '',
    price_inr: Number(row.price_inr ?? 0),
    mrp_inr: row.mrp_inr == null ? null : Number(row.mrp_inr),
    tags: Array.isArray(row.tags) ? row.tags : [],
    is_featured: Boolean(row.is_featured),
    updated_at: row.updated_at || null,
    category: cat ? {
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      theme: cat.theme
    } : null,
    image_url: primaryImage,
    images: imgs
      .map(i => ({ url: safeImageUrl(i?.public_url), alt: i?.alt_text || row.name, is_primary: Boolean(i?.is_primary) }))
      .filter(i => i.url),
    stock_qty: qty,
    in_stock: qty > 0
  };
}

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) {
    return json({ configured: false, items: [] }, 200, NO_CACHE_HEADERS);
  }

  const url = new URL(request.url);
  const slug = (url.searchParams.get('slug') || '').trim().toLowerCase();
  const category = (url.searchParams.get('category') || '').trim().toLowerCase();

  if (slug && !/^[a-z0-9-]+$/.test(slug)) {
    return json({ error: 'Invalid product slug.' }, 400, NO_CACHE_HEADERS);
  }
  if (category && !/^[a-z0-9-]+$/.test(category)) {
    return json({ error: 'Invalid category slug.' }, 400, NO_CACHE_HEADERS);
  }

  // Strictly public columns — NEVER select cost_inr or internal admin fields
  const select = 'id,sku,slug,name,description,unit_label,price_inr,mrp_inr,tags,is_featured,is_active,updated_at,categories(id,name,slug,theme),inventory(quantity_on_hand),product_images(public_url,alt_text,is_primary,sort_order)';
  let query = `/rest/v1/products?is_active=eq.true&select=${select}&order=created_at.asc`;
  if (slug) {
    query = `/rest/v1/products?is_active=eq.true&slug=eq.${encodeURIComponent(slug)}&select=${select}&limit=1`;
  }

  let r;
  try {
    r = await supabaseService(env, query);
  } catch (_) {
    return json({ error: 'Catalog service unreachable right now.' }, 502, NO_CACHE_HEADERS);
  }
  if (!r.ok || !Array.isArray(r.data)) {
    return json({ error: 'Unable to load storefront catalog right now.' }, 502, NO_CACHE_HEADERS);
  }

  let items = r.data.map(normalizeProduct);
  if (category) {
    items = items.filter(p => p.category && p.category.slug === category);
  }

  return json(
    {
      configured: true,
      items,
      fetched_at: new Date().toISOString()
    },
    200,
    NO_CACHE_HEADERS
  );
}
