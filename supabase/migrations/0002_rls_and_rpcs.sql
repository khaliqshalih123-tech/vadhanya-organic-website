-- ============================================================================
-- VADHANYA ORGANIC FARM — 0002_rls_and_rpcs.sql
-- Strict Row Level Security (RLS) on every table + atomic transactional RPCs
-- Security guarantee:
--   - Public cannot read customers, orders, payments, or admin_users.
--   - Public can NEVER insert/update admin_users or mark payments verified.
--   - Order prices, totals, stock decrements, and coupon math happen ONLY in DB.
-- ============================================================================

-- ── Admin Helper Functions ──
create or replace function public.current_admin_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.admin_users
  where user_id = auth.uid() and is_active = true
  limit 1;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admin_users
    where user_id = auth.uid() and is_active = true
  );
$$;

-- ── Enable RLS on ALL 16 Tables ──
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_images enable row level security;
alter table public.inventory enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.admin_users enable row level security;
alter table public.customers enable row level security;
alter table public.offers enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;
alter table public.payments enable row level security;
alter table public.reviews enable row level security;
alter table public.notifications enable row level security;
alter table public.store_settings enable row level security;
alter table public.newsletter_subscribers enable row level security;

-- ── Public Read Policies (Non-Sensitive Catalog Only) ──
drop policy if exists "public_read_active_categories" on public.categories;
create policy "public_read_active_categories" on public.categories
  for select using (is_active = true or public.is_admin());

drop policy if exists "public_read_active_products" on public.products;
create policy "public_read_active_products" on public.products
  for select using (is_active = true or public.is_admin());

drop policy if exists "public_read_product_images" on public.product_images;
create policy "public_read_product_images" on public.product_images
  for select using (true);

drop policy if exists "public_read_published_reviews" on public.reviews;
create policy "public_read_published_reviews" on public.reviews
  for select using (status = 'published' or public.is_admin());

drop policy if exists "public_read_active_offers" on public.offers;
create policy "public_read_active_offers" on public.offers
  for select using ((is_active = true and starts_at <= current_date and (ends_at is null or ends_at >= current_date)) or public.is_admin());

drop policy if exists "public_read_public_settings" on public.store_settings;
create policy "public_read_public_settings" on public.store_settings
  for select using (is_public = true or public.is_admin());

-- ── Authenticated Customer Policies ──
drop policy if exists "customer_read_own_profile" on public.customers;
create policy "customer_read_own_profile" on public.customers
  for select using (auth_user_id = auth.uid() or public.is_admin());

drop policy if exists "customer_update_own_profile" on public.customers;
create policy "customer_update_own_profile" on public.customers
  for update using (auth_user_id = auth.uid())
  with check (auth_user_id = auth.uid());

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

drop policy if exists "customer_read_own_orders" on public.orders;
create policy "customer_read_own_orders" on public.orders
  for select using (
    public.is_admin()
    or exists (select 1 from public.customers c where c.id = orders.customer_id and c.auth_user_id = auth.uid())
  );

drop policy if exists "customer_read_own_order_items" on public.order_items;
create policy "customer_read_own_order_items" on public.order_items
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.orders o
      join public.customers c on c.id = o.customer_id
      where o.id = order_items.order_id and c.auth_user_id = auth.uid()
    )
  );

drop policy if exists "customer_read_own_payments" on public.payments;
create policy "customer_read_own_payments" on public.payments
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.orders o
      join public.customers c on c.id = o.customer_id
      where o.id = payments.order_id and c.auth_user_id = auth.uid()
    )
  );

-- ── Admin Policies (Strict Role Scopes) ──
drop policy if exists "admin_read_self_or_owner_all" on public.admin_users;
create policy "admin_read_self_or_owner_all" on public.admin_users
  for select using (user_id = auth.uid() or public.current_admin_role() = 'owner');

