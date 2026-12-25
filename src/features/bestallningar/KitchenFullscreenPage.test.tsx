import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

const getPrintStatus = vi.fn()
vi.mock('./printApi', async (orig) => ({
  ...(await orig<typeof import('./printApi')>()),
  getPrintStatus: () => getPrintStatus(),
}))

beforeEach(() => {
  localStorage.clear()
  getPrintStatus.mockReset().mockResolvedValue(null)
})

describe('KitchenFullscreenPage', () => {
  it('opens on the station in the address and closes back to the one chosen here', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/bestallningar/kok?station=bar']}><KitchenFullscreenPage /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: /^Bar/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: /^Kök/ }))
    await user.click(screen.getByRole('button', { name: 'Avhämtning' }))
    expect(screen.getByRole('link', { name: 'Stäng helskärm' }))
      .toHaveAttribute('href', '/bestallningar?vy=kok&station=kok&kalla=avhamtning')
  })

  it('says when the printer is down, without a button to the tickets already on screen', async () => {
    getPrintStatus.mockResolvedValue({ autoPrint: true, printerConfigured: true, online: false, unprinted: 2, failed: 0, orders: {} })
    render(<MemoryRouter><KitchenFullscreenPage /></MemoryRouter>)
    expect(await screen.findByRole('group', { name: 'Skrivarfel' })).toHaveTextContent('Köket skriver inte ut · 2 bongar väntar')
    expect(screen.getByRole('link', { name: 'Skrivare' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Visa bongar' })).toBeNull()
  })

  it('has a way back to Köksskärm and says when the screen may go dark', async () => {
    render(<MemoryRouter><KitchenFullscreenPage /></MemoryRouter>)
    expect(await screen.findByRole('link', { name: 'Stäng helskärm' })).toHaveAttribute('href', '/bestallningar?vy=kok')
    // jsdom has no wake lock, as a device that refuses it.
    expect(await screen.findByText('Skärmen kan slockna')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
