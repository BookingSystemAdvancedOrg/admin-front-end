import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import MarknadsforingPage from './MarknadsforingPage'
import type { Campaign, Overview, Template } from './marketingApi'
import { chooseOption } from '../../test/select'

const api = vi.hoisted(() => ({
  getOverview: vi.fn(),
  listTemplates: vi.fn(),
  listStarters: vi.fn(),
  createTemplate: vi.fn(),
  previewTemplate: vi.fn(),
  listCampaigns: vi.fn(),
  createCampaign: vi.fn(),
  audienceSize: vi.fn(),
  sendCampaign: vi.fn(),
  sendTest: vi.fn(),
  updateCampaign: vi.fn(),
  cancelCampaign: vi.fn(),
  deleteCampaign: vi.fn(),
  listSubscribers: vi.fn(),
  findSubscriber: vi.fn(),
  getOfferSettings: vi.fn(),
  saveOfferSettings: vi.fn(),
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

let tenant: Record<string, unknown>
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant, locationId: 'loc-1' }) }))

const zero = { visits: 0, pageviews: 0, bookings: 0, guests: 0, orders: 0, catering: 0, revenueOre: 0 }
const overview: Overview = {
  from: '2026-09-20',
  to: '2026-10-19',
  totals: { ...zero, visits: 120, pageviews: 300, bookings: 6, guests: 14, orders: 3, revenueOre: 45000 },
  previous: { ...zero, visits: 100, bookings: 3 },
  channels: [{ channel: 'instagram', ...zero, visits: 80, bookings: 4 }],
  campaigns: [{ campaign: 'varmeny', channel: 'email', ...zero, visits: 20, bookings: 2 }],
  series: [{ date: '2026-10-19', ...zero, visits: 120, bookings: 6 }],
  subscribers: 42,
  emailsThisMonth: 10,
  monthlyLimit: 5000,
}
const template: Template = {
  templateId: 'a'.repeat(16),
  name: 'Vårmeny',
  subject: 'Nytt hos {restaurang}',
  preheader: '',
  blocks: [{ type: 'heading', text: 'Hej' }],
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-01T10:00:00Z',
}
const draftCampaign: Campaign = {
  campaignId: 'b'.repeat(16),
  name: 'Vårutskick',
  templateId: template.templateId,
  subject: null,
  audience: { type: 'all' },
  status: 'draft',
  scheduledAt: null,
  startedAt: null,
  sentAt: null,
  finishedAt: null,
  createdAt: '2026-10-02T10:00:00Z',
  updatedAt: '2026-10-02T10:00:00Z',
  stats: { sent: 0 },
}

/** Radens åtgärd ligger i "…"-menyn, som ritas utanför raden. */
async function rowAction(row: HTMLElement, name: string) {
  await userEvent.click(within(row).getByRole('button', { name: 'Åtgärder' }))
  await userEvent.click(screen.getByRole('button', { name }))
}

function renderAt(path = '/marknadsforing') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/marknadsforing" element={<MarknadsforingPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  tenant = {
    role: 'owner_user',
    primaryDomain: 'roma.se',
    entitlements: { features: { marketing: true } },
    locations: [{ locationId: 'loc-1', name: 'Roma' }],
  }
  Object.values(api).forEach((f) => f.mockReset())
  api.getOverview.mockResolvedValue(overview)
  api.listTemplates.mockResolvedValue([template])
  api.listStarters.mockResolvedValue([])
  api.listCampaigns.mockResolvedValue([draftCampaign])
  api.audienceSize.mockResolvedValue(42)
  api.previewTemplate.mockResolvedValue({ subject: 'Nytt hos Roma', html: '<p>Hej</p>' })
  api.listSubscribers.mockResolvedValue({ subscribers: [], cursor: null })
})

