# Database Design (Supabase Postgres)

Version 1.1 · December 2026 (owner decisions D1–D8 applied, see `requirements.md` §13) · Related: `requirements.md`, `architecture.md`.

---

## 1. Conventions

| Rule | Detail |
|---|---|
| Primary keys | `id uuid primary key default gen_random_uuid()`. Records created offline use the client-generated UUID. |
| Timestamps | `created_at timestamptz default now()`, `updated_at timestamptz default now()` (trigger), `created_by uuid references profiles(id)`. |
| Soft delete | Master data uses `active boolean`. Documents are never hard-deleted; they are `voided` with reason. |
| Money | `*_minor bigint` in minor units of the row's `currency` (USD cents, KHR riel) + `currency currency_code` + `fx_rate numeric(12,4)` (KHR per 1 USD) + `base_cents bigint` (USD cents, set by server). |
| Quantities | `numeric(14,3)` |
| Unit costs (USD) | `numeric(14,4)` USD (not cents) for average/landed unit cost precision |
| Names | snake_case, plural tables |
| Numbers | Document numbers from sequences via `next_doc_number(type)`; short format `INV-1048`, `DLV-212`, `PO-315` (no padding, never reset). |
| Idempotency | Every RPC that creates data accepts `p_idempotency_key uuid`; stored in `client_mutations`. |
| RLS | Enabled on every table. |

## 2. Enums

```sql
create type app_role         as enum ('owner','office','sales','warehouse','driver');
create type currency_code    as enum ('USD','KHR');
create type product_unit     as enum ('bag','m3','ton','kg','pc','sheet','roll','lot');
create type product_category as enum ('cement','aggregates','steel','masonry','roofing','other');
create type payment_method   as enum ('cash','bank_transfer','mobile_payment','cheque');
create type invoice_status   as enum ('unpaid','partial','paid','void');
create type delivery_status  as enum ('scheduled','on_the_road','delivered','cancelled');
create type expense_category as enum ('fuel','loading','unloading','other','overhead');
create type po_status        as enum ('draft','ordered','partially_received','received','closed_short','cancelled');
create type payment_terms    as enum ('on_receipt','days_7','days_15','days_30','pay_on_delivery','pay_in_advance');
create type stock_reason     as enum ('opening','purchase','sale','adjustment','damaged','customer_return','internal_use');
create type short_action     as enum ('backorder','close_short');
```

## 3. Entity overview

```mermaid
erDiagram
  profiles ||--o{ invoices : creates
  customers ||--o{ invoices : billed
  invoices ||--|{ invoice_lines : has
  invoices ||--o{ payments : receives
  products ||--o{ invoice_lines : sold
  deliveries ||--o{ delivery_invoices : carries
  invoices ||--o| delivery_invoices : "on one trip"
  deliveries ||--o{ delivery_stops : stops
  customers ||--o{ delivery_stops : at
  deliveries ||--o{ expenses : "trip costs"
  trucks ||--o{ deliveries : uses
  profiles ||--o{ deliveries : drives
  suppliers ||--o{ purchase_orders : supplies
  purchase_orders ||--|{ po_lines : has
  purchase_orders ||--o{ po_landed_costs : has
  purchase_orders ||--o{ goods_receipts : received
  goods_receipts ||--|{ receipt_lines : has
  purchase_orders ||--o{ supplier_payments : paid
  products ||--o{ stock_movements : moves
  provinces ||--o{ customers : in
  provinces ||--o{ deliveries : destination
```

## 4. Tables

### 4.1 People, settings, reference

**profiles** – one per auth user
| column | type | notes |
|---|---|---|
| id | uuid PK | = `auth.users.id` |
| full_name | text | |
| phone | text | |
| role | app_role | |
| can_see_costs | boolean default true | true for owner, office, sales (decision D6); can be switched off per user |
| active | boolean default true | |

**exchange_rates** – one row per day
| column | type | notes |
|---|---|---|
| rate_date | date PK | Asia/Phnom_Penh date |
| khr_per_usd | numeric(12,4) | e.g. 4100 |
| set_by | uuid → profiles | owner |
| set_at | timestamptz | |

