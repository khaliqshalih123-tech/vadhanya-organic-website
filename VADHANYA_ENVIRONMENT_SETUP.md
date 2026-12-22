# VADHANYA ORGANIC FARM — ENVIRONMENT SETUP GUIDE

> **Security Rule:** Never commit `.dev.vars`, `.env`, or any `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) to GitHub, and never paste real secrets into chat, tickets, or screenshots.

---

## 1. Required Environment Variables

| Variable Name | Visibility | Where to Obtain | Local Config | Production Config |
|---|---|---|---|---|
| `SUPABASE_URL` | Public URL (`https://hzxeymnqolglmsgzkjra.supabase.co`) | Supabase Dashboard → **Settings** → **API Keys** / Project URL | `.dev.vars` (gitignored) | Cloudflare Pages → **Settings** → **Environment variables** (Production & Preview) |
| `SUPABASE_PUBLISHABLE_KEY` | Public publishable key (`sb_publishable_...`) | Supabase Dashboard → **Settings** → **API Keys** → Publishable key | `.dev.vars` (gitignored) | Cloudflare Pages → **Settings** → **Environment variables** (Production & Preview) |
| `SUPABASE_SECRET_KEY` | **SECRET (server-only)** (`sb_secret_...`) | Supabase Dashboard → **Settings** → **API Keys** → Secret key | `.dev.vars` (gitignored) | Cloudflare Pages → **Settings** → **Environment variables** → **Encrypt** (Secret) |
| `ALLOWED_ORIGINS` *(optional)* | Comma-separated origins | Custom domain + Pages URL (e.g., `https://vadhanya.com,https://www.vadhanya.com`) | `.dev.vars` (optional) | Cloudflare Pages → **Settings** → **Environment variables** |

> **Backward-Compatible Fallbacks:** Legacy JWT variable names `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` remain supported by [`functions/_lib/supabase.js`](functions/_lib/supabase.js) as fallbacks if the new key variables are unset.
> **Header Safety Rule:** New opaque `sb_publishable_...` and `sb_secret_...` keys are sent strictly in the `apikey` header — **never** as `Authorization: Bearer`. `Authorization: Bearer` is reserved strictly for user session JWTs (or legacy JWT `service_role` keys). Swapped or placeholder keys keep `isConfigured()` returning `false` and fail closed (`HTTP 503`).

---

## 2. Local `.dev.vars` Setup

Create or edit the gitignored `.dev.vars` file at the repository root (copied from `.env.example`):

```ini
SUPABASE_URL=https://hzxeymnqolglmsgzkjra.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
# ALLOWED_ORIGINS=http://127.0.0.1:8788,http://localhost:8788
```

Verify `.gitignore` excludes `.dev.vars`, `.env`, `.env.*`, `.wrangler/`, and `dist/`.

---

## 3. Supabase Database & Auth Setup (Exact Sequence)

> **Important:** Before executing SQL on any existing Supabase project, inspect **Table Editor** / **SQL Editor** first and take a backup. Never reset, drop, or truncate live data. All six migrations are designed to be additive/idempotent, **but always review before running on an already-migrated DB.**

Run these **7 files in exact order** via Supabase Dashboard → **SQL Editor** (recommended region: Mumbai `ap-south-1`):

1. `supabase/migrations/0001_initial_schema.sql` — Creates 16 tables, indexes, triggers, `order_number_seq`, and safe default `store_settings` (`cod_enabled: true`, `upi_enabled: false`, free shipping ≥ ₹599, flat ₹49, Agaram 10%).
2. `supabase/migrations/0002_rls_and_rpcs.sql` — Enables RLS on all 16 tables, creates role-scoped policies, enforces column-level `customers` self-update protection, creates 5 atomic transactional RPCs, and revokes `EXECUTE` from `public, anon, authenticated`.
3. `supabase/migrations/0003_storage_buckets.sql` — Creates `product-images` & `store-assets` buckets (public read, admin write, 2 MB limit, `image/webp`, `image/jpeg`, `image/png`).
4. `supabase/migrations/0004_realtime_notifications_and_grants.sql` — Adds recipient-scoped persistent notifications, unique idempotency index, Realtime publication membership, `service_role` least-privilege grants (revoking `UPDATE`/`DELETE` on `inventory_movements` and `order_status_history`), and role-scoped PII-free admin notifications.
5. `supabase/migrations/0005_order_tracking_realtime.sql` — Adds customer `SELECT` policy on `order_status_history`, SELECT-only grants for `authenticated`, and adds `orders` & `order_status_history` to `supabase_realtime`.
6. `supabase/migrations/0006_security_hardening.sql` — Hardens `adjust_inventory_atomic` and `create_order_atomic` (duplicate-line aggregation, deadlock-safe ascending `product_id` lock ordering, PIN/email checks, guarded stock decrement), sets `OWNER TO postgres` + `search_path = pg_catalog, public, pg_temp` on all 8 repo `SECURITY DEFINER` functions, and locks down the 5 business RPCs to `service_role` only.
7. `supabase/seed/catalog_seed.sql` — Seeds 4 real categories and 19 storefront products with `quantity_on_hand = 0` (zero fake orders or sales).

