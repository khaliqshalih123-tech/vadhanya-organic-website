# VADHANYA ORGANIC FARM — P0/P1 FIX BUNDLE REPORT

**Date:** 2026-12-20  
**Scope Executed:** Strictly ONLY the 10 approved findings from [`VADHANYA_FINAL_PROJECT_READINESS_AUDIT.md`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/VADHANYA_FINAL_PROJECT_READINESS_AUDIT.md): **`C-01`, `C-02`, `C-03`, `H-02`, `H-03`, `H-04`, `H-05`, `H-06`, `H-08`, `H-10`**.  
**Out-of-Scope (Not Modified):** All other audit findings (`H-01`, `H-07`, `H-09`, `H-11`, `M-01`–`M-16`, `L-01`–`L-10`), `assets/` binary files, stray `assets/about-us.html`, `admin/*`, `login.html`, `functions/api/auth/*`, `functions/api/orders*.js`, `0001_initial_schema.sql`, `0003_storage_buckets.sql`, `catalog_seed.sql`, `wrangler.toml`, `_headers`, `_redirects`.  
**Guardrails Respected:** No SQL executed, no deployments, no GitHub pushes, no secrets exposed, no destructive cleanup, no fake data, no demo auth, no paid gateways (COD & Manual UPI only).

---

## 1. Findings Fixed & Root Causes

