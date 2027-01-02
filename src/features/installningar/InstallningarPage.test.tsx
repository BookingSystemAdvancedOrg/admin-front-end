import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../shared/api'
import InstallningarPage from './InstallningarPage'
import { EMPTY_BUSINESS_HOURS } from './data'

const getLocation = vi.fn()
const updateLocation = vi.fn()
vi.mock('./locationApi', async (orig) => ({
  ...(await orig<typeof import('./locationApi')>()),
  getLocation: (...a: unknown[]) => getLocation(...a),
  updateLocation: (...a: unknown[]) => updateLocation(...a),
}))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  apiFetch: vi.fn(async () => ({ items: [] })),
}))
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 's1', groups: ['owner_user'] }),
}))
vi.mock('../../shared/location', async (orig) => ({
  ...(await orig<typeof import('../../shared/location')>()),
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant, refresh: async () => {} }),
}))
let tenant: unknown = null
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ actions }: { actions?: ReactNode }) => <div>{actions}</div>,
}))

const LOCATION = {
  locationId: 'loc-1', name: 'Roma', address: 'Storgatan 1', email: 'roma@example.se', phoneNumber: '',
  timezone: 'Europe/Stockholm', businessHours: EMPTY_BUSINESS_HOURS, bookingDurationHours: 2, gracePeriodHours: 0.25,
}

/** Nätet: av tills testet slår på det (flera kort läser platsen). */
let offline: boolean

beforeEach(() => {
  offline = true
  getLocation.mockReset()
  getLocation.mockImplementation(async () => {
    if (offline) throw new api.ApiError(504, 'timeout')
    return LOCATION
  })
})

const open = () => render(<MemoryRouter initialEntries={['/installningar#profil']}><InstallningarPage /></MemoryRouter>)
const field = (label: string) => screen.getByLabelText(label, { selector: 'input' })

describe('InstallningarPage, platsen kunde inte hämtas', () => {
  it('fills the form when the network is back, and keeps what you typed', async () => {
    const user = userEvent.setup()
    open()
    await screen.findAllByRole('button', { name: 'Försök igen' })
    await user.type(field('Adress'), 'Nya gatan 2')
    offline = false
    fireEvent(window, new Event('online'))
    await waitFor(() => expect(field('Namn')).toHaveValue('Roma'))
    expect(field('Adress')).toHaveValue('Nya gatan 2')
    expect(screen.queryByRole('button', { name: 'Försök igen' })).not.toBeInTheDocument()
  })

  it('loads on Försök igen', async () => {
    const user = userEvent.setup()
    open()
    const [retry] = await screen.findAllByRole('button', { name: 'Försök igen' })
    offline = false
    await user.click(retry)
    await waitFor(() => expect(field('Namn')).toHaveValue('Roma'))
    expect(screen.queryByRole('button', { name: 'Försök igen' })).not.toBeInTheDocument()
  })
})

describe('InstallningarPage, plats utan e-post och telefon', () => {
  beforeEach(() => {
    tenant = { role: 'owner_user', entitlements: { features: {} }, stripe: {}, notifications: {}, locations: [] }
    offline = false
    updateLocation.mockReset()
    updateLocation.mockResolvedValue(undefined)
    getLocation.mockImplementation(async () => ({ ...LOCATION, email: undefined, phoneNumber: undefined }))
  })

  it('saves the rest while both are untouched', async () => {
    const user = userEvent.setup()
    open()
    await waitFor(() => expect(field('Namn')).toHaveValue('Roma'))
    await user.type(field('Adress'), ' B')
    await user.click(await screen.findByRole('button', { name: 'Spara ändringar' }))
    await waitFor(() => expect(updateLocation).toHaveBeenCalledWith('loc-1', { address: 'Storgatan 1 B' }))
  })

  it('still checks a contact field that was changed', async () => {
    const user = userEvent.setup()
    open()
    await waitFor(() => expect(field('Namn')).toHaveValue('Roma'))
    await user.type(field('E-post'), 'roma@example.se')
    await user.click(await screen.findByRole('button', { name: 'Spara ändringar' }))
    await waitFor(() => expect(field('Telefon')).toHaveAttribute('aria-invalid', 'true'))
    expect(updateLocation).not.toHaveBeenCalled()
  })
})
