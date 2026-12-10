-- pgTAP: 0003_sales.sql — create_invoice, record_payment, void_invoice, KHR rounding,
-- reservations, credit limits, read models and RLS for every role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(78);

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
select test_h.make_user('f0000000-0000-4000-8000-000000000007', 'sales');  -- a second salesperson

-- Rate, products with stock, customers.
insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4100)
  on conflict (rate_date) do update set khr_per_usd = 4100;

insert into public.products (id, sku, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values
  ('f3000000-0000-4000-8000-00000000000a', 'T-CEM',  'Test Cement Sales', 'cement',     'bag', 560,  4.7, 4.7, 50),
  ('f3000000-0000-4000-8000-00000000000b', 'T-SAND', 'Test Sand Sales',   'aggregates', 'm3',  1400, 9.5, 9.5, 1500);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type) values
  ('f3000000-0000-4000-8000-00000000000a', 100, 'opening', 4.7, 'adjustment'),
  ('f3000000-0000-4000-8000-00000000000b', 10,  'opening', 9.5, 'adjustment');

insert into public.customers (id, name, credit_limit_cents, allow_over_limit) values
  ('f6000000-0000-4000-8000-0000000000c1', 'Limit 1000',        100000, false),
  ('f6000000-0000-4000-8000-0000000000c2', 'No Limit',          null,   false),
  ('f6000000-0000-4000-8000-0000000000c3', 'Limit 100 Allowed', 10000,  true);

-- Invoice payload builder: lines are [product suffix, qty, unit price] triples.
create function test_h.invoice(p_id text, p_customer text, p_currency text, p_lines jsonb,
                               p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'id', 'f7000000-0000-4000-8000-0000000000' || p_id,
    'customer_id', 'f6000000-0000-4000-8000-0000000000' || p_customer,
    'currency', p_currency,
    'lines', (select jsonb_agg(jsonb_build_object(
                'id', gen_random_uuid(),
                'product_id', 'f3000000-0000-4000-8000-00000000000' || (l ->> 0),
                'qty', l -> 1, 'unit_price_minor', l -> 2))
              from jsonb_array_elements(p_lines) l)
  ) || p_extra;
$$;
create function test_h.pay(p_currency text, p_amount bigint, p_method text default 'cash')
returns jsonb language sql as $$
  select jsonb_build_object('id', gen_random_uuid(), 'method', p_method,
                            'currency', p_currency, 'amount_minor', p_amount);
$$;
create table test_h.results (name text primary key, result jsonb);
grant all on test_h.results to authenticated;

-- ===========================================================================
-- create_invoice: USD, partial payment, reservation
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales

insert into test_h.results
select 'usd', public.create_invoice('f8000000-0000-4000-8000-000000000001',
  test_h.invoice('01', 'c1', 'USD', '[["a", 10, 560]]',
    jsonb_build_object('discount_minor', 100, 'expected_total_minor', 5500,
                       'payments', jsonb_build_array(test_h.pay('USD', 2000)))));

select matches((select result ->> 'number' from test_h.results where name = 'usd'), '^INV-[0-9]+$',
               'invoice gets a short server number (D8)');
select is((select result ->> 'status' from test_h.results where name = 'usd'), 'partial',
          'part payment makes the invoice partial');
select is((select row(subtotal_minor, discount_minor, rounding_minor, total_minor, total_base_cents, fx_rate)::text
             from public.invoices where id = 'f7000000-0000-4000-8000-000000000001'),
          '(5600,100,0,5500,5500,4100.0000)', 'USD totals and the rate in force are stored');
select is((select due_date - invoice_date from public.invoices where id = 'f7000000-0000-4000-8000-000000000001'),
          0, 'terms are optional: the default is due on receipt');
select is((select row(on_hand, reserved, available)::text from public.product_stock
            where id = 'f3000000-0000-4000-8000-00000000000a'),
          '(100.000,10.000,90.000)', 'saving reserves stock; on hand is unchanged (FR-S6)');
select is((select unit_cost_snapshot from public.invoice_line_details
            where invoice_id = 'f7000000-0000-4000-8000-000000000001'),
          4.7::numeric(14,4), 'line keeps the average cost at save time; sales sees it (D6)');
select throws_ok($$ select unit_cost_snapshot from public.invoice_lines $$, '42501', null,
                 'cost snapshot is not selectable on the base table');

