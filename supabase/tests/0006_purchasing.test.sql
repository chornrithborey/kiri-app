-- pgTAP: 0006_purchasing.sql — purchase orders, landed cost, weighted average cost on
-- receipt, short deliveries (back-order / close short), supplier payments, RLS per role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(109);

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

insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4100)
  on conflict (rate_date) do update set khr_per_usd = 4100;

insert into public.suppliers (id, name, default_currency) values
  ('f1000000-0000-4000-8000-000000000001', 'Test Supplier PO', 'KHR');
insert into public.suppliers (id, name, active) values
  ('f1000000-0000-4000-8000-000000000002', 'Test Supplier Closed', false);

-- Cement: 100 bags on hand at $4.70. Sand: nothing on hand.
insert into public.products (id, sku, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values
  ('f3000000-0000-4000-8000-00000000000a', 'P-CEM',  'Test Cement PO', 'cement',     'bag', 560,  4.7, 4.7, 50),
  ('f3000000-0000-4000-8000-00000000000b', 'P-SAND', 'Test Sand PO',   'aggregates', 'm3',  1400, 9.5, 9.5, 1500);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type) values
  ('f3000000-0000-4000-8000-00000000000a', 100, 'opening', 4.7, 'adjustment');

-- p_lines: [[line no, product a|b, qty, unit price]]
create function test_h.po(p_id text, p_currency text, p_lines jsonb, p_extra jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object(
    'id', 'fa000000-0000-4000-8000-0000000000' || p_id,
    'supplier_id', 'f1000000-0000-4000-8000-000000000001',
    'terms', 'pay_on_delivery',
    'currency', p_currency,
    'send', true,
    'lines', (select jsonb_agg(jsonb_build_object(
                'id', 'fb000000-0000-4000-8000-00000000' || p_id || '0' || (l ->> 0),
                'product_id', 'f3000000-0000-4000-8000-00000000000' || (l ->> 1),
                'qty', l -> 2, 'unit_price_minor', l -> 3))
              from jsonb_array_elements(p_lines) l)
  ) || p_extra;
$$;
create function test_h.line(p_po text, p_no text, p_qty numeric) returns jsonb language sql as $$
  select jsonb_build_object('po_line_id', 'fb000000-0000-4000-8000-00000000' || p_po || '0' || p_no,
                            'qty_received', p_qty);
$$;
create table test_h.results (name text primary key, result jsonb);
grant all on test_h.results to authenticated;

-- ===========================================================================
-- Formulas (docs/database.md §5.2, §5.3)
-- ===========================================================================
select is(public.landed_unit_cost(19000, 'KHR', 4100, 4200000, 252000), 4.9122,
          'landed unit cost: ៛19,000 + 6% landed at 4,100 = $4.9122');
select is(public.landed_unit_cost(480, 'USD', 4100, 48000, 0), 4.8000, 'no landed costs: the buying price');
select is(public.landed_unit_cost(560, 'USD', 4100, 56000, 2800), 5.8800, 'USD order with 5% landed costs');
select is(public.weighted_avg_cost(100, 4.7, 150, 4.9122), 4.8273, 'weighted average cost');
select is(public.weighted_avg_cost(0, 9.5, 10, 10.3415), 10.3415, 'no stock on hand: the new cost');
select is(public.weighted_avg_cost(-5, 9.5, 10, 10.3415), 10.3415, 'negative stock carries no cost');

-- ===========================================================================
-- create_purchase_order
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]')) $$,
                 '42501', 'forbidden', 'sales cannot create a purchase order');
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]')) $$,
                 '42501', 'forbidden', 'warehouse cannot create a purchase order');
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]')) $$,
                 '42501', 'forbidden', 'a driver cannot create a purchase order');

