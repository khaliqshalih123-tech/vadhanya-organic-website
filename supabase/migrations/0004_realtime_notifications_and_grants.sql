-- ============================================================================
-- VADHANYA ORGANIC FARM — 0004_realtime_notifications_and_grants.sql
-- Additive, idempotent migration for:
--   1. Recipient-scoped persistent notifications (customer + per-admin)
--   2. Idempotency keys (prevents duplicate notifications for the same order event)
--   3. Strict RLS SELECT policy & Supabase Realtime publication membership
--   4. Explicit service_role grants across all tables, sequences & 5 RPCs
--      + minimal SELECT grant on public.notifications for authenticated Realtime
--   5. Hardened RPCs defined in this migration (search_path = pg_catalog, public, pg_temp;
--      canonical product_id aggregation, deterministic lock ordering, coupon cap,
--      and cancellation inventory existence/overflow guards)
--
-- Safety guarantees:
--   - Additive only: ZERO DROP TABLE, ZERO TRUNCATE, ZERO DELETE.
--   - Existing notification rows safely default to recipient_scope = 'admin'.
--   - Clients (anon/authenticated) CANNOT insert, update, or delete notifications.
--   - inventory_staff notifications exclude customer_name PII.
--   - Compatible with subsequent migrations 0005 and 0006.
-- ============================================================================

