# VADHANYA ORGANIC FARM — FINAL PROJECT READINESS & INTEGRATION AUDIT

**Audit Date:** 2026-12-20  
**Mode:** Strictly Read-Only Audit (no existing project files modified, deleted, renamed, or overwritten; no SQL/migrations executed; no deployments or pushes performed; no secrets exposed)  
**Target Stack:** Static HTML/CSS/Vanilla JS + Cloudflare Pages / Pages Functions + Supabase (PostgreSQL, Auth, Storage)  
**Payment Policy:** Cash on Delivery (COD) & Manual UPI **only** — NO Razorpay, Stripe, or paid gateways  
**Workspace:** `c:\Users\ABDUL KHALIQ\OneDrive\Desktop\vadhanya-organic-website-main`

> **Verification Boundary (Critical Honesty Statement):**  
> All findings below clearly separate **Static Code & Local File Inspection** from **Live Backend / End-to-End Runtime Testing**. Because no `.dev.vars`, `.env`, `wrangler` CLI, or Supabase project credentials exist in this workspace, **zero live Supabase database migrations, Auth flows, Storage uploads, Cloudflare Pages Functions runtime executions, or live order/payment E2E browser tests were executed**. Every live integration flow is explicitly marked **`NOT TESTED`**.

---

## 1. Executive Summary

Vadhanya Organic Farm now has a substantially stronger architecture than its initial static demo phase: the customer storefront retains its brand identity and animated About Us marquee banner, the Facebook login button has been removed, a tasteful **Admin Panel Login** link exists on `login.html`, `admin/` has been re-wired to real Cloudflare Pages Functions endpoints (`api-client.js`), all 14 admin HTML shells no longer load `demo-data.js`, strict 16-table Supabase SQL migrations + RLS + atomic RPCs exist, and COD + Manual UPI (with zero Razorpay/Stripe code) are designed cleanly with separated 6-state order and 7-state payment lifecycles.

However, **the project is NOT ready for production deployment**, and **two critical SQL runtime bugs will break 100% of checkout orders the moment the migrations are executed against PostgreSQL**. In addition, **48 case-mismatched `assets/` references** across all 14 root HTML pages will break images on Linux/Cloudflare Pages hosting, a storefront slug mismatch (`millet-kanji-masala` vs `millet-kanji-mix`) will reject homepage orders, a weekly date-comparison bug skews dashboard analytics, a missing RBAC guard exposes customer PII/note writes to `inventory_staff`, and a disabled-UPI wrapper click handler lets users select Manual UPI even when disabled.

| Metric | Result | Basis |
|---|---|---|
| **Static Code & Architecture Readiness Score** | **60.1% (60/100)** | Weighted rubric across 7 domains (Section 18) |
| **Live Integration / Runtime Verification Score** | **0.0% (`NOT TESTED`)** | No Supabase creds, `.dev.vars`, or `wrangler` CLI locally |
| **Combined Production Readiness Score** | **42.1%** | `70% static + 30% live-verified` (transparent formula in Section 18) |
| **Ready for Local Integration Testing?** | **NO (blocked by 2 Critical SQL bugs + slug mismatch)** | Fix `C-01`, `C-02`, `H-03`, install `wrangler`, add `.dev.vars`, then test locally |
| **Ready for Production Deployment?** | **NO** | Blocked by Critical (`C-01`–`C-03`), High (`H-01`–`H-11`), and untested live E2E flows |

### Issue Summary Counts

| Severity | Count | Key Blockers |
|---|---:|---|
| **CRITICAL** | 3 | `C-01` (`FOR UPDATE OF i` on `LEFT JOIN`), `C-02` (unassigned `v_offer` record), `C-03` (48 case-mismatched asset paths on Linux) |
| **HIGH** | 11 | Missing live backend/env/wrangler/git, disabled UPI bypass + static `vadhanya@upi`, `millet-kanji-masala` mismatch, weekly date bug, customer PII RBAC gap, `customers` RLS column update gap, 1h token vs 8h/7d cookie + `session.js` clear-cookie drop, broken `0802.mp4`, missing rate limits, `refund` state guard, missing order-tracking/late-UTR page |
| **MEDIUM** | 16 | Checkout missing city/pincode/email/coupon UI, duplicate guest customers & cart line summing, unchecked signup profile insert, logout CSRF, unvalidated `qr_url` & settings payload, unpaginated limits, UTC vs IST, unverified revenue KPI, missing confirm dialogs, missing CSP & inline `onclick`, unwired `login.html` controls, 28 MB media weight, raw SQL error leaks, catalog discrepancies, 65 `#` search links + `9XXXXXXXXX` placeholders, Storage orphan files & MIME/notif-delete hardening |
| **LOW** | 10 | Unused `demo-data.js`, `oracleJdk-27/` (369 MB) in root, asset duplicates/stray HTML, empty `package-lock.json`, missing SEO/robots/sitemap, missing `noopener`, overlapping `_headers` Cache-Control, redundant `_redirects`, admin UX polish gaps, HTML duplication & no `README.md` |

---

## 2. Project Structure Findings

Inventory captured via read-only forensic scripts (`final_forensic_audit.py` and `audit_supp.py`).

| Item / Folder | Files | Size | Finding Summary |
|---|---:|---:|---|
| Root HTML pages (`*.html`) | 14 | ~406 KB | Storefront (`index`, `all-products`, `traditional-oils`, `spices-mixes`, `health-mixes`, `about-us`, `our-story`, `login`, 6 `product-*.html`) |
| `style.css` / `cart.js` / `favicon.png` | 3 | 79.0 KB | `style.css` 58.7 KB (2,299 lines); `cart.js` 19.0 KB (456–457 lines); `favicon.png` 1.3 KB |
| `assets/` | 47 | 28.05 MB | Heavy video (`14.52 MB`) + 4 large PNGs (`8.56 MB`), 2 exact SHA-256 duplicate pairs, 5 unreferenced assets, 1 stray HTML (`assets/about-us.html`, 42.3 KB) |
| `admin/` | 35 | 271.2 KB | `admin/index.html`, 14 route shells, `admin/css/admin.css` (2,146 lines), 19 JS files (including dormant `demo-data.js`, 33.9 KB) |
| `functions/` | 11 | 55.2 KB | `_lib/supabase.js`, `admin/_middleware.js`, 5 auth endpoints, 2 order endpoints, `store/payment-config.js`, `admin/[[path]].js` |
| `supabase/` | 4 | 45.2 KB | 3 migrations (`0001`, `0002`, `0003`) + `seed/catalog_seed.sql` |
| Config / Meta | 6 | ~44.3 KB | `.gitignore`, `.env.example`, `wrangler.toml`, `_headers`, `_redirects`, `package-lock.json` (empty 108 B), `VADHANYA_PRODUCTION_READINESS_AUDIT.md` (42.7 KB) |
| **`oracleJdk-27/` (unrelated)** | **416** | **369.09 MB** | Gitignored, but **still physically in workspace root** — dangerous if deploying root with `wrangler pages deploy .` |
| **Non-JDK Total** | **121** | **28.95 MB** | Pure static + serverless project (no build step) |

