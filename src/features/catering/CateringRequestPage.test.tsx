import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CateringRequestPage from './CateringRequestPage'
import CateringPage from './CateringPage'
import { ApiError } from '../../shared/api'
import { formatDate, offerTotals } from './cateringApi'
import type { CateringRequest } from './cateringApi'
import { chooseOption } from '../../test/select'

const getRequest = vi.fn()
const createOfferVersion = vi.fn()
const sendOfferToCustomer = vi.fn()
const saveDraft = vi.fn()
const declineRequest = vi.fn()
const cancelRequest = vi.fn()
const markDelivered = vi.fn()
const listRequests = vi.fn()
const restaurantSign = vi.fn()
const restaurantSignStatus = vi.fn()
const refundRequest = vi.fn()
const documentLink = vi.fn()
vi.mock('./cateringApi', async (orig) => ({
  ...(await orig<typeof import('./cateringApi')>()),
  refundRequest: (...a: unknown[]) => refundRequest(...a),
  documentLink: (...a: unknown[]) => documentLink(...a),
  getRequest: (...a: unknown[]) => getRequest(...a),
  createOfferVersion: (...a: unknown[]) => createOfferVersion(...a),
  sendOfferToCustomer: (...a: unknown[]) => sendOfferToCustomer(...a),
  saveDraft: (...a: unknown[]) => saveDraft(...a),
  declineRequest: (...a: unknown[]) => declineRequest(...a),
  cancelRequest: (...a: unknown[]) => cancelRequest(...a),
  markDelivered: (...a: unknown[]) => markDelivered(...a),
  listRequests: (...a: unknown[]) => listRequests(...a),
  restaurantSign: (...a: unknown[]) => restaurantSign(...a),
  restaurantSignStatus: (...a: unknown[]) => restaurantSignStatus(...a),
}))
vi.mock('qrcode', () => ({ default: { toDataURL: (d: string) => Promise.resolve(`data:qr,${d}`) } }))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <header>
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </header>
  ),
}))
let role = 'owner_user'
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant: { role } }), currentLocation: () => null }))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'owner' }) }))
vi.mock('../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))

const WHEN = { deliveryDate: '2026-11-20', deliveryTime: '12:00' }
const TOTALS = { subtotal: 100000, discountPercent: 0, discount: 0, deliveryFee: 0, total: 100000, vat: 10714, vatRate: 12 }

function request(extra: Partial<CateringRequest> = {}): CateringRequest {
  return {
    requestId: 'req-1', locationId: 'loc-1', status: 'requested', version: 1,
    customerType: 'private', customerName: 'Anna Andersson', customerEmail: 'anna@example.se',
    customerPhone: '+46701234567', deliveryDate: '2027-02-20', deliveryTime: '12:00',
    fulfilment: 'pickup', createdAt: '2026-10-12T10:00:00Z', portions: 20, total: 100000,
    request: { lines: [{ menuItemId: 'm1', name: 'Lasagne', unitPrice: 5000, quantity: 20 }], portions: 20, ...TOTALS },
    offers: [], capacityLeft: null, history: [{ action: 'requested', by: 'guest', at: '2026-10-12T10:00:00Z' }],
    ...extra,
  }
}

function renderAt() {
  return render(
    <MemoryRouter initialEntries={['/catering/loc-1/req-1']}>
      <Routes>
        <Route path="/catering/:locationId/:requestId" element={<CateringRequestPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  role = 'owner_user'
  for (const fn of [getRequest, createOfferVersion, sendOfferToCustomer, saveDraft, declineRequest, cancelRequest, markDelivered, listRequests,
    refundRequest, restaurantSign, restaurantSignStatus]) fn.mockReset()
  // A BankID signing a test started (or cancelled) stays in sessionStorage for req-1: the next
  // test's page would resume it on mount and ask restaurantSignStatus. Every test starts without one.
  sessionStorage.clear()
})

// Testdatan har fasta datum: klockan står still, bara Date så att väntan går som vanligt.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T10:00:00Z') }))
afterEach(() => void vi.useRealTimers())

describe('offerTotals', () => {
  it('matches the server: discount on dishes, 12 % VAT included', () => {
    const t = offerTotals({ lines: [{ name: 'A', unitPrice: 50, quantity: 20 }], discountPercent: 10, deliveryFee: 395,
      equipmentReturn: 'cleaned', cleaningTrays: 3, message: '', serviceIncluded: true, ...WHEN }, '2026-11-20')
    expect(t).toMatchObject({ subtotal: 100000, discount: 10000, deliveryFee: 39500, cleaningFee: 0, total: 129500, vat: 13875 })
  })

  it('adds bleck x price per bleck when the equipment comes back not cleaned, outside the discount', () => {
    const t = offerTotals({ lines: [{ name: 'A', unitPrice: 50, quantity: 20 }], discountPercent: 10, deliveryFee: 395,
      equipmentReturn: 'not_cleaned', cleaningTrays: 3, message: '', serviceIncluded: true, ...WHEN }, '2026-11-20', 100)
    // same numbers as the server test: 1000 - 100 + 395 + 3 x 100 kr, VAT 12/112
    expect(t).toMatchObject({ discount: 10000, cleaningFee: 30000, total: 159500, vat: 17089 })
    expect(offerTotals({ lines: [{ name: 'A', unitPrice: 50, quantity: 20 }], discountPercent: 0, deliveryFee: 0,
      equipmentReturn: 'not_cleaned', cleaningTrays: 3, message: '', serviceIncluded: true, ...WHEN }, '2026-11-20').cleaningFee).toBe(29700)
  })

  it('food without service takes 6 % in the reduced period, 12 % after it', () => {
    const offer = { lines: [{ name: 'A', unitPrice: 106, quantity: 1 }], discountPercent: 0, deliveryFee: 0,
      equipmentReturn: 'cleaned' as const, cleaningTrays: 0, message: '', serviceIncluded: false, deliveryTime: '12:00' }
    expect(offerTotals({ ...offer, deliveryDate: '2026-11-20' }, '2026-11-20')).toMatchObject({ vatRate: 6, vat: 600 })
    expect(offerTotals({ ...offer, deliveryDate: '2028-01-05' }, '2026-11-20').vatRate).toBe(12)
  })

  it('food without service uses the request date when the offer has no Leverans', () => {
    const offer = { lines: [{ name: 'A', unitPrice: 106, quantity: 1 }], discountPercent: 0, deliveryFee: 0,
      equipmentReturn: 'cleaned' as const, cleaningTrays: 0, message: '', serviceIncluded: false, deliveryDate: '', deliveryTime: '' }
    expect(offerTotals(offer, '2026-11-20')).toMatchObject({ vatRate: 6, vat: 600 })
    expect(offerTotals(offer, '2028-01-05').vatRate).toBe(12)
  })
})

describe('CateringRequestPage', () => {
  it('prefills the offer from the guest calculation and sends it', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    createOfferVersion.mockResolvedValue(request({ status: 'offer_sent' }))
    renderAt()
    expect(await screen.findByLabelText('Rad 1 namn')).toHaveValue('Lasagne')
    expect(screen.getByLabelText('Rad 1 pris')).toHaveValue('50')
    await user.clear(screen.getByLabelText('Rad 1 pris'))
    await user.type(screen.getByLabelText('Rad 1 pris'), '55')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(createOfferVersion).toHaveBeenCalledWith('loc-1', 'req-1', expect.objectContaining({
      lines: [{ menuItemId: 'm1', name: 'Lasagne', unitPrice: 55, quantity: 20 }],
    }))
    expect(await screen.findByText('v1 är klar. Signera den med BankID.')).toBeInTheDocument()
  })

  it('adds a catering package for the guests, switches to food only and shows the review label', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request({
      guests: 40, reviewedAt: '2026-10-12T11:00:00Z', customerType: 'company', companyName: 'Acme AB',
      signatory: { name: 'Karl Ek', role: 'VD', authorityConfirmed: true },
      request: { lines: [], portions: 0, ...TOTALS, deliveryFeeManual: true },
      fulfilment: 'delivery', deliveryAddress: { street: 'Storgatan 1', postalCode: '11122', city: 'Stockholm' },
    }))
    createOfferVersion.mockResolvedValue(request({ status: 'offer_sent' }))
    renderAt()
    expect(await screen.findByText('Under granskning')).toBeInTheDocument()
    expect(screen.getByText('Karl Ek, VD (intygad behörighet)')).toBeInTheDocument()
    expect(screen.getByText(/hittades inte på kartan/)).toBeInTheDocument()
    await chooseOption(screen.getByLabelText('Lägg till från cateringmenyn'), 'p:p1')
    expect(screen.getByLabelText('Rad 1 namn')).toHaveValue('Mingelpaket')
    expect(screen.getByLabelText('Rad 1 antal')).toHaveValue('40')
    await chooseOption(screen.getByLabelText('Moms'), 'food')
    expect(screen.getByText('varav moms 6 %')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(createOfferVersion).toHaveBeenCalledWith('loc-1', 'req-1', expect.objectContaining({
      serviceIncluded: false, lines: [{ packageId: 'p1', name: 'Mingelpaket', unitPrice: 245, quantity: 40 }],
    }))
  })

  it('the restaurant signs the sent offer with BankID before the customer gets it', async () => {
    const user = userEvent.setup()
    const sent = request({ status: 'offer_sent', currentOfferVersion: 1, signing: { offerVersion: 1, pdfSha256: 'a'.repeat(64) },
      offers: [{ version: 1, lines: [], totals: TOTALS, validUntil: '2026-11-01' }] })
    getRequest.mockResolvedValue(sent)
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    restaurantSignStatus.mockResolvedValueOnce({ state: 'pending', hint: 'userSign', qrData: 'bankid.a.1.c' })
      .mockResolvedValueOnce({ state: 'signed', request: { ...sent, restaurantSignedAt: '2026-10-12T12:00:00Z',
        signing: { offerVersion: 1, restaurant: { name: 'Roma AB', method: 'bankid', signedAt: '2026-10-12T12:00:00Z' } } } })
    renderAt()
    expect(await screen.findByText('Väntar på er signatur')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByAltText('QR-kod för BankID')).toHaveAttribute('src', 'data:qr,bankid.a.0.b')
    expect(await screen.findByText(/Skriv in din säkerhetskod/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(await screen.findByText(/Signerad. Nu kan ni skicka offerten/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Signera med BankID' })).not.toBeInTheDocument()
    expect(screen.getByText('Redo att skicka')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Skicka till kunden' })).toBeEnabled()
  })

  it('a not cleaned return: bleck prefilled from the estimate, x 99 kr, editable and sent as a count', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request({
      equipmentReturn: 'not_cleaned', cleaningTraysEstimate: 2,
      request: { lines: [{ menuItemId: 'm1', name: 'Lasagne', unitPrice: 5000, quantity: 20 }], portions: 20,
        equipmentReturn: 'not_cleaned', ...TOTALS, cleaningTrays: 2, cleaningFeePerTray: 9900, cleaningFee: 19800, total: 119800 },
      settings: { cleaningFeePerTray: 99 },
    }))
    createOfferVersion.mockResolvedValue(request({ status: 'offer_sent' }))
    renderAt()
    expect(await screen.findByText('Ej rengjord: vi diskar och rengör')).toBeInTheDocument()
    // the customer's calculation and the offer totals
    expect(screen.getAllByText('Rengöringsavgift (2 bleck x 99 kr)')).toHaveLength(2)
    expect(screen.getByLabelText('Retur av utrustning')).toHaveValue('not_cleaned')
    expect(screen.queryByLabelText('Rengöringsavgift (kr)')).toBeNull()
    const trays = screen.getByLabelText('Antal bleck')
    expect(trays).toHaveValue('2')
    expect(trays).toHaveAccessibleDescription('2 bleck x 99 kr = 198 kr')
    expect(screen.getByRole('button', { name: 'Förklaring: Antal bleck' })).toBeInTheDocument()
    await user.clear(trays)
    await user.type(trays, '3')
    expect(screen.getByText(/^3 bleck x 99 kr =/)).toHaveTextContent('3 bleck x 99 kr = 297 kr')
    expect(screen.getAllByText('Rengöringsavgift (3 bleck x 99 kr)')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(createOfferVersion).toHaveBeenCalledWith('loc-1', 'req-1', expect.objectContaining({
      equipmentReturn: 'not_cleaned', cleaningTrays: 3,
    }))
    expect(createOfferVersion.mock.calls[0][2]).not.toHaveProperty('cleaningFee')
  })

  it('switches an offer to cleaned and drops the fee', async () => {
    getRequest.mockResolvedValue(request({ equipmentReturn: 'not_cleaned', settings: { cleaningFeePerTray: 99 } }))
    renderAt()
    expect(await screen.findByLabelText('Antal bleck')).toHaveValue('2')
    await chooseOption(screen.getByLabelText('Retur av utrustning'), 'cleaned')
    expect(screen.queryByLabelText('Antal bleck')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Rengöringsavgift/)).not.toBeInTheDocument()
  })

  it('takes decimal prices typed with a comma', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    createOfferVersion.mockResolvedValue(request({ status: 'offer_sent' }))
    renderAt()
    const price = await screen.findByLabelText('Rad 1 pris')
    await user.clear(price)
    await user.type(price, '89,50')
    expect(price).toHaveValue('89,50')
    await user.type(price, 'x')
    expect(price).toHaveValue('89,50')
    const delivery = screen.getByLabelText('Leverans (kr)')
    await user.clear(delivery)
    await user.type(delivery, '49.5')
    expect(delivery).toHaveValue('49.5')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(createOfferVersion).toHaveBeenCalledWith('loc-1', 'req-1', expect.objectContaining({
      lines: [expect.objectContaining({ unitPrice: 89.5 })], deliveryFee: 49.5,
    }))
  })

  it('loads the request again on Försök igen after a failed first load', async () => {
    const user = userEvent.setup()
    getRequest.mockRejectedValueOnce(new ApiError(503, 'service_unavailable')).mockResolvedValue(request())
    renderAt()
    await user.click(await screen.findByRole('button', { name: /Försök igen/ }))
    expect(await screen.findByLabelText('Rad 1 namn')).toHaveValue('Lasagne')
    expect(getRequest).toHaveBeenCalledTimes(2)
  })

  it('will not send an offer line priced above 10 000 kr', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    renderAt()
    const price = await screen.findByLabelText('Rad 1 pris')
    await user.clear(price)
    await user.type(price, '12000')
    expect(screen.getByRole('alert')).toHaveTextContent('Priset är för högt. Skriv högst')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(createOfferVersion).not.toHaveBeenCalled()
    await waitFor(() => expect(price).toHaveFocus())
  })

  it('Neka förfrågan opens the confirmation dialog at once, focus on Avbryt, and declines only after confirming', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    declineRequest.mockResolvedValue(request({ status: 'declined' }))
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Neka förfrågan' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Neka förfrågan?' })
    expect(within(dialog).getByRole('button', { name: 'Avbryt' })).toHaveFocus()
    expect(declineRequest).not.toHaveBeenCalled()
    expect(within(dialog).getByText('Anna Andersson')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Meddelande till kunden (valfritt)'), 'Fullbokat')
    await user.click(within(dialog).getByRole('button', { name: 'Ja, neka förfrågan' }))
    expect(declineRequest).toHaveBeenCalledWith('loc-1', 'req-1', 'Fullbokat')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(scrolled).toHaveBeenCalled())
  })

  it('Avbryt and Escape close the decline dialog without declining, and Tab stays inside', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    renderAt()
    const open = await screen.findByRole('button', { name: 'Neka förfrågan' })
    await user.click(open)
    const dialog = screen.getByRole('alertdialog', { name: 'Neka förfrågan?' })
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(within(dialog).getByLabelText('Meddelande till kunden (valfritt)')).toHaveFocus()
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(within(dialog).getByRole('button', { name: 'Ja, neka förfrågan' })).toHaveFocus()
    await user.tab()
    expect(within(dialog).getByLabelText('Meddelande till kunden (valfritt)')).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Neka förfrågan' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(declineRequest).not.toHaveBeenCalled()
  })

  it('a failed decline keeps the dialog and the typed message, shows who acts, and retries', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    declineRequest.mockRejectedValueOnce(new ApiError(503, 'service_unavailable')).mockResolvedValue(request({ status: 'declined' }))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Neka förfrågan' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Neka förfrågan?' })
    await user.type(within(dialog).getByLabelText('Meddelande till kunden (valfritt)'), 'Fullbokat')
    await user.click(within(dialog).getByRole('button', { name: 'Ja, neka förfrågan' }))
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Meddelande till kunden (valfritt)')).toHaveValue('Fullbokat')
    await user.click(within(dialog).getByRole('button', { name: 'Ja, neka förfrågan' }))
    expect(declineRequest).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('shows the capacity error from the server', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    createOfferVersion.mockRejectedValue(new ApiError(409, 'capacity_full'))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Nästa: signera' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('fullbokad')
  })

  it('prefills Sista dag att signera and puts focus on it when the server refuses it', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request({ deliveryDate: '2027-03-03' }))
    createOfferVersion.mockRejectedValue(new ApiError(400, 'validUntil must be before the delivery date',
      { field: 'validUntil', fromServer: true }))
    renderAt()
    const valid = await screen.findByLabelText('Sista dag att signera')
    expect(valid).not.toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sista dag att signera måste vara före leveransdagen')
    expect(valid).toHaveFocus()
    expect(valid).toHaveAttribute('aria-invalid', 'true')
    expect(getRequest).toHaveBeenCalledTimes(1)
  })

  it('keeps the typed offer and marks the dropdown the server refused', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request({ settings: { cleaningFee: 500 } }))
    createOfferVersion.mockRejectedValue(new ApiError(400, 'equipmentReturn is not allowed here',
      { field: 'equipmentReturn', fromServer: true }))
    renderAt()
    const delivery = await screen.findByLabelText('Leverans (kr)')
    await user.clear(delivery)
    await user.type(delivery, '250')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    await screen.findByRole('alert')
    const ret = screen.getByRole('combobox', { name: 'Retur av utrustning' })
    expect(ret).toHaveFocus()
    expect(ret).toHaveAttribute('aria-invalid', 'true')
    expect(getRequest).toHaveBeenCalledTimes(1)
    expect(delivery).toHaveValue('250')
    await chooseOption(ret, 'not_cleaned')
    expect(ret).not.toHaveAttribute('aria-invalid')
  })

  it('staff cannot edit the offer', async () => {
    role = 'staff_user'
    getRequest.mockResolvedValue(request())
    renderAt()
    await screen.findByText('Kundens kalkyl')
    expect(screen.queryByRole('button', { name: 'Nästa: signera' })).not.toBeInTheDocument()
  })

  it('shows the BankID signature and marks a confirmed order delivered', async () => {
    const user = userEvent.setup()
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    getRequest.mockResolvedValue(request({
      status: 'confirmed', paid: true, offer, offers: [offer], currentOfferVersion: 1,
      signature: { name: 'Anna Andersson', personalNumberMasked: '19800101-****', signedAt: '2026-10-13T09:00:00Z', documentHash: 'abc' },
    }))
    markDelivered.mockResolvedValue(request({ status: 'closed' }))
    renderAt()
    expect(await screen.findByText('Signerad av båda parter')).toBeInTheDocument()
    expect(screen.getByText('Anna Andersson (19800101-****)')).toBeInTheDocument()
    expect(screen.getByText('Betald online')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Markera levererad' }))
    expect(markDelivered).toHaveBeenCalledWith('loc-1', 'req-1')
  })

  it('shows how the customer paid and warns when a Swish refund did not arrive', async () => {
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    getRequest.mockResolvedValue(request({
      status: 'confirmed', paid: true, offer, offers: [offer], currentOfferVersion: 1,
      paidWith: { method: 'swish' }, refundedAmount: 50000,
      refundFailed: [{ amount: 50000, at: '2026-10-14T09:00:00Z', refundId: 're_1', method: 'swish' }],
      signature: { name: 'A', personalNumberMasked: 'x', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
      history: [{ action: 'refund_failed', by: 'stripe', at: '2026-10-14T09:00:00Z' }],
    }))
    renderAt()
    expect(await screen.findByText('Betald online · Swish')).toBeInTheDocument()
    expect(screen.getByText('Återbetalningen på 500 kr kom inte fram (Swish). Pengarna är tillbaka på ert Stripe-saldo: '
      + 'betala tillbaka till kunden på annat sätt.')).toBeInTheDocument()
    expect(screen.getByText(/Återbetalningen kom inte fram$/)).toBeInTheDocument()
  })

  it('shows the card a company paid its invoice with', async () => {
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    getRequest.mockResolvedValue(request({
      status: 'confirmed', customerType: 'company', companyName: 'AB', paid: true, offer, offers: [offer],
      currentOfferVersion: 1, stripeInvoiceId: 'in_1', invoiceNumber: 'F-1', invoiceStatus: 'paid',
      paidWith: { method: 'card', brand: 'mastercard', last4: '4444' },
      signature: { name: 'A', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
    }))
    renderAt()
    expect(await screen.findByText(/^Faktura F-1/)).toHaveTextContent('Faktura F-1 · betald · Mastercard ****4444')
  })

  it('owner refunds part of a paid order without cancelling it', async () => {
    const user = userEvent.setup()
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    const paid = request({
      status: 'confirmed', paid: true, offer, offers: [offer], currentOfferVersion: 1, refundable: 100000,
      signature: { name: 'A', personalNumberMasked: 'x', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
    })
    getRequest.mockResolvedValue(paid)
    refundRequest.mockResolvedValue({
      ...paid, refundedAmount: 25000, refundable: 75000,
      history: [...paid.history, { action: 'refunded', by: 'owner', at: '2026-10-14T09:00:00Z', amount: 25000 }],
    })
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Återbetala' }))
    const dialog = screen.getByRole('dialog', { name: 'Återbetala cateringen' })
    expect(within(dialog).getByText('1 000 kr', { selector: 'strong' })).toBeInTheDocument()
    await user.clear(within(dialog).getByLabelText('Belopp (kr)'))
    await user.type(within(dialog).getByLabelText('Belopp (kr)'), '250')
    await user.type(within(dialog).getByLabelText('Anledning (valfri)'), 'En låda saknades')
    await user.click(within(dialog).getByRole('button', { name: 'Återbetala 250 kr' }))
    expect(refundRequest).toHaveBeenCalledWith('loc-1', 'req-1', { amount: 25000, reason: 'En låda saknades', notifyGuest: true })
    expect(await screen.findByText('Återbetalt')).toBeInTheDocument()
    expect(screen.getByText('Återbetalning 250 kr', { exact: false })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a refund that hits a 409 reloads the request so the dialog shows what is left now', async () => {
    const user = userEvent.setup()
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    const paid = (refundable: number) => request({
      status: 'confirmed', paid: true, offer, offers: [offer], currentOfferVersion: 1, refundable,
      refundedAmount: 100000 - refundable,
      signature: { name: 'A', personalNumberMasked: 'x', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
    })
    getRequest.mockResolvedValueOnce(paid(100000)).mockResolvedValue(paid(40000))
    refundRequest.mockRejectedValue(new ApiError(409, 'changed_retry', { code: 'changed_retry', fromServer: true }))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Återbetala' }))
    const dialog = screen.getByRole('dialog', { name: 'Återbetala cateringen' })
    await user.click(within(dialog).getByRole('button', { name: /Återbetala 1\s000 kr/ }))
    expect(await within(dialog).findByText(/betalade nyss tillbaka/)).toBeInTheDocument()
    expect(within(dialog).getByText('400 kr', { selector: 'strong' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Belopp (kr)')).toHaveValue('400')
  })

  it('shows an error when the signature proof cannot be opened, and no raw event keys', async () => {
    const user = userEvent.setup()
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    getRequest.mockResolvedValue(request({
      status: 'delivered', offer, offers: [offer], currentOfferVersion: 1,
      history: [{ action: 'stripe:invoice.paid', by: 'stripe', at: '2026-10-14T09:00:00Z' }],
      signature: { name: 'A', personalNumberMasked: 'x', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
    }))
    documentLink.mockRejectedValue(new ApiError(500, 'internal'))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Ladda ner signaturbevis' }))
    expect(await screen.findByText(/Signaturbeviset kunde inte öppnas/)).toBeInTheDocument()
    expect(screen.queryByText(/stripe:invoice\.paid/)).toBeNull()
    expect(screen.getByText('Händelse')).toBeInTheDocument()
  })

  it('a Bankgiro invoice is refunded by hand and staff see no refund button', async () => {
    const user = userEvent.setup()
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    const paid = request({
      status: 'delivered', paid: true, offer, offers: [offer], currentOfferVersion: 1, refundable: 100000,
      customerType: 'company', stripeInvoiceId: 'in_1', invoiceNumber: 'R-1',
      history: [{ action: 'invoice_marked_paid', by: 'owner', at: '2026-10-14T09:00:00Z' }],
      signature: { name: 'A', personalNumberMasked: 'x', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
    })
    getRequest.mockResolvedValue(paid)
    const { unmount } = renderAt()
    await user.click(await screen.findByRole('button', { name: 'Återbetala' }))
    expect(screen.getByText('1 000 kr betalas tillbaka för hand till gästen.')).toBeInTheDocument()
    refundRequest.mockResolvedValue({
      ...paid, refundedAmount: 100000, refundable: 0,
      refunds: [{ amount: 100000, at: '2026-10-15T09:00:00Z', manual: true }],
    })
    const dialog = screen.getByRole('dialog', { name: 'Återbetala cateringen' })
    await user.click(within(dialog).getByRole('button', { name: /Återbetala 1\s000 kr/ }))
    expect(await screen.findByText('1 000 kr att betala tillbaka för hand.')).toBeInTheDocument()
    expect(screen.queryByText('1 000 kr återbetalt.')).toBeNull()
    unmount()
    role = 'staff_user'
    renderAt()
    await screen.findByText('Signerad av båda parter')
    expect(screen.queryByRole('button', { name: 'Återbetala' })).toBeNull()
  })

  it('cancelling needs a reason', async () => {
    const user = userEvent.setup()
    const offer = { version: 1, lines: request().request.lines, totals: TOTALS, validUntil: '2026-11-01' }
    getRequest.mockResolvedValue(request({
      status: 'confirmed', offer, offers: [offer],
      signature: { name: 'A', personalNumberMasked: 'x', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
    }))
    cancelRequest.mockResolvedValue(request({ status: 'cancelled' }))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Avboka' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Avboka beställningen?' })
    await user.click(within(dialog).getByRole('button', { name: 'Ja, avboka' }))
    expect(cancelRequest).not.toHaveBeenCalled()
    await user.type(within(dialog).getByLabelText('Anledning (visas för kunden)'), 'Sjukdom')
    await user.click(within(dialog).getByRole('button', { name: 'Ja, avboka' }))
    expect(cancelRequest).toHaveBeenCalledWith('loc-1', 'req-1', 'Sjukdom')
  })
})

describe('Offer steps: 1 granska, 2 signera, 3 skicka', () => {
  const SIGNER = { name: 'Roma AB', method: 'bankid', signedAt: '2026-10-12T12:00:00Z' }
  const offered = (version: number, extra: Partial<CateringRequest> = {}) => request({
    status: 'offer_sent', currentOfferVersion: version, signing: { offerVersion: version },
    offers: Array.from({ length: version }, (_, i) => ({ version: i + 1, lines: [], totals: TOTALS, validUntil: '2026-11-01' })),
    ...extra,
  })
  const stepOf = (name: string) => within(screen.getByRole('list', { name: 'Steg' })).getByText(name).closest('li') as HTMLElement

  it('legacy order: staff see who signs at the sign step', async () => {
    role = 'staff_user'
    getRequest.mockResolvedValue(offered(2))
    renderAt()
    expect(await screen.findByText('Ägaren signerar med BankID')).toBeInTheDocument()
  })

  it('keeps Skicka till kunden locked until the restaurant has signed with BankID', async () => {
    getRequest.mockResolvedValue(offered(2))
    renderAt()
    expect(await screen.findByText('Väntar på er signatur')).toBeInTheDocument()
    expect(stepOf('Granska offerten')).toHaveClass('is-done')
    expect(stepOf('Signera med BankID')).toHaveAttribute('aria-current', 'step')
    const send = screen.getByRole('button', { name: 'Skicka till kunden' })
    expect(send).toBeDisabled()
    expect(send).toHaveAccessibleDescription('Signera med BankID först')
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toHaveClass('primary')
    expect(sendOfferToCustomer).not.toHaveBeenCalled()
  })

  it('after the signature, Skicka till kunden is the primary action and sends that version', async () => {
    const user = userEvent.setup()
    const signedV2 = offered(2, { restaurantSignedAt: SIGNER.signedAt, signing: { offerVersion: 2, restaurant: SIGNER } })
    getRequest.mockResolvedValueOnce(signedV2)
      .mockResolvedValue({ ...signedV2, sentToCustomerAt: '2026-10-12T12:05:00Z' })
    sendOfferToCustomer.mockResolvedValue({ ...signedV2, sentToCustomerAt: '2026-10-12T12:05:00Z' })
    renderAt()
    expect(await screen.findByText('Redo att skicka')).toBeInTheDocument()
    expect(stepOf('Signera med BankID')).toHaveClass('is-done')
    expect(stepOf('Skicka till kunden')).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByText('Signera med BankID först')).not.toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Skicka till kunden' })
    expect(send).toBeEnabled()
    expect(send).toHaveClass('primary')
    await user.click(send)
    expect(sendOfferToCustomer).toHaveBeenCalledWith('loc-1', 'req-1', 2)
    expect(await screen.findByText('Skickad. Kunden signerar med BankID.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Skicka till kunden' })).not.toBeInTheDocument()
  })

  it('explains in plain Swedish when the server refuses an unsigned version', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(offered(1, { restaurantSignedAt: SIGNER.signedAt, signing: { offerVersion: 1, restaurant: SIGNER } }))
    sendOfferToCustomer.mockRejectedValue(new ApiError(409, 'restaurant_signature_required'))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Skicka till kunden' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Signera med BankID först. Sedan kan ni skicka offerten till kunden.')
  })

  it('a new version needs a new restaurant signature before it can be sent', async () => {
    const user = userEvent.setup()
    const sentV1 = offered(1, { restaurantSignedAt: SIGNER.signedAt, sentToCustomerAt: '2026-10-12T12:05:00Z',
      signing: { offerVersion: 1, restaurant: SIGNER } })
    const v2 = offered(2)
    getRequest.mockResolvedValueOnce(sentV1).mockResolvedValue(v2)
    createOfferVersion.mockResolvedValue(v2)
    renderAt()
    expect(await screen.findByText('Skickad. Kunden signerar med BankID.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ändra offerten' }))
    expect(screen.getByRole('heading', { name: 'Ny offertversion (v2)' })).toBeInTheDocument()
    expect(screen.getByText('Ny signatur krävs')).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Meddelande/), 'Ny tid')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(createOfferVersion).toHaveBeenCalled()
    expect(await screen.findByText('Väntar på er signatur')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Offert v2' })).toBeInTheDocument()
    expect(stepOf('Signera med BankID')).toHaveAttribute('aria-current', 'step')
    expect(screen.getByRole('button', { name: 'Skicka till kunden' })).toBeDisabled()
    expect(screen.getByText(/ej signerad av er/)).toBeInTheDocument()
  })

  it('Nästa: signera jumps straight to the signing step and starts BankID at once', async () => {
    const user = userEvent.setup()
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    const sentV1 = offered(1, { restaurantSignedAt: SIGNER.signedAt, sentToCustomerAt: '2026-10-12T12:05:00Z',
      signing: { offerVersion: 1, restaurant: SIGNER } })
    const v2 = offered(2)
    getRequest.mockResolvedValueOnce(sentV1).mockResolvedValue(v2)
    createOfferVersion.mockResolvedValue(v2)
    restaurantSign.mockReset()
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Ändra offerten' }))
    await user.type(screen.getByLabelText(/Meddelande/), 'Ny tid')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    const card = await screen.findByRole('region', { name: 'Offertens steg' })
    await waitFor(() => expect(restaurantSign).toHaveBeenCalledTimes(1))
    expect(scrolled).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
    expect(scrolled.mock.contexts[0]).toBe(card)
    expect(card).toHaveClass('is-landed')
    expect(await within(card).findByRole('status')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Signera med BankID' })).not.toBeInTheDocument()
  })
})

describe('Ended requests show no due dates', () => {
  const base = { currentOfferVersion: 1, validUntil: '2027-02-10', customerType: 'company' as const, companyName: 'Acme AB', invoiceDueDate: '2027-03-22' }

  it.each(['declined', 'rejected', 'cancelled', 'expired'] as const)('%s: no sign-by, invoice or payment date in the customer facts', async (status) => {
    getRequest.mockResolvedValue(request({ ...base, status }))
    renderAt()
    const facts = (await screen.findByRole('heading', { name: 'Kund' })).closest('section') as HTMLElement
    expect(within(facts).getByText('Leverans')).toBeInTheDocument()
    expect(within(facts).queryByText('Sista dag att signera')).toBeNull()
    expect(within(facts).queryByText('Fakturan ska vara betald senast')).toBeNull()
    expect(within(facts).queryByText('Betalning')).toBeNull()
  })

  it('an open offer still shows them', async () => {
    getRequest.mockResolvedValue(request({ ...base, status: 'offer_sent' }))
    renderAt()
    const facts = (await screen.findByRole('heading', { name: 'Kund' })).closest('section') as HTMLElement
    expect(within(facts).getByText('Sista dag att signera')).toBeInTheDocument()
    expect(within(facts).getByText('Fakturan ska vara betald senast')).toBeInTheDocument()
  })
})

describe('Datum: three dates that never mix', () => {
  it('shows Leverans first in the customer info and the three dates in the editor, each with its own explanation', async () => {
    getRequest.mockResolvedValue(request({ customerType: 'company', companyName: 'Acme AB', deliveryTime: '11:30' }))
    renderAt()
    const facts = (await screen.findByRole('heading', { name: 'Kund' })).closest('section') as HTMLElement
    const first = within(facts).getAllByRole('term')[0]
    expect(first).toHaveTextContent('Leverans')
    expect(first.nextElementSibling).toHaveTextContent(`${formatDate('2027-02-20')} kl 11:30 · Avhämtning`)
    const group = screen.getByRole('group', { name: 'Datum' })
    expect(within(group).getByLabelText('Leverans')).toHaveValue('20/02/2027')
    expect(within(group).getByLabelText('Leverans, tid')).toHaveValue('11:30')
    expect(within(group).getByLabelText('Sista dag att signera')).not.toHaveValue('')
    expect(within(group).getByLabelText('Fakturan ska vara betald senast')).toHaveValue('22/03/2027')
    for (const name of ['Leverans', 'Sista dag att signera', 'Fakturan ska vara betald senast']) {
      expect(within(group).getByRole('button', { name: `Förklaring: ${name}` })).toBeInTheDocument()
    }
    expect(screen.queryByText(/Giltig till och med/)).toBeNull()
  })

  it('a private customer has no invoice date: Betalning online, and none is sent', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    createOfferVersion.mockResolvedValue(request({ status: 'offer_sent' }))
    renderAt()
    const group = await screen.findByRole('group', { name: 'Datum' })
    expect(within(group).queryByLabelText('Fakturan ska vara betald senast')).toBeNull()
    expect(within(group).getByText('Kunden betalar online när båda har signerat.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    const body = createOfferVersion.mock.calls[0][2]
    expect(body).not.toHaveProperty('invoiceDueDate')
    expect(body).not.toHaveProperty('deliveryDate')
    expect(body).toHaveProperty('validUntil')
  })

  it('a company invoice date is sent; moving Leverans moves the dates still on their defaults', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request({ customerType: 'company', companyName: 'Acme AB' }))
    createOfferVersion.mockResolvedValue(request({ status: 'offer_sent' }))
    renderAt()
    const leverans = await screen.findByLabelText('Leverans')
    await user.clear(leverans)
    await user.type(leverans, '10/03/2027')
    await user.tab()
    expect(screen.getByLabelText('Fakturan ska vara betald senast')).toHaveValue('09/04/2027')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(createOfferVersion).toHaveBeenCalledWith('loc-1', 'req-1', expect.objectContaining({
      deliveryDate: '2027-03-10', invoiceDueDate: '2027-04-09',
    }))
    expect(createOfferVersion.mock.calls[0][2]).not.toHaveProperty('deliveryTime')
  })

  it.each([
    ['invoiceDueDate', 'invoiceDueDate must not be before today', 'Fakturan ska vara betald senast', 'Fakturadatumet har redan varit'],
    ['deliveryTime', 'deliveryTime must be at least an hour from now', 'Leverans, tid', 'Leverans måste vara ett datum och en tid'],
    ['cleaningTrays', 'cleaningTrays must be a whole number between 0 and 200', 'Antal bleck', 'Antal bleck ska vara ett heltal'],
  ])('a server error on %s lands on its field', async (field, message, label, text) => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request({ customerType: 'company', companyName: 'Acme AB', equipmentReturn: 'not_cleaned' }))
    createOfferVersion.mockRejectedValue(new ApiError(400, message, { field, fromServer: true }))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Nästa: signera' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(screen.getByLabelText(label)).toHaveFocus()
  })
})

