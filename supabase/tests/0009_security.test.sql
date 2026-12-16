-- pgTAP: security suite (Phase 6, NFR-3). Two parts:
--   1. Catalog checks over the whole public schema, so a later migration that forgets RLS,
--      leaves a grant for signed-out callers or adds an unsafe function fails here.
--   2. What each role can actually read, table by table and view by view, against
--      docs/database.md §8.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

create schema test_h;
grant usage on schema test_h to authenticated, anon;

-- ===========================================================================
-- 1. Catalog
-- ===========================================================================
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  '', 'row level security is on for every table');

select is(
  (select coalesce(string_agg(distinct g.table_name, ', '), '')
     from information_schema.role_table_grants g
    where g.table_schema = 'public' and g.grantee in ('anon', 'PUBLIC')),
  '', 'signed-out callers have no privilege on any table or view');

select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')),
  '', 'signed-out callers can execute no function');

select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) x where x = 'search_path=public')),
  '', 'every security definer function pins search_path to public');

-- Signed-in users write through RPCs. These are the only direct table writes (single-table
-- master data, each limited by a policy): the owner's settings, suppliers and trucks.
select is(
  (select coalesce(string_agg(g.table_name || ':' || g.privilege_type, ', ' order by g.table_name, g.privilege_type), '')
     from information_schema.role_table_grants g
    where g.table_schema = 'public' and g.grantee = 'authenticated' and g.privilege_type <> 'SELECT'),
  'app_settings:UPDATE, suppliers:INSERT, suppliers:UPDATE, trucks:INSERT, trucks:UPDATE',
  'direct writes are limited to settings, suppliers and trucks');

select is(
  (select coalesce(string_agg(c.relname || '.' || p.polname, ', ' order by c.relname, p.polname), '')
     from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and p.polcmd <> 'r'),
  'app_settings.app_settings_update_owner, suppliers.suppliers_insert, suppliers.suppliers_update, '
    || 'trucks.trucks_insert, trucks.trucks_update',
  'and only these policies allow a write');

-- Costs live in a few columns that are not granted at all; users who may see costs get them
-- through views that check can_see_costs(). Internal tables are not granted either.
select is(
  (select string_agg(c.table_name || '.' || c.column_name, ', ' order by c.table_name, c.ordinal_position)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name in ('products', 'invoice_lines', 'stock_movements')
      and not has_column_privilege('authenticated', ('public.' || c.table_name)::regclass, c.column_name, 'select')),
  'invoice_lines.unit_cost_snapshot, invoice_lines.unit_cost_delivered, products.last_buy_cost, '
    || 'products.avg_cost, stock_movements.unit_cost',
  'cost columns cannot be read from the tables');
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('client_mutations', 'doc_sequences', 'report_lines')
      and has_any_column_privilege('authenticated', c.oid, 'select')),
  '', 'internal tables are not readable through the API');

-- Money, stock, prices and rates are audited (NFR-4).
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname not in ('audit_log', 'client_mutations', 'doc_sequences', 'provinces', 'stock_reservations')
      and not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                       where t.tgrelid = c.oid and p.proname = 'audit_row')),
  '', 'every business table has the audit trigger');

-- Views either run with the caller's rights or are on the reviewed list of definer views
-- (each of those filters by role inside). A new view must be added here on purpose.
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
      and not coalesce(c.reloptions @> array['security_invoker=true'], false)),
  'customer_balances, delivery_failure_list, delivery_list, delivery_load, delivery_profit, delivery_stop_details, '
    || 'invoice_line_details, invoice_trip_allocation, pnl_daily, po_list, product_stock, report_lines',
  'the definer-rights views are exactly the reviewed ones');

-- ===========================================================================
-- 2. Who reads what
-- ===========================================================================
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

-- How many of the rows this test created a caller sees in a relation: a number, or 'denied'.
create function test_h.sees(p_relation text, p_where text) returns text language plpgsql as $$
declare
  v_count bigint;