| ID | Severity | Finding | Root Cause | Resolution Summary | Verification Level |
|---|---|---|---|---|---|
| **`C-01`** | CRITICAL | `create_order_atomic` crashes on every order | `LEFT JOIN public.inventory i ... FOR UPDATE OF i;` violates PostgreSQL rule forbidding `FOR UPDATE` on the nullable side of an outer join (`ERROR 0A000`), and `v_product.quantity_on_hand is not null` silently skipped stock checks if an inventory row were missing. | Split into two locked queries: `SELECT ... FROM public.products p ... LIMIT 1 FOR SHARE`, validate active product, then `SELECT quantity_on_hand INTO v_stock FROM public.inventory i WHERE i.product_id = v_product.id FOR UPDATE`, failing explicitly if inventory row is missing or `< v_qty`. | Static SQL check `PASS`; **Live PostgreSQL `NOT TESTED`** |
| **`C-02`** | CRITICAL | `create_order_atomic` crashes on every non-coupon order | `v_offer record;` remained unassigned whenever `p_coupon_code` was `NULL` or blank; PL/pgSQL throws `ERROR 55000: record "v_offer" is not assigned yet` when evaluating `v_offer.id is not null` at shipping/insert time. Also, if a valid coupon failed `min_order_inr`, `v_offer.id` would still be written into `orders.coupon_code`. | Added initialized scalar variables (`v_offer_id uuid := null`, `v_offer_code text := null`, `v_offer_type text := null`, `v_offer_min numeric(10,2) := 0`), populated **only** inside `if found and v_subtotal >= v_offer.min_order_inr then ...`. Shipping and `orders.coupon_code` now reference those scalars only. | Static SQL check `PASS`; **Live PostgreSQL `NOT TESTED`** |
| **`C-03`** | CRITICAL | 48 case-mismatched `assets/` refs break on Linux/Cloudflare Pages | Storefront HTML referenced uppercase paths (e.g., `cropped-Vadhanya-logo-...`, `Vadhanya-Organic-farm-Ghee-.webp`, `Gemini_Generated_Image_...`, `Organic-Coconut-Oil-.jpg`) while disk filenames in `assets/` are lowercase. NTFS hides this locally; Linux returns HTTP 404. | Lowercased all **48** mismatched references across all **14** root HTML files (`47` via deterministic script + `1` poster ref in `our-story.html:394` during `H-08`), matching exact on-disk filenames in `assets/`. All actual asset files preserved untouched. | Static exact-filename verification `PASS` (`0` remaining); **Live Linux/Cloudflare HTTP `NOT TESTED`** |
| **`H-02`** | HIGH | Disabled UPI radio bypassed & static `vadhanya@upi` hardcoded in checkout | All 13 storefront HTML pages had inline `onclick="document.getElementById('payUPI').checked=true;..."` on `.ck-pay-option` (JS `.checked = true` bypasses `input.disabled = true` in browsers) plus static `<div class="ck-upi-id">vadhanya@upi</div>`. `cart.js` also did not enforce `cod_enabled === false` or re-verify config in `placeOrder()`. | Removed inline `onclick`/`onchange` and static `vadhanya@upi` from all 13 storefront HTML pages; set `#payUPI` to `disabled` by default with `"Loading payment options..."`; added `setPaymentOptionState()`, `syncUpiInfoVisibility()`, `bindPaymentOptionHandlers()` (bound on `DOMContentLoaded` and `enhanceCheckoutPaymentUI`), disabled `.ck-place-btn` when both methods are off, and added strict pre-submit validation in `placeOrder()` checking `paymentConfigLoaded ? paymentConfig : await loadPaymentConfig()`. | Static scan `PASS` (`0` active `vadhanya@upi`, `0` active inline `ck-pay-option` `onclick`, `13/13` default `disabled`) + Isolated mocked Node unit test `PASS` (4/4 cases); **Live browser + Supabase `NOT TESTED`** |
| **`H-03`** | HIGH | Storefront slug mismatch (`millet-kanji-masala` vs seed `millet-kanji-mix`) | `index.html:639` sent `data-id="millet-kanji-masala"`, which does not exist in `supabase/seed/catalog_seed.sql:22` (`millet-kanji-mix`). `product-spice.html:525` used URL query key `murungai-keerai-idli-podi` while seed uses `murungai-keerai-leaf-idli-podi` (though `pdId` at `L650` already matched seed). | Updated `index.html:639` to `data-id="millet-kanji-mix"`. Added backwards-compatible `SLUG_ALIASES` in `product-spice.html:608-611` so both `?p=murungai-keerai-leaf-idli-podi` and existing `?p=murungai-keerai-idli-podi` links resolve cleanly without breaking links. | Static slug cross-check `PASS` (`0` missing `data-id` vs `catalog_seed.sql`); **Live checkout `NOT TESTED`** |
| **`H-04`** | HIGH | Dashboard weekly order count inflated | `functions/api/admin/[[path]].js` sliced display labels to `'MM-DD'` (`weeklyLabels`) and compared `formatDayKey(o.created_at)` (`'YYYY-MM-DD'`) `>= weeklyLabels[0]` (`'12-14'`). Lexicographically `'2' >= '1'`, matching every order from 2020–2099. | Introduced `weeklyKeys` storing full `'YYYY-MM-DD'` strings and changed line 137 to compare `formatDayKey(o.created_at) >= weeklyKeys[0]`. | ESM syntax check `PASS` + Isolated mocked handler unit test `PASS` (40-day-old order excluded; count = `2` of `3`) |
| **`H-05`** | HIGH | `inventory_staff` could read customer PII, edit customer notes, and export customer/payment reports | Service-role routes `/api/admin/customers`, `/api/admin/customers/:id/note`, `/api/admin/reports/customers`, and `/api/admin/reports/payments` relied only on base `ALL_ROLES` middleware check, bypassing stricter PostgreSQL RLS role scopes. | Enforced `['owner', 'order_manager', 'support']` on `GET /api/admin/customers`, `PATCH /api/admin/customers/:id/note`, and `GET /api/admin/reports/customers`; enforced `['owner', 'order_manager']` on `GET /api/admin/reports/payments`. `inventory_staff` retains `GET /api/admin/reports/inventory`. | ESM syntax check `PASS` + Isolated mocked handler unit test `PASS` (`403` denials & `200` allows verified) |
| **`H-06`** | HIGH | `customer_update_own_profile` allowed updating any column on `public.customers` | RLS row policy checked only `auth_user_id = auth.uid()` without column-level restrictions or trigger enforcement, letting direct PostgREST callers alter `segment`, `notes`, `email`, `id`, `auth_user_id`, or `created_at`. | Applied defense-in-depth: (1) `revoke insert, update, delete on table public.customers from anon, authenticated;` (2) `grant update (full_name, phone, default_address, city, state, pincode) on table public.customers to authenticated;` (3) `BEFORE UPDATE` trigger `trg_customers_guard_protected` rejecting mutations to protected columns when `auth.uid() is not null` and caller is not in `('owner', 'order_manager', 'support')`. Service-role server calls (`auth.uid() IS NULL`) remain unaffected. | Static SQL check `PASS`; **Live PostgREST JWT denial test `NOT TESTED`** |
| **`H-08`** | HIGH | Broken video `assets/0802.mp4` on `our-story.html:395` | `0802.mp4` does not exist in `assets/`. Substituting either unrelated existing video (`traditional-oils` 14.52 MB oil press or `index` hero video) would guess brand content and inflate page weight. | Removed the broken `<source src="assets/0802.mp4" type="video/mp4">`, set `preload="none"` and `aria-hidden="true"`, lowercased `poster="assets/vadhanya-organic-farm-container-banner.webp"`, hid non-functional playback controls (`#storyHeroControls` `style="display:none"`), and left an HTML comment marking where to restore `0802.mp4` once supplied. Existing CSS hero background banner displays cleanly with zero 404 errors. | Static active-asset scan `PASS` (`0` active broken refs; `0` `<source>` tags in `our-story.html`); **Live browser check `NOT TESTED`** |
| **`H-10`** | HIGH | `verify_manual_payment_atomic` lacked payment source-state guards | RPC accepted `refund` from any status (including unpaid `pending`/`rejected`/`cod_pending`), and allowed `verify`/`reject`/`collect_cod` from terminal states like `refunded`. | Added explicit source-status whitelists: `verify` (`upi_manual`) only from `('submitted', 'rejected')` with non-empty reference; `reject` (`upi_manual`) only from `('pending', 'submitted')`; `collect_cod` (`cod`) only from `'cod_pending'`; `refund` only from `('verified', 'cod_collected')`. | Static SQL check `PASS`; **Live PostgreSQL transition tests `NOT TESTED`** |

