-- pgTAP: 0002_catalog.sql — upsert_product, adjust_stock, upsert_customer, product_stock,
-- cost visibility and RLS for every role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(61);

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

select test_h.make_user('f0000000-0000-4000-8000-000000000001', 'owner');
select test_h.make_user('f0000000-0000-4000-8000-000000000002', 'office');
select test_h.make_user('f0000000-0000-4000-8000-000000000003', 'sales');
select test_h.make_user('f0000000-0000-4000-8000-000000000004', 'warehouse');
select test_h.make_user('f0000000-0000-4000-8000-000000000005', 'driver');

insert into public.suppliers (id, name) values ('f1000000-0000-4000-8000-000000000001', 'Test Supplier');

create function test_h.product(p_id uuid, p_name text, p_opening numeric default 0) returns jsonb
language sql as $$
  select jsonb_build_object(
    'id', p_id, 'sku', 'T-' || right(p_id::text, 4), 'name_en', p_name, 'category', 'cement',
    'unit', 'bag', 'sell_price_cents', 560, 'last_buy_cost', 4.7, 'reorder_level', 50,
    'weight_kg', 50, 'opening_qty', p_opening);
$$;

-- ===========================================================================
-- upsert_product
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner

select lives_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000001',
  test_h.product('f3000000-0000-4000-8000-000000000001', 'Test Cement', 100)) $$,
  'owner creates a product with opening stock');
select is((select on_hand from public.product_stock where id = 'f3000000-0000-4000-8000-000000000001'),
          100::numeric(14,3), 'opening stock is on hand (FR-P4)');
select is((select avg_cost from public.product_stock where id = 'f3000000-0000-4000-8000-000000000001'),
          4.7::numeric(14,4), 'average cost starts at the buying price; owner sees it');

select is(public.upsert_product('f2000000-0000-4000-8000-000000000001',
            test_h.product('f3000000-0000-4000-8000-000000000001', 'Test Cement', 100)) ->> 'created',
          'true', 'replay with the same idempotency key returns the stored result');
select is((select count(*)::int from public.stock_movements
            where product_id = 'f3000000-0000-4000-8000-000000000001'), 1,
          'replay does not add a second opening movement');

select throws_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000002',
  test_h.product('f3000000-0000-4000-8000-000000000002', 'test cement')) $$,
  '23505', 'product_name_taken', 'product names are unique, case-insensitive (FR-P2)');
select throws_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000003',
  test_h.product('f3000000-0000-4000-8000-000000000003', 'No Weight') - 'weight_kg') $$,
  '22023', 'weight_required', 'load weight is required (FR-P1)');
select throws_ok($$ select public.upsert_product(null,
  test_h.product('f3000000-0000-4000-8000-000000000003', 'No Key')) $$,
  '22023', 'idempotency_key_required', 'idempotency key is required');

select lives_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000004',
  test_h.product('f3000000-0000-4000-8000-000000000001', 'Test Cement', 999)
    || jsonb_build_object('sell_price_cents', 600, 'active', false)) $$,
  'owner edits and deactivates a product');
select is((select sell_price_cents from public.product_stock where id = 'f3000000-0000-4000-8000-000000000001'),
          600::bigint, 'price updated');
select is((select on_hand from public.product_stock where id = 'f3000000-0000-4000-8000-000000000001'),
          100::numeric(14,3), 'opening quantity is ignored on edit');
select ok(not (select is_low from public.product_stock where id = 'f3000000-0000-4000-8000-000000000001'),
          'inactive product is never low (FR-P3)');
select ok((select count(*) from public.audit_log
            where table_name = 'products' and row_id = 'f3000000-0000-4000-8000-000000000001'
              and actor = 'f0000000-0000-4000-8000-000000000001') = 2,
          'product insert and update are audited with the actor');
select throws_ok($$ select avg_cost from public.products $$, '42501', null,
                 'cost columns are not selectable on the base table, even for the owner');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select lives_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000005',
  test_h.product('f3000000-0000-4000-8000-000000000005', 'Office Sand', 10)
    || jsonb_build_object('reorder_level', 30)) $$, 'office creates a product');
select ok((select is_low from public.product_stock where id = 'f3000000-0000-4000-8000-000000000005'),
          'available below reorder level is low (FR-S5)');
select is((select last_buy_cost from public.product_stock where id = 'f3000000-0000-4000-8000-000000000005'),
          4.7::numeric(14,4), 'office sees costs');

