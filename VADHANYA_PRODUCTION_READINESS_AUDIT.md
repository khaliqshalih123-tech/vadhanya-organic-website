# Vadhanya Organic Farm — Production Readiness & Deep Code Audit

**Audit Date:** 20 December 2026  
**Audit Mode:** Read-Only Discovery & Architecture Blueprint (Zero existing source files modified, renamed, deleted, or deployed)  
**Target Stack (Zero-Cost-First):** GitHub (source control) · Cloudflare Pages + Pages Functions / Workers (edge hosting & privileged APIs) · Supabase (PostgreSQL, Auth, Storage, Realtime)

---

## Executive Summary

| Status | Summary |
|---|---|
| **What currently works** | Complete static multi-page organic storefront (14 HTML pages, responsive CSS, client-side cart drawer & search overlay, product pages, animated About Us illustration marquee), and a polished 14-route Admin Dashboard UI under `admin/` with responsive layouts, interactive SVG charts, and local Lucide icons. All **18/18** admin JS modules pass `node --check`. |
| **What is demo-only** | All admin authentication (`admin@vadhanya.demo`), customer login/signup forms (`login.html`), checkout submission (`cart.js:placeOrder()`), UPI ID notice (`vadhanya@upi`), and every metric/order/customer/payment/review/coupon/inventory record in `admin/js/demo-data.js` (`localStorage: vadhanyaAdminDemo_v1`). **Zero real business data exists in the repository.** |
| **What is missing** | Backend API, PostgreSQL database, real Auth/RBAC, server-side order & price calculation, real payment gateway/webhook verification, Supabase Storage for media uploads, `README.md`, `robots.txt`, `sitemap.xml`, `_headers`, `_redirects`, `wrangler.toml`, `.env.example`, and Git initialization (`.git` does not exist yet). |
| **What must be fixed (P0/P1)** | (1) **`oracleJdk-27/` (416 files, 369.09 MB)** sits in the repo root and is not in `.gitignore`. (2) **48 case-mismatched `assets/` paths** across all 14 storefront HTML files — they work on Windows but **404 on Linux / Cloudflare Pages**. (3) **Broken video `assets/0802.mp4`** in `our-story.html:395`. (4) **Placeholder phone/WhatsApp links** (`+919XXXXXXXXX`) in `index.html:1201,1217`. (5) **`innerHTML` DOM XSS risks** in `cart.js` and client-side price tampering risk at checkout. (6) **`cart.js:placeOrder()` silently discards orders** after displaying a success message. |
| **What can be preserved** | Existing static HTML/CSS/vanilla JS architecture, Vadhanya brand identity (Forest Green `#1F5E3B`, Leaf Green `#2e7d32`, Sage, Cream `#faf8f2`, Gold `#d9a441`, `Playfair Display` + `Poppins` + `Inter`), all unique product photography in `assets/`, the animated About Us `.au-cta` marquee, and the entire modular `admin/` UI design system. **No React/Next.js rewrite is required.** |
| **What should be changed** | Exclude/move `oracleJdk-27/` outside the repo; fix asset path casing, missing video, placeholder phone links, and `innerHTML` escaping; deduplicate/optimize oversized PNGs & the 14.52 MB video; extract shared storefront chrome/catalog loaders; wire Supabase PostgreSQL + Auth + Storage + Realtime via a thin Cloudflare Pages Functions / Workers API layer; add `.gitignore`, `_headers`, `_redirects`, `wrangler.toml`, and SQL migrations. |

---

## 1. Existing Project Architecture

- **Framework:** Pure **static HTML5 / CSS3 / Vanilla JavaScript** (no `package.json`, no bundler, no transpiler, no SSR).
- **Previous hosting signal:** `.gitignore` contains `# Local Netlify folder / .netlify` only.
- **Git status:** **Not a Git repository** (`.git` directory is absent).
- **External runtime dependencies:** Only **Google Fonts** (`Poppins`, `Playfair Display`, `Inter`) from `fonts.googleapis.com` / `fonts.gstatic.com`. Admin icons (`admin/js/icons.js`) and charts (`admin/js/charts.js`) are 100% locally bundled.
- **Unexpected root artifacts:**
  - `oracleJdk-27/` — **416 files, 369.09 MB** (Oracle JDK binaries/jmods; completely unrelated to this static web app).
  - `package-lock.json` — **108 bytes**, empty (`"packages": {}`), created externally with no `package.json`.

---

## 2. Complete Directory Inventory

Total project files **excluding `oracleJdk-27/`**: **100 files** (~`28.86 MB`).  
Including `oracleJdk-27/`: **516 files** (~`397.95 MB`).

### 2.1 Root Directory (19 files)
| File | Size | Lines | Role |
|---|---:|---:|---|
| `.gitignore` | 32 B | 2 | Ignores `.netlify` only (**critically incomplete**) |
| `package-lock.json` | 108 B | 6 | Empty lockfile (`"packages": {}`) with no `package.json` |
| `favicon.png` | 1,375 B | — | Site favicon |
| `style.css` | 60,088 B | 2,299 | Global storefront stylesheet (9 `@media`, 7 `!important`) |
| `cart.js` | 5,708 B | 151 | Client-side `localStorage` cart & non-persistent checkout UI |
| `index.html` | 75,134 B | 1,619 | Homepage (video hero, products, founder, reviews, heritage, footer) |
| `about-us.html` | 50,678 B | 1,062 | About Us page (includes animated `.au-cta` illustration marquee) |
| `all-products.html` | 25,033 B | 561 | Full product listing (18 cards) |
| `traditional-oils.html` | 28,324 B | 638 | Traditional & cold-pressed oils category page |
| `health-mixes.html` | 27,951 B | 621 | Health mixes category page |
| `spices-mixes.html` | 36,223 B | 797 | Spices & podis category page |
| `our-story.html` | 29,395 B | 694 | Story page (references missing `assets/0802.mp4`) |
| `login.html` | 38,832 B | 905 | Customer Login / Sign Up UI only (no backend auth) |
| `product-coconut-oil.html` | 16,973 B | 292 | Product detail page (Natural Coconut Oil) |
| `product-groundnut-oil.html` | 17,917 B | 336 | Product detail page (Groundnut Oil) |
| `product-pure-cow-ghee.html` | 16,955 B | 292 | Product detail page (Pure Cow Ghee) |
| `product-sathu-maavu.html` | 19,516 B | 536 | Product detail page (Sathu Maavu Mix) |
| `product-millet-kanji.html` | 16,337 B | 320 | Product detail page (Millet Kanji Mix) |
| `product-spice.html` | 33,742 B | 763 | Parameterized spice detail page (`?p=<slug>`) |

