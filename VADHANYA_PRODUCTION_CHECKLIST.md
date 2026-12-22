# VADHANYA ORGANIC FARM — PRODUCTION LAUNCH CHECKLIST

Complete every item before promoting the live site to customers.

---

## 1. Automated Code & Build Checks

- [ ] `npm run check` passes (`ALL STATIC PRE-DEPLOYMENT CHECKS PASSED.`).
- [ ] `npm run build` succeeds and stages allowlisted files into `dist/`.
- [ ] No secrets, `.env`, `.dev.vars`, `.sql`, `.md`, `wrangler.toml`, `functions/`, `scripts/`, or `supabase/` appear in `dist/`.
- [ ] `git status` is clean of untracked secrets or temporary files.

## 2. Supabase Configuration (Manual)

- [ ] Migrations `0001` through `0006` executed in exact order on the production Supabase project.
- [ ] `supabase/seed/catalog_seed.sql` executed (or real catalog entered manually).
- [ ] All read-only checks in [`VADHANYA_DATABASE_VERIFICATION.md`](VADHANYA_DATABASE_VERIFICATION.md) pass (RLS on all 16 tables, RPCs restricted to `service_role`, `search_path` pinned, Realtime enabled on 3 tables, 2 Storage buckets configured).
- [ ] Real Owner account created in Supabase Auth + active row inserted in `public.admin_users` (`role = 'owner'`).
- [ ] Auth Site URL and Redirect URLs include production domain + `/api/auth/oauth/callback`.
- [ ] *(Optional)* Google OAuth provider enabled in Supabase Auth + Google Cloud Console.
- [ ] Real product inventory counts entered in **Admin → Inventory** (seeded stock starts at `0`).
- [ ] Verify pack sizes, prices, and MRPs on all 19 seeded SKUs (especially sachet spice items marked `verify weight` in seed).
- [ ] Manual UPI QR uploaded (`store-assets`) and real UPI ID + Payee Name saved in **Admin → Settings → UPI & COD Payments** before toggling Manual UPI ON.

## 3. Cloudflare Pages & Security Configuration (Manual)

- [ ] Repository connected to Cloudflare Pages with Build command `npm run build`, output directory `dist`, Framework preset `None`.
- [ ] Root `functions/` directory preserved (never moved into `dist/`).
- [ ] `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and encrypted `SUPABASE_SECRET_KEY` configured for Production (and Preview if used).
- [ ] `ALLOWED_ORIGINS` set if serving from a custom domain (e.g. `https://vadhanya.com,https://www.vadhanya.com`).
- [ ] Verify `_routes.json` is active in `dist/` so static files do not burn Worker invocations.
- [ ] Configure **Cloudflare WAF Rate Limiting** (free tier) covering:
  - `POST /api/orders`
  - `POST /api/orders/payment-reference`
  - `POST /api/orders/track`
  - `POST /api/auth/login`
  - `POST /api/auth/customer-login`
  - `POST /api/auth/customer-signup`
  - `POST /api/store/validate-coupon`
  - `POST /api/store/reviews`
- [ ] *(Recommended)* Enable **Cloudflare Turnstile** (free) on public forms before heavy marketing.

## 4. Live Functional Smoke Tests (Post-Deploy, Manual)

- [ ] `/` loads cleanly with zero console errors or CSP violations.
- [ ] Confirm `/supabase/migrations/0001_initial_schema.sql`, `/.dev.vars`, and `/VADHANYA_ENVIRONMENT_SETUP.md` return `404`.
- [ ] Confirm `/admin/dashboard/` returns `302` to `/admin/login/` when signed out.
- [ ] Confirm `GET /api/store/products` returns active catalog with `Cache-Control: no-store` and no `cost_inr`.
- [ ] Sign up / sign in as customer (email + Google OAuth if enabled); verify welcome toast & notification bell.
- [ ] Place a test **COD** order (with and without a coupon); verify server-calculated totals and stock decrement.
- [ ] Test **Guest Order Tracking** on `/track-order.html` (`order_number` + `phone`); confirm zero PII exposed and masked UTR.
- [ ] Test **Admin Dashboard** order transition (`pending → confirmed → ... → delivered` and `cancelled` with atomic restock).
- [ ] Test **Manual UPI** flow (place order, submit UTR, reject UTR, resubmit UTR, verify as `owner`/`order_manager`).
- [ ] Test **Verified-Buyer Review** submission on a delivered product, verify it waits in `pending`, approve in **Admin → Reviews**, confirm it renders on the product page.
- [ ] Test **Newsletter** signup in footer; verify row appears in `public.newsletter_subscribers`.
- [ ] Test **Product image upload** (`webp`/`png`/`jpeg` ≤ 2 MB); confirm SVG/oversized files are rejected and storefront updates.
- [ ] Test **RBAC** with non-owner roles (`order_manager`, `inventory_staff`, `support`) if staff accounts are used.
- [ ] Verify mobile layout (`375px`), tablet (`768px`), and desktop (`1280px+`) across key storefront and admin pages.
- [ ] Cancel/clean up test orders (and verify stock is restored).

## 5. Pending Optional Enhancements (Not Required for Launch)

- [ ] Contact form backed by a new `contact_messages` table + Turnstile (or a free transactional email provider key if email delivery is desired).
- [ ] Self-service password reset flow via Supabase Auth email recovery link.
- [ ] Server-side `idempotency_key` column on `public.orders` for retry-safe checkout.
- [ ] Dynamic search overlay reading live `window.vadhanyaCatalog.items` (currently searches static 18-product list).
- [ ] Extract inline storefront `<script>` blocks and `onclick` attributes to remove `'unsafe-inline'` from CSP.
- [ ] Schedule weekly manual DB/CSV backups (Supabase Free tier does not include automated PITR).
- [ ] Add `robots.txt` and `sitemap.xml` with your final canonical production domain for SEO.
