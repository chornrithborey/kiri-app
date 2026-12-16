-- pgTAP: 0012_not_delivered.sql — orders that come back from a trip: who may report them,
-- retry / cancelled, undo, and that finishing the trip sells only what was delivered.
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

create schema test_h;
grant usage on schema test_h to authenticated, anon;
create function test_h.login(p_n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', 'fc000000-0000-4000-8000-00000000000' || p_n, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
create function test_h.make_user(p_n int, p_role text) returns void language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', ('fc000000-0000-4000-8000-00000000000' || p_n)::uuid,
          'authenticated', 'authenticated', 'nd-' || p_n || '@kiri.test',
          jsonb_build_object('role', p_role), jsonb_build_object('full_name', 'Test ' || p_role), now(), now());
$$;
select test_h.make_user(1, 'owner');
select test_h.make_user(2, 'office');
select test_h.make_user(3, 'sales');
select test_h.make_user(4, 'warehouse');
select test_h.make_user(5, 'driver');
select test_h.make_user(6, 'driver');  -- another driver

insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4100)
  on conflict (rate_date) do update set khr_per_usd = 4100;
insert into public.trucks (id, plate) values ('fc200000-0000-4000-8000-000000000001', 'TEST 1C-0012');
insert into public.products (id, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values ('fc300000-0000-4000-8000-000000000001', 'Not Delivered Batten', 'roofing', 'pc', 465, 4.3, 4.3, 10);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type)
values ('fc300000-0000-4000-8000-000000000001', 1000, 'opening', 4.3, 'adjustment');
insert into public.customers (id, name) values
  ('fc600000-0000-4000-8000-000000000001', 'ND One'),
  ('fc600000-0000-4000-8000-000000000002', 'ND Two'),
  ('fc600000-0000-4000-8000-000000000003', 'ND Three');

create function test_h.inv(p_n int) returns uuid language sql as $$
  select ('fc700000-0000-4000-8000-00000000000' || p_n)::uuid $$;
create function test_h.trip(p_n int) returns uuid language sql as $$
  select ('fc800000-0000-4000-8000-00000000000' || p_n)::uuid $$;
create function test_h.fail(p_n int) returns uuid language sql as $$
  select ('fc900000-0000-4000-8000-00000000000' || p_n)::uuid $$;
create function test_h.report(p_f int, p_trip int, p_inv int, p_extra jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object('id', test_h.fail(p_f), 'delivery_id', test_h.trip(p_trip),
    'invoice_id', test_h.inv(p_inv), 'outcome', 'retry', 'reason', 'not_there') || p_extra $$;
create function test_h.plan_trip(p_n int, p_invs int[]) returns jsonb language sql as $$
  select public.create_delivery(gen_random_uuid(), jsonb_build_object(
    'id', test_h.trip(p_n), 'delivery_date', public.business_today(),
    'truck_id', 'fc200000-0000-4000-8000-000000000001',
    'driver_id', 'fc000000-0000-4000-8000-000000000005',
    'invoice_ids', (select jsonb_agg(test_h.inv(x)) from unnest(p_invs) x),
    'expenses', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'category', 'fuel',
                                                     'currency', 'USD', 'amount_minor', 3000)))) $$;

-- Orders 1, 2, 3: customers one, two, three. Order 4: customer one again. 100/75/50/25 pieces.
select test_h.login(2);
select public.create_invoice(gen_random_uuid(), jsonb_build_object(
  'id', test_h.inv(v.n), 'customer_id', ('fc600000-0000-4000-8000-00000000000' || v.c)::uuid, 'currency', 'USD',
  'lines', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(),
    'product_id', 'fc300000-0000-4000-8000-000000000001', 'qty', v.q, 'unit_price_minor', 465))))
  from (values (1,1,100), (2,2,75), (3,3,50), (4,1,25)) v(n,c,q);
select test_h.plan_trip(1, array[1,2,3,4]);