`current_rate()` returns the latest rate on or before today.

**provinces** – seed: Phnom Penh + 24 provinces
| code text PK | name_en text | name_km text | sort int |

**trucks**
| id | plate text unique | label text (e.g. "10-wheel") | active |

**app_settings** – single row: business name, address, phone, invoice footer, default terms, margin warning % (15), price-increase warning % (3), `khr_rounding_step` (100), `default_short_action short_action` ('backorder'), `allow_negative_available` (false).

### 4.2 Catalogue and stock

**products**
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| sku | text unique | |
| name_en | text | unique (lower) |
| name_km | text | |
| category | product_category | |
| unit | product_unit | |
| sell_price_cents | bigint | USD |
| last_buy_cost | numeric(14,4) | USD per unit |
| avg_cost | numeric(14,4) | USD per unit, maintained by `receive_goods` |
| reorder_level | numeric(14,3) | |
| weight_kg | numeric(10,3) | load weight per unit, used for trip cost allocation (decision D2) |
| default_supplier_id | uuid → suppliers | |
| active | boolean | |
| allow_sell_without_stock | boolean default false | "sell before stock": invoices may take available below zero (FR-S6, migration 0010) |

**stock_movements** – the stock ledger (append-only)
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| product_id | uuid → products | |
| qty | numeric(14,3) | + in, − out |
| reason | stock_reason | |
| unit_cost | numeric(14,4) | USD; landed cost for purchases, avg cost at time for sales |
| ref_type | text | 'receipt','invoice','delivery','adjustment' |
| ref_id | uuid | |
| note | text | required for adjustments |
| moved_at | timestamptz | |
| created_by | uuid | |

**stock_reservations** – quantities held by saved, undelivered invoices (decision D1)
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| invoice_line_id | uuid → invoice_lines unique | |
| product_id | uuid → products | |
| qty | numeric(14,3) | |
| released_at | timestamptz null | set when delivered, voided or removed |

**product_stock** (view) – `product_id, on_hand = Σ stock_movements.qty, reserved = Σ open reservations, available = on_hand − reserved, is_low = active and available < reorder_level`.

### 4.3 Customers and sales

**customers**
| id | name text | phone text | site text | province_code → provinces | credit_limit_cents bigint null (USD; null = no limit) | allow_over_limit boolean default false | notes text | active |
Index: `lower(name)`, `regexp_replace(phone,'\D','','g')` for search.

**invoices**
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| number | text unique | server-assigned |
| customer_id | uuid → customers | |
| invoice_date | date | |
| terms | payment_terms | |
| due_date | date | computed |
| currency | currency_code | invoice currency |
| fx_rate | numeric(12,4) | rate at creation |
| subtotal_minor | bigint | in invoice currency |
| discount_minor | bigint default 0 | |
| rounding_minor | bigint default 0 | KHR only: adjustment to reach nearest ៛100 (can be ±) |
| total_minor | bigint | subtotal − discount + rounding |
| total_base_cents | bigint | USD |
| status | invoice_status | recomputed from payments |
| note | text | |
| void_reason | text | |

**invoice_lines**
| id | invoice_id → invoices | product_id → products | qty numeric(14,3) | unit_price_minor bigint (invoice currency) | line_total_minor bigint | unit_cost_snapshot numeric(14,4) USD (avg cost when saved, for margin display) | sort int |

**payments** – customer payments; mixed payment = several rows
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| invoice_id | uuid → invoices | |
| paid_at | timestamptz | |
| method | payment_method | |
| currency | currency_code | currency actually paid |
| amount_minor | bigint | |
| fx_rate | numeric(12,4) | rate used |
| base_cents | bigint | USD |
| amount_in_invoice_currency_minor | bigint | for balance in invoice currency |
| note | text | |

**invoice_balances** (view) – `invoice_id, total_minor, paid_minor (invoice currency), balance_minor, balance_base_cents, status`.

### 4.4 Deliveries