begin
  execute format('select count(*) from public.%I where %s', p_relation, p_where) into v_count;
  return v_count::text;
exception when insufficient_privilege then
  return 'denied';
end;
$$;

-- One line per relation: "relation=count". The fixture rows are picked by their test ids.
create function test_h.matrix() returns text language sql as $$
  select string_agg(r.rel || '=' || test_h.sees(r.rel, r.cond), ' ' order by r.ord)
  from (values
    (1,  'profiles',              $w$id::text like 'f0000000-%'$w$),
    (2,  'customers',             $w$id::text like 'f6000000-%'$w$),
    (3,  'customer_balances',     $w$customer_id::text like 'f6000000-%'$w$),
    (4,  'product_stock',         $w$id::text like 'f3000000-%'$w$),
    (5,  'products',              $w$id::text like 'f3000000-%'$w$),
    (6,  'stock_movements',       $w$product_id::text like 'f3000000-%'$w$),
    (7,  'invoices',              $w$id::text like 'f7000000-%'$w$),
    (8,  'invoice_summaries',     $w$id::text like 'f7000000-%'$w$),
    (9,  'invoice_line_details',  $w$invoice_id::text like 'f7000000-%'$w$),
    (10, 'invoice_lines',         $w$invoice_id::text like 'f7000000-%'$w$),
    (11, 'payments',              $w$invoice_id::text like 'f7000000-%'$w$),
    (12, 'deliveries',            $w$id::text like 'f8000000-%'$w$),
    (13, 'delivery_list',         $w$id::text like 'f8000000-%'$w$),
    (14, 'delivery_load',         $w$delivery_id::text like 'f8000000-%'$w$),
    (15, 'delivery_profit',       $w$delivery_id::text like 'f8000000-%'$w$),
    (16, 'invoice_trip_allocation', $w$delivery_id::text like 'f8000000-%'$w$),
    (17, 'expenses',              $w$id::text like 'fe000000-%'$w$),
    (18, 'suppliers',             $w$id::text like 'f1000000-%'$w$),
    (19, 'purchase_orders',       $w$id::text like 'fa000000-%'$w$),
    (20, 'po_list',               $w$id::text like 'fa000000-%'$w$),
    (21, 'goods_receipts',        $w$po_id::text like 'fa000000-%'$w$),
    (22, 'supplier_payments',     $w$po_id::text like 'fa000000-%'$w$),
    (23, 'pnl_daily',             $w$day = public.business_today()$w$),
    (24, 'audit_log',             $w$table_name = 'expenses' and row_id::text like 'fe000000-%'$w$),
    (25, 'client_mutations',      $w$true$w$)
  ) as r(ord, rel, cond);
$$;

select test_h.make_user('f0000000-0000-4000-8000-000000000001', 'owner');
select test_h.make_user('f0000000-0000-4000-8000-000000000002', 'office');
select test_h.make_user('f0000000-0000-4000-8000-000000000003', 'sales');
select test_h.make_user('f0000000-0000-4000-8000-000000000004', 'warehouse');
select test_h.make_user('f0000000-0000-4000-8000-000000000005', 'driver');
select test_h.make_user('f0000000-0000-4000-8000-000000000006', 'driver');   -- has no trip
select test_h.make_user('f0000000-0000-4000-8000-000000000007', 'sales');    -- made no invoice
select test_h.make_user('f0000000-0000-4000-8000-000000000008', 'office');   -- switched off below

insert into public.exchange_rates (rate_date, khr_per_usd) values (public.business_today(), 4100)
  on conflict (rate_date) do update set khr_per_usd = 4100;
