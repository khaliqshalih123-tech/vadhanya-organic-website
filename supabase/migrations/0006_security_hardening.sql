-- ============================================================================
-- VADHANYA ORGANIC FARM — 0006_security_hardening.sql
-- Additive, idempotent security hardening migration (run after 0001–0005):
--   1. adjust_inventory_atomic: NULL-safe role/mode/qty/product checks,
--      product existence verification, concurrency-safe inventory row creation
--      (INSERT ... ON CONFLICT DO NOTHING + SELECT ... FOR UPDATE + v_prev
--      validation), and integer overflow guard on add mode.
--   2. create_order_atomic: validates slug/product_id consistency (no unordered
--      LIMIT 1), aggregates duplicate product lines BEFORE locking and stock
--      validation (sorted product_id order avoids deadlocks), uses atomic
--      INSERT ... ON CONFLICT (auth_user_id) DO NOTHING for authenticated
--      customers (preserving existing profile fields & guest checkout), adds
--      guarded non-negative stock deduction, strict integer quantity checks,
--      and optional PIN / email validation while preserving pricing, coupon,
--      shipping, payment-status separation, and PII-scoped notifications.
--   3. SECURITY DEFINER hardening: explicit owner (postgres) + search_path =
--      pg_catalog, public, pg_temp on the 8 repository-defined SECURITY DEFINER functions;
--      least-privilege EXECUTE revokes (revoking PUBLIC on current_admin_role()
--      and is_admin() while explicitly granting anon, authenticated, and
--      service_role for RLS). External Supabase-managed functions such as
--      rls_auto_enable() are intentionally NOT modified here.
--
-- Safety guarantees:
--   - Additive only: ZERO DROP TABLE, ZERO TRUNCATE, ZERO DELETE.
--   - Does NOT touch RLS policies, existing orders, or customer column grants.
--   - COD and Manual UPI only; order status and payment status stay separate.
-- ============================================================================

