import { test, expect, type Locator, type Page } from '@playwright/test'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { Api, stockholmDate } from '../lib/api'
import { RUN, fictionPhone, mail } from '../lib/data'
import { optEnv } from '../lib/env'
import { GUEST, SLUG, checkout, cta, fillCheckout, guestPage, payWithTestCard } from '../lib/guestOrder'
import { Outbox, hasOutbox } from '../lib/outbox'
import { options, pick } from '../lib/select'
import { openOrderList } from '../lib/ui'

/**
 * Pickup at a later time the same day, on the live dev: the guest picks a
 * time in the cart and pays with Stripe's test card; the ticket and the print
 * wait until the kitchen's time (pickup time less the preparation time), or
 * come at once when the kitchen starts earlier. An order handed over without
 * the kitchen marking its tickets closes them on the server. The last order is
 * paid partly with a gift card bought here: cancelled, each part goes back to
 * where it came from, and the gift card is then refunded too.
 *
 * One test waits for the kitchen's time for real, so the file takes up to
 * 20 minutes. Everything it changes is put back, and its orders are refunded.
 */
test.use({ storageState: '.auth/pizza.json' })
test.describe.configure({ mode: 'serial' })
test.skip(!optEnv('E2E_PIZZA_OWNER_EMAIL'), 'no Stripe-ready order-test restaurant configured')

const RESTORE = '.auth/pickup-later-restore.json'
const DISH = 'E2E Senarepizza'
const PRINTER = 'E2E Senare Kök'
const PREP = 5
const MIN = 60_000
const WEEKDAY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(`${stockholmDate()}T12:00:00Z`).getUTCDay()]

type Order = {
  orderId: string; status: string; customerName?: string; pickupAt?: string; kitchenAt?: string; readyEstimate?: string
  refundable?: number; paymentStatus?: string; totalAmount?: number
  giftCard?: { last4?: string; debitedOre?: number; refundedOre?: number }
  refund?: { amount?: number; pending?: unknown; items?: { amount: number; external?: boolean }[] }
}
type GiftSettings = { enabled: boolean; version: number }
type GiftCard = {
  cardId: string; last4: string; balanceOre: number; status: string; buyerEmail?: string; refundPending?: boolean
  transactions?: { kind: string; amountOre: number }[]
}
type Ticket = { orderId?: string; status: string; stationId: string; pickupAt?: string }

let api: Api
let page: Page
let printerId = ''

const clock = (iso: string) => new Date(iso).toLocaleTimeString('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit' })
const guestName = (tag: string) => `E2E Senare ${tag} ${RUN}`

async function json<T>(path: string): Promise<T> {
  const r = await api.get(path)
  expect(r.ok(), `GET ${path}: ${r.status()}`).toBe(true)
  return r.json()
}
const orders = async () => (await json<{ orders: Order[] }>('/orders')).orders
const orderOf = async (tag: string) => (await orders()).find((o) => o.customerName === guestName(tag))
const ticketsOf = async (orderId: string) => (await json<{ tickets: Ticket[] }>('/print/tickets')).tickets.filter((t) => t.orderId === orderId)
/** What the simulated kitchen printer put on paper for a guest. */
async function paperOf(number: string): Promise<string> {
  const j = await json<{ tickets: { lines: { text: string }[] }[] }>(`/print/devices/${printerId}/simulated`)
  return j.tickets.map((t) => t.lines.map((l) => l.text).join('\n')).filter((t) => t.includes(number)).join('\n----\n')
}
async function save(body: unknown) {
  const r = await api.put('', body)
  expect(r.ok(), `the location is saved: ${r.status()} ${await r.text()}`).toBe(true)
}
async function setStatus(orderId: string, status: string) {
  const r = await api.put(`/orders/${orderId}/status`, { status })
  expect(r.ok(), `${status}: ${r.status()} ${await r.text()}`).toBe(true)
}
/** The order list, with the new order alert that lies over it closed. */
async function openBoard() {
  const alert = page.getByRole('alertdialog')
  await page.addLocatorHandler(alert, async () => {
    await page.waitForTimeout(700) // a press within 0.6 s of the alert is ignored on purpose
    await alert.getByRole('button', { name: 'Stäng' }).click()
  })
  await openOrderList(page)
}
async function openCart(guest: Page) {
  await guest.goto(`${GUEST}/bestall?restaurang=${SLUG}`)
  await guest.getByRole('button', { name: `Lägg till ${DISH}` }).click({ timeout: 30000 })
  return guest.getByRole('combobox', { name: 'Hämtas' })
}
/** What the guest's list says. It closes when the page is still scrolling to it: opened again then. */
async function shownTimes(box: Locator): Promise<string[]> {
  let shown: string[] = []
  await expect(async () => {
    shown = await options(box)
    expect(shown[0]).toMatch(/^Så snart som möjligt/)
  }).toPass({ timeout: 20000 })
  return shown
}
const pickupTimes = async (guest: Page) =>
  (await (await guest.request.get(api.loc('/ordering'))).json()).pickupTimes as string[]

