import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { addProduct, confirmSave, enterNumber, signIn, unique, waitForCache, waitForSync } from './helpers'

/** A new customer (added inside the picker) with one product line, saved and synced. */
async function createOrder(
  page: Page,
  info: TestInfo,
  customer: string,
  product: [search: string, name: RegExp, quick: string],
): Promise<void> {
  await page.goto('/invoices/new')
  await page.getByRole('button', { name: /Choose customer/ }).click()
  const picker = page.getByRole('dialog', { name: 'Choose customer' })
  await picker.getByRole('searchbox').fill(customer)
  await picker.getByRole('button', { name: `Add "${customer}" as a new customer` }).click()
  await page.getByRole('dialog', { name: 'New customer' }).getByRole('button', { name: 'Add and select' }).click()

  await addProduct(page, ...product)
  await page.getByRole('button', { name: 'Review & save' }).click()
  await confirmSave(page, info)
  await expect(page.getByRole('heading', { name: /^INV-\d+$/ })).toBeVisible({ timeout: 15_000 })
}

test('office plans a 3-stop trip; the driver runs it offline and logs riel fuel; the office sees profit per trip and per invoice', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(180_000)
  const [one, two, three] = [unique(info, 'Stop A'), unique(info, 'Stop B'), unique(info, 'Stop C')]

  // ---- office: three orders, then the plan -------------------------------------------
  await signIn(page, 'office')
  await waitForCache(page)
  await createOrder(page, info, one, ['gravel', /Gravel 1x2/, '5']) //                 8,000 kg ·  $90.00
  await createOrder(page, info, two, ['sand', /River sand/, '2']) //                 3,000 kg ·  $28.00
  await createOrder(page, info, three, ['sand', /River sand/, '5']) //               7,500 kg ·  $70.00
  await waitForSync(page)

  await page.goto('/deliveries')
  await page.getByRole('link', { name: /Plan delivery/ }).click()
  await page.getByRole('radio', { name: /10-wheel/ }).click()
  await page.getByRole('radio', { name: 'Rith (Driver)' }).click()
  await expect(page.getByRole('radio', { name: 'Today' })).toBeChecked()

  for (const name of [one, two, three]) await page.getByRole('checkbox', { name: new RegExp(name) }).click()
  // FR-D3: load by product, weight, drop-offs.
  await expect(page.getByText('7 m³ River sand · 5 m³ Gravel 1x2')).toBeVisible()
  await expect(page.getByText('Load weight 18.5 t · 3 drop-offs')).toBeVisible()

  // FR-D5: the third stop moves up to second.
  await page.getByRole('button', { name: `Move ${three} up` }).click()
  await expect(page.getByRole('listitem').filter({ hasText: /Stop [ABC]/ }).filter({ has: page.getByRole('button', { name: /^Move/ }) }))
    .toHaveText([new RegExp(one), new RegExp(three), new RegExp(two)])

  // FR-D4: destination province from a searchable picker.
  await page.locator('#trip-destination').click()
  const provinces = page.getByRole('dialog', { name: 'Province / city' })
  await provinces.getByRole('searchbox').fill('takeo')
  await provinces.getByRole('button', { name: 'Takeo' }).click()

  // FR-D6 / FR-D7: a fuel estimate and the live profit. 188.00 − 131.50 − 20.00
  await enterNumber(page, info, 'cost-fuel', '20')
  const estimate = page.getByRole('complementary')
  await expect(estimate.getByText('$188.00')).toBeVisible()
  await expect(estimate.getByText('$131.50')).toBeVisible()
  await expect(estimate.getByText('$36.50')).toBeVisible()

  await page.getByRole('button', { name: 'Save delivery' }).click()
  await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}$/)
  await waitForSync(page)
  await expect(page.getByRole('heading', { name: /^DLV-\d+$/ })).toBeVisible({ timeout: 15_000 })
  const number = await page.getByRole('heading', { name: /^DLV-\d+$/ }).innerText()
  const tripUrl = page.url()
  await expect(page.getByText('Scheduled', { exact: true }).first()).toBeVisible()

  // ---- driver: the whole trip without a connection ------------------------------------
  const driverContext = await browser.newContext({ ...info.project.use })
  const driver = await driverContext.newPage()
  await signIn(driver, 'driver')
  await driver.goto('/deliveries')
  await driver.getByRole('link', { name: new RegExp(number) }).click()
  await expect(driver.getByRole('heading', { name: number })).toBeVisible()
  await expect(driver.locator('#trip-destination')).toHaveText('Takeo')
  await expect(driver.getByText('5 m³ Gravel 1x2').first()).toBeVisible() // what to unload
  await expect(driver.getByText('Profit')).toHaveCount(0) // no revenue, cost or profit for drivers
  await expect(driver.getByText('$188.00')).toHaveCount(0)
  await expect(driver.getByRole('link', { name: /Plan delivery/ })).toHaveCount(0)

  await driverContext.setOffline(true)
  await driver.getByRole('button', { name: 'Start trip · truck leaves' }).click()
  await expect(driver.getByText('On the road', { exact: true }).first()).toBeVisible()

  await driver.getByRole('button', { name: `Mark dropped off: ${one}` }).click()
  await driver.getByRole('button', { name: `Mark dropped off: ${three}` }).click()
  await expect(driver.getByText('2 of 3 dropped off').first()).toBeVisible() // FR-D9
  await driver.getByRole('button', { name: `Mark dropped off: ${two}` }).click()
  await expect(driver.getByText('3 of 3 dropped off').first()).toBeVisible()

  // FR-D10: fuel paid in riel (the default currency on the road).
  await driver.getByRole('button', { name: 'Log an expense' }).click()
  const sheet = driver.getByRole('dialog', { name: 'Log an expense' })
  await expect(sheet.getByRole('radio', { name: '៛ Riel' })).toBeChecked()
  await expect(sheet.getByRole('radio', { name: 'Fuel' })).toBeChecked()
  await enterNumber(driver, info, 'expense-amount', '41000')
  await sheet.getByLabel(/Note/).fill('Diesel 10 L')
  await sheet.getByRole('button', { name: 'Save expense' }).click()
  const expenses = driver.getByRole('region', { name: 'Trip expenses' })
  await expect(expenses.getByText('៛41,000')).toBeVisible()
  await expect(expenses.getByText('≈ $10.00')).toBeVisible()
  await expect(expenses.getByText('$30.00')).toBeVisible() // estimate 20 + fuel 10

  await driver.getByRole('button', { name: 'Mark as delivered' }).click()
  await driver.getByRole('dialog', { name: 'Mark this trip as delivered?' }).getByRole('button', { name: 'Yes, delivered' }).click()
  await expect(driver.getByText('Delivered', { exact: true }).first()).toBeVisible()
  await expect(driver.getByText('6 waiting to sync').first()).toBeVisible() // NFR-1
  // FR-D10: closed for the driver once delivered.
  await expect(driver.getByRole('button', { name: 'Log an expense' })).toHaveCount(0)

  await driverContext.setOffline(false)
  await waitForSync(driver)
  await driverContext.close()

  // ---- office: profit per trip and per invoice ------------------------------------------
  await page.goto(tripUrl)
  await page.reload() // everything below came back from the server
  await expect(page.getByText('Delivered', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('3 of 3 dropped off').first()).toBeVisible()
  const orders = page.getByRole('region', { name: 'Orders on this truck' })
  // 3,000 cents over 8,000 / 3,000 / 7,500 kg → 1,297 / 487 / 1,216 (decision D2).
  await expect(orders.getByText('trip share $12.97')).toBeVisible()
  await expect(orders.getByText('trip share $4.87')).toBeVisible()
  await expect(orders.getByText('trip share $12.16')).toBeVisible()
  await expect(orders.getByText('Profit $12.03')).toBeVisible()
  await expect(orders.getByText('Profit $4.13')).toBeVisible()
  await expect(orders.getByText('Profit $10.34')).toBeVisible()
  await expect(page.getByRole('definition').filter({ hasText: /^\$26\.50$/ })).toBeVisible() // FR-D12

  // FR-I12: the invoice shows its share of the trip costs.
  await orders.getByRole('link', { name: /^INV-\d+$/ }).first().click()
  await expect(page.getByText(number).first()).toBeVisible()
  const internal = page.getByText('Share of trip costs')
  await expect(internal).toBeVisible()
  await expect(page.getByText('Profit after trip costs')).toBeVisible()

  // An invoice that was delivered no longer waits for a truck.
  await page.goto('/deliveries/new')
  await expect(page.getByRole('radio', { name: /10-wheel/ })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: new RegExp(one) })).toHaveCount(0)
})

