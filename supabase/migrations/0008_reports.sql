-- 0008_reports.sql — Phase 5: overhead expenses (FR-E1..E3) and profit reports (FR-R1..R4).
-- (docs/development-plan.md calls this 0006_reports.sql; 0006 and 0007 were already taken.)
--
-- How the reports count, so they can be checked by hand (all figures USD cents):
--   * A sale counts on its INVOICE DATE (owner decision, December 2026), delivered or not.
--     Void invoices never count.
--   * Revenue           = Σ invoices.total_base_cents.
--   * Cost of materials = Σ over invoice lines of round(qty × unit cost × 100), where the unit
--     cost is the average cost fixed at delivery, or the cost when the invoice was saved if
--     the trip is not delivered yet.
--   * Trip costs and overhead count on their EXPENSE DATE; removed expenses never count.
--     Planned trip costs (estimates) count like in the trip profit (delivery_profit).
--   * Net profit = revenue − cost of materials − trip costs − overhead.
-- Reports are for owner and office users who may see costs.

-- ---------------------------------------------------------------------------
-- Overhead expenses: what kind (FR-E1: rent, wages, utilities, maintenance).
-- ---------------------------------------------------------------------------
create type public.overhead_kind as enum ('rent', 'wages', 'utilities', 'maintenance', 'other');

alter table public.expenses add column overhead_kind public.overhead_kind;
update public.expenses set overhead_kind = 'other' where category = 'overhead';
alter table public.expenses
  add constraint expenses_overhead_has_kind check ((category = 'overhead') = (overhead_kind is not null));

