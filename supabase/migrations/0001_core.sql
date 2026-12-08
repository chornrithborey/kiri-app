-- 0001_core.sql
-- Enums, profiles and role helpers, settings, exchange rates, provinces,
-- document sequences, audit log, idempotency store, money helpers.
-- See docs/database.md §1, §2, §4.1, §4.6, §5.1, §5.4.

-- ---------------------------------------------------------------------------
-- Enums (docs/database.md §2)
-- ---------------------------------------------------------------------------
create type public.app_role         as enum ('owner','office','sales','warehouse','driver');
create type public.currency_code    as enum ('USD','KHR');
create type public.product_unit     as enum ('bag','m3','ton','kg','pc','sheet','roll','lot');
create type public.product_category as enum ('cement','aggregates','steel','masonry','roofing','other');
create type public.payment_method   as enum ('cash','bank_transfer','mobile_payment','cheque');
create type public.invoice_status   as enum ('unpaid','partial','paid','void');
create type public.delivery_status  as enum ('scheduled','on_the_road','delivered','cancelled');
create type public.expense_category as enum ('fuel','loading','unloading','other','overhead');
create type public.po_status        as enum ('draft','ordered','partially_received','received','closed_short','cancelled');
create type public.payment_terms    as enum ('on_receipt','days_7','days_15','days_30','pay_on_delivery','pay_in_advance');
create type public.stock_reason     as enum ('opening','purchase','sale','adjustment','damaged','customer_return','internal_use');
create type public.short_action     as enum ('backorder','close_short');

-- ---------------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------------
create function public.business_today()
returns date
language sql
stable
set search_path = public
as $$
  select (now() at time zone 'Asia/Phnom_Penh')::date;
$$;

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Money helpers. src/lib/money.ts must give identical results (docs/database.md §5.1).
-- p_rate is KHR per 1 USD. Rounding is half away from zero (Postgres numeric round).
create function public.to_base_cents(p_amount_minor bigint, p_currency public.currency_code, p_rate numeric)
returns bigint
language sql
immutable
set search_path = public
as $$
  select case p_currency
    when 'USD' then p_amount_minor
    else round(p_amount_minor::numeric * 100 / p_rate)::bigint
  end;
$$;

create function public.from_base_cents(p_cents bigint, p_currency public.currency_code, p_rate numeric)
returns bigint
language sql
immutable
set search_path = public
as $$
  select case p_currency
    when 'USD' then p_cents
    else round(p_cents::numeric * p_rate / 100)::bigint
  end;
$$;

-- KHR totals, payments and balances round to the nearest step (៛100), half up (decision D3).
create function public.round_khr(p_amount_minor bigint, p_step integer default 100)
returns bigint
language sql
immutable
set search_path = public
as $$
  select (round(p_amount_minor::numeric / p_step) * p_step)::bigint;
$$;

-- ---------------------------------------------------------------------------
-- Profiles and role helpers
-- ---------------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  full_name     text not null default '',
  phone         text,
  role          public.app_role not null default 'driver',
  can_see_costs boolean not null default false,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.profiles enable row level security;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- The helpers below are security definer because RLS policies call them and they must read
-- the caller's own profile row without recursing into the profiles policies. They only ever
-- look at the row for auth.uid(). A deactivated user has no role, so every policy fails.
create function public.auth_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.active;
$$;

create function public.has_role(p_roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.auth_role() = any (p_roles), false);
$$;

create function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.auth_role() = 'owner', false);
$$;

create function public.can_see_costs()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.can_see_costs from public.profiles p where p.id = auth.uid() and p.active),
    false);
$$;

-- New auth users get a profile. The role comes from app_metadata, which only the service
-- role can set (invite-user Edge Function). Without a role the profile is created inactive.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
begin
  begin
    v_role := (new.raw_app_meta_data ->> 'role')::public.app_role;
  exception when others then
    v_role := null;
  end;

  insert into public.profiles (id, full_name, phone, role, can_see_costs, active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.phone,
    coalesce(v_role, 'driver'),
    coalesce(v_role in ('owner', 'office', 'sales'), false),  -- decision D6
    v_role is not null
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Audit log (NFR-4)
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id         bigserial primary key,
  table_name text not null,
  row_id     uuid,
  action     text not null check (action in ('insert','update','delete')),
  old_data   jsonb,
  new_data   jsonb,
  actor      uuid,
  at         timestamptz not null default now()
);
alter table public.audit_log enable row level security;
create index audit_log_table_row_idx on public.audit_log (table_name, row_id);
create index audit_log_at_idx on public.audit_log (at);

-- Trigger function; security definer because callers have no privileges on audit_log.
-- It cannot be called directly (trigger functions only run from triggers).
create function public.audit_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_id  text  := coalesce(v_new, v_old) ->> 'id';
begin
  -- Skip updates that only touched updated_at (e.g. stock changes touching the product row).
  if tg_op = 'UPDATE' and (v_old - 'updated_at') = (v_new - 'updated_at') then
    return new;
  end if;

  insert into public.audit_log (table_name, row_id, action, old_data, new_data, actor)
  values (
    tg_table_name,
    case when v_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_id::uuid end,
    lower(tg_op),
    v_old,
    v_new,
    auth.uid()
  );
  return coalesce(new, old);
