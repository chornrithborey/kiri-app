-- pgTAP: 0008_reports.sql — overhead expenses and the profit reports, checked against a
-- sample that can be added up by hand. Everything is dated March 2020 (rate ៛4,000) so no
-- other data can be in the period.
--
--   Cement: sells $5.60, costs $4.70 a bag (50 kg).  Sand: sells $14.00, costs $9.50 a m³ (1,500 kg).
--
--   2 Mar  INV 01  customer One   100 bag cement            $560.00   delivered at cost $4.80 → $480.00
--   2 Mar  INV 02  customer Two   2 m³ sand                  $28.00   cost $19.00
--   10 Mar INV 03  customer One   10 bag × ៛22,500 − ៛5,000 = ៛220,000 = $55.00, cost $47.00 (not delivered)
--   10 Mar INV 04  customer Two   5 bag cement, VOID          —
--   20 Feb INV 05  customer Three 10 bag cement              $56.00   (outside the period)
--   Trip with 01 + 02 (5,000 kg + 3,000 kg): fuel $20 and unloading ៛40,000 = $10 on 3 Mar
--     → shared by weight: 01 $18.75, 02 $11.25
--   Overhead: rent $30 on 2 Mar, wages ៛80,000 = $20 on 10 Mar, a removed $50, utilities $40 in April
--
--   March:  revenue 560 + 28 + 55          = $643.00
--           materials 480 + 19 + 47        = $546.00   gross profit $97.00
--           trip costs 20 + 10             =  $30.00   after deliveries $67.00
--           overhead 30 + 20               =  $50.00   net profit $17.00
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

create schema test_h;
grant usage on schema test_h to authenticated, anon;

create function test_h.login(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
create function test_h.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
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
select test_h.make_user('f0000000-0000-4000-8000-000000000006', 'office');   -- costs switched off
update public.profiles set can_see_costs = false where id = 'f0000000-0000-4000-8000-000000000006';

insert into public.exchange_rates (rate_date, khr_per_usd) values ('2020-01-01', 4000);
insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4000)
  on conflict (rate_date) do update set khr_per_usd = 4000;

insert into public.trucks (id, plate, label) values
  ('f2000000-0000-4000-8000-000000000001', 'TEST 8R-0001', 'Report truck');
insert into public.products (id, sku, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values
  ('f3000000-0000-4000-8000-00000000000a', 'R-CEM',  'Test Cement Report', 'cement',     'bag', 560,  4.7, 4.7, 50),
  ('f3000000-0000-4000-8000-00000000000b', 'R-SAND', 'Test Sand Report',   'aggregates', 'm3',  1400, 9.5, 9.5, 1500);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type) values
  ('f3000000-0000-4000-8000-00000000000a', 1000, 'opening', 4.7, 'adjustment'),
  ('f3000000-0000-4000-8000-00000000000b', 100,  'opening', 9.5, 'adjustment');
insert into public.customers (id, name, phone, site, province_code) values
  ('f6000000-0000-4000-8000-0000000000c1', 'Report Customer One',   '012 100 001', 'Site one',   'PNH'),
  ('f6000000-0000-4000-8000-0000000000c2', 'Report Customer Two',   '012 100 002', 'Site two',   'KDL'),
  ('f6000000-0000-4000-8000-0000000000c3', 'Report Customer Three', '012 100 003', 'Site three', 'TKO'),
  ('f6000000-0000-4000-8000-0000000000c4', 'Report Customer Idle',  '012 100 004', 'Site four',  'TKO');

create function test_h.invoice(p_id text, p_customer text, p_date date, p_lines jsonb, p_extra jsonb default '{}')
returns jsonb language sql as $$
  select jsonb_build_object(
    'id', 'f7000000-0000-4000-8000-0000000000' || p_id,
    'customer_id', 'f6000000-0000-4000-8000-0000000000' || p_customer,
    'invoice_date', p_date,
    'currency', 'USD',
    'lines', (select jsonb_agg(jsonb_build_object(
                'id', gen_random_uuid(),
                'product_id', 'f3000000-0000-4000-8000-00000000000' || (l ->> 0),
                'qty', l -> 1, 'unit_price_minor', l -> 2))
              from jsonb_array_elements(p_lines) l)) || p_extra;
