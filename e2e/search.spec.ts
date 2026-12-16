import { expect, test } from '@playwright/test'
import { addProduct, confirmSave, pickCustomer, signIn, waitForCache, waitForSync } from './helpers'

// FR-M8: one search box on the invoice, purchase order and delivery lists.
test('invoices, trips and purchase orders are found by number, name and product, also offline', async ({
  page,
  context,
}, info) => {
  test.setTimeout(180_000)
  await signIn(page, 'office')
  await waitForCache(page)

  // An order on a trip that is then cancelled.
  await page.goto('/invoices/new')
  await pickCustomer(page, 'Chan Construction')
  await addProduct(page, 'sand', /River sand/, '2')
  await page.getByRole('button', { name: 'Review & save' }).click()
  await confirmSave(page, info)
  await waitForSync(page)
  const invoice = (await page.getByRole('heading', { name: /^INV-\d+$/ }).textContent()) ?? ''

  await page.goto('/deliveries/new')
  await page.getByRole('radio', { name: /6-wheel/ }).click()
  await page.getByRole('radio', { name: 'Rith (Driver)' }).click()
  await page.getByRole('checkbox', { name: new RegExp(invoice) }).click()
  await page.getByRole('button', { name: 'Save delivery' }).click()
  await waitForSync(page)
  const trip = (await page.getByRole('heading', { name: /^DLV-\d+$/ }).textContent({ timeout: 15_000 })) ?? ''

  const search = page.getByRole('searchbox')
  const link = (number: string) => page.getByRole('link', { name: new RegExp(number) })

  // By trip number, and by number without the prefix under another status filter.
  await page.goto('/invoices')
  await search.fill(trip)
  await expect(link(invoice)).toBeVisible()
  await search.fill('')
  await page.getByRole('radio', { name: 'Paid', exact: true }).click()
  await expect(link(invoice)).toHaveCount(0)
  await search.fill(invoice.replace('INV-', ''))
  await expect(page.getByRole('radio', { name: 'All', exact: true })).toBeChecked()
  await expect(link(invoice)).toBeVisible()

  await page.goto('/deliveries')
  await expect(link(trip).first()).toBeVisible()
  await context.setOffline(true)
  await search.fill('chan sand')
  await expect(link(trip)).toBeVisible()
  await search.fill(invoice.toLowerCase().replace('-', ''))
  await expect(link(trip)).toBeVisible()
  await search.fill('zzzz')
  await expect(page.getByText('Nothing found')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(link(trip)).toBeVisible()
  await context.setOffline(false)

  // A cancelled trip is found without opening the "Cancelled" section.
  await link(trip).click()
  await page.getByRole('button', { name: 'Cancel delivery' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel delivery' }).click()
  await waitForSync(page)
  await page.goto('/deliveries')
  await search.fill(trip)
  await expect(link(trip)).toBeVisible()

  await page.goto('/purchasing/new')
  await page.getByRole('button', { name: /Choose supplier/ }).click()
  const suppliers = page.getByRole('dialog', { name: 'Choose supplier' })
  await suppliers.getByRole('searchbox').fill('Mekong')
  await suppliers.getByRole('button', { name: /Mekong Sand & Gravel/ }).click()
  await addProduct(page, 'sand', /River sand/, '2')
  await page.getByRole('button', { name: 'Save & send' }).click()
  await expect(page).toHaveURL(/\/purchasing\/[0-9a-f-]{36}$/)
  await waitForSync(page)
  const order = (await page.getByRole('heading', { name: /^PO-\d+$/ }).first().textContent()) ?? ''

  await page.goto('/purchasing')
  await page.getByRole('radio', { name: 'Drafts', exact: true }).click()
  for (const query of [order.replace('PO-', ''), `mekong sand ${order}`]) {
    await search.fill('')
    await search.fill(query)
    await expect(link(order)).toBeVisible()
  }
  await search.fill('zzzz')
  await expect(page.getByText('Nothing found')).toBeVisible()
})
