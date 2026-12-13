-- One-time data correction for PO-322 on the hosted database. NOT a migration.
--
-- Why: PO-322 was saved with $45.50 in "Other fees / tax" that was never charged. The
-- supplier was sent $1,210.00, but $1,255.50 was recorded as paid, and the fee was spread
-- into the cost of the goods (docs/database.md §5.2).
--
-- What changes:
--   other fees           $45.50    -> none
--   total, payable       $1,255.50 -> $1,210.00
--   supplier payment     $1,255.50 -> $1,210.00
--   Clear Glass No. 013  $8.0933   -> $7.8000   receipt, stock entry, average cost, INV-1040
--   Steel Roof Batten    $4.4617   -> $4.3000   receipt, stock entry, average cost, INV-1039
-- What does not change: quantities, stock on hand, selling prices, customer balances.
--
-- Safety: one DO block, so it is all or nothing. It stops without changing anything when the
-- records differ from what was reviewed, when the goods were already delivered, or when it
-- has already run. Receipts, stock entries and supplier payments are append-only, so their
-- guard is switched off inside this block only, and the changes are written to audit_log by
-- hand (those tables only log inserts). Other users wait a moment while it runs.
do $$
declare
  c_po        constant uuid := 'e93b2c44-b354-4c25-a296-a55c7739ff0f';
  c_receipt   constant uuid := 'ab7595ee-1b3a-447b-84bf-95a85ab27aef';
  c_payment   constant uuid := '9300bc28-5b8b-46b8-8840-83dd2ae6920f';
  c_glass     constant uuid := '0d32e051-d1bf-4737-9eaa-f8702acb49b2';
  c_batten    constant uuid := 'c93e7ce5-7dac-4983-86c3-ec46838de828';
  c_inv_1039  constant uuid := 'af2e5347-a305-4a5d-a0a4-7ad09c2a353b';
  c_inv_1040  constant uuid := '985929ee-87b8-4097-859f-213f6d7701a0';
  c_reason    constant text := 'Corrected from $1,255.50: the $45.50 other fee was entered by mistake';
  v_received  timestamptz;
  v_n         integer;
