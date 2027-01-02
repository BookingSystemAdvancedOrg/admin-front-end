import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BestallningarPage, { POLL_MS } from './BestallningarPage'
import { MemoryRouter } from 'react-router-dom'
import { ApiError } from '../../shared/api'
import type { Order, OrderList } from './ordersApi'
import { chooseOption, optionTexts } from '../../test/select'

const listOrders = vi.fn()
const moveOrder = vi.fn()
const pauseOrdering = vi.fn()
const listLate = vi.fn()
const markRepaid = vi.fn()
const refundOrder = vi.fn()
let role = 'owner_user'
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant: { role } }),
  useFeatureOn: () => true,
}))
// No floor plan here: tables go by their stored names.
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: null, error: false }),
}))
vi.mock('./ordersApi', async (orig) => ({
  ...(await orig<typeof import('./ordersApi')>()),
  refundOrder: (...a: unknown[]) => refundOrder(...a),
  listOrders: (...a: unknown[]) => listOrders(...a),
  moveOrder: (...a: unknown[]) => moveOrder(...a),
  listLate: (...a: unknown[]) => listLate(...a),
  markRepaid: (...a: unknown[]) => markRepaid(...a),
  pauseOrdering: (...a: unknown[]) => pauseOrdering(...a),
}))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'owner' }) }))
vi.mock('../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))

function order(extra: Partial<Order> = {}): Order {
  return {
    orderId: 'a'.repeat(32), locationId: 'loc-1', number: 7, status: 'confirmed', mode: 'pickup',
    lines: [{ menuItemId: 'pizza', name: 'Margherita', unitPrice: 12500, quantity: 2, total: 25000, vatRate: 6 }],
    totalAmount: 28550, customerName: 'Anna', customerPhone: '+46701234567',
    confirmedAt: '2026-10-12T16:00:00Z', readyEstimate: '2026-10-12T16:20:00Z', ...extra,
  }
}

function list(orders: Order[], ordering: OrderList['ordering'] = { open: true, lastOrderAt: '21:45', prepMinutes: 20 }): OrderList {
  return { date: '2026-10-12', ordering, orders }
}

beforeEach(() => {
  // The online orders list; the page itself opens on Bord.
  window.history.replaceState(null, '', '/bestallningar?vy=ordrar')
  role = 'owner_user'
  refundOrder.mockReset()
  listOrders.mockReset()
  moveOrder.mockReset()
  pauseOrdering.mockReset()
  markRepaid.mockReset()
  // An older server has no list of its own: the days are read one by one.
  listLate.mockReset().mockResolvedValue(null)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('BestallningarPage', () => {
  it('shows paid orders in their columns', async () => {
    listOrders.mockResolvedValue(list([
      order(),
      order({ orderId: 'b'.repeat(32), number: 8, status: 'preparing', mode: 'table', tableLabel: '5' }),
      order({ orderId: 'c'.repeat(32), number: 9, status: 'completed' }),
    ]))
    render(<BestallningarPage />)
    const nya = await screen.findByRole('region', { name: 'Nya' })
    expect(within(nya).getByText('#7')).toBeInTheDocument()
    expect(within(nya).getByText('Avhämtning')).toBeInTheDocument()
    expect(within(nya).getByText(/2 ×/)).toBeInTheDocument()
    const tillagas = screen.getByRole('region', { name: 'Tillagas' })
    expect(within(tillagas).getByText('Bord 5')).toBeInTheDocument()
    expect(screen.getByText('Avslutade idag (1)')).toBeInTheDocument()
    expect(screen.getByText('Öppet · ca 20 min · till 21:45')).toBeInTheDocument()
  })

  it('starts a new order with one click (the confirmation SMS) - no ready before that', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order()]))
    moveOrder.mockResolvedValue(order({ status: 'preparing' }))
    render(<BestallningarPage />)
    const nya = await screen.findByRole('region', { name: 'Nya' })
    expect(within(nya).queryByRole('button', { name: 'Klar - skicka sms' })).toBeNull()
    await user.click(within(nya).getByRole('button', { name: 'Påbörja - skicka sms' }))
    expect(moveOrder).toHaveBeenCalledWith('loc-1', expect.objectContaining({ status: 'confirmed' }), 'preparing')
    const tillagas = screen.getByRole('region', { name: 'Tillagas' })
    expect(within(tillagas).getByRole('button', { name: 'Klar - skicka sms' })).toBeInTheDocument()
  })

  it('marks a pickup order ready (sends the SMS) and moves it', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order({ status: 'preparing' })]))
    moveOrder.mockResolvedValue(order({ status: 'ready' }))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: 'Klar - skicka sms' }))
    expect(moveOrder).toHaveBeenCalledWith('loc-1', expect.objectContaining({ status: 'preparing' }), 'ready')
    const klara = screen.getByRole('region', { name: 'Klara' })
    expect(within(klara).getByRole('button', { name: 'Hämtad' })).toBeInTheDocument()
  })

  it('cancels only after the refund is confirmed', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order()]))
    moveOrder.mockResolvedValue(order({ status: 'cancelled' }))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: 'Avbryt' }))
    expect(moveOrder).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Bekräfta: avbryt och återbetala 285,50 kr' }))
    expect(moveOrder).toHaveBeenCalledWith('loc-1', expect.anything(), 'cancelled')
  })

  it('the cancel confirm on a partly refunded order states what the cancel returns', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order({
      status: 'preparing', paymentStatus: 'partly_refunded', totalAmount: 28500, refund: { amount: 5000 }, refundable: 23500,
    })]))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: 'Avbryt' }))
    expect(screen.getByRole('button', { name: 'Bekräfta: avbryt och återbetala 235 kr' })).toBeInTheDocument()
  })

  it('the cancel confirm counts the gift card part that is not yet returned', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order({
      paymentStatus: 'partly_refunded', totalAmount: 30000, refund: { amount: 5000 }, refundable: 15000,
      giftCard: { debitedOre: 10000 },
    })]))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: 'Avbryt' }))
    expect(screen.getByRole('button', { name: 'Bekräfta: avbryt och återbetala 250 kr (presentkort 100 kr)' }))
      .toBeInTheDocument()
  })

  it('the refund dialog follows the reloaded order after a 409', async () => {
    const user = userEvent.setup()
    const partly = { status: 'preparing' as const, paymentStatus: 'partly_refunded' as const, totalAmount: 28500 }
    listOrders
      .mockResolvedValueOnce(list([order({ ...partly, refund: { amount: 5000 }, refundable: 23500 })]))
      .mockResolvedValue(list([order({ ...partly, refund: { amount: 15000 }, refundable: 13500 })]))
    refundOrder.mockRejectedValue(new ApiError(409, 'changed_retry', { code: 'changed_retry', fromServer: true }))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: 'Återbetala' }))
    await user.click(screen.getByRole('button', { name: 'Återbetala 235 kr' }))
    expect(await screen.findByText(/betalade nyss tillbaka/)).toBeInTheDocument()
    expect(await screen.findByText('135 kr', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByLabelText('Belopp (kr)')).toHaveValue('135')
  })

  it('explains a refund Stripe refused and reloads', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order()]))
    moveOrder.mockRejectedValue(new ApiError(502, 'refund_failed'))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: 'Avbryt' }))
    await user.click(screen.getByRole('button', { name: /Bekräfta/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Stripe kunde inte betala tillbaka')
    // Dagens lista hämtas om; förra veckans dag (med datum) räknas inte.
    expect(listOrders.mock.calls.filter((c) => c.length === 1)).toHaveLength(2)
  })

  it('owner refunds part of an order without cancelling it', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order({ status: 'preparing', paymentStatus: 'paid', refundable: 28550 })]))
    refundOrder.mockResolvedValue(order({
      status: 'preparing', paymentStatus: 'partly_refunded', refund: { amount: 5000 }, refundable: 23550,
    }))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: 'Återbetala' }))
    const dialog = screen.getByRole('dialog', { name: 'Återbetala #7, Avhämtning' })
    await user.clear(within(dialog).getByLabelText('Belopp (kr)'))
    await user.type(within(dialog).getByLabelText('Belopp (kr)'), '50')
    await user.click(within(dialog).getByRole('button', { name: 'Återbetala 50 kr' }))
    expect(refundOrder).toHaveBeenCalledWith('loc-1', expect.objectContaining({ orderId: 'a'.repeat(32) }),
      { amount: 5000, notifyGuest: true })
    expect(await screen.findByText(/Delvis återbetald 50 kr/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('refunds a completed order from the done list and says when a gift card was used', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order({
      status: 'completed', paymentStatus: 'paid', refundable: 18550, giftCard: { debitedOre: 10000 },
    })]))
    render(<BestallningarPage />)
    await user.click(await screen.findByText('Avslutade idag (1)'))
    await user.click(screen.getByRole('button', { name: 'Återbetala #7' }))
    expect(screen.getByText('Presentkortets del (100 kr) kommer tillbaka bara om beställningen avbryts.')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Återbetala #7, Avhämtning' })).toBeInTheDocument()
    expect(screen.getByText('Kvar att återbetala', { exact: false })).toHaveTextContent('185,50 kr')
  })

  it('refunds the card part first and the rest to the gift card, and says where the money goes', async () => {
    const user = userEvent.setup()
    const paid = order({
      status: 'completed', paymentStatus: 'paid', refundable: 18550, paidWith: { method: 'swish' },
      giftCard: { last4: '1234', debitedOre: 10000, refundableOre: 10000 },
    })
    listOrders.mockResolvedValue(list([paid]))
    refundOrder.mockResolvedValue({ ...paid, paymentStatus: 'refunded', refund: { amount: 18550 }, refundable: 0,
      giftCard: { last4: '1234', debitedOre: 10000, refundedOre: 10000, refundableOre: 0 } })
    render(<BestallningarPage />)
    await user.click(await screen.findByText('Avslutade idag (1)'))
    await user.click(screen.getByRole('button', { name: 'Återbetala #7' }))
    expect(screen.getByText('Kvar att återbetala', { exact: false })).toHaveTextContent('285,50 kr')
    expect(screen.queryByText(/bara om beställningen avbryts/)).toBeNull()
    expect(screen.getByText('285,50 kr tillbaka: 100 kr till presentkort ****1234 och 185,50 kr via Swish.')).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Belopp (kr)'))
    await user.type(screen.getByLabelText('Belopp (kr)'), '50')
    expect(await screen.findByText('50 kr tillbaka via Swish.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Återbetala 50 kr' }))
    expect(await screen.findByText('· Återbetald 285,50 kr')).toBeInTheDocument()
  })

  it('names the table on a done table order and in its refund dialog', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order({
      status: 'completed', paymentStatus: 'paid', refundable: 28550, mode: 'table', tableId: 't-3', tableLabel: '3',
    })]))
    render(<BestallningarPage />)
    await user.click(await screen.findByText('Avslutade idag (1)'))
    expect(screen.getByText(/^#7 ·/)).toHaveTextContent(/^#7 · Bord 3 ·/)
    await user.click(screen.getByRole('button', { name: 'Återbetala #7' }))
    expect(screen.getByRole('dialog', { name: 'Återbetala #7, Bord 3' })).toBeInTheDocument()
  })

  it('shows how each order was paid next to the amount, gift card first', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([
      order({ paymentStatus: 'paid', paidWith: { method: 'card', brand: 'visa', last4: '4242' } }),
      order({ orderId: 'b'.repeat(32), number: 8, status: 'preparing', paidWith: { method: 'swish' } }),
      order({ orderId: 'c'.repeat(32), number: 9, status: 'completed', completedAt: '2026-10-12T16:30:00Z',
        giftCard: { last4: '1234', debitedOre: 10000 }, paidWith: { method: 'apple_pay' } }),
    ]))
    render(<BestallningarPage />)
    const nya = await screen.findByRole('region', { name: 'Nya' })
    expect(within(nya).getByText(/285,50 kr/).closest('p')).toHaveTextContent(/285,50 kr · Visa \*{4}4242/)
    expect(within(screen.getByRole('region', { name: 'Tillagas' })).getByText('Swish')).toBeInTheDocument()
    await user.click(screen.getByText('Avslutade idag (1)'))
    expect(screen.getByText(/^#9 ·/)).toHaveTextContent('285,50 kr · Presentkort ****1234 + Apple Pay · Klar')
  })

  it('shows nothing extra for an order without payment details (older backend)', async () => {
    listOrders.mockResolvedValue(list([order()]))
    render(<BestallningarPage />)
    const nya = await screen.findByRole('region', { name: 'Nya' })
    expect(within(nya).getByText(/285,50 kr/).closest('p')).toHaveTextContent(/285,50 kr$/)
    expect(within(nya).getByText('Hämtas 18:20')).toBeInTheDocument()
  })

  it('warns when a Swish refund did not reach the guest, on the card and in the done list', async () => {
    const failed = [{ amount: 25000, at: '2026-10-12T17:00:00Z', refundId: 're_1', method: 'swish' }]
    listOrders.mockResolvedValue(list([
      order({ status: 'preparing', paymentStatus: 'partly_refunded', refund: { amount: 25000 }, refundable: 3550,
        paidWith: { method: 'swish' }, refundFailed: failed }),
      order({ orderId: 'c'.repeat(32), number: 9, status: 'cancelled', paymentStatus: 'refunded',
        paidWith: { method: 'swish' }, refundFailed: failed }),
    ]))
    render(<BestallningarPage />)
    const text = 'Återbetalningen på 250 kr kom inte fram (Swish). Pengarna är tillbaka på ert Stripe-saldo: betala tillbaka till gästen på annat sätt.'
    const tillagas = await screen.findByRole('region', { name: 'Tillagas' })
    expect(within(tillagas).getByText(text)).toBeInTheDocument()
    // Avslutade idag står öppen så varningen syns direkt, och säger inte "återbetald".
    const done = screen.getByText('Avslutade idag (1)').closest('details')!
    expect(done).toHaveAttribute('open')
    expect(within(done).getByText(text)).toBeVisible()
    expect(within(done).getByText(/^#9 ·/)).toHaveTextContent(/Swish · Avbruten$/)
  })

  it('staff see no refund button', async () => {
    role = 'staff_user'
    listOrders.mockResolvedValue(list([order({ paymentStatus: 'paid', refundable: 28550 })]))
    render(<BestallningarPage />)
    await screen.findByRole('region', { name: 'Nya' })
    expect(screen.queryByRole('button', { name: 'Återbetala' })).toBeNull()
  })

  it('pauses and resumes ordering', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([]))
    pauseOrdering.mockResolvedValueOnce({ ordering: { open: false, reason: 'paused', pausedUntil: '2026-10-12T16:30:00Z' } })
    pauseOrdering.mockResolvedValueOnce({ ordering: { open: true } })
    render(<BestallningarPage />)
    await chooseOption(await screen.findByLabelText('Pausa beställningar'), '30')
    expect(pauseOrdering).toHaveBeenCalledWith('loc-1', 30)
    expect(await screen.findByText(/Pausad till 18:30/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Öppna igen/ }))
    expect(pauseOrdering).toHaveBeenLastCalledWith('loc-1', 0)
  })

  it('polls and highlights new orders', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    listOrders.mockResolvedValueOnce(list([]))
    listOrders.mockResolvedValue(list([order()]))
    render(<BestallningarPage />)
    expect(await screen.findByText('Inga nya.')).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS)
    })
    const card = await screen.findByRole('article', { name: 'Beställning 7, Avhämtning' })
    expect(card).toHaveClass('fresh')
    expect(screen.getByText('Ny beställning #7, Avhämtning')).toBeInTheDocument()
    expect(document.title).toBe('(1) Beställningar')
  })

  it('says why ordering is closed', async () => {
    listOrders.mockResolvedValue(list([], { open: false, reason: 'no_payments' }))
    render(<BestallningarPage />)
    expect(await screen.findByText(/Stripe-kontot kan inte ta emot betalningar/)).toBeInTheDocument()
  })

  it('tells staff which table to bring a ready order to', async () => {
    const user = userEvent.setup()
    const atTable = order({ status: 'preparing', mode: 'table', tableId: 't-7', tableLabel: '7' })
    listOrders.mockResolvedValue(list([atTable]))
    moveOrder.mockResolvedValue({ ...atTable, status: 'ready' })
    render(<BestallningarPage />)
    const card = await screen.findByRole('article', { name: 'Beställning 7, Bord 7' })
    await user.click(within(card).getByRole('button', { name: 'Klar att servera' }))
    expect(screen.getByText(/är klar\. Bär maten till/)).toBeInTheDocument()
    const klara = screen.getByRole('region', { name: 'Klara' })
    expect(within(klara).getByText(/Bär till/)).toHaveTextContent('Bär till Bord 7')
    expect(within(klara).getByRole('button', { name: 'Serverad vid Bord 7' })).toBeInTheDocument()
  })

  it('filters the board by table', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([
      order(),
      order({ orderId: 'b'.repeat(32), number: 8, mode: 'table', tableId: 't-2', tableLabel: '2' }),
      order({ orderId: 'c'.repeat(32), number: 9, mode: 'table', tableId: 't-9', tableLabel: 'Terrassen', status: 'ready' }),
    ]))
    render(<BestallningarPage />)
    const select = await screen.findByLabelText('Visa')
    expect(optionTexts(select)).toEqual(
      ['Alla bord och avhämtning', 'Avhämtning', 'Bord 2', 'Terrassen'])
    await chooseOption(select, 'table:t-2')
    expect(screen.getByRole('article', { name: 'Beställning 8, Bord 2' })).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: /Beställning 7/ })).toBeNull()
    expect(screen.queryByRole('article', { name: /Beställning 9/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Visa alla' }))
    expect(screen.getAllByRole('article')).toHaveLength(3)
  })

  it('opens on Bord and keeps the online orders one tab away', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order()]))
    window.history.replaceState(null, '', '/bestallningar')
    render(<MemoryRouter><BestallningarPage /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: /Ny bordsbeställning/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Bord' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('region', { name: 'Nya' })).toBeNull()
    await user.click(await screen.findByRole('tab', { name: /^Beställningar.*1/ }))
    expect(window.location.search).toBe('?vy=ordrar')
    expect(screen.getByRole('region', { name: 'Nya' })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Bord' }))
    expect(window.location.search).toBe('?vy=bord')
    window.history.replaceState(null, '', '/')
  })
})