describe('MarknadsforingPage', () => {
  it('is hidden when the plan does not include marketing', () => {
    tenant = { ...tenant, entitlements: { features: {} } }
    renderAt()
    expect(screen.getByText('Ingår inte i er plan')).toBeInTheDocument()
    expect(api.getOverview).not.toHaveBeenCalled()
  })

  it('is owner only', () => {
    tenant = { ...tenant, role: 'staff_user' }
    renderAt()
    expect(screen.getByText(/Be ägaren om behörighet/)).toBeInTheDocument()
  })

  it('shows no booking or order figures the plan does not have', async () => {
    renderAt()
    expect(await screen.findByText('120', { selector: '.count-num' })).toBeInTheDocument()
    expect(screen.queryByText('Webbokningar')).toBeNull()
    expect(screen.queryByText('Beställningar')).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Bokningar' })).toBeNull()
    expect(screen.queryByText('Dag med bokning via webbplatsen')).toBeNull()
    expect(screen.getByText('Prenumeranter')).toBeInTheDocument()
  })

  it('labels the visits chart with its scale and dates', async () => {
    renderAt()
    const chart = await screen.findByRole('figure', { name: 'Besök per dag' })
    expect(chart.querySelector('.mk-chart-y')).toHaveTextContent('1200')
    expect(chart.querySelector('.mk-chart-x')).toHaveTextContent('19 okt')
  })

  it('shows visits, channels and campaign results', async () => {
    tenant = { ...tenant, entitlements: { features: { marketing: true, reservations: true, ordering: true } } }
    renderAt()
    expect(await screen.findByText('120', { selector: '.count-num' })).toBeInTheDocument()
    expect(screen.getByText('+20 %')).toBeInTheDocument()
    expect(screen.getByText('Instagram')).toBeInTheDocument()
    expect(screen.getByText('varmeny')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('Webbokningar')).toBeInTheDocument()
    expect(screen.getByText('Beställningar')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader', { name: 'Bokningar' })).toHaveLength(2)
  })

  it('creates a template from the editor with a live preview', async () => {
    api.createTemplate.mockResolvedValue(template)
    renderAt('/marknadsforing?flik=mallar')
    await userEvent.click(await screen.findByRole('button', { name: 'Ny tom mall' }))
    await waitFor(() => expect(api.previewTemplate).toHaveBeenCalled(), { timeout: 2000 })
    expect(await screen.findByTitle('Förhandsvisning av mejlet')).toHaveAttribute('sandbox', '')
    await userEvent.clear(screen.getByLabelText('Mallens namn (syns bara för er)'))
    await userEvent.type(screen.getByLabelText('Mallens namn (syns bara för er)'), 'Helg')
    await userEvent.click(screen.getByRole('button', { name: 'Spara mallen' }))
    expect(api.createTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Helg' }))
    expect(await screen.findByText('Mallen är sparad.')).toBeInTheDocument()
  })

  it('refuses to save an invalid template', async () => {
    renderAt('/marknadsforing?flik=mallar')
    await userEvent.click(await screen.findByRole('button', { name: 'Ny tom mall' }))
    await userEvent.clear(screen.getByLabelText('Ämnesrad'))
    await userEvent.click(screen.getByRole('button', { name: 'Spara mallen' }))
    expect(await screen.findByText('Skriv en ämnesrad.')).toBeInTheDocument()
    expect(api.createTemplate).not.toHaveBeenCalled()
  })

  it('sends a test and then the campaign', async () => {
    api.sendTest.mockResolvedValue({ sentTo: 'agare@roma.se' })
    api.sendCampaign.mockResolvedValue({ ...draftCampaign, status: 'scheduled', scheduledAt: '2026-10-19T10:00:00Z', audienceSize: 42 })
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Vårutskick')).closest('tr') as HTMLElement
    await rowAction(row, 'Testa')
    expect(await screen.findByText('Ett testmejl är skickat till agare@roma.se.')).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Skicka' }))
    const dialog = await screen.findByRole('dialog', { name: 'Skicka Vårutskick' })
    expect(await within(dialog).findByText('42 mottagare')).toBeInTheDocument()
    expect(await within(dialog).findByTitle('Förhandsvisning av mejlet')).toHaveAttribute('sandbox', '')
    expect(within(dialog).getByText('Nytt hos Roma')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Skicka test till mig' }))
    expect(await within(dialog).findByText('Ett testmejl är skickat till agare@roma.se.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Skicka till 42 gäster' }))
    expect(api.sendCampaign).toHaveBeenCalledWith(draftCampaign.campaignId, null)
    expect(await screen.findByText(/skickas nu till 42 mottagare/)).toBeInTheDocument()
  })

  it('saves a campaign with a personal discount code and shows its results', async () => {
    const sent: Campaign = {
      ...draftCampaign, campaignId: 'd'.repeat(16), name: 'Julbord', status: 'sent', sentAt: '2026-11-18T10:05:00Z',
      discount: { percent: 15, minOrderOre: 20000, validDays: 30 },
      stats: { sent: 238, codes: 238, codesRedeemed: 21, codeRevenueOre: 468000, codeDiscountOre: 82600 },
    }
    api.listCampaigns.mockResolvedValue([draftCampaign, sent])
    api.createCampaign.mockResolvedValue(draftCampaign)
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Julbord')).closest('tr') as HTMLElement
    expect(within(row).getByText('21')).toBeInTheDocument()
    expect(within(row).getByText(/skickade/)).toHaveTextContent('av 238 skickade')
    expect(within(row).getByText(/omsatt/)).toHaveTextContent(/4\s680 kr omsatt, 826 kr rabatt/)
    // A campaign without a code shows a dash.
    expect(within((screen.getByText('Vårutskick')).closest('tr') as HTMLElement).getAllByText('-').length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: 'Ny kampanj' }))
    await userEvent.type(screen.getByLabelText(/^Namn/), 'Rabatt')
    expect(screen.queryByLabelText('Minsta beställning (kr)')).toBeNull()
    await userEvent.click(screen.getByRole('switch', { name: 'Personlig rabattkod' }))
    chooseOption(screen.getByLabelText('Rabatt'), '20 %')
    await userEvent.clear(screen.getByLabelText('Minsta beställning (kr)'))
    await userEvent.type(screen.getByLabelText('Minsta beställning (kr)'), '150')
    chooseOption(screen.getByLabelText('Koden gäller'), '14 dagar')
    await userEvent.click(screen.getByRole('button', { name: 'Spara utkast' }))
    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledWith(expect.objectContaining({
      discount: { percent: 20, minOrderOre: 15000, validDays: 14 },
    })))
  })

  it('previews the mail with the personal discount', async () => {
    const discount = { percent: 15, minOrderOre: 20000, validDays: 30 }
    api.listCampaigns.mockResolvedValue([{ ...draftCampaign, discount }])
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Vårutskick')).closest('tr') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: 'Skicka' }))
    await waitFor(() => expect(api.previewTemplate).toHaveBeenCalledWith(expect.anything(), discount))
  })

  it('refuses a subject that names another percent than the code gives', async () => {
    renderAt('/marknadsforing?flik=kampanjer')
    await userEvent.click(await screen.findByRole('button', { name: 'Ny kampanj' }))
    await userEvent.type(screen.getByLabelText(/^Namn/), 'Rabatt')
    await userEvent.type(screen.getByLabelText(/^Ämnesrad/), '30 % på allt')
    await userEvent.click(screen.getByRole('switch', { name: 'Personlig rabattkod' }))
    await userEvent.click(screen.getByRole('button', { name: 'Spara utkast' }))
    expect(await screen.findByText(/Mejlet säger 30 % men rabattkoden ger 10 %/)).toBeInTheDocument()
    expect(api.createCampaign).not.toHaveBeenCalled()
  })

  it('keeps a segment audience: labelled Målgrupp, counted by its export and saved unchanged', async () => {
    const segmentCampaign = { ...draftCampaign, audience: { type: 'segment' as const, exportId: 'exp-1' } }
    api.listCampaigns.mockResolvedValue([segmentCampaign])
    api.updateCampaign.mockResolvedValue(segmentCampaign)
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Vårutskick')).closest('tr') as HTMLElement
    expect(within(row).getByText('Målgrupp')).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Skicka' }))
    const dialog = await screen.findByRole('dialog', { name: 'Skicka Vårutskick' })
    expect(await within(dialog).findByText('42 mottagare')).toBeInTheDocument()
    expect(within(dialog).getByText('Målgrupp')).toBeInTheDocument()
    expect(api.audienceSize).toHaveBeenCalledWith({ type: 'segment', exportId: 'exp-1' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    await rowAction(row, 'Redigera')
    // Spara följer ändringarna: ett namnbyte, målgruppen följer med orörd.
    expect(await screen.findByRole('button', { name: 'Spara utkast' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/^Namn/), '!')
    await userEvent.click(screen.getByRole('button', { name: 'Spara utkast' }))
    await waitFor(() => expect(api.updateCampaign).toHaveBeenCalledWith(draftCampaign.campaignId, expect.objectContaining({
      audience: { type: 'segment', exportId: 'exp-1' },
    })))
  })

  it('saves and goes on to the send dialog, also when the preview fails', async () => {
    api.createCampaign.mockResolvedValue(draftCampaign)
    api.previewTemplate.mockRejectedValue(new ApiError(500, 'internal_error'))
    renderAt('/marknadsforing?flik=kampanjer')
    await userEvent.click(await screen.findByRole('button', { name: 'Ny kampanj' }))
    await userEvent.click(screen.getByRole('button', { name: 'Fortsätt till utskick' }))
    expect(screen.getByText('Fyll i namnet.')).toBeInTheDocument()
    expect(api.createCampaign).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText(/^Namn/), 'Vårutskick')
    await userEvent.click(screen.getByRole('button', { name: 'Fortsätt till utskick' }))
    const dialog = await screen.findByRole('dialog', { name: 'Skicka Vårutskick' })
    expect(api.createCampaign).toHaveBeenCalledTimes(1)
    expect(await within(dialog).findByText('Förhandsvisningen kunde inte visas.')).toBeInTheDocument()
    expect(await within(dialog).findByRole('button', { name: 'Skicka till 42 gäster' })).toBeEnabled()
    // Stängd ruta: tangentbordet hamnar på kampanjens rad, inte ingenstans.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    const row = screen.getByText('Vårutskick').closest('tr') as HTMLElement
    await waitFor(() => expect(row.contains(document.activeElement)).toBe(true))
  })

  it('shows a count failure in the send dialog instead of counting forever', async () => {
    api.audienceSize.mockRejectedValue(new ApiError(400, 'invalid_request'))
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Vårutskick')).closest('tr') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: 'Skicka' }))
    const dialog = await screen.findByRole('dialog', { name: 'Skicka Vårutskick' })
    expect(await within(dialog).findByText('Mottagarna kunde inte räknas.')).toBeInTheDocument()
  })

  it('asks before stopping a scheduled campaign and before deleting a draft', async () => {
    const scheduled = { ...draftCampaign, campaignId: 'c'.repeat(16), name: 'Helgen', status: 'scheduled' as const, scheduledAt: '2026-12-01T10:00:00Z' }
    api.listCampaigns.mockResolvedValue([draftCampaign, scheduled])
    api.cancelCampaign.mockResolvedValue({ status: 'cancelled' })
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Helgen')).closest('tr') as HTMLElement
    await rowAction(row, 'Stoppa utskicket')
    const ask = await screen.findByRole('alertdialog', { name: 'Stoppa Helgen?' })
    await userEvent.click(within(ask).getByRole('button', { name: 'Behåll' }))
    expect(api.cancelCampaign).not.toHaveBeenCalled()
    await rowAction(row, 'Stoppa utskicket')
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stoppa utskicket' }))
    await waitFor(() => expect(api.cancelCampaign).toHaveBeenCalledWith(scheduled.campaignId))

    const draftRow = screen.getByText('Vårutskick').closest('tr') as HTMLElement
    await rowAction(draftRow, 'Ta bort')
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Ta bort Vårutskick?' })).getByRole('button', { name: 'Behåll' }))
    expect(api.deleteCampaign).not.toHaveBeenCalled()
  })

  it('Försök igen after a failed stop repeats the stop, not only the list', async () => {
    const scheduled = { ...draftCampaign, name: 'Helgen', status: 'scheduled' as const, scheduledAt: '2026-12-01T10:00:00Z' }
    api.listCampaigns.mockResolvedValue([scheduled])
    api.cancelCampaign.mockRejectedValueOnce(new ApiError(500, 'internal_error')).mockResolvedValue({ status: 'cancelled' })
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Helgen')).closest('tr') as HTMLElement
    await rowAction(row, 'Stoppa utskicket')
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stoppa utskicket' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    await waitFor(() => expect(api.cancelCampaign).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/Utskicket är stoppat/)).toBeInTheDocument()
  })

  it('editing a segment campaign: choosing another audience drops the segment', async () => {
    const segmentCampaign = { ...draftCampaign, audience: { type: 'segment' as const, exportId: 'exp-1' } }
    api.listCampaigns.mockResolvedValue([segmentCampaign])
    api.updateCampaign.mockResolvedValue(segmentCampaign)
    renderAt('/marknadsforing?flik=kampanjer')
    const row = (await screen.findByText('Vårutskick')).closest('tr') as HTMLElement
    await rowAction(row, 'Redigera')
    await screen.findByRole('dialog', { name: 'Kampanj' })
    const aud = screen.getByRole('combobox', { name: 'Vilka får utskicket' })
    expect(aud).toHaveTextContent('Sparad målgrupp')
    chooseOption(aud, 'all')
    await userEvent.click(screen.getByRole('button', { name: 'Spara utkast' }))
    await waitFor(() => expect(api.updateCampaign).toHaveBeenCalledWith(draftCampaign.campaignId, expect.objectContaining({
      audience: { type: 'all' },
    })))
  })

  it('Försök igen after a failed first load fetches the campaigns again', async () => {
    api.listCampaigns.mockRejectedValueOnce(new ApiError(500, 'internal_error'))
    renderAt('/marknadsforing?flik=kampanjer')
    await userEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByText('Vårutskick')).toBeInTheDocument()
  })

  it('Försök igen after a failed Visa fler on Mottagare fetches that page again', async () => {
    const sub = (id: string, email: string) => ({
      subscriberId: id, email, name: null, status: 'subscribed' as const, consentAt: null, consentSource: null,
      lastVisit: null, locations: [], unsubscribedAt: null,
    })
    api.listSubscribers
      .mockResolvedValueOnce({ subscribers: [sub('s1', 'a@example.se')], cursor: 'c1' })
      .mockRejectedValueOnce(new ApiError(500, 'internal_error'))
      .mockResolvedValue({ subscribers: [sub('s2', 'b@example.se')], cursor: null })
    renderAt('/marknadsforing?flik=mottagare')
    await userEvent.click(await screen.findByRole('button', { name: 'Visa fler' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect((await screen.findAllByText('b@example.se')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('a@example.se').length).toBeGreaterThan(0)
    expect(api.listSubscribers).toHaveBeenLastCalledWith('subscribed', 'c1')
  })

  it('shows the CSV export to the owner only, not to staff with Marknadsföring', async () => {
    renderAt('/marknadsforing?flik=mottagare')
    expect(await screen.findByRole('button', { name: 'Ladda ned CSV' })).toBeInTheDocument()
    cleanup()
    tenant = { ...tenant, role: 'staff_user', access: { areas: ['marknadsforing'] } }
    renderAt('/marknadsforing?flik=mottagare')
    expect(await screen.findByRole('heading', { name: 'Mottagare' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ladda ned CSV' })).not.toBeInTheDocument()
  })

  it('builds a tracked link with a QR code', async () => {
    tenant = { ...tenant, entitlements: { features: { marketing: true, reservations: true } } }
    renderAt('/marknadsforing?flik=lankar')
    await userEvent.type(screen.getByLabelText('Kampanjnamn'), 'Affisch entrén')
    expect(await screen.findByText('https://roma.se/boka-bord?utm_source=instagram&utm_medium=social&utm_campaign=affisch-entren')).toBeInTheDocument()
    expect(await screen.findByAltText('QR-kod för länken')).toBeInTheDocument()
  })

  it('offers only guest pages the plan has: no Boka bord, Beställ mat or Catering when off', async () => {
    renderAt('/marknadsforing?flik=lankar')
    await userEvent.type(screen.getByLabelText('Kampanjnamn'), 'Affisch')
    expect(await screen.findByText('https://roma.se/?utm_source=instagram&utm_medium=social&utm_campaign=affisch')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: 'Sida' }))
    const names = screen.getAllByRole('option').map((o) => o.textContent)
    expect(names).toEqual(expect.arrayContaining(['Startsidan', 'Menyn']))
    for (const n of ['Boka bord', 'Beställ mat', 'Catering']) expect(names).not.toContain(n)
  })
})

describe('Välkomsterbjudande', () => {
  const view = {
    enabled: false, percent: 10, minOrderOre: 0, validDays: 30, headline: '{procent} % på din nästa beställning',
    text: 'Lämna din e-post.', buttonLabel: 'Skicka min rabattkod', imageMenuItemId: null, imageLocationId: null,
    delaySeconds: 20, scrollPercent: 40, pages: 'all', frequency: 'visit', showOnMobile: true, activeFrom: null,
    activeTo: null, imageUrl: null, dishName: null, updatedAt: null,
    stats: { views: 200, signups: 20, redeemed: 5, revenueOre: 150000, discountOre: 15000 },
  }

  it('shows results and saves the settings', async () => {
    tenant = { ...tenant, entitlements: { features: { marketing: true, ordering: true } } }
    api.getOfferSettings.mockResolvedValue(view)
    api.saveOfferSettings.mockImplementation(async (s: Record<string, unknown>) => ({ ...view, ...s }))
    renderAt('/marknadsforing?flik=erbjudande')
    // Rutorna visar bara rubrik och siffra, ingen rad under.
    const results = await screen.findByRole('region', { name: 'Resultat' })
    expect(within(results).getByText('Anmälningar')).toBeInTheDocument()
    expect(results).not.toHaveTextContent('av visningarna')
    await userEvent.click(screen.getByRole('switch', { name: 'Visa på webbplatsen' }))
    await chooseOption(screen.getByLabelText('Rabatt'), '15')
    await userEvent.clear(screen.getByLabelText('Minsta beställning (kr)'))
    await userEvent.type(screen.getByLabelText('Minsta beställning (kr)'), '200')
    await userEvent.click(screen.getByLabelText(/På varje sida tills gästen stänger det/))
    expect(screen.getByLabelText('Förhandsvisning av erbjudandet')).toHaveTextContent('15 % på din nästa beställning')
    await userEvent.click(screen.getByRole('button', { name: 'Spara' }))
    expect(api.saveOfferSettings).toHaveBeenCalledWith(expect.objectContaining({
      enabled: true, percent: 15, minOrderOre: 20000, frequency: 'page',
    }))
    expect(await screen.findByText('Sparat. Erbjudandet visas nu på er webbplats.')).toBeInTheDocument()
  })

  it('says that an ended offer is not shown, before and after saving', async () => {
    const ended = { ...view, enabled: true, activeFrom: '2020-01-01', activeTo: '2020-01-05' }
    api.getOfferSettings.mockResolvedValue(ended)
    api.saveOfferSettings.mockImplementation(async (s: Record<string, unknown>) => ({ ...ended, ...s }))
    renderAt('/marknadsforing?flik=erbjudande')
    expect(await screen.findByTestId('offer-state')).toHaveTextContent('Slutade 05/01/2020')
    expect(screen.getByText('Datumet har passerat. Rensa fältet eller välj ett nytt.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch', { name: 'Visa i mobilen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText('Sparat, men visas inte: slutdatumet har passerat.')).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Till (valfritt)'))
    await userEvent.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText('Sparat. Erbjudandet visas nu på er webbplats.')).toBeInTheDocument()
    expect(screen.getByTestId('offer-state')).toHaveTextContent('Visas nu')
  })

  it('explains in Swedish when the legal sender is missing', async () => {
    api.getOfferSettings.mockResolvedValue(view)
    api.saveOfferSettings.mockRejectedValue(new ApiError(400, 'the restaurant has no legal name and address for the footer'))
    renderAt('/marknadsforing?flik=erbjudande')
    await userEvent.click(await screen.findByRole('switch', { name: 'Visa på webbplatsen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText(/Företagsnamn och adress saknas/)).toBeInTheDocument()
  })

  it('refuses a headline that names another percent', async () => {
    api.getOfferSettings.mockResolvedValue(view)
    renderAt('/marknadsforing?flik=erbjudande')
    await userEvent.clear(await screen.findByLabelText('Rubrik'))
    await userEvent.type(screen.getByLabelText('Rubrik'), '20 % rabatt')
    await userEvent.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText(/Texten säger 20 % men rabatten är 10 %/)).toBeInTheDocument()
    expect(api.saveOfferSettings).not.toHaveBeenCalled()
  })

  it('refuses an empty headline', async () => {
    api.getOfferSettings.mockResolvedValue(view)
    renderAt('/marknadsforing?flik=erbjudande')
    await userEvent.clear(await screen.findByLabelText('Rubrik'))
    await userEvent.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText('Skriv en rubrik.')).toBeInTheDocument()
    expect(api.saveOfferSettings).not.toHaveBeenCalled()
  })
})