test('a scheduled trip can be cancelled; its orders wait for a truck again', async ({ page }, info) => {
  test.setTimeout(120_000)
  const name = unique(info, 'Cancel')
  await signIn(page, 'office')
  await waitForCache(page)
  await createOrder(page, info, name, ['zinc', /Zinc roofing sheet 3 m/, '10'])
  await waitForSync(page)

  await page.goto('/deliveries/new')
  await page.getByRole('radio', { name: /6-wheel/ }).click()
  await page.getByRole('radio', { name: 'Rith (Driver)' }).click()
  await page.getByRole('radio', { name: 'Tomorrow' }).click()
  await page.getByRole('checkbox', { name: new RegExp(name) }).click()
  await page.getByRole('button', { name: 'Save delivery' }).click()
  await waitForSync(page)
  await expect(page.getByRole('heading', { name: /^DLV-\d+$/ })).toBeVisible({ timeout: 15_000 })

  await page.getByRole('button', { name: 'Cancel delivery' }).click()
  await page.getByRole('dialog', { name: 'Cancel this delivery?' }).getByRole('button', { name: 'Cancel delivery' }).click()
  await expect(page.getByText('Cancelled', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  await waitForSync(page)

  // It stays readable in the closed "Cancelled" section of the list (FR-D16).
  const number = (await page.getByRole('heading', { name: /^DLV-\d+$/ }).textContent()) ?? ''
  await page.goto('/deliveries')
  const card = page.getByRole('link', { name: new RegExp(`${number} `) })
  await expect(page.getByText(/^Cancelled\s*· \d+$/)).toBeVisible()
  await expect(card).toBeHidden()
  await page.getByText(/^Cancelled\s*· \d+$/).click()
  await card.click()
  await expect(page.getByText(name).first()).toBeVisible()
  await expect(page.getByText('Revenue', { exact: true })).toHaveCount(0)

  await page.goto('/deliveries/new')
  await expect(page.getByRole('checkbox', { name: new RegExp(name) })).toBeVisible()
})

test('sales and warehouse see trips without money and cannot plan', async ({ page }) => {
  await signIn(page, 'warehouse')
  await page.goto('/deliveries')
  await expect(page.getByRole('heading', { name: 'Deliveries' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Plan delivery/ })).toHaveCount(0)
  await page.goto('/deliveries/new')
  await expect(page.getByText('Only the owner and office plan deliveries.')).toBeVisible()
})

test('office adds a truck in Settings, it can be planned, and is hidden once not in use', async ({ page }, info) => {
  const plate = `T${Date.now().toString(36).slice(-6)}${info.project.name === 'mobile' ? 'M' : 'D'}`.toUpperCase()
  await signIn(page, 'office')
  await page.goto('/settings')
  await page.getByRole('link', { name: /Trucks/ }).click()
  await expect(page.getByRole('heading', { name: 'Trucks' })).toBeVisible()
  await expect(page.getByText('PP 3A-4821')).toBeVisible()

  await page.getByRole('button', { name: 'Add truck' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add truck' })
  await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled()
  await sheet.getByLabel(/Plate number/).fill(plate.toLowerCase())
  await sheet.getByLabel(/Name/).fill('Test truck')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: new RegExp(`${plate}.*In use`) })).toBeVisible()

  // The same plate twice is refused.
  await page.getByRole('button', { name: 'Add truck' }).click()
  await sheet.getByLabel(/Plate number/).fill(plate)
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet.getByText('Another truck already has this plate number.')).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()

  await page.goto('/deliveries/new')
  await expect(page.getByRole('radio', { name: new RegExp(plate) })).toBeVisible()

  await page.goto('/settings/trucks')
  await page.getByRole('button', { name: new RegExp(plate) }).click()
  const edit = page.getByRole('dialog', { name: 'Edit truck' })
  await edit.getByRole('switch', { name: /In use/ }).click()
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: new RegExp(`${plate}.*Not in use`) })).toBeVisible()
  await page.goto('/deliveries/new')
  await expect(page.getByRole('radio', { name: /10-wheel/ })).toBeVisible()
  await expect(page.getByRole('radio', { name: new RegExp(plate) })).toHaveCount(0)

  // Other roles get no trucks screen.
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await signIn(page, 'sales')
  await page.goto('/settings')
  await expect(page.getByRole('link', { name: /Trucks/ })).toHaveCount(0)
  await page.goto('/settings/trucks')
  await expect(page.getByText('Only the owner and office manage trucks.')).toBeVisible()
})