/** The owner's gift cards: under /tenant, not under the location. */
async function gift<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const r = await page.request.fetch(`${api.base}/tenant/gift-cards${path}`, { method, data, headers: { Authorization: api.token } })
  expect(r.ok(), `${method} gift-cards${path.split('?')[0]}: ${r.status()}`).toBe(true)
  return r.json()
}
const giftMail = (run: string) => mail(`senare-gift-${run}`)
const giftCardOf = async (email: string) =>
  (await gift<{ cards: GiftCard[] }>('')).cards.find((c) => c.buyerEmail === email)
const newId = () => crypto.randomUUID().replace(/-/g, '')

/** Puts the saved hours and ordering back, and removes the dish, the printer and what is left to refund. */
async function putBack() {
  const failed: string[] = []
  const step = (name: string, run: () => Promise<void>) => run().catch((e: unknown) => { failed.push(`${name}: ${String(e)}`) })
  await step('orders', async () => {
    for (const o of await orders()) {
      if (!/^E2E Senare/.test(o.customerName ?? '')) continue
      if (['confirmed', 'preparing', 'ready'].includes(o.status)) await setStatus(o.orderId, 'cancelled')
      else if (o.refundable) {
        const r = await api.post(`/orders/${o.orderId}/refund`, { notifyGuest: false })
        expect(r.ok(), `refund: ${r.status()}`).toBe(true)
      }
    }
  })
  await step('dish', async () => {
    for (const d of (await json<{ items: { menuItemId: string; name: string }[] }>('/menu/items')).items) {
      if (d.name === DISH) expect((await api.del(`/menu/items/${d.menuItemId}`)).ok()).toBe(true)
    }
  })
  await step('printer', async () => {
    const { devices } = await json<{ devices: { deviceId: string; name: string }[] }>('/print')
    for (const d of devices) if (d.name === PRINTER) expect((await api.del(`/print/devices/${d.deviceId}`)).ok()).toBe(true)
  })
  if (existsSync(RESTORE)) {
    const old = JSON.parse(readFileSync(RESTORE, 'utf8'))
    if (old.gift) {
      await step('gift cards', async () => {
        for (const c of (await gift<{ cards: GiftCard[] }>('')).cards) {
          if (!c.buyerEmail?.startsWith(giftMail('').split('@')[0]) || c.status === 'void' || !c.balanceOre) continue
          await gift(`/${c.cardId}/refund`, 'POST', { txId: newId(), reason: 'E2E' })
        }
        const now = await gift<GiftSettings>('/settings')
        if (now.enabled !== old.gift.enabled) await gift('/settings', 'PUT', { ...now, enabled: old.gift.enabled })
      })
    }
    await step('print settings', async () => {
      const { settings } = await json<{ settings: { autoPrint: boolean } }>('/print')
      if (settings.autoPrint !== old.autoPrint) {
        expect((await api.put('/print/settings', { ...settings, autoPrint: old.autoPrint, printerId: null })).ok()).toBe(true)
      }
    })
    await step('hours and ordering', () => save(old.location))
    if (!failed.length) unlinkSync(RESTORE)
  }
  expect(failed, 'everything the run changed is put back').toEqual([])
}

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ storageState: '.auth/pizza.json', baseURL: test.info().project.use.baseURL })).newPage()
  api = await Api.attach(page)
  await putBack() // what a run that was stopped left behind
  const l = await json<Record<string, unknown>>('')
  const print = await json<{ settings: { autoPrint: boolean } }>('/print')
  writeFileSync(RESTORE, JSON.stringify({
    autoPrint: print.settings.autoPrint,
    location: {
      businessHours: l.businessHours, specialDays: l.specialDays ?? [],
      ordering: l.ordering ?? { enabled: false, pickup: true, prepMinutes: 20, lastOrderMinutes: 15 },
    },
  }))
  await save({
    businessHours: { ...(l.businessHours as object), [WEEKDAY]: [{ opensAt: '00:00', closesAt: '23:59' }] },
    specialDays: ((l.specialDays ?? []) as { date: string }[]).filter((d) => d.date !== stockholmDate()),
    ordering: { enabled: true, pickup: true, prepMinutes: PREP, lastOrderMinutes: 0 },
  })
  const dish = await api.post('/menu/items', { name: DISH, description: '', price: 120, category: 'mains', active: true, station: 'kok' })
  expect(dish.status(), `the dish: ${await dish.text()}`).toBe(201)
  const printer = await api.post('/print/devices', { name: PRINTER, protocol: 'sim', kind: 'kok' })
  expect(printer.status(), 'the simulated printer').toBe(201)
  printerId = (await printer.json()).device.deviceId
  const { settings } = await json<{ settings: { autoPrint: boolean } }>('/print')
  if (!settings.autoPrint) expect((await api.put('/print/settings', { ...settings, autoPrint: true })).ok()).toBe(true)
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await putBack()
})