-- ---- who and when ----------------------------------------------------------
select test_h.login(5);
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(1,1,2)) $$,
  '22023', 'trip_not_on_the_road', 'a trip that has not started has nothing to bring back');
select lives_ok($$ select public.set_delivery_status(test_h.trip(1), 'on_the_road') $$, 'the trip starts');
select test_h.login(3);
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(1,1,2)) $$,
  '42501', 'forbidden', 'sales cannot report');
select test_h.login(4);
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(1,1,2)) $$,
  '42501', 'forbidden', 'warehouse cannot report');
select test_h.login(6);
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(1,1,2)) $$,
  '42501', 'forbidden', 'another driver cannot report');

-- ---- validation --------------------------------------------------------------
select test_h.login(5);
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(1,1,2,'{"outcome":"lost"}')) $$,
  '22023', 'invalid_reason', 'unknown outcome');
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(1,1,2,'{"reason":"x"}')) $$,
  '22023', 'invalid_reason', 'unknown reason');
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(1,1,2,'{"reason":"other","note":" "}')) $$,
  '22023', 'reason_required', '"other" needs a note');
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(),
    test_h.report(1,1,2) || jsonb_build_object('invoice_id', gen_random_uuid())) $$,
  '22023', 'invoice_not_on_trip', 'the order must be on the trip');

-- ---- retry ----------------------------------------------------------------------
select lives_ok($$ select public.mark_not_delivered('fca00000-0000-4000-8000-000000000001',
  test_h.report(1,1,3,'{"reason":"other","note":"Road flooded"}')) $$, 'the driver reports order 3');
select is((public.mark_not_delivered('fca00000-0000-4000-8000-000000000001',
  test_h.report(1,1,3)) ->> 'id')::uuid, test_h.fail(1), 'an offline retry returns the same result');
select is((public.mark_not_delivered(gen_random_uuid(), test_h.report(8,1,3)) ->> 'id')::uuid,
  test_h.fail(1), 'a second report of the same order keeps the first');
select is((select count(*)::int from public.delivery_failures), 1, 'one row only');
select is((select customer_name || '|' || outcome || '|' || note || '|' || failed_by_name
             from public.delivery_failure_list), 'ND Three|retry|Road flooded|Test driver',
  'the driver sees who, what and why');
select is((select active from public.delivery_load where invoice_id = test_h.inv(3)), false, 'order 3 is off the trip');

-- ---- undo ------------------------------------------------------------------------
select test_h.login(6);
select is((select count(*)::int from public.delivery_failure_list), 0, 'another driver sees nothing');
select is((select count(*)::int from public.delivery_failures), 0, 'nor in the table');
select throws_ok($$ select public.undo_not_delivered(test_h.fail(1)) $$, '42501', 'forbidden', 'nor may undo');
select throws_ok($$ select public.undo_not_delivered(gen_random_uuid()) $$, '42501', 'forbidden', 'ids cannot be probed');
select test_h.login(5);
select lives_ok($$ select public.undo_not_delivered(test_h.fail(1)) $$, 'the driver undoes a mistake');
select lives_ok($$ select public.undo_not_delivered(test_h.fail(1)) $$, 'undoing twice is harmless');
select is((select active from public.delivery_load where invoice_id = test_h.inv(3)), true, 'order 3 is back on the trip');
select lives_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(2,1,3)) $$,
  'and can be reported again');

-- ---- cancelled, then void ------------------------------------------------------------
select throws_ok($$ insert into public.delivery_failures (delivery_id, invoice_id, outcome, reason)
  values (test_h.trip(1), test_h.inv(1), 'retry', 'not_there') $$, '42501', null, 'no direct writes');
select test_h.login(1);
select throws_ok($$ select public.void_invoice(gen_random_uuid(), test_h.inv(2), 'x') $$,
  '22023', 'invoice_on_delivery', 'an order on the truck cannot be voided');