describe('Fördelning from the customer', () => {
  const split = () => request({
    guests: 50, split: true,
    request: { lines: [
      { dishId: 'd-ox', name: 'Oxfilé', unitPrice: 18500, quantity: 20, percent: 40 },
      { dishId: 'd-sal', name: 'Sallad', unitPrice: 4500, quantity: 10, percent: 20 },
      { dishId: 'd-pot', name: 'Potatissallad', unitPrice: 3500, quantity: 20, percent: 40 },
    ], portions: 50, split: true, ...TOTALS },
  })

  it('shows each percent next to the dish and prefills the offer with the portions from it', async () => {
    getRequest.mockResolvedValue(split())
    renderAt()
    const card = (await screen.findByRole('heading', { name: 'Kundens kalkyl' })).closest('section') as HTMLElement
    expect(within(card).getByText('Fördelning från kunden')).toBeInTheDocument()
    expect(within(card).getByText(/20 × Oxfilé/)).toHaveTextContent('20 × Oxfilé (40 %)')
    expect(within(card).getByText(/10 × Sallad/)).toHaveTextContent('10 × Sallad (20 %)')
    expect(screen.getByLabelText('Rad 1 antal')).toHaveValue('20')
    expect(screen.getByLabelText('Rad 2 antal')).toHaveValue('10')
  })

  it('without a split no chip and no percents', async () => {
    getRequest.mockResolvedValue(request())
    renderAt()
    const card = (await screen.findByRole('heading', { name: 'Kundens kalkyl' })).closest('section') as HTMLElement
    expect(screen.queryByText('Fördelning från kunden')).toBeNull()
    expect(within(card).getByText(/20 × Lasagne/)).toHaveTextContent(/^20 × Lasagne$/)
  })
})

