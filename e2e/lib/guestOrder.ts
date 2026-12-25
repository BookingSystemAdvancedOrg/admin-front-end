import { expect, type Browser, type Page } from '@playwright/test'
import { mail } from './data'
import { optEnv } from './env'

/** The restaurant the pickup orders go to, and the guest site on localhost. */
export const SLUG = optEnv('E2E_ORDER_SLUG') ?? 'test-pizza'
export const GUEST = optEnv('E2E_GUEST_LOCAL_URL') ?? 'http://localhost:7181'

export async function guestPage(browser: Browser) {
  const ctx = await browser.newContext({ locale: 'sv-SE', timezoneId: 'Europe/Stockholm', viewport: { width: 1280, height: 900 } })
  return ctx.newPage()
}

export async function payWithTestCard(page: Page) {
  const frame = page.frameLocator('iframe[title*="Secure payment"], iframe[name^="__privateStripeFrame"]').first()
  // Stripe decides which method is first: with Klarna or Swish on top, the card is a tab to press.
  const number = frame.locator('input[name=number]')
  const tab = frame.getByRole('button', { name: /^(Kort|Card)$/ }).or(frame.getByRole('tab', { name: /^(Kort|Card)$/ })).first()
  await expect(number.or(tab).first()).toBeVisible({ timeout: 30000 })
  if (!(await number.isVisible())) await tab.click()
  await expect(number).toBeVisible({ timeout: 30000 })
  await frame.locator('input[name=number]').fill('4242424242424242')
  await frame.locator('input[name=expiry]').fill('12 / 34')
  await frame.locator('input[name=cvc]').fill('123')
  const zip = frame.locator('input[name=postalCode]')
  if (await zip.isVisible().catch(() => false)) await zip.fill('11122')
}

/** The checkout's one button, whatever the step. */
export const cta = (page: Page) => page.locator('.checkout-cta button, button.checkout-next').first()

type Extra = { email?: string; giftCode?: string }

/** From the cart to the last press before the payment. */
export async function fillCheckout(page: Page, name: string, phone = '070-174 06 05', { email, giftCode }: Extra = {}) {
  await cta(page).click() // cart -> who
  await page.getByLabel('Namn').fill(name)
  await page.locator('.booking-field', { hasText: 'Mobilnummer' }).locator('input').last().fill(phone)
  await cta(page).click() // -> receipt
  await page.getByLabel('E-post').fill(email ?? mail('order'))
  await page.getByLabel('Allergier eller önskemål').fill('E2E: jordnötsallergi, inga nötter')
  await cta(page).click() // -> confirm
  await page.getByRole('checkbox', { name: /Jag förstår att beställningen/ }).check()
  if (giftCode) {
    await page.getByRole('button', { name: 'Har du ett presentkort?' }).click()
    await page.getByLabel('Presentkortskod').fill(giftCode)
  }
  await page.waitForTimeout(2500) // turnstile (Cloudflare's always-pass dev key)
}

export async function checkout(page: Page, name: string, phone?: string, extra?: Extra) {
  await fillCheckout(page, name, phone, extra)
  await cta(page).click() // -> payment
  await payWithTestCard(page)
  await cta(page).click() // pay
  await expect(page).toHaveURL(/\/bestallning\//, { timeout: 60000 })
}