describe('page top', () => {
  it('shows the status line on every view and a short button on the phone', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('599px'), media: q, addEventListener() {}, removeEventListener() {} }))
    listOrders.mockResolvedValue(list([order()]))
    window.history.replaceState(null, '', '/bestallningar')
    render(<MemoryRouter><BestallningarPage /></MemoryRouter>)
    expect(await screen.findByText('Öppet · ca 20 min · till 21:45')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ny order vid bord' })).toHaveTextContent('Ny order')
    expect(screen.queryByText('Betalt online idag')).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('promised times', () => {
  it.each([
    ['2026-10-12T16:11:00Z', 'om 9 min', ''],
    ['2026-10-12T16:15:00Z', 'om 5 min', 'is-soon'],
    ['2026-10-12T16:21:00Z', 'Sen 1 min', 'is-late'],
  ])('at %s shows %s', async (now, text, tone) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(now) })
    listOrders.mockResolvedValue(list([order()]))
    render(<BestallningarPage />)
    const sub = await screen.findByText(text)
    expect(sub.parentElement!.className).toBe(`ticket-time ${tone}`.trim())
  })

  it('is ready at, not picked up at, for an order to a table', async () => {
    listOrders.mockResolvedValue(list([order({ mode: 'table', tableId: 't-3', tableLabel: '3' })]))
    render(<BestallningarPage />)
    expect(await screen.findByText('Klar 18:20')).toBeInTheDocument()
  })

  it('puts the order due first on top', async () => {
    listOrders.mockResolvedValue(list([
      order(), order({ orderId: 'b'.repeat(32), number: 8, readyEstimate: '2026-10-12T16:05:00Z' }),
    ]))
    render(<BestallningarPage />)
    const nya = await screen.findByRole('region', { name: 'Nya' })
    expect(within(nya).getAllByRole('article').map((a) => a.getAttribute('aria-label')))
      .toEqual(['Beställning 8, Avhämtning', 'Beställning 7, Avhämtning'])
  })
})

