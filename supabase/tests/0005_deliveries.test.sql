-- pgTAP: 0005_deliveries.sql — create_delivery, status flow, stops, trip expenses, stock-out
-- on delivery, trip cost allocation by weight, cancel, and RLS for every role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(110);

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
select test_h.make_user('f0000000-0000-4000-8000-000000000006', 'driver');  -- another driver

insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4100)
  on conflict (rate_date) do update set khr_per_usd = 4100;

insert into public.trucks (id, plate, label) values
  ('f2000000-0000-4000-8000-000000000001', 'TEST 1A-0001', 'Test truck');

-- Cement 50 kg per bag, sand 1,500 kg per m³.
insert into public.products (id, sku, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values
  ('f3000000-0000-4000-8000-00000000000a', 'D-CEM',  'Test Cement Trip', 'cement',     'bag', 560,  4.7, 4.7, 50),
  ('f3000000-0000-4000-8000-00000000000b', 'D-SAND', 'Test Sand Trip',   'aggregates', 'm3',  1400, 9.5, 9.5, 1500);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type) values
  ('f3000000-0000-4000-8000-00000000000a', 1000, 'opening', 4.7, 'adjustment'),
  ('f3000000-0000-4000-8000-00000000000b', 100,  'opening', 9.5, 'adjustment');

insert into public.customers (id, name, phone, site, province_code) values
  ('f6000000-0000-4000-8000-0000000000c1', 'Trip Customer One',   '012 000 001', 'Site one',   'PNH'),
  ('f6000000-0000-4000-8000-0000000000c2', 'Trip Customer Two',   '012 000 002', 'Site two',   'KDL'),
  ('f6000000-0000-4000-8000-0000000000c3', 'Trip Customer Three', '012 000 003', 'Site three', 'TKO');

create function test_h.invoice(p_id text, p_customer text, p_lines jsonb) returns jsonb language sql as $$
  select jsonb_build_object(
    'id', 'f7000000-0000-4000-8000-0000000000' || p_id,
    'customer_id', 'f6000000-0000-4000-8000-0000000000' || p_customer,
    'currency', 'USD',
    'lines', (select jsonb_agg(jsonb_build_object(
                'id', gen_random_uuid(),
                'product_id', 'f3000000-0000-4000-8000-00000000000' || (l ->> 0),
                'qty', l -> 1, 'unit_price_minor', l -> 2))
              from jsonb_array_elements(p_lines) l));
$$;
create function test_h.trip(p_id text, p_invoices text[], p_extra jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object(
    'id', 'f8000000-0000-4000-8000-0000000000' || p_id,
    'delivery_date', public.business_today(),
    'truck_id', 'f2000000-0000-4000-8000-000000000001',
    'driver_id', 'f0000000-0000-4000-8000-000000000005',
    'invoice_ids', (select jsonb_agg('f7000000-0000-4000-8000-0000000000' || x) from unnest(p_invoices) x)
  ) || p_extra;
$$;
create table test_h.results (name text primary key, result jsonb);
grant all on test_h.results to authenticated;

-- Orders: 01 = 5,000 kg ($560), 02 = 3,000 kg ($28), 03 = 2,000 kg ($70), 04 = spare.
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select public.create_invoice(gen_random_uuid(), test_h.invoice('01', 'c1', '[["a",100,560]]'));
select public.create_invoice(gen_random_uuid(), test_h.invoice('02', 'c2', '[["b",2,1400]]'));
select public.create_invoice(gen_random_uuid(), test_h.invoice('03', 'c3', '[["a",10,560],["b",1,1400]]'));
select public.create_invoice(gen_random_uuid(), test_h.invoice('04', 'c1', '[["a",5,560]]'));

-- ===========================================================================
-- create_delivery
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('01', array['01'])) $$,
                 '42501', 'forbidden', 'sales cannot plan a delivery');
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('01', array['01'])) $$,
                 '42501', 'forbidden', 'warehouse cannot plan a delivery');
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('01', array['01'])) $$,
                 '42501', 'forbidden', 'a driver cannot plan a delivery');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select throws_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('01', array[]::text[])) $$,
                 '22023', 'no_invoices', 'a delivery needs at least one order');
