/* ==========================================================================
   VADHANYA ORGANIC FARM — Mobile Web Push Client (push-client.js)
   Zero-dependency vanilla JS for Android Chrome, iOS/iPadOS 16.4+ Safari PWA,
   and Desktop Chrome/Edge/Firefox.
   RULES:
   - NEVER calls Notification.requestPermission() automatically on page load.
     Permission is requested ONLY after explicit user tap on Enable Notifications.
   - Displays Add to Home Screen instructions on iOS/iPadOS non-standalone Safari.
   - Consent-first: promotional offer alerts default to OFF (explicit opt-in).
   ========================================================================== */
(function (global) {
  'use strict';

  const SW_URL = '/sw.js';
  let cachedConfig = null;
  let lastScope = 'customer';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function detectPlatform() {
    const ua = navigator.userAgent || '';
    const isIPad = /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isIPhone = /iPhone|iPod/i.test(ua);
    const isIOS = isIPhone || isIPad;
    const isAndroid = /Android/i.test(ua);
    const isStandalone = Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
      || window.navigator.standalone === true
    );
    const hasPush = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
    let browser = 'Browser';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

    const platform = isIOS ? 'ios' : (isAndroid ? 'android' : 'desktop');
    const osLabel = isIOS ? (isIPad ? 'iPad' : 'iPhone') : (isAndroid ? 'Android' : 'Desktop');
    return {
      platform,
      isIOS,
      isAndroid,
      isStandalone,
      hasPush,
      browser,
      deviceLabel: `${osLabel} · ${browser}`,
      iosNeedsInstall: isIOS && !isStandalone,
      permission: ('Notification' in window) ? Notification.permission : 'unsupported'
    };
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function fetchConfig(force = false) {
    if (cachedConfig && !force) return cachedConfig;
    try {
      const r = await fetch('/api/push/config', { credentials: 'include', cache: 'no-store' });
      const d = await r.json().catch(() => null);
      if (r.ok && d) {
        cachedConfig = d;
        return d;
      }
    } catch (_) {}
    return { configured: false, public_key: '', reason: 'unreachable' };
  }

  async function getRegistration() {
    if (!('serviceWorker' in navigator)) return null;
    try {
      let reg = await navigator.serviceWorker.getRegistration('/');
      if (!reg) {
        reg = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
      }
      await navigator.serviceWorker.ready;
      return reg;
    } catch (_) {
      return null;
    }
  }

  async function getCurrentBrowserSubscription() {
    const info = detectPlatform();
    if (!info.hasPush) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (!reg) return null;
      return await reg.pushManager.getSubscription();
    } catch (_) {
      return null;
    }
  }

  async function listDevices(scope = 'customer') {
    try {
      const r = await fetch(`/api/push/subscriptions?scope=${encodeURIComponent(scope)}`, {
        credentials: 'include',
        cache: 'no-store'
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d) return { ok: false, items: [], error: (d && d.error) || 'Could not load devices.' };
      return { ok: true, items: d.items || [], migration_required: Boolean(d.migration_required), configured: Boolean(d.configured) };
    } catch (_) {
      return { ok: false, items: [], error: 'Network error while loading devices.' };
    }
  }

  async function enable(scope = 'customer', prefs = {}) {
    lastScope = scope;
    const info = detectPlatform();
    if (info.iosNeedsInstall) {
      return { ok: false, reason: 'ios_needs_install', message: 'On iPhone/iPad, tap Share → Add to Home Screen, then open the Vadhanya app to enable alerts.' };
    }
    if (!info.hasPush) {
      return { ok: false, reason: 'unsupported', message: 'This browser does not support Web Push notifications.' };
    }
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return { ok: false, reason: 'insecure', message: 'Web Push requires HTTPS.' };
    }

    const cfg = await fetchConfig(true);
    if (!cfg.configured || !cfg.public_key) {
      return { ok: false, reason: 'not_configured', message: 'Push alerts are not configured on the server yet (VAPID keys pending).' };
    }

    // Request permission strictly from the user's button tap
    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      return { ok: false, reason: 'denied', message: 'Notifications are blocked in your browser settings. Enable them in Site Settings to receive alerts.' };
    }

    const reg = await getRegistration();
    if (!reg) {
      return { ok: false, reason: 'sw_failed', message: 'Could not register the notification service worker.' };
    }

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.public_key)
      });
    }

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope,
        subscription: sub.toJSON(),
        device_label: info.deviceLabel,
        platform: info.platform,
        preferences: {
          pref_orders: prefs.pref_orders !== false,
          pref_payments: prefs.pref_payments !== false,
          pref_stock: prefs.pref_stock !== false,
          pref_offers: Boolean(prefs.pref_offers), // Explicit consent only
          pref_admin_alerts: scope === 'admin' ? (prefs.pref_admin_alerts !== false) : false
        }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        reason: data.migration_required ? 'migration_required' : 'server_error',
        message: data.error || 'Could not activate push alerts on server.'
      };
    }
    await savePushMeta(scope, info);
    window.dispatchEvent(new CustomEvent('vadhanya:push-changed', { detail: { scope, enabled: true } }));
    return { ok: true, subscription: data.subscription };
  }

  async function savePushMeta(scope, info) {
    try {
      if (!('caches' in window)) return;
      const cache = await caches.open('vdn-push-meta-v1');
      await cache.put(
        `/__vdn_push_meta_${scope === 'admin' ? 'admin' : 'customer'}`,
        new Response(JSON.stringify({
          scope: scope === 'admin' ? 'admin' : 'customer',
          device_label: info.deviceLabel,
          platform: info.platform
        }), { headers: { 'Content-Type': 'application/json' } })
      );
    } catch (_) {}
  }

  async function clearPushMeta(scope) {
    try {
      if (!('caches' in window)) return;
      const cache = await caches.open('vdn-push-meta-v1');
      await cache.delete(`/__vdn_push_meta_${scope === 'admin' ? 'admin' : 'customer'}`);
    } catch (_) {}
  }

  /* Quietly re-syncs an already-granted browser subscription (NEVER calls requestPermission!) */
  async function syncExistingSubscription(scope = 'customer') {
    try {
      const info = detectPlatform();
      if (!info.hasPush || info.iosNeedsInstall || info.permission !== 'granted') return;
      const cfg = await fetchConfig(false);
      if (!cfg.configured || !cfg.public_key) return;
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (!reg) return;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) return;
      // Only sync if this scope was previously registered in this browser
      let hasMeta = false;
      try {
        if ('caches' in window) {
          const cache = await caches.open('vdn-push-meta-v1');
          hasMeta = Boolean(await cache.match(`/__vdn_push_meta_${scope === 'admin' ? 'admin' : 'customer'}`));
        }
      } catch (_) {}
      if (!hasMeta) return;
      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: scope === 'admin' ? 'admin' : 'customer',
          subscription: sub.toJSON(),
          device_label: info.deviceLabel,
          platform: info.platform,
          preserve_prefs: true
        })
      }).catch(() => {});
    } catch (_) {}
  }

  async function disable(scope = 'customer', subId = '') {
    const body = { scope };
    let localSub = null;
    if (subId) {
      body.id = subId;
    } else {
      localSub = await getCurrentBrowserSubscription();
      if (localSub && localSub.endpoint) {
        body.endpoint = localSub.endpoint;
      } else {
        body.all = false;
      }
    }
    if (!subId) {
      await clearPushMeta(scope);
      // Only unsubscribe the shared browser PushManager when removing the sole scope
      let otherScopeExists = false;
      try {
        if ('caches' in window) {
          const cache = await caches.open('vdn-push-meta-v1');
          const other = scope === 'admin' ? 'customer' : 'admin';
          otherScopeExists = Boolean(await cache.match(`/__vdn_push_meta_${other}`));
        }
      } catch (_) {}
      if (localSub && !otherScopeExists) {
        try { await localSub.unsubscribe(); } catch (_) {}
      }
    }
    if (!body.id && !body.endpoint) return { ok: true };
    const r = await fetch('/api/push/unsubscribe', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).catch(() => null);
    window.dispatchEvent(new CustomEvent('vadhanya:push-changed', { detail: { scope, enabled: false } }));
    return { ok: Boolean(r && r.ok) };
  }

  async function updatePreferences(scope, prefs, subId = '') {
    const r = await fetch('/api/push/preferences', {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, id: subId || undefined, ...prefs })
    });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok, error: d.error || null };
  }

  async function sendTest(scope = 'customer') {
    const r = await fetch('/api/push/test', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope })
    });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok && Boolean(d.ok), data: d, error: d.error || null };
  }

  function closeModal() {
    const el = document.getElementById('vdnPushModalOverlay');
    if (el) el.remove();
  }

  function createModalShell(title, innerHtml) {
    closeModal();
    const overlay = document.createElement('div');
    overlay.id = 'vdnPushModalOverlay';
    overlay.className = 'vdn-push-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', title);
    overlay.innerHTML =
      '<div class="vdn-push-modal">' +
        '<div class="vdn-push-head">' +
          '<h3>' + esc(title) + '</h3>' +
          '<button type="button" class="vdn-push-close" aria-label="Close">×</button>' +
        '</div>' +
        '<div class="vdn-push-body">' + innerHtml + '</div>' +
      '</div>';
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
    overlay.querySelector('.vdn-push-close').addEventListener('click', closeModal);
    document.body.appendChild(overlay);
    return overlay;
  }

  function openIosGuideModal() {
    createModalShell('Enable Alerts on iPhone / iPad',
      '<p class="vdn-push-intro">Apple Safari sends Web Push notifications only after adding Vadhanya to your Home Screen (iOS / iPadOS 16.4+).</p>' +
      '<ol class="vdn-ios-steps">' +
        '<li><strong>Tap the Share button</strong> (square with upward arrow) at the bottom of Safari.</li>' +
        '<li>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>' +
        '<li>Close Safari and open the new <strong>Vadhanya</strong> icon from your Home Screen.</li>' +
        '<li>Tap the bell icon → <strong>Enable Notifications</strong>.</li>' +
      '</ol>' +
      '<div class="vdn-push-note">Free · No app store download needed · Turn off anytime.</div>' +
      '<div class="vdn-push-actions"><button type="button" class="vdn-push-btn primary" id="vdnIosOkBtn">Got it</button></div>'
    );
    const btn = document.getElementById('vdnIosOkBtn');
    if (btn) btn.addEventListener('click', closeModal);
  }

  async function openManageModal(scope = 'customer') {
    lastScope = scope;
    const info = detectPlatform();
    const overlay = createModalShell(
      scope === 'admin' ? 'Admin Mobile Push Alerts' : 'Mobile & Browser Notifications',
      '<div class="vdn-push-loading">Checking notification status...</div>'
    );
    const bodyEl = overlay.querySelector('.vdn-push-body');

    const [cfg, devRes, localSub] = await Promise.all([
      fetchConfig(true),
      listDevices(scope),
      getCurrentBrowserSubscription()
    ]);

    const devices = devRes.items || [];
    const currentDevice = devices[0] || null;
    const isAdmin = scope === 'admin';
    const isEnabledHere = Boolean(localSub && info.permission === 'granted');

    let statusHtml = '';
    if (info.iosNeedsInstall) {
      statusHtml =
        '<div class="vdn-push-banner warn">' +
          '<strong>iPhone / iPad Setup Required</strong>' +
          '<p>Tap Safari Share → <em>Add to Home Screen</em>, then open Vadhanya from your Home Screen to turn on push notifications.</p>' +
          '<button type="button" class="vdn-push-btn subtle" id="vdnOpenIosGuide">See Step-by-Step Guide</button>' +
        '</div>';
    } else if (!info.hasPush) {
      statusHtml =
        '<div class="vdn-push-banner warn">' +
          '<strong>Push Not Supported Here</strong>' +
          '<p>Use Chrome/Edge/Firefox on Android or Desktop, or Safari 16.4+ installed to Home Screen on iPhone/iPad. In-app live updates still work!</p>' +
        '</div>';
    } else if (!cfg.configured) {
      statusHtml =
        '<div class="vdn-push-banner warn">' +
          '<strong>Server Setup Pending</strong>' +
          '<p>VAPID keys are not configured on Cloudflare Pages yet. Add them in Cloudflare Dashboard to activate background push alerts.</p>' +
        '</div>';
    } else if (devRes.migration_required) {
      statusHtml =
        '<div class="vdn-push-banner warn">' +
          '<strong>Database Migration Pending</strong>' +
          '<p>Apply <code>0008_web_push_and_events.sql</code> in Supabase SQL Editor to store device subscriptions securely.</p>' +
        '</div>';
    } else if (info.permission === 'denied') {
      statusHtml =
        '<div class="vdn-push-banner bad">' +
          '<strong>Blocked in Browser Settings</strong>' +
          '<p>Allow notifications for this site in your browser Site Settings, then come back and tap Enable.</p>' +
        '</div>';
    } else if (isEnabledHere) {
      statusHtml =
        '<div class="vdn-push-banner ok">' +
          '<strong>Active on ' + esc(info.deviceLabel) + '</strong>' +
          '<p>You will receive instant alerts even when this browser tab is closed or in the background.</p>' +
        '</div>';
    } else {
      statusHtml =
        '<div class="vdn-push-banner">' +
          '<strong>Instant Mobile Alerts</strong>' +
          '<p>' + (isAdmin
            ? 'Get notified immediately for new orders, payment updates, low/out-of-stock items, new customers, enquiries, and cancellations.'
            : 'Get real-time alerts for order confirmation, packing, shipping, out-for-delivery, delivery, payments, refunds, and restocks.') + '</p>' +
        '</div>';
    }

    const prefsHtml = isAdmin
      ? '<label class="vdn-pref-row"><span><strong>Admin Store Alerts</strong><small>Respects your role &amp; hides sensitive info from lock screens</small></span><input type="checkbox" id="vpAdmin" ' + (!currentDevice || currentDevice.pref_admin_alerts ? 'checked' : '') + '></label>'
      : '<label class="vdn-pref-row"><span><strong>Order Tracking Updates</strong><small>Placed, confirmed, packed, shipped, out for delivery, delivered &amp; cancelled</small></span><input type="checkbox" id="vpOrders" ' + (!currentDevice || currentDevice.pref_orders ? 'checked' : '') + '></label>' +
        '<label class="vdn-pref-row"><span><strong>Payment &amp; Refund Alerts</strong><small>UPI submitted, verified, rejected &amp; refund processed</small></span><input type="checkbox" id="vpPayments" ' + (!currentDevice || currentDevice.pref_payments ? 'checked' : '') + '></label>' +
        '<label class="vdn-pref-row"><span><strong>Back-in-Stock Alerts</strong><small>Notify me when watched products are restocked</small></span><input type="checkbox" id="vpStock" ' + (!currentDevice || currentDevice.pref_stock ? 'checked' : '') + '></label>' +
        '<label class="vdn-pref-row"><span><strong>Special Offers &amp; Deals (Optional)</strong><small>I consent to receive occasional discount alerts</small></span><input type="checkbox" id="vpOffers" ' + (currentDevice && currentDevice.pref_offers ? 'checked' : '') + '></label>';

    const devicesHtml = devices.length
      ? '<div class="vdn-dev-list">' + devices.map(d =>
          '<div class="vdn-dev-item">' +
            '<div><div class="vdn-dev-name">' + esc(d.device_label) + '</div><div class="vdn-dev-meta">' + esc(d.endpoint_masked) + (d.failure_count > 0 ? ' · retrying' : '') + '</div></div>' +
            '<button type="button" class="vdn-dev-rm" data-rm-sub="' + esc(d.id) + '">Remove</button>' +
          '</div>'
        ).join('') + '</div>'
      : '<div class="vdn-push-note">No devices registered yet for this account.</div>';

    bodyEl.innerHTML =
      statusHtml +
      '<div class="vdn-push-section"><h4>Alert Preferences</h4>' + prefsHtml + '</div>' +
      '<div class="vdn-push-actions">' +
        (info.hasPush && !info.iosNeedsInstall && cfg.configured && !devRes.migration_required
          ? (isEnabledHere
              ? '<button type="button" class="vdn-push-btn primary" id="vpSavePrefs">Save Preferences</button>' +
                '<button type="button" class="vdn-push-btn subtle" id="vpTestBtn">Send Test</button>' +
                '<button type="button" class="vdn-push-btn danger" id="vpDisableBtn">Turn Off Here</button>'
              : '<button type="button" class="vdn-push-btn primary" id="vpEnableBtn">Enable Notifications</button>')
          : '') +
      '</div>' +
      '<div id="vpFeedback" class="vdn-push-feedback" role="status"></div>' +
      '<div class="vdn-push-section"><h4>Registered Devices (' + devices.length + ')</h4>' + devicesHtml + '</div>' +
      '<div class="vdn-push-note">₹0 free browser Web Push · Zero phone numbers, addresses, or UTR codes appear on lock screens.</div>';

    const fb = bodyEl.querySelector('#vpFeedback');
    const setMsg = (msg, tone = '') => {
      if (!fb) return;
      fb.textContent = msg;
      fb.className = 'vdn-push-feedback' + (tone ? ' ' + tone : '');
    };
    const readPrefs = () => isAdmin
      ? { pref_admin_alerts: Boolean(bodyEl.querySelector('#vpAdmin')?.checked) }
      : {
          pref_orders: Boolean(bodyEl.querySelector('#vpOrders')?.checked),
          pref_payments: Boolean(bodyEl.querySelector('#vpPayments')?.checked),
          pref_stock: Boolean(bodyEl.querySelector('#vpStock')?.checked),
          pref_offers: Boolean(bodyEl.querySelector('#vpOffers')?.checked)
        };

    const iosBtn = bodyEl.querySelector('#vdnOpenIosGuide');
    if (iosBtn) iosBtn.addEventListener('click', openIosGuideModal);

    const enBtn = bodyEl.querySelector('#vpEnableBtn');
    if (enBtn) {
      enBtn.addEventListener('click', async () => {
        enBtn.disabled = true;
        enBtn.textContent = 'Enabling...';
        setMsg('');
        const r = await enable(scope, readPrefs());
        if (!r.ok) {
          enBtn.disabled = false;
          enBtn.textContent = 'Enable Notifications';
          if (r.reason === 'ios_needs_install') { openIosGuideModal(); return; }
          setMsg(r.message || 'Could not enable notifications.', 'bad');
          return;
        }
        setMsg('Notifications enabled on this device!', 'ok');
        setTimeout(() => openManageModal(scope), 650);
      });
    }

    const saveBtn = bodyEl.querySelector('#vpSavePrefs');
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        const r = await updatePreferences(scope, readPrefs());
        saveBtn.disabled = false;
        setMsg(r.ok ? 'Preferences saved.' : (r.error || 'Could not save preferences.'), r.ok ? 'ok' : 'bad');
      });
    }

    const testBtn = bodyEl.querySelector('#vpTestBtn');
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        testBtn.disabled = true;
        setMsg('Sending test push...');
        const r = await sendTest(scope);
        testBtn.disabled = false;
        setMsg(r.ok ? 'Test notification sent! Check your device tray.' : (r.error || 'Test push could not be delivered.'), r.ok ? 'ok' : 'bad');
      });
    }

    const disBtn = bodyEl.querySelector('#vpDisableBtn');
    if (disBtn) {
      disBtn.addEventListener('click', async () => {
        disBtn.disabled = true;
        await disable(scope);
        openManageModal(scope);
      });
    }

    bodyEl.querySelectorAll('[data-rm-sub]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await disable(scope, btn.dataset.rmSub);
        openManageModal(scope);
      });
    });
  }

  /* Slim, dismissible opt-in banner for orders.html / track-order.html */
  async function renderOrderOptInBanner(targetEl, scope = 'customer') {
    if (!targetEl) return;
    const dismissKey = 'vadhanyaPushBannerDismissed';
    try { if (localStorage.getItem(dismissKey) === '1') return; } catch (_) {}
    const info = detectPlatform();
    const localSub = await getCurrentBrowserSubscription();
    if (localSub && info.permission === 'granted') return;
    const cfg = await fetchConfig(false);
    if (!info.iosNeedsInstall && (!info.hasPush || !cfg.configured || info.permission === 'denied')) return;

    const bar = document.createElement('div');
    bar.className = 'vdn-push-inline-bar';
    bar.innerHTML =
      '<div class="vdn-push-inline-txt">' +
        '<strong>' + (info.iosNeedsInstall ? 'Get iPhone Order Alerts' : 'Get Instant Order Updates') + '</strong>' +
        '<span>' + (info.iosNeedsInstall
          ? 'Add Vadhanya to your iPhone Home Screen to receive live tracking notifications.'
          : 'Enable free mobile notifications for packing, shipping, out-for-delivery & payment updates.') + '</span>' +
      '</div>' +
      '<div class="vdn-push-inline-btns">' +
        '<button type="button" class="vdn-push-btn primary sm" data-vp-act="enable">' + (info.iosNeedsInstall ? 'How to Enable' : 'Enable Alerts') + '</button>' +
        '<button type="button" class="vdn-push-close-sm" aria-label="Dismiss" data-vp-act="dismiss">×</button>' +
      '</div>';
    targetEl.prepend(bar);

    bar.querySelector('[data-vp-act="dismiss"]').addEventListener('click', () => {
      try { localStorage.setItem(dismissKey, '1'); } catch (_) {}
      bar.remove();
    });
    bar.querySelector('[data-vp-act="enable"]').addEventListener('click', () => {
      if (info.iosNeedsInstall) openIosGuideModal();
      else openManageModal(scope);
    });
  }

  global.VadhanyaPush = {
    detectPlatform,
    fetchConfig,
    getCurrentBrowserSubscription,
    listDevices,
    enable,
    disable,
    updatePreferences,
    syncExistingSubscription,
    sendTest,
    openIosGuideModal,
    openManageModal,
    renderOrderOptInBanner,
    getLastScope: () => lastScope
  };
})(window);
