import { readFile } from 'node:fs/promises'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { addProduct, confirmSave, enterNumber, signIn, unique, waitForCache, waitForSync } from './helpers'

// Phase 5 "done when": the owner can read weekly and monthly profit and reconcile it by hand.
// Other specs leave invoices and expenses in the same week, so this spec checks by how much
// each figure MOVES when it adds something with known amounts (rate ៛4,100 per $1):
//   overhead: rent $30.00 + wages ៛82,000 (= $20.00)            → overhead +$50.00, net −$50.00
//   a sale:   50 bags × $6.25 = $312.50, cost 50 × $5.00 = $250 → gross +$62.50 (20.0%)

/** A line of the profit & loss report, in cents. Costs are shown as "−$12.00". */
async function pnlLine(page: Page, label: string): Promise<number> {
  // Reports open on Insights (FR-R6); the statement is its own tab.
  const tab = page.getByRole('radio', { name: 'Profit & loss' })
  if (!(await tab.isChecked())) await tab.click()
  const report = page.getByRole('region', { name: 'Profit & loss' })
  await expect(report).toBeVisible()
  const row = report.locator('div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}`) }) })
  const text = (await row.locator('dd').first().textContent()) ?? ''
  const cents = Math.round(Number(text.replace(/[^0-9.]/g, '')) * 100)
  return /^[−-]/.test(text.trim()) ? -cents : cents
}

/** Costs are subtracted in the report, so "more overhead" reads as a more negative line. */
async function readPnl(page: Page): Promise<Record<'revenue' | 'cogs' | 'gross' | 'overhead' | 'net', number>> {
  return {
    revenue: await pnlLine(page, 'Revenue'),
    cogs: -(await pnlLine(page, 'Cost of materials')),
    gross: await pnlLine(page, 'Gross profit'),
    overhead: -(await pnlLine(page, 'Overhead')),
    net: await pnlLine(page, 'Net profit'),
  }
}

async function addOverhead(
  page: Page,
  info: TestInfo,
  expense: { kind: string; riel?: boolean; amount: string; note: string },
): Promise<void> {
  await page.getByRole('button', { name: 'Add overhead expense' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add overhead expense' })
  await sheet.getByRole('radio', { name: expense.kind, exact: true }).click()
  if (expense.riel) await sheet.getByRole('radio', { name: '៛ Riel' }).click()
  await enterNumber(page, info, 'overhead-amount', expense.amount)
  await sheet.getByLabel(/Note/).fill(expense.note)
  await sheet.getByRole('button', { name: 'Save expense' }).click()
  await expect(sheet).toHaveCount(0)
}

test('owner records overhead and a sale; the P&L, product and customer reports and the dashboard move by exactly those amounts (FR-E1–E3, FR-R1–R5)', async ({
  page,
}, info) => {
  test.setTimeout(180_000)
  const product = unique(info, 'E2E Plaster')
  const customer = unique(info, 'E2E Report')
  const rent = unique(info, 'Yard rent')
  const wages = unique(info, 'Loader wages')

  await signIn(page, 'owner')
  await waitForCache(page)

  // ---- where today stands before (everything below is dated today) ---------------------------
  await page.goto('/reports')
  await expect(page.getByRole('radio', { name: 'Today' })).toBeChecked() // FR-R1 default
  const before = await readPnl(page)
  expect(before.gross).toBe(before.revenue - before.cogs)

  // ---- overhead: dollars and riel (FR-E1, FR-E2) -------------------------------------------
  await page.goto('/expenses')
  await addOverhead(page, info, { kind: 'Rent', amount: '30', note: rent })
  await addOverhead(page, info, { kind: 'Wages', riel: true, amount: '82000', note: wages })
  const list = page.getByRole('region', { name: 'Expense list' })
  const wagesRow = list.getByRole('listitem').filter({ hasText: wages })
  await expect(wagesRow.getByText('៛82,000')).toBeVisible() // the riel that was paid
  await expect(wagesRow.getByText('≈ $20.00')).toBeVisible() // and its dollar value (FR-E3)
  await expect(list.getByRole('listitem').filter({ hasText: rent }).getByText('$30.00')).toBeVisible()
  await waitForSync(page)

  // Filter by category (FR-E3): overhead only shows overhead.
  await page.getByRole('radio', { name: 'Fuel', exact: true }).click()
  await expect(list.getByText(rent)).toHaveCount(0)
  await page.getByRole('radio', { name: 'Overhead', exact: true }).click()
  await expect(list.getByText(rent)).toBeVisible()

  await page.goto('/reports')
  await expect.poll(async () => (await readPnl(page)).overhead).toBe(before.overhead + 5000)
  const withOverhead = await readPnl(page)
  expect(withOverhead.net).toBe(before.net - 5000)
  expect(withOverhead.revenue).toBe(before.revenue)

  // ---- a sale: 50 bags at $6.25 that cost $5.00 ---------------------------------------------
  await page.goto('/stock/new')
  await page.getByLabel('Name (English)').fill(product)
  await page.getByRole('radio', { name: 'bag', exact: true }).click()
  await enterNumber(page, info, 'sell_price', '6.25')
  await enterNumber(page, info, 'last_buy_cost', '5')
  await enterNumber(page, info, 'weight_kg', '50')
  await enterNumber(page, info, 'opening_qty', '100')
  await page.getByRole('button', { name: 'Create product' }).click()
  await expect(page).toHaveURL(/\/stock$/)
  await waitForSync(page)

  await page.goto('/invoices/new')
  await page.getByRole('button', { name: /Choose customer/ }).click()
  const picker = page.getByRole('dialog', { name: 'Choose customer' })
  await picker.getByRole('searchbox').fill(customer)
  await picker.getByRole('button', { name: `Add "${customer}" as a new customer` }).click()
  await page.getByRole('dialog', { name: 'New customer' }).getByRole('button', { name: 'Add and select' }).click()
  await addProduct(page, product, new RegExp(product), '50')
  await page.getByRole('button', { name: 'Review & save' }).click()
  await confirmSave(page, info)
  await expect(page.getByRole('heading', { name: /^INV-\d+$/ })).toBeVisible({ timeout: 15_000 })
  await waitForSync(page)

  await page.goto('/reports')
  await expect.poll(async () => (await readPnl(page)).revenue).toBe(withOverhead.revenue + 31250)
  const after = await readPnl(page)
  expect(after.cogs).toBe(withOverhead.cogs + 25000)
  expect(after.gross).toBe(withOverhead.gross + 6250)
  expect(after.net).toBe(withOverhead.net + 6250)
  expect(after.net).toBe(before.net - 5000 + 6250) // everything, added up by hand

  // ---- profit by product (FR-R3) ------------------------------------------------------------
  await page.getByRole('radio', { name: 'By product' }).click()
  const productRow = page.getByRole('region', { name: 'Profit by product' }).getByRole('row').filter({ hasText: product })
  await expect(productRow.getByRole('cell', { name: '50 bag' })).toBeVisible()
  await expect(productRow.getByRole('cell', { name: '$312.50' })).toBeVisible()
  await expect(productRow.getByRole('cell', { name: '$62.50' })).toBeVisible()
  await expect(productRow.getByRole('cell', { name: '20.0%' })).toBeVisible()

  // CSV export (FR-R5).
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^kiri-product-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/)
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain(`${product},50,bag,312.5,250,62.5,20`)

  // ---- profit by customer (FR-R4) -----------------------------------------------------------
  await page.getByRole('radio', { name: 'By customer' }).click()
  const customerRow = page.getByRole('region', { name: 'Profit by customer' }).getByRole('row').filter({ hasText: customer })
  // 1 invoice, revenue $312.50, net profit $62.50 (not on a trip yet), still owes $312.50.
  await expect(customerRow.getByRole('cell')).toHaveText(['1', '$312.50', '$62.50', '$312.50'])

  // ---- last week is a different period --------------------------------------------------------
  await page.getByRole('radio', { name: 'Last week' }).click()
  await expect(page.getByRole('region', { name: 'Profit by customer' }).getByRole('row').filter({ hasText: customer }))
    .toContainText('$0.00') // nothing sold then; listed only because of what is owed

  // ---- dashboard on Home (FR-R1) -------------------------------------------------------------
  await page.goto('/')
  const dashboard = page.getByRole('region', { name: 'Business figures' })
  await expect(dashboard.getByText('All figures in US dollars.')).toBeVisible()
  const usd = (cents: number): string =>
    `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
  // .first(): unpaid sales can make "money to collect" show the same amount as revenue.
  await expect(dashboard.getByText(usd(after.revenue), { exact: true }).first()).toBeVisible()
  await expect(dashboard.getByText(usd(after.net), { exact: true }).first()).toBeVisible()
  await expect(dashboard.getByText('Money to collect')).toBeVisible()
  await expect(dashboard.getByText('Where the revenue goes')).toBeVisible()

  // ---- removing an expense takes it out again -------------------------------------------------
  await page.goto('/expenses')
  await page.getByRole('button', { name: `Remove expense: ${rent}` }).click()
  await page.getByRole('dialog', { name: 'Remove this expense?' }).getByRole('button', { name: 'Remove' }).click()
  await expect(list.getByText(rent)).toHaveCount(0)
  await waitForSync(page)
  await page.goto('/reports')
  await expect.poll(async () => (await readPnl(page)).overhead).toBe(before.overhead + 2000)
})

test('reports and expenses are for owner and office only', async ({ page, browser }, info) => {
  test.setTimeout(120_000)
  await signIn(page, 'office')
  await expect(page.getByRole('region', { name: 'Business figures' })).toBeVisible()
  await page.goto('/reports')
  await page.getByRole('radio', { name: 'Profit & loss' }).click()
  await expect(page.getByRole('region', { name: 'Profit & loss' })).toBeVisible()

  for (const role of ['sales', 'warehouse', 'driver'] as const) {
    const context = await browser.newContext({ ...info.project.use })
    const other = await context.newPage()
    await signIn(other, role)
    await expect(other.getByRole('region', { name: 'Business figures' })).toHaveCount(0)
    await expect(other.getByRole('link', { name: 'Reports' })).toHaveCount(0)
    await expect(other.getByRole('link', { name: 'Expenses' })).toHaveCount(0)
    await other.goto('/reports')
    await expect(other.getByText('Reports are for the owner and office users who may see costs.')).toBeVisible()
    await other.goto('/expenses')
    await expect(other.getByText('Expenses are for the owner and office.')).toBeVisible()
    await context.close()
  }
})
