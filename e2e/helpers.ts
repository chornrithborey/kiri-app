import { expect, type Page, type TestInfo } from '@playwright/test'

// Demo users come from supabase/seed.sql (password: password123).
const PASSWORD = 'password123'

export type Role = 'owner' | 'office' | 'sales' | 'warehouse' | 'driver'

export const isMobile = (info: TestInfo): boolean => info.project.name === 'mobile'

export const unique = (info: TestInfo, label: string): string =>
  `${label} ${info.project.name} ${Date.now().toString(36)}`

export async function signIn(page: Page, role: Role): Promise<void> {
  await page.goto('/login')
  await page.getByLabel('Email').fill(`${role}@kiri.test`)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible()
}

/** Phones use the on-screen number pad; desktop types into the input. */
export async function enterNumber(page: Page, info: TestInfo, fieldId: string, value: string): Promise<void> {
  const field = page.locator(`#${fieldId}`)
  if (!isMobile(info)) {
    await field.fill(value)
    return
  }
  await field.click()
  const pad = page.getByRole('group', { name: 'Number pad' })
  for (const char of value) {
    await pad.getByRole('button', { name: char === '.' ? 'Decimal point' : char, exact: true }).click()
  }
  await page.getByRole('button', { name: 'Done' }).click()
}

export async function waitForSync(page: Page): Promise<void> {
  await expect(page.getByText(/waiting to sync/i)).toHaveCount(0, { timeout: 15_000 })
}

/** Wait until the first pull has filled the local cache (customers come after products). */
export async function waitForCache(page: Page): Promise<void> {
  await page.goto('/customers')
  await expect(page.getByText('Chan Construction')).toBeVisible()
}

export async function pickCustomer(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /Choose customer/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose customer' })
  await dialog.getByRole('searchbox').fill(name)
  await dialog.getByRole('listitem').getByRole('button', { name: new RegExp(name) }).click()
}

export async function addProduct(page: Page, search: string, name: RegExp, quick: string): Promise<void> {
  await page.getByRole('button', { name: 'Add product' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill(search)
  await dialog.getByRole('button', { name }).click()
  await dialog.getByRole('button', { name: quick, exact: true }).first().click() // quick amount, not the pad key
  await dialog.getByRole('button', { name: /^Add \d/ }).click()
}

/** Phones confirm with the slide control (FR-I9); desktop has a button. */
export async function confirmSave(page: Page, info: TestInfo): Promise<void> {
  const review = page.getByRole('dialog', { name: 'Review invoice' })
  if (!isMobile(info)) {
    await review.getByRole('button', { name: 'Save invoice' }).click()
    return
  }
  const slider = review.getByRole('slider', { name: 'Slide to save' })
  await expect(slider).toBeVisible()
  await page.waitForTimeout(400) // let the sheet finish sliding up before measuring
  const box = await slider.boundingBox()
  if (!box) throw new Error('slider not visible')
  const y = box.y + box.height / 2

  // Releasing early snaps back and saves nothing.
  await page.mouse.move(box.x + box.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 120, y, { steps: 5 })
  await page.mouse.up()
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  await expect(review).toBeVisible()
  await page.waitForTimeout(300) // the knob animates back to the start

  await page.mouse.move(box.x + box.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 600, y, { steps: 10 })
  await page.mouse.up()
}
