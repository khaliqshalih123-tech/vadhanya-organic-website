# VADHANYA ORGANIC FARM — APPLICATION SECURITY AUDIT

Last updated: December 2026 (automated static + manual code review; **no live Supabase penetration test performed**).

---

## 1. Security Architecture Strengths

| Control | Implementation |
|---|---|
| **Zero Browser Secrets** | `SUPABASE_SECRET_KEY` (and legacy `SUPABASE_SERVICE_ROLE_KEY`) read strictly inside server-side Cloudflare Pages Functions (`functions/`). |
| **Safe Supabase Key Headers** | `functions/_lib/supabase.js` sends opaque `sb_publishable_` / `sb_secret_` strictly in `apikey`, never `Authorization: Bearer`, and rejects swapped/placeholder keys (`HTTP 503`). |
| **Session Cookies** | `HttpOnly; SameSite=Lax` (+ `Secure` on HTTPS), short-lived token TTL capped at 24h, server-side revocation on logout and on unauthorized admin login attempts. |
| **CSRF / Origin Protection** | `checkSameOrigin()` enforces `Origin`, `Sec-Fetch-Site`, and `Referer` checks on every state-changing API route, with optional `ALLOWED_ORIGINS`. |
| **Server-Verified RBAC** | Every `/admin/*` HTML request hits `functions/admin/_middleware.js`; every `/api/admin/*` call runs `requireAdmin()`, verifying JWT against Supabase Auth and active role in `public.admin_users`. |
| **PII Isolation (`inventory_staff`)** | Customer name, phone, email, address, and UPI UTR are stripped server-side across `/api/admin/orders`, `/api/admin/dashboard`, `/api/admin/reports/orders`, and `0004` notifications. |
| **Authoritative Order Math** | `POST /api/orders` strips all client-supplied prices/discounts/totals/stock; `create_order_atomic()` computes prices, discounts, shipping, and stock strictly in PostgreSQL with sorted `FOR UPDATE` locking. |
| **Manual UPI Safety** | Customer UTR submissions strictly set `payment_status = 'submitted'`; never auto-verified. Verification requires `owner` or `order_manager` via `verify_manual_payment_atomic()`. |
| **Upload Hardening** | `/api/admin/upload` checks role (`owner` for `store-assets`, `owner`/`inventory_staff` for `product-images`), early `Content-Length` cap (`3 MiB`), file size (`2 MiB`), MIME allowlist (`webp/jpeg/png`), magic-byte signatures, UUID-prefixed filenames, and `x-upsert: false`. SVG and executables are rejected. |
| **SQL & RLS Hardening** | RLS enabled on all 16 tables; `customers` self-update restricted by column-level grant + `guard_customer_protected_columns()` trigger; 5 business RPCs locked to `service_role` only; `search_path = pg_catalog, public, pg_temp` + `OWNER TO postgres` on all 8 repo `SECURITY DEFINER` functions (`0006`). |
| **Immutable Ledgers** | `0004` revokes `UPDATE` and `DELETE` on `inventory_movements` and `order_status_history` even from `service_role`. |
| **Edge Headers & CSP** | `_headers` enforces `Content-Security-Policy`, `object-src 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`, and `no-store` / `noindex` on `/api/*` and `/admin/*`. |
| **CSV Formula Injection Protection** | `VadhanyaUI.exportCSV()` prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`. |

---

## 2. Hardening Fixes Applied in This Review

1. **JSON Request Size Caps (`functions/_lib/supabase.js` + APIs):** Added `MAX_JSON_BYTES` (`64 KiB`) and `readJsonResult()` returning `HTTP 413` on oversized payloads across auth (`8 KiB`), newsletter (`2 KiB`), mark-read (`2 KiB`), payment-reference (`4 KiB`), track (`4 KiB`), validate-coupon (`16 KiB`), reviews (`8 KiB`), and orders (`32 KiB`).
2. **Multipart Upload Pre-Check (`functions/api/admin/[[path]].js`):** Rejects `Content-Length > 3 MiB` before invoking `request.formData()`.
3. **Strict Password & Phone Validation (`auth/login.js`, `customer-login.js`, `customer-signup.js`):** Enforces string type, max length `256` (DoS mitigation), full email regex, and strict `PHONE_RAW_RE` on signup (no silent last-10 truncation of arbitrary strings).
4. **OAuth PKCE Hardening (`oauth/start.js`, `oauth/callback.js`):** Requires `pkce.orig` to be present and equal `reqUrl.origin`; validates `pkce.at` timestamp server-side (10-minute window, 60s skew); fails closed to `server_error` on upstream `5xx`/`429` in `start.js`.
5. **Strict Image URL Allowlist (`store/products.js`, `customer/orders.js`):** Tightened `safeImageUrl` / `safeImg` to accept only local `assets/` / `/assets/` or this Supabase project's `product-images` bucket URLs (eliminating arbitrary `https://` image URL pass-through).
6. **Coupon Pre-Validation (`orders.js` + `store/validate-coupon.js`):** Explicit coupons are validated for active status, dates, usage limit, and `min_order_inr` before order placement (preventing silent full-price charges on invalid coupons).
7. **Privacy-Safe Guest Tracking (`orders/track.js`):** Uses `POST` (no phone/order # in URLs), uniform `404` on mismatch (anti-enumeration), zero PII returned, UTR masked to last 4 chars.
8. **Verified-Purchase Review Queue (`store/reviews.js`):** Requires authenticated customer, `delivered` order containing the product, one review per `(customer_id, product_id)`, forces `status = 'pending'`.
9. **Post-Rejection UTR Resubmission & Payments UI (`orders.html`, `track-order.html`, `admin/js/pages/payments.js`):** Fixed client gating to match backend RPC rules (`pending`/`rejected` for resubmission; hide `Reject Reference` on `refunded` payments).
10. **Enforced CSP & `/api/*` Cache Headers (`_headers`):** Promoted CSP from report-only to enforcing mode with `object-src 'none'`; added `no-store` and `noindex, nofollow` on `/api/*`.
11. **Double-Submit Guard (`cart.js`):** Added `orderInFlight` mutex in `placeOrder()`.
12. **Static Security Checks (`scripts/check-all.mjs`):** Added checks for unsafe JS sinks (`eval`, `new Function`, `document.write`), `env` leaks, route handler exports, `_routes.json`/`_headers`/`_redirects` sanity, duplicate HTML IDs, encoding regressions, and `dist/` leak auditing.

---

## 3. Remaining Known Risks & Accepted Trade-offs

| Severity | Finding | Current Mitigation / Recommended Action |
|---|---|---|
| **High (Ops)** | **No app-level rate limiting or Turnstile** on `/api/orders`, `/api/orders/payment-reference`, `/api/orders/track`, `/api/auth/*`, `/api/newsletter`, `/api/store/validate-coupon`, `/api/store/reviews`. | Wrangler currently binds no KV/Durable Object/Turnstile. **Action required before heavy launch:** Configure Cloudflare WAF Rate Limiting rules + optional free Cloudflare Turnstile. |
| **Medium** | **CSP includes `'unsafe-inline'`** in `script-src` and `style-src` because storefront HTML pages contain inline `<script>` blocks and `onclick="..."` handlers. | Enforcing CSP still blocks external unauthorized script origins, `object-src 'none'`, `base-uri`, and frame-jacking. Refactor inline scripts/handlers to external JS files later to remove `'unsafe-inline'`. |
| **Medium** | **Duplicate order submission across network retries** (browser closes/retries after DB commit but before receiving response). | UI uses `orderInFlight` + button disable. Full server-side idempotency requires an additive migration adding `idempotency_key` to `public.orders` (documented in `VADHANYA_DATABASE_VERIFICATION.md`). |
| **Low-Medium** | **Active offers readable via `public_read_active_offers` RLS policy** if `anon` has default PostgREST `SELECT` grant on `public.offers`. | Run the read-only privilege audit in `VADHANYA_DATABASE_VERIFICATION.md`. If coupons should be secret, revoke `SELECT` on `public.offers` from `anon, authenticated` (API uses `service_role`). |
| **Low-Medium** | **Legacy `recipient_user_id IS NULL` notifications** in `0004` RLS policy `notifications_select_own` allow any active admin (including `inventory_staff`) to read legacy broadcast rows if any exist with PII. | API strips `customer_name`/`payment_reference` for `inventory_staff`; newly created rows in `0004`/`0006` are per-admin and PII-free for `inventory_staff`. Verify zero legacy NULL-recipient rows contain PII. |
| **Low** | **Search overlay on 7 storefront pages uses static inline JS product arrays** instead of merging live `window.vadhanyaCatalog.items`. | Functional for the 18 seeded products; new products added in Admin appear on `all-products.html` and category pages, not yet in the header search popup. |
| **Low** | **Old Storage objects are not deleted when replacing product images or UPI QR codes.** | Safe against breaking live URLs; monitor Storage usage against Supabase Free's 1 GB limit and clean unreferenced files manually if needed. |
| **Low** | **Coupon date comparison uses DB session timezone (`UTC` default)** instead of IST (`Asia/Kolkata`). | Affects coupon start/end boundary by 5h 30m around midnight IST. |
| **Low** | **`orders.js` / `dashboard.js` fetch caps (`limit=300` / `limit=500`)** and `analytics.js` PostgREST default cap (`1000`). | Sufficient for initial store scale; add server-side pagination/SQL aggregate RPCs when order volume exceeds a few hundred/thousand rows. |
| **Low** | **No automated password reset UI in `login.html`.** | Customers currently directed to Google Sign-In or email support (`Info@vadhanya.com`). |

---

## 4. What Was NOT Tested Automatically

- Live Supabase Auth/PostgREST/RPC/RLS execution with real credentials (no live DB calls permitted).
- Live Google OAuth round-trip.
- Live Cloudflare WAF / custom domain / production TLS behavior.
- Real cross-browser visual regression screenshots across desktop/tablet/mobile viewports.

Refer to [`VADHANYA_PRODUCTION_CHECKLIST.md`](VADHANYA_PRODUCTION_CHECKLIST.md) for manual pre-launch verification steps.