select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[]')) $$,
                 '22023', 'no_lines', 'a purchase order needs a line');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]',
                   '{"supplier_id":"f1000000-0000-4000-8000-000000000002"}')) $$,
                 'P0002', 'supplier_not_found', 'the supplier must be active');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]',
                   '{"terms":"days_7"}')) $$,
                 '22023', 'invalid_terms', 'supplier terms are limited (FR-PO1)');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'KHR', '[[1,"a",1,19050]]')) $$,
                 '22023', 'khr_price_step', 'riel prices go in steps of 100');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'KHR', '[[1,"a",1,19000]]',
                   '{"landed":[{"kind":"transport","amount_minor":150}]}')) $$,
                 '22023', 'khr_amount_step', 'riel landed costs go in steps of 100');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]',
                   '{"landed":[{"kind":"bribe","amount_minor":100}]}')) $$,
                 '22023', 'invalid_landed', 'unknown landed cost kind');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,0]]',
                   '{"landed":[{"kind":"transport","amount_minor":100}]}')) $$,
                 '22023', 'invalid_landed', 'landed costs need goods value to be spread over');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]',
                   '{"expected_total_minor":999}')) $$,
                 '22023', 'total_mismatch', 'the total the client showed must match');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'USD', '[[1,"a",1,480]]',
                   '{"send":false,"payment":{"id":"fc000000-0000-4000-8000-000000000099","method":"cash","amount_minor":100}}')) $$,
                 '22023', 'payment_needs_send', 'a draft cannot carry a payment');

-- PO 01, riel: 200 bags × ៛19,000 + 10 m³ × ៛40,000 = ៛4,200,000; transport ៛210,000 and
-- unloading ៛42,000 (6%); ៛1,000,000 paid now.
insert into test_h.results
select 'po1', public.create_purchase_order('f9000000-0000-4000-8000-000000000001',
  test_h.po('01', 'KHR', '[[1,"a",200,19000],[2,"b",10,40000]]', jsonb_build_object(
    'expected_total_minor', 4452000,
    'landed', jsonb_build_array(
      jsonb_build_object('kind', 'transport', 'amount_minor', 210000),
      jsonb_build_object('kind', 'unloading', 'amount_minor', 42000),
      jsonb_build_object('kind', 'other', 'amount_minor', 0)),
    'payment', jsonb_build_object('id', 'fc000000-0000-4000-8000-000000000001',
                                  'method', 'cash', 'amount_minor', 1000000))));

select matches((select result ->> 'number' from test_h.results where name = 'po1'), '^PO-[0-9]+$',
               'the server assigns a short PO number');
select is((select result ->> 'status' from test_h.results where name = 'po1'), 'ordered', 'save & send: ordered');
select results_eq(
  $$ select subtotal_minor, landed_minor, rounding_minor, total_minor, payable_minor, total_base_cents, fx_rate
       from public.purchase_orders where id = 'fa000000-0000-4000-8000-000000000001' $$,
  $$ values (4200000::bigint, 252000::bigint, 0::bigint, 4452000::bigint, 4452000::bigint, 108585::bigint, 4100.0000) $$,
  'totals and the rate in force are stored');
select is((select count(*) from public.po_landed_costs where po_id = 'fa000000-0000-4000-8000-000000000001'),
          2::bigint, 'a zero landed cost is not stored');
select results_eq(
  $$ select currency::text, amount_minor, base_cents from public.supplier_payments
      where po_id = 'fa000000-0000-4000-8000-000000000001' $$,
  $$ values ('KHR', 1000000::bigint, 24390::bigint) $$,
  'amount paid now is a supplier payment in the PO currency');
select is(
  (select public.create_purchase_order('f9000000-0000-4000-8000-000000000001',
            test_h.po('01', 'KHR', '[[1,"a",200,19000]]')) ->> 'number'),
  (select result ->> 'number' from test_h.results where name = 'po1'),
  'the same idempotency key returns the stored result');
select throws_ok($$ select public.create_purchase_order(gen_random_uuid(), test_h.po('01', 'KHR', '[[1,"a",200,19000]]')) $$,
                 '22023', 'po_not_draft', 'an order that was sent cannot be saved again');
select is((select stock.on_hand from public.product_stock stock where stock.id = 'f3000000-0000-4000-8000-00000000000a'),
          100.000, 'ordering does not change stock');

