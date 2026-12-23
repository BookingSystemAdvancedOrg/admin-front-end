import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import BokningarPage from './BokningarPage'
import { ApiError } from '../../shared/api'

const listReservations = vi.fn()
vi.mock('./bookingsApi', async (orig) => ({
  ...(await orig<typeof import('./bookingsApi')>()),
  listReservations: (...a: unknown[]) => listReservations(...a),
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: null, error: false }),
}))
const location = { locationId: 'loc-1', name: 'Roma', timezone: 'Europe/Stockholm' }
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant: { role: 'owner_user', locations: [location] }, locationId: 'loc-1', status: 'ready' }),
  currentLocation: () => location,
}))

describe('BokningarPage when the day was never loaded', () => {
  it('shows no empty day and no zeros, and offers a retry', async () => {
    listReservations.mockRejectedValueOnce(new ApiError(0, 'offline', { code: 'network' })).mockResolvedValue([])
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    const retry = await screen.findByRole('button', { name: /Försök igen/ })
    expect(screen.queryByText('Inga bokningar.')).toBeNull()
    const tiles = screen.getByRole('region', { name: 'Dagens siffror' })
    expect(tiles.textContent).not.toMatch(/\d/)
    await userEvent.click(retry)
    expect(await screen.findByText('Inga bokningar.')).toBeInTheDocument()
  })
})
