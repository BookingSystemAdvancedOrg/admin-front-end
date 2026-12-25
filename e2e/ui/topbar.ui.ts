import { test, expect } from '@playwright/test'
import { setTheme } from '../lib/ui-audit'

const PATHS = ['/', '/statistik', '/bokningar', '/bestallningar', '/meny', '/cateringkalkyl', '/catering', '/personal', '/personalliggare', '/telefon', '/layout', '/kunder', '/presentkort', '/evenemang', '/marknadsforing', '/installningar', '/hjalp', '/avtal']

/**
 * The page header between phone and desktop, where the title shares its row
 * with the tools: no word of a title is split and nothing lies on top of
 * anything else. 601 is the first width with the sidebar, 744 an iPad mini.
 */
for (const width of [601, 744, 834, 1100]) {
  test(`header ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await setTheme(page, 'light')
    await page.addInitScript(() => sessionStorage.setItem('admin-mock-session', 'test@test.se'))
    for (const path of PATHS) {
      await page.goto(path)
      await expect(page.locator('.admin-topbar h1')).toBeVisible({ timeout: 20000 })
      const found = await page.evaluate(() => {
        const bar = document.querySelector('.admin-topbar')!
        const h1 = bar.querySelector('h1')!
        const text = document.createRange()
        text.selectNodeContents(h1)
        const words = (h1.textContent ?? '').trim().split(/\s+/).length
        const lines = Math.round(text.getBoundingClientRect().height / parseFloat(getComputedStyle(h1).lineHeight))
        // A word longer than the whole header may be hyphenated on its own row.
        const style = getComputedStyle(bar)
        const room = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        const out = lines > words && h1.getBoundingClientRect().width < room - 2 ? [`title on ${lines} lines`] : []
        const parts = [...bar.querySelectorAll('h1, p, .admin-topbar-date, .admin-topbar-tools, .admin-topbar-actions > *')].map((e) => {
          const r = document.createRange()
          r.selectNodeContents(e)
          return { name: e.className || e.tagName, r: e.matches('h1, p, .admin-topbar-date') ? r.getBoundingClientRect() : e.getBoundingClientRect() }
        })
        parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => {
          if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 2 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 3) out.push(`${a.name} on ${b.name}`)
        }))
        return out
      })
      expect.soft(found, `${path} ${width}`).toEqual([])
    }
  })
}
