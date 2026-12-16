-- One-time data correction for DLV-217, DLV-219, PO-325 and PO-326 on the hosted database.
-- NOT a migration.
--
-- Why: the same goods were entered twice. PO-329 repeats PO-325 + PO-326, and DLV-220
-- (INV-1055..INV-1062) repeats DLV-217 + DLV-219, so purchases, sales, payments and trip
-- costs were all counted double. The later records are the right ones and stay. The app
-- cannot cancel a delivered trip, a received order or a paid invoice.
--
-- What changes:
--   DLV-217, DLV-219          -> cancelled; the 6 trip costs of DLV-217 are removed
--   INV-1042, 1044..1049,
--   INV-1052, 1053            -> void (9 invoices)
--   PO-325, PO-326            -> cancelled
--   stock                     -> one balancing entry for each old entry, +575 / -575 in all
-- What does not change: stock on hand, average costs, and every other document. Payments and
-- receipts are append-only and stay readable on the voided documents; balances and reports
-- leave out voided invoices and cancelled orders.
--
-- Safety: one DO block, all or nothing. It stops without changing anything when the records
-- differ from what was reviewed, or when it has already run. Table triggers write audit_log.
do $$
declare
  c_trips constant text[] := array['DLV-217','DLV-219'];
  c_pos   constant text[] := array['PO-325','PO-326'];
  v_trips uuid[];
  v_pos   uuid[];
  v_invs  uuid[];
  v_refs  uuid[];
  v_n     integer;
begin
  -- 1. Everything must still be exactly as reviewed -------------------------------------
  perform 1 from public.deliveries where number = any (c_trips || 'DLV-220'::text) order by id for update;
  perform 1 from public.purchase_orders where number = any (c_pos || 'PO-329'::text) order by id for update;

  select array_agg(id) into v_trips from public.deliveries
   where number = any (c_trips) and status = 'delivered';
  if coalesce(cardinality(v_trips), 0) <> 2 then
    raise exception 'stopped: DLV-217 and DLV-219 are not both delivered (already corrected?)';
  end if;

  select array_agg(id) into v_pos from public.purchase_orders
   where (number, total_minor) in (('PO-325', 225000), ('PO-326', 109500))
     and status = 'received' and currency = 'USD';
  if coalesce(cardinality(v_pos), 0) <> 2 then
    raise exception 'stopped: PO-325 and PO-326 are not as reviewed';
  end if;

  -- The records that replace them must be in place.
  if not exists (select 1 from public.deliveries where number = 'DLV-220' and status = 'delivered')
     or not exists (select 1 from public.purchase_orders
                     where number = 'PO-329' and status = 'received' and total_minor = 334500) then
    raise exception 'stopped: DLV-220 or PO-329 is not as reviewed';
  end if;

  perform 1 from public.invoices i
    join public.delivery_invoices di on di.invoice_id = i.id
   where di.delivery_id = any (v_trips) and di.active
   order by i.id for update of i;
  select array_agg(i.id) into v_invs
    from public.invoices i
    join public.delivery_invoices di on di.invoice_id = i.id
   where di.delivery_id = any (v_trips) and di.active and i.status = 'paid'
     and (i.number, i.currency::text, i.total_minor) in (
       ('INV-1042','KHR',1900000), ('INV-1044','KHR',1900000), ('INV-1045','KHR',1450000),
       ('INV-1046','USD',24300),   ('INV-1047','USD',56700),   ('INV-1048','USD',81000),
       ('INV-1049','KHR',1450000), ('INV-1052','KHR',1045000), ('INV-1053','KHR',380000));
  select count(*) into v_n from public.delivery_invoices
   where delivery_id = any (v_trips) and active;
  if coalesce(cardinality(v_invs), 0) <> 9 or v_n <> 9 then
    raise exception 'stopped: the invoices on these trips are not as reviewed';
  end if;

  -- 2. Stock: take back what came in and what went out ------------------------------------
  select array_agg(id) into v_refs from public.goods_receipts where po_id = any (v_pos);
  if coalesce(cardinality(v_refs), 0) <> 2 then
    raise exception 'stopped: the receipts are not as reviewed';
  end if;
  v_refs := v_refs || v_trips;

  perform 1 from public.products
   where id in (select product_id from public.stock_movements where ref_id = any (v_refs))
   order by id for update;

  if exists (select 1 from public.stock_movements where ref_id = any (v_refs)
              group by product_id having sum(qty) <> 0) then
    raise exception 'stopped: the goods bought and sold do not balance';
  end if;

  insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type, ref_id, note)
  select sm.product_id, -sm.qty, 'adjustment', sm.unit_cost, 'adjustment', null,
         case when sm.reason = 'sale' then d.number || ' voided: entered again as DLV-220'
              else po.number || ' voided: entered again as PO-329' end
    from public.stock_movements sm
    left join public.deliveries d on d.id = sm.ref_id
    left join public.goods_receipts r on r.id = sm.ref_id
    left join public.purchase_orders po on po.id = r.po_id
   where sm.ref_id = any (v_refs);
  get diagnostics v_n = row_count;
  if v_n <> 16 then
    raise exception 'stopped: expected 16 stock entries, found %', v_n;
  end if;

  -- 3. Trips, trip costs and invoices ------------------------------------------------------
  update public.expenses set deleted_at = now()
   where delivery_id = any (v_trips) and deleted_at is null;
  get diagnostics v_n = row_count;
  if v_n <> 6 then
    raise exception 'stopped: expected 6 trip costs, found %', v_n;
  end if;

  update public.deliveries set status = 'cancelled', cancelled_at = now() where id = any (v_trips);
  update public.delivery_invoices set active = false where delivery_id = any (v_trips) and active;

  update public.invoices i
     set status = 'void', voided_at = now(), void_reason = 'Entered again as ' || x.new_number
    from (values
      ('INV-1042','INV-1055'), ('INV-1052','INV-1055'), ('INV-1044','INV-1056'),
      ('INV-1053','INV-1056'), ('INV-1045','INV-1058 and INV-1062'), ('INV-1046','INV-1057'),
      ('INV-1047','INV-1059'), ('INV-1048','INV-1060'), ('INV-1049','INV-1061')
    ) as x(number, new_number)
   where i.number = x.number and i.id = any (v_invs);
  get diagnostics v_n = row_count;
  if v_n <> 9 then
    raise exception 'stopped: expected 9 invoices, found %', v_n;
  end if;

  -- 4. Purchase orders ---------------------------------------------------------------------
  update public.purchase_orders
     set status = 'cancelled', note = concat_ws(' · ', note, 'Voided: entered again as PO-329')
   where id = any (v_pos);
end;
$$;
