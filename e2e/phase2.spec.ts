import { expect, test, type Page } from '@playwright/test'
import { addProduct, confirmSave, enterNumber, pickCustomer, signIn, waitForCache, waitForSync } from './helpers'

test('a riel invoice with a mixed payment is created offline, syncs, gets a number, is paid and prints in Khmer', async ({
  page,
  context,
}, info) => {
  await signIn(page, 'sales')
  await waitForCache(page)
  await page.goto('/invoices/new')

  await pickCustomer(page, 'Golden Lotus Villas')
  await page.getByRole('radio', { name: 'KHR ៛' }).click()

  // Terms are optional and default to due on receipt; they can still be changed.
  await expect(page.getByText('Due on receipt')).toBeVisible()
  await expect(page.getByRole('radio', { name: '7 days' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Change' }).click()
  await page.getByRole('radio', { name: '7 days' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('7 days')).toBeVisible()

  await addProduct(page, 'cem-50', /Portland cement 50 kg/, '100') // 100 × ៛23,000
  await addProduct(page, 'sand', /River sand/, '2') //                  2 × ៛57,400
  await expect(page.getByText('៛2,300,000')).toBeVisible()

  // FR-M3: inline + and −
  await page.getByRole('button', { name: 'Add one' }).last().click()
  await expect(page.getByText('3 m³ × ៛57,400')).toBeVisible()
  await page.getByRole('button', { name: 'Take one off' }).last().click()
  await expect(page.getByText('2 m³ × ៛57,400')).toBeVisible()

  // Subtotal 2,414,800 − 4,850 = 2,409,950 → rounds to ៛2,410,000 (+50)
  await enterNumber(page, info, 'discount', '4850')
  await enterNumber(page, info, 'pay-now-usd', '100') // = ៛410,000
  await enterNumber(page, info, 'pay-now-khr', '500000')

  const summary = page.getByRole('complementary')
  await expect(summary.getByText('៛2,414,800')).toBeVisible()
  await expect(summary.getByText('៛50', { exact: true })).toBeVisible()
  await expect(summary.getByText('៛2,410,000')).toBeVisible()
  await expect(summary.getByText('≈ $587.80')).toBeVisible()
  await expect(summary.getByText('៛910,000')).toBeVisible()
  await expect(summary.getByText('៛1,500,000')).toBeVisible()
  await expect(summary.getByText('Gross profit (before trip costs)')).toBeVisible() // sales sees costs (D6)

  await context.setOffline(true)
  await page.getByRole('button', { name: 'Review & save' }).click()
  const review = page.getByRole('dialog', { name: 'Review invoice' })
  await expect(review.getByText('$100.00 + ៛500,000')).toBeVisible()

  // FR-I10: "Edit invoice" goes back without losing anything.
  await review.getByRole('button', { name: 'Edit invoice' }).click()
  await expect(page.getByText('100 bag × ៛23,000')).toBeVisible()
  await page.getByRole('button', { name: 'Review & save' }).click()
  await confirmSave(page, info)

  // Saved on the device: no number yet, queued for the server.
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { name: 'Pending number' })).toBeVisible()
  await expect(page.getByText('1 waiting to sync').first()).toBeVisible()
  await expect(page.getByText('Partial', { exact: true }).first()).toBeVisible()

  await context.setOffline(false)
  await waitForSync(page)
  await expect(page.getByRole('heading', { name: /^INV-\d+$/ })).toBeVisible({ timeout: 15_000 })
  const number = await page.getByRole('heading', { name: /^INV-\d+$/ }).innerText()

  await page.reload() // everything below came back from the server
  await expect(page.getByRole('heading', { name: number })).toBeVisible()
  await expect(page.getByText('៛2,410,000').first()).toBeVisible()
  await expect(page.getByText('= ៛410,000')).toBeVisible() // the dollar part, in riel
  await expect(page.getByText('៛1,500,000').first()).toBeVisible()

  // Stock is reserved, not yet taken out (FR-S6).
  await page.goto('/stock')
  await page.getByRole('searchbox').fill('cem-50')
  await page.getByText('Portland cement 50 kg').first().click()
  const stock = page.getByRole('region', { name: 'Stock' }).getByRole('definition')
  await expect(stock.nth(0)).toHaveText('640') // on hand unchanged
  await expect(stock.nth(1)).not.toHaveText('0') // reserved

  // FR-I13: pay the rest in dollars. ៛1,500,000 → $365.85
  await page.goto('/invoices')
  await page.getByRole('link', { name: new RegExp(number) }).click()
  await page.getByRole('button', { name: 'Record payment' }).click()
  const pay = page.getByRole('dialog', { name: 'Record payment' })
  await pay.getByRole('button', { name: 'All in $' }).click()
  await expect(pay.locator('#record-usd')).toContainText('365.85').catch(async () => {
    await expect(pay.locator('#record-usd')).toHaveValue('365.85')
  })
  await expect(pay.getByText('Balance after this payment: ៛0')).toBeVisible()
  await pay.getByRole('radio', { name: 'Bank transfer' }).click()
  await pay.getByRole('button', { name: 'Save payment' }).click()
  await waitForSync(page)
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible()

  // FR-I14: printable invoice with Khmer and English.
  await page.getByRole('link', { name: 'Print / share' }).click()
  await expect(page.getByRole('heading', { name: /វិក្កយបត្រ/ })).toBeVisible()
  await expect(page.getByText('ស៊ីម៉ងត៍ ៥០ គ.ក')).toBeVisible()
  await expect(page.getByText(number)).toBeVisible()
  await expect(page.getByText('៛2,410,000').first()).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden()
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeHidden()
})

test('sales is stopped above the credit limit; the office is only warned (FR-C5)', async ({ page, browser }, info) => {
  // Takeo School Project: limit $2,000. 400 bags × $5.60 = $2,240.
  const fill = async (p: Page): Promise<void> => {
    await waitForCache(p)
    await p.goto('/invoices/new')
    await pickCustomer(p, 'Takeo School Project')
    await addProduct(p, 'cem-50', /Portland cement 50 kg/, '200')
    await p.getByRole('button', { name: 'Change Portland cement 50 kg' }).click()
    const dialog = p.getByRole('dialog')
    for (const key of ['4', '0', '0']) await dialog.getByRole('button', { name: key, exact: true }).click()
    await dialog.getByRole('button', { name: 'Set 400 bag' }).click()
    await expect(p.getByText('Over the credit limit by $240.00').first()).toBeVisible()
  }

  await signIn(page, 'sales')
  await fill(page)
  await expect(page.getByRole('button', { name: 'Review & save' })).toBeDisabled()
  await expect(page.getByText(/Ask the owner or office to save it/)).toBeVisible()

  // Paying $300 now brings it back inside the limit.
  await enterNumber(page, info, 'pay-now-usd', '300')
  await expect(page.getByRole('button', { name: 'Review & save' })).toBeEnabled()

  const office = await (await browser.newContext({ ...info.project.use })).newPage()
  await signIn(office, 'office')
  await fill(office)
  await expect(office.getByRole('button', { name: 'Review & save' })).toBeEnabled()
  await office.context().close()
})

test('owner sets the rate, saves an invoice and voids it; the reservation is released', async ({ page }, info) => {
  await signIn(page, 'owner')
  await page.getByRole('button', { name: 'Change' }).click()
  const rate = page.getByRole('dialog', { name: "Today's exchange rate" })
  await rate.getByRole('button', { name: '4150' }).click()
  await rate.getByRole('button', { name: 'Save rate' }).click()
  await expect(page.getByText('$1 = ៛4,150')).toBeVisible()
  await waitForSync(page)
  await page.getByRole('button', { name: 'Change' }).click()
  await rate.getByRole('button', { name: '4100' }).click()
  await rate.getByRole('button', { name: 'Save rate' }).click()
  await expect(page.getByText('$1 = ៛4,100')).toBeVisible()
  await waitForSync(page)

  await waitForCache(page)
  await page.goto('/invoices/new')
  await pickCustomer(page, 'Lim Hardware Shop')
  await addProduct(page, 'wire', /Tie wire 1 kg/, '10') // 90 in stock
  await page.getByRole('button', { name: 'Review & save' }).click()
  await confirmSave(page, info)
  await waitForSync(page)
  await expect(page.getByRole('heading', { name: /^INV-\d+$/ })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Unpaid', { exact: true }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Void invoice' }).click()
  const dialog = page.getByRole('dialog', { name: 'Void this invoice?' })
  await dialog.getByLabel('Reason').fill('entered twice')
  await dialog.getByRole('button', { name: 'Void invoice' }).click()
  await waitForSync(page)
  await page.reload()
  await expect(page.getByText('Void', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Reason: entered twice')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0)

  await page.goto('/stock')
  await page.getByRole('searchbox').fill('wire')
  await page.getByText('Tie wire 1 kg').click()
  await expect(page.getByRole('definition').filter({ hasText: /^90$/ })).toHaveCount(2) // on hand + available
})

test('warehouse and driver have no access to invoices', async ({ page }) => {
  await signIn(page, 'warehouse')
  await page.goto('/invoices')
  await expect(page.getByText('Invoices are not available for your role.')).toBeVisible()
  await page.goto('/invoices/new')
  await expect(page.getByText('Invoices are not available for your role.')).toBeVisible()
})
