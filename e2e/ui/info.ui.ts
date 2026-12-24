import { test, expect, type Page } from '@playwright/test'
import { setTheme, STABLE_CSS } from '../lib/ui-audit'

/**
 * Every (i) in admin: the box must be readable, not just "in the document".
 * A point check (elementFromPoint) finds a box that a card, a torn ticket edge
 * or a bar cuts off or covers, which its position alone does not show.
 */
const SIZES = [
  { name: 'iphone-se', width: 375, height: 667, x: true },
  { name: 'iphone-pro-max', width: 440, height: 956 },
  { name: 'iphone-landscape', width: 852, height: 393 },
  { name: 'ipad', width: 834, height: 1194 },
  { name: 'laptop', width: 1440, height: 900, x: true },
  { name: 'monitor', width: 2560, height: 1440 },
]
const PAGES = ['/', '/bokningar', '/statistik', '/meny', '/marknadsforing', '/installningar', '/catering', '/personal']

async function problems(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('.info-tooltip-panel')
    if (!panel) return ['no box']
    const out: string[] = []
    const r = panel.getBoundingClientRect()
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) out.push(`outside the window: ${JSON.stringify(r)}`)
    if (r.width < 80 || r.height < 30) out.push(`too small: ${r.width} x ${r.height}`)
    for (const [fx, fy] of [[0.06, 0.3], [0.5, 0.06], [0.5, 0.5], [0.5, 0.94], [0.94, 0.7]]) {
      const el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy)
      if (!el || !panel.contains(el)) out.push(`covered or cut off at ${fx},${fy} by ${el?.className ?? 'nothing'}`)
    }
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
    const lum = (c: number[]) => {
      const [a, b, d] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * a + 0.7152 * b + 0.0722 * d
    }
    const bg = rgb(getComputedStyle(panel).backgroundColor)
    if (bg.length > 3 && bg[3] < 1) out.push('see-through background')
    const ink = rgb(getComputedStyle(panel.querySelector('.info-tooltip-body')!).color)
    const [hi, lo] = [lum(bg), lum(ink)].sort((a, b) => b - a)
    const ratio = (hi + 0.05) / (lo + 0.05)
    if (ratio < 7) out.push(`contrast ${ratio.toFixed(1)}`)
    return out
  })
}

for (const vp of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`every (i) is readable ${vp.name} ${theme}${vp.x ? ' @x' : ''}`, async ({ page }, info) => {
      test.slow()
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await setTheme(page, theme)
      await page.addInitScript(() => sessionStorage.setItem('admin-mock-session', 'test@test.se'))
      const found: string[] = []
      let opened = 0
      for (const path of PAGES) {
        await page.goto(path)
        await page.waitForSelector('.admin-shell', { timeout: 20000 })
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.addStyleTag({ content: STABLE_CSS })
        const skip = page.locator('.guide-skip')
        if (await skip.isVisible().catch(() => false)) await skip.click()
        const triggers = page.locator('.info-tooltip-trigger:visible')
        const n = Math.min(await triggers.count(), 10)
        for (let i = 0; i < n; i++) {
          const t = triggers.nth(i)
          const name = `${path} ${await t.getAttribute('aria-label')}`
          await t.evaluate((el) => el.scrollIntoView({ block: 'center' }))
          await t.click()
          await expect(page.locator('.info-tooltip-panel'), name).toBeVisible()
          await page.waitForTimeout(60)
          found.push(...(await problems(page)).map((p) => `${name}: ${p}`))
          if (i === 1) await page.screenshot({ path: info.outputPath(`info${path.replace('/', '-')}.png`) })
          opened++
          await page.keyboard.press('Escape')
          await expect(page.locator('.info-tooltip-panel')).toHaveCount(0)
        }
      }
      expect(found).toEqual([])
      expect(opened).toBeGreaterThan(5)
    })
  }
}
