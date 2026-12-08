-- 0006_purchasing.sql
-- Purchase orders, landed costs, goods receipts, supplier payments, the po_list read model,
-- and the RPCs create_purchase_order, send_purchase_order, cancel_purchase_order,
-- receive_goods, pay_supplier.
-- Requirements: FR-PO1..PO10, FR-S3, FR-S5, decision D5. See docs/database.md §4.5, §5.2, §5.3.
--
-- Notes on choices the docs leave open:
--  * A PO gets its number when it is first saved, also as a draft. A draft can be saved
--    again (create_purchase_order replaces its lines) until it is sent.
--  * total_minor is what was ordered. payable_minor is what the supplier is owed for: it
--    follows the goods (extra units are billed, units cancelled by "close short" are not).
--  * The landed unit cost of a line is fixed by the order (ordered value + its share of the
--    landed costs, per unit ordered), so partial receipts of one line all carry the same cost.
--  * Warehouse staff receive goods but may not see costs: they read purchase orders only
--    through po_list, which hides every amount from users without can_see_costs.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- docs/database.md §5.2. Landed unit cost in USD (4 decimals) of a line bought at
-- p_price_minor per unit on an order with p_subtotal_minor of goods and p_landed_minor of
-- transport, unloading and other fees, spread by value. Mirrors landedUnitCost in money.ts.
create function public.landed_unit_cost(
  p_price_minor    bigint,
  p_currency       public.currency_code,
  p_rate           numeric,
  p_subtotal_minor bigint,
  p_landed_minor   bigint
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select round(
    case
      when p_subtotal_minor <= 0 then p_price_minor::numeric
      else p_price_minor::numeric * (p_subtotal_minor + p_landed_minor) / p_subtotal_minor
    end
    / case when p_currency = 'USD' then 100 else p_rate end,
    4);
$$;

-- docs/database.md §5.3. Stock on hand at or below zero carries no cost forward.
create function public.weighted_avg_cost(
  p_on_hand   numeric,
  p_old_avg   numeric,
  p_qty       numeric,
  p_unit_cost numeric
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when p_on_hand <= 0 then round(p_unit_cost, 4)
    else round((p_on_hand * p_old_avg + p_qty * p_unit_cost) / (p_on_hand + p_qty), 4)
  end;
$$;

-- ---------------------------------------------------------------------------
-- Purchase orders
-- ---------------------------------------------------------------------------
create table public.purchase_orders (
  id               uuid primary key default gen_random_uuid(),
  number           text not null unique,                        -- PO-315, server-assigned
  supplier_id      uuid not null references public.suppliers (id),
  order_date       date not null default public.business_today(),
  expected_date    date,
  terms            public.payment_terms not null default 'pay_on_delivery',
  currency         public.currency_code not null default 'USD',
  fx_rate          numeric(12,4) not null check (fx_rate > 0),  -- rate in force on order_date
  status           public.po_status not null default 'draft',
  short_action     public.short_action,                         -- chosen at the first short receipt (D5)
  subtotal_minor   bigint not null check (subtotal_minor >= 0), -- goods ordered, PO currency
  landed_minor     bigint not null default 0 check (landed_minor >= 0),
  rounding_minor   bigint not null default 0,                   -- KHR only, to the nearest ៛100
  total_minor      bigint not null check (total_minor >= 0),    -- as ordered
  total_base_cents bigint not null,                             -- USD
  payable_minor    bigint not null check (payable_minor >= 0),  -- owed for, after short / extra
  note             text,
  sent_at          timestamptz,
  created_by       uuid references public.profiles (id) default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint purchase_orders_total check (total_minor = subtotal_minor + landed_minor + rounding_minor),
  constraint purchase_orders_rounding_khr_only check (currency = 'KHR' or rounding_minor = 0)
);
alter table public.purchase_orders enable row level security;
create index purchase_orders_supplier_status_idx on public.purchase_orders (supplier_id, status);
create index purchase_orders_updated_at_idx on public.purchase_orders (updated_at);
create trigger purchase_orders_set_updated_at
  before update on public.purchase_orders
  for each row execute function public.set_updated_at();
create trigger purchase_orders_audit
  after insert or update or delete on public.purchase_orders
  for each row execute function public.audit_row();

create table public.po_lines (
  id               uuid primary key default gen_random_uuid(),
  po_id            uuid not null references public.purchase_orders (id),
  product_id       uuid not null references public.products (id),
  qty_ordered      numeric(14,3) not null check (qty_ordered > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0),  -- PO currency
  line_total_minor bigint not null check (line_total_minor >= 0),  -- round(qty ordered × price)
  qty_received     numeric(14,3) not null default 0 check (qty_received >= 0),
  qty_cancelled    numeric(14,3) not null default 0 check (qty_cancelled >= 0),  -- close short
  sort             integer not null default 0,
  created_at       timestamptz not null default now()
);
alter table public.po_lines enable row level security;
create index po_lines_po_idx on public.po_lines (po_id);
create index po_lines_product_idx on public.po_lines (product_id);
create trigger po_lines_audit
  after insert or update or delete on public.po_lines
  for each row execute function public.audit_row();

create table public.po_landed_costs (
  id           uuid primary key default gen_random_uuid(),
  po_id        uuid not null references public.purchase_orders (id),
  kind         text not null check (kind in ('transport','unloading','other')),
  amount_minor bigint not null check (amount_minor > 0),          -- PO currency
  created_at   timestamptz not null default now(),
  unique (po_id, kind)
);
alter table public.po_landed_costs enable row level security;
create trigger po_landed_costs_audit
  after insert or update or delete on public.po_landed_costs
  for each row execute function public.audit_row();

create table public.goods_receipts (
  id           uuid primary key default gen_random_uuid(),
  po_id        uuid not null references public.purchase_orders (id),
  received_at  timestamptz not null default now(),
  received_by  uuid references public.profiles (id) default auth.uid(),
  short_action public.short_action,          -- what was chosen if this receipt was short
  note         text,
  created_at   timestamptz not null default now()
);
alter table public.goods_receipts enable row level security;
create index goods_receipts_po_idx on public.goods_receipts (po_id);
create trigger goods_receipts_append_only
  before update or delete on public.goods_receipts
  for each row execute function public.forbid_change();
create trigger goods_receipts_audit
  after insert on public.goods_receipts
  for each row execute function public.audit_row();

create table public.receipt_lines (
  id               uuid primary key default gen_random_uuid(),
  receipt_id       uuid not null references public.goods_receipts (id),
  po_line_id       uuid not null references public.po_lines (id),
  qty_received     numeric(14,3) not null check (qty_received >= 0),
  landed_unit_cost numeric(14,4) not null check (landed_unit_cost >= 0),  -- USD
  short_qty        numeric(14,3) not null default 0 check (short_qty >= 0),  -- still missing after it
  note             text,
  created_at       timestamptz not null default now(),
  unique (receipt_id, po_line_id)
);
alter table public.receipt_lines enable row level security;
create index receipt_lines_po_line_idx on public.receipt_lines (po_line_id);
create trigger receipt_lines_append_only
  before update or delete on public.receipt_lines
  for each row execute function public.forbid_change();
create trigger receipt_lines_audit
  after insert on public.receipt_lines
  for each row execute function public.audit_row();

-- Supplier payments (append-only), always in the PO currency (FR-PO10).
create table public.supplier_payments (
  id           uuid primary key default gen_random_uuid(),
  po_id        uuid not null references public.purchase_orders (id),
  paid_at      timestamptz not null default now(),
  method       public.payment_method not null,
  currency     public.currency_code not null,
  amount_minor bigint not null check (amount_minor > 0),
  fx_rate      numeric(12,4) not null check (fx_rate > 0),      -- rate on the payment date
  base_cents   bigint not null,                                 -- USD
  note         text,
  created_by   uuid references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now()
);
alter table public.supplier_payments enable row level security;
create index supplier_payments_po_idx on public.supplier_payments (po_id);
create trigger supplier_payments_append_only
  before update or delete on public.supplier_payments
  for each row execute function public.forbid_change();
create trigger supplier_payments_audit
  after insert on public.supplier_payments
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- po_list: the read model the app pulls, one row per purchase order with its lines,
-- landed costs, payments and receipts as JSON. Runs with the view owner's rights so that
-- warehouse staff can see what to receive: every amount is null for users without
-- can_see_costs, and they do not see drafts or cancelled orders.
-- ---------------------------------------------------------------------------
create view public.po_list
with (security_invoker = false)
as
select
  po.id, po.number, po.supplier_id, po.order_date, po.expected_date, po.terms, po.currency,
  po.fx_rate, po.status, po.short_action, po.note, po.created_by, po.created_at, po.updated_at,
  case when c.allowed then po.subtotal_minor end as subtotal_minor,
  case when c.allowed then po.landed_minor end   as landed_minor,
  case when c.allowed then po.rounding_minor end as rounding_minor,
  case when c.allowed then po.total_minor end    as total_minor,
  case when c.allowed then po.payable_minor end  as payable_minor,
  case when c.allowed then coalesce(pay.paid_minor, 0)::bigint end as paid_minor,
  case when c.allowed then
    (case when po.status in ('draft','cancelled') then 0
          else po.payable_minor - coalesce(pay.paid_minor, 0) end)::bigint
  end as owed_minor,
  case when c.allowed then
    (case when po.status in ('draft','cancelled') then 0
          else public.to_base_cents(greatest(po.payable_minor - coalesce(pay.paid_minor, 0), 0)::bigint,
                                    po.currency, po.fx_rate) end)::bigint
  end as owed_base_cents,
  (select coalesce(jsonb_agg(jsonb_build_object(
            'id', l.id, 'product_id', l.product_id, 'qty_ordered', l.qty_ordered,
            'qty_received', l.qty_received, 'qty_cancelled', l.qty_cancelled, 'sort', l.sort,
            'unit_price_minor', case when c.allowed then l.unit_price_minor end,
            'line_total_minor', case when c.allowed then l.line_total_minor end,
            'landed_unit_cost', case when c.allowed then public.landed_unit_cost(
               l.unit_price_minor, po.currency, po.fx_rate, po.subtotal_minor, po.landed_minor) end)
            order by l.sort, l.id), '[]'::jsonb)
     from public.po_lines l where l.po_id = po.id) as lines,
  case when c.allowed then
    (select coalesce(jsonb_agg(jsonb_build_object('kind', lc.kind, 'amount_minor', lc.amount_minor)
              order by lc.kind), '[]'::jsonb)
       from public.po_landed_costs lc where lc.po_id = po.id)
  end as landed,
  case when c.allowed then
    (select coalesce(jsonb_agg(jsonb_build_object(
              'id', sp.id, 'paid_at', sp.paid_at, 'method', sp.method,
              'amount_minor', sp.amount_minor, 'note', sp.note)
              order by sp.paid_at, sp.created_at), '[]'::jsonb)
       from public.supplier_payments sp where sp.po_id = po.id)
  end as payments,
  (select coalesce(jsonb_agg(jsonb_build_object(
            'id', r.id, 'received_at', r.received_at, 'received_by_name', pr.full_name,
            'short_action', r.short_action, 'note', r.note,
            'lines', (select coalesce(jsonb_agg(jsonb_build_object(
                        'po_line_id', rl.po_line_id, 'qty_received', rl.qty_received,
                        'short_qty', rl.short_qty, 'note', rl.note)), '[]'::jsonb)
                        from public.receipt_lines rl where rl.receipt_id = r.id))
            order by r.received_at, r.created_at), '[]'::jsonb)
     from public.goods_receipts r
     left join public.profiles pr on pr.id = r.received_by
    where r.po_id = po.id) as receipts
from public.purchase_orders po
cross join (select public.can_see_costs() as allowed, public.auth_role() as role) c
left join (
  select sp.po_id, sum(sp.amount_minor) as paid_minor
  from public.supplier_payments sp
  group by sp.po_id
) pay on pay.po_id = po.id
where c.role in ('owner','office')
   or (c.role = 'warehouse' and po.status not in ('draft','cancelled'));

-- ---------------------------------------------------------------------------
-- Internal: lock a purchase order.
-- ---------------------------------------------------------------------------
create function public.lock_po(p_po_id uuid)
returns public.purchase_orders
language plpgsql
set search_path = public
as $$
declare
  v_po public.purchase_orders;
begin
  select * into v_po from public.purchase_orders po where po.id = p_po_id for update;
  if not found then
    raise exception 'po_not_found' using errcode = 'P0002';
  end if;
  return v_po;
end;
$$;

-- ---------------------------------------------------------------------------
-- Internal: add one supplier payment. p_pay: { id, method, amount_minor, note? }
-- The caller holds the lock on the purchase order.
-- ---------------------------------------------------------------------------
create function public.add_supplier_payment(p_po public.purchase_orders, p_pay jsonb, p_paid_at timestamptz)
returns bigint
language plpgsql
set search_path = public
as $$
declare
  v_amount bigint := (p_pay ->> 'amount_minor')::bigint;
  v_step   integer;
  v_rate   numeric;
  v_paid   bigint;
begin
  if (p_pay ->> 'id') is null or (p_pay ->> 'method') is null or v_amount is null or v_amount <= 0 then
    raise exception 'invalid_payment' using errcode = '22023';
  end if;
  select s.khr_rounding_step into v_step from public.app_settings s;
  if p_po.currency = 'KHR' and v_amount % v_step <> 0 then
    raise exception 'khr_amount_step' using errcode = '22023';  -- decision D3
  end if;

  select coalesce(sum(sp.amount_minor), 0) into v_paid
    from public.supplier_payments sp where sp.po_id = p_po.id;
  if v_paid + v_amount > p_po.payable_minor then
    raise exception 'overpayment' using errcode = '22023';
  end if;

  -- Each payment keeps the rate in force on the day it was paid.
  v_rate := public.rate_on((p_paid_at at time zone 'Asia/Phnom_Penh')::date);
  if v_rate is null then
    raise exception 'no_exchange_rate' using errcode = '22023';
  end if;

  insert into public.supplier_payments
    (id, po_id, paid_at, method, currency, amount_minor, fx_rate, base_cents, note, created_by)
  values
    ((p_pay ->> 'id')::uuid, p_po.id, p_paid_at, (p_pay ->> 'method')::public.payment_method,
     p_po.currency, v_amount, v_rate, public.to_base_cents(v_amount, p_po.currency, v_rate),
     nullif(btrim(p_pay ->> 'note'), ''), auth.uid());

  update public.purchase_orders set updated_at = now() where id = p_po.id;  -- for the offline pull
  return v_paid + v_amount;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: create_purchase_order (owner, office) — FR-PO1, FR-PO5.
-- Saves a new purchase order, or saves a draft again. Payload:
--   id, supplier_id, expected_date?, terms, currency, note?, send (boolean),
--   expected_total_minor?,
--   lines:   [{ id, product_id, qty, unit_price_minor }],
--   landed:  [{ kind: transport|unloading|other, amount_minor }],
--   payment: { id, method, amount_minor }    -- "amount paid now"; only together with send
-- ---------------------------------------------------------------------------
create function public.create_purchase_order(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result     jsonb;
  v_id         uuid := (p_payload ->> 'id')::uuid;
  v_existing   public.purchase_orders;
  v_is_new     boolean := true;
  v_supplier   uuid := (p_payload ->> 'supplier_id')::uuid;
  v_terms      public.payment_terms := coalesce(p_payload ->> 'terms', 'pay_on_delivery')::public.payment_terms;
  v_currency   public.currency_code := coalesce(p_payload ->> 'currency', 'USD')::public.currency_code;
  v_send       boolean := coalesce((p_payload ->> 'send')::boolean, false);
  v_expected   bigint := (p_payload ->> 'expected_total_minor')::bigint;
  v_lines      jsonb := p_payload -> 'lines';
  v_landed     jsonb := coalesce(p_payload -> 'landed', '[]'::jsonb);
  v_payment    jsonb := p_payload -> 'payment';
  v_date       date := public.business_today();
  v_rate       numeric;
  v_step       integer;
  v_item       jsonb;
  v_qty        numeric(14,3);
  v_price      bigint;
  v_amount     bigint;
  v_subtotal   bigint := 0;
  v_landed_sum bigint := 0;
  v_raw        bigint;
  v_total      bigint;
  v_rounding   bigint := 0;
  v_number     text;
  v_sort       integer := 0;
  v_paid       bigint := 0;
  v_po         public.purchase_orders;
begin
  if not public.has_role(array['owner','office']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'create_purchase_order');
  if v_result is not null then
    return v_result;
  end if;

  -- ---- validate ----------------------------------------------------------------
  if v_id is null then
    raise exception 'invalid_po' using errcode = '22023';
  end if;
  select * into v_existing from public.purchase_orders po where po.id = v_id for update;
  if found then
    v_is_new := false;
    if v_existing.status <> 'draft' then
      raise exception 'po_not_draft' using errcode = '22023';
    end if;
    v_date := v_existing.order_date;  -- a document keeps the rate in force when it was created
  end if;

  if not exists (select 1 from public.suppliers s where s.id = v_supplier and s.active) then
    raise exception 'supplier_not_found' using errcode = 'P0002';
  end if;
  if v_terms not in ('pay_on_delivery','pay_in_advance','days_15','days_30') then
    raise exception 'invalid_terms' using errcode = '22023';  -- FR-PO1
  end if;
  if jsonb_typeof(v_lines) is distinct from 'array' or jsonb_array_length(v_lines) = 0 then
    raise exception 'no_lines' using errcode = '22023';
  end if;
  if jsonb_typeof(v_landed) is distinct from 'array' then
    raise exception 'invalid_landed' using errcode = '22023';
  end if;

  v_rate := public.rate_on(v_date);
  if v_rate is null then
    raise exception 'no_exchange_rate' using errcode = '22023';
  end if;
  select s.khr_rounding_step into v_step from public.app_settings s;

  -- ---- totals --------------------------------------------------------------------
  for v_item in select * from jsonb_array_elements(v_lines) loop
    v_qty   := (v_item ->> 'qty')::numeric;
    v_price := (v_item ->> 'unit_price_minor')::bigint;
    if (v_item ->> 'id') is null or (v_item ->> 'product_id') is null
       or v_qty is null or v_qty <= 0 or v_price is null or v_price < 0 then
      raise exception 'invalid_line' using errcode = '22023';
    end if;
    if v_currency = 'KHR' and v_price % v_step <> 0 then
      raise exception 'khr_price_step' using errcode = '22023';
    end if;
    v_subtotal := v_subtotal + round(v_qty * v_price)::bigint;
  end loop;

  for v_item in select * from jsonb_array_elements(v_landed) loop
    v_amount := (v_item ->> 'amount_minor')::bigint;
    if coalesce(v_item ->> 'kind', '') not in ('transport','unloading','other')
       or v_amount is null or v_amount < 0 then
      raise exception 'invalid_landed' using errcode = '22023';
    end if;
    if v_currency = 'KHR' and v_amount % v_step <> 0 then
      raise exception 'khr_amount_step' using errcode = '22023';
    end if;
    v_landed_sum := v_landed_sum + v_amount;
  end loop;
  -- Landed costs are spread by value (FR-PO8); with no value there is nothing to spread over.
  if v_landed_sum > 0 and v_subtotal = 0 then
    raise exception 'invalid_landed' using errcode = '22023';
  end if;

  v_raw := v_subtotal + v_landed_sum;
  if v_currency = 'KHR' then
    v_total    := public.round_khr(v_raw, v_step);
    v_rounding := v_total - v_raw;
  else
    v_total := v_raw;
  end if;
  if v_expected is not null and v_expected <> v_total then
    raise exception 'total_mismatch' using errcode = '22023';
  end if;

  if v_payment is not null and jsonb_typeof(v_payment) = 'object' and not v_send then
    raise exception 'payment_needs_send' using errcode = '22023';
  end if;

  -- ---- write ---------------------------------------------------------------------
  if v_is_new then
    v_number := public.next_doc_number('PO');
    insert into public.purchase_orders
      (id, number, supplier_id, order_date, expected_date, terms, currency, fx_rate, status,
       subtotal_minor, landed_minor, rounding_minor, total_minor, total_base_cents, payable_minor,
       note, sent_at, created_by)
    values
      (v_id, v_number, v_supplier, v_date, (p_payload ->> 'expected_date')::date, v_terms, v_currency,
       v_rate, case when v_send then 'ordered' else 'draft' end::public.po_status,
       v_subtotal, v_landed_sum, v_rounding, v_total,
       public.to_base_cents(v_total, v_currency, v_rate), v_total,
       nullif(btrim(p_payload ->> 'note'), ''), case when v_send then now() end, auth.uid());
  else
    v_number := v_existing.number;
    delete from public.po_lines where po_id = v_id;
    delete from public.po_landed_costs where po_id = v_id;
    update public.purchase_orders
       set supplier_id = v_supplier,
           expected_date = (p_payload ->> 'expected_date')::date,
           terms = v_terms,
           currency = v_currency,
           status = case when v_send then 'ordered' else 'draft' end::public.po_status,
           subtotal_minor = v_subtotal,
           landed_minor = v_landed_sum,
           rounding_minor = v_rounding,
           total_minor = v_total,
           total_base_cents = public.to_base_cents(v_total, v_currency, v_rate),
           payable_minor = v_total,
           note = nullif(btrim(p_payload ->> 'note'), ''),
           sent_at = case when v_send then now() end
     where id = v_id;
  end if;

  for v_item in select * from jsonb_array_elements(v_lines) loop
    v_qty   := (v_item ->> 'qty')::numeric;
    v_price := (v_item ->> 'unit_price_minor')::bigint;
    if not exists (select 1 from public.products p where p.id = (v_item ->> 'product_id')::uuid) then
      raise exception 'product_not_found' using errcode = 'P0002';
    end if;
    insert into public.po_lines (id, po_id, product_id, qty_ordered, unit_price_minor, line_total_minor, sort)
    values ((v_item ->> 'id')::uuid, v_id, (v_item ->> 'product_id')::uuid, v_qty, v_price,
            round(v_qty * v_price)::bigint, v_sort);
    v_sort := v_sort + 1;
  end loop;

  for v_item in select * from jsonb_array_elements(v_landed) loop
    if (v_item ->> 'amount_minor')::bigint > 0 then
      insert into public.po_landed_costs (po_id, kind, amount_minor)
      values (v_id, v_item ->> 'kind', (v_item ->> 'amount_minor')::bigint);
    end if;
  end loop;

  if v_payment is not null and jsonb_typeof(v_payment) = 'object' then
    select * into v_po from public.purchase_orders po where po.id = v_id;
    v_paid := public.add_supplier_payment(v_po, v_payment, now());
  end if;

  -- audit_log rows are written by the table triggers.
  v_result := jsonb_build_object(
    'id', v_id,
    'number', v_number,
    'status', case when v_send then 'ordered' else 'draft' end,
    'total_minor', v_total,
    'rounding_minor', v_rounding,
    'paid_minor', v_paid);
  perform public.store_mutation(p_idempotency_key, 'create_purchase_order', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: send_purchase_order (owner, office) — draft → ordered. Sending twice is a no-op.
-- ---------------------------------------------------------------------------
create function public.send_purchase_order(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po public.purchase_orders;
begin
  if not public.has_role(array['owner','office']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_po := public.lock_po(p_id);
  if v_po.status = 'cancelled' then
    raise exception 'po_cancelled' using errcode = '22023';
  end if;
  if v_po.status = 'draft' then
    update public.purchase_orders set status = 'ordered', sent_at = now() where id = p_id;
    return jsonb_build_object('id', p_id, 'status', 'ordered');
  end if;
  return jsonb_build_object('id', p_id, 'status', v_po.status);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: cancel_purchase_order (owner, office). Only before anything was received or paid.
-- ---------------------------------------------------------------------------
create function public.cancel_purchase_order(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po public.purchase_orders;
begin
  if not public.has_role(array['owner','office']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_po := public.lock_po(p_id);
  if v_po.status = 'cancelled' then
    return jsonb_build_object('id', p_id, 'status', 'cancelled');
  end if;
  if v_po.status not in ('draft','ordered')
     or exists (select 1 from public.goods_receipts r where r.po_id = p_id)
     or exists (select 1 from public.supplier_payments sp where sp.po_id = p_id) then
    raise exception 'po_cannot_cancel' using errcode = '22023';
  end if;
  update public.purchase_orders set status = 'cancelled' where id = p_id;
  return jsonb_build_object('id', p_id, 'status', 'cancelled');
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: receive_goods (owner, office, warehouse) — FR-PO7..PO9, FR-S3.
-- p_lines: [{ po_line_id, qty_received, note? }]  (lines left out received nothing)
-- Adds stock at the landed unit cost, updates the weighted average cost and the last buying
-- price. If anything is still missing afterwards the receiver's choice applies:
--   backorder   → partially_received, the rest stays expected;
--   close_short → the rest is cancelled, the order is closed and owes less.
-- With no choice given the order's earlier choice or app_settings.default_short_action is used.
-- An empty p_lines with 'close_short' closes a back-order that will not arrive any more.
-- ---------------------------------------------------------------------------
create function public.receive_goods(
  p_idempotency_key uuid,
  p_po_id           uuid,
  p_lines           jsonb,
  p_short_action    public.short_action default null,
  p_receipt_id      uuid default null,
  p_received_at     timestamptz default null,
  p_note            text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result     jsonb;
  v_po         public.purchase_orders;
  v_lines      jsonb := coalesce(p_lines, '[]'::jsonb);
  v_receipt_id uuid := coalesce(p_receipt_id, gen_random_uuid());
  v_at         timestamptz := least(coalesce(p_received_at, now()), now());
  v_action     public.short_action;
  v_line       record;
  v_product    record;
  v_on_hand    numeric;
  v_cost       numeric(14,4);
  v_any        boolean := false;
  v_short      boolean;
  v_status     public.po_status;
  v_step       integer;
  v_payable    bigint;
begin
  if not public.has_role(array['owner','office','warehouse']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'receive_goods');
  if v_result is not null then
    return v_result;
  end if;

  v_po := public.lock_po(p_po_id);
  if v_po.status not in ('ordered','partially_received') then
    raise exception 'po_not_receivable' using errcode = '22023';
  end if;

  if jsonb_typeof(v_lines) is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(v_lines) x
                 where (x ->> 'po_line_id') is null
                    or (x ->> 'qty_received') is null
                    or (x ->> 'qty_received')::numeric < 0)
     or (select count(*) from jsonb_array_elements(v_lines) x)
        <> (select count(distinct x ->> 'po_line_id') from jsonb_array_elements(v_lines) x)
     or exists (select 1 from jsonb_array_elements(v_lines) x
                 where not exists (select 1 from public.po_lines l
                                    where l.id = (x ->> 'po_line_id')::uuid and l.po_id = p_po_id)) then
    raise exception 'invalid_line' using errcode = '22023';
  end if;

  select s.default_short_action, s.khr_rounding_step into v_action, v_step from public.app_settings s;
  v_action := coalesce(p_short_action, v_po.short_action, v_action);

  -- Will anything still be missing after this receipt?
  select exists (
    select 1
      from public.po_lines l
      left join (select item from jsonb_array_elements(v_lines) item) x
        on (x.item ->> 'po_line_id')::uuid = l.id
     where l.po_id = p_po_id
       and l.qty_ordered - l.qty_cancelled - l.qty_received
           - coalesce((x.item ->> 'qty_received')::numeric, 0) > 0)
    into v_short;

  insert into public.goods_receipts (id, po_id, received_at, received_by, short_action, note)
  values (v_receipt_id, p_po_id, v_at, auth.uid(), case when v_short then v_action end,
          nullif(btrim(p_note), ''));

  -- Products are locked in a fixed order so two receipts at once cannot deadlock.
  for v_line in
    select l.id, l.product_id, l.unit_price_minor,
           l.qty_ordered - l.qty_cancelled - l.qty_received as outstanding,
           coalesce((x.item ->> 'qty_received')::numeric, 0)::numeric(14,3) as qty,
           nullif(btrim(x.item ->> 'note'), '') as note
      from public.po_lines l
      left join (select item from jsonb_array_elements(v_lines) item) x
        on (x.item ->> 'po_line_id')::uuid = l.id
     where l.po_id = p_po_id
     order by l.product_id, l.id
  loop
    v_cost := public.landed_unit_cost(v_line.unit_price_minor, v_po.currency, v_po.fx_rate,
                                      v_po.subtotal_minor, v_po.landed_minor);

    if v_line.qty > 0 then
      v_any := true;
      select p.avg_cost into v_product from public.products p where p.id = v_line.product_id for update;
      select coalesce(sum(sm.qty), 0) into v_on_hand
        from public.stock_movements sm where sm.product_id = v_line.product_id;

      update public.products
         set avg_cost = public.weighted_avg_cost(v_on_hand, v_product.avg_cost, v_line.qty, v_cost),
             -- the buying price itself in USD (no landed costs: subtotal 0 spreads nothing)
             last_buy_cost = public.landed_unit_cost(v_line.unit_price_minor, v_po.currency, v_po.fx_rate, 0, 0)
       where id = v_line.product_id;

      insert into public.stock_movements
        (product_id, qty, reason, unit_cost, ref_type, ref_id, moved_at, created_by)
      values (v_line.product_id, v_line.qty, 'purchase', v_cost, 'receipt', v_receipt_id, v_at, auth.uid());

      update public.po_lines set qty_received = qty_received + v_line.qty where id = v_line.id;
    end if;

    if v_line.qty > 0 or v_line.outstanding > 0 then
      insert into public.receipt_lines (receipt_id, po_line_id, qty_received, landed_unit_cost, short_qty, note)
      values (v_receipt_id, v_line.id, v_line.qty, v_cost,
              greatest(v_line.outstanding - v_line.qty, 0), v_line.note);
    end if;
  end loop;

  if not v_any and not (v_short and v_action = 'close_short') then
    raise exception 'nothing_received' using errcode = '22023';
  end if;

  if not v_short then
    v_status := 'received';
  elsif v_action = 'close_short' then
    update public.po_lines
       set qty_cancelled = qty_ordered - qty_received
     where po_id = p_po_id and qty_ordered - qty_cancelled - qty_received > 0;
    v_status := 'closed_short';
  else
    v_status := 'partially_received';
  end if;

  -- The supplier is owed for what came (or is still expected), plus the landed costs.
  select coalesce(sum(round(greatest(l.qty_ordered - l.qty_cancelled, l.qty_received) * l.unit_price_minor)), 0)::bigint
         + v_po.landed_minor
    into v_payable
    from public.po_lines l where l.po_id = p_po_id;
  if v_po.currency = 'KHR' then
    v_payable := public.round_khr(v_payable, v_step);
  end if;

  update public.purchase_orders
     set status = v_status,
         short_action = case when v_short then v_action else short_action end,
         payable_minor = v_payable
   where id = p_po_id;

  -- audit_log rows are written by the table triggers.
  v_result := jsonb_build_object(
    'receipt_id', v_receipt_id,
    'po_id', p_po_id,
    'status', v_status,
    'short', v_short,
    'short_action', case when v_short then v_action end,
    'payable_minor', v_payable);
  perform public.store_mutation(p_idempotency_key, 'receive_goods', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: pay_supplier (owner, office) — FR-PO10. Partial or full, in the PO currency.
-- p_payload: { id, method, amount_minor, paid_at?, note? }
-- ---------------------------------------------------------------------------
create function public.pay_supplier(p_idempotency_key uuid, p_po_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_po     public.purchase_orders;
  v_paid   bigint;
begin
  if not public.has_role(array['owner','office']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'pay_supplier');
  if v_result is not null then
    return v_result;
  end if;

  v_po := public.lock_po(p_po_id);
  if v_po.status in ('draft','cancelled') then
    raise exception 'po_not_open' using errcode = '22023';
  end if;

  v_paid := public.add_supplier_payment(
    v_po, p_payload, least(coalesce((p_payload ->> 'paid_at')::timestamptz, now()), now()));

  v_result := jsonb_build_object('po_id', p_po_id, 'paid_minor', v_paid,
                                 'owed_minor', v_po.payable_minor - v_paid);
  perform public.store_mutation(p_idempotency_key, 'pay_supplier', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS policies (docs/database.md §8)
-- Purchase orders and everything under them: owner and office read the tables; all writes
-- go through the RPCs. Warehouse reads what to receive through po_list only (no amounts),
-- sales and drivers read nothing.
-- ---------------------------------------------------------------------------
revoke all on public.purchase_orders, public.po_lines, public.po_landed_costs, public.goods_receipts,
              public.receipt_lines, public.supplier_payments, public.po_list
  from anon, authenticated;

revoke execute on function public.lock_po(uuid) from public, anon, authenticated;
revoke execute on function public.add_supplier_payment(public.purchase_orders, jsonb, timestamptz)
  from public, anon, authenticated;
revoke execute on function public.landed_unit_cost(bigint, public.currency_code, numeric, bigint, bigint) from public, anon;
revoke execute on function public.weighted_avg_cost(numeric, numeric, numeric, numeric) from public, anon;
revoke execute on function public.create_purchase_order(uuid, jsonb) from public, anon;
revoke execute on function public.send_purchase_order(uuid) from public, anon;
revoke execute on function public.cancel_purchase_order(uuid) from public, anon;
revoke execute on function public.receive_goods(uuid, uuid, jsonb, public.short_action, uuid, timestamptz, text) from public, anon;
revoke execute on function public.pay_supplier(uuid, uuid, jsonb) from public, anon;

grant execute on function public.landed_unit_cost(bigint, public.currency_code, numeric, bigint, bigint) to authenticated;
grant execute on function public.weighted_avg_cost(numeric, numeric, numeric, numeric) to authenticated;
grant execute on function public.create_purchase_order(uuid, jsonb) to authenticated;
grant execute on function public.send_purchase_order(uuid) to authenticated;
grant execute on function public.cancel_purchase_order(uuid) to authenticated;
grant execute on function public.receive_goods(uuid, uuid, jsonb, public.short_action, uuid, timestamptz, text) to authenticated;
grant execute on function public.pay_supplier(uuid, uuid, jsonb) to authenticated;

grant select on public.purchase_orders to authenticated;
create policy purchase_orders_select on public.purchase_orders for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])));

grant select on public.po_lines to authenticated;
create policy po_lines_select on public.po_lines for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])));

grant select on public.po_landed_costs to authenticated;
create policy po_landed_costs_select on public.po_landed_costs for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])));

grant select on public.goods_receipts to authenticated;
create policy goods_receipts_select on public.goods_receipts for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])));

grant select on public.receipt_lines to authenticated;
create policy receipt_lines_select on public.receipt_lines for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])));

grant select on public.supplier_payments to authenticated;
create policy supplier_payments_select on public.supplier_payments for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])));

grant select on public.po_list to authenticated;
