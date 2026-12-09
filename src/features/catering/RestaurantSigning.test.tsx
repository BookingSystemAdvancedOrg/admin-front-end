import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BANKID_RFA, POLL_GIVE_UP_MS, RESTART_TEXT, RETURN_CHECKS, RETURN_CHECK_MS, RestaurantSigning, SIGN_POLL_MS, SIGN_RESUME_MS, bankidLink, failedText, pendingText, sameName,
} from './RestaurantSigning'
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

// A signing a test started stays in sessionStorage: every test starts without one.
beforeEach(() => sessionStorage.clear())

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

  it('the page drops ?signering=klar once the check is over', async () => {
    const signed = { ...request, restaurantSignedAt: '2026-10-28T10:00:00Z' }
    restaurantSignStatus.mockResolvedValue({ state: 'signed', request: signed })
    const onReturnChecked = vi.fn()
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned onReturnChecked={onReturnChecked} />)
    await vi.waitFor(() => expect(onReturnChecked).toHaveBeenCalledTimes(1))
  })

  it('back before signing in the app: still pending after the checks, polling goes on until it is signed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const signed = { ...request, restaurantSignedAt: '2026-10-28T10:00:00Z' }
    for (let i = 0; i < RETURN_CHECKS; i++) restaurantSignStatus.mockResolvedValueOnce({ state: 'pending', hint: 'userSign' })
    restaurantSignStatus.mockResolvedValueOnce({ state: 'pending', hint: 'userSign' }).mockResolvedValue({ state: 'signed', request: signed })
    const onSigned = vi.fn()
    const onReturnChecked = vi.fn()
    render(<RestaurantSigning request={request} onSigned={onSigned} returned onReturnChecked={onReturnChecked} />)
    for (let i = 1; i < RETURN_CHECKS; i++) {
      await vi.waitFor(() => expect(restaurantSignStatus).toHaveBeenCalledTimes(i))
      await act(async () => { vi.advanceTimersByTime(RETURN_CHECK_MS) })
    }
    await vi.waitFor(() => expect(onReturnChecked).toHaveBeenCalledTimes(1))
    expect(restaurantSignStatus).toHaveBeenCalledTimes(RETURN_CHECKS)
    expect(await screen.findByRole('group', { name: 'Signera med BankID' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(BANKID_RFA[9])
    expect(screen.getByRole('button', { name: 'Avbryt' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(sessionStorage.getItem('booqy-catering-bankid:req-1')).not.toBeNull()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalledWith(signed))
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
    expect(pendingText('started', false, false, false)).toMatch(/^Söker efter BankID\. .*på den här datorn\. Om du har ett BankID på kort/)
    expect(pendingText('started', true, false, true)).toBe('Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.')
    expect(pendingText('userFace', false, false)).toBe('Gör en ansiktsigenkänning i BankID-appen.')
    expect(pendingText('userStepUp', false, false)).toBe('Välj hur du vill bekräfta din identitet i BankID-appen.')
    expect(pendingText('userMrtd', false, false)).toBe('Fotografera och läs av din ID-handling med BankID-appen.')
    expect(pendingText('processing', false, false)).toBe('En identifiering eller underskrift pågår.')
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
    expect(failedText('stepUpFailed', false)).toBe('Bekräftelsen av din identitet misslyckades. Försök igen.')
    expect(failedText('facialRecognitionFailed', false)).toBe('Ansiktsigenkänningen misslyckades. Försök igen.')
    expect(failedText('timedout', false)).toMatch(/Tiden för att signera tog slut/)
  })

  it('same-device link: bankid:/// on computers, redirect null on Android, back to the browser on iOS', () => {
    const back = 'https://admin.example/catering/r1?signering=klar'
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
    const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile Safari/537.36'
    const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1'
    expect(bankidLink('abc', back, mac)).toBe('bankid:///?autostarttoken=abc&redirect=null')
    expect(bankidLink('abc', back, android)).toBe('https://app.bankid.com/?autostarttoken=abc&redirect=null')
    expect(bankidLink('abc', back, ios)).toBe(`https://app.bankid.com/?autostarttoken=abc&redirect=${encodeURIComponent(back)}`)
    expect(bankidLink('abc', back, `${ios} CriOS/120`)).toBe('https://app.bankid.com/?autostarttoken=abc&redirect=googlechrome%3A%2F%2F')
    expect(bankidLink('abc', back, `${ios} FxiOS/120`)).toBe('https://app.bankid.com/?autostarttoken=abc&redirect=firefox%3A%2F%2F')
  })

  it('the RFA table is the same as the guest page (site-kit BANKID_RFA)', () => {
    const sibling = join(__dirname, '../../../../site-kit/src/features/catering/cateringApi.ts')
    if (!existsSync(sibling)) return // CI: only this repo is checked out
    const text = readFileSync(sibling, 'utf8')
    const block = /export const BANKID_RFA = \{([\s\S]*?)\n\} as const/.exec(text)?.[1] ?? ''
    const theirs = Object.fromEntries([...block.matchAll(/^\s*'?([0-9A-Z]+)'?: '(.*)',$/gm)].map((m) => [m[1], m[2]]))
    expect(Object.keys(theirs).length).toBeGreaterThan(20)
    expect(Object.fromEntries(Object.entries(BANKID_RFA).map(([k, v]) => [k, v]))).toEqual(theirs)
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
    expect(screen.getByRole('link', { name: 'Öppna BankID på den här enheten' })).toHaveAttribute('href', 'bankid:///?autostarttoken=tok&redirect=null')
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

  it('startFailed after Öppna BankID on a computer shows the app text (RFA17A)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockResolvedValue({ state: 'failed', hint: 'startFailed' })
    await begin()
    const link = screen.getByRole('link', { name: 'Öppna BankID på den här enheten' })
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

  it('a lost answer or a 5xx is retried with longer and longer waits; after about 30 s the error shows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockRejectedValueOnce(new NetworkError()).mockRejectedValue(new ApiError(503, 'signing_unavailable', { fromServer: true }))
    await begin()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(1)
    // 1 s, 2 s, 4 s, 8 s, 8 s ...
    await act(async () => { vi.advanceTimersByTime(1_000) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(2)
    await act(async () => { vi.advanceTimersByTime(1_500) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(2)
    await act(async () => { vi.advanceTimersByTime(500) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(3)
    expect(screen.getByAltText('QR-kod för BankID')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(POLL_GIVE_UP_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Signeringen med BankID svarar inte just nu.')
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
    const calls = restaurantSignStatus.mock.calls.length
    expect(calls).toBeLessThanOrEqual(8)
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 10) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(calls)
  })

  it('a 4xx stops at once with its text', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockRejectedValue(new ApiError(409, 'not_signable', { fromServer: true }))
    await begin()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Den här versionen av offerten kan inte signeras.')
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 10) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(1)
  })

  it('Avbryt and a new start while an old status question is still out: the new signing keeps polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let answerOld: (v: unknown) => void = () => {}
    restaurantSignStatus.mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve }))
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'new' })
    await begin()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByRole('group', { name: 'Signera med BankID' })
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(restaurantSignStatus.mock.calls.length).toBeGreaterThanOrEqual(3)
    await act(async () => { answerOld({ state: 'failed', hint: 'userCancel' }) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('group', { name: 'Signera med BankID' })).toBeInTheDocument()
  })

  it('collect and QR ticks alternate (qr=1 every other second)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', qrData: 'q' })
    restaurantSignStatus.mockResolvedValueOnce({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    await begin()
    for (let i = 0; i < 4; i++) await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(restaurantSignStatus.mock.calls.map((c) => c[2])).toEqual([false, true, false, true])
    // A QR-only answer has no hint: the last one stays.
    expect(screen.getByRole('status')).toHaveTextContent('Starta BankID-appen och skanna QR-koden.')
  })
})

describe('RestaurantSigning: never lose a signature', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    vi.restoreAllMocks()
    sessionStorage.clear()
  })

  it('a start that answers signed (the last order was signed in the app) is done at once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const signed = { ...request, status: 'signed' } as CateringRequest
    restaurantSign.mockResolvedValue({ state: 'signed', request: signed })
    const onSigned = vi.fn()
    render(<RestaurantSigning request={request} onSigned={onSigned} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalledWith(signed))
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 3) })
    expect(restaurantSignStatus).not.toHaveBeenCalled()
    expect(screen.queryByRole('group', { name: 'Signera med BankID' })).toBeNull()
  })

  it('409 signing_in_progress on start keeps polling the stored order', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSign.mockRejectedValue(new ApiError(409, 'signing_in_progress', { fromServer: true }))
    restaurantSignStatus
      .mockRejectedValueOnce(new ApiError(409, 'signing_in_progress', { fromServer: true }))
      .mockResolvedValueOnce({ state: 'pending', hint: 'outstandingTransaction', qrData: 'bankid.b.1.z' })
      .mockResolvedValue({ state: 'signed', request })
    const onSigned = vi.fn()
    render(<RestaurantSigning request={request} onSigned={onSigned} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    expect(await screen.findByRole('group', { name: 'Signera med BankID' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByAltText('QR-kod för BankID')).toHaveAttribute('src', 'data:qr,bankid.b.1.z')
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalledWith(request))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('signingOpen: polls once on load and records a signature made in the app', async () => {
    const signed = { ...request, status: 'signed' } as CateringRequest
    restaurantSignStatus.mockResolvedValue({ state: 'signed', request: signed })
    const onSigned = vi.fn()
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={onSigned} returned={false} />)
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalledWith(signed))
    expect(restaurantSignStatus).toHaveBeenCalledTimes(1)
  })

  it('signingOpen and still pending: the box comes back and polling goes on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    expect(await screen.findByAltText('QR-kod för BankID')).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(restaurantSignStatus.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('signingOpen but the order failed: no error, only the button', async () => {
    restaurantSignStatus.mockResolvedValue({ state: 'failed', hint: 'expiredTransaction' })
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    await vi.waitFor(() => expect(restaurantSignStatus).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('no open order: no status question on load', () => {
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    expect(restaurantSignStatus).not.toHaveBeenCalled()
  })

  it('signingOpen: polls when the page becomes visible again', async () => {
    restaurantSignStatus.mockRejectedValueOnce(new ApiError(409, 'no_signing_started', { fromServer: true }))
    const onSigned = vi.fn()
    // First load: nothing to resume (stale), then ignored until a new start.
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={onSigned} returned={false} />)
    await vi.waitFor(() => expect(restaurantSignStatus).toHaveBeenCalledTimes(1))
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(restaurantSignStatus).toHaveBeenCalledTimes(1)
  })

  it('back from the app (visibilitychange) while the box shows: asks at once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q0', autoStartToken: 'tok' })
    restaurantSignStatus.mockResolvedValue({ state: 'signed', request })
    const onSigned = vi.fn()
    render(<RestaurantSigning request={request} onSigned={onSigned} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByRole('group', { name: 'Signera med BankID' })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalledWith(request))
    expect(restaurantSignStatus).toHaveBeenCalledTimes(1)
  })

  it('a reload resumes a signing this tab started (sessionStorage), without signingOpen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q0', autoStartToken: 'tok' })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    const first = render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByRole('group', { name: 'Signera med BankID' })
    first.unmount()
    restaurantSignStatus.mockClear()
    const signed = { ...request, status: 'signed' } as CateringRequest
    restaurantSignStatus.mockResolvedValue({ state: 'signed', request: signed })
    const onSigned = vi.fn()
    render(<RestaurantSigning request={request} onSigned={onSigned} returned={false} />)
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalledWith(signed))
    expect(sessionStorage.length).toBe(0)
  })

  it('a stored signing older than the BankID order is forgotten', () => {
    sessionStorage.setItem('booqy-catering-bankid:req-1', JSON.stringify({ startedAt: Date.now() - SIGN_RESUME_MS - 1 }))
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    expect(restaurantSignStatus).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('booqy-catering-bankid:req-1')).toBeNull()
  })

  it('Avbryt is remembered: a reload or remount with signingOpen does not bring the box back', async () => {
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q0', autoStartToken: 'tok' })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    const first = render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByRole('group', { name: 'Signera med BankID' })
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    first.unmount()
    restaurantSignStatus.mockClear()
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await act(async () => { await Promise.resolve() })
    expect(restaurantSignStatus).not.toHaveBeenCalled()
    expect(screen.queryByRole('group', { name: 'Signera med BankID' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
  })

  it('an old Avbryt no longer counts once the BankID order has run out', async () => {
    sessionStorage.setItem('booqy-catering-bankid:req-1', JSON.stringify({ cancelledAt: Date.now() - SIGN_RESUME_MS - 1 }))
    restaurantSignStatus.mockResolvedValue({ state: 'failed', hint: 'expiredTransaction' })
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    await vi.waitFor(() => expect(restaurantSignStatus).toHaveBeenCalledTimes(1))
  })

  it('a new start after Avbryt is resumed again after a reload', async () => {
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q0', autoStartToken: 'tok' })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    const first = render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByRole('group', { name: 'Signera med BankID' })
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByRole('group', { name: 'Signera med BankID' })
    first.unmount()
    restaurantSignStatus.mockClear()
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    await vi.waitFor(() => expect(restaurantSignStatus).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('group', { name: 'Signera med BankID' })).toBeInTheDocument()
  })

  it('Avbryt forgets the stored signing (only the cancel is kept)', async () => {
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q0', autoStartToken: 'tok' })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    await screen.findByRole('group', { name: 'Signera med BankID' })
    expect(sessionStorage.getItem('booqy-catering-bankid:req-1')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(JSON.parse(sessionStorage.getItem('booqy-catering-bankid:req-1') ?? '{}')).not.toHaveProperty('startedAt')
  })
})

describe('RestaurantSigning on a phone', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1'
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    vi.restoreAllMocks()
    sessionStorage.clear()
  })

  it('never opens the app on its own: Öppna BankID is a tap, with the redirect back on iOS', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone)
    const href = window.location.href
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q0', autoStartToken: 'tok' })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} autoStart />)
    const link = await screen.findByRole('link', { name: 'Öppna BankID' })
    expect(window.location.href).toBe(href)
    const back = encodeURIComponent(`${window.location.origin}${window.location.pathname}?signering=klar`)
    expect(link).toHaveAttribute('href', `https://app.bankid.com/?autostarttoken=tok&redirect=${back}`)
    expect(link).toHaveClass('primary')
    expect(screen.getByRole('status')).toHaveTextContent('Starta BankID-appen.')
    expect(screen.queryByAltText('QR-kod för BankID')).toBeNull()
    link.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(link)
    expect(screen.getByRole('status')).toHaveTextContent('Försöker starta BankID-appen.')
  })

  it('BankID på en annan enhet shows the QR code', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone)
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q0', autoStartToken: 'tok' })
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned={false} />)
    act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
    fireEvent.click(await screen.findByRole('button', { name: 'BankID på en annan enhet' }))
    expect(screen.getByAltText('QR-kod för BankID')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Starta BankID-appen och skanna QR-koden.')
    expect(screen.getByRole('link', { name: 'Öppna BankID på den här enheten' })).toHaveClass('outline')
    expect(screen.queryByRole('button', { name: 'BankID på en annan enhet' })).toBeNull()
  })

  it('resumed without a token (signingOpen): Starta om is the primary action, Avbryt stays, no Öppna BankID', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone)
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    restaurantSign.mockResolvedValue({ kind: 'bankid', qrData: 'q1', autoStartToken: 'tok2' })
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    const restart = await screen.findByRole('button', { name: 'Starta om' })
    expect(restart).toHaveClass('primary')
    expect(screen.getByRole('status')).toHaveTextContent(RESTART_TEXT)
    expect(screen.queryByRole('link', { name: /Öppna BankID/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'BankID på en annan enhet' })).toHaveClass('outline')
    expect(screen.getByRole('button', { name: 'Avbryt' })).toBeInTheDocument()
    // Nothing starts on its own: the new order comes only from the tap.
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 3) })
    expect(restaurantSign).not.toHaveBeenCalled()
    fireEvent.click(restart)
    const link = await screen.findByRole('link', { name: 'Öppna BankID' })
    expect(restaurantSign).toHaveBeenCalledTimes(1)
    expect(link.getAttribute('href')).toContain('autostarttoken=tok2')
    expect(screen.queryByRole('button', { name: 'Starta om' })).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Starta BankID-appen.')
  })

  it('back from the app (iOS return) and still pending without a token: Starta om', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone)
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    render(<RestaurantSigning request={request} onSigned={vi.fn()} returned />)
    for (let i = 1; i < RETURN_CHECKS; i++) {
      await vi.waitFor(() => expect(restaurantSignStatus).toHaveBeenCalledTimes(i))
      await act(async () => { vi.advanceTimersByTime(RETURN_CHECK_MS) })
    }
    expect(await screen.findByRole('button', { name: 'Starta om' })).toHaveClass('primary')
    expect(screen.getByRole('button', { name: 'Avbryt' })).toBeInTheDocument()
  })

  it('Starta om that fails: the box goes, the error says what to do, Signera med BankID is back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone)
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    restaurantSign.mockRejectedValue(new ApiError(409, 'countersign_expired', { fromServer: true }))
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Starta om' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Signera med BankID' })).toBeNull()
    const calls = restaurantSignStatus.mock.calls.length
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 4) })
    expect(restaurantSignStatus.mock.calls.length).toBe(calls)
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
  })

  it('while Starta om runs, BankID på en annan enhet and Avbryt wait for the answer', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone)
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    let answer: (v: unknown) => void = () => {}
    restaurantSign.mockReturnValue(new Promise((r) => { answer = r }))
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Starta om' }))
    expect(await screen.findByRole('button', { name: 'Startar…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'BankID på en annan enhet' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Avbryt' })).toBeDisabled()
    await act(async () => { answer({ kind: 'bankid', qrData: 'q1', autoStartToken: 'tok2' }) })
    expect(await screen.findByRole('link', { name: 'Öppna BankID' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'BankID på en annan enhet' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Avbryt' })).toBeEnabled()
  })

  it('a computer resumed without a token keeps the QR code, no Starta om', async () => {
    restaurantSignStatus.mockResolvedValue({ state: 'pending', hint: 'outstandingTransaction', qrData: 'q' })
    render(<RestaurantSigning request={{ ...request, signingOpen: true }} onSigned={vi.fn()} returned={false} />)
    expect(await screen.findByAltText('QR-kod för BankID')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Starta om' })).toBeNull()
  })
})

