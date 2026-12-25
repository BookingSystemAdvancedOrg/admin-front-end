import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../shared/api'
import { ApiError } from '../../shared/api'
import {
  partySizeOk,
  BOOKING_HORIZON_DAYS,
  addDays,
  availableActions,
  canSendCardLink,
  cardLinkMarker,
  cardLinkSkippedText,
  cardLinkStatus,
  mockCardLinkBlocked,
  resetMockCardLinks,
  changeStatus,
  guestChange,
  guestChangeText,
  sendCardLink,
  cardDeadline,
  clockLabel,
  createErrorMessage,
  createManualReservation,
  dayLabel,
  errorMessage,
  LOCATION_NOT_BOOKABLE,
  RESERVATION_NOT_FOUND,
  feeSummary,
  formatKr,
  mockPartyChange,
  getAvailability,
  mockAvailability,
  resetMockReservations,
  isSmsLimitText,
  isStaleSlotError,
  lastBookableDate,
  listReservations,
  mockReservations,
  noCardOffer,
  normalizePhone,
  paymentAction,
  phoneFieldError,
  resendGuaranteeLink,
  updateReservation,
  smsLimitText,
  staffPhone,
  todayIn,
  validEmail,
} from './bookingsApi'
import type { Reservation } from './bookingsApi'

vi.mock('../../shared/api', async () => {
  const actual = await vi.importActual<typeof import('../../shared/api')>('../../shared/api')
  return { ...actual, apiFetch: vi.fn(), isApiConfigured: vi.fn(() => true) }
})
const apiFetch = vi.mocked(api.apiFetch)

function booking(over: Partial<Reservation> = {}): Reservation {
  return {
    reservationId: 'r1',
    locationId: 'loc-1',
    date: '2026-10-12',
    startTime: '19:00',
    endTime: '21:00',
    tableIds: ['3'],
    partySize: 2,
    status: 'reserved',
    ...over,
  }
}

beforeEach(() => apiFetch.mockReset())

