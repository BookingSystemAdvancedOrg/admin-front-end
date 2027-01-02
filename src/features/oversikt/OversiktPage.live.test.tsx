import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import OversiktPage from './OversiktPage'
import { ApiError } from '../../shared/api'
import { refreshNow } from '../../shared/live'

// En tyst omhämtning som delvis misslyckas behåller det som redan syns.

let features: Record<string, boolean> = {}
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({
    tenant: { tenantId: 't1', name: 'Roma', role: 'owner_user', locations: [], entitlements: { maxLocations: null, features } },
    status: 'ready',
    locationId: 'loc-1',
    refresh: async () => null,
  }),
  currentLocation: () => ({ locationId: 'loc-1', name: 'Roma', timezone: 'Europe/Stockholm' }),
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../help/chatState', () => ({ useHelpChatEnabled: () => false }))
vi.mock('./MonthCard', () => ({ MonthCard: ({ showBookings }: { showBookings?: boolean }) => <p>Månaden {showBookings ? 'med bokningar' : 'utan bokningar'}</p> }))
vi.mock('../../shared/bookingTables', () => ({ useBookingLabels: () => ({ labels: null, labelsFor: () => null }) }))
vi.mock('../installningar/locationApi', () => ({ getLocation: vi.fn(async () => ({ locationId: 'loc-1', timezone: 'Europe/Stockholm' })) }))
const getSetup = vi.fn()
vi.mock('./setupApi', () => ({ getSetup: () => getSetup(), skipSetupStep: vi.fn() }))
const listReservations = vi.fn()
const changeStatus = vi.fn()
vi.mock('../bokningar/bookingsApi', async (orig) => ({
  ...(await orig<typeof import('../bokningar/bookingsApi')>()),
  listReservations: (...a: unknown[]) => listReservations(...a),
  changeStatus: (...a: unknown[]) => changeStatus(...a),
}))
const listOrders = vi.fn()
const listLate = vi.fn()
vi.mock('../bestallningar/ordersApi', async (orig) => ({
  ...(await orig<typeof import('../bestallningar/ordersApi')>()),
  listOrders: (...a: unknown[]) => listOrders(...a),
  listLate: (...a: unknown[]) => listLate(...a),
}))
vi.mock('../bestallningar/printApi', async (orig) => ({ ...(await orig<typeof import('../bestallningar/printApi')>()), getPrintStatus: vi.fn(async () => null) }))
const listRequests = vi.fn()
vi.mock('../catering/cateringApi', () => ({ listRequests: (...a: unknown[]) => listRequests(...a) }))

function renderPage() {
  return render(
    <MemoryRouter>
      <OversiktPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T16:00:00Z') })
  localStorage.clear()
  listReservations.mockReset().mockResolvedValue([])
  listOrders.mockReset().mockResolvedValue({ orders: [] })
  listLate.mockReset().mockResolvedValue([])
  listRequests.mockReset().mockResolvedValue([])
  getSetup.mockReset().mockResolvedValue({
    steps: [
      { id: 'menu', label: 'Lägg in menyn', scope: 'tenant', state: 'open', known: true, skippable: false },
      { id: 'layout', label: 'Publicera en bordslayout', scope: 'tenant', state: 'open', known: true, skippable: true },
    ],
  })
})

// Klockan står 17:00 i Stockholm, så att en bokning 18:00 alltid är på väg.
afterEach(() => vi.useRealTimers())

