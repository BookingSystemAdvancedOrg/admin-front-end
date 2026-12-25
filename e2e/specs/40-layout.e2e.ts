import { test, expect } from '@playwright/test'
import { watch } from '../lib/watch'
import { ready } from '../lib/ui'

/** Draws 4 square tables with the tool (each lands on a free spot; the first is set to
 * 2 seats) and publishes the layout. Bookings use it. */
test.describe('Admin: Layout', () => {
  test('draw tables, publish, no QR codes', async ({ page }, info) => {
    const w = watch(page)
    await page.goto('/layout')
    await ready(page, 'Layout')
    await page.getByRole('button', { name: '2D', exact: true }).click()
    await page.waitForTimeout(2000)
    const tables = page.locator('.floor-scene .table-el')
    const overlapping = page.locator('.floor-scene .table-el.overlap')
    if ((await overlapping.count()) > 0 || (await tables.count()) < 4) {
      // Tables on top of each other can no longer be published (layouts drawn
      // before that check had them): start the floor over.
      if (await tables.count()) {
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('Delete')
        await expect(tables).toHaveCount(0)
      }
      for (let i = 0; i < 4; i++) {
        // A click on the tool puts the table on the nearest free spot.
        await page.getByRole('button', { name: /^Fyrkant/ }).click()
        await page.waitForTimeout(300)
        if (i === 0) {
          // first table: 2 seats (for the "party too big" test)
          const seats = page.locator('.seats-stepper').first()
          await expect(seats).toBeVisible()
          for (let k = 0; k < 6 && Number(await seats.locator('span').textContent()) > 2; k++) {
            await seats.getByRole('button', { name: '-' }).click()
          }
        }
      }
      await expect(tables).toHaveCount(4)
    }
    await expect(overlapping, 'new tables never land on top of each other').toHaveCount(0)
    await page.screenshot({ path: info.outputPath('drawn.png') })
    await page.getByRole('button', { name: 'Publicera layout' }).click()
    const confirm = page.getByRole('dialog').getByRole('button', { name: /Publicera/ })
    if (await confirm.isVisible({ timeout: 3000 }).catch(() => false)) await confirm.click()
    const done = page.getByText(/Publicerad och aktiverad|Publicerad som version|är publicerad men/).first()
    await expect(done).toBeVisible({ timeout: 30000 })
    const text = (await done.textContent()) ?? ''
    info.annotations.push({ type: 'publish result', description: text })
    // The first publish applies at once; a later one takes over on a date the page names, after
    // the bookings that exist. While a switch is already booked, or bookings sit on tables that
    // are gone, the version is published but not in use, and the page says so and why.
    expect(text).toMatch(new RegExp([
      /Publicerad och aktiverad som version \d+ - gäller nu/,
      /Publicerad som version \d+\. Den tar över \d{1,2} \p{L}+ \d{4}/u,
      /Version \d+ är publicerad men gäller inte än, för .+ tar redan över/,
      /Version \d+ är publicerad men inte aktiverad: En annan version väntar redan på att ta över/,
      /Version \d+ är publicerad men inte aktiverad: Det finns bokningar på bord som inte finns i den nya layouten/,
    ].map((r) => r.source).join('|'), 'u'))
    // QR-beställning vid bordet är borttagen (2026-11-17): ingen QR-knapp i layouten.
    await expect(page.getByRole('button', { name: 'QR-koder' })).toHaveCount(0)
    await w.attach(info)
  })

  test('Kassa is gone from the layout editor', async ({ page }) => {
    await page.goto('/layout')
    await ready(page, 'Layout')
    await expect.soft(page.getByRole('button', { name: /kassa/i }), 'no "Placera kassan / Kassa" tool').toHaveCount(0)
  })
})
