import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import GoogleProfileCard from './GoogleProfileCard'
import * as api from './api'

vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant: { support: { name: 'Anna', expiresAt: null } } }) }))
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getConnection: vi.fn(), listGoogleLocations: vi.fn(), getLocationView: vi.fn(),
}))

const view: api.LocationView = {
  preview: { regularHours: { periods: [] }, specialHours: { specialHourPeriods: [] } },
  reviewSettings: { enabled: false, sources: ['booking'], channels: ['email'], delayMinutes: 120, minDaysBetween: 90, version: 0 },
  stats: { sent30d: 0, skipped30d: 0, clicks30d: 0 },
}
const renderCard = () => render(<MemoryRouter><GoogleProfileCard locationId="loc-1" /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.getLocationView).mockResolvedValue(view)
  vi.mocked(api.listGoogleLocations).mockResolvedValue({ locations: [] })
})

describe('Google profile for Booqy-support', () => {
  it('cannot connect Google when it is not connected', async () => {
    vi.mocked(api.getConnection).mockResolvedValue({ status: 'disconnected' })
    renderCard()
    expect(await screen.findByText(/Restaurangens ägare kopplar Google/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Koppla Google' })).not.toBeInTheDocument()
  })

  it('cannot disconnect Google when it is connected', async () => {
    vi.mocked(api.getConnection).mockResolvedValue({ status: 'connected' })
    renderCard()
    expect(await screen.findByText('Google-profil')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Koppla bort/ })).not.toBeInTheDocument()
  })
})
