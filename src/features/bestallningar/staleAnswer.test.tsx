import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BestallningarPage from './BestallningarPage'
import { KitchenDisplay } from './KitchenDisplay'
import type { Order, OrderList } from './ordersApi'
import type { StationTicket } from './printApi'
import { resetOrderAlerts } from '../../shared/orderAlert/store'

const playOrderAlert = vi.fn(() => Promise.resolve('played'))
vi.mock('../../shared/orderAlert/alertSound', () => ({ playOrderAlert: () => playOrderAlert(), onOrderAudioUnlocked: () => () => {} }))
const listOrders = vi.fn()
const moveOrder = vi.fn()
vi.mock('./ordersApi', async (orig) => ({
  ...(await orig<typeof import('./ordersApi')>()),
  listOrders: (...a: unknown[]) => listOrders(...a),
  listLate: async () => [],
  moveOrder: (...a: unknown[]) => moveOrder(...a),
}))
const listTickets = vi.fn()
const setTicketStatus = vi.fn()
vi.mock('./printApi', async (orig) => ({
  ...(await orig<typeof import('./printApi')>()),
  getRouting: async () => ({ stations: [{ stationId: 'kok', name: 'Kök', printerIds: [] }] }),
  getPrintStatus: async () => null,
  listTickets: () => listTickets(),
  setTicketStatus: (...a: unknown[]) => setTicketStatus(...a),
}))
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant: { role: 'owner_user' } }),
  useFeatureOn: () => true,
}))
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: null, error: false }),
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: () => null }))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'owner' }) }))
vi.mock('../../shared/location', () => ({ useLocationId: () => ({ locationId: 'loc-1', resolving: false }) }))

const order = (n: number, status: Order['status'] = 'confirmed'): Order => ({
  orderId: `order-${n}`, locationId: 'loc-1', number: n, status, mode: 'pickup', lines: [], totalAmount: 100,
})
const list = (orders: Order[]): OrderList => ({ date: '2026-10-12', ordering: { open: true }, orders })

/** Nästa hämtning står kvar tills testet svarar. */
function slow<T>(mock: ReturnType<typeof vi.fn>) {
  let answer!: (value: T) => void
  mock.mockReturnValueOnce(new Promise<T>((resolve) => { answer = resolve }))
  return (value: T) => act(async () => answer(value))
}
const poll = () => act(async () => { window.dispatchEvent(new Event('online')) })

beforeEach(() => {
  window.history.replaceState(null, '', '/bestallningar?vy=ordrar')
  sessionStorage.clear()
  resetOrderAlerts()
  playOrderAlert.mockClear()
  listOrders.mockReset()
  moveOrder.mockReset()
  listTickets.mockReset()
  setTicketStatus.mockReset()
})
afterEach(() => resetOrderAlerts())

describe('ett svar som hämtades före en ändring', () => {
  it('flyttar inte tillbaka kortet, och en ny beställning i det ljuder vid nästa hämtning', async () => {
    const user = userEvent.setup()
    listOrders.mockResolvedValue(list([order(7)]))
    moveOrder.mockResolvedValue(order(7, 'preparing'))
    render(<BestallningarPage />)
    await screen.findByRole('region', { name: 'Nya' })
    const answer = slow<OrderList>(listOrders)
    await poll()
    await user.click(screen.getByRole('button', { name: 'Påbörja - skicka sms' }))
    await answer(list([order(8), order(7)]))
    expect(within(screen.getByRole('region', { name: 'Tillagas' })).getByText('#7')).toBeInTheDocument()
    expect(playOrderAlert).not.toHaveBeenCalled()
    listOrders.mockResolvedValue(list([order(8), order(7, 'preparing')]))
    await poll()
    expect(within(screen.getByRole('region', { name: 'Nya' })).getByText('#8')).toBeInTheDocument()
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
  })

  it('flyttar inte tillbaka bongen på köksskärmen', async () => {
    const user = userEvent.setup()
    const ticket: StationTicket = {
      sourceId: 'o1', orderId: 'o1', stationId: 'kok', stationName: 'Kök', status: 'sent', number: 12, mode: 'pickup', allergy: false,
      entries: [{ name: 'Soppa', quantity: 1, course: 'mains' }],
    }
    listTickets.mockResolvedValue([ticket])
    setTicketStatus.mockResolvedValue({ ...ticket, status: 'preparing' })
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
    await screen.findByRole('button', { name: 'Påbörja' })
    const answer = slow<StationTicket[]>(listTickets)
    await poll()
    await user.click(screen.getByRole('button', { name: 'Påbörja' }))
    await answer([ticket])
    expect(screen.queryByRole('button', { name: 'Påbörja' })).toBeNull()
  })
})