describe('RestaurantSigning: who signed for the customer', () => {
  const signedBy = (name: string, extra: Partial<CateringRequest> = {}) => ({
    ...request,
    status: 'customer_signed',
    signing: { offerVersion: 1, customer: { name, personalNumberMasked: '19900101-****', method: 'bankid', signedAt: '2026-12-09T10:00:00Z' } },
    ...extra,
  }) as CateringRequest

  it('shows the BankID name and masked personal number', () => {
    render(<RestaurantSigning request={signedBy('Anna Svensson')} onSigned={vi.fn()} returned={false} />)
    expect(screen.getByText(/Signerad av kunden:/)).toHaveTextContent('Signerad av kunden: Anna Svensson (19900101-****)')
  })

  it('a soft hint when it is not the signatory the customer named', () => {
    render(<RestaurantSigning request={signedBy('Anna Svensson', { signatory: { name: 'Karl Ek', role: 'VD', authorityConfirmed: true } })}
      onSigned={vi.fn()} returned={false} />)
    expect(screen.getByText(/Inte samma namn som firmatecknaren/)).toHaveTextContent('(Karl Ek)')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('no hint when the names match (BankID may carry more given names)', () => {
    render(<RestaurantSigning request={signedBy('Karl Johan Ek', { signatory: { name: 'karl ek', role: 'VD', authorityConfirmed: true } })}
      onSigned={vi.fn()} returned={false} />)
    expect(screen.queryByText(/Inte samma namn/)).toBeNull()
    expect(sameName('Karl Johan Ek', 'Karl Ek')).toBe(true)
    expect(sameName('Anna Svensson', 'Karl Ek')).toBe(false)
  })

  it('nothing for an older version', () => {
    render(<RestaurantSigning request={{ ...signedBy('Anna Svensson'), currentOfferVersion: 2 }} onSigned={vi.fn()} returned={false} />)
    expect(screen.queryByText(/Signerad av kunden/)).toBeNull()
  })
})
