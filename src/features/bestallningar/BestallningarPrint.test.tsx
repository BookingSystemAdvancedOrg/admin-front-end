import { MemoryRouter } from 'react-router-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BestallningarPage from './BestallningarPage'
import { printFault } from './printApi'
import type { Order } from './ordersApi'
import type { PrintStatus } from './printApi'

const listOrders = vi.fn()
const getPrintStatus = vi.fn()
const reprintOrder = vi.fn()
vi.mock('./ordersApi', async (orig) => ({
  ...(await orig<typeof import('./ordersApi')>()),
  listOrders: (...a: unknown[]) => listOrders(...a),
  listLate: async () => [],
}))
vi.mock('./printApi', async (orig) => ({
  ...(await orig<typeof import('./printApi')>()),
  getPrintStatus: (...a: unknown[]) => getPrintStatus(...a),
  reprintOrder: (...a: unknown[]) => reprintOrder(...a),
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'owner' }) }))
vi.mock('../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))

const ORDER: Order = {
  orderId: 'a'.repeat(32), locationId: 'loc-1', number: 7, status: 'confirmed', mode: 'pickup',
  lines: [{ menuItemId: 'pizza', name: 'Margherita', unitPrice: 12500, quantity: 2, total: 25000, vatRate: 6 }],
  totalAmount: 25000, customerName: 'Anna', confirmedAt: '2026-10-12T16:00:00Z',
}
const STATUS: PrintStatus = {
  autoPrint: true, printerConfigured: true, online: false, lastSeenAt: '2026-10-12T15:00:00Z',
  unprinted: 1, failed: 0, orders: { [ORDER.orderId]: 'PENDING' },
}

beforeEach(() => {
  window.history.replaceState(null, '', '/bestallningar?vy=ordrar')
  listOrders.mockReset().mockResolvedValue({ date: '2026-10-12', ordering: { open: true }, orders: [ORDER] })
  getPrintStatus.mockReset().mockResolvedValue(STATUS)
  reprintOrder.mockReset()
})

describe('BestallningarPage printing', () => {
  it('raises the printer fault only when the kitchen is not getting tickets', () => {
    expect(printFault(null)).toBeNull()
    expect(printFault({ ...STATUS, printerConfigured: false })).toBeNull()
    // Vanlig kö hos en skrivare som svarar.
    expect(printFault({ ...STATUS, online: true, unprinted: 3 })).toBeNull()
    expect(printFault({ ...STATUS, unprinted: 0 })?.text).toBe('Skrivaren svarar inte')
    expect(printFault({ ...STATUS, unprinted: 3 })?.text).toBe('Köket skriver inte ut · 3 bongar väntar')
    expect(printFault({ ...STATUS, online: true, unprinted: 5, failed: 1 })?.text).toBe('Köket skriver inte ut · 1 bong väntar')
    expect(printFault({ ...STATUS, online: true, offline: ['Bar'], unprinted: 0 })?.offline).toEqual(['Bar'])
  })

  it('raises it for a printer that calls in but cannot print, and for tickets that have waited too long', () => {
    const ok: PrintStatus = { ...STATUS, online: true, unprinted: 0 }
    expect(printFault({ ...ok, reason: 'paper' })).toMatchObject({ text: 'Slut på papper', help: expect.stringContaining('pappersrulle') })
    expect(printFault({ ...ok, reason: 'cover', unprinted: 2, waiting: 1 })?.text).toBe('Köket skriver inte ut · Luckan är öppen · 2 bongar väntar')
    expect(printFault({ ...ok, reason: 'error' })?.text).toBe('Skrivaren har ett fel')
    expect(printFault({ ...ok, unprinted: 4, waiting: 1 })?.text).toBe('Köket skriver inte ut · 1 bong väntar')
    expect(printFault({ ...ok, unprinted: 4, waiting: 0 })).toBeNull()
    // Hör skrivaren inte av sig är dess senaste fel gammalt.
    expect(printFault({ ...STATUS, unprinted: 0, reason: 'paper' })?.text).toBe('Skrivaren svarar inte')
  })

  it('shows the fault row once, with a way to the tickets', async () => {
    render(<MemoryRouter><BestallningarPage /></MemoryRouter>)
    expect(await screen.findByRole('group', { name: 'Skrivarfel' })).toHaveTextContent('Köket skriver inte ut · 1 bong väntar')
    await userEvent.click(screen.getByRole('button', { name: 'Visa bongar' }))
    // På köksskärmen syns bongarna redan: larmet står kvar utan en knapp som inte gör något.
    expect(screen.getByRole('group', { name: 'Skrivarfel' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Visa bongar' })).toBeNull()
  })

  it('has no reprint button on an order', async () => {
    render(<BestallningarPage />)
    await screen.findByText('#7')
    expect(screen.queryByRole('button', { name: 'Skriv ut igen' })).toBeNull()
  })

  it('shows each station\'s ticket state and the line\'s allergy on the order', async () => {
    listOrders.mockResolvedValue({ date: '2026-10-12', ordering: { open: true }, orders: [{
      ...ORDER, lines: [{ ...ORDER.lines[0], note: 'ingen lök', allergy: 'jordnötsallergi' }] }] })
    getPrintStatus.mockResolvedValue({ ...STATUS, tickets: { [ORDER.orderId]: [
      { stationId: 'kok', stationName: 'Kök', status: 'preparing', allergy: true },
      { stationId: 'bar', stationName: 'Bar', status: 'sent', allergy: false }] } })
    render(<BestallningarPage />)
    const stations = await screen.findByRole('list', { name: 'Bongar per station' })
    expect(within(stations).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Kök: tillagas', 'Bar: skickad'])
    expect(screen.getByText('Allergi: jordnötsallergi')).toBeInTheDocument()
    expect(screen.getByText('ingen lök')).toBeInTheDocument()
  })
})
