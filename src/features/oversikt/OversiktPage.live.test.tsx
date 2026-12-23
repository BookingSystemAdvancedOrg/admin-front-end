import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
vi.mock('../bokningar/bookingsApi', async (orig) => ({
  ...(await orig<typeof import('../bokningar/bookingsApi')>()),
  listReservations: (...a: unknown[]) => listReservations(...a),
}))
const listOrders = vi.fn()
vi.mock('../bestallningar/ordersApi', async (orig) => ({
  ...(await orig<typeof import('../bestallningar/ordersApi')>()),
  listOrders: (...a: unknown[]) => listOrders(...a),
}))
vi.mock('../bestallningar/printApi', () => ({ getPrintStatus: vi.fn(async () => null) }))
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
  localStorage.clear()
  listReservations.mockReset().mockResolvedValue([])
  listOrders.mockReset().mockResolvedValue({ orders: [] })
  listRequests.mockReset().mockResolvedValue([])
  getSetup.mockReset().mockResolvedValue({
    steps: [
      { id: 'menu', label: 'Lägg in menyn', scope: 'tenant', state: 'open', known: true, skippable: false },
      { id: 'layout', label: 'Publicera en bordslayout', scope: 'tenant', state: 'open', known: true, skippable: true },
    ],
  })
})

describe('Översikt live refresh', () => {
  it('keeps the loaded figures when one quiet call fails', async () => {
    features = { reservations: true, ordering: true, catering: true }
    renderPage()
    expect(await screen.findByText('Lägg in menyn')).toBeInTheDocument()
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
    expect(await screen.findByText('Lägg in menyn')).toBeInTheDocument()
    expect(screen.getByText(/Åsa Öberg/)).toBeInTheDocument()
    expect(screen.queryByText(/kunde inte visas/)).toBeNull()
  })
})
