import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyKeysIn, PRICE_WORDS } from '../../shared/support'
import { saveSettings, DEFAULT_SETTINGS } from './cateringApi'
import type { CateringRequest } from './cateringApi'
import CateringRequestPage from './CateringRequestPage'
import CateringPage from './CateringPage'

const api = vi.hoisted(() => ({ bodies: [] as unknown[], support: true }))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => true,
  apiFetch: (url: string, init?: { body?: string }) => {
    if (init?.body) api.bodies.push(JSON.parse(init.body))
    if (url.endsWith('/requests')) return Promise.resolve({ requests: [REQ] })
    if (url.includes('/requests/')) return Promise.resolve(REQ)
    return Promise.resolve({})
  },
}))
vi.mock('../../shared/support', async (orig) => ({
  ...(await orig<typeof import('../../shared/support')>()),
  isSupportNow: () => api.support,
}))
vi.mock('../../shared/tenant', () => ({
  useTenant: () => ({ tenant: { role: 'owner_user', support: { name: 'Anna', expiresAt: null } } }),
  currentLocation: () => null,
}))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1>,
}))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'support' }) }))
vi.mock('../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))
vi.mock('../../shared/orderAlert/store', () => ({ feedCatering: () => {}, settleCatering: () => {} }))

// What the server sends to support: no money-named key at all.
const REQ = {
  requestId: 'req-1', locationId: 'loc-1', status: 'requested', version: 1, customerType: 'private',
  customerName: 'Anna Andersson', customerEmail: 'anna@example.se', customerPhone: '+46701234567',
  deliveryDate: '2027-02-20', deliveryTime: '12:00', fulfilment: 'pickup', createdAt: '2026-10-12T10:00:00Z',
  guests: 20, request: { lines: [{ name: 'Lasagne', quantity: 20 }], portions: 20 }, capacityLeft: null,
} as unknown as CateringRequest

beforeEach(() => {
  api.bodies = []
  api.support = true
})

describe('catering for Booqy-support', () => {
  it('saves settings without money, recipients, terms or delivery bands', async () => {
    await saveSettings('loc-1', {
      ...DEFAULT_SETTINGS, notifyEmail: 'a@b.se', notifyPhone: '+46701234567', terms: 'Villkor',
      deliveryBands: [{ upToKm: 10, price: 250 }], maxDeliveryKm: 10, originAddress: 'Storgatan 1',
    })
    const body = api.bodies[0] as Record<string, unknown>
    expect(moneyKeysIn(body, PRICE_WORDS)).toEqual([])
    for (const key of ['notifyEmail', 'notifyPhone', 'terms', 'deliveryBands', 'maxDeliveryKm', 'paymentTermsDays',
      'cleaningFeePerTray', 'priceWithinLimit', 'priceBeyondLimit']) {
      expect(body).not.toHaveProperty(key)
    }
    expect(body).toMatchObject({ originAddress: 'Storgatan 1', minGuests: 15 })
  })

  it('keeps the full body for an owner', async () => {
    api.support = false
    await saveSettings('loc-1', { ...DEFAULT_SETTINGS, notifyEmail: 'a@b.se' })
    expect(api.bodies[0]).toMatchObject({ notifyEmail: 'a@b.se', paymentTermsDays: 30 })
  })

  it('shows the request without offer, signing, documents or amounts', async () => {
    renderRequest()
    expect(await screen.findByText('Anna Andersson', { selector: 'dd' })).toBeInTheDocument()
    expect(screen.getByText('20 × Lasagne')).toBeInTheDocument()
    for (const hidden of [/Totalt inkl/, /moms/i, /signera/i, /Skicka offerten/, /Återbetala/, /Avboka/, /Ladda ner/, /NaN|undefined/, /\d kr/]) {
      expect(screen.queryByText(hidden)).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: /offert/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Neka förfrågan' })).toBeInTheDocument()
  })

  it('declines with a reason only', async () => {
    const user = userEvent.setup()
    renderRequest()
    await user.click(await screen.findByRole('button', { name: 'Neka förfrågan' }))
    await user.click(await screen.findByRole('button', { name: 'Ja, neka förfrågan' }))
    const body = api.bodies[0] as Record<string, unknown>
    expect(Object.keys(body)).toEqual(['reason'])
    expect(moneyKeysIn(body, PRICE_WORDS)).toEqual([])
  })

  it('lists requests without the amount column or value tile', async () => {
    render(<MemoryRouter><CateringPage /></MemoryRouter>)
    expect(await screen.findByText('Anna Andersson')).toBeInTheDocument()
    expect(screen.queryByText('Belopp')).not.toBeInTheDocument()
    expect(screen.queryByText('Värde pågående')).not.toBeInTheDocument()
    expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument()
  })
})

function renderRequest() {
  return render(
    <MemoryRouter initialEntries={['/catering/loc-1/req-1']}>
      <Routes><Route path="/catering/:locationId/:requestId" element={<CateringRequestPage />} /></Routes>
    </MemoryRouter>,
  )
}
