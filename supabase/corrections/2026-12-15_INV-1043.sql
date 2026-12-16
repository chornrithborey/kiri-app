-- One-time data correction for INV-1043 on the hosted database. NOT a migration.
--
-- Why: the customer cancelled INV-1043 (75 Steel Roof Batten, KHR 1,425,000, not paid) while
-- DLV-217 was already on the road. The app can only take orders off a trip that has not
-- started, so marking DLV-217 delivered would record the cancelled order as sold.
--
-- What changes: INV-1043 is taken off DLV-217 and goes back to "waiting for a truck".
-- The owner then voids it in the app, which releases the 75 reserved pieces.
-- What does not change: the other 7 invoices, the trip, stock on hand, payments. The
-- customer's stop stays in the list without goods, because phones do not notice deleted stops.
--
-- Safety: one DO block, all or nothing. It stops without changing anything when the trip was
-- already delivered, the invoice was paid or voided, or it has already run. The change is
-- written to audit_log by the table trigger.
do $$
declare
  c_invoice  constant uuid := 'f9d658e9-7ab3-44fd-95b7-61f4d7d1cb61';
  c_delivery constant uuid := 'aaa98e7e-4d17-4b5f-b2c3-82d4e973eab1';
  v_n integer;
begin
  -- Same lock the app takes, so the trip cannot be marked delivered meanwhile.
  perform 1 from public.deliveries
    where id = c_delivery and number = 'DLV-217' and status = 'on_the_road' for update;
  if not found then
    raise exception 'stopped: DLV-217 is not on the road any more';
  end if;

  perform 1 from public.invoices
    where id = c_invoice and number = 'INV-1043' and status = 'unpaid' and total_minor = 1425000
    for update;
  if not found or exists (select 1 from public.payments where invoice_id = c_invoice) then
    raise exception 'stopped: INV-1043 is not as reviewed (paid or voided?)';
  end if;

  if exists (select 1 from public.delivery_stops s join public.invoices i on i.customer_id = s.customer_id
              where s.delivery_id = c_delivery and i.id = c_invoice and s.dropped_at is not null) then
    raise exception 'stopped: the goods of INV-1043 are marked as dropped off';
  end if;

  update public.delivery_invoices set active = false
   where delivery_id = c_delivery and invoice_id = c_invoice and active;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'stopped: INV-1043 is not on DLV-217 (already taken off?)';
  end if;
end;
$$;
