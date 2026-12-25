import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyKeysIn, PRICE_WORDS } from '../../shared/support'
import CateringkalkylPage from './CateringkalkylPage'

const api = vi.hoisted(() => ({ bodies: [] as { url: string; body: Record<string, unknown> }[] }))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => true,
  apiFetch: (url: string, init?: { method?: string; body?: string }) => {
    if (init?.body) api.bodies.push({ url, body: JSON.parse(init.body) })
    if (url.endsWith('/discount-tiers')) return Promise.resolve({ tiers: [] })
    if (url.includes('/menu/dishes')) return Promise.resolve({ dishes: [] })
    if (url.includes('/menu/packages')) return Promise.resolve({ packages: [] })
    return Promise.resolve(init?.body ? JSON.parse(init.body) : {})
  },
}))
vi.mock('../../shared/support', async (orig) => ({
  ...(await orig<typeof import('../../shared/support')>()),
  isSupportNow: () => true,
}))
// The server sends no money-named key to support, and delivery bands without price.
vi.mock('../installningar/locationApi', () => ({
  getLocation: () => Promise.resolve({ cateringSettings: {
    enabled: false, minPortions: 15, minGuests: 15, originAddress: '', deliveryArea: 'Malmö',
    deliveryBands: [{ upToKm: 10 }, { upToKm: 25 }],
  } }),
}))
vi.mock('../meny/menuApi', () => ({
  listMenuItems: () => Promise.resolve([]), getPublicMenu: () => Promise.resolve([]),
  toDish: (x: unknown) => x, publicToDish: (x: unknown) => x,
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../../shared/tenant', () => ({
  useTenant: () => ({ tenant: { role: 'owner_user', support: { name: 'Anna', expiresAt: null } } }),
}))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'support' }) }))
vi.mock('../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))

beforeEach(() => { api.bodies = [] })

describe('Cateringkalkyl for Booqy-support', () => {
  it('hides prices, notification recipients, terms and signing settings', async () => {
    render(<CateringkalkylPage />, { wrapper: MemoryRouter })
    await screen.findByLabelText('Minsta antal gäster')
    for (const label of [/Nya förfrågningar till e-post/, /Nya förfrågningar till mobil/, /Villkor/, /Fakturan ska vara betald/,
      /Pris per bleck/, /Intervall 1, pris/, /Sista dag att signera/, /Osignerad offert/]) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument()
    }
    expect(screen.queryByText('Retur av utrustning')).not.toBeInTheDocument()
    expect(screen.queryByText('Moms och servering')).not.toBeInTheDocument()
    expect(screen.queryByText(/utan BankID/)).not.toBeInTheDocument()
    // Only the lead-time rules keep their add button; the delivery price intervals are gone.
    expect(screen.getAllByRole('button', { name: '+ Lägg till intervall' })).toHaveLength(1)
    expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument()
    expect(screen.getByText('Max 25 km')).toBeInTheDocument()
  })

  it('saves a body without money, recipients, terms or delivery bands', async () => {
    const user = userEvent.setup()
    render(<CateringkalkylPage />, { wrapper: MemoryRouter })
    await user.type(await screen.findByLabelText('Leveranser utgår från'), 'Storgatan 1')
    await user.click(screen.getByRole('button', { name: 'Spara inställningar' }))
    const put = api.bodies.find((b) => b.url.endsWith('/catering/settings'))!
    expect(put.body.originAddress).toBe('Storgatan 1')
    expect(moneyKeysIn(put.body, PRICE_WORDS)).toEqual([])
    for (const key of ['notifyEmail', 'notifyPhone', 'terms', 'deliveryBands', 'maxDeliveryKm', 'paymentTermsDays']) {
      expect(put.body).not.toHaveProperty(key)
    }
  })
})
