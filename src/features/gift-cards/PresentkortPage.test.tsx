import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PresentkortPage from './PresentkortPage'
import * as api from './api'
import { ApiError } from '../../shared/api'
import { errorText } from '../../shared/errors'

let tenant: Record<string, unknown>
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant }) }))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getSettings: vi.fn(), saveSettings: vi.fn(), listCards: vi.fn(), getCard: vi.fn(), extendCard: vi.fn(),
  refundCard: vi.fn(), resendCode: vi.fn(),
}))

const settings: api.Settings = { enabled: true, amountsSek: [250, 500], customMinSek: 100, customMaxSek: 5000, validityMonths: 24, version: 1 }
const card: api.Card = { cardId: 'gc1', last4: 'QRST', initialSek: 500, balanceSek: 380, balanceOre: 38000, status: 'active', expiresAt: '2028-11-04T12:00:00Z' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.getSettings).mockResolvedValue(settings)
  vi.mocked(api.listCards).mockResolvedValue({ cards: [card], liabilitySek: 380, liabilityOre: 38000, cursor: null })
})

describe('PresentkortPage', () => {
  it('says the feature is not in the plan while it is off', () => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: {} } }
    render(<MemoryRouter><PresentkortPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'Presentkort' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Ingår inte i er plan' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Se abonnemanget/ })).toHaveAttribute('href', '/installningar#abonnemang')
    expect(api.listCards).not.toHaveBeenCalled()
  })

  it('tells staff it is for the owner', () => {
    tenant = { role: 'staff_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
    render(<PresentkortPage />)
    expect(screen.getByText(/Be ägaren om behörighet/)).toBeInTheDocument()
    expect(api.listCards).not.toHaveBeenCalled()
  })

  it('searches on the server by code, name or email and shows an empty state', async () => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
    const other: api.Card = { ...card, cardId: 'gc2', last4: 'AB12' }
    vi.mocked(api.listCards).mockImplementation(async (_s, _c, q) => ({
      cards: q ? (q === 'ab-12' ? [other] : q === 'anna svensson' ? [{ ...card, cardId: 'gc3', last4: 'NAME', recipientName: 'Anna Svensson', buyerEmail: 'olle@foretag.se' }] : []) : [card, other], liabilitySek: 760, liabilityOre: 76000, cursor: null,
    }))
    render(<PresentkortPage />)
    await screen.findByRole('button', { name: '****QRST' })
    const box = screen.getByLabelText('Sök')
    fireEvent.change(box, { target: { value: 'ab-12' } })
    await waitFor(() => expect(api.listCards).toHaveBeenCalledWith(undefined, null, 'ab-12'))
    expect(await screen.findByRole('button', { name: '****AB12' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '****QRST' })).toBeNull()
    fireEvent.change(box, { target: { value: '  anna   svensson ' } })
    await waitFor(() => expect(api.listCards).toHaveBeenCalledWith(undefined, null, 'anna svensson'))
    expect(await screen.findByRole('button', { name: '****NAME' })).toBeInTheDocument()
    expect(screen.getByText('Anna Svensson')).toBeInTheDocument()
    expect(screen.getByText('olle@foretag.se')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'zz99' } })
    expect(await screen.findByText('Inga presentkort matchar')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: '' } })
    expect(await screen.findByRole('button', { name: '****QRST' })).toBeInTheDocument()
  })

  it('lists the cards and opens one with its history', async () => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
    vi.mocked(api.getCard).mockResolvedValue({ ...card, transactions: [
      { txId: 'issue-1', kind: 'issue', amountOre: 50000, balanceAfterOre: 50000, channel: 'online', at: '2026-11-04T12:00:00Z' },
      { txId: 'p1', kind: 'redeem', amountOre: -12000, balanceAfterOre: 38000, channel: 'online', at: '2026-11-05T12:00:00Z' },
    ] })
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
    expect(await screen.findByText(/Inlöst/)).toBeInTheDocument()
    expect(screen.getByText('Presentkortsskuld')).toBeInTheDocument()
  })

  it('asks before "Skicka ny kod" because the old code stops working', async () => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
    vi.mocked(api.getCard).mockResolvedValue({ ...card, recipientEmail: 'sara@example.se', transactions: [] })
    vi.mocked(api.resendCode).mockResolvedValue({ last4: 'WXYZ' })
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Skicka ny kod' }))
    expect(api.resendCode).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Den gamla koden (****QRST) slutar fungera direkt')
    fireEvent.click(screen.getByRole('button', { name: 'Behåll koden' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(api.resendCode).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Skicka ny kod' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ja, skicka ny kod' }))
    await waitFor(() => expect(api.resendCode).toHaveBeenCalledWith('gc1', 'recipient'))
  })
})