-- Riel rounding: 0.333 m³ × ៛40,000 = ៛13,320 → ៛13,300.
insert into test_h.results
select 'po5', public.create_purchase_order(gen_random_uuid(), test_h.po('05', 'KHR', '[[1,"b",0.333,40000]]'));
select results_eq(
  $$ select subtotal_minor, rounding_minor, total_minor from public.purchase_orders
      where id = 'fa000000-0000-4000-8000-000000000005' $$,
  $$ values (13320::bigint, -20::bigint, 13300::bigint) $$,
  'a riel total is rounded to the nearest 100 and the difference kept');

-- ---- drafts: save, save again, send, cancel ------------------------------------------
insert into test_h.results
select 'po3', public.create_purchase_order(gen_random_uuid(),
  test_h.po('03', 'USD', '[[1,"a",10,480]]', '{"send":false}'));
select is((select result ->> 'status' from test_h.results where name = 'po3'), 'draft', 'save as draft');
select lives_ok($$ select public.create_purchase_order(gen_random_uuid(),
  test_h.po('03', 'USD', '[[1,"a",20,480],[2,"b",1,900]]', '{"send":false}')) $$, 'a draft can be saved again');
select results_eq(
  $$ select number, total_minor, (select count(*) from public.po_lines l where l.po_id = po.id)
       from public.purchase_orders po where id = 'fa000000-0000-4000-8000-000000000003' $$,
  $$ select result ->> 'number', 10500::bigint, 2::bigint from test_h.results where name = 'po3' $$,
  'saving a draft again keeps its number and replaces its lines');
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000003',
                   jsonb_build_array(test_h.line('03', '1', 20))) $$,
                 '22023', 'po_not_receivable', 'a draft cannot be received');
select throws_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000003',
                   '{"id":"fc000000-0000-4000-8000-000000000031","method":"cash","amount_minor":100}') $$,
                 '22023', 'po_not_open', 'a draft cannot be paid');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.send_purchase_order('fa000000-0000-4000-8000-000000000003') $$,
                 '42501', 'forbidden', 'warehouse cannot send a purchase order');
select throws_ok($$ select public.cancel_purchase_order('fa000000-0000-4000-8000-000000000003') $$,
                 '42501', 'forbidden', 'warehouse cannot cancel a purchase order');
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select is((select public.send_purchase_order('fa000000-0000-4000-8000-000000000003') ->> 'status'),
          'ordered', 'send: draft → ordered');
select is((select public.send_purchase_order('fa000000-0000-4000-8000-000000000003') ->> 'status'),
          'ordered', 'sending twice changes nothing');
select is((select public.cancel_purchase_order('fa000000-0000-4000-8000-000000000003') ->> 'status'),
          'cancelled', 'an order with nothing received or paid can be cancelled');
select throws_ok($$ select public.send_purchase_order('fa000000-0000-4000-8000-000000000003') $$,
                 '22023', 'po_cancelled', 'a cancelled order cannot be sent');
select throws_ok($$ select public.cancel_purchase_order('fa000000-0000-4000-8000-000000000001') $$,
                 '22023', 'po_cannot_cancel', 'an order with a payment cannot be cancelled');

-- ===========================================================================
-- receive_goods: riel order with transport cost (the phase's "done when")
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   jsonb_build_array(test_h.line('01', '1', 1))) $$,
                 '42501', 'forbidden', 'sales cannot receive goods');
select test_h.login('f0000000-0000-4000-8000-000000000005');  -- driver
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   jsonb_build_array(test_h.line('01', '1', 1))) $$,
                 '42501', 'forbidden', 'a driver cannot receive goods');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   jsonb_build_array(test_h.line('05', '1', 1))) $$,
                 '22023', 'invalid_line', 'a line of another order is refused');
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   jsonb_build_array(test_h.line('01', '1', -1))) $$,
                 '22023', 'invalid_line', 'a negative quantity is refused');
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   jsonb_build_array(test_h.line('01', '1', 0))) $$,
                 '22023', 'nothing_received', 'a receipt needs a quantity');

