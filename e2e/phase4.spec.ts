import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { enterNumber, signIn, unique, waitForCache, waitForSync } from './helpers'

// Phase 4 "done when": receiving a riel PO with transport cost updates stock and average cost
// correctly (docs/database.md §5). Each run buys its own product, so seed stock that other
// specs assert on is left alone. Rate in the seed: ៛4,100 per $1.

/** Type into the number pad that is part of the product picker (phones and desktop). */
async function padType(page: Page, value: string): Promise<void> {
  const pad = page.getByRole('dialog').getByRole('group', { name: 'Number pad' })
  for (const char of value) await pad.getByRole('button', { name: char, exact: true }).click()
}

async function createProduct(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.goto('/stock/new')
  await page.getByLabel('Name (English)').fill(name)
  await page.getByRole('radio', { name: 'bag', exact: true }).click()
  await enterNumber(page, info, 'sell_price', '6.25')
  await enterNumber(page, info, 'last_buy_cost', '5')
  await enterNumber(page, info, 'weight_kg', '50')
  await enterNumber(page, info, 'reorder_level', '20')
  await enterNumber(page, info, 'opening_qty', '100')
  await page.getByRole('button', { name: 'Create product' }).click()
  await expect(page).toHaveURL(/\/stock$/)
  await waitForSync(page)
}

async function openProduct(page: Page, name: string): Promise<void> {
  await page.goto('/stock')
  await page.reload() // what we see came back from the server
  await page.getByRole('searchbox').fill(name)
  await page.getByText(name).click()
}