select is(public.create_invoice('f8000000-0000-4000-8000-000000000001',
            test_h.invoice('01', 'c1', 'USD', '[["a", 10, 560]]')) ->> 'number',
          (select result ->> 'number' from test_h.results where name = 'usd'),
          'replay with the same idempotency key returns the same invoice');
select is((select count(*)::int from public.invoices), 1, 'replay did not create a second invoice');

-- ===========================================================================
-- create_invoice: KHR rounding to ៛100 and a mixed payment (FR-I5, D3)
-- 3 × 23,000 + 2.5 × 57,400 = 212,500; − 1,250 discount = 211,250 → ៛211,300 (+50)
-- ===========================================================================
insert into test_h.results
select 'khr', public.create_invoice('f8000000-0000-4000-8000-000000000002',
  test_h.invoice('02', 'c2', 'KHR', '[["a", 3, 23000], ["b", 2.5, 57400]]',
    jsonb_build_object('discount_minor', 1250, 'expected_total_minor', 211300, 'terms', 'days_30',
                       'payments', jsonb_build_array(test_h.pay('USD', 2000), test_h.pay('KHR', 50000, 'bank_transfer')))));

select is((select row(subtotal_minor, discount_minor, rounding_minor, total_minor, total_base_cents)::text
             from public.invoices where id = 'f7000000-0000-4000-8000-000000000002'),
          '(212500,1250,50,211300,5154)', 'KHR total rounds half up to ៛100; rounding stored separately');
select is((select due_date - invoice_date from public.invoices where id = 'f7000000-0000-4000-8000-000000000002'),
          30, 'terms given on the invoice set the due date');
select is((select (substring(result ->> 'number' from 5))::int from test_h.results where name = 'khr'),
          (select (substring(result ->> 'number' from 5))::int + 1 from test_h.results where name = 'usd'),
          'numbers are sequential');
select is((select row(amount_minor, base_cents, amount_in_invoice_currency_minor)::text from public.payments
            where invoice_id = 'f7000000-0000-4000-8000-000000000002' and currency = 'USD'),
          '(2000,2000,82000)', '$20.00 on a riel invoice counts as ៛82,000');
select is((select row(amount_minor, base_cents, amount_in_invoice_currency_minor, method)::text from public.payments
            where invoice_id = 'f7000000-0000-4000-8000-000000000002' and currency = 'KHR'),
          '(50000,1220,50000,bank_transfer)', 'riel part keeps its own currency and USD value');
select is((select row(paid_minor, balance_minor, balance_base_cents, status)::text from public.invoice_balances
            where invoice_id = 'f7000000-0000-4000-8000-000000000002'),
          '(132000,79300,1934,partial)', 'balance in invoice currency and in USD');

-- validation
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000011',
  test_h.invoice('11', 'c2', 'KHR', '[["a", 1, 23050]]')) $$,
  '22023', 'khr_price_step', 'riel unit prices step by ៛100');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000012',
  test_h.invoice('12', 'c2', 'KHR', '[["a", 1, 23000]]',
    jsonb_build_object('payments', jsonb_build_array(test_h.pay('KHR', 10050))))) $$,
  '22023', 'khr_amount_step', 'riel payments step by ៛100');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000013',
  test_h.invoice('13', 'c2', 'USD', '[["a", 1, 560]]', '{"expected_total_minor": 561}')) $$,
  '22023', 'total_mismatch', 'the total shown to the customer must match the server total');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000014',
  test_h.invoice('14', 'c2', 'USD', '[]')) $$,
  '22023', 'no_lines', 'an invoice needs at least one line (FR-I7)');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000015',
  test_h.invoice('15', 'c2', 'USD', '[["a", 0, 560]]')) $$,
  '22023', 'invalid_line', 'quantity must be above zero');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000016',
  test_h.invoice('16', 'c2', 'USD', '[["a", 1, 560]]', '{"discount_minor": 561}')) $$,
  '22023', 'invalid_discount', 'discount cannot exceed the subtotal');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000017',
  test_h.invoice('17', 'c2', 'USD', '[["a", 1, 560]]',
    jsonb_build_object('invoice_date', public.business_today() + 1))) $$,
  '22023', 'invalid_date', 'no future-dated invoices');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000018',
  test_h.invoice('18', 'c2', 'USD', '[["a", 1, 560]]', '{"terms": "pay_in_advance"}')) $$,
  '22023', 'invalid_terms', 'only customer terms are allowed (FR-I1)');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000019',
  test_h.invoice('19', 'c2', 'USD', '[["a", 1, 560]]',
    jsonb_build_object('invoice_date', public.business_today() - 4000))) $$,
  '22023', 'no_exchange_rate', 'an invoice needs a rate in force on its date');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-00000000001a',
  test_h.invoice('1a', 'c2', 'USD', '[["a", 1, 560]]',
    jsonb_build_object('payments', jsonb_build_array(test_h.pay('USD', 600))))) $$,
  '22023', 'overpayment', 'cannot pay more than the total');