describe('bookingsApi', () => {
  it('formats öre as kronor', () => {
    expect(formatKr(50000)).toBe('500 kr')
    expect(formatKr(12345)).toBe('123,45 kr')
    expect(formatKr(undefined)).toBe('0 kr')
  })

  it('handles dates', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(dayLabel('2026-10-12')).toBe('Måndag 12 oktober')
    expect(todayIn('Europe/Stockholm', new Date('2026-10-11T22:30:00Z'))).toBe('2026-10-12')
  })

  it('books today through today + 21 (22 dates): Fri 20 Nov 2026 ends Fri 11 Dec', () => {
    expect(BOOKING_HORIZON_DAYS).toBe(21)
    expect(lastBookableDate('2026-11-20')).toBe('2026-12-11')
    expect(lastBookableDate('2026-12-20')).toBe('2027-01-10')
  })

  it('offers the right actions per status', () => {
    expect(availableActions(booking(), false)).toMatchObject({
      arrive: true, noShow: true, cancel: true, edit: true, retryCharge: false, refund: false,
    })
    expect(availableActions(booking({ status: 'arrived' }), false)).toMatchObject({
      arrive: false, undoArrive: true, edit: true,
    })
    expect(availableActions(booking({ status: 'no_show_charge_failed' }), false).retryCharge).toBe(true)
    const lateFee = (status: 'pending' | 'processing') =>
      booking({ status: 'cancelled_no_charge', payment: { kind: 'late_cancel', status, amount: 20000 } })
    expect(availableActions(lateFee('pending'), false).retryCharge).toBe(true)
    expect(availableActions(lateFee('pending'), false, true).retryCharge).toBe(false) // Booqy-support
    expect(availableActions(lateFee('processing'), false).retryCharge).toBe(false) // hos banken: inget att trycka på
    expect(availableActions(booking({ status: 'cancelled_no_charge' }), true).retryCharge).toBe(false) // ingen avgift
    const charged = booking({
      status: 'no_show_charged',
      payment: { kind: 'no_show', status: 'succeeded', amount: 50000, refundedAmount: 10000 },
    })
    expect(availableActions(charged, false).refund).toBe(false)
    expect(availableActions(charged, true)).toMatchObject({ refund: true, refundable: 40000 })
    expect(availableActions(booking({ status: 'cancelled_by_restaurant' }), true)).toMatchObject({
      arrive: false, cancel: false, edit: false, refund: false,
    })
  })

  it('a booking waiting for the card can be cancelled and its link sent again', () => {
    const pending = booking({ status: 'pending', guaranteeLink: { by: 'booqy', sends: 1, canResend: true } })
    expect(availableActions(pending, false)).toMatchObject({
      arrive: false, noShow: false, cancel: true, edit: false, resend: true,
    })
    expect(availableActions(booking({ status: 'pending' }), false).resend).toBe(false)
    expect(availableActions(booking({ status: 'pending', guaranteeLink: { canResend: false } }), false).resend).toBe(false)
    expect(availableActions(booking({ guaranteeLink: { canResend: true } }), false).resend).toBe(false)
  })

  it('shows clock times in the booking time zone', () => {
    expect(clockLabel('2026-10-12T16:32:00Z', 'Europe/Stockholm')).toBe('18:32')
    expect(clockLabel('2026-10-12T16:32:00Z', 'Europe/London')).toBe('17:32')
    expect(clockLabel(undefined)).toBe('')
    expect(clockLabel('nonsense')).toBe('')
  })

  it('the example data has a phone booking waiting for the card', () => {
    const pending = mockReservations('2026-10-12').find((r) => r.status === 'pending')
    expect(pending).toMatchObject({ source: 'phone', customerPhone: '+46701112233', guaranteeLink: { by: 'booqy', canResend: true } })
    expect(Date.parse(pending!.pendingExpiresAt!)).toBeGreaterThan(Date.now())
  })

  it('the example data belongs to the page location, so an edit stays in the list', async () => {
    vi.mocked(api.isApiConfigured).mockReturnValueOnce(false)
    const items = await listReservations('local-demo-1', '2026-10-12')
    expect(items.length).toBeGreaterThan(0)
    expect(items.every((r) => r.locationId === 'local-demo-1')).toBe(true)
  })

  it('without an API the waiting fee is charged, then paid back in parts', async () => {
    vi.mocked(api.isApiConfigured).mockReturnValue(false)
    try {
      const waiting = (await listReservations('loc-1', '2026-10-12')).find((r) => r.payment?.status === 'pending')!
      expect((await paymentAction('loc-1', waiting.reservationId, 'charge')).status).toBe('cancelled_charged')
      expect((await paymentAction('loc-1', waiting.reservationId, 'refund', { amount: 10000 })).payment)
        .toMatchObject({ status: 'succeeded', refundedAmount: 10000 })
      expect((await paymentAction('loc-1', waiting.reservationId, 'refund')).payment)
        .toMatchObject({ status: 'refunded', refundedAmount: 30000 })
    } finally {
      vi.mocked(api.isApiConfigured).mockReturnValue(true)
    }
  })

  it('summarises fees', () => {
    expect(feeSummary(booking())).toBeNull()
    expect(feeSummary(booking({ payment: { status: 'succeeded', amount: 20000 } }))).toBe('200 kr')
    expect(feeSummary(booking({ payment: { status: 'failed', amount: 20000 } }))).toBe('200 kr drogs inte')
    const pending = { status: 'pending', amount: 20000 } as const
    expect(feeSummary(booking({ status: 'cancelled_no_charge', payment: pending }))).toBe('200 kr väntar på Stripe')
    expect(feeSummary(booking({ payment: { status: 'succeeded', amount: 20000, refundedAmount: 5000 }, refundFailed: [{ amount: 5000 }] })))
      .toBe('200 kr (återbetalningen kom inte fram)')
  })

  it('says a 404 is the booking only where it is about a booking', () => {
    const notFound = new ApiError(404, 'location not found', { fromServer: true })
    expect(errorMessage(notFound)).toBe(RESERVATION_NOT_FOUND)
    // API Gatewayns egen 404 (appen och API:t i otakt) är Booqys fel, inte en borttagen bokning.
    expect(errorMessage(new ApiError(404, 'Not Found', { code: 'route_not_found', fromServer: true }))).toMatch(/Felet ligger hos Booqy/)
    expect(errorMessage(notFound, 'Kunde inte hämta lediga tider.', LOCATION_NOT_BOOKABLE)).toBe(LOCATION_NOT_BOOKABLE)
    expect(LOCATION_NOT_BOOKABLE).not.toMatch(/Bokningen hittades inte/)
  })

  it('maps server codes to Swedish messages', () => {
    expect(errorMessage(new ApiError(409, 'grace_period_not_over'))).toMatch(/tiden för sena gäster/)
    expect(errorMessage(new ApiError(402, 'authentication_required'))).toMatch(/godkänner/)
    expect(errorMessage(new ApiError(402, 'weird', { fromServer: true }))).toMatch(/^Betalningen gick inte igenom\. /)
    expect(errorMessage(new ApiError(402, 'weird', { fromServer: true }))).not.toMatch(/weird/)
    expect(errorMessage(new Error('x'))).toBe('Bokningen sparades inte. Felet ligger hos Booqy, inte hos er. Försök igen, eller tryck Rapportera till Booqy.')
    expect(errorMessage(new ApiError(400, 'name must be at most 80 characters', { fromServer: true }))).toMatch(/högst/)
    expect(errorMessage(new ApiError(400, 'tags must be a list', { fromServer: true, code: 'invalid_value', field: 'tags' })))
      .toBe('Bokningen sparades inte. Ett av fälten ser inte rätt ut. Kolla fälten och försök igen.')
  })

  it('asks for the staff view, and for walk-in times only for drop-ins', async () => {
    apiFetch.mockResolvedValue({ slots: [] })
    await getAvailability('loc-1', '2026-10-12')
    expect(apiFetch).toHaveBeenLastCalledWith('/locations/loc-1/availability?date=2026-10-12&staff=true')
    await getAvailability('loc-1', '2026-10-12', { walkIn: true })
    expect(apiFetch).toHaveBeenLastCalledWith('/locations/loc-1/availability?date=2026-10-12&walkIn=true')
    await getAvailability('loc-1', '2026-10-12', { walkIn: 'running' })
    expect(apiFetch).toHaveBeenLastCalledWith('/locations/loc-1/availability?date=2026-10-12&walkIn=running')
  })

  it('answers availability without an API like the server: one drop-in slot, today only', async () => {
    const now = new Date('2026-11-29T23:38:00Z') // 00:38 in Stockholm on the 30th
    expect(mockAvailability('2026-11-30', true, now).slots.map((s) => s.startTime)).toEqual(['00:35'])
    expect(() => mockAvailability('2026-11-29', true, now)).toThrow(/a walk-in is booked for today/)
    // 12:34: now, rounded down to five minutes
    expect(mockAvailability('2026-11-29', true, new Date('2026-11-29T11:34:00Z')).slots.map((s) => s.startTime)).toEqual(['12:30'])
    // any time of day, also minutes before midnight; the end stops at 23:59
    expect(mockAvailability('2026-11-29', true, new Date('2026-11-29T22:58:00Z')).slots)
      .toEqual([expect.objectContaining({ startTime: '23:55', endTime: '23:59' })])
    vi.mocked(api.isApiConfigured).mockReturnValueOnce(false)
    await expect(getAvailability('mock', '2026-10-12')).resolves.toMatchObject({ day: null })
  })

  it('lists example bookings without an API (local development)', async () => {
    vi.mocked(api.isApiConfigured).mockReturnValueOnce(false)
    const list = await listReservations('mock', '2026-10-12')
    expect(list.length).toBeGreaterThan(0)
    expect(list.every((r) => r.date === '2026-10-12')).toBe(true)
    expect(apiFetch).not.toHaveBeenCalled()
  })

  it('without an API a drop-in is seated at once, already arrived (C2)', async () => {
    vi.mocked(api.isApiConfigured).mockReturnValue(false)
    resetMockReservations()
    const date = todayIn('Europe/Stockholm')
    const slot = (await getAvailability('mock', date, { walkIn: true })).slots[0]!
    const made = await createManualReservation('mock', {
      date, startTime: slot.startTime, tableIds: [slot.tables[0]!.tableId], partySize: 2, name: 'Ola', source: 'walk_in', notifyGuest: false,
    })
    expect(made).toMatchObject({ status: 'arrived', source: 'walk_in', arrivedAt: expect.any(String) })
    resetMockReservations()
    vi.mocked(api.isApiConfigured).mockReturnValue(true)
  })

  it('calls the staff routes', async () => {
    apiFetch.mockResolvedValueOnce({ items: [booking()] })
    expect(await listReservations('loc 1', '2026-10-12')).toHaveLength(1)
    expect(apiFetch).toHaveBeenLastCalledWith('/locations/loc%201/reservations?date=2026-10-12')

    apiFetch.mockResolvedValueOnce(booking({ status: 'no_show' }))
    await changeStatus('loc-1', 'r1', 'no_show', { chargeFee: false })
    expect(apiFetch).toHaveBeenLastCalledWith('/locations/loc-1/reservations/r1/status', {
      method: 'POST', body: JSON.stringify({ status: 'no_show', chargeFee: false }),
    })

    apiFetch.mockResolvedValueOnce(booking())
    await paymentAction('loc-1', 'r1', 'refund', { amount: 1500, reason: 'Sjuk', notifyGuest: false })
    expect(apiFetch).toHaveBeenLastCalledWith('/locations/loc-1/reservations/r1/payment', {
      method: 'POST', body: JSON.stringify({ action: 'refund', amount: 1500, reason: 'Sjuk', notifyGuest: false }),
    })

    apiFetch.mockResolvedValueOnce(booking({ status: 'pending' }))
    await resendGuaranteeLink('loc-1', 'r 1')
    expect(apiFetch).toHaveBeenLastCalledWith('/locations/loc-1/reservations/r%201/guarantee-link', { method: 'POST' })
  })

  const MANUAL = {
    date: '2026-10-12', startTime: '19:00', tableIds: ['3'], partySize: 2, name: 'Anna',
    phone: '+46701234567', source: 'phone' as const, guarantee: 'sms' as const,
  }

  it('an older server without the card link sms books once more without guarantee', async () => {
    apiFetch
      .mockRejectedValueOnce(new ApiError(400, 'guarantee must be link', { fromServer: true }))
      .mockResolvedValueOnce(booking())
    await createManualReservation('loc-1', MANUAL)
    expect(apiFetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(apiFetch.mock.calls[0][1]!.body as string)).toMatchObject({ guarantee: 'sms' })
    expect(JSON.parse(apiFetch.mock.calls[1][1]!.body as string)).not.toHaveProperty('guarantee')
  })

  it('an older server also books Boka utan kort once more without guarantee', async () => {
    apiFetch
      .mockRejectedValueOnce(new ApiError(400, 'guarantee must be link', { fromServer: true }))
      .mockResolvedValueOnce(booking())
    await createManualReservation('loc-1', { ...MANUAL, guarantee: 'waived' })
    expect(apiFetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(apiFetch.mock.calls[0][1]!.body as string)).toMatchObject({ guarantee: 'waived' })
    expect(JSON.parse(apiFetch.mock.calls[1][1]!.body as string)).not.toHaveProperty('guarantee')
  })

  it('other refusals of a new booking are not retried', async () => {
    apiFetch.mockRejectedValueOnce(new ApiError(400, 'guarantee sms needs a mobile number', { fromServer: true }))
    await expect(createManualReservation('loc-1', MANUAL)).rejects.toThrow('guarantee sms needs a mobile number')
    apiFetch.mockRejectedValueOnce(new ApiError(400, 'guarantee must be link', { fromServer: true }))
    await expect(createManualReservation('loc-1', { ...MANUAL, guarantee: undefined })).rejects.toThrow('guarantee must be link')
    expect(apiFetch).toHaveBeenCalledTimes(2)
  })
})

