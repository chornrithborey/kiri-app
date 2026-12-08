-- 0004_default_terms.sql
-- Payment terms on an invoice are optional; the default is "due on receipt" (FR-I1).
-- The default lives in app_settings.default_terms so the owner can change it later.

alter table public.app_settings alter column default_terms set default 'on_receipt';
update public.app_settings set default_terms = 'on_receipt' where default_terms = 'days_15';
alter table public.invoices alter column terms set default 'on_receipt';

-- create_invoice is unchanged from 0003_sales.sql except for the default of v_terms.
create or replace function public.create_invoice(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result     jsonb;
  v_role       public.app_role := public.auth_role();
  v_id         uuid := (p_payload ->> 'id')::uuid;
  v_customer   public.customers;
  v_date       date := coalesce((p_payload ->> 'invoice_date')::date, public.business_today());
  -- Terms are optional: without them the invoice takes app_settings.default_terms.
  v_terms      public.payment_terms := coalesce(
    (p_payload ->> 'terms')::public.payment_terms,
    (select s.default_terms from public.app_settings s));
  v_currency   public.currency_code := coalesce(p_payload ->> 'currency', 'USD')::public.currency_code;
  v_discount   bigint := coalesce((p_payload ->> 'discount_minor')::bigint, 0);
  v_expected   bigint := (p_payload ->> 'expected_total_minor')::bigint;
  v_lines      jsonb := p_payload -> 'lines';
  v_payments   jsonb := coalesce(p_payload -> 'payments', '[]'::jsonb);
  v_paid_at    timestamptz := least(coalesce((p_payload ->> 'paid_at')::timestamptz, now()), now());
  v_rate       numeric;
  v_step       integer;
  v_allow_neg  boolean;
  v_line       jsonb;
  v_qty        numeric(14,3);
  v_price      bigint;
  v_subtotal   bigint := 0;
  v_raw        bigint;
  v_total      bigint;
  v_rounding   bigint := 0;
  v_total_base bigint;
  v_paid_base  bigint := 0;
  v_balance    bigint;
  v_exposure   bigint;
  v_over       boolean := false;
  v_credit     jsonb := null;
  v_number     text;
  v_sort       integer := 0;
  v_line_id    uuid;
  v_product    record;
  v_available  numeric;
  v_paid       bigint;
begin
  if v_role is null or v_role not in ('owner','office','sales') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'create_invoice');
  if v_result is not null then
    return v_result;
  end if;

  -- ---- validate the header -------------------------------------------------
  if v_id is null then
    raise exception 'invalid_invoice' using errcode = '22023';
  end if;
  if exists (select 1 from public.invoices i where i.id = v_id) then
    raise exception 'invoice_exists' using errcode = '23505';
  end if;
  if v_date > public.business_today() then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if v_terms not in ('on_receipt','days_7','days_15','days_30') then
    raise exception 'invalid_terms' using errcode = '22023';  -- FR-I1
  end if;
  if jsonb_typeof(v_lines) is distinct from 'array' or jsonb_array_length(v_lines) = 0 then
    raise exception 'no_lines' using errcode = '22023';       -- FR-I7
  end if;

  select * into v_customer from public.customers c where c.id = (p_payload ->> 'customer_id')::uuid;
  if not found or not v_customer.active then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;

  -- The document keeps the rate in force on its date; later rate changes never touch it.
  v_rate := public.rate_on(v_date);
  if v_rate is null then
    raise exception 'no_exchange_rate' using errcode = '22023';
  end if;
  select s.khr_rounding_step, s.allow_negative_available into v_step, v_allow_neg
    from public.app_settings s;

  -- ---- totals ----------------------------------------------------------------
  for v_line in select * from jsonb_array_elements(v_lines) loop
    v_qty   := (v_line ->> 'qty')::numeric;
    v_price := (v_line ->> 'unit_price_minor')::bigint;
    if (v_line ->> 'id') is null or (v_line ->> 'product_id') is null
       or v_qty is null or v_qty <= 0 or v_price is null or v_price < 0 then
      raise exception 'invalid_line' using errcode = '22023';
    end if;
    if v_currency = 'KHR' and v_price % v_step <> 0 then
      raise exception 'khr_price_step' using errcode = '22023';  -- KHR unit prices step by ៛100
    end if;
    v_subtotal := v_subtotal + round(v_qty * v_price)::bigint;
  end loop;

  if v_discount < 0 or v_discount > v_subtotal then
    raise exception 'invalid_discount' using errcode = '22023';
  end if;

  v_raw := v_subtotal - v_discount;
  if v_currency = 'KHR' then
    v_total    := public.round_khr(v_raw, v_step);   -- docs/database.md §5.4
    v_rounding := v_total - v_raw;
  else
    v_total := v_raw;
  end if;
  if v_expected is not null and v_expected <> v_total then
    raise exception 'total_mismatch' using errcode = '22023';
  end if;
  v_total_base := public.to_base_cents(v_total, v_currency, v_rate);

  -- ---- credit check (docs/database.md §5.7, decision D7) ---------------------
  select coalesce(sum(public.to_base_cents((x ->> 'amount_minor')::bigint,
                                           (x ->> 'currency')::public.currency_code, v_rate)), 0)
    into v_paid_base
    from jsonb_array_elements(v_payments) x;

  if v_customer.credit_limit_cents is not null then
    select coalesce(sum(public.to_base_cents(
             greatest(i.total_minor - coalesce(p.paid_minor, 0), 0)::bigint, i.currency, i.fx_rate)), 0)
      into v_balance
      from public.invoices i
      left join (
        select pm.invoice_id, sum(pm.amount_in_invoice_currency_minor) as paid_minor
        from public.payments pm group by pm.invoice_id
      ) p on p.invoice_id = i.id
     where i.customer_id = v_customer.id and i.status <> 'void';

    v_exposure := v_balance + greatest(v_total_base - v_paid_base, 0);
    v_over := v_exposure > v_customer.credit_limit_cents;
    if v_over then
      if v_role = 'sales' and not v_customer.allow_over_limit then
        raise exception 'credit_limit_exceeded' using errcode = '22023';  -- FR-C5
      end if;
      v_credit := jsonb_build_object(
        'balance_base_cents', v_balance,
        'limit_base_cents', v_customer.credit_limit_cents,
        'over_base_cents', v_exposure - v_customer.credit_limit_cents);
    end if;
  end if;

  -- ---- write -----------------------------------------------------------------
  v_number := public.next_doc_number('INV');

  insert into public.invoices
    (id, number, customer_id, invoice_date, terms, due_date, currency, fx_rate, subtotal_minor,
     discount_minor, rounding_minor, total_minor, total_base_cents, status, over_credit_limit,
     note, created_by)
  values
    (v_id, v_number, v_customer.id, v_date, v_terms, public.due_date_for(v_date, v_terms),
     v_currency, v_rate, v_subtotal, v_discount, v_rounding, v_total, v_total_base, 'unpaid',
     v_over, nullif(btrim(p_payload ->> 'note'), ''), auth.uid());

  for v_line in select * from jsonb_array_elements(v_lines) loop
    v_qty     := (v_line ->> 'qty')::numeric;
    v_price   := (v_line ->> 'unit_price_minor')::bigint;
    v_line_id := (v_line ->> 'id')::uuid;

    -- Locking the product row serialises availability checks for concurrent invoices.
    select p.id, p.avg_cost, p.active into v_product
      from public.products p where p.id = (v_line ->> 'product_id')::uuid for update;
    if not found or not v_product.active then
      raise exception 'product_not_found' using errcode = 'P0002';
    end if;

    insert into public.invoice_lines
      (id, invoice_id, product_id, qty, unit_price_minor, line_total_minor, unit_cost_snapshot, sort)
    values
      (v_line_id, v_id, v_product.id, v_qty, v_price, round(v_qty * v_price)::bigint,
       v_product.avg_cost, v_sort);
    v_sort := v_sort + 1;

    -- FR-S6: saving reserves the quantity; on hand is unchanged until delivery.
    insert into public.stock_reservations (invoice_line_id, product_id, qty)
    values (v_line_id, v_product.id, v_qty);

    select coalesce((select sum(sm.qty) from public.stock_movements sm where sm.product_id = v_product.id), 0)
         - coalesce((select sum(sr.qty) from public.stock_reservations sr
                      where sr.product_id = v_product.id and sr.released_at is null), 0)
      into v_available;
    -- Selling more than is available: allowed for everyone when the owner switches on
    -- allow_negative_available (back-to-back orders); otherwise only the owner may do it.
    if v_available < 0 and not (v_allow_neg or v_role = 'owner') then
      raise exception 'insufficient_available' using errcode = '22023';
    end if;
  end loop;

  v_paid := public.apply_payments(v_id, v_payments, v_paid_at);

  -- audit_log rows are written by the invoices / invoice_lines / payments triggers.
  v_result := jsonb_build_object(
    'id', v_id,
    'number', v_number,
    'status', public.invoice_status_for(v_total, v_paid),
    'total_minor', v_total,
    'rounding_minor', v_rounding,
    'paid_minor', v_paid,
    'credit_warning', v_credit);
  perform public.store_mutation(p_idempotency_key, 'create_invoice', v_result);
  return v_result;
end;
$$;