### 2.2 `admin/` Directory (34 files, `0.32 MB`)
- **Entry:** `admin/index.html` (557 B — redirects to `dashboard/` or `login/`)
- **Stylesheet:** `admin/css/admin.css` (62,624 B, 2,146 lines)
- **Shared JS:** `icons.js` (14.6 KB), `demo-data.js` (33.9 KB), `charts.js` (14.6 KB), `layout.js` (27.0 KB)
- **14 Route Shells (`admin/<route>/index.html`, ~1 KB each) + Page Modules (`admin/js/pages/<route>.js`):**
  - `login` (8.9 KB), `dashboard` (22.7 KB), `orders` (20.9 KB), `products` (17.3 KB), `categories` (9.8 KB), `inventory` (11.9 KB), `customers` (9.0 KB), `payments` (9.7 KB), `analytics` (7.8 KB), `notifications` (5.5 KB), `reviews` (8.0 KB), `offers` (11.1 KB), `reports` (9.6 KB), `settings` (15.6 KB)

### 2.3 `assets/` Directory (47 files, `28.05 MB`)
Contains 41 image files (`.webp`, `.png`, `.jpg`, `.svg`), 2 `.mp4` videos (`14.52 MB` + `1.64 MB`), **plus 1 stray HTML duplicate** (`assets/about-us.html`, 42.3 KB).

### 2.4 `oracleJdk-27/` Directory (416 files, `369.09 MB`)
Top-level entries: `LICENSE`, `README`, `bin`, `conf`, `include`, `jmods`, `legal`, `lib`, `release`. **Unrelated runtime bundle** — must NOT be committed to GitHub or deployed to Cloudflare.

---

## 3. Frontend Audit

### 3.1 Critical Defects
1. **48 Case-Mismatched Asset References (Will 404 on Cloudflare Pages / Linux):**  
   Every single customer HTML page has uppercase asset references while the actual files in `assets/` are all lowercase (see Section 5.2).
2. **Broken Video Source:** `our-story.html:395` references `<source src="assets/0802.mp4" type="video/mp4">`, which **does not exist** anywhere in `assets/`.
3. **Placeholder Contact Links on Homepage:**  
   - `index.html:1201` → `href="tel:+919XXXXXXXXX"` (footer uses `+91 99407 90241`).
   - `index.html:1217` → `href="https://wa.me/919XXXXXXXXX" target="_blank"` (placeholder number **and** missing `rel="noopener noreferrer"`).
4. **Silent Order Drop at Checkout:** `cart.js:116-134` (`placeOrder()`) prints a confirmation modal and empties `localStorage.vadhanyaCart` without sending data anywhere, persisting an order ID, or verifying payment.
5. **Broken Spice Product Links in Search Overlay:** In `index.html`, `all-products.html`, `health-mixes.html`, `spices-mixes.html`, and `traditional-oils.html`, **all 13 spice products** inside `const products = [...]` use `link: "#"` (dead link), whereas `about-us.html` links 6 of them to `product-spice.html?p=<slug>`.
6. **Inconsistent Storefront Catalog:** `Wheat Flour` (`₹48`, `assets/10.webp`) appears on `index.html:624` and `our-story.html:634` but is **absent from `all-products.html`** (18 cards). `Fish Curry Masala` displays `assets/19.webp` on `index.html:650` vs `assets/spice4.webp` on `all-products.html`.

### 3.2 Structural Duplication
- **Cart Overlay Markup:** Copy-pasted verbatim across **13/14** root HTML pages.
- **Search Overlay & Hardcoded `const products = [...]` Array:** Copy-pasted across **7/14** root HTML pages.
- **UPI Checkout Text (`vadhanya@upi`):** Hardcoded across **13/14** root HTML pages.
- **Footer Markup (`site-footer`):** Copy-pasted across **5/14** root HTML pages.
- **Inline `<style>` Blocks:** Present inside **14/14** root HTML pages (making CSS maintenance error-prone).
- **Non-semantic `openCart` reference check:** `cart.js` binds `#cartBtn` via `addEventListener`, while `placeOrder`/`showCheckout`/`updateQty`/`removeFromCart`/`closeCart`/`closeConfirm` rely on global inline `onclick="..."` attributes.

---

## 4. Admin Dashboard Audit

All 14 routes under `admin/` were verified via HTTP `200`, headless Chrome DOM rendering, `node --check`, and visual inspection (desktop `1440px`, tablet `768px`, mobile `390px` with zero overflow).