describe('partySizeOk', () => {
  it('accepts whole numbers from 1 to 50 only', () => {
    expect(['1', '2', '50'].every(partySizeOk)).toBe(true)
    expect(['', '0', '51', '60', 'abc', '2.5', '-1'].some(partySizeOk)).toBe(false)
  })
})

describe('guest fields (same rules as the server)', () => {
  it.each([
    ['070-123 45 67', '+46701234567'],
    ['0701234567', '+46701234567'],
    ['+46 (0)70 123 45 67', '+46701234567'],
    ['0046701234567', '+46701234567'],
    ['+46701234567', '+46701234567'],
    ['+358 40 123 4567', '+358401234567'],
    ['08-123 45 67', '+4681234567'],
    ['+46 070 123 45 67', '+46701234567'],
  ])('normalizes %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected)
  })

  it.each(['', '123', 'abc', '+0123456789', '07012345678901234', '070123456', '07012345678', '08123', '+4612345678901'])('rejects %s', (raw) => {
    expect(normalizePhone(raw)).toBeNull()
  })

  it('checks e-mail addresses', () => {
    expect(validEmail('anna@example.se')).toBe(true)
    expect(validEmail(' anna@example.se ')).toBe(true)
    expect(validEmail('anna@example')).toBe(false)
    expect(validEmail('anna example.se')).toBe(false)
  })

  it('explains refused times and fields in Swedish', () => {
    expect(errorMessage(new ApiError(400, 'startTime is not a bookable time for this date'))).toBe(
      'Den tiden går inte att boka längre. Välj en annan tid i listan.',
    )
    expect(errorMessage(new ApiError(400, 'phone must be a valid phone number, e.g. +46701234567'))).toMatch(/Telefonnumret ser fel ut\. Skriv det så här: 070 123 45 67/)
    expect(errorMessage(new ApiError(400, 'a walk-in is booked for today'))).toBe('En drop-in gäller alltid idag. Välj dagens datum.')
    expect(errorMessage(new ApiError(400, 'a walk-in stays on its day'))).toBe(
      'En drop-in kan inte flyttas till en annan dag. Gör en ny bokning i stället.',
    )
    expect(errorMessage(new ApiError(400, 'something new', { fromServer: true }))).not.toMatch(/something new/)
  })

  it('the phone is required for Telefon and optional for Drop-in', () => {
    expect(staffPhone('phone', '', false)).toEqual({ phone: null, error: null, ok: false })
    expect(staffPhone('phone', ' ', true)).toEqual({ phone: null, error: 'Skriv gästens telefonnummer.', ok: false })
    expect(staffPhone('walk_in', '', true)).toEqual({ phone: null, error: null, ok: true })
    expect(staffPhone('phone', '070-123 45 67', true)).toEqual({ phone: '+46701234567', error: null, ok: true })
    for (const channel of ['phone', 'walk_in'] as const) {
      expect(staffPhone(channel, '0701', false)).toEqual({
        phone: null, error: 'Numret ser fel ut. Skriv det så här: 070 123 45 67.', ok: false,
      })
    }
  })

  it('puts the server answers about the phone at the phone field', () => {
    const bad = (m: string) => new ApiError(400, m, { fromServer: true })
    expect(phoneFieldError(bad('phone is required for a phone booking'))).toBe('Skriv gästens telefonnummer.')
    expect(phoneFieldError(bad("guarantee sms needs the guest's phone number"))).toBe('Skriv gästens telefonnummer.')
    expect(phoneFieldError(bad('phone must be a valid phone number, e.g. +46701234567'))).toBe('Numret ser fel ut. Skriv det så här: 070 123 45 67.')
    expect(phoneFieldError(bad('guarantee sms needs a mobile number'))).toBe('Kortlänken skickas med sms. Skriv ett mobilnummer, till exempel 070 123 45 67.')
    expect(phoneFieldError(bad("guarantee sms needs the guest's own mobile number"))).toBe('Skriv gästens eget mobilnummer.')
    expect(phoneFieldError(new ApiError(429, 'sms_limit', { fromServer: true }))).toBe('Taket för kortlänkar är nått. Boka utan kort.')
    expect(phoneFieldError(new ApiError(502, 'sms_failed', { fromServer: true }))).toBeNull()
    expect(phoneFieldError(new ApiError(409, 'table_taken'))).toBeNull()
    expect(phoneFieldError(new Error('x'))).toBeNull()
  })

  it('offers Boka utan kort only when the sms is what fails', () => {
    expect(noCardOffer(new ApiError(400, 'guarantee sms needs a mobile number', { fromServer: true }))).toBe(true)
    expect(noCardOffer(new ApiError(502, 'sms_failed', { fromServer: true }))).toBe(true)
    expect(noCardOffer(new ApiError(503, 'sms_unavailable', { fromServer: true }))).toBe(true)
    expect(noCardOffer(new ApiError(429, 'sms_limit', { fromServer: true }))).toBe(true)
    expect(noCardOffer(new ApiError(400, "guarantee sms needs the guest's own mobile number", { fromServer: true }))).toBe(false)
    expect(noCardOffer(new ApiError(400, 'phone is required for a phone booking', { fromServer: true }))).toBe(false)
    expect(noCardOffer(new ApiError(409, 'table_taken'))).toBe(false)
  })

  it('a failed card link sms is Booqys fault, never the number', () => {
    const failed = createErrorMessage(new ApiError(502, 'sms_failed', { fromServer: true }))
    expect(failed).toMatch(/^Sms:et med kortlänken kunde inte skickas, så inget bokades\. Felet ligger hos Booqy/)
    expect(failed).not.toMatch(/Kolla numret/)
    expect(createErrorMessage(new ApiError(503, 'sms_unavailable', { fromServer: true }))).toMatch(/^Sms kunde inte skickas, så inget bokades\. Felet ligger hos Booqy/)
    expect(errorMessage(new ApiError(502, 'sms_failed', { fromServer: true }))).toMatch(/^Sms:et med kortlänken kunde inte skickas\. Felet ligger hos Booqy/)
    expect(createErrorMessage(new ApiError(409, 'table_taken'))).toBe('Någon hann boka bordet. Välj ett annat bord eller en annan tid.')
  })

  it('the sms limit promises only the wait the server names', () => {
    const limited = (retryAfter?: number) => new ApiError(429, 'sms_limit', { fromServer: true, retryAfter })
    expect(smsLimitText(limited())).toBe('Taket för kortlänkar är nått. Boka utan kort.')
    expect(smsLimitText(limited(600))).toBe('Många kortlänkar har skickats på kort tid. Boka utan kort, eller försök igen om 10 min.')
    expect(smsLimitText(limited(3600))).toMatch(/försök igen om 60 min\.$/)
    expect(smsLimitText(limited(5 * 3600))).toBe('Taket för kortlänkar i dag är nått. Boka utan kort.')
    for (const t of [limited(), limited(600), limited(5 * 3600)].map(smsLimitText)) expect(isSmsLimitText(t)).toBe(true)
    expect(isSmsLimitText('Skriv gästens eget mobilnummer.')).toBe(false)
    expect(errorMessage(limited())).toBe('Taket för kortlänkar är nått, så länken skickades inte igen.')
    expect(errorMessage(limited(120))).toBe('Många kortlänkar har skickats på kort tid. Försök igen om 2 min.')
    expect(errorMessage(limited(20 * 3600))).toBe('Taket för kortlänkar i dag är nått, så länken skickades inte igen.')
    expect(errorMessage(limited())).not.toMatch(/en stund/)
  })

  it('sms unavailable on a resend is Booqys fault, not an unsaved booking', () => {
    const text = errorMessage(new ApiError(503, 'sms_unavailable', { fromServer: true }), 'Länken skickades inte igen.')
    expect(text).toMatch(/^Sms kan inte skickas just nu\. Felet ligger hos Booqy/)
    expect(text).not.toMatch(/Bokningen sparades inte/)
  })

  it('a card link holds until the time the guest was told, 2 minutes before the hold ends', () => {
    const at = '2026-10-12T16:32:00Z'
    expect(cardDeadline({ pendingExpiresAt: at, guaranteeLink: { by: 'booqy' } })).toBe('2026-10-12T16:30:00.000Z')
    expect(cardDeadline({ pendingExpiresAt: at })).toBe(at)
    expect(cardDeadline({ guaranteeLink: { by: 'booqy' } })).toBeUndefined()
  })

  it('explains the resend refusals', () => {
    expect(errorMessage(new ApiError(409, 'resend_limit', { fromServer: true }))).toBe(
      'Länken är redan skickad 3 gånger. Kolla numret med gästen, eller avboka och gör en ny bokning.',
    )
    expect(errorMessage(new ApiError(409, 'link_closed', { fromServer: true }))).toMatch(/^Tiden för kortet går snart ut/)
    expect(errorMessage(new ApiError(409, 'not_pending', { fromServer: true }))).toMatch(/^Bokningen väntar inte på kort längre/)
    expect(errorMessage(new ApiError(409, 'not_textable', { fromServer: true }))).toMatch(/^Numret tar inte emot sms/)
  })

  it('maps the new phone rules ahead of the online contact rule', () => {
    expect(errorMessage(new ApiError(400, 'phone is required for a phone booking', { fromServer: true }))).toBe('Skriv gästens telefonnummer.')
    expect(errorMessage(new ApiError(400, 'phone is required', { fromServer: true }))).toMatch(/^En onlinebokning behöver/)
  })

  it('knows which errors mean the chosen time or table went away', () => {
    expect(isStaleSlotError(new ApiError(409, 'table_taken'))).toBe(true)
    expect(isStaleSlotError(new ApiError(400, 'startTime is not a bookable time for this date'))).toBe(true)
    expect(isStaleSlotError(new ApiError(400, "tableIds contains a table that isn't bookable at this time"))).toBe(true)
    expect(isStaleSlotError(new ApiError(400, 'a walk-in is booked for today'))).toBe(true)
    expect(isStaleSlotError(new ApiError(400, 'partySize must be between 1 and 50'))).toBe(false)
    expect(isStaleSlotError(new ApiError(409, 'not_movable'))).toBe(false)
    expect(isStaleSlotError(new Error('x'))).toBe(false)
  })
})

