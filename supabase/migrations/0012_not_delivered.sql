-- 0012_not_delivered.sql
-- An order that could not be dropped off is taken off the trip while the truck is on the
-- road, so finishing the trip sells only what was delivered.
-- Requirements: FR-D14, FR-D15.
--
--  * retry:     the order waits for another truck. Its stock stays reserved.
--  * cancelled: the customer no longer wants it. It waits for the owner to void it
--               (void_invoice releases the reservation). A paid order can be reported as
--               cancelled too, so what happened on the road is never refused, but it cannot
--               be voided until refunds exist.
-- The stock ledger is not touched: goods only leave stock when a trip is delivered.

-- ---------------------------------------------------------------------------
-- One row per order that came back. Kept for history; undone_at marks a mistake.
-- ---------------------------------------------------------------------------
create table public.delivery_failures (
  id          uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.deliveries (id),
  invoice_id  uuid not null references public.invoices (id),
  outcome     text not null check (outcome in ('retry','cancelled')),
  reason      text not null
              check (reason in ('not_there','cannot_reach','no_payment','wrong_goods','changed_mind','other')),
  note        text,
  failed_at   timestamptz not null default now(),
  created_by  uuid references public.profiles (id) default auth.uid(),
  undone_at   timestamptz,
  undone_by   uuid references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint delivery_failures_other_note check (reason <> 'other' or nullif(btrim(note), '') is not null)
);
alter table public.delivery_failures enable row level security;
create unique index delivery_failures_one_open
  on public.delivery_failures (delivery_id, invoice_id) where undone_at is null;
create index delivery_failures_invoice_idx on public.delivery_failures (invoice_id);
create index delivery_failures_updated_at_idx on public.delivery_failures (updated_at);
create trigger delivery_failures_set_updated_at
  before update on public.delivery_failures
  for each row execute function public.set_updated_at();
create trigger delivery_failures_audit
  after insert or update or delete on public.delivery_failures
  for each row execute function public.audit_row();

-- What the app pulls. Runs with the view owner's rights so a driver, who cannot read
-- customers or invoices, still sees which order it was on their own trips. No amounts.
create view public.delivery_failure_list
with (security_invoker = false)
as
select
  f.id, f.delivery_id, f.invoice_id, i.number as invoice_number, i.customer_id,
  c.name as customer_name, f.outcome, f.reason, f.note, f.failed_at,
  p.full_name as failed_by_name, f.undone_at, f.updated_at
from public.delivery_failures f
join public.deliveries d on d.id = f.delivery_id
join public.invoices i on i.id = f.invoice_id
join public.customers c on c.id = i.customer_id
left join public.profiles p on p.id = f.created_by
where public.can_see_delivery(d.driver_id);