test('a riel PO with transport cost is received offline with a back-order; stock, average cost and what is owed follow (FR-PO1, PO7–PO10)', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(180_000)
  const name = unique(info, 'E2E Lime')

  // ---- office: product with 100 bag at $5.00, then the purchase order -----------------
  await signIn(page, 'office')
  await waitForCache(page)
  await createProduct(page, info, name)

  await page.goto('/purchasing/new')
  await page.getByRole('button', { name: /Choose supplier/ }).click()
  const suppliers = page.getByRole('dialog', { name: 'Choose supplier' })
  await suppliers.getByRole('searchbox').fill('Mekong')
  await suppliers.getByRole('button', { name: /Mekong Sand & Gravel/ }).click()
  await expect(page.getByRole('radio', { name: 'KHR ៛' })).toBeChecked() // the supplier is paid in riel

  await page.getByRole('button', { name: 'Add product' }).click()
  const picker = page.getByRole('dialog')
  await picker.getByRole('searchbox').fill(name)
  await picker.getByRole('button', { name: new RegExp(name) }).click()
  await padType(page, '200')
  await picker.getByRole('button', { name: /Unit price/ }).click()
  await padType(page, '19000')
  await picker.getByRole('button', { name: 'Add 200 bag' }).click()

  await enterNumber(page, info, 'landed-transport', '200000')
  const summary = page.getByRole('complementary', { name: 'Summary' })
  await expect(summary.getByText('៛3,800,000')).toBeVisible()
  await expect(summary.getByText('៛4,000,000').first()).toBeVisible()
  // 19,000 × 4,000,000 / 3,800,000 = ៛20,000 = $4.878 a bag (FR-PO4).
  await expect(page.getByText(/Landed \$4\.88 · sells at \$6\.25/)).toBeVisible()

  await page.getByRole('button', { name: 'Save & send' }).click()
  await expect(page).toHaveURL(/\/purchasing\/[0-9a-f-]{36}$/)
  await waitForSync(page)
  const heading = page.getByRole('heading', { name: /^PO-\d+$/ }).first()
  await expect(heading).toBeVisible()
  const number = (await heading.textContent()) ?? ''
  const poUrl = page.url()
  await expect(page.getByText('Ordered', { exact: true }).first()).toBeVisible()

  // ---- warehouse: receives 150 of 200 with no signal ----------------------------------
  const warehouseContext = await browser.newContext({ ...info.project.use })
  const warehouse = await warehouseContext.newPage()
  await signIn(warehouse, 'warehouse')
  await warehouse.goto('/purchasing')
  await warehouse.getByRole('link', { name: new RegExp(number) }).click()
  await expect(warehouse.getByRole('heading', { name: number }).first()).toBeVisible()
  // No prices, totals or payments for the warehouse.
  await expect(warehouse.getByText('៛4,000,000')).toHaveCount(0)
  await expect(warehouse.getByText(/19,000/)).toHaveCount(0)
  await expect(warehouse.getByText(/Landed cost/)).toHaveCount(0)
  await expect(warehouse.getByRole('button', { name: 'Pay supplier' })).toHaveCount(0)

  await warehouseContext.setOffline(true)
  await warehouse.getByRole('link', { name: 'Receive goods' }).click()
  await expect(warehouse.getByText('Expected 200 bag')).toBeVisible()
  await expect(warehouse.getByText('All arrived')).toBeVisible()
  const fieldId = (await warehouse.locator('[id^="receive-"]').first().getAttribute('id')) ?? ''
  await enterNumber(warehouse, info, fieldId, '150')
  await expect(warehouse.getByText('Short 50 bag')).toBeVisible()
  await expect(warehouse.getByRole('radio', { name: 'Keep as back-order' })).toBeChecked() // D5 default
  await warehouse.getByRole('button', { name: 'Confirm receipt · add to stock' }).click()

  await expect(warehouse.getByText('Partly received', { exact: true }).first()).toBeVisible()
  await expect(warehouse.getByText('short 50 bag · back-ordered')).toBeVisible()
  await expect(warehouse.getByText('1 waiting to sync').first()).toBeVisible()
  await warehouseContext.setOffline(false)
  await waitForSync(warehouse)
  await warehouseContext.close()

  // ---- office: stock and average cost -------------------------------------------------
  await openProduct(page, name)
  const stock = page.getByRole('region', { name: 'Stock' })
  await expect(stock.getByRole('definition').filter({ hasText: /^250$/ })).toHaveCount(2) // on hand + available
  // (100 × 5.0000 + 150 × 4.8780) / 250 = 4.9268
  await expect(stock.getByText('$4.93')).toBeVisible()

  await page.goto(poUrl)
  await expect(page.getByText('Partly received', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Landed cost $4.88 per bag')).toBeVisible()
  await expect(page.getByText('Received 150 bag · 50 still expected')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Receipts' }).getByText(/Piseth/)).toBeVisible()

  // The back-order arrives.
  await page.getByRole('link', { name: 'Receive goods' }).click()
  await expect(page.getByText('Expected 50 bag')).toBeVisible()
  await page.getByRole('button', { name: 'Confirm receipt · add to stock' }).click()
  await expect(page.getByText('Received', { exact: true }).first()).toBeVisible()
  await waitForSync(page)

  await openProduct(page, name)
  await expect(stock.getByRole('definition').filter({ hasText: /^300$/ })).toHaveCount(2)
  // (250 × 4.9268 + 50 × 4.8780) / 300 = 4.9187
  await expect(stock.getByText('$4.92')).toBeVisible()

  // ---- office: pay the supplier (FR-PO10) ---------------------------------------------
  await page.goto(poUrl)
  await page.getByRole('button', { name: 'Pay supplier' }).click()
  const pay = page.getByRole('dialog', { name: 'Pay supplier' })
  await expect(pay.getByText('៛4,000,000 owed')).toBeVisible()
  await pay.getByRole('button', { name: 'Save payment' }).click()
  await waitForSync(page)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Payments' }).getByText('៛4,000,000')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Summary' }).getByText('៛0', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pay supplier' })).toHaveCount(0)
})

test('sales has no purchasing; the warehouse cannot create orders', async ({ page, browser }, info) => {
  await signIn(page, 'sales')
  await page.goto('/purchasing')
  await expect(page.getByText('Purchase orders are not available for your role.')).toBeVisible()

  const context = await browser.newContext({ ...info.project.use })
  const warehouse = await context.newPage()
  await signIn(warehouse, 'warehouse')
  await warehouse.goto('/purchasing/new')
  await expect(warehouse.getByText('Only the owner and office create purchase orders.')).toBeVisible()
  await context.close()
})