test('only times the kitchen can keep, inside the opening hours, and the server checks again', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const guest = await guestPage(browser)
  const box = await openCart(guest)
  const times = await pickupTimes(guest)
  test.skip(times.length < 3, 'too late in the day to order for later')
  for (const at of times) expect(Date.parse(at), `${clock(at)} can be cooked in time`).toBeGreaterThanOrEqual(Date.now() + (PREP - 1) * MIN)
  const shown = await shownTimes(box)
  expect(shown.slice(1), 'the list is the server\'s times').toEqual(times.map(clock))
  await guest.screenshot({ path: info.outputPath('cart.png') })

  // Closing time moved to the second time: nothing later is offered.
  const all = await json<{ businessHours: object }>('')
  await save({ businessHours: { ...all.businessHours, [WEEKDAY]: [{ opensAt: '00:00', closesAt: clock(times[1]) }] } })
  try {
    const fewer = await pickupTimes(guest)
    expect(fewer.at(-1), 'the last time is the closing time').toBe(times[1])
    // An old page, or a script: the server refuses a time after closing and one that has passed.
    const passed = new Date(Date.parse(times[0]) - 60 * MIN).toISOString().replace('.000', '')
    for (const [what, pickupAt] of [['after closing', times[2]], ['passed', passed]]) {
      const late = await guestPage(browser)
      let status = 0
      await late.route('**/order', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        const res = await route.fetch({ postData: JSON.stringify({ ...route.request().postDataJSON(), pickupAt }) })
        status = res.status()
        info.annotations.push({ type: `refused order, ${what}`, description: `${status} ${(await res.text()).slice(0, 200)}` })
        await route.fulfill({ response: res })
      })
      await pick(await openCart(late), { label: clock(fewer[0]) })
      await fillCheckout(late, guestName('nekad'), fictionPhone())
      await cta(late).click()
      await expect(late.getByText(/Den tiden går inte att välja längre/), `a time ${what}`).toBeVisible({ timeout: 20000 })
      expect(status, `a time ${what}`).toBe(409)
      await late.context().close()
    }
  } finally {
    await save({ businessHours: { ...all.businessHours, [WEEKDAY]: [{ opensAt: '00:00', closesAt: '23:59' }] } })
  }
  expect(await orderOf('nekad'), 'no order was made').toBeUndefined()
})

