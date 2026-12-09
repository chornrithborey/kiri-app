import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { signIn, waitForCache } from './helpers'

// Accessibility pass (phase 6): every main screen is scanned with axe against WCAG 2.1 A/AA
// (contrast, names of buttons and fields, roles, landmarks). Automated checks do not replace
// trying the app with TalkBack or VoiceOver, but they keep the basics from regressing.
const SCREENS = [
  '/',
  '/stock',
  '/stock/new',
  '/customers',
  '/customers/new',
  '/invoices',
  '/invoices/new',
  '/deliveries',
  '/deliveries/new',
  '/purchasing',
  '/purchasing/new',
  '/expenses',
  '/reports',
  '/settings',
  '/settings/trucks',
  '/settings/users',
  '/settings/activity',
  '/settings/import',
]

async function violations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return results.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id} (${violation.impact ?? '?'}): ${node.target.join(' ')}`),
  )
}

test('the sign-in screen has no accessibility violations', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  expect(await violations(page)).toEqual([])

  // The scan must be able to fail: pale grey text on white is reported.
  await page.evaluate(() => {
    const pale = document.createElement('p')
    pale.textContent = 'Too pale to read'
    pale.style.cssText = 'color:#c0c0c0;background:#ffffff'
    document.querySelector('main')?.appendChild(pale)
  })
  expect((await violations(page)).join('\n')).toContain('color-contrast')
})

test('the main screens have no accessibility violations (owner, English and Khmer)', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'owner')
  await waitForCache(page)

  const found: Record<string, string[]> = {}
  for (const path of SCREENS) {
    await page.goto(path)
    await expect(page.getByRole('heading').first()).toBeVisible()
    await expect(page.getByText('Loading…')).toHaveCount(0)
    const list = await violations(page)
    if (list.length > 0) found[path] = list
  }

  // Khmer text is larger and wraps differently: scan the busiest screens again.
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'ខ្មែរ' }).click()
  for (const path of ['/', '/invoices/new', '/settings']) {
    await page.goto(path)
    await expect(page.getByRole('heading').first()).toBeVisible()
    const list = await violations(page)
    if (list.length > 0) found[`${path} (km)`] = list
  }
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'English' }).click()

  expect(found).toEqual({})
})