describe('Betalda för sent', () => {
  const late = (extra: Partial<Order> = {}) => order({
    orderId: 'e'.repeat(32), number: 31, date: '2026-10-10', paidLate: true, paymentStatus: 'paid',
    refundable: 28550, readyEstimate: undefined, ...extra,
  })
  /** Dagens lista utan den; den ligger på sin egen dag. */
  const onItsDay = (o: Order, today: Order[] = []) =>
    listOrders.mockImplementation(async (_loc: string, date?: string) => ({
      ...list(!date ? today : date === o.date ? [o] : []), date: date ?? '2026-10-12',
    }))

  it('finds one from an earlier day, never as food to cook, and refunds it the ordinary way', async () => {
    const user = userEvent.setup()
    onItsDay(late(), [order()])
    refundOrder.mockResolvedValue(late({ refund: { amount: 28550 }, refundable: 0, paymentStatus: 'refunded' }))
    render(<BestallningarPage />)
    const section = await screen.findByRole('region', { name: 'Betalda för sent' })
    expect(within(section).getByText('#31')).toBeInTheDocument()
    expect(within(section).getByText(/^10 oktober/)).toBeInTheDocument()
    expect(section).toHaveTextContent('Betald för sent. Tillagas inte. Betala tillbaka till gästen.')
    expect(within(section).queryByRole('button', { name: /Påbörja|Klar|Hämtad/ })).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Nya' })).queryByText('#31')).toBeNull()
    expect(document.title).toBe('(1) Beställningar')

    await user.click(within(section).getByRole('button', { name: 'Återbetala' }))
    await user.click(screen.getByRole('button', { name: 'Återbetala 285,50 kr' }))
    expect(refundOrder).toHaveBeenCalledWith('loc-1', expect.objectContaining({ orderId: 'e'.repeat(32) }),
      expect.objectContaining({ amount: 28550 }))
    expect(screen.queryByRole('region', { name: 'Betalda för sent' })).toBeNull()
  })

  it('keeps one in today\'s list out of Nya', async () => {
    listOrders.mockResolvedValue(list([late()]))
    render(<BestallningarPage />)
    const section = await screen.findByRole('region', { name: 'Betalda för sent' })
    expect(within(section).getAllByText('#31')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Nya' })).getByText('Inga nya.')).toBeInTheDocument()
    expect(document.title).toBe('Beställningar')
  })

  it('stays until the gift card part is back too, and leaves when cancelled', async () => {
    const user = userEvent.setup()
    onItsDay(late({ refundable: 0, refund: { amount: 18550 }, giftCard: { debitedOre: 10000 } }))
    moveOrder.mockResolvedValue(late({ status: 'cancelled', refundable: 0 }))
    render(<BestallningarPage />)
    const section = await screen.findByRole('region', { name: 'Betalda för sent' })
    await user.click(within(section).getByRole('button', { name: 'Avbryt' }))
    await user.click(within(section).getByRole('button', { name: /^Bekräfta: avbryt och återbetala 100 kr/ }))
    expect(moveOrder).toHaveBeenCalledWith('loc-1', expect.anything(), 'cancelled')
    expect(screen.queryByRole('region', { name: 'Betalda för sent' })).toBeNull()
  })

  const failed = [{ amount: 28550, at: '2026-10-11T09:00:00Z', refundId: 're_1', method: 'swish' }]

  it('leaves once the owner has paid a failed refund back another way', async () => {
    const user = userEvent.setup()
    const stuck = late({ refundable: 0, refund: { amount: 28550 }, paymentStatus: 'refunded', refundFailed: failed })
    onItsDay(stuck)
    moveOrder.mockResolvedValue({ ...stuck, status: 'cancelled', cancelledAt: '2026-10-12T10:00:00Z' })
    render(<BestallningarPage />)
    const section = await screen.findByRole('region', { name: 'Betalda för sent' })
    expect(section).toHaveTextContent(/kom inte fram \(Swish\)/)
    expect(within(section).queryByRole('button', { name: 'Avbryt' })).toBeNull()
    await user.click(within(section).getByRole('button', { name: 'Återbetald på annat sätt' }))
    expect(moveOrder).not.toHaveBeenCalled()
    await user.click(within(section).getByRole('button', { name: 'Bekräfta: återbetald på annat sätt' }))
    expect(moveOrder).toHaveBeenCalledWith('loc-1', expect.anything(), 'cancelled')
    expect(screen.queryByRole('region', { name: 'Betalda för sent' })).toBeNull()
  })

  it('is marked as repaid after one question once the restaurant has paid by hand', async () => {
    const user = userEvent.setup()
    const stuck = late({ refundable: 0, refund: { amount: 28550 }, paymentStatus: 'refunded', refundFailed: failed, repayOre: 28550, lateOpen: true })
    listOrders.mockResolvedValue(list([]))
    listLate.mockResolvedValue([stuck])
    markRepaid.mockResolvedValue({ ...stuck, repayOre: 0, lateOpen: false })
    render(<BestallningarPage />)
    const section = await screen.findByRole('region', { name: 'Betalda för sent' })
    expect(within(section).queryByRole('button', { name: /Avbryt|^Återbetala|Återbetald/ })).toBeNull()
    const repaid = within(section).getByRole('button', { name: 'Återbetalt 285,50 kr till gästen (#31)' })
    expect(repaid).toHaveTextContent('Återbetalt 285,50 kr')
    expect(repaid).toHaveClass('outline')
    // Avbryt i rutan: inget sparas.
    await user.click(repaid)
    const dialog = await screen.findByRole('alertdialog', { name: 'Har gästen fått tillbaka 285,50 kr?' })
    await user.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    expect(markRepaid).not.toHaveBeenCalled()
    await user.click(repaid)
    await user.click(await screen.findByRole('button', { name: 'Ja, återbetalt' }))
    expect(markRepaid).toHaveBeenCalledWith('loc-1', stuck)
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Betalda för sent' })).toBeNull())
    // The server's own list: no day is read for it (last week's day is for the revenue).
    // Gårdagen läses för tavlan (efter midnatt), inte för de sent betalda.
    expect(listOrders.mock.calls.filter(([, day]) => day && day !== '2026-10-05' && day !== '2026-10-11')).toEqual([])
  })

  it('says so and reads the list again when more has come back meanwhile', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order({ paymentStatus: 'partly_refunded', refund: { amount: 28550 }, refundable: 0,
      refundFailed: failed, repayOre: 28550 })]))
    markRepaid.mockRejectedValue(new ApiError(409, 'changed_retry'))
    render(<BestallningarPage />)
    await user.click(await screen.findByRole('button', { name: /^Återbetalt 285,50 kr/ }))
    await user.click(await screen.findByRole('button', { name: 'Ja, återbetalt' }))
    expect(await screen.findByText(/Någon annan ändrade beställningen nyss/)).toBeInTheDocument()
  })

  it('a handled one in today\'s done list is quiet', async () => {
    listOrders.mockResolvedValue(list([order({ status: 'cancelled', paymentStatus: 'refunded', refundFailed: failed, repayOre: 0 })]))
    render(<BestallningarPage />)
    const done = (await screen.findByText('Avslutade idag (1)')).closest('details')!
    expect(done).not.toHaveAttribute('open')
    expect(within(done).getByText('Återbetalt på annat sätt')).toBeInTheDocument()
    expect(within(done).queryByText(/kom inte fram/)).toBeNull()
  })

  it('still shows a cancelled one whose own refund came back afterwards', async () => {
    onItsDay(late({ status: 'cancelled', cancelledAt: '2026-10-11T08:59:00Z', refundable: 0, refundFailed: failed }))
    render(<BestallningarPage />)
    const section = await screen.findByRole('region', { name: 'Betalda för sent' })
    expect(section).toHaveTextContent(/kom inte fram \(Swish\)/)
  })

  it('shows nothing when older answers lack the field', async () => {
    onItsDay(late({ paidLate: undefined }), [order()])
    render(<BestallningarPage />)
    await screen.findByText('#7')
    await vi.waitFor(() => expect(listOrders.mock.calls.length).toBeGreaterThan(7))
    await act(async () => {})
    expect(screen.queryByRole('region', { name: 'Betalda för sent' })).toBeNull()
    expect(screen.queryByText('#31')).toBeNull()
  })
})