describe('mockPartyChange', () => {
  it('restamps a carded booking per person from the stored amounts, never the live policy', () => {
    const withPerPerson = mockPartyChange(
      { partySize: 2, status: 'reserved', cardOnFile: true, guarantee: { noShowFee: 50000, lateCancelFee: 20000, noShowFeePerPerson: 250, lateCancelFeePerPerson: 100 } },
      4,
    ).change
    expect(withPerPerson).toMatchObject({ noShowFee: 100000, lateCancelFee: 40000, previousNoShowFee: 50000, cardOnFile: true, cardRequired: false })
    // Without per person kronor: the stored total divided by the stored party (booking 2 of the mock data).
    const fromTotal = mockPartyChange({ partySize: 4, status: 'reserved', cardOnFile: true, guarantee: { noShowFee: 30000 } }, 6).change
    expect(fromTotal.noShowFee).toBe(45000)
  })

  it('asks for a card when a reserved booking grows past the threshold, and texts the card link', () => {
    const base = { partySize: 2, status: 'reserved' as const, customerPhone: '+46701234567' }
    const crossed = mockPartyChange(base, 4)
    expect(crossed.change).toMatchObject({ cardRequired: true, cardLinkSent: true, cardWaived: false, noShowFee: 100000, notified: true })
    expect(crossed.change.cardLinkSkipped).toBeUndefined()
    expect(mockPartyChange(base, 4, { notifyGuest: false }).change).toMatchObject({ cardLinkSent: false, cardLinkSkipped: 'notify_off' })
    expect(mockPartyChange({ ...base, customerPhone: undefined, customerEmail: 'a@b.se' }, 4).change).toMatchObject({ cardLinkSent: false, cardLinkSkipped: 'not_textable' })
    expect(mockPartyChange(base, 3).change).toMatchObject({ cardLinkSent: false })
    expect(crossed.cardNeeded).toMatchObject({ partySize: 4, noShowFee: 100000 })
    expect(mockPartyChange(base, 4, { waiveCard: true })).toMatchObject({ cardNeeded: null, change: { cardRequired: false, cardWaived: true, noShowFee: 0 } })
    expect(mockPartyChange(base, 3).change).toMatchObject({ cardRequired: false, noShowFee: 0 })
    expect(mockPartyChange(base, 4, { notifyGuest: false }).change.notified).toBe(false)
    // Ett sms går inte till en fast telefon: utan e-post får gästen inget besked.
    expect(mockPartyChange({ ...base, customerEmail: undefined, customerPhone: '+46812345678' }, 3).change.notified).toBe(false)
  })

  it('asks for no card for an arrived guest, a walk-in or a pending booking', () => {
    for (const prev of [{ status: 'arrived' as const }, { status: 'reserved' as const, source: 'walk_in' as const }, { status: 'pending' as const }]) {
      expect(mockPartyChange({ partySize: 2, ...prev }, 5)).toMatchObject({ cardNeeded: null, change: { cardRequired: false, notified: false } })
    }
  })

  it('follows an existing cardNeeded: restamped, dropped under the threshold, cleared by waiveCard', () => {
    const needy = {
      partySize: 4, status: 'reserved' as const,
      cardNeeded: { partySize: 4, noShowFee: 100000, lateCancelFee: 40000, since: 'x' },
    }
    expect(mockPartyChange(needy, 5).cardNeeded).toMatchObject({ noShowFee: 125000, since: 'x' })
    expect(mockPartyChange(needy, 3).cardNeeded).toBeNull()
    expect(mockPartyChange(needy, 5, { waiveCard: true })).toMatchObject({ cardNeeded: null, change: { cardWaived: true } })
    // En öppen länk står kvar: inget nytt sms.
    const linked = { ...needy, customerPhone: '+46701234567', cardLink: { sends: 1, textedAt: 'x', canSend: true } }
    expect(mockPartyChange(linked, 5).change).toMatchObject({ cardLinkSent: false, cardLinkSkipped: 'already_sent' })
    // Som servern: ett sms som säkert inte gick skickas igen, och en ny tid får en ny länk.
    expect(mockPartyChange({ ...linked, cardLink: { ...linked.cardLink, smsFailed: true } }, 5).change).toMatchObject({ cardLinkSent: true })
    expect(mockPartyChange(linked, 5, { moved: true }).change).toMatchObject({ cardLinkSent: true })
    expect(mockPartyChange(linked, 5, { moved: true, sends: 3 }).change).toMatchObject({ cardLinkSent: false, cardLinkSkipped: 'limit' })
  })
})