-- ── 1. Hardened adjust_inventory_atomic ──
create or replace function public.adjust_inventory_atomic(
  p_product_id uuid,
  p_admin_user_id uuid,
  p_mode text,
  p_quantity integer,
  p_reason text,
  p_batch_code text default null,
  p_expires_on date default null,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role text;
  v_prev integer;
  v_next integer;
  v_delta integer;
begin
  if p_admin_user_id is null then
    raise exception 'Forbidden: administrator identity is required.';
  end if;

  select role into v_role
    from public.admin_users
    where user_id = p_admin_user_id
      and is_active = true;

  if v_role is null or v_role not in ('owner', 'inventory_staff') then
    raise exception 'Forbidden: only owner or inventory_staff can adjust inventory.';
  end if;

  if p_product_id is null then
    raise exception 'Valid product_id is required.';
  end if;

  if p_mode is null or p_mode not in ('add', 'sub', 'set') then
    raise exception 'Invalid adjustment mode.';
  end if;

  if p_quantity is null or p_quantity < 0 then
    raise exception 'Adjustment quantity must be a non-negative integer.';
  end if;

  -- Confirm product exists before creating or modifying an inventory record
  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception 'Product not found.';
  end if;

  -- product_id is the PRIMARY KEY of public.inventory (0001_initial_schema.sql)
  insert into public.inventory (product_id, quantity_on_hand)
  values (p_product_id, 0)
  on conflict (product_id) do nothing;

  select quantity_on_hand
    into v_prev
    from public.inventory
    where product_id = p_product_id
    for update;

  if not found or v_prev is null or v_prev < 0 then
    raise exception 'Invalid inventory record.';
  end if;

  if p_mode = 'add' then
    if p_quantity > (2147483647 - v_prev) then
      raise exception 'Inventory quantity overflow: cannot add % to current stock % (max 2147483647).', p_quantity, v_prev;
    end if;
    v_next := v_prev + p_quantity;
  elsif p_mode = 'sub' then
    v_next := greatest(0, v_prev - p_quantity);
  elsif p_mode = 'set' then
    v_next := p_quantity;
  end if;

  v_delta := v_next - v_prev;
  update public.inventory
    set quantity_on_hand = v_next,
        batch_code = coalesce(nullif(trim(p_batch_code), ''), batch_code),
        expires_on = coalesce(p_expires_on, expires_on)
    where product_id = p_product_id;

  if v_delta <> 0 then
    insert into public.inventory_movements (product_id, delta, reason, note, actor_user_id)
    values (
      p_product_id,
      v_delta,
      coalesce(nullif(trim(p_reason), ''), 'Manual Adjustment'),
      left(coalesce(p_note, ''), 300),
      p_admin_user_id
    );
  end if;

  return jsonb_build_object(
    'product_id', p_product_id,
    'previous', v_prev,
    'quantity_on_hand', v_next,
    'delta', v_delta
  );
end;
$$;

-- ── 2. Hardened create_order_atomic (aggregates duplicate product lines before stock lock/check) ──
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
  v_email text;
  v_addr text;
  v_pincode text;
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
  v_email := lower(trim(coalesce(p_shipping->>'email', '')));
  v_addr := trim(coalesce(p_shipping->>'address', ''));
  v_pincode := trim(coalesce(p_shipping->>'pincode', ''));

  if length(v_name) < 2 then raise exception 'Customer name is required.'; end if;
  if length(v_phone) < 10 then raise exception 'Valid 10-digit phone number is required.'; end if;
  if length(v_addr) < 6 then raise exception 'Delivery address is required.'; end if;
  if v_pincode <> '' and v_pincode !~ '^\d{6}$' then
    raise exception 'PIN code must be exactly 6 digits.';
  end if;
  if v_email <> '' and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    raise exception 'Valid email address is required.';
  end if;

  select value into v_pay_cfg from public.store_settings where key = 'payment_config';
  select value into v_ship_cfg from public.store_settings where key = 'shipping_rules';

  if p_payment_method = 'cod' and not coalesce((v_pay_cfg->>'cod_enabled')::boolean, true) then
    raise exception 'Cash on Delivery is currently disabled.';
  end if;
  if p_payment_method = 'upi_manual' and not coalesce((v_pay_cfg->>'upi_enabled')::boolean, false) then
    raise exception 'Manual UPI payment is not enabled yet. Please choose COD or contact support.';
  end if;

  -- Phase 1: Validate every line & aggregate quantities by canonical product_id
  -- (prevents duplicate lines for the same product from bypassing stock validation)
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Invalid cart item payload.';
    end if;

    if jsonb_typeof(v_item->'quantity') <> 'number' then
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
    v_agg_qty := jsonb_set(v_agg_qty, array[v_pid_key], to_jsonb(v_prev_qty + v_qty), true);
  end loop;

  -- Phase 2: Lock products & inventory in deterministic product_id order (deadlock-safe)
  -- and validate COMBINED quantity against available stock strictly from DB
  for v_agg_row in
    select key::uuid as product_id, value::integer as total_qty
    from jsonb_each_text(v_agg_qty)
    order by key asc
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

  -- Concurrency-safe customer lookup/creation (auth_user_id is UNIQUE in 0001):
  --   - Authenticated users: atomic INSERT ... ON CONFLICT DO NOTHING (never
  --     overwrites existing profile data), then SELECT existing id.
  --   - Guest checkout (p_auth_user_id IS NULL): inserts a guest row as before.
  if p_auth_user_id is not null then
    insert into public.customers (
      auth_user_id, full_name, email, phone, default_address, city, state, pincode
    ) values (
      p_auth_user_id, v_name, nullif(v_email, ''), v_phone,
      v_addr, trim(coalesce(p_shipping->>'city', '')), trim(coalesce(p_shipping->>'state', '')),
      v_pincode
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
      null, v_name, nullif(v_email, ''), v_phone,
      v_addr, trim(coalesce(p_shipping->>'city', '')), trim(coalesce(p_shipping->>'state', '')),
      v_pincode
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
    v_customer_id, v_name, v_phone, nullif(v_email, ''), v_addr,
    trim(coalesce(p_shipping->>'city', '')), trim(coalesce(p_shipping->>'state', '')),
    v_pincode,
    v_subtotal, v_discount, v_shipping, v_total,
    v_offer_code,
    p_payment_method, v_pay_status, 'pending'
  )
  returning id, order_number into v_order_id, v_order_number;

  -- Phase 3: Insert aggregated order_items + guarded stock deduction + movement ledger
  for v_agg_row in
    select key::uuid as product_id, value::integer as total_qty
    from jsonb_each_text(v_agg_qty)
    order by key asc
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

-- ── 3. SECURITY DEFINER Hardening (search_path = pg_catalog, public, pg_temp + explicit owner + least-privilege EXECUTE) ──
alter function public.current_admin_role() set search_path = pg_catalog, public, pg_temp;
alter function public.is_admin() set search_path = pg_catalog, public, pg_temp;
alter function public.guard_customer_protected_columns() set search_path = pg_catalog, public, pg_temp;
alter function public.submit_payment_reference_atomic(text, text, text, text) set search_path = pg_catalog, public, pg_temp;
alter function public.verify_manual_payment_atomic(uuid, uuid, text, text) set search_path = pg_catalog, public, pg_temp;
alter function public.transition_order_status_atomic(uuid, uuid, text, text) set search_path = pg_catalog, public, pg_temp;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'postgres') then
    alter function public.current_admin_role() owner to postgres;
    alter function public.is_admin() owner to postgres;
    alter function public.guard_customer_protected_columns() owner to postgres;
    alter function public.create_order_atomic(uuid, jsonb, jsonb, text, text, text, text) owner to postgres;
    alter function public.submit_payment_reference_atomic(text, text, text, text) owner to postgres;
    alter function public.verify_manual_payment_atomic(uuid, uuid, text, text) owner to postgres;
    alter function public.transition_order_status_atomic(uuid, uuid, text, text) owner to postgres;
    alter function public.adjust_inventory_atomic(uuid, uuid, text, integer, text, text, date, text) owner to postgres;
  end if;
end $$;

-- Harden RLS helper functions: remove implicit PUBLIC EXECUTE and grant
-- explicitly only to roles required by existing RLS policies and backend.
revoke execute on function public.current_admin_role() from public;
revoke execute on function public.is_admin() from public;
grant execute on function public.current_admin_role() to anon, authenticated, service_role;
grant execute on function public.is_admin() to anon, authenticated, service_role;

-- Revoke trigger function EXECUTE from all non-owner roles (trigger invokes it directly).
revoke execute on function public.guard_customer_protected_columns() from public, anon, authenticated, service_role;

-- Lock down all 5 business RPCs to service_role ONLY.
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