describe('a voided gift card part', () => {
  it('a cancelled order says what to pay back', async () => {
    listOrders.mockResolvedValue(list([order({
      status: 'cancelled', paymentStatus: 'refunded', giftCard: { debitedOre: 20000, refundedOre: 0, unreturnedOre: 20000 },
    })]))
    render(<BestallningarPage />)
    expect(await screen.findByText('Betala tillbaka 200 kr')).toBeVisible()
    expect(screen.getByText(/Avbruten/).textContent).not.toContain('återbetald')
  })

  it('a normal cancel says nothing about paying back', async () => {
    listOrders.mockResolvedValue(list([order({
      status: 'cancelled', paymentStatus: 'refunded', giftCard: { debitedOre: 20000, refundedOre: 20000 },
    })]))
    render(<BestallningarPage />)
    expect(await screen.findByText(/Avbruten, återbetald/)).toBeInTheDocument()
    expect(screen.queryByText(/Betala tillbaka/)).toBeNull()
  })

  it('stays among the late ones, so it is not lost with an earlier day', async () => {
    listOrders.mockResolvedValue(list([order({
      status: 'cancelled', paidLate: true, date: '2026-10-11', cancelledAt: '2026-10-12T10:00:00Z',
      giftCard: { debitedOre: 20000, refundedOre: 0, unreturnedOre: 20000 },
    })]))
    render(<BestallningarPage />)
    const late = await screen.findByRole('region', { name: 'Betalda för sent' })
    expect(within(late).getByText('Betala tillbaka 200 kr')).toBeInTheDocument()
  })
})

