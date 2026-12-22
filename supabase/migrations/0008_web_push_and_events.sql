-- ============================================================================
-- VADHANYA ORGANIC FARM — 0008_web_push_and_events.sql
-- Additive, idempotent migration (run in Supabase SQL Editor AFTER 0001–0007
-- and ONLY after explicit owner approval):
--   1. Adds 'out_for_delivery' to orders.status & order_status_history.to_status
--      and adds 'promo', 'support' to notifications.category.
--   2. Upgrades public.verify_manual_payment_atomic() with clear human-readable
--      payment notification labels (Verified / Rejected / COD Collected / Refunded).
--   3. Upgrades public.transition_order_status_atomic() to support
--      'out_for_delivery' AND emit role-safe admin order cancellation alerts.
--   4. Creates public.push_subscriptions (multi-device Web Push + consent prefs)
--      with strict owner-only RLS (zero anon access).
--   5. Creates public.push_deliveries (idempotent push event deduplication;
--      strictly service_role-only — ZERO anon/authenticated access).
--   6. Creates public.stock_alert_subscriptions (customer back-in-stock alerts)
--      with strict owner-only RLS.
--   7. Creates public.customer_enquiries (support enquiry inbox) with strict
--      customer-own / owner+support admin RLS (excludes inventory_staff).
--   8. Creates public.prune_old_push_records() (service_role-only) to keep the
--      500 MB Supabase free tier clean.
--
-- Safety guarantees:
--   - Additive/idempotent only: ZERO DROP TABLE, ZERO TRUNCATE, ZERO DELETE.
--   - Preserves COD & Manual UPI separation and existing RLS boundaries.
--   - Reuses existing public.notifications table (no duplicate notification table).
--   - Do NOT execute automatically without explicit approval.
-- ============================================================================

-- ── 1. Expand CHECK constraints safely (preserve all existing valid values) ──
do $$
declare
  r record;
begin
  -- orders.status: add 'out_for_delivery'
  for r in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%status%'
      and pg_get_constraintdef(oid) like '%pending%'
      and pg_get_constraintdef(oid) like '%delivered%'
      and pg_get_constraintdef(oid) not like '%payment_status%'
  loop
    execute format('alter table public.orders drop constraint %I', r.conname);
  end loop;
  alter table public.orders
    add constraint orders_status_check
    check (status in ('pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'));

  -- order_status_history.to_status: add 'out_for_delivery'
  for r in
    select conname from pg_constraint
    where conrelid = 'public.order_status_history'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%to_status%'
  loop
    execute format('alter table public.order_status_history drop constraint %I', r.conname);
  end loop;
  alter table public.order_status_history
    add constraint order_status_history_to_status_check
    check (to_status in ('pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'));

  -- notifications.category: add 'promo' and 'support'
  for r in
    select conname from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%category%'
  loop
    execute format('alter table public.notifications drop constraint %I', r.conname);
  end loop;
  alter table public.notifications
    add constraint notifications_category_check
    check (category in ('order', 'payment', 'inventory', 'review', 'system', 'promo', 'support'));
end $$;

-- ── 2. Push Subscriptions (multi-device per customer/admin, consent-gated) ──
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role_scope text not null check (role_scope in ('customer', 'admin')),
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  device_label text not null default 'Browser',
  platform text not null default 'web' check (platform in ('android', 'ios', 'desktop', 'web')),
  user_agent text not null default '',
  pref_orders boolean not null default true,
  pref_payments boolean not null default true,
  pref_stock boolean not null default true,
  pref_offers boolean not null default false,
  pref_admin_alerts boolean not null default true,
  failure_count integer not null default 0 check (failure_count >= 0),
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (endpoint, role_scope)
);

-- Idempotent constraint upgrade if an older draft created unique(endpoint)
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.push_subscriptions'::regclass
      and conname = 'push_subscriptions_endpoint_key'
  ) then
    alter table public.push_subscriptions drop constraint push_subscriptions_endpoint_key;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.push_subscriptions'::regclass
      and conname = 'push_subscriptions_endpoint_role_scope_key'
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_endpoint_role_scope_key unique (endpoint, role_scope);
  end if;
end $$;

create index if not exists idx_push_subs_user_scope
  on public.push_subscriptions (user_id, role_scope);
create index if not exists idx_push_subs_scope_offers
  on public.push_subscriptions (role_scope, pref_offers)
  where role_scope = 'customer' and pref_offers = true;

