-- 0005_deliveries.sql
-- Deliveries (trips), stops, trip expenses, stock-out on delivery, trip cost allocation.
-- Requirements: FR-D1..D13, FR-S6, FR-E1, FR-E2, decisions D1 and D2.
-- See docs/database.md §4.4, §5.5, §6, §8 (named 0004_deliveries.sql there; 0004 was taken
-- by the default-terms change).

-- ---------------------------------------------------------------------------
-- Who may see a trip: owner, office, sales and warehouse see all; a driver sees their own.
-- Security definer for the same reason as auth_role(): policies and views call it.
-- ---------------------------------------------------------------------------
create function public.can_see_delivery(p_driver_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    public.auth_role() in ('owner','office','sales','warehouse')
      or (public.auth_role() = 'driver' and p_driver_id = auth.uid()),
    false);
$$;

-- ---------------------------------------------------------------------------
-- Deliveries
-- ---------------------------------------------------------------------------
create table public.deliveries (
  id                   uuid primary key default gen_random_uuid(),
  number               text not null unique,                      -- DLV-212, server-assigned
  delivery_date        date not null,
  truck_id             uuid not null references public.trucks (id),
  driver_id            uuid not null references public.profiles (id),
  destination_province text references public.provinces (code),   -- FR-D4
  status               public.delivery_status not null default 'scheduled',
  started_at           timestamptz,
  delivered_at         timestamptz,
  cancelled_at         timestamptz,
  created_by           uuid references public.profiles (id) default auth.uid(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
alter table public.deliveries enable row level security;
create index deliveries_date_status_idx on public.deliveries (delivery_date, status);
create index deliveries_driver_idx on public.deliveries (driver_id);
create index deliveries_truck_idx on public.deliveries (truck_id);
create index deliveries_updated_at_idx on public.deliveries (updated_at);
create trigger deliveries_set_updated_at
  before update on public.deliveries
  for each row execute function public.set_updated_at();
create trigger deliveries_audit
  after insert or update or delete on public.deliveries
  for each row execute function public.audit_row();

-- Which invoices ride on which trip. An invoice is on at most one active trip; cancelling a
-- trip switches its rows off (kept, so the offline pull sees the change).
create table public.delivery_invoices (
  id          uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.deliveries (id),
  invoice_id  uuid not null references public.invoices (id),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (delivery_id, invoice_id)
);
alter table public.delivery_invoices enable row level security;
create unique index delivery_invoices_one_active_trip on public.delivery_invoices (invoice_id) where active;
create index delivery_invoices_delivery_idx on public.delivery_invoices (delivery_id);
create index delivery_invoices_updated_at_idx on public.delivery_invoices (updated_at);
create trigger delivery_invoices_set_updated_at
  before update on public.delivery_invoices
  for each row execute function public.set_updated_at();
create trigger delivery_invoices_audit
  after insert or update or delete on public.delivery_invoices
  for each row execute function public.audit_row();

-- One stop per customer, in drop-off order (FR-D5, FR-D9).
create table public.delivery_stops (
  id          uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.deliveries (id),
  customer_id uuid not null references public.customers (id),
  seq         integer not null,
  dropped_at  timestamptz,
  dropped_by  uuid references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (delivery_id, customer_id)
);
alter table public.delivery_stops enable row level security;
create index delivery_stops_customer_idx on public.delivery_stops (customer_id);
create index delivery_stops_updated_at_idx on public.delivery_stops (updated_at);
create trigger delivery_stops_set_updated_at
  before update on public.delivery_stops
  for each row execute function public.set_updated_at();
create trigger delivery_stops_audit
  after insert or update or delete on public.delivery_stops
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Expenses (FR-E1, FR-E2): trip expenses (linked to a delivery) and overhead (not linked;
-- its screens arrive in Phase 5). Removed expenses are kept with deleted_at.
-- ---------------------------------------------------------------------------
create table public.expenses (
  id           uuid primary key default gen_random_uuid(),
  expense_date date not null default public.business_today(),
  category     public.expense_category not null,
  delivery_id  uuid references public.deliveries (id),
  description  text,
  currency     public.currency_code not null,
  amount_minor bigint not null check (amount_minor > 0),
  fx_rate      numeric(12,4) not null check (fx_rate > 0),   -- rate in force on expense_date
  base_cents   bigint not null,                              -- USD
  is_estimate  boolean not null default false,               -- planned cost, not yet confirmed
  deleted_at   timestamptz,
  deleted_by   uuid references public.profiles (id),
  created_by   uuid references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint expenses_overhead_has_no_trip check ((category = 'overhead') = (delivery_id is null))
);
alter table public.expenses enable row level security;
create index expenses_delivery_idx on public.expenses (delivery_id);
create index expenses_date_category_idx on public.expenses (expense_date, category);
create index expenses_updated_at_idx on public.expenses (updated_at);
create trigger expenses_set_updated_at
  before update on public.expenses
  for each row execute function public.set_updated_at();
create trigger expenses_audit
  after insert or update or delete on public.expenses
  for each row execute function public.audit_row();

-- Cost of goods sold per line, fixed when the trip is delivered (average cost at that moment,
-- FR-S6). Not granted to API roles; read through delivery_load / invoice_trip_allocation.
alter table public.invoice_lines add column unit_cost_delivered numeric(14,4);

-- ---------------------------------------------------------------------------
-- Read models the app pulls. They run with the view owner's rights so drivers and warehouse
-- staff get what a trip needs (customer name and site, what to load) without access to
-- customers, invoices or prices; each repeats the trip visibility rule.
-- ---------------------------------------------------------------------------
create view public.delivery_list
with (security_invoker = false)
as
select
  d.id, d.number, d.delivery_date, d.truck_id, d.driver_id, p.full_name as driver_name,
  d.destination_province, d.status, d.started_at, d.delivered_at, d.created_by, d.created_at,
  d.updated_at
from public.deliveries d
join public.profiles p on p.id = d.driver_id
where public.can_see_delivery(d.driver_id);

create view public.delivery_stop_details
with (security_invoker = false)
as
select
  s.id, s.delivery_id, s.customer_id, s.seq, s.dropped_at, s.updated_at,
  c.name as customer_name, c.phone as customer_phone, c.site as customer_site,
  c.province_code as customer_province
from public.delivery_stops s
join public.deliveries d on d.id = s.delivery_id
join public.customers c on c.id = s.customer_id
where public.can_see_delivery(d.driver_id);

-- One row per invoice line on a trip: what is loaded, for whom. No prices. The unit cost
-- (delivered cost once the trip is delivered, else the cost when the invoice was saved) is
-- masked for users without can_see_costs.
create view public.delivery_load
with (security_invoker = false)
as
select
  l.id as line_id, di.delivery_id, l.invoice_id, i.number as invoice_number, i.customer_id,
  l.product_id, l.qty, l.sort, di.active,
  case when public.can_see_costs() then coalesce(l.unit_cost_delivered, l.unit_cost_snapshot) end
    as unit_cost,
  di.updated_at
from public.delivery_invoices di
join public.deliveries d on d.id = di.delivery_id
join public.invoices i on i.id = di.invoice_id
join public.invoice_lines l on l.invoice_id = i.id
where public.can_see_delivery(d.driver_id);

-- docs/database.md §5.5 (decision D2): each invoice's share of the trip cost, by load weight,
-- with largest-remainder rounding so the shares add up to the trip cost exactly. If a product
-- on the trip has no weight the whole trip falls back to revenue share. Mirrored by
-- tripAllocation() in src/lib/trips.ts. Owner and office only (it shows costs and profit).
create view public.invoice_trip_allocation
with (security_invoker = false)
as
with inv as (
  select
    di.delivery_id,
    di.invoice_id,
    i.total_base_cents as revenue_base_cents,
    sum(l.qty * p.weight_kg) as load_kg,
    -- exact integer weight: thousandths of a unit × grams per unit
    sum((l.qty * 1000)::bigint::numeric * (coalesce(p.weight_kg, 0) * 1000)::bigint) as load_units,
    round(sum(l.qty * coalesce(l.unit_cost_delivered, l.unit_cost_snapshot)) * 100)::bigint
      as cogs_base_cents,
    bool_or(coalesce(p.weight_kg, 0) <= 0) as weight_missing
  from public.delivery_invoices di
  join public.invoices i on i.id = di.invoice_id
  join public.invoice_lines l on l.invoice_id = i.id
  join public.products p on p.id = l.product_id
  where di.active
  group by di.delivery_id, di.invoice_id, i.total_base_cents
),
trip as (
  select
    inv.delivery_id,
    coalesce((select sum(e.base_cents) from public.expenses e
               where e.delivery_id = inv.delivery_id and e.deleted_at is null), 0)::numeric as trip_cost,
    bool_or(inv.weight_missing) as fallback,
    sum(inv.load_units) as total_load,
    sum(inv.revenue_base_cents)::numeric as total_revenue
  from inv
  group by inv.delivery_id
),
parts as (
  select
    inv.*, t.trip_cost, t.fallback,
    case when t.fallback then inv.revenue_base_cents::numeric else inv.load_units end as basis,
    case when t.fallback then t.total_revenue else t.total_load end as total_basis
  from inv
  join trip t on t.delivery_id = inv.delivery_id
),
ranked as (
  select
    p.*,
    case when p.total_basis > 0 then div(p.trip_cost * p.basis, p.total_basis) else 0 end as floor_part,
    row_number() over (
      partition by p.delivery_id
      order by case when p.total_basis > 0 then mod(p.trip_cost * p.basis, p.total_basis) else 0 end desc,
               p.invoice_id
    ) as rn
  from parts p
),
shared as (
  select r.*, sum(r.floor_part) over (partition by r.delivery_id) as floor_sum
  from ranked r
)
select
  s.delivery_id,
  s.invoice_id,
  s.load_kg::numeric(16,3) as load_kg,
  s.revenue_base_cents,
  s.cogs_base_cents,
  (s.floor_part + case when s.total_basis > 0 and s.rn <= s.trip_cost - s.floor_sum then 1 else 0 end)::bigint
    as alloc_base_cents,
  case when s.fallback then 'revenue_fallback' else 'weight' end as allocation_method
from shared s
where public.has_role(array['owner','office']::public.app_role[]) and public.can_see_costs();

-- FR-D12: trip profit = revenue − cost of materials − trip expenses (USD).
create view public.delivery_profit
with (security_invoker = false)
as
select
  d.id as delivery_id,
  coalesce(a.revenue_base_cents, 0)::bigint as revenue_base_cents,
  coalesce(a.load_kg, 0)::numeric(16,3) as load_kg,
  coalesce(a.cogs_base_cents, 0)::bigint as cogs_base_cents,
  coalesce(e.trip_cost_base_cents, 0)::bigint as trip_cost_base_cents,
  (coalesce(a.revenue_base_cents, 0) - coalesce(a.cogs_base_cents, 0)
     - coalesce(e.trip_cost_base_cents, 0))::bigint as profit_base_cents,
  coalesce(a.allocation_method, 'weight') as allocation_method
from public.deliveries d
left join (
  select x.delivery_id, sum(x.revenue_base_cents) as revenue_base_cents, sum(x.load_kg) as load_kg,
         sum(x.cogs_base_cents) as cogs_base_cents, min(x.allocation_method) as allocation_method
  from public.invoice_trip_allocation x
  group by x.delivery_id
) a on a.delivery_id = d.id
left join (
  select ex.delivery_id, sum(ex.base_cents) as trip_cost_base_cents
  from public.expenses ex
  where ex.deleted_at is null and ex.delivery_id is not null
  group by ex.delivery_id
) e on e.delivery_id = d.id
where public.has_role(array['owner','office']::public.app_role[]) and public.can_see_costs();

-- ---------------------------------------------------------------------------
-- Internal helpers (called only from the security definer RPCs; not granted to API roles)
-- ---------------------------------------------------------------------------
-- Checks the caller may act on the trip and returns it locked. Drivers only on their own.
create function public.lock_delivery(p_delivery_id uuid, p_driver_ok boolean)
returns public.deliveries
language plpgsql
set search_path = public
as $$
declare
  v_role public.app_role := public.auth_role();
  v_d    public.deliveries;
begin
  if v_role is null or not (v_role in ('owner','office') or (p_driver_ok and v_role = 'driver')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_d from public.deliveries d where d.id = p_delivery_id for update;
  if not found then
    raise exception 'delivery_not_found' using errcode = 'P0002';
  end if;
  if v_role = 'driver' and v_d.driver_id is distinct from auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_d;
end;
$$;

-- FR-D10: drivers change trip expenses until the trip is delivered; owner and office can
-- still correct them afterwards. Nobody changes a cancelled trip.
create function public.assert_expenses_open(p_d public.deliveries)
returns void
language plpgsql
set search_path = public
as $$
begin
  if p_d.status = 'cancelled'
     or (public.auth_role() = 'driver' and p_d.status not in ('scheduled','on_the_road')) then
    raise exception 'delivery_closed' using errcode = '22023';
  end if;
end;
$$;

-- Insert or change one trip expense. p_exp: { id, category, currency, amount_minor,
-- description?, expense_date? }. A changed expense keeps the rate it was created with.
create function public.save_trip_expense(p_delivery_id uuid, p_exp jsonb, p_is_estimate boolean)
returns public.expenses
language plpgsql
set search_path = public
as $$
declare
  v_id       uuid := (p_exp ->> 'id')::uuid;
  v_category public.expense_category := (p_exp ->> 'category')::public.expense_category;
  v_currency public.currency_code := (p_exp ->> 'currency')::public.currency_code;
  v_amount   bigint := (p_exp ->> 'amount_minor')::bigint;
  v_note     text := nullif(btrim(p_exp ->> 'description'), '');
  v_date     date := coalesce((p_exp ->> 'expense_date')::date, public.business_today());
  v_step     integer;
  v_rate     numeric;
  v_row      public.expenses;
begin
  if v_id is null or v_category is null or v_category = 'overhead' or v_currency is null
     or v_amount is null or v_amount <= 0 or v_date > public.business_today() then
    raise exception 'invalid_expense' using errcode = '22023';
  end if;
  select s.khr_rounding_step into v_step from public.app_settings s;
  if v_currency = 'KHR' and v_amount % v_step <> 0 then
    raise exception 'khr_amount_step' using errcode = '22023';  -- decision D3
  end if;

  select * into v_row from public.expenses e where e.id = v_id for update;
  if found then
    if v_row.delivery_id is distinct from p_delivery_id or v_row.deleted_at is not null then
      raise exception 'expense_not_found' using errcode = 'P0002';
    end if;
    update public.expenses
       set category = v_category, currency = v_currency, amount_minor = v_amount,
           base_cents = public.to_base_cents(v_amount, v_currency, v_row.fx_rate),
           description = v_note, is_estimate = p_is_estimate
     where id = v_id
    returning * into v_row;
    return v_row;
  end if;

  v_rate := public.rate_on(v_date);
  if v_rate is null then
    raise exception 'no_exchange_rate' using errcode = '22023';
  end if;
  insert into public.expenses
    (id, expense_date, category, delivery_id, description, currency, amount_minor, fx_rate,
     base_cents, is_estimate, created_by)
  values
    (v_id, v_date, v_category, p_delivery_id, v_note, v_currency, v_amount, v_rate,
     public.to_base_cents(v_amount, v_currency, v_rate), p_is_estimate, auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: create_delivery (owner, office) — FR-D1..D6
-- Payload: id, delivery_date, truck_id, driver_id, destination_province?,
--          invoice_ids: [uuid], stops?: [{ id, customer_id }] in drop-off order,
--          expenses?: [{ id, category, currency, amount_minor, description? }]  (estimates)
-- ---------------------------------------------------------------------------
create function public.create_delivery(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_role     public.app_role := public.auth_role();
  v_id       uuid := (p_payload ->> 'id')::uuid;
  v_date     date := (p_payload ->> 'delivery_date')::date;
  v_truck    uuid := (p_payload ->> 'truck_id')::uuid;
  v_driver   uuid := (p_payload ->> 'driver_id')::uuid;
  v_dest     text := nullif(btrim(p_payload ->> 'destination_province'), '');
  v_invoices jsonb := p_payload -> 'invoice_ids';
  v_stops    jsonb := p_payload -> 'stops';
  v_expenses jsonb := coalesce(p_payload -> 'expenses', '[]'::jsonb);
  v_ids      uuid[];
  v_stop_ids uuid[];   -- customers, in drop-off order
  v_stop_row uuid[];   -- ids of the stop rows (client-generated when planned offline)
  v_inv      public.invoices;
  v_inv_id   uuid;
  v_exp      jsonb;
  v_number   text;
begin
  if v_role is null or v_role not in ('owner','office') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'create_delivery');
  if v_result is not null then
    return v_result;
  end if;

  if v_id is null or v_date is null then
    raise exception 'invalid_delivery' using errcode = '22023';
  end if;
  if exists (select 1 from public.deliveries d where d.id = v_id) then
    raise exception 'delivery_exists' using errcode = '23505';
  end if;
  if not exists (select 1 from public.trucks t where t.id = v_truck and t.active) then
    raise exception 'truck_not_found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = v_driver and p.role = 'driver' and p.active) then
    raise exception 'driver_not_found' using errcode = 'P0002';
  end if;
  if v_dest is not null and not exists (select 1 from public.provinces pr where pr.code = v_dest) then
    raise exception 'unknown_province' using errcode = '22023';
  end if;
  if jsonb_typeof(v_invoices) is distinct from 'array' or jsonb_array_length(v_invoices) = 0 then
    raise exception 'no_invoices' using errcode = '22023';  -- FR-D2
  end if;

  select array_agg(x.value::uuid order by x.ordinality) into v_ids
    from jsonb_array_elements_text(v_invoices) with ordinality x;
  if (select count(distinct u) from unnest(v_ids) u) <> array_length(v_ids, 1) then
    raise exception 'invalid_delivery' using errcode = '22023';
  end if;

  -- Every order must exist, not be void, and not already be on a truck.
  foreach v_inv_id in array v_ids loop
    select * into v_inv from public.invoices i where i.id = v_inv_id for update;
    if not found then
      raise exception 'invoice_not_found' using errcode = 'P0002';
    end if;
    if v_inv.status = 'void' then
      raise exception 'invoice_void' using errcode = '22023';
    end if;
    if exists (select 1 from public.delivery_invoices di where di.invoice_id = v_inv_id and di.active) then
      raise exception 'invoice_on_delivery' using errcode = '22023';
    end if;
  end loop;

  -- FR-D5: one stop per customer. The given order must cover exactly the orders' customers;
  -- without one, stops follow the order the invoices were chosen in.
  if jsonb_typeof(v_stops) = 'array' and jsonb_array_length(v_stops) > 0 then
    select array_agg((x.value ->> 'customer_id')::uuid order by x.ordinality),
           array_agg(coalesce((x.value ->> 'id')::uuid, gen_random_uuid()) order by x.ordinality)
      into v_stop_ids, v_stop_row
      from jsonb_array_elements(v_stops) with ordinality x;
    if array_position(v_stop_ids, null) is not null
       or (select count(distinct u) from unnest(v_stop_ids) u) <> array_length(v_stop_ids, 1)
       or exists (select i.customer_id from public.invoices i where i.id = any (v_ids)
                  except select unnest(v_stop_ids))
       or exists (select unnest(v_stop_ids)
                  except select i.customer_id from public.invoices i where i.id = any (v_ids)) then
      raise exception 'invalid_stops' using errcode = '22023';
    end if;
  else
    select array_agg(c.customer_id order by c.first_pos) into v_stop_ids
      from (select i.customer_id, min(array_position(v_ids, i.id)) as first_pos
              from public.invoices i where i.id = any (v_ids)
             group by i.customer_id) c;
    select array_agg(gen_random_uuid()) into v_stop_row from unnest(v_stop_ids);
  end if;

  -- FR-D4: the destination defaults to the province of the last stop's customer.
  if v_dest is null then
    select c.province_code into v_dest
      from public.customers c where c.id = v_stop_ids[array_length(v_stop_ids, 1)];
  end if;

  v_number := public.next_doc_number('DLV');
  insert into public.deliveries
    (id, number, delivery_date, truck_id, driver_id, destination_province, status, created_by)
  values (v_id, v_number, v_date, v_truck, v_driver, v_dest, 'scheduled', auth.uid());

  insert into public.delivery_invoices (delivery_id, invoice_id)
  select v_id, u from unnest(v_ids) u;

  insert into public.delivery_stops (id, delivery_id, customer_id, seq)
  select s.id, v_id, s.customer_id, s.ordinality::integer
    from unnest(v_stop_row, v_stop_ids) with ordinality s (id, customer_id, ordinality);

  -- FR-D6: planned trip costs are saved as estimates; the driver corrects them on the road.
  for v_exp in select * from jsonb_array_elements(v_expenses) loop
    perform public.save_trip_expense(v_id, v_exp - 'expense_date', true);
  end loop;

  -- audit_log rows are written by the table triggers.
  v_result := jsonb_build_object('id', v_id, 'number', v_number, 'destination_province', v_dest);
  perform public.store_mutation(p_idempotency_key, 'create_delivery', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: set_delivery_status (owner, office, driver on own trips) — FR-D8, FR-S6
-- scheduled → on_the_road → delivered. Asking for the status the trip already has is a
-- no-op, so an offline retry is safe. p_at is when it happened on the device.
-- On delivered: posts the sale stock movements at the current average cost, releases the
-- reservations and closes any stop not yet ticked.
-- ---------------------------------------------------------------------------
create function public.set_delivery_status(
  p_delivery_id uuid,
  p_status      public.delivery_status,
  p_at          timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_d    public.deliveries := public.lock_delivery(p_delivery_id, true);
  v_at   timestamptz := least(coalesce(p_at, now()), now());
  v_line record;
  v_cost numeric(14,4);
begin
  if v_d.status = p_status then
    return jsonb_build_object('id', v_d.id, 'status', v_d.status);
  end if;

  if v_d.status = 'scheduled' and p_status = 'on_the_road' then
    update public.deliveries set status = 'on_the_road', started_at = v_at where id = v_d.id;

  elsif v_d.status = 'on_the_road' and p_status = 'delivered' then
    -- Products are locked in a fixed order so two trips delivered at once cannot deadlock.
    for v_line in
      select l.id, l.product_id, l.qty
        from public.delivery_invoices di
        join public.invoice_lines l on l.invoice_id = di.invoice_id
       where di.delivery_id = v_d.id and di.active
       order by l.product_id, l.id
    loop
      select p.avg_cost into v_cost from public.products p where p.id = v_line.product_id for update;

      insert into public.stock_movements
        (product_id, qty, reason, unit_cost, ref_type, ref_id, moved_at, created_by)
      values (v_line.product_id, -v_line.qty, 'sale', v_cost, 'delivery', v_d.id, v_at, auth.uid());

      update public.invoice_lines set unit_cost_delivered = v_cost where id = v_line.id;

      update public.stock_reservations
         set released_at = v_at
       where invoice_line_id = v_line.id and released_at is null;
    end loop;

    update public.delivery_stops
       set dropped_at = v_at, dropped_by = auth.uid()
     where delivery_id = v_d.id and dropped_at is null;

    -- Bump the rows so the offline pull re-reads the load with its delivered cost.
    update public.delivery_invoices set updated_at = now() where delivery_id = v_d.id;

    update public.deliveries
       set status = 'delivered', delivered_at = v_at
     where id = v_d.id;
  else
    raise exception 'invalid_status_change' using errcode = '22023';
  end if;

  -- audit_log rows are written by the table triggers.
  return jsonb_build_object('id', v_d.id, 'status', p_status);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mark_stop_dropped (owner, office, driver on own trips) — FR-D9. Only on the road.
-- ---------------------------------------------------------------------------
create function public.mark_stop_dropped(
  p_stop_id uuid,
  p_dropped boolean,
  p_at      timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_delivery_id uuid;
  v_d           public.deliveries;
  v_at          timestamptz := least(coalesce(p_at, now()), now());
begin
  if public.auth_role() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select s.delivery_id into v_delivery_id from public.delivery_stops s where s.id = p_stop_id;
  if not found then
    -- Same answer as for a trip the caller may not touch, so stop ids cannot be probed.
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_d := public.lock_delivery(v_delivery_id, true);
  if v_d.status <> 'on_the_road' then
    raise exception 'trip_not_on_the_road' using errcode = '22023';
  end if;

  update public.delivery_stops
     set dropped_at = case when p_dropped then coalesce(dropped_at, v_at) end,
         dropped_by = case when p_dropped then coalesce(dropped_by, auth.uid()) end
   where id = p_stop_id;

  return jsonb_build_object('id', p_stop_id, 'dropped', p_dropped);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: reorder_stops (owner, office, driver on own trips) — FR-D5
-- ---------------------------------------------------------------------------
create function public.reorder_stops(p_delivery_id uuid, p_customer_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_d public.deliveries := public.lock_delivery(p_delivery_id, true);
begin
  if v_d.status not in ('scheduled','on_the_road') then
    raise exception 'delivery_closed' using errcode = '22023';
  end if;
  if p_customer_ids is null
     or (select count(distinct u) from unnest(p_customer_ids) u) <> coalesce(array_length(p_customer_ids, 1), 0)
     or (select count(*) from public.delivery_stops s where s.delivery_id = v_d.id)
          <> coalesce(array_length(p_customer_ids, 1), 0)
     or exists (select 1 from public.delivery_stops s
                 where s.delivery_id = v_d.id and not (s.customer_id = any (p_customer_ids))) then
    raise exception 'invalid_stops' using errcode = '22023';
  end if;

  update public.delivery_stops s
     set seq = o.ordinality::integer
    from unnest(p_customer_ids) with ordinality o (customer_id, ordinality)
   where s.delivery_id = v_d.id and s.customer_id = o.customer_id and s.seq <> o.ordinality;

  return jsonb_build_object('id', v_d.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: set_delivery_destination (owner, office, driver on own trips) — FR-D11
-- ---------------------------------------------------------------------------
create function public.set_delivery_destination(p_delivery_id uuid, p_province text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_d public.deliveries := public.lock_delivery(p_delivery_id, true);
begin
  if v_d.status not in ('scheduled','on_the_road') then
    raise exception 'delivery_closed' using errcode = '22023';
  end if;
  if not exists (select 1 from public.provinces pr where pr.code = p_province) then
    raise exception 'unknown_province' using errcode = '22023';
  end if;
  update public.deliveries set destination_province = p_province
   where id = v_d.id and destination_province is distinct from p_province;
  return jsonb_build_object('id', v_d.id, 'destination_province', p_province);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: add_trip_expense (owner, office, driver on own trips) — FR-D10
-- Payload: id, delivery_id, category, currency, amount_minor, description?, expense_date?
-- Sending the id of an existing expense on the same trip changes it.
-- ---------------------------------------------------------------------------
create function public.add_trip_expense(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_d      public.deliveries;
  v_row    public.expenses;
begin
  if public.auth_role() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_result := public.mutation_result(p_idempotency_key, 'add_trip_expense');
  if v_result is not null then
    return v_result;
  end if;

  v_d := public.lock_delivery((p_payload ->> 'delivery_id')::uuid, true);
  perform public.assert_expenses_open(v_d);
  v_row := public.save_trip_expense(v_d.id, p_payload, false);

  -- audit_log row written by the expenses trigger.
  v_result := jsonb_build_object('id', v_row.id, 'fx_rate', v_row.fx_rate, 'base_cents', v_row.base_cents);
  perform public.store_mutation(p_idempotency_key, 'add_trip_expense', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: delete_expense (trip expense: owner, office, driver on own trips; overhead: owner,
-- office). The row is kept with deleted_at. Removing it twice is a no-op.
-- ---------------------------------------------------------------------------
create function public.delete_expense(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_delivery_id uuid;
  v_d           public.deliveries;
begin
  if public.auth_role() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select e.delivery_id into v_delivery_id from public.expenses e where e.id = p_id;
  if not found then
    raise exception 'forbidden' using errcode = '42501';  -- ids cannot be probed
  end if;

  if v_delivery_id is null then
    if not public.has_role(array['owner','office']::public.app_role[]) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  else
    v_d := public.lock_delivery(v_delivery_id, true);
    perform public.assert_expenses_open(v_d);
  end if;

  update public.expenses
     set deleted_at = now(), deleted_by = auth.uid()
   where id = p_id and deleted_at is null;

  return jsonb_build_object('id', p_id, 'deleted', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: cancel_delivery (owner, office). Only before the truck leaves. The orders go back
-- to "waiting for a truck" and stay reserved; the planned costs are removed.
-- ---------------------------------------------------------------------------
create function public.cancel_delivery(p_delivery_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_d public.deliveries := public.lock_delivery(p_delivery_id, false);
begin
  if v_d.status = 'cancelled' then
    return jsonb_build_object('id', v_d.id, 'status', 'cancelled');
  end if;
  if v_d.status <> 'scheduled' then
    raise exception 'delivery_started' using errcode = '22023';
  end if;

  update public.deliveries set status = 'cancelled', cancelled_at = now() where id = v_d.id;
  update public.delivery_invoices set active = false where delivery_id = v_d.id and active;
  update public.expenses set deleted_at = now(), deleted_by = auth.uid()
   where delivery_id = v_d.id and deleted_at is null;

  return jsonb_build_object('id', v_d.id, 'status', 'cancelled');
end;
$$;

-- ---------------------------------------------------------------------------
-- void_invoice: an invoice on a truck cannot be voided (FR-I15); cancel the trip first.
-- Otherwise identical to 0003_sales.sql.
-- ---------------------------------------------------------------------------
create or replace function public.void_invoice(p_idempotency_key uuid, p_invoice_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_inv    public.invoices;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if not public.is_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'void_invoice');
  if v_result is not null then
    return v_result;
  end if;

  if v_reason is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into v_inv from public.invoices i where i.id = p_invoice_id for update;
  if not found then
    raise exception 'invoice_not_found' using errcode = 'P0002';
  end if;
  if v_inv.status = 'void' then
    raise exception 'invoice_void' using errcode = '22023';
  end if;
  if exists (select 1 from public.payments pm where pm.invoice_id = p_invoice_id) then
    raise exception 'invoice_has_payments' using errcode = '22023';
  end if;
  if exists (select 1 from public.delivery_invoices di where di.invoice_id = p_invoice_id and di.active) then
    raise exception 'invoice_on_delivery' using errcode = '22023';
  end if;

  update public.invoices
     set status = 'void', void_reason = v_reason, voided_at = now(), voided_by = auth.uid()
   where id = p_invoice_id;

  update public.stock_reservations sr
     set released_at = now()
    from public.invoice_lines l
   where l.invoice_id = p_invoice_id and sr.invoice_line_id = l.id and sr.released_at is null;

  -- audit_log row written by the invoices trigger.
  v_result := jsonb_build_object('invoice_id', p_invoice_id, 'status', 'void');
  perform public.store_mutation(p_idempotency_key, 'void_invoice', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS policies (docs/database.md §8)
-- deliveries / stops / trip invoices: owner, office, sales, warehouse read all; a driver
-- reads their own trips. expenses: owner and office read all; a driver reads those of their
-- own trips; sales and warehouse none. All writes go through the RPCs above.
-- Drivers get the customer name and site of their stops through delivery_stop_details and
-- what to unload through delivery_load, so customers and invoices stay closed to them.
-- ---------------------------------------------------------------------------
revoke all on public.deliveries, public.delivery_invoices, public.delivery_stops, public.expenses,
              public.delivery_list, public.delivery_stop_details, public.delivery_load,
              public.invoice_trip_allocation, public.delivery_profit
  from anon, authenticated;

revoke execute on function public.lock_delivery(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.assert_expenses_open(public.deliveries) from public, anon, authenticated;
revoke execute on function public.save_trip_expense(uuid, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.can_see_delivery(uuid) from public, anon;
revoke execute on function public.create_delivery(uuid, jsonb) from public, anon;
revoke execute on function public.set_delivery_status(uuid, public.delivery_status, timestamptz) from public, anon;
revoke execute on function public.mark_stop_dropped(uuid, boolean, timestamptz) from public, anon;
revoke execute on function public.reorder_stops(uuid, uuid[]) from public, anon;
revoke execute on function public.set_delivery_destination(uuid, text) from public, anon;
revoke execute on function public.add_trip_expense(uuid, jsonb) from public, anon;
revoke execute on function public.delete_expense(uuid) from public, anon;
revoke execute on function public.cancel_delivery(uuid) from public, anon;

grant execute on function public.can_see_delivery(uuid) to authenticated;
grant execute on function public.create_delivery(uuid, jsonb) to authenticated;
grant execute on function public.set_delivery_status(uuid, public.delivery_status, timestamptz) to authenticated;
grant execute on function public.mark_stop_dropped(uuid, boolean, timestamptz) to authenticated;
grant execute on function public.reorder_stops(uuid, uuid[]) to authenticated;
grant execute on function public.set_delivery_destination(uuid, text) to authenticated;
grant execute on function public.add_trip_expense(uuid, jsonb) to authenticated;
grant execute on function public.delete_expense(uuid) to authenticated;
grant execute on function public.cancel_delivery(uuid) to authenticated;

grant select on public.deliveries to authenticated;
create policy deliveries_select on public.deliveries for select to authenticated
  using ((select public.has_role(array['owner','office','sales','warehouse']::public.app_role[]))
         or ((select public.auth_role()) = 'driver' and driver_id = (select auth.uid())));

grant select on public.delivery_invoices to authenticated;
create policy delivery_invoices_select on public.delivery_invoices for select to authenticated
  using (exists (select 1 from public.deliveries d where d.id = delivery_invoices.delivery_id));

grant select on public.delivery_stops to authenticated;
create policy delivery_stops_select on public.delivery_stops for select to authenticated
  using (exists (select 1 from public.deliveries d where d.id = delivery_stops.delivery_id));

grant select on public.expenses to authenticated;
create policy expenses_select on public.expenses for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[]))
         or ((select public.auth_role()) = 'driver' and delivery_id is not null
             and exists (select 1 from public.deliveries d where d.id = expenses.delivery_id)));

grant select on public.delivery_list, public.delivery_stop_details, public.delivery_load,
                public.invoice_trip_allocation, public.delivery_profit to authenticated;

-- Realtime (docs/architecture.md §5.4): the office board follows trips as drivers work.
-- Row level security above decides who receives which change.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.deliveries, public.delivery_stops, public.expenses;
  end if;
end;
$$;