describe('Översikt live refresh', () => {
  it('lists orders that were paid too late as something to handle', async () => {
    features = { ordering: true }
    listLate.mockResolvedValue([{ orderId: 'o9' }])
    renderPage()
    const row = await screen.findByRole('link', { name: /1 beställning betald för sent/ })
    expect(row).toHaveAttribute('href', '/bestallningar?vy=ordrar')
  })

  it('keeps the loaded figures when one quiet call fails', async () => {
    features = { reservations: true, ordering: true, catering: true }
    renderPage()
    expect(await screen.findAllByText('Lägg in menyn')).not.toHaveLength(0)
    expect(screen.queryByText(/kunde inte visas/)).toBeNull()
    // Pulsen börjar lyssna när första hämtningen är inlagd.
    await act(async () => {})
    const before = document.body.textContent
    listReservations.mockRejectedValueOnce(new ApiError(503, 'x', { code: 'service_unavailable' }))
    getSetup.mockRejectedValueOnce(new ApiError(503, 'x', { code: 'service_unavailable' }))
    await act(async () => { refreshNow() })
    await act(async () => {})
    expect(listReservations).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/kunde inte visas/)).toBeNull()
    expect(document.body.textContent).toBe(before)
  })

  it('keeps the loaded bookings when Försök igen for Kom igång fails on them', async () => {
    features = { reservations: true, ordering: true, catering: true }
    const down = new ApiError(503, 'x', { code: 'service_unavailable' })
    listReservations.mockResolvedValueOnce([{
      reservationId: 'r1', customerName: 'Åsa Öberg', partySize: 2, startTime: '18:00', status: 'reserved', tableIds: [], date: '2026-12-23',
    }]).mockRejectedValue(down)
    getSetup.mockRejectedValueOnce(down)
    renderPage()
    expect(await screen.findByText(/Åsa Öberg/)).toBeInTheDocument()
    await act(async () => { screen.getByRole('button', { name: 'Försök igen' }).click() })
    expect(await screen.findAllByText('Lägg in menyn')).not.toHaveLength(0)
    expect(screen.getByText(/Åsa Öberg/)).toBeInTheDocument()
    expect(screen.queryByText(/kunde inte visas/)).toBeNull()
  })

  it('drops the Anlänt error once the guest is no longer waiting', async () => {
    features = { reservations: true }
    const guest = { reservationId: 'r1', customerName: 'Åsa Öberg', partySize: 2, startTime: '18:00', status: 'reserved', tableIds: [], date: '2026-12-23' }
    listReservations.mockResolvedValue([guest])
    changeStatus.mockRejectedValue(new ApiError(503, 'x', { code: 'service_unavailable' }))
    renderPage()
    const arrive = await screen.findByRole('button', { name: 'Anlänt: Åsa Öberg 18:00' })
    await act(async () => {})
    await act(async () => { arrive.click() })
    expect(await screen.findByText(/^Åsa Öberg:/)).toBeInTheDocument()
    // En kollega har redan markerat gästen: nästa hämtning tar bort felet.
    listReservations.mockResolvedValue([{ ...guest, status: 'arrived' }])
    await act(async () => { refreshNow() })
    await waitFor(() => expect(screen.queryByText(/^Åsa Öberg:/)).toBeNull())
  })

  it("never shows yesterday's bookings and orders as today's when the call fails after midnight", async () => {
    features = { reservations: true, ordering: true, catering: true }
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T18:00:00Z') })
    try {
      const down = new ApiError(503, 'x', { code: 'service_unavailable' })
      listReservations.mockResolvedValueOnce([{
        reservationId: 'r1', customerName: 'Åsa Öberg', partySize: 2, startTime: '18:00', status: 'reserved', tableIds: [], date: '2026-12-23',
      }])
      listOrders.mockResolvedValue({ orders: [{
        orderId: 'o1', locationId: 'loc-1', status: 'completed', paymentStatus: 'paid', mode: 'pickup', lines: [], totalAmount: 77700,
        confirmedAt: '2026-12-23T17:00:00Z',
      }] })
      renderPage()
      expect(await screen.findByText(/Åsa Öberg/)).toBeInTheDocument()
      await act(async () => {})
      expect(document.body.textContent).toContain('777')

      vi.setSystemTime(new Date('2026-12-23T23:30:00Z')) // 00:30 den 24:e i Stockholm
      listReservations.mockRejectedValue(down)
      listOrders.mockRejectedValue(down)
      await act(async () => { refreshNow() })
      await act(async () => {})
      expect(listReservations).toHaveBeenLastCalledWith('loc-1', '2026-12-24')
      expect(screen.queryByText(/Åsa Öberg/)).toBeNull()
      expect(screen.getByRole('button', { name: 'Försök igen' })).toBeInTheDocument()
      expect(document.body.textContent).not.toContain('777')
      // Det som inte hör till en dag står kvar.
      expect(screen.getAllByText('Lägg in menyn')).not.toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