end;
$$;

create trigger profiles_audit
  after insert or update or delete on public.profiles
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Settings (single row)
-- ---------------------------------------------------------------------------
create table public.app_settings (
  id                         boolean primary key default true check (id),
  business_name              text not null default 'Kiri Building Supply',
  address                    text,
  phone                      text,
  invoice_footer             text,
  default_terms              public.payment_terms not null default 'days_15',
  margin_warning_pct         numeric(5,2) not null default 15 check (margin_warning_pct >= 0),
  price_increase_warning_pct numeric(5,2) not null default 3 check (price_increase_warning_pct >= 0),
  khr_rounding_step          integer not null default 100 check (khr_rounding_step > 0),
  default_short_action       public.short_action not null default 'backorder',  -- decision D5
  allow_negative_available   boolean not null default false,
  -- Roles allowed to adjust stock besides the owner (FR-S4).
  stock_adjust_roles         public.app_role[] not null default '{owner}',
  updated_at                 timestamptz not null default now()
);
alter table public.app_settings enable row level security;

create trigger app_settings_set_updated_at
  before update on public.app_settings
  for each row execute function public.set_updated_at();
create trigger app_settings_audit
  after insert or update or delete on public.app_settings
  for each row execute function public.audit_row();

insert into public.app_settings (id) values (true);

