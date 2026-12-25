import { expect, type Locator, type Page } from '@playwright/test'

/** Wait until the admin page has rendered its heading and no loading receipt is left. */
export async function ready(page: Page, heading?: string | RegExp) {
  if (heading) await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30000 })
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
  await expect(page.locator('.printing, [aria-busy=true]')).toHaveCount(0, { timeout: 30000 }).catch(() => {})
}

/** A toast, status or alert containing the text. */
export const notice = (page: Page, text: string | RegExp) =>
  page.locator('[role=status], [role=alert], .toast').filter({ hasText: text }).first()

/**
 * Beställningar opens on Bord (the table map) when the restaurant has
 * ordering; the paid pickup orders are under the tab Beställningar.
 */
export async function openOrderList(page: Page) {
  await page.goto('/bestallningar')
  await ready(page, 'Beställningar')
  await page.getByRole('tablist', { name: 'Vy' }).getByRole('tab', { name: /^Beställningar/ }).click()
  await expect(page.locator('.orders-board')).toBeVisible({ timeout: 20000 })
}

/**
 * A row action: beside the row when there is room, else behind the row's menu
 * button. That menu closes when the page scrolls, so it is opened again then.
 */
export async function rowAction(page: Page, row: Locator, name: string) {
  const inline = row.getByRole('button', { name, exact: true })
  const inMenu = page.locator('.row-menu-list').getByRole('button', { name, exact: true })
  await expect(async () => {
    if (!(await inline.or(inMenu).first().isVisible())) await row.locator('.row-menu-toggle').click({ timeout: 3000 })
    await inline.or(inMenu).first().click({ timeout: 3000 })
  }).toPass({ timeout: 20000 })
}
