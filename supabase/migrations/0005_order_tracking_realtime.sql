-- ============================================================================
-- VADHANYA ORGANIC FARM — 0005_order_tracking_realtime.sql
-- Additive, idempotent migration for Real-Time Customer Order Tracking:
--   1. Adds missing customer SELECT RLS policy on public.order_status_history
--   2. Grants SELECT-only table access to authenticated role on order tracking
--      tables so Supabase Realtime evaluates RLS cleanly (ZERO write grants!)
--   3. Adds public.orders and public.order_status_history to supabase_realtime
--      publication with REPLICA IDENTITY FULL for safe UPDATE delivery
--
-- Safety guarantees:
--   - Additive only: ZERO DROP TABLE, ZERO TRUNCATE, ZERO DELETE.
--   - Anon role remains strictly blocked from orders, customers, and history.
--   - Authenticated customers can NEVER read another customer's rows or
--     modify order statuses; all transitions remain restricted to
--     service_role via public.transition_order_status_atomic().
-- ============================================================================

-- 1. Enable RLS (defensive — already enabled in 0002)
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;
alter table public.customers enable row level security;
alter table public.payments enable row level security;

-- 2. Customer SELECT policy on order_status_history (missing in 0002)
drop policy if exists "admin_read_order_history" on public.order_status_history;
drop policy if exists "customer_or_admin_read_order_history" on public.order_status_history;
create policy "customer_or_admin_read_order_history" on public.order_status_history
  for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.orders o
      join public.customers c on c.id = o.customer_id
      where o.id = order_status_history.order_id
        and c.auth_user_id = auth.uid()
    )
  );

-- 3. Least-privilege SELECT grants for authenticated Realtime RLS evaluation
--    (No INSERT/UPDATE/DELETE granted to anon or authenticated on order tables!)
grant usage on schema public to authenticated;
revoke all on table public.orders from anon;
revoke all on table public.order_items from anon;
revoke all on table public.order_status_history from anon;
revoke all on table public.payments from anon;
revoke all on table public.customers from anon;

revoke insert, update, delete on table public.orders from authenticated;
revoke insert, update, delete on table public.order_items from authenticated;
revoke insert, update, delete on table public.order_status_history from authenticated;
revoke insert, update, delete on table public.payments from authenticated;

grant select on table public.orders to authenticated;
grant select on table public.order_items to authenticated;
grant select on table public.order_status_history to authenticated;
grant select on table public.payments to authenticated;
grant select on table public.customers to authenticated;

-- 4. Realtime publication membership & REPLICA IDENTITY FULL for UPDATE filtering
alter table public.orders replica identity full;
alter table public.order_status_history replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
    ) then
      alter publication supabase_realtime add table public.orders;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'order_status_history'
    ) then
      alter publication supabase_realtime add table public.order_status_history;
    end if;
  end if;
end $$;