**deliveries**
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| number | text unique | DLV-… |
| delivery_date | date | |
| truck_id | uuid → trucks | |
| driver_id | uuid → profiles | |
| destination_province | text → provinces | default = last stop's customer province |
| status | delivery_status | |
| started_at, delivered_at | timestamptz | |

**delivery_invoices** – which invoices ride on which trip
| delivery_id → deliveries | invoice_id → invoices **unique** (an invoice is on at most one active trip) |

**delivery_stops**
| id | delivery_id | customer_id | seq int | dropped_at timestamptz null | dropped_by uuid |

**delivery_failures** – orders that came back from a trip (FR-D14); read through `delivery_failure_list`
| id | delivery_id | invoice_id | outcome 'retry' / 'cancelled' | reason | note (required for 'other') | failed_at | created_by | undone_at, undone_by null |
Reporting sets `delivery_invoices.active = false`; undoing sets it back. At most one report per order and trip is not undone.

**expenses** – trip and overhead
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| expense_date | date | |
| category | expense_category | |
| delivery_id | uuid null → deliveries | null for overhead |
| description | text | |
| currency | currency_code | |
| amount_minor | bigint | |
| fx_rate | numeric(12,4) | |
| base_cents | bigint | USD |
| is_estimate | boolean default false | planned costs |

**delivery_profit** (view)
- `revenue_base_cents` = Σ invoices.total_base_cents on the trip
- `load_kg` = Σ line qty × products.weight_kg
- `cogs_base_cents` = Σ sale movements (after delivered) or Σ line qty × avg cost snapshot (before)
- `trip_cost_base_cents` = Σ expenses.base_cents
- `profit_base_cents` = revenue − cogs − trip cost

**invoice_trip_allocation** (view) – per invoice: `alloc_base_cents = trip_cost × invoice_load_kg / trip_load_kg` (**weight method, decision D2**). If any product on the trip has no weight, falls back to `trip_cost × invoice_revenue / trip_revenue` and sets `allocation_method = 'revenue_fallback'`.

### 4.5 Purchasing

**suppliers**
| id | name | phone | default_currency currency_code | default_terms payment_terms | active |

**purchase_orders**
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| number | text unique | PO-… |
| supplier_id | uuid → suppliers | |
| order_date, expected_date | date | |
| short_action | short_action null | chosen at first short receipt (decision D5 default 'backorder') |
| terms | payment_terms | |
| currency | currency_code | |
| fx_rate | numeric(12,4) | |
| status | po_status | |
| subtotal_minor, landed_minor, total_minor | bigint | PO currency |
| total_base_cents | bigint | USD |

**po_lines**
| id | po_id | product_id | qty_ordered numeric(14,3) | unit_price_minor bigint (PO currency) | line_total_minor | qty_received numeric(14,3) default 0 | qty_cancelled numeric(14,3) default 0 (close short) |

**po_landed_costs**
| id | po_id | kind text ('transport','unloading','other') | amount_minor bigint (PO currency) |

**goods_receipts**
| id | po_id | received_at | received_by | note |

**receipt_lines**
| id | receipt_id | po_line_id | qty_received numeric(14,3) | landed_unit_cost numeric(14,4) USD | short_qty numeric(14,3) | note |

**supplier_payments**
| id | po_id | paid_at | method | currency | amount_minor | fx_rate | base_cents |

### 4.6 System

**audit_log**
| id bigserial | table_name | row_id uuid | action ('insert','update','delete') | old_data jsonb | new_data jsonb | actor uuid | at timestamptz |

**client_mutations** – idempotency for offline commands
| idempotency_key uuid PK | rpc text | user_id uuid | result jsonb | created_at |

**doc_sequences**
| doc_type text PK ('INV','DLV','PO') | last_value bigint |

## 5. Key calculations

### 5.1 Currency conversion (SQL and `money.ts` must match)
```
to_base_cents(amount_minor, 'USD', rate) = amount_minor
to_base_cents(amount_minor, 'KHR', rate) = round(amount_minor / rate * 100)
from_base_cents(cents, 'KHR', rate)      = round(cents / 100.0 * rate)
```

