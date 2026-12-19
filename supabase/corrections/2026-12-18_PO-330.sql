-- One-time data correction for PO-330 on the hosted database. NOT a migration.
--
-- Why: PO-330 (Ly Kea, 75 x Steel Roof Batten at $4.20, $315.00) was entered twice: the same
-- 75 battens are already in PO-331. The app cannot cancel a received, paid order.
--
-- What changes:
--   PO-330  -> cancelled, with the reason in its note
--   stock   -> one balancing entry of -75 battens at $4.20 (on hand 320 -> 245)
-- What does not change: the batten average cost ($4.20, everything in stock cost $4.20),
-- PO-331, INV-1065 (its 75 battens stay reserved), and every other document. The $315.00
-- payment is append-only and stays readable on the cancelled order; payables and reports
-- leave out cancelled orders.
--
-- Safety: one DO block, all or nothing. It stops without changing anything when the records
-- differ from what was reviewed, or when it has already run. Table triggers write audit_log.
do $$
declare
  c_po      constant uuid := '367ce24c-20e5-47a5-bf06-3700ea92b504';
  c_receipt constant uuid := '3aded78a-2793-4742-9e44-1adb5d5f9182';
  c_batten  constant uuid := 'c93e7ce5-7dac-4983-86c3-ec46838de828';
  v_on_hand  numeric;
  v_reserved numeric;
  v_n        integer;
begin
  -- 1. Everything must still be exactly as reviewed -------------------------------------
  perform 1 from public.purchase_orders where number in ('PO-330', 'PO-331') order by id for update;
  perform 1 from public.products where id = c_batten for update;

  perform 1 from public.purchase_orders
   where id = c_po and number = 'PO-330' and status = 'received' and currency = 'USD'
     and subtotal_minor = 31500 and landed_minor = 0 and total_minor = 31500;
  if not found then
    raise exception 'stopped: PO-330 is not as reviewed (or was already corrected)';
  end if;

  if (select count(*) from public.po_lines where po_id = c_po) <> 1
     or not exists (select 1 from public.po_lines
                     where po_id = c_po and product_id = c_batten
                       and qty_ordered = 75 and qty_received = 75 and unit_price_minor = 420) then
    raise exception 'stopped: the lines on PO-330 are not as reviewed';
  end if;

  if (select count(*) from public.goods_receipts where po_id = c_po) <> 1
     or not exists (select 1 from public.goods_receipts where id = c_receipt and po_id = c_po) then
    raise exception 'stopped: the receipts on PO-330 are not as reviewed';
  end if;

  -- The order that replaces it must be in place.
  if not exists (select 1 from public.purchase_orders p
                   join public.po_lines l on l.po_id = p.id
                  where p.number = 'PO-331' and p.status = 'received'
                    and l.product_id = c_batten and l.qty_received >= 75) then
    raise exception 'stopped: PO-331 is not as reviewed';
  end if;

  -- 2. Stock: take back the 75 battens --------------------------------------------------
  select coalesce(sum(qty), 0) into v_on_hand from public.stock_movements where product_id = c_batten;
  select coalesce(sum(qty), 0) into v_reserved from public.stock_reservations
   where product_id = c_batten and released_at is null;
  if v_on_hand - 75 < v_reserved then
    raise exception 'stopped: only % battens on hand and % reserved', v_on_hand, v_reserved;
  end if;

  -- Taking out stock at the average cost leaves the average cost as it is.
  perform 1 from public.products where id = c_batten and avg_cost = 4.2;
  if not found then
    raise exception 'stopped: the batten average cost is no longer $4.20';
  end if;

  insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type, ref_id, note)
  values (c_batten, -75, 'adjustment', 4.2, 'adjustment', null,
          'PO-330 voided: entered again in PO-331');

  -- 3. The purchase order ---------------------------------------------------------------
  update public.purchase_orders
     set status = 'cancelled', note = concat_ws(' · ', note, 'Voided: entered again in PO-331')
   where id = c_po;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'stopped: expected 1 purchase order, found %', v_n;
  end if;
end;
$$;