-- Cement 150 of 200 (short 50), sand all 10. No choice given: back-order (D5 default).
insert into test_h.results
select 'r1', public.receive_goods('f9000000-0000-4000-8000-000000000011', 'fa000000-0000-4000-8000-000000000001',
  jsonb_build_array(test_h.line('01', '1', 150), test_h.line('01', '2', 10)),
  null, 'fd000000-0000-4000-8000-000000000001');

select is((select result ->> 'status' from test_h.results where name = 'r1'), 'partially_received',
          'a short receipt leaves the order partially received');
select is((select result ->> 'short_action' from test_h.results where name = 'r1'), 'backorder',
          'back-order is the default for a short delivery');

reset role;
select results_eq(
  $$ select p.sku, p.avg_cost, p.last_buy_cost from public.products p
      where p.id in ('f3000000-0000-4000-8000-00000000000a', 'f3000000-0000-4000-8000-00000000000b')
      order by p.sku $$,
  $$ values ('P-CEM', 4.8273, 4.6341), ('P-SAND', 10.3415, 9.7561) $$,
  'average cost is weighted with the landed cost; last buying price is the price paid');
select results_eq(
  $$ select sm.qty, sm.reason::text, sm.unit_cost, sm.ref_type from public.stock_movements sm
      where sm.ref_id = 'fd000000-0000-4000-8000-000000000001' order by sm.qty $$,
  $$ values (10.000, 'purchase', 10.3415, 'receipt'), (150.000, 'purchase', 4.9122, 'receipt') $$,
  'stock comes in at the landed unit cost');
select results_eq(
  $$ select rl.qty_received, rl.short_qty, rl.landed_unit_cost from public.receipt_lines rl
      where rl.receipt_id = 'fd000000-0000-4000-8000-000000000001' order by rl.qty_received $$,
  $$ values (10.000, 0.000, 10.3415), (150.000, 50.000, 4.9122) $$,
  'the receipt records what came and what is short');
select results_eq(
  $$ select status::text, short_action::text, payable_minor from public.purchase_orders
      where id = 'fa000000-0000-4000-8000-000000000001' $$,
  $$ values ('partially_received', 'backorder', 4452000::bigint) $$,
  'back-ordered goods are still owed for');
select is((select short_action::text from public.goods_receipts where id = 'fd000000-0000-4000-8000-000000000001'),
          'backorder', 'the choice is recorded on the receipt');

select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select is((select stock.on_hand from public.product_stock stock where stock.id = 'f3000000-0000-4000-8000-00000000000a'),
          250.000, 'on hand went up by what was received');
select is(
  (select public.receive_goods('f9000000-0000-4000-8000-000000000011', 'fa000000-0000-4000-8000-000000000001',
            jsonb_build_array(test_h.line('01', '1', 150))) ->> 'receipt_id'),
  'fd000000-0000-4000-8000-000000000001', 'the same idempotency key returns the stored receipt');
select is((select stock.on_hand from public.product_stock stock where stock.id = 'f3000000-0000-4000-8000-00000000000a'),
          250.000, 'a repeated receipt does not add stock twice');

-- The back-order arrives with 5 extra bags: 55 of the 50 expected.
insert into test_h.results
select 'r2', public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
  jsonb_build_array(test_h.line('01', '1', 55)));
select is((select result ->> 'status' from test_h.results where name = 'r2'), 'received', 'everything arrived: received');
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   jsonb_build_array(test_h.line('01', '1', 1))) $$,
                 '22023', 'po_not_receivable', 'a received order takes no more receipts');

reset role;
select is((select p.avg_cost from public.products p where p.id = 'f3000000-0000-4000-8000-00000000000a'),
          4.8426, 'the second receipt averages over the stock then on hand');
select results_eq(
  $$ select l.qty_ordered, l.qty_received, l.qty_cancelled from public.po_lines l
      where l.id = 'fb000000-0000-4000-8000-000000000101' $$,
  $$ values (200.000, 205.000, 0.000) $$,
  'extra units are counted on the line');