### 5.2 Landed unit cost (per PO line, USD)
```
line_value      = qty × unit_price               (PO currency)
landed_share    = total_landed × line_value / subtotal
landed_unit     = (line_value + landed_share) / qty
landed_unit_usd = landed_unit converted with PO fx_rate
```

### 5.3 Weighted average cost on receipt
```
new_avg = (on_hand × old_avg + qty_received × landed_unit_usd) / (on_hand + qty_received)
```
Computed inside `receive_goods` under `select … for update` on the product row.

### 5.4 KHR rounding (decision D3)
```
raw_total      = subtotal_minor − discount_minor              -- riel
total_minor    = round(raw_total / 100) * 100                 -- half up
rounding_minor = total_minor − raw_total
```
KHR payments are entered in ៛100 steps. USD amounts are exact to the cent.

### 5.5 Trip cost allocation (decision D2)
```
invoice_load_kg = Σ (line.qty × product.weight_kg)
alloc           = trip_cost_base_cents × invoice_load_kg / trip_load_kg
                  (largest-remainder rounding so allocations sum exactly to trip cost)
```

### 5.6 Invoice status
```
balance = total_minor − Σ payments.amount_in_invoice_currency_minor
status  = 'paid' if balance ≤ 0, 'partial' if paid > 0, else 'unpaid'
```

### 5.7 Credit check (decision D7)
```
new_exposure = customer unpaid balance (USD) + new invoice total (USD) − paid now (USD)
over         = credit_limit_cents is not null and new_exposure > credit_limit_cents
```
`create_invoice` returns `credit_warning` when over; it rejects the save for role `sales` unless `allow_over_limit` or an owner/office override flag is passed.

### 5.8 Suggested reorder quantity
```
ceil((2 × reorder_level − available) / unit_step) × unit_step     -- unit_step: 10 for bag/pc, 1 otherwise
```

## 6. RPC functions (all `language plpgsql`, transactional, role-checked)

| Function | Who | Notes |
|---|---|---|
| `set_exchange_rate(p_date, p_rate)` | owner | upsert |
| `create_invoice(p_idempotency_key, p_payload jsonb)` | owner, office, sales | validates lines; converts; KHR rounding; credit check; **creates stock reservations**; assigns number; optional payments |
| `import_open_invoice(p_idempotency_key, p_payload jsonb)` | owner, office | data import: an unpaid invoice from the previous system as an **opening balance** (`invoices.is_opening`): amount still owed, no lines, no reservations, never on a trip, excluded from report revenue; counts in the customer balance and credit check; takes payments normally |
| `record_payment(p_idempotency_key, p_invoice_id, p_payments jsonb)` | owner, office, sales | mixed currencies |
| `void_invoice(p_invoice_id, p_reason)` | owner | only if not on a started trip; releases reservations |
| `create_delivery(p_idempotency_key, p_payload)` | owner, office | invoices must be unassigned; creates stops & estimate expenses |
| `reorder_stops(p_delivery_id, p_customer_ids uuid[])` | owner, office, driver(own) | |
| `set_delivery_status(p_delivery_id, p_status)` | owner, office, driver(own) | enforces scheduled→on_the_road→delivered; **on delivered: posts sale stock movements at current avg cost and releases reservations** |
| `mark_stop_dropped(p_stop_id, p_dropped bool)` | driver(own), office | |
| `mark_not_delivered(p_idempotency_key, p_payload)` / `undo_not_delivered(p_failure_id)` | owner, office, driver(own) | only on the road; takes the order off the trip / puts it back; no stock movement, reservation kept |
| `add_trip_expense(p_idempotency_key, p_payload)` / `delete_expense(p_id)` | driver(own trip), office, owner | |
| `create_purchase_order(p_idempotency_key, p_payload)` / `send_purchase_order(p_id)` | owner, office | |
| `receive_goods(p_idempotency_key, p_po_id, p_lines jsonb, p_short_action short_action default null)` | owner, office, warehouse | stock movements, landed cost, avg cost; if short: back-order (status partially_received) or close short (qty_cancelled, status closed_short, amount owed reduced) |
| `pay_supplier(p_idempotency_key, p_po_id, p_payload)` | owner, office | |
| `adjust_stock(p_idempotency_key, p_product_id, p_qty, p_reason, p_note)` | owner (+ allowed) | |
| `upsert_product(p_payload)` | owner, office | opening stock movement if new |

