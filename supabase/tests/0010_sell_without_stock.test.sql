-- pgTAP: 0010_sell_without_stock.sql — per product "sell before stock" (FR-S6):
-- upsert_product stores it, product_stock shows it to every role, create_invoice enforces it
-- for every role (no owner exception).
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

create schema test_h;
grant usage on schema test_h to authenticated, anon;

create function test_h.login(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create function test_h.make_user(p_id uuid, p_role text) returns void language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated',
          'test-' || p_id || '@kiri.test', jsonb_build_object('role', p_role),
          jsonb_build_object('full_name', 'Test ' || p_role), now(), now());
$$;

select test_h.make_user('fa000000-0000-4000-8000-000000000001', 'owner');
select test_h.make_user('fa000000-0000-4000-8000-000000000002', 'office');
select test_h.make_user('fa000000-0000-4000-8000-000000000003', 'sales');
select test_h.make_user('fa000000-0000-4000-8000-000000000004', 'warehouse');
select test_h.make_user('fa000000-0000-4000-8000-000000000005', 'driver');

insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4100)
  on conflict (rate_date) do update set khr_per_usd = 4100;
insert into public.customers (id, name) values ('fa600000-0000-4000-8000-000000000001', 'Sell First Customer');
update public.app_settings set allow_negative_available = false;

create function test_h.product(p_id uuid, p_name text, p_extra jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object('id', p_id, 'name_en', p_name, 'category', 'cement', 'unit', 'bag',
                            'sell_price_cents', 560, 'last_buy_cost', 4.7, 'weight_kg', 50,
                            'opening_qty', 0) || p_extra;
$$;

create function test_h.invoice(p_id uuid, p_product uuid, p_qty numeric) returns jsonb
language sql as $$
  select jsonb_build_object(
    'id', p_id,
    'customer_id', 'fa600000-0000-4000-8000-000000000001',
    'currency', 'USD',
    'lines', jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'product_id', p_product, 'qty', p_qty, 'unit_price_minor', 560)));
$$;

-- ===========================================================================
-- upsert_product stores the flag; absent keeps it
-- ===========================================================================
select test_h.login('fa000000-0000-4000-8000-000000000002');  -- office
select lives_ok($$ select public.upsert_product('fa200000-0000-4000-8000-000000000001',
  test_h.product('fa300000-0000-4000-8000-000000000001', 'Strict Cement')) $$,
  'office creates a product without the flag');
select is((select allow_sell_without_stock from public.products where id = 'fa300000-0000-4000-8000-000000000001'),
          false, 'new products cannot be sold before stock by default');

select lives_ok($$ select public.upsert_product('fa200000-0000-4000-8000-000000000002',
  test_h.product('fa300000-0000-4000-8000-000000000002', 'Order-In Tiles',
                 '{"allow_sell_without_stock": true}')) $$,
  'office creates a "sell before stock" product');
select is((select allow_sell_without_stock from public.products where id = 'fa300000-0000-4000-8000-000000000002'),
          true, 'the flag is stored');

select lives_ok($$ select public.upsert_product('fa200000-0000-4000-8000-000000000003',
  test_h.product('fa300000-0000-4000-8000-000000000002', 'Order-In Tiles', '{"sell_price_cents": 600}')
    - 'allow_sell_without_stock') $$,
  'an edit from an older app version (no flag in the payload)');
select is((select allow_sell_without_stock from public.products where id = 'fa300000-0000-4000-8000-000000000002'),
          true, 'an absent flag keeps the stored value');

select test_h.login('fa000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.upsert_product('fa200000-0000-4000-8000-000000000004',
  test_h.product('fa300000-0000-4000-8000-000000000001', 'Strict Cement',
                 '{"allow_sell_without_stock": true}')) $$,
  '42501', 'forbidden', 'sales cannot change the flag');

-- ===========================================================================
-- product_stock shows the flag to every role
-- ===========================================================================
select test_h.login('fa000000-0000-4000-8000-000000000001');
select is((select allow_sell_without_stock from public.product_stock where id = 'fa300000-0000-4000-8000-000000000002'),
          true, 'owner sees the flag');
select test_h.login('fa000000-0000-4000-8000-000000000002');
select is((select allow_sell_without_stock from public.product_stock where id = 'fa300000-0000-4000-8000-000000000002'),
          true, 'office sees the flag');
select test_h.login('fa000000-0000-4000-8000-000000000003');
select is((select allow_sell_without_stock from public.product_stock where id = 'fa300000-0000-4000-8000-000000000002'),
          true, 'sales sees the flag');
select test_h.login('fa000000-0000-4000-8000-000000000004');
select is((select allow_sell_without_stock from public.product_stock where id = 'fa300000-0000-4000-8000-000000000002'),
          true, 'warehouse sees the flag');
select test_h.login('fa000000-0000-4000-8000-000000000005');
select is((select allow_sell_without_stock from public.product_stock where id = 'fa300000-0000-4000-8000-000000000002'),
          true, 'driver sees the flag');

-- ===========================================================================
-- create_invoice: no stock (0 available)
-- ===========================================================================
select test_h.login('fa000000-0000-4000-8000-000000000001');  -- owner
select throws_ok($$ select public.create_invoice('fa800000-0000-4000-8000-000000000001',
  test_h.invoice('fa700000-0000-4000-8000-000000000001', 'fa300000-0000-4000-8000-000000000001', 5)) $$,
  '22023', 'insufficient_available', 'the owner cannot invoice a strict product before stock is received');
select test_h.login('fa000000-0000-4000-8000-000000000002');  -- office
select throws_ok($$ select public.create_invoice('fa800000-0000-4000-8000-000000000002',
  test_h.invoice('fa700000-0000-4000-8000-000000000002', 'fa300000-0000-4000-8000-000000000001', 5)) $$,
  '22023', 'insufficient_available', 'nor can office');

select test_h.login('fa000000-0000-4000-8000-000000000003');  -- sales
select lives_ok($$ select public.create_invoice('fa800000-0000-4000-8000-000000000003',
  test_h.invoice('fa700000-0000-4000-8000-000000000003', 'fa300000-0000-4000-8000-000000000002', 5)) $$,
  'sales can invoice a "sell before stock" product with nothing in stock');
select is((select available from public.product_stock where id = 'fa300000-0000-4000-8000-000000000002'),
          -5::numeric(14,3), 'available goes negative until goods are received');
select is((select reserved from public.product_stock where id = 'fa300000-0000-4000-8000-000000000002'),
          5::numeric(14,3), 'the quantity is still reserved');

-- Receiving stock makes the strict product sellable.
reset role;
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type)
values ('fa300000-0000-4000-8000-000000000001', 10, 'opening', 4.7, 'adjustment');
select test_h.login('fa000000-0000-4000-8000-000000000003');  -- sales
select lives_ok($$ select public.create_invoice('fa800000-0000-4000-8000-000000000004',
  test_h.invoice('fa700000-0000-4000-8000-000000000004', 'fa300000-0000-4000-8000-000000000001', 10)) $$,
  'once stock is in, the strict product sells up to what is available');

-- The business-wide switch still turns the check off for every product.
reset role;
update public.app_settings set allow_negative_available = true;
select test_h.login('fa000000-0000-4000-8000-000000000003');  -- sales
select lives_ok($$ select public.create_invoice('fa800000-0000-4000-8000-000000000005',
  test_h.invoice('fa700000-0000-4000-8000-000000000005', 'fa300000-0000-4000-8000-000000000001', 1)) $$,
  'allow_negative_available still lets any product go below zero');
reset role;
update public.app_settings set allow_negative_available = false;

select * from finish();
rollback;