-- ---------------------------------------------------------------------------
-- Exchange rates (one per business day)
-- ---------------------------------------------------------------------------
create table public.exchange_rates (
  rate_date   date primary key,
  khr_per_usd numeric(12,4) not null check (khr_per_usd > 0),
  set_by      uuid references public.profiles (id),
  set_at      timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.exchange_rates enable row level security;
create index exchange_rates_updated_at_idx on public.exchange_rates (updated_at);

create trigger exchange_rates_set_updated_at
  before update on public.exchange_rates
  for each row execute function public.set_updated_at();
create trigger exchange_rates_audit
  after insert or update or delete on public.exchange_rates
  for each row execute function public.audit_row();

-- Latest rate on or before today (Asia/Phnom_Penh).
create function public.current_rate()
returns numeric
language sql
stable
set search_path = public
as $$
  select r.khr_per_usd
  from public.exchange_rates r
  where r.rate_date <= public.business_today()
  order by r.rate_date desc
  limit 1;
$$;

create function public.set_exchange_rate(p_date date, p_rate numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.exchange_rates;
begin
  if not public.is_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_date is null or p_rate is null or p_rate <= 0 then
    raise exception 'invalid_rate' using errcode = '22023';
  end if;

  insert into public.exchange_rates (rate_date, khr_per_usd, set_by, set_at)
  values (p_date, p_rate, auth.uid(), now())
  on conflict (rate_date) do update
    set khr_per_usd = excluded.khr_per_usd,
        set_by      = excluded.set_by,
        set_at      = excluded.set_at
  returning * into v_row;

  return to_jsonb(v_row);  -- audit_log written by the exchange_rates_audit trigger
end;
$$;

-- ---------------------------------------------------------------------------
-- Provinces (reference data, needed in every environment)
-- ---------------------------------------------------------------------------
create table public.provinces (
  code    text primary key,
  name_en text not null,
  name_km text not null,
  sort    integer not null default 0
);
alter table public.provinces enable row level security;

insert into public.provinces (code, name_en, name_km, sort) values
  ('PNH', 'Phnom Penh',       'ភ្នំពេញ',        1),
  ('BMC', 'Banteay Meanchey', 'បន្ទាយមានជ័យ',   2),
  ('BTB', 'Battambang',       'បាត់ដំបង',       3),
  ('KPC', 'Kampong Cham',     'កំពង់ចាម',       4),
  ('KCH', 'Kampong Chhnang',  'កំពង់ឆ្នាំង',     5),
  ('KSP', 'Kampong Speu',     'កំពង់ស្ពឺ',       6),
  ('KPT', 'Kampong Thom',     'កំពង់ធំ',        7),
  ('KAM', 'Kampot',           'កំពត',          8),
  ('KDL', 'Kandal',           'កណ្ដាល',        9),
  ('KEP', 'Kep',              'កែប',           10),
  ('KKG', 'Koh Kong',         'កោះកុង',        11),
  ('KRT', 'Kratie',           'ក្រចេះ',         12),
  ('MKR', 'Mondulkiri',       'មណ្ឌលគិរី',      13),
  ('OMC', 'Oddar Meanchey',   'ឧត្ដរមានជ័យ',    14),
  ('PLN', 'Pailin',           'ប៉ៃលិន',         15),
  ('SHV', 'Preah Sihanouk',   'ព្រះសីហនុ',      16),
  ('PVH', 'Preah Vihear',     'ព្រះវិហារ',       17),
  ('PVG', 'Prey Veng',        'ព្រៃវែង',        18),
  ('PST', 'Pursat',           'ពោធិ៍សាត់',      19),
  ('RTK', 'Ratanakiri',       'រតនគិរី',        20),
  ('SRP', 'Siem Reap',        'សៀមរាប',        21),
  ('STG', 'Stung Treng',      'ស្ទឹងត្រែង',      22),
  ('SVR', 'Svay Rieng',       'ស្វាយរៀង',       23),
  ('TKO', 'Takeo',            'តាកែវ',         24),
  ('TBK', 'Tboung Khmum',     'ត្បូងឃ្មុំ',        25);

-- ---------------------------------------------------------------------------
-- Document numbers (decision D8): INV-1048, DLV-212, PO-315. Server only.
-- ---------------------------------------------------------------------------
create table public.doc_sequences (
  doc_type   text primary key check (doc_type in ('INV','DLV','PO')),
  last_value bigint not null
);
alter table public.doc_sequences enable row level security;

insert into public.doc_sequences (doc_type, last_value) values
  ('INV', 1000), ('DLV', 200), ('PO', 300);

-- Called only from inside security definer RPCs; not granted to API roles.
create function public.next_doc_number(p_type text)
returns text
language plpgsql
set search_path = public
as $$
declare
  v_next bigint;
begin
  update public.doc_sequences
     set last_value = last_value + 1
   where doc_type = p_type
  returning last_value into v_next;

  if v_next is null then
    raise exception 'unknown_doc_type: %', p_type;
  end if;
  return p_type || '-' || v_next;
end;
$$;

-- ---------------------------------------------------------------------------
-- Idempotency store for offline commands
-- ---------------------------------------------------------------------------
create table public.client_mutations (
  idempotency_key uuid primary key,
  rpc             text not null,
  user_id         uuid,
  result          jsonb,
  created_at      timestamptz not null default now()
);
alter table public.client_mutations enable row level security;

-- Both helpers are called only from inside security definer RPCs; not granted to API roles.
-- Returns the stored result for a key the caller already used, or null if the key is new.
create function public.mutation_result(p_key uuid, p_rpc text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_row public.client_mutations;
begin
  if p_key is null then
    raise exception 'idempotency_key_required' using errcode = '22023';
  end if;

  select * into v_row from public.client_mutations where idempotency_key = p_key;
  if not found then
    return null;
  end if;
  if v_row.rpc <> p_rpc or v_row.user_id is distinct from auth.uid() then
    raise exception 'idempotency_key_reused' using errcode = '22023';
  end if;
  return coalesce(v_row.result, '{}'::jsonb);
end;
$$;

create function public.store_mutation(p_key uuid, p_rpc text, p_result jsonb)
returns void
language sql
set search_path = public
as $$
  insert into public.client_mutations (idempotency_key, rpc, user_id, result)
  values (p_key, p_rpc, auth.uid(), p_result);
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS policies (docs/database.md §8)
-- Nothing is reachable by anon. Authenticated users get only what is granted here.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.auth_role()                              to authenticated;
grant execute on function public.has_role(public.app_role[])              to authenticated;
grant execute on function public.is_owner()                               to authenticated;
grant execute on function public.can_see_costs()                          to authenticated;
grant execute on function public.business_today()                         to authenticated;
grant execute on function public.current_rate()                           to authenticated;
grant execute on function public.to_base_cents(bigint, public.currency_code, numeric)   to authenticated;
grant execute on function public.from_base_cents(bigint, public.currency_code, numeric) to authenticated;
grant execute on function public.round_khr(bigint, integer)               to authenticated;
grant execute on function public.set_exchange_rate(date, numeric)         to authenticated;

-- profiles: owner all, office read, others read self.
grant select, update on public.profiles to authenticated;
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.has_role(array['owner','office']::public.app_role[])));
create policy profiles_update_owner on public.profiles for update to authenticated
  using ((select public.is_owner()))
  with check ((select public.is_owner()));

-- app_settings: every active user reads, owner updates.
grant select, update on public.app_settings to authenticated;
create policy app_settings_select on public.app_settings for select to authenticated
  using ((select public.auth_role()) is not null);
create policy app_settings_update_owner on public.app_settings for update to authenticated
  using ((select public.is_owner()))
  with check ((select public.is_owner()));

-- exchange_rates: every active user reads; writes only through set_exchange_rate.
grant select on public.exchange_rates to authenticated;
create policy exchange_rates_select on public.exchange_rates for select to authenticated
  using ((select public.auth_role()) is not null);

-- provinces: every active user reads.
grant select on public.provinces to authenticated;
create policy provinces_select on public.provinces for select to authenticated
  using ((select public.auth_role()) is not null);

-- audit_log: owner reads.
grant select on public.audit_log to authenticated;
create policy audit_log_select_owner on public.audit_log for select to authenticated
  using ((select public.is_owner()));

-- doc_sequences, client_mutations: no API access at all (RLS on, no policies, no grants).