select throws_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('01', array['01'],
                   '{"driver_id":"f0000000-0000-4000-8000-000000000003"}')) $$,
                 'P0002', 'driver_not_found', 'the driver must be an active driver');
select throws_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('01', array['01','02'],
                   '{"stops":[{"customer_id":"f6000000-0000-4000-8000-0000000000c2"}]}')) $$,
                 '22023', 'invalid_stops', 'the stop order must cover every customer on the truck');

insert into test_h.results
select 'd1', public.create_delivery('f9000000-0000-4000-8000-000000000001',
  test_h.trip('01', array['01','02','03'], jsonb_build_object(
    'stops', jsonb_build_array(
      jsonb_build_object('id', 'fc000000-0000-4000-8000-000000000002',
                         'customer_id', 'f6000000-0000-4000-8000-0000000000c2'),
      jsonb_build_object('id', 'fc000000-0000-4000-8000-000000000001',
                         'customer_id', 'f6000000-0000-4000-8000-0000000000c1'),
      jsonb_build_object('customer_id', 'f6000000-0000-4000-8000-0000000000c3')),
    'expenses', jsonb_build_array(jsonb_build_object(
      'id', 'fb000000-0000-4000-8000-000000000001', 'category', 'fuel',
      'currency', 'USD', 'amount_minor', 3333, 'description', 'Diesel')))));

select matches((select result ->> 'number' from test_h.results where name = 'd1'), '^DLV-[0-9]+$',
               'the server assigns a short DLV number');
select is((select status from public.deliveries where id = 'f8000000-0000-4000-8000-000000000001'),
          'scheduled'::public.delivery_status, 'a new delivery is scheduled');
select is((select destination_province from public.deliveries where id = 'f8000000-0000-4000-8000-000000000001'),
          'TKO', 'the destination defaults to the last stop''s province (FR-D4)');
select is((select array_agg(right(customer_id::text, 2) order by seq) from public.delivery_stops
            where delivery_id = 'f8000000-0000-4000-8000-000000000001'),
          array['c2','c1','c3'], 'one stop per customer, in the given order');
select is((select seq from public.delivery_stops where id = 'fc000000-0000-4000-8000-000000000002'),
          1, 'stops keep the ids the client gave them (offline planning)');
select is((select (is_estimate, base_cents, fx_rate)::text from public.expenses
            where id = 'fb000000-0000-4000-8000-000000000001'),
          '(t,3333,4100.0000)', 'planned trip costs are saved as estimates with the day''s rate');
select is(public.create_delivery('f9000000-0000-4000-8000-000000000001',
            test_h.trip('01', array['01','02','03'])) ->> 'number',
          (select result ->> 'number' from test_h.results where name = 'd1'),
          'replaying the idempotency key returns the stored result');
select is((select count(*) from public.deliveries)::int, 1, 'the replay created nothing');
select throws_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('02', array['01'])) $$,
                 '22023', 'invoice_on_delivery', 'an order rides on one truck only');
select throws_ok($$ insert into public.deliveries (number, delivery_date, truck_id, driver_id)
                    values ('DLV-X', public.business_today(), 'f2000000-0000-4000-8000-000000000001',
                            'f0000000-0000-4000-8000-000000000005') $$,
                 '42501', null, 'deliveries cannot be inserted directly');
select throws_ok($$ update public.expenses set amount_minor = 1 $$, '42501', null,
                 'expenses cannot be changed directly');

select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select throws_ok($$ select public.void_invoice(gen_random_uuid(), 'f7000000-0000-4000-8000-000000000001', 'x') $$,
                 '22023', 'invoice_on_delivery', 'an invoice on a truck cannot be voided');

-- ===========================================================================
-- Who sees what (RLS and the read models)
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- the trip's driver
select is((select count(*) from public.delivery_list)::int, 1, 'a driver sees their own trip');
select is((select driver_name from public.delivery_list), 'Test driver', 'the trip carries the driver name');
select is((select count(*) from public.deliveries)::int, 1, 'driver: own row in deliveries');
select is((select count(*) from public.delivery_stops)::int, 3, 'driver: stops of the own trip');
select is((select count(*) from public.delivery_invoices)::int, 3, 'driver: orders of the own trip');
select is((select string_agg(customer_name, ', ' order by seq) from public.delivery_stop_details),
          'Trip Customer Two, Trip Customer One, Trip Customer Three',
          'driver: stop details carry the customer names');
