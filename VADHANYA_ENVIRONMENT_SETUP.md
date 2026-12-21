# VADHANYA ORGANIC FARM — ENVIRONMENT SETUP GUIDE

> **Security Rule:** Never commit `.dev.vars`, `.env`, or any `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) to GitHub, and never paste secrets into chat or screenshots.

---

## 1. Required Environment Variables

| Variable Name | Visibility | Where to Obtain | Where to Configure Locally | Where to Configure in Production |
|---|---|---|---|---|
| `SUPABASE_URL` | Public URL (`https://hzxeymnqolglmsgzkjra.supabase.co`) | Supabase Dashboard → **Settings** → **API Keys** / Project URL | `.dev.vars` (gitignored) | Cloudflare Pages → **Settings** → **Environment variables** (Production & Preview) |
| `SUPABASE_PUBLISHABLE_KEY` | Public publishable key (`sb_publishable_...`) | Supabase Dashboard → **Settings** → **API Keys** → Publishable key | `.dev.vars` (gitignored) | Cloudflare Pages → **Settings** → **Environment variables** (Production & Preview) |
| `SUPABASE_SECRET_KEY` | **SECRET (server-only!)** (`sb_secret_...`) | Supabase Dashboard → **Settings** → **API Keys** → Secret key | `.dev.vars` (gitignored) | Cloudflare Pages → **Settings** → **Environment variables** → **Encrypt** (Secret) |
| `ALLOWED_ORIGINS` *(optional)* | Comma-separated origins | Your custom domain + Pages URL (e.g., `https://vadhanya.com,https://www.vadhanya.com`) | `.dev.vars` (optional) | Cloudflare Pages → **Settings** → **Environment variables** |