test('an order that could not be dropped off comes off the trip offline; the owner voids the cancelled one', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240_000)
  const [kept, cancelled, later] = [unique(info, 'Keep'), unique(info, 'Quit'), unique(info, 'Later')]

  await signIn(page, 'office')
  await waitForCache(page)
  for (const name of [kept, cancelled, later]) await createOrder(page, info, name, ['sand', /River sand/, '2'])
  await waitForSync(page)
  await page.goto('/deliveries/new')
  await page.getByRole('radio', { name: /10-wheel/ }).click()
  await page.getByRole('radio', { name: 'Rith (Driver)' }).click()
  for (const name of [kept, cancelled, later]) await page.getByRole('checkbox', { name: new RegExp(name) }).click()
  await page.getByRole('button', { name: 'Save delivery' }).click()
  await waitForSync(page)
  await expect(page.getByRole('heading', { name: /^DLV-\d+$/ })).toBeVisible({ timeout: 15_000 })
  const number = await page.getByRole('heading', { name: /^DLV-\d+$/ }).innerText()
  const tripUrl = page.url()

  // ---- driver, without a connection --------------------------------------------------
  const driverContext = await browser.newContext({ ...info.project.use })
  const driver = await driverContext.newPage()
  await signIn(driver, 'driver')
  await driver.goto('/deliveries')
  await driver.getByRole('link', { name: new RegExp(number) }).click()
  await driverContext.setOffline(true)
  await driver.getByRole('button', { name: 'Start trip · truck leaves' }).click()
  await driver.getByRole('button', { name: `Mark dropped off: ${kept}` }).click()

  const sheet = driver.getByRole('dialog', { name: 'Not delivered' })
  const save = sheet.getByRole('button', { name: 'Save · take off this trip' })
  await driver.getByRole('button', { name: `Not delivered: ${cancelled}` }).click()
  await expect(save).toBeDisabled() // nothing is assumed
  await sheet.getByRole('radio', { name: 'Customer cancelled' }).click()
  await sheet.getByRole('radio', { name: 'Does not want it' }).click()
  await save.click()
  await driver.getByRole('button', { name: `Not delivered: ${later}` }).click()
  await sheet.getByRole('radio', { name: 'Deliver later' }).click()
  await sheet.getByRole('radio', { name: 'Other' }).click()
  await expect(save).toBeDisabled() // "other" needs a note
  await sheet.getByLabel(/Note/).fill('Road flooded')
  await save.click()

  const cameBack = driver.getByRole('region', { name: 'Not delivered' })
  await expect(cameBack.getByText('Road flooded')).toBeVisible()
  await expect(driver.getByText('1 of 1 dropped off').first()).toBeVisible()
  // A wrong tap can be undone.
  await cameBack.getByRole('button', { name: `Put back on the truck: ${later}` }).click()
  await expect(driver.getByText('1 of 2 dropped off').first()).toBeVisible()
  await driver.getByRole('button', { name: `Not delivered: ${later}` }).click()
  await sheet.getByRole('radio', { name: 'Deliver later' }).click()
  await sheet.getByRole('radio', { name: 'Nobody there' }).click()
  await save.click()

  await driver.getByRole('button', { name: 'Mark as delivered' }).click()
  const confirm = driver.getByRole('dialog', { name: 'Mark this trip as delivered?' })
  await expect(confirm.getByText('2 orders were not delivered and stay in stock.')).toBeVisible()
  await confirm.getByRole('button', { name: 'Yes, delivered' }).click()
  await driverContext.setOffline(false)
  await waitForSync(driver)
  await driverContext.close()

  // ---- office: only one order sold; the late one can be planned again -------------------
  await page.goto(tripUrl)
  await page.reload()
  await expect(page.getByText('Delivered', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('1 of 1 dropped off').first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Orders on this truck' }).getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('region', { name: 'Not delivered' }).getByRole('listitem')).toHaveCount(2)
  await page.goto('/deliveries/new')
  await expect(page.getByRole('checkbox', { name: new RegExp(`${later}.*Not delivered last time`) })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: new RegExp(`${cancelled}.*Customer cancelled`) })).toBeVisible()

  // ---- owner: asked to void it from the home screen --------------------------------------
  const ownerContext = await browser.newContext({ ...info.project.use })
  const owner = await ownerContext.newPage()
  await signIn(owner, 'owner')
  await owner.getByRole('link', { name: new RegExp(`${cancelled} cancelled`) }).click()
  await owner.getByRole('button', { name: 'Void invoice' }).click()
  const voidSheet = owner.getByRole('dialog', { name: 'Void this invoice?' })
  await expect(voidSheet.getByLabel(/Reason/)).toHaveValue('Customer cancelled: Does not want it')
  await voidSheet.getByRole('button', { name: 'Void invoice' }).click()
  await waitForSync(owner)
  await expect(owner.getByText('Void', { exact: true }).first()).toBeVisible()
  await owner.goto('/')
  await expect(owner.getByRole('heading', { name: 'Home' })).toBeVisible()
  await expect(owner.getByRole('link', { name: new RegExp(`${cancelled} cancelled`) })).toHaveCount(0)
  await ownerContext.close()
})
