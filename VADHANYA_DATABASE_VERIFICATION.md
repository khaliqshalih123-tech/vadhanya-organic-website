# VADHANYA ORGANIC FARM — DATABASE & RLS VERIFICATION GUIDE

> **Safety Rule:** All SQL statements in Sections 2–4 are **read-only `SELECT` checks** intended for **manual execution** in Supabase Dashboard → **SQL Editor**. This repository never executes SQL automatically against a live database.

---

## 1. Schema & Migration Summary

Six migrations + one seed (all non-destructive, zero `DROP TABLE`/`TRUNCATE`/`DELETE`):

1. `0001_initial_schema.sql` — 16 tables + `order_number_seq` + `set_updated_at()` + safe default `store_settings`.
2. `0002_rls_and_rpcs.sql` — RLS enabled on all 16 tables, role policies, `customers` column-level self-update grant + trigger, 5 transactional RPCs.
3. `0003_storage_buckets.sql` — `product-images` & `store-assets` buckets (public read, admin write, 2 MB, `webp/jpeg/png`).
4. `0004_realtime_notifications_and_grants.sql` — Recipient-scoped `notifications`, unique idempotency index, Realtime membership, least-privilege `service_role` grants (immutable `inventory_movements` & `order_status_history`), role-scoped PII-free admin notifications.
5. `0005_order_tracking_realtime.sql` — Customer `SELECT` policy on `order_status_history`, SELECT-only grants for `authenticated`, Realtime publication for `orders` & `order_status_history`.
6. `0006_security_hardening.sql` — Hardened `adjust_inventory_atomic` & `create_order_atomic`, `OWNER TO postgres` + `search_path = pg_catalog, public, pg_temp` on all 8 repo `SECURITY DEFINER` functions, RPC `EXECUTE` restricted strictly to `service_role`.
7. `supabase/seed/catalog_seed.sql` — 4 categories + 19 real storefront products (stock `0`).

**Audit Note on Migrations:**
- `0001_initial_schema.sql` defines `set_updated_at()` without explicit `SET search_path` (it is `SECURITY INVOKER`, low risk; can be pinned later via additive migration).
- `public.offers.category_scope_id` exists in schema (`0001`), but `create_order_atomic()` and `offers.js` treat all coupons as store-wide.
- `create_order_atomic()` compares `starts_at`/`ends_at` to `current_date` (UTC session default on Supabase, 5h 30m behind IST).
- `create_order_atomic()` expects `shipping_phone` normalized to 10 digits (enforced by `POST /api/orders`).
- Optional future enhancement (requires explicit approval before creating/applying a migration): add `idempotency_key text unique` to `public.orders` for network-retry order deduplication, and `public.contact_messages` if adding a DB-backed contact form.

---

## 2. Read-Only Schema, RLS & Catalog Verification SQL

Run manually in **Supabase SQL Editor**:

### 2.1 Verify All 16 Tables Exist and Have RLS Enabled

```sql
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
order by c.relname;
```

**Expected:** 16 tables (`admin_users`, `categories`, `customers`, `inventory`, `inventory_movements`, `newsletter_subscribers`, `notifications`, `offers`, `order_items`, `order_status_history`, `orders`, `payments`, `product_images`, `products`, `reviews`, `store_settings`), **every single row has `rls_enabled = true`**.

### 2.2 Verify Table Privileges for `anon`, `authenticated`, and `service_role`

```sql
select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated', 'service_role')
group by table_name, grantee
order by table_name, grantee;
```

**Expected:**
- `anon`: **NO** privileges on `orders`, `order_items`, `order_status_history`, `payments`, `customers`, `notifications`, `admin_users`, `inventory_movements`, `newsletter_subscribers`.
  - *(Check `offers`: if `anon` has `SELECT` on `offers` via Supabase default grants, active coupon codes are enumerable via PostgREST — revoke if coupons should stay private.)*
- `authenticated`:
  - `SELECT` only on `notifications`, `orders`, `order_items`, `order_status_history`, `payments`, `customers`.
  - **NO** `INSERT` / `DELETE` on `orders`, `order_items`, `order_status_history`, `payments`, `notifications`, `admin_users`, `customers`.
  - Column-level `UPDATE` on `customers` **only** for `(full_name, phone, default_address, city, state, pincode)`.
- `service_role`: **NO** `UPDATE` or `DELETE` on `inventory_movements` or `order_status_history` (immutable audit logs).

### 2.3 Verify `customers` Column-Level Update Grants

```sql
select column_name, grantee, privilege_type
from information_schema.column_privileges
where table_schema = 'public'
  and table_name = 'customers'
  and grantee in ('anon', 'authenticated')
  and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
order by grantee, privilege_type, column_name;
```

**Expected:** Only `authenticated` + `UPDATE` on `city`, `default_address`, `full_name`, `phone`, `pincode`, `state`. Zero grants on `segment`, `notes`, `email`, `auth_user_id`, `id`, `created_at`.

### 2.4 Verify `SECURITY DEFINER` Functions, Owners, `search_path` & `EXECUTE` Grants