### Structure Checks

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** Repo root (`.git`, `.dev.vars`, `.env`, `package.json`, `README.md`, `robots.txt`, `sitemap.xml`)
  - **Evidence:** `final_audit_evidence.json` reports `has_git: false`, `has_dev_vars: false`, `has_env: false`, `has_package_json: false`, `has_robots_txt: false`, `has_sitemap_xml: false`, `has_readme: false`. `git.exe` is installed at `C:\Program Files\Git\cmd\git.exe`, while `wrangler` is `NOT INSTALLED`.
  - **Why it matters:** No source control history, no local Cloudflare Functions runtime, and no environment variables exist to run integration tests or deploy cleanly.
  - **Recommended fix:** Initialize Git (after confirming secret hygiene), add a concise `README.md` + `robots.txt` + `sitemap.xml`, install `wrangler` locally (or via `npx wrangler` / `package.json` devDependency), and configure `.dev.vars` locally without committing it.

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** [`.gitignore`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/.gitignore#L1-L18), [`.env.example`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/.env.example#L1-L15)
  - **Evidence:** `.gitignore` ignores `.netlify`, `.wrangler`, `.dev.vars`, `.env`, `.env.*` (with `!.env.example`), `node_modules/`, `oracleJdk-27/`, `.DS_Store`, `Thumbs.db`. `.env.example` holds only placeholder templates.
  - **Why it matters:** Prevents accidental commit of credentials and the 369 MB JDK directory.
  - **Recommended fix:** Keep as-is; add `.cfignore` or deploy from a clean staging folder if `oracleJdk-27/` remains on disk when running Wrangler CLI.

- **Status:** `FAIL` | **Severity:** `LOW` | **Path:** [`package-lock.json`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/package-lock.json#L1-L7)
  - **Evidence:** Contains 108 B with `"packages": {}` and no matching `package.json`.
  - **Why it matters:** Confuses CI/Cloudflare Pages build detection or teammates expecting npm scripts.
  - **Recommended fix:** Either remove it (with approval) or pair it with a minimal `package.json` defining `dev` (`wrangler pages dev .`) and lint scripts.

- **Status:** `FAIL` | **Severity:** `LOW` | **Path:** `oracleJdk-27/` (416 files, 369.09 MB)
  - **Evidence:** Present in root; gitignored in `.gitignore:13`.
  - **Why it matters:** `wrangler pages deploy .` uploads non-ignored files or can choke on massive local folders unless excluded.
  - **Recommended fix:** Move `oracleJdk-27/` outside the website workspace (only after explicit user approval).

- **Status:** `FAIL` | **Severity:** `LOW` | **Path:** `assets/about-us.html` (42,323 B), `assets/21-300x300.webp` == `assets/oil2.webp`, `assets/spice13 (1).webp` == `assets/spice13.webp`
  - **Evidence:** `audit_supp.json` confirmed 2 exact SHA-256 duplicate pairs, 5 unreferenced assets (`1faf6-1f3fb.svg` 1.4 KB, `21-300x300.webp` 13.0 KB, `cropped-vadhanya-logo-1-x-1-in-2-32x32.webp` 0.6 KB, `spice13 (1).webp` 11.9 KB, `vadhanya-organic-farm-product-images.webp` 116.5 KB), and stray duplicate HTML file `assets/about-us.html`.
  - **Why it matters:** Bloats repository/deployment payload and exposes a stale copy of `about-us.html` under `/assets/about-us.html`.
  - **Recommended fix:** Archive/remove after separate explicit approval.

---

## 3. Frontend Audit

- **Status:** `FAIL` | **Severity:** `CRITICAL` | **Path:** All 14 root HTML files (48 references) — sample: `index.html` (15), `about-us.html` (5), `traditional-oils.html` (5), `our-story.html` (4), `all-products.html` (3), `health-mixes.html` (3), `spices-mixes.html` (3), `product-coconut-oil.html` (2), `product-groundnut-oil.html` (2), `product-pure-cow-ghee.html` (2), `product-millet-kanji.html` (1), `product-sathu-maavu.html` (1), `product-spice.html` (1), `login.html` (1)
  - **Evidence:** Disk filenames are lowercase (e.g., `cropped-vadhanya-logo-1-x-1-in-1-300x110.webp`, `vadhanya-organic-farm-ghee-.webp`, `gemini_generated_image_xccit2xccit2xcci.png`, `organic-coconut-oil-.jpg`, `vadhanya-pongal-theme-*.webp`, `whatsapp-image-2026-01-20-at-21.11.08-768x1024.webp`, `vadhanya-organic-farm-container-banner.webp`, `vadhanya-organic-farm-product-images-2.webp`). HTML references use uppercase letters (`final_audit_evidence.json:238-292`, `audit_supp.json:515-531`).
  - **Why it matters:** Windows NTFS is case-insensitive so images load locally, but **Cloudflare Pages runs on case-sensitive Linux** — all 48 references will return **HTTP 404** in production (including the logo, hero banners, ghee, and coconut oil photos).
  - **Recommended fix:** Lowercase all `assets/...` references in the 14 HTML files to match exact disk filenames (and consider removing spaces from filenames like `sathu maavu.webp` and `spice5 copy.webp`).

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** [`our-story.html:395`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/our-story.html#L395)
  - **Evidence:** `<source src="assets/0802.mp4" type="video/mp4">` — `0802.mp4` does not exist in `assets/` (`audit_supp.json:508-514`).
  - **Why it matters:** Broken video player / 404 console error on the Our Story page.
  - **Recommended fix:** Supply the missing `assets/0802.mp4` (compressed web-safe H.264) or swap to the intended existing video asset with a poster image.

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** [`about-us.html:294-350`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/about-us.html#L294-L350)
  - **Evidence:** Uses local asset `assets/46e3c65b-dc4f-40a1-98c6-f14247514e53.png` with CSS marquee animation (`auMarquee 38s linear infinite`), dual `.au-cta-set` tracks, and stationary overlay content. (Note: live browser animation performance was not re-tested during this read-only pass; prior verification confirmed 14/14 images loaded and zero overflow.)
  - **Why it matters:** Preserves existing animated brand hero requirement.
  - **Recommended fix:** Compress `46e3c65b-dc4f-40a1-98c6-f14247514e53.png` (currently 0.84 MB) to WebP (~100–200 KB) after preserving lossless edges.

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** [`login.html:687-784`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/login.html#L687-L784)
  - **Evidence:** `audit_supp.json:32` confirms `facebook_refs_login: []` (zero Facebook references remain in both Login and Sign Up tabs). Tasteful **Store Staff? / Admin Panel Login →** button at `login.html:776-784` links to `/admin/login/` (falls back to `admin/login/index.html` on `file://` at `L845-850`).
  - **Why it matters:** Meets approved user requirements for clean customer login and separate admin access.
  - **Recommended fix:** None required for those two elements.

- **Status:** `PARTIAL` | **Severity:** `MEDIUM` | **Path:** [`login.html:676, 680, 688, 752, 762, 800`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/login.html#L676-L800)
  - **Evidence:** Customer login (`L880`) and signup (`L924`) call `/api/auth/customer-login` and `/api/auth/customer-signup` with password min 8 on signup (`L914`). However: `Forgot password?` (`L680`) and `Terms` / `Privacy Policy` (`L752`) are `href="#"`; both Google buttons (`L688`, `L762`) have zero event listeners; `Remember me` (`L676`) is never read; `onclick="goHome()"` (`L800`) is an inline handler.
  - **Why it matters:** Dead buttons erode customer trust; clicking Google or Forgot Password does nothing.
  - **Recommended fix:** Wire Supabase OAuth/password reset or temporarily remove/hide unwired buttons, publish real Terms & Privacy pages, and replace `onclick="goHome()"` with `addEventListener`.

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** [`index.html:639`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html#L639) vs [`supabase/seed/catalog_seed.sql:22`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/seed/catalog_seed.sql#L22)
  - **Evidence:** Homepage quick-add button uses `data-id="millet-kanji-masala"`, while `catalog_seed.sql` seeds slug `millet-kanji-mix`. Additionally, [`product-spice.html:525`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-spice.html#L525) uses URL query key `murungai-keerai-idli-podi` vs seed slug `murungai-keerai-leaf-idli-podi` (note: `product-spice.html:650` derives cart `pdId` from `name`, which produces `murungai-keerai-leaf-idli-podi` matching the seed, so only the query key differs).
  - **Why it matters:** Adding Millet Kanji from `index.html` and checking out sends `slug: "millet-kanji-masala"`, causing `create_order_atomic` to reject the order with `Product unavailable`.
  - **Recommended fix:** Update `index.html:639` to `data-id="millet-kanji-mix"` (and normalize `product-spice.html:525` query key or add an alias redirect).

- **Status:** `PARTIAL` | **Severity:** `MEDIUM` | **Path:** `index.html:626, 650`, `all-products.html:215`, `spices-mixes.html:347`, `product-spice.html:449`
  - **Evidence:** `Wheat Flour` (`assets/10.webp`, `₹48`) appears on `index.html` and `our-story.html`, but is missing from `all-products.html` (18 cards vs 19 seeded). `Fish Curry Masala` renders `assets/19.webp` on `index.html:650` vs `assets/spice4.webp` on `all-products.html:215`, `spices-mixes.html:347`, and `product-spice.html:449`.
  - **Why it matters:** Inconsistent product imagery and incomplete All Products catalog confuse shoppers.
  - **Recommended fix:** Add `Wheat Flour` to `all-products.html` and standardize the `Fish Curry Masala` image across pages.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** `all-products.html`, `health-mixes.html`, `index.html`, `spices-mixes.html`, `traditional-oils.html`; [`index.html:1201, 1217`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html#L1201-L1217)
  - **Evidence:** 65 `link: "#"` dead entries across search overlay arrays (13 per file on 5 pages). Floating phone/WhatsApp links use placeholders `tel:+919XXXXXXXXX` (`index.html:1201`) and `https://wa.me/919XXXXXXXXX` (`index.html:1217`), and `L1217` uses `target="_blank"` without `rel="noopener noreferrer"`.
  - **Why it matters:** Broken search navigation and non-functional customer contact CTAs on the homepage.
  - **Recommended fix:** Point all 13 spice search links to `product-spice.html?p=<slug>`, replace `9XXXXXXXXX` with the real business number (`+91 99407 90241` per `store_settings` if confirmed by owner), and add `rel="noopener noreferrer"`.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** `assets/` (47 files, 28.05 MB)
  - **Evidence:** `can_u_remove_the_first_cartoon_gwr_video_mvp.mp4` (`14.52 MB`), `77c1e3d0-3436-4b8a-87bf-9533b82e7e22.png` (`2.63 MB`), `banner3.png` (`2.13 MB`), `gemini_generated_image_xccit2xccit2xcci.png` (`1.96 MB`), `77eb9f59-5bd8-424e-a4c0-e77834b014ff.png` (`1.84 MB`), `pixverse_...mp4` (`1.64 MB`), `46e3c65b-...png` (`0.84 MB`).
  - **Why it matters:** Severely hurts mobile LCP, bandwidth, and Lighthouse performance in India.
  - **Recommended fix:** Re-encode MP4s (H.264/WebM ≤ 2–3 MB, add `preload="metadata"`), convert large PNGs to WebP (≤ 250 KB), and add `loading="lazy"` below the fold.

- **Status:** `FAIL` | **Severity:** `LOW` | **Path:** All 14 root HTML pages
  - **Evidence:** `0/14` have `<meta name="description">`, `0/14` have `rel="canonical"`, `0/14` have `og:title`. (`14/14` DO have `lang="en"`, `<meta name="viewport">`, and `0` `<img>` tags lack `alt` attributes — `PASS` on those basics.)
  - **Why it matters:** Weak search engine indexing and poor WhatsApp/social link previews.
  - **Recommended fix:** Add unique meta descriptions, canonical URLs, Open Graph tags, `robots.txt`, and `sitemap.xml`.

- **Status:** `PARTIAL` | **Severity:** `LOW` | **Path:** 13/14 root HTML files (cart/checkout markup)
  - **Evidence:** Identical cart sidebar, checkout panel, and hardcoded `vadhanya@upi` markup is duplicated across 13 root HTML files; search arrays across 7; inline `<style>` across 14 (`audit_supp.json:2-31, 299`).
  - **Why it matters:** Every UI change (e.g., adding city/pincode/coupon inputs) must be manually applied 13 times, inviting drift.
  - **Recommended fix:** Extract cart/checkout modal injection into `cart.js` (single source of truth) during a future refactor.

---

## 4. Admin Panel Audit

All 14 route HTML shells under `admin/*/index.html` were inspected (`audit_supp.json:33-222`): **14/14** include `<meta name="robots" content="noindex, nofollow">`, **14/14** load `../js/api-client.js`, **0/14** load `demo-data.js`, and **0** active references to `VadhanyaDemoStore` remain (`final_audit_evidence.json:592`).

| Route | Live API Wired? | Static Code Status | Live Runtime Status | Notes / Verified Gaps |
|---|---|---|---|---|
| `/admin/` (`admin/index.html`) | Yes (`/api/auth/session`) | `PARTIAL` | `NOT TESTED` | Overridden by `_redirects` (302 → `/admin/dashboard/`), which middleware protects |
| `/admin/login` | Yes (`/api/auth/login`, `/session`) | `PARTIAL` | `NOT TESTED` | No demo auto-fill, no public signup; `login.js:146-154` doesn't show `s.forbidden` message when session probe returns 403 |
| `/admin/dashboard` | Yes (`/api/admin/dashboard`) | `FAIL` | `NOT TESTED` | **Weekly count bug (`[[path]].js:135`)**; UTC vs IST; `todayRevenue` includes unverified UPI; hardcoded 28% Agaram margin (`dashboard.js:30`); inline `onclick` (`L118`) |
| `/admin/orders` | Yes (`/api/admin/orders*`) | `PARTIAL` | `NOT TESTED` | 6-state lifecycle & separate payment status; **no confirm dialog** before `Cancel Order & Restock` (`orders.js:145`); no printable invoice modal |
| `/admin/products` | Yes (`/api/admin/products*`, `/upload`) | `PARTIAL` | `NOT TESTED` | Role-gated write controls; Storage orphans on image replace/delete; inline `onclick` (`products.js:146`) |
| `/admin/categories` | Yes (`/api/admin/categories*`) | `PARTIAL` | `NOT TESTED` | Create/edit/toggle work in code; no delete/reorder UI; inline `onclick` (`categories.js:70`) |
| `/admin/inventory` | Yes (`/api/admin/inventory*`) | `PARTIAL` | `NOT TESTED` | Atomic RPC adjust + movement ledger; inline `onclick` (`inventory.js:118`) |
| `/admin/customers` | Yes (`/api/admin/customers*`) | `FAIL` | `NOT TESTED` | **Missing role check on `PATCH /note` & `GET` PII leak to `inventory_staff`** (`[[path]].js:431-440`); duplicate guest rows |
| `/admin/payments` | Yes (`/api/admin/payments*`) | `PARTIAL` | `NOT TESTED` | Manual UPI & COD only; **no confirm dialog** on Verify/Reject/Collect/Refund (`payments.js:132-135`); SQL refund guard gap (`H-10`) |
| `/admin/analytics` | Yes (`/api/admin/analytics`) | `PARTIAL` | `NOT TESTED` | Real DB aggregates; UTC bucketing; returned `hours` array unused by UI (`analytics.js`); no CSV export |
| `/admin/notifications` | Yes (`/api/admin/notifications*`) | `PARTIAL` | `NOT TESTED` | Any admin role can permanently delete global notifications (`[[path]].js:521-528`) |
| `/admin/reviews` | Yes (`/api/admin/reviews*`) | `PARTIAL` | `NOT TESTED` | Role-gated (`owner`/`support`); inline `onclick` (`reviews.js:63`); no public review submission endpoint yet |
| `/admin/offers` | Yes (`/api/admin/offers*`) | `PARTIAL` | `NOT TESTED` | Role-gated (`owner`/`order_manager`); **no confirm dialog on Delete** (`offers.js:56-60`); inline `onclick` (`L80`); unusable from storefront checkout (`M-01`) |
| `/admin/reports` | Yes (`/api/admin/reports/*`) | `PARTIAL` | `NOT TESTED` | CSV exports capped at `limit=1000`; `customers` report lacks role check; nested JSON objects serialized via `JSON.stringify` (`reports.js:43`) |
| `/admin/settings` | Yes (`/api/admin/settings`, `/team`, `/upload`) | `PARTIAL` | `NOT TESTED` | Owner-only writes; no `alert_preferences` tab; QR preview doesn't refresh on upload (`settings.js:157`); `qr_url` lacks `https://` check on server & `<img src>` (`settings.js:62`) |

### Key Admin Findings

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** [`admin/js/api-client.js:1-93`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/api-client.js#L1-L93), [`admin/js/layout.js:386-393`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/layout.js#L386-L393), [`admin/js/charts.js:18`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/charts.js#L18)
  - **Evidence:** Uses `credentials: 'include'`, never reads `localStorage` for auth (`localStorage` is used strictly for `vadhanyaSidebarCollapsed` UI preference at `layout.js:381, 522`), displays an honest Backend Required setup screen with zero fake data, and escapes SVG labels via `escSvg()`.
  - **Why it matters:** Satisfies non-negotiable security & data-integrity rules.
  - **Recommended fix:** None needed on these core patterns.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`admin/js/pages/orders.js:145`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/orders.js#L145), [`admin/js/pages/payments.js:132-135`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/payments.js#L132-L135), [`admin/js/pages/offers.js:56-60`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/offers.js#L56-L60)
  - **Evidence:** Destructive/financial buttons fire `API.post`/`API.del` immediately on a single click without calling `UI.confirmAction`.
  - **Why it matters:** One accidental click can cancel & restock a live order, verify an unchecked UPI payment, record a refund, or delete a coupon.
  - **Recommended fix:** Wrap all four actions in `UI.confirmAction(...)` with clear warnings.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** `admin/js/pages/{categories.js:70, dashboard.js:118, inventory.js:118, offers.js:80, products.js:146, reviews.js:63}`
  - **Evidence:** Six inline `onclick="..."` attributes (`final_audit_evidence.json:494-501`).
  - **Why it matters:** Blocks adopting a strict `Content-Security-Policy` without `'unsafe-inline'`.
  - **Recommended fix:** Replace with element IDs and `addEventListener` inside `onMount()` / `render()`.

- **Status:** `FAIL` | **Severity:** `LOW` | **Path:** `admin/js/demo-data.js` (33,882 B)
  - **Evidence:** Still on disk, zero references in any active HTML/JS file (`audit_supp.json:223-224`, `final_audit_evidence.json:592`).
  - **Why it matters:** Dead legacy demo code adds confusion during audits.
  - **Recommended fix:** Archive or remove only after separate explicit approval.

---

## 5. Supabase Audit

**Live Supabase Status: `NOT TESTED`** — No project URL, anon key, service-role key, or database migrations have been executed locally. Analysis below is strictly static SQL inspection.

- **Status:** `FAIL` | **Severity:** `CRITICAL` | **Path:** [`supabase/migrations/0002_rls_and_rpcs.sql:243-248`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L243-L248)
  - **Evidence:**
    ```sql
    from public.products p
    left join public.inventory i on i.product_id = p.id
    where (p.slug = (v_item->>'slug') or p.id::text = (v_item->>'product_id'))
    for update of i;
    ```
  - **Why it matters:** PostgreSQL **rejects `FOR UPDATE` on the nullable side of an outer join** with runtime error **`ERROR 0A000: FOR UPDATE cannot be applied to the nullable side of an outer join`**. **100% of `POST /api/orders` requests will crash.**
  - **Recommended fix:** Change `left join public.inventory i` to `inner join public.inventory i` (or lock `p` and `i` in separate queries, and explicitly fail if no inventory row exists).

- **Status:** `FAIL` | **Severity:** `CRITICAL` | **Path:** [`supabase/migrations/0002_rls_and_rpcs.sql:190, 262-286, 309`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L190-L309)
  - **Evidence:** `v_offer record;` (`L190`) is only assigned inside `if p_coupon_code is not null and trim(p_coupon_code) <> ''` (`L262-263`). When no coupon is supplied, `L283` (`when (v_offer.id is not null ...)`) and `L309` (`case when v_offer.id is not null ...`) reference an unassigned PL/pgSQL record.
  - **Why it matters:** PostgreSQL throws **`ERROR 55000: record "v_offer" is not assigned yet`**. **100% of orders without a coupon code will crash.**
  - **Recommended fix:** Replace `v_offer record` checks with explicit scalar variables (`v_offer_id uuid := null; v_offer_type text := null; v_offer_code text := null; v_offer_min numeric := 0;`) set only when `found`.

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** [`supabase/migrations/0002_rls_and_rpcs.sql:77-79`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L77-L79)
  - **Evidence:** `customer_update_own_profile` permits `for update using (auth_user_id = auth.uid()) with check (auth_user_id = auth.uid())` with no column restrictions or trigger guard.
  - **Why it matters:** An authenticated customer calling Supabase PostgREST directly with the public anon key + their JWT can modify their own `segment` (e.g., to `'VIP Repeat'`) or overwrite admin `notes`.
  - **Recommended fix:** Revoke `UPDATE` on sensitive columns (grant only `full_name, phone, default_address, city, state, pincode`) or enforce immutability via a `BEFORE UPDATE` trigger when `current_admin_role() is null`.

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** [`supabase/migrations/0002_rls_and_rpcs.sql:453-466`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L453-L466)
  - **Evidence:** `verify_manual_payment_atomic` allows `p_action = 'refund'` regardless of current `v_pay.status`, and allows `verify` / `reject` / `collect_cod` without checking terminal statuses (`refunded`, `verified`, `cod_collected`).
  - **Why it matters:** An operator could accidentally mark an unpaid (`pending`/`rejected`/`cod_pending`) payment as `refunded`, or flip a `refunded` payment back to `verified` / `cod_collected`, corrupting financial reconciliation.
  - **Recommended fix:** Enforce strict allowed payment transitions inside the RPC (e.g., `refund` only from `('verified', 'cod_collected')`; `verify` only from `('submitted', 'rejected')`; `reject` only from `('pending', 'submitted')`; `collect_cod` only from `('cod_pending')`).

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`supabase/migrations/0002_rls_and_rpcs.sql:222-259`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L222-L259)
  - **Evidence:** Comment at `L222` claims `(auth user or phone match)`, yet `L223-234` only queries `auth_user_id` — guest checkouts always insert duplicate `customers` rows. Also, duplicate item slugs inside `p_items` are checked one row at a time (`L237-259`) instead of summed first, and `if v_product.quantity_on_hand is not null` (`L254`) skips stock validation if an inventory row were missing.
  - **Why it matters:** Duplicate customer CRM profiles on repeat guest purchases; duplicate cart lines could trigger a raw CHECK constraint error instead of a clear stock message.
  - **Recommended fix:** Reuse guest customer row by phone when unauthenticated (or link carefully without exposing another user's PII), aggregate `p_items` quantities by product before locking/checking, and treat missing inventory row as unavailable.

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** [`0001_initial_schema.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0001_initial_schema.sql#L1-L320), [`0002_rls_and_rpcs.sql:36-52, 604-609`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L36-L609), [`0003_storage_buckets.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0003_storage_buckets.sql#L1-L39), [`catalog_seed.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/seed/catalog_seed.sql#L1-L42)
  - **Evidence:** RLS enabled on all 16 tables; no public `INSERT`/`UPDATE`/`DELETE` policy on `admin_users`; `SECURITY DEFINER` RPCs use `set search_path = public` and are explicitly `revoked` from `public, anon, authenticated`; storage buckets enforce 2 MB and `webp/jpeg/png`; `payment_config` defaults to `upi_enabled: false` with empty `upi_id`; `catalog_seed.sql` seeds 4 real categories & 19 real products with `0` fake orders/sales.
  - **Why it matters:** Sound database security foundation once `C-01`, `C-02`, `H-06`, `H-10`, and `M-02` are fixed.
  - **Recommended fix:** Verify PostgREST 1:1 embedding (`products -> inventory`) and all policies against a live Supabase staging project after applying fixes.

---

## 6. Backend / API Audit

All 11 ESM files under `functions/` passed `node --check --input-type=module`. **Live execution under Cloudflare `workerd` / Wrangler: `NOT TESTED`.**

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** [`functions/api/admin/[[path]].js:135`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L135)
  - **Evidence:** `orders: activeOrders.filter(o => formatDayKey(o.created_at) >= weeklyLabels[0]).length` — `formatDayKey()` returns `'YYYY-MM-DD'` (e.g., `'2026-12-20'`), while `weeklyLabels[0]` was sliced at `L94` to `'MM-DD'` (e.g., `'12-14'`).
  - **Why it matters:** Lexicographically `'2' >= '1'`, so **every order from 2020–2099 matches**, inflating the Weekly order count permanently.
  - **Recommended fix:** Save the full `'YYYY-MM-DD'` key (`weeklyKeys[0]`) and filter against `weeklyKeys[0]`, not the display label.

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** [`functions/api/admin/[[path]].js:431-440, 594-596`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L431-L596)
  - **Evidence:** `GET /api/admin/customers`, `PATCH /api/admin/customers/:id/note`, and `GET /api/admin/reports/customers` execute via service-role key with only the base `ALL_ROLES` check (`L208`).
  - **Why it matters:** `inventory_staff` can read all customer PII (names, phones, emails, addresses) and edit customer notes, bypassing the stricter RLS policy (`0002_rls_and_rpcs.sql:132-134`, which excludes `inventory_staff`).
  - **Recommended fix:** Restrict customer reads/exports/notes to `['owner', 'order_manager', 'support']` (and restrict `GET /api/admin/reports/payments` to `['owner', 'order_manager']`).

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** [`functions/api/auth/login.js:55`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/login.js#L55), [`customer-login.js:46`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-login.js#L46), [`customer-signup.js:53`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-signup.js#L53), [`session.js:10-12`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/session.js#L10-L12)
  - **Evidence:** Cookies store only Supabase `access_token` (default TTL 1 hour) with `Max-Age=28800` (8h admin) and `Max-Age=604800` (7d customer), with no `refresh_token` rotation. Separately, `session.js:12` returns HTTP `401/403` (contradicting its comment at `L10`) and constructs a new `json(...)` response that **drops the `Set-Cookie` clear header** from `requireAdmin` (`_lib/supabase.js:170`).
  - **Why it matters:** Admins and customers will experience unexpected sign-outs after 1 hour despite 8h/7d cookies, and stale expired cookies remain stuck until middleware runs.
  - **Recommended fix:** Align cookie `Max-Age` with `authRes.data.expires_in` or implement encrypted HttpOnly `refresh_token` rotation; forward `Set-Cookie` from `check.response` in `session.js`.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`functions/api/auth/customer-signup.js:46-50`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-signup.js#L46-L50)
  - **Evidence:** `await supabaseService(env, '/rest/v1/customers', ...)` ignores the return value (`ok`).
  - **Why it matters:** If the `customers` insert fails, the user receives `201 ok: true` while having an orphaned `auth.users` row with no CRM profile.
  - **Recommended fix:** Check `res.ok`, log server-side failure (without PII/secrets), and handle recovery or return an explicit error.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`functions/api/auth/logout.js:11-26`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/logout.js#L11-L26)
  - **Evidence:** Does not call `checkSameOrigin(request, env)` and unconditionally clears both `ADMIN_COOKIE` and `CUST_COOKIE`.
  - **Why it matters:** Vulnerable to cross-site logout CSRF; logging out of customer storefront also kills an active admin session in the same browser.
  - **Recommended fix:** Call `checkSameOrigin(request, env)` and support optional `{ scope: 'admin' | 'customer' | 'all' }`.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`functions/api/admin/[[path]].js:616-625`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L616-L625)
  - **Evidence:** `PUT /api/admin/settings` writes raw `body.value` directly to `store_settings` with only `!upi_id.includes('@')` checked. No validation of `qr_url` scheme (`https://`), no strict UPI handle regex, no numeric bounds on `free_shipping_threshold_inr`/`flat_shipping_inr`/`percent`, and no field allowlist.
  - **Why it matters:** Could persist malformed settings, negative shipping fees, or unsafe non-HTTPS URLs rendered in `<img src>` (`settings.js:62`).
  - **Recommended fix:** Validate and reconstruct each allowed settings schema explicitly on the server (require `qr_url === '' || qr_url.startsWith('https://')`).

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`functions/api/admin/[[path]].js:35, 378, 408, 433, 583, 591, 595`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L35-L595)
  - **Evidence:** Fixed `limit=500` (dashboard), `limit=300` (orders, payments, customers), `limit=1000` (reports) with zero pagination or SQL aggregate RPCs.
  - **Why it matters:** Once orders exceed 500, dashboard KPIs (`totalOrders`, `verifiedRevenue`, monthly chart) silently truncate and report wrong numbers.
  - **Recommended fix:** Move dashboard/analytics aggregations to PostgreSQL RPCs and add cursor/page pagination to list endpoints and reports.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`functions/api/admin/[[path]].js:52, 79-86, 134, 553`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L52-L553)
  - **Evidence:** Uses `toISOString().slice(0, 10)` and `getUTCHours()` despite `store_settings` declaring `timezone: "Asia/Kolkata"`.
  - **Why it matters:** Orders placed between `00:00` and `05:30 IST` appear under the previous day's revenue/orders.
  - **Recommended fix:** Bucket daily/hourly/monthly analytics in `Asia/Kolkata` (`UTC+05:30`).

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`functions/api/orders.js:75`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/orders.js#L75), [`payment-reference.js:38`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/orders/payment-reference.js#L38), [`[[path]].js:267, 303, 333, 486`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L267-L486)
  - **Evidence:** Echoes raw PostgREST/PostgreSQL `message` and `details` fields to callers.
  - **Why it matters:** Could expose internal table/constraint/column names on unexpected DB errors.
  - **Recommended fix:** Map known application exceptions cleanly and return a generic `400/500` message for unexpected SQL errors.

- **Status:** `PARTIAL` | **Severity:** `MEDIUM` | **Path:** [`functions/api/admin/[[path]].js:186, 299-308, 521-528`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L186-L528)
  - **Evidence:** `handleUpload` verifies magic bytes (`L169-175`) but sends client `file.type` as Storage `Content-Type` (`L186`) instead of deriving MIME from magic bytes. Replacing/deleting a product (`L299-308`) leaves orphaned files in Storage. `DELETE /api/admin/notifications/*` (`L521-528`) allows any role (including `inventory_staff` and `support`) to delete global payment/order alerts.
  - **Why it matters:** Storage cost bloat and loss of audit alerts across teams.
  - **Recommended fix:** Map `Content-Type` strictly from magic bytes, delete replaced/removed Storage objects best-effort, and restrict notification deletion to `owner` (or make read state per-user).

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** [`functions/admin/_middleware.js:17-75`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/admin/_middleware.js#L17-L75), [`functions/api/store/payment-config.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/store/payment-config.js#L1-L43)
  - **Evidence:** Edge middleware fails closed (HTTP 302 to `/admin/login/`) before serving protected admin HTML when unconfigured, unauthenticated, expired, or non-admin. Public `payment-config.js` returns only `is_public = true` payment & shipping rules.
  - **Why it matters:** Unauthorized users never even receive protected admin HTML markup.
  - **Recommended fix:** Test live under `wrangler pages dev .` to verify middleware matching on `/admin/dashboard/` and static assets.

---

## 7. Order & Payment Workflow

**Payment Policy Check (`PASS`):** Zero Razorpay, Stripe, or paid gateway integrations exist in active code (`audit_supp.json:444-452` — all 7 string matches are comments/UI text stating they are intentionally excluded).

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** 13 storefront HTML files (e.g., [`all-products.html:402-408`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/all-products.html#L402-L408), `index.html:1267, 1273`, `product-spice.html:727, 733`; full list in `audit_supp.json:2-31`)
  - **Evidence:** Wrapper `<div class="ck-pay-option" onclick="document.getElementById('payUPI').checked=true;document.getElementById('upiInfo').classList.add('show')">` sets `.checked = true` programmatically — **browsers do NOT block JS assignment on a `disabled` radio input**, bypassing `payUpi.disabled = true` set by `cart.js:248`! Additionally, all 13 HTML files contain static hardcoded `vadhanya@upi` before `cart.js` replaces `#upiInfo`.
  - **Why it matters:** Shoppers can still click the UPI option box when Manual UPI is disabled, submit `payment_method: 'upi_manual'`, and briefly see the placeholder `vadhanya@upi` if fetch is slow or JS fails.
  - **Recommended fix:** Replace hardcoded `vadhanya@upi` with `"Loading payment options..."` and move click handling into `cart.js` with `if (payUpi.disabled) return;` (also disable `payCod` when `cfg.cod_enabled === false`).

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** Storefront + `functions/api/` (missing feature)
  - **Evidence:** No customer order-tracking page, no `GET /api/orders/track`, and no standalone "Submit UPI Reference / UTR" page exist. Once a customer closes the `#orderConfirm` modal (`cart.js:408-419`), they cannot return later to submit their UTR or check status, even though `POST /api/orders/payment-reference` exists on the backend.
  - **Why it matters:** Major real-world blocker for Manual UPI workflow (customers pay in GPay/PhonePe, switch apps, or close the tab before entering UTR).
  - **Recommended fix:** Build a lightweight `track-order.html` page (order number + phone lookup) wired to a rate-limited status endpoint + `POST /api/orders/payment-reference`, and show order history for logged-in customers.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`cart.js:300, 370-380`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/cart.js#L300-L380) & 13 storefront checkout forms
  - **Evidence:** Checkout collects only `{ name, phone, address }` (`cart.js:375`) — missing `email`, `city`, `state`, `pincode`, and `coupon_code` inputs. Also shows client-side subtotal with `(est.)` (`L300`) without displaying shipping fee preview from `cfg.free_shipping_threshold_inr` / `cfg.flat_shipping_inr`.
  - **Why it matters:** Analytics "Top Cities" always reads `Unspecified`, `orders` lack structured pincode/city for courier labels, and coupons created in `/admin/offers` cannot be redeemed by customers.
  - **Recommended fix:** Add `city`, `state`, `pincode` (6-digit validated), optional `email`, optional `coupon_code`, and a shipping-rule estimate note in the checkout panel.

- **Status:** `PARTIAL` | **Severity:** `HIGH` | **Path:** End-to-End Order Flow
  - **Evidence:** Design properly separates `orders.status` (`pending | confirmed | processing | shipped | delivered | cancelled`) from `payments.status` (`cod_pending | cod_collected | pending | submitted | verified | rejected | refunded`), strips client prices in `functions/api/orders.js:47-51`, preserves cart on API error (`cart.js:382-387`), and never auto-verifies Manual UPI. **End-to-end execution: `NOT TESTED` (and statically blocked by `C-01`, `C-02`, `H-03`).**
  - **Why it matters:** Core business integrity relies on atomic DB verification and live testing.
  - **Recommended fix:** Fix `C-01`, `C-02`, `H-02`, `H-03`, `H-10`, then execute full live COD & Manual UPI E2E test matrix (order → UTR submit → reject → resubmit → verify → ship → deliver; cancel → restock).

---

## 8. Security Audit

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** Entire non-JDK repo (121 files)
  - **Evidence:** Secret scan (`final_audit_evidence.json:468-474`) found **zero live API keys, Supabase JWTs, service-role keys, or passwords** in source code. The sole regex hit is a historical prose mention of the removed old demo password inside `VADHANYA_PRODUCTION_READINESS_AUDIT.md:106` (not reproduced here). `SUPABASE_SERVICE_ROLE_KEY` appears only in server-side `functions/_lib/supabase.js` and `functions/api/admin/[[path]].js` (`final_audit_evidence.json:22-25`).
  - **Why it matters:** Zero accidental secret leakage in active application files.
  - **Recommended fix:** Redact the old demo password string from `VADHANYA_PRODUCTION_READINESS_AUDIT.md:106` before pushing to a public repository.

- **Status:** `PASS` | **Severity:** `LOW` | **Path:** [`functions/api/auth/customer-signup.js:22-24`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-signup.js#L22-L24), [`cart.js:21-35, 98-149, 400-417`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/cart.js#L21-L417)
  - **Evidence:** Public signup rejects `role` / `is_admin` (`403`). No `localStorage` auth trust anywhere. `cart.js` uses `textContent` / `escHtml()` / `safeImgUrl()` (allows only `https://`, `assets/`, `/assets/`) on every dynamic value; the 4 `innerHTML` calls (`L98, 235, 400, 411`) contain only static labels or `escHtml()`-wrapped fields.
  - **Why it matters:** Strong baseline against XSS and privilege escalation via signup.
  - **Recommended fix:** Migrate remaining `cart.js:400, 411` `innerHTML` templates to `createElement` for pure DOM safety.

- **Status:** `FAIL` | **Severity:** `HIGH` | **Path:** `functions/api/orders.js`, `functions/api/orders/payment-reference.js`, `functions/api/auth/{login,customer-login,customer-signup}.js`
  - **Evidence:** Zero rate limiting, zero CAPTCHA / Cloudflare Turnstile, zero per-IP or per-account brute-force protection.
  - **Why it matters:** Exposed to inventory-exhaustion spam orders (guest checkout locks/deducts stock!), UTR brute-force against `order_number + phone`, and credential stuffing on admin/customer login.
  - **Recommended fix:** Add Cloudflare WAF Rate Limiting rules (free tier covers basic rules) + Cloudflare Turnstile (free) on guest checkout, UTR submission, and signup/login forms.

- **Status:** `FAIL` | **Severity:** `MEDIUM` | **Path:** [`_headers:1-20`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/_headers#L1-L20)
  - **Evidence:** Missing `Content-Security-Policy` (CSP). Also note Cloudflare `_headers` rules merge when multiple match: `/admin/*` sets `Cache-Control: no-store`, while `/admin/css/*` sets `public, max-age=3600` and `/admin/js/*` sets `no-cache`, producing conflicting `Cache-Control` headers.
  - **Why it matters:** Defense-in-depth against XSS and predictable caching behavior.
  - **Recommended fix:** After removing inline `onclick` handlers (`M-10`), add a strict CSP (`default-src 'self'; img-src 'self' https: data:; ...`) and split `/admin/*` cache rules cleanly so HTML vs CSS/JS don't emit conflicting headers.

- **Cross-Reference of Security Bugs Covered Elsewhere:**
  - `H-05` (`[[path]].js:431-440, 594-596`): Customer PII & note-write RBAC bypass (`inventory_staff`).
  - `H-06` (`0002_rls_and_rpcs.sql:77-79`): `customer_update_own_profile` unrestricted column updates.
  - `H-07` (`auth/login.js`, `session.js`): Token TTL mismatch & dropped `clearCookie` header.
  - `M-04` (`auth/logout.js`): Missing `checkSameOrigin()` check.
  - `M-05` (`[[path]].js:616-625`): Unvalidated `qr_url` / settings payload.
  - `M-13` (`orders.js:75`, `payment-reference.js:38`): Raw DB error message/details exposure.
  - `L-06` (`index.html:1217`): Missing `rel="noopener noreferrer"` on `target="_blank"`.

- **CSRF Defense-in-Depth Note (`LOW`):** `checkSameOrigin()` (`functions/_lib/supabase.js:76-88`) returns `true` when `Origin` header is absent (`L80`). Safe for non-browser CLI calls, though checking `Sec-Fetch-Site` when present adds defense-in-depth.

---

## 9. Deployment Readiness

| Component | Status | Severity | Evidence & Notes |
|---|---|---|---|
| Cloudflare Pages config ([`wrangler.toml`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/wrangler.toml#L1-L13)) | `PARTIAL` | `LOW` | Valid template (`pages_build_output_dir = "."`, `compatibility_date = "2026-01-01"`), commented placeholders only |
| Linux Case Sensitivity (Cloudflare) | `FAIL` | `CRITICAL` | **48 case-mismatched `assets/` refs** (`C-03`) → guaranteed 404 images on Cloudflare Pages |
| Missing Media Asset | `FAIL` | `HIGH` | `our-story.html:395` → `assets/0802.mp4` missing (`H-08`) |
| Secrets & Environment Variables | `FAIL` | `HIGH` | No `.dev.vars`, no `.env`, no Cloudflare secrets configured (`H-01`); required vars verified: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, optional `ALLOWED_ORIGINS` (`final_audit_evidence.json:15-30`) |
| GitHub / Git Source Control | `FAIL` | `HIGH` | No `.git/` initialized yet |
| Wrangler CLI | `FAIL` | `HIGH` | Not installed locally |
| Security Headers & Redirects (`_headers`, `_redirects`) | `PARTIAL` | `MEDIUM` | Baseline HSTS/XFO/nosniff/noindex present; missing CSP; overlapping `Cache-Control` on `/admin/css/*` & `/admin/js/*`; `_redirects` `/admin/` → `/admin/dashboard/` bypasses `admin/index.html` cleanly via middleware |
| Asset Optimization & Root Payload | `FAIL` | `MEDIUM` | 28.05 MB `assets/` (14.52 MB MP4); 369 MB `oracleJdk-27/` still physically in root |
| Live Cloudflare Pages Preview / Deploy | `NOT TESTED` | `HIGH` | No deployment executed (read-only rule + blockers) |
| Live Supabase Migrations / Seed / Admin User | `NOT TESTED` | `HIGH` | Not executed (read-only rule + `C-01`/`C-02` blockers) |

---

## 10. Test Results

### A. Executed Safe Non-Destructive Checks (This Audit Pass)

| Test | Tool / Command | Result | Status |
|---|---|---|---|
| Classic JS syntax check (`cart.js` + 19 `admin/js/**/*.js`) | `node --check` | `20 checked, 0 failed` | `PASS` |
| Cloudflare Pages Functions ESM syntax check (`functions/**/*.js`, incl. `[[path]].js`) | `Get-Content -LiteralPath -Raw \| node --check --input-type=module` | `11 checked, 0 failed` | `PASS` |
| File inventory, JDK separation, env var scan, secret scan | `scratch/final_forensic_audit.py` | 121 non-JDK (28.95 MB), 416 JDK (369.09 MB), 0 live secrets | `PASS` |
| Case-sensitive asset validation (`assets/` vs root HTML & `style.css`) | `scratch/audit_supp.py` | **1 broken** (`0802.mp4`), **48 case mismatches** | `FAIL` |
| Storefront slug vs `catalog_seed.sql` check | `scratch/final_forensic_audit.py` | **`millet-kanji-masala` mismatch** on `index.html:639` | `FAIL` |
| Facebook removal check on `login.html` | `scratch/audit_supp.py` | `0` references remaining | `PASS` |
| Razorpay / Stripe exclusion check | `scratch/audit_supp.py` | `0` gateway code integrations | `PASS` |
| Admin HTML shell wiring check (`admin/**/*.html`) | `scratch/audit_supp.py` | `14/14` `noindex` + `api-client.js`, `0/14` `demo-data.js` | `PASS` |
| Static `vadhanya@upi` & disabled-radio wrapper scan | `scratch/audit_supp.py` | Found on **13/13** storefront checkout pages | `FAIL` |
| `img[alt]`, `meta description`, `canonical`, `og:title`, `viewport`, `lang` | `final_forensic_audit.py` + `audit_supp.py` | 0 missing `alt`; 14/14 `lang`+`viewport`; **0/14 meta desc/canonical/og** | `PARTIAL` |
| `wrangler` CLI availability check | `Get-Command wrangler` | `NOT INSTALLED` | `FAIL` |
| `git` CLI availability check | `Get-Command git` | Installed (`C:\Program Files\Git\cmd\git.exe`), no `.git` repo | `PARTIAL` |

### B. Tests NOT Executed (Explicitly Separated — Do Not Assume Passing!)

| Test Scenario | Status | Exact Reason |
|---|---|---|
| SQL migrations `0001`, `0002`, `0003` + `catalog_seed.sql` on PostgreSQL | `NOT TESTED` | Read-only audit + no Supabase project configured (and `C-01`/`C-02` would fail) |
| RLS isolation verification (anon vs customer vs `inventory_staff` vs `order_manager` vs `owner`) | `NOT TESTED` | No live Supabase database |
| Local `wrangler pages dev .` runtime + edge `_middleware.js` redirects | `NOT TESTED` | `wrangler` not installed & `.dev.vars` absent |
| Live Admin login/logout/session expiry & RBAC API enforcement | `NOT TESTED` | No live Supabase Auth / `admin_users` rows |
| Live Customer signup/login & order association | `NOT TESTED` | No live backend |
| Live Storage upload (product image & UPI QR) + magic-byte rejection | `NOT TESTED` | No live Supabase Storage buckets |
| Live COD checkout → inventory decrement → ship → deliver & cancel → restock | `NOT TESTED` | No live backend (blocked statically by `C-01`, `C-02`, `H-03`) |
| Live Manual UPI checkout → UTR submit → reject → resubmit → admin verify | `NOT TESTED` | No live backend (blocked statically by `C-01`, `C-02`, `H-02`) |
| Fresh E2E browser run of all storefront pages post-addendum | `NOT TESTED` | Only static inspection ran in this final pass (prior UI checks covered static local server only) |

---

## 11. Critical Issues

| ID | Status | Severity | File & Line | Evidence | Why It Matters | Recommended Fix |
|---|---|---|---|---|---|---|
| `C-01` | `FAIL` | `CRITICAL` | [`0002_rls_and_rpcs.sql:246-248`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L246-L248) | `left join public.inventory i ... for update of i;` | PostgreSQL `ERROR 0A000` crashes **100%** of orders | Change to `inner join` (or separate lock queries) and fail explicitly if no inventory row exists |
| `C-02` | `FAIL` | `CRITICAL` | [`0002_rls_and_rpcs.sql:190, 283, 309`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L190-L309) | `v_offer record;` read when coupon omitted | PL/pgSQL `ERROR 55000` crashes **100%** of non-coupon orders | Track scalar `v_offer_id`, `v_offer_type`, `v_offer_code`, `v_offer_min` initialized to `null` |
| `C-03` | `FAIL` | `CRITICAL` | All 14 root HTML files (48 refs, `audit_supp.json:515-531`) | Uppercase HTML refs vs lowercase `assets/` filenames | Guaranteed HTTP 404 images on Linux / Cloudflare Pages | Lowercase all 48 `assets/` references to match exact disk filenames |

---

## 12. High Priority Issues

| ID | Status | Severity | File & Line | Evidence | Why It Matters | Recommended Fix |
|---|---|---|---|---|---|---|
| `H-01` | `FAIL` | `HIGH` | Repo root (`.git`, `.dev.vars`, `.env`), `wrangler` CLI | Absent locally | Cannot run local integration tests, track changes, or deploy | Init Git, install Wrangler, create Supabase project, populate `.dev.vars` (never commit) |
| `H-02` | `FAIL` | `HIGH` | 13 root HTML files (e.g. [`all-products.html:402, 408`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/all-products.html#L402-L408)) | Wrapper `onclick` forces `payUPI.checked=true`; static `vadhanya@upi` | Bypasses `disabled` radio when UPI is off; flashes hardcoded UPI ID | Move toggle logic to `cart.js` honoring `.disabled`; replace static `vadhanya@upi` |
| `H-03` | `FAIL` | `HIGH` | [`index.html:639`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html#L639) vs [`catalog_seed.sql:22`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/seed/catalog_seed.sql#L22) | `millet-kanji-masala` vs `millet-kanji-mix` (`product-spice.html:525` query key also differs) | Homepage Millet Kanji orders fail with `Product unavailable` | Fix `index.html:639` to `millet-kanji-mix` (and align `product-spice.html:525` key) |
| `H-04` | `FAIL` | `HIGH` | [`functions/api/admin/[[path]].js:135`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L135) | `formatDayKey(...) >= weeklyLabels[0]` (`YYYY-MM-DD` vs `MM-DD`) | Lexicographic bug matches ALL orders (2020–2099) as weekly | Compare against full `YYYY-MM-DD` `weeklyKeys[0]` |
| `H-05` | `FAIL` | `HIGH` | [`functions/api/admin/[[path]].js:431-440, 594-596`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L431-L596) | No role guard on `customers` GET/note PATCH & customer/payment reports | `inventory_staff` can read PII & edit notes via service role | Enforce `['owner', 'order_manager', 'support']` (and `['owner', 'order_manager']` on payments report) |
| `H-06` | `FAIL` | `HIGH` | [`0002_rls_and_rpcs.sql:77-79`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L77-L79) | Unrestricted `FOR UPDATE` on `public.customers` | Customers could mutate `segment`/`notes`/`auth_user_id` via PostgREST | Restrict column `GRANT UPDATE` or add `BEFORE UPDATE` trigger guard |
| `H-07` | `FAIL` | `HIGH` | [`auth/login.js:55`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/login.js#L55), [`customer-login.js:46`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-login.js#L46), [`session.js:12`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/session.js#L12) | 1h `access_token` in 8h/7d cookie; no refresh flow; `session.js` drops `clearCookie` | Premature 1h logouts & lingering expired cookies | Match cookie TTL or add refresh rotation; preserve `Set-Cookie` in `session.js` |
| `H-08` | `FAIL` | `HIGH` | [`our-story.html:395`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/our-story.html#L395) | `assets/0802.mp4` missing from disk | Broken video & 404 console error | Restore compressed `0802.mp4` or replace with existing video |
| `H-09` | `FAIL` | `HIGH` | `functions/api/orders*.js`, `functions/api/auth/*.js` | No rate limit / Turnstile | Spam stock exhaustion, brute-force UTR & login stuffing | Enable Cloudflare WAF rate limits + Turnstile on public POST endpoints |
| `H-10` | `FAIL` | `HIGH` | [`0002_rls_and_rpcs.sql:453-466`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L453-L466) | Unchecked payment status transitions (`refund`, `verify`, `reject`, `collect_cod`) | Could refund unpaid orders or re-verify refunded records | Enforce strict source-status whitelist in `verify_manual_payment_atomic` |
| `H-11` | `FAIL` | `HIGH` | Storefront / `functions/api/orders/` | No order tracking or standalone late-UTR submission page | Customers closing modal can't submit UTR or track order | Add `track-order.html` + rate-limited status endpoint + late UTR form |

---

## 13. Medium Priority Issues

| ID | Status | Severity | File & Line | Evidence | Recommended Fix |
|---|---|---|---|---|---|
| `M-01` | `FAIL` | `MEDIUM` | [`cart.js:300, 375`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/cart.js#L300-L375) | Missing `city`, `state`, `pincode`, `email`, `coupon_code` & shipping preview | Add inputs + shipping estimate preview in checkout |
| `M-02` | `FAIL` | `MEDIUM` | [`0002_rls_and_rpcs.sql:222-259`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L222-L259) | Guest duplicate `customers`, unaggregated duplicate cart items, `is not null` stock skip | Reuse guest phone carefully, sum quantities by product first, require inventory row |
| `M-03` | `FAIL` | `MEDIUM` | [`customer-signup.js:46-50`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-signup.js#L46-L50) | Ignores `customers` INSERT failure | Check `res.ok` and fail/recover cleanly |
| `M-04` | `FAIL` | `MEDIUM` | [`logout.js:11-26`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/logout.js#L11-L26) | Missing `checkSameOrigin()`; clears both cookies at once | Add origin check and optional logout scope |
| `M-05` | `FAIL` | `MEDIUM` | [`[[path]].js:616-625`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L616-L625), [`settings.js:62`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/settings.js#L62) | Unvalidated `store_settings` JSON (`qr_url` scheme, numeric bounds, UPI regex) | Strict server schema validation + `https://` check before rendering QR `<img>` |
| `M-06` | `FAIL` | `MEDIUM` | [`[[path]].js:35, 378, 408, 433, 583, 591, 595`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L35-L595) | Hard `limit=300/500/1000` with no pagination | SQL aggregate RPCs + pagination |
| `M-07` | `FAIL` | `MEDIUM` | [`[[path]].js:52, 79-86, 134, 553`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L52-L553) | UTC day/hour bucketing vs `Asia/Kolkata` | Compute day/hour keys in IST (`UTC+05:30`) |
| `M-08` | `PARTIAL` | `MEDIUM` | [`[[path]].js:53-55, 539`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L53-L539), [`dashboard.js:30, 54`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/dashboard.js#L30-L54) | `todayRevenue` counts unverified UPI orders; Agaram card assumes 28% margin | Split "Booked" vs "Verified/Collected" revenue; document/configure margin |
| `M-09` | `FAIL` | `MEDIUM` | [`orders.js:145`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/orders.js#L145), [`payments.js:132-135`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/payments.js#L132-L135), [`offers.js:56-60`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/offers.js#L56-L60) | Missing `UI.confirmAction` on cancel/verify/reject/collect/refund/delete | Wrap irreversible actions in confirmation modal |
| `M-10` | `FAIL` | `MEDIUM` | [`_headers:1-20`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/_headers#L1-L20), 6 admin JS lines (`final_audit_evidence.json:494-501`), [`login.html:800`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/login.html#L800) | Missing CSP + inline `onclick` handlers | Remove inline `onclick` handlers, then add strict CSP |
| `M-11` | `FAIL` | `MEDIUM` | [`login.html:676, 680, 688, 752, 762`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/login.html#L676-L762) | Dead Forgot Password, Google buttons, Terms/Privacy `#`, unused Remember Me | Implement or cleanly remove; link real policy pages |
| `M-12` | `FAIL` | `MEDIUM` | `assets/` (28.05 MB; 14.52 MB MP4, 4 PNGs = 8.56 MB) | Heavy unoptimized media | Transcode videos & convert large PNGs to WebP |
| `M-13` | `FAIL` | `MEDIUM` | [`orders.js:75`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/orders.js#L75), [`payment-reference.js:38`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/orders/payment-reference.js#L38), [`[[path]].js:267, 303, 333, 486`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L267-L486) | Raw DB `message`/`details` echoed to clients | Map user-facing errors safely; mask raw SQL details |
| `M-14` | `FAIL` | `MEDIUM` | `index.html:626, 650`, `all-products.html:215`, `spices-mixes.html:347`, `product-spice.html:449` | `Wheat Flour` missing from `all-products.html`; `Fish Curry Masala` image mismatch (`19.webp` vs `spice4.webp`) | Unify catalog card data & image |
| `M-15` | `FAIL` | `MEDIUM` | 5 storefront HTML files (65 search links), [`index.html:1201, 1217`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html#L1201-L1217) | 65 `link: "#"` entries; `tel:+919XXXXXXXXX` & `wa.me/919XXXXXXXXX` | Link spices to `product-spice.html?p=<slug>`; set verified phone/WhatsApp |
| `M-16` | `PARTIAL` | `MEDIUM` | [`[[path]].js:186, 299-308, 521-528`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L186-L528) | Client `file.type` sent to Storage; orphan Storage objects; any role deletes notifications | Derive MIME from magic bytes; clean up Storage on delete/replace; restrict notif deletion to `owner` |

---

## 14. Low Priority Issues

| ID | Status | Severity | File & Line | Evidence & Recommended Fix |
|---|---|---|---|---|
| `L-01` | `FAIL` | `LOW` | `admin/js/demo-data.js` (33.9 KB) | Unreferenced legacy file on disk — archive/remove with approval |
| `L-02` | `FAIL` | `LOW` | `oracleJdk-27/` (416 files, 369.09 MB) | Unrelated JDK in repo root (gitignored) — move outside workspace with approval |
| `L-03` | `FAIL` | `LOW` | `assets/` (2 SHA-256 dup pairs, 5 unreferenced, stray `about-us.html`) | Clean up/archive with explicit user approval |
| `L-04` | `FAIL` | `LOW` | `package-lock.json` (108 B) | Empty lockfile with no `package.json` — remove or add proper `package.json` |
| `L-05` | `FAIL` | `LOW` | 14 root HTML files, missing `robots.txt`/`sitemap.xml` | Add unique `meta description`, `canonical`, `og:title`, `robots.txt`, `sitemap.xml` |
| `L-06` | `FAIL` | `LOW` | [`index.html:1217`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html#L1217) | Add `rel="noopener noreferrer"` to external `target="_blank"` WhatsApp link |
| `L-07` | `PARTIAL` | `LOW` | [`_headers:8-19`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/_headers#L8-L19) | Overlapping `Cache-Control` rules on `/admin/css/*` & `/admin/js/*` — scope cleanly |
| `L-08` | `PARTIAL` | `LOW` | [`_redirects:1-4`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/_redirects#L1-L4) | `/admin/` redirects to `/admin/dashboard/` bypassing `admin/index.html` (safe via middleware; tidy up) |
| `L-09` | `PARTIAL` | `LOW` | `admin/js/pages/{settings.js:157, orders.js, categories.js, analytics.js, login.js:146}` | Missing QR live preview update, `alert_preferences` tab, invoice print modal, category delete/reorder UI, `hours` chart, initial `s.forbidden` message |
| `L-10` | `PARTIAL` | `LOW` | 13 root HTML files, missing `README.md`, `VADHANYA_PRODUCTION_READINESS_AUDIT.md:106` | Deduplicate cart/checkout HTML via `cart.js`; add `README.md`; redact historical demo password mention in prior audit file before public GitHub push |

---

## 15. Missing Features

1. **Customer Order Tracking & Standalone Late-UTR Submission Page (`track-order.html` + `GET /api/orders/track`)** — Essential for Manual UPI flow.
2. **Customer Account Header State, Profile, Logout & "My Orders" History** — `login.html` signs customers in, then redirects to `index.html` with no visible logged-in indicator or storefront logout button.
3. **Checkout Fields:** `email`, `city`, `state`, `pincode`, `coupon_code`, and dynamic shipping estimate display.
4. **Public Product Reviews Submission & Dynamic Display** — `reviews` table and admin moderation exist, but storefront has no review submission endpoint or live published-review rendering.
5. **Newsletter Subscription Endpoint** — `newsletter_subscribers` table exists with RLS, no `POST /api/newsletter` endpoint wired to storefront.
6. **Dynamic Storefront Catalog Sync** — Admin edits to products/prices/stock in Supabase affect server-side order pricing immediately, **but static HTML cards still display hardcoded prices/images** until storefront pages fetch `/api/store/catalog` (or build-time SSG).
7. **Admin Printable Invoice / Packing Slip Modal** — Not yet ported into live `admin/js/pages/orders.js`.
8. **Admin `alert_preferences` Settings Tab & Category Delete/Reorder Controls.**
9. **Password Reset & Google OAuth Flow** on `login.html` (plus Terms & Privacy Policy pages).
10. **Email/WhatsApp Order Notification Alerts** (free-tier integration such as Resend/Brevo if desired later — currently notifications are DB-only inside `/admin/notifications`).
11. **Session Refresh Token Handling** (`refresh_token` rotation) & **Cloudflare Turnstile / WAF Rate Limiting**.

---

## 16. Exact Files and Line References

- [`supabase/migrations/0001_initial_schema.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0001_initial_schema.sql#L1-L320) — 16 tables, separated statuses (`L171-172, 216`), `payment_config` default (`L294-301`), `timezone: "Asia/Kolkata"` (`L290`).
- [`supabase/migrations/0002_rls_and_rpcs.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L1-L610) — `customer_update_own_profile` (`L77-79`), `v_offer` (`L190, 262-286, 309`), guest customer insert (`L222-234`), `FOR UPDATE OF i` on `LEFT JOIN` (`L246-248`), `is not null` stock check (`L254`), `verify_manual_payment_atomic` (`L427-488`), `revoke execute` (`L605-609`).
- [`supabase/migrations/0003_storage_buckets.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0003_storage_buckets.sql#L1-L39) — Buckets & storage RLS.
- [`supabase/seed/catalog_seed.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/seed/catalog_seed.sql#L22-L32) — `millet-kanji-mix` (`L22`), `murungai-keerai-leaf-idli-podi` (`L32`).
- [`functions/_lib/supabase.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/_lib/supabase.js#L59-L188) — `buildCookie` (`L59-70`), `checkSameOrigin` (`L76-88`), `requireAdmin` (`L152-188`).
- [`functions/admin/_middleware.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/admin/_middleware.js#L17-L75) — Edge 302 auth guard.
- [`functions/api/admin/[[path]].js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js#L33-L638) — Hard limits (`L35, 378, 408, 433, 583, 591, 595`), UTC (`L52, 79-86, 134, 553`), **`weeklyLabels[0]` bug (`L135`)**, upload MIME (`L186`), error echoes (`L267, 303, 333, 486`), orphan Storage (`L299-308`), customer RBAC gap (`L431-440, 594-596`), notif delete (`L521-528`), unvalidated settings (`L616-625`).
- [`functions/api/orders.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/orders.js#L17-L80) — Price stripping (`L47-51`), raw error echo (`L75`).
- [`functions/api/orders/payment-reference.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/orders/payment-reference.js#L14-L42) — Raw error echo (`L38`).
- [`functions/api/auth/login.js:55`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/login.js#L55), [`customer-login.js:46`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-login.js#L46), [`customer-signup.js:22-53`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/customer-signup.js#L22-L53), [`logout.js:11-26`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/logout.js#L11-L26), [`session.js:10-12`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/auth/session.js#L10-L12).
- [`cart.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/cart.js#L21-L437) — `escHtml`/`safeImgUrl` (`L21-35`), `payUpi.disabled` (`L248`), `(est.)` (`L300`), `{ name, phone, address }` (`L375`), `innerHTML` (`L98, 235, 400, 411`).
- [`login.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/login.html#L676-L950) — `Remember me` (`L676`), `Forgot password?` (`L680`), Google buttons (`L688, 762`), Terms/Privacy (`L752`), Admin link (`L776-784`), inline `onclick` (`L800`), live auth fetches (`L880, 924`).
- [`index.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html#L626-L1273) — `Wheat Flour` (`L626`), **`millet-kanji-masala` (`L639`)**, `Fish Curry Masala` `19.webp` (`L650`), placeholders (`L1201, 1217`), wrapper `onclick` (`L1267`), `vadhanya@upi` (`L1273`).
- [`all-products.html:215, 402, 408`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/all-products.html#L402-L408), [`our-story.html:395`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/our-story.html#L395), [`product-spice.html:525, 650, 727, 733`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-spice.html#L525-L733), [`about-us.html:294-350`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/about-us.html#L294-L350).
- Admin pages: [`dashboard.js:30, 54, 118`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/dashboard.js#L30-L118), [`orders.js:145`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/orders.js#L145), [`payments.js:132-135`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/payments.js#L132-L135), [`offers.js:56-60, 80`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/offers.js#L56-L80), [`settings.js:62, 157`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/settings.js#L62-L157), [`login.js:146-154`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/login.js#L146-L154), [`categories.js:70`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/categories.js#L70), [`inventory.js:118`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/inventory.js#L118), [`products.js:146`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/products.js#L146), [`reviews.js:63`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/admin/js/pages/reviews.js#L63).
- Config: [`_headers`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/_headers#L1-L20), [`_redirects`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/_redirects#L1-L4), [`wrangler.toml`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/wrangler.toml#L1-L13), [`.gitignore`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/.gitignore#L1-L18), [`.env.example`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/.env.example#L1-L15).

---

## 17. Recommended Fixes in Priority Order

1. **P0 — Unblock Checkout SQL (`C-01`, `C-02`):** Fix `create_order_atomic` (`inner join` + separate inventory check; replace unassigned `v_offer` record checks with scalar vars) and add `H-10` payment state transition guards in `0002_rls_and_rpcs.sql`.
2. **P0 — Fix Linux-Breaking Paths & Broken Media (`C-03`, `H-08`):** Lowercase all 48 `assets/` refs across 14 root HTML files and fix `our-story.html:395` (`0802.mp4`).
3. **P0 — Fix Storefront Slug & UPI Bypass (`H-02`, `H-03`):** Change `index.html:639` to `millet-kanji-mix`; remove hardcoded `vadhanya@upi` and fix `.ck-pay-option` wrapper click bypass across all 13 storefront HTML pages.
4. **P1 — Fix Security & Backend Logic Bugs (`H-04`, `H-05`, `H-06`, `H-07`, `M-03`, `M-04`, `M-05`, `M-13`):** Fix `weeklyKeys[0]` date comparison, lock down `customers` & `reports` RBAC, restrict `customer_update_own_profile` columns, fix `session.js` `clearCookie` + token TTL/refresh strategy, check signup `customers` insert result, add `checkSameOrigin` to `logout.js`, strictly validate `store_settings`, and stop echoing raw DB error details.
5. **P1 — Bootstrap Local Integration Environment (`H-01`):** Initialize Git (first redact old demo password note in `VADHANYA_PRODUCTION_READINESS_AUDIT.md:106`), install `wrangler`, create a free Supabase project, run fixed migrations `0001`→`0002`→`0003` + `catalog_seed.sql`, insert real owner admin row, create local `.dev.vars`, and run `wrangler pages dev .`.
6. **P1 — Execute Real End-to-End Test Matrix:** Verify Admin login/RBAC, Customer signup/login, Storage upload (QR + product image), COD order lifecycle + cancel restock, Manual UPI order + UTR submit/reject/resubmit/verify, and RLS denial checks.
7. **P2 — Complete Checkout & Tracking UX (`H-11`, `M-01`, `M-02`, `M-09`, `M-14`, `M-15`):** Build `track-order.html` + status API; add `city`/`state`/`pincode`/`email`/`coupon_code` + shipping estimate preview; fix guest customer dedup & duplicate-line summing; add `UI.confirmAction` dialogs; unify `Wheat Flour` & `Fish Curry Masala`; fix 65 `#` search links and `9XXXXXXXXX` placeholders.
8. **P2 — Production Hardening & Performance (`H-09`, `M-06`, `M-07`, `M-08`, `M-10`, `M-11`, `M-12`, `M-16`):** Add Cloudflare Turnstile + WAF rate limits; paginate/aggregate in SQL using IST; split booked vs verified revenue; remove inline `onclick` & add CSP; wire or hide Forgot Password / Google buttons; compress videos & PNGs to WebP; clean up orphaned Storage objects & magic-byte MIME.
9. **P3 — Cleanup & SEO (`L-01`–`L-10`):** With explicit approval, remove/archive `demo-data.js`, `oracleJdk-27/`, asset duplicates & `assets/about-us.html`, empty `package-lock.json`; add SEO meta/canonical/OG, `robots.txt`, `sitemap.xml`, `rel="noopener noreferrer"`, clean `_headers` cache scoping, admin UX polish, and `README.md`.

---

## 18. Final Readiness Assessment

### Transparent Weighted Scoring Method

Each domain is scored `0–100` from **verified static evidence only**, weighted to sum to `100%`. Live E2E runtime verification is scored separately so untested cloud features are never disguised as passing.

| Domain | Weight | Static Score (0–100) | Weighted Points | Key Rationale |
|---|---:|---:|---:|---|
| 1. Frontend Storefront & Brand | 15% | 72 | 10.8 | Brand/marquee intact, FB removed, admin link added, XSS-safe `cart.js`; penalized for 48 case mismatches, `0802.mp4`, `millet-kanji-masala`, disabled UPI bypass, `#` links, missing SEO |
| 2. Admin Panel UI & Live Re-Wiring | 15% | 80 | 12.0 | 14/14 routes live-wired, zero `demo-data.js` loaded, RBAC UI gates; penalized for missing confirm dialogs, inline `onclick`, missing invoice/alert prefs/QR preview polish |
| 3. Supabase Schema, RLS & RPCs | 20% | 42 | 8.4 | Solid 16-table + RLS + Storage architecture; **heavily penalized for `C-01` + `C-02` guaranteed runtime crashes**, `H-06` column gap, `H-10` refund guard, `M-02` |
| 4. Backend / Pages Functions | 15% | 68 | 10.2 | 11/11 ESM valid, fail-closed middleware, magic-byte upload; penalized for `H-04`, `H-05`, `H-07`, `M-03`–`M-08`, `M-13`, `M-16` |
| 5. Order & Payment Workflow | 15% | 52 | 7.8 | COD + Manual UPI only, strict status separation, server-side pricing; penalized for `C-01`/`C-02`/`H-02`/`H-03`/`H-11`/`M-01` |
| 6. Security Posture | 10% | 74 | 7.4 | Zero live secrets, no `localStorage` auth trust, no public admin signup, edge 302; penalized for no CSP, no rate limit/Turnstile, `H-05`/`H-06` |
| 7. Deployment & DevOps Readiness | 10% | 35 | 3.5 | `.gitignore` & config templates present; penalized for no `.git`, `wrangler`, `.dev.vars`, 48 case mismatches, 28 MB assets, 369 MB JDK in root |
| **Static Code Readiness Subtotal** | **100%** | — | **60.1%** | `10.8 + 12.0 + 8.4 + 10.2 + 7.8 + 7.4 + 3.5 = 60.1` |

- **Live Runtime / End-to-End Integration Score:** **0.0% (`NOT TESTED`)** — no live Supabase credentials, `.dev.vars`, or `wrangler` runtime exist locally.
- **Combined Production Readiness Score** (`0.70 × Static + 0.30 × Live`): **`0.70 × 60.1 + 0.30 × 0 = 42.1%`**.

### Final Verdicts

- **Ready for local integration testing?** **NO — almost, but blocked right now by `C-01`, `C-02`, and `H-03`.** Once those 3 lines/blocks are patched (plus `H-04`/`H-05`/`H-06` ideally in the same commit), you can immediately spin up Supabase + `wrangler pages dev .` + `.dev.vars` for full local integration testing.
- **Ready for production deployment?** **NO.** Production requires resolving all Critical (`C-01`–`C-03`) and High (`H-01`–`H-11`) issues and passing the full live E2E test matrix listed in Section 10B.

### Exact Next Action

Apply the **minimal P0 patch bundle** to:
1. [`supabase/migrations/0002_rls_and_rpcs.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql) (`C-01`, `C-02`, `H-06`, `H-10`),
2. [`functions/api/admin/[[path]].js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js) (`H-04`, `H-05`),
3. [`index.html:639`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html#L639) (`H-03`),
4. The 14 root HTML files (`C-03` lowercase `assets/` refs + `H-02` remove `vadhanya@upi` / wrapper bypass), and
5. [`our-story.html:395`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/our-story.html#L395) (`H-08`).

After those fixes are approved and applied, create your free Supabase project, configure `.dev.vars` and `wrangler`, run migrations `0001`–`0003` + `catalog_seed.sql`, and execute the live COD + Manual UPI E2E test matrix.