| Module (`/admin/...`) | Classification | Backing Store | Real Backend? | Notes |
|---|---|---|---|---|
| `login` | UI-Only (Demo Auth) | `localStorage: vadhanyaAdminDemoSession` | No | Auto-fill `admin@vadhanya.demo` / `vadhanya2026`; no server verification or RBAC |
| `dashboard` | UI-Only / Demo Data | `localStorage: vadhanyaAdminDemo_v1` | No | 6 KPI cards, Daily/Weekly/Monthly SVG chart, donut, recent orders, activity, low-stock restock |
| `analytics` | UI-Only / Demo Data | Hardcoded static `DATASETS` in `analytics.js` | No | Interactive `7D`/`30D`/`90D`/`YTD` charts + CSV export |
| `products` | Partially Functional (Local CRUD) | `vadhanyaAdminDemo_v1` | No | Add/edit/delete/toggle/filter/table-or-grid/CSV work locally; edits do **not** update customer HTML |
| `categories` | Partially Functional (Local CRUD) | `vadhanyaAdminDemo_v1` | No | Reorder priority, toggle visibility, add/edit locally |
| `inventory` | Partially Functional (Local CRUD) | `vadhanyaAdminDemo_v1` | No | Batch stock adjustments & movement log persist locally only |
| `orders` | Partially Functional (Local CRUD) | `vadhanyaAdminDemo_v1` | No | Filter, bulk status update, detail drawer, notes, invoice print preview, add sample order |
| `customers` | UI-Only / Demo Data | `vadhanyaAdminDemo_v1` | No | Synthetic `@example.demo` / `+91 90000 00XXX` profiles; notes editable locally |
| `payments` | Read-Only UI Preview | `vadhanyaAdminDemo_v1` | No | `DEMO-TXN-*` ledger; refund button intentionally disabled (no gateway connected) |
| `reviews` | Partially Functional (Local Mod) | `vadhanyaAdminDemo_v1` | No | Star filter, approve/hide, reply modal persisted locally |
| `offers` | Partially Functional (Local CRUD) | `vadhanyaAdminDemo_v1` | No | Coupon voucher cards, copy code, toggle, create/edit/delete locally |
| `notifications` | Partially Functional (Local State) | `vadhanyaAdminDemo_v1` | No | Filter, mark read/unread, dismiss, clear read |
| `reports` | Partially Functional (Client Export) | `vadhanyaAdminDemo_v1` | No | Working CSV downloads (`vadhanya-DEMO-*.csv`) & print preview; scheduled digests are UI-only |
| `settings` | Partially Functional (Local State) | `vadhanyaAdminDemo_v1`, `vadhanyaSidebarCollapsed`, `sessionStorage: vadhanyaDemoBannerHidden` | No | Payment integration & team invite controls are preview-only |

---

## 5. Asset and Image Audit

### 5.1 Broken Reference (1)
| File | Missing Reference | Impact |
|---|---|---|
| `our-story.html:395` | `assets/0802.mp4` | Video fails to load on `/our-story.html` |

### 5.2 Case-Mismatch References (48 total — BREAK ON LINUX / CLOUDFLARE)
| HTML Reference | Actual File on Disk | Affected Pages |
|---|---|---|
| `assets/cropped-Vadhanya-logo-1-x-1-in-1-300x110.webp` | `assets/cropped-vadhanya-logo-1-x-1-in-1-300x110.webp` | All 14 root HTML pages (19 refs) |
| `assets/Vadhanya-Organic-farm-Ghee-.webp` | `assets/vadhanya-organic-farm-ghee-.webp` | `about-us`, `all-products`, `health-mixes`, `index`, `our-story`, `product-coconut-oil`, `product-groundnut-oil`, `product-pure-cow-ghee`, `spices-mixes`, `traditional-oils` (13 refs) |
| `assets/WhatsApp-Image-2026-01-20-at-21.11.08-768x1024.webp` | `assets/whatsapp-image-2026-01-20-at-21.11.08-768x1024.webp` | `about-us`, `index` |
| `assets/Vadhanya-pongal-theme-{3,4,5,6}-150x150.webp` | `assets/vadhanya-pongal-theme-{3,4,5,6}-150x150.webp` | `index` (6 refs) |
| `assets/Vadhanya-pongal-theme-7-scaled.webp` | `assets/vadhanya-pongal-theme-7-scaled.webp` | `about-us` |
| `assets/Vadhanya-pongal-theme-11-scaled.webp` | `assets/vadhanya-pongal-theme-11-scaled.webp` | `index` |
| `assets/Vadhanya-Organic-Farm-container-banner.webp` | `assets/vadhanya-organic-farm-container-banner.webp` | `our-story` (2 refs) |
| `assets/Vadhanya-Organic-farm-product-images-2.webp` | `assets/vadhanya-organic-farm-product-images-2.webp` | `index` |
| `assets/Organic-Coconut-Oil-.jpg` | `assets/organic-coconut-oil-.jpg` | `index` |
| `assets/Gemini_Generated_Image_xccit2xccit2xcci.png` | `assets/gemini_generated_image_xccit2xccit2xcci.png` | `traditional-oils` |

*(Note: `style.css` line 891 and `index.html:1202,1218` contain `http://www.w3.org/2000/svg` XML namespaces — those are benign, not insecure HTTP requests.)*

### 5.3 Product-to-Image Mapping (`all-products.html` + `index.html`)
| Product Name | Listed Sale Price | Primary Asset | Notes |
|---|---:|---|---|
| Groundnut Oil | ₹333 | `assets/6.webp` (1600×1600) | Has `product-groundnut-oil.html` |
| Natural Coconut Oil | ₹432 | `assets/oil2.webp` (300×300) | Duplicate of `21-300x300.webp` |
| Pure Cow Ghee | ₹1,334 | `assets/vadhanya-organic-farm-ghee-.webp` (1600×1600) | Case mismatch in HTML |
| Sathu Maavu Mix | ₹349 | `assets/sathu maavu.webp` (300×300) | Filename contains space |
| Millet Kanji Mix | ₹349 | `assets/14.webp` (1571×2000) | Has `product-millet-kanji.html` |
| Wheat Flour | ₹48 | `assets/10.webp` (1600×1600) | On `index.html` & `our-story.html`; **missing from `all-products.html`** |
| Chicken Mutton Masala | ₹11.00 | `assets/spice 1.webp` (300×300) | Filename contains space |
| Coriander Powder | ₹15.50 | `assets/spice2.webp` (300×300) | Confirm pack size vs price |
| Curry Leaf Podi | ₹234 | `assets/spice 3.webp` (300×300) | Filename contains space |
| Fish Curry Masala | ₹143 | `assets/spice4.webp` / `assets/19.webp` | Different images across pages |
| Garam Masala | ₹189 | `assets/spice5 copy.webp` (300×300) | Filename contains space & `copy` |
| Idli Podi | ₹234 | `assets/spice6.webp` (300×300) | — |
| Kuzhambu Milagai Thool | ₹143 | `assets/spice7.webp` (300×300) | — |
| Mama Veetu Sambar Podi | ₹286 | `assets/spice8.webp` (300×300) | — |
| Murungai Keerai Leaf Idli Podi | ₹239 | `assets/spice9.webp` (300×300) | — |
| Parupu Podi | ₹234 | `assets/spice10.webp` (300×300) | — |
| Pudina Idli Podi | ₹19.50 | `assets/spice11.webp` (300×300) | Confirm pack size vs price |
| Red Chilli Powder | ₹123 | `assets/spice12.webp` (300×300) | — |
| Turmeric Powder | ₹19.50 | `assets/spice13.webp` (300×300) | Duplicate `spice13 (1).webp` exists |