insert into public.trucks (id, plate) values ('f2000000-0000-4000-8000-000000000001', 'TEST 9S-0001');
insert into public.suppliers (id, name) values ('f1000000-0000-4000-8000-000000000001', 'Security Supplier');
insert into public.products (id, sku, name_en, category, unit, sell_price_cents, last_buy_cost, avg_cost, weight_kg)
values ('f3000000-0000-4000-8000-00000000000a', 'S-CEM', 'Test Cement Security', 'cement', 'bag', 560, 4.7, 4.7, 50);
insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type)
values ('f3000000-0000-4000-8000-00000000000a', 1000, 'opening', 4.7, 'adjustment');
insert into public.customers (id, name, phone, site, province_code) values
  ('f6000000-0000-4000-8000-0000000000c1', 'Security Customer One', '012 900 001', 'Site one', 'PNH'),
  ('f6000000-0000-4000-8000-0000000000c2', 'Security Customer Two', '012 900 002', 'Site two', 'KDL');

create function test_h.invoice(p_id text, p_customer text) returns jsonb language sql as $$
  select jsonb_build_object(
    'id', 'f7000000-0000-4000-8000-0000000000' || p_id,
    'customer_id', 'f6000000-0000-4000-8000-0000000000' || p_customer,
    'currency', 'USD',
    'lines', jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'product_id', 'f3000000-0000-4000-8000-00000000000a',
      'qty', 10, 'unit_price_minor', 560)));
$$;

-- Invoice 01 by the sales user, 02 by the office (with a payment). Both ride on one trip of
-- driver 5 with a fuel expense. One overhead expense. One purchase order, received and paid.
select test_h.login('f0000000-0000-4000-8000-000000000003');  -- sales
select public.create_invoice(gen_random_uuid(), test_h.invoice('01', 'c1'));
select test_h.login('f0000000-0000-4000-8000-000000000002');  -- office
select public.create_invoice(gen_random_uuid(), test_h.invoice('02', 'c2'));
select public.record_payment(gen_random_uuid(), 'f7000000-0000-4000-8000-000000000002',
  jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'method', 'cash', 'currency', 'USD', 'amount_minor', 1000)));
select public.create_delivery(gen_random_uuid(), jsonb_build_object(
  'id', 'f8000000-0000-4000-8000-000000000001',
  'delivery_date', public.business_today(),
  'truck_id', 'f2000000-0000-4000-8000-000000000001',
  'driver_id', 'f0000000-0000-4000-8000-000000000005',
  'invoice_ids', jsonb_build_array('f7000000-0000-4000-8000-000000000001', 'f7000000-0000-4000-8000-000000000002')));
select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
  'delivery_id', 'f8000000-0000-4000-8000-000000000001', 'id', 'fe000000-0000-4000-8000-000000000001',
  'category', 'fuel', 'currency', 'USD', 'amount_minor', 2000));
select public.add_overhead_expense(gen_random_uuid(),
  '{"id":"fe000000-0000-4000-8000-000000000002","kind":"rent","currency":"USD","amount_minor":3000}');
select public.create_purchase_order(gen_random_uuid(), jsonb_build_object(
  'id', 'fa000000-0000-4000-8000-000000000001',
  'supplier_id', 'f1000000-0000-4000-8000-000000000001',
  'terms', 'pay_on_delivery', 'currency', 'USD', 'send', true,
  'lines', jsonb_build_array(jsonb_build_object(
    'id', 'fb000000-0000-4000-8000-000000000001', 'product_id', 'f3000000-0000-4000-8000-00000000000a',
    'qty', 20, 'unit_price_minor', 480))));
select public.receive_goods(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
  jsonb_build_array(jsonb_build_object('po_line_id', 'fb000000-0000-4000-8000-000000000001', 'qty_received', 20)));
select public.pay_supplier(gen_random_uuid(), 'fa000000-0000-4000-8000-000000000001',
  '{"id":"fc000000-0000-4000-8000-000000000001","method":"cash","amount_minor":1000}');

select test_h.logout();
update public.profiles set active = false where id = 'f0000000-0000-4000-8000-000000000008';