$$;

-- ---- the sample ----------------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select public.create_invoice(gen_random_uuid(), test_h.invoice('01', 'c1', '2020-03-02', '[["a",100,560]]'));
select public.create_invoice(gen_random_uuid(), test_h.invoice('02', 'c2', '2020-03-02', '[["b",2,1400]]'));
select public.create_invoice(gen_random_uuid(), test_h.invoice('03', 'c1', '2020-03-10', '[["a",10,22500]]',
  '{"currency":"KHR","discount_minor":5000}'));
select public.create_invoice(gen_random_uuid(), test_h.invoice('04', 'c2', '2020-03-10', '[["a",5,560]]'));
select public.create_invoice(gen_random_uuid(), test_h.invoice('05', 'c3', '2020-02-20', '[["a",10,560]]'));

select public.create_delivery(gen_random_uuid(), jsonb_build_object(
  'id', 'f8000000-0000-4000-8000-000000000001',
  'delivery_date', public.business_today(),
  'truck_id', 'f2000000-0000-4000-8000-000000000001',
  'driver_id', 'f0000000-0000-4000-8000-000000000005',
  'invoice_ids', jsonb_build_array('f7000000-0000-4000-8000-000000000001', 'f7000000-0000-4000-8000-000000000002')));
select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
  'delivery_id', 'f8000000-0000-4000-8000-000000000001', 'id', 'fe000000-0000-4000-8000-000000000001',
  'category', 'fuel', 'currency', 'USD', 'amount_minor', 2000, 'expense_date', '2020-03-03'));
select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
  'delivery_id', 'f8000000-0000-4000-8000-000000000001', 'id', 'fe000000-0000-4000-8000-000000000002',
  'category', 'unloading', 'currency', 'KHR', 'amount_minor', 40000, 'expense_date', '2020-03-03'));

-- Cement got dearer before the truck left: the delivered cost is $4.80.
select test_h.logout();
update public.products set avg_cost = 4.8 where id = 'f3000000-0000-4000-8000-00000000000a';
select test_h.login('f0000000-0000-4000-8000-000000000002');
select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'on_the_road');
select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'delivered');

select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select public.void_invoice(gen_random_uuid(), 'f7000000-0000-4000-8000-000000000004', 'test void');

-- ===========================================================================
-- add_overhead_expense
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000010","kind":"rent","currency":"USD","amount_minor":3000}') $$,
  '42501', 'forbidden', 'sales cannot add overhead');
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000010","kind":"rent","currency":"USD","amount_minor":3000}') $$,
  '42501', 'forbidden', 'warehouse cannot add overhead');
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000010","kind":"rent","currency":"USD","amount_minor":3000}') $$,
  '42501', 'forbidden', 'a driver cannot add overhead');

select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select lives_ok($$ select public.add_overhead_expense('fd000000-0000-4000-8000-000000000001',
  '{"id":"fe000000-0000-4000-8000-000000000010","kind":"rent","currency":"USD","amount_minor":3000,
    "expense_date":"2020-03-02","description":"  Yard rent  "}') $$, 'the owner adds rent');
select lives_ok($$ select public.add_overhead_expense('fd000000-0000-4000-8000-000000000001',
  '{"id":"fe000000-0000-4000-8000-000000000010","kind":"rent","currency":"USD","amount_minor":3000,
    "expense_date":"2020-03-02"}') $$, 'sending it again (same key) is accepted');
select is((select count(*)::int from public.expenses where id = 'fe000000-0000-4000-8000-000000000010'), 1,
  'and stored once');
select is(
  (select row(category, overhead_kind, delivery_id is null, description, base_cents)::text
     from public.expenses where id = 'fe000000-0000-4000-8000-000000000010'),
  '(overhead,rent,t,"Yard rent",3000)', 'stored as overhead with its kind, no trip, tidy note');

select test_h.login('f0000000-0000-4000-8000-000000000006');  -- office without costs
select lives_ok($$ select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000011","kind":"wages","currency":"KHR","amount_minor":80000,
    "expense_date":"2020-03-10"}') $$, 'office adds wages paid in riel');
select is(
  (select row(currency, amount_minor, fx_rate::int, base_cents)::text
     from public.expenses where id = 'fe000000-0000-4000-8000-000000000011'),
  '(KHR,80000,4000,2000)', 'riel kept as paid, converted at the rate of the expense date');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select throws_ok($$ select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000019","kind":"wages","currency":"KHR","amount_minor":80050}') $$,
  '22023', 'khr_amount_step', 'riel amounts step by 100');
select throws_ok($$ select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000019","kind":"rent","currency":"USD","amount_minor":0}') $$,
  '22023', 'invalid_expense', 'an amount is required');
select throws_ok($$ select public.add_overhead_expense(gen_random_uuid(), jsonb_build_object(
  'id', 'fe000000-0000-4000-8000-000000000019', 'kind', 'rent', 'currency', 'USD', 'amount_minor', 100,
  'expense_date', public.business_today() + 1)) $$,
  '22023', 'invalid_expense', 'not dated in the future');
select throws_ok($$ select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000019","kind":"rent","currency":"USD","amount_minor":100,
    "expense_date":"2019-06-01"}') $$,
  '22023', 'no_exchange_rate', 'a date before the first rate is refused');

select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000012","kind":"other","currency":"USD","amount_minor":5000,
    "expense_date":"2020-03-05"}');