### 5.4 Exact Duplicate Assets (SHA-256 Verified)
1. `assets/21-300x300.webp` == `assets/oil2.webp` (`13,362 B`, SHA-256 prefix `5991f52c7708bfe9`)
2. `assets/spice13 (1).webp` == `assets/spice13.webp` (`12,192 B`, SHA-256 prefix `b0cfd0a504719f7f`)

### 5.5 Unused Assets (`assets/` — verify before deletion)
- `assets/about-us.html` (`42,323 B`) — stale pre-animation copy of root `about-us.html`
- `assets/1faf6-1f3fb.svg` (`1,390 B`)
- `assets/21-300x300.webp` (`13,362 B` — duplicate of `oil2.webp`)
- `assets/cropped-vadhanya-logo-1-x-1-in-2-32x32.webp` (`618 B` — favicon candidate)
- `assets/spice13 (1).webp` (`12,192 B` — duplicate of `spice13.webp`)
- `assets/vadhanya-organic-farm-product-images.webp` (`119,296 B`)

### 5.6 Filename Hygiene
6 asset filenames contain spaces/parentheses (`sathu maavu.webp`, `spice 1.webp`, `spice 3.webp`, `spice banner.jpg`, `spice5 copy.webp`, `spice13 (1).webp`), requiring URL-encoding during migration. Rename to kebab-case only during Stage 2 after updating every reference atomically.

---

## 6. Backend and Database Findings

Exhaustive keyword scan across all HTML, CSS, and JS files:
- **Supabase / Firebase / PostgreSQL / MySQL / MongoDB:** **NONE found.**
- **REST API endpoints (`/api/...`), `fetch()`, `XMLHttpRequest`:** **NONE found.**
- **Serverless functions / Cloudflare Workers / Netlify Functions:** **NONE found.**
- **Real payment gateways (Razorpay / Stripe / Paytm / PhonePe):** **NONE configured.** (Mentions exist solely as read-only preview text in `admin/js/pages/settings.js`; storefront shows static `vadhanya@upi` text.)
- **Environment files (`.env`, `.env.example`, `wrangler.toml`, `_headers`, `_redirects`):** **NONE exist.**
- **Real Auth / Sessions / RBAC / RLS / Migrations / SQL Schemas:** **NONE exist.**

**Conclusion:** The application is currently **100% client-side static frontend**.

---

## 7. Demo Data vs Real Business Data

| Category | Source | Classification |
|---|---|---|
| Brand name, public email (`Info@vadhanya.com`), public phone (`+91 99407 90241`), Gudiayatham address, founder name (Nithin Kumar P), Agaram 10% pledge | Existing storefront HTML (`index.html`, `about-us.html`) | **Existing Public Brand Info** |
| 18–19 product names, images, and listed prices (`all-products.html`, `index.html`, `spices-mixes.html`, etc.) | Existing storefront HTML | **Existing Catalog Seed** (verify GST/MRPs/pack weights before launch — e.g., `₹11`–`₹19.50` sachets) |
| All `admin/js/demo-data.js` orders, customers (`@example.demo`), revenue curves, stock counts, batch codes, `DEMO-TXN-*` payments, reviews, coupons, notifications, activity, exports | `admin/js/demo-data.js` | **100% Synthetic Demo Data** (must be wiped/replaced via Supabase once approved) |
| `localStorage` keys (`vadhanyaCart`, `vadhanyaAdminDemo_v1`, `vadhanyaAdminDemoSession`, `vadhanyaSidebarCollapsed`) & `sessionStorage` (`vadhanyaDemoBannerHidden`) | Browser storage | **Client-only preview/cart state** |

---

## 8. Security Vulnerabilities & Risks

