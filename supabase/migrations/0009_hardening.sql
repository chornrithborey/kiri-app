-- 0009_hardening.sql — Phase 6 security review (NFR-3, NFR-4). No change in behaviour for
-- the app; it closes gaps found by reading the grants, policies and triggers in the catalog.

-- 1. pnl_daily was created with the platform's default privileges: every privilege for anon
--    and authenticated. It never returned rows to signed-out callers (its can_see_reports()
--    check is not executable by anon), but the grants should not exist. Read-only for
--    signed-in users, nothing for anyone else.
revoke all on public.pnl_daily from public, anon, authenticated;
grant select on public.pnl_daily to authenticated;

-- 2. New tables and views in this schema no longer start with privileges for signed-out
--    callers. Every migration grants what it needs explicitly.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- 3. Profiles are changed only through save_user (0007), which stops the owner from locking
--    themselves out and keeps cost visibility consistent with the role (decision D6). The
--    direct update path from 0001 is closed.
drop policy profiles_update_owner on public.profiles;
revoke update on public.profiles from authenticated;

-- 4. Suppliers and trucks are edited straight on the table by owner and office; record who
--    changed what, like every other master table (NFR-4).
create trigger suppliers_audit
  after insert or update or delete on public.suppliers
  for each row execute function public.audit_row();
create trigger trucks_audit
  after insert or update or delete on public.trucks
  for each row execute function public.audit_row();

-- 5. The same offline command can reach the server twice at the same moment (two tabs, or an
--    app that was killed mid-sync and re-sends while the first request is still running).
--    Both calls used to pass the "key not seen yet" check; the second then failed on a
--    duplicate key and the app showed a failed command although the work was saved. The key
--    is now locked for the length of the transaction, so the second call waits and gets the
--    stored result of the first.
create or replace function public.mutation_result(p_key uuid, p_rpc text)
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

  perform pg_advisory_xact_lock(hashtextextended(p_key::text, 0));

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
revoke execute on function public.mutation_result(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Data import (development plan, phase 6): open invoices from the previous system.
--    Products, customers and opening stock are imported with the existing upsert_product and
--    upsert_customer RPCs. An invoice that was sold and delivered before the app existed is
--    brought in as an OPENING BALANCE: what the customer still owes, without lines.
--      - it counts in the customer's balance and credit check, and takes payments normally;
--      - it reserves no stock and can never be put on a truck;
--      - it is not revenue in the reports (the sale happened before the books started).
-- ---------------------------------------------------------------------------
alter table public.invoices add column is_opening boolean not null default false;

-- Column added at the end; the view still runs with the caller's rights.
create or replace view public.invoice_summaries
with (security_invoker = true)
as
select
  i.id, i.number, i.customer_id, i.invoice_date, i.terms, i.due_date, i.currency, i.fx_rate,
  i.subtotal_minor, i.discount_minor, i.rounding_minor, i.total_minor, i.total_base_cents,
  i.status, i.over_credit_limit, i.note, i.void_reason, i.created_by, i.created_at, i.updated_at,
  b.paid_minor, b.balance_minor, b.balance_base_cents,
  i.is_opening
from public.invoices i
join public.invoice_balances b on b.invoice_id = i.id;

create function public.forbid_opening_on_trip()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (select 1 from public.invoices i where i.id = new.invoice_id and i.is_opening) then
    raise exception 'opening_invoice_not_deliverable' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function public.forbid_opening_on_trip() from public, anon, authenticated;
create trigger delivery_invoices_no_opening
  before insert on public.delivery_invoices
  for each row execute function public.forbid_opening_on_trip();

-- RPC: import_open_invoice (owner, office).
-- Payload: id, customer_id, invoice_date, due_date?, currency, amount_minor (still owed),
--          reference? (the number in the previous system).
-- The rate is the one in force on the invoice date; when the app has no rate that old, the
-- rate in force today (the day the document is created here).
create function public.import_open_invoice(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_id       uuid := (p_payload ->> 'id')::uuid;
  v_customer uuid := (p_payload ->> 'customer_id')::uuid;
  v_date     date := (p_payload ->> 'invoice_date')::date;
  v_due      date := coalesce((p_payload ->> 'due_date')::date, (p_payload ->> 'invoice_date')::date);
  v_currency public.currency_code := (p_payload ->> 'currency')::public.currency_code;
  v_amount   bigint := (p_payload ->> 'amount_minor')::bigint;
  v_ref      text := nullif(btrim(p_payload ->> 'reference'), '');
  v_rate     numeric;
  v_step     integer;
  v_number   text;
begin
  if not public.has_role(array['owner','office']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'import_open_invoice');
  if v_result is not null then
    return v_result;
  end if;

  if v_id is null or v_currency is null or v_amount is null or v_amount <= 0 then
    raise exception 'invalid_invoice' using errcode = '22023';
  end if;
  if exists (select 1 from public.invoices i where i.id = v_id) then
    raise exception 'invoice_exists' using errcode = '23505';
  end if;
  if v_date is null or v_date > public.business_today() or v_due < v_date then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customers c where c.id = v_customer) then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;

  select s.khr_rounding_step into v_step from public.app_settings s;
  if v_currency = 'KHR' and v_amount % v_step <> 0 then
    raise exception 'khr_amount_step' using errcode = '22023';
  end if;
  v_rate := coalesce(public.rate_on(v_date), public.rate_on(public.business_today()));
  if v_rate is null then
    raise exception 'no_exchange_rate' using errcode = '22023';
  end if;

  v_number := public.next_doc_number('INV');
  insert into public.invoices
    (id, number, customer_id, invoice_date, terms, due_date, currency, fx_rate, subtotal_minor,
     discount_minor, rounding_minor, total_minor, total_base_cents, status, over_credit_limit,
     note, created_by, is_opening)
  values
    (v_id, v_number, v_customer, v_date, 'on_receipt', v_due, v_currency, v_rate, v_amount,
     0, 0, v_amount, public.to_base_cents(v_amount, v_currency, v_rate), 'unpaid', false,
     v_ref, auth.uid(), true);

  -- audit_log row written by the invoices audit trigger.
  v_result := jsonb_build_object('id', v_id, 'number', v_number);
  perform public.store_mutation(p_idempotency_key, 'import_open_invoice', v_result);
  return v_result;
end;
$$;
revoke execute on function public.import_open_invoice(uuid, jsonb) from public, anon;
grant execute on function public.import_open_invoice(uuid, jsonb) to authenticated;

-- Reports (0008): opening balances are not sales of the period. Only the "sales" parts
-- change; what a customer owes still includes them.
create or replace view public.pnl_daily
with (security_invoker = false)
as
with sales as (
  select i.invoice_date as day, count(*)::integer as invoices, sum(i.total_base_cents)::bigint as revenue
  from public.invoices i
  where i.status <> 'void' and not i.is_opening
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

create or replace function public.profit_by_customer(p_from date, p_to date)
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
       where i.status <> 'void' and not i.is_opening and i.invoice_date between p_from and p_to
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