describe('Customer signs first, then the restaurant', () => {
  const SIGNER = { name: 'Roma AB', method: 'bankid', signedAt: '2026-10-12T12:00:00Z' }
  const cf = (extra: Partial<CateringRequest> = {}) => request({
    status: 'offer_sent', currentOfferVersion: 1, signOrder: 'customer_first', signing: { offerVersion: 1 },
    sentToCustomerAt: '2026-10-12T12:00:00Z', validUntil: '2027-02-10',
    offers: [{ version: 1, lines: [], totals: TOTALS, validUntil: '2027-02-10', signOrder: 'customer_first' }],
    ...extra,
  })
  const stepOf = (name: string) => within(screen.getByRole('list', { name: 'Steg' })).getByText(name).closest('li') as HTMLElement

  it('says e-mail only when the guest got no SMS, and logs the channels in Händelser', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValueOnce(request({ nextSignOrder: 'customer_first' })).mockResolvedValue(cf({
      guestChannels: ['email'],
      history: [{ action: 'offer_sent_to_customer', by: 'owner', at: '2026-10-12T12:00:00Z', version: 1, channels: ['email', 'sms'] }],
    }))
    createOfferVersion.mockResolvedValue(cf({ guestChannels: ['email'] }))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Skicka offerten' }))
    expect(await screen.findByText('Offerten skickas till anna@example.se, bara e-post.')).toBeInTheDocument()
    expect(screen.getByText(/Offert skickad \(e-post, SMS\) \(v1\)/)).toBeInTheDocument()
  })

  it('Skicka offerten locks the version and sends it in one press, no signing step for you', async () => {
    const user = userEvent.setup()
    restaurantSign.mockReset()
    getRequest.mockResolvedValueOnce(request({ nextSignOrder: 'customer_first' })).mockResolvedValue(cf())
    createOfferVersion.mockResolvedValue(cf({ guestChannels: ['email', 'sms'] }))
    renderAt()
    expect(within(await screen.findByRole('list', { name: 'Steg' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['1Skicka offerten', '2Kunden signerar', '3Ni signerar', '4Klart'])
    await user.click(screen.getByRole('button', { name: 'Skicka offerten' }))
    expect(createOfferVersion).toHaveBeenCalledTimes(1)
    expect(sendOfferToCustomer).not.toHaveBeenCalled()
    expect(await screen.findByText('Offerten skickas till anna@example.se och med SMS till 070-123 45 67.')).toBeInTheDocument()
    expect(await screen.findByText('Väntar på kundens signatur')).toBeInTheDocument()
    expect(stepOf('Kunden signerar')).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByRole('button', { name: 'Signera med BankID' })).toBeNull()
    expect(restaurantSign).not.toHaveBeenCalled()
  })

  it('the server answer decides: an older server keeps the old order after Nästa: signera', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    createOfferVersion.mockResolvedValue(request({ status: 'offer_sent', currentOfferVersion: 1, signing: { offerVersion: 1 } }))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Nästa: signera' }))
    expect(await screen.findByText('v1 är klar. Signera den med BankID.')).toBeInTheDocument()
  })

  it('while the customer has not signed you cannot sign; the card says the last day for the customer', async () => {
    getRequest.mockResolvedValue(cf())
    renderAt()
    expect(await screen.findByText('Väntar på kundens signatur')).toBeInTheDocument()
    const card = screen.getByRole('region', { name: 'Offertens steg' })
    expect(within(card).getByRole('status')).toHaveTextContent(`Sista dag att signera: ${formatDate('2027-02-10')}`)
    expect(within(card).queryByRole('button', { name: /Signera|Skicka/ })).toBeNull()
    expect(screen.getByText(/skickad, väntar på kunden/)).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ändra offerten' }))
    expect(screen.getByText('Ersätter v1')).toBeInTheDocument()
  })

  it('after the customer signed: you sign with BankID before the deadline and the agreement is binding', async () => {
    const user = userEvent.setup()
    const waiting = cf({ status: 'customer_signed', customerSignedAt: '2026-10-13T09:00:00Z', countersignBy: '2027-02-19',
      signing: { offerVersion: 1, customer: { name: 'Anna Andersson', method: 'bankid', signedAt: '2026-10-13T09:00:00Z' } } })
    const done = cf({ status: 'signed', restaurantSignedAt: '2026-10-13T10:00:00Z',
      signature: { name: 'Anna Andersson', personalNumberMasked: '19800101-****', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
      signing: { offerVersion: 1, restaurant: SIGNER, customer: { name: 'Anna Andersson', signedAt: '2026-10-13T09:00:00Z' } },
      offer: { version: 1, lines: [], totals: TOTALS, validUntil: '2027-02-10' } })
    getRequest.mockResolvedValueOnce(waiting).mockResolvedValue(done)
    restaurantSign.mockReset()
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    restaurantSignStatus.mockReset()
    restaurantSignStatus.mockResolvedValue({ state: 'signed', request: done })
    renderAt()
    expect(await screen.findByText('Kunden har signerat, signera nu')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Kunden har signerat' })).toBeInTheDocument()
    expect(screen.getByText(/^Ni signerar senast/)).toHaveTextContent(`Ni signerar senast ${formatDate('2027-02-19')}`)
    expect(screen.getByRole('button', { name: 'Förklaring: Ni signerar senast' })).toBeInTheDocument()
    // the customer's own deadline is shown as met, so the two dates are never read as one
    expect(screen.getByText(/, kunden har signerat$/)).toBeInTheDocument()
    expect(stepOf('Ni signerar')).toHaveAttribute('aria-current', 'step')
    expect(stepOf('Kunden signerar')).toHaveClass('is-done')
    expect(restaurantSign).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Ändra offerten' }))
    expect(screen.getByText('Kundens signatur gäller inte längre')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByText('Klart. Avtalet är bindande.', {}, { timeout: 3000 })).toBeInTheDocument()
    const sig = screen.getByRole('heading', { name: 'Signerad av båda parter' }).closest('section') as HTMLElement
    expect(within(sig).getAllByRole('term').map((t) => t.textContent).slice(0, 3)).toEqual(['Kunden', 'Tid', 'Restaurangen'])
  })

  it('customer_signed: owner lands once on the sign step, focus on the button, no BankID start, steps above Kund', async () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    restaurantSign.mockReset()
    getRequest.mockResolvedValue(cf({ status: 'customer_signed', countersignBy: '2027-02-19' }))
    renderAt()
    const button = await screen.findByRole('button', { name: 'Signera med BankID' })
    const card = screen.getByRole('region', { name: 'Offertens steg' })
    await waitFor(() => expect(button).toHaveFocus())
    expect(card).toHaveClass('is-landed')
    expect(scrolled.mock.contexts[0]).toBe(card)
    expect(restaurantSign).not.toHaveBeenCalled()
    const kund = screen.getByRole('heading', { name: 'Kund' })
    expect(card.compareDocumentPosition(kund) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('customer_signed: following an in-app link to another signed request lands again', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    restaurantSign.mockReset()
    getRequest.mockImplementation(async (_l: string, id: string) =>
      cf({ requestId: id, status: 'customer_signed', countersignBy: '2027-02-19' }))
    function Jump() {
      const nav = useNavigate()
      return <button onClick={() => nav('/catering/loc-1/req-2')}>Gå till nästa</button>
    }
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/catering/loc-1/req-1']}>
        <Jump />
        <Routes>
          <Route path="/catering/:locationId/:requestId" element={<CateringRequestPage />} />
        </Routes>
      </MemoryRouter>,
    )
    const card = await screen.findByRole('region', { name: 'Offertens steg' })
    await waitFor(() => expect(card).toHaveClass('is-landed'))
    await waitFor(() => expect(screen.getByRole('region', { name: 'Offertens steg' })).not.toHaveClass('is-landed'), { timeout: 4000 })
    await user.click(screen.getByRole('button', { name: 'Gå till nästa' }))
    await waitFor(() => expect(getRequest).toHaveBeenCalledWith('loc-1', 'req-2'))
    await waitFor(() => expect(screen.getByRole('region', { name: 'Offertens steg' })).toHaveClass('is-landed'))
  }, 10000)

  it('customer_signed: staff see who signs, no button and no landing', async () => {
    role = 'staff_user'
    getRequest.mockResolvedValue(cf({ status: 'customer_signed', countersignBy: '2027-02-19' }))
    renderAt()
    expect(await screen.findByText('Ägaren signerar med BankID')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Signera med BankID' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Offertens steg' })).not.toHaveClass('is-landed')
  })

  it('explains awaiting_customer and countersign_expired from the server', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(cf({ status: 'customer_signed', countersignBy: '2027-02-19' }))
    restaurantSign.mockReset()
    restaurantSign.mockRejectedValue(new ApiError(409, 'countersign_expired'))
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Tiden att signera har gått ut. Gör en ny version och skicka den till kunden.')
  })

  it('an offer already out in the old order still finishes the old way', async () => {
    getRequest.mockResolvedValue(request({ status: 'offer_sent', currentOfferVersion: 1, restaurantSignedAt: SIGNER.signedAt,
      sentToCustomerAt: '2026-10-12T12:05:00Z', signing: { offerVersion: 1, restaurant: SIGNER },
      offers: [{ version: 1, lines: [], totals: TOTALS, validUntil: '2027-02-10' }] }))
    renderAt()
    expect(await screen.findByText('Skickad. Kunden signerar med BankID.')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Steg' })).getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Ändra offerten' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Nästa: signera' })).toBeNull()
  })

  it('history names the customer signature and the binding restaurant signature', async () => {
    getRequest.mockResolvedValue(cf({ status: 'confirmed', offer: { version: 1, lines: [], totals: TOTALS, validUntil: '2027-02-10' },
      signature: { name: 'A', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' },
      history: [
        { action: 'signed_customer_pending', by: 'customer', at: '2026-10-13T09:00:00Z', version: 1 },
        { action: 'signed_restaurant', by: 'restaurant', at: '2026-10-13T10:00:00Z', version: 1 },
        { action: 'sealed', by: 'provider', at: '2026-10-13T10:01:00Z' },
      ] }))
    renderAt()
    expect(await screen.findByText(/Signerad av kunden \(v1\)/)).toBeInTheDocument()
    expect(screen.getByText(/Signerad av er, avtalet är bindande \(v1\)/)).toBeInTheDocument()
    // Older requests: the archived signed document, never the raw action name.
    expect(screen.getByText(/Signerat dokument arkiverat/)).toBeInTheDocument()
    expect(screen.queryByText(/^sealed$/)).toBeNull()
  })

  it('a company invoice shows its due date until it is paid; a private payment its last day', async () => {
    const offer = { version: 1, lines: [], totals: TOTALS, validUntil: '2027-02-10' }
    const sig = { name: 'A', signedAt: '2026-10-13T09:00:00Z', documentHash: 'h' }
    getRequest.mockResolvedValue(cf({ status: 'confirmed', customerType: 'company', companyName: 'AB', offer, signature: sig,
      stripeInvoiceId: 'in_1', invoiceNumber: 'F-1', invoiceStatus: 'open', invoiceDueDate: '2027-03-22' }))
    const { unmount } = renderAt()
    expect(await screen.findByText(/^Faktura F-1/)).toHaveTextContent(`Faktura F-1 · open · betald senast ${formatDate('2027-03-22')}`)
    unmount()
    getRequest.mockResolvedValue(cf({ status: 'signed', offer, signature: sig, payBy: '2027-02-19' }))
    renderAt()
    expect(await screen.findByText(/^Väntar på kundens betalning/)).toHaveTextContent(`Väntar på kundens betalning, senast ${formatDate('2027-02-19')}`)
  })
})

function Opened() {
  const { requestId } = useParams()
  const navigate = useNavigate()
  return (
    <>
      <p>Öppnad {requestId}</p>
      <button type="button" onClick={() => navigate(-1)}>Tillbaka</button>
    </>
  )
}

function renderList() {
  return render(
    <MemoryRouter initialEntries={['/catering']}>
      <Routes>
        <Route path="/catering" element={<CateringPage />} />
        <Route path="/catering/:locationId/:requestId" element={<Opened />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('CateringPage', () => {
  const twoRows = () => [
    request({ requestId: 'r-bo', customerName: 'Bo', deliveryDate: '2026-11-20' }),
    request({ requestId: 'r-cia', customerName: 'Cia', companyName: 'Cia AB', deliveryDate: '2026-11-21' }),
  ]

  it('opens a request from anywhere on its row, on every row', async () => {
    listRequests.mockResolvedValue(twoRows())
    const user = userEvent.setup()
    const first = renderList()
    await user.click(await screen.findByText('Cia AB · Cia'))
    expect(await screen.findByText('Öppnad r-cia')).toBeInTheDocument()
    first.unmount()
    renderList()
    const rows = await screen.findAllByRole('row')
    await user.click(within(rows[1]).getByText('Avhämtning'))
    expect(await screen.findByText('Öppnad r-bo')).toBeInTheDocument()
  })

  it('has one link per row and a click on Öppna opens once, not twice', async () => {
    listRequests.mockResolvedValue(twoRows())
    const user = userEvent.setup()
    renderList()
    const rows = (await screen.findAllByRole('row')).slice(1)
    for (const row of rows) {
      expect(within(row).getAllByRole('link')).toHaveLength(1)
      expect(within(row).queryByRole('button')).toBeNull()
    }
    await user.click(within(rows[0]).getByRole('link'))
    expect(await screen.findByText('Öppnad r-bo')).toBeInTheDocument()
    // Ett steg tillbaka är listan igen: raden lade inte till en andra navigering.
    await user.click(screen.getByRole('button', { name: 'Tillbaka' }))
    expect(await screen.findByText('Förfrågningar och beställningar')).toBeInTheDocument()
  })

  it('a press that only closes the open filter list does not open the row under it', async () => {
    listRequests.mockResolvedValue(twoRows())
    const user = userEvent.setup()
    renderList()
    const rows = await screen.findAllByRole('row')
    await user.click(screen.getByRole('combobox', { name: 'Visa' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.click(within(rows[1]).getByText('Bo'))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryByText('Öppnad r-bo')).toBeNull()
    // Nästa tryck, utan öppen lista, öppnar raden som vanligt.
    await user.click(within(rows[1]).getByText('Bo'))
    expect(await screen.findByText('Öppnad r-bo')).toBeInTheDocument()
  })

  it('reaches each row with Tab, names it by customer and date, opens with Enter and Space', async () => {
    listRequests.mockResolvedValue(twoRows())
    const user = userEvent.setup()
    const first = renderList()
    const links = await screen.findAllByRole('link', { name: /^Öppna / })
    expect(links[0]).toHaveAccessibleName(`Öppna Bo, ${formatDate('2026-11-20')} 12:00`)
    expect(links[1]).toHaveAccessibleName(`Öppna Cia AB, Cia, ${formatDate('2026-11-21')} 12:00`)
    for (let i = 0; i < 10 && document.activeElement !== links[0]; i++) await user.tab()
    expect(links[0]).toHaveFocus()
    await user.tab()
    expect(links[1]).toHaveFocus()
    await user.keyboard(' ')
    expect(await screen.findByText('Öppnad r-cia')).toBeInTheDocument()
    first.unmount()
    renderList()
    const again = await screen.findAllByRole('link', { name: /^Öppna / })
    again[0].focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByText('Öppnad r-bo')).toBeInTheDocument()
  })

  it('lists requests waiting for the owner first', async () => {
    listRequests.mockResolvedValue([
      { ...request({ requestId: 'r-sent', status: 'offer_sent', customerName: 'Bo', restaurantSignedAt: '2026-10-12T12:00:00Z',
        sentToCustomerAt: '2026-10-12T12:05:00Z' }) },
      { ...request({ requestId: 'r-new', status: 'requested', customerName: 'Cia' }) },
    ])
    render(<MemoryRouter><CateringPage /></MemoryRouter>)
    const rows = await screen.findAllByRole('row')
    expect(rows[1]).toHaveTextContent('Cia')
    expect(rows[1]).toHaveTextContent('Ny förfrågan')
    expect(rows[2]).toHaveTextContent('Offert skickad')
    expect(screen.getByText('1 väntar på dig')).toBeInTheDocument()
    expect(within(rows[1]).getByRole('link', { name: /^Öppna Cia, / })).toHaveAttribute('href', '/catering/loc-1/r-new')
  })

  it('counts deliveries in the coming 7 days by the Stockholm date, not UTC', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 00:30 in Stockholm on 21 November is still 20 November in UTC.
    vi.setSystemTime(new Date('2026-11-20T23:30:00Z'))
    try {
      listRequests.mockResolvedValue([
        request({ requestId: 'r-past', deliveryDate: '2026-11-20', status: 'confirmed' }),
        request({ requestId: 'r-week', deliveryDate: '2026-11-28', status: 'confirmed' }),
      ])
      render(<MemoryRouter><CateringPage /></MemoryRouter>)
      await screen.findAllByRole('row')
      const tile = screen.getByText('Kommande 7 dagar').closest('.stat-tile')!
      expect(tile).toHaveTextContent('1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('flags requests whose equipment comes back not cleaned', async () => {
    listRequests.mockResolvedValue([
      request({ requestId: 'r-dirty', customerName: 'Bo', equipmentReturn: 'not_cleaned' }),
      request({ requestId: 'r-clean', customerName: 'Cia', equipmentReturn: 'cleaned', createdAt: '2026-10-11T10:00:00Z' }),
    ])
    render(<MemoryRouter><CateringPage /></MemoryRouter>)
    const rows = await screen.findAllByRole('row')
    const dirty = rows.find((r) => r.textContent?.includes('Bo'))!
    const clean = rows.find((r) => r.textContent?.includes('Cia'))!
    expect(dirty).toHaveTextContent('ej rengjord retur')
    expect(clean).not.toHaveTextContent('ej rengjord retur')
  })
})

describe('a failed save', () => {
  it.each([[500, 'internal_error'], [409, 'changed_retry']])('keeps the typed offer after a %i on Spara utkast', async (status, code) => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    saveDraft.mockRejectedValue(new ApiError(status, code, { code, fromServer: true }))
    renderAt()
    const message = await screen.findByLabelText(/Meddelande/)
    await user.type(message, 'Vi lagar gärna maten')
    await user.click(screen.getByRole('button', { name: 'Spara utkast' }))
    await waitFor(() => expect(getRequest).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Spara utkast' })).toBeEnabled())
    expect(screen.getByLabelText(/Meddelande/)).toHaveValue('Vi lagar gärna maten')
  })
})

describe('A sent offer and the agreed order', () => {
  const offer = {
    version: 1, validUntil: '2027-02-10', signOrder: 'customer_first' as const, equipmentReturn: 'cleaned' as const,
    lines: [{ menuItemId: 'm1', name: 'Lasagne', unitPrice: 5000, quantity: 35 }], totals: { ...TOTALS, total: 175000 },
  }
  const out = (extra: Partial<CateringRequest> = {}) => request({
    status: 'offer_sent', signOrder: 'customer_first', currentOfferVersion: 1, offer, offers: [offer],
    sentToCustomerAt: '2026-10-12T12:00:00Z', validUntil: '2027-02-10', ...extra,
  })

  it('staff see the agreed quantity after signing, with the request folded away', async () => {
    role = 'staff_user'
    getRequest.mockResolvedValue(out({ status: 'signed' }))
    renderAt()
    const card = (await screen.findByRole('heading', { name: 'Beställning' })).closest('section') as HTMLElement
    expect(within(card).getByText('35 × Lasagne')).toBeInTheDocument()
    const original = within(card).getByText('Kundens förfrågan').closest('details') as HTMLDetailsElement
    expect(original.open).toBe(false)
    expect(within(original).getByText('20 × Lasagne')).toBeInTheDocument()
  })

  it('a sent offer is closed; opened and unchanged it cannot be sent again', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(out())
    renderAt()
    expect(await screen.findAllByRole('heading', { name: 'Offert v1' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /Skicka/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Neka förfrågan' })).toHaveClass('link-action', 'danger')
    await user.click(screen.getByRole('button', { name: 'Ändra offerten' }))
    expect(screen.getByRole('button', { name: 'Skicka v2' })).toBeDisabled()
    await user.type(screen.getByLabelText('Rad 1 antal'), '0')
    expect(screen.getByRole('button', { name: 'Skicka v2' })).toBeEnabled()
  })

  it('replacing an offer the customer signed asks first', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(out({ status: 'customer_signed', countersignBy: '2027-02-19' }))
    createOfferVersion.mockResolvedValue(out())
    Element.prototype.scrollIntoView = vi.fn()
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Ändra offerten' }))
    await user.type(screen.getByLabelText('Rad 1 antal'), '0')
    await user.click(screen.getByRole('button', { name: 'Skicka v2' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Ersätta signerad offert?' })
    expect(dialog).toHaveTextContent('Kunden måste signera igen.')
    await user.click(within(dialog).getByRole('button', { name: 'Behåll v1' }))
    expect(createOfferVersion).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Skicka v2' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Skicka v2' }))
    await waitFor(() => expect(createOfferVersion).toHaveBeenCalledTimes(1))
  })

  it('after the customer asked for changes: the sent offer shows, and it cannot be resent unchanged', async () => {
    const user = userEvent.setup()
    // Servern tar bort sentToCustomerAt när kunden ber om ändringar.
    getRequest.mockResolvedValue(out({ status: 'change_requested', sentToCustomerAt: undefined, changeMessage: 'Fler gäster' }))
    renderAt()
    const card = (await screen.findByRole('heading', { name: 'Offert v1' })).closest('section') as HTMLElement
    expect(within(card).getByText('35 × Lasagne')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Skicka v2' })).toBeDisabled()
    await user.type(screen.getByLabelText(/Meddelande/), 'Nu för fler')
    expect(screen.getByRole('button', { name: 'Skicka v2' })).toBeEnabled()
  })

  it('Ändra offerten moves focus to the editor, and only one button is filled', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(out({ status: 'customer_signed', countersignBy: '2027-02-19', signing: { offerVersion: 1 } }))
    Element.prototype.scrollIntoView = vi.fn()
    renderAt()
    const sign = await screen.findByRole('button', { name: 'Signera med BankID' })
    expect(sign).toHaveClass('primary')
    await user.click(screen.getByRole('button', { name: 'Ändra offerten' }))
    expect(screen.getByRole('region', { name: 'Offert v2' })).toHaveFocus()
    await user.type(screen.getByLabelText('Rad 1 antal'), '0')
    expect(screen.getByRole('button', { name: 'Skicka v2' })).toHaveClass('primary')
    expect(sign).toHaveClass('outline')
    expect(sign).not.toHaveClass('primary')
  })

  it('a cleared delivery date is an error, and Ångra brings the date back', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    renderAt()
    const date = await screen.findByLabelText('Leverans')
    const before = (date as HTMLInputElement).value
    await user.clear(date)
    await user.type(screen.getByLabelText(/Meddelande/), 'Hej')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(screen.getByText('Välj ett datum')).toBeInTheDocument()
    expect(createOfferVersion).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Ångra ändringar' }))
    expect(screen.getByLabelText('Leverans')).toHaveValue(before)
  })

  it('shows the amount above the signing button, with the PDF', async () => {
    getRequest.mockResolvedValue(out({ status: 'customer_signed', countersignBy: '2027-02-19', signing: { offerVersion: 1 } }))
    Element.prototype.scrollIntoView = vi.fn()
    renderAt()
    const card = await screen.findByRole('region', { name: 'Offertens steg' })
    expect(within(card).getByText('1 750 kr')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Visa offerten (PDF)' })).toBeInTheDocument()
    expect(within(card).getByText('Steg 3 av 4: Ni signerar')).toBeInTheDocument()
  })
})

describe('A missing price never goes out as free', () => {
  it.each(['Nästa: signera', 'Spara utkast'])('%s: every fault under its field, the first focused', async (button) => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    renderAt()
    const price = await screen.findByLabelText('Rad 1 pris')
    await user.clear(price)
    await user.click(screen.getByRole('button', { name: /egen rad/ }))
    expect(screen.getByLabelText('Rad 2 pris')).toHaveValue('')
    expect(screen.getByLabelText('Rad 2 antal')).toHaveValue('')
    await user.click(screen.getByRole('button', { name: button }))
    expect(screen.getAllByText('Skriv ett pris')).toHaveLength(2)
    expect(screen.getByText('Skriv ett namn')).toBeInTheDocument()
    expect(screen.getByText('Skriv ett antal')).toBeInTheDocument()
    await waitFor(() => expect(price).toHaveFocus())
    expect(createOfferVersion).not.toHaveBeenCalled()
    expect(saveDraft).not.toHaveBeenCalled()
    await user.type(price, '50')
    expect(screen.getAllByText('Skriv ett pris')).toHaveLength(1)
  })

  it('a typed 0 says Gratis, and a total of 0 kr is refused', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    renderAt()
    const price = await screen.findByLabelText('Rad 1 pris')
    await user.clear(price)
    await user.type(price, '0')
    expect(screen.getByText('Gratis')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(screen.getByText('Totalsumman är 0 kr. Skriv ett pris över 0 kr.')).toBeInTheDocument()
    expect(createOfferVersion).not.toHaveBeenCalled()
  })

  it('too many portions and too large a total are stopped before the server', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    renderAt()
    const qty = await screen.findByLabelText('Rad 1 antal')
    await user.clear(qty)
    await user.type(qty, '50000')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(screen.getByText(/^Skriv högst 5\s000$/)).toBeInTheDocument()
    await user.clear(qty)
    await user.type(qty, '5000')
    const price = screen.getByLabelText('Rad 1 pris')
    await user.clear(price)
    await user.type(price, '9000')
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(screen.getByText(/^Totalsumman får vara högst 500\s000 kr\.$/)).toBeInTheDocument()
    expect(price).toHaveAccessibleDescription(/Totalsumman/)
    expect(createOfferVersion).not.toHaveBeenCalled()
  })

  it('no lines: Lägg till en rad', async () => {
    const user = userEvent.setup()
    getRequest.mockResolvedValue(request())
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Ta bort rad 1' }))
    await user.click(screen.getByRole('button', { name: 'Nästa: signera' }))
    expect(screen.getByText('Lägg till en rad')).toBeInTheDocument()
    expect(createOfferVersion).not.toHaveBeenCalled()
  })
})

describe('Reply deadlines', () => {
  it('lists the most urgent first, shows the deadline, and filters on what waits for you', async () => {
    const user = userEvent.setup()
    const soon = new Date(Date.now() + 3 * 3_600_000).toISOString()
    listRequests.mockResolvedValue([
      request({ requestId: 'r-later', customerName: 'Bo', deliveryDate: '2027-01-01', expiresAt: '2099-12-18T09:00:00Z' }),
      request({ requestId: 'r-soon', customerName: 'Cia', deliveryDate: '2027-02-01', expiresAt: soon }),
      request({ requestId: 'r-done', customerName: 'Di', status: 'confirmed' }),
    ])
    render(<MemoryRouter><CateringPage /></MemoryRouter>)
    const rows = await screen.findAllByRole('row')
    expect(rows[1]).toHaveTextContent('Cia')
    expect(rows[1].querySelector('.catering-deadline--soon')).toHaveTextContent('Svara senast')
    expect(rows[2].querySelector('.catering-deadline--soon')).toBeNull()
    expect(rows[3].querySelector('.catering-deadline')).toBeNull()
    await user.click(screen.getByText('Väntar på dig', { selector: '.stat-tile-label' }))
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })

  it('puts Svara senast first in the customer card', async () => {
    getRequest.mockResolvedValue(request({ expiresAt: '2099-12-18T09:00:00Z' }))
    renderAt()
    const facts = (await screen.findByRole('heading', { name: 'Kund' })).closest('section') as HTMLElement
    expect(within(facts).getAllByRole('term')[0]).toHaveTextContent('Svara senast')
  })
})