select is((select payable_minor from public.purchase_orders where id = 'fa000000-0000-4000-8000-000000000001'),
          4547000::bigint, 'extra units are owed for: 205 × ៛19,000 + ៛400,000 + ៛252,000');

-- ===========================================================================
-- Close short (decision D5)
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select public.create_purchase_order(gen_random_uuid(), test_h.po('02', 'USD', '[[1,"a",100,480]]'));
insert into test_h.results
select 'r3', public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000002',
  jsonb_build_array(test_h.line('02', '1', 60)), 'close_short');
select is((select result ->> 'status' from test_h.results where name = 'r3'), 'closed_short', 'close short closes the order');
select results_eq(
  $$ select po.status::text, po.short_action::text, po.total_minor, po.payable_minor,
            (select l.qty_cancelled from public.po_lines l where l.po_id = po.id)
       from public.purchase_orders po where po.id = 'fa000000-0000-4000-8000-000000000002' $$,
  $$ values ('closed_short', 'close_short', 48000::bigint, 28800::bigint, 40.000) $$,
  'the missing quantity is cancelled and the amount owed is reduced');
select throws_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000002',
                   '{"id":"fc000000-0000-4000-8000-000000000021","method":"cash","amount_minor":28801}') $$,
                 '22023', 'overpayment', 'a supplier cannot be paid more than is owed');

-- A back-order that will not come any more is closed with an empty receipt.
select public.create_purchase_order(gen_random_uuid(), test_h.po('04', 'USD', '[[1,"a",10,480],[2,"b",2,900]]'));
select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000004',
  jsonb_build_array(test_h.line('04', '1', 10)), 'backorder');
select is((select status::text from public.purchase_orders where id = 'fa000000-0000-4000-8000-000000000004'),
          'partially_received', 'sand is back-ordered');
select is(
  (select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000004', '[]', 'close_short') ->> 'status'),
  'closed_short', 'an empty receipt with close short closes the back-order');
select is((select payable_minor from public.purchase_orders where id = 'fa000000-0000-4000-8000-000000000004'),
          4800::bigint, 'only the cement is owed for');

-- The owner changes the default to close short.
reset role;
update public.app_settings set default_short_action = 'close_short';
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select public.create_purchase_order(gen_random_uuid(), test_h.po('06', 'USD', '[[1,"b",4,900]]'));
select is(
  (select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000006',
            jsonb_build_array(test_h.line('06', '1', 3))) ->> 'status'),
  'closed_short', 'the default for short deliveries comes from the settings');
reset role;
update public.app_settings set default_short_action = 'backorder';

-- ===========================================================================
-- pay_supplier
-- ===========================================================================
select test_h.login('f0000000-0000-4000-8000-000000000004');  -- warehouse
select throws_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   '{"id":"fc000000-0000-4000-8000-000000000011","method":"cash","amount_minor":500000}') $$,
                 '42501', 'forbidden', 'warehouse cannot pay a supplier');
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select throws_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   '{"id":"fc000000-0000-4000-8000-000000000011","method":"cash","amount_minor":500000}') $$,
                 '42501', 'forbidden', 'sales cannot pay a supplier');

select test_h.login('f0000000-0000-4000-8000-000000000001');  -- owner
select throws_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   '{"id":"fc000000-0000-4000-8000-000000000011","method":"cash","amount_minor":500050}') $$,
                 '22023', 'khr_amount_step', 'riel payments go in steps of 100');
select throws_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   '{"id":"fc000000-0000-4000-8000-000000000011","method":"cash","amount_minor":0}') $$,
                 '22023', 'invalid_payment', 'a payment needs an amount');
insert into test_h.results
select 'pay1', public.pay_supplier('f9000000-0000-4000-8000-000000000021', 'fa000000-0000-4000-8000-000000000001',
  '{"id":"fc000000-0000-4000-8000-000000000011","method":"bank_transfer","amount_minor":500000}');