select is((select count(*)::int from public.invoices), 2, 'rejected invoices leave nothing behind');

-- paid in full at creation
select is(public.create_invoice('f8000000-0000-4000-8000-000000000003',
            test_h.invoice('03', 'c2', 'USD', '[["b", 1, 1400]]',
              jsonb_build_object('payments', jsonb_build_array(test_h.pay('USD', 1400))))) ->> 'status',
          'paid', 'paid in full when saved');

-- ===========================================================================
-- Credit limit (FR-C5, D7). Customer c1: limit $1,000, owes $35 from the first invoice.
-- ===========================================================================
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000021',
  test_h.invoice('21', 'c1', 'USD', '[["a", 80, 1300]]')) $$,
  '22023', 'credit_limit_exceeded', 'sales cannot save above the credit limit');
select is(public.create_invoice('f8000000-0000-4000-8000-000000000004',
            test_h.invoice('04', 'c1', 'USD', '[["a", 80, 1300]]',
              jsonb_build_object('payments', jsonb_build_array(test_h.pay('USD', 10000))))) -> 'credit_warning',
          'null'::jsonb, 'paying part now keeps the customer within the limit');
select is((select balance_base_cents from public.customer_balances
            where customer_id = 'f6000000-0000-4000-8000-0000000000c1'),
          97500::bigint, 'customer balance = sum of unpaid balances in USD (FR-C4)');

select is(public.create_invoice('f8000000-0000-4000-8000-000000000005',
            test_h.invoice('05', 'c3', 'USD', '[["b", 1, 20000]]')) #>> '{credit_warning,over_base_cents}',
          '10000', 'sales may go over when the customer allows it; the warning is returned');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select is(public.create_invoice('f8000000-0000-4000-8000-000000000006',
            test_h.invoice('06', 'c1', 'USD', '[["a", 5, 1000]]')) #>> '{credit_warning,over_base_cents}',
          '2500', 'office can save above the limit and gets the warning');
select ok((select over_credit_limit from public.invoices where id = 'f7000000-0000-4000-8000-000000000006'),
          'the invoice records that it went over the limit');
select is((select count(*)::int from public.invoices), 6, 'office reads every invoice');

-- ===========================================================================
-- Stock availability (FR-S6). Cement: 100 on hand, 98 reserved, 2 available.
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select is((select available from public.product_stock where id = 'f3000000-0000-4000-8000-00000000000a'),
          2::numeric(14,3), 'available = on hand - reserved');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000031',
  test_h.invoice('31', 'c2', 'USD', '[["a", 3, 560]]')) $$,
  '22023', 'insufficient_available', 'sales cannot sell more than is available by default');
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000032',
  test_h.invoice('32', 'c2', 'USD', '[["a", 2, 560], ["a", 1, 560]]')) $$,
  '22023', 'insufficient_available', 'two lines of the same product are added up');

-- The owner has no exception: only a product marked "sell before stock" goes below zero (0010).
reset role;
update public.products set allow_sell_without_stock = true where id = 'f3000000-0000-4000-8000-00000000000a';
select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select lives_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000007',
  test_h.invoice('07', 'c2', 'USD', '[["a", 3, 560]]')) $$,
  'a "sell before stock" product can be sold beyond available stock (back-to-back orders)');
select is((select available from public.product_stock where id = 'f3000000-0000-4000-8000-00000000000a'),
          -1::numeric(14,3), 'available can go negative for it');
reset role;
update public.products set allow_sell_without_stock = false where id = 'f3000000-0000-4000-8000-00000000000a';

reset role;
update public.app_settings set allow_negative_available = true;
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select lives_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000008',
  test_h.invoice('08', 'c2', 'USD', '[["a", 1, 560]]')) $$,
  'sales can too once the owner switches on allow_negative_available');