begin
  -- Also takes the table locks, so nothing can be received, sold or paid meanwhile.
  alter table public.supplier_payments disable trigger supplier_payments_append_only;
  alter table public.receipt_lines     disable trigger receipt_lines_append_only;
  alter table public.stock_movements   disable trigger stock_movements_append_only;

  -- 1. Everything must still be exactly as reviewed -------------------------------------
  perform 1 from public.purchase_orders
    where id = c_po and number = 'PO-322' and status = 'received' and currency = 'USD'
      and subtotal_minor = 121000 and landed_minor = 4550 and rounding_minor = 0
      and total_minor = 125550 and total_base_cents = 125550 and payable_minor = 125550
    for update;
  if not found then
    raise exception 'stopped: PO-322 is not as reviewed (or was already corrected)';
  end if;

  perform 1 from public.products where id in (c_glass, c_batten) order by id for update;

  select count(*) into v_n from public.po_landed_costs
    where po_id = c_po and kind = 'other' and amount_minor = 4550;
  if v_n <> 1 or (select count(*) from public.po_landed_costs where po_id = c_po) <> 1 then
    raise exception 'stopped: the fees on PO-322 are not as reviewed';
  end if;

  if (select count(*) from public.supplier_payments where po_id = c_po) <> 1
     or not exists (select 1 from public.supplier_payments
                     where id = c_payment and po_id = c_po and amount_minor = 125550) then
    raise exception 'stopped: the payments on PO-322 are not as reviewed';
  end if;

  select created_at into v_received from public.goods_receipts where id = c_receipt and po_id = c_po;
  if v_received is null or (select count(*) from public.goods_receipts where po_id = c_po) <> 1 then
    raise exception 'stopped: the receipts on PO-322 are not as reviewed';
  end if;

  if exists (select 1 from public.stock_movements
              where product_id in (c_glass, c_batten) and created_at >= v_received
                and ref_id is distinct from c_receipt) then
    raise exception 'stopped: stock of these products moved after the receipt (delivered?)';
  end if;

  -- Nothing was in stock before this receipt, so the average cost is this receipt's cost.
  if exists (select 1 from unnest(array[c_glass, c_batten]) as x(id)
              where (select sum(sm.qty) from public.stock_movements sm where sm.product_id = x.id)
                    is distinct from 100) then
    raise exception 'stopped: the stock on hand is not as reviewed';
  end if;

  if exists (select 1 from public.invoice_lines
              where product_id in (c_glass, c_batten) and created_at >= v_received
                and invoice_id not in (c_inv_1039, c_inv_1040)) then
    raise exception 'stopped: another invoice was saved with these costs';
  end if;

  -- 2. The purchase order and its payment -----------------------------------------------
  delete from public.po_landed_costs where po_id = c_po;

  update public.purchase_orders
     set landed_minor = 0, total_minor = 121000, total_base_cents = 121000, payable_minor = 121000
   where id = c_po;

  with before as (select * from public.supplier_payments where id = c_payment),
  changed as (
    update public.supplier_payments
       set amount_minor = 121000, base_cents = 121000, note = c_reason
     where id = c_payment
    returning *)
  insert into public.audit_log (table_name, row_id, action, old_data, new_data, actor)
  select 'supplier_payments', changed.id, 'update', to_jsonb(before), to_jsonb(changed), null
    from before join changed using (id);

  -- 3. Cost of the goods received --------------------------------------------------------
  with before as (select * from public.receipt_lines where receipt_id = c_receipt),
  changed as (
    update public.receipt_lines rl
       set landed_unit_cost = case l.product_id when c_glass then 7.8 else 4.3 end
      from public.po_lines l
     where rl.receipt_id = c_receipt and l.id = rl.po_line_id
       and (l.product_id, rl.landed_unit_cost) in ((c_glass, 8.0933), (c_batten, 4.4617))
    returning rl.*)
  insert into public.audit_log (table_name, row_id, action, old_data, new_data, actor)
  select 'receipt_lines', changed.id, 'update', to_jsonb(before), to_jsonb(changed), null
    from before join changed using (id);
  get diagnostics v_n = row_count;
  if v_n <> 2 then raise exception 'stopped: expected 2 receipt lines, found %', v_n; end if;

  with before as (select * from public.stock_movements where ref_type = 'receipt' and ref_id = c_receipt),
  changed as (
    update public.stock_movements sm
       set unit_cost = case sm.product_id when c_glass then 7.8 else 4.3 end
     where sm.ref_type = 'receipt' and sm.ref_id = c_receipt
       and (sm.product_id, sm.unit_cost) in ((c_glass, 8.0933), (c_batten, 4.4617))
    returning *)
  insert into public.audit_log (table_name, row_id, action, old_data, new_data, actor)
  select 'stock_movements', changed.id, 'update', to_jsonb(before), to_jsonb(changed), null
    from before join changed using (id);
  get diagnostics v_n = row_count;
  if v_n <> 2 then raise exception 'stopped: expected 2 stock entries, found %', v_n; end if;

  update public.products
     set avg_cost = case id when c_glass then 7.8 else 4.3 end
   where (id, avg_cost) in ((c_glass, 8.0933), (c_batten, 4.4617));
  get diagnostics v_n = row_count;
  if v_n <> 2 then raise exception 'stopped: expected 2 products, found %', v_n; end if;

  -- 4. Cost kept on the two undelivered invoices -------------------------------------------
  update public.invoice_lines
     set unit_cost_snapshot = case product_id when c_glass then 7.8 else 4.3 end
   where unit_cost_delivered is null
     and (invoice_id, product_id, unit_cost_snapshot)
         in ((c_inv_1040, c_glass, 8.0933), (c_inv_1039, c_batten, 4.4617));
  get diagnostics v_n = row_count;
  if v_n <> 2 then raise exception 'stopped: expected 2 invoice lines, found %', v_n; end if;

  -- So that phones read the new cost of the load.
  update public.delivery_invoices set updated_at = now()
   where invoice_id in (c_inv_1039, c_inv_1040) and active;

  alter table public.supplier_payments enable trigger supplier_payments_append_only;
  alter table public.receipt_lines     enable trigger receipt_lines_append_only;
  alter table public.stock_movements   enable trigger stock_movements_append_only;
end;
$$;