-- NOTE: NO INSERT/UPDATE/DELETE policy on admin_users for anon/authenticated.
-- Only service-role / DB owner may grant or revoke admin privileges.

drop policy if exists "admin_manage_categories" on public.categories;
create policy "admin_manage_categories" on public.categories
  for all using (public.current_admin_role() in ('owner', 'inventory_staff'))
  with check (public.current_admin_role() in ('owner', 'inventory_staff'));

drop policy if exists "admin_manage_products" on public.products;
create policy "admin_manage_products" on public.products
  for all using (public.current_admin_role() in ('owner', 'inventory_staff'))
  with check (public.current_admin_role() in ('owner', 'inventory_staff'));

drop policy if exists "admin_manage_product_images" on public.product_images;
create policy "admin_manage_product_images" on public.product_images
  for all using (public.current_admin_role() in ('owner', 'inventory_staff'))
  with check (public.current_admin_role() in ('owner', 'inventory_staff'));

drop policy if exists "admin_read_inventory" on public.inventory;
create policy "admin_read_inventory" on public.inventory
  for select using (public.is_admin());

drop policy if exists "admin_read_inventory_movements" on public.inventory_movements;
create policy "admin_read_inventory_movements" on public.inventory_movements
  for select using (public.is_admin());

drop policy if exists "admin_manage_customers" on public.customers;
create policy "admin_manage_customers" on public.customers
  for all using (public.current_admin_role() in ('owner', 'order_manager', 'support'))
  with check (public.current_admin_role() in ('owner', 'order_manager', 'support'));

drop policy if exists "admin_manage_offers" on public.offers;
create policy "admin_manage_offers" on public.offers
  for all using (public.current_admin_role() in ('owner', 'order_manager'))
  with check (public.current_admin_role() in ('owner', 'order_manager'));

drop policy if exists "admin_read_order_history" on public.order_status_history;
create policy "admin_read_order_history" on public.order_status_history
  for select using (public.is_admin());

drop policy if exists "admin_manage_reviews" on public.reviews;
create policy "admin_manage_reviews" on public.reviews
  for update using (public.current_admin_role() in ('owner', 'support'))
  with check (public.current_admin_role() in ('owner', 'support'));

drop policy if exists "admin_manage_notifications" on public.notifications;
create policy "admin_manage_notifications" on public.notifications
  for all using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "owner_manage_settings" on public.store_settings;
create policy "owner_manage_settings" on public.store_settings
  for all using (public.current_admin_role() = 'owner')
  with check (public.current_admin_role() = 'owner');

drop policy if exists "admin_read_newsletter" on public.newsletter_subscribers;
create policy "admin_read_newsletter" on public.newsletter_subscribers
  for select using (public.current_admin_role() in ('owner', 'order_manager'));

-- ============================================================================
-- ATOMIC TRANSACTIONAL RPCs (called ONLY by Cloudflare Functions service-role)
-- ============================================================================