| Severity | Finding | Location | Remediation |
|---|---|---|---|
| **Critical** | No real admin authentication or server-side authorization; anyone can visit `/admin/dashboard/` directly | `admin/js/pages/login.js`, `admin/index.html`, all `admin/*` routes | Enforce **Supabase Auth** + server-verified `admin_users` role check on every protected Pages Function / Worker API **and** via PostgreSQL RLS |
| **Critical** | Client-trusted cart prices scraped from DOM & mutable `localStorage` | `product-*.html`, `all-products.html`, `cart.js` | Never accept prices/totals/discounts from client on checkout; compute exclusively server-side in PostgreSQL RPC / Worker |
| **Critical** | Checkout silently confirms & discards orders without backend storage or payment verification | `cart.js:116-134` | Wire checkout to `POST /api/orders` (Cloudflare Function → Supabase transaction) returning real order number |
| **High** | Stored/Reflected **DOM XSS** via unescaped `innerHTML` concatenation (`phone`, `i.name`, `i.img`, `i.id`) | `cart.js:71-81,111,123` | Replace string `innerHTML` with `textContent` / DOM element builders or strict HTML escaping |
| **High** | No HTTP security headers (`CSP`, `HSTS`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`) | Missing `_headers` | Add Cloudflare Pages `_headers` with strict CSP, `nosniff`, `DENY`/`SAMEORIGIN`, HSTS |
| **Medium** | Widespread inline event handlers (`onclick=`, etc.) block a strict CSP without `'unsafe-inline'` | 13 root HTMLs + `cart.js` + 9 admin JS modules | Refactor inline handlers to `addEventListener` / event delegation |
| **Medium** | `admin/js/charts.js` interpolates chart labels/names directly into SVG/tooltip `innerHTML` | `admin/js/charts.js` (4 `innerHTML` sites) | Escape all dynamic labels via shared `esc()` helper before connecting live DB strings |
| **Medium** | Customer `login.html` accepts arbitrary email + 6-char password with no real Auth; Terms/Privacy are `#` | `login.html:848-877` | Integrate Supabase Auth (email/password + optional Google OAuth), create real Terms/Privacy pages |
| **Medium** | `robots.txt` missing; admin HTML has `noindex`, storefront lacks sitemap/robots hygiene | Root | Add `robots.txt` disallowing `/admin/` & `/api/`, plus `sitemap.xml` |
| **Low** | Reverse tabnabbing: `target="_blank"` missing `rel="noopener noreferrer"` | `index.html:1217` | Add `rel="noopener noreferrer"` |
| **Low** | Secret-exposure prevention check | Repo-wide | **PASS (currently clean):** zero API keys, JWT secrets, or service-role keys found. Never put `SUPABASE_SERVICE_ROLE_KEY` in frontend JS. |
| **Future Rule** | File uploads (product images) & public Storage buckets | Stage 8 | Validate MIME type, magic bytes, extension, and size (≤ 2 MB) server-side; admin-only `INSERT/UPDATE/DELETE` RLS on `product-images` bucket |

---

## 9. Performance Issues

1. **14.52 MB Hero Video:** `assets/can_u_remove_the_first_cartoon_gwr_video_mvp.mp4` (`traditional-oils.html:349`) is massive for mobile visitors (though under Cloudflare Pages' 25 MiB per-file limit). Re-encode to H.264/MP4 ~2–3 MB (or WebM + poster) with `preload="metadata"`.
2. **Uncompressed Oversized PNGs (~9.6 MB across 5 PNGs):**
   - `assets/77c1e3d0-3436-4b8a-87bf-9533b82e7e22.png` — **2.63 MB** (`1536×1024`)
   - `assets/banner3.png` — **2.13 MB** (`1717×916`)
   - `assets/gemini_generated_image_xccit2xccit2xcci.png` — **1.96 MB** (`1574×656`)
   - `assets/77eb9f59-5bd8-424e-a4c0-e77834b014ff.png` — **1.84 MB** (`1717×916`)
   - `assets/46e3c65b-dc4f-40a1-98c6-f14247514e53.png` — **0.84 MB** (`2161×728`)
   Converting to WebP (quality 80–85) typically cuts these by **70–85%** (~1.5–2 MB total instead of 9.4 MB).
3. **Repository Bloat (`oracleJdk-27/`):** 369 MB must be removed from repo tracking before Git/CI.
4. **Image Loading Attributes:** Add `loading="lazy" decoding="async"` and explicit `width`/`height` attributes to below-the-fold images to eliminate CLS.
5. **Caching:** Configure immutable long-term `Cache-Control` headers for versioned static assets via `_headers`.
6. **CSS/JS Duplication:** 60 KB `style.css` + large per-page inline `<style>` and duplicated product arrays bloat HTML transfer size and cache misses.

---

## 10. Duplicate & Unused File Candidates (Verify Before Removal)

| Path | Size | Reason | Action |
|---|---:|---|---|
| `oracleJdk-27/` | 369.09 MB | Unrelated JDK installation | Move outside repo + add to `.gitignore` |
| `package-lock.json` | 108 B | Empty lockfile with no `package.json` | Safe to remove during Stage 1 |
| `assets/about-us.html` | 42.3 KB | Stale duplicate of root `about-us.html` | Safe to remove after confirming nothing references it |
| `assets/spice13 (1).webp` | 12.2 KB | Byte-for-byte duplicate of `spice13.webp` | Safe to remove during Stage 2 |
| `assets/21-300x300.webp` | 13.4 KB | Byte-for-byte duplicate of `oil2.webp` | Safe to remove during Stage 2 |
| `assets/1faf6-1f3fb.svg` | 1.4 KB | Unreferenced emoji SVG | Confirm manually, then archive/remove |
| `assets/vadhanya-organic-farm-product-images.webp` | 119.3 KB | Unreferenced product photo | Confirm if needed for catalog before removing |
| `assets/cropped-vadhanya-logo-1-x-1-in-2-32x32.webp` | 0.6 KB | Unreferenced 32×32 logo | Keep as favicon candidate or remove |

---

## 11. Recommended Production Architecture

**Decision: Keep Static HTML / CSS / Vanilla JS (No Framework Rewrite).**  
- **Why:** Fast, zero-build, SEO-friendly, near-zero JS bundle, preserves 100% of the existing storefront and 14-route admin UI, and fits Cloudflare Pages free tier effortlessly. React/Vite would add build complexity and migration risk without clear ROI for a ~20–100 SKU catalog.

```text
Browser (Customer Storefront + /admin/*)
   │  HTTPS + strict CSP (_headers)
   ▼
Cloudflare Pages (Static Assets + Clean URLs)
   ├── Static HTML / CSS / JS / Optimized Media
   └── Cloudflare Pages Functions (/api/*)   [Holds SUPABASE_SERVICE_ROLE_KEY as encrypted secret]
          ├── POST /api/orders               (Server-side price/coupon/stock validation + order creation)
          ├── GET  /api/orders/:id/track     (Token/phone-verified public order tracking)
          ├── POST /api/reviews              (Validated customer review submission)
          ├── POST /api/newsletter           (Rate-limited signup)
          └── /api/admin/*                   (Verifies Supabase JWT + admin_users.role before privileged ops)
                 │
                 ▼
Supabase (Free Tier)
   ├── PostgreSQL + RLS (Row Level Security on every table)
   ├── Supabase Auth (Customers + Admin RBAC)
   ├── Supabase Storage (`product-images` public read, admin-only write)
   └── Supabase Realtime (Optional live order & low-stock notifications in /admin)
```

- **Read-only public catalog** (active products, categories, approved reviews, active public banners/offers) can be queried directly via the **Supabase public anon key** (strictly scoped by RLS `SELECT` policies) OR via cached `/api/catalog`.
- **All sensitive writes, price totals, stock decrements, order management, and refunds** happen **only** server-side (PostgreSQL RPCs / Cloudflare Pages Functions).

---

## 12. Proposed Folder Structure (Before → After)

```text
BEFORE (Current)                         AFTER (Production-Ready)
├── oracleJdk-27/        (369 MB!)       (Moved out of repo & gitignored)
├── .gitignore           (2 lines)       ├── .gitignore
├── package-lock.json    (empty)         ├── README.md
├── favicon.png                          ├── .env.example
├── index.html                           ├── wrangler.toml
├── about-us.html                        ├── _headers
├── all-products.html                    ├── _redirects
├── traditional-oils.html                ├── robots.txt
├── health-mixes.html                    ├── sitemap.xml
├── spices-mixes.html                    ├── favicon.png
├── our-story.html                       ├── index.html
├── login.html                           ├── about-us.html
├── product-*.html       (6 files)       ├── all-products.html
├── style.css                            ├── traditional-oils.html
├── cart.js                              ├── health-mixes.html
├── assets/              (47 files)      ├── spices-mixes.html
│   ├── about-us.html    (duplicate)     ├── our-story.html
│   ├── spice13 (1).webp (duplicate)     ├── login.html
│   ├── 21-300x300.webp  (duplicate)     ├── product-*.html
│   └── ... (mixed PNG/WebP/MP4)         ├── privacy.html / terms.html
└── admin/               (34 files)      ├── assets/        (deduped, kebab-case, WebP + compressed MP4)
    ├── css/admin.css                    ├── js/
    ├── js/{icons,charts,layout,         │   ├── config.js       (public SUPABASE_URL + ANON_KEY only)
    │       demo-data}.js                │   ├── storefront.js   (shared catalog/search/header loader)
    ├── js/pages/*.js    (14 files)      │   └── cart.js         (XSS-safe + /api/orders checkout)
    └── */index.html     (15 files)      ├── css/style.css       (moved or kept at style.css w/ redirect)
                                         ├── admin/
                                         │   ├── css/admin.css
                                         │   ├── js/api-client.js  (real Supabase Auth + /api/admin/*)
                                         │   ├── js/{icons,charts,layout}.js
                                         │   ├── js/pages/*.js     (14 modules, demo-data removed/gated)
                                         │   └── */index.html      (15 files)
                                         ├── functions/
                                         │   └── api/
                                         │       ├── orders.js
                                         │       ├── reviews.js
                                         │       ├── newsletter.js
                                         │       └── admin/[[path]].js
                                         └── supabase/
                                             ├── migrations/0001_initial_schema.sql
                                             ├── migrations/0002_rls_policies.sql
                                             ├── migrations/0003_storage_buckets.sql
                                             └── seed/catalog_seed.sql (real catalog only)
```

---

## 13. Database Design (Supabase PostgreSQL)

Key principles: `uuid` PKs, `numeric(10,2)` for INR amounts (never floats), `timestamptz`, foreign keys with explicit `ON DELETE`, check constraints, indexes on filter/join keys, and **RLS enabled on every table**.

### Core Tables
1. **`categories`** — `id`, `name`, `slug` (UNIQUE), `description`, `theme`, `icon`, `sort_order`, `is_active`, `created_at`, `updated_at`
2. **`products`** — `id`, `sku` (UNIQUE), `category_id` (FK → `categories`), `name`, `slug` (UNIQUE), `description`, `unit_label`, `price_inr` (`>= 0`), `mrp_inr` (`>= price_inr` or null), `cost_inr`, `tags` (`text[]`), `is_active`, `is_featured`, `created_at`, `updated_at`
3. **`product_images`** — `id`, `product_id` (FK → `products` ON DELETE CASCADE), `storage_path`, `alt_text`, `sort_order`, `is_primary`
4. **`inventory`** — `product_id` (PK, FK → `products` ON DELETE CASCADE), `quantity_on_hand` (`>= 0`), `low_stock_threshold` (`>= 0`), `batch_code`, `expires_on`, `updated_at`
5. **`inventory_movements`** — `id`, `product_id` (FK), `delta` (`integer != 0`), `reason`, `note`, `actor_user_id` (FK → `auth.users`), `created_at`
6. **`customers`** — `id` (PK, FK → `auth.users` nullable for guest checkout), `full_name`, `email`, `phone`, `default_address`, `city`, `state`, `pincode`, `segment`, `notes`, `created_at`, `updated_at`
7. **`orders`** — `id`, `order_number` (UNIQUE, e.g. `VDH-2026-0001`), `customer_id` (FK → `customers` nullable), `shipping_name`, `shipping_phone`, `shipping_address`, `shipping_city`, `shipping_state`, `shipping_pincode`, `subtotal_inr`, `discount_inr`, `shipping_inr`, `total_inr`, `coupon_code`, `payment_method` (`'cod'|'upi_manual'|'gateway'`), `payment_status` (`'pending'|'paid'|'failed'|'refunded'`), `status` (`'pending'|'processing'|'shipped'|'delivered'|'cancelled'`), `admin_note`, `created_at`, `updated_at`
8. **`order_items`** — `id`, `order_id` (FK → `orders` ON DELETE CASCADE), `product_id` (FK → `products`), `product_name_snapshot`, `sku_snapshot`, `unit_price_inr`, `quantity` (`> 0`), `line_total_inr`
9. **`payments`** — `id`, `order_id` (FK → `orders`), `provider` (`'cod'|'upi_manual'|'razorpay'|'stripe'`), `provider_ref`, `amount_inr`, `currency` (`'INR'`), `status`, `raw_event_sanitized` (`jsonb`), `verified_at`, `created_at` *(Never configure live gateway until merchant KYC & webhooks are approved.)*
10. **`reviews`** — `id`, `product_id` (FK → `products`), `customer_id` (FK nullable), `author_name`, `city`, `rating` (`1..5`), `title`, `body`, `admin_reply`, `status` (`'pending'|'published'|'hidden'`), `verified_purchase`, `created_at`
11. **`offers`** — `id`, `code` (UNIQUE uppercase), `title`, `description`, `offer_type` (`'percentage'|'fixed'|'free_shipping'`), `value_num`, `min_order_inr`, `category_scope_id` (FK nullable), `usage_limit`, `used_count`, `starts_at`, `ends_at`, `is_active`
12. **`admin_users`** — `user_id` (PK, FK → `auth.users`), `role` (`'owner'|'order_manager'|'inventory_staff'|'support'`), `display_name`, `is_active`, `created_at`
13. **`notifications`** — `id`, `category` (`'order'|'inventory'|'review'|'system'`), `severity`, `title`, `body`, `link_route`, `is_read`, `created_at`
14. **`store_settings`** — `key` (PK), `value` (`jsonb`), `is_public` (`boolean`), `updated_at`
15. **`newsletter_subscribers`** — `id`, `email` (UNIQUE), `created_at`

### Indexes & Integrity Rules
- Indexes: `products(category_id, is_active)`, `orders(status, created_at DESC)`, `orders(customer_id)`, `order_items(order_id)`, `payments(order_id)`, `reviews(product_id, status)`, `inventory_movements(product_id, created_at DESC)`, `notifications(is_read, created_at DESC)`.
- Atomic RPC `create_order_atomic(...)` verifies active product prices, applies valid offer code, decrements `inventory.quantity_on_hand` conditionally (preventing overselling), inserts `orders` + `order_items` + `payments` + `notifications` inside one PostgreSQL transaction.

### RLS Access Policy Matrix
- Helper function `public.is_admin()` (`SECURITY DEFINER`, checks `exists (select 1 from admin_users where user_id = auth.uid() and is_active)`).
- Public (`anon`): `SELECT` only on active `categories`, active `products`, `product_images`, published `reviews`, active public `offers`, and `store_settings` where `is_public = true`.
- Authenticated customer (`auth.uid()`): `SELECT`/`UPDATE` own `customers` row; `SELECT` own `orders` & `order_items`; `INSERT` pending `reviews`.
- Admin (`is_admin()`): Scoped CRUD by `admin_users.role` (`owner` full access; `inventory_staff` inventory/products; `order_manager` orders/customers; `support` reviews/notifications).
- `payments` writes, `orders` creation with price validation, and `offers.used_count` increments: **service-role / RPC only**, never open `INSERT`/`UPDATE` to `anon`.

---

## 14. Cloudflare Deployment Configuration

- **Product:** Cloudflare Pages (with Pages Functions in `functions/api/`).
- **Build Command:** *(none — pure static HTML/CSS/JS)*.
- **Output Directory:** `.` (project root, after moving `oracleJdk-27/` out).
- **Routing:** Clean URLs work natively for `/admin/login`, `/admin/dashboard`, ..., `/admin/settings` via `admin/<route>/index.html`. Do **not** add an SPA catch-all redirect to `/index.html` (this is a multi-page site).
- **`_redirects`:** Redirect `/admin` → `/admin/dashboard/` (`302`) and optionally `/products` → `/all-products.html` (`301`).
- **`_headers`:**
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `X-Frame-Options: SAMEORIGIN`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - Content-Security-Policy (after removing inline event handlers in Stage 3)
  - Long-lived `Cache-Control` for `/assets/*` and `/admin/css/*`
- **Secrets (Cloudflare Dashboard → Encrypted Environment Variables, never committed):**
  - `SUPABASE_URL` (public)
  - `SUPABASE_ANON_KEY` (public)
  - `SUPABASE_SERVICE_ROLE_KEY` (**encrypted secret, server-side Functions only**)
  - Optional later: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`

---

## 15. Supabase Integration Plan

1. Create a new Supabase project in `ap-south-1` (Mumbai — lowest latency for Tamil Nadu / South India).
2. Run SQL migrations in order: `0001_initial_schema.sql` → `0002_rls_policies.sql` → `0003_storage_buckets.sql`.
3. Create Storage bucket `product-images` (public read, admin-only write, `file_size_limit: 2097152`, allowed MIME: `image/webp, image/jpeg, image/png`).
4. Enable Email/Password Auth (plus optional Google OAuth after configuring redirect URLs).
5. Insert the first real `admin_users` row (`role = 'owner'`) manually via SQL Editor after creating the owner account in Supabase Auth.
6. Seed real catalog products/categories from `all-products.html` + `index.html` (`Wheat Flour`) once prices, pack sizes, and GST/MRPs are confirmed by the business owner.
7. Optionally subscribe `/admin/dashboard` and `/admin/orders` to Supabase Realtime (`orders`, `inventory`, `notifications`) so new orders & low-stock alerts appear live.

---

## 16. GitHub Preparation

- Update `.gitignore` to include:
  ```gitignore
  .netlify
  .wrangler
  .env
  .env.*
  !.env.example
  .dev.vars
  node_modules/
  oracleJdk-27/
  .DS_Store
  Thumbs.db
  ```
- Create `.env.example` with placeholder keys only (`SUPABASE_URL=`, `SUPABASE_ANON_KEY=`, `SUPABASE_SERVICE_ROLE_KEY=`).
- Create `README.md` with local preview command (`python -m http.server 8000`), directory overview, and deployment notes.
- Initialize Git (`git init`), verify `git status` shows **no JDK, no secrets, no temp files**, and commit to a private GitHub repo connected to Cloudflare Pages.

---

## 17. Free-Tier Limitations & Realistic Cost Watchouts

Free-tier quotas change periodically — verify current vendor pricing pages before launch:
- **GitHub (Free):** Unlimited public/private repos; soft file limit `50 MB` warning / `100 MB` hard block (why `oracleJdk-27/` MUST be excluded).
- **Cloudflare Pages (Free):** Unlimited static bandwidth/requests within fair use; `500` builds/month; **25 MiB max single file size** (current largest file is `14.52 MB`, safe but optimize anyway); Pages Functions share Workers free limits (`100,000` requests/day, CPU time cap per request).
- **Supabase (Free):** `500 MB` PostgreSQL database, `1 GB` file storage, `5 GB` egress/month (`5 GB` cached), `50,000` MAUs, **free projects pause after 7 days of inactivity** (keep-alive or Pro upgrade recommended once real orders run daily), limited automated backups.
- **Costs that may eventually be required:** Custom domain renewal (`.com`), transactional email service (Resend/Brevo free tiers exist for low volume), payment gateway transaction fees (Razorpay ~2% + GST; no free gateway for real cards/UPI auto-settlement), and **Supabase Pro** once daily uptime/PITR backups/no-pause matter for live e-commerce.

---

## 18. Prioritized 10-Stage Implementation Roadmap

| Stage | Goal | Files Affected | Changes Required | Dependencies | Risks | Testing Procedure | Expected Result |
|---|---|---|---|---|---|---|---|
| **1** | Preserve & clean safely | `.gitignore`, `README.md`, `.env.example`, `package-lock.json`, `assets/about-us.html`, `oracleJdk-27/` | Back up folder, move `oracleJdk-27/` outside repo, update `.gitignore`, remove verified empty/stale duplicates, init Git | Owner approval of duplicate list | Deleting needed file | `git status` + compare backup checksums | Clean ~28 MB repo ready for GitHub |
| **2** | Fix broken/case-mismatched assets & frontend bugs | All 14 root HTMLs, `our-story.html`, `index.html`, `assets/` | Lowercase all 48 asset refs, fix `0802.mp4`, replace `9XXXXXXXXX` links, add `noopener noreferrer`, fix spice search links & `Wheat Flour`, normalize filenames | Stage 1; owner provides real `0802.mp4` & WhatsApp # | Broken link after rename | Run Python case-sensitive ref audit + headless Chrome `naturalWidth` check | `0` broken refs, `0` case mismatches |
| **3** | Security hardening & asset optimization | `cart.js`, storefront HTMLs, `_headers`, `_redirects`, `robots.txt`, `sitemap.xml`, `assets/` | Escape all `innerHTML` in `cart.js` & `charts.js`, remove inline handlers (strict CSP), convert heavy PNGs to WebP, compress 14.52 MB video, add lazy-loading | Stage 2 | Visual regression on compressed media | Screenshot diff + XSS payload test in cart/checkout | Safe DOM rendering & fast mobile LCP |
| **4** | Build Supabase schema, RLS & Functions API | `supabase/migrations/*.sql`, `functions/api/**`, `wrangler.toml` | Create tables, constraints, indexes, `is_admin()`, atomic order RPC, RLS, Storage bucket, `/api/orders`, `/api/reviews`, `/api/admin/*` | Stage 1; Supabase project created | Misconfigured RLS leaking PII | Negative tests with `anon` vs customer vs admin JWTs | Secure, tested backend API & DB |
| **5** | Connect storefront to real catalog & checkout | `js/config.js`, `js/storefront.js`, `cart.js`, storefront HTMLs | Load live products/prices from Supabase; submit checkout to `POST /api/orders`; show real order number & payment instructions | Stage 3–4; confirmed real prices | Stale static card prices | End-to-end guest & logged-in order flow | Real persisted orders with server-verified totals |
| **6** | Connect admin Auth & RBAC | `admin/index.html`, `admin/js/api-client.js`, `admin/js/pages/login.js`, `admin/js/layout.js` | Replace demo session with Supabase Auth; redirect unauthenticated users to `/admin/login/`; enforce roles on API & UI | Stage 4 | Locked-out owner | Test unauthenticated, customer JWT, and admin JWT access | Real protected admin portal |
| **7** | Wire real admin modules (products, inventory, orders, etc.) | `admin/js/pages/*.js` (remove `demo-data.js` from prod) | Replace `VadhanyaDemoStore` calls with live API calls, loading/error states, pagination, and Realtime badges | Stage 6 | Partial sync errors | CRUD matrix across all 14 routes + reload persistence | Live end-to-end store operations |
| **8** | Secure image uploads & Supabase Storage | `functions/api/admin/upload.js`, `admin/js/pages/products.js` | Admin-only signed upload / validated multipart upload (MIME + ≤ 2 MB), delete orphan objects, render real WebP thumbnails | Stage 4, 6 | Oversized/malicious upload | Test valid WebP/JPG upload + reject `.svg`/`.exe`/oversized | Real product media managed from `/admin/products` |
| **9** | Full QA, security & performance testing | Entire app | Run Lighthouse, mobile/tablet/desktop visual pass, XSS/IDOR/price-tampering tests, order email check, backup restore check | Stages 5–8 | Missed edge case | Written QA checklist sign-off | Production-grade quality gate passed |
| **10** | GitHub & Cloudflare Pages deployment | GitHub repo, Cloudflare Pages, DNS, Supabase prod env vars | Push clean repo, connect Cloudflare Pages, set encrypted secrets, attach domain, verify HTTPS & live smoke order | Stage 9 + explicit owner approval | Wrong env vars / missing secrets | Live smoke test (browse → order → admin view → cleanup) | Live, secure, low/zero-cost production launch |

---

## Next Step — Awaiting Your Approval

No existing source files were changed during this audit. Please confirm which items you approve so we can begin **Stage 1 (Safe Cleanup)** and **Stage 2 (Asset & Bug Fixes)** — and please provide:
1. Confirmation to move `oracleJdk-27/` outside the repo and remove verified duplicates (`package-lock.json`, `assets/about-us.html`, `assets/spice13 (1).webp`, `assets/21-300x300.webp`).
2. The real video replacement (or decision to remove `<video>`) for `our-story.html` (`assets/0802.mp4`).
3. Confirmation of the real phone/WhatsApp number for `index.html` (`+91 99407 90241`?).
4. Whether you want **manual UPI / COD** initially or a live gateway (**Razorpay**).
