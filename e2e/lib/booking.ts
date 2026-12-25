import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ready } from './ui'

/**
 * Ny bokning (Bokningar): bordskartan. Öppnar sidan från Bokningar, fyller
 * datum och antal och väljer en ledig tid; det minsta bordet som rymmer
 * sällskapet väljs då. Drop-in har bara antal (bordet väljs direkt).
 * Returnerar sidan med gästformuläret ifyllbart.
 */
export async function openNewBooking(
  page: Page,
  { walkIn = false, size = '2', date, timeIndex = 0 }: { walkIn?: boolean; size?: string; date?: string; timeIndex?: number } = {},
) {
  await page.getByRole('button', { name: 'Ny bokning' }).first().click()
  await expect(page).toHaveURL(/\/bokningar\/ny/)
  await ready(page, 'Ny bokning')
  if (walkIn) {
    await page.getByRole('radio', { name: 'Drop-in' }).click()
    await page.getByRole('radiogroup', { name: 'Antal personer' }).getByRole('radio', { name: size, exact: true }).click()
    await expect(page.getByRole('button', { name: /^Placera vid bord \d/ })).toBeVisible({ timeout: 30000 })
    return
  }
  await page.getByLabel('Antal personer').fill(size)
  if (date) {
    await page.getByLabel('Datum').fill(date)
    await page.getByLabel('Datum').press('Tab')
  }
  const times = page.getByRole('radiogroup', { name: 'Tid' }).getByRole('radio')
  await expect(times.first()).toBeVisible({ timeout: 30000 })
  const n = await times.count()
  await times.nth(Math.min(timeIndex, n - 1)).click()
}

/** Bokningen sparades: tillbaka i Bokningar. */
export async function bookedBack(page: Page) {
  await expect(page).toHaveURL(/\/bokningar$/, { timeout: 20000 })
}