-- ---------------------------------------------------------------------------
-- RPC: mark_not_delivered (owner, office, driver on own trips) — FR-D14. Only on the road.
-- p_payload: { id, delivery_id, invoice_id, outcome, reason, note?, failed_at? }
-- ---------------------------------------------------------------------------
create function public.mark_not_delivered(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result  jsonb;
  v_d       public.deliveries;
  v_id      uuid := coalesce((p_payload ->> 'id')::uuid, gen_random_uuid());
  v_invoice uuid := (p_payload ->> 'invoice_id')::uuid;
  v_outcome text := p_payload ->> 'outcome';
  v_reason  text := p_payload ->> 'reason';
  v_note    text := nullif(btrim(p_payload ->> 'note'), '');
  v_at      timestamptz := least(coalesce((p_payload ->> 'failed_at')::timestamptz, now()), now());
  v_open    uuid;
begin
  -- Checks the role and locks the trip, so it cannot be finished at the same moment.
  v_d := public.lock_delivery((p_payload ->> 'delivery_id')::uuid, true);

  v_result := public.mutation_result(p_idempotency_key, 'mark_not_delivered');
  if v_result is not null then
    return v_result;
  end if;

  if v_d.status <> 'on_the_road' then
    raise exception 'trip_not_on_the_road' using errcode = '22023';
  end if;
  if v_outcome is null or v_outcome not in ('retry','cancelled')
     or v_reason is null
     or v_reason not in ('not_there','cannot_reach','no_payment','wrong_goods','changed_mind','other') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if v_reason = 'other' and v_note is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select f.id into v_open from public.delivery_failures f
   where f.delivery_id = v_d.id and f.invoice_id = v_invoice and f.undone_at is null;
  if found then
    -- Office and driver reported the same order: the first report stands.
    v_id := v_open;
  else
    update public.delivery_invoices set active = false
     where delivery_id = v_d.id and invoice_id = v_invoice and active;
    if not found then
      raise exception 'invoice_not_on_trip' using errcode = '22023';
    end if;
    insert into public.delivery_failures
      (id, delivery_id, invoice_id, outcome, reason, note, failed_at, created_by)
    values (v_id, v_d.id, v_invoice, v_outcome, v_reason, v_note, v_at, auth.uid());
    -- Nudges the office board (realtime follows deliveries).
    update public.deliveries set updated_at = now() where id = v_d.id;
  end if;

  -- audit_log rows are written by the table triggers.
  v_result := jsonb_build_object('id', v_id, 'delivery_id', v_d.id, 'invoice_id', v_invoice);
  perform public.store_mutation(p_idempotency_key, 'mark_not_delivered', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: undo_not_delivered (owner, office, driver on own trips) — FR-D14. Puts the order back
-- on the truck while the trip is still on the road. Undoing twice is a no-op.
-- ---------------------------------------------------------------------------
create function public.undo_not_delivered(p_failure_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_f public.delivery_failures;
  v_d public.deliveries;
begin
  if public.auth_role() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_f from public.delivery_failures f where f.id = p_failure_id;
  if not found then
    raise exception 'forbidden' using errcode = '42501';  -- ids cannot be probed
  end if;
  v_d := public.lock_delivery(v_f.delivery_id, true);
  select * into v_f from public.delivery_failures f where f.id = p_failure_id;  -- as of the lock
  if v_f.undone_at is not null then
    return jsonb_build_object('id', v_f.id, 'undone', true);
  end if;
  if v_d.status <> 'on_the_road' then
    raise exception 'trip_not_on_the_road' using errcode = '22023';
  end if;

  -- Locks the invoice like create_delivery and void_invoice do.
  perform 1 from public.invoices i where i.id = v_f.invoice_id and i.status <> 'void' for update;
  if not found then
    raise exception 'invoice_void' using errcode = '22023';
  end if;
  if exists (select 1 from public.delivery_invoices di where di.invoice_id = v_f.invoice_id and di.active) then
    raise exception 'invoice_on_delivery' using errcode = '22023';
  end if;

  update public.delivery_invoices set active = true
   where delivery_id = v_d.id and invoice_id = v_f.invoice_id;
  update public.delivery_failures set undone_at = now(), undone_by = auth.uid() where id = v_f.id;
  update public.deliveries set updated_at = now() where id = v_d.id;

  return jsonb_build_object('id', v_f.id, 'undone', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- set_delivery_status (0005), changed for orders that came back (marked "0012"):
-- finishing a trip closes only stops that still have goods, and re-reads only the orders
-- that are still on it. Touching an order that moved to another truck would make phones
-- think it left that truck.
-- ---------------------------------------------------------------------------
create or replace function public.set_delivery_status(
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

    update public.delivery_stops s
       set dropped_at = v_at, dropped_by = auth.uid()
     where s.delivery_id = v_d.id and s.dropped_at is null
       and exists (select 1 from public.delivery_invoices di                      -- 0012
                     join public.invoices i on i.id = di.invoice_id
                    where di.delivery_id = v_d.id and di.active and i.customer_id = s.customer_id);

    -- Bump the rows so the offline pull re-reads the load with its delivered cost.
    update public.delivery_invoices set updated_at = now()
     where delivery_id = v_d.id and active;                                       -- 0012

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
-- Privileges and RLS: same readers as the trip itself; all writes go through the RPCs.
-- ---------------------------------------------------------------------------
revoke all on public.delivery_failures, public.delivery_failure_list from anon, authenticated;
grant select on public.delivery_failures, public.delivery_failure_list to authenticated;
create policy delivery_failures_select on public.delivery_failures for select to authenticated
  using (exists (select 1 from public.deliveries d where d.id = delivery_failures.delivery_id));

revoke execute on function public.mark_not_delivered(uuid, jsonb) from public, anon;
revoke execute on function public.undo_not_delivered(uuid) from public, anon;
grant execute on function public.mark_not_delivered(uuid, jsonb) to authenticated;
grant execute on function public.undo_not_delivered(uuid) to authenticated;