select test_h.login(2);
select lives_ok($$ select public.mark_not_delivered(gen_random_uuid(),
  test_h.report(3,1,2,'{"outcome":"cancelled","reason":"changed_mind"}')) $$, 'the office reports order 2 cancelled');
select is((select reserved from public.product_stock where id = 'fc300000-0000-4000-8000-000000000001'),
  250::numeric, 'everything is still reserved');
select is((select on_hand from public.product_stock where id = 'fc300000-0000-4000-8000-000000000001'),
  1000::numeric, 'and the stock did not move');
select test_h.login(1);
select lives_ok($$ select public.void_invoice(gen_random_uuid(), test_h.inv(2), 'Changed their mind') $$,
  'the owner voids it');
select throws_ok($$ select public.undo_not_delivered(test_h.fail(3)) $$, '22023', 'invoice_void',
  'a void order cannot go back on the truck');
select is((select reserved from public.product_stock where id = 'fc300000-0000-4000-8000-000000000001'),
  175::numeric, 'its 75 pieces are free again');

-- ---- the other order of the same customer comes back; order 3 goes on a new trip ------
select test_h.login(5);
select lives_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(4,1,4)) $$, 'order 4 comes back');
select test_h.login(2);
select lives_ok($$ select test_h.plan_trip(2, array[3]) $$, 'order 3 is planned on another truck');
select throws_ok($$ select public.undo_not_delivered(test_h.fail(2)) $$, '22023', 'invoice_on_delivery',
  'so it cannot go back on the first one');

-- ---- finishing the trip -------------------------------------------------------------
reset role;
create table test_h.stamp as select updated_at from public.delivery_invoices
  where delivery_id = test_h.trip(1) and invoice_id = test_h.inv(3);
select test_h.login(5);
select lives_ok($$ select public.set_delivery_status(test_h.trip(1), 'delivered') $$, 'the trip is delivered');
reset role;
select is((select sum(qty) from public.stock_movements where ref_id = test_h.trip(1)), -100::numeric,
  'only order 1 was sold');
select is((select array_agg(c.name order by s.seq) from public.delivery_stops s
             join public.customers c on c.id = s.customer_id
            where s.delivery_id = test_h.trip(1) and s.dropped_at is not null), array['ND One'],
  'only the stop with goods is dropped off');
select is((select updated_at from public.delivery_invoices where delivery_id = test_h.trip(1) and invoice_id = test_h.inv(3)),
  (select updated_at from test_h.stamp), 'the order on the new truck is not touched');
select is((select count(*)::int from public.invoice_lines where unit_cost_delivered is not null
            and invoice_id in (test_h.inv(2), test_h.inv(3), test_h.inv(4))), 0, 'the others carry no delivered cost');
select test_h.login(2);
select is((select array_agg(alloc_base_cents) from public.invoice_trip_allocation where delivery_id = test_h.trip(1)),
  array[3000::bigint], 'the delivered order carries the whole trip cost');
select is((select reserved from public.product_stock where id = 'fc300000-0000-4000-8000-000000000001'),
  75::numeric, 'orders 3 and 4 stay reserved');
select is((select on_hand from public.product_stock where id = 'fc300000-0000-4000-8000-000000000001'),
  900::numeric, 'stock on hand went down by what was delivered');
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), test_h.report(5,1,1)) $$,
  '22023', 'trip_not_on_the_road', 'nothing comes back after delivery');
select throws_ok($$ select public.undo_not_delivered(test_h.fail(4)) $$, '22023', 'trip_not_on_the_road',
  'and nothing is undone');
reset role;
select is((select count(*)::int from public.audit_log where table_name = 'delivery_failures'), 5,
  'every report and undo is in the change log');
set local role anon;
select throws_ok($$ select public.mark_not_delivered(gen_random_uuid(), '{}') $$, '42501', null, 'not without signing in');

select * from finish();
rollback;
