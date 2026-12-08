import { expect, test } from '@playwright/test'
import { enterNumber, isMobile, signIn, unique, waitForSync } from './helpers'

test('owner sees the rate and the stock list with costs and status (FR-P5)', async ({ page }, info) => {
  await signIn(page, 'owner')
  await expect(page.getByText('$1 = ៛4,100')).toBeVisible()

  await page.goto('/stock')
  await expect(page.getByText('Portland cement 50 kg')).toBeVisible()
  await expect(page.getByText('$5.60').first()).toBeVisible()
  await expect(page.getByText('16.1%').first()).toBeVisible() // margin of cement

  await page.getByRole('searchbox').fill('stl-r12')
  await expect(page.getByText('Rebar 12 mm x 12 m')).toBeVisible()
  await expect(page.getByText('Portland cement 50 kg')).toHaveCount(0)
  await page.getByRole('searchbox').fill('')

  await page.getByRole('radio', { name: 'Low' }).click()
  await expect(page.getByText('White cement 40 kg')).toBeVisible() // 25 on hand, reorder at 40
  await expect(page.getByText('Portland cement 50 kg')).toHaveCount(0)
  expect(isMobile(info) || (await page.getByRole('columnheader', { name: 'Average cost' }).count()) === 1).toBe(true)
})

test('owner creates a product with opening stock, then adjusts it (FR-P1, FR-P4, FR-S4)', async ({ page }, info) => {
  const name = unique(info, 'E2E Cement')
  await signIn(page, 'owner')
  await page.goto('/stock/new')

  await page.getByLabel('Name (English)').fill(name)
  await page.getByRole('radio', { name: 'bag', exact: true }).click()
  await enterNumber(page, info, 'sell_price', '6.25')
  await enterNumber(page, info, 'last_buy_cost', '5')

  // Load weight is required (FR-P1).
  await page.getByRole('button', { name: 'Create product' }).click()
  await expect(page.getByText('Enter the load weight in kg')).toBeVisible()

  await enterNumber(page, info, 'weight_kg', '50')
  await enterNumber(page, info, 'reorder_level', '20')
  await enterNumber(page, info, 'opening_qty', '120')
  await page.getByRole('button', { name: 'Create product' }).click()

  await expect(page).toHaveURL(/\/stock$/)
  await waitForSync(page)
  await page.reload() // what we see now came back from the server
  await page.getByRole('searchbox').fill(name)
  await page.getByText(name).click()
  // (6.25 − 5.00) / 6.25
  await expect(page.getByRole('region', { name: 'Stock' }).getByText('20.0%')).toBeVisible()

  await page.getByRole('button', { name: 'Adjust stock' }).click()
  await page.getByRole('radio', { name: 'Damaged' }).click()
  await enterNumber(page, info, 'adjust-qty', '15')
  await expect(page.getByText('On hand 120 → 105 bag')).toBeVisible()
  await page.getByRole('button', { name: 'Save adjustment' }).click()
  await waitForSync(page)
  await page.reload()
  await expect(page.getByRole('definition').filter({ hasText: /^105$/ })).toHaveCount(2) // on hand + available

  // A second product with the same name is refused (FR-P2).
  await page.goto('/stock/new')
  await page.getByLabel('Name (English)').fill(name.toUpperCase())
  await enterNumber(page, info, 'sell_price', '1')
  await enterNumber(page, info, 'weight_kg', '1')
  await page.getByRole('button', { name: 'Create product' }).click()
  await expect(page.getByText('Another product already has this name')).toBeVisible()
})

test('sales adds a customer but cannot set a credit limit; office can (FR-C1, D7)', async ({ page, browser }, info) => {
  const name = unique(info, 'E2E Customer')
  await signIn(page, 'sales')
  await page.goto('/customers/new')
  await page.locator('#name').fill(name)
  await page.locator('#phone').fill('012 700 800')
  await page.locator('#province_code').click()
  const provinces = page.getByRole('dialog', { name: 'Province / city' })
  await provinces.getByRole('searchbox').fill('takeo')
  await provinces.getByRole('button', { name: 'Takeo' }).click()
  await expect(page.locator('#credit_limit')).toBeDisabled()
  await page.getByRole('button', { name: 'Create customer' }).click()
  await expect(page).toHaveURL(/\/customers$/)
  await waitForSync(page)

  const office = await (await browser.newContext({ ...info.project.use })).newPage()
  await signIn(office, 'office')
  await office.goto('/customers')
  await office.getByRole('searchbox').fill('012700800')
  await office.getByText(name).click()
  await enterNumber(office, info, 'credit_limit', '2500')
  await office.getByRole('button', { name: 'Save' }).click()
  await waitForSync(office)
  await office.reload()
  await office.getByRole('searchbox').fill(name)
  await expect(office.getByText('$2,500.00')).toBeVisible()
  await office.context().close()
})

test('warehouse sees quantities but no costs or margins', async ({ page }) => {
  await signIn(page, 'warehouse')
  await page.goto('/stock')
  await expect(page.getByText('Portland cement 50 kg')).toBeVisible()
  await expect(page.getByText('16.1%')).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: 'Average cost' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'New product' })).toHaveCount(0)

  await page.getByText('Portland cement 50 kg').click()
  await expect(page.getByText('Last buying price')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Adjust stock' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0)
})

test('pickers work offline from cached data and the new customer syncs later', async ({ page, context }, info) => {
  const name = unique(info, 'E2E Offline')
  await signIn(page, 'sales')
  // Let the first pull fill the local cache (customers are pulled after products).
  await page.goto('/customers')
  await expect(page.getByText('Chan Construction')).toBeVisible()
  await page.goto('/dev/pickers')

  await context.setOffline(true)

  await page.getByRole('button', { name: 'Add product' }).click()
  await page.getByRole('dialog').getByRole('searchbox').fill('cement')
  await page.getByRole('button', { name: /Portland cement 50 kg/ }).click()
  await page.getByRole('button', { name: '100', exact: true }).click()
  await page.getByRole('button', { name: 'Add 100 bag' }).click()
  await expect(page.getByText('Portland cement 50 kg × 100 bag')).toBeVisible()

  await page.getByRole('button', { name: 'Choose customer' }).click()
  await page.getByRole('dialog').getByRole('searchbox').fill(name)
  await page.getByRole('button', { name: `Add "${name}" as a new customer` }).click()
  await page.getByRole('button', { name: 'Add and select' }).click()
  await expect(page.getByRole('button', { name })).toBeVisible()
  await expect(page.getByText('1 waiting to sync')).toBeVisible()

  await context.setOffline(false)
  await waitForSync(page)

  await page.goto('/customers')
  await page.reload()
  await page.getByRole('searchbox').fill(name)
  await expect(page.getByText(name)).toBeVisible()
  await expect(page.getByText('Waiting to sync')).toHaveCount(0)
})

test('Khmer UI renders and keeps the layout', async ({ page }) => {
  await signIn(page, 'owner')
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'ខ្មែរ' }).click()
  await expect(page.getByRole('heading', { name: 'ការកំណត់' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'km')

  await page.goto('/stock')
  await expect(page.getByText('ស៊ីម៉ងត៍ ៥០ គ.ក')).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(overflow).toBe(false)
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'English' }).click()
})
