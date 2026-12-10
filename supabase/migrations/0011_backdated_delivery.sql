-- 0011_backdated_delivery.sql
-- A delivery can be planned for a past date (a trip entered after it happened). Its planned
-- trip costs are then dated on the trip day, not today, so profit reports put them in the
-- period of the trip, at the rate in force that day.
-- create_delivery is unchanged from 0005_deliveries.sql except for the expense date.

create or replace function public.create_delivery(p_idempotency_key uuid, p_payload jsonb)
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
  -- They are dated on the trip day when the trip is in the past (a trip entered afterwards),
  -- so reports put them in the right period at that day's rate; otherwise today.
  for v_exp in select * from jsonb_array_elements(v_expenses) loop
    perform public.save_trip_expense(
      v_id,
      (v_exp - 'expense_date') || jsonb_build_object('expense_date', least(v_date, public.business_today())),
      true);
  end loop;

  -- audit_log rows are written by the table triggers.
  v_result := jsonb_build_object('id', v_id, 'number', v_number, 'destination_province', v_dest);
  perform public.store_mutation(p_idempotency_key, 'create_delivery', v_result);
  return v_result;
end;
$$;
