-- 0003_sales.sql
-- Invoices, lines, customer payments, balances, and the RPCs create_invoice,
-- record_payment, void_invoice.
-- Requirements: FR-I1..I13, FR-C4, FR-C5, FR-S2, FR-S6, §3.1 (KHR rounding), §3.3 (numbers).
-- See docs/database.md §4.3, §5.4, §5.6, §5.7, §6, §8.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Rate (KHR per 1 USD) in force on a business date: the latest rate on or before it.
create function public.rate_on(p_date date)
returns numeric
language sql
stable
set search_path = public
as $$
  select r.khr_per_usd
  from public.exchange_rates r
  where r.rate_date <= p_date
  order by r.rate_date desc
  limit 1;
$$;

create function public.due_date_for(p_date date, p_terms public.payment_terms)
returns date
language sql
immutable
set search_path = public
as $$
  select case p_terms
    when 'days_7'  then p_date + 7
    when 'days_15' then p_date + 15
    when 'days_30' then p_date + 30
    else p_date
  end;
$$;

-- docs/database.md §5.6
create function public.invoice_status_for(p_total_minor bigint, p_paid_minor bigint)
returns public.invoice_status
language sql
immutable
set search_path = public
as $$
  select case
    when p_total_minor - p_paid_minor <= 0 then 'paid'
    when p_paid_minor > 0 then 'partial'
    else 'unpaid'
  end::public.invoice_status;
$$;