select is((select count(*) from public.customers)::int, 0, 'driver: customers stay closed');
select is((select count(*) from public.invoices)::int, 0, 'driver: invoices stay closed');
select is((select count(*) from public.delivery_load)::int, 4, 'driver: sees what is loaded');
select is((select count(*) from public.delivery_load where unit_cost is not null)::int, 0,
          'driver: no cost in the load');
select is((select count(*) from public.expenses)::int, 1, 'driver: expenses of the own trip');
select is((select count(*) from public.invoice_trip_allocation)::int, 0, 'driver: no allocation or profit');
select is((select count(*) from public.delivery_profit)::int, 0, 'driver: no trip profit');

select test_h.login('f0000000-0000-4000-8000-000000000006');  -- another driver
select is((select count(*) from public.delivery_list)::int, 0, 'another driver sees no trip');
select is((select count(*) from public.deliveries)::int
          + (select count(*) from public.delivery_stops)::int
          + (select count(*) from public.delivery_invoices)::int
          + (select count(*) from public.delivery_stop_details)::int
          + (select count(*) from public.delivery_load)::int
          + (select count(*) from public.expenses)::int, 0,
          'another driver sees no stops, orders, load or expenses');
select throws_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'on_the_road') $$,
                 '42501', 'forbidden', 'another driver cannot start the trip');
select throws_ok($$ select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
                   'id', gen_random_uuid(), 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
                   'category', 'fuel', 'currency', 'USD', 'amount_minor', 100)) $$,
                 '42501', 'forbidden', 'another driver cannot log expenses on the trip');
select throws_ok($$ select public.delete_expense('fb000000-0000-4000-8000-000000000001') $$,
                 '42501', 'forbidden', 'another driver cannot remove its expenses');

select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select is((select count(*) from public.delivery_list)::int, 1, 'sales: reads deliveries');
select is((select count(*) from public.delivery_stop_details)::int, 3, 'sales: reads stops');
select is((select count(*) from public.expenses)::int, 0, 'sales: no expenses');
select is((select count(*) from public.invoice_trip_allocation)::int, 0, 'sales: no allocation');
select throws_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'on_the_road') $$,
                 '42501', 'forbidden', 'sales cannot start a trip');
select throws_ok($$ select public.cancel_delivery('f8000000-0000-4000-8000-000000000001') $$,
                 '42501', 'forbidden', 'sales cannot cancel a trip');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select is((select count(*) from public.delivery_list)::int, 1, 'warehouse: reads deliveries');
select is((select count(*) from public.delivery_load)::int, 4, 'warehouse: sees what to load');
select is((select count(*) from public.delivery_load where unit_cost is not null)::int, 0,
          'warehouse: no cost in the load');
select is((select count(*) from public.expenses)::int, 0, 'warehouse: no expenses');
select throws_ok($$ select public.mark_stop_dropped(
                   (select id from public.delivery_stops limit 1), true) $$,
                 '42501', 'forbidden', 'warehouse cannot tick stops');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select is((select count(*) from public.delivery_load where unit_cost is not null)::int, 4,
          'office: the load carries unit costs');
select is((select count(*) from public.expenses)::int, 1, 'office: reads expenses');

set local role anon;
select throws_ok($$ select count(*) from public.deliveries $$, '42501', null, 'anon: no deliveries');
select throws_ok($$ select count(*) from public.delivery_load $$, '42501', null, 'anon: no load view');
select throws_ok($$ select public.cancel_delivery('f8000000-0000-4000-8000-000000000001') $$,
                 '42501', null, 'anon: no RPC');

-- ===========================================================================
-- Running the trip (driver)
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.mark_stop_dropped(
                   (select id from public.delivery_stops where seq = 1), true) $$,
                 '22023', 'trip_not_on_the_road', 'stops are ticked only on the road (FR-D9)');
select throws_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'delivered') $$,
                 '22023', 'invalid_status_change', 'a scheduled trip cannot jump to delivered (FR-D8)');
