-- ============================================================================
-- VADHANYA ORGANIC FARM — 0007_notification_tracking_polish.sql
-- Additive, idempotent migration (run in Supabase SQL Editor AFTER approval):
--   1. Improves public.transition_order_status_atomic() customer notification
--      messages to use clear human-readable status labels (including
--      "Packed & Processing"), always display the real order_number, and
--      include the admin's optional customer-visible note (p_note).
--   2. Backfills missing payload.order_number / payload.status on any existing
--      public.notifications rows linked via order_id (non-destructive).
--   3. Preserves strict RLS, service_role-only RPC execution, REPLICA IDENTITY
--      FULL, and supabase_realtime publication membership.
--
-- Safety guarantees:
--   - Additive/idempotent only: ZERO DROP TABLE, ZERO TRUNCATE, ZERO DELETE.
--   - Does NOT weaken RLS or modify order status transition rules.
--   - Do NOT execute against production without explicit owner approval.
-- ============================================================================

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
    (v_order.status = 'pending'    and p_next_status in ('confirmed', 'cancelled')) or
    (v_order.status = 'confirmed'  and p_next_status in ('processing', 'cancelled')) or
    (v_order.status = 'processing' and p_next_status in ('shipped', 'cancelled')) or
    (v_order.status = 'shipped'    and p_next_status in ('delivered', 'cancelled'))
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

  v_clean_note := left(trim(coalesce(p_note, '')), 400);

  update public.orders set status = p_next_status where id = p_order_id;

  insert into public.order_status_history (order_id, from_status, to_status, note, changed_by)
  values (p_order_id, v_order.status, p_next_status, v_clean_note, p_admin_user_id);

  select auth_user_id into v_cust_uid from public.customers where id = v_order.customer_id;
  if v_cust_uid is not null then
    v_from_label := case v_order.status
      when 'pending' then 'Order Placed'
      when 'confirmed' then 'Order Confirmed'
      when 'processing' then 'Packed & Processing'
      when 'shipped' then 'Shipped'
      when 'delivered' then 'Delivered'
      when 'cancelled' then 'Cancelled'
      else initcap(v_order.status)
    end;
    v_next_label := case p_next_status
      when 'pending' then 'Order Placed'
      when 'confirmed' then 'Order Confirmed'
      when 'processing' then 'Packed & Processing'
      when 'shipped' then 'Shipped'
      when 'delivered' then 'Delivered'
      when 'cancelled' then 'Cancelled'
      else initcap(p_next_status)
    end;

    if p_next_status = 'cancelled' then
      v_body := 'Order ' || v_order.order_number || ' has been cancelled.';
    else
      v_body := 'Order ' || v_order.order_number || ' moved from ' || v_from_label || ' to ' || v_next_label || '.';
    end if;
    if v_clean_note <> '' then
      v_body := v_body || ' Note: ' || left(v_clean_note, 240);
    end if;

    v_event_key := 'order_status:' || p_order_id::text || ':' || p_next_status;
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

  return jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'from_status', v_order.status,
    'status', p_next_status
  );
end;
$$;

alter function public.transition_order_status_atomic(uuid, uuid, text, text) set search_path = pg_catalog, public, pg_temp;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'postgres') then
    alter function public.transition_order_status_atomic(uuid, uuid, text, text) owner to postgres;
  end if;
end $$;
revoke execute on function public.transition_order_status_atomic(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.transition_order_status_atomic(uuid, uuid, text, text) to service_role;

-- Backfill missing payload.order_number on existing notifications linked by order_id
update public.notifications n
set payload = coalesce(n.payload, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
  'order_id', o.id,
  'order_number', o.order_number,
  'status', case when coalesce(n.payload->>'status', '') = '' then o.status else null end,
  'payment_status', case when coalesce(n.payload->>'payment_status', '') = '' then o.payment_status else null end
))
from public.orders o
where n.order_id = o.id
  and (coalesce(n.payload->>'order_number', '') = '' or coalesce(n.payload->>'order_id', '') = '');

-- Ensure Realtime replica identity & publication membership remain active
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
