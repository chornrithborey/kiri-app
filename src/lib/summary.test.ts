import { describe, expect, it } from 'vitest'
import { invoiceReceipt, invoiceSummaryText } from '@/features/invoices/invoiceSummary'
import { poReceipt, poSummaryText } from '@/features/purchasing/poSummary'
import { tripReceipt, tripSummaryText, type TripSummaryInput } from '@/features/deliveries/tripSummary'
import i18n from '@/lib/i18n'
import type {
  LocalCustomer,
  LocalInvoice,
  LocalInvoiceLine,
  LocalProduct,
  LocalPurchaseOrder,
  LocalSupplier,
} from '@/lib/db/schema'
import { joinSections, type SummaryContext } from './summary'

const en: SummaryContext = {
  t: i18n.getFixedT('en'),
  language: 'en',
  localName: (item) => item.name_en,
}

const business = {
  businessName: 'Kiri Materials',
  address: 'Street 271, Phnom Penh',
  phone: '023 111 222',
  invoiceFooter: 'Thank you',
}
const noBusiness = { businessName: '', address: null, phone: null, invoiceFooter: null }

const cement: LocalProduct = {
  id: 'p-cem',
  sku: 'CEM-50',
  name_en: 'Portland cement 50 kg',
  name_km: 'ស៊ីម៉ងត៍',
  category: 'cement',
  unit: 'bag',
  sell_price_cents: 560,
  reorder_level: 200,
  weight_kg: 50,
  default_supplier_id: null,
  active: true,
  updated_at: '',
  on_hand: 0,
  reserved: 0,
  available: 0,
  is_low: false,
  avg_cost: 4.7,
  last_buy_cost: 4.7,
}
const sand: LocalProduct = { ...cement, id: 'p-sand', sku: 'SAND', name_en: 'River sand', name_km: null, unit: 'm3', weight_kg: 1500 }

const customer: LocalCustomer = {
  id: 'c1',
  name: 'Chan Construction',
  phone: '012 345 678',
  site: 'Tuol Kork site',
  province_code: 'PNH',
  credit_limit_cents: null,
  allow_over_limit: false,
  notes: null,
  active: true,
  updated_at: '',
}

const invoice: LocalInvoice = {
  id: 'i1',
  number: 'INV-1048',
  customer_id: 'c1',
  invoice_date: '2026-12-10',
  terms: 'days_15',
  due_date: '2026-12-25',
  currency: 'USD',
  fx_rate: 4100,
  subtotal_minor: 70_000,
  discount_minor: 1_000,
  rounding_minor: 0,
  total_minor: 69_000,
  total_base_cents: 69_000,
  status: 'partial',
  over_credit_limit: false,
  note: 'Deliver before noon',
  void_reason: null,
  created_by: null,
  created_at: '',
  updated_at: '',
  paid_minor: 20_000,
  balance_minor: 49_000,
  balance_base_cents: 49_000,
  is_opening: false,
}

const lines: LocalInvoiceLine[] = [
  { id: 'l1', invoice_id: 'i1', product_id: 'p-cem', qty: 100, unit_price_minor: 560, line_total_minor: 56_000, unit_cost_snapshot: 4.7, sort: 0, created_at: '' },
  { id: 'l2', invoice_id: 'i1', product_id: 'p-sand', qty: 1, unit_price_minor: 14_000, line_total_minor: 14_000, unit_cost_snapshot: 95, sort: 1, created_at: '' },
]

describe('joinSections', () => {
  it('drops empty lines and sections and separates sections with a blank line', () => {
    expect(joinSections([['a', null, 'b'], [false, ''], ['c']])).toBe('a\nb\n\nc')
  })
})