describe('BestallningarPage pickup later the same day', () => {
  const SIX = '2026-10-12T16:00:00Z'
  const KITCHEN = '2026-10-12T15:40:00Z'
  const later = (extra: Partial<Order> = {}) =>
    order({ confirmedAt: '2026-10-12T08:00:00Z', pickupAt: SIX, readyEstimate: SIX, kitchenAt: KITCHEN, ...extra })

  it('waits under Senare and moves to Nya by itself when the kitchen should start', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-10-12T15:39:00Z') })
    listOrders.mockResolvedValue(list([later(), order({ orderId: 'b'.repeat(32), number: 8 })]))
    render(<BestallningarPage />)
    const senare = await screen.findByRole('region', { name: 'Senare' })
    expect(within(senare).getByText('Hämtas 18:00')).toBeInTheDocument()
    expect(within(senare).getByText('Till köket 17:40')).toBeInTheDocument()
    expect(within(senare).queryByText('Ny')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Nya' })).queryByText('#7')).toBeNull()
    expect(document.title).toBe('(1) Beställningar')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000)
    })
    expect(within(screen.getByRole('region', { name: 'Nya' })).getByText('#7')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Senare' })).toBeNull()
    expect(document.title).toBe('(2) Beställningar')
  })

  it('can be started before its time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-10-12T12:00:00Z') })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    listOrders.mockResolvedValue(list([later()]))
    moveOrder.mockResolvedValue(later({ status: 'preparing' }))
    render(<BestallningarPage />)
    const senare = await screen.findByRole('region', { name: 'Senare' })
    expect(within(senare).getByText('om 4 h')).toBeInTheDocument()
    await user.click(within(senare).getByRole('button', { name: 'Påbörja nu - skicka sms' }))
    expect(moveOrder).toHaveBeenCalledWith('loc-1', expect.objectContaining({ status: 'confirmed' }), 'preparing')
    expect(await within(screen.getByRole('region', { name: 'Tillagas' })).findByText('#7')).toBeInTheDocument()
  })

  it('shows no Senare group when every order is for now', async () => {
    listOrders.mockResolvedValue(list([order()]))
    render(<BestallningarPage />)
    await screen.findByRole('region', { name: 'Nya' })
    expect(screen.queryByRole('region', { name: 'Senare' })).toBeNull()
  })
})