-- ── 1. Extend public.notifications additively ──
alter table public.notifications
  add column if not exists recipient_scope text not null default 'admin',
  add column if not exists recipient_user_id uuid references auth.users(id) on delete cascade,
  add column if not exists event_type text not null default 'legacy',
  add column if not exists event_key text,
  add column if not exists order_id uuid references public.orders(id) on delete set null,
  add column if not exists payload jsonb not null default '{}'::jsonb,
  add column if not exists read_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'notifications_recipient_scope_check'
      and conrelid = 'public.notifications'::regclass
  ) then
    alter table public.notifications
      add constraint notifications_recipient_scope_check
      check (recipient_scope in ('admin', 'customer'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'notifications_customer_uid_required_check'
      and conrelid = 'public.notifications'::regclass
  ) then
    alter table public.notifications
      add constraint notifications_customer_uid_required_check
      check (recipient_scope <> 'customer' or recipient_user_id is not null);
  end if;
end $$;

create index if not exists idx_notifications_recipient_time
  on public.notifications (recipient_scope, recipient_user_id, created_at desc);

create index if not exists idx_notifications_unread_recipient
  on public.notifications (recipient_scope, recipient_user_id, is_read, created_at desc);

create index if not exists idx_notifications_order_id
  on public.notifications (order_id);

-- Idempotency guarantee: one notification per (event_key, recipient_scope, recipient_user_id)
create unique index if not exists uq_notifications_event_recipient
  on public.notifications (
    event_key,
    recipient_scope,
    coalesce(recipient_user_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  where event_key is not null;

-- ── 2. Least-privilege Grants ──
-- Server-side Cloudflare Pages Functions (SUPABASE_SECRET_KEY / service_role)
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
revoke update, delete on table public.inventory_movements, public.order_status_history from service_role;
grant usage, select on all sequences in schema public to service_role;

-- Authenticated clients receive SELECT ONLY on public.notifications (for RLS-enforced Realtime).
-- Anon receives NO access to notifications; writes remain strictly server-side.
grant usage on schema public to authenticated;
revoke all on table public.notifications from anon;
revoke all on table public.notifications from authenticated;
grant select on table public.notifications to authenticated;

-- ── 3. Strict Recipient-Scoped RLS Policy on public.notifications ──
alter table public.notifications enable row level security;

drop policy if exists "admin_manage_notifications" on public.notifications;
drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own" on public.notifications
  for select
  to authenticated
  using (
    (recipient_scope = 'customer' and recipient_user_id = auth.uid())
    or (
      recipient_scope = 'admin'
      and public.is_admin()
      and (recipient_user_id = auth.uid() or recipient_user_id is null)
    )
  );

-- ── 4. Supabase Realtime Publication Membership ──
-- FULL replica identity ensures UPDATE events carry recipient_scope & recipient_user_id for RLS filtering.
alter table public.notifications replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'notifications'
     ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- ── 5. Atomic Transactional RPCs with Idempotent Customer & Per-Admin Notifications ──

-- 5a. Create Order Atomically (notifications emitted ONLY inside the committed transaction)
create or replace function public.create_order_atomic(
  p_auth_user_id uuid,
  p_shipping jsonb,
  p_items jsonb,
  p_payment_method text,
  p_payment_reference text default null,
  p_customer_note text default '',
  p_coupon_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_pay_cfg jsonb;
  v_ship_cfg jsonb;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_item jsonb;
  v_product record;
  v_by_slug record;
  v_by_pid record;
  v_resolved_id uuid;
  v_agg_row record;
  v_qty_raw text;
  v_qty integer;
  v_agg_qty jsonb := '{}'::jsonb;
  v_item_count integer;
  v_subtotal numeric(10,2) := 0;
  v_discount numeric(10,2) := 0;
  v_shipping numeric(10,2) := 0;
  v_total numeric(10,2) := 0;
  v_stock integer;
  v_offer record;
  v_offer_id uuid := null;
  v_offer_code text := null;
  v_offer_type text := null;
  v_offer_min numeric(10,2) := 0;
  v_clean_ref text;
  v_pay_status text;
  v_phone text;
  v_name text;
  v_addr text;
  v_method_label text;
  v_admin record;
  v_admin_payload jsonb;
  v_admin_body text;
  v_pid_key text;
  v_prev_qty integer;
  v_slug_in text;
  v_pid_in text;
begin
  if p_payment_method is null or p_payment_method not in ('cod', 'upi_manual') then
    raise exception 'Unsupported payment method. Only COD and Manual UPI are accepted.';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Order must contain at least one item.';
  end if;

  v_item_count := jsonb_array_length(p_items);
  if v_item_count = 0 or v_item_count > 50 then
    raise exception 'Order must contain between 1 and 50 items.';
  end if;

  v_name := trim(coalesce(p_shipping->>'name', ''));
  v_phone := regexp_replace(coalesce(p_shipping->>'phone', ''), '\D', '', 'g');
  v_addr := trim(coalesce(p_shipping->>'address', ''));
  if length(v_name) < 2 then raise exception 'Customer name is required.'; end if;
  if length(v_phone) < 10 then raise exception 'Valid 10-digit phone number is required.'; end if;
  if length(v_addr) < 6 then raise exception 'Delivery address is required.'; end if;

  select value into v_pay_cfg from public.store_settings where key = 'payment_config';
  select value into v_ship_cfg from public.store_settings where key = 'shipping_rules';

  if p_payment_method = 'cod' and not coalesce((v_pay_cfg->>'cod_enabled')::boolean, true) then
    raise exception 'Cash on Delivery is currently disabled.';
  end if;
  if p_payment_method = 'upi_manual' and not coalesce((v_pay_cfg->>'upi_enabled')::boolean, false) then
    raise exception 'Manual UPI payment is not enabled yet. Please choose COD or contact support.';
  end if;

  -- Phase 1: Validate every line & aggregate quantities by canonical product_id
  -- (prevents duplicate lines for the same product from bypassing stock validation
  --  and rejects mismatched slug/product_id pairs without an unordered LIMIT 1)
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Invalid cart item payload.';
    end if;

    if v_item->'quantity' is null or jsonb_typeof(v_item->'quantity') <> 'number' then
      raise exception 'Item quantity must be a positive integer.';
    end if;
    v_qty_raw := v_item->>'quantity';
    if v_qty_raw is null or v_qty_raw !~ '^\d+$' then
      raise exception 'Item quantity must be a positive integer.';
    end if;
    v_qty := v_qty_raw::integer;
    if v_qty <= 0 or v_qty > 100 then
      raise exception 'Invalid item quantity (must be between 1 and 100).';
    end if;

    v_slug_in := nullif(trim(coalesce(v_item->>'slug', '')), '');
    v_pid_in := nullif(trim(coalesce(v_item->>'product_id', '')), '');
    if v_slug_in is null and v_pid_in is null then
      raise exception 'Each cart item must include a product identifier.';
    end if;

    v_resolved_id := null;
    if v_slug_in is not null then
      select p.id, p.is_active
        into v_by_slug
        from public.products p
        where p.slug = v_slug_in;
      if not found or not v_by_slug.is_active then
        raise exception 'Product unavailable: %', v_slug_in;
      end if;
    end if;

    if v_pid_in is not null then
      if v_pid_in !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Invalid product_id: %', v_pid_in;
      end if;
      select p.id, p.is_active
        into v_by_pid
        from public.products p
        where p.id = v_pid_in::uuid;
      if not found or not v_by_pid.is_active then
        raise exception 'Product unavailable: %', v_pid_in;
      end if;
    end if;

    if v_slug_in is not null and v_pid_in is not null then
      if v_by_slug.id <> v_by_pid.id then
        raise exception 'Product identifier mismatch: slug % does not match product_id %.', v_slug_in, v_pid_in;
      end if;
      v_resolved_id := v_by_pid.id;
    elsif v_pid_in is not null then
      v_resolved_id := v_by_pid.id;
    else
      v_resolved_id := v_by_slug.id;
    end if;

    v_pid_key := v_resolved_id::text;
    v_prev_qty := coalesce((v_agg_qty->>v_pid_key)::integer, 0);
    if v_qty > (2147483647 - v_prev_qty) then
      raise exception 'Invalid aggregated quantity for product.';
    end if;
    v_agg_qty := jsonb_set(v_agg_qty, array[v_pid_key], to_jsonb(v_prev_qty + v_qty), true);
  end loop;

  -- Phase 2: Lock products & inventory in deterministic product_id order (deadlock-safe)
  -- and validate COMBINED quantity against available stock strictly from DB
  for v_agg_row in
    select key::uuid as product_id, value::integer as total_qty
    from jsonb_each_text(v_agg_qty)
    order by key::uuid asc
  loop
    select p.id, p.sku, p.name, p.price_inr, p.is_active
      into v_product
      from public.products p
      where p.id = v_agg_row.product_id
      for share;

    if not found or not v_product.is_active then
      raise exception 'Product unavailable.';
    end if;

    select i.quantity_on_hand
      into v_stock
      from public.inventory i
      where i.product_id = v_product.id
      for update;

    if not found then
      raise exception 'Inventory record missing for %.', v_product.name;
    end if;

    if v_stock < v_agg_row.total_qty then
      raise exception 'Insufficient stock for % (available: %, requested: %).', v_product.name, v_stock, v_agg_row.total_qty;
    end if;

    v_subtotal := v_subtotal + (v_product.price_inr * v_agg_row.total_qty);
  end loop;

  -- Concurrency-safe customer lookup/creation AFTER stock validation (prevents
  -- orphan rows on failed orders and never overwrites existing customer profiles).
  -- auth_user_id is UNIQUE in 0001_initial_schema.sql; guest checkout stays intact.
  if p_auth_user_id is not null then
    insert into public.customers (
      auth_user_id, full_name, email, phone, default_address, city, state, pincode
    ) values (
      p_auth_user_id, v_name, nullif(trim(coalesce(p_shipping->>'email', '')), ''), v_phone,
      v_addr, trim(coalesce(p_shipping->>'city', '')), trim(coalesce(p_shipping->>'state', '')),
      trim(coalesce(p_shipping->>'pincode', ''))
    )
    on conflict (auth_user_id) do nothing;

    select id into v_customer_id
      from public.customers
      where auth_user_id = p_auth_user_id;

    if not found or v_customer_id is null then
      raise exception 'Unable to resolve customer account.';
    end if;
  else
    insert into public.customers (
      auth_user_id, full_name, email, phone, default_address, city, state, pincode
    ) values (
      null, v_name, nullif(trim(coalesce(p_shipping->>'email', '')), ''), v_phone,
      v_addr, trim(coalesce(p_shipping->>'city', '')), trim(coalesce(p_shipping->>'state', '')),
      trim(coalesce(p_shipping->>'pincode', ''))
    )
    returning id into v_customer_id;
  end if;

  -- Coupon calculation (optional)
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
        v_discount := least(v_subtotal, round(v_subtotal * (least(100, v_offer.value_num) / 100.0), 2));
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
  v_total := greatest(0, v_subtotal - v_discount + v_shipping);

  -- NEVER mark manual UPI as verified on customer submission!
  v_clean_ref := nullif(trim(coalesce(p_payment_reference, '')), '');
  if p_payment_method = 'cod' then
    v_pay_status := 'cod_pending';
  elsif v_clean_ref is not null then
    v_pay_status := 'submitted';
  else
    v_pay_status := 'pending';
  end if;

  insert into public.orders (
    customer_id, shipping_name, shipping_phone, shipping_email, shipping_address,
    shipping_city, shipping_state, shipping_pincode,
    subtotal_inr, discount_inr, shipping_inr, total_inr, coupon_code,
    payment_method, payment_status, status
  ) values (
    v_customer_id, v_name, v_phone, nullif(trim(coalesce(p_shipping->>'email', '')), ''), v_addr,
    trim(coalesce(p_shipping->>'city', '')), trim(coalesce(p_shipping->>'state', '')),
    trim(coalesce(p_shipping->>'pincode', '')),
    v_subtotal, v_discount, v_shipping, v_total,
    v_offer_code,
    p_payment_method, v_pay_status, 'pending'
  )
  returning id, order_number into v_order_id, v_order_number;

  -- Phase 3: Insert aggregated order_items + guarded stock deduction + movement ledger
  for v_agg_row in
    select key::uuid as product_id, value::integer as total_qty
    from jsonb_each_text(v_agg_qty)
    order by key::uuid asc
  loop
    select id, sku, name, price_inr
      into v_product
      from public.products
      where id = v_agg_row.product_id;

    insert into public.order_items (
      order_id, product_id, sku_snapshot, product_name_snapshot,
      unit_price_inr, quantity, line_total_inr
    ) values (
      v_order_id, v_product.id, v_product.sku, v_product.name,
      v_product.price_inr, v_agg_row.total_qty, v_product.price_inr * v_agg_row.total_qty
    );

    update public.inventory
      set quantity_on_hand = quantity_on_hand - v_agg_row.total_qty
      where product_id = v_product.id
        and quantity_on_hand >= v_agg_row.total_qty;

    if not found then
      raise exception 'Insufficient stock for %.', v_product.name;
    end if;

    insert into public.inventory_movements (product_id, delta, reason, note)
    values (v_product.id, -v_agg_row.total_qty, 'Order Placement', v_order_number);
  end loop;

  -- Insert separate payment record
  insert into public.payments (
    order_id, method, amount_inr, status, upi_id_snapshot, payment_reference, customer_note, submitted_at
  ) values (
    v_order_id, p_payment_method, v_total, v_pay_status,
    case when p_payment_method = 'upi_manual' then v_pay_cfg->>'upi_id' else null end,
    v_clean_ref, left(coalesce(p_customer_note, ''), 400),
    case when v_clean_ref is not null then now() else null end
  );

  -- Record initial status history
  insert into public.order_status_history (order_id, from_status, to_status, note)
  values (v_order_id, null, 'pending', 'Order placed via storefront');

  v_method_label := case
    when p_payment_method = 'upi_manual' then 'Manual UPI (' || v_pay_status || ')'
    else 'COD'
  end;

  -- Per-admin persistent, idempotent notifications (PII scoped by role)
  for v_admin in
    select user_id, role
    from public.admin_users
    where is_active = true
  loop
    v_admin_payload := jsonb_build_object(
      'order_id', v_order_id,
      'order_number', v_order_number,
      'total_inr', v_total,
      'status', 'pending',
      'payment_method', p_payment_method,
      'payment_status', v_pay_status
    );
    if v_admin.role in ('owner', 'order_manager', 'support') then
      v_admin_payload := v_admin_payload || jsonb_build_object('customer_name', v_name);
      v_admin_body := v_name || ' · ₹' || v_total || ' · Pending · ' || v_method_label;
    else
      v_admin_body := '₹' || v_total || ' · Pending · ' || v_method_label;
    end if;

    insert into public.notifications (
      recipient_scope, recipient_user_id, event_type, event_key, order_id,
      category, severity, title, body, link_route, payload
    ) values (
      'admin', v_admin.user_id, 'order_placed', 'order_placed:' || v_order_id::text, v_order_id,
      'order', 'info', 'New order ' || v_order_number, v_admin_body, 'orders', v_admin_payload
    )
    on conflict do nothing;
  end loop;

  -- Authenticated customer persistent, idempotent confirmation notification
  if p_auth_user_id is not null then
    insert into public.notifications (
      recipient_scope, recipient_user_id, event_type, event_key, order_id,
      category, severity, title, body, link_route, payload
    ) values (
      'customer', p_auth_user_id, 'order_placed', 'order_placed:' || v_order_id::text, v_order_id,
      'order', 'success',
      'Order confirmed: ' || v_order_number,
      'Thank you! Your order of ₹' || v_total || ' (' || v_method_label || ') has been received and is Pending.',
      'orders',
      jsonb_build_object(
        'order_id', v_order_id,
        'order_number', v_order_number,
        'total_inr', v_total,
        'status', 'pending',
        'payment_method', p_payment_method,
        'payment_status', v_pay_status
      )
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'payment_method', p_payment_method,
    'payment_status', v_pay_status,
    'subtotal_inr', v_subtotal,
    'discount_inr', v_discount,
    'shipping_inr', v_shipping,
    'total_inr', v_total
  );
end;
$$;

-- 5b. Submit Manual UPI Reference (idempotent per-admin + customer notifications)
create or replace function public.submit_payment_reference_atomic(
  p_order_number text,
  p_phone text,
  p_payment_reference text,
  p_customer_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order record;
  v_prev_pay record;
  v_clean_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_clean_ref text := trim(coalesce(p_payment_reference, ''));
  v_cust_uid uuid;
  v_admin record;
  v_cycle_token text;
  v_event_key text;
begin
  if length(v_clean_ref) < 6 or length(v_clean_ref) > 64 then
    raise exception 'Please enter a valid UPI transaction / UTR reference (6–64 characters).';
  end if;

  select o.id, o.order_number, o.customer_id, o.payment_method, o.payment_status, o.status, o.total_inr
    into v_order
    from public.orders o
    where o.order_number = upper(trim(p_order_number))
      and regexp_replace(o.shipping_phone, '\D', '', 'g') = v_clean_phone
    for update;

  if not found then
    raise exception 'Order not found for the provided order number and phone.';
  end if;
  if v_order.payment_method <> 'upi_manual' then
    raise exception 'Payment reference submission applies only to Manual UPI orders.';
  end if;
  if v_order.payment_status in ('verified', 'refunded') then
    raise exception 'This payment is already finalized and cannot be modified.';
  end if;

  select status, payment_reference, verified_at
    into v_prev_pay
    from public.payments
    where order_id = v_order.id
    for update;

  if not found then
    raise exception 'Payment record not found.';
  end if;

  update public.payments
    set payment_reference = v_clean_ref,
        customer_note = left(coalesce(p_customer_note, ''), 400),
        status = 'submitted',
        submitted_at = now()
    where order_id = v_order.id;

  update public.orders set payment_status = 'submitted' where id = v_order.id;

  -- Cycle token changes only after an admin payment action (verified_at),
  -- so duplicate retries in the same cycle stay deduplicated while legitimate
  -- post-rejection resubmissions (even with the same UTR) still notify.
  v_cycle_token := coalesce(to_char(v_prev_pay.verified_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS'), 'init');
  v_event_key := 'payment_submitted:' || v_order.id::text || ':' || v_cycle_token || ':' || md5(v_clean_ref);

  -- Restrict UTR / payment submission notifications to authorized roles (excludes inventory_staff)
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
      'admin', v_admin.user_id, 'payment_submitted', v_event_key, v_order.id,
      'payment', 'warning',
      'UPI reference submitted: ' || v_order.order_number,
      'Ref ' || v_clean_ref || ' awaiting manual verification (₹' || v_order.total_inr || ').',
      'payments',
      jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'status', v_order.status,
        'payment_status', 'submitted',
        'payment_reference', v_clean_ref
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
      'customer', v_cust_uid, 'payment_submitted', v_event_key, v_order.id,
      'payment', 'info',
      'UPI reference received: ' || v_order.order_number,
      'Reference ' || v_clean_ref || ' was submitted and is awaiting manual verification.',
      'orders',
      jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'status', v_order.status,
        'payment_status', 'submitted'
      )
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object(
    'order_number', v_order.order_number,
    'payment_status', 'submitted',
    'payment_reference', v_clean_ref
  );
end;
$$;

-- 5c. Verify / Reject Manual UPI or Mark COD Collected (idempotent per-admin + customer notifications)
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
  v_cust_uid uuid;
  v_admin record;
  v_cycle_token text;
  v_event_key text;
  v_sev text;
begin
  select role into v_role from public.admin_users where user_id = p_admin_user_id and is_active = true;
  if v_role is null or v_role not in ('owner', 'order_manager') then
    raise exception 'Forbidden: only owner or order_manager can verify payments.';
  end if;

  -- Lock orders before payments to match submit_payment_reference_atomic lock order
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

  update public.payments
    set status = v_next_status,
        verified_by = p_admin_user_id,
        verified_at = now(),
        verification_note = left(coalesce(p_note, ''), 500)
    where id = p_payment_id;

  update public.orders set payment_status = v_next_status where id = v_order.id;

  -- Include submission timestamp so a subsequent submitted -> rejected cycle
  -- emits a new notification instead of colliding with the prior rejection.
  v_cycle_token := coalesce(to_char(v_pay.submitted_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS'), 'none');
  v_event_key := 'payment_action:' || p_payment_id::text || ':' || v_next_status || ':' || v_cycle_token;
  v_sev := case when v_next_status in ('verified', 'cod_collected') then 'success' else 'danger' end;

  -- Restrict payment verification/rejection notes to authorized roles (excludes inventory_staff)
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
      'Payment ' || v_next_status || ': ' || v_order.order_number,
      coalesce(nullif(trim(p_note), ''), 'Updated by authorized admin'),
      'payments',
      jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'status', v_order.status,
        'payment_status', v_next_status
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
      'Payment update: ' || v_order.order_number,
      'Your payment status is now ' || v_next_status || '.' || case when nullif(trim(p_note), '') is not null then ' Note: ' || left(trim(p_note), 200) else '' end,
      'orders',
      jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'status', v_order.status,
        'payment_status', v_next_status
      )
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object('payment_id', p_payment_id, 'order_number', v_order.order_number, 'payment_status', v_next_status);
end;
$$;

-- 5d. Order Lifecycle Transition (adds idempotent customer status notification)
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
  v_restore_qty integer;
  v_current_stock integer;
  v_allowed boolean := false;
  v_cust_uid uuid;
  v_event_key text;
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
    return jsonb_build_object('order_id', p_order_id, 'status', v_order.status);
  end if;

  v_allowed := (
    (v_order.status = 'pending'    and p_next_status in ('confirmed', 'cancelled')) or
    (v_order.status = 'confirmed'  and p_next_status in ('processing', 'cancelled')) or
    (v_order.status = 'processing' and p_next_status in ('shipped', 'cancelled')) or
    (v_order.status = 'shipped'    and p_next_status in ('delivered', 'cancelled'))
  );

  if not coalesce(v_allowed, false) then
    raise exception 'Invalid order transition from % to %.', v_order.status, p_next_status;
  end if;

  if p_next_status = 'cancelled' then
    -- Aggregate duplicate order_items (for legacy orders) & lock inventory in deterministic product_id order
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

      select quantity_on_hand
        into v_current_stock
        from public.inventory
        where product_id = v_item.product_id
        for update;

      if not found or v_current_stock is null or v_current_stock < 0 then
        raise exception 'Invalid or missing inventory record for product %.', v_item.product_id;
      end if;

      if v_restore_qty > (2147483647 - v_current_stock) then
        raise exception 'Inventory quantity overflow: cannot restore % to current stock % for product % (max 2147483647).', v_restore_qty, v_current_stock, v_item.product_id;
      end if;

      update public.inventory
        set quantity_on_hand = v_current_stock + v_restore_qty
        where product_id = v_item.product_id;

      if not found then
        raise exception 'Failed to restore inventory for product %.', v_item.product_id;
      end if;

      insert into public.inventory_movements (product_id, delta, reason, note, actor_user_id)
      values (v_item.product_id, v_restore_qty, 'Order Cancellation', v_order.order_number, p_admin_user_id);
    end loop;
  end if;

  update public.orders set status = p_next_status where id = p_order_id;

  insert into public.order_status_history (order_id, from_status, to_status, note, changed_by)
  values (p_order_id, v_order.status, p_next_status, left(coalesce(p_note, ''), 400), p_admin_user_id);

  select auth_user_id into v_cust_uid from public.customers where id = v_order.customer_id;
  if v_cust_uid is not null then
    v_event_key := 'order_status:' || p_order_id::text || ':' || p_next_status;
    insert into public.notifications (
      recipient_scope, recipient_user_id, event_type, event_key, order_id,
      category, severity, title, body, link_route, payload
    ) values (
      'customer', v_cust_uid, 'order_status_changed', v_event_key, p_order_id,
      'order',
      case when p_next_status = 'cancelled' then 'danger' when p_next_status = 'delivered' then 'success' else 'info' end,
      'Order ' || p_next_status || ': ' || v_order.order_number,
      'Your order status moved from ' || v_order.status || ' to ' || p_next_status || '.',
      'orders',
      jsonb_build_object(
        'order_id', p_order_id,
        'order_number', v_order.order_number,
        'total_inr', v_order.total_inr,
        'from_status', v_order.status,
        'status', p_next_status,
        'payment_status', v_order.payment_status
      )
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object('order_id', p_order_id, 'order_number', v_order.order_number, 'from_status', v_order.status, 'status', p_next_status);
end;
$$;

-- ── 6. Lock down RPC execution to service_role ONLY ──
revoke execute on function public.create_order_atomic(uuid, jsonb, jsonb, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.submit_payment_reference_atomic(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.verify_manual_payment_atomic(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.transition_order_status_atomic(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.adjust_inventory_atomic(uuid, uuid, text, integer, text, text, date, text) from public, anon, authenticated;

grant execute on function public.create_order_atomic(uuid, jsonb, jsonb, text, text, text, text) to service_role;
grant execute on function public.submit_payment_reference_atomic(text, text, text, text) to service_role;
grant execute on function public.verify_manual_payment_atomic(uuid, uuid, text, text) to service_role;
grant execute on function public.transition_order_status_atomic(uuid, uuid, text, text) to service_role;
grant execute on function public.adjust_inventory_atomic(uuid, uuid, text, integer, text, text, date, text) to service_role;
