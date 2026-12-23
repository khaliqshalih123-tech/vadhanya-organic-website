/* ==========================================================================
   VADHANYA ORGANIC — SHARED ADMIN LAYOUT & UI UTILITIES
   - Server-verified session via VadhanyaAPI.getSession() (NO localStorage auth)
   - Redirects unauthorized visitors cleanly to /admin/login/
   - Full 6-state order lifecycle & separate Manual UPI / COD payment statuses
   - Reusable drawers, modals, toasts, CSV export, formatters, and setup screen
   ========================================================================== */
(function (global) {
  const { icon, brandEmblem } = global.VadhanyaIcons;
  const API = global.VadhanyaAPI;

  const isFile = window.location.protocol === 'file:';

  const ALLOWED_ROUTES = new Set([
    'dashboard', 'analytics', 'orders', 'products', 'categories', 'inventory',
    'customers', 'reviews', 'offers', 'payments', 'reports', 'notifications',
    'settings', 'login'
  ]);

  function routeHref(route) {
    const clean = String(route || '').toLowerCase().trim();
    const safe = ALLOWED_ROUTES.has(clean) ? clean : 'notifications';
    return isFile ? `../${safe}/index.html` : `../${safe}/`;
  }
  function storefrontHref() {
    return isFile ? '../../index.html' : '../../';
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtINR(n, decimals = 0) {
    const val = Number(n || 0);
    const useDec = decimals || (Math.abs(val % 1) > 0.001 ? 2 : 0);
    return '₹' + val.toLocaleString('en-IN', {
      minimumFractionDigits: useDec,
      maximumFractionDigits: useDec
    });
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function titleLabel(raw) {
    const m = {
      pending: 'Pending',
      confirmed: 'Confirmed',
      processing: 'Processing',
      shipped: 'Shipped',
      out_for_delivery: 'Out for Delivery',
      delivered: 'Delivered',
      cancelled: 'Cancelled',
      open: 'Open',
      replied: 'Replied',
      closed: 'Closed',
      cod: 'COD',
      upi_manual: 'Manual UPI',
      cod_pending: 'COD Pending',
      cod_collected: 'COD Collected',
      submitted: 'Submitted',
      verified: 'Verified',
      rejected: 'Rejected',
      refunded: 'Refunded',
      published: 'Published',
      hidden: 'Hidden',
      owner: 'Owner',
      order_manager: 'Order Manager',
      inventory_staff: 'Inventory Staff',
      support: 'Support'
    };
    return m[String(raw || '').toLowerCase()] || String(raw || '—');
  }

  function statusBadge(status) {
    const key = String(status || '').toLowerCase();
    const label = titleLabel(status);
    const map = {
      delivered: 'success', verified: 'success', cod_collected: 'success',
      paid: 'success', active: 'success', published: 'success',
      'in stock': 'success', healthy: 'success', confirmed: 'forest',
      pending: 'warning', cod_pending: 'warning', submitted: 'gold', open: 'warning',
      'low stock': 'warning', scheduled: 'warning', 'expiring soon': 'warning', 'at risk': 'warning',
      processing: 'info', shipped: 'info', out_for_delivery: 'info', replied: 'info', 'new': 'info', 'vip repeat': 'gold',
      cancelled: 'danger', rejected: 'danger', refunded: 'danger',
      'out of stock': 'danger', failed: 'danger',
      draft: 'neutral', hidden: 'neutral', expired: 'neutral', inactive: 'neutral', closed: 'neutral'
    };
    const cls = map[key] || 'neutral';
    return `<span class="badge badge-${cls}"><span class="badge-dot"></span>${esc(label)}</span>`;
  }

  function catIcon(theme) {
    const m = { oils: 'droplets', ghee: 'sparkles', health: 'wheat', spices: 'flame', gift: 'gift' };
    return m[theme] || 'leaf';
  }

  function resolveAssetUrl(url = '') {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (raw.startsWith('https://')) return raw;
    if (raw.startsWith('/assets/')) return raw;
    if (raw.startsWith('assets/')) {
      if (!isFile) return '/' + raw;
      return (/\/admin\/[^/]+\//.test(window.location.pathname) ? '../../' : '../') + raw;
    }
    return '';
  }

  function prodThumb(theme, cls = '', imgUrl = '') {
    const resolved = resolveAssetUrl(imgUrl);
    if (resolved) {
      return `<div class="prod-thumb ${esc(theme || 'health')} ${cls}" style="overflow:hidden;padding:0"><img src="${esc(resolved)}" alt="" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover"></div>`;
    }
    return `<div class="prod-thumb ${esc(theme || 'health')} ${cls}">${icon(catIcon(theme), cls.includes('lg') ? 'lucide-lg' : '')}</div>`;
  }

  function toneBgStyle(tone) {
    const m = {
      gold: 'background:var(--gold-100);color:var(--gold-600);',
      leaf: 'background:var(--leaf-100);color:var(--leaf-700);',
      forest: 'background:var(--sage-100);color:var(--forest-700);',
      danger: 'background:var(--danger-bg);color:var(--danger-fg);',
      info: 'background:var(--info-bg);color:var(--info-fg);',
      warning: 'background:var(--warning-bg);color:var(--warning-fg);',
      sage: 'background:var(--sage-50);color:var(--sage-600);'
    };
    return m[tone] || m.sage;
  }

  function animateCount(el, target, prefix = '', suffix = '', decimals = 0) {
    if (!el) return;
    el.textContent = prefix + Number(target || 0).toLocaleString('en-IN', {
      minimumFractionDigits: decimals, maximumFractionDigits: decimals
    }) + suffix;
  }

  const NAV_GROUPS = [
    {
      label: 'Overview',
      items: [
        { route: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard' },
        { route: 'analytics', label: 'Analytics', icon: 'bar-chart-3' }
      ]
    },
    {
      label: 'Commerce',
      items: [
        { route: 'orders', label: 'Orders', icon: 'shopping-bag', badgeKey: 'pendingOrders' },
        { route: 'products', label: 'Products', icon: 'package' },
        { route: 'categories', label: 'Categories', icon: 'folder-tree' },
        { route: 'inventory', label: 'Inventory', icon: 'warehouse', badgeKey: 'lowStock', badgeDanger: true }
      ]
    },
    {
      label: 'Customers',
      items: [
        { route: 'customers', label: 'Customers', icon: 'users' },
        { route: 'reviews', label: 'Reviews', icon: 'star' },
        { route: 'offers', label: 'Offers & Coupons', icon: 'tag' }
      ]
    },
    {
      label: 'Finance & Ops',
      items: [
        { route: 'payments', label: 'Payments', icon: 'credit-card', badgeKey: 'pendingPayments' },
        { route: 'reports', label: 'Reports', icon: 'file-text' },
        { route: 'notifications', label: 'Notifications', icon: 'bell', badgeKey: 'unreadNotifs' }
      ]
    },
    {
      label: 'System',
      items: [
        { route: 'settings', label: 'Settings', icon: 'settings' }
      ]
    }
  ];

  const ORDER_STATUS_LABELS = {
    pending: 'Order Placed',
    confirmed: 'Order Confirmed',
    processing: 'Packed & Processing',
    shipped: 'Shipped',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled'
  };

  function notifStatusClass(st) {
    const k = String(st || '').toLowerCase();
    if (k === 'delivered' || k === 'verified' || k === 'cod_collected') return 'ok';
    if (k === 'cancelled' || k === 'rejected' || k === 'refunded') return 'bad';
    if (k === 'processing' || k === 'shipped' || k === 'out_for_delivery' || k === 'confirmed') return 'info';
    if (k === 'pending' || k === 'submitted' || k === 'cod_pending') return 'warn';
    return '';
  }

  function extractOrderMeta(n) {
    if (!n || typeof n !== 'object') return { orderId: '', orderNumber: '', status: '', statusLabel: '' };
    const p = n.payload && typeof n.payload === 'object' ? n.payload : {};
    const rawOid = n.order_id || p.order_id || '';
    const orderId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(rawOid)) ? String(rawOid) : '';
    const txtMatch = (String(n.title || '') + ' ' + String(n.body || '')).match(/\b(VDH-\d{4}-\d{4,})\b/i);
    const orderNumber = String(n.order_number || p.order_number || (txtMatch ? txtMatch[1] : '') || '').trim();
    const status = String(n.order_status || p.status || '').trim().toLowerCase();
    const statusLabel = (p.status_label && String(p.status_label).trim())
      || ORDER_STATUS_LABELS[status]
      || '';
    return { orderId, orderNumber, status, statusLabel };
  }

  function renderNotifMetaHtml(meta) {
    if (!meta || (!meta.orderNumber && !meta.statusLabel)) return '';
    let h = '<div class="notif-meta-row">';
    if (meta.orderNumber) {
      h += `<span class="notif-order-chip">Order ${esc(meta.orderNumber)}</span>`;
    }
    if (meta.statusLabel) {
      h += `<span class="notif-status-chip ${notifStatusClass(meta.status)}">${esc(meta.statusLabel)}</span>`;
    }
    h += '</div>';
    return h;
  }

  async function updateNavBadges() {
    if (!API) return;
    const r = await API.get('/api/admin/badges');
    if (!r.ok || !r.data) return;
    const counts = r.data;
    document.querySelectorAll('[data-badge-key]').forEach(el => {
      const val = Number(counts[el.dataset.badgeKey] || 0);
      el.textContent = val > 99 ? '99+' : String(val);
      el.style.display = val > 0 ? '' : 'none';
    });
    const dot = document.getElementById('topbarNotifCount');
    if (dot) {
      const u = Number(counts.unreadNotifs || 0);
      dot.textContent = u > 99 ? '99+' : String(u);
      dot.style.display = u > 0 ? 'flex' : 'none';
    }
  }

  let toastContainer = null;
  const shownAdminToastIds = new Set();
  function toast(message, type = 'default', opts = {}) {
    if (opts.id && shownAdminToastIds.has(opts.id)) return;
    if (opts.id) shownAdminToastIds.add(opts.id);
    if (!toastContainer) {
      toastContainer = document.createElement('div');
      toastContainer.className = 'toast-stack';
      toastContainer.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastContainer);
    }
    const t = document.createElement('div');
    t.className = `toast ${type}` + (opts.href ? ' clickable' : '');
    t.setAttribute('role', 'status');
    const ico = type === 'success' ? 'check-circle' : type === 'danger' ? 'alert-triangle' : type === 'warning' ? 'bell' : 'info';
    const metaHtml = renderNotifMetaHtml({
      orderNumber: String(opts.orderNumber || '').trim(),
      status: String(opts.status || '').trim().toLowerCase(),
      statusLabel: String(opts.statusLabel || '').trim() || ORDER_STATUS_LABELS[String(opts.status || '').trim().toLowerCase()] || ''
    });
    t.innerHTML = `${icon(ico, 'lucide-sm')}<div style="flex:1;min-width:0">${metaHtml}${opts.title ? `<div class="toast-title">${esc(opts.title)}</div>` : ''}<div class="toast-msg">${esc(message)}</div></div>`;
    if (opts.href) {
      t.addEventListener('click', () => { window.location.href = opts.href; });
    }
    toastContainer.appendChild(t);
    const ms = opts.duration || 4200;
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 260);
    }, ms);
  }

  // Drawer helpers
  let drawerOverlay, drawerPanel;
  function ensureDrawer() {
    if (!drawerOverlay) {
      drawerOverlay = document.createElement('div');
      drawerOverlay.className = 'drawer-overlay';
      drawerOverlay.addEventListener('click', closeDrawer);
      drawerPanel = document.createElement('aside');
      drawerPanel.className = 'drawer-panel';
      drawerPanel.setAttribute('role', 'dialog');
      drawerPanel.setAttribute('aria-modal', 'true');
      document.body.append(drawerOverlay, drawerPanel);
    }
  }
  function openDrawer({ title, subtitle = '', body = '', footer = '', onMount }) {
    ensureDrawer();
    drawerPanel.innerHTML = `
      <div class="drawer-head">
        <div>
          <div class="drawer-title">${esc(title)}</div>
          ${subtitle ? `<div class="drawer-sub">${esc(subtitle)}</div>` : ''}
        </div>
        <button class="btn btn-ghost btn-icon" id="drawerCloseBtn" aria-label="Close panel">${icon('x')}</button>
      </div>
      <div class="drawer-body">${body}</div>
      ${footer ? `<div class="drawer-foot">${footer}</div>` : ''}
    `;
    drawerPanel.querySelector('#drawerCloseBtn').addEventListener('click', closeDrawer);
    requestAnimationFrame(() => {
      drawerOverlay.classList.add('open');
      drawerPanel.classList.add('open');
    });
    if (typeof onMount === 'function') onMount(drawerPanel);
  }
  function closeDrawer() {
    if (!drawerOverlay) return;
    drawerOverlay.classList.remove('open');
    drawerPanel.classList.remove('open');
  }

  // Modal helpers
  let modalOverlay;
  function ensureModal() {
    if (!modalOverlay) {
      modalOverlay = document.createElement('div');
      modalOverlay.className = 'modal-overlay';
      modalOverlay.addEventListener('click', (e) => {
        if (e.target === modalOverlay) closeModal();
      });
      document.body.appendChild(modalOverlay);
    }
  }
  function openModal({ title, body = '', footer = '', large = false, onMount }) {
    ensureModal();
    modalOverlay.innerHTML = `
      <div class="modal-box ${large ? 'lg' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head">
          <div class="modal-title">${esc(title)}</div>
          <button class="btn btn-ghost btn-icon" id="modalCloseBtn" aria-label="Close modal">${icon('x')}</button>
        </div>
        <div class="modal-body">${body}</div>
        ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
      </div>
    `;
    modalOverlay.querySelector('#modalCloseBtn').addEventListener('click', closeModal);
    requestAnimationFrame(() => modalOverlay.classList.add('open'));
    if (typeof onMount === 'function') onMount(modalOverlay.querySelector('.modal-box'));
  }
  function closeModal() {
    if (modalOverlay) modalOverlay.classList.remove('open');
  }

  function confirmAction({ title, message, confirmText = 'Confirm', danger = false, onConfirm }) {
    openModal({
      title,
      body: `<p style="font-size:0.88rem;color:var(--ink-700);line-height:1.6">${esc(message)}</p>`,
      footer: `
        <button class="btn btn-secondary btn-sm" id="cfmCancel">Cancel</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm" id="cfmOk">${esc(confirmText)}</button>
      `,
      onMount(box) {
        box.querySelector('#cfmCancel').addEventListener('click', closeModal);
        box.querySelector('#cfmOk').addEventListener('click', () => {
          closeModal();
          if (onConfirm) onConfirm();
        });
      }
    });
  }

  function exportCSV(filename, headers, rows) {
    const cleanCell = (v) => {
      let s = String(v == null ? '' : v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      s = s.replace(/"/g, '""');
      return /[",\n\r]/.test(s) ? `"${s}"` : s;
    };
    const csv = [headers.map(cleanCell).join(','), ...rows.map(r => r.map(cleanCell).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Exported ${filename}`, 'success');
  }

  // Honest Backend Setup Screen (NO fabricated data ever displayed)
  function renderBackendRequired(el, moduleName, errMsg) {
    if (!el) return;
    el.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${esc(moduleName)}</h1>
          <p class="page-subtitle">Awaiting Supabase &amp; Cloudflare Pages Functions connection.</p>
        </div>
      </div>
      <div class="card card-pad">
        <div class="notice gold mb-16">
          ${icon('shield', 'lucide-sm')}
          <span><strong>Live Backend Required — Zero Fabricated Data Displayed:</strong> ${esc(errMsg || 'Supabase credentials are not configured in this environment yet.')}</span>
        </div>
        <h3 class="card-title mb-16">Setup Checklist to Activate Real Data</h3>
        <ol style="padding-left:20px;list-style:decimal;display:flex;flex-direction:column;gap:8px;font-size:0.86rem;color:var(--ink-700);line-height:1.55">
          <li>Create your Supabase project and run migrations <code>0001</code> through <code>0006</code> in order under <code>supabase/migrations/</code>.</li>
          <li>Seed your real storefront catalog with <code>supabase/seed/catalog_seed.sql</code> (verify stock &amp; pack sizes first).</li>
          <li>Create your owner account in Supabase Auth and insert one row into <code>public.admin_users</code> with <code>role = 'owner'</code>.</li>
          <li>Configure <code>SUPABASE_URL</code>, <code>SUPABASE_PUBLISHABLE_KEY</code>, and encrypted <code>SUPABASE_SECRET_KEY</code> (or legacy <code>SUPABASE_ANON_KEY</code> / <code>SUPABASE_SERVICE_ROLE_KEY</code>) in Cloudflare Pages (or <code>.dev.vars</code> locally) and run <code>npm run dev</code> (<code>wrangler pages dev dist</code>).</li>
          <li>Sign in through <a class="link-accent" href="${routeHref('login')}">/admin/login/</a> using your real admin credentials.</li>
        </ol>
      </div>
    `;
  }

  // Command Palette (Ctrl+K) — page jump navigation
  let cmdOverlay;
  function openCommandPalette() {
    if (!cmdOverlay) {
      cmdOverlay = document.createElement('div');
      cmdOverlay.className = 'cmd-overlay';
      cmdOverlay.innerHTML = `
        <div class="cmd-box" role="dialog" aria-modal="true" aria-label="Quick navigation">
          <div class="cmd-input-wrap">
            ${icon('search')}
            <input type="text" id="cmdSearchInput" placeholder="Jump to any admin route..." autocomplete="off">
            <button class="btn btn-ghost btn-xs" id="cmdCloseBtn">ESC</button>
          </div>
          <div class="cmd-results" id="cmdResults"></div>
        </div>
      `;
      document.body.appendChild(cmdOverlay);
      cmdOverlay.addEventListener('click', (e) => { if (e.target === cmdOverlay) closeCommandPalette(); });
      cmdOverlay.querySelector('#cmdCloseBtn').addEventListener('click', closeCommandPalette);
      cmdOverlay.querySelector('#cmdSearchInput').addEventListener('input', (e) => renderCmdResults(e.target.value));
    }
    cmdOverlay.classList.add('open');
    const inp = cmdOverlay.querySelector('#cmdSearchInput');
    inp.value = '';
    renderCmdResults('');
    setTimeout(() => inp.focus(), 40);
  }
  function closeCommandPalette() { if (cmdOverlay) cmdOverlay.classList.remove('open'); }
  function renderCmdResults(query) {
    const q = (query || '').trim().toLowerCase();
    const pages = NAV_GROUPS.flatMap(g => g.items).filter(p => !q || p.label.toLowerCase().includes(q) || p.route.includes(q));
    cmdOverlay.querySelector('#cmdResults').innerHTML = pages.length
      ? `<div class="cmd-group-lbl">Admin Pages</div>` + pages.map(p =>
          `<a class="cmd-item" href="${routeHref(p.route)}">${icon(p.icon, 'lucide-sm')}<span>${esc(p.label)}</span><span class="cmd-meta">/admin/${p.route}</span></a>`
        ).join('')
      : `<div class="empty-state"><p>No matching routes.</p></div>`;
  }

  let currentAdmin = null;
  let currentConfigured = false;

  async function initShell({ route, title, breadcrumb = [] }) {
    document.body.classList.add('admin-body');
    try {
      if (localStorage.getItem('vadhanyaSidebarCollapsed') === '1') {
        document.body.classList.add('sidebar-collapsed');
      }
    } catch (_) {}

    // Real server-side session verification (never localStorage)
    const session = API ? await API.getSession(true) : { configured: false, authenticated: false };
    currentConfigured = session.configured;
    if (session.configured && !session.authenticated) {
      const reason = session.forbidden ? '?reason=forbidden' : '';
      window.location.replace(routeHref('login') + reason);
      return null;
    }
    currentAdmin = session.admin || null;
    const displayName = currentAdmin ? currentAdmin.display_name : 'Not Signed In';
    const displayRole = currentAdmin ? titleLabel(currentAdmin.role) : 'Backend Not Connected';
    const displayEmail = currentAdmin ? currentAdmin.email : '';
    const initials = currentAdmin
      ? displayName.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
      : '—';

    const navHtml = NAV_GROUPS.map(g => `
      <div class="nav-group">
        <div class="nav-group-label">${esc(g.label)}</div>
        ${g.items.map(it => {
          const active = it.route === route ? 'active' : '';
          const badgeHtml = it.badgeKey ? `<span class="nav-badge ${it.badgeDanger ? 'danger' : ''}" data-badge-key="${it.badgeKey}" style="display:none">0</span>` : '';
          return `<a class="nav-item ${active}" href="${routeHref(it.route)}" title="${esc(it.label)}">
            ${icon(it.icon)}
            <span class="nav-label">${esc(it.label)}</span>
            ${badgeHtml}
          </a>`;
        }).join('')}
      </div>
    `).join('');

    const crumbs = [`<a href="${routeHref('dashboard')}">Admin</a>`, ...breadcrumb.map(b => `<span>${esc(b)}</span>`), `<span style="color:var(--forest-800)">${esc(title)}</span>`]
      .join(`<span>${icon('chevron-right', 'lucide-sm', 12)}</span>`);

    const root = document.getElementById('adminApp');
    const pageContentEl = document.getElementById('pageContent');
    const initialContent = pageContentEl ? pageContentEl.outerHTML : '<div id="pageContent"></div>';

    root.innerHTML = `
      <div class="admin-shell">
        <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
        <aside class="admin-sidebar" id="adminSidebar" aria-label="Admin navigation">
          <div class="sidebar-brand">
            <a class="brand-link" href="${routeHref('dashboard')}">
              <div class="brand-mark">${brandEmblem(22)}</div>
              <div class="brand-text">
                <span class="brand-name">Vadhanya</span>
                <span class="brand-sub">Organic Admin</span>
              </div>
            </a>
            <button class="sidebar-collapse-btn" id="sidebarCollapseBtn" title="Toggle sidebar" aria-label="Toggle sidebar">${icon('chevron-left', 'lucide-sm')}</button>
            <button class="sidebar-close-mobile" id="sidebarCloseMobile" aria-label="Close menu">${icon('x')}</button>
          </div>
          <nav class="sidebar-nav">${navHtml}</nav>
          <div class="sidebar-footer">
            <div class="sidebar-demo-pill" style="${currentConfigured ? 'background:rgba(94,169,98,0.16);border-color:rgba(94,169,98,0.35);color:#cfead1' : ''}">
              ${icon(currentConfigured ? 'shield' : 'alert-triangle', 'lucide-sm')}
              <span>${currentConfigured ? 'Supabase Live' : 'Setup Pending'}</span>
            </div>
            <a class="sidebar-store-link" href="${storefrontHref()}" target="_blank" rel="noopener">
              ${icon('store', 'lucide-sm')}
              <span>View Storefront</span>
              ${icon('external-link', 'lucide-sm', 13)}
            </a>
            <div class="sidebar-user">
              <div class="sidebar-user-avatar">${esc(initials)}</div>
              <div class="sidebar-user-info">
                <div class="sidebar-user-name">${esc(displayName)}</div>
                <div class="sidebar-user-role">${esc(displayRole)}</div>
              </div>
              <button class="sidebar-logout-btn" id="sidebarLogoutBtn" title="Sign out" aria-label="Sign out">${icon('log-out', 'lucide-sm')}</button>
            </div>
          </div>
        </aside>

        <div class="admin-main">
          <header class="admin-topbar">
            <div class="topbar-left">
              <button class="mobile-menu-btn" id="mobileMenuBtn" aria-label="Open menu">${icon('menu')}</button>
              <div class="topbar-crumb">
                <div class="topbar-breadcrumb">${crumbs}</div>
                <div class="topbar-page-title">${esc(title)}</div>
              </div>
            </div>
            <div class="topbar-right">
              <button class="topbar-search-btn" id="globalSearchBtn" type="button" aria-label="Quick navigation">
                ${icon('search', 'lucide-sm')}
                <span>Jump to page...</span>
                <kbd>Ctrl K</kbd>
              </button>
              ${currentConfigured
                ? `<span class="badge badge-success" style="height:30px;padding:0 11px"><span class="badge-dot"></span>Live</span>`
                : `<span class="demo-chip"><span class="demo-chip-dot"></span>Not Connected</span>`
              }
              <div class="popover-wrap">
                <button type="button" class="topbar-icon-btn" id="notifMenuBtn" aria-label="Notifications" aria-expanded="false" aria-haspopup="menu">
                  ${icon('bell')}
                  <span class="topbar-dot-badge" id="topbarNotifCount" style="display:none">0</span>
                </button>
                <div class="popover-menu" id="notifPopover" role="menu" aria-label="Admin notifications">
                  <div class="popover-head">
                    <span><span class="notif-live-dot" id="adminNotifLiveDot" title="Realtime status"></span>Notifications</span>
                    <button type="button" class="btn btn-ghost btn-xs" id="adminNotifMarkAllBtn">Mark all read</button>
                  </div>
                  <div class="admin-notif-pushbar">
                    <span>Mobile Push Alerts</span>
                    <button type="button" class="btn btn-sage btn-xs" id="adminPushManageBtn">Manage / Enable</button>
                  </div>
                  <div class="admin-notif-list" id="adminNotifList">
                    <div class="empty-state" style="padding:20px"><p>Loading notifications...</p></div>
                  </div>
                  <div class="admin-notif-foot">
                    <a class="link-accent" href="${routeHref('notifications')}">Open Notification Center →</a>
                  </div>
                </div>
              </div>
              <div class="popover-wrap">
                <button class="topbar-avatar-btn" id="profileMenuBtn" aria-label="Admin profile menu">
                  <span class="topbar-avatar-circle">${esc(initials)}</span>
                  <span class="topbar-avatar-label">${esc(displayRole)}</span>
                  ${icon('chevron-down', 'lucide-sm', 14)}
                </button>
                <div class="popover-menu sm" id="profilePopover">
                  <div class="popover-head" style="flex-direction:column;align-items:flex-start;gap:2px">
                    <span style="font-size:0.84rem">${esc(displayName)}</span>
                    <span style="font-size:0.7rem;color:var(--ink-400);font-weight:400">${esc(displayEmail || 'Configure Supabase env')}</span>
                  </div>
                  <a class="popover-item" href="${routeHref('settings')}">${icon('settings', 'lucide-sm')}Store Settings</a>
                  <a class="popover-item" href="${storefrontHref()}" target="_blank" rel="noopener">${icon('store', 'lucide-sm')}Customer Website</a>
                  <div class="popover-sep"></div>
                  <button class="popover-item danger" id="popLogoutBtn">${icon('log-out', 'lucide-sm')}Sign Out</button>
                </div>
              </div>
            </div>
          </header>

          <main class="admin-content">
            ${initialContent}
          </main>
        </div>
      </div>
    `;

    // Sidebar controls
    const sidebar = document.getElementById('adminSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    const closeMobile = () => { sidebar.classList.remove('mobile-open'); backdrop.classList.remove('open'); };
    document.getElementById('mobileMenuBtn').addEventListener('click', () => {
      sidebar.classList.add('mobile-open'); backdrop.classList.add('open');
    });
    document.getElementById('sidebarCloseMobile').addEventListener('click', closeMobile);
    backdrop.addEventListener('click', closeMobile);
    document.getElementById('sidebarCollapseBtn').addEventListener('click', () => {
      document.body.classList.toggle('sidebar-collapsed');
      try { localStorage.setItem('vadhanyaSidebarCollapsed', document.body.classList.contains('sidebar-collapsed') ? '1' : '0'); } catch (_) {}
    });

    document.getElementById('globalSearchBtn').addEventListener('click', openCommandPalette);
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCommandPalette(); }
      else if (e.key === 'Escape') {
        closeCommandPalette(); closeDrawer(); closeModal();
        document.querySelectorAll('.popover-menu.open').forEach(p => p.classList.remove('open'));
        const nb = document.getElementById('notifMenuBtn');
        if (nb) nb.setAttribute('aria-expanded', 'false');
      }
    });

    const profPop = document.getElementById('profilePopover');
    const notifPop = document.getElementById('notifPopover');
    const notifBtn = document.getElementById('notifMenuBtn');
    document.getElementById('profileMenuBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      notifPop.classList.remove('open');
      notifBtn.setAttribute('aria-expanded', 'false');
      profPop.classList.toggle('open');
    });
    function positionAdminNotifPopover() {
      if (!notifPop || !notifBtn || !notifPop.classList.contains('open')) return;
      if (window.innerWidth <= 680) {
        const rect = notifBtn.getBoundingClientRect();
        const topPx = Math.max(52, Math.min(window.innerHeight - 160, Math.ceil(rect.bottom + 8)));
        notifPop.style.top = topPx + 'px';
        notifPop.style.maxHeight = Math.max(180, window.innerHeight - topPx - 14) + 'px';
      } else {
        notifPop.style.top = '';
        notifPop.style.maxHeight = '';
      }
    }

    notifBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      profPop.classList.remove('open');
      const isOpen = notifPop.classList.toggle('open');
      notifBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (isOpen) {
        renderAdminNotifDropdown();
        positionAdminNotifPopover();
      }
    });
    window.addEventListener('resize', positionAdminNotifPopover);
    window.addEventListener('scroll', positionAdminNotifPopover, { passive: true });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.popover-wrap')) {
        profPop.classList.remove('open');
        notifPop.classList.remove('open');
        notifBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Admin Notifications Dropdown + Realtime Subscription
    let adminNotifs = [];
    let adminRtClient = null;

    function updateAdminLiveDot(state) {
      const dot = document.getElementById('adminNotifLiveDot');
      if (!dot) return;
      dot.classList.remove('live', 'reconnecting');
      if (state === 'live') { dot.classList.add('live'); dot.title = 'Realtime connected'; }
      else if (state === 'reconnecting' || state === 'connecting') { dot.classList.add('reconnecting'); dot.title = 'Reconnecting...'; }
      else dot.title = 'Realtime disconnected';
    }

    function notifHrefFor(n) {
      const meta = extractOrderMeta(n);
      const oid = meta.orderId || n.order_id || (n.payload && n.payload.order_id) || '';
      if (n.link_route === 'orders' && oid) {
        return `${routeHref('orders')}?order=${encodeURIComponent(oid)}`;
      }
      return n.link_route ? routeHref(n.link_route) : routeHref('notifications');
    }

    function renderAdminNotifDropdown() {
      const list = document.getElementById('adminNotifList');
      const unread = adminNotifs.filter(n => !n.is_read).length;
      const dot = document.getElementById('topbarNotifCount');
      if (dot) {
        dot.textContent = unread > 99 ? '99+' : String(unread);
        dot.style.display = unread > 0 ? 'flex' : 'none';
      }
      document.querySelectorAll('[data-badge-key="unreadNotifs"]').forEach(el => {
        el.textContent = unread > 99 ? '99+' : String(unread);
        el.style.display = unread > 0 ? '' : 'none';
      });
      if (!list) return;
      if (!adminNotifs.length) {
        list.innerHTML = `<div class="empty-state" style="padding:20px"><p>No notifications yet. New orders appear here live.</p></div>`;
        return;
      }
      list.innerHTML = adminNotifs.slice(0, 15).map(n => {
        const meta = extractOrderMeta(n);
        return `
        <button type="button" class="admin-notif-item ${n.is_read ? 'read' : 'unread'}" data-anid="${esc(n.id)}" data-ahref="${esc(notifHrefFor(n))}">
          ${renderNotifMetaHtml(meta)}
          <span class="admin-notif-title">${esc(n.title)}</span>
          <span class="admin-notif-body">${esc(n.body)}</span>
          <span class="admin-notif-time">${esc(fmtDate(n.created_at))}</span>
        </button>
      `; }).join('');
      list.querySelectorAll('.admin-notif-item').forEach(itemBtn => {
        itemBtn.addEventListener('click', async () => {
          const nid = itemBtn.dataset.anid;
          const href = itemBtn.dataset.ahref;
          if (nid) {
            await API.post('/api/admin/notifications/mark-read', { id: nid, is_read: true }).catch(() => {});
            adminNotifs = adminNotifs.map(x => x.id === nid ? { ...x, is_read: true } : x);
            renderAdminNotifDropdown();
          }
          window.location.href = href;
        });
      });
    }

    async function fetchAdminNotifications() {
      if (!API || !currentConfigured) return;
      const reqStartedAt = Date.now();
      const r = await API.get('/api/admin/notifications');
      if (!r.ok || !Array.isArray(r.data?.items)) return;
      const incomingIds = new Set(r.data.items.map(it => it && it.id));
      const liveKeep = adminNotifs.filter(n => {
        if (!n || !n.id || incomingIds.has(n.id)) return false;
        const ts = new Date(n.created_at || 0).getTime();
        return Number.isFinite(ts) && ts >= reqStartedAt - 1500;
      });
      adminNotifs = [...liveKeep, ...r.data.items];
      if (adminRtClient) adminRtClient.seedSeen(adminNotifs);
      renderAdminNotifDropdown();
    }

    document.getElementById('adminNotifMarkAllBtn').addEventListener('click', async () => {
      const btn = document.getElementById('adminNotifMarkAllBtn');
      if (btn) btn.disabled = true;
      const r = await API.post('/api/admin/notifications/mark-read', {});
      if (btn) btn.disabled = false;
      if (!r.ok) {
        toast(r.error || 'Could not mark notifications read.', 'danger');
        return;
      }
      adminNotifs = adminNotifs.map(n => ({ ...n, is_read: true }));
      renderAdminNotifDropdown();
      updateNavBadges();
      window.dispatchEvent(new CustomEvent('vadhanya:notification-sync'));
    });

    function loadAdminPushScript() {
      return new Promise((resolve) => {
        if (window.VadhanyaPush) { resolve(true); return; }
        const existing = document.querySelector('script[data-vdn-push]');
        if (existing) {
          existing.addEventListener('load', () => resolve(Boolean(window.VadhanyaPush)));
          existing.addEventListener('error', () => resolve(false));
          return;
        }
        const s = document.createElement('script');
        s.src = isFile ? '../../push-client.js' : '/push-client.js';
        s.dataset.vdnPush = '1';
        s.onload = () => resolve(Boolean(window.VadhanyaPush));
        s.onerror = () => resolve(false);
        document.head.appendChild(s);
      });
    }

    async function openAdminPushModal() {
      const ok = await loadAdminPushScript();
      if (ok && window.VadhanyaPush) window.VadhanyaPush.openManageModal('admin');
      else toast('Could not load Web Push helper.', 'danger');
    }

    const pushBtn = document.getElementById('adminPushManageBtn');
    if (pushBtn) {
      pushBtn.addEventListener('click', () => {
        if (notifPop) notifPop.classList.remove('open');
        openAdminPushModal();
      });
    }

    if (global.VadhanyaUI) global.VadhanyaUI.openPushModal = openAdminPushModal;

    if (!isFile && ('Notification' in window) && Notification.permission === 'granted') {
      loadAdminPushScript().then(ok => {
        if (ok && window.VadhanyaPush && window.VadhanyaPush.syncExistingSubscription) {
          window.VadhanyaPush.syncExistingSubscription('admin');
        }
      });
    }

    function loadAdminRealtimeScript() {
      return new Promise((resolve) => {
        if (window.VadhanyaRealtime) { resolve(true); return; }
        const existing = document.querySelector('script[data-vdn-rt]');
        if (existing) {
          existing.addEventListener('load', () => resolve(Boolean(window.VadhanyaRealtime)));
          existing.addEventListener('error', () => resolve(false));
          return;
        }
        const s = document.createElement('script');
        s.src = isFile ? '../../realtime.js' : '/realtime.js';
        s.dataset.vdnRt = '1';
        s.onload = () => resolve(Boolean(window.VadhanyaRealtime));
        s.onerror = () => resolve(false);
        document.head.appendChild(s);
      });
    }

    function destroyAdminRealtime() {
      if (adminRtClient) {
        adminRtClient.destroy();
        adminRtClient = null;
      }
      updateAdminLiveDot('offline');
    }

    function consumeAdminWelcome() {
      const urlParams = new URLSearchParams(window.location.search);
      const fromUrl = urlParams.get('welcome') === '1';
      let fromStorage = null;
      try {
        const raw = sessionStorage.getItem('vadhanyaAdminWelcome');
        if (raw) {
          fromStorage = JSON.parse(raw);
          sessionStorage.removeItem('vadhanyaAdminWelcome');
        }
      } catch (_) {}
      if (fromUrl) {
        urlParams.delete('welcome');
        const qs = urlParams.toString();
        try {
          window.history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
        } catch (_) {}
      }
      if (!fromUrl && !fromStorage) return;
      const role = (currentAdmin && currentAdmin.role) || (fromStorage && fromStorage.role) || '';
      const msg = role === 'owner'
        ? `Signed in as Owner (${currentAdmin?.display_name || 'Vadhanya Owner'}).`
        : 'Your admin workspace is ready.';
      toast(msg, 'success', {
        id: 'admin-welcome',
        title: 'Welcome back, Vadhanya Admin!',
        duration: 5500
      });
    }

    const handleLogout = async () => {
      destroyAdminRealtime();
      try {
        if (window.VadhanyaPush && typeof window.VadhanyaPush.disable === 'function') {
          await Promise.race([
            window.VadhanyaPush.disable('admin'),
            new Promise(r => setTimeout(r, 1800))
          ]);
        }
      } catch (_) {}
      try { sessionStorage.removeItem('vadhanyaAdminWelcome'); } catch (_) {}
      if (API) await API.logout();
      window.location.href = routeHref('login');
    };
    document.getElementById('sidebarLogoutBtn').addEventListener('click', handleLogout);
    document.getElementById('popLogoutBtn').addEventListener('click', handleLogout);

    if (currentConfigured) {
      updateNavBadges();
      consumeAdminWelcome();
      fetchAdminNotifications().then(async () => {
        if (!currentAdmin?.user_id || isFile) return;
        const ok = await loadAdminRealtimeScript();
        if (!ok || !window.VadhanyaRealtime || adminRtClient) return;
        adminRtClient = window.VadhanyaRealtime.createRealtimeClient({
          scope: 'admin',
          userId: currentAdmin.user_id,
          onStatus: updateAdminLiveDot,
          onSync: () => {
            fetchAdminNotifications();
            updateNavBadges();
            window.dispatchEvent(new CustomEvent('vadhanya:notification-sync'));
          },
          onInsert: (rec) => {
            // Defense-in-depth PII strip for inventory_staff (parity with server sanitizeAdminNotifs)
            if (currentAdmin.role === 'inventory_staff' && rec.payload && ('customer_name' in rec.payload || 'payment_reference' in rec.payload)) {
              const { customer_name: _omitName, payment_reference: _omitRef, ...safePayload } = rec.payload;
              rec = { ...rec, payload: safePayload };
            }
            const meta = extractOrderMeta(rec);
            rec = {
              ...rec,
              order_id: meta.orderId || rec.order_id || null,
              order_number: meta.orderNumber || null,
              order_status: meta.status || null
            };
            adminNotifs = [rec, ...adminNotifs.filter(n => n.id !== rec.id)];
            renderAdminNotifDropdown();
            updateNavBadges();
            window.dispatchEvent(new CustomEvent('vadhanya:notification', { detail: rec }));
            toast(rec.body || 'Check notifications for details.', rec.severity === 'danger' ? 'danger' : rec.severity === 'warning' ? 'warning' : 'success', {
              id: 'admin-notif-' + rec.id,
              title: rec.title || 'New Store Alert',
              orderNumber: meta.orderNumber,
              status: meta.status,
              statusLabel: meta.statusLabel,
              href: notifHrefFor(rec),
              duration: 7000
            });
          },
          onUpdate: (rec) => {
            if (currentAdmin.role === 'inventory_staff' && rec.payload && ('customer_name' in rec.payload || 'payment_reference' in rec.payload)) {
              const { customer_name: _omitName, payment_reference: _omitRef, ...safePayload } = rec.payload;
              rec = { ...rec, payload: safePayload };
            }
            adminNotifs = adminNotifs.map(n => {
              if (n.id !== rec.id) return n;
              const merged = { ...n, ...rec };
              const meta = extractOrderMeta(merged);
              return {
                ...merged,
                order_id: meta.orderId || merged.order_id || null,
                order_number: meta.orderNumber || merged.order_number || null,
                order_status: meta.status || merged.order_status || null
              };
            });
            renderAdminNotifDropdown();
            updateNavBadges();
            window.dispatchEvent(new CustomEvent('vadhanya:notification-update', { detail: rec }));
          },
          onSessionExpired: () => {
            destroyAdminRealtime();
            window.location.replace(routeHref('login') + '?reason=expired');
          }
        });
        if (adminNotifs.length) adminRtClient.seedSeen(adminNotifs);
      });
    }

    return {
      container: document.getElementById('pageContent'),
      configured: currentConfigured,
      admin: currentAdmin
    };
  }

  function refocus(id, caret) {
    const el = document.getElementById(id);
    if (!el) return;
    el.focus();
    const pos = typeof caret === 'number' ? caret : el.value.length;
    try { el.setSelectionRange(pos, pos); } catch (_) {}
  }

  global.VadhanyaUI = {
    initShell,
    renderBackendRequired,
    routeHref,
    storefrontHref,
    resolveAssetUrl,
    esc,
    fmtINR,
    fmtDate,
    titleLabel,
    statusBadge,
    prodThumb,
    catIcon,
    toneBgStyle,
    animateCount,
    updateNavBadges,
    extractOrderMeta,
    renderNotifMetaHtml,
    openDrawer,
    closeDrawer,
    openModal,
    closeModal,
    confirmAction,
    toast,
    exportCSV,
    openCommandPalette,
    refocus
  };
})(window);
