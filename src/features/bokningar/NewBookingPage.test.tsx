import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import NewBookingPage from './NewBookingPage'

const apiFetch = vi.fn()
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  apiFetch: (...a: unknown[]) => apiFetch(...a),
  isApiConfigured: () => true,
}))

const getAvailability = vi.fn()
const createManualReservation = vi.fn()
vi.mock('./bookingsApi', async (orig) => ({
  ...(await orig<typeof import('./bookingsApi')>()),
  getAvailability: (...a: unknown[]) => getAvailability(...a),
  createManualReservation: (...a: unknown[]) => createManualReservation(...a),
  todayIn: () => '2026-11-13',
}))

vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({
    tenant: { locations: [{ locationId: 'loc-1', name: 'Sole', timezone: 'Europe/Stockholm' }] },
    locationId: 'loc-1',
    status: 'ready',
  }),
}))

const table = (id: string, x: number, seats: number) => ({
  elementId: id, type: 'table', x, y: 0, z: 2, width: 1.2, height: 0.75, depth: 0.8, rotationY: 0,
  floorId: 'f1', shape: 'rect', seats,
})
const LAYOUT = {
  floors: [{ floorId: 'f1', name: 'Entréplan', level: 0 }],
  elements: [table('t-a', 1, 4), table('t-b', 3, 2), table('t-c', 5, 6)],
}

beforeEach(() => {
  apiFetch.mockReset()
  getAvailability.mockReset()
  createManualReservation.mockReset()
  apiFetch.mockResolvedValue(LAYOUT)
  getAvailability.mockResolvedValue({
    slots: [
      { startTime: '18:00', endTime: '20:00', layoutVersion: 3, tables: [{ tableId: 't-a', seats: 4 }, { tableId: 't-b', seats: 2 }] },
      { startTime: '18:30', endTime: '20:30', layoutVersion: 3, tables: [{ tableId: 't-a', seats: 4 }] },
    ],
  })
})

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/bokningar/ny" element={<NewBookingPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('NewBookingPage', () => {
  it('books on the table map, starting on the Bokningar day', async () => {
    renderAt('/bokningar/ny?datum=2026-11-20')
    expect(screen.getByRole('heading', { name: 'Ny bokning' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Bord 1, 4 pl/ })).toBeInTheDocument()
    await waitFor(() => expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-11-20', { walkIn: false }))
    expect(screen.getByRole('link', { name: 'Tillbaka' })).toHaveAttribute('href', '/bokningar')
  })

  it('ignores a day outside the booking window', async () => {
    renderAt('/bokningar/ny?datum=2025-01-01')
    await screen.findByRole('button', { name: /Bord 1, 4 pl/ })
    await waitFor(() => expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-11-13', { walkIn: false }))
  })

  it('falls back to the time and table list without a published table map', async () => {
    apiFetch.mockResolvedValue({ floors: [], elements: [] })
    renderAt('/bokningar/ny')
    expect(await screen.findByRole('region', { name: 'Ny bokning' })).toBeInTheDocument()
    expect(screen.queryByText('Ingen bordskarta än')).not.toBeInTheDocument()
    // Knappen går att trycka från start och säger då vad som saknas.
    expect(screen.getByRole('button', { name: 'Boka bordet' })).toBeEnabled()
  })
})
