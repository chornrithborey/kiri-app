-- pgTAP: 0007_users.sql — list_users and save_user: owner only, per role, guards, audit.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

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

-- p_role null = an account made outside the app (no role in app_metadata).
create function test_h.make_user(p_id uuid, p_role text) returns void language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated',
          'test-' || p_id || '@kiri.test',
          case when p_role is null then '{}'::jsonb else jsonb_build_object('role', p_role) end,
          case when p_role is null then '{}'::jsonb else jsonb_build_object('full_name', 'Test ' || p_role) end,
          now(), now());
$$;

select test_h.make_user('f7000000-0000-4000-8000-000000000001', 'owner');
select test_h.make_user('f7000000-0000-4000-8000-000000000002', 'office');
select test_h.make_user('f7000000-0000-4000-8000-000000000003', 'sales');
select test_h.make_user('f7000000-0000-4000-8000-000000000004', 'warehouse');
select test_h.make_user('f7000000-0000-4000-8000-000000000005', 'driver');
select test_h.make_user('f7000000-0000-4000-8000-000000000006', null);   -- made in the dashboard
select test_h.make_user('f7000000-0000-4000-8000-000000000007', null);   -- will lose its profile
delete from public.profiles where id = 'f7000000-0000-4000-8000-000000000007';

-- ---- starting point ---------------------------------------------------------------------
select is((select active from public.profiles where id = 'f7000000-0000-4000-8000-000000000006'), false,
  'an account without a role starts inactive');

-- ---- only the owner ---------------------------------------------------------------------
select test_h.login('f7000000-0000-4000-8000-000000000002');
select throws_ok($$ select * from public.list_users() $$, '42501', 'forbidden', 'office cannot list users');
select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000005', 'X', 'owner', true, true) $$,
  '42501', 'forbidden', 'office cannot save a user');

select test_h.login('f7000000-0000-4000-8000-000000000003');
select throws_ok($$ select * from public.list_users() $$, '42501', 'forbidden', 'sales cannot list users');
select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000003', 'Me', 'owner', true, true) $$,
  '42501', 'forbidden', 'sales cannot make themselves owner');

select test_h.login('f7000000-0000-4000-8000-000000000004');
select throws_ok($$ select * from public.list_users() $$, '42501', 'forbidden', 'warehouse cannot list users');
select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000004', 'Me', 'office', true, true) $$,
  '42501', 'forbidden', 'warehouse cannot save a user');

select test_h.login('f7000000-0000-4000-8000-000000000005');
select throws_ok($$ select * from public.list_users() $$, '42501', 'forbidden', 'driver cannot list users');
select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000005', 'Me', 'office', true, true) $$,
  '42501', 'forbidden', 'driver cannot save a user');

-- An inactive account has no role at all.
select test_h.login('f7000000-0000-4000-8000-000000000006');
select throws_ok($$ select * from public.list_users() $$, '42501', 'forbidden', 'an inactive account cannot list users');

-- ---- owner: list ------------------------------------------------------------------------
select test_h.login('f7000000-0000-4000-8000-000000000001');
select is(
  (select count(*)::int from public.list_users() where id::text like 'f7000000-%'), 7,
  'the owner sees every account, also one without a profile');
select is(
  (select email from public.list_users() where id = 'f7000000-0000-4000-8000-000000000006'),
  'test-f7000000-0000-4000-8000-000000000006@kiri.test', 'with its email');
select is(
  (select has_profile from public.list_users() where id = 'f7000000-0000-4000-8000-000000000007'), false,
  'an account without a profile is marked');
select is(
  (select active from public.list_users() where id = 'f7000000-0000-4000-8000-000000000007'), false,
  'and counts as inactive');

-- ---- owner: save ------------------------------------------------------------------------
select lives_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000006', '  Dara Driver ', 'driver', true, true) $$,
  'the owner activates the dashboard account as a driver');
select is(
  (select row(full_name, role, can_see_costs, active)::text from public.profiles
    where id = 'f7000000-0000-4000-8000-000000000006'),
  '("Dara Driver",driver,f,t)', 'name trimmed, active, and a driver never sees costs');

select lives_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000007', 'Sokha', 'sales', null, true) $$,
  'saving an account without a profile creates it');
select is(
  (select row(full_name, role, can_see_costs, active)::text from public.profiles
    where id = 'f7000000-0000-4000-8000-000000000007'),
  '(Sokha,sales,t,t)', 'sales sees costs by default (D6)');

select public.save_user('f7000000-0000-4000-8000-000000000003', 'Test sales', 'sales', false, true);
select is(
  (select can_see_costs from public.profiles where id = 'f7000000-0000-4000-8000-000000000003'), false,
  'costs can be switched off for one sales user');

select public.save_user('f7000000-0000-4000-8000-000000000002', 'Test office', 'office', true, false);
select is(
  (select active from public.profiles where id = 'f7000000-0000-4000-8000-000000000002'), false,
  'the owner deactivates the office user');

select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000001', 'Boss', 'owner', true, false) $$,
  '22023', 'cannot_change_self', 'the owner cannot switch themselves off');
select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000001', 'Boss', 'office', true, true) $$,
  '22023', 'cannot_change_self', 'nor change their own role');
select lives_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000001', 'Boss', 'owner', false, true) $$,
  'but can change their own name');
select is(
  (select can_see_costs from public.profiles where id = 'f7000000-0000-4000-8000-000000000001'), true,
  'and an owner always sees costs');

select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-000000000005', '   ', 'driver', false, true) $$,
  '22023', 'invalid_name', 'a name is required');
select throws_ok(
  $$ select public.save_user('f7000000-0000-4000-8000-0000000000ff', 'Ghost', 'driver', false, true) $$,
  'P0002', 'user_not_found', 'an unknown account is refused');

-- ---- deactivated means locked out, and it is audited -------------------------------------
select test_h.logout();
select is(
  (select count(*)::int from public.audit_log
    where table_name = 'profiles' and row_id = 'f7000000-0000-4000-8000-000000000006'
      and action = 'update' and actor = 'f7000000-0000-4000-8000-000000000001'),
  1, 'the change is in the audit log with the owner as actor');

select * from finish();
rollback;
