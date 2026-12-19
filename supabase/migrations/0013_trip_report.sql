-- 0013_trip_report.sql
-- Delivery insights (FR-R7): one row per trip dated in a period, with what it carried, what
-- it cost and what came back. Read-only; owner and office (can_see_reports) only.
--
--  * A trip counts on its delivery date (the P&L counts trip expenses on their expense date,
--    which is almost always the same day).
--  * Orders, stops, load and sales are those still on the trip (delivery_invoices.active) and
--    not void. A cancelled trip keeps its row with zero orders so it can be counted.
--  * Trip costs are all expenses linked to the trip that were not removed, estimates included
--    (as in the P&L); has_estimate says some are still estimates.
--  * returned = orders reported "not delivered" on this trip and not undone (0012).

create function public.profit_by_trip(p_from date, p_to date)
returns table (
  delivery_id        uuid,
  number             text,
  delivery_date      date,
  status             public.delivery_status,
  truck_plate        text,
  driver_name        text,
  province_code      text,
  province_en        text,
  province_km        text,
  invoices           integer,
  stops              integer,
  load_kg            numeric,
  weight_missing     boolean,
  revenue_base_cents bigint,
  cogs_base_cents    bigint,
  trip_base_cents    bigint,
  has_estimate       boolean,
  returned           integer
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
    with trips as (
      select d.id, d.number, d.delivery_date, d.status, d.truck_id, d.driver_id, d.destination_province
        from public.deliveries d
       where d.delivery_date between p_from and p_to
    ),
    carried as (
      select di.delivery_id as did, i.id as iid, i.customer_id, i.total_base_cents
        from public.delivery_invoices di
        join public.invoices i on i.id = di.invoice_id
       where di.active and i.status <> 'void'
         and di.delivery_id in (select t.id from trips t)
    ),
    sold as (
      select c.did, count(*)::integer as invoices, count(distinct c.customer_id)::integer as stops,
             sum(c.total_base_cents)::bigint as revenue
        from carried c
       group by c.did
    ),
    loaded as (
      select c.did,
             sum(l.qty * coalesce(p.weight_kg, 0)) as load_kg,
             bool_or(coalesce(p.weight_kg, 0) <= 0) as weight_missing,
             sum(public.line_cogs_cents(l.qty, coalesce(l.unit_cost_delivered, l.unit_cost_snapshot)))::bigint
               as cogs
        from carried c
        join public.invoice_lines l on l.invoice_id = c.iid
        join public.products p on p.id = l.product_id
       group by c.did
    ),
    spent as (
      select e.delivery_id as did, sum(e.base_cents)::bigint as trip_cost, bool_or(e.is_estimate) as has_estimate
        from public.expenses e
       where e.deleted_at is null and e.delivery_id in (select t.id from trips t)
       group by e.delivery_id
    ),
    back as (
      select f.delivery_id as did, count(*)::integer as returned
        from public.delivery_failures f
       where f.undone_at is null and f.delivery_id in (select t.id from trips t)
       group by f.delivery_id
    )
    select t.id, t.number, t.delivery_date, t.status,
           tr.plate, coalesce(nullif(btrim(pr.full_name), ''), '—'),
           t.destination_province, pv.name_en, pv.name_km,
           coalesce(s.invoices, 0), coalesce(s.stops, 0),
           coalesce(ld.load_kg, 0), coalesce(ld.weight_missing, false),
           coalesce(s.revenue, 0)::bigint, coalesce(ld.cogs, 0)::bigint,
           coalesce(x.trip_cost, 0)::bigint, coalesce(x.has_estimate, false),
           coalesce(b.returned, 0)
      from trips t
      join public.trucks tr on tr.id = t.truck_id
      left join public.profiles pr on pr.id = t.driver_id
      left join public.provinces pv on pv.code = t.destination_province
      left join sold s on s.did = t.id
      left join loaded ld on ld.did = t.id
      left join spent x on x.did = t.id
      left join back b on b.did = t.id
     order by t.delivery_date, t.number;
end;
$$;

revoke execute on function public.profit_by_trip(date, date) from public, anon;
grant execute on function public.profit_by_trip(date, date) to authenticated;