select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000013","kind":"utilities","currency":"USD","amount_minor":4000,
    "expense_date":"2020-04-01"}');

select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.delete_expense('fe000000-0000-4000-8000-000000000012') $$,
  '42501', 'forbidden', 'a driver cannot remove overhead');
select is((select count(*)::int from public.expenses where category = 'overhead'), 0,
  'and does not see overhead at all');
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select is((select count(*)::int from public.expenses), 0, 'sales sees no expenses');
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select lives_ok($$ select public.delete_expense('fe000000-0000-4000-8000-000000000012') $$,
  'office removes an overhead expense');

-- ===========================================================================
-- pnl_daily
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select is(
  (select row(sum(invoices), sum(revenue_base_cents), sum(cogs_base_cents), sum(fuel_base_cents),
              sum(loading_base_cents), sum(unloading_base_cents), sum(other_trip_base_cents),
              sum(overhead_base_cents), sum(net_base_cents))::text
     from public.pnl_daily where day between '2020-03-01' and '2020-03-31'),
  '(3,64300,54600,2000,0,1000,0,5000,1700)',
  'March: revenue $643.00, materials $546.00, fuel $20, unloading $10, overhead $50, net $17.00');
select is(
  (select row(invoices, revenue_base_cents, cogs_base_cents, overhead_base_cents, net_base_cents)::text
     from public.pnl_daily where day = '2020-03-02'),
  '(2,58800,49900,3000,5900)', '2 March: two invoices, delivered cement at $4.80, rent');
select is(
  (select row(revenue_base_cents, fuel_base_cents, unloading_base_cents, net_base_cents)::text
     from public.pnl_daily where day = '2020-03-03'),
  '(0,2000,1000,-3000)', '3 March: only the trip costs');
select is(
  (select row(invoices, revenue_base_cents, cogs_base_cents, overhead_base_cents, net_base_cents)::text
     from public.pnl_daily where day = '2020-03-10'),
  '(1,5500,4700,2000,-1200)', '10 March: the riel invoice (void one left out), wages');
select is((select count(*)::int from public.pnl_daily where day = '2020-03-05'), 0,
  'a day with only a removed expense has no row');
select is(
  (select row(revenue_base_cents, cogs_base_cents, net_base_cents)::text from public.pnl_daily where day = '2020-02-20'),
  '(5600,4700,900)', 'February is its own day');
select is(
  (select overhead_base_cents from public.pnl_daily where day = '2020-04-01'), 4000::bigint,
  'April overhead is outside March');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select is((select count(*)::int from public.pnl_daily where day between '2020-03-01' and '2020-03-31'), 3,
  'office reads the P&L');
select test_h.login('f0000000-0000-4000-8000-000000000006');  -- office without costs
select is((select count(*)::int from public.pnl_daily), 0, 'office with costs switched off reads nothing');
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select is((select count(*)::int from public.pnl_daily), 0, 'sales reads nothing');
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select is((select count(*)::int from public.pnl_daily), 0, 'warehouse reads nothing');
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select is((select count(*)::int from public.pnl_daily), 0, 'a driver reads nothing');
select throws_ok($$ select * from public.report_lines $$, '42501', null, 'the internal line view is not readable');

