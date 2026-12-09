import { expect, test } from '@playwright/test'
import { signIn } from './helpers'

// Settings → Users (owner only). Adding a user calls the invite-user Edge Function, so the
// local stack must serve functions:  npx supabase functions serve

test('owner adds a driver who can sign in and be planned; switching access off locks them out', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000)
  const tag = `${info.project.name}${Date.now().toString(36)}`
  const name = `E2E Driver ${tag}`
  const email = `e2e-driver-${tag}@kiri.test`
  const password = 'truck-2026'
  const newPassword = 'gravel-2027'

  await signIn(page, 'owner')
  await page.goto('/settings')
  await page.getByRole('link', { name: /Users/ }).click()
  await expect(page.getByRole('button', { name: /· you/ })).toBeVisible() // the owner's own row

  await page.getByRole('button', { name: 'Add user' }).click()
  const add = page.getByRole('dialog', { name: 'Add user' })
  await add.getByLabel(/Full name/).fill(name)
  await add.getByLabel(/Email/).fill(email)
  await add.getByLabel(/First password/).fill('short')
  await expect(add.getByRole('button', { name: 'Create account' })).toBeDisabled()
  await add.getByLabel(/First password/).fill(password)
  await expect(add.getByRole('radio', { name: 'Driver' })).toBeChecked()
  await add.getByRole('button', { name: 'Create account' }).click()

  const row = page.getByRole('button', { name: new RegExp(name) })
  await expect(row).toBeVisible()
  await expect(row).toContainText('Driver')
  await expect(row).toContainText('Active')

  // The same email again is refused.
  await page.getByRole('button', { name: 'Add user' }).click()
  await add.getByLabel(/Full name/).fill('Someone else')
  await add.getByLabel(/Email/).fill(email)
  await add.getByLabel(/First password/).fill(password)
  await add.getByRole('button', { name: 'Create account' }).click()
  // The first calls to a freshly started function can take a few seconds.
  await expect(add.getByText('Another account already uses this email.')).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')

  // The new driver can be chosen for a delivery.
  await page.goto('/deliveries')
  await page.getByRole('link', { name: /Plan delivery/ }).click()
  await expect(page.getByRole('radio', { name })).toBeVisible()

  // The owner sets a new password for them (forgotten password).
  await page.goto('/settings/users')
  await page.getByRole('button', { name: new RegExp(name) }).click()
  const change = page.getByRole('dialog', { name: 'Edit user' })
  await change.getByLabel(/New password/).fill(newPassword)
  await change.getByRole('button', { name: 'Set new password' }).click()
  await expect(change.getByText('Password changed.')).toBeVisible()
  await page.keyboard.press('Escape')

  // ...and they sign in with it.
  const context = await browser.newContext({ ...info.project.use })
  const driver = await context.newPage()
  await driver.goto('/login')
  await driver.getByLabel('Email').fill(email)
  await driver.getByLabel('Password').fill(newPassword)
  await driver.getByRole('button', { name: 'Sign in' }).click()
  await expect(driver.getByRole('heading', { name: 'Home' })).toBeVisible()
  await context.close()

  // Owner switches the access off: gone from the driver picker.
  await page.goto('/settings/users')
  await page.getByRole('button', { name: new RegExp(name) }).click()
  const edit = page.getByRole('dialog', { name: 'Edit user' })
  await edit.getByRole('switch', { name: /Can use the app/ }).click()
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: new RegExp(name) })).toContainText('No access')

  await page.goto('/deliveries')
  await page.getByRole('link', { name: /Plan delivery/ }).click()
  await expect(page.getByText('Truck', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('radio', { name })).toHaveCount(0)
})

test('the owner cannot lock themselves out, and other roles have no Users screen', async ({ page, browser }, info) => {
  await signIn(page, 'owner')
  await page.goto('/settings/users')
  await page.getByRole('button', { name: /you/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit user' })
  await expect(edit.getByText('You cannot change your own role or switch off your own access.')).toBeVisible()
  await expect(edit.getByRole('switch')).toHaveCount(0)
  await expect(edit.getByRole('radiogroup')).toHaveCount(0)

  const context = await browser.newContext({ ...info.project.use })
  const office = await context.newPage()
  await signIn(office, 'office')
  await office.goto('/settings')
  await expect(office.getByRole('link', { name: /Trucks/ })).toBeVisible()
  await expect(office.getByRole('link', { name: /Users/ })).toHaveCount(0)
  await office.goto('/settings/users')
  await expect(office.getByText('Only the owner manages users.')).toBeVisible()
  await context.close()
})