test('the owner\'s preparation time in Inställningar moves the times the guest can pick', async ({ browser }) => {
  const guest = await guestPage(browser)
  const setPrep = async (minutes: number) => {
    await page.goto('/installningar#bestallning')
    const field = page.getByLabel('Tillagningstid som gästen ser (min)')
    await expect(field).toBeEnabled({ timeout: 30000 })
    await field.fill(String(minutes))
    const button = page.getByRole('button', { name: 'Spara beställning' })
    await button.click()
    await expect.poll(async () => (await json<{ ordering: { prepMinutes: number } }>('')).ordering.prepMinutes, { timeout: 20000 }).toBe(minutes)
  }
  test.skip((await pickupTimes(guest)).length < 8, 'too late in the day to order for later')
  try {
    await setPrep(60)
    const box = await openCart(guest)
    const first = (await pickupTimes(guest))[0]
    expect(Date.parse(first), 'nothing sooner than the kitchen needs').toBeGreaterThanOrEqual(Date.now() + 59 * MIN)
    expect((await shownTimes(box))[1]).toBe(clock(first))
  } finally {
    await setPrep(PREP)
  }
})

test('an order for later waits, and goes to the kitchen at once when it is started early', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const guest = await guestPage(browser)
  const box = await openCart(guest)
  const at = (await pickupTimes(guest)).find((t) => Date.parse(t) > Date.now() + 30 * MIN)
  test.skip(!at, 'too late in the day to order for later')
  await pick(box, { label: clock(at!) })
  await checkout(guest, guestName('tidig'), fictionPhone())
  await expect(guest.getByText(`Maten lagas till ${clock(at!)}.`, { exact: false })).toBeVisible({ timeout: 60000 })
  await guest.screenshot({ path: info.outputPath('guest-status.png') })

  const order = (await orderOf('tidig'))!
  expect(order.pickupAt).toBe(at)
  expect(order.readyEstimate, 'the promise is the chosen time').toBe(at)
  expect(Date.parse(order.kitchenAt!), 'the kitchen starts the preparation time before').toBe(Date.parse(at!) - PREP * MIN)
  await page.waitForTimeout(8000) // the stream has made the ticket by now
  expect(await ticketsOf(order.orderId), 'no ticket yet').toEqual([])
  expect(await paperOf(guestName('tidig')), 'nothing printed yet').toBe('')

  await openBoard()
  const later = page.getByRole('region', { name: 'Senare' }).locator('.order-card').filter({ hasText: guestName('tidig') })
  await expect(later, 'under Senare').toHaveCount(1)
  await expect(later).toContainText(clock(at!))
  await expect(later).toContainText(`Till köket ${clock(order.kitchenAt!)}`)
  await page.screenshot({ path: info.outputPath('later.png'), fullPage: true })
  await later.getByRole('button', { name: /^Påbörja nu/ }).click()
  await expect(later).toHaveCount(0, { timeout: 20000 })
  await expect.poll(async () => (await ticketsOf(order.orderId)).length, { message: 'the ticket came', timeout: 30000 }).toBeGreaterThan(0)
  await expect.poll(() => paperOf(guestName('tidig')), { message: 'the paper came', timeout: 30000 }).toContain(`HÄMTAS ${clock(at!)}`)
})

test('the ticket and the print come by themselves at the kitchen\'s time', async ({ browser }, info) => {
  test.setTimeout(25 * MIN)
  const guest = await guestPage(browser)
  const box = await openCart(guest)
  const at = (await pickupTimes(guest)).find((t) => Date.parse(t) - PREP * MIN > Date.now() + 2 * MIN)
  test.skip(!at, 'too late in the day to order for later')
  await pick(box, { label: clock(at!) })
  await checkout(guest, guestName('vänta'), fictionPhone())
  await expect.poll(async () => (await orderOf('vänta'))?.status, { timeout: 60000 }).toBe('confirmed')
  const order = (await orderOf('vänta'))!
  const due = Date.parse(order.kitchenAt!)
  await page.waitForTimeout(8000)
  while (Date.now() < due - 10_000) {
    expect(await ticketsOf(order.orderId), 'no ticket before the kitchen\'s time').toEqual([])
    expect(await paperOf(guestName('vänta')), 'no print before the kitchen\'s time').toBe('')
    await page.waitForTimeout(Math.min(30_000, Math.max(1000, due - 10_000 - Date.now())))
  }
  await expect.poll(async () => (await ticketsOf(order.orderId)).map((t) => t.status), { message: 'the ticket came', timeout: 60_000 }).toEqual(['sent'])
  await expect.poll(() => paperOf(guestName('vänta')), { message: 'the paper came', timeout: 60_000 }).toContain(`HÄMTAS ${clock(at!)}`)
  info.annotations.push({ type: 'came', description: `${Math.round((Date.now() - due) / 1000)} s after the kitchen's time` })
  await openBoard()
  await expect(page.getByRole('region', { name: 'Nya' }).locator('.order-card').filter({ hasText: guestName('vänta') })).toHaveCount(1, { timeout: 20000 })
})

