import { expect, type Locator, type Page } from '@playwright/test'
import { env } from './env'

/**
 * Types a password. fill() would write the value into the test report as the
 * step's name (`Fill "..."`); evaluate() shows no arguments there.
 */
export async function fillPassword(field: Locator, value: string) {
  await field.evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

/** Restaurant admin sign-in (owner or staff). */
export async function adminLogin(page: Page, email?: string, password?: string) {
  await page.goto('/logga-in')
  await page.getByLabel('E-post').fill(email ?? env('E2E_OWNER_EMAIL'))
  await fillPassword(page.getByLabel('Lösenord'), password ?? env('E2E_OWNER_PASSWORD'))
  await page.getByRole('button', { name: 'Logga in' }).click()
  await expect(page).not.toHaveURL(/logga-in/, { timeout: 30000 })
  // The welcome tour opens on every new browser until skipped there.
  const skip = page.getByRole('button', { name: 'Hoppa över' })
  if (await skip.waitFor({ timeout: 6000 }).then(() => true, () => false)) await skip.click()
}