-- 1. Create Order Atomically (server-verified pricing, stock lock, COD or Manual UPI)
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
set search_path = public
as $$
declare
  v_pay_cfg jsonb;
  v_ship_cfg jsonb;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_item jsonb;
  v_product record;
  v_qty integer;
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
begin
  if p_payment_method not in ('cod', 'upi_manual') then
    raise exception 'Unsupported payment method. Only COD and Manual UPI are accepted.';
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Order must contain at least one item.';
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

  -- Upsert customer record (auth user or phone match)
  if p_auth_user_id is not null then
    select id into v_customer_id from public.customers where auth_user_id = p_auth_user_id limit 1;
  end if;
  if v_customer_id is null then
    insert into public.customers (auth_user_id, full_name, email, phone, default_address, city, state, pincode)
    values (
      p_auth_user_id, v_name, nullif(trim(coalesce(p_shipping->>'email', '')), ''), v_phone,
      v_addr, trim(coalesce(p_shipping->>'city', '')), trim(coalesce(p_shipping->>'state', '')),
      trim(coalesce(p_shipping->>'pincode', ''))
    )
    returning id into v_customer_id;
  end if;

  -- Validate products & compute subtotal strictly from DB
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item->>'quantity')::integer, 0);
    if v_qty <= 0 or v_qty > 100 then
      raise exception 'Invalid item quantity.';
    end if;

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
  end loop;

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

  -- Insert order_items + deduct inventory + record movement
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'quantity')::integer;
    select id, sku, name, price_inr into v_product from public.products
      where slug = (v_item->>'slug') or id::text = (v_item->>'product_id') limit 1;

    insert into public.order_items (order_id, product_id, sku_snapshot, product_name_snapshot, unit_price_inr, quantity, line_total_inr)
    values (v_order_id, v_product.id, v_product.sku, v_product.name, v_product.price_inr, v_qty, v_product.price_inr * v_qty);

    update public.inventory
      set quantity_on_hand = quantity_on_hand - v_qty
      where product_id = v_product.id;

    insert into public.inventory_movements (product_id, delta, reason, note)
    values (v_product.id, -v_qty, 'Order Placement', v_order_number);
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

  -- Record initial status history & admin notification
  insert into public.order_status_history (order_id, from_status, to_status, note)
  values (v_order_id, null, 'pending', 'Order placed via storefront');

  insert into public.notifications (category, severity, title, body, link_route)
  values (
    'order', 'info',
    'New order ' || v_order_number,
    v_name || ' · ₹' || v_total || ' · ' || case when p_payment_method = 'upi_manual' then 'Manual UPI (' || v_pay_status || ')' else 'COD' end,
    'orders'
  );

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