-- ===========================================================================
-- profit_by_product
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select is(
  (select string_agg(row(sku, qty::int, revenue_base_cents, cogs_base_cents)::text, ' ' order by sku)
     from public.profit_by_product('2020-03-01', '2020-03-31')),
  '(R-CEM,110,61625,52700) (R-SAND,2,2800,1900)',
  'March by product: cement 110 bag $616.25 / $527.00, sand 2 m³ $28.00 / $19.00');
select is(
  (select sum(revenue_base_cents) from public.profit_by_product('2020-03-01', '2020-03-31'))
    - (select sum(revenue_base_cents) from public.pnl_daily where day between '2020-03-01' and '2020-03-31'),
  125::numeric, 'product revenue is above P&L revenue by the ៛5,000 discount ($1.25)');
select is(
  (select sum(cogs_base_cents) from public.profit_by_product('2020-03-01', '2020-03-31')),
  (select sum(cogs_base_cents) from public.pnl_daily where day between '2020-03-01' and '2020-03-31'),
  'product costs add up to the P&L cost of materials');
select is((select count(*)::int from public.profit_by_product('2020-01-01', '2020-01-31')), 0,
  'an empty period has no rows');
select throws_ok($$ select * from public.profit_by_product('2020-03-31', '2020-03-01') $$,
  '22023', 'invalid_period', 'the period must run forwards');

-- ===========================================================================
-- profit_by_customer
-- ===========================================================================
select is(
  (select string_agg(row(right(name, 3), invoices, revenue_base_cents, cogs_base_cents, trip_base_cents,
                         net_base_cents, owed_base_cents)::text, ' ' order by name)
     from public.profit_by_customer('2020-03-01', '2020-03-31')),
  '(One,2,61500,52700,1875,6925,61500) (ree,0,0,0,0,0,5600) (Two,1,2800,1900,1125,-225,2800)',
  'March by customer: trip cost shared by weight; Three only owes for February; Idle is left out');
select is(
  (select sum(revenue_base_cents) from public.profit_by_customer('2020-03-01', '2020-03-31')),
  (select sum(revenue_base_cents) from public.pnl_daily where day between '2020-03-01' and '2020-03-31'),
  'customer revenue adds up to the P&L revenue');
select is(
  (select sum(net_base_cents) from public.profit_by_customer('2020-03-01', '2020-03-31')), 6700::numeric,
  'customer profit adds up to profit after deliveries ($67.00)');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select lives_ok($$ select * from public.profit_by_product('2020-03-01', '2020-03-31') $$, 'office reads profit by product');
select lives_ok($$ select * from public.profit_by_customer('2020-03-01', '2020-03-31') $$, 'office reads profit by customer');
select test_h.login('f0000000-0000-4000-8000-000000000006');  -- office without costs
select throws_ok($$ select * from public.profit_by_product('2020-03-01', '2020-03-31') $$,
  '42501', 'forbidden', 'office with costs switched off cannot');
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select * from public.profit_by_product('2020-03-01', '2020-03-31') $$,
  '42501', 'forbidden', 'sales cannot read profit by product');
select throws_ok($$ select * from public.profit_by_customer('2020-03-01', '2020-03-31') $$,
  '42501', 'forbidden', 'sales cannot read profit by customer');
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select * from public.profit_by_customer('2020-03-01', '2020-03-31') $$,
  '42501', 'forbidden', 'warehouse cannot read profit by customer');
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select * from public.profit_by_product('2020-03-01', '2020-03-31') $$,
  '42501', 'forbidden', 'a driver cannot read profit by product');

-- ---- audit --------------------------------------------------------------------------------
select test_h.logout();
select is(
  (select count(*)::int from public.audit_log
    where table_name = 'expenses' and row_id = 'fe000000-0000-4000-8000-000000000010' and action = 'insert'
      and actor = 'f0000000-0000-4000-8000-000000000001'),
  1, 'the overhead expense is in the audit log');

select * from finish();
rollback;
