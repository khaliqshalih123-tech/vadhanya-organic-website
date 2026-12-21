-- ============================================================================
-- VADHANYA ORGANIC FARM — 0001_initial_schema.sql
-- Production PostgreSQL schema for Supabase
-- Payment methods: Cash on Delivery (COD) and Manual UPI ONLY (no Razorpay/Stripe)
-- Order statuses and payment statuses are strictly separated.
-- ============================================================================

create extension if not exists "pgcrypto";

-- Helper trigger for updated_at columns
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Categories
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text not null default '',
  theme text not null default 'health' check (theme in ('oils', 'ghee', 'health', 'spices', 'gift')),
  icon text not null default 'leaf',
  sort_order integer not null default 1,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_categories_updated on public.categories;
create trigger trg_categories_updated before update on public.categories
  for each row execute function public.set_updated_at();

-- 2. Products
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique,
  slug text not null unique,
  category_id uuid references public.categories(id) on delete set null,
  name text not null,
  description text not null default '',
  unit_label text not null default 'Pack',
  price_inr numeric(10,2) not null check (price_inr >= 0),
  mrp_inr numeric(10,2) check (mrp_inr is null or mrp_inr >= 0),
  cost_inr numeric(10,2) not null default 0 check (cost_inr >= 0),
  tags text[] not null default '{}',
  is_active boolean not null default true,
  is_featured boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_products_category_active on public.products(category_id, is_active);
drop trigger if exists trg_products_updated on public.products;
create trigger trg_products_updated before update on public.products
  for each row execute function public.set_updated_at();

-- 3. Product Images (stored in Supabase Storage 'product-images' bucket)
create table if not exists public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  storage_path text not null,
  public_url text not null,
  alt_text text not null default '',
  sort_order integer not null default 0,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_product_images_product on public.product_images(product_id);

-- 4. Inventory (1:1 per product)
create table if not exists public.inventory (
  product_id uuid primary key references public.products(id) on delete cascade,
  quantity_on_hand integer not null default 0 check (quantity_on_hand >= 0),
  low_stock_threshold integer not null default 15 check (low_stock_threshold >= 0),
  batch_code text not null default '',
  expires_on date,
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_inventory_updated on public.inventory;
create trigger trg_inventory_updated before update on public.inventory
  for each row execute function public.set_updated_at();

-- 5. Inventory Movements (immutable audit ledger)
create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  delta integer not null check (delta <> 0),
  reason text not null,
  note text not null default '',
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_inv_movements_product_time on public.inventory_movements(product_id, created_at desc);

-- 6. Admin Users (NO public registration — rows inserted manually by DB owner)
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null,
  role text not null check (role in ('owner', 'order_manager', 'inventory_staff', 'support')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_admin_users_updated on public.admin_users;
create trigger trg_admin_users_updated before update on public.admin_users
  for each row execute function public.set_updated_at();

-- 7. Customers (linked optionally to auth.users to support guest checkout)
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null,
  email text,
  phone text not null,
  default_address text not null default '',
  city text not null default '',
  state text not null default '',
  pincode text not null default '',
  segment text not null default 'New' check (segment in ('New', 'Active', 'VIP Repeat', 'At Risk')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_customers_phone on public.customers(phone);
create index if not exists idx_customers_email on public.customers(lower(email));
drop trigger if exists trg_customers_updated on public.customers;
create trigger trg_customers_updated before update on public.customers
  for each row execute function public.set_updated_at();

-- 8. Offers & Coupons
create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null,
  description text not null default '',
  offer_type text not null check (offer_type in ('percentage', 'fixed', 'free_shipping')),
  value_num numeric(10,2) not null default 0 check (value_num >= 0),
  min_order_inr numeric(10,2) not null default 0 check (min_order_inr >= 0),
  category_scope_id uuid references public.categories(id) on delete set null,
  usage_limit integer not null default 100 check (usage_limit >= 0),
  used_count integer not null default 0 check (used_count >= 0),
  starts_at date not null default current_date,
  ends_at date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_offers_updated on public.offers;
create trigger trg_offers_updated before update on public.offers
  for each row execute function public.set_updated_at();

-- 9. Orders (order status strictly SEPARATE from payment status)
create sequence if not exists public.order_number_seq start 1001;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default ('VDH-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.order_number_seq')::text, 4, '0')),
  customer_id uuid references public.customers(id) on delete set null,
  shipping_name text not null,
  shipping_phone text not null,
  shipping_email text,
  shipping_address text not null,
  shipping_city text not null default '',
  shipping_state text not null default '',
  shipping_pincode text not null default '',
  subtotal_inr numeric(10,2) not null check (subtotal_inr >= 0),
  discount_inr numeric(10,2) not null default 0 check (discount_inr >= 0),
  shipping_inr numeric(10,2) not null default 0 check (shipping_inr >= 0),
  total_inr numeric(10,2) not null check (total_inr >= 0),
  coupon_code text,
  payment_method text not null check (payment_method in ('cod', 'upi_manual')),
  payment_status text not null check (payment_status in ('cod_pending', 'cod_collected', 'pending', 'submitted', 'verified', 'rejected', 'refunded')),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')),
  admin_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_orders_status_created on public.orders(status, created_at desc);
create index if not exists idx_orders_payment_status on public.orders(payment_status, created_at desc);
create index if not exists idx_orders_customer on public.orders(customer_id);
create index if not exists idx_orders_number_phone on public.orders(order_number, shipping_phone);
drop trigger if exists trg_orders_updated on public.orders;
create trigger trg_orders_updated before update on public.orders
  for each row execute function public.set_updated_at();

-- 10. Order Items (price snapshots preserved permanently)
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  sku_snapshot text not null default '',
  product_name_snapshot text not null,
  unit_price_inr numeric(10,2) not null check (unit_price_inr >= 0),
  quantity integer not null check (quantity > 0),
  line_total_inr numeric(10,2) not null check (line_total_inr >= 0)
);
create index if not exists idx_order_items_order on public.order_items(order_id);