-- ---- owner: everything -------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000001');
select is(test_h.matrix(),
  'profiles=8 customers=2 customer_balances=2 product_stock=1 products=1 stock_movements=2 '
  || 'invoices=2 invoice_summaries=2 invoice_line_details=2 invoice_lines=2 payments=1 '
  || 'deliveries=1 delivery_list=1 delivery_load=2 delivery_profit=1 invoice_trip_allocation=2 '
  || 'expenses=2 suppliers=1 purchase_orders=1 po_list=1 goods_receipts=1 supplier_payments=1 '
  || 'pnl_daily=1 audit_log=2 client_mutations=denied',
  'owner reads everything (costs only through views)');
select isnt((select avg_cost from public.product_stock where id = 'f3000000-0000-4000-8000-00000000000a'), null,
  'owner sees the average cost');

-- ---- office: everything except the audit log -----------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000002');
select is(test_h.matrix(),
  'profiles=8 customers=2 customer_balances=2 product_stock=1 products=1 stock_movements=2 '
  || 'invoices=2 invoice_summaries=2 invoice_line_details=2 invoice_lines=2 payments=1 '
  || 'deliveries=1 delivery_list=1 delivery_load=2 delivery_profit=1 invoice_trip_allocation=2 '
  || 'expenses=2 suppliers=1 purchase_orders=1 po_list=1 goods_receipts=1 supplier_payments=1 '
  || 'pnl_daily=1 audit_log=0 client_mutations=denied',
  'office reads the business data but not the audit log');

-- ---- sales: own invoices, all customers and balances, trips without money -------------------
select test_h.login('f0000000-0000-4000-8000-000000000003');
select is(test_h.matrix(),
  'profiles=1 customers=2 customer_balances=2 product_stock=1 products=1 stock_movements=0 '
  || 'invoices=1 invoice_summaries=1 invoice_line_details=1 invoice_lines=1 payments=0 '
  || 'deliveries=1 delivery_list=1 delivery_load=2 delivery_profit=0 invoice_trip_allocation=0 '
  || 'expenses=0 suppliers=0 purchase_orders=0 po_list=0 goods_receipts=0 supplier_payments=0 '
  || 'pnl_daily=0 audit_log=0 client_mutations=denied',
  'sales reads own invoices, customers and trips; no expenses, purchasing or profit');
select isnt((select avg_cost from public.product_stock where id = 'f3000000-0000-4000-8000-00000000000a'), null,
  'sales sees costs (decision D6)');

select test_h.login('f0000000-0000-4000-8000-000000000007');  -- the other sales user
select is(test_h.sees('invoices', $w$id::text like 'f7000000-%'$w$), '0', 'a sales user does not read a colleague''s invoices');
select is(test_h.sees('customer_balances', $w$customer_id::text like 'f6000000-%'$w$), '2',
  'but sees what every customer owes (credit check)');

-- ---- warehouse: stock, customers, trips and orders to receive; no money ---------------------
select test_h.login('f0000000-0000-4000-8000-000000000004');
select is(test_h.matrix(),
  'profiles=1 customers=2 customer_balances=0 product_stock=1 products=1 stock_movements=2 '
  || 'invoices=0 invoice_summaries=0 invoice_line_details=0 invoice_lines=0 payments=0 '
  || 'deliveries=1 delivery_list=1 delivery_load=2 delivery_profit=0 invoice_trip_allocation=0 '
  || 'expenses=0 suppliers=1 purchase_orders=0 po_list=1 goods_receipts=0 supplier_payments=0 '
  || 'pnl_daily=0 audit_log=0 client_mutations=denied',
  'warehouse reads stock, customers, trips and orders to receive; no invoices or money');
select is((select row(avg_cost, last_buy_cost)::text from public.product_stock where id = 'f3000000-0000-4000-8000-00000000000a'),
  '(,)', 'warehouse sees no costs');
select is((select count(*)::int from public.delivery_load where delivery_id::text like 'f8000000-%' and unit_cost is not null), 0,
  'nor the cost of what is loaded');
select is((select row(total_minor, payable_minor, paid_minor)::text from public.po_list where id = 'fa000000-0000-4000-8000-000000000001'),
  '(,,)', 'nor the amounts of a purchase order');