select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000006',
  test_h.product('f3000000-0000-4000-8000-000000000006', 'Sales Product')) $$,
  '42501', 'forbidden', 'sales cannot write products');
select is((select on_hand from public.product_stock where id = 'f3000000-0000-4000-8000-000000000005'),
          10::numeric(14,3), 'sales sees stock quantities');
select is((select avg_cost from public.product_stock where id = 'f3000000-0000-4000-8000-000000000005'),
          4.7::numeric(14,4), 'sales sees costs (D6)');
select is((select count(*)::int from public.stock_movements), 0, 'sales cannot read the stock ledger');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000007',
  test_h.product('f3000000-0000-4000-8000-000000000007', 'Warehouse Product')) $$,
  '42501', 'forbidden', 'warehouse cannot write products');
select is((select on_hand from public.product_stock where id = 'f3000000-0000-4000-8000-000000000005'),
          10::numeric(14,3), 'warehouse sees stock quantities');
select ok((select avg_cost is null and last_buy_cost is null from public.product_stock
            where id = 'f3000000-0000-4000-8000-000000000005'), 'warehouse does not see costs');
select ok((select count(*) from public.stock_movements
            where product_id = 'f3000000-0000-4000-8000-000000000005') = 1,
          'warehouse reads the stock ledger');
select throws_ok($$ select unit_cost from public.stock_movements $$, '42501', null,
                 'warehouse cannot read movement unit cost');

select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.upsert_product('f2000000-0000-4000-8000-000000000008',
  test_h.product('f3000000-0000-4000-8000-000000000008', 'Driver Product')) $$,
  '42501', 'forbidden', 'driver cannot write products');
select ok((select avg_cost is null from public.product_stock
            where id = 'f3000000-0000-4000-8000-000000000005'), 'driver does not see costs');
select is((select count(*)::int from public.stock_movements), 0, 'driver cannot read the stock ledger');
select is((select count(*)::int from public.stock_reservations), 0, 'driver cannot read reservations');

-- ===========================================================================
-- adjust_stock
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select is(public.adjust_stock('f4000000-0000-4000-8000-000000000001',
            'f3000000-0000-4000-8000-000000000005', -4, 'damaged', null) ->> 'on_hand',
          '6.000', 'owner writes off damaged stock');
select is(public.adjust_stock('f4000000-0000-4000-8000-000000000001',
            'f3000000-0000-4000-8000-000000000005', -4, 'damaged', null) ->> 'on_hand',
          '6.000', 'adjust_stock replay returns the stored result');
select is((select on_hand from public.product_stock where id = 'f3000000-0000-4000-8000-000000000005'),
          6::numeric(14,3), 'replay did not move stock twice');
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000002',
  'f3000000-0000-4000-8000-000000000005', 2, 'adjustment', '  ') $$,
  '22023', 'note_required', 'a count adjustment needs a note (FR-S4)');
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000003',
  'f3000000-0000-4000-8000-000000000005', -7, 'adjustment', 'count') $$,
  '22023', 'insufficient_stock', 'cannot adjust below zero on hand');
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000004',
  'f3000000-0000-4000-8000-000000000005', 3, 'damaged', null) $$,
  '22023', 'invalid_qty_sign', 'damaged stock must be negative');
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000005',
  'f3000000-0000-4000-8000-000000000005', 3, 'purchase', null) $$,
  '22023', 'invalid_reason', 'only adjustment reasons are allowed');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000006',
  'f3000000-0000-4000-8000-000000000005', 1, 'adjustment', 'count') $$,
  '42501', 'forbidden', 'office cannot adjust stock by default');
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000007',
  'f3000000-0000-4000-8000-000000000005', 1, 'adjustment', 'count') $$,
  '42501', 'forbidden', 'sales cannot adjust stock');
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000008',
  'f3000000-0000-4000-8000-000000000005', 1, 'adjustment', 'count') $$,
  '42501', 'forbidden', 'driver cannot adjust stock');
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.adjust_stock('f4000000-0000-4000-8000-000000000009',
  'f3000000-0000-4000-8000-000000000005', 1, 'adjustment', 'count') $$,
  '42501', 'forbidden', 'warehouse cannot adjust stock by default');

reset role;
update public.app_settings set stock_adjust_roles = '{owner,warehouse}';
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse, now allowed
select is(public.adjust_stock('f4000000-0000-4000-8000-000000000010',
            'f3000000-0000-4000-8000-000000000005', 2, 'adjustment', 'recount') ->> 'on_hand',
          '8.000', 'warehouse adjusts stock once the owner allows the role');

