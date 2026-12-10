import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import {
  addDaysIso, cleaningFeeOre, defaultInvoiceDue, defaultValidUntil, errorText, estimateTrays, lastBindingDay, lastSignDay, offerBody, offerFromRequest,
  offerStep, statusLabel,
} from './cateringApi'
import type { CateringRequest } from './cateringApi'

describe('errorText for signing', () => {
  it('names a sign method the signing service has not switched on', () => {
    expect(errorText(new ApiError(409, 'signing_authentication_to_sign_method_disabled'))).toMatch(/Signering med BankID är inte påslagen/)
  })

  it('invalidParameters from BankID is Booqy\'s error, with Rapportera till Booqy', () => {
    expect(errorText(new ApiError(409, 'signing_invalidParameters', { fromServer: true }))).toMatch(/Felet ligger hos Booqy, inte hos er\..*Rapportera till Booqy/)
  })

  it('explains any other refusal from the signing service', () => {
    expect(errorText(new ApiError(409, 'signing_document_state_error'))).toMatch(/BankID tog inte emot offerten/)
  })
})

describe('defaultValidUntil (Sista dag att signera), same table as the server', () => {
  const today = new Date(2026, 11, 1)
  const req = (deliveryDate: string, offerValidDays?: number) =>
    ({ deliveryDate, settings: offerValidDays ? { offerValidDays } : {} }) as unknown as CateringRequest

  it.each([
    ['2026-12-20', '2026-12-08'], // today + 7
    ['2026-12-06', '2026-12-04'], // 2 days before Leverans
    ['2026-12-03', '2026-12-02'], // too close: the day before Leverans
    ['2026-12-02', '2026-12-01'], // the day before is today
    ['2026-12-01', '2026-12-01'], // Leverans today
  ])('Leverans %s gives %s', (delivery, expected) => {
    expect(defaultValidUntil(req(delivery), today)).toBe(expected)
  })

  it('takes the location days', () => {
    expect(defaultValidUntil(req('2027-01-30', 10), today)).toBe('2026-12-11')
  })

  it('the last day to pick is the day before Leverans, today when Leverans is today', () => {
    expect(lastSignDay('2026-12-20', today)).toBe('2026-12-19')
    expect(lastSignDay('2026-12-01', today)).toBe('2026-12-01')
  })

  it('explains in Swedish when the server says it must be before Leverans', () => {
    const err = new ApiError(400, 'validUntil must be before the delivery date', { field: 'validUntil', fromServer: true })
    expect(errorText(err)).toMatch(/^Sista dag att signera måste vara före leveransdagen/)
    expect(errorText(new ApiError(400, 'validUntil must not be after the delivery date', { field: 'validUntil', fromServer: true })))
      .toMatch(/före leveransdagen/)
  })
})

describe('defaultInvoiceDue (Fakturan ska vara betald senast)', () => {
  const today = new Date(2026, 11, 1)
  it('is Leverans plus 30 days, or the location days', () => {
    expect(defaultInvoiceDue({ deliveryDate: '2026-12-20', settings: {} }, today)).toBe('2027-01-19')
    expect(defaultInvoiceDue({ deliveryDate: '2026-12-20', settings: { paymentTermsDays: 10 } }, today)).toBe('2026-12-30')
  })
  it('is never before today', () => {
    expect(defaultInvoiceDue({ deliveryDate: '2026-11-01', settings: { paymentTermsDays: 0 } }, today)).toBe('2026-12-01')
  })
  it('names the date when the server refuses it', () => {
    expect(errorText(new ApiError(400, 'invoiceDueDate must not be before today', { field: 'invoiceDueDate', fromServer: true })))
      .toMatch(/^Fakturadatumet har redan varit/)
    expect(errorText(new ApiError(400, 'invoiceDueDate must be at most 120 days after the delivery date',
      { field: 'invoiceDueDate', fromServer: true }))).toMatch(/högst 120 dagar/)
  })
})

describe('bleck', () => {
  it.each([
    [[], 0],
    [[{ quantity: 1, dishId: 'd' }], 1],
    [[{ quantity: 14, dishId: 'd' }], 1],
    [[{ quantity: 15, dishId: 'd' }], 2],
    [[{ quantity: 28, dishId: 'd' }], 2],
    [[{ quantity: 29, dishId: 'd' }], 3],
    [[{ quantity: 40, packageId: 'p' }], 3],
    [[{ quantity: 20, dishId: 'd' }, { quantity: 5 }], 2], // own lines (staff) do not count when there is food
    [[{ quantity: 30 }], 3], // only own lines: all of them count
  ])('%j needs %i bleck (14 portions each)', (lines, trays) => {
    expect(estimateTrays(lines)).toBe(trays)
  })

  it('the fee is trays x price, only when the equipment comes back not cleaned', () => {
    expect(cleaningFeeOre({ equipmentReturn: 'not_cleaned', cleaningTrays: 3 }, 99)).toBe(29700)
    expect(cleaningFeeOre({ equipmentReturn: 'not_cleaned', cleaningTrays: 0 }, 99)).toBe(0)
    expect(cleaningFeeOre({ equipmentReturn: 'cleaned', cleaningTrays: 3 }, 99)).toBe(0)
  })

  it('a field error on the count says what to type', () => {
    expect(errorText(new ApiError(400, 'cleaningTrays must be a whole number between 0 and 200',
      { field: 'cleaningTrays', fromServer: true }))).toMatch(/^Antal bleck ska vara ett heltal mellan 0 och 200/)
  })
})