describe('updateReservation without an API', () => {
  it('applies the whole edit to the booking it is given and keeps its date', async () => {
    const current = {
      ...mockReservations('2026-10-12').find((m) => m.reservationId === 'mockres2')!,
    }
    vi.mocked(api.isApiConfigured).mockReturnValueOnce(false)
    const next = await updateReservation('mock', current.reservationId, { partySize: 6, name: 'Nytt Namn', notes: 'Ny', tableIds: ['8'], notifyGuest: true }, current)
    expect(next).toMatchObject({ date: '2026-10-12', partySize: 6, customerName: 'Nytt Namn', notes: 'Ny', tableIds: ['8'] })
    expect(next.partyChange).toMatchObject({ from: 4, to: 6, previousNoShowFee: 30000, noShowFee: 45000, cardLinkSent: false })
    expect(next.guarantee?.noShowFee).toBe(45000)
  })

  it('edits without a party size work too, and waiveCard clears cardNeeded', async () => {
    const current = {
      ...mockReservations('2026-10-12').find((m) => m.reservationId === 'mockres3')!,
      cardNeeded: { partySize: 6, noShowFee: 150000, lateCancelFee: 60000 },
    }
    vi.mocked(api.isApiConfigured).mockReturnValue(false)
    const named = await updateReservation('mock', current.reservationId, { name: 'Annat' }, current)
    expect(named).toMatchObject({ customerName: 'Annat', date: '2026-10-12', partySize: 6 })
    expect(named.partyChange).toBeUndefined()
    const waived = await updateReservation('mock', current.reservationId, { waiveCard: true }, current)
    expect(waived.cardNeeded).toBeUndefined()
    vi.mocked(api.isApiConfigured).mockReturnValue(true)
  })
})