select throws_ok($$ select public.cancel_delivery('f8000000-0000-4000-8000-000000000001') $$,
                 '42501', 'forbidden', 'a driver cannot cancel a trip');

select lives_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'on_the_road') $$,
                'the driver starts the trip');
select is((select (status, started_at is not null)::text from public.deliveries
            where id = 'f8000000-0000-4000-8000-000000000001'),
          '(on_the_road,t)', 'the trip is on the road with a start time');
select lives_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'on_the_road') $$,
                'asking for the same status again is a no-op (offline retry)');

-- Riel fuel: ៛41,000 at 4,100 = $10.00
select is(public.add_trip_expense('f9000000-0000-4000-8000-000000000011', jsonb_build_object(
            'id', 'fb000000-0000-4000-8000-000000000002', 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
            'category', 'fuel', 'currency', 'KHR', 'amount_minor', 41000, 'description', 'Diesel 10 L'))
            ->> 'base_cents', '1000', 'a riel expense stores its USD value');
select is((select (currency, amount_minor, fx_rate, is_estimate, created_by)::text from public.expenses
            where id = 'fb000000-0000-4000-8000-000000000002'),
          '(KHR,41000,4100.0000,f,f0000000-0000-4000-8000-000000000005)',
          'the expense keeps currency, amount, rate and who logged it');
select is(public.add_trip_expense('f9000000-0000-4000-8000-000000000011', '{}'::jsonb) ->> 'base_cents', '1000',
          'replaying the expense key returns the stored result');
select throws_ok($$ select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
                   'id', gen_random_uuid(), 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
                   'category', 'fuel', 'currency', 'KHR', 'amount_minor', 41050)) $$,
                 '22023', 'khr_amount_step', 'riel expenses go in steps of ៛100');
select throws_ok($$ select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
                   'id', gen_random_uuid(), 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
                   'category', 'overhead', 'currency', 'USD', 'amount_minor', 100)) $$,
                 '22023', 'invalid_expense', 'overhead is not a trip expense');
-- Editing: same id, new amount; the estimate becomes a real expense.
select is(public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
            'id', 'fb000000-0000-4000-8000-000000000001', 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
            'category', 'fuel', 'currency', 'USD', 'amount_minor', 3400)) ->> 'base_cents', '3400',
          'sending an existing id changes the expense (FR-D10)');
select is((select is_estimate from public.expenses where id = 'fb000000-0000-4000-8000-000000000001'),
          false, 'a corrected estimate is no longer an estimate');
select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
  'id', 'fb000000-0000-4000-8000-000000000001', 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
  'category', 'fuel', 'currency', 'USD', 'amount_minor', 3333));
select is((select count(*) from public.expenses)::int, 2, 'editing does not add a row');

-- Stops
select lives_ok($$ select public.mark_stop_dropped(
                  (select id from public.delivery_stops where seq = 1), true) $$, 'the driver ticks a stop');
select is((select count(*) from public.delivery_stops where dropped_at is not null)::int, 1, '1 of 3 dropped off');
select public.mark_stop_dropped((select id from public.delivery_stops where seq = 1), false);
select is((select count(*) from public.delivery_stops where dropped_at is not null)::int, 0, 'a tick can be undone');
select public.mark_stop_dropped((select id from public.delivery_stops where seq = 1), true);

select lives_ok($$ select public.reorder_stops('f8000000-0000-4000-8000-000000000001', array[
                  'f6000000-0000-4000-8000-0000000000c1', 'f6000000-0000-4000-8000-0000000000c2',
                  'f6000000-0000-4000-8000-0000000000c3']::uuid[]) $$, 'the driver reorders the stops');
select is((select array_agg(right(customer_id::text, 2) order by seq) from public.delivery_stops),
          array['c1','c2','c3'], 'the new drop-off order is saved');
select throws_ok($$ select public.reorder_stops('f8000000-0000-4000-8000-000000000001', array[
                   'f6000000-0000-4000-8000-0000000000c1', 'f6000000-0000-4000-8000-0000000000c1',
                   'f6000000-0000-4000-8000-0000000000c3']::uuid[]) $$,
                 '22023', 'invalid_stops', 'the order must be a permutation of the stops');

