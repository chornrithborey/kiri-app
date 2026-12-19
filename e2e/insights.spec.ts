import { expect, test } from '@playwright/test'
import { addProduct, confirmSave, pickCustomer, signIn, waitForCache, waitForSync } from './helpers'

const SHOTS = process.env.INSIGHTS_SCREENSHOT_DIR

test('reports open on insights: headline figures with their change, the trend, bars and findings (FR-R6)', async ({
  page,
}, info) => {
  await signIn(page, 'owner')
  await page.goto('/reports')
  await expect(page.getByRole('radio', { name: 'Insights' })).toBeChecked()
  await page.getByRole('radio', { name: 'This month' }).click()

  const headline = page.getByRole('region', { name: 'This period at a glance' })
  await expect(headline.getByText('Revenue', { exact: true })).toBeVisible()
  await expect(headline.getByText('Net margin', { exact: true })).toBeVisible()
  // This month so far is compared with the same days of last month.
  await expect(headline.getByText(/^Change compared with 1 \w+ \d{4} – \d+ \w+ \d{4}$/)).toBeVisible()

  // The trend covers each day of the month so far; the table has one row per day.
  const overTime = page.getByRole('region', { name: 'Revenue and profit over time' })
  await expect(overTime.getByText('Each day of this period')).toBeVisible()
  await overTime.getByText('Show as table').click()
  const days = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh', day: 'numeric' }).format(new Date()))
  await expect(overTime.locator('tbody tr')).toHaveCount(days)

  // Bars: products and customers come with their figures; "See all" opens the full report.
  const products = page.getByRole('region', { name: 'Products that earn most' })
  await expect(products.getByRole('status')).toHaveCount(0)
  const productBars = products.getByRole('list', { name: 'Products that earn most' })
  if ((await productBars.count()) > 0) {
    expect(await productBars.getByRole('listitem').count()).toBeLessThanOrEqual(8)
    await expect(page.getByRole('region', { name: 'What stands out' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Where the revenue goes' })).toBeVisible()
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/insights-${info.project.name}.png`, fullPage: true })

  if ((await productBars.count()) > 0) {
    await products.getByRole('button', { name: /^See all \d+$/ }).click()
    await expect(page.getByRole('radio', { name: 'By product' })).toBeChecked()
    await expect(page.getByRole('region', { name: 'Profit by product' })).toBeVisible()
  }

  // Today alone is too short for a trend: the chart shows the last 14 days instead.
  await page.getByRole('radio', { name: 'Insights' }).click()
  await page.getByRole('radio', { name: 'Today' }).click()
  await expect(overTime.getByText(/^Last 14 days/)).toBeVisible()
  await expect(overTime.locator('tbody tr')).toHaveCount(14)
})

test('insights show the trips of the period: counts, costs and who drove (FR-R7)', async ({ page }, info) => {
  test.setTimeout(180_000)
  await signIn(page, 'owner')
  await waitForCache(page)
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
  await expect(page.getByRole('heading', { name: /^DLV-\d+$/ })).toBeVisible({ timeout: 15_000 })

  await page.goto('/reports')
  await page.getByRole('radio', { name: 'Today' }).click()
  const deliveries = page.getByRole('region', { name: 'Deliveries' })
  await expect(deliveries.getByText('Trips', { exact: true })).toBeVisible()
  await expect(deliveries.getByText(/^\d+ delivered · [1-9]\d* not finished · \d+ cancelled$/)).toBeVisible()
  await expect(deliveries.getByText('Cost per tonne', { exact: true })).toBeVisible()
  const drivers = page.getByRole('list', { name: 'Trips by driver' })
  await expect(drivers.getByText('Rith (Driver)', { exact: true })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Trip costs by destination' }).getByRole('listitem').first()).toBeVisible()
  if (SHOTS) await deliveries.screenshot({ path: `${SHOTS}/trips-${info.project.name}.png` })
})