describe('en öppen restaurang efter midnatt', () => {
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
  it('behåller gårdagens obetjänade beställning på tavlan när datumet byts, och den går att göra klar', async () => {
    const user = userEvent.setup()
    const cooking = { ...order(7, 'preparing'), confirmedAt: ago(10) }
    const forgotten = { ...order(3, 'preparing'), confirmedAt: ago(13 * 60) }
    let day = list([cooking, forgotten])
    const days = () => listOrders.mockImplementation(async (_l: string, date?: string) =>
      !date ? day : { ...list(date === '2026-10-12' ? [cooking, forgotten] : []), date })
    days()
    moveOrder.mockResolvedValue({ ...cooking, status: 'ready' })
    render(<BestallningarPage />)
    await screen.findByText('#7')
    expect(screen.queryByText('Igår')).toBeNull()

    day = { ...list([]), date: '2026-10-13' }
    await poll()
    const cooks = screen.getByRole('region', { name: 'Tillagas' })
    expect(await within(cooks).findByText('#7')).toBeInTheDocument()
    expect(within(cooks).getByText('Igår')).toBeInTheDocument()
    expect(screen.queryByText('#3')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Klar - skicka sms' }))
    expect(moveOrder).toHaveBeenCalledWith('loc-1', expect.objectContaining({ orderId: 'order-7' }), 'ready')
    expect(await within(screen.getByRole('region', { name: 'Klara' })).findByText('#7')).toBeInTheDocument()
  })

  it('hämtar den också när sidan öppnas efter midnatt', async () => {
    listOrders.mockImplementation(async (_l: string, date?: string) =>
      !date ? { ...list([]), date: '2026-10-13' }
        : { ...list(date === '2026-10-12' ? [{ ...order(9), confirmedAt: ago(20) }] : []), date })
    render(<BestallningarPage />)
    const fresh = await screen.findByRole('region', { name: 'Nya' })
    expect(await within(fresh).findByText('#9')).toBeInTheDocument()
  })

  it('behåller kortet när gårdagen inte går att hämta vid midnatt, och nya beställningar väntar inte på den', async () => {
    const cooking = { ...order(7, 'preparing'), confirmedAt: ago(10) }
    let today = list([cooking])
    let yesterday: () => Promise<OrderList> = async () => list([])
    listOrders.mockImplementation((_l: string, date?: string) => (date ? yesterday() : Promise.resolve(today)))
    render(<BestallningarPage />)
    await screen.findByText('#7')

    today = { ...list([]), date: '2026-10-13' }
    yesterday = () => Promise.reject(new Error('offline'))
    await poll()
    expect(screen.getByText('#7')).toBeInTheDocument()

    today = { ...list([order(1)]), date: '2026-10-13' }
    yesterday = () => new Promise(() => {}) // hänger
    await poll()
    expect(screen.getByText('#1')).toBeInTheDocument()
    expect(screen.getByText('#7')).toBeInTheDocument()
  })

  it('en avbruten från igår står kvar tills gästen har fått pengarna', async () => {
    const user = userEvent.setup()
    const cooking = { ...order(7, 'preparing'), confirmedAt: ago(10) }
    listOrders.mockImplementation(async (_l: string, date?: string) =>
      !date ? { ...list([]), date: '2026-10-13' } : { ...list(date === '2026-10-12' ? [cooking] : []), date })
    moveOrder.mockResolvedValue({ ...cooking, status: 'cancelled', repayOre: 10000 })
    render(<BestallningarPage />)
    await screen.findByText('#7')
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    await user.click(screen.getByRole('button', { name: /avbryt/i }))
    expect(await screen.findByRole('button', { name: /^Återbetalt 100/ })).toBeInTheDocument()
    expect(screen.getByText('Igår')).toBeInTheDocument()
  })
})