describe('card link after the party grew', () => {
  const needy = (over: Partial<Reservation> = {}): Reservation => ({
    // Långt fram: mocken svarar too_soon när starten är nära (som servern).
    reservationId: 'r1', locationId: 'mock', date: '2099-10-12', startTime: '19:00', endTime: '21:00', tableIds: ['3'],
    partySize: 6, status: 'reserved', source: 'phone', customerPhone: '+46701234567',
    cardNeeded: { partySize: 6, noShowFee: 150000, lateCancelFee: 60000 }, ...over,
  })

  it('who may send: a reserved booking without card, never a walk-in; the server decides once a link exists', () => {
    expect(canSendCardLink(needy())).toBe(true)
    expect(canSendCardLink(needy({ customerPhone: undefined }))).toBe(false)
    expect(canSendCardLink(needy({ source: 'walk_in' }))).toBe(false)
    expect(canSendCardLink(needy({ status: 'arrived' }))).toBe(false)
    expect(canSendCardLink(needy({ cardNeeded: undefined }))).toBe(false)
    expect(canSendCardLink(needy({ cardLink: { sends: 1, canSend: true } }))).toBe(true)
    expect(canSendCardLink(needy({ cardLink: { sends: 3, canSend: false } }))).toBe(false)
  })

  it('every skip reason has Swedish text that says who acts', () => {
    expect(cardLinkSkippedText('too_soon')).toBe('Ingen kortlänk: för nära starttiden')
    expect(cardLinkSkippedText('sms_unavailable')).toMatch(/Booqys fel|Booqy/)
    expect(cardLinkSkippedText('no_account')).toMatch(/koppla Stripe/)
    expect(cardLinkSkippedText(undefined)).toBe('Kort saknas, ingen länk skickades')
    for (const r of ['already_sent', 'notify_off', 'not_textable', 'too_soon', 'limit', 'sms_unavailable', 'no_short_link',
      'no_account', 'payment_unavailable', 'sms_failed', 'sms_unconfirmed', 'changed_retry', 'not_reserved', 'no_card_needed'] as const) {
      expect(cardLinkSkippedText(r)).not.toMatch(/[\u2013\u2014]/)
      expect(cardLinkSkippedText(r)).not.toBe('Kort saknas, ingen länk skickades')
    }
  })

  it('an unconfirmed sms never reads as "no link sent" (it may have gone out and counts)', () => {
    expect(cardLinkSkippedText('sms_unconfirmed')).toMatch(/kan ha gått iväg/)
    expect(cardLinkSkippedText('sms_unconfirmed')).toMatch(/Fråga gästen/)
    expect(cardLinkSkippedText('not_reserved')).toMatch(/^Ingen kortlänk/)
    expect(cardLinkSkippedText('no_card_needed')).toMatch(/kortet finns redan/)
  })

  it('the link state: expired page, failed and unconfirmed sms, sent', () => {
    const now = Date.parse('2026-10-12T16:00:00Z')
    const link = { sends: 1, textedAt: '2026-10-12T15:05:00Z', expiresAt: '2026-10-12T17:00:00Z', canSend: true }
    expect(cardLinkStatus(link, 'Europe/Stockholm', now)).toBe('Skickad 17:05')
    expect(cardLinkStatus({ ...link, smsFailed: true }, 'Europe/Stockholm', now)).toBe('Sms:et gick inte iväg')
    expect(cardLinkStatus({ ...link, smsUnconfirmed: true }, 'Europe/Stockholm', now)).toBe('Sms:et bekräftades inte')
    expect(cardLinkStatus(link, 'Europe/Stockholm', Date.parse('2026-10-12T17:00:00Z'))).toBe('Länken har gått ut')
    expect(cardLinkStatus({ sends: 0, canSend: true }, undefined, now)).toBe('Inte skickad')
    expect(cardLinkMarker(link, now)).toBe(' · länk skickad')
    expect(cardLinkMarker(link, Date.parse('2026-10-12T18:00:00Z'))).toBe(' · länken har gått ut')
    expect(cardLinkMarker({ ...link, smsFailed: true }, now)).toBe('')
    expect(cardLinkMarker(undefined, now)).toBe('')
  })

  it('the mock refuses a link like shared/card_link.py _state_blocked', () => {
    const now = Date.parse('2099-10-12T10:00:00')
    const need = needy()
    expect(mockCardLinkBlocked(need, 0, now)).toBeNull()
    expect(mockCardLinkBlocked({ ...need, status: 'arrived' }, 0, now)).toBe('not_reserved')
    expect(mockCardLinkBlocked({ ...need, source: 'walk_in' }, 0, now)).toBe('not_reserved')
    expect(mockCardLinkBlocked({ ...need, cardNeeded: undefined }, 0, now)).toBe('no_card_needed')
    expect(mockCardLinkBlocked({ ...need, cardOnFile: true }, 0, now)).toBe('no_card_needed')
    expect(mockCardLinkBlocked(need, 3, now)).toBe('limit')
    expect(mockCardLinkBlocked({ ...need, customerPhone: '+46812345678' }, 0, now)).toBe('not_textable')
    expect(mockCardLinkBlocked({ ...need, customerPhone: '+46700000000' }, 0, now)).toBe('not_textable')
    expect(mockCardLinkBlocked(need, 0, Date.parse('2099-10-12T18:40:00'))).toBe('too_soon')
  })

  beforeEach(() => resetMockCardLinks())

  it('sends a new link without an API, at most 3, and refuses when no card is needed', async () => {
    vi.mocked(api.isApiConfigured).mockReturnValue(false)
    const first = await sendCardLink('mock', 'r1', needy())
    expect(first).toMatchObject({ cardLinkSent: true, cardLink: { sends: 1, canSend: true } })
    const third = await sendCardLink('mock', 'r1', needy({ cardLink: { sends: 2, canSend: true } }))
    expect(third).toMatchObject({ cardLinkSent: true, cardLink: { sends: 3, canSend: false } })
    expect(await sendCardLink('mock', 'r1', needy({ cardLink: { sends: 3, canSend: false } }))).toMatchObject({ cardLinkSent: false, cardLinkSkipped: 'limit' })
    await expect(sendCardLink('mock', 'r1', needy({ cardNeeded: undefined }))).rejects.toThrow('no_card_needed')
    // Sällskapet faller under gränsen: länken stängs.
    const dropped = await updateReservation('mock', 'r1', { partySize: 2 }, needy({ cardLink: { sends: 1, canSend: true } }))
    expect(dropped.cardNeeded).toBeUndefined()
    expect(dropped.cardLink).toBeUndefined()
    vi.mocked(api.isApiConfigured).mockReturnValue(true)
  })

  it('the mock counts sends like cardLinkSends: never reset when the link is dropped', async () => {
    vi.mocked(api.isApiConfigured).mockReturnValue(false)
    const third = await sendCardLink('mock', 'r1', needy({ cardLink: { sends: 2, textedAt: 'x', canSend: true } }))
    expect(third.cardLink?.sends).toBe(3)
    // Under gränsen: cardNeeded och länken tas bort, räkningen står kvar.
    const small = await updateReservation('mock', 'r1', { partySize: 2 }, third)
    expect(small.cardLink).toBeUndefined()
    const big = await updateReservation('mock', 'r1', { partySize: 6 }, small)
    expect(big.cardNeeded).toBeDefined()
    expect(big.partyChange).toMatchObject({ cardRequired: true, cardLinkSent: false, cardLinkSkipped: 'limit' })
    vi.mocked(api.isApiConfigured).mockReturnValue(true)
  })

  it('the mock texts a new link on a new time (the old page closes), and again after a failed sms', async () => {
    vi.mocked(api.isApiConfigured).mockReturnValue(false)
    const linked = needy({ cardLink: { sends: 1, textedAt: 'x', canSend: true } })
    const moved = await updateReservation('mock', 'r1', { startTime: '20:00', notifyGuest: true }, linked)
    expect(moved).toMatchObject({ cardLinkSent: true, cardLink: { sends: 2 } })
    const quiet = await updateReservation('mock', 'r1', { startTime: '21:00', notifyGuest: false }, moved)
    expect(quiet).toMatchObject({ cardLinkSent: false, cardLinkSkipped: 'notify_off' })
    expect(quiet.cardLink).toBeUndefined()
    resetMockCardLinks()
    const failed = needy({ cardLink: { sends: 1, textedAt: 'x', smsFailed: true, canSend: true } })
    const grew = await updateReservation('mock', 'r1', { partySize: 7 }, failed)
    expect(grew.partyChange).toMatchObject({ cardLinkSent: true })
    expect(grew.cardLink?.sends).toBe(2)
    resetMockCardLinks()
    // Ny tid och nytt sällskap i samma ändring: ny länk, inte already_sent.
    const both = await updateReservation('mock', 'r1', { partySize: 8, startTime: '20:30' }, needy({ cardLink: { sends: 1, textedAt: 'x', canSend: true } }))
    expect(both.partyChange).toMatchObject({ cardLinkSent: true })
    vi.mocked(api.isApiConfigured).mockReturnValue(true)
  })

  it('the mock evening has a booking with a link out and one the guest changed', () => {
    const list = mockReservations('2026-10-12')
    expect(list.find((m) => m.cardLink)?.cardLink).toMatchObject({ sends: 1, canSend: true })
    expect(list.some((m) => guestChange(m))).toBe(true)
  })

  it('sends sendCardLink to the server', async () => {
    vi.mocked(api.apiFetch).mockResolvedValueOnce({})
    await sendCardLink('loc-1', 'r1')
    expect(api.apiFetch).toHaveBeenCalledWith('/locations/loc-1/reservations/r1', { method: 'PATCH', body: JSON.stringify({ sendCardLink: true }) })
  })
})

