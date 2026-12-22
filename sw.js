/* ==========================================================================
   VADHANYA ORGANIC FARM — Service Worker (sw.js)
   Handles standard Web Push notifications (Android Chrome, Desktop, iOS 16.4+ PWA)
   and notification click navigation.
   SAFETY:
   - Intentionally does NOT cache HTML pages or /api/* responses so product prices,
     stock levels, auth state, and checkout remain 100% live and accurate.
   - Validates all click URLs to same-origin relative paths to prevent open redirects.
   ========================================================================== */
'use strict';

const DEFAULT_ICON = '/assets/pwa-icon-192.png';
const DEFAULT_BADGE = '/assets/pwa-badge-96.png';

function sanitizeRelativeUrl(rawUrl, fallback) {
  const fb = fallback || '/';
  if (typeof rawUrl !== 'string') return fb;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fb;
  // Block protocol-relative URLs (//evil.com) and non-relative schemes
  if (trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed, self.location.origin);
      if (parsed.origin !== self.location.origin) return fb;
      return parsed.pathname + parsed.search + parsed.hash;
    } catch (_) {
      return fb;
    }
  }
  return trimmed.startsWith('/') ? trimmed : '/' + trimmed.replace(/^\/+/, '');
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (_) {
      try {
        const txt = event.data.text();
        payload = { title: 'Vadhanya Organic Farm', body: String(txt || '').slice(0, 200) };
      } catch (__) {
        payload = {};
      }
    }
  }

  const title = typeof payload.title === 'string' && payload.title.trim()
    ? payload.title.trim().slice(0, 120)
    : 'Vadhanya Organic Farm';
  const body = typeof payload.body === 'string'
    ? payload.body.trim().slice(0, 280)
    : 'You have a new update from Vadhanya Organic Farm.';
  const targetUrl = sanitizeRelativeUrl(payload.url, '/');
  const tag = typeof payload.tag === 'string' && payload.tag.trim()
    ? payload.tag.trim().slice(0, 100)
    : (typeof payload.event_key === 'string' && payload.event_key.trim() ? payload.event_key.trim().slice(0, 100) : 'vadhanya-update');
  const icon = sanitizeRelativeUrl(payload.icon, DEFAULT_ICON);
  const badge = sanitizeRelativeUrl(payload.badge, DEFAULT_BADGE);

  const actions = [];
  if (Array.isArray(payload.actions)) {
    for (const act of payload.actions.slice(0, 2)) {
      if (act && typeof act.action === 'string' && typeof act.title === 'string') {
        actions.push({
          action: act.action.slice(0, 32),
          title: act.title.slice(0, 40)
        });
      }
    }
  }

  const options = {
    body,
    icon,
    badge,
    tag,
    renotify: Boolean(payload.urgent),
    requireInteraction: Boolean(payload.requireInteraction),
    timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
    data: {
      url: targetUrl,
      event_key: typeof payload.event_key === 'string' ? payload.event_key : '',
      order_id: typeof payload.order_id === 'string' ? payload.order_id : '',
      category: typeof payload.category === 'string' ? payload.category : 'system',
      action_urls: payload.action_urls && typeof payload.action_urls === 'object' ? payload.action_urls : {}
    }
  };
  if (actions.length) options.actions = actions;

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  let rawTarget = data.url || '/';
  if (event.action && data.action_urls && typeof data.action_urls[event.action] === 'string') {
    rawTarget = data.action_urls[event.action];
  }
  const safePath = sanitizeRelativeUrl(rawTarget, '/');
  const fullUrl = new URL(safePath, self.location.origin).href;

  event.waitUntil((async () => {
    const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Prefer an existing window already on the same target path or same scope
    for (const client of allClients) {
      if (!client.url || !client.url.startsWith(self.location.origin)) continue;
      if (client.url === fullUrl) {
        return client.focus();
      }
    }
    const isAdminTarget = safePath.startsWith('/admin');
    for (const client of allClients) {
      if (!client.url || !client.url.startsWith(self.location.origin)) continue;
      const clientIsAdmin = client.url.includes('/admin/');
      if (isAdminTarget === clientIsAdmin && typeof client.navigate === 'function') {
        try {
          await client.focus();
          return await client.navigate(fullUrl);
        } catch (_) {
          // Fall through to openWindow
        }
      }
    }
    if (self.clients.openWindow) {
      return self.clients.openWindow(fullUrl);
    }
    return undefined;
  })());
});

function urlBase64ToUint8ArraySw(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const oldSub = event.oldSubscription;
      let appServerKey = oldSub && oldSub.options ? oldSub.options.applicationServerKey : null;
      if (!appServerKey) {
        const cfgRes = await fetch('/api/push/config', { cache: 'no-store' });
        const cfg = cfgRes.ok ? await cfgRes.json().catch(() => null) : null;
        if (!cfg || !cfg.configured || !cfg.public_key) return;
        appServerKey = urlBase64ToUint8ArraySw(cfg.public_key);
      }
      const newSub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey
      });
      const subJson = newSub.toJSON();
      // Read non-secret scope metadata cached by push-client.js (if available)
      const scopes = [];
      try {
        if (self.caches) {
          const cache = await self.caches.open('vdn-push-meta-v1');
          for (const sc of ['customer', 'admin']) {
            const hit = await cache.match(`/__vdn_push_meta_${sc}`);
            if (hit) scopes.push(await hit.json());
          }
        }
      } catch (_) {}
      const targets = scopes.length ? scopes : [{ scope: 'customer', device_label: 'Browser (auto-renewed)', platform: 'web' }];
      for (const meta of targets) {
        await fetch('/api/push/subscribe', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope: meta.scope === 'admin' ? 'admin' : 'customer',
            subscription: subJson,
            old_endpoint: oldSub && oldSub.endpoint ? oldSub.endpoint : undefined,
            device_label: meta.device_label || 'Browser (auto-renewed)',
            platform: meta.platform || 'web',
            auto_renew: true,
            preserve_prefs: true
          })
        }).catch(() => {});
      }
    } catch (_) {
      // Non-fatal: client UI silently re-syncs on next visit when permission is granted
    }
  })());
});
