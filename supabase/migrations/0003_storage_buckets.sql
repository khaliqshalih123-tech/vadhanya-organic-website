-- ============================================================================
-- VADHANYA ORGANIC FARM — 0003_storage_buckets.sql
-- Supabase Storage buckets for product photography and configurable UPI QR code
-- Public READ only; authenticated admin WRITE with strict MIME & 2 MB limits.
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('product-images', 'product-images', true, 2097152, array['image/webp', 'image/jpeg', 'image/png']),
  ('store-assets',   'store-assets',   true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- Public read access for storefront display
drop policy if exists "public_read_product_images_bucket" on storage.objects;
create policy "public_read_product_images_bucket" on storage.objects
  for select using (bucket_id in ('product-images', 'store-assets'));

-- Admin write/update/delete restricted via role check
drop policy if exists "admin_write_product_images" on storage.objects;
create policy "admin_write_product_images" on storage.objects
  for insert with check (
    bucket_id = 'product-images'
    and public.current_admin_role() in ('owner', 'inventory_staff')
  );

drop policy if exists "admin_update_delete_product_images" on storage.objects;
create policy "admin_update_delete_product_images" on storage.objects
  for delete using (
    bucket_id = 'product-images'
    and public.current_admin_role() in ('owner', 'inventory_staff')
  );

drop policy if exists "owner_manage_store_assets" on storage.objects;
create policy "owner_manage_store_assets" on storage.objects
  for all using (
    bucket_id = 'store-assets'
    and public.current_admin_role() = 'owner'
  )
  with check (
    bucket_id = 'store-assets'
    and public.current_admin_role() = 'owner'
  );