select is((select (result ->> 'owed_minor')::bigint from test_h.results where name = 'pay1'),
          3047000::bigint, 'a part payment leaves the rest owed');
select is(
  (select (public.pay_supplier('f9000000-0000-4000-8000-000000000021', 'fa000000-0000-4000-8000-000000000001',
            '{"id":"fc000000-0000-4000-8000-000000000012","method":"cash","amount_minor":100000}') ->> 'paid_minor')::bigint),
  1500000::bigint, 'the same idempotency key does not pay twice');
select throws_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   '{"id":"fc000000-0000-4000-8000-000000000013","method":"cash","amount_minor":3047100}') $$,
                 '22023', 'overpayment', 'paying more than is owed is refused');
select lives_ok($$ select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
                   '{"id":"fc000000-0000-4000-8000-000000000013","method":"cash","amount_minor":3047000}') $$,
                'the rest can be paid in full');

-- ===========================================================================
-- Who sees what (RLS and the po_list read model)
-- ===========================================================================
-- owner
select is((select count(*) from public.purchase_orders), 6::bigint, 'owner reads purchase orders');
select is((select count(*) from public.po_lines) > 0, true, 'owner reads purchase order lines');
select is((select count(*) from public.po_landed_costs), 2::bigint, 'owner reads landed costs');
select is((select count(*) from public.goods_receipts) > 0, true, 'owner reads goods receipts');
select is((select count(*) from public.receipt_lines) > 0, true, 'owner reads receipt lines');
select is((select count(*) from public.supplier_payments), 3::bigint, 'owner reads supplier payments');
select results_eq(
  $$ select status::text, total_minor, payable_minor, paid_minor, owed_minor, owed_base_cents,
            jsonb_array_length(lines), jsonb_array_length(landed), jsonb_array_length(payments),
            jsonb_array_length(receipts)
       from public.po_list where id = 'fa000000-0000-4000-8000-000000000001' $$,
  $$ values ('received', 4452000::bigint, 4547000::bigint, 4547000::bigint, 0::bigint, 0::bigint, 2, 2, 3, 2) $$,
  'po_list gives the owner the order with its amounts, lines, payments and receipts');
select is(
  (select (lines -> 0 ->> 'landed_unit_cost')::numeric from public.po_list
    where id = 'fa000000-0000-4000-8000-000000000001'),
  4.9122, 'po_list shows the landed unit cost of a line');
select is((select owed_base_cents from public.po_list where id = 'fa000000-0000-4000-8000-000000000002'),
          28800::bigint, 'po_list shows what is owed in USD');
select is((select owed_minor from public.po_list where id = 'fa000000-0000-4000-8000-000000000003'),
          0::bigint, 'a cancelled order owes nothing');

-- office
select test_h.login('f0000000-0000-4000-8000-000000000002');
select is((select count(*) from public.purchase_orders), 6::bigint, 'office reads purchase orders');
select is((select count(*) from public.supplier_payments), 3::bigint, 'office reads supplier payments');
select is((select count(*) from public.po_list), 6::bigint, 'office reads every order in po_list');

-- warehouse: what to receive, no amounts, no drafts or cancelled orders
select test_h.login('f0000000-0000-4000-8000-000000000004');
select is((select count(*) from public.purchase_orders), 0::bigint, 'warehouse cannot read the purchase_orders table');
select is((select count(*) from public.po_lines), 0::bigint, 'warehouse cannot read po_lines');
select is((select count(*) from public.po_landed_costs), 0::bigint, 'warehouse cannot read landed costs');
select is((select count(*) from public.goods_receipts), 0::bigint, 'warehouse cannot read the goods_receipts table');
select is((select count(*) from public.receipt_lines), 0::bigint, 'warehouse cannot read receipt_lines');
select is((select count(*) from public.supplier_payments), 0::bigint, 'warehouse cannot read supplier payments');
select is((select count(*) from public.po_list), 5::bigint, 'warehouse sees orders to receive, not the cancelled one');
select results_eq(
  $$ select total_minor, payable_minor, paid_minor, owed_minor, owed_base_cents, landed, payments,
            lines -> 0 -> 'unit_price_minor', lines -> 0 -> 'landed_unit_cost',
            (lines -> 0 ->> 'qty_received')::numeric, jsonb_array_length(receipts)
       from public.po_list where id = 'fa000000-0000-4000-8000-000000000001' $$,
  $$ values (null::bigint, null::bigint, null::bigint, null::bigint, null::bigint, null::jsonb, null::jsonb,
             'null'::jsonb, 'null'::jsonb, 205.000, 2) $$,
  'warehouse sees quantities and receipts but no amounts');

