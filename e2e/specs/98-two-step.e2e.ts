import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { mail } from '../lib/data'
import { env, optEnv } from '../lib/env'
import { fillPassword } from '../lib/login'
import { nextTotp, wrongTotp } from '../lib/totp'

// Passwords and codes are typed here: no trace or screenshot is kept.
test.use({ trace: 'off', screenshot: 'off', storageState: { cookies: [], origins: [] } })

const email = mail('staff')
const password = () => env('E2E_STAFF_PASSWORD')
/** The key while two-step login is on, only in memory. */
let secret = ''

async function signIn(page: Page) {
  await page.goto('/logga-in')
  await page.getByLabel('E-post').fill(email)
  await fillPassword(page.getByLabel('Lösenord'), password())
  await page.getByRole('button', { name: 'Logga in' }).click()
}

async function answer(page: Page, code: string) {
  await page.getByLabel('Kod').fill(code)
  await page.getByRole('button', { name: 'Logga in' }).click()
}

async function turnOff(request: APIRequestContext) {
  const post = async (path: string, data: object, token?: string) => {
    const res = await request.post(`/api/auth/${path}`, {
      data, headers: { 'X-Booqy-Session': 'cookie', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
    expect(res.ok(), `${path} answered ${res.status()}`).toBe(true)
    return res.json()
  }
  const login = await post('login', { username: email, password: password() })
  if (login.status === 'authenticated') return
  const signedIn = await post('challenge', {
    challengeName: login.challengeName, session: login.session, username: login.challengeUsername,
    responses: { SOFTWARE_TOKEN_MFA_CODE: await nextTotp(secret) },
  })
  await post('mfa/off', { password: password(), code: await nextTotp(secret) }, signedIn.authenticationResult.AccessToken)
}

// Also after a failure: the account must never stay behind a key nobody has.
// Should this fail too, reset it in Booqy Console (Users, Reset two-step login).
test.afterEach(async ({ request }) => {
  test.setTimeout(240_000)
  if (secret) await turnOff(request)
  secret = ''
})

test('two-step login: on, wrong, right and used code, off (staff, real Cognito)', async ({ page, browser, baseURL }) => {
  test.skip(!optEnv('E2E_STAFF_PASSWORD'), 'E2E_STAFF_PASSWORD not set')
  test.setTimeout(300_000)

  await signIn(page)
  await expect(page).not.toHaveURL(/logga-in/, { timeout: 30_000 })
  const skip = page.getByRole('button', { name: 'Hoppa över' })
  if (await skip.waitFor({ timeout: 6000 }).then(() => true, () => false)) await skip.click()
  await page.goto('/konto')
  const onOff = page.getByRole('switch', { name: 'Tvåstegsinloggning' })
  await expect(onOff).toHaveAttribute('aria-checked', 'false')

  await onOff.click()
  const dialog = page.getByRole('dialog')
  const key = (await dialog.locator('.two-step-key code').innerText()).replace(/\s/g, '')
  await dialog.getByLabel('Kod från appen').fill(await nextTotp(key))
  await fillPassword(dialog.getByLabel('Lösenord'), password())
  secret = key
  await dialog.getByRole('button', { name: 'Slå på' }).click()
  await expect(onOff).toHaveAttribute('aria-checked', 'true')

  // Another browser: the password alone is not enough, a code works once.
  const context = await browser.newContext({ baseURL, locale: 'sv-SE' })
  const other = await context.newPage()
  const asked = other.waitForResponse(/\/auth\/login$/)
  await signIn(other)
  // The code step refuses an email as username: Cognito must name the user by id.
  expect((await (await asked).json()).challengeUsername).toMatch(/^[0-9a-f-]{36}$/)
  await answer(other, wrongTotp(secret))
  await expect(other.getByText('Koden stämmer inte. Skriv den som syns i appen nu.')).toBeVisible()
  const code = await nextTotp(secret)
  await answer(other, code)
  await expect(other).not.toHaveURL(/logga-in/, { timeout: 30_000 })
  await other.reload()
  await expect(other.locator('.admin-sidebar, nav').first()).toBeVisible()
  await expect(other).not.toHaveURL(/logga-in/)
  const stored = await other.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))
  // Booleans, so a failure never prints the value.
  expect([secret, code, password()].some((value) => stored.includes(value)), 'nothing secret in browser storage').toBe(false)
  await context.clearCookies()
  await signIn(other)
  await answer(other, code)
  await expect(other.getByText('Koden är redan använd. Vänta på nästa kod i appen.')).toBeVisible()
  await context.close()

  await onOff.click()
  await fillPassword(dialog.getByLabel('Lösenord'), password())
  await dialog.getByLabel('Kod från appen').fill(await nextTotp(secret))
  await dialog.getByRole('button', { name: 'Stäng av' }).click()
  await expect(onOff).toHaveAttribute('aria-checked', 'false')
  secret = ''

  await page.context().clearCookies()
  await signIn(page)
  await expect(page).not.toHaveURL(/logga-in/, { timeout: 30_000 })
})
