-- pgTAP: 0013_trip_report.sql — profit_by_trip: who may read it and what one trip adds up to.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create schema test_h;
grant usage on schema test_h to authenticated, anon;
create function test_h.login(p_n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', 'fd000000-0000-4000-8000-00000000000' || p_n, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
create function test_h.make_user(p_n int, p_role text) returns void language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', ('fd000000-0000-4000-8000-00000000000' || p_n)::uuid,
          'authenticated', 'authenticated', 'tr-' || p_n || '@kiri.test',
          jsonb_build_object('role', p_role), jsonb_build_object('full_name', 'Test ' || p_role), now(), now());
$$;
select test_h.make_user(1, 'owner');
select test_h.make_user(2, 'office');
select test_h.make_user(3, 'sales');
select test_h.make_user(4, 'warehouse');
select test_h.make_user(5, 'driver');

insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4100)
  on conflict (rate_date) do update set khr_per_usd = 4100;
insert into public.trucks (id, plate) values ('fd200000-0000-4000-8000-000000000001', 'TEST 1D-0013');
insert into public.products (id, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values ('fd300000-0000-4000-8000-000000000001', 'Trip Report Batten', 'roofing', 'pc', 465, 4.3, 4.3, 10);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type)
values ('fd300000-0000-4000-8000-000000000001', 1000, 'opening', 4.3, 'adjustment');
insert into public.customers (id, name) values
  ('fd600000-0000-4000-8000-000000000001', 'TR One'),
  ('fd600000-0000-4000-8000-000000000002', 'TR Two');

create function test_h.inv(p_n int) returns uuid language sql as $$
  select ('fd700000-0000-4000-8000-00000000000' || p_n)::uuid $$;
create function test_h.trip(p_n int) returns uuid language sql as $$
  select ('fd800000-0000-4000-8000-00000000000' || p_n)::uuid $$;
create function test_h.plan_trip(p_n int, p_invs int[]) returns jsonb language sql as $$
  select public.create_delivery(gen_random_uuid(), jsonb_build_object(
    'id', test_h.trip(p_n), 'delivery_date', public.business_today(),
    'truck_id', 'fd200000-0000-4000-8000-000000000001',
    'driver_id', 'fd000000-0000-4000-8000-000000000005',
    'destination_province', 'PNH',
    'invoice_ids', (select jsonb_agg(test_h.inv(x)) from unnest(p_invs) x),
    'expenses', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'category', 'fuel',
                                                     'currency', 'USD', 'amount_minor', 3000)))) $$;

-- Order 1: customer one, 100 pieces. Order 2: customer two, 75. Order 3: customer one, 25.
select test_h.login(2);
select public.create_invoice(gen_random_uuid(), jsonb_build_object(
  'id', test_h.inv(v.n), 'customer_id', ('fd600000-0000-4000-8000-00000000000' || v.c)::uuid, 'currency', 'USD',
  'lines', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(),
    'product_id', 'fd300000-0000-4000-8000-000000000001', 'qty', v.q, 'unit_price_minor', 465))))
  from (values (1,1,100), (2,2,75), (3,1,25)) v(n,c,q);
select test_h.plan_trip(1, array[1,2,3]);

-- Order 2 comes back from the road; then a second trip is planned for it and cancelled.
select test_h.login(5);
select public.set_delivery_status(test_h.trip(1), 'on_the_road');
select public.mark_not_delivered(gen_random_uuid(), jsonb_build_object('id', gen_random_uuid(),
  'delivery_id', test_h.trip(1), 'invoice_id', test_h.inv(2), 'outcome', 'retry', 'reason', 'not_there'));
select test_h.login(2);
select test_h.plan_trip(2, array[2]);
select public.cancel_delivery(test_h.trip(2));

-- ---- who -----------------------------------------------------------------
select test_h.login(3);
select throws_ok($$ select * from public.profit_by_trip(public.business_today(), public.business_today()) $$,
  '42501', 'forbidden', 'sales cannot read trip profit');
select test_h.login(4);
select throws_ok($$ select * from public.profit_by_trip(public.business_today(), public.business_today()) $$,
  '42501', 'forbidden', 'warehouse cannot read trip profit');
select test_h.login(5);
select throws_ok($$ select * from public.profit_by_trip(public.business_today(), public.business_today()) $$,
  '42501', 'forbidden', 'a driver cannot read trip profit, not even of their own trip');
select test_h.login(1);
select lives_ok($$ select * from public.profit_by_trip(public.business_today(), public.business_today()) $$,
  'the owner reads trip profit');
select throws_ok($$ select * from public.profit_by_trip(public.business_today(), public.business_today() - 1) $$,
  '22023', 'invalid_period', 'a period that ends before it starts is refused');
select test_h.login(2);
create temp table rows13 as
  select * from public.profit_by_trip(public.business_today(), public.business_today());

-- ---- what trip 1 adds up to ----------------------------------------------
select is((select invoices from rows13 where delivery_id = test_h.trip(1)), 2, 'the order that came back is not counted on the trip');
select is((select stops from rows13 where delivery_id = test_h.trip(1)), 1, 'two orders for one customer are one stop');
select is((select load_kg from rows13 where delivery_id = test_h.trip(1)), 1250::numeric, 'load = 125 pieces × 10 kg');
select is((select revenue_base_cents from rows13 where delivery_id = test_h.trip(1)), 58125::bigint, 'sales carried = 125 × $4.65');
select is((select cogs_base_cents from rows13 where delivery_id = test_h.trip(1)), 53750::bigint, 'materials = 125 × $4.30');
select is((select trip_base_cents from rows13 where delivery_id = test_h.trip(1)), 3000::bigint, 'trip costs = the fuel');
select is((select returned from rows13 where delivery_id = test_h.trip(1)), 1, 'one order came back');
select is((select province_en from rows13 where delivery_id = test_h.trip(1)), 'Phnom Penh', 'destination by name');
select is((select truck_plate from rows13 where delivery_id = test_h.trip(1)), 'TEST 1D-0013', 'truck plate');

-- ---- a cancelled trip still counts as a trip, with nothing on it ---------
select is((select status from rows13 where delivery_id = test_h.trip(2)), 'cancelled'::public.delivery_status, 'the cancelled trip is listed');
select is((select invoices from rows13 where delivery_id = test_h.trip(2)), 0, 'and carries no orders');

select * from finish();
rollback;