reset role;
update public.app_settings set allow_negative_available = false;

-- ===========================================================================
-- record_payment
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales (creator of invoice 01)
-- balance $35.00 = ៛143,500 at 4100
select is(public.record_payment('f9000000-0000-4000-8000-000000000001',
            'f7000000-0000-4000-8000-000000000001',
            jsonb_build_array(test_h.pay('KHR', 143500, 'mobile_payment'))) ->> 'status',
          'paid', 'riel payment settles a dollar invoice');
select is(public.record_payment('f9000000-0000-4000-8000-000000000001',
            'f7000000-0000-4000-8000-000000000001',
            jsonb_build_array(test_h.pay('KHR', 143500))) ->> 'balance_minor',
          '0', 'record_payment replay returns the stored result');
select is((select count(*)::int from public.payments where invoice_id = 'f7000000-0000-4000-8000-000000000001'),
          2, 'replay did not add another payment');
select is((select status::text from public.invoices where id = 'f7000000-0000-4000-8000-000000000001'),
          'paid', 'invoice status is recomputed');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-000000000002',
  'f7000000-0000-4000-8000-000000000001', jsonb_build_array(test_h.pay('USD', 100))) $$,
  '22023', 'overpayment', 'a paid invoice takes no more money');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-000000000003',
  'f7000000-0000-4000-8000-000000000002', '[]'::jsonb) $$,
  '22023', 'invalid_payment', 'a payment needs at least one amount');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-000000000004',
  'f7000000-0000-4000-8000-000000000002', jsonb_build_array(test_h.pay('KHR', 79350))) $$,
  '22023', 'khr_amount_step', 'riel payments step by ៛100');
-- ៛79,300 balance; $19.35 = ៛79,335 → ៛79,300
select is(public.record_payment('f9000000-0000-4000-8000-000000000005',
            'f7000000-0000-4000-8000-000000000002',
            jsonb_build_array(test_h.pay('USD', 1935))) ->> 'balance_minor',
          '0', 'dollars on a riel invoice are rounded to ៛100');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-000000000006',
  'f7000000-0000-4000-8000-000000000006', jsonb_build_array(test_h.pay('USD', 100))) $$,
  '42501', 'forbidden', 'sales cannot take payment on someone else''s invoice');

-- ===========================================================================
-- RLS per role
-- ===========================================================================
select is((select count(*)::int from public.invoices), 6, 'sales reads only their own invoices');

select test_h.login('f0000000-0000-4000-8000-000000000007');  -- the other salesperson
select is((select count(*)::int from public.invoices), 0, 'another salesperson sees none of them');
select is((select count(*)::int from public.invoice_line_details), 0, 'nor their lines');
select is((select count(*)::int from public.payments), 0, 'nor their payments');
select is((select balance_base_cents from public.customer_balances
            where customer_id = 'f6000000-0000-4000-8000-0000000000c1'),
          99000::bigint, 'but sees every customer''s balance for the credit check');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-000000000007',
  'f7000000-0000-4000-8000-000000000004', jsonb_build_array(test_h.pay('USD', 100))) $$,
  '42501', 'forbidden', 'and cannot take payment on them');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000041',
  test_h.invoice('41', 'c2', 'USD', '[["b", 1, 1400]]')) $$,
  '42501', 'forbidden', 'warehouse cannot create invoices');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-000000000008',
  'f7000000-0000-4000-8000-000000000004', jsonb_build_array(test_h.pay('USD', 100))) $$,
  '42501', 'forbidden', 'warehouse cannot record payments');
select is((select count(*)::int from public.invoices) + (select count(*)::int from public.invoice_lines)
          + (select count(*)::int from public.payments) + (select count(*)::int from public.invoice_line_details)
          + (select count(*)::int from public.invoice_summaries) + (select count(*)::int from public.customer_balances),
          0, 'warehouse reads no sales data');

select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.create_invoice('f8000000-0000-4000-8000-000000000042',
  test_h.invoice('42', 'c2', 'USD', '[["b", 1, 1400]]')) $$,
  '42501', 'forbidden', 'driver cannot create invoices');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-000000000009',
  'f7000000-0000-4000-8000-000000000004', jsonb_build_array(test_h.pay('USD', 100))) $$,
  '42501', 'forbidden', 'driver cannot record payments');
