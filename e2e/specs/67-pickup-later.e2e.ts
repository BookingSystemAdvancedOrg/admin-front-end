import { test, expect, type Page } from '@playwright/test'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { Api, stockholmDate } from '../lib/api'
import { RUN, fictionPhone } from '../lib/data'
import { optEnv } from '../lib/env'
import { GUEST, SLUG, checkout, cta, fillCheckout, guestPage } from '../lib/guestOrder'
import { options, pick } from '../lib/select'
import { openOrderList } from '../lib/ui'

/**
 * Pickup at a later time the same day, on the live dev: the guest picks a
 * time in the cart and pays with Stripe's test card; the ticket and the print
 * wait until the kitchen's time (pickup time less the preparation time), or
 * come at once when the kitchen starts earlier. An order handed over without
 * the kitchen marking its tickets closes them on the server.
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
  refundable?: number; paymentStatus?: string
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
const pickupTimes = async (guest: Page) =>
  (await (await guest.request.get(api.loc('/ordering'))).json()).pickupTimes as string[]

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
  let shown: string[] = []
  await expect(async () => {
    shown = await options(box) // the list closes when the page is still scrolling to it: opened again then
    expect(shown[0]).toMatch(/^Så snart som möjligt/)
  }).toPass({ timeout: 20000 })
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
