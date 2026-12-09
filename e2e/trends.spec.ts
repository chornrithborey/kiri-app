import { expect, test } from '@playwright/test'
import { signIn } from './helpers'

const SHOTS = process.env.TRENDS_SCREENSHOT_DIR

test('owner sees daily and weekly trends on Home, can pick a day by keyboard and read the table (FR-R1)', async ({
  page,
}, info) => {
  await signIn(page, 'owner')
  const trends = page.getByRole('region', { name: 'Trends' })
  await expect(trends.getByText('Last 30 days', { exact: true })).toBeVisible()

  const chart = trends.getByRole('group', { name: /Revenue and net profit per day/ })
  await expect(chart).toBeVisible()
  const readout = chart.locator('xpath=following-sibling::div[@aria-live="polite"]')
  const latest = await readout.locator('p').first().textContent()
  if (SHOTS) await trends.screenshot({ path: `${SHOTS}/trends-day-${info.project.name}.png` })

  // Arrow keys move the picked day; End goes back to the latest.
  await chart.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(readout.locator('p').first()).not.toHaveText(latest ?? '')
  await page.keyboard.press('End')
  await expect(readout.locator('p').first()).toHaveText(latest ?? '')

  // The table has one row per day, newest first.
  await trends.getByText('Show as table').click()
  const rows = trends.locator('tbody tr')
  await expect(rows).toHaveCount(30)

  await trends.getByRole('radio', { name: 'Weekly' }).click()
  await expect(trends.getByText('Last 12 weeks', { exact: true })).toBeVisible()
  await expect(trends.getByRole('group', { name: /per week/ })).toBeVisible()
  await expect(rows).toHaveCount(12)
  if (SHOTS) await trends.screenshot({ path: `${SHOTS}/trends-week-${info.project.name}.png` })
})

test('roles without reports do not see the trends', async ({ page }) => {
  await signIn(page, 'sales')
  await expect(page.getByRole('region', { name: 'Trends' })).toHaveCount(0)
})
