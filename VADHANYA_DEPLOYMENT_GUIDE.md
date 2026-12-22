# VADHANYA ORGANIC FARM — CLOUDFLARE PAGES DEPLOYMENT GUIDE

Target hosting cost: **₹0/month** on Cloudflare Pages Free + Supabase Free (within free-tier quotas).

---

## 1. Repository Layout Verified for Cloudflare Pages

```text
/
├── functions/              # Compiled automatically as Cloudflare Pages Functions (SERVER-ONLY)
│   ├── _lib/supabase.js    # Shared helper (auth, cookies, CSRF, body cap, Supabase REST/RPC)
│   ├── admin/_middleware.js# Edge guard for all /admin/* HTML routes
│   └── api/                # 22 serverless API route handlers
├── admin/                  # 15 admin HTML pages + css/ + js/ (copied to dist/admin/)
├── assets/                 # 42 media files (copied to dist/assets/)
├── scripts/                # build-pages.mjs & check-all.mjs (excluded from dist/)
├── supabase/               # migrations/ (0001–0006) & seed/ (excluded from dist/)
├── dist/                   # Generated static output directory (gitignored)
├── _headers                # Security & cache headers (copied to dist/)
├── _redirects              # /admin redirects (copied to dist/)
├── _routes.json            # Functions invocation routing (copied to dist/)
├── package.json
└── wrangler.toml
```

> **Critical Rule:** `functions/` **must remain at the repository root** — never move it into `dist/`. Cloudflare Pages deploys static assets from `dist/` and automatically compiles server-side Functions from root `/functions/`.

---

## 2. Routing & Free-Tier Quota Optimization (`_routes.json`)

[`_routes.json`](_routes.json) restricts Function invocations strictly to dynamic paths:

```json
{
  "version": 1,
  "include": ["/api/*", "/admin", "/admin/*"],
  "exclude": ["/admin/css/*", "/admin/js/*"]
}
```

- All storefront HTML, CSS, JS, images, and videos serve directly from Cloudflare's static CDN with **zero** Function invocations.
- `/admin/css/*` and `/admin/js/*` serve directly from CDN.
- `/api/*` invokes API handlers and `/admin` + `/admin/*` invokes `functions/admin/_middleware.js`.

---

## 3. Pre-Deployment Gate

Run locally before every deployment:

```bash
npm run check
npm run build
```

Confirm:
- `ALL STATIC PRE-DEPLOYMENT CHECKS PASSED.`
- `dist/` contains zero `.sql`, `.md`, `.env`, `.dev.vars`, `wrangler.toml`, `functions/`, `scripts/`, `supabase/`, or `demo-data.js`.
- `git status` shows no uncommitted secrets or accidental edits.

---

## 4. Option A: Git-Connected Cloudflare Pages Deployment (Recommended)

1. Push repository to GitHub (confirm `.dev.vars`, `.env`, `.wrangler/`, and `dist/` are **not** tracked):
   ```bash
   git status
   git push origin main
   ```
2. Open Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Select the repository and configure:
   - **Framework preset:** `None`
   - **Root directory:** `/` (default)
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Compatibility date:** `2026-01-01` (matches `wrangler.toml`)
4. Configure **Environment Variables** for **both Production and Preview**:
   - `SUPABASE_URL` (Plaintext)
   - `SUPABASE_PUBLISHABLE_KEY` (Plaintext, `sb_publishable_...`)
   - `SUPABASE_SECRET_KEY` (**Encrypted Secret**, `sb_secret_...`)
   - `ALLOWED_ORIGINS` *(optional, comma-separated, e.g., `https://vadhanya-organic-farm.pages.dev,https://yourdomain.com`)*
5. Trigger deployment and verify the live `*.pages.dev` URL.

> **Important Note on Preview Deployments:** Never point untrusted preview branches at production secrets unless intended. Use a separate Supabase staging project for Preview env vars when possible.

---

## 5. Option B: Direct Wrangler CLI Deployment

1. Authenticate Wrangler (never commit tokens):
   ```bash
   npx --yes wrangler@4.176.0 login
   ```
