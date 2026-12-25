import { test, expect, type Page } from '@playwright/test'
import { pick } from '../lib/select'

/**
 * Work flows on mock data (VITE_API_BASE_URL unset, mock login): what an owner
 * can do in bookings, orders, catering and marketing without an API. Writes the
 * mock layer supports are driven to the end; the rest must fail in place, never
 * crash the page. Phone (390) and desktop (1280).
 */
const SIZES = [
  { name: '390', width: 390, height: 844 },
  { name: '1280', width: 1280, height: 800 },
]

async function open(page: Page, path: string, size: (typeof SIZES)[number]) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: size.width, height: size.height })
  await page.clock.setFixedTime(new Date('2026-11-14T10:00:00+01:00'))
  await page.addInitScript(() => sessionStorage.setItem('admin-mock-session', 'test@test.se'))
  await page.goto(path)
  await page.waitForSelector('.admin-shell', { timeout: 20000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  const skip = page.locator('.guide-skip')
  if (await skip.isVisible().catch(() => false)) await skip.click()
  await expect(page.locator('.printing')).toHaveCount(0, { timeout: 15000 })
  return errors
}

for (const width of [320, 361, 375, 390, 601, 620, 650, 700, 744, 768, 820, 834, 899, 900]) {
  const min = width < 700 ? 2 : 5 // phones and split screens are tight, but the label stays inside
  test(`bookings: every tile label fits inside its tile at ${width} px`, async ({ page }) => {
    await open(page, '/bokningar', { name: String(width), width, height: 1024 })
    const tiles = page.locator('.bookings-stats .stat-tile')
    const tooWide = () => tiles.evaluateAll((els, min) => els.map((tile) => {
      const label = tile.querySelector('.stat-tile-label')!
      const text = document.createRange()
      text.selectNodeContents(label)
      const t = text.getBoundingClientRect()
      const box = tile.getBoundingClientRect()
      return { label: label.textContent, left: Math.round(t.left - box.left), right: Math.round(box.right - t.right) }
    }).filter((r) => r.left < min || r.right < min), min)
    await expect(tiles).toHaveCount(4)
    await expect(tiles.first()).toContainText('Kommer')
    await expect.poll(tooWide, `today: the label keeps at least ${min} px to both edges`).toEqual([])
    // Another day has other labels, and "Bokningar" is the longest of them.
    await page.getByRole('button', { name: 'Nästa dag' }).click()
    await expect(tiles.first()).toContainText('Bokningar')
    await expect(tiles).toHaveCount(4)
    await expect.poll(tooWide, `tomorrow: the label keeps at least ${min} px to both edges`).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(width)
  })
}

for (const size of SIZES) {
  test.describe(`flows ${size.name}`, () => {
    test(`bookings: change the party size and the booking stays in the list ${size.name}`, async ({ page }) => {
      const errors = await open(page, '/bokningar', size)
      const listRow = page.locator('tr.booking-row').filter({ hasText: 'Sara Ek' })
      await expect(listRow).toHaveCount(1)
      await expect(listRow.locator('.bk-pers')).toHaveText('6')
      // The guest cell, not the row centre: at 1280 the centre is the table link (it opens the table map).
      await listRow.locator('.bk-guest').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('6 pers')
      await dialog.getByRole('button', { name: 'Ändra', exact: true }).click()
      await dialog.getByLabel('Antal personer').fill('8')
      await dialog.getByRole('button', { name: 'Spara', exact: true }).click()
      await expect(dialog).toContainText('8 pers')
      // The guest got no message (mock): the staff confirm they told them.
      await expect(dialog.getByRole('region', { name: 'Säg till gästen' })).toContainText('8 personer')
      await dialog.getByRole('button', { name: 'Klart', exact: true }).click()
      await dialog.getByRole('button', { name: 'Stäng', exact: true }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      // Still listed on the same day, and the list row itself shows the new party size.
      await expect(listRow).toHaveCount(1)
      await expect(listRow.locator('.bk-pers')).toHaveText('8')
      expect(errors).toEqual([])
    })

    test(`bookings: arrival is kept on the mock day and the badge follows ${size.name}`, async ({ page }) => {
      const errors = await open(page, '/bokningar', size)
      await page.getByText('Erik Holm', { exact: true }).first().click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('.status-badge')).toHaveText('Bokad')
      await dialog.getByRole('button', { name: 'Anlänt', exact: true }).click()
      await expect(dialog.locator('.status-badge')).toHaveText('Anlänt')
      expect(errors).toEqual([])
    })

    test(`bookings: a write the mock cannot do fails in place ${size.name}`, async ({ page }) => {
      const errors = await open(page, '/bokningar', size)
      // Nora Lund waits for a card: resending the card link needs the API.
      await page.getByText('Nora Lund', { exact: true }).first().click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('.status-badge')).toHaveText('Väntar på kort')
      await dialog.getByRole('button', { name: 'Skicka länken igen', exact: true }).click()
      await expect(dialog.getByText(/mockdata/)).toBeVisible()
      // Nothing changed: the dialog stays open on the same booking and status.
      await expect(dialog.locator('.status-badge')).toHaveText('Väntar på kort')
      expect(errors).toEqual([])
    })

    test(`orders: partial refund shows on the order ${size.name}`, async ({ page }) => {
      const errors = await open(page, '/bestallningar?vy=ordrar', size)
      const card = page.locator('article.order-card').filter({ hasText: '#12' }).filter({ hasText: 'Åsa Öberg' })
      await expect(card).toHaveCount(1)
      await card.getByRole('button', { name: 'Återbetala', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Kvar att återbetala 460 kr')
      await dialog.getByLabel('Belopp (kr)').fill('100')
      await dialog.getByRole('button', { name: 'Återbetala 100 kr' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(card.getByText(/Delvis återbetald 100 kr/)).toBeVisible()
      expect(errors).toEqual([])
    })

    test(`catering: open a request and build the offer from the menu ${size.name}`, async ({ page }) => {
      const errors = await open(page, '/catering', size)
      await page.getByRole('link', { name: /Öppna.*Berg/ }).first().click()
      await expect(page.getByText('Erik Berg').first()).toBeVisible()
      // The company shows with its org number, never an empty "()" after the name.
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Berg & Co')
      await expect(page.getByText('Berg & Co (559911-2233)', { exact: true })).toBeVisible()
      await expect(page.getByText('Berg & Co ()')).toHaveCount(0)
      // A sent offer is closed until Ändra offerten; unchanged it cannot go again, adding a dish raises the total.
      await page.getByRole('button', { name: 'Ändra offerten' }).click()
      const next = page.getByRole('button', { name: 'Nästa: signera' })
      await expect(next).toBeDisabled()
      const total = page.locator('main').getByText(/Totalt inkl\. moms/).first()
      await expect(total).toBeVisible()
      const before = await page.getByText(/^\d[\d\s]* kr$/).count()
      await pick(page.getByRole('combobox', { name: 'Lägg till från cateringmenyn' }), { index: 1 })
      await expect(page.getByText(/^\d[\d\s]* kr$/)).not.toHaveCount(before)
      await expect(next).toBeEnabled()
      expect(errors).toEqual([])
    })

    test(`marketing: off on the mock plan, hidden in the menu and a direct link goes to Översikt ${size.name}`, async ({ page }) => {
      const errors = await open(page, '/marknadsforing', size)
      // Pages outside the plan redirect to Översikt (RoleGate, shared/plan.ts) and have no menu entry.
      await expect(page).toHaveURL(/\/$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Översikt' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Marknadsföring' })).toHaveCount(0)
      expect(errors).toEqual([])
    })
  })
}