describe('invoice summary', () => {
  it('lists items, totals with the equivalent at the invoice rate, paid and balance', () => {
    const text = invoiceSummaryText(
      { business, invoice, customer, lines, products: [cement, sand] },
      en,
    )
    expect(text).toBe(
      [
        'Kiri Materials',
        'Invoice INV-1048',
        '',
        'Date: 10 Dec 2026',
        'Customer: Chan Construction',
        'Phone: 012 345 678',
        '',
        '• Portland cement 50 kg: 100 bag × $5.60 = $560.00',
        '• River sand: 1 m³ × $140.00 = $140.00',
        '',
        'Subtotal: $700.00',
        'Discount: −$10.00',
        'Total: $690.00 (≈ ៛2,829,000)',
        'Paid: $200.00',
        'Balance due: $490.00',
        'Due date: 25 Dec 2026',
        '',
        'Note: Deliver before noon',
      ].join('\n'),
    )
  })

  it('never mentions cost or margin', () => {
    const text = invoiceSummaryText({ business: noBusiness, invoice, customer, lines, products: [cement, sand] }, en)
    expect(text).not.toMatch(/4\.7|cost|margin/i)
  })

  it('has the same figures on the receipt image, with the business details and footer', () => {
    const receipt = invoiceReceipt({ business, invoice, customer, lines, products: [cement, sand] }, en)
    expect(receipt).toMatchObject({
      fileName: 'INV-1048',
      businessLines: ['Street 271, Phnom Penh', '023 111 222'],
      number: 'INV-1048',
      footer: 'Thank you',
      note: 'Note: Deliver before noon',
    })
    expect(receipt.status).toBeUndefined()
    expect(receipt.groups[0]?.items).toEqual([
      { name: 'Portland cement 50 kg', detail: '100 bag × $5.60', right: '$560.00' },
      { name: 'River sand', detail: '1 m³ × $140.00', right: '$140.00' },
    ])
    expect(receipt.totals.map((row) => row.value)).toEqual([
      '$700.00',
      '−$10.00',
      '$690.00',
      '$200.00',
      '$490.00',
      '25 Dec 2026',
    ])
    expect(JSON.stringify(receipt)).not.toMatch(/4\.7|cost|margin/i)

    const voided = { ...invoice, status: 'void' as const }
    expect(invoiceReceipt({ business, invoice: voided, customer, lines, products: [cement, sand] }, en).status).toEqual({
      text: 'Void',
      tone: 'danger',
    })
  })

  it('says paid in full, and marks a void invoice', () => {
    const paid = { ...invoice, status: 'paid' as const, paid_minor: 69_000, balance_minor: 0, note: null }
    expect(invoiceSummaryText({ business: noBusiness, invoice: paid, customer, lines, products: [cement, sand] }, en)).toMatch(
      /Paid in full$/,
    )
    const voided = { ...invoice, status: 'void' as const }
    const text = invoiceSummaryText({ business: noBusiness, invoice: voided, customer, lines, products: [cement, sand] }, en)
    expect(text).toContain('Invoice INV-1048 (Void)')
    expect(text).not.toContain('Balance due')
  })

  it('uses Khmer labels and names in Khmer', () => {
    const km: SummaryContext = {
      t: i18n.getFixedT('km'),
      language: 'km',
      localName: (item) => item.name_km ?? item.name_en,
    }
    const text = invoiceSummaryText({ business: noBusiness, invoice, customer, lines, products: [cement, sand] }, km)
    expect(text).toContain('ស៊ីម៉ងត៍')
    expect(text).toContain('River sand') // no Khmer name: falls back to English
    expect(text).toContain(i18n.getFixedT('km')('invoices.total'))
  })
})

describe('purchase order summary', () => {
  const supplier: LocalSupplier = {
    id: 's1',
    name: 'Ly Kea',
    phone: '011 222 333',
    default_currency: 'USD',
    default_terms: 'days_30',
    active: true,
    updated_at: '',
  }
  const po: LocalPurchaseOrder = {
    id: 'po1',
    number: 'PO-315',
    supplier_id: 's1',
    order_date: '2026-12-11',
    expected_date: '2026-12-14',
    terms: 'days_30',
    currency: 'USD',
    fx_rate: 4100,
    status: 'ordered',
    short_action: null,
    note: null,
    created_at: '',
    updated_at: '',
    subtotal_minor: 94_000,
    landed_minor: 5_000,
    rounding_minor: 0,
    total_minor: 99_000,
    payable_minor: 99_000,
    paid_minor: 0,
    owed_minor: 99_000,
    owed_base_cents: 99_000,
    lines: [
      { id: 'pl1', product_id: 'p-cem', qty_ordered: 200, qty_received: 0, qty_cancelled: 0, sort: 0, unit_price_minor: 470, line_total_minor: 94_000, landed_unit_cost: 4.95 },
    ],
    landed: [
      { kind: 'transport', amount_minor: 5_000 },
      { kind: 'unloading', amount_minor: 0 },
    ],
    payments: [],
    receipts: [],
  }
  const products = new Map([[cement.id, cement]])

  it('lists what to deliver, prices, fees and total; not the landed unit cost', () => {
    const text = poSummaryText({ business, po, supplier, products }, en)
    expect(text).toBe(
      [
        'Kiri Materials',
        'Purchase order PO-315',
        'Status: Ordered',
        '',
        'Supplier: Ly Kea',
        'Phone: 011 222 333',
        'Date: 11 Dec 2026',
        'Expected delivery: 14 Dec 2026',
        'Payment terms: 30 days',
        '',
        '• Portland cement 50 kg: 200 bag × $4.70 = $940.00',
        '',
        'Subtotal: $940.00',
        'Transport: $50.00',
        'Total: $990.00',
      ].join('\n'),
    )
    expect(text).not.toContain('4.95')
  })

  it('has no amounts for a role that receives the order without them (warehouse)', () => {
    const hidden: LocalPurchaseOrder = {
      ...po,
      status: 'partially_received',
      subtotal_minor: null,
      landed_minor: null,
      rounding_minor: null,
      total_minor: null,
      landed: null,
      lines: po.lines.map((l) => ({ ...l, qty_received: 150, unit_price_minor: null, line_total_minor: null, landed_unit_cost: null })),
    }
    const text = poSummaryText({ business: noBusiness, po: hidden, supplier, products }, en)
    expect(text).toContain('• Portland cement 50 kg: 200 bag (received 150)')
    expect(text).not.toMatch(/\$/)

    const receipt = poReceipt({ business: noBusiness, po: hidden, supplier, products }, en)
    expect(receipt.groups[0]?.items).toEqual([
      { name: 'Portland cement 50 kg', detail: '(received 150)', right: '200 bag' },
    ])
    expect(receipt.totals).toEqual([])
    expect(JSON.stringify(receipt)).not.toMatch(/\$/)
  })

  it('puts line totals on the right of the receipt image, without the landed unit cost', () => {
    const receipt = poReceipt({ business, po, supplier, products }, en)
    expect(receipt.groups[0]?.items).toEqual([
      { name: 'Portland cement 50 kg', detail: '200 bag × $4.70', right: '$940.00' },
    ])
    expect(JSON.stringify(receipt)).not.toContain('4.95')
  })
})

