-- 0010_sell_without_stock.sql
-- Per product "sell before stock" (FR-S6): when true, an invoice may take the product below
-- zero available (back-to-back orders: sell first, buy and receive later). When false, an
-- invoice that needs more than is available is refused for every role until goods are
-- received. Replaces the owner-only exception of 0003/0004; app_settings.allow_negative_available
-- still switches the check off for every product.

alter table public.products
  add column allow_sell_without_stock boolean not null default false;
-- products uses column grants (cost columns stay hidden); this one is not a cost.
grant select (allow_sell_without_stock) on public.products to authenticated;

-- ---------------------------------------------------------------------------
-- product_stock: the read model the app pulls (FR-S2, FR-P5).
-- Runs with the view owner's rights on purpose: sales and drivers may see quantities
-- without having access to the ledger, and cost columns are masked for users without
-- can_see_costs. Access is limited to active users by the where clause.
-- ---------------------------------------------------------------------------
create or replace view public.product_stock
with (security_invoker = false)
as
select
  p.id,
  p.sku,
  p.name_en,
  p.name_km,
  p.category,
  p.unit,
  p.sell_price_cents,
  p.reorder_level,
  p.weight_kg,
  p.default_supplier_id,
  p.active,
  p.updated_at,
  coalesce(m.qty, 0)::numeric(14,3)                        as on_hand,
  coalesce(r.qty, 0)::numeric(14,3)                        as reserved,
  (coalesce(m.qty, 0) - coalesce(r.qty, 0))::numeric(14,3) as available,
  (p.active and coalesce(m.qty, 0) - coalesce(r.qty, 0) < p.reorder_level) as is_low,
  case when c.allowed then p.avg_cost end                  as avg_cost,
  case when c.allowed then p.last_buy_cost end             as last_buy_cost,
  p.allow_sell_without_stock                               -- appended: create or replace keeps column order
from public.products p
cross join (select public.can_see_costs() as allowed) c
left join (
  select sm.product_id, sum(sm.qty) as qty
  from public.stock_movements sm
  group by sm.product_id
) m on m.product_id = p.id
left join (
  select sr.product_id, sum(sr.qty) as qty
  from public.stock_reservations sr
  where sr.released_at is null
  group by sr.product_id
) r on r.product_id = p.id
where (select public.auth_role()) is not null;

-- ---------------------------------------------------------------------------
-- RPC: upsert_product (owner, office). Opening stock movement if new (FR-P4).
-- Payload: id, sku, name_en, name_km, category, unit, sell_price_cents, last_buy_cost,
--          reorder_level, weight_kg, default_supplier_id, active, opening_qty,
--          allow_sell_without_stock (absent keeps the stored value; new products: false).
-- last_buy_cost null/absent keeps the stored value (sent by users who cannot see costs).
-- ---------------------------------------------------------------------------
create or replace function public.upsert_product(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result      jsonb;
  v_id          uuid          := (p_payload ->> 'id')::uuid;
  v_sku         text          := nullif(btrim(p_payload ->> 'sku'), '');
  v_name_en     text          := btrim(coalesce(p_payload ->> 'name_en', ''));
  v_name_km     text          := nullif(btrim(p_payload ->> 'name_km'), '');
  v_category    public.product_category := coalesce(p_payload ->> 'category', 'other')::public.product_category;
  v_unit        public.product_unit     := (p_payload ->> 'unit')::public.product_unit;
  v_price       bigint        := (p_payload ->> 'sell_price_cents')::bigint;
  v_buy_cost    numeric(14,4) := (p_payload ->> 'last_buy_cost')::numeric;  -- null = keep (user cannot see costs)
  v_reorder     numeric(14,3) := coalesce((p_payload ->> 'reorder_level')::numeric, 0);
  v_weight      numeric(10,3) := (p_payload ->> 'weight_kg')::numeric;
  v_supplier    uuid          := nullif(p_payload ->> 'default_supplier_id', '')::uuid;
  v_active      boolean       := coalesce((p_payload ->> 'active')::boolean, true);
  v_opening     numeric(14,3) := coalesce((p_payload ->> 'opening_qty')::numeric, 0);
  v_sell_first  boolean       := (p_payload ->> 'allow_sell_without_stock')::boolean;  -- null = keep
  v_created     boolean       := false;
begin
  if not public.has_role(array['owner','office']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'upsert_product');
  if v_result is not null then
    return v_result;
  end if;

  if v_id is null or v_name_en = '' or v_unit is null then
    raise exception 'invalid_product' using errcode = '22023';
  end if;
  if v_price is null or v_price < 0 or coalesce(v_buy_cost, 0) < 0 or v_reorder < 0 or v_opening < 0 then
    raise exception 'invalid_product' using errcode = '22023';
  end if;
  if v_weight is null or v_weight <= 0 then
    raise exception 'weight_required' using errcode = '22023';  -- FR-P1
  end if;

  if exists (select 1 from public.products p where lower(p.name_en) = lower(v_name_en) and p.id <> v_id) then
    raise exception 'product_name_taken' using errcode = '23505';  -- FR-P2
  end if;
  if v_sku is not null
     and exists (select 1 from public.products p where p.sku = v_sku and p.id <> v_id) then
    raise exception 'product_sku_taken' using errcode = '23505';
  end if;

  perform 1 from public.products p where p.id = v_id for update;
  if found then
    -- avg_cost is maintained by receive_goods only.
    update public.products
       set sku = v_sku,
           name_en = v_name_en,
           name_km = v_name_km,
           category = v_category,
           unit = v_unit,
           sell_price_cents = v_price,
           last_buy_cost = coalesce(v_buy_cost, last_buy_cost),
           reorder_level = v_reorder,
           weight_kg = v_weight,
           default_supplier_id = v_supplier,
           active = v_active,
           allow_sell_without_stock = coalesce(v_sell_first, allow_sell_without_stock)
     where id = v_id;
  else
    v_created := true;
    v_buy_cost := coalesce(v_buy_cost, 0);
    -- Until the first receipt the average cost starts at the last buying price.
    insert into public.products
      (id, sku, name_en, name_km, category, unit, sell_price_cents, last_buy_cost, avg_cost,
       reorder_level, weight_kg, default_supplier_id, active, allow_sell_without_stock, created_by)
    values
      (v_id, v_sku, v_name_en, v_name_km, v_category, v_unit, v_price, v_buy_cost, v_buy_cost,
       v_reorder, v_weight, v_supplier, v_active, coalesce(v_sell_first, false), auth.uid());

    if v_opening > 0 then
      insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type, created_by)
      values (v_id, v_opening, 'opening', v_buy_cost, 'adjustment', auth.uid());
    end if;
  end if;

  -- audit_log rows are written by the products / stock_movements audit triggers.
  v_result := jsonb_build_object('id', v_id, 'created', v_created);
  perform public.store_mutation(p_idempotency_key, 'upsert_product', v_result);
  return v_result;
end;
$$;

-- create_invoice is unchanged from 0004_default_terms.sql except for the stock check.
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
    select p.id, p.avg_cost, p.active, p.allow_sell_without_stock into v_product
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
    -- Selling more than is available (FR-S6): only for products marked "sell before stock"
    -- (back-to-back orders), or for every product when app_settings.allow_negative_available
    -- is on. Otherwise nobody, the owner included, can invoice it before goods are received.
    if v_available < 0 and not (v_allow_neg or v_product.allow_sell_without_stock) then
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
