import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import KitchenFullscreenPage from './KitchenFullscreenPage'

vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant: { role: 'owner_user' } }),
  hasFeature: () => true,
}))
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: null, error: false }),
}))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'owner' }) }))
vi.mock('../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))

describe('KitchenFullscreenPage', () => {
  it('has a way back to Köksskärm and says when the screen may go dark', async () => {
    render(<MemoryRouter><KitchenFullscreenPage /></MemoryRouter>)
    expect(await screen.findByRole('link', { name: 'Stäng helskärm' })).toHaveAttribute('href', '/bestallningar?vy=kok')
    // jsdom has no wake lock, as a device that refuses it.
    expect(await screen.findByText('Skärmen kan slockna')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
