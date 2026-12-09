-- pgTAP: 0009_hardening.sql §6 — open invoices imported as opening balances.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

create schema test_h;
grant usage on schema test_h to authenticated, anon;
grant create on schema test_h to authenticated;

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
create function test_h.open(p_id text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'id', 'f7000000-0000-4000-8000-0000000009' || p_id,
    'customer_id', 'f6000000-0000-4000-8000-0000000009c1',
    'invoice_date', '2019-06-10', 'currency', 'USD', 'amount_minor', 125000,
    'reference', 'OLD-' || p_id) || p_extra;
$$;

select test_h.make_user('f0000000-0000-4000-8000-000000000001', 'owner');
select test_h.make_user('f0000000-0000-4000-8000-000000000002', 'office');
select test_h.make_user('f0000000-0000-4000-8000-000000000003', 'sales');
select test_h.make_user('f0000000-0000-4000-8000-000000000004', 'warehouse');
select test_h.make_user('f0000000-0000-4000-8000-000000000005', 'driver');

-- No rate as old as 2019: the import falls back to the rate in force today.
delete from public.exchange_rates where rate_date < '2019-12-31';
insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4000)
  on conflict (rate_date) do update set khr_per_usd = 4000;
insert into public.customers (id, name, credit_limit_cents) values
  ('f6000000-0000-4000-8000-0000000009c1', 'Import Customer', 200000);
insert into public.trucks (id, plate) values ('f2000000-0000-4000-8000-000000000091', 'TEST 9I-0001');
create table test_h.before as select count(*)::int as reservations from public.stock_reservations;
grant select on test_h.before to authenticated;

-- ---- who may import ------------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000003');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(), test_h.open('01')) $$,
                 '42501', 'forbidden', 'sales cannot import');
select test_h.login('f0000000-0000-4000-8000-000000000004');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(), test_h.open('01')) $$,
                 '42501', 'forbidden', 'warehouse cannot import');
select test_h.login('f0000000-0000-4000-8000-000000000005');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(), test_h.open('01')) $$,
                 '42501', 'forbidden', 'driver cannot import');
select test_h.logout();
set local role anon;
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(), test_h.open('01')) $$,
                 '42501', null, 'anon cannot import');
reset role;

-- ---- validation ----------------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(), test_h.open('01', '{"amount_minor":0}')) $$,
                 '22023', 'invalid_invoice', 'amount must be positive');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(),
                      test_h.open('01', '{"currency":"KHR","amount_minor":410050}')) $$,
                 '22023', 'khr_amount_step', 'riel amounts are whole ៛100');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(),
                      test_h.open('01', jsonb_build_object('invoice_date', public.business_today() + 1))) $$,
                 '22023', 'invalid_date', 'no future date');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(), test_h.open('01', '{"due_date":"2019-06-01"}')) $$,
                 '22023', 'invalid_date', 'due date not before the invoice date');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(),
                      test_h.open('01', '{"customer_id":"f6000000-0000-4000-8000-0000000009ff"}')) $$,
                 'P0002', 'customer_not_found', 'unknown customer');

-- ---- import --------------------------------------------------------------------------------
create table test_h.r as select public.import_open_invoice(
  'fa000000-0000-4000-8000-000000000091', test_h.open('01', '{"due_date":"2019-07-10"}')) as result;
grant select on test_h.r to authenticated;
select matches((select result ->> 'number' from test_h.r), '^INV-[0-9]+$', 'number assigned by the server');
select is(public.import_open_invoice('fa000000-0000-4000-8000-000000000091', test_h.open('01')),
          (select result from test_h.r), 'same key returns the stored result');
select is((select count(*)::int from public.invoices where id = 'f7000000-0000-4000-8000-000000000901'), 1,
          'replay creates nothing');
select throws_ok($$ select public.import_open_invoice(gen_random_uuid(), test_h.open('01')) $$,
                 '23505', 'invoice_exists', 'same invoice id with a new key is refused');
select results_eq(
  $$ select is_opening, status::text, total_minor, total_base_cents, fx_rate::int, due_date, note, balance_minor
       from public.invoice_summaries where id = 'f7000000-0000-4000-8000-000000000901' $$,
  $$ values (true, 'unpaid', 125000::bigint, 125000::bigint, 4000, date '2019-07-10', 'OLD-01', 125000::bigint) $$,
  'stored as an unpaid opening balance at today''s rate');
