/* /admin/login — Real Supabase Admin Authentication (Server-Verified Roles)
   - NO public admin registration
   - NO demo auto-fill credentials
   - NO localStorage authorization trust */
(function () {
  const { icon, brandEmblem } = window.VadhanyaIcons;
  const API = window.VadhanyaAPI;
  const UI = window.VadhanyaUI;

  document.body.classList.add('admin-body');
  const root = document.getElementById('loginApp');
  const params = new URLSearchParams(window.location.search);
  const reason = params.get('reason') || '';

  const reasonMessages = {
    expired: 'Your admin session expired. Please sign in again.',
    forbidden: 'Access denied: that account is not authorized as a Vadhanya administrator.',
    setup: 'Admin backend is not configured yet. Connect Supabase & Cloudflare environment variables before signing in.'
  };

  root.innerHTML = `
    <div class="login-shell">
      <section class="login-visual" aria-label="Vadhanya Organic Admin brand panel">
        <div class="login-ring r1"></div>
        <div class="login-ring r2"></div>
        <svg class="login-seal" viewBox="0 0 120 120" aria-hidden="true">
          <defs>
            <path id="sealCircle" d="M 60,60 m -44,0 a 44,44 0 1,1 88,0 a 44,44 0 1,1 -88,0"/>
          </defs>
          <text fill="#e4c171" font-size="8.6" font-weight="600" letter-spacing="1.6" font-family="Poppins,sans-serif">
            <textPath href="#sealCircle" textLength="266" lengthAdjust="spacing">PURE ORGANIC • TRADITIONAL • FARM FRESH •</textPath>
          </text>
          <circle cx="60" cy="60" r="26" fill="rgba(228,193,113,0.12)" stroke="rgba(228,193,113,0.5)" stroke-width="1.2"/>
          <path d="M60 72C60 72 48 64 48 53C48 47 53 43 60 43C67 43 72 47 72 53C72 64 60 72 60 72Z" fill="none" stroke="#f8efd8" stroke-width="1.7"/>
          <path d="M60 70V50" stroke="#e4c171" stroke-width="1.5" stroke-linecap="round"/>
        </svg>

        <div class="brand-link" style="position:relative;z-index:2">
          <div class="brand-mark" style="width:46px;height:46px">${brandEmblem(26)}</div>
          <div class="brand-text">
            <span class="brand-name" style="font-size:1.45rem">Vadhanya</span>
            <span class="brand-sub">Organic Farm Admin</span>
          </div>
        </div>

        <div class="login-hero-copy">
          <span class="badge" style="background:rgba(228,193,113,0.16);color:#f2d48b;border:1px solid rgba(228,193,113,0.34)">
            ${icon('shield', 'lucide-sm', 13)} Protected Operations Portal
          </span>
          <h1>Cultivating purity from <em>farm to doorstep.</em></h1>
          <p>Manage real Vadhanya orders, inventory batches, COD &amp; Manual UPI payment verifications, products, and reviews inside a role-protected workspace.</p>
          <div class="login-features">
            <div class="login-feat">
              ${icon('lock', 'lucide-sm')}
              <strong>Server-Verified RBAC</strong>
              <span>HttpOnly cookies + Supabase RLS</span>
            </div>
            <div class="login-feat">
              ${icon('wallet', 'lucide-sm')}
              <strong>COD &amp; Manual UPI</strong>
              <span>Explicit admin payment verification</span>
            </div>
          </div>
        </div>

        <div class="login-visual-foot">
          ${icon('heart-handshake', 'lucide-sm')}
          <span>10% of Vadhanya profits support education via the Agaram Foundation</span>
        </div>
      </section>

      <section class="login-form-side">
        <div class="login-top-back flex-center gap-10">
          <a href="../../login.html" class="btn btn-ghost btn-sm">Customer Login</a>
          <a href="${UI.storefrontHref()}" class="btn btn-secondary btn-sm">
            ${icon('store', 'lucide-sm')} Storefront
          </a>
        </div>

        <div class="login-card">
          <div class="flex-between mb-16">
            <span class="badge badge-forest">${icon('shield', 'lucide-sm', 12)} Restricted Access</span>
            <span style="font-size:0.72rem;color:var(--ink-400)">/admin/login</span>
          </div>
          <h2>Admin Sign In</h2>
          <p class="lead">Authorized administrators only. Roles are verified server-side via Supabase Auth.</p>

          <div class="notice gold mt-18" id="setupNotice" style="display:none">
            ${icon('info', 'lucide-sm')}
            <span id="setupNoticeText"></span>
          </div>

          <form id="loginForm" class="form-stack mt-18" novalidate>
            <div class="login-error ${reason && reason !== 'setup' ? 'show' : ''}" id="loginError">
              ${icon('alert-triangle', 'lucide-sm')}
              <span id="loginErrorText">${UI.esc(reason && reason !== 'setup' ? (reasonMessages[reason] || '') : '')}</span>
            </div>

            <div class="field">
              <label class="field-label" for="adminEmail">Administrator Email</label>
              <input class="input" type="email" id="adminEmail" placeholder="you@vadhanya.com" autocomplete="username" required>
            </div>

            <div class="field">
              <label class="field-label" for="adminPassword">Password</label>
              <div class="pw-wrap">
                <input class="input" type="password" id="adminPassword" placeholder="Enter your password" autocomplete="current-password" required>
                <button type="button" class="pw-eye" id="togglePwBtn" aria-label="Show or hide password">${icon('eye', 'lucide-sm')}</button>
              </div>
            </div>

            <button type="submit" class="btn btn-primary" id="loginSubmitBtn" style="width:100%;height:44px;margin-top:4px">
              ${icon('shield', 'lucide-sm')}
              <span>Sign In to Admin Panel</span>
            </button>

            <div style="display:flex;align-items:center;gap:10px;color:var(--ink-400);font-size:0.74rem;margin:6px 0 2px">
              <span style="flex:1;height:1px;background:var(--cream-300)"></span>
              <span>or</span>
              <span style="flex:1;height:1px;background:var(--cream-300)"></span>
            </div>

            <button type="button" class="btn btn-secondary" id="adminGoogleBtn" style="width:100%;height:42px;gap:8px">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              <span>Continue with Google</span>
            </button>
          </form>

          <p style="font-size:0.73rem;color:var(--ink-400);text-align:center;margin-top:20px;line-height:1.5">
            Public admin registration is permanently disabled. Google or email sign-in only works for accounts pre-authorized in Supabase <code>admin_users</code>.
          </p>
        </div>
      </section>
    </div>
  `;

  const emailEl = document.getElementById('adminEmail');
  const pwEl = document.getElementById('adminPassword');
  const errBox = document.getElementById('loginError');
  const errText = document.getElementById('loginErrorText');
  const setupBox = document.getElementById('setupNotice');
  const setupText = document.getElementById('setupNoticeText');
  const googleBtn = document.getElementById('adminGoogleBtn');

  const oauthErrorMessages = {
    google_disabled: 'Google Sign-In is not enabled in Supabase Auth yet. Enable Google under Authentication → Providers in Supabase Dashboard, or sign in with email and password.',
    access_denied: 'Google sign-in was cancelled.',
    exchange_failed: 'Google sign-in could not be completed. Please try again.',
    server_error: 'Unable to verify admin authorization right now (database or connectivity error). Please try again shortly.',
    setup: reasonMessages.setup
  };

  const oauthError = params.get('oauth_error') || '';
  if (oauthError) {
    errText.textContent = oauthErrorMessages[oauthError] || 'Google sign-in failed. Please try again.';
    errBox.classList.add('show');
    params.delete('oauth_error');
    const qs = params.toString();
    try { window.history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash); } catch (_) {}
  }

  if (reason === 'setup') {
    setupText.textContent = reasonMessages.setup;
    setupBox.style.display = 'flex';
  }

  document.getElementById('togglePwBtn').addEventListener('click', () => {
    const isPw = pwEl.type === 'password';
    pwEl.type = isPw ? 'text' : 'password';
    document.getElementById('togglePwBtn').innerHTML = icon(isPw ? 'eye-off' : 'eye', 'lucide-sm');
  });

  let googleReady = null;
  if (window.location.protocol !== 'file:') {
    fetch('/api/auth/oauth/providers', { credentials: 'same-origin' })
      .then(r => r.json().catch(() => null))
      .then(d => { if (d && d.configured) googleReady = Boolean(d.google_enabled); })
      .catch(() => {});
  }

  googleBtn.addEventListener('click', () => {
    errBox.classList.remove('show');
    if (window.location.protocol === 'file:') {
      errText.textContent = 'Run with Cloudflare Pages Functions (npm run dev) to use Google Sign-In.';
      errBox.classList.add('show');
      return;
    }
    if (googleReady === false) {
      errText.textContent = oauthErrorMessages.google_disabled;
      errBox.classList.add('show');
      return;
    }
    googleBtn.disabled = true;
    googleBtn.querySelector('span').textContent = 'Redirecting to Google...';
    window.location.href = '/api/auth/oauth/start?flow=admin';
  });

  // Check if already authenticated with a valid server session
  (async () => {
    const s = await API.getSession(true);
    if (s.authenticated) {
      window.location.replace(UI.routeHref('dashboard'));
      return;
    }
    if (!s.configured) {
      setupText.textContent = 'Backend API not connected yet. Run with Cloudflare Pages Functions (npm run dev / wrangler pages dev dist) and configure SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY (or legacy SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY) in .dev.vars or Cloudflare Dashboard.';
      setupBox.style.display = 'flex';
      return;
    }
    if (s.forbidden && !oauthError) {
      errText.textContent = reasonMessages.forbidden;
      errBox.classList.add('show');
    }
  })();

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = emailEl.value.trim();
    const pw = pwEl.value;
    errBox.classList.remove('show');

    if (!email || !email.includes('@')) {
      errText.textContent = 'Please enter a valid administrator email address.';
      errBox.classList.add('show');
      emailEl.focus();
      return;
    }
    if (pw.length < 6) {
      errText.textContent = 'Please enter your password (minimum 6 characters).';
      errBox.classList.add('show');
      pwEl.focus();
      return;
    }

    const btn = document.getElementById('loginSubmitBtn');
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `${icon('refresh-cw', 'lucide-sm')}<span>Verifying credentials & role...</span>`;

    const res = await API.post('/api/auth/login', { email, password: pw });
    if (!res.ok || !res.data?.ok) {
      errText.textContent = res.error || 'Sign-in failed. Check your credentials and backend configuration.';
      errBox.classList.add('show');
      btn.disabled = false;
      btn.innerHTML = orig;
      return;
    }

    try {
      sessionStorage.setItem('vadhanyaAdminWelcome', JSON.stringify({
        role: res.data.admin?.role || '',
        name: res.data.admin?.display_name || '',
        at: Date.now()
      }));
    } catch (_) {}

    window.location.href = UI.routeHref('dashboard');
  });
})();