-- ---- driver: own trips and their expenses only ----------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000005');
select is(test_h.matrix(),
  'profiles=1 customers=0 customer_balances=0 product_stock=1 products=1 stock_movements=0 '
  || 'invoices=0 invoice_summaries=0 invoice_line_details=0 invoice_lines=0 payments=0 '
  || 'deliveries=1 delivery_list=1 delivery_load=2 delivery_profit=0 invoice_trip_allocation=0 '
  || 'expenses=1 suppliers=0 purchase_orders=0 po_list=0 goods_receipts=0 supplier_payments=0 '
  || 'pnl_daily=0 audit_log=0 client_mutations=denied',
  'a driver reads own trips, their load and their trip expenses');
select is((select row(avg_cost, last_buy_cost)::text from public.product_stock where id = 'f3000000-0000-4000-8000-00000000000a'),
  '(,)', 'a driver sees no costs');
select is((select count(*)::int from public.delivery_stop_details where delivery_id::text like 'f8000000-%'), 2,
  'a driver sees the stops of the trip (customer name and site) without the customers table');

select test_h.login('f0000000-0000-4000-8000-000000000006');  -- a driver with no trip
select is(test_h.matrix(),
  'profiles=1 customers=0 customer_balances=0 product_stock=1 products=1 stock_movements=0 '
  || 'invoices=0 invoice_summaries=0 invoice_line_details=0 invoice_lines=0 payments=0 '
  || 'deliveries=0 delivery_list=0 delivery_load=0 delivery_profit=0 invoice_trip_allocation=0 '
  || 'expenses=0 suppliers=0 purchase_orders=0 po_list=0 goods_receipts=0 supplier_payments=0 '
  || 'pnl_daily=0 audit_log=0 client_mutations=denied',
  'another driver sees nothing of that trip');
select throws_ok($$ select public.set_delivery_status('f8000000-0000-4000-8000-000000000001', 'on_the_road') $$,
  '42501', 'forbidden', 'and cannot start it');
select throws_ok($$ select public.add_trip_expense(gen_random_uuid(), jsonb_build_object(
  'delivery_id', 'f8000000-0000-4000-8000-000000000001', 'id', gen_random_uuid(),
  'category', 'fuel', 'currency', 'USD', 'amount_minor', 100)) $$,
  '42501', 'forbidden', 'nor log an expense on it');

-- ---- a deactivated user: nothing, immediately -------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000008');
select is(test_h.matrix(),
  'profiles=1 customers=0 customer_balances=0 product_stock=0 products=0 stock_movements=0 '
  || 'invoices=0 invoice_summaries=0 invoice_line_details=0 invoice_lines=0 payments=0 '
  || 'deliveries=0 delivery_list=0 delivery_load=0 delivery_profit=0 invoice_trip_allocation=0 '
  || 'expenses=0 suppliers=0 purchase_orders=0 po_list=0 goods_receipts=0 supplier_payments=0 '
  || 'pnl_daily=0 audit_log=0 client_mutations=denied',
  'a deactivated office user reads nothing but their own profile');
select throws_ok($$ select public.create_invoice(gen_random_uuid(), test_h.invoice('09', 'c1')) $$,
  '42501', 'forbidden', 'and cannot create an invoice');
select is((select count(*)::int from public.exchange_rates), 0, 'not even the exchange rate');
update public.app_settings set margin_warning_pct = 99;
select test_h.logout();
select isnt((select margin_warning_pct from public.app_settings), 99::numeric(5,2), 'and cannot change settings');

-- ---- signed out ----------------------------------------------------------------------------------
select set_config('role', 'anon', true);
select is(test_h.sees('customers', 'true'), 'denied', 'signed out: customers are denied');
select is(test_h.sees('product_stock', 'true'), 'denied', 'signed out: products are denied');
select is(test_h.sees('pnl_daily', 'true'), 'denied', 'signed out: the P&L is denied');
select throws_ok($$ select public.list_users() $$, '42501', null, 'signed out: functions are denied');
select test_h.logout();

select * from finish();
rollback;