2. Set encrypted secrets on the Pages project (one-time or on rotation):
   ```bash
   npx --yes wrangler@4.176.0 pages secret put SUPABASE_SECRET_KEY --project-name=vadhanya-organic-farm
   ```
   Configure `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Cloudflare Dashboard (or as encrypted secrets/vars).
3. Build and deploy:
   ```bash
   npm run check && npm run deploy
   ```

---

## 6. Post-Deployment Smoke Test

Test these manually on the deployed HTTPS URL:

1. `GET /` — Homepage loads, video/images load, zero CSP console violations.
2. `GET /api/store/products` — Returns JSON `{ configured: true, items: [...] }` with `Cache-Control: no-store`.
3. `GET /api/store/payment-config` — Returns live settings; `upi_enabled` stays `false` until owner configures UPI ID + QR.
4. `GET /admin/dashboard/` (signed out) — Returns `302` redirect to `/admin/login/`.
5. `GET /supabase/migrations/0001_initial_schema.sql` — Returns `404` (must **never** be public).
6. `GET /VADHANYA_ENVIRONMENT_SETUP.md` — Returns `404`.
7. `GET /.dev.vars` — Returns `404`.
8. Check response headers on `/` and `/api/store/products`: `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`.
9. Test customer signup/login, placing a test COD order (then cancel it in Admin to verify atomic restock), guest tracking on `/track-order.html`, and coupon validation.

---

## 7. Rollback Strategy

- **Application Rollback (Zero Downtime):** Cloudflare Dashboard → **Workers & Pages** → `vadhanya-organic-farm` → **Deployments** → select prior green deployment → **Rollback to this deployment**.
- **Database Rollback:** All migrations (`0001`–`0006`) are strictly additive (zero `DROP TABLE`/`TRUNCATE`/`DELETE`). Never run destructive rollbacks against live customer/order data. If a bug occurs in application code or RPC logic, roll back the Cloudflare deployment first and patch forward with a new additive SQL migration.
- **Secret Rotation:** Rotate `SUPABASE_SECRET_KEY` in Supabase Dashboard → Settings → API Keys, update Cloudflare Pages encrypted secret, and redeploy (Cloudflare Pages picks up updated secrets on next deployment).

---

## 8. Backup Procedure (Supabase Free Tier)

Supabase Free tier does **not** include automated Point-in-Time Recovery (PITR) or long-term managed backups.

- **Manual Logical Backups (Recommended Weekly):**
  - Export CSVs from **Admin → Reports** (`orders`, `payments`, `inventory`, `customers`) and store encrypted offline.
  - Use `pg_dump` (with a temporary DB password via Supabase Dashboard → Settings → Database) into an encrypted private location (never commit dumps to Git).
- **Storage Assets:** Keep original product images & QR files backed up locally/offline.

---

## 9. Free-Tier Limits & Operational Caveats (Honest Estimate: ₹0/month within limits)

| Service | Free-Tier Constraint | Operational Impact |
|---|---|---|
| **Cloudflare Pages** | Unlimited static bandwidth/requests (fair use); 500 builds/month | Storefront static files cost ₹0 and never hit Worker quotas thanks to `_routes.json` |
| **Cloudflare Pages Functions** | 100,000 requests/day, 10 ms CPU/request | Applies only to `/api/*` and `/admin/*` HTML |
| **Cloudflare WAF** | Limited custom/rate-limit rules on free plan | Add rate limiting rule for auth/order/UTR endpoints |
| **Supabase Free DB** | 500 MB database, pauses after ~7 days of inactivity | **Important:** Free projects auto-pause when idle; visit Admin or run a lightweight read check periodically |
| **Supabase Storage** | 1 GB storage, 2 GB/5 GB egress (varies by plan terms) | 2 MB upload limit enforced; compress product images to WebP |
| **Supabase Auth** | 50,000 MAUs (free tier) | Plenty for small-to-medium store; built-in SMTP has low rate limits for confirmation emails |
| **Supabase Realtime** | 200 concurrent connections, 2M messages/month | WebSocket closes cleanly on `pagehide` / logout |

> **Cost Summary:** ₹0/month recurring hosting cost while within Cloudflare Free and Supabase Free quotas. Custom domain registration (if purchased separately) is optional; `*.pages.dev` is free. Always verify current provider quota pages before high-traffic promotions.
