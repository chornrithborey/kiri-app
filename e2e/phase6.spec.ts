import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { signIn, waitForCache } from './helpers'

// Phase 6: data import, the activity log, and the offline edge cases that need a real server.

const csvFile = (name: string, rows: string[][]): { name: string; mimeType: string; buffer: Buffer } => ({
  name,
  mimeType: 'text/csv',
  // A byte-order mark and CRLF, as Excel writes "CSV UTF-8".
  buffer: Buffer.from('﻿' + rows.map((row) => row.join(',')).join('\r\n') + '\r\n', 'utf8'),
})

async function chooseImport(page: Page, kind: string, file: ReturnType<typeof csvFile>): Promise<void> {
  await page.goto('/settings/import')
  await page.getByRole('radio', { name: kind }).click()
  await page.locator('#import-file').setInputFiles(file)
  await expect(page.getByRole('region', { name: 'Check report' })).toBeVisible()
}

test('owner imports products with opening stock, customers and unpaid invoices; all of it is in the activity log', async ({
  page,
}, info) => {
  test.setTimeout(180_000)
  const tag = `${info.project.name}${Date.now().toString(36)}`
  const product = `Import Brick ${tag}`
  const customer = `Import Customer ${tag}`

  await signIn(page, 'owner')
  await waitForCache(page)
  await page.goto('/settings')
  await page.getByRole('link', { name: /Import data/ }).click()
  await expect(page.getByRole('heading', { name: 'Import data' })).toBeVisible()

  // ---- products: one good row, one that already exists, one that is wrong ------------------
  await chooseImport(
    page,
    'Products & stock',
    csvFile('products.csv', [
      ['sku', 'name_en', 'name_km', 'category', 'unit', 'sell_price_usd', 'buy_cost_usd', 'weight_kg', 'reorder_level', 'opening_qty'],
      [`IB-${tag}`, product, 'ឥដ្ឋ', 'masonry', 'pc', '0.12', '0.08', '2.5', '1000', '12500'],
      ['', 'Portland cement 50 kg', '', 'cement', 'bag', '5.60', '', '50', '', ''],
      ['', `Import Nothing ${tag}`, '', 'glue', 'pc', 'cheap', '', '', '', ''],
    ]),
  )
  const report = page.getByRole('region', { name: 'Check report' })
  await expect(report.getByText('1 row is ready · 2 rows have problems')).toBeVisible()
  const problems = report.getByRole('list', { name: 'Rows with problems' })
  await expect(problems.getByText('Line 3 · Portland cement 50 kg')).toBeVisible()
  await expect(problems.getByText('is already in the app')).toBeVisible()
  await expect(problems.getByText('must be one of: cement, aggregates')).toBeVisible()
  await expect(problems.getByText('is not a valid number')).toBeVisible()
  await report.getByRole('button', { name: 'Import 1 row' }).click()
  await expect(report.getByText('1 row saved on this device.')).toBeVisible()
  await expect(report.getByText('Everything is on the server.')).toBeVisible({ timeout: 20_000 })

  await page.goto('/stock')
  await page.getByRole('searchbox').fill(product)
  await expect(page.getByText(product)).toBeVisible()
  await expect(page.getByText('12,500').first()).toBeVisible()

  // The same file again imports nothing: the product is in the app now.
  await chooseImport(
    page,
    'Products & stock',
    csvFile('products.csv', [
      ['name_en', 'unit', 'sell_price_usd', 'weight_kg'],
      [product, 'pc', '0.12', '2.5'],
    ]),
  )
  await expect(report.getByText('0 rows are ready · 1 row has a problem')).toBeVisible()
  await expect(report.getByRole('button', { name: 'Import 0 rows' })).toBeDisabled()

  // A file without the needed columns is refused as a whole.
  await chooseImport(page, 'Products & stock', csvFile('wrong.csv', [['name', 'price'], ['Brick', '1']]))
  await expect(report.getByText(/The file has no column named: name_en, unit, sell_price_usd, weight_kg/)).toBeVisible()

  // ---- customers ---------------------------------------------------------------------------
  await chooseImport(
    page,
    'Customers',
    csvFile('customers.csv', [
      ['name', 'phone', 'site', 'province', 'credit_limit_usd', 'notes'],
      [customer, '012 909 606', 'Import site', 'Takeo', '3000', ''],
    ]),
  )
  await report.getByRole('button', { name: 'Import 1 row' }).click()
  await expect(report.getByText('Everything is on the server.')).toBeVisible({ timeout: 20_000 })

  // ---- unpaid invoices: a dollar one and a riel one ----------------------------------------
  await chooseImport(
    page,
    'Unpaid invoices',
    csvFile('open.csv', [
      ['customer', 'invoice_date', 'due_date', 'currency', 'amount_owed', 'reference'],
      [customer, '2026-11-20', '20/12/2026', 'USD', '1250.00', `OLD-${tag}`],
      [customer, '2026-11-25', '', 'KHR', '410000', ''],
      ['Nobody At All', '2026-11-25', '', 'USD', '10', ''],
      [customer, '2026-11-25', '', 'KHR', '410050', ''],
    ]),
  )
  await expect(report.getByText('2 rows are ready · 2 rows have problems')).toBeVisible()
  await expect(problems.getByText('is not a customer in the app')).toBeVisible()
  await expect(problems.getByText('must be in steps of ៛100')).toBeVisible()
  await report.getByRole('button', { name: 'Import 2 rows' }).click()
  await expect(report.getByText('2 rows saved on this device.')).toBeVisible()
  await expect(report.getByText('Everything is on the server.')).toBeVisible({ timeout: 20_000 })

  // The balances show as invoices with a server number, and as what the customer owes.
  await page.goto('/invoices')
  const listed = page.getByRole('link').filter({ hasText: customer })
  await expect(listed).toHaveCount(2)
  await expect(listed.filter({ hasText: '៛410,000' })).toContainText('Opening balance')
  await listed.filter({ hasText: '$1,250.00' }).click()
  await expect(page.getByRole('heading', { name: /^INV-\d+$/ })).toBeVisible()
  await expect(page.getByText(`OLD-${tag}`)).toBeVisible()
  await expect(page.getByText('Owed from before this app.')).toBeVisible()
  await expect(page.getByText('Waiting for a truck')).toHaveCount(0)

  // Nothing to deliver: the planner does not offer them.
  await page.goto('/deliveries/new')
  await expect(page.getByRole('heading', { name: /Plan delivery/ })).toBeVisible()
  await expect(page.getByText(customer)).toHaveCount(0)

  // ---- activity log ------------------------------------------------------------------------
  await page.goto('/settings')
  await page.getByRole('link', { name: /Activity log/ }).click()
  const log = page.getByRole('list', { name: 'Activity log' })
  await expect(log.getByRole('listitem').first()).toBeVisible()
  await page.getByRole('radio', { name: 'Sales', exact: true }).click()
  const entry = log.getByRole('listitem').filter({ hasText: customer })
  await expect(entry).toContainText('Added')
  await expect(entry).toContainText('Customer')
  await expect(entry).toContainText('Sokha (Owner)') // who did it, by name
  await page.getByRole('radio', { name: 'Stock', exact: true }).click()
  const added = log.getByRole('listitem').filter({ hasText: product }).first()
  await expect(added).toContainText('Product')
  await added.getByText('Details').click()
  await expect(added.getByText('sell_price_cents')).toBeVisible()
})