After running migrations, verify manually using [`VADHANYA_DATABASE_VERIFICATION.md`](VADHANYA_DATABASE_VERIFICATION.md).

### Auth & Google OAuth Setup

1. Supabase Dashboard → **Authentication** → **Providers** → **Email**: Confirm Email/Password is enabled.
2. **Site URL & Redirect URLs**: Add your production origin (e.g., `https://vadhanya-organic-farm.pages.dev` or custom domain) and `/api/auth/oauth/callback` redirect URL (plus `http://127.0.0.1:8788/api/auth/oauth/callback` for local testing).
3. **Google OAuth *(optional)*:** Enable Google in Supabase Auth → Providers → Google, configure Google Cloud OAuth 2.0 Web Client with Supabase's callback URL (`https://<PROJECT_REF>.supabase.co/auth/v1/callback`). The app uses server-side PKCE via `/api/auth/oauth/start` and `/api/auth/oauth/callback`, storing the verifier in HttpOnly cookie `vadhanya_oauth_pkce` (10 min expiry). Google login **never** auto-creates or elevates an admin account.

### Provision Your Owner Admin Account

Public admin registration is permanently disabled.

1. Supabase Dashboard → **Authentication** → **Users** → **Add user** (enable **Auto Confirm User**).
2. Copy the created user's UUID and insert into `public.admin_users`:
   ```sql
   insert into public.admin_users (user_id, email, display_name, role, is_active)
   values ('<USER_UUID>', '<YOUR_REAL_ADMIN_EMAIL>', '<YOUR_NAME>', 'owner', true);
   ```
3. Allowed roles: `owner`, `order_manager`, `inventory_staff`, `support`.

---

## 4. Application Feature Overview

- **Storefront (18 HTML pages):** Home, About, Our Story, All Products, 3 Category Pages, 5 Dedicated Product Pages, Spice Template, Dynamic `product.html`, `login.html`, `orders.html`, `track-order.html`, `404.html`.
- **Checkout & Coupons:** Server-verified totals, COD & Manual UPI only, dynamic coupon validation (`POST /api/store/validate-coupon` + server-checked in `POST /api/orders` + atomic locking in `create_order_atomic`).
- **Guest & Authenticated Order Tracking:** `track-order.html` supports both authenticated live Realtime tracking (`?order=<uuid>`) and privacy-safe guest lookup (`POST /api/orders/track`, zero PII, masked UTR). Both support late/post-rejection UTR submission (`POST /api/orders/payment-reference`).
- **Verified-Buyer Reviews:** `store-reviews.js` loads published reviews (`GET /api/store/reviews`) and lets signed-in customers with a **delivered** order submit one review (`POST /api/store/reviews`), queued as `pending` for admin moderation.
- **Newsletter:** Real Supabase storage (`POST /api/newsletter`) with uniform response (anti-enumeration).
- **Contact Links:** Storefront footer uses direct `mailto:` and WhatsApp links (no fake email form; see [`VADHANYA_PRODUCTION_CHECKLIST.md`](VADHANYA_PRODUCTION_CHECKLIST.md) for optional future contact inbox setup).
- **Admin Dashboard (15 HTML pages / 14 page modules):** Edge-protected via `functions/admin/_middleware.js` with strict RBAC and PII masking for `inventory_staff`.

---

## 5. Local Development Commands

```bash
# 1. Run full static syntax, route, link, casing, secret, CSP, and dist/ checks
npm run check

# 2. Build allowlisted static output into ./dist (includes _routes.json, excludes secrets/SQL/docs)
npm run build

# 3. Start Cloudflare Pages + Functions locally (reads .dev.vars & root functions/)
npm run dev
```

Local URLs:
- Storefront: `http://127.0.0.1:8788/`
- Customer Login: `http://127.0.0.1:8788/login.html`
- Track Order (Guest & Live): `http://127.0.0.1:8788/track-order.html`
- Admin Login: `http://127.0.0.1:8788/admin/login/`

---

## 6. Post-Launch Free-Tier Hardening

- Configure **Cloudflare WAF Rate Limiting** (free tier allows limited rules; prioritize auth & checkout paths: `/api/orders`, `/api/orders/payment-reference`, `/api/orders/track`, `/api/auth/login`, `/api/auth/customer-login`, `/api/auth/customer-signup`, `/api/store/validate-coupon`, `/api/store/reviews`).
- Optionally add **Cloudflare Turnstile** (free) on guest checkout, UTR submission, guest tracking, newsletter, and auth forms.
- Configure real inventory counts and Manual UPI ID + QR code inside **Admin → Settings → UPI & COD Payments** before enabling Manual UPI (COD works immediately).
- Optionally add a **Contact Form** backed by a new `contact_messages` table + Turnstile (requires explicit DB migration approval).