select lives_ok($$ select public.set_delivery_destination('f8000000-0000-4000-8000-000000000001', 'PNH') $$,
                'the destination can change until delivered (FR-D11)');
select throws_ok($$ select public.set_delivery_destination('f8000000-0000-4000-8000-000000000001', 'XXX') $$,
                 '22023', 'unknown_province', 'the destination must be a province');

-- ===========================================================================
-- Trip cost allocation by load weight (decision D2, docs/database.md §5.5)
-- Trip cost 3,333 + 1,000 = 4,333 cents over 5,000 / 3,000 / 2,000 kg.
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select is((select string_agg(right(invoice_id::text, 2) || '=' || alloc_base_cents, ' ' order by invoice_id)
             from public.invoice_trip_allocation),
          '01=2166 02=1300 03=867', 'shares follow the load weight with largest-remainder rounding');
select is((select sum(alloc_base_cents) from public.invoice_trip_allocation)::bigint, 4333::bigint,
          'the shares add up to the trip cost exactly');
select is((select string_agg(load_kg::text, ' ' order by invoice_id) from public.invoice_trip_allocation),
          '5000.000 3000.000 2000.000', 'load kg = qty × product weight');
select is((select count(*) from public.invoice_trip_allocation where allocation_method <> 'weight')::int, 0,
          'the method is weight');
select is((select (revenue_base_cents, load_kg, cogs_base_cents, trip_cost_base_cents, profit_base_cents)::text
             from public.delivery_profit where delivery_id = 'f8000000-0000-4000-8000-000000000001'),
          '(65800,10000.000,54550,4333,6917)',
          'trip profit = revenue − cost of materials − trip expenses (FR-D12)');

-- ===========================================================================
-- Delivered: stock goes out at the average cost of that moment (decision D1, FR-S6)
-- ===========================================================================
select is((select (on_hand, reserved, available)::text from public.product_stock
            where id = 'f3000000-0000-4000-8000-00000000000a'),
          '(1000.000,115.000,885.000)', 'before delivery the stock is only reserved');

reset role;
update public.products set avg_cost = 5 where id = 'f3000000-0000-4000-8000-00000000000a';

select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select lives_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'delivered') $$,
                'the driver marks the trip delivered');
select is((select (status, delivered_at is not null)::text from public.deliveries
            where id = 'f8000000-0000-4000-8000-000000000001'),
          '(delivered,t)', 'the trip is delivered');
select is((select count(*) from public.delivery_stops where dropped_at is not null)::int, 3,
          'stops not ticked yet are closed with the trip');
select throws_ok($$ select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
                   'id', gen_random_uuid(), 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
                   'category', 'other', 'currency', 'USD', 'amount_minor', 100)) $$,
                 '22023', 'delivery_closed', 'a driver cannot add expenses after delivery');
select throws_ok($$ select public.delete_expense('fb000000-0000-4000-8000-000000000002') $$,
                 '22023', 'delivery_closed', 'a driver cannot remove expenses after delivery');
select throws_ok($$ select public.reorder_stops('f8000000-0000-4000-8000-000000000001', array[
                   'f6000000-0000-4000-8000-0000000000c3', 'f6000000-0000-4000-8000-0000000000c2',
                   'f6000000-0000-4000-8000-0000000000c1']::uuid[]) $$,
                 '22023', 'delivery_closed', 'stops are fixed after delivery');
select throws_ok($$ select public.set_delivery_destination('f8000000-0000-4000-8000-000000000001', 'KDL') $$,
                 '22023', 'delivery_closed', 'the destination is fixed after delivery');
select throws_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'on_the_road') $$,
                 '22023', 'invalid_status_change', 'a delivered trip does not go back');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select is((select (on_hand, reserved, available)::text from public.product_stock
            where id = 'f3000000-0000-4000-8000-00000000000a'),
          '(890.000,5.000,885.000)', 'cement: on hand drops, the reservation is released');
select is((select (on_hand, reserved)::text from public.product_stock
            where id = 'f3000000-0000-4000-8000-00000000000b'),
          '(97.000,0.000)', 'sand: on hand drops, the reservation is released');
