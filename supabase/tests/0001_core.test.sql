-- pgTAP: 0001_core.sql — role helpers, RLS per role, exchange rate RPC, money helpers.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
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
          'test-' || p_id || '@kiri.test',
          case when p_role is null then '{}'::jsonb else jsonb_build_object('role', p_role) end,
          jsonb_build_object('full_name', 'Test ' || coalesce(p_role, 'nobody')), now(), now());
$$;

select test_h.make_user('f0000000-0000-4000-8000-000000000001', 'owner');
select test_h.make_user('f0000000-0000-4000-8000-000000000002', 'office');
select test_h.make_user('f0000000-0000-4000-8000-000000000003', 'sales');
select test_h.make_user('f0000000-0000-4000-8000-000000000004', 'warehouse');
select test_h.make_user('f0000000-0000-4000-8000-000000000005', 'driver');
select test_h.make_user('f0000000-0000-4000-8000-000000000006', null);  -- no role in app_metadata

create table test_h.ids as
  select id from public.profiles where id::text like 'f0000000-0000-4000-8000-00000000000%';
grant select on test_h.ids to authenticated;

-- ---------------------------------------------------------------------------
-- New-user trigger
-- ---------------------------------------------------------------------------
select is((select role::text from public.profiles where id = 'f0000000-0000-4000-8000-000000000003'),
          'sales', 'profile gets the role from app_metadata');
select ok((select can_see_costs from public.profiles where id = 'f0000000-0000-4000-8000-000000000003'),
          'sales can see costs by default (D6)');
select ok(not (select can_see_costs from public.profiles where id = 'f0000000-0000-4000-8000-000000000004'),
          'warehouse cannot see costs by default');
select ok(not (select active from public.profiles where id = 'f0000000-0000-4000-8000-000000000006'),
          'user without a role is created inactive');

-- ---------------------------------------------------------------------------
-- Money helpers (must match src/lib/money.ts)
-- ---------------------------------------------------------------------------
select is(public.to_base_cents(12345, 'USD', 4100), 12345::bigint, 'USD is already base');
select is(public.to_base_cents(410000, 'KHR', 4100), 10000::bigint, '៛410,000 at 4100 = $100.00');
select is(public.to_base_cents(5061700, 'KHR', 4100), 123456::bigint, '៛5,061,700 at 4100 = $1,234.56');
select is(public.to_base_cents(205, 'KHR', 4100), 5::bigint, 'half rounds up: ៛205 = 5 cents');
select is(public.from_base_cents(10000, 'KHR', 4100), 410000::bigint, '$100.00 at 4100 = ៛410,000');
select is(public.from_base_cents(1, 'KHR', 4150), 42::bigint, '1 cent at 4150 = ៛41.5 -> ៛42');
select is(public.round_khr(12349), 12300::bigint, 'KHR rounds down below the half');
select is(public.round_khr(12350), 12400::bigint, 'KHR rounds half up');
select is(public.round_khr(12400), 12400::bigint, 'KHR multiple of 100 is unchanged');

-- ---------------------------------------------------------------------------
-- Document numbers
-- ---------------------------------------------------------------------------
select matches(public.next_doc_number('INV'), '^INV-[0-9]+$', 'short invoice number, no padding');
create table test_h.numbers as select public.next_doc_number('PO') as first_number;
select is((select first_number from test_h.numbers),
          'PO-' || ((select last_value from public.doc_sequences where doc_type = 'PO'))::text,
          'number comes from the sequence row');

-- ---------------------------------------------------------------------------
-- Owner
-- ---------------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000001');
select is(public.auth_role()::text, 'owner', 'owner: auth_role');
select is((select count(*)::int from public.profiles where id in (select id from test_h.ids)), 6,
          'owner reads all profiles');
select is((select count(*)::int from public.provinces), 25, 'owner reads 25 provinces');
select lives_ok($$ select public.set_exchange_rate(date '2026-01-05', 4105) $$, 'owner sets the rate');
select lives_ok($$ select public.set_exchange_rate(date '2026-01-05', 4110) $$, 'owner changes the rate (upsert)');
select is((select khr_per_usd from public.exchange_rates where rate_date = date '2026-01-05'),
          4110::numeric(12,4), 'rate upserted');
select throws_ok($$ select public.set_exchange_rate(date '2026-01-06', 0) $$, '22023', 'invalid_rate',
                 'zero rate rejected');
select ok((select count(*) from public.audit_log
            where table_name = 'exchange_rates'
              and actor = 'f0000000-0000-4000-8000-000000000001') >= 2,
          'owner reads audit log; rate changes are audited with actor');
select lives_ok($$ update public.app_settings set margin_warning_pct = 12 $$, 'owner updates settings');
select is((select margin_warning_pct from public.app_settings), 12::numeric(5,2), 'settings updated');
select throws_ok($$ select * from public.doc_sequences $$, '42501', null,
                 'doc_sequences is not reachable through the API');
select throws_ok($$ select * from public.client_mutations $$, '42501', null,
                 'client_mutations is not reachable through the API');

-- ---------------------------------------------------------------------------
-- Office
-- ---------------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000002');
select is((select count(*)::int from public.profiles where id in (select id from test_h.ids)), 6,
          'office reads all profiles');
select throws_ok($$ select public.set_exchange_rate(date '2026-01-07', 4100) $$, '42501', 'forbidden',
                 'office cannot set the rate');
select is((select count(*)::int from public.audit_log), 0, 'office cannot read the audit log');
-- Profiles change only through save_user (0007); direct updates are closed (0009).
select throws_ok(
  $$ update public.profiles set role = 'owner' where id = 'f0000000-0000-4000-8000-000000000002' $$,
  '42501', null, 'office cannot change roles');
update public.app_settings set margin_warning_pct = 99;
select is((select margin_warning_pct from public.app_settings), 12::numeric(5,2),
          'office cannot update settings');

-- ---------------------------------------------------------------------------
-- Sales, warehouse, driver
-- ---------------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000003');
select is((select count(*)::int from public.profiles), 1, 'sales reads only own profile');
select is((select count(*)::int from public.exchange_rates where rate_date = date '2026-01-05'), 1,
          'sales reads rates');
select throws_ok($$ select public.set_exchange_rate(date '2026-01-07', 4100) $$, '42501', 'forbidden',
                 'sales cannot set the rate');

select test_h.login('f0000000-0000-4000-8000-000000000004');
select is((select count(*)::int from public.profiles), 1, 'warehouse reads only own profile');
select is((select count(*)::int from public.app_settings), 1, 'warehouse reads settings');
select throws_ok($$ select public.set_exchange_rate(date '2026-01-07', 4100) $$, '42501', 'forbidden',
                 'warehouse cannot set the rate');

select test_h.login('f0000000-0000-4000-8000-000000000005');
select is((select count(*)::int from public.profiles), 1, 'driver reads only own profile');
select is((select count(*)::int from public.provinces), 25, 'driver reads provinces');
select throws_ok($$ select public.set_exchange_rate(date '2026-01-07', 4100) $$, '42501', 'forbidden',
                 'driver cannot set the rate');

-- ---------------------------------------------------------------------------
-- Deactivated user and anon
-- ---------------------------------------------------------------------------
select test_h.login('f0000000-0000-4000-8000-000000000006');
select is((select count(*)::int from public.provinces), 0, 'inactive user reads nothing');

reset role;
set local role anon;
select throws_ok($$ select * from public.provinces $$, '42501', null, 'anon has no table access');
reset role;

select * from finish();
rollback;