-- ---------------------------------------------------------------------------
-- Invoices
-- ---------------------------------------------------------------------------
create table public.invoices (
  id                uuid primary key default gen_random_uuid(),
  number            text not null unique,                       -- INV-1048, server-assigned
  customer_id       uuid not null references public.customers (id),
  invoice_date      date not null default public.business_today(),
  terms             public.payment_terms not null default 'days_15',
  due_date          date not null,
  currency          public.currency_code not null default 'USD',
  fx_rate           numeric(12,4) not null check (fx_rate > 0),  -- rate in force on invoice_date
  subtotal_minor    bigint not null check (subtotal_minor >= 0), -- invoice currency
  discount_minor    bigint not null default 0 check (discount_minor >= 0),
  rounding_minor    bigint not null default 0,                   -- KHR only, to the nearest ៛100
  total_minor       bigint not null check (total_minor >= 0),
  total_base_cents  bigint not null,                             -- USD
  status            public.invoice_status not null default 'unpaid',
  over_credit_limit boolean not null default false,              -- saved above the customer's limit
  note              text,
  void_reason       text,
  voided_at         timestamptz,
  voided_by         uuid references public.profiles (id),
  created_by        uuid references public.profiles (id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint invoices_discount_within_subtotal check (discount_minor <= subtotal_minor),
  constraint invoices_total check (total_minor = subtotal_minor - discount_minor + rounding_minor),
  constraint invoices_rounding_khr_only check (currency = 'KHR' or rounding_minor = 0)
);
alter table public.invoices enable row level security;
create index invoices_customer_status_idx on public.invoices (customer_id, status);
create index invoices_date_idx on public.invoices (invoice_date);
create index invoices_created_by_idx on public.invoices (created_by);
create index invoices_updated_at_idx on public.invoices (updated_at);
create trigger invoices_set_updated_at
  before update on public.invoices
  for each row execute function public.set_updated_at();
create trigger invoices_audit
  after insert or update or delete on public.invoices
  for each row execute function public.audit_row();

create table public.invoice_lines (
  id                 uuid primary key default gen_random_uuid(),
  invoice_id         uuid not null references public.invoices (id),
  product_id         uuid not null references public.products (id),
  qty                numeric(14,3) not null check (qty > 0),
  unit_price_minor   bigint not null check (unit_price_minor >= 0),  -- invoice currency
  line_total_minor   bigint not null check (line_total_minor >= 0),  -- round(qty × unit price)
  unit_cost_snapshot numeric(14,4) not null default 0,               -- USD avg cost when saved
  sort               integer not null default 0,
  created_at         timestamptz not null default now()
);
alter table public.invoice_lines enable row level security;
create index invoice_lines_invoice_idx on public.invoice_lines (invoice_id);
create index invoice_lines_product_idx on public.invoice_lines (product_id);
create index invoice_lines_created_at_idx on public.invoice_lines (created_at);
create trigger invoice_lines_audit
  after insert or update or delete on public.invoice_lines
  for each row execute function public.audit_row();

-- Reservations now point at real invoice lines (deferred from 0002_catalog.sql).
alter table public.stock_reservations
  add constraint stock_reservations_invoice_line_fkey
  foreign key (invoice_line_id) references public.invoice_lines (id);

-- ---------------------------------------------------------------------------
-- Customer payments (append-only). A mixed payment is several rows.
-- ---------------------------------------------------------------------------
create table public.payments (
  id                               uuid primary key default gen_random_uuid(),
  invoice_id                       uuid not null references public.invoices (id),
  paid_at                          timestamptz not null default now(),
  method                           public.payment_method not null,
  currency                         public.currency_code not null,   -- currency actually paid
  amount_minor                     bigint not null check (amount_minor > 0),
  fx_rate                          numeric(12,4) not null check (fx_rate > 0),  -- rate on the payment date
  base_cents                       bigint not null,                 -- USD
  amount_in_invoice_currency_minor bigint not null check (amount_in_invoice_currency_minor >= 0),
  note                             text,
  created_by                       uuid references public.profiles (id) default auth.uid(),
  created_at                       timestamptz not null default now()
);
alter table public.payments enable row level security;
create index payments_invoice_idx on public.payments (invoice_id);
create index payments_created_at_idx on public.payments (created_at);
create trigger payments_append_only
  before update or delete on public.payments
  for each row execute function public.forbid_change();
create trigger payments_audit
  after insert on public.payments
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Read models
-- ---------------------------------------------------------------------------
-- docs/database.md §4.3. Runs with the caller's rights, so RLS on invoices/payments applies.
create view public.invoice_balances
with (security_invoker = true)
as
select
  i.id as invoice_id,
  i.total_minor,
  coalesce(p.paid_minor, 0)::bigint as paid_minor,
  (i.total_minor - coalesce(p.paid_minor, 0))::bigint as balance_minor,
  public.to_base_cents(greatest(i.total_minor - coalesce(p.paid_minor, 0), 0)::bigint, i.currency, i.fx_rate)
    as balance_base_cents,
  i.status
from public.invoices i
left join (
  select pm.invoice_id, sum(pm.amount_in_invoice_currency_minor) as paid_minor
  from public.payments pm
  group by pm.invoice_id
) p on p.invoice_id = i.id;

-- What the app pulls for its local cache: the invoice with its paid amount and balance.
create view public.invoice_summaries
with (security_invoker = true)
as
select
  i.id, i.number, i.customer_id, i.invoice_date, i.terms, i.due_date, i.currency, i.fx_rate,
  i.subtotal_minor, i.discount_minor, i.rounding_minor, i.total_minor, i.total_base_cents,
  i.status, i.over_credit_limit, i.note, i.void_reason, i.created_by, i.created_at, i.updated_at,
  b.paid_minor, b.balance_minor, b.balance_base_cents
from public.invoices i
join public.invoice_balances b on b.invoice_id = i.id;

-- Lines with the cost snapshot masked for users without can_see_costs. Runs with the view
-- owner's rights (the cost column is not granted on the table), so the invoices read rule
-- is repeated here: owner/office all, sales their own.
create view public.invoice_line_details
with (security_invoker = false)
as
select
  l.id, l.invoice_id, l.product_id, l.qty, l.unit_price_minor, l.line_total_minor, l.sort,
  l.created_at,
  case when public.can_see_costs() then l.unit_cost_snapshot end as unit_cost_snapshot
from public.invoice_lines l
join public.invoices i on i.id = l.invoice_id
where public.has_role(array['owner','office']::public.app_role[])
   or (public.auth_role() = 'sales' and i.created_by = auth.uid());

-- FR-C4: what each customer owes in USD, across everyone's invoices. Sales only see their
-- own invoices but need every customer's balance for the credit check (FR-C5).
create view public.customer_balances
with (security_invoker = false)
as
select
  i.customer_id,
  sum(public.to_base_cents(greatest(i.total_minor - coalesce(p.paid_minor, 0), 0)::bigint, i.currency, i.fx_rate))::bigint
    as balance_base_cents,
  count(*) filter (where i.total_minor - coalesce(p.paid_minor, 0) > 0)::integer as open_invoices
from public.invoices i
left join (
  select pm.invoice_id, sum(pm.amount_in_invoice_currency_minor) as paid_minor
  from public.payments pm
  group by pm.invoice_id
) p on p.invoice_id = i.id
where i.status <> 'void'
  and public.has_role(array['owner','office','sales']::public.app_role[])
group by i.customer_id;

-- ---------------------------------------------------------------------------
-- Internal: add payment rows to an invoice and recompute its status.
-- Called only from create_invoice and record_payment (not granted to API roles).
-- p_payments: [{ id, method, currency, amount_minor, note? }]
-- ---------------------------------------------------------------------------
create function public.apply_payments(p_invoice_id uuid, p_payments jsonb, p_paid_at timestamptz)
returns bigint
language plpgsql
set search_path = public
as $$
declare
  v_inv        public.invoices;
  v_step       integer;
  v_rate       numeric;
  v_paid       bigint;
  v_tolerance  bigint;
  v_pay        jsonb;
  v_currency   public.currency_code;
  v_amount     bigint;
  v_base       bigint;
  v_in_invoice bigint;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'invoice_not_found' using errcode = 'P0002';
  end if;

  select coalesce(sum(pm.amount_in_invoice_currency_minor), 0) into v_paid
    from public.payments pm where pm.invoice_id = p_invoice_id;

  if jsonb_typeof(p_payments) = 'array' and jsonb_array_length(p_payments) > 0 then
    if v_inv.status = 'void' then
      raise exception 'invoice_void' using errcode = '22023';
    end if;

    select s.khr_rounding_step into v_step from public.app_settings s;
    -- Each payment keeps the rate in force on the day it was paid.
    v_rate := public.rate_on((p_paid_at at time zone 'Asia/Phnom_Penh')::date);
    if v_rate is null then
      raise exception 'no_exchange_rate' using errcode = '22023';
    end if;

    for v_pay in select * from jsonb_array_elements(p_payments) loop
      v_currency := (v_pay ->> 'currency')::public.currency_code;
      v_amount   := (v_pay ->> 'amount_minor')::bigint;
      if v_currency is null or v_amount is null or v_amount <= 0
         or (v_pay ->> 'id') is null or (v_pay ->> 'method') is null then
        raise exception 'invalid_payment' using errcode = '22023';
      end if;
      if v_currency = 'KHR' and v_amount % v_step <> 0 then
        raise exception 'khr_amount_step' using errcode = '22023';  -- decision D3
      end if;

      v_base := public.to_base_cents(v_amount, v_currency, v_rate);
      v_in_invoice := case
        when v_currency = v_inv.currency then v_amount
        when v_inv.currency = 'USD' then v_base
        else public.round_khr(public.from_base_cents(v_amount, 'KHR', v_rate), v_step)
      end;

      insert into public.payments
        (id, invoice_id, paid_at, method, currency, amount_minor, fx_rate, base_cents,
         amount_in_invoice_currency_minor, note, created_by)
      values
        ((v_pay ->> 'id')::uuid, p_invoice_id, p_paid_at,
         (v_pay ->> 'method')::public.payment_method, v_currency, v_amount, v_rate, v_base,
         v_in_invoice, nullif(btrim(v_pay ->> 'note'), ''), auth.uid());

      v_paid := v_paid + v_in_invoice;
    end loop;

    -- Paying in the other currency can overshoot by less than one ៛100 step; more is an error.
    v_tolerance := case
      when v_inv.currency = 'USD' then public.to_base_cents(v_step, 'KHR', v_rate) + 1
      else v_step
    end;
    if v_paid > v_inv.total_minor + v_tolerance then
      raise exception 'overpayment' using errcode = '22023';
    end if;
  end if;

  if v_inv.status <> 'void' then
    update public.invoices
       set status = public.invoice_status_for(v_inv.total_minor, v_paid)
     where id = p_invoice_id;  -- also bumps updated_at for the offline pull
  end if;
  return v_paid;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: create_invoice (owner, office, sales)
-- Payload: id, customer_id, invoice_date, terms, currency, discount_minor, note,
--          expected_total_minor, paid_at?,
--          lines:    [{ id, product_id, qty, unit_price_minor }],
--          payments: [{ id, method, currency, amount_minor }]
-- The server computes every total; expected_total_minor is the total the client showed the
-- customer and must match.
-- ---------------------------------------------------------------------------
create function public.create_invoice(p_idempotency_key uuid, p_payload jsonb)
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
  v_terms      public.payment_terms := coalesce(p_payload ->> 'terms', 'days_15')::public.payment_terms;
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

-- ---------------------------------------------------------------------------
-- RPC: record_payment (owner, office, sales on their own invoices). Mixed currencies.
-- p_payments: [{ id, method, currency, amount_minor, note? }]
-- ---------------------------------------------------------------------------
create function public.record_payment(
  p_idempotency_key uuid,
  p_invoice_id      uuid,
  p_payments        jsonb,
  p_paid_at         timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_role   public.app_role := public.auth_role();
  v_inv    public.invoices;
  v_paid   bigint;
begin
  if v_role is null or v_role not in ('owner','office','sales') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'record_payment');
  if v_result is not null then
    return v_result;
  end if;

  select * into v_inv from public.invoices i where i.id = p_invoice_id;
  if not found then
    raise exception 'invoice_not_found' using errcode = 'P0002';
  end if;
  if v_role = 'sales' and v_inv.created_by is distinct from auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payments) is distinct from 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'invalid_payment' using errcode = '22023';
  end if;

  v_paid := public.apply_payments(p_invoice_id, p_payments, least(coalesce(p_paid_at, now()), now()));

  -- audit_log rows are written by the payments / invoices triggers.
  v_result := jsonb_build_object(
    'invoice_id', p_invoice_id,
    'status', public.invoice_status_for(v_inv.total_minor, v_paid),
    'paid_minor', v_paid,
    'balance_minor', v_inv.total_minor - v_paid);
  perform public.store_mutation(p_idempotency_key, 'record_payment', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: void_invoice (owner). Releases the reservations. An invoice with payments cannot be
-- voided (there is no refund flow in v1).
-- ---------------------------------------------------------------------------
create function public.void_invoice(p_idempotency_key uuid, p_invoice_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_inv    public.invoices;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if not public.is_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'void_invoice');
  if v_result is not null then
    return v_result;
  end if;

  if v_reason is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into v_inv from public.invoices i where i.id = p_invoice_id for update;
  if not found then
    raise exception 'invoice_not_found' using errcode = 'P0002';
  end if;
  if v_inv.status = 'void' then
    raise exception 'invoice_void' using errcode = '22023';
  end if;
  if exists (select 1 from public.payments pm where pm.invoice_id = p_invoice_id) then
    raise exception 'invoice_has_payments' using errcode = '22023';
  end if;

  update public.invoices
     set status = 'void', void_reason = v_reason, voided_at = now(), voided_by = auth.uid()
   where id = p_invoice_id;

  update public.stock_reservations sr
     set released_at = now()
    from public.invoice_lines l
   where l.invoice_id = p_invoice_id and sr.invoice_line_id = l.id and sr.released_at is null;

  -- audit_log row written by the invoices trigger.
  v_result := jsonb_build_object('invoice_id', p_invoice_id, 'status', 'void');
  perform public.store_mutation(p_idempotency_key, 'void_invoice', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS policies (docs/database.md §8)
-- invoices / lines / payments: owner and office all, sales their own; warehouse none;
-- drivers get "own trips" access in 0004_deliveries.sql. Writes only through the RPCs.
-- ---------------------------------------------------------------------------
revoke all on public.invoices, public.invoice_lines, public.payments, public.invoice_balances,
              public.invoice_summaries, public.invoice_line_details, public.customer_balances
  from anon, authenticated;
revoke execute on function public.apply_payments(uuid, jsonb, timestamptz) from public, anon, authenticated;
revoke execute on function public.rate_on(date) from public, anon;
revoke execute on function public.due_date_for(date, public.payment_terms) from public, anon;
revoke execute on function public.invoice_status_for(bigint, bigint) from public, anon;
revoke execute on function public.create_invoice(uuid, jsonb) from public, anon;
revoke execute on function public.record_payment(uuid, uuid, jsonb, timestamptz) from public, anon;
revoke execute on function public.void_invoice(uuid, uuid, text) from public, anon;

grant execute on function public.rate_on(date) to authenticated;
grant execute on function public.due_date_for(date, public.payment_terms) to authenticated;
grant execute on function public.invoice_status_for(bigint, bigint) to authenticated;
grant execute on function public.create_invoice(uuid, jsonb) to authenticated;
grant execute on function public.record_payment(uuid, uuid, jsonb, timestamptz) to authenticated;
grant execute on function public.void_invoice(uuid, uuid, text) to authenticated;

grant select on public.invoices to authenticated;
create policy invoices_select on public.invoices for select to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[]))
         or ((select public.auth_role()) = 'sales' and created_by = (select auth.uid())));

-- The cost snapshot is not granted; it is only reachable through invoice_line_details.
grant select (id, invoice_id, product_id, qty, unit_price_minor, line_total_minor, sort, created_at)
  on public.invoice_lines to authenticated;
create policy invoice_lines_select on public.invoice_lines for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id));

grant select on public.payments to authenticated;
create policy payments_select on public.payments for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = payments.invoice_id));

grant select on public.invoice_balances, public.invoice_summaries,
                public.invoice_line_details, public.customer_balances to authenticated;
