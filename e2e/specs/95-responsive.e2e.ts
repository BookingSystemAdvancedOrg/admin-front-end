import { test, expect } from '@playwright/test'
import { watch } from '../lib/watch'
import { ready } from '../lib/ui'
import { openNewBooking } from '../lib/booking'

/** Phone 375/393 and tablet 768 in Chromium; the iphone project runs these in WebKit (Safari). */
const PAGES: [string, RegExp][] = [['/', /Översikt/], ['/bokningar', /Bokningar/], ['/bestallningar', /Beställningar/], ['/meny', /Meny/], ['/layout', /Layout/], ['/statistik', /Statistik/], ['/installningar', /Inställningar/], ['/personal', /Personal/]]
const WIDTHS = test.info === undefined ? [] : [375, 393, 768]

for (const width of [375, 393, 768]) {
  test.describe(`Admin at ${width}px @mobile`, () => {
    test.use({ viewport: { width, height: width === 768 ? 1024 : 812 } })
    for (const [path, h] of PAGES) {
      test(`${path} fits the screen @mobile`, async ({ page }, info) => {
        test.skip(info.project.name === 'iphone' && width !== 393, 'iPhone runs at 393 only')
        const w = watch(page)
        await page.goto(path)
        await ready(page, h)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        await page.screenshot({ path: info.outputPath(`${width}${path.replace(/\W/g, '_')}.png`) })
        info.annotations.push({ type: 'overflow px', description: String(overflow) })
        expect.soft(overflow, 'no horizontal scroll').toBeLessThanOrEqual(2)
        const pageErrors = w.consoleErrors.filter((e) => e.startsWith('pageerror'))
        expect.soft(pageErrors, pageErrors.join('\n')).toEqual([])
      })
    }
    test('menu drawer opens and navigates @mobile', async ({ page }, info) => {
      test.skip(width === 768 && info.project.name !== 'chromium', 'tablet once')
      await page.goto('/')
      await ready(page, 'Översikt')
      const burger = page.getByRole('button', { name: /meny|Öppna menyn|Menu|^Mer$/i }).first()
      if (await burger.isVisible().catch(() => false)) await burger.click()
      await page.getByRole('link', { name: 'Bokningar' }).first().click()
      await ready(page, 'Bokningar')
    })
    test('new booking page is usable @mobile', async ({ page }, info) => {
      await page.goto('/bokningar')
      await ready(page, 'Bokningar')
      await openNewBooking(page)
      const form = page.locator('.floor-booking-panel')
      await expect(form).toBeVisible()
      const box = await form.boundingBox()
      await page.screenshot({ path: info.outputPath(`${width}-new-booking.png`) })
      expect.soft(box!.width, 'form fits the width').toBeLessThanOrEqual(width + 1)
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(width + 1)
      await page.getByRole('link', { name: 'Tillbaka' }).click()
      await ready(page, 'Bokningar')
    })
  })
}
void WIDTHS