> **Dashboard Note:** Supabase uses **Settings → API Keys** (there is no separate **Settings → API** page).
> **Backward-Compatible Fallbacks:** Legacy JWT variable names `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` remain supported as fallbacks if the new variables above are not set (Supabase deprecates legacy JWT keys in early 2027).
> **Header Safety Rule:** New opaque `sb_publishable_...` and `sb_secret_...` keys are sent strictly in the `apikey` header — **never** as `Authorization: Bearer`. `Authorization: Bearer` is used only for actual user session JWTs (or legacy JWT `service_role` keys). Key-prefix validation in [`functions/_lib/supabase.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/_lib/supabase.js) rejects swapped publishable/secret keys and fails closed (`HTTP 503`).

---

## 2. Local `.dev.vars` Setup

A **gitignored** [`.dev.vars`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/.dev.vars) template has already been created at the repository root (matching [`.env.example`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/.env.example)) with your Supabase project URL and blank key slots.

1. Open `.dev.vars` locally in your editor.
2. Fill in the two keys from **Supabase Dashboard → Settings → API Keys** (no quotes needed unless values contain spaces):
   ```ini
   SUPABASE_URL=https://hzxeymnqolglmsgzkjra.supabase.co
   SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   SUPABASE_SECRET_KEY=sb_secret_...
   ```
3. **Fail-closed safeguard:** Leaving keys blank, containing placeholders (`YOUR_...`, `<...>`), using invalid formats, or swapping `sb_publishable_` / `sb_secret_` keeps `isConfigured()` returning `false` so API routes safely return HTTP `503` instead of calling Supabase with bad credentials.
4. Confirm `.gitignore` still contains `.dev.vars`, `.env`, `.env.*`, and `dist/`.

---

## 3. Supabase Project & Database Setup (Exact Sequence)

> **Before running SQL:** Verify whether tables already exist in your Supabase project's **Table Editor** / **SQL Editor** first. Never run destructive resets on an existing database. All six migration files are idempotent (`if not exists`, `drop trigger if exists`, `drop policy if exists`, zero `drop table`) so re-running them is safe.

1. Open your Supabase project (`https://hzxeymnqolglmsgzkjra.supabase.co`) in `https://supabase.com/dashboard` (recommended region: **Mumbai `ap-south-1`** for lowest latency in India).
2. Open **SQL Editor** and run these **7 files in exact order**:
   1. [`supabase/migrations/0001_initial_schema.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0001_initial_schema.sql) — Creates 16 tables, indexes, triggers, sequence, and safe default `store_settings` (`upi_enabled: false`, empty `upi_id`, COD enabled).
   2. [`supabase/migrations/0002_rls_and_rpcs.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql) — Enables RLS on all 16 tables, creates role-scoped policies, enforces `customers` column-level self-update protection (`H-06`), creates all 5 atomic transactional RPCs, and revokes `EXECUTE` from `public, anon, authenticated`.
   3. [`supabase/migrations/0003_storage_buckets.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0003_storage_buckets.sql) — Creates `product-images` & `store-assets` buckets (public read, admin write, 2 MB limit, `webp/jpeg/png`).
   4. [`supabase/migrations/0004_realtime_notifications_and_grants.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0004_realtime_notifications_and_grants.sql) — Adds recipient-scoped persistent notifications, idempotency keys, Realtime publication membership, and least-privilege grants.
   5. [`supabase/migrations/0005_order_tracking_realtime.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0005_order_tracking_realtime.sql) — Adds customer order status history SELECT policy and Realtime publication membership for live order tracking.
   6. [`supabase/migrations/0006_security_hardening.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0006_security_hardening.sql) — Hardens `adjust_inventory_atomic`, `create_order_atomic` (duplicate-line stock aggregation & deadlock-safe locking), and `SECURITY DEFINER` `search_path`/ownership/grants.
   7. [`supabase/seed/catalog_seed.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/seed/catalog_seed.sql) — Seeds the 4 real categories & 19 real products (stock initialized to `0`; zero fake orders/sales).
3. **Verify Auth Settings** in Supabase Dashboard → **Authentication** → **Providers** → **Email**:
   - Confirm Email/Password is enabled.
   - Configure Site URL and Redirect URLs once your Cloudflare domain is live.
4. **Provision Your Real Owner Admin Account** (public admin registration is permanently disabled):
   - In Supabase Dashboard → **Authentication** → **Users** → **Add user** → create your real admin email + strong password (check **Auto Confirm User**).
   - Copy the created user's **UUID** and run in **SQL Editor**:
     ```sql
     insert into public.admin_users (user_id, email, display_name, role, is_active)
     values ('<USER_UUID>', '<YOUR_REAL_ADMIN_EMAIL>', '<YOUR_NAME>', 'owner', true);
     ```
5. **Configure Real Stock & Manual UPI Details** after signing in at `/admin/login/`:
   - Update actual inventory counts in **Admin → Inventory**.
   - Upload your real UPI QR image and enter your real UPI ID + payee name in **Admin → Settings → UPI & COD Payments**, then enable Manual UPI when ready. (COD works immediately.)

---

## 4. Local Development & Testing Commands

```bash
# 1. Run static syntax, asset casing, UPI, and secret checks
npm run check

# 2. Stage public files into ./dist (excludes SQL, docs, .dev.vars, demo-data.js, JDK)
npm run build

# 3. Run Cloudflare Pages + Pages Functions locally (reads .dev.vars & functions/ from root)
npm run dev
```

Open:
- Storefront: `http://127.0.0.1:8788/`
- Customer Login: `http://127.0.0.1:8788/login.html`
- Admin Login: `http://127.0.0.1:8788/admin/login/`

---

## 5. GitHub & Cloudflare Pages Production Setup

1. **Verify secrets are ignored before pushing** (confirm `.dev.vars`, `.env`, and `dist/` are NOT staged!):
   ```bash
   git init
   git status
   git add .
   git commit -m "Initial Vadhanya Organic Farm production setup"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USER>/<YOUR_REPO>.git
   git push -u origin main
   ```
3. **Connect to Cloudflare Pages** (Zero-cost free tier):
   - Go to `https://dash.cloudflare.com` → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
   - Select your GitHub repository.
   - **Build settings:**
     - **Framework preset:** `None`
     - **Root directory:** `/` (leave default)
     - **Build command:** `npm run build`
     - **Build output directory:** `dist`
     - *(Cloudflare Pages automatically detects and compiles `/functions` from the repository root.)*
   - **Environment variables (Production & Preview):**
     - `SUPABASE_URL` (Plaintext: `https://hzxeymnqolglmsgzkjra.supabase.co`)
     - `SUPABASE_PUBLISHABLE_KEY` (Plaintext: `sb_publishable_...`)
     - `SUPABASE_SECRET_KEY` (**Encrypted / Secret!** `sb_secret_...`)
     - `ALLOWED_ORIGINS` (optional, e.g., `https://vadhanya.com,https://www.vadhanya.com`)
4. **Or deploy via Wrangler CLI** (after signing in locally with `npx wrangler login`):
   ```bash
   npm run deploy
   ```
   *(Ensure Cloudflare Pages secrets are set first via Dashboard or `npx wrangler pages secret put SUPABASE_SECRET_KEY --project-name=vadhanya-organic-farm`.)*

---

## 6. Recommended Free-Tier Production Hardening (Post-Launch)

- Enable **Cloudflare WAF Rate Limiting** (free rule) on `POST /api/orders`, `POST /api/orders/payment-reference`, `POST /api/auth/login`, `POST /api/auth/customer-login`, and `POST /api/auth/customer-signup` (`H-09`).
- Add **Cloudflare Turnstile** (free) on guest checkout, UTR submission, and customer signup/login forms.
- Verify **no public access** to SQL files or audit markdown (already guaranteed by the `dist/` allowlist build!).
- Add a **standalone Order Tracking & Late-UTR page** (`track-order.html`, `H-11`) before promoting Manual UPI heavily.
