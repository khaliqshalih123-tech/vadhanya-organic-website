-- ============================================================================
-- VADHANYA ORGANIC FARM — Real Storefront Catalog Seed (NO FAKE ORDERS/SALES)
-- Derived strictly from existing storefront HTML (all-products.html + index.html).
-- Owner must review stock quantities, pack sizes, MRPs, and sachet prices before launch.
-- ============================================================================

insert into public.categories (name, slug, description, theme, icon, sort_order, is_active) values
  ('Cold Pressed Oils', 'cold-pressed-oils', 'Wood-pressed (chekku) unrefined oils extracted traditionally.', 'oils', 'droplets', 1, true),
  ('Traditional Oils', 'traditional-oils', 'Heritage farm-crafted pure cow ghee and artisanal essentials.', 'ghee', 'sparkles', 2, true),
  ('Health Mixes', 'health-mixes', 'Wholesome millet kanji, sathu maavu, and stone-ground flour blends.', 'health', 'wheat', 3, true),
  ('Spices & Mixes', 'spices-mixes', 'Stone-ground Tamil Nadu masalas, leaf podis, and pure spice powders.', 'spices', 'flame', 4, true)
on conflict (slug) do nothing;

-- Seed real storefront products (inventory initializes to 0 until owner enters actual stock counts)
with c as (select id, slug from public.categories)
insert into public.products (sku, slug, category_id, name, description, unit_label, price_inr, mrp_inr, tags, is_active)
values
  ('VAD-OL-001', 'groundnut-oil', (select id from c where slug = 'cold-pressed-oils'), 'Groundnut Oil', 'Cold-pressed groundnut oil extracted using traditional wooden mills.', '1 L Bottle', 333.00, 399.00, array['Cold-Pressed','Wood-Chekku'], true),
  ('VAD-OL-002', 'natural-coconut-oil', (select id from c where slug = 'cold-pressed-oils'), 'Natural Coconut Oil', 'Pure virgin cold-pressed coconut oil, unrefined and full of natural goodness.', '1 L Bottle', 432.00, 653.00, array['Virgin','Unrefined'], true),
  ('VAD-GH-001', 'pure-cow-ghee', (select id from c where slug = 'traditional-oils'), 'Pure Cow Ghee', 'Pure cow ghee made from the milk of grass-fed cows.', '500 ml Jar', 1334.00, 1699.00, array['Grass-Fed','Traditional'], true),
  ('VAD-HM-001', 'sathu-maavu-mix', (select id from c where slug = 'health-mixes'), 'Sathu Maavu Mix', 'Traditional nutritious health mix made from millets and grains.', '500 g Pack', 349.00, 499.00, array['Multi-Millet','Natural'], true),
  ('VAD-HM-002', 'millet-kanji-mix', (select id from c where slug = 'health-mixes'), 'Millet Kanji Mix', 'Healthy millet kanji mix for a nourishing start to your day.', '500 g Pack', 349.00, 499.00, array['Millet','Breakfast'], true),
  ('VAD-HM-003', 'wheat-flour', (select id from c where slug = 'health-mixes'), 'Wheat Flour', 'Stone-ground whole wheat flour featured on Vadhanya homepage.', 'Pack', 48.00, 65.00, array['Stone-Ground'], true),
  ('VAD-SP-001', 'chicken-mutton-masala', (select id from c where slug = 'spices-mixes'), 'Chicken Mutton Masala', 'Rich, aromatic blend for curries.', 'Sachet (verify weight)', 11.00, 13.25, array['Spice'], true),
  ('VAD-SP-002', 'coriander-powder', (select id from c where slug = 'spices-mixes'), 'Coriander Powder', 'Freshly ground, pure coriander powder.', 'Pack (verify weight)', 15.50, null, array['Pure'], true),
  ('VAD-SP-003', 'curry-leaf-podi', (select id from c where slug = 'spices-mixes'), 'Curry leaf Podi', 'Nutritious curry leaf powder mix.', 'Pack', 234.00, 299.00, array['Podi'], true),
  ('VAD-SP-004', 'fish-curry-masala', (select id from c where slug = 'spices-mixes'), 'Fish Curry Masala', 'Coastal-style aromatic spice mix.', 'Pack', 143.00, 199.00, array['Masala'], true),
  ('VAD-SP-005', 'garam-masala', (select id from c where slug = 'spices-mixes'), 'Garam Masala', 'Premium whole-spice blend.', 'Pack', 189.00, 256.00, array['Whole-Spice'], true),
  ('VAD-SP-006', 'idli-podi', (select id from c where slug = 'spices-mixes'), 'Idli Podi', 'Classic lentil-chili podi for idli.', 'Pack', 234.00, 276.00, array['Podi'], true),
  ('VAD-SP-007', 'kuzhambu-milagai-thool', (select id from c where slug = 'spices-mixes'), 'Kuzhambu milagai Thool', 'Traditional kuzhambu chili powder.', 'Pack', 143.00, 199.00, array['Traditional'], true),
  ('VAD-SP-008', 'mama-veetu-sambar-podi', (select id from c where slug = 'spices-mixes'), 'Mama Veetu Sambar podi', 'Homestyle sambar masala mix.', 'Pack', 286.00, 345.00, array['Homestyle'], true),
  ('VAD-SP-009', 'murungai-keerai-leaf-idli-podi', (select id from c where slug = 'spices-mixes'), 'Murungai Keerai leaf Idli Podi', 'Moringa leaf infused idli podi.', 'Pack', 239.00, 299.00, array['Moringa'], true),
  ('VAD-SP-010', 'parupu-podi', (select id from c where slug = 'spices-mixes'), 'Parupu Podi', 'Roasted lentil powder mix.', 'Pack', 234.00, 289.00, array['Podi'], true),
  ('VAD-SP-011', 'pudina-idli-podi', (select id from c where slug = 'spices-mixes'), 'Pudina Idli Podi', 'Mint-flavoured idli podi.', 'Pack (verify weight)', 19.50, null, array['Mint'], true),
  ('VAD-SP-012', 'red-chilli-powder', (select id from c where slug = 'spices-mixes'), 'Red Chilli Powder', 'Pure, vibrant red chili powder.', 'Pack', 123.00, 189.00, array['Pure'], true),
  ('VAD-SP-013', 'turmeric-powder', (select id from c where slug = 'spices-mixes'), 'Turmeric Powder', 'Pure, unadulterated turmeric powder.', 'Pack (verify weight)', 19.50, null, array['Pure'], true)
on conflict (sku) do nothing;

insert into public.inventory (product_id, quantity_on_hand, low_stock_threshold)
select id, 0, 15 from public.products
on conflict (product_id) do nothing;
