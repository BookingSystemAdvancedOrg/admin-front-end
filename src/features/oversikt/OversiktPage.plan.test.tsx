import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OversiktPage from './OversiktPage'
import { ApiError } from '../../shared/api'
import { markPlanPending, resetPlanPending } from '../../shared/planPending'

// Översikt med restaurangens plan: det som inte ingår syns inte och hämtas inte.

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

describe('Översikt follows the plan', () => {
  it('without reservations: no bookings card, tile, month booking figures, layout step or link, and no booking calls', async () => {
    features = { catering: true }
    renderPage()
    expect(await screen.findByText('Lägg in menyn')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Dagens bokningar' })).toBeNull()
    expect(screen.queryByText('Bokningar idag')).toBeNull()
    expect(screen.queryByText(/kunde inte visas/)).toBeNull()
    expect(screen.queryByText('Publicera en bordslayout')).toBeNull()
    expect(screen.getByText('Månaden utan bokningar')).toBeInTheDocument()
    const links = within(screen.getByRole('region', { name: 'Genvägar' })).getAllByRole('link').map((a) => a.textContent)
    expect(links.some((l) => l?.includes('Redigera layout'))).toBe(false)
    expect(listReservations).not.toHaveBeenCalled()
    expect(listOrders).not.toHaveBeenCalled()
    expect(listRequests).toHaveBeenCalled()
  })

  it('with reservations: the bookings card, the tile and the layout step are there', async () => {
    features = { reservations: true }
    renderPage()
    expect(await screen.findByRole('region', { name: 'Dagens bokningar' })).toBeInTheDocument()
    expect(screen.getByText('Bokningar idag')).toBeInTheDocument()
    expect(await screen.findByText('Publicera en bordslayout')).toBeInTheDocument()
    expect(screen.getByText('Månaden med bokningar')).toBeInTheDocument()
    expect(listReservations).toHaveBeenCalled()
  })

  it('with nothing that has data: no month card and no Att hantera', async () => {
    features = {}
    renderPage()
    expect(await screen.findByText('Lägg in menyn')).toBeInTheDocument()
    expect(screen.queryByText(/^Månaden (med|utan) bokningar/)).toBeNull()
    expect(screen.queryByText('Att hantera')).toBeNull()
  })

  it('a stale plan gate (403 feature_not_in_plan) shows loading, never Booqys fel with Rapportera', async () => {
    features = { reservations: true }
    listReservations.mockReset().mockImplementation(async () => {
      // Som api.ts: svaret markerar att planen ändras innan felet kastas.
      markPlanPending()
      throw new ApiError(403, 'feature_not_in_plan', { fromServer: true })
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Dagens bokningar' })
    await screen.findByText('Lägg in menyn')
    expect(within(card).queryByText(/kunde inte visas/)).toBeNull()
    expect(within(card).queryByRole('button', { name: /Rapportera/ })).toBeNull()
    expect(within(card).getAllByRole('status').length).toBeGreaterThan(0)
    resetPlanPending()
  })
})