drop trigger if exists trg_push_subs_updated on public.push_subscriptions;
create trigger trg_push_subs_updated before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from anon;
revoke all on table public.push_subscriptions from authenticated;
-- Restrict direct PostgREST JWT reads to non-secret columns (never expose endpoint, p256dh, or auth)
grant select (id, user_id, role_scope, device_label, platform, pref_orders, pref_payments, pref_stock, pref_offers, pref_admin_alerts, failure_count, last_used_at, created_at, updated_at) on table public.push_subscriptions to authenticated;
grant delete on table public.push_subscriptions to authenticated;
grant select, insert, update, delete on table public.push_subscriptions to service_role;

drop policy if exists "push_subs_select_own" on public.push_subscriptions;
create policy "push_subs_select_own" on public.push_subscriptions
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "push_subs_delete_own" on public.push_subscriptions;
create policy "push_subs_delete_own" on public.push_subscriptions
  for delete to authenticated
  using (user_id = auth.uid());

-- ── 3. Idempotent Push Deliveries Log (service_role ONLY) ──
create table if not exists public.push_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_key text not null,
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  status text not null default 'sent' check (status in ('sent', 'failed', 'gone')),
  created_at timestamptz not null default now(),
  unique (event_key, subscription_id)
);

create index if not exists idx_push_deliveries_created
  on public.push_deliveries (created_at desc);

alter table public.push_deliveries enable row level security;
revoke all on table public.push_deliveries from anon;
revoke all on table public.push_deliveries from authenticated;
grant select, insert, update, delete on table public.push_deliveries to service_role;

-- ── 4. Back-in-Stock Alert Subscriptions (authenticated customers) ──
create table if not exists public.stock_alert_subscriptions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'notified', 'cancelled')),
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_stock_alert_active
  on public.stock_alert_subscriptions (product_id, user_id)
  where status = 'active';
create index if not exists idx_stock_alert_product_active
  on public.stock_alert_subscriptions (product_id)
  where status = 'active';

drop trigger if exists trg_stock_alerts_updated on public.stock_alert_subscriptions;
create trigger trg_stock_alerts_updated before update on public.stock_alert_subscriptions
  for each row execute function public.set_updated_at();

alter table public.stock_alert_subscriptions enable row level security;
revoke all on table public.stock_alert_subscriptions from anon;
revoke all on table public.stock_alert_subscriptions from authenticated;
grant select, delete on table public.stock_alert_subscriptions to authenticated;
grant select, insert, update, delete on table public.stock_alert_subscriptions to service_role;

drop policy if exists "stock_alerts_select_own" on public.stock_alert_subscriptions;
create policy "stock_alerts_select_own" on public.stock_alert_subscriptions
  for select to authenticated
  using (user_id = auth.uid() or public.current_admin_role() in ('owner', 'inventory_staff'));

drop policy if exists "stock_alerts_delete_own" on public.stock_alert_subscriptions;
create policy "stock_alerts_delete_own" on public.stock_alert_subscriptions
  for delete to authenticated
  using (user_id = auth.uid());

-- ── 5. Customer Enquiries / Support Messages ──
create sequence if not exists public.enquiry_number_seq start 1001;

create table if not exists public.customer_enquiries (
  id uuid primary key default gen_random_uuid(),
  enquiry_number text not null unique default ('ENQ-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.enquiry_number_seq')::text, 4, '0')),
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  email text not null,
  phone text not null default '',
  order_number text not null default '',
  subject text not null,
  message text not null,
  status text not null default 'open' check (status in ('open', 'replied', 'closed')),
  admin_note text not null default '',
  handled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_enquiries_status_created
  on public.customer_enquiries (status, created_at desc);

drop trigger if exists trg_enquiries_updated on public.customer_enquiries;
create trigger trg_enquiries_updated before update on public.customer_enquiries
  for each row execute function public.set_updated_at();

alter table public.customer_enquiries enable row level security;
revoke all on table public.customer_enquiries from anon;
revoke all on table public.customer_enquiries from authenticated;
grant select on table public.customer_enquiries to authenticated;
grant select, insert, update, delete on table public.customer_enquiries to service_role;
grant usage, select on sequence public.enquiry_number_seq to service_role;

drop policy if exists "enquiries_select_scoped" on public.customer_enquiries;
create policy "enquiries_select_scoped" on public.customer_enquiries
  for select to authenticated
  using (
    (user_id is not null and user_id = auth.uid())
    or public.current_admin_role() in ('owner', 'support')
  );

