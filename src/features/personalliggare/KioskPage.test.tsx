import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Outlet, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import * as api from './api'

let tenant: Record<string, unknown> | null
const BISTRO = { locationId: 'loc-1', name: 'Bistro Norr', address: null, timezone: null }
vi.mock('../oversikt/OversiktPage', () => ({ default: () => <h1>Översikt</h1> }))
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant, status: tenant ? 'ready' : 'loading', locationId: 'loc-1', refresh: vi.fn() }),
  currentLocation: () => BISTRO,
}))
vi.mock('../../shared/AdminLayout', () => ({
  AdminLayout: () => (<div data-testid="admin-chrome"><nav aria-label="Meny">Meny</nav><Outlet /></div>),
}))
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), lookupCode: vi.fn(), registerWithCode: vi.fn() }))

const FULL = { role: 'staff_user', entitlements: { maxLocations: null, features: { personalliggare: true } }, locations: [BISTRO], access: { areas: ['personalliggare'] } }

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}
const open = (path = '/personalliggare/kiosk') => render(<MemoryRouter initialEntries={[path]}><App /><Where /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  tenant = FULL
})

describe('KioskPage', () => {
  it('hides the admin chrome and shows only the brand, the place, the clock and the keypad', async () => {
    open()
    expect(await screen.findByRole('heading', { level: 1, name: 'Bistro Norr' })).toBeInTheDocument()
    expect(screen.queryByTestId('admin-chrome')).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lämna kiosk' })).toBeInTheDocument()
    // no list of names without a valid code
    expect(screen.queryByText('På plats nu')).not.toBeInTheDocument()
  })

  it('takes a code from the physical keyboard right away, checks in and says who', async () => {
    vi.mocked(api.lookupCode).mockResolvedValue({ ticket: 't', name: 'Hugo Berg', present: false })
    vi.mocked(api.registerWithCode).mockResolvedValue({ name: 'Hugo Berg', kind: 'check_in', eventTime: '2026-12-02T07:02:00Z' })
    open()
    await screen.findByRole('heading', { level: 1, name: 'Bistro Norr' })
    for (const k of '482913') fireEvent.keyDown(document.body, { key: k })
    expect(await screen.findByRole('heading', { name: 'Hugo Berg' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Checka in' }))
    expect(await screen.findByText('Hugo Berg incheckad 08:02')).toBeInTheDocument()
  })

  it('Lämna kiosk goes back to the ledger inside the admin chrome', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Lämna kiosk' }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/personalliggare$/))
    expect(screen.getByTestId('admin-chrome')).toBeInTheDocument()
  })

  it('goes back to the overview when the plan has no personalliggare', async () => {
    tenant = { ...FULL, entitlements: { maxLocations: null, features: {} } }
    open()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/))
    expect(screen.queryByRole('img', { name: /Kod:/ })).not.toBeInTheDocument()
  })

  it('goes back when the staff member has no access to the area', async () => {
    tenant = { ...FULL, access: { areas: [] } }
    open()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/))
  })

  it('clock ticks along without a network call', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2026-12-02T07:02:00Z'))
    open()
    expect(await screen.findByLabelText('Klockan')).toHaveTextContent('08:02')
    act(() => { vi.advanceTimersByTime(10 * 60_000) })
    expect(screen.getByLabelText('Klockan')).toHaveTextContent('08:12')
    vi.useRealTimers()
  })
})