describe('guest self-change', () => {
  it('the latest change counts: a staff edit after it takes over', () => {
    const g = { action: 'guest_changed', previousPartySize: 2, partySize: 4 }
    expect(guestChange({ history: [{ action: 'created' }, g] })).toBe(g)
    expect(guestChange({ history: [g, { action: 'status', status: 'arrived' }] })).toBe(g)
    expect(guestChange({ history: [g, { action: 'edited', fields: ['notes'] }] })).toBeNull()
    expect(guestChange({ history: [] })).toBeNull()
    expect(guestChange({})).toBeNull()
  })

  it('says what it was before, only what changed', () => {
    expect(guestChangeText({ previousPartySize: 2, partySize: 4, previousDate: 'd', date: 'd', previousStartTime: '18:00', startTime: '18:00' })).toBe('tidigare 2 pers')
    expect(guestChangeText({ previousPartySize: 4, partySize: 4, previousDate: 'd', date: 'd', previousStartTime: '18:00', startTime: '19:00' })).toBe('tidigare 18:00')
    expect(guestChangeText({ previousPartySize: 4, partySize: 4, previousDate: '2026-10-11', date: '2026-10-12', previousStartTime: '18:00', startTime: '18:00' }, () => 'lör 11 okt'))
      .toBe('tidigare lör 11 okt, 18:00')
    expect(guestChangeText({ partySize: 4 })).toBe('')
  })
})