test('as soon as possible works as before, and handing the order over closes its open tickets on the server', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const guest = await guestPage(browser)
  await expect(await openCart(guest)).toContainText('Så snart som möjligt')
  await checkout(guest, guestName('nu'), fictionPhone())
  await expect.poll(async () => (await orderOf('nu'))?.status, { timeout: 60000 }).toBe('confirmed')
  const order = (await orderOf('nu'))!
  expect(order.pickupAt, 'no chosen time').toBeUndefined()
  await expect.poll(async () => (await ticketsOf(order.orderId)).map((t) => t.status), { message: 'the ticket came at once', timeout: 30000 }).toEqual(['sent'])
  await expect.poll(() => paperOf(guestName('nu')), { message: 'the paper came at once', timeout: 30000 }).toContain(DISH)
  expect(await paperOf(guestName('nu'))).not.toContain('HÄMTAS')

  await setStatus(order.orderId, 'completed') // handed over, Klar never pressed
  await expect.poll(async () => (await ticketsOf(order.orderId)).map((t) => t.status), { message: 'the ticket is closed', timeout: 30000 }).toEqual(['ready'])
  await expect(guest.getByRole('heading', { name: 'Hämtad' })).toBeVisible({ timeout: 60000 })
  await guest.screenshot({ path: info.outputPath('collected.png') })
})