select is((select count(*)::int from public.invoices) + (select count(*)::int from public.invoice_lines)
          + (select count(*)::int from public.payments) + (select count(*)::int from public.invoice_line_details)
          + (select count(*)::int from public.invoice_summaries) + (select count(*)::int from public.customer_balances),
          0, 'driver reads no sales data before trips exist');

-- a user whose cost access was switched off
reset role;
update public.profiles set can_see_costs = false where id = 'f0000000-0000-4000-8000-000000000002';
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office without costs
select is((select count(*)::int from public.invoice_line_details where unit_cost_snapshot is not null), 0,
          'cost snapshot is hidden from users without can_see_costs');
select ok((select count(*) from public.invoice_line_details) > 0, 'the lines themselves are still visible');

-- ===========================================================================
-- void_invoice
-- ===========================================================================
select throws_ok($$ select public.void_invoice('fa000000-0000-4000-8000-000000000001',
  'f7000000-0000-4000-8000-000000000006', 'wrong customer') $$,
  '42501', 'forbidden', 'office cannot void');
select test_h.login('f0000000-0000-4000-8000-000000000003');
select throws_ok($$ select public.void_invoice('fa000000-0000-4000-8000-000000000002',
  'f7000000-0000-4000-8000-000000000006', 'wrong customer') $$,
  '42501', 'forbidden', 'sales cannot void');
select test_h.login('f0000000-0000-4000-8000-000000000004');
select throws_ok($$ select public.void_invoice('fa000000-0000-4000-8000-000000000003',
  'f7000000-0000-4000-8000-000000000006', 'wrong customer') $$,
  '42501', 'forbidden', 'warehouse cannot void');
select test_h.login('f0000000-0000-4000-8000-000000000005');
select throws_ok($$ select public.void_invoice('fa000000-0000-4000-8000-000000000004',
  'f7000000-0000-4000-8000-000000000006', 'wrong customer') $$,
  '42501', 'forbidden', 'driver cannot void');

select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select throws_ok($$ select public.void_invoice('fa000000-0000-4000-8000-000000000005',
  'f7000000-0000-4000-8000-000000000006', '  ') $$,
  '22023', 'reason_required', 'voiding needs a reason');
select throws_ok($$ select public.void_invoice('fa000000-0000-4000-8000-000000000006',
  'f7000000-0000-4000-8000-000000000004', 'mistake') $$,
  '22023', 'invoice_has_payments', 'an invoice with payments cannot be voided');
select is(public.void_invoice('fa000000-0000-4000-8000-000000000007',
            'f7000000-0000-4000-8000-000000000006', 'wrong customer') ->> 'status',
          'void', 'owner voids an unpaid invoice');
select is((select row(status, void_reason)::text from public.invoices
            where id = 'f7000000-0000-4000-8000-000000000006'),
          '(void,"wrong customer")', 'void status and reason are stored');
-- cement: 100 on hand; reserved 10+3+80+3+1 = 97 after releasing the 5 of the voided invoice
select is((select row(on_hand, reserved)::text from public.product_stock
            where id = 'f3000000-0000-4000-8000-00000000000a'),
          '(100.000,97.000)', 'voiding releases the reservation');
select is((select balance_base_cents from public.customer_balances
            where customer_id = 'f6000000-0000-4000-8000-0000000000c1'),
          94000::bigint, 'a void invoice no longer counts towards the customer balance');
select throws_ok($$ select public.record_payment('f9000000-0000-4000-8000-00000000000a',
  'f7000000-0000-4000-8000-000000000006', jsonb_build_array(test_h.pay('USD', 100))) $$,
  '22023', 'invoice_void', 'a void invoice takes no payment');
select throws_ok($$ select public.void_invoice('fa000000-0000-4000-8000-000000000008',
  'f7000000-0000-4000-8000-000000000006', 'again') $$,
  '22023', 'invoice_void', 'cannot void twice');

-- audit and append-only
select ok((select count(*) from public.audit_log
            where table_name = 'invoices' and row_id = 'f7000000-0000-4000-8000-000000000006'
              and actor = 'f0000000-0000-4000-8000-000000000001' and action = 'update') >= 1,
          'the void is audited with the owner as actor');
select ok((select count(*) from public.audit_log where table_name = 'payments' and action = 'insert') >= 5,
          'payments are audited');
reset role;
select throws_ok($$ update public.payments set amount_minor = 1 $$, 'P0001', null,
                 'payments are append-only');

select * from finish();
rollback;