describe('PresentkortPage actions', () => {
  beforeEach(() => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
  })

  it('asks before Återbetala and refunds only after the second step', async () => {
    vi.mocked(api.getCard).mockResolvedValue({ ...card, transactions: [] })
    vi.mocked(api.refundCard).mockResolvedValue(undefined as never)
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Återbetala' }))
    fireEvent.change(screen.getByLabelText(/Anledning/), { target: { value: 'Stängt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    expect(await screen.findByText('Återbetala 380 kr?')).toBeInTheDocument()
    expect(api.refundCard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Behåll kortet' }))
    await waitFor(() => expect(screen.queryByText('Återbetala 380 kr?')).not.toBeInTheDocument())
    expect(api.refundCard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    const dialogs = await screen.findAllByRole('button', { name: 'Återbetala' })
    fireEvent.click(dialogs.at(-1)!)
    await waitFor(() => expect(api.refundCard).toHaveBeenCalledWith('gc1', 'Stängt', expect.any(String)))
  })

  it('shows the list error with Försök igen instead of waiting forever', async () => {
    vi.mocked(api.listCards).mockRejectedValueOnce(new ApiError(500, 'internal_error', { code: 'internal_error', fromServer: true }))
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('button', { name: '****QRST' })).toBeInTheDocument()
  })
})

describe('PresentkortPage results in the dialog', () => {
  beforeEach(() => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
  })

  it('shows a failed refund in the dialog and retries with the same txId while the card is still active', async () => {
    vi.mocked(api.getCard).mockResolvedValue({ ...card, transactions: [] })
    vi.mocked(api.refundCard).mockRejectedValue(new ApiError(502, 'stripe_unavailable', { code: 'stripe_unavailable', fromServer: true }))
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Återbetala' }))
    fireEvent.change(screen.getByLabelText(/Anledning/), { target: { value: 'Stängt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    await screen.findByText('Återbetala 380 kr?')
    fireEvent.click(screen.getAllByRole('button', { name: 'Återbetala' }).at(-1)!)
    expect(await screen.findByRole('button', { name: /Rapportera till Booqy/ })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/Stripe/)
    expect(screen.queryByRole('button', { name: 'Återbetala' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Försök igen/ }))
    await waitFor(() => expect(api.refundCard).toHaveBeenCalledTimes(2))
    const [a, b] = vi.mocked(api.refundCard).mock.calls
    expect(b[2]).toBe(a[2])
  })

  it('reads the card before it offers another refund', async () => {
    const down = new ApiError(502, 'stripe_unavailable', { code: 'stripe_unavailable', fromServer: true })
    vi.mocked(api.getCard).mockReset().mockResolvedValueOnce({ ...card, transactions: [] }).mockRejectedValueOnce(down)
      .mockResolvedValue({ ...card, transactions: [] })
    vi.mocked(api.refundCard).mockReset().mockRejectedValue(down)
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Återbetala' }))
    fireEvent.change(screen.getByLabelText(/Anledning/), { target: { value: 'Stängt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    await screen.findByText('Återbetala 380 kr?')
    fireEvent.click(screen.getAllByRole('button', { name: 'Återbetala' }).at(-1)!)
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    await waitFor(() => expect(api.getCard).toHaveBeenCalledTimes(3))
    expect(api.refundCard).toHaveBeenCalledTimes(1)
  })

  it('says in the dialog that the code was sent', async () => {
    vi.mocked(api.getCard).mockResolvedValue({ ...card, transactions: [] })
    vi.mocked(api.resendCode).mockResolvedValue({ last4: 'WXYZ' })
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Skicka ny kod' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ja, skicka ny kod' }))
    expect(await screen.findByText(/En ny kod är skickad/)).toHaveAttribute('role', 'status')
    fireEvent.click(screen.getByRole('button', { name: 'Stäng' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '****QRST' })).toHaveFocus())
  })

  it('shows "-" on the tiles when the list cannot be read, and says when nothing is sold', async () => {
    vi.mocked(api.listCards).mockRejectedValue(new ApiError(500, 'internal_error', { code: 'internal_error', fromServer: true }))
    vi.mocked(api.getSettings).mockResolvedValue({ ...settings, enabled: false })
    render(<PresentkortPage />)
    expect(await screen.findByText('Börja sälja')).toBeInTheDocument()
    const settingsRow = screen.getByText('Börja sälja')
    const search = screen.getByLabelText('Sök')
    expect(settingsRow.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await waitFor(() => expect(screen.getAllByText('-')).toHaveLength(2))
  })
})

describe('Stockholm dates', () => {
  it('ends an extension at midnight Stockholm time in winter and summer', () => {
    expect(api.endOfStockholmDay('2027-01-15')).toBe('2027-01-15T22:59:59Z')
    expect(api.endOfStockholmDay('2027-07-15')).toBe('2027-07-15T21:59:59Z')
  })

  it('shows the Stockholm date, not the UTC date', () => {
    expect(api.stockholmDate('2027-01-14T23:30:00Z')).toBe('2027-01-15')
    expect(api.stockholmDate('2027-07-14T22:30:00Z')).toBe('2027-07-15')
  })
})

describe('ERRORS', () => {
  it('explains a 502 notification_unavailable on resend like stripe_unavailable: what failed and that a retry is fine', () => {
    const err = new ApiError(502, 'notification_unavailable', { code: 'notification_unavailable', fromServer: true })
    expect(errorText(err, 'Det gick inte.', api.ERRORS)).toBe('Mejlet kunde inte skickas just nu. Det är inte ert fel. Försök igen om en stund, eller rapportera det till Booqy.')
    expect(errorText(new ApiError(502, 'stripe_unavailable', { code: 'stripe_unavailable', fromServer: true }), 'Det gick inte.', api.ERRORS))
      .toMatch(/rapportera det till Booqy\.$/)
  })
})

describe('PresentkortPage refunds and pages', () => {
  beforeEach(() => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
  })
  const open = async (detail: Partial<api.CardDetail>) => {
    vi.mocked(api.getCard).mockResolvedValue({ ...card, transactions: [], ...detail })
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
  }

  it('offers to finish a refund that never reached the buyer on a void card', async () => {
    vi.mocked(api.refundCard).mockResolvedValue(undefined as never)
    await open({ status: 'void', balanceOre: 0, refundPending: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Försök återbetala igen' }))
    await waitFor(() => expect(api.refundCard).toHaveBeenCalledWith('gc1', expect.any(String), expect.any(String)))
  })

  it('offers no retry on an ordinary void card, or when the server does not send the field', async () => {
    await open({ status: 'void', balanceOre: 0 })
    expect(await screen.findByText('Makulerat')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Försök återbetala igen' })).toBeNull()
  })

  it('reads the card again after a failed refund, so the retry shows at once', async () => {
    vi.mocked(api.getCard).mockResolvedValueOnce({ ...card, transactions: [] })
      .mockResolvedValue({ ...card, status: 'void', balanceOre: 0, refundPending: true, transactions: [] })
    vi.mocked(api.refundCard).mockRejectedValue(new ApiError(502, 'stripe_unavailable', { code: 'stripe_unavailable', fromServer: true }))
    render(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('button', { name: '****QRST' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Återbetala' }))
    fireEvent.change(screen.getByLabelText(/Anledning/), { target: { value: 'Stängt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    await screen.findByText('Återbetala 380 kr?')
    fireEvent.click(screen.getAllByRole('button', { name: 'Återbetala' }).at(-1)!)
    expect(await screen.findByRole('button', { name: 'Försök återbetala igen' })).toBeInTheDocument()
  })

  it('confirms the amount that will actually be sent and mentions the earlier refund', async () => {
    await open({ partialRefundOre: 20000, refundAmountOre: 18000 })
    fireEvent.click(await screen.findByRole('button', { name: 'Återbetala' }))
    fireEvent.change(screen.getByLabelText(/Anledning/), { target: { value: 'Stängt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    expect(await screen.findByText('Återbetala 180 kr?')).toBeInTheDocument()
    expect(screen.getByText(/200 kr av köpet har redan återbetalats/)).toBeInTheDocument()
  })

  it('counts and lists cards past the first page', async () => {
    vi.mocked(api.listCards).mockImplementation(async (_s, cursor) => ({
      cards: [cursor ? { ...card, cardId: 'gc2', last4: 'PAGE' } : card], liabilitySek: 760, liabilityOre: 76000, cursor: cursor ? null : 'c1',
    }))
    render(<PresentkortPage />)
    expect(await screen.findByRole('button', { name: '****PAGE' })).toBeInTheDocument()
    expect(screen.getByText('Aktiva kort').closest('div')!.parentElement).toHaveTextContent('2')
  })

  it('says when the page cap is hit', async () => {
    let n = 0
    vi.mocked(api.listCards).mockImplementation(async () => {
      n += 1
      return { cards: [{ ...card, cardId: `gc${n}`, last4: `N${n}` }], liabilitySek: 1, liabilityOre: 100, cursor: `c${n}` }
    })
    render(<PresentkortPage />)
    expect(await screen.findByText(/Visar de 20 senaste korten/)).toBeInTheDocument()
    expect(screen.getByText('20+')).toBeInTheDocument()
  })
})

describe('a refund that failed', () => {
  const owner = { role: 'owner_user', entitlements: { maxLocations: null, features: { giftCards: true } } }
  const failed = { refundId: 're_1', amountOre: 38000, at: '2026-11-05T12:00:00Z' }

  it('is labelled on the card row and in the card, with what to do', async () => {
    tenant = owner
    const voided: api.Card = { ...card, status: 'void', refundFailed: failed }
    vi.mocked(api.listCards).mockResolvedValue({ cards: [voided], liabilitySek: 0, liabilityOre: 0, cursor: null })
    vi.mocked(api.getCard).mockResolvedValue({ ...voided, transactions: [] })
    render(<PresentkortPage />)
    expect(await screen.findByText('Återbetalning misslyckades')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Förklaring: Återbetalning misslyckades' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '****QRST' }))
    await waitFor(() => expect(screen.getAllByText('Återbetalning misslyckades')).toHaveLength(2))
  })

  it('is not labelled without it', async () => {
    tenant = owner
    render(<PresentkortPage />)
    await screen.findByRole('button', { name: '****QRST' })
    expect(screen.queryByText('Återbetalning misslyckades')).not.toBeInTheDocument()
  })
})