test('part gift card, part card, for later: both parts shown, and a cancelled order gives each its own back', async ({ browser }, info) => {
  test.setTimeout(8 * MIN)
  test.skip(!hasOutbox(), 'the gift card code only comes by e-mail: no console operator to read the outbox with')
  const settings = await page.request.get(`${api.base}/tenant/gift-cards/settings`, { headers: { Authorization: api.token } })
  test.skip(settings.status() === 403, 'gift cards are not in this restaurant\'s plan')
  const before = (await settings.json()) as GiftSettings
  writeFileSync(RESTORE, JSON.stringify({ ...JSON.parse(readFileSync(RESTORE, 'utf8')), gift: { enabled: before.enabled } }))
  if (!before.enabled) await gift('/settings', 'PUT', { ...before, enabled: true })

  // A guest buys a gift card of 100 kr.
  const guest = await guestPage(browser)
  const buyer = giftMail(RUN)
  await guest.goto(`${GUEST}/presentkort?restaurang=${SLUG}`)
  await guest.getByText('Eget belopp', { exact: true }).click({ timeout: 30000 })
  await guest.getByLabel(/^Belopp/).fill('100')
  await guest.getByLabel('Din e-post').fill(buyer)
  await guest.getByRole('button', { name: /^Till betalning/ }).click()
  await payWithTestCard(guest)
  await guest.getByRole('button', { name: /^Betala 100 kr/ }).click()
  await expect(guest.getByRole('heading', { name: 'Tack för köpet!' })).toBeVisible({ timeout: 60000 })
  await expect.poll(async () => (await giftCardOf(buyer))?.balanceOre, { message: 'the gift card is issued', timeout: 60000 }).toBe(10000)
  const card = (await giftCardOf(buyer))!
  const outbox = await Outbox.open(browser)
  const code = (await outbox.textTo(buyer, /^Presentkort till/)).match(/^Kod: (\S+)$/m)?.[1] ?? ''
  expect(code.endsWith(card.last4), 'the e-mail has the code of this card').toBe(true)

  // The dish costs 120 kr: 100 from the gift card, 20 from the test card.
  const orderMail = mail(`senare-order-${RUN}`)
  const box = await openCart(guest)
  const at = (await pickupTimes(guest)).find((t) => Date.parse(t) > Date.now() + 30 * MIN)
  test.skip(!at, 'too late in the day to order for later')
  await pick(box, { label: clock(at!) })
  await checkout(guest, guestName('presentkort'), fictionPhone(), { email: orderMail, giftCode: code })
  const paid = guest.locator('.order-paid-part')
  await expect(paid.filter({ hasText: `Presentkort ****${card.last4}` })).toContainText('100 kr', { timeout: 60000 })
  await expect(paid.filter({ hasText: 'Visa ****4242' })).toContainText('20 kr')
  await guest.screenshot({ path: info.outputPath('both-parts.png'), fullPage: true })
  const receipt = await outbox.textTo(orderMail, /./)
  expect(receipt, 'the receipt says the chosen time').toContain(`klar att hämta kl. ${clock(at!)}`)
  expect(receipt).toContain(`Presentkort ****${card.last4}`)

  await expect.poll(async () => (await orderOf('presentkort'))?.status, { timeout: 60000 }).toBe('confirmed')
  const order = (await orderOf('presentkort'))!
  expect(order.totalAmount).toBe(12000)
  expect(order.giftCard?.debitedOre).toBe(10000)
  expect(order.refundable, 'what Stripe charged').toBe(2000)
  expect((await giftCardOf(buyer))?.balanceOre, 'the gift card is empty').toBe(0)

  // The restaurant cancels it in the order list.
  await openBoard()
  const row = page.locator('.order-card').filter({ hasText: guestName('presentkort') })
  await expect(row).toContainText(new RegExp(`120 kr · Presentkort( \\*{4}${card.last4})? \\+ Visa \\*{4}4242`))
  await page.screenshot({ path: info.outputPath('admin-parts.png'), fullPage: true })
  await row.getByRole('button', { name: /^Avbryt/ }).click()
  const confirm = page.getByRole('button', { name: /^Bekräfta: avbryt och återbetala/ })
  await expect(confirm).toHaveText(/120 kr \(presentkort 100 kr\)/)
  await confirm.click()
  await expect.poll(async () => (await orderOf('presentkort'))?.status, { timeout: 60000 }).toBe('cancelled')
  const gone = (await orderOf('presentkort'))!
  // Pending until Stripe has made the refund. Stripe then reports its own total (charge.refunded),
  // and anything else than ours is added as an external line: looked at again below.
  const stripeGave = (o?: Order) => ({ amount: o?.refund?.amount, pending: o?.refund?.pending, items: o?.refund?.items?.map((i) => [i.amount, i.external]) })
  const twenty = { amount: 2000, pending: undefined, items: [[2000, undefined]] }
  expect(stripeGave(gone), 'Stripe gives the card its 20 kr').toEqual(twenty)
  expect(gone.giftCard?.refundedOre).toBe(10000)
  const back = await gift<GiftCard>(`/${card.cardId}`)
  expect([back.balanceOre, back.status], 'the gift card has its 100 kr again').toEqual([10000, 'active'])
  expect(back.transactions?.map((t) => `${t.kind} ${t.amountOre}`).sort()).toEqual(['issue 10000', 'redeem -10000', 'reverse 10000'])
  const again = await api.post(`/orders/${order.orderId}/refund`, { amount: 100, notifyGuest: false })
  expect(again.status(), 'nothing is left to refund').toBe(409)

  const both = new RegExp(`100 kr till ditt presentkort \\*{4}${card.last4} och 20 kr till ditt kort`)
  await expect(guest.getByText(both)).toBeVisible({ timeout: 60000 })
  await guest.setViewportSize({ width: 375, height: 812 })
  await guest.screenshot({ path: info.outputPath('cancelled-phone.png'), fullPage: true })
  expect(await outbox.textTo(orderMail, /avbruten/)).toMatch(both)

  await page.waitForTimeout(15_000)
  expect(stripeGave(await orderOf('presentkort')), 'Stripe\'s own total is the same').toEqual(twenty)

  // The buyer gets the gift card's money back, so nothing is left behind.
  await gift(`/${card.cardId}/refund`, 'POST', { txId: newId(), reason: 'E2E' })
  const done = await gift<GiftCard>(`/${card.cardId}`)
  expect([done.balanceOre, done.status, done.refundPending], 'refunded in Stripe').toEqual([0, 'void', false])
})