select is((select count(*)::int from public.invoice_line_details
            where invoice_id = 'f7000000-0000-4000-8000-000000000901'), 0, 'no lines');
select is((select count(*)::int from public.stock_reservations), (select reservations from test_h.before),
          'no stock reserved');
select lives_ok($$ select public.import_open_invoice(gen_random_uuid(),
                     test_h.open('02', '{"currency":"KHR","amount_minor":820000}')) $$, 'riel balance imported');
select is((select total_base_cents from public.invoices where id = 'f7000000-0000-4000-8000-000000000902'),
          20500::bigint, '៛820,000 at 4000 = $205.00');
select is((select balance_base_cents from public.customer_balances
            where customer_id = 'f6000000-0000-4000-8000-0000000009c1'), 145500::bigint,
          'the customer owes both');

-- ---- behaves like a debt, not like a sale ---------------------------------------------------
select lives_ok($$ select public.record_payment(gen_random_uuid(), 'f7000000-0000-4000-8000-000000000901',
                     jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'method', 'cash',
                       'currency', 'USD', 'amount_minor', 25000)), now()) $$, 'takes a payment');
select is((select status::text from public.invoices where id = 'f7000000-0000-4000-8000-000000000901'),
          'partial', 'status follows the payment');
select throws_ok($$ select public.create_delivery(gen_random_uuid(), jsonb_build_object(
                      'id', 'f8000000-0000-4000-8000-000000000091', 'delivery_date', public.business_today(),
                      'truck_id', 'f2000000-0000-4000-8000-000000000091',
                      'driver_id', 'f0000000-0000-4000-8000-000000000005',
                      'invoice_ids', jsonb_build_array('f7000000-0000-4000-8000-000000000901'))) $$,
                 '22023', 'opening_invoice_not_deliverable', 'cannot be put on a truck');
select is((select coalesce(sum(revenue_base_cents), 0)::bigint from public.pnl_daily
            where day = date '2019-06-10'), 0::bigint, 'not revenue in the profit report');
select is((select count(*)::int from public.profit_by_customer('2019-06-01', '2019-06-30')
            where customer_id = 'f6000000-0000-4000-8000-0000000009c1' and invoices > 0), 0,
          'not a sale in the customer report');
select is((select owed_base_cents from public.profit_by_customer('2019-06-01', '2019-06-30')
            where customer_id = 'f6000000-0000-4000-8000-0000000009c1'), 120500::bigint,
          'but listed with what is owed');

-- The credit check counts it: limit $2,000, owes $1,205, a new $900 sale goes over.
select test_h.logout();
insert into public.products (id, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values ('f3000000-0000-4000-8000-00000000009a', 'Test Import Cement', 'cement', 'bag', 500, 4, 4, 50);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type)
values ('f3000000-0000-4000-8000-00000000009a', 1000, 'opening', 4, 'adjustment');
select test_h.login('f0000000-0000-4000-8000-000000000003');
select throws_ok($$ select public.create_invoice(gen_random_uuid(), jsonb_build_object(
                      'id', 'f7000000-0000-4000-8000-000000000910',
                      'customer_id', 'f6000000-0000-4000-8000-0000000009c1', 'currency', 'USD',
                      'lines', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(),
                        'product_id', 'f3000000-0000-4000-8000-00000000009a', 'qty', 180, 'unit_price_minor', 500)))) $$,
                 '22023', 'credit_limit_exceeded', 'opening balances count towards the credit limit');
select is((select count(*)::int from public.invoice_summaries
            where id = 'f7000000-0000-4000-8000-000000000901'), 0, 'sales do not see invoices they did not create');

-- ---- owner: void and audit -----------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000001');
select lives_ok($$ select public.void_invoice(gen_random_uuid(), 'f7000000-0000-4000-8000-000000000902',
                     'imported twice') $$, 'owner can void a wrong import');
select is((select balance_base_cents from public.customer_balances
            where customer_id = 'f6000000-0000-4000-8000-0000000009c1'), 100000::bigint,
          'void import leaves the balance');
select ok((select count(*) from public.audit_log
            where table_name = 'invoices' and action = 'insert'
              and row_id = 'f7000000-0000-4000-8000-000000000901'
              and actor = 'f0000000-0000-4000-8000-000000000002') = 1, 'the import is audited with its actor');

select * from finish();
rollback;
