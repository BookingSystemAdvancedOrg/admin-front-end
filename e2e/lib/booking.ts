import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ready } from './ui'

/**
 * Ny bokning (Bokningar): bordskartan. Öppnar sidan från Bokningar, fyller
 * datum och antal, trycker på det första lediga bordet som rymmer sällskapet
 * och väljer en ledig tid. Returnerar sidan med gästformuläret öppet.
 */
export async function openNewBooking(
  page: Page,
  { walkIn = false, size = '2', date, timeIndex = 0 }: { walkIn?: boolean; size?: string; date?: string; timeIndex?: number } = {},
) {
  await page.getByRole('button', { name: 'Ny bokning' }).first().click()
  await expect(page).toHaveURL(/\/bokningar\/ny/)
  await ready(page, 'Ny bokning')
  if (walkIn) await page.getByRole('radio', { name: 'Drop-in' }).click()
  await page.getByLabel('Antal personer').fill(size)
  if (date && !walkIn) {
    await page.getByLabel('Datum').fill(date)
    await page.getByLabel('Datum').press('Tab')
  }
  // Ett ledigt bord som rymmer sällskapet (inte "för litet", inte "fullbokat").
  const free = page.getByRole('button', { name: /^Bord .*\d+ lediga tider$/ }).first()
  await expect(free).toBeVisible({ timeout: 30000 })
  await free.click()
  const times = page.getByRole('radiogroup', { name: 'Tid' }).getByRole('radio')
  await expect(times.first()).toBeVisible()
  const n = await times.count()
  await times.nth(Math.min(timeIndex, n - 1)).click()
}

/** Bokningen sparades: tillbaka i Bokningar. */
export async function bookedBack(page: Page) {
  await expect(page).toHaveURL(/\/bokningar$/, { timeout: 20000 })
}
