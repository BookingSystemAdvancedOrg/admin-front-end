import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../shared/api'
import { moneyKeysIn } from '../../shared/support'
import { ReservationModal } from './ReservationModal'
import {
  availableActions,
  canSendCardLink,
  changeStatus,
  createManualReservation,
  supportPartyLocked,
  updateReservation,
} from './bookingsApi'
import type { Reservation } from './bookingsApi'

vi.mock('../../shared/api', async () => {
  const actual = await vi.importActual<typeof import('../../shared/api')>('../../shared/api')
  return { ...actual, apiFetch: vi.fn(), isApiConfigured: vi.fn(() => true) }
})
const apiFetch = vi.mocked(api.apiFetch)

// Booqy-support: inloggad som support i alla tester här.
vi.mock('../../shared/support', async (orig) => ({
  ...(await orig<typeof import('../../shared/support')>()),
  useSupport: () => ({ name: 'Sara', expiresAt: null }),
  isSupportNow: () => true,
}))
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: null, error: false }),
}))
vi.mock('../layout-editor/activeLayout', async (orig) => ({
  ...(await orig<typeof import('../layout-editor/activeLayout')>()),
  loadActiveLayout: () => Promise.resolve(null),
}))

function booking(over: Partial<Reservation> = {}): Reservation {
  return {
    reservationId: 'r1', locationId: 'loc-1', date: '2026-10-12', startTime: '19:00', endTime: '21:00',
    tableIds: ['3'], partySize: 2, status: 'reserved', customerName: 'Lamo', customerPhone: '+46701234567', source: 'online',
    ...over,
  }
}

const sent = () => JSON.parse(String(apiFetch.mock.calls[0][1]?.body))

beforeEach(() => apiFetch.mockReset())

describe('bokningar som Booqy-support', () => {
  it('offers only the allowed steps, and none on a booking waiting for a card', () => {
    const a = availableActions(booking(), true)
    expect(a).toMatchObject({ arrive: true, noShow: true, cancel: true, edit: true, retryCharge: false, refund: false, resend: false })
    const failed = availableActions(booking({ status: 'no_show_charge_failed', payment: { amount: 25000, status: 'failed' } }), true)
    expect(failed.retryCharge).toBe(false)
    expect(failed.refund).toBe(false)
    const pending = availableActions(booking({ status: 'pending', guaranteeLink: { canResend: true } as never }), true)
    expect(Object.values(pending).filter(Boolean)).toEqual([])
    expect(canSendCardLink(booking({ cardNeeded: { noShowFee: 1 } as never }))).toBe(false)
  })

  it('no_show is always sent with chargeFee false, and no status body carries money', async () => {
    apiFetch.mockResolvedValue(booking())
    await changeStatus('loc-1', 'r1', 'no_show', { chargeFee: true, reason: 'ringde inte' })
    expect(sent()).toEqual({ status: 'no_show', reason: 'ringde inte', chargeFee: false })
    expect(moneyKeysIn(sent(), [], ['chargeFee'])).toEqual([])
    apiFetch.mockReset()
    apiFetch.mockResolvedValue(booking())
    await changeStatus('loc-1', 'r1', 'cancelled', { chargeFee: true, notifyGuest: false })
    expect(sent()).toEqual({ status: 'cancelled', notifyGuest: false })
    expect(moneyKeysIn(sent())).toEqual([])
  })

  it('a manual booking omits guarantee', async () => {
    apiFetch.mockResolvedValue(booking())
    await createManualReservation('loc-1', {
      date: '2026-10-12', startTime: '19:00', tableIds: ['3'], partySize: 6, name: 'Lamo', source: 'phone', guarantee: 'sms',
    })
    expect(sent()).not.toHaveProperty('guarantee')
    expect(moneyKeysIn(sent())).toEqual([])
  })

  it('an edit never carries waiveCard or sendCardLink', async () => {
    apiFetch.mockResolvedValue(booking())
    await updateReservation('loc-1', 'r1', { partySize: 5, waiveCard: true, sendCardLink: true, notes: 'x' })
    expect(sent()).toEqual({ partySize: 5, notes: 'x' })
    expect(moneyKeysIn(sent())).toEqual([])
  })

  it('locks the party size on a guaranteed booking only', () => {
    expect(supportPartyLocked(booking())).toBe(false)
    expect(supportPartyLocked(booking({ cardOnFile: true }))).toBe(true)
  })

  it('the modal hides fee, card and refund UI', () => {
    const r = booking({
      guarantee: { noShowFee: 50000, lateCancelFee: 20000, cancelCutoffHours: 24 },
      cardOnFile: true,
      status: 'no_show_charged',
      payment: { kind: 'no_show', status: 'succeeded', amount: 50000 },
    })
    render(<MemoryRouter><ReservationModal today="2026-10-12" reservation={r} isOwner onChanged={() => {}} onClose={() => {}} /></MemoryRouter>)
    expect(screen.queryByText('Kortgaranti')).not.toBeInTheDocument()
    expect(screen.queryByText('Avgift')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Återbetala' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Debitera/ })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\bkr\b/)
  })

  it('the no-show panel has no fee choice and a pending booking is read only with a note', async () => {
    const user = userEvent.setup()
    const { unmount } = render(
      <MemoryRouter>
        <ReservationModal today="2026-10-12" reservation={booking({ cardOnFile: true, guarantee: { noShowFee: 50000 } })} isOwner onChanged={() => {}} onClose={() => {}} />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Uteblev' }))
    expect(screen.queryByText(/Debitera/)).not.toBeInTheDocument()
    unmount()
    render(<MemoryRouter><ReservationModal today="2026-10-12" reservation={booking({ status: 'pending' })} isOwner onChanged={() => {}} onClose={() => {}} /></MemoryRouter>)
    expect(screen.getByText(/väntar på gästens kort/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Avboka' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Anlänt' })).not.toBeInTheDocument()
  })
})
