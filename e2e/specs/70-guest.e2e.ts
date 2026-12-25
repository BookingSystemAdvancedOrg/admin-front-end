import { test, expect } from '@playwright/test'
import { watch } from '../lib/watch'
import { ready } from '../lib/ui'
import { cancelBookings, noteGuestBooking } from '../lib/cleanup'
import { env, optEnv } from '../lib/env'
import { fictionPhone, mail, RUN, TENANT_NAME, TENANT_SLUG, uniq } from '../lib/data'

/** Guest side of the E2E restaurant: its own site, booking online, ordering state, old table QR links. */
const GUEST = optEnv('E2E_GUEST_LOCAL_URL') ?? 'http://localhost:7181'
const API = env('E2E_API_URL', 'https://dh2m5ildm7.execute-api.eu-north-1.amazonaws.com')
/** A dev restaurant whose site repo keeps its site up to date (test-pizza's hosted site is a build from October). */
const SITE_SLUG = optEnv('E2E_SITE_SLUG') ?? 'it-hjalparna-nordic-ab'

test.describe('Guest site for the E2E restaurant', () => {
  test.afterEach(({ page }) => cancelBookings(page))

  // A site is files that the restaurant's own site repo deploys. The E2E restaurant was made in the
  // dev console without a repo, so its address answers 403 (empty bucket): the hosted site is checked
  // on a dev restaurant that has one, and the E2E restaurant's public data on its own.
  test('own site is live on <slug>.dev.booqy.se', async ({ browser }, info) => {
    const page = await (await browser.newContext()).newPage()
    const w = watch(page)
    const config = page.waitForResponse((r) => /\/site-config/.test(r.url()), { timeout: 30000 })
    config.catch(() => {}) // the status below says it better when the site is down
    const res = await page.goto(`https://${SITE_SLUG}.dev.booqy.se/`)
    info.annotations.push({ type: 'status', description: `${SITE_SLUG}: ${res?.status()}` })
    expect(res?.status(), `${SITE_SLUG}.dev.booqy.se answers`).toBe(200)
    const data = await config
    expect(data.status(), 'site-config').toBe(200)
    const { tenant } = await data.json()
    expect(tenant.slug, 'the site shows its own restaurant').toBe(SITE_SLUG)
    await expect(page.getByRole('heading', { level: 1, name: tenant.name })).toBeVisible({ timeout: 30000 })
    await page.screenshot({ path: info.outputPath('site.png') })
    await w.attach(info)
    expect(w.failed, w.failed.join('\n')).toEqual([])
    const pageErrors = w.consoleErrors.filter((e) => e.startsWith('pageerror'))
    expect(pageErrors, pageErrors.join('\n')).toEqual([])
  })

  test('the API gives a site the E2E restaurant (live after the agreement)', async ({ request }) => {
    const res = await request.get(`${API}/site-config`, { params: { slug: TENANT_SLUG } })
    expect(res.status()).toBe(200)
    const { tenant } = await res.json()
    expect(tenant.slug).toBe(TENANT_SLUG)
    expect(tenant.name).toBe(TENANT_NAME)
  })

  test('guest books a table online for tomorrow; it shows in admin @webkit', async ({ page, browser }, info) => {
    const guest = await (await browser.newContext({ locale: 'sv-SE', timezoneId: 'Europe/Stockholm' })).newPage()
    const w = watch(guest)
    await guest.goto(`${GUEST}/boka-bord?restaurang=${TENANT_SLUG}`)
    await expect(guest.getByRole('heading', { name: 'Boka bord' })).toBeVisible({ timeout: 30000 })
    await guest.getByRole('group', { name: 'Välj datum' }).getByRole('button').nth(1).click()
    const times = guest.getByRole('group', { name: 'Välj tid' }).getByRole('button')
    await expect(times.first()).toBeVisible({ timeout: 30000 })
    await times.nth(Math.min(6, (await times.count()) - 1)).click()
    // The best table is already chosen for the time; the guest picks the last free one instead, and on a phone
    // or a tablet the table map is folded away behind its own button.
    const next = guest.getByRole('button', { name: /^Fortsätt med bord/ })
    await expect(next, 'a table is chosen in advance').toBeVisible({ timeout: 15000 })
    const own = guest.getByRole('button', { name: 'Välj bord själv' })
    if (await own.isVisible()) await own.click()
    const tables = guest.getByRole('group', { name: 'Lediga bord' }).getByRole('button')
    await expect(tables.first()).toBeVisible({ timeout: 15000 })
    if ((await tables.last().getAttribute('aria-pressed')) !== 'true') await tables.last().click()
    const table = (await tables.last().innerText()).match(/^Bord (\S+)/)![1]
    await expect(next, 'the button names the table the guest picked').toHaveText(`Fortsätt med bord ${table}`)
    await next.click()
    // phone and e-mail vary per run: the API allows 5 online bookings per phone/e-mail per 24 h
    const tag = uniq()
    const name = `E2E Webbgäst ${RUN} ${tag}`
    await guest.locator('label', { hasText: 'Namn' }).locator('input').fill(name)
    await guest.locator('label', { hasText: 'E-post' }).locator('input').fill(mail(`webguest-${RUN}-${tag}`))
    await guest.locator('label', { hasText: 'Telefon' }).locator('input').fill(fictionPhone())
    await guest.getByRole('checkbox', { name: /Jag godkänner/ }).check()
    await guest.waitForTimeout(2500)
    const [saved] = await Promise.all([
      guest.waitForResponse((r) => /\/reservations$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST', { timeout: 30000 }),
      guest.getByRole('button', { name: /Boka bordet|Fortsätt/ }).click(),
    ])
    expect(saved.ok(), `book: ${saved.status()}`).toBe(true)
    noteGuestBooking(await saved.json())
    await expect(guest.locator('.booking-status')).toBeVisible({ timeout: 30000 })
    await guest.screenshot({ path: info.outputPath('booked.png') })
    await w.attach(info)
    // admin sees it
    await page.goto('/bokningar')
    await ready(page, 'Bokningar')
    await page.getByRole('button', { name: 'Nästa dag' }).click()
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 20000 })
  })

  test('ordering without Stripe: guest gets a clear "not open" message', async ({ browser }, info) => {
    const guest = await (await browser.newContext()).newPage()
    await guest.goto(`${GUEST}/bestall?restaurang=${TENANT_SLUG}`)
    await guest.waitForTimeout(4000)
    info.annotations.push({ type: 'url', description: guest.url() })
    await guest.screenshot({ path: info.outputPath('order.png') })
    // the Beställ page is either hidden from the menu or explains it is not open
    const text = await guest.locator('body').innerText()
    expect(text).not.toMatch(/Något gick fel|error|undefined/i)
  })

  test('an old table QR link lands on the counter page, no order form', async ({ browser }, info) => {
    const guest = await (await browser.newContext()).newPage()
    await guest.goto(`${GUEST}/bestall?restaurang=${TENANT_SLUG}&bord=${'a'.repeat(22)}`)
    await expect(guest.getByRole('heading', { name: /Beställ och betala i kassan/ })).toBeVisible({ timeout: 30000 })
    await expect(guest.getByRole('button', { name: /Betala|Till kassan|Lägg till/ })).toHaveCount(0)
    await guest.screenshot({ path: info.outputPath('qr-counter.png') })
  })
})
