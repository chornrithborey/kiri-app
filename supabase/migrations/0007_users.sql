-- 0007_users.sql — user management for the owner (Settings → Users).
--
-- Accounts are created by the invite-user Edge Function (service role). These two functions
-- let the owner see every account, including ones made outside the app that have no usable
-- profile yet, and set name, role, cost visibility and whether the account may sign in.

-- ---------------------------------------------------------------------------
-- RPC: list_users (owner) — every auth account with its profile, oldest first.
-- has_profile is false for an account created before the profile trigger existed.
-- ---------------------------------------------------------------------------
create function public.list_users()
returns table (
  id              uuid,
  email           text,
  phone           text,
  full_name       text,
  role            public.app_role,
  can_see_costs   boolean,
  active          boolean,
  has_profile     boolean,
  last_sign_in_at timestamptz,
  created_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select u.id,
           u.email::text,
           coalesce(p.phone, u.phone::text),
           coalesce(p.full_name, ''),
           coalesce(p.role, 'driver'::public.app_role),
           coalesce(p.can_see_costs, false),
           coalesce(p.active, false),
           p.id is not null,
           u.last_sign_in_at,
           u.created_at
      from auth.users u
      left join public.profiles p on p.id = u.id
     order by u.created_at, u.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: save_user (owner) — set name, role, cost visibility and active for one account.
-- Creates the profile when the account has none. Saving the same values again changes
-- nothing, so a retry is safe. The audit trigger on profiles records the change.
--   * The owner cannot change their own role or switch themselves off (no lock-out).
--   * Warehouse and driver never see costs; the owner always does (decision D6).
-- ---------------------------------------------------------------------------
create function public.save_user(
  p_user_id       uuid,
  p_full_name     text,
  p_role          public.app_role,
  p_can_see_costs boolean,
  p_active        boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_costs boolean;
begin
  if not public.is_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null or p_role is null or p_active is null then
    raise exception 'invalid_user' using errcode = '22023';
  end if;
  if v_name = '' or length(v_name) > 80 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if p_user_id = auth.uid() and (p_role <> 'owner' or not p_active) then
    raise exception 'cannot_change_self' using errcode = '22023';
  end if;

  v_costs := case
    when p_role = 'owner' then true
    when p_role in ('warehouse', 'driver') then false
    else coalesce(p_can_see_costs, true)
  end;

  insert into public.profiles (id, full_name, role, can_see_costs, active)
  values (p_user_id, v_name, p_role, v_costs, p_active)
  on conflict (id) do update
    set full_name     = excluded.full_name,
        role          = excluded.role,
        can_see_costs = excluded.can_see_costs,
        active        = excluded.active;

  return jsonb_build_object(
    'id', p_user_id, 'full_name', v_name, 'role', p_role, 'can_see_costs', v_costs, 'active', p_active);
end;
$$;

revoke execute on function public.list_users() from public, anon;
revoke execute on function public.save_user(uuid, text, public.app_role, boolean, boolean) from public, anon;
grant execute on function public.list_users() to authenticated;
grant execute on function public.save_user(uuid, text, public.app_role, boolean, boolean) to authenticated;
