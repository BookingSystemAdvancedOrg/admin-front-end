import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import * as api from './api'
import { CodeCheckIn, DONE_MS, IDLE_MS } from './CodeCheckIn'

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  lookupCode: vi.fn(),
  registerWithCode: vi.fn(),
}))

const lookup = vi.mocked(api.lookupCode)
const register = vi.mocked(api.registerWithCode)
const apiError = (status: number, code: string, extra: { retryAfter?: number } = {}) =>
  new ApiError(status, code, { code, fromServer: true, ...extra })
const ANNA: api.CodeLookup = { ticket: 't1', name: 'Anna Andersson', present: false }

const tap = (digits: string) => digits.split('').forEach((d) => fireEvent.click(screen.getByRole('button', { name: d })))
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false })
  vi.setSystemTime(new Date('2026-12-02T07:02:30Z'))
  lookup.mockReset()
  register.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('CodeCheckIn', () => {
  it('shows six empty dots and a 3 x 4 keypad with touch sized keys', () => {
    render(<CodeCheckIn locationId="loc-1" />)
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
    for (const d of '0123456789') expect(screen.getByRole('button', { name: d })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Radera sista siffran' })).toBeDisabled()
  })

  it('does not look the code up before the sixth digit, then does, and shows the name and state', async () => {
    lookup.mockResolvedValue(ANNA)
    render(<CodeCheckIn locationId="loc-1" />)
    tap('48291')
    expect(screen.getByRole('img', { name: 'Kod: 5 av 6 siffror' })).toBeInTheDocument()
    expect(lookup).not.toHaveBeenCalled()
    tap('3')
    await flush()
    expect(lookup).toHaveBeenCalledExactlyOnceWith('loc-1', '482913')
    expect(screen.getByRole('heading', { name: 'Anna Andersson' })).toBeInTheDocument()
    expect(screen.getByText('Du är inte incheckad')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Checka in' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Avbryt' })).toBeInTheDocument()
  })

  it('accepts the physical keyboard on the card: digits, Backspace and Escape', async () => {
    lookup.mockResolvedValue(ANNA)
    render(<CodeCheckIn locationId="loc-1" />)
    const box = screen.getByRole('group', { name: 'Checka in med kod' })
    fireEvent.keyDown(box, { key: '4' })
    fireEvent.keyDown(box, { key: '8' })
    fireEvent.keyDown(box, { key: 'Backspace' })
    expect(screen.getByRole('img', { name: 'Kod: 1 av 6 siffror' })).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
    '482913'.split('').forEach((k) => fireEvent.keyDown(box, { key: k }))
    await flush()
    expect(lookup).toHaveBeenCalledWith('loc-1', '482913')
  })

  it('in global mode (kiosk) takes digits from anywhere but leaves other fields alone', async () => {
    lookup.mockResolvedValue(ANNA)
    render(<><input aria-label="Fält" /><CodeCheckIn locationId="loc-1" global /></>)
    fireEvent.keyDown(screen.getByLabelText('Fält'), { key: '5' })
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
    '482913'.split('').forEach((k) => fireEvent.keyDown(document.body, { key: k }))
    await flush()
    expect(lookup).toHaveBeenCalledOnce()
  })

  it('checks in, confirms with the name and time for 4 seconds, then shows the keypad again', async () => {
    lookup.mockResolvedValue(ANNA)
    register.mockResolvedValue({ name: 'Anna Andersson', kind: 'check_in', eventTime: '2026-12-02T07:02:30Z' })
    const onRegistered = vi.fn()
    render(<CodeCheckIn locationId="loc-1" onRegistered={onRegistered} />)
    tap('482913')
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Checka in' }))
    await flush()
    expect(register).toHaveBeenCalledWith('loc-1', expect.objectContaining({ ticket: 't1', kind: 'check_in', recordId: expect.any(String) }))
    expect(screen.getByText('Anna Andersson incheckad 08:02')).toBeInTheDocument()
    expect(onRegistered).toHaveBeenCalledOnce()
    act(() => { vi.advanceTimersByTime(DONE_MS - 1) })
    expect(screen.getByText('Anna Andersson incheckad 08:02')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(2) })
    expect(screen.queryByText(/incheckad 08:02/)).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
  })

  it('offers Checka ut with the check in time when the person is present', async () => {
    lookup.mockResolvedValue({ ticket: 't2', name: 'Erik Berg', present: true, since: '2026-12-02T07:02:00Z' })
    register.mockResolvedValue({ name: 'Erik Berg', kind: 'check_out', eventTime: '2026-12-02T15:10:00Z' })
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    expect(screen.getByText('Du är incheckad sedan 08:02')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Checka ut' }))
    await flush()
    expect(register).toHaveBeenCalledWith('loc-1', expect.objectContaining({ kind: 'check_out' }))
    expect(screen.getByText('Erik Berg utcheckad 16:10')).toBeInTheDocument()
  })

  it('one click sends one request (the button is busy while it works)', async () => {
    lookup.mockResolvedValue(ANNA)
    let done: (v: api.CodeRegistered) => void = () => undefined
    register.mockReturnValue(new Promise((r) => { done = r }))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    const btn = screen.getByRole('button', { name: 'Checka in' })
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(register).toHaveBeenCalledOnce()
    done({ name: 'Anna Andersson', kind: 'check_in', eventTime: '2026-12-02T07:02:30Z' })
    await flush()
  })

  it('wrong code: says Fel kod, shakes for 300 ms, clears the digits and the 6th try is a fresh start', async () => {
    lookup.mockRejectedValue(apiError(422, 'invalid_code'))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('111112')
    await flush()
    expect(screen.getByRole('alert')).toHaveTextContent('Fel kod')
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toHaveClass('pl-dots--shake')
    act(() => { vi.advanceTimersByTime(301) })
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).not.toHaveClass('pl-dots--shake')
    fireEvent.click(screen.getByRole('button', { name: '1' }))
    expect(screen.queryByText('Fel kod')).not.toBeInTheDocument()
  })

  it('lockout: shows the minutes, disables the keypad, counts down and opens again by itself', async () => {
    lookup.mockRejectedValue(apiError(429, 'code_locked', { retryAfter: 300 }))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    expect(screen.getByText('Försök igen om 5 min')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '5' })).toBeDisabled()
    act(() => { vi.advanceTimersByTime(121_000) })
    expect(screen.getByText('Försök igen om 3 min')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(180_000) })
    expect(screen.queryByText(/Försök igen om/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '5' })).toBeEnabled()
  })

  it('lockout without a time from the server defaults to five minutes', async () => {
    lookup.mockRejectedValue(apiError(429, 'code_locked'))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    expect(screen.getByText('Försök igen om 5 min')).toBeInTheDocument()
  })

  it('Avbryt clears the name and goes back to the keypad without registering', async () => {
    lookup.mockResolvedValue(ANNA)
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByText('Anna Andersson')).not.toBeInTheDocument()
    expect(register).not.toHaveBeenCalled()
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
  })

  it('clears typed digits after 20 seconds without a tap', () => {
    render(<CodeCheckIn locationId="loc-1" />)
    tap('48')
    act(() => { vi.advanceTimersByTime(IDLE_MS - 1000) })
    fireEvent.click(screen.getByRole('button', { name: '9' }))
    act(() => { vi.advanceTimersByTime(IDLE_MS - 1000) })
    expect(screen.getByRole('img', { name: 'Kod: 3 av 6 siffror' })).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(1500) })
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
  })

  it('clears the name after 20 seconds without a decision', async () => {
    lookup.mockResolvedValue(ANNA)
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    act(() => { vi.advanceTimersByTime(IDLE_MS + 10) })
    expect(screen.queryByText('Anna Andersson')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
  })

  it('409 already checked in: shows the real state and offers Checka ut', async () => {
    lookup.mockResolvedValue(ANNA)
    register.mockRejectedValue(apiError(409, 'already_checked_in'))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Checka in' }))
    await flush()
    expect(screen.getByText('Du var redan incheckad.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Checka ut' })).toBeInTheDocument()
  })

  it('409 not checked in: offers Checka in', async () => {
    lookup.mockResolvedValue({ ticket: 't', name: 'Erik Berg', present: true, since: '2026-12-02T06:00:00Z' })
    register.mockRejectedValue(apiError(409, 'not_checked_in'))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Checka ut' }))
    await flush()
    expect(screen.getByText('Du var inte incheckad.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Checka in' })).toBeInTheDocument()
  })

  it('an expired ticket sends the person back to the keypad with a plain instruction', async () => {
    lookup.mockResolvedValue(ANNA)
    register.mockRejectedValue(apiError(400, 'ticket_expired'))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Checka in' }))
    await flush()
    expect(screen.getByRole('alert')).toHaveTextContent('Det tog för lång tid. Skriv koden igen.')
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
  })

  it("a server fault says it is Booqy's, with the report button", async () => {
    lookup.mockRejectedValue(apiError(503, 'service_unavailable'))
    render(<CodeCheckIn locationId="loc-1" />)
    tap('482913')
    await flush()
    expect(screen.getByText(/Felet ligger hos Booqy/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Rapportera till Booqy/ })).toBeInTheDocument()
  })

  it('never renders the digits typed, only dots', () => {
    const { container } = render(<CodeCheckIn locationId="loc-1" />)
    tap('4829')
    expect(container.textContent).not.toContain('4829')
    expect(container.querySelectorAll('.pl-dot--on')).toHaveLength(4)
  })
})

// userEvent is imported for parity with the other suites; real timers are not needed here.
void userEvent