Each function: checks `auth_role()`, checks `client_mutations` for the key (returns stored result if present), does the work, writes `audit_log`, stores result.

## 7. Views for reports (USD)
- `pnl_daily(day, revenue, cogs, trip_costs_by_category…, overhead, net)`
- `profit_by_product(period)` – function returning table
- `profit_by_customer(period)` – includes allocated trip cost and amount owed
- `profit_by_trip(period)` – one row per trip dated in the period: truck, driver, destination, orders and stops still on it, load kg, sales carried, materials, trip costs (estimates flagged) and orders that came back; owner/office only (0013)
- `dashboard_alerts` – waiting invoices, money to collect, low stock, owed to suppliers, POs to receive

## 8. Row Level Security matrix

| Table | owner | office | sales | warehouse | driver |
|---|---|---|---|---|---|
| profiles | all | read | read self | read self | read self |
| exchange_rates | all | read | read | read | read |
| products | all | read/write | read (incl. costs, D6) | read | read |
| stock_movements | read | read | – | read | – |
| customers | all | all | read/insert/update | read | read (on own trips) |
| invoices / lines / payments | all | all | read/insert (own + all customers' balances) | – | read (on own trips, no costs) |
| deliveries / stops | all | all | read | read | read/update own |
| expenses | all | all | – | – | insert/read/delete own trip |
| suppliers / POs / receipts | all | all | – | read POs, insert receipts | – |
| supplier_payments | all | all | – | – | – |
| audit_log | read | – | – | – | – |

Cost and margin columns are exposed through views that check `can_see_costs` (default true for owner, office and sales; false for warehouse and driver).

## 9. Indexes (minimum)
- All foreign keys.
- `invoices(customer_id, status)`, `invoices(invoice_date)`, `invoices(number)`.
- `stock_movements(product_id, moved_at)`.
- `expenses(delivery_id)`, `expenses(expense_date, category)`.
- `deliveries(delivery_date, status)`, `deliveries(driver_id)`.
- `updated_at` on every synced table (for offline pull).

## 10. Example DDL (excerpt)

```sql
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique,
  customer_id uuid not null references public.customers(id),
  invoice_date date not null default (now() at time zone 'Asia/Phnom_Penh')::date,
  terms payment_terms not null default 'days_15',
  due_date date,
  currency currency_code not null default 'USD',
  fx_rate numeric(12,4) not null check (fx_rate > 0),
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  total_minor bigint generated always as (subtotal_minor - discount_minor) stored,
  total_base_cents bigint not null,
  status invoice_status not null default 'unpaid',
  note text,
  void_reason text,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.invoices enable row level security;

create policy invoices_read on public.invoices for select
  using (public.has_role(array['owner','office','sales']::app_role[])
         or exists (select 1 from public.delivery_invoices di
                    join public.deliveries d on d.id = di.delivery_id
                    where di.invoice_id = invoices.id and d.driver_id = auth.uid()));
-- inserts/updates only through create_invoice / record_payment (security definer)
```

## 11. Seed data
- Provinces (25), product categories/units, one exchange rate for today, `doc_sequences` starting values (e.g. INV 1000, DLV 200, PO 300).
- Local/staging only: demo customers (with credit limits), products (with weights), trucks, invoices, deliveries, POs (mirroring the prototype's sample data).

## 12. Migration plan
- One migration per feature: `0001_core.sql` (enums, profiles, settings, rates, provinces), `0002_catalog.sql`, `0003_sales.sql`, `0004_deliveries.sql`, `0005_purchasing.sql`, `0006_reports.sql`, `0007_rls.sql`, `0008_audit.sql`.
- Never edit an applied migration; add a new one.
- After each migration: `supabase gen types typescript --local > src/types/database.ts`.
