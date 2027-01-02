import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyKeysIn, PRICE_WORDS } from '../../shared/support'
import MarknadsforingPage from './MarknadsforingPage'
import type { Campaign, Overview, Template } from './marketingApi'

const api = vi.hoisted(() => ({
  getOverview: vi.fn(), listTemplates: vi.fn(), listStarters: vi.fn(), listCampaigns: vi.fn(), updateCampaign: vi.fn(),
  createCampaign: vi.fn(), audienceSize: vi.fn(), listSubscribers: vi.fn(), exportSubscribers: vi.fn(),
}))
vi.mock('./marketingApi', async (orig) => {
  const real = await orig<typeof import('./marketingApi')>()
  const wrapped = Object.fromEntries(
    Object.keys(api).map((k) => [k, (...a: unknown[]) => (api as Record<string, (...x: unknown[]) => unknown>)[k](...a)]),
  )
  return { ...real, ...wrapped }
})
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../meny/menuApi', () => ({ listMenuItems: async () => [], menuImageUrl: () => null }))
vi.mock('qrcode', () => ({ default: { toDataURL: async (url: string) => `data:image/png;base64,${btoa(url)}` } }))
const tenant = {
  role: 'owner_user', support: { name: 'Anna', expiresAt: null }, primaryDomain: 'roma.se',
  entitlements: { features: { marketing: true, metaAds: true, googleBusiness: true } },
  locations: [{ locationId: 'loc-1', name: 'Roma' }],
}
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant, locationId: 'loc-1' }) }))
// The ads slot would load the Meta tiles; support must never render it.
vi.mock('../meta-ads/AdsOverviewTiles', () => ({ default: () => <p>ADS-SPEND-TILES</p> }))

// What the server sends to support: no revenue anywhere.
const count = { visits: 0, pageviews: 0, bookings: 0, guests: 0, orders: 0, catering: 0 }
const overview = {
  from: '2026-09-20', to: '2026-10-19',
  totals: { ...count, visits: 120, bookings: 6 }, previous: { ...count, visits: 100 },
  channels: [{ channel: 'instagram', ...count, visits: 80 }],
  campaigns: [{ campaign: 'varmeny', channel: 'email', ...count, visits: 20 }],
  series: [{ date: '2026-10-19', ...count, visits: 120 }],
  subscribers: 42, emailsThisMonth: 10, monthlyLimit: 5000,
} as unknown as Overview
const template = { templateId: 'a'.repeat(16), name: 'Vårmeny', subject: 'Hej', preheader: '', blocks: [{ type: 'heading', text: 'Hej' }],
  createdAt: '2026-10-01T10:00:00Z', updatedAt: '2026-10-01T10:00:00Z' } as Template
const draft = { campaignId: 'b'.repeat(16), name: 'Vårutskick', templateId: template.templateId, subject: null, audience: { type: 'all' },
  status: 'draft', scheduledAt: null, startedAt: null, sentAt: null, finishedAt: null, createdAt: '2026-10-02T10:00:00Z',
  updatedAt: '2026-10-02T10:00:00Z', stats: { sent: 0 } } as Campaign
const paused = { ...draft, campaignId: 'c'.repeat(16), name: 'Pausad', status: 'paused_limit' } as Campaign

function renderAt(path = '/marknadsforing') {
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/marknadsforing" element={<MarknadsforingPage />} /></Routes></MemoryRouter>)
}

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getOverview.mockResolvedValue(overview)
  api.listTemplates.mockResolvedValue([template])
  api.listStarters.mockResolvedValue([])
  api.listCampaigns.mockResolvedValue([draft, paused])
  api.audienceSize.mockResolvedValue(42)
  api.listSubscribers.mockResolvedValue({
    subscribers: [{ subscriberId: 's1', email: 'a@b.se', name: 'Eva', status: 'subscribed', consentAt: null, consentSource: null,
      lastVisit: null, locations: [], unsubscribedAt: null }], cursor: null })
})

describe('Marknadsföring for Booqy-support', () => {
  it('has no Annonser or Välkomsterbjudande tab and no ad tiles or revenue', async () => {
    renderAt()
    expect(await screen.findByText('120', { selector: '.count-num' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Annonser' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Välkomsterbjudande' })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Kampanjer' })).toBeInTheDocument()
    expect(screen.queryByText('ADS-SPEND-TILES')).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Omsättning' })).not.toBeInTheDocument()
    expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument()
  })

  it('keeps campaign drafts editable but offers no send or resume', async () => {
    renderAt('/marknadsforing?flik=kampanjer')
    await screen.findByText('Vårutskick')
    expect(screen.queryByRole('columnheader', { name: 'Omsättning' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Skicka' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Fortsätt' })).not.toBeInTheDocument()
    expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument()
  })

  it('saves a campaign body without any money key', async () => {
    const user = userEvent.setup()
    api.updateCampaign.mockResolvedValue(draft)
    renderAt('/marknadsforing?flik=kampanjer')
    await screen.findByText('Vårutskick')
    await user.click(screen.getAllByRole('button', { name: 'Åtgärder' })[0])
    await user.click(screen.getByRole('button', { name: 'Redigera' }))
    await user.clear(screen.getByLabelText(/Namn/))
    await user.type(screen.getByLabelText(/Namn/), 'Nytt namn')
    await user.click(screen.getByRole('button', { name: /Spara/ }))
    const input = api.updateCampaign.mock.calls[0][1]
    expect(moneyKeysIn(input, PRICE_WORDS)).toEqual([])
  })

  it('offers no CSV export and no erase on the recipients', async () => {
    renderAt('/marknadsforing?flik=mottagare')
    await screen.findByText('Eva')
    expect(screen.queryByRole('button', { name: /Ladda ned CSV/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Radera' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Historik' })).toBeInTheDocument()
    expect(api.exportSubscribers).not.toHaveBeenCalled()
  })
})
