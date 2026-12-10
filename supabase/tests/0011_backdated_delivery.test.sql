-- pgTAP: 0011_backdated_delivery.sql — a delivery planned for a past date dates its planned
-- trip costs on the trip day (at that day's rate); today's and future trips date them today.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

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

select test_h.make_user('fb000000-0000-4000-8000-000000000002', 'office');
select test_h.make_user('fb000000-0000-4000-8000-000000000005', 'driver');

-- Today's rate 4100; 40 days ago 4000.
insert into public.exchange_rates (rate_date, khr_per_usd) values
  (public.business_today(), 4100), (public.business_today() - 40, 4000)
  on conflict (rate_date) do update set khr_per_usd = excluded.khr_per_usd;

insert into public.trucks (id, plate) values ('fb200000-0000-4000-8000-000000000001', 'TEST 1B-0011');
insert into public.products (id, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values ('fb300000-0000-4000-8000-000000000001', 'Backdated Cement', 'cement', 'bag', 560, 4.7, 4.7, 50);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type)
values ('fb300000-0000-4000-8000-000000000001', 100, 'opening', 4.7, 'adjustment');
insert into public.customers (id, name, province_code) values
  ('fb600000-0000-4000-8000-000000000001', 'Backdated Customer', 'PNH');

create function test_h.trip(p_n int, p_date date) returns jsonb language sql as $$
  select jsonb_build_object(
    'id', 'fb800000-0000-4000-8000-00000000000' || p_n,
    'delivery_date', p_date,
    'truck_id', 'fb200000-0000-4000-8000-000000000001',
    'driver_id', 'fb000000-0000-4000-8000-000000000005',
    'invoice_ids', jsonb_build_array('fb700000-0000-4000-8000-00000000000' || p_n),
    -- A client may send its own date: the server decides it.
    'expenses', jsonb_build_array(jsonb_build_object(
      'id', 'fbe00000-0000-4000-8000-00000000000' || p_n, 'category', 'fuel',
      'currency', 'KHR', 'amount_minor', 40000, 'expense_date', public.business_today())));
$$;

select test_h.login('fb000000-0000-4000-8000-000000000002');  -- office
select public.create_invoice(gen_random_uuid(), jsonb_build_object(
  'id', 'fb700000-0000-4000-8000-00000000000' || n,
  'customer_id', 'fb600000-0000-4000-8000-000000000001',
  'currency', 'USD',
  'lines', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(),
    'product_id', 'fb300000-0000-4000-8000-000000000001', 'qty', 1, 'unit_price_minor', 560))))
from generate_series(1, 3) n;

-- Past trip: 20 days ago.
select lives_ok($$ select public.create_delivery(gen_random_uuid(), test_h.trip(1, public.business_today() - 20)) $$,
  'office plans a delivery dated in the past');
select is((select delivery_date from public.deliveries where id = 'fb800000-0000-4000-8000-000000000001'),
          public.business_today() - 20, 'the trip keeps its past date');
select is((select expense_date from public.expenses where id = 'fbe00000-0000-4000-8000-000000000001'),
          public.business_today() - 20, 'its planned costs are dated on the trip day');
select is((select fx_rate from public.expenses where id = 'fbe00000-0000-4000-8000-000000000001'),
          4000::numeric(12,4), 'at the rate in force on the trip day');
select is((select base_cents from public.expenses where id = 'fbe00000-0000-4000-8000-000000000001'),
          1000::bigint, '៛40,000 at 4,000 = $10.00');

-- Today and future trips: costs are dated today.
select public.create_delivery(gen_random_uuid(), test_h.trip(2, public.business_today()));
select public.create_delivery(gen_random_uuid(), test_h.trip(3, public.business_today() + 3));
select is((select expense_date from public.expenses where id = 'fbe00000-0000-4000-8000-000000000002'),
          public.business_today(), 'a trip today dates its costs today');
select is((select expense_date from public.expenses where id = 'fbe00000-0000-4000-8000-000000000003'),
          public.business_today(), 'a future trip dates its costs today (not in the future)');
select is((select fx_rate from public.expenses where id = 'fbe00000-0000-4000-8000-000000000003'),
          4100::numeric(12,4), 'at today''s rate');

select * from finish();
rollback;
