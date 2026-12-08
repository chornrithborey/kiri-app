-- 0002_catalog.sql
-- Suppliers, trucks, products, customers, stock ledger, reservations, product_stock view,
-- and the RPCs upsert_product, adjust_stock, upsert_customer.
-- Requirements: FR-P1..P5, FR-S1, FR-S2, FR-S4, FR-C1..C3. See docs/database.md §4.2, §4.3, §6, §8.

-- ---------------------------------------------------------------------------
-- Suppliers
-- ---------------------------------------------------------------------------
create table public.suppliers (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (btrim(name) <> ''),
  phone            text,
  default_currency public.currency_code not null default 'USD',
  default_terms    public.payment_terms not null default 'pay_on_delivery',
  active           boolean not null default true,
  created_by       uuid references public.profiles (id) default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.suppliers enable row level security;
create unique index suppliers_name_key on public.suppliers (lower(name));
create index suppliers_updated_at_idx on public.suppliers (updated_at);
create trigger suppliers_set_updated_at
  before update on public.suppliers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Trucks
-- ---------------------------------------------------------------------------
create table public.trucks (
  id         uuid primary key default gen_random_uuid(),
  plate      text not null unique check (btrim(plate) <> ''),
  label      text,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.trucks enable row level security;
create index trucks_updated_at_idx on public.trucks (updated_at);
create trigger trucks_set_updated_at
  before update on public.trucks
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Products (FR-P1..P3)
-- ---------------------------------------------------------------------------
create table public.products (
  id                  uuid primary key default gen_random_uuid(),
  sku                 text unique check (sku is null or btrim(sku) <> ''),
  name_en             text not null check (btrim(name_en) <> ''),
  name_km             text,
  category            public.product_category not null default 'other',
  unit                public.product_unit not null,
  sell_price_cents    bigint not null check (sell_price_cents >= 0),          -- USD cents
  last_buy_cost       numeric(14,4) not null default 0 check (last_buy_cost >= 0),  -- USD per unit
  avg_cost            numeric(14,4) not null default 0 check (avg_cost >= 0),       -- USD per unit
  reorder_level       numeric(14,3) not null default 0 check (reorder_level >= 0),
  weight_kg           numeric(10,3) not null check (weight_kg > 0),           -- decision D2
  default_supplier_id uuid references public.suppliers (id),
  active              boolean not null default true,
  created_by          uuid references public.profiles (id) default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
alter table public.products enable row level security;
create unique index products_name_en_key on public.products (lower(name_en));  -- FR-P2
create index products_default_supplier_idx on public.products (default_supplier_id);
create index products_updated_at_idx on public.products (updated_at);
create trigger products_set_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();
create trigger products_audit
  after insert or update or delete on public.products
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Customers (FR-C1)
-- ---------------------------------------------------------------------------
create table public.customers (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (btrim(name) <> ''),
  phone              text,
  site               text,
  province_code      text references public.provinces (code),
  credit_limit_cents bigint check (credit_limit_cents is null or credit_limit_cents >= 0),  -- USD; null = no limit
  allow_over_limit   boolean not null default false,
  notes              text,
  active             boolean not null default true,
  created_by         uuid references public.profiles (id) default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
alter table public.customers enable row level security;
create index customers_name_idx on public.customers (lower(name));
create index customers_phone_digits_idx on public.customers (regexp_replace(phone, '\D', '', 'g'));
create index customers_province_idx on public.customers (province_code);
create index customers_updated_at_idx on public.customers (updated_at);
create trigger customers_set_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();
create trigger customers_audit
  after insert or update or delete on public.customers
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Stock ledger (FR-S1): append-only
-- ---------------------------------------------------------------------------
create table public.stock_movements (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  qty        numeric(14,3) not null check (qty <> 0),          -- + in, - out
  reason     public.stock_reason not null,
  unit_cost  numeric(14,4) not null default 0 check (unit_cost >= 0),  -- USD
  ref_type   text check (ref_type in ('receipt','invoice','delivery','adjustment')),
  ref_id     uuid,
  note       text,
  moved_at   timestamptz not null default now(),
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  constraint stock_movements_adjustment_note
    check (reason <> 'adjustment' or nullif(btrim(note), '') is not null)
);
alter table public.stock_movements enable row level security;
create index stock_movements_product_moved_idx on public.stock_movements (product_id, moved_at);
create index stock_movements_ref_idx on public.stock_movements (ref_type, ref_id);

create function public.forbid_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '% is append-only', tg_table_name;
end;
$$;

create trigger stock_movements_append_only
  before update or delete on public.stock_movements
  for each row execute function public.forbid_change();
create trigger stock_movements_audit
  after insert on public.stock_movements
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Reservations (decision D1): held by saved, undelivered invoices.
-- The foreign key to invoice_lines is added in 0003_sales.sql when that table exists.
-- ---------------------------------------------------------------------------
create table public.stock_reservations (
  id              uuid primary key default gen_random_uuid(),
  invoice_line_id uuid not null unique,
  product_id      uuid not null references public.products (id),
  qty             numeric(14,3) not null check (qty > 0),
  released_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.stock_reservations enable row level security;
create index stock_reservations_open_idx on public.stock_reservations (product_id) where released_at is null;
create trigger stock_reservations_set_updated_at
  before update on public.stock_reservations
  for each row execute function public.set_updated_at();

-- Stock changes bump products.updated_at so the offline pull (updated_at cursor) picks up
-- new on-hand / reserved figures.
create function public.touch_product()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.products set updated_at = now() where id = new.product_id;
  return new;
end;
$$;

create trigger stock_movements_touch_product
  after insert on public.stock_movements
  for each row execute function public.touch_product();
create trigger stock_reservations_touch_product
  after insert or update on public.stock_reservations
  for each row execute function public.touch_product();

-- ---------------------------------------------------------------------------
-- product_stock: the read model the app pulls (FR-S2, FR-P5).
-- Runs with the view owner's rights on purpose: sales and drivers may see quantities
-- without having access to the ledger, and cost columns are masked for users without
-- can_see_costs. Access is limited to active users by the where clause.
-- ---------------------------------------------------------------------------
create view public.product_stock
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
  case when c.allowed then p.last_buy_cost end             as last_buy_cost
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
--          reorder_level, weight_kg, default_supplier_id, active, opening_qty.
-- last_buy_cost null/absent keeps the stored value (sent by users who cannot see costs).
-- ---------------------------------------------------------------------------
create function public.upsert_product(p_idempotency_key uuid, p_payload jsonb)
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
           active = v_active
     where id = v_id;
  else
    v_created := true;
    v_buy_cost := coalesce(v_buy_cost, 0);
    -- Until the first receipt the average cost starts at the last buying price.
    insert into public.products
      (id, sku, name_en, name_km, category, unit, sell_price_cents, last_buy_cost, avg_cost,
       reorder_level, weight_kg, default_supplier_id, active, created_by)
    values
      (v_id, v_sku, v_name_en, v_name_km, v_category, v_unit, v_price, v_buy_cost, v_buy_cost,
       v_reorder, v_weight, v_supplier, v_active, auth.uid());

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

-- ---------------------------------------------------------------------------
-- RPC: adjust_stock (owner + roles in app_settings.stock_adjust_roles) (FR-S4).
-- p_qty is signed: + adds stock, - removes it.
-- ---------------------------------------------------------------------------
create function public.adjust_stock(
  p_idempotency_key uuid,
  p_product_id      uuid,
  p_qty             numeric,
  p_reason          public.stock_reason,
  p_note            text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_role     public.app_role := public.auth_role();
  v_allowed  public.app_role[];
  v_avg_cost numeric(14,4);
  v_on_hand  numeric(14,3);
  v_qty      numeric(14,3) := p_qty;
  v_note     text := nullif(btrim(p_note), '');
  v_move_id  uuid;
begin
  select s.stock_adjust_roles into v_allowed from public.app_settings s;
  if v_role is null or not (v_role = 'owner' or v_role = any (coalesce(v_allowed, '{}'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_result := public.mutation_result(p_idempotency_key, 'adjust_stock');
  if v_result is not null then
    return v_result;
  end if;

  if p_reason is null or p_reason not in ('adjustment','damaged','customer_return','internal_use') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if v_qty is null or v_qty = 0 then
    raise exception 'invalid_qty' using errcode = '22023';
  end if;
  if (p_reason in ('damaged','internal_use') and v_qty > 0)
     or (p_reason = 'customer_return' and v_qty < 0) then
    raise exception 'invalid_qty_sign' using errcode = '22023';
  end if;
  if p_reason = 'adjustment' and v_note is null then
    raise exception 'note_required' using errcode = '22023';
  end if;

  select p.avg_cost into v_avg_cost from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'product_not_found' using errcode = 'P0002';
  end if;

  select coalesce(sum(sm.qty), 0) into v_on_hand
    from public.stock_movements sm where sm.product_id = p_product_id;
  if v_on_hand + v_qty < 0 then
    raise exception 'insufficient_stock' using errcode = '22023';
  end if;

  insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type, note, created_by)
  values (p_product_id, v_qty, p_reason, v_avg_cost, 'adjustment', v_note, auth.uid())
  returning id into v_move_id;

  -- audit_log row written by the stock_movements audit trigger.
  v_result := jsonb_build_object('movement_id', v_move_id, 'product_id', p_product_id,
                                 'on_hand', v_on_hand + v_qty);
  perform public.store_mutation(p_idempotency_key, 'adjust_stock', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: upsert_customer (owner, office, sales) (FR-C1, FR-C3).
-- Payload: id, name, phone, site, province_code, notes, active,
--          credit_limit_cents, allow_over_limit.
-- Credit limit fields are set by owner/office only (decision D7); for role sales they are
-- not read from the payload at all (new customer: no limit; existing: unchanged).
-- ---------------------------------------------------------------------------
create function public.upsert_customer(p_idempotency_key uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result     jsonb;
  v_role       public.app_role := public.auth_role();
  v_can_credit boolean;
  v_id         uuid    := (p_payload ->> 'id')::uuid;
  v_name       text    := btrim(coalesce(p_payload ->> 'name', ''));
  v_phone      text    := nullif(btrim(p_payload ->> 'phone'), '');
  v_site       text    := nullif(btrim(p_payload ->> 'site'), '');
  v_province   text    := nullif(p_payload ->> 'province_code', '');
  v_notes      text    := nullif(btrim(p_payload ->> 'notes'), '');
  v_active     boolean := coalesce((p_payload ->> 'active')::boolean, true);
  v_limit      bigint  := (p_payload ->> 'credit_limit_cents')::bigint;
  v_allow_over boolean := coalesce((p_payload ->> 'allow_over_limit')::boolean, false);
  v_created    boolean := false;
begin
  if v_role is null or v_role not in ('owner','office','sales') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_can_credit := v_role in ('owner','office');

  v_result := public.mutation_result(p_idempotency_key, 'upsert_customer');
  if v_result is not null then
    return v_result;
  end if;

  if v_id is null or v_name = '' then
    raise exception 'invalid_customer' using errcode = '22023';
  end if;
  if v_limit is not null and v_limit < 0 then
    raise exception 'invalid_customer' using errcode = '22023';
  end if;
  if v_province is not null
     and not exists (select 1 from public.provinces pr where pr.code = v_province) then
    raise exception 'unknown_province' using errcode = '22023';
  end if;

  perform 1 from public.customers c where c.id = v_id for update;
  if found then
    update public.customers c
       set name = v_name,
           phone = v_phone,
           site = v_site,
           province_code = v_province,
           notes = v_notes,
           active = v_active,
           credit_limit_cents = case when v_can_credit then v_limit else c.credit_limit_cents end,
           allow_over_limit   = case when v_can_credit then v_allow_over else c.allow_over_limit end
     where c.id = v_id;
  else
    v_created := true;
    insert into public.customers
      (id, name, phone, site, province_code, notes, active, credit_limit_cents, allow_over_limit, created_by)
    values
      (v_id, v_name, v_phone, v_site, v_province, v_notes, v_active,
       case when v_can_credit then v_limit end,
       case when v_can_credit then v_allow_over else false end,
       auth.uid());
  end if;

  -- audit_log row written by the customers audit trigger.
  v_result := jsonb_build_object('id', v_id, 'created', v_created);
  perform public.store_mutation(p_idempotency_key, 'upsert_customer', v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS policies (docs/database.md §8)
-- ---------------------------------------------------------------------------
revoke all on public.suppliers, public.trucks, public.products, public.customers,
              public.stock_movements, public.stock_reservations, public.product_stock
  from anon, authenticated;
revoke execute on function public.forbid_change() from public, anon, authenticated;
revoke execute on function public.touch_product() from public, anon, authenticated;
revoke execute on function public.upsert_product(uuid, jsonb) from public, anon;
revoke execute on function public.adjust_stock(uuid, uuid, numeric, public.stock_reason, text) from public, anon;
revoke execute on function public.upsert_customer(uuid, jsonb) from public, anon;

grant execute on function public.upsert_product(uuid, jsonb) to authenticated;
grant execute on function public.adjust_stock(uuid, uuid, numeric, public.stock_reason, text) to authenticated;
grant execute on function public.upsert_customer(uuid, jsonb) to authenticated;

-- suppliers: owner/office all, warehouse read (single-table edits, direct with RLS).
grant select, insert, update on public.suppliers to authenticated;
create policy suppliers_select on public.suppliers for select to authenticated
  using ((select public.has_role(array['owner','office','warehouse']::public.app_role[])));
create policy suppliers_insert on public.suppliers for insert to authenticated
  with check ((select public.has_role(array['owner','office']::public.app_role[])));
create policy suppliers_update on public.suppliers for update to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])))
  with check ((select public.has_role(array['owner','office']::public.app_role[])));

-- trucks: every active user reads, owner/office write.
grant select, insert, update on public.trucks to authenticated;
create policy trucks_select on public.trucks for select to authenticated
  using ((select public.auth_role()) is not null);
create policy trucks_insert on public.trucks for insert to authenticated
  with check ((select public.has_role(array['owner','office']::public.app_role[])));
create policy trucks_update on public.trucks for update to authenticated
  using ((select public.has_role(array['owner','office']::public.app_role[])))
  with check ((select public.has_role(array['owner','office']::public.app_role[])));

-- products: every active user reads the non-cost columns; cost columns are not granted and
-- are only reachable through product_stock (masked by can_see_costs). Writes: upsert_product.
grant select (id, sku, name_en, name_km, category, unit, sell_price_cents, reorder_level,
              weight_kg, default_supplier_id, active, created_by, created_at, updated_at)
  on public.products to authenticated;
create policy products_select on public.products for select to authenticated
  using ((select public.auth_role()) is not null);

grant select on public.product_stock to authenticated;

-- customers: owner/office/sales/warehouse read. Drivers get "own trips" access in
-- 0004_deliveries.sql. Writes: upsert_customer.
grant select on public.customers to authenticated;
create policy customers_select on public.customers for select to authenticated
  using ((select public.has_role(array['owner','office','sales','warehouse']::public.app_role[])));

-- stock_movements: owner/office/warehouse read, without unit_cost (warehouse has no
-- can_see_costs). Writes only through RPCs.
grant select (id, product_id, qty, reason, ref_type, ref_id, note, moved_at, created_by, created_at)
  on public.stock_movements to authenticated;
create policy stock_movements_select on public.stock_movements for select to authenticated
  using ((select public.has_role(array['owner','office','warehouse']::public.app_role[])));

-- stock_reservations: owner/office/warehouse read. Writes only through RPCs.
grant select on public.stock_reservations to authenticated;
create policy stock_reservations_select on public.stock_reservations for select to authenticated
  using ((select public.has_role(array['owner','office','warehouse']::public.app_role[])));