test('the activity log is for the owner only; import is for the owner and the office', async ({ page, browser }, info) => {
  test.setTimeout(120_000)
  await signIn(page, 'office')
  await page.goto('/settings')
  await expect(page.getByRole('link', { name: /Import data/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Activity log/ })).toHaveCount(0)
  await page.goto('/settings/activity')
  await expect(page.getByText('Only the owner can see the activity log.')).toBeVisible()

  for (const role of ['sales', 'warehouse', 'driver'] as const) {
    const context = await browser.newContext({ ...info.project.use })
    const other = await context.newPage()
    await signIn(other, role)
    await other.goto('/settings')
    await expect(other.getByRole('heading', { name: 'Sync' })).toBeVisible()
    await expect(other.getByRole('link', { name: /Import data/ })).toHaveCount(0)
    await expect(other.getByRole('link', { name: /Activity log/ })).toHaveCount(0)
    await other.goto('/settings/import')
    await expect(other.getByText('Only the owner and the office can import data.')).toBeVisible()
    await other.goto('/settings/activity')
    await expect(other.getByText('Only the owner can see the activity log.')).toBeVisible()
    await context.close()
  }
})

test('a command that reaches the server twice at the same moment is saved once and both calls succeed', async ({
  request,
}, info) => {
  // Two tabs, or an app killed mid-sync that re-sends while the first request still runs.
  const env = Object.fromEntries(
    readFileSync('.env.e2e.local', 'utf8')
      .split(/\r?\n/)
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
  )
  const url = String(env.VITE_SUPABASE_URL)
  const anon = String(env.VITE_SUPABASE_ANON_KEY)
  expect(url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost)/) // the local stack only

  const login = await request.post(`${url}/auth/v1/token?grant_type=password`, {
    headers: { apikey: anon },
    data: { email: 'office@kiri.test', password: 'password123' },
  })
  expect(login.ok()).toBe(true)
  const headers = { apikey: anon, Authorization: `Bearer ${(await login.json()).access_token as string}` }

  const name = `Twice ${info.project.name} ${Date.now().toString(36)}`
  const call = { p_idempotency_key: crypto.randomUUID(), p_payload: { id: crypto.randomUUID(), name, active: true } }
  const answers = await Promise.all(
    Array.from({ length: 6 }, () => request.post(`${url}/rest/v1/rpc/upsert_customer`, { headers, data: call })),
  )
  for (const answer of answers) expect(answer.status(), await answer.text()).toBe(200)
  const bodies = await Promise.all(answers.map((answer) => answer.json()))
  for (const body of bodies) expect(body).toEqual({ id: call.p_payload.id, created: true })

  const saved = await request.get(`${url}/rest/v1/customers?select=id&name=eq.${encodeURIComponent(name)}`, { headers })
  expect(await saved.json()).toHaveLength(1)

  // The same key for a different command is still refused.
  const reused = await request.post(`${url}/rest/v1/rpc/upsert_product`, { headers, data: call })
  expect(reused.status()).toBe(400)
  expect((await reused.json()).message).toBe('idempotency_key_reused')
})