-- sales, driver, anon
select test_h.login('f0000000-0000-4000-8000-000000000003');
select is((select count(*) from public.purchase_orders) + (select count(*) from public.po_lines)
        + (select count(*) from public.po_landed_costs) + (select count(*) from public.goods_receipts)
        + (select count(*) from public.receipt_lines) + (select count(*) from public.supplier_payments)
        + (select count(*) from public.po_list), 0::bigint, 'sales read nothing of purchasing');
select test_h.login('f0000000-0000-4000-8000-000000000005');
select is((select count(*) from public.purchase_orders) + (select count(*) from public.po_lines)
        + (select count(*) from public.po_landed_costs) + (select count(*) from public.goods_receipts)
        + (select count(*) from public.receipt_lines) + (select count(*) from public.supplier_payments)
        + (select count(*) from public.po_list), 0::bigint, 'drivers read nothing of purchasing');
select throws_ok($$ insert into public.purchase_orders (number, supplier_id, fx_rate, subtotal_minor, total_minor,
                      total_base_cents, payable_minor)
                    values ('PO-X', 'f1000000-0000-4000-8000-000000000001', 4100, 0, 0, 0, 0) $$,
                 '42501', null, 'nobody inserts purchase orders directly');
select test_h.login('f0000000-0000-4000-8000-000000000001');
select throws_ok($$ update public.po_lines set qty_received = 0 $$, '42501', null, 'not even the owner edits lines directly');
select throws_ok($$ delete from public.supplier_payments $$, '42501', null, 'payments cannot be deleted directly');

set local role anon;
select throws_ok($$ select count(*) from public.purchase_orders $$, '42501', null, 'anon cannot read purchase orders');
select throws_ok($$ select count(*) from public.po_list $$, '42501', null, 'anon cannot read po_list');
select throws_ok($$ select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001', '[]') $$,
                 '42501', null, 'anon cannot call receive_goods');
reset role;

-- ===========================================================================
-- Append-only and audit
-- ===========================================================================
select throws_ok($$ update public.supplier_payments set amount_minor = 1 $$, null, 'supplier_payments is append-only',
                 'supplier payments are append-only');
select throws_ok($$ delete from public.goods_receipts $$, null, 'goods_receipts is append-only',
                 'goods receipts are append-only');
select is((select count(*) from public.audit_log a where a.table_name = 'purchase_orders' and a.action = 'insert'
            and a.row_id = 'fa000000-0000-4000-8000-000000000001'), 1::bigint, 'creating an order is audited');
select is((select count(*) > 0 from public.audit_log a where a.table_name = 'goods_receipts'
            and a.row_id = 'fd000000-0000-4000-8000-000000000001'
            and a.actor = 'f0000000-0000-4000-8000-000000000004'), true, 'a receipt is audited with who received it');
select is((select count(*) > 0 from public.audit_log a where a.table_name = 'products' and a.action = 'update'
            and a.row_id = 'f3000000-0000-4000-8000-00000000000a'
            and (a.new_data ->> 'avg_cost')::numeric = 4.8273), true, 'the average cost change is audited');
select is((select count(*) from public.audit_log a where a.table_name = 'supplier_payments'
            and a.row_id = 'fc000000-0000-4000-8000-000000000011'), 1::bigint, 'a supplier payment is audited');

select * from finish();
rollback;