describe('trip summary', () => {
  const trip: TripSummaryInput['trip'] = {
    delivery: {
      id: 'd1',
      number: 'DLV-212',
      delivery_date: '2026-12-12',
      truck_id: 't1',
      driver_id: 'u1',
      driver_name: 'Cheat',
      destination_province: 'KPT',
      status: 'scheduled',
      started_at: null,
      delivered_at: null,
      created_at: '',
      updated_at: '',
    },
    truck: { id: 't1', plate: '1460', label: 'HYUNDAI 2.5T', active: true, updated_at: '' },
    stops: [
      { id: 's1', delivery_id: 'd1', customer_id: 'c1', seq: 1, dropped_at: '2026-12-12T03:00:00Z', updated_at: '', customer_name: 'Chan Construction', customer_phone: '012 345 678', customer_site: 'Tuol Kork site', customer_province: 'PNH' },
      { id: 's2', delivery_id: 'd1', customer_id: 'c2', seq: 2, dropped_at: null, updated_at: '', customer_name: 'Sok Builder', customer_phone: null, customer_site: null, customer_province: 'KPT' },
    ],
    lines: [
      { line_id: 'l1', delivery_id: 'd1', invoice_id: 'i1', invoice_number: 'INV-1048', customer_id: 'c1', product_id: 'p-cem', qty: 100, sort: 0, active: true, unit_cost: 4.7, updated_at: '' },
      { line_id: 'l2', delivery_id: 'd1', invoice_id: 'i2', invoice_number: null, customer_id: 'c2', product_id: 'p-sand', qty: 2, sort: 0, active: true, unit_cost: 95, updated_at: '' },
    ],
    invoices: new Map(),
    products: new Map([
      [cement.id, cement],
      [sand.id, sand],
    ]),
    summary: {
      orders: [],
      loadKg: 8000,
      revenueBaseCents: 84_000,
      cogsBaseCents: 66_000,
      tripCostBaseCents: 3_000,
      profitBaseCents: 15_000,
      marginBps: 1786,
      method: 'weight',
    },
  }
  const provinceName = (code: string): string => ({ PNH: 'Phnom Penh', KPT: 'Kampot' })[code] ?? code

  it('lists stops in drop-off order with place beside the name, invoice numbers above the load, and no money', () => {
    const text = tripSummaryText({ business, trip, provinceName }, en)
    expect(text).toBe(
      [
        'Delivery DLV-212',
        'Date: 12 Dec 2026',
        'Status: Scheduled',
        '',
        'Truck: HYUNDAI 2.5T 1460',
        'Driver: Cheat',
        'Destination: Kampot',
        'Stops: 2',
        'Weight: 8.0 t',
        '',
        '1. Chan Construction (Tuol Kork site, Phnom Penh) ✓',
        '   012 345 678',
        '   INV-1048',
        '   - Portland cement 50 kg: 100 bag',
        '',
        '2. Sok Builder (Kampot)',
        '   Pending number',
        '   - River sand: 2 m³',
      ].join('\n'),
    )
    expect(text).not.toMatch(/\$/)
    expect(text).not.toContain('·')
  })

  it('has one block per stop on the receipt image, quantities on the right and no money', () => {
    const receipt = tripReceipt({ business, trip, provinceName }, en)
    expect(receipt.groups).toEqual([
      {
        heading: '1. Chan Construction (Tuol Kork site, Phnom Penh) ✓',
        lines: ['012 345 678', 'INV-1048'],
        items: [{ name: 'Portland cement 50 kg', right: '100 bag' }],
      },
      { heading: '2. Sok Builder (Kampot)', lines: ['Pending number'], items: [{ name: 'River sand', right: '2 m³' }] },
    ])
    expect(JSON.stringify(receipt)).not.toMatch(/\$/)
  })

  it('puts each product of a stop on its own line', () => {
    const mixed = {
      ...trip,
      lines: [...trip.lines, { ...trip.lines[1]!, line_id: 'l3', customer_id: 'c1', invoice_id: 'i1', invoice_number: 'INV-1048' }],
    }
    expect(tripSummaryText({ business, trip: mixed, provinceName }, en)).toContain(
      '   INV-1048\n   - Portland cement 50 kg: 100 bag\n   - River sand: 2 m³',
    )
  })
})