-- 11. Order Status History (immutable audit log)
create table if not exists public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  from_status text,
  to_status text not null check (to_status in ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')),
  note text not null default '',
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_order_history_order on public.order_status_history(order_id, created_at desc);

-- 12. Payments (Manual UPI + COD ONLY — NO Razorpay/Stripe)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  method text not null check (method in ('cod', 'upi_manual')),
  amount_inr numeric(10,2) not null check (amount_inr >= 0),
  currency text not null default 'INR',
  status text not null check (status in ('cod_pending', 'cod_collected', 'pending', 'submitted', 'verified', 'rejected', 'refunded')),
  upi_id_snapshot text,
  payment_reference text,
  customer_note text not null default '',
  submitted_at timestamptz,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  verification_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_payments_status on public.payments(status, created_at desc);
drop trigger if exists trg_payments_updated on public.payments;
create trigger trg_payments_updated before update on public.payments
  for each row execute function public.set_updated_at();

-- 13. Reviews
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.products(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  author_name text not null,
  city text not null default '',
  rating integer not null check (rating between 1 and 5),
  title text not null default '',
  body text not null,
  admin_reply text not null default '',
  status text not null default 'pending' check (status in ('pending', 'published', 'hidden')),
  verified_purchase boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_reviews_product_status on public.reviews(product_id, status);
drop trigger if exists trg_reviews_updated on public.reviews;
create trigger trg_reviews_updated before update on public.reviews
  for each row execute function public.set_updated_at();

-- 14. Notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('order', 'payment', 'inventory', 'review', 'system')),
  severity text not null default 'info' check (severity in ('info', 'warning', 'danger', 'success')),
  title text not null,
  body text not null default '',
  link_route text not null default 'notifications',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_notifications_read_time on public.notifications(is_read, created_at desc);

-- 15. Store Settings (configurable UPI ID, QR code URL, shipping, Agaram pledge)
create table if not exists public.store_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  is_public boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_store_settings_updated on public.store_settings;
create trigger trg_store_settings_updated before update on public.store_settings
  for each row execute function public.set_updated_at();

-- 16. Newsletter Subscribers
create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  created_at timestamptz not null default now()
);

-- Default safe initial settings (no invented UPI ID, UPI disabled until admin configures it)
insert into public.store_settings (key, value, is_public) values
  ('store_profile', '{
    "store_name": "Vadhanya Organic Farm",
    "contact_email": "Info@vadhanya.com",
    "contact_phone": "+91 99407 90241",
    "address": "113, K K Nagar, Pichanoor Pet, Gudiayatham, Vellore, Tamil Nadu-632602",
    "currency": "INR",
    "timezone": "Asia/Kolkata",
    "fssai": "",
    "tagline": "Pure, farm-fresh organic goodness crafted the traditional way."
  }'::jsonb, true),
  ('payment_config', '{
    "cod_enabled": true,
    "upi_enabled": false,
    "upi_id": "",
    "payee_name": "Vadhanya Organic Farm",
    "upi_instructions": "Scan the QR code or pay to our UPI ID, then submit your 12-digit UTR / payment reference number. Orders are verified manually by our team.",
    "qr_url": ""
  }'::jsonb, true),
  ('shipping_rules', '{
    "free_shipping_threshold_inr": 599,
    "flat_shipping_inr": 49,
    "express_south_india": true
  }'::jsonb, true),
  ('agaram_mission', '{
    "enabled": true,
    "percent": 10,
    "note": "10% of Vadhanya profits are donated to the Agaram Foundation to support education."
  }'::jsonb, true),
  ('alert_preferences', '{
    "alert_new_order": true,
    "alert_payment_submitted": true,
    "alert_low_stock": true,
    "alert_new_review": true,
    "default_low_stock_threshold": 15
  }'::jsonb, false)
on conflict (key) do nothing;