select is((select count(*) from public.stock_movements
            where ref_type = 'delivery' and ref_id = 'f8000000-0000-4000-8000-000000000001'
              and reason = 'sale')::int, 4, 'one sale movement per invoice line');
reset role;
select is((select array_agg(distinct unit_cost) from public.stock_movements
            where ref_type = 'delivery' and product_id = 'f3000000-0000-4000-8000-00000000000a'),
          array[5.0000]::numeric[], 'the sale is costed at the average cost on delivery');
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select is((select string_agg(cogs_base_cents::text, ' ' order by invoice_id) from public.invoice_trip_allocation),
          '50000 1900 5950', 'cost of goods now uses the delivered cost');
select is((select max(unit_cost) from public.delivery_load
            where product_id = 'f3000000-0000-4000-8000-00000000000a'),
          5.0000, 'the load read model shows the delivered cost');

-- Office can still correct expenses after delivery.
select lives_ok($$ select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
                  'id', 'fb000000-0000-4000-8000-000000000003', 'delivery_id', 'f8000000-0000-4000-8000-000000000001',
                  'category', 'unloading', 'currency', 'USD', 'amount_minor', 100)) $$,
                'the office adds an expense after delivery');
select is((select trip_cost_base_cents from public.delivery_profit
            where delivery_id = 'f8000000-0000-4000-8000-000000000001'), 4433::bigint,
          'the trip cost includes it');
select lives_ok($$ select public.delete_expense('fb000000-0000-4000-8000-000000000003') $$,
                'the office removes an expense');
select lives_ok($$ select public.delete_expense('fb000000-0000-4000-8000-000000000003') $$,
                'removing it again is a no-op');
select is((select (deleted_at is not null, deleted_by)::text from public.expenses
            where id = 'fb000000-0000-4000-8000-000000000003'),
          '(t,f0000000-0000-4000-8000-000000000002)', 'a removed expense is kept, marked deleted');
select is((select sum(alloc_base_cents) from public.invoice_trip_allocation)::bigint, 4333::bigint,
          'removed expenses no longer count');
select throws_ok($$ select public.cancel_delivery('f8000000-0000-4000-8000-000000000001') $$,
                 '22023', 'delivery_started', 'a trip that left cannot be cancelled');

-- ===========================================================================
-- Cancel before the truck leaves
-- ===========================================================================
select public.create_delivery(gen_random_uuid(), test_h.trip('02', array['04'], jsonb_build_object(
  'expenses', jsonb_build_array(jsonb_build_object(
    'id', 'fb000000-0000-4000-8000-000000000009', 'category', 'loading',
    'currency', 'KHR', 'amount_minor', 20000)))));
select is((select destination_province from public.deliveries where id = 'f8000000-0000-4000-8000-000000000002'),
          'PNH', 'without a stop order the stops follow the orders');
select lives_ok($$ select public.cancel_delivery('f8000000-0000-4000-8000-000000000002') $$,
                'the office cancels a scheduled trip');
select is((select status from public.deliveries where id = 'f8000000-0000-4000-8000-000000000002'),
          'cancelled'::public.delivery_status, 'the trip is cancelled');
select is((select count(*) from public.expenses
            where delivery_id = 'f8000000-0000-4000-8000-000000000002' and deleted_at is null)::int, 0,
          'its planned costs are removed');
select is((select reserved from public.product_stock where id = 'f3000000-0000-4000-8000-00000000000a'),
          5.000, 'the order stays reserved');
select lives_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip('03', array['04'])) $$,
                'the order can go on another truck');
select throws_ok($$ select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
                   'id', gen_random_uuid(), 'delivery_id', 'f8000000-0000-4000-8000-000000000002',
                   'category', 'fuel', 'currency', 'USD', 'amount_minor', 100)) $$,
                 '22023', 'delivery_closed', 'a cancelled trip takes no expenses');

-- Audit
reset role;
select ok((select count(*) from public.audit_log
            where table_name = 'deliveries' and row_id = 'f8000000-0000-4000-8000-000000000001'
              and action = 'update' and actor = 'f0000000-0000-4000-8000-000000000005') >= 2,
          'status changes are audited with the driver as actor');
select ok((select count(*) from public.audit_log where table_name = 'expenses') >= 5,
          'expenses are audited');

select * from finish();
rollback;