---

## 2. Files Changed & Exact Changes

**Total existing project files modified:** **17** (`1` SQL migration, `1` Cloudflare Function, `1` storefront JS, `14` root HTML files) + **1** new report created (`VADHANYA_P0_FIX_REPORT.md`).

| File | Findings | Exact Changes Made |
|---|---|---|
| [`supabase/migrations/0002_rls_and_rpcs.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql) | `H-06`, `C-01`, `C-02`, `H-10` | `L81-111`: Added `revoke insert, update, delete`, column-level `grant update (full_name, phone, default_address, city, state, pincode)`, `guard_customer_protected_columns()`, and `trg_customers_guard_protected`. `L222-227`: Added `v_stock`, `v_offer_id`, `v_offer_code`, `v_offer_type`, `v_offer_min`. `L280-303`: Split `LEFT JOIN ... FOR UPDATE OF i` into `FOR SHARE` on `products` (with `nullif(..., '')` and `limit 1`) + `FOR UPDATE` on `inventory` (failing if missing or `< v_qty`). `L306-352`: Populated scalar offer vars only inside `if found and v_subtotal >= v_offer.min_order_inr`; updated shipping check and `orders.coupon_code`. `L506-528`: Added source-status checks for `verify`, `reject`, `collect_cod`, `refund`. |
| [`functions/api/admin/[[path]].js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/functions/api/admin/%5B%5Bpath%5D%5D.js) | `H-04`, `H-05` | `L89, 95, 137`: Added `weeklyKeys` (`YYYY-MM-DD`) and filtered `salesSeries.weekly.orders` against `weeklyKeys[0]`. `L432-436`: Restricted `customers` routes to `['owner', 'order_manager', 'support']`. `L594-605`: Restricted `reports/payments` to `['owner', 'order_manager']` and `reports/customers` to `['owner', 'order_manager', 'support']`. |
| [`cart.js`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/cart.js) | `H-02` | `L199-250`: Added `setPaymentOptionState()`, `syncUpiInfoVisibility()`, `bindPaymentOptionHandlers()`. `L252-330`: Updated `enhanceCheckoutPaymentUI(cfg)` to bind safe click/change listeners, disable both `#payUPI` and `#payCOD` independently, style `aria-disabled` options, show `#upiInfo` notice when UPI is disabled, and disable `.ck-place-btn` if neither method is enabled. `L419-437`: Checked `paymentConfigLoaded ? paymentConfig : await loadPaymentConfig()` and rejected unselected/disabled methods before `/api/orders` fetch. `L528`: Called `bindPaymentOptionHandlers()` on `DOMContentLoaded`. |
| [`index.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/index.html) | `C-03`, `H-02`, `H-03` | `15` `assets/` paths lowercased (`L489, 597, 676, 679, 690, 723, 802, 860, 878, 896, 914, 932, 950, 1137, 1522`). `L639`: `data-id="millet-kanji-masala"` → `data-id="millet-kanji-mix"`. `L1265-1280`: Replaced `.ck-payment` block (`disabled` `#payUPI`, removed `vadhanya@upi` & inline `onclick`/`onchange`). |
| [`about-us.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/about-us.html) | `C-03`, `H-02` | `5` `assets/` paths lowercased (`L470, 509, 607, 770, 942`); `.ck-payment` block updated. |
| [`all-products.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/all-products.html) | `C-03`, `H-02` | `3` `assets/` paths lowercased (`L110, 168, 484`); `.ck-payment` block updated. |
| [`health-mixes.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/health-mixes.html) | `C-03`, `H-02` | `3` `assets/` paths lowercased (`L262, 454, 534`); `.ck-payment` block updated. |
| [`login.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/login.html) | `C-03` | `1` `assets/` path lowercased (`L584`). |
| [`our-story.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/our-story.html) | `C-03`, `H-02`, `H-08` | `4` `assets/` paths lowercased (`L26, 367, 394, 631`); `L394-411`: removed broken `<source src="assets/0802.mp4">`, set `preload="none"`, hid `#storyHeroControls`; `.ck-payment` block updated. |
| [`product-coconut-oil.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-coconut-oil.html) | `C-03`, `H-02` | `2` `assets/` paths lowercased (`L81, 166`); `.ck-payment` block updated. |
| [`product-groundnut-oil.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-groundnut-oil.html) | `C-03`, `H-02` | `2` `assets/` paths lowercased (`L97, 194`); `.ck-payment` block updated. |
| [`product-millet-kanji.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-millet-kanji.html) | `C-03`, `H-02` | `1` `assets/` path lowercased (`L100`); `.ck-payment` block updated. |
| [`product-pure-cow-ghee.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-pure-cow-ghee.html) | `C-03`, `H-02` | `2` `assets/` paths lowercased (`L81, 106`); `.ck-payment` block updated. |
| [`product-sathu-maavu.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-sathu-maavu.html) | `C-03`, `H-02` | `1` `assets/` path lowercased (`L312`); `.ck-payment` block updated. |
| [`product-spice.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/product-spice.html) | `C-03`, `H-02`, `H-03` | `1` `assets/` path lowercased (`L312`); `L608-611`: added `SLUG_ALIASES` for `murungai-keerai-leaf-idli-podi`; `.ck-payment` block updated. |
| [`spices-mixes.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/spices-mixes.html) | `C-03`, `H-02` | `3` `assets/` paths lowercased (`L265, 630, 710`); `.ck-payment` block updated. |
| [`traditional-oils.html`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/traditional-oils.html) | `C-03`, `H-02` | `5` `assets/` paths lowercased (`L261, 328, 348, 471, 551`); `.ck-payment` block updated. |

*(Count check: `15 + 5 + 3 + 3 + 1 + 4 + 2 + 2 + 1 + 2 + 1 + 1 + 3 + 5 = 48` C-03 replacements; `13` H-02 checkout files updated.)*

---

## 3. SQL Changes Requiring Manual Execution (DO NOT RUN AUTOMATICALLY)

> **Not Executed:** These changes were applied strictly to [`supabase/migrations/0002_rls_and_rpcs.sql`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql). When creating a **fresh** Supabase project, run `0001_initial_schema.sql`, then the updated `0002_rls_and_rpcs.sql`, then `0003_storage_buckets.sql`, then `supabase/seed/catalog_seed.sql`. If you already ran an earlier version of `0002_rls_and_rpcs.sql`, re-run the updated sections below in Supabase SQL Editor.

### A. `H-06` — Column-Level Customer Update Restriction & Trigger Guard (`0002_rls_and_rpcs.sql:81-111`)

**Why the original issue occurred:** `customer_update_own_profile` limited rows (`auth_user_id = auth.uid()`), not columns, allowing authenticated JWT callers to alter `segment`, `notes`, `email`, `id`, `auth_user_id`, or `created_at` directly via PostgREST.

```sql
-- H-06: Restrict direct PostgREST updates on public.customers to safe profile columns only.
-- Authenticated customers must NEVER modify segment, notes, email, id, auth_user_id, or created_at.
revoke insert, update, delete on table public.customers from anon, authenticated;
grant update (full_name, phone, default_address, city, state, pincode) on table public.customers to authenticated;

create or replace function public.guard_customer_protected_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- auth.uid() is NULL for service_role server calls; enforce guard on direct JWT sessions
  if auth.uid() is not null and not coalesce(public.current_admin_role() in ('owner', 'order_manager', 'support'), false) then
    if new.id is distinct from old.id
       or new.auth_user_id is distinct from old.auth_user_id
       or new.email is distinct from old.email
       or new.segment is distinct from old.segment
       or new.notes is distinct from old.notes
       or new.created_at is distinct from old.created_at then
      raise exception 'Forbidden: customers cannot modify protected account columns.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_customers_guard_protected on public.customers;
create trigger trg_customers_guard_protected
  before update on public.customers
  for each row execute function public.guard_customer_protected_columns();
```

*Note:* Because `insert, update, delete` are revoked from `authenticated` (except the 6 safe self-update columns), admin customer mutations must continue flowing through the Cloudflare Pages Functions `service_role` API (as already designed).

### B. `C-01` & `C-02` — Corrected `create_order_atomic` Lock & Offer Logic (`0002_rls_and_rpcs.sql:222-352`)

**Why the original errors occurred:**
1. **`C-01` (`ERROR 0A000`):** PostgreSQL forbids `FOR UPDATE` on the nullable side (`i`) of `products p LEFT JOIN inventory i`. Also, `if v_product.quantity_on_hand is not null` silently skipped stock validation when an inventory row was missing.
2. **`C-02` (`ERROR 55000`):** `v_offer record;` was unassigned when `p_coupon_code` was `NULL` or blank, so `v_offer.id is not null` crashed at shipping calculation and `orders.coupon_code` insert.

Corrected declaration (`L222-227`):
```sql
  v_stock integer;
  v_offer record;
  v_offer_id uuid := null;
  v_offer_code text := null;
  v_offer_type text := null;
  v_offer_min numeric(10,2) := 0;
```

Corrected locking loop (`L280-303`):
```sql
    -- C-01: Lock product and inventory separately (PostgreSQL forbids FOR UPDATE on outer-join nullable side)
    select p.id, p.sku, p.name, p.price_inr, p.is_active
      into v_product
      from public.products p
      where (p.slug = nullif(v_item->>'slug', '') or p.id::text = nullif(v_item->>'product_id', ''))
      limit 1
      for share;

    if not found or not v_product.is_active then
      raise exception 'Product unavailable: %', coalesce(v_item->>'slug', v_item->>'product_id');
    end if;

    select i.quantity_on_hand
      into v_stock
      from public.inventory i
      where i.product_id = v_product.id
      for update;

    if not found then
      raise exception 'Inventory record missing for %.', v_product.name;
    end if;

    if v_stock < v_qty then
      raise exception 'Insufficient stock for % (available: %).', v_product.name, v_stock;
    end if;

    v_subtotal := v_subtotal + (v_product.price_inr * v_qty);
```

Corrected coupon, shipping & order insert references (`L306-352`):
```sql
  -- Coupon calculation (optional) — C-02: store matched offer fields in initialized scalar vars
  if p_coupon_code is not null and trim(p_coupon_code) <> '' then
    select * into v_offer from public.offers
      where upper(code) = upper(trim(p_coupon_code))
        and is_active = true
        and starts_at <= current_date
        and (ends_at is null or ends_at >= current_date)
        and used_count < usage_limit
      for update;

    if found and v_subtotal >= v_offer.min_order_inr then
      v_offer_id := v_offer.id;
      v_offer_code := v_offer.code;
      v_offer_type := v_offer.offer_type;
      v_offer_min := v_offer.min_order_inr;

      if v_offer_type = 'percentage' then
        v_discount := round(v_subtotal * (v_offer.value_num / 100.0), 2);
      elsif v_offer_type = 'fixed' then
        v_discount := least(v_subtotal, v_offer.value_num);
      end if;
      update public.offers set used_count = used_count + 1 where id = v_offer_id;
    end if;
  end if;

  -- Shipping calculation
  v_shipping := case
    when (v_offer_id is not null and v_offer_type = 'free_shipping' and v_subtotal >= v_offer_min) then 0
    when (v_subtotal - v_discount) >= coalesce((v_ship_cfg->>'free_shipping_threshold_inr')::numeric, 599) then 0
    else coalesce((v_ship_cfg->>'flat_shipping_inr')::numeric, 49)
  end;
  ...
    v_subtotal, v_discount, v_shipping, v_total,
    v_offer_code,
    p_payment_method, v_pay_status, 'pending'
```

*(Full function remains in [`0002_rls_and_rpcs.sql:195-408`](file:///c:/Users/ABDUL%20KHALIQ/OneDrive/Desktop/vadhanya-organic-website-main/supabase/migrations/0002_rls_and_rpcs.sql#L195-L408) with `revoke execute ... from public, anon, authenticated;` intact.)*

### C. `H-10` — Payment Transition Guards in `verify_manual_payment_atomic` (`0002_rls_and_rpcs.sql:506-528`)

**Why the original issue occurred:** Only `v_pay.method` (and non-empty reference for `verify`) was checked, allowing refunds on unpaid rows and state rollbacks from `refunded`/`verified`/`cod_collected`.

```sql
  if p_action = 'verify' and v_pay.method = 'upi_manual' then
    if v_pay.status not in ('submitted', 'rejected') then
      raise exception 'Cannot verify payment from status %. Expected submitted or rejected.', v_pay.status;
    end if;
    if coalesce(trim(v_pay.payment_reference), '') = '' then
      raise exception 'Cannot verify a manual UPI payment without a submitted reference.';
    end if;
    v_next_status := 'verified';
  elsif p_action = 'reject' and v_pay.method = 'upi_manual' then
    if v_pay.status not in ('pending', 'submitted') then
      raise exception 'Cannot reject payment from status %. Expected pending or submitted.', v_pay.status;
    end if;
    v_next_status := 'rejected';
  elsif p_action = 'collect_cod' and v_pay.method = 'cod' then
    if v_pay.status <> 'cod_pending' then
      raise exception 'Cannot mark COD collected from status %. Expected cod_pending.', v_pay.status;
    end if;
    v_next_status := 'cod_collected';
  elsif p_action = 'refund' then
    if v_pay.status not in ('verified', 'cod_collected') then
      raise exception 'Cannot refund payment from status %. Only verified or cod_collected payments can be refunded.', v_pay.status;
    end if;
    v_next_status := 'refunded';
  else
    raise exception 'Invalid payment verification action for method %.', v_pay.method;
  end if;
```

---

## 4. Tests Performed & Results

### A. Static & Syntax Checks (Local Filesystem)

| Check | Command / Script | Result | Status |
|---|---|---|---|
| Classic JS syntax (`cart.js` + 19 `admin/js/**/*.js`) | `node --check` | `20 checked, 0 failed` | `PASS` |
| Cloudflare Functions ESM syntax (`functions/**/*.js`, incl. `[[path]].js`) | `Get-Content -LiteralPath -Raw \| node --check --input-type=module` | `11 checked, 0 failed` | `PASS` |
| Case-sensitive `assets/` scan (root HTML, `style.css`, `cart.js`, `admin/`) | `scratch/verify_p0_fixes.py` | `remaining_case_mismatches: []` (**0** left; **48** fixed) | `PASS` |
| Active broken `assets/` scan | `scratch/verify_p0_fixes.py` | `remaining_broken_assets_active: []` (`0802.mp4` only in HTML comment; `our_story_video_sources: []`) | `PASS` |
| Hardcoded `vadhanya@upi` & inline `ck-pay-option` `onclick` scan | `scratch/verify_p0_fixes.py` | `0` active hits across all root HTML/JS/CSS (`3` untouched hits in stray `assets/about-us.html`); `pay_upi_default_disabled_count: 13` | `PASS` |
| Storefront `data-id` / `addToCart` slug check vs `catalog_seed.sql` | `scratch/verify_p0_fixes.py` | `missing_data_ids_vs_seed: []`; `product_spice_has_alias: true` | `PASS` |
| Static SQL structure checks (`0002_rls_and_rpcs.sql`) | `scratch/verify_p0_fixes.py` | No `LEFT JOIN ... FOR UPDATE OF i`; separate locks present; scalar offer vars initialized; `0` `v_offer.*` refs outside `if found and v_subtotal >= v_offer.min_order_inr`; `revoke`/`grant` + trigger present; all 4 `verify_manual_payment_atomic` guards present; `16` `$$` (even), balanced parens | `PASS` |
| Secret scan on modified files | `scratch/verify_p0_fixes.py` | `secret_hits_active: []` (`0` hits) | `PASS` |

### B. Isolated Mocked Unit Tests (NOT Live Supabase)

| Test Suite | Script | Verified Assertions | Status |
|---|---|---|---|
| Admin API Handler (`[[path]].js`) — `H-04` & `H-05` | `node scratch/unit_test_admin_api.mjs` (mocked `fetch`) | `H-04`: `weekly.orders = 2` (40-day-old order excluded; total = `3`). `H-05`: `inventory_staff` gets `403` on `GET /customers`, `PATCH /customers/:id/note`, `GET /reports/customers`, `GET /reports/payments` and `200` on `GET /reports/inventory`; `support` gets `200` on customers/note/customer-report and `403` on `reports/payments`; `order_manager` gets `200` on customers & `reports/payments`. | `PASS` (mocked) |
| Checkout Guards (`cart.js`) — `H-02` | `node scratch/verify_cart_unit.mjs` (mocked DOM & `fetch`) | Case 1: Disabled UPI wrapper click prevented (`defaultPrevented: true`, `payUPI.checked: false`, `payCOD.checked: true`). Case 2: Forced `payUPI.checked = true` rejected in `placeOrder()` (`0` `/api/orders` calls). Case 3: Enabled UPI (`upi_enabled: true`, non-empty `upi_id`) IS selectable. Case 4: Both methods disabled disables `.ck-place-btn`. | `PASS` (mocked) |

---

## 5. Remaining Risks (Out-of-Scope Findings Preserved Untouched)

1. **No Live Backend Yet (`H-01`):** `.git`, `.dev.vars`, `.env`, `wrangler`, and a live Supabase project are not configured in this workspace.
2. **Auth Token TTL & Session Clear Bug (`H-07`):** Supabase `access_token` (~1h) is stored in 8h/7d cookies without refresh rotation, and `session.js` drops `Set-Cookie` clear headers on expired tokens.
3. **No Rate Limiting / Turnstile (`H-09`):** Public order placement, UTR submission, and auth endpoints remain unprotected against automated spam/brute-force.
4. **No Post-Modal Order Tracking / Late-UTR Page (`H-11`):** Customers closing `#orderConfirm` cannot return later to submit a UTR or check order status.
5. **Untouched Stray File (`L-03`):** `assets/about-us.html` (42.3 KB, unreferenced duplicate) still contains the legacy `vadhanya@upi` and inline `onclick` lines (`3` hits reported by scan); left untouched per non-destructive rule.
6. **Second Loop Empty-Slug Edge Case / Duplicate Cart Lines (`M-02`):** `create_order_atomic` still inserts duplicate guest `customers` rows on repeat guest checkout and checks duplicate cart line items individually rather than summing quantities first (protected from negative stock by CHECK constraint, though UX error would be raw DB error).
7. **Other Medium/Low Findings Still Open:** `M-01` (checkout lacks `city`/`state`/`pincode`/`email`/`coupon_code`), `M-03` (unchecked signup `customers` insert), `M-04` (`logout.js` CSRF origin check), `M-05` (unvalidated `qr_url`/settings JSON), `M-06` (hard query limits `300/500/1000`), `M-07` (UTC vs `Asia/Kolkata`), `M-08` (booked vs verified revenue KPI & hardcoded 28% Agaram margin), `M-09` (missing confirm dialogs on admin order cancel / payment verify / offer delete), `M-10` (missing CSP + inline `onclick` in admin/login), `M-11` (unwired `login.html` controls), `M-12` (28 MB media), `M-13` (raw SQL error echo), `M-14` (`Wheat Flour` missing on `all-products.html` & `Fish Curry Masala` image mismatch), `M-15` (65 `#` search links + `9XXXXXXXXX` placeholders), `M-16` (Storage orphan files / client MIME / notif delete role), `L-01`–`L-10`.
8. **Copy Note on `index.html:637-642`:** `data-id` was aligned to `millet-kanji-mix` (`H-03`), while visible label text `"Millet Kanji Masala"` was left unchanged to keep visual edits minimal.
9. **Missing `0802.mp4` Video (`H-08`):** `our-story.html` now renders its static banner poster cleanly without 404 errors, but video playback remains disabled until the original `0802.mp4` file is provided.
10. **Admin JS `customers`/`payments` UI note:** Under `H-05`, if an `inventory_staff` user clicks the sidebar link to `/admin/customers/` or clicks the Payments CSV export button in `/admin/reports/`, the server now correctly returns `403 Forbidden` and the UI displays the error cleanly.

---

## 6. Findings That Still Need Live Supabase Testing (`NOT TESTED`)

Static checks and mocked unit tests **cannot** prove live PostgreSQL, PostgREST, Supabase Auth, or Cloudflare `workerd` runtime behavior. The following **must** be executed against a real staging Supabase project + `wrangler pages dev .` before production launch:

1. **`C-01` Live Test:** Execute `0002_rls_and_rpcs.sql` on PostgreSQL, call `create_order_atomic` with valid & out-of-stock products (including a product with a deleted `inventory` row), and confirm zero `ERROR 0A000` and atomic stock decrement.
2. **`C-02` Live Test:** Call `create_order_atomic` with `p_coupon_code = NULL`, `''`, invalid code, valid code below `min_order_inr`, valid `percentage`/`fixed`/`free_shipping` coupon — confirm zero `ERROR 55000` and accurate `orders.coupon_code`/`discount_inr`/`shipping_inr`.
3. **`H-06` Live Test:** Authenticate as a real customer (JWT via anon key) and attempt `PATCH /rest/v1/customers` setting `segment = 'VIP Repeat'`, `notes = 'hacked'`, and `email` — confirm **HTTP 403 / SQL permission error**. Then attempt updating `full_name`/`city`/`pincode` on own row (must succeed) and another customer's row (must fail/0 rows).
4. **`H-10` Live Test:** In `verify_manual_payment_atomic`, verify allowed transitions succeed and forbidden transitions raise exceptions: `refund` on `pending`/`rejected`/`cod_pending` (fail), `verify` on `refunded`/`verified`/`pending` (fail), `reject` on `verified`/`refunded` (fail), `collect_cod` on `cod_collected`/`refunded` (fail).
5. **`H-05` Live Test:** Sign in as real `inventory_staff`, `support`, `order_manager`, and `owner` accounts via `/admin/login/` and confirm HTTP `403`/`200` behavior on `/api/admin/customers`, `/api/admin/customers/:id/note`, `/api/admin/reports/customers`, and `/api/admin/reports/payments`.
6. **`H-04` Live Test:** Seed real orders dated today, 3 days ago, and 30 days ago (on staging DB) and confirm `/api/admin/dashboard` `salesSeries.weekly.orders` counts only orders from the last 7 UTC days.
7. **`H-02` & `H-03` Live Browser E2E Test:** With `upi_enabled = false`, confirm Manual UPI cannot be clicked or submitted in Chrome/mobile; with `upi_enabled = true` and a real UPI ID/QR uploaded in Settings, confirm QR renders and UTR submission sets `payment_status = 'submitted'` (never `'verified'`). Add **Millet Kanji** from `index.html`, place a COD order, and confirm server-side price match and stock deduction.
8. **`C-03` & `H-08` Live Linux Hosting Test:** Deploy to a Cloudflare Pages preview branch and confirm **0 HTTP 404s** for all images and `our-story.html` poster across all 14 storefront pages.

---

**Next Recommended Step:** Create a free Supabase staging project, install `wrangler`, configure `.dev.vars` locally (never committed), execute `0001` → updated `0002` → `0003` → `catalog_seed.sql`, and run the 8 live verification checks above.
