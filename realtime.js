/* ==========================================================================
   VADHANYA — Shared Supabase Realtime Client (Pure Vanilla JS WebSocket)
   - Uses Phoenix Channels v1 directly against Supabase Realtime WebSocket.
   - Fetches caller's own short-lived JWT from /api/notifications/realtime-token
     so persistent sessions remain strictly inside HttpOnly cookies.
   - NEVER uses SUPABASE_SECRET_KEY or stores tokens in localStorage.
   - Deduplicates events, handles reconnection with catch-up sync, refreshes
     expiring JWTs, and cleans up cleanly on logout or page navigation.
   ========================================================================== */
(function (global) {
  const MAX_SEEN = 500;
  const HEARTBEAT_MS = 25000;
  const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000, 30000];

  function createRealtimeClient(opts) {
    const scope = opts.scope === 'admin' ? 'admin' : 'customer';
    const onInsert = typeof opts.onInsert === 'function' ? opts.onInsert : function () {};
    const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : function () {};
    const onOrderUpdate = typeof opts.onOrderUpdate === 'function' ? opts.onOrderUpdate : function () {};
    const onSync = typeof opts.onSync === 'function' ? opts.onSync : function () {};
    const onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : function () {};
    const onSessionExpired = typeof opts.onSessionExpired === 'function' ? opts.onSessionExpired : function () {};

    let destroyed = false;
    let ws = null;
    let refCounter = 1;
    let heartbeatTimer = null;
    let reconnectTimer = null;
    let tokenRefreshTimer = null;
    let attempt = 0;
    let topic = '';
    let joinRef = '';
    let currentUserId = opts.userId || '';
    let currentCustomerId = opts.customerId || '';
    let currentExpiresAtSec = 0;
    let hasConnectedOnce = false;
    let lastMessageAt = 0;
    let lastSyncAt = 0;
    const seenIds = new Set();

    function nextRef() {
      return String(refCounter++);
    }

    function rememberId(id) {
      if (!id) return false;
      const k = String(id);
      if (seenIds.has(k)) return false;
      seenIds.add(k);
      if (seenIds.size > MAX_SEEN) {
        const first = seenIds.values().next().value;
        seenIds.delete(first);
      }
      return true;
    }

    function triggerSync(reason) {
      const now = Date.now();
      if (reason === 'visible' && now - lastSyncAt < 4000) return;
      lastSyncAt = now;
      onSync({ reason });
    }

    function clearTimers() {
      if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (tokenRefreshTimer) { clearTimeout(tokenRefreshTimer); tokenRefreshTimer = null; }
    }

    function closeSocket() {
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN && topic) {
            ws.send(JSON.stringify({ topic, event: 'phx_leave', payload: {}, ref: nextRef() }));
          }
          ws.close(1000, 'client_cleanup');
        } catch (_) {}
        ws = null;
      }
      if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    }

    function scheduleReconnect() {
      if (destroyed || reconnectTimer) return;
      const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
      attempt++;
      onStatus('reconnecting');
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    }

    async function fetchToken() {
      const res = await fetch(`/api/notifications/realtime-token?scope=${encodeURIComponent(scope)}`, {
        credentials: 'include',
        cache: 'no-store'
      });
      if (res.status === 401 || res.status === 403) {
        return { expired: true };
      }
      if (!res.ok) {
        return { error: true, status: res.status };
      }
      const data = await res.json().catch(() => null);
      if (!data || !data.configured || !data.supabase_url || !data.publishable_key || !data.access_token || !data.user_id) {
        return { error: true };
      }
      return { data };
    }

    function scheduleTokenRefresh(expiresAtSec) {
      if (tokenRefreshTimer) { clearTimeout(tokenRefreshTimer); tokenRefreshTimer = null; }
      if (!expiresAtSec || destroyed) return;
      currentExpiresAtSec = expiresAtSec;
      const msUntilRefresh = Math.max(30000, (expiresAtSec * 1000 - Date.now()) - 120000);
      tokenRefreshTimer = setTimeout(async () => {
        if (destroyed) return;
        const tr = await fetchToken();
        if (tr.expired) {
          destroy();
          onSessionExpired();
          return;
        }
        if (tr.data && ws && ws.readyState === WebSocket.OPEN && topic) {
          try {
            ws.send(JSON.stringify({
              topic,
              event: 'access_token',
              payload: { access_token: tr.data.access_token },
              ref: nextRef()
            }));
          } catch (_) {}
          scheduleTokenRefresh(tr.data.expires_at);
        } else if (tr.data && !destroyed) {
          scheduleReconnect();
        }
      }, msUntilRefresh);
    }

    function isAllowedRecord(record) {
      if (!record || !record.id) return false;
      if (record.recipient_scope && record.recipient_scope !== scope) return false;
      if (scope === 'customer') {
        return record.recipient_user_id === currentUserId;
      }
      return record.recipient_user_id === currentUserId || record.recipient_user_id == null;
    }

    async function connect() {
      if (destroyed) return;
      closeSocket();
      onStatus('connecting');

      let tr;
      try {
        tr = await fetchToken();
      } catch (_) {
        scheduleReconnect();
        return;
      }

      if (destroyed) return;
      if (tr.expired) {
        onStatus('expired');
        onSessionExpired();
        return;
      }
      if (tr.error) {
        scheduleReconnect();
        return;
      }

      const { supabase_url, publishable_key, access_token, user_id, customer_id, expires_at } = tr.data;
      currentUserId = user_id;
      if (customer_id) currentCustomerId = customer_id;
      if (expires_at) currentExpiresAtSec = expires_at;
      const wsBase = supabase_url.replace(/^http/i, 'ws').replace(/\/$/, '');
      const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(publishable_key)}&vsn=1.0.0`;
      topic = `realtime:public:notifications:${scope}:${user_id}`;

      let sock;
      try {
        sock = new WebSocket(wsUrl);
      } catch (_) {
        scheduleReconnect();
        return;
      }
      ws = sock;

      sock.addEventListener('open', () => {
        if (destroyed || ws !== sock) { try { sock.close(); } catch (_) {} return; }
        lastMessageAt = Date.now();
        joinRef = nextRef();
        const filter = `recipient_user_id=eq.${user_id}`;
        const changes = [
          { event: 'INSERT', schema: 'public', table: 'notifications', filter },
          { event: 'UPDATE', schema: 'public', table: 'notifications', filter }
        ];
        if (scope === 'customer' && currentCustomerId) {
          changes.push({ event: 'UPDATE', schema: 'public', table: 'orders', filter: `customer_id=eq.${currentCustomerId}` });
        }
        sock.send(JSON.stringify({
          topic,
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { self: false },
              presence: { key: '' },
              postgres_changes: changes
            },
            access_token
          },
          ref: joinRef,
          join_ref: joinRef
        }));

        heartbeatTimer = setInterval(() => {
          if (destroyed || ws !== sock) return;
          if (lastMessageAt && Date.now() - lastMessageAt > 65000) {
            closeSocket();
            scheduleReconnect();
            return;
          }
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: nextRef() }));
            } catch (_) {}
          }
        }, HEARTBEAT_MS);

        scheduleTokenRefresh(expires_at);
      });

      sock.addEventListener('message', (ev) => {
        if (destroyed || ws !== sock) return;
        lastMessageAt = Date.now();
        let msg;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }

        if (msg.event === 'phx_reply' && msg.ref === joinRef) {
          if (msg.payload && msg.payload.status === 'ok') {
            const isReconnect = hasConnectedOnce;
            hasConnectedOnce = true;
            attempt = 0;
            onStatus('live');
            if (isReconnect) {
              // Catch up any notifications or order status changes missed while disconnected
              triggerSync('reconnect');
            }
          } else {
            onStatus('error');
            scheduleReconnect();
          }
          return;
        }

        if (msg.event === 'system' && msg.payload && msg.payload.status === 'error') {
          onStatus('error');
          return;
        }

        if (msg.event === 'phx_error' || msg.event === 'phx_close') {
          if (msg.topic === topic) scheduleReconnect();
          return;
        }

        if (msg.event === 'postgres_changes' && msg.payload && msg.payload.data) {
          const change = msg.payload.data;
          const record = change.record;
          if (change.table === 'orders' && scope === 'customer') {
            if (record && record.id && currentCustomerId && record.customer_id === currentCustomerId) {
              onOrderUpdate(record);
            }
            return;
          }
          if (!isAllowedRecord(record)) return;

          if (change.type === 'INSERT') {
            if (!rememberId(record.id)) return;
            onInsert(record);
          } else if (change.type === 'UPDATE') {
            if (record.id) seenIds.add(String(record.id));
            onUpdate(record);
          }
        }
      });

      sock.addEventListener('error', () => {
        if (destroyed || ws !== sock) return;
        onStatus('error');
      });

      sock.addEventListener('close', () => {
        if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
        if (destroyed || ws !== sock) return;
        ws = null;
        scheduleReconnect();
      });
    }

    function isSocketStale() {
      const closed = !ws || ws.readyState !== WebSocket.OPEN;
      const silentTooLong = Boolean(lastMessageAt && Date.now() - lastMessageAt > 55000);
      const tokenExpiring = Boolean(currentExpiresAtSec && currentExpiresAtSec * 1000 - Date.now() < 60000);
      return closed || silentTooLong || tokenExpiring;
    }

    function handleOnline() {
      if (destroyed) return;
      if (isSocketStale()) {
        attempt = 0;
        connect();
      }
      triggerSync('online');
    }

    function handleVisibility() {
      if (!destroyed && document.visibilityState === 'visible') {
        if (isSocketStale()) {
          attempt = 0;
          connect();
        }
        triggerSync('visible');
      }
    }

    function handlePageHide(ev) {
      if (ev && ev.persisted) {
        // Mobile Safari / Chrome bfcache: close socket cleanly but preserve listeners for pageshow resume
        clearTimers();
        closeSocket();
        onStatus('paused');
        return;
      }
      destroy();
    }

    function handlePageShow(ev) {
      if (!destroyed && ev && ev.persisted) {
        attempt = 0;
        connect();
        triggerSync('pageshow');
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimers();
      closeSocket();
      global.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      global.removeEventListener('pagehide', handlePageHide);
      global.removeEventListener('pageshow', handlePageShow);
      onStatus('closed');
    }

    global.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    global.addEventListener('pagehide', handlePageHide);
    global.addEventListener('pageshow', handlePageShow);

    connect();

    return {
      destroy,
      hasCustomerId: () => Boolean(currentCustomerId),
      markSeen: (id) => { if (id) seenIds.add(String(id)); },
      seedSeen: (items) => {
        if (!Array.isArray(items)) return;
        items.forEach(it => { if (it && it.id) seenIds.add(String(it.id)); });
      },
      reconnect: () => { attempt = 0; connect(); }
    };
  }

  global.VadhanyaRealtime = { createRealtimeClient };
})(window);