describe('offer from a request', () => {
  const today = new Date(2026, 11, 1)
  const base = {
    requestId: 'r', status: 'requested', customerType: 'private', deliveryDate: '2026-12-20', deliveryTime: '12:00',
    request: { lines: [{ dishId: 'd1', name: 'Oxfilé', unitPrice: 18500, quantity: 20, percent: 40 }], portions: 20,
      subtotal: 0, discountPercent: 0, discount: 0, deliveryFee: 0, total: 0, vat: 0, vatRate: 12 },
    offers: [], history: [], settings: {},
  } as unknown as CateringRequest

  it('prefills the three dates, the server estimate of bleck and no invoice date for a private customer', () => {
    const o = offerFromRequest({ ...base, cleaningTraysEstimate: 2 }, today)
    expect(o).toMatchObject({ deliveryDate: '2026-12-20', deliveryTime: '12:00', validUntil: '2026-12-08', cleaningTrays: 2 })
    expect(o).not.toHaveProperty('invoiceDueDate')
  })

  it('a company gets Fakturan ska vara betald senast', () => {
    expect(offerFromRequest({ ...base, customerType: 'company' }, today).invoiceDueDate).toBe('2027-01-19')
  })

  it('an older offer with a fixed fee gets an estimate of bleck for the next version', () => {
    const offer = { version: 1, lines: base.request.lines, totals: { ...base.request, cleaningFee: 35000 }, validUntil: '2026-12-08',
      equipmentReturn: 'not_cleaned' as const }
    expect(offerFromRequest({ ...base, offer, offers: [offer] }, today)).toMatchObject({ cleaningTrays: 2, equipmentReturn: 'not_cleaned' })
  })

  it('sends Leverans only when it was moved, and never the old fixed fee', () => {
    const o = offerFromRequest(base, today)
    const same = offerBody(o, base)
    expect(same).not.toHaveProperty('deliveryDate')
    expect(same).not.toHaveProperty('deliveryTime')
    expect(same).not.toHaveProperty('cleaningFee')
    expect(offerBody({ ...o, deliveryTime: '13:30' }, base)).toMatchObject({ deliveryTime: '13:30' })
    expect(offerBody({ ...o, invoiceDueDate: '2027-01-19' }, base)).not.toHaveProperty('invoiceDueDate')
    expect(offerBody({ ...o, invoiceDueDate: '2027-01-19' }, { ...base, customerType: 'company' }))
      .toMatchObject({ invoiceDueDate: '2027-01-19' })
  })

  it('adds days across months and years', () => {
    expect(addDaysIso('2026-12-20', 30)).toBe('2027-01-19')
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('signing order', () => {
  const r = (extra: Partial<CateringRequest>) =>
    ({ status: 'offer_sent', currentOfferVersion: 1, signing: { offerVersion: 1 }, ...extra }) as CateringRequest

  it('customer first: send, the customer signs, you sign, done', () => {
    expect(offerStep(r({ signOrder: 'customer_first' }))).toBe(2)
    expect(offerStep(r({ signOrder: 'customer_first', status: 'customer_signed' }))).toBe(3)
    expect(offerStep(r({ signOrder: 'customer_first', status: 'signed' }))).toBe(4)
    expect(statusLabel(r({ signOrder: 'customer_first' }))).toBe('Väntar på kundens signatur')
    expect(statusLabel(r({ signOrder: 'customer_first', status: 'customer_signed' }))).toBe('Kunden har signerat, signera nu')
  })

  it('an offer already out in the old order keeps its steps and labels', () => {
    expect(offerStep(r({}))).toBe(2)
    expect(statusLabel(r({}))).toBe('Väntar på er signatur')
    expect(offerStep(r({ signing: { offerVersion: 1, restaurant: { name: 'R' } }, restaurantSignedAt: 'x' }))).toBe(3)
    expect(statusLabel(r({ restaurantSignedAt: 'x' }))).toBe('Redo att skicka')
    expect(offerStep(r({ signing: { offerVersion: 1, restaurant: { name: 'R' } }, restaurantSignedAt: 'x', sentToCustomerAt: 'y' }))).toBe(4)
  })

  it('every new error says who acts', () => {
    expect(errorText(new ApiError(409, 'awaiting_customer'))).toMatch(/^Kunden har inte signerat än/)
    expect(errorText(new ApiError(409, 'countersign_expired'))).toMatch(/Gör en ny version och skicka den till kunden/)
    expect(errorText(new ApiError(409, 'invoice_due_passed'))).toMatch(/Gör en ny version med ett senare datum/)
    expect(errorText(new ApiError(409, 'catering_closed_day', { field: 'deliveryDate', fromServer: true })))
      .toMatch(/stängt den dagen/)
    expect(errorText(new ApiError(400, 'deliveryTime must be at least an hour from now', { field: 'deliveryTime', fromServer: true })))
      .toMatch(/^Leverans måste vara ett datum och en tid framåt i tiden/)
  })
})

describe('review fixes: the 90-day cap and the invoice date after the last signing day', () => {
  const today = new Date(2026, 9, 1)
  it('caps Sista dag att signera at 90 days', () => {
    expect(lastSignDay('2027-06-01', today)).toBe('2026-12-30')
    expect(defaultValidUntil({ deliveryDate: '2027-06-01', settings: { offerValidDays: 200 } } as never, today)).toBe('2026-12-30')
  })
  it('puts the invoice date after the last binding day', () => {
    expect(lastBindingDay('2026-10-08', '2026-10-20', true, today)).toBe('2026-10-19')
    expect(lastBindingDay('2026-10-08', '2026-10-20', false, today)).toBe('2026-10-08')
    expect(lastBindingDay('2026-10-08', '2027-06-01', true, today)).toBe('2026-12-30')
    expect(defaultInvoiceDue({ deliveryDate: '2026-10-20', settings: { paymentTermsDays: 0 } }, today, '2026-10-19')).toBe('2026-10-20')
  })
  it('terms 0 and Leverans today: the prefilled invoice date is tomorrow in both orders, as the server', () => {
    const r = {
      requestId: 'r', status: 'requested', customerType: 'company', deliveryDate: '2026-10-01', deliveryTime: '18:00',
      request: { lines: [{ dishId: 'd1', name: 'Oxfilé', unitPrice: 18500, quantity: 20 }], portions: 20,
        subtotal: 0, discountPercent: 0, discount: 0, deliveryFee: 0, total: 0, vat: 0, vatRate: 12 },
      offers: [], history: [], settings: { paymentTermsDays: 0, leadTimeDays: 0 },
    } as unknown as CateringRequest
    const legacy = offerFromRequest({ ...r, nextSignOrder: 'restaurant_first' }, today)
    expect(legacy).toMatchObject({ validUntil: '2026-10-01', invoiceDueDate: '2026-10-02' })
    const first = offerFromRequest({ ...r, nextSignOrder: 'customer_first' }, today)
    expect(first).toMatchObject({ validUntil: '2026-10-01', invoiceDueDate: '2026-10-02' })
  })
  it('explains the new server errors in Swedish', () => {
    const dueErr = new ApiError(400, 'invoiceDueDate must be after 2026-10-19, the last day to sign', { field: 'invoiceDueDate', code: 'invalid_value', fromServer: true })
    expect(errorText(dueErr)).toContain('Fakturan ska vara betald senast måste vara efter')
    const capErr = new ApiError(400, 'validUntil must be at most 90 days from today', { field: 'validUntil', code: 'invalid_value', fromServer: true })
    expect(errorText(capErr)).toContain('högst 90 dagar fram')
  })
})

describe('restaurantSignStatus (BankID poll, once a second)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.doUnmock('../auth/cognito')
  })

  it('is quiet: no busy bar and no data-changed event, so the page does not refetch every second', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com')
    vi.doMock('../auth/cognito', () => ({
      AuthUnavailableError: class extends Error {},
      getAccessToken: () => Promise.resolve('tok'),
      refreshAfterUnauthorized: () => Promise.resolve(null),
    }))
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ state: 'pending', hint: 'outstandingTransaction' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const api = await import('../../shared/api')
    const busy = await import('../../shared/motion/busy')
    const { restaurantSign, restaurantSignStatus } = await import('./cateringApi')
    const start = vi.spyOn(busy, 'busyStart')
    const changed = vi.fn()
    window.addEventListener(api.DATA_CHANGED_EVENT, changed)

    await expect(restaurantSignStatus('loc-1', 'req-1')).resolves.toMatchObject({ state: 'pending' })
    await restaurantSignStatus('loc-1', 'req-1', true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(/\/restaurant-sign\/status$/)
    // Every other poll only wants a new QR code (BankID collect every 2 s).
    expect(String((fetchMock.mock.calls[1] as unknown[])[0])).toMatch(/\/restaurant-sign\/status\?qr=1$/)
    expect(start).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()

    // The start call stays a normal write (busy bar on).
    await restaurantSign('loc-1', 'req-1')
    expect(start).toHaveBeenCalledTimes(1)
    window.removeEventListener(api.DATA_CHANGED_EVENT, changed)
  })
})
