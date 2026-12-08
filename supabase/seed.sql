-- Demo data for local and staging only. Never run against production.
-- Reference data (provinces, settings, document sequences) lives in the migrations.

-- ---------------------------------------------------------------------------
-- Demo users, one per role. Password for all: password123
-- ---------------------------------------------------------------------------
with demo (id, email, full_name, role) as (
  values
    ('a0000000-0000-4000-8000-000000000001'::uuid, 'owner@kiri.test',     'Sokha (Owner)',      'owner'),
    ('a0000000-0000-4000-8000-000000000002'::uuid, 'office@kiri.test',    'Dara (Office)',      'office'),
    ('a0000000-0000-4000-8000-000000000003'::uuid, 'sales@kiri.test',     'Vanna (Sales)',      'sales'),
    ('a0000000-0000-4000-8000-000000000004'::uuid, 'warehouse@kiri.test', 'Piseth (Warehouse)', 'warehouse'),
    ('a0000000-0000-4000-8000-000000000005'::uuid, 'driver@kiri.test',    'Rith (Driver)',      'driver')
),
users as (
  insert into auth.users
    (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
     raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
     confirmation_token, recovery_token, email_change, email_change_token_new)
  select
    '00000000-0000-0000-0000-000000000000', d.id, 'authenticated', 'authenticated', d.email,
    extensions.crypt('password123', extensions.gen_salt('bf')), now(),
    jsonb_build_object('provider', 'email', 'providers', array['email'], 'role', d.role),
    jsonb_build_object('full_name', d.full_name), now(), now(),
    '', '', '', ''
  from demo d
  returning id, email
)
insert into auth.identities
  (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(), u.id, u.id::text,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email', now(), now(), now()
from users u;

-- ---------------------------------------------------------------------------
-- Today's rate
-- ---------------------------------------------------------------------------
insert into public.exchange_rates (rate_date, khr_per_usd, set_by)
values (public.business_today(), 4100, 'a0000000-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------------
-- Suppliers, trucks
-- ---------------------------------------------------------------------------
insert into public.suppliers (id, name, phone, default_currency, default_terms) values
  ('b0000000-0000-4000-8000-000000000001', 'K Cement Distribution', '012 555 101', 'USD', 'days_15'),
  ('b0000000-0000-4000-8000-000000000002', 'Mekong Sand & Gravel',  '012 555 102', 'KHR', 'pay_on_delivery'),
  ('b0000000-0000-4000-8000-000000000003', 'Angkor Steel Trading',  '012 555 103', 'USD', 'days_30'),
  ('b0000000-0000-4000-8000-000000000004', 'Phnom Penh Brick Works','012 555 104', 'KHR', 'pay_on_delivery');

insert into public.trucks (id, plate, label) values
  ('c0000000-0000-4000-8000-000000000001', 'PP 3A-4821', '10-wheel'),
  ('c0000000-0000-4000-8000-000000000002', 'PP 2B-1177', '6-wheel'),
  ('c0000000-0000-4000-8000-000000000003', 'KD 1C-9034', 'Small truck');

-- ---------------------------------------------------------------------------
-- Products (with load weights, decision D2) and opening stock
-- ---------------------------------------------------------------------------
insert into public.products
  (id, sku, name_en, name_km, category, unit, sell_price_cents, last_buy_cost, avg_cost,
   reorder_level, weight_kg, default_supplier_id)
values
  ('d0000000-0000-4000-8000-000000000001', 'CEM-50',   'Portland cement 50 kg', 'ស៊ីម៉ងត៍ ៥០ គ.ក',     'cement',     'bag',   560,  4.7000,  4.7000, 200,   50,    'b0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000000000002', 'CEM-W40',  'White cement 40 kg',    'ស៊ីម៉ងត៍ស ៤០ គ.ក',    'cement',     'bag',   980,  8.2000,  8.2000, 40,    40,    'b0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000000000003', 'AGG-SAND', 'River sand',            'ខ្សាច់ទន្លេ',           'aggregates', 'm3',    1400, 9.5000,  9.5000, 30,    1500,  'b0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000004', 'AGG-GRV',  'Gravel 1x2',            'ថ្មបាយក្រៀម ១x២',      'aggregates', 'm3',    1800, 13.0000, 13.0000, 25,   1600,  'b0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000005', 'STL-R12',  'Rebar 12 mm x 12 m',    'ដែកសរសៃ ១២ ម.ម',      'steel',      'pc',    890,  7.6000,  7.6000, 150,   10.7,  'b0000000-0000-4000-8000-000000000003'),
  ('d0000000-0000-4000-8000-000000000006', 'STL-R10',  'Rebar 10 mm x 12 m',    'ដែកសរសៃ ១០ ម.ម',      'steel',      'pc',    620,  5.6000,  5.6000, 150,   7.4,   'b0000000-0000-4000-8000-000000000003'),
  ('d0000000-0000-4000-8000-000000000007', 'MAS-BRK',  'Red brick',             'ឥដ្ឋក្រហម',            'masonry',    'pc',    8,    0.0600,  0.0600, 5000,  1.8,   'b0000000-0000-4000-8000-000000000004'),
  ('d0000000-0000-4000-8000-000000000008', 'MAS-BLK',  'Concrete block 10 cm',  'ឥដ្ឋប្លុក ១០ ស.ម',      'masonry',    'pc',    45,   0.3400,  0.3400, 1000,  9.5,   'b0000000-0000-4000-8000-000000000004'),
  ('d0000000-0000-4000-8000-000000000009', 'ROF-ZN3',  'Zinc roofing sheet 3 m','ស័ង្កសី ៣ ម',           'roofing',    'sheet', 750,  6.5000,  6.5000, 60,    6.2,   'b0000000-0000-4000-8000-000000000003'),
  ('d0000000-0000-4000-8000-000000000010', 'OTH-WIRE', 'Tie wire 1 kg',         'លួសចង ១ គ.ក',         'other',      'roll',  150,  1.1500,  1.1500, 40,    1,     'b0000000-0000-4000-8000-000000000003');

insert into public.stock_movements (product_id, qty, reason, unit_cost, ref_type)
select p.id, o.qty, 'opening', p.avg_cost, 'adjustment'
from (values
  ('CEM-50', 640), ('CEM-W40', 25), ('AGG-SAND', 85), ('AGG-GRV', 18), ('STL-R12', 420),
  ('STL-R10', 310), ('MAS-BRK', 22000), ('MAS-BLK', 600), ('ROF-ZN3', 140), ('OTH-WIRE', 90)
) as o (sku, qty)
join public.products p on p.sku = o.sku;

-- ---------------------------------------------------------------------------
-- Customers (some with credit limits, decision D7)
-- ---------------------------------------------------------------------------
insert into public.customers
  (id, name, phone, site, province_code, credit_limit_cents, allow_over_limit, notes)
values
  ('e0000000-0000-4000-8000-000000000001', 'Chan Construction',     '012 345 678', 'St. 271, Sangkat Boeung Tumpun', 'PNH', 500000, false, null),
  ('e0000000-0000-4000-8000-000000000002', 'Sok Builders',          '011 222 333', 'National Road 4, km 22',         'KSP', 300000, true,  'Pays at month end'),
  ('e0000000-0000-4000-8000-000000000003', 'Mr. Vuthy (house)',     '092 808 112', 'Ta Khmau, near the market',      'KDL', null,   false, null),
  ('e0000000-0000-4000-8000-000000000004', 'Golden Lotus Villas',   '015 700 900', 'Borey Golden Lotus, Chroy Changvar', 'PNH', 1000000, false, null),
  ('e0000000-0000-4000-8000-000000000005', 'Takeo School Project',  '097 456 0021','Doun Kaev town',                 'TKO', 200000, false, null),
  ('e0000000-0000-4000-8000-000000000006', 'Lim Hardware Shop',     '010 999 444', 'Road 6A, Prek Leap',             'PNH', null,   false, 'Cash only');
