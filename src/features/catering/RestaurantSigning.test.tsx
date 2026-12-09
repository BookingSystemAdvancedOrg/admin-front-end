import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POLL_MISSES, RETURN_CHECK_MS, RestaurantSigning, SIGN_POLL_MS, bankidLink, failedText, pendingText } from './RestaurantSigning'
import { ApiError, NetworkError } from '../../shared/api'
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
    expect(pendingText('started', false, false)).toMatch(/^Söker efter BankID\. .*på den här datorn\. Om du har ett BankID på kort/)
    expect(pendingText('started', true, false)).toBe('Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.')
    expect(pendingText('userSign', false, false)).toBe('Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.')
    expect(pendingText('somethingNew', false, false)).toBe('En identifiering eller underskrift pågår.')
  })

  it('failed hints follow BankID', () => {
    expect(failedText('userCancel', false)).toBe('Åtgärden avbröts.')
    expect(failedText('cancelled', false)).toBe('Åtgärden avbröts. Försök igen.')
    expect(failedText('expiredTransaction', false)).toBe('BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.')
    expect(failedText('certificateErr', false)).toBe('Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.')
    expect(failedText('startFailed', true)).toBe('Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.')
    expect(failedText('startFailed', false)).toBe('Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.')
    expect(failedText(undefined, false)).toBe('Något gick fel. Försök igen.')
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
    expect(await screen.findByText('Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.')).toBeInTheDocument()
    expect(screen.queryByAltText('QR-kod för BankID')).toBeNull()
  })

  it('BankID not set up yet: Booqy acts', async () => {
    restaurantSign.mockRejectedValue(new ApiError(503, 'signing_not_configured', { fromServer: true }))
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    expect(await screen.findByRole('alert')).toHaveTextContent('Signering med BankID är inte aktiverad än, Booqy slutför anslutningen.')
  })
})

describe('RestaurantSigning lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  const begin = async () => {
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'bankid.a.0.x', autoStartToken: 'tok' })
    const view = render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByAltText('QR-kod för BankID')
    return view
  }

  it('stops polling after unmount, even with a status request in flight', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let answer: (v: unknown) => void = () => {}
    restaurantSignStatus.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const { unmount } = await begin()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(1)
    unmount()
    await act(async () => { answer({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' }) })
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 8) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(1)
  })

  it('Avbryt stops polling and brings back Signera med BankID, with focus on it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    await begin()
    expect(screen.getByRole('group', { name: 'Signera med BankID' })).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('Starta BankID-appen och skanna QR-koden.')
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    const calls = restaurantSignStatus.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toHaveFocus()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.queryByAltText('QR-kod för BankID')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 5) })
    expect(restaurantSignStatus.mock.calls.length).toBe(calls)
  })

  it('the live status region is on the page before signing starts', () => {
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('startFailed after Öppna BankID-appen on a computer shows the app text (RFA17A)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockResolvedValue({ state: 'failed', hint: 'startFailed' })
    await begin()
    const link = screen.getByRole('link', { name: 'Öppna BankID-appen' })
    link.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(link)
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Du verkar inte ha BankID-appen/programmet.')
  })

  it('startFailed after the QR code on a computer shows the QR text (RFA17B)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockResolvedValue({ state: 'failed', hint: 'startFailed' })
    await begin()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Misslyckades att läsa av QR-koden.')
  })

  it('a lost status answer keeps the signing going; too many in a row show the error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockRejectedValue(new NetworkError())
    await begin()
    for (let i = 0; i < POLL_MISSES - 1; i++) {
      await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
      expect(screen.getByAltText('QR-kod för BankID')).toBeInTheDocument()
    }
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(restaurantSignStatus).toHaveBeenCalledTimes(POLL_MISSES)
  })
})