-- 2. Submit Manual UPI Reference (customer-facing via server-side API; NEVER verifies!)
create or replace function public.submit_payment_reference_atomic(
  p_order_number text,
  p_phone text,
  p_payment_reference text,
  p_customer_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_clean_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_clean_ref text := trim(coalesce(p_payment_reference, ''));
begin
  if length(v_clean_ref) < 6 or length(v_clean_ref) > 64 then
    raise exception 'Please enter a valid UPI transaction / UTR reference (6–64 characters).';
  end if;

  select o.id, o.order_number, o.payment_method, o.payment_status, o.total_inr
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

  update public.payments
    set payment_reference = v_clean_ref,
        customer_note = left(coalesce(p_customer_note, ''), 400),
        status = 'submitted',
        submitted_at = now()
    where order_id = v_order.id;

  update public.orders set payment_status = 'submitted' where id = v_order.id;

  insert into public.notifications (category, severity, title, body, link_route)
  values ('payment', 'warning', 'UPI reference submitted: ' || v_order.order_number,
          'Ref ' || v_clean_ref || ' awaiting manual verification (₹' || v_order.total_inr || ').', 'payments');

  return jsonb_build_object(
    'order_number', v_order.order_number,
    'payment_status', 'submitted',
    'payment_reference', v_clean_ref
  );
end;
$$;

-- 3. Admin Verify / Reject Manual UPI or Mark COD Collected
create or replace function public.verify_manual_payment_atomic(
  p_payment_id uuid,
  p_admin_user_id uuid,
  p_action text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_pay record;
  v_order record;
  v_next_status text;
begin
  select role into v_role from public.admin_users where user_id = p_admin_user_id and is_active = true;
  if v_role not in ('owner', 'order_manager') then
    raise exception 'Forbidden: only owner or order_manager can verify payments.';
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment record not found.'; end if;
  select id, order_number into v_order from public.orders where id = v_pay.order_id for update;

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

  insert into public.notifications (category, severity, title, body, link_route)
  values (
    'payment',
    case when v_next_status in ('verified', 'cod_collected') then 'success' else 'danger' end,
    'Payment ' || v_next_status || ': ' || v_order.order_number,
    coalesce(nullif(trim(p_note), ''), 'Updated by authorized admin'),
    'payments'
  );

  return jsonb_build_object('payment_id', p_payment_id, 'order_number', v_order.order_number, 'payment_status', v_next_status);
end;
$$;

-- 4. Admin Order Lifecycle Transition (6 states, atomic stock restore on cancel)
create or replace function public.transition_order_status_atomic(
  p_order_id uuid,
  p_admin_user_id uuid,
  p_next_status text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_order record;
  v_item record;
  v_allowed boolean := false;
begin
  select role into v_role from public.admin_users where user_id = p_admin_user_id and is_active = true;
  if v_role not in ('owner', 'order_manager') then
    raise exception 'Forbidden: only owner or order_manager can update order status.';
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

  if not v_allowed then
    raise exception 'Invalid order transition from % to %.', v_order.status, p_next_status;
  end if;

  -- Atomic restock on cancellation
  if p_next_status = 'cancelled' then
    for v_item in select product_id, quantity from public.order_items where order_id = p_order_id and product_id is not null loop
      update public.inventory set quantity_on_hand = quantity_on_hand + v_item.quantity where product_id = v_item.product_id;
      insert into public.inventory_movements (product_id, delta, reason, note, actor_user_id)
      values (v_item.product_id, v_item.quantity, 'Order Cancellation', v_order.order_number, p_admin_user_id);
    end loop;
  end if;

  update public.orders set status = p_next_status where id = p_order_id;

  insert into public.order_status_history (order_id, from_status, to_status, note, changed_by)
  values (p_order_id, v_order.status, p_next_status, left(coalesce(p_note, ''), 400), p_admin_user_id);

  return jsonb_build_object('order_id', p_order_id, 'order_number', v_order.order_number, 'from_status', v_order.status, 'status', p_next_status);
end;
$$;

-- 5. Admin Atomic Inventory Adjustment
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
set search_path = public
as $$
declare
  v_role text;
  v_prev integer;
  v_next integer;
  v_delta integer;
begin
  select role into v_role from public.admin_users where user_id = p_admin_user_id and is_active = true;
  if v_role not in ('owner', 'inventory_staff') then
    raise exception 'Forbidden: only owner or inventory_staff can adjust inventory.';
  end if;

  select quantity_on_hand into v_prev from public.inventory where product_id = p_product_id for update;
  if not found then
    insert into public.inventory (product_id, quantity_on_hand) values (p_product_id, 0);
    v_prev := 0;
  end if;

  if p_mode = 'add' then v_next := v_prev + greatest(0, p_quantity);
  elsif p_mode = 'sub' then v_next := greatest(0, v_prev - greatest(0, p_quantity));
  elsif p_mode = 'set' then v_next := greatest(0, p_quantity);
  else raise exception 'Invalid adjustment mode.';
  end if;

  v_delta := v_next - v_prev;
  update public.inventory
    set quantity_on_hand = v_next,
        batch_code = coalesce(nullif(trim(p_batch_code), ''), batch_code),
        expires_on = coalesce(p_expires_on, expires_on)
    where product_id = p_product_id;

  if v_delta <> 0 then
    insert into public.inventory_movements (product_id, delta, reason, note, actor_user_id)
    values (p_product_id, v_delta, coalesce(nullif(trim(p_reason), ''), 'Manual Adjustment'), left(coalesce(p_note, ''), 300), p_admin_user_id);
  end if;

  return jsonb_build_object('product_id', p_product_id, 'previous', v_prev, 'quantity_on_hand', v_next, 'delta', v_delta);
end;
$$;

-- Restrict SECURITY DEFINER RPC execution from public anon/authenticated clients
revoke execute on function public.create_order_atomic(uuid, jsonb, jsonb, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.submit_payment_reference_atomic(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.verify_manual_payment_atomic(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.transition_order_status_atomic(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.adjust_inventory_atomic(uuid, uuid, text, integer, text, text, date, text) from public, anon, authenticated;