-- reservations and the append-only ledger (as the database owner)
reset role;
-- A bare reservation without an invoice line (invoices are covered in 0003_sales.test.sql).
set local session_replication_role = replica;
insert into public.stock_reservations (invoice_line_id, product_id, qty)
values (gen_random_uuid(), 'f3000000-0000-4000-8000-000000000005', 3);
set local session_replication_role = origin;
select test_h.login('f0000000-0000-4000-8000-000000000001');
select is((select row(on_hand, reserved, available)::text from public.product_stock
            where id = 'f3000000-0000-4000-8000-000000000005'),
          '(8.000,3.000,5.000)', 'available = on hand - reserved (FR-S2)');
reset role;
select throws_ok($$ update public.stock_movements set qty = 1 $$, 'P0001', null,
                 'stock ledger is append-only');

-- ===========================================================================
-- upsert_customer and customers RLS
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select lives_ok($$ select public.upsert_customer('f5000000-0000-4000-8000-000000000001',
  jsonb_build_object('id', 'f6000000-0000-4000-8000-000000000001', 'name', 'Test Customer',
                     'phone', '012 000 111', 'province_code', 'PNH',
                     'credit_limit_cents', 999900, 'allow_over_limit', true)) $$,
  'sales creates a customer');
select ok((select credit_limit_cents is null and not allow_over_limit from public.customers
            where id = 'f6000000-0000-4000-8000-000000000001'),
          'sales cannot set a credit limit (D7)');
select throws_ok($$ select public.upsert_customer('f5000000-0000-4000-8000-000000000002',
  jsonb_build_object('id', 'f6000000-0000-4000-8000-000000000002', 'name', ' ')) $$,
  '22023', 'invalid_customer', 'customer name is required');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select lives_ok($$ select public.upsert_customer('f5000000-0000-4000-8000-000000000003',
  jsonb_build_object('id', 'f6000000-0000-4000-8000-000000000001', 'name', 'Test Customer',
                     'phone', '012 000 111', 'province_code', 'PNH',
                     'credit_limit_cents', 250000, 'allow_over_limit', true)) $$,
  'office sets the credit limit');

select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales edits again
select lives_ok($$ select public.upsert_customer('f5000000-0000-4000-8000-000000000004',
  jsonb_build_object('id', 'f6000000-0000-4000-8000-000000000001', 'name', 'Test Customer Co',
                     'credit_limit_cents', 1, 'allow_over_limit', false)) $$,
  'sales edits a customer');
select is((select row(name, credit_limit_cents, allow_over_limit)::text from public.customers
            where id = 'f6000000-0000-4000-8000-000000000001'),
          '("Test Customer Co",250000,t)', 'sales edit keeps the credit limit unchanged');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.upsert_customer('f5000000-0000-4000-8000-000000000005',
  jsonb_build_object('id', 'f6000000-0000-4000-8000-000000000003', 'name', 'W')) $$,
  '42501', 'forbidden', 'warehouse cannot write customers');
select is((select count(*)::int from public.customers where id = 'f6000000-0000-4000-8000-000000000001'),
          1, 'warehouse reads customers');

select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.upsert_customer('f5000000-0000-4000-8000-000000000006',
  jsonb_build_object('id', 'f6000000-0000-4000-8000-000000000004', 'name', 'D')) $$,
  '42501', 'forbidden', 'driver cannot write customers');
select is((select count(*)::int from public.customers), 0, 'driver reads no customers before trips exist');

-- ===========================================================================
-- suppliers and trucks
-- ===========================================================================
select is((select count(*)::int from public.suppliers), 0, 'driver cannot read suppliers');
select throws_ok($$ insert into public.trucks (plate) values ('TEST-1') $$, '42501', null,
                 'driver cannot add trucks');

select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select is((select count(*)::int from public.suppliers), 0, 'sales cannot read suppliers');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select ok((select count(*) from public.suppliers) >= 1, 'warehouse reads suppliers');
select throws_ok($$ insert into public.suppliers (name) values ('Warehouse Supplier') $$, '42501', null,
                 'warehouse cannot add suppliers');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select lives_ok($$ insert into public.suppliers (name) values ('Office Supplier') $$,
                'office adds a supplier');
select lives_ok($$ insert into public.trucks (plate, label) values ('TEST-2', '6-wheel') $$,
                'office adds a truck');

reset role;
select * from finish();
rollback;