-- ---------------------------------------------------------------------------
-- RPC: add_overhead_expense (owner, office) — FR-E1, FR-E2.
-- Payload: { id, kind, currency, amount_minor, description?, expense_date? }
-- The rate is the one in force on the expense date. Removal: delete_expense (0005).
-- ---------------------------------------------------------------------------
create function public.add_overhead_expense(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_id       uuid := (p_payload ->> 'id')::uuid;
  v_kind     public.overhead_kind := (p_payload ->> 'kind')::public.overhead_kind;
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_amount   bigint := (p_payload ->> 'amount_minor')::bigint;
  v_note     text := nullif(btrim(p_payload ->> 'description'), '');
  v_date     date := coalesce((p_payload ->> 'expense_date')::date, public.business_today());
  v_step     integer;
  v_rate     numeric;
  v_row      public.expenses;
begin
  if not public.has_role(array['owner','office']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_result := public.mutation_result(p_idempotency_key, 'add_overhead_expense');
  if v_result is not null then
    return v_result;
  end if;

  if v_id is null or v_kind is null or v_currency is null or v_amount is null or v_amount <= 0
     or v_date > public.business_today() or length(coalesce(v_note, '')) > 200 then
    raise exception 'invalid_expense' using errcode = '22023';
  end if;
  select s.khr_rounding_step into v_step from public.app_settings s;
  if v_currency = 'KHR' and v_amount % v_step <> 0 then
    raise exception 'khr_amount_step' using errcode = '22023';  -- decision D3
  end if;
  v_rate := public.rate_on(v_date);
  if v_rate is null then
    raise exception 'no_exchange_rate' using errcode = '22023';
  end if;

  insert into public.expenses
    (id, expense_date, category, overhead_kind, description, currency, amount_minor, fx_rate,
     base_cents, created_by)
  values
    (v_id, v_date, 'overhead', v_kind, v_note, v_currency, v_amount, v_rate,
     public.to_base_cents(v_amount, v_currency, v_rate), auth.uid())
  returning * into v_row;

  -- audit_log row written by the expenses trigger.
  v_result := jsonb_build_object(
    'id', v_row.id, 'expense_date', v_row.expense_date, 'fx_rate', v_row.fx_rate,
    'base_cents', v_row.base_cents);
  perform public.store_mutation(p_idempotency_key, 'add_overhead_expense', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Report helpers
-- ---------------------------------------------------------------------------
-- Who may read profit figures: owner and office, unless costs are switched off for them.
create function public.can_see_reports()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_role(array['owner','office']::public.app_role[]) and public.can_see_costs();
$$;

-- Cost of one invoice line in USD cents. Mirrored by lineCogsCents() in src/lib/reports.ts.
create function public.line_cogs_cents(p_qty numeric, p_unit_cost numeric)
returns bigint
language sql
immutable
set search_path = public
as $$
  select round(p_qty * coalesce(p_unit_cost, 0) * 100)::bigint;
$$;

-- One row per invoice line that counts in the reports. Internal; not granted to API roles.
create view public.report_lines
with (security_invoker = false)
as
select
  i.invoice_date as day,
  i.id as invoice_id,
  i.customer_id,
  l.product_id,
  l.qty,
  public.to_base_cents(l.line_total_minor, i.currency, i.fx_rate) as revenue_base_cents,
  public.line_cogs_cents(l.qty, coalesce(l.unit_cost_delivered, l.unit_cost_snapshot)) as cogs_base_cents
from public.invoice_lines l
join public.invoices i on i.id = l.invoice_id
where i.status <> 'void';

-- ---------------------------------------------------------------------------
-- pnl_daily (FR-R1, FR-R2): one row per day on which something counted.
-- ---------------------------------------------------------------------------
create view public.pnl_daily
with (security_invoker = false)
as
with sales as (
  select i.invoice_date as day, count(*)::integer as invoices, sum(i.total_base_cents)::bigint as revenue
  from public.invoices i
  where i.status <> 'void'
  group by i.invoice_date
),
materials as (
  select r.day, sum(r.cogs_base_cents)::bigint as cogs
  from public.report_lines r
  group by r.day
),
spent as (
  select
    e.expense_date as day,
    coalesce(sum(e.base_cents) filter (where e.category = 'fuel'), 0)::bigint      as fuel,
    coalesce(sum(e.base_cents) filter (where e.category = 'loading'), 0)::bigint   as loading,
    coalesce(sum(e.base_cents) filter (where e.category = 'unloading'), 0)::bigint as unloading,
    coalesce(sum(e.base_cents) filter (where e.category = 'other'), 0)::bigint     as other_trip,
    coalesce(sum(e.base_cents) filter (where e.category = 'overhead'), 0)::bigint  as overhead
  from public.expenses e
  where e.deleted_at is null
  group by e.expense_date
),
days as (
  select day from sales
  union
  select day from spent
)
select
  d.day,
  coalesce(s.invoices, 0)   as invoices,
  coalesce(s.revenue, 0)    as revenue_base_cents,
  coalesce(m.cogs, 0)       as cogs_base_cents,
  coalesce(x.fuel, 0)       as fuel_base_cents,
  coalesce(x.loading, 0)    as loading_base_cents,
  coalesce(x.unloading, 0)  as unloading_base_cents,
  coalesce(x.other_trip, 0) as other_trip_base_cents,
  coalesce(x.overhead, 0)   as overhead_base_cents,
  (coalesce(s.revenue, 0) - coalesce(m.cogs, 0) - coalesce(x.fuel, 0) - coalesce(x.loading, 0)
     - coalesce(x.unloading, 0) - coalesce(x.other_trip, 0) - coalesce(x.overhead, 0))::bigint
    as net_base_cents
from days d
left join sales s on s.day = d.day
left join materials m on m.day = d.day
left join spent x on x.day = d.day
where public.can_see_reports();

-- ---------------------------------------------------------------------------
-- profit_by_product (FR-R3): quantity sold, revenue and cost per product in a period.
-- Line revenue is before the invoice discount and KHR rounding, so the report shows the
-- difference to the P&L revenue as its own row ("discounts and rounding").
-- ---------------------------------------------------------------------------
create function public.profit_by_product(p_from date, p_to date)
returns table (
  product_id         uuid,
  sku                text,
  name_en            text,
  name_km            text,
  unit               public.product_unit,
  qty                numeric,
  revenue_base_cents bigint,
  cogs_base_cents    bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_see_reports() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  return query
    select p.id, p.sku, p.name_en, p.name_km, p.unit,
           sum(r.qty), sum(r.revenue_base_cents)::bigint, sum(r.cogs_base_cents)::bigint
      from public.report_lines r
      join public.products p on p.id = r.product_id
     where r.day between p_from and p_to
     group by p.id, p.sku, p.name_en, p.name_km, p.unit
     order by sum(r.revenue_base_cents) desc, p.name_en;
end;
$$;

-- ---------------------------------------------------------------------------
-- profit_by_customer (FR-R4): invoices, revenue, cost of materials and the trip costs
-- allocated to those invoices (by load weight, decision D2), plus what the customer owes
-- today. Customers who only owe money are listed too, so "owed" adds up to money to collect.
-- ---------------------------------------------------------------------------
create function public.profit_by_customer(p_from date, p_to date)
returns table (
  customer_id        uuid,
  name               text,
  invoices           integer,
  revenue_base_cents bigint,
  cogs_base_cents    bigint,
  trip_base_cents    bigint,
  net_base_cents     bigint,
  owed_base_cents    bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_see_reports() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  return query
    with sold as (
      select i.customer_id as cid, count(*)::integer as invoices,
             sum(i.total_base_cents)::bigint as revenue,
             sum(coalesce(c.cogs, 0))::bigint as cogs,
             sum(coalesce(a.alloc_base_cents, 0))::bigint as trip
        from public.invoices i
        left join (
          select r.invoice_id, sum(r.cogs_base_cents) as cogs
            from public.report_lines r
           group by r.invoice_id
        ) c on c.invoice_id = i.id
        left join public.invoice_trip_allocation a on a.invoice_id = i.id
       where i.status <> 'void' and i.invoice_date between p_from and p_to
       group by i.customer_id
    )
    select cu.id, cu.name,
           coalesce(s.invoices, 0),
           coalesce(s.revenue, 0)::bigint,
           coalesce(s.cogs, 0)::bigint,
           coalesce(s.trip, 0)::bigint,
           (coalesce(s.revenue, 0) - coalesce(s.cogs, 0) - coalesce(s.trip, 0))::bigint,
           coalesce(b.balance_base_cents, 0)::bigint
      from public.customers cu
      left join sold s on s.cid = cu.id
      left join public.customer_balances b on b.customer_id = cu.id
     where s.cid is not null or coalesce(b.balance_base_cents, 0) > 0
     order by coalesce(s.revenue, 0) desc, cu.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on public.report_lines from public, anon, authenticated;
revoke execute on function public.add_overhead_expense(uuid, jsonb) from public, anon;
revoke execute on function public.can_see_reports() from public, anon;
revoke execute on function public.line_cogs_cents(numeric, numeric) from public, anon;
revoke execute on function public.profit_by_product(date, date) from public, anon;
revoke execute on function public.profit_by_customer(date, date) from public, anon;

grant execute on function public.add_overhead_expense(uuid, jsonb) to authenticated;
grant execute on function public.can_see_reports() to authenticated;
grant execute on function public.line_cogs_cents(numeric, numeric) to authenticated;
grant execute on function public.profit_by_product(date, date) to authenticated;
grant execute on function public.profit_by_customer(date, date) to authenticated;
grant select on public.pnl_daily to authenticated;
