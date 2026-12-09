import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RETURN_CHECK_MS, RestaurantSigning, SIGN_POLL_MS, bankidLink, failedText, pendingText } from './RestaurantSigning'
import { ApiError } from '../../shared/api'
import type { CateringRequest } from './cateringApi'

const restaurantSign = vi.fn()
const restaurantSignStatus = vi.fn()
vi.mock('./cateringApi', async (orig) => ({
  ...(await orig<typeof import('./cateringApi')>()),
  restaurantSign: (...a: unknown[]) => restaurantSign(...a),
  restaurantSignStatus: (...a: unknown[]) => restaurantSignStatus(...a),
}))
vi.mock('qrcode', () => ({ default: { toDataURL: (d: string) => Promise.resolve(`data:qr,${d}`) } }))

const request = { locationId: 'loc-1', requestId: 'req-1', currentOfferVersion: 1 } as CateringRequest

describe('RestaurantSigning back from the signing page', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('checks until the signature is registered', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const signed = { ...request, restaurantSignedAt: '2026-10-28T10:00:00Z' }
    restaurantSignStatus.mockResolvedValueOnce({ state: 'pending' }).mockResolvedValueOnce({ state: 'signed', request: signed })
    const onSigned = vi.fn()
    render(<RestaurantSigning request={request} onSigned={onSigned} returned />)
    expect(await screen.findByText(/Kontrollerar signeringen/)).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(RETURN_CHECK_MS) })
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalledWith(signed))
    expect(restaurantSignStatus).toHaveBeenCalledTimes(2)
  })

  it('explains a signing that timed out at the provider', async () => {
    restaurantSignStatus.mockResolvedValue({ state: 'failed', hint: 'timedout' })
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Tiden för att signera tog slut.')
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
  })
})

describe('RestaurantSigning BankID texts (RFA)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('pending hints follow BankID', () => {
    expect(pendingText('outstandingTransaction', false, false)).toBe('Starta BankID-appen och skanna QR-koden.')
    expect(pendingText('outstandingTransaction', true, false)).toBe('Starta BankID-appen.')
    expect(pendingText('outstandingTransaction', true, true)).toBe('Försöker starta BankID-appen.')
    expect(pendingText('noClient', false, true)).toBe('Starta BankID-appen och skanna QR-koden.')
    expect(pendingText('started', false, false)).toMatch(/^Söker efter BankID/)
    expect(pendingText('userSign', false, false)).toBe('Skriv in din säkerhetskod i BankID-appen och välj Skriv under.')
    expect(pendingText('somethingNew', false, false)).toBe('Underskrift pågår.')
  })

  it('failed hints follow BankID', () => {
    expect(failedText('userCancel', false)).toBe('Åtgärden avbruten.')
    expect(failedText('cancelled', false)).toBe('Åtgärden avbruten. Försök igen.')
    expect(failedText('expiredTransaction', false)).toMatch(/^BankID-appen svarar inte\./)
    expect(failedText('certificateErr', false)).toMatch(/för gammalt eller spärrat/)
    expect(failedText('startFailed', true)).toMatch(/^BankID-appen verkar inte finnas/)
    expect(failedText('startFailed', false)).toMatch(/^Misslyckades att läsa av QR-koden/)
    expect(failedText(undefined, false)).toBe('Okänt fel. Försök igen.')
    expect(failedText('timedout', false)).toMatch(/Tiden för att signera tog slut/)
  })

  it('same-device link: app.bankid.com on phones, bankid:/// on computers', () => {
    expect(bankidLink('abc', true)).toBe('https://app.bankid.com/?autostarttoken=abc&redirect=null')
    expect(bankidLink('abc', false)).toBe('bankid:///?autostarttoken=abc&redirect=null')
  })

  it('shows a QR code and Öppna BankID-appen, refreshes the QR, hides it once the app has read it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'bankid.a.0.x', autoStartToken: 'tok' })
    restaurantSignStatus
      .mockResolvedValueOnce({ state: 'pending', hint: 'outstandingTransaction', qrData: 'bankid.a.1.y' })
      .mockResolvedValueOnce({ state: 'pending', hint: 'userSign' })
      .mockResolvedValue({ state: 'pending', hint: 'userSign' })
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    expect(await screen.findByAltText('QR-kod för BankID')).toHaveAttribute('src', 'data:qr,bankid.a.0.x')
    expect(screen.getByRole('link', { name: 'Öppna BankID-appen' })).toHaveAttribute('href', 'bankid:///?autostarttoken=tok&redirect=null')
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await vi.waitFor(() => expect(screen.getByAltText('QR-kod för BankID')).toHaveAttribute('src', 'data:qr,bankid.a.1.y'))
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByText('Skriv in din säkerhetskod i BankID-appen och välj Skriv under.')).toBeInTheDocument()
    expect(screen.queryByAltText('QR-kod för BankID')).toBeNull()
  })

  it('BankID not set up yet: Booqy acts', async () => {
    restaurantSign.mockRejectedValue(new ApiError(503, 'signing_not_configured', { fromServer: true }))
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    expect(await screen.findByRole('alert')).toHaveTextContent('Signering med BankID är inte aktiverad än, Booqy slutför anslutningen.')
  })
})