-- ── 6. Readable Payment Notification Labels in verify_manual_payment_atomic ──
create or replace function public.verify_manual_payment_atomic(
  p_payment_id uuid,
  p_admin_user_id uuid,
  p_action text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role text;
  v_order_id uuid;
  v_pay record;
  v_order record;
  v_next_status text;
  v_status_label text;
  v_cust_uid uuid;
  v_admin record;
  v_cycle_token text;
  v_event_key text;
  v_sev text;
  v_clean_note text;
begin
  select role into v_role from public.admin_users where user_id = p_admin_user_id and is_active = true;
  if v_role is null or v_role not in ('owner', 'order_manager') then
    raise exception 'Forbidden: only owner or order_manager can verify payments.';
  end if;

  select order_id into v_order_id from public.payments where id = p_payment_id;
  if not found then raise exception 'Payment record not found.'; end if;

  select id, order_number, customer_id, status, total_inr into v_order
    from public.orders where id = v_order_id for update;
  if not found then raise exception 'Order record not found.'; end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment record not found.'; end if;
  if v_pay.order_id <> v_order.id then
    raise exception 'Payment order association changed; please retry.';
  end if;

  if p_action = 'verify' and v_pay.method = 'upi_manual' then
    if v_pay.status not in ('submitted', 'rejected') then
      raise exception 'Cannot verify payment from status %. Expected submitted or rejected.', v_pay.status;
    end if;
    if coalesce(trim(v_pay.payment_reference), '') = '' then
      raise exception 'Cannot verify a manual UPI payment without a submitted reference.';
    end if;
    v_next_status := 'verified';
    v_status_label := 'Payment Verified';
  elsif p_action = 'reject' and v_pay.method = 'upi_manual' then
    if v_pay.status not in ('pending', 'submitted') then
      raise exception 'Cannot reject payment from status %. Expected pending or submitted.', v_pay.status;
    end if;
    v_next_status := 'rejected';
    v_status_label := 'Payment Rejected';
  elsif p_action = 'collect_cod' and v_pay.method = 'cod' then
    if v_pay.status <> 'cod_pending' then
      raise exception 'Cannot mark COD collected from status %. Expected cod_pending.', v_pay.status;
    end if;
    v_next_status := 'cod_collected';
    v_status_label := 'COD Collected';
  elsif p_action = 'refund' then
    if v_pay.status not in ('verified', 'cod_collected') then
      raise exception 'Cannot refund payment from status %. Only verified or cod_collected payments can be refunded.', v_pay.status;
    end if;
    v_next_status := 'refunded';
    v_status_label := 'Refund Processed';
  else
    raise exception 'Invalid payment verification action for method %.', v_pay.method;
  end if;

  v_clean_note := left(trim(coalesce(p_note, '')), 500);

  update public.payments
    set status = v_next_status,
        verified_by = p_admin_user_id,
        verified_at = now(),
        verification_note = v_clean_note
    where id = p_payment_id;

  update public.orders set payment_status = v_next_status where id = v_order.id;

  v_cycle_token := coalesce(to_char(v_pay.submitted_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS'), 'none');
  v_event_key := 'payment_action:' || p_payment_id::text || ':' || v_next_status || ':' || v_cycle_token;
  v_sev := case when v_next_status in ('verified', 'cod_collected') then 'success' else 'danger' end;

  for v_admin in
    select user_id
    from public.admin_users
    where is_active = true
      and role in ('owner', 'order_manager', 'support')
  loop
    insert into public.notifications (
      recipient_scope, recipient_user_id, event_type, event_key, order_id,
      category, severity, title, body, link_route, payload
    ) values (
      'admin', v_admin.user_id, 'payment_' || v_next_status, v_event_key, v_order.id,
      'payment', v_sev,
      v_status_label || ' — ' || v_order.order_number,
      coalesce(nullif(v_clean_note, ''), 'Payment updated to ' || v_status_label || '.'),
      'payments',
      jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'status', v_order.status,
        'payment_status', v_next_status,
        'status_label', v_status_label
      )
    )
    on conflict do nothing;
  end loop;

  select auth_user_id into v_cust_uid from public.customers where id = v_order.customer_id;
  if v_cust_uid is not null then
    insert into public.notifications (
      recipient_scope, recipient_user_id, event_type, event_key, order_id,
      category, severity, title, body, link_route, payload
    ) values (
      'customer', v_cust_uid, 'payment_' || v_next_status, v_event_key, v_order.id,
      'payment', v_sev,
      v_status_label || ' — ' || v_order.order_number,
      case v_next_status
        when 'verified' then 'Your UPI payment for order ' || v_order.order_number || ' has been verified.'
        when 'rejected' then 'Your payment reference for order ' || v_order.order_number || ' could not be verified. Please resubmit your UTR.'
        when 'cod_collected' then 'Cash on Delivery payment received for order ' || v_order.order_number || '.'
        when 'refunded' then 'Your refund for order ' || v_order.order_number || ' has been processed.'
        else 'Payment status updated for order ' || v_order.order_number || '.'
      end || case when v_clean_note <> '' then ' Note: ' || left(v_clean_note, 200) else '' end,
      'orders',
      jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'status', v_order.status,
        'payment_status', v_next_status,
        'status_label', v_status_label
      )
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object(
    'payment_id', p_payment_id,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'payment_status', v_next_status,
    'status_label', v_status_label,
    'event_key', v_event_key
  );
end;
$$;

-- ── 7. Support 'out_for_delivery' + Admin Cancellation Alert ──
create or replace function public.transition_order_status_atomic(
  p_order_id uuid,
  p_admin_user_id uuid,
  p_next_status text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role text;
  v_order record;
  v_item record;
  v_admin record;
  v_restore_qty integer;
  v_current_stock integer;
  v_allowed boolean := false;
  v_cust_uid uuid;
  v_event_key text;
  v_clean_note text;
  v_from_label text;
  v_next_label text;
  v_body text;
begin
  select role into v_role from public.admin_users where user_id = p_admin_user_id and is_active = true;
  if v_role is null or v_role not in ('owner', 'order_manager') then
    raise exception 'Forbidden: only owner or order_manager can update order status.';
  end if;

  if p_next_status is null then
    raise exception 'Order status is required.';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;

  if v_order.status = p_next_status then
    return jsonb_build_object(
      'order_id', p_order_id,
      'order_number', v_order.order_number,
      'from_status', v_order.status,
      'status', v_order.status
    );
  end if;

  v_allowed := (
    (v_order.status = 'pending'          and p_next_status in ('confirmed', 'cancelled')) or
    (v_order.status = 'confirmed'        and p_next_status in ('processing', 'cancelled')) or
    (v_order.status = 'processing'       and p_next_status in ('shipped', 'out_for_delivery', 'cancelled')) or
    (v_order.status = 'shipped'          and p_next_status in ('out_for_delivery', 'delivered', 'cancelled')) or
    (v_order.status = 'out_for_delivery' and p_next_status in ('delivered', 'cancelled'))
  );

  if not coalesce(v_allowed, false) then
    raise exception 'Invalid order transition from % to %.', v_order.status, p_next_status;
  end if;

  if p_next_status = 'cancelled' then
    for v_item in
      select product_id, sum(quantity) as quantity
      from public.order_items
      where order_id = p_order_id and product_id is not null
      group by product_id
      order by product_id asc
    loop
      if v_item.quantity is null or v_item.quantity <= 0 or v_item.quantity > 2147483647 then
        raise exception 'Invalid cancellation quantity for product %.', v_item.product_id;
      end if;
      v_restore_qty := v_item.quantity::integer;

      select quantity_on_hand into v_current_stock
        from public.inventory where product_id = v_item.product_id for update;

      if not found or v_current_stock is null or v_current_stock < 0 then
        raise exception 'Invalid or missing inventory record for product %.', v_item.product_id;
      end if;
      if v_restore_qty > (2147483647 - v_current_stock) then
        raise exception 'Inventory quantity overflow: cannot restore % to current stock % for product % (max 2147483647).', v_restore_qty, v_current_stock, v_item.product_id;
      end if;

      update public.inventory
        set quantity_on_hand = v_current_stock + v_restore_qty
        where product_id = v_item.product_id;

      insert into public.inventory_movements (product_id, delta, reason, note, actor_user_id)
      values (v_item.product_id, v_restore_qty, 'Order Cancellation', v_order.order_number, p_admin_user_id);
    end loop;
  end if;

  v_clean_note := left(trim(coalesce(p_note, '')), 400);
  update public.orders set status = p_next_status where id = p_order_id;

  insert into public.order_status_history (order_id, from_status, to_status, note, changed_by)
  values (p_order_id, v_order.status, p_next_status, v_clean_note, p_admin_user_id);

  v_from_label := case v_order.status
    when 'pending' then 'Order Placed'
    when 'confirmed' then 'Order Confirmed'
    when 'processing' then 'Packed & Processing'
    when 'shipped' then 'Shipped'
    when 'out_for_delivery' then 'Out for Delivery'
    when 'delivered' then 'Delivered'
    when 'cancelled' then 'Cancelled'
    else initcap(v_order.status)
  end;
  v_next_label := case p_next_status
    when 'pending' then 'Order Placed'
    when 'confirmed' then 'Order Confirmed'
    when 'processing' then 'Packed & Processing'
    when 'shipped' then 'Shipped'
    when 'out_for_delivery' then 'Out for Delivery'
    when 'delivered' then 'Delivered'
    when 'cancelled' then 'Cancelled'
    else initcap(p_next_status)
  end;

  v_event_key := 'order_status:' || p_order_id::text || ':' || p_next_status;

  select auth_user_id into v_cust_uid from public.customers where id = v_order.customer_id;
  if v_cust_uid is not null then
    if p_next_status = 'cancelled' then
      v_body := 'Order ' || v_order.order_number || ' has been cancelled.';
    else
      v_body := 'Order ' || v_order.order_number || ' moved from ' || v_from_label || ' to ' || v_next_label || '.';
    end if;
    if v_clean_note <> '' then
      v_body := v_body || ' Note: ' || left(v_clean_note, 240);
    end if;

    insert into public.notifications (
      recipient_scope, recipient_user_id, event_type, event_key, order_id,
      category, severity, title, body, link_route, payload
    ) values (
      'customer', v_cust_uid, 'order_status_changed', v_event_key, p_order_id,
      'order',
      case when p_next_status = 'cancelled' then 'danger' when p_next_status = 'delivered' then 'success' else 'info' end,
      v_next_label || ' — ' || v_order.order_number,
      v_body,
      'orders',
      jsonb_build_object(
        'order_id', p_order_id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'from_status', v_order.status,
        'status', p_next_status,
        'status_label', v_next_label,
        'payment_status', v_order.payment_status
      )
    )
    on conflict do nothing;
  end if;

  -- Role-safe admin alert on order cancellation (zero customer PII)
  if p_next_status = 'cancelled' then
    for v_admin in
      select user_id from public.admin_users where is_active = true
    loop
      insert into public.notifications (
        recipient_scope, recipient_user_id, event_type, event_key, order_id,
        category, severity, title, body, link_route, payload
      ) values (
        'admin', v_admin.user_id, 'order_cancelled_admin', 'order_cancelled_admin:' || p_order_id::text, p_order_id,
        'order', 'danger',
        'Order Cancelled — ' || v_order.order_number,
        'Order ' || v_order.order_number || ' was cancelled (₹' || v_order.total_inr || '). Stock restored.',
        'orders',
        jsonb_build_object(
          'order_id', p_order_id,
          'order_number', v_order.order_number,
          'total_inr', v_order.total_inr,
          'from_status', v_order.status,
          'status', 'cancelled',
          'status_label', 'Cancelled'
        )
      )
      on conflict do nothing;
    end loop;
  end if;

  return jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'from_status', v_order.status,
    'status', p_next_status,
    'status_label', v_next_label,
    'event_key', v_event_key
  );
end;
$$;

-- ── 8. Retention helper (protects Supabase 500 MB free tier) ──
create or replace function public.prune_old_push_records(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_days integer := greatest(7, least(365, coalesce(p_days, 30)));
  v_del_deliveries integer := 0;
  v_del_stale_subs integer := 0;
begin
  delete from public.push_deliveries
   where created_at < now() - make_interval(days => v_days);
  get diagnostics v_del_deliveries = row_count;

  delete from public.push_subscriptions
   where failure_count >= 5
     and updated_at < now() - make_interval(days => 14);
  get diagnostics v_del_stale_subs = row_count;

  return jsonb_build_object(
    'deleted_deliveries', v_del_deliveries,
    'deleted_stale_subscriptions', v_del_stale_subs
  );
end;
$$;

-- Lock down SECURITY DEFINER functions strictly to service_role
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'postgres') then
    alter function public.verify_manual_payment_atomic(uuid, uuid, text, text) owner to postgres;
    alter function public.transition_order_status_atomic(uuid, uuid, text, text) owner to postgres;
    alter function public.prune_old_push_records(integer) owner to postgres;
  end if;
end $$;

revoke execute on function public.verify_manual_payment_atomic(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.verify_manual_payment_atomic(uuid, uuid, text, text) to service_role;

revoke execute on function public.transition_order_status_atomic(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.transition_order_status_atomic(uuid, uuid, text, text) to service_role;

revoke execute on function public.prune_old_push_records(integer) from public, anon, authenticated;
grant execute on function public.prune_old_push_records(integer) to service_role;