```sql
select
  p.proname,
  pg_get_function_identity_arguments(p.oid) as args,
  pg_get_userbyid(p.proowner) as owner,
  p.prosecdef as security_definer,
  p.proconfig as config,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'current_admin_role',
    'is_admin',
    'guard_customer_protected_columns',
    'create_order_atomic',
    'submit_payment_reference_atomic',
    'verify_manual_payment_atomic',
    'transition_order_status_atomic',
    'adjust_inventory_atomic'
  )
order by p.proname;
```

**Expected:**
- All 8 have `owner = postgres`, `security_definer = true`, `config` includes `search_path=pg_catalog, public, pg_temp`.
- The 5 business RPCs (`create_order_atomic`, `submit_payment_reference_atomic`, `verify_manual_payment_atomic`, `transition_order_status_atomic`, `adjust_inventory_atomic`): `anon_exec = false`, `auth_exec = false`, `service_exec = true`.
- `guard_customer_protected_columns`: `anon_exec = false`, `auth_exec = false`, `service_exec = false`.
- `current_admin_role`, `is_admin`: `anon_exec = true`, `auth_exec = true`, `service_exec = true` (needed by RLS policies).

### 2.5 Verify Storage Buckets & Policies

```sql
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('product-images', 'store-assets')
order by id;

select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
```

**Expected:**
- Both buckets have `public = true`, `file_size_limit = 2097152`, `allowed_mime_types = {image/webp,image/jpeg,image/png}`.
- Write policies strictly check `public.current_admin_role() in ('owner', 'inventory_staff')` for `product-images` and `public.current_admin_role() = 'owner'` for `store-assets`.

### 2.6 Verify Realtime Publication & Replica Identity

```sql
select c.relname as table_name,
       case c.relreplident when 'f' then 'FULL' when 'd' then 'DEFAULT' else c.relreplident::text end as replica_identity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('notifications', 'orders', 'order_status_history')
order by c.relname;

select schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
order by tablename;
```

**Expected:** All three tables show `replica_identity = FULL` and appear in `supabase_realtime`.

### 2.7 Verify Seeded Catalog, Safe Defaults & Legacy Notification Check

```sql
select count(*) as categories_count from public.categories;
select count(*) as products_count from public.products;
select count(*) as inventory_rows from public.inventory;
select key, is_public, value from public.store_settings order by key;
select count(*) as legacy_null_recipient_admin_notifs
from public.notifications
where recipient_scope = 'admin' and recipient_user_id is null;
select role, count(*) from public.admin_users where is_active = true group by role;
```

**Expected:**
- `categories_count = 4`, `products_count = 19`, `inventory_rows = 19` (unless owner intentionally modified catalog).
- `payment_config` starts with `upi_enabled: false` and empty `upi_id` until configured by Owner.
- `legacy_null_recipient_admin_notifs` should ideally be `0` (if `> 0`, confirm rows contain no PII before granting `inventory_staff` accounts).
- At least `1` active `owner` row in `public.admin_users`.

---

## 3. Manual Admin Role Matrix Verification

Test each role account manually after deployment:

| Action | `owner` | `order_manager` | `inventory_staff` | `support` |
|---|:---:|:---:|:---:|:---:|
| Read Dashboard KPIs (PII masked for inventory) | ✅ | ✅ | Masked | ✅ |
| Transition order status (`pending→...→delivered` / `cancelled`) | ✅ | ✅ | ❌ `403` | ❌ `403` |
| Verify / Reject Manual UPI, Collect COD, Refund | ✅ | ✅ | ❌ `403` | ❌ `403` |
| View customer PII (orders, customers, reports) | ✅ | ✅ | ❌ Hidden/`403` | ✅ |
| Manage Products / Categories / Inventory / `product-images` | ✅ | ❌ `403` | ✅ | ❌ `403` |
| Manage Offers & Coupons | ✅ | ✅ | ❌ `403` | ❌ `403` |
| Moderate & Reply to Reviews | ✅ | ❌ `403` | ❌ `403` | ✅ |
| Edit `store_settings` & Upload UPI QR (`store-assets`) | ✅ | ❌ `403` | ❌ `403` | ❌ `403` |
| View Full Admin Team List | ✅ | Self only | Self only | Self only |

---

## 4. Optional Hardening Notes (NOT Executed Automatically)

If you later approve a `0007` additive migration, consider:
1. Adding `idempotency_key text unique` to `public.orders` for retry-safe order submission.
2. Adding `public.contact_messages` (RLS locked to `owner`/`support` read, `service_role` insert) if adding an on-site contact form.
3. Explicitly pinning `search_path = pg_catalog, public, pg_temp` on `public.set_updated_at()`.
4. Using IST date `((now() at time zone 'Asia/Kolkata')::date)` for coupon `starts_at`/`ends_at` checks in `create_order_atomic()`.
5. Revoking `SELECT` on `public.offers` from `anon, authenticated` if coupon codes should not be publicly discoverable via PostgREST.
