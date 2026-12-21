/* ==========================================================================
   VADHANYA ADMIN — Authenticated API Client (Real Supabase Backend via /api/*)
   SECURITY:
   - Uses HttpOnly session cookies (credentials: 'include').
   - NEVER reads or trusts localStorage for authentication or roles.
   - Zero fabricated data fallback: unconfigured backends report explicitly.
   ========================================================================== */
(function (global) {
  let cachedSession = null;

  async function request(path, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const isForm = opts.body instanceof FormData;
    const hasBody = opts.body !== undefined && opts.body !== null && method !== 'GET' && method !== 'HEAD';
    const headers = { ...(opts.headers || {}) };
    let bodyPayload = undefined;
    if (hasBody) {
      if (isForm) {
        bodyPayload = opts.body;
      } else if (typeof opts.body === 'string') {
        bodyPayload = opts.body;
        if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
      } else {
        try {
          bodyPayload = JSON.stringify(opts.body);
        } catch (_) {
          return { ok: false, status: 0, data: null, unconfigured: false, error: 'Could not serialize request payload as JSON.' };
        }
        if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
      }
    }
    try {
      const res = await fetch(path, {
        method,
        credentials: 'include',
        headers,
        body: bodyPayload
      });
      const contentType = res.headers.get('Content-Type') || '';
      if (res.status === 204) {
        return { ok: true, status: 204, data: { ok: true }, unconfigured: false, error: null };
      }
      const text = await res.text();
      let data = null;
      let parseFailed = false;
      if (text && text.trim()) {
        try {
          data = JSON.parse(text);
        } catch (_) {
          parseFailed = true;
          data = null;
        }
      }
      const isJsonCt = contentType.toLowerCase().includes('application/json');
      const isStatic404 = (res.status === 404 || res.status === 405) && !isJsonCt;
      if (res.ok && parseFailed) {
        return {
          ok: false,
          status: res.status,
          data: null,
          unconfigured: false,
          error: `Unexpected non-JSON response from server (${res.status}). Check your session and backend deployment.`
        };
      }
      const snippet = parseFailed && text ? text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) : '';
      return {
        ok: res.ok && !isStatic404,
        status: res.status,
        data,
        unconfigured: isStatic404 || res.status === 503 || (data && data.configured === false),
        error: (data && data.error)
          || (isStatic404 ? 'Backend API is not running (use Cloudflare Pages / wrangler pages dev).' : null)
          || (!res.ok ? (snippet ? `Request failed (${res.status}): ${snippet}` : `Request failed (${res.status}).`) : null)
      };
    } catch (_) {
      return {
        ok: false,
        status: 0,
        data: null,
        unconfigured: true,
        error: 'Cannot reach /api backend. Start with Cloudflare Pages Functions & Supabase env vars.'
      };
    }
  }

  async function getSession(force = false) {
    if (cachedSession && !force) return cachedSession;
    const r = await request('/api/auth/session');
    if (r.unconfigured) {
      cachedSession = { configured: false, authenticated: false, admin: null };
      return cachedSession;
    }
    if (r.ok && r.data && r.data.authenticated && r.data.admin) {
      cachedSession = { configured: true, authenticated: true, admin: r.data.admin };
      return cachedSession;
    }
    cachedSession = {
      configured: true,
      authenticated: false,
      forbidden: r.status === 403,
      admin: null
    };
    return cachedSession;
  }

  async function logout() {
    cachedSession = null;
    await request('/api/auth/logout', { method: 'POST' });
  }

  async function uploadImage(file, bucket = 'product-images') {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('bucket', bucket);
    return request('/api/admin/upload', { method: 'POST', body: fd });
  }

  global.VadhanyaAPI = {
    request,
    get: (p) => request(p, { method: 'GET' }),
    post: (p, body) => request(p, { method: 'POST', body }),
    patch: (p, body) => request(p, { method: 'PATCH', body }),
    put: (p, body) => request(p, { method: 'PUT', body }),
    del: (p) => request(p, { method: 'DELETE' }),
    uploadImage,
    getSession,
    logout
  };
})(window);
