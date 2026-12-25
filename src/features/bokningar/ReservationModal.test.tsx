import { MemoryRouter } from 'react-router-dom'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, NetworkError } from '../../shared/api'
import { LeaveGuard } from '../../shared/LeaveGuard'
import { ReservationModal } from './ReservationModal'
import { NewReservationModal } from './NewReservationModal'
import { SlotTablePicker, SLOT_REFRESH_MS } from './SlotTablePicker'
import type { Reservation } from './bookingsApi'
import { formatDate } from '../../shared/DateInput'
import { chooseOption } from '../../test/select'
import { testPlan } from '../../test/layout'

const changeStatus = vi.fn()
const listReservations = vi.fn()
const paymentAction = vi.fn()
const getReservation = vi.fn()
const updateReservation = vi.fn()
const getAvailability = vi.fn()
const createManualReservation = vi.fn()
const resendGuaranteeLink = vi.fn()
const sendCardLink = vi.fn()
const loadGuaranteePolicy = vi.fn()
const setGuestLeft = vi.fn()
const moveGuestTables = vi.fn()
let apiOn = false
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => apiOn,
}))
vi.mock('../bestallningar/table-order/tableOrderApi', async (orig) => ({
  ...(await orig<typeof import('../bestallningar/table-order/tableOrderApi')>()),
  moveGuestTables: (...a: unknown[]) => moveGuestTables(...a),
  setGuestLeft: (...a: unknown[]) => setGuestLeft(...a),
}))
vi.mock('./bookingsApi', async (orig) => ({
  ...(await orig<typeof import('./bookingsApi')>()),
  changeStatus: (...a: unknown[]) => changeStatus(...a),
  listReservations: (...a: unknown[]) => listReservations(...a),
  paymentAction: (...a: unknown[]) => paymentAction(...a),
  getReservation: (...a: unknown[]) => getReservation(...a),
  updateReservation: (...a: unknown[]) => updateReservation(...a),
  getAvailability: (...a: unknown[]) => getAvailability(...a),
  createManualReservation: (...a: unknown[]) => createManualReservation(...a),
  resendGuaranteeLink: (...a: unknown[]) => resendGuaranteeLink(...a),
  sendCardLink: (...a: unknown[]) => sendCardLink(...a),
  loadGuaranteePolicy: (...a: unknown[]) => loadGuaranteePolicy(...a),
}))

// Dagens ritning för rubrikens bord (GET /layout/active); null = inte hämtad.
let activeLabels: Map<string, string> | null = null
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: activeLabels, error: false }),
}))

// Bordskartan: bord 2-5 med samma nummer som id:t.
const loadActiveLayout = vi.fn()
vi.mock('../layout-editor/activeLayout', async (orig) => ({
  ...(await orig<typeof import('../layout-editor/activeLayout')>()),
  loadActiveLayout: (...a: unknown[]) => loadActiveLayout(...a),
}))
const PLAN = testPlan(['2', '3', '4', '5'].map((id) => ({ id, label: id, seats: id === '2' ? 2 : 4 })))

const TODAY = '2026-10-12'

/** Svaret från GET /availability (personalvyn). */
function avail(slots: unknown[] = [], day: unknown = null) {
  return { slots, day }
}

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
    customerName: 'Lamo',
    customerEmail: 'lamo@example.se',
    customerPhone: '+46701234567',
    source: 'online',
    ...over,
  }
}

beforeEach(() => {
  for (const fn of [changeStatus, paymentAction, getReservation, updateReservation, getAvailability, createManualReservation, resendGuaranteeLink, sendCardLink, loadGuaranteePolicy, setGuestLeft, moveGuestTables, listReservations]) {
    fn.mockReset()
  }
  apiOn = false
  loadGuaranteePolicy.mockResolvedValue({ enabled: true, minPartySize: 4, noShowFeePerPerson: 250, lateCancelFeePerPerson: 100, cancelCutoffHours: 24 })
  getAvailability.mockResolvedValue(avail([]))
  loadActiveLayout.mockReset()
  loadActiveLayout.mockResolvedValue(PLAN)
  activeLabels = null
})

describe('ReservationModal', () => {
  it('removes a drop-in made by mistake in one action, after a confirm', async () => {
    const user = userEvent.setup()
    const walkIn = booking({ status: 'arrived', source: 'walk_in', customerName: 'Karim' })
    changeStatus.mockImplementation((_l: string, _i: string, s: string) =>
      Promise.resolve({ ...walkIn, status: s === 'reserved' ? 'reserved' : 'cancelled_by_restaurant' }))
    render(<MemoryRouter><ReservationModal today={TODAY} reservation={walkIn} isOwner={false} onChanged={() => {}} onClose={() => {}} /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Ta bort drop-in' }))
    expect(changeStatus).not.toHaveBeenCalled()
    expect(screen.getByText('Ta bort drop-in för Karim?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ta bort drop-in' }))
    await waitFor(() => expect(changeStatus).toHaveBeenCalledTimes(2))
    expect(changeStatus.mock.calls.map((c) => c[2])).toEqual(['reserved', 'cancelled'])
    expect(changeStatus.mock.calls[1][3]).toEqual({ notifyGuest: false })
  })

  it('a drop-in whose cancel failed is retried without undoing the arrival twice', async () => {
    const user = userEvent.setup()
    changeStatus
      .mockResolvedValueOnce(booking({ status: 'reserved', source: 'walk_in' }))
      .mockRejectedValueOnce(new ApiError(500, 'x'))
      .mockResolvedValueOnce(booking({ status: 'cancelled_by_restaurant', source: 'walk_in' }))
    function Live() {
      const [r, setR] = useState(booking({ status: 'arrived', source: 'walk_in' }))
      return <ReservationModal today={TODAY} reservation={r} isOwner={false} onChanged={setR} onClose={() => {}} />
    }
    render(<MemoryRouter><Live /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Ta bort drop-in' }))
    await user.click(screen.getByRole('button', { name: 'Ta bort drop-in' }))
    expect(await screen.findByText(/Drop-in togs inte bort/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ta bort drop-in' }))
    await waitFor(() => expect(changeStatus.mock.calls.map((c) => c[2])).toEqual(['reserved', 'cancelled', 'cancelled']))
  })

  it('an arrived drop-in at 14:35 changes table and keeps its own time', async () => {
    const user = userEvent.setup()
    const walkIn = booking({ status: 'arrived', source: 'walk_in', startTime: '14:35', endTime: '16:35' })
    getAvailability.mockImplementation((_l: string, _d: string, o: { walkIn: unknown }) => Promise.resolve(o.walkIn === true
      ? avail([{ startTime: '15:00', endTime: '17:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] }])
      : avail([{ startTime: '15:30', endTime: '17:30', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] }])))
    updateReservation.mockResolvedValue({ ...walkIn, tableIds: ['4'] })
    render(<MemoryRouter><ReservationModal today={TODAY} reservation={walkIn} isOwner={false} onChanged={() => {}} onClose={() => {}} /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.click(await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ }))
    await user.click(screen.getByRole('button', { name: /^Bord 3, .*valt/ }))
    expect(document.getElementById('slot-time')).toHaveTextContent('14:35')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(updateReservation).toHaveBeenCalled())
    expect(updateReservation.mock.calls[0][2]).toEqual({ tableIds: ['4'] })
  })

  it("names the booking's table in its layout version, not today's number", () => {
    activeLabels = new Map([['t-uuid', '5']])
    render(<MemoryRouter><ReservationModal today={TODAY} reservation={booking({ tableIds: ['t-uuid'], tableLabels: ['6'], layoutVersion: 2 })}
      isOwner onChanged={() => {}} onClose={() => {}} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Bord 6, visa i bordskartan' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Bord 5/ })).toBeNull()
  })

  it('marks a guest as arrived', async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    changeStatus.mockResolvedValue(booking({ status: 'arrived' }))
    render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={onChanged} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Anlänt' }))
    expect(changeStatus).toHaveBeenCalledWith('loc-1', 'r1', 'arrived', {})
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ status: 'arrived' }))
  })

  it('folds the rare actions under Fler val, the next step stays in front', async () => {
    const user = userEvent.setup()
    render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
    const more = screen.getByText('Fler val').closest('details')!
    expect(more.open).toBe(false)
    expect(more).toContainElement(screen.getByRole('button', { name: 'Avboka' }))
    expect(more).not.toContainElement(screen.getByRole('button', { name: 'Anlänt' }))
    await user.click(screen.getByText('Fler val'))
    expect(more.open).toBe(true)
  })

  it('has no Fler val when there is nothing rare to do', () => {
    render(<ReservationModal today={TODAY} reservation={booking({ status: 'cancelled_by_restaurant' })} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.queryByText('Fler val')).toBeNull()
  })

  it('no-show charges the fee by default and can waive it', async () => {
    const user = userEvent.setup()
    changeStatus.mockResolvedValue(booking({ status: 'no_show_charged' }))
    const guaranteed = booking({ cardOnFile: true, guarantee: { noShowFee: 50000, lateCancelFee: 0 } })
    const { unmount } = render(
      <ReservationModal today={TODAY} reservation={guaranteed} isOwner onChanged={() => {}} onClose={() => {}} />,
    )
    await user.click(screen.getByRole('button', { name: 'Uteblev' }))
    await user.click(screen.getByRole('button', { name: 'Uteblev - debitera 500 kr' }))
    expect(changeStatus).toHaveBeenLastCalledWith('loc-1', 'r1', 'no_show', { chargeFee: true })
    unmount()

    render(<ReservationModal today={TODAY} reservation={guaranteed} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Uteblev' }))
    await user.click(screen.getByLabelText(/Debitera no-show-avgiften 500 kr/))
    await user.click(screen.getByRole('button', { name: 'Uteblev' }))
    expect(changeStatus).toHaveBeenLastCalledWith('loc-1', 'r1', 'no_show', { chargeFee: false })
  })

  it('names the saved guarantee card, or says Kort sparat without details', () => {
    const fee = { noShowFee: 50000 }
    const { unmount } = render(<ReservationModal today={TODAY} isOwner onChanged={() => {}} onClose={() => {}}
      reservation={booking({ cardOnFile: true, guarantee: fee, guaranteeCard: { method: 'card', brand: 'visa', last4: '4242' } })} />)
    expect(screen.getByText('Kortgaranti').nextElementSibling).toHaveTextContent(/^Visa \*{4}4242 · no-show 500 kr$/)
    unmount()

    const second = render(<ReservationModal today={TODAY} isOwner onChanged={() => {}} onClose={() => {}}
      reservation={booking({ cardOnFile: true, guarantee: fee, guaranteeCard: { method: 'apple_pay' } })} />)
    expect(screen.getByText('Kortgaranti').nextElementSibling).toHaveTextContent(/^Apple Pay · no-show/)
    second.unmount()

    render(<ReservationModal today={TODAY} isOwner onChanged={() => {}} onClose={() => {}}
      reservation={booking({ cardOnFile: true, guarantee: fee })} />)
    expect(screen.getByText('Kortgaranti').nextElementSibling).toHaveTextContent(/^Kort sparat · no-show/)
  })

  it('shows the server reason when a status change is refused', async () => {
    const user = userEvent.setup()
    changeStatus.mockRejectedValue(new ApiError(409, 'grace_period_not_over'))
    render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Uteblev' }))
    await user.click(screen.getAllByRole('button', { name: 'Uteblev' }).at(-1)!)
    expect(await screen.findByRole('alert')).toHaveTextContent('tiden för sena gäster')
  })

  it('cancels and tells the guest unless unticked', async () => {
    const user = userEvent.setup()
    changeStatus.mockResolvedValue(booking({ status: 'cancelled_by_restaurant' }))
    render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Avboka' }))
    await user.click(screen.getByLabelText('Meddela gästen'))
    await user.type(screen.getByLabelText(/Intern anteckning/), 'Stängt')
    expect(screen.getByRole('button', { name: 'Behåll bokningen' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Avboka bordet' }))
    expect(changeStatus).toHaveBeenCalledWith('loc-1', 'r1', 'cancelled', {
      notifyGuest: false,
      reason: 'Stängt',
    })
  })

  it('retries a failed charge and refunds (owner only)', async () => {
    const user = userEvent.setup()
    paymentAction.mockResolvedValue(booking({ status: 'no_show_charged' }))
    const failed = booking({
      status: 'no_show_charge_failed',
      payment: { kind: 'no_show', status: 'failed', amount: 50000, error: 'card_declined' },
    })
    const { unmount } = render(
      <ReservationModal today={TODAY} reservation={failed} isOwner={false} onChanged={() => {}} onClose={() => {}} />,
    )
    await user.click(screen.getByRole('button', { name: 'Debitera avgiften igen' }))
    expect(paymentAction).toHaveBeenCalledWith('loc-1', 'r1', 'charge')
    unmount()

    const charged = booking({
      status: 'no_show_charged',
      payment: { kind: 'no_show', status: 'succeeded', amount: 50000 },
    })
    const staff = render(
      <ReservationModal today={TODAY} reservation={charged} isOwner={false} onChanged={() => {}} onClose={() => {}} />,
    )
    expect(screen.queryByRole('button', { name: 'Återbetala' })).toBeNull()
    staff.unmount()

    render(<ReservationModal today={TODAY} reservation={charged} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Återbetala' }))
    await user.clear(screen.getByLabelText(/Belopp/))
    await user.type(screen.getByLabelText(/Belopp/), '200')
    expect(screen.getByText('Kvar att återbetala', { exact: false })).toHaveTextContent('500 kr')
    await user.type(screen.getByLabelText('Anledning (valfri)'), 'Sjukdom')
    await user.click(screen.getByRole('button', { name: 'Återbetala 200 kr' }))
    expect(paymentAction).toHaveBeenLastCalledWith('loc-1', 'r1', 'refund', {
      amount: 20000, reason: 'Sjukdom', notifyGuest: true,
    })
    expect(screen.queryByRole('dialog', { name: 'Återbetala avgiften' })).toBeNull()
  })

  it('a late cancellation fee that waits on Stripe can be charged by staff, and says so while Stripe is silent', async () => {
    const user = userEvent.setup()
    const waiting = booking({ status: 'cancelled_no_charge', payment: { kind: 'late_cancel', status: 'pending', amount: 25000 } })
    paymentAction.mockResolvedValueOnce(waiting)
    const onChanged = vi.fn()
    render(<ReservationModal today={TODAY} reservation={waiting} isOwner={false} onChanged={onChanged} onClose={() => {}} />)
    expect(screen.getByText(/Sen avbokning 250 kr · väntar på Stripe/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Dra avgiften nu' }))
    expect(paymentAction).toHaveBeenCalledWith('loc-1', 'r1', 'charge')
    expect(await screen.findByText('Stripe har inte svarat än. Booqy fortsätter att försöka.')).toBeInTheDocument()

    const charged = booking({ status: 'cancelled_charged', payment: { kind: 'late_cancel', status: 'succeeded', amount: 25000 } })
    paymentAction.mockResolvedValueOnce(charged)
    await user.click(screen.getByRole('button', { name: 'Dra avgiften nu' }))
    await waitFor(() => expect(onChanged).toHaveBeenLastCalledWith(charged))
    expect(screen.queryByText(/Stripe har inte svarat än/)).toBeNull()
  })

  it('says who pays when a refund of the fee came back, never the raw Stripe code', () => {
    render(
      <ReservationModal
        today={TODAY}
        reservation={booking({
          status: 'no_show_charged',
          payment: { kind: 'no_show', status: 'succeeded', amount: 50000, refundedAmount: 20000 },
          refundFailed: [{ amount: 20000, refundId: 're_1' }],
          history: [{ at: '2026-10-12T18:00:00Z', by: 'stripe', action: 'refund_failed', amount: 20000, reason: 'lost_or_stolen_card' }],
        })}
        isOwner
        onChanged={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/Återbetalningen på 200 kr kom inte fram\. Pengarna är tillbaka på ert Stripe-saldo: betala tillbaka till gästen på annat sätt\./)).toBeInTheDocument()
    expect(screen.getByText(/Återbetalningen kom inte fram · 200 kr/)).toBeInTheDocument()
    expect(screen.queryByText(/lost_or_stolen_card/)).toBeNull()
  })

  it('a refund that hits a 409 reloads the booking so the dialog shows what is left now', async () => {
    const user = userEvent.setup()
    const charged = (refundedAmount: number) => booking({
      status: 'no_show_charged',
      payment: { kind: 'no_show', status: 'succeeded', amount: 50000, refundedAmount },
    })
    paymentAction.mockRejectedValue(new ApiError(409, 'changed_retry', { code: 'changed_retry', fromServer: true }))
    getReservation.mockResolvedValue(charged(30000))
    function Host() {
      const [r, setR] = useState(charged(0))
      return <ReservationModal today={TODAY} reservation={r} isOwner onChanged={setR} onClose={() => {}} />
    }
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'Återbetala' }))
    await user.click(screen.getByRole('button', { name: 'Återbetala 500 kr' }))
    expect(await screen.findByText(/betalade nyss tillbaka/)).toBeInTheDocument()
    expect(getReservation).toHaveBeenCalledWith('loc-1', 'r1')
    expect(screen.getByText('Kvar att återbetala', { exact: false })).toHaveTextContent('200 kr')
    expect(screen.getByLabelText(/Belopp/)).toHaveValue('200')
  })

  it('moves a booking to another time and table', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '17:00', endTime: '19:00', layoutVersion: 1, tables: [{ tableId: '5', seats: 4 }] },
    ]))
    updateReservation.mockResolvedValue(booking({ startTime: '17:00', tableIds: ['5'] }))
    const onChanged = vi.fn()
    render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={onChanged} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await chooseOption(await screen.findByLabelText('Tid'), '17:00')
    await user.click(screen.getByLabelText(/Bord 5/))
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', {
      startTime: '17:00',
      tableIds: ['5'],
      notifyGuest: true,
    }, expect.anything())
    expect(onChanged).toHaveBeenCalled()
  })
})

const phoneField = () => screen.getByRole('textbox', { name: 'Telefon' })

/** Ny bokning med tid 19:00, bord 2 och namnet Anna ifyllt. */
async function fillNewBooking(user: ReturnType<typeof userEvent.setup>) {
  getAvailability.mockResolvedValue(avail([
    { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '2', seats: 2 }] },
  ]))
  const onCreated = vi.fn()
  render(<NewReservationModal locationId="loc-1" initialDate="2026-10-12" today={TODAY} onCreated={onCreated} onCancel={() => {}} />)
  await chooseOption(await screen.findByLabelText('Tid'), '19:00')
  await user.click(screen.getByLabelText(/Bord 2/))
  await user.type(screen.getByLabelText('Namn'), 'Anna')
  return onCreated
}

const PHONE_BOOKING = {
  date: '2026-10-12',
  startTime: '19:00',
  tableIds: ['2'],
  partySize: 2,
  name: 'Anna',
  phone: '+46701234567',
  source: 'phone',
  notifyGuest: true,
  guarantee: 'sms',
  requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
}

describe('NewReservationModal', () => {
  it('picks one or several tables on the 2D map, no checkbox list', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '2', seats: 2 }, { tableId: '4', seats: 4 }] },
    ]))
    createManualReservation.mockResolvedValue(booking({ reservationId: 'new' }))
    render(<NewReservationModal locationId="loc-1" initialDate="2026-10-12" today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    await chooseOption(await screen.findByLabelText('Tid'), '19:00')
    const map = screen.getByRole('group', { name: 'Bordskarta' })
    expect(within(map).getByRole('button', { name: 'Bord 3, 4 pl, upptaget' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(within(map).getByRole('button', { name: 'Bord 2, 2 pl, ledigt' }))
    await user.click(within(map).getByRole('button', { name: 'Bord 4, 4 pl, ledigt' }))
    expect(within(map).getByText('Bord 2, 4')).toBeInTheDocument()
    expect(within(map).getByText('Valda bord har 6 platser.')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Bord/ })).toBeNull()
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(createManualReservation).toHaveBeenCalledWith('loc-1', { ...PHONE_BOOKING, tableIds: ['2', '4'] })
  })

  it('books a phone reservation with the card link by sms', async () => {
    const user = userEvent.setup()
    createManualReservation.mockResolvedValue(booking({ reservationId: 'new' }))
    const onCreated = await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(createManualReservation).toHaveBeenCalledWith('loc-1', PHONE_BOOKING)
    expect(onCreated).toHaveBeenCalled()
  })

  it('a phone booking needs the phone: Boka sends nothing and the field says why', async () => {
    const user = userEvent.setup()
    await fillNewBooking(user)
    expect(screen.queryByText('Skriv gästens telefonnummer.')).toBeNull()
    await user.click(phoneField())
    await user.tab()
    expect(screen.getByText('Skriv gästens telefonnummer.')).toBeInTheDocument()
    await user.type(phoneField(), '070')
    expect(screen.getByText('Numret ser fel ut. Skriv det så här: 070 123 45 67.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(createManualReservation).not.toHaveBeenCalled()
    expect(phoneField()).toHaveFocus()
  })

  it('a drop-in books without a phone and without a card link', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '2', seats: 2 }] },
    ]))
    createManualReservation.mockResolvedValue(booking({ reservationId: 'new' }))
    render(<NewReservationModal locationId="loc-1" initialDate="2026-10-12" today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    await user.click(screen.getByRole('radio', { name: 'Drop-in' }))
    // A drop-in has one time, the nearest: shown read only and chosen by itself.
    await waitFor(() => expect(screen.getByLabelText('Tid')).toHaveValue('19:00'))
    await user.click(screen.getByLabelText(/Bord 2/))
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    expect(screen.getByLabelText('Telefon (valfritt)')).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(createManualReservation).toHaveBeenCalledWith('loc-1', {
      date: TODAY,
      startTime: '19:00',
      tableIds: ['2'],
      partySize: 2,
      name: 'Anna',
      source: 'walk_in',
      notifyGuest: false,
      requestId: expect.any(String),
    })
  })

  it('a retry after a lost answer sends the same requestId; an edit or a definite no makes a new one', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new NetworkError())
      .mockRejectedValueOnce(new NetworkError())
      .mockRejectedValueOnce(new ApiError(409, 'changed_retry', { fromServer: true }))
      .mockResolvedValue(booking({ reservationId: 'new' }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    const id = (call: number) => createManualReservation.mock.calls[call][1].requestId
    const book = async (name: string, calls: number) => {
      await user.click(await screen.findByRole('button', { name }))
      await waitFor(() => expect(createManualReservation).toHaveBeenCalledTimes(calls))
    }
    await book('Boka', 1)
    await book('Boka', 2)
    expect(id(1)).toBe(id(0))
    await user.type(screen.getByLabelText('Namn'), ' Berg')
    await book('Boka', 3)
    expect(id(2)).not.toBe(id(1))
    // The server said a definite no (409): the same body is a new attempt.
    await book('Boka', 4)
    expect(createManualReservation.mock.calls[3][1]).toEqual({ ...createManualReservation.mock.calls[2][1], requestId: expect.any(String) })
    expect(id(3)).not.toBe(id(2))
  })

  it('keeps the requestId after a no that is not about the booking (too many calls)', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new NetworkError())
      .mockRejectedValueOnce(new ApiError(429, 'Too Many Requests', { fromServer: true }))
      .mockResolvedValue(booking({ reservationId: 'new' }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    for (const calls of [1, 2, 3]) {
      await user.click(await screen.findByRole('button', { name: /^(Boka|Försök igen)$/ }))
      await waitFor(() => expect(createManualReservation).toHaveBeenCalledTimes(calls))
    }
    expect(new Set(createManualReservation.mock.calls.map((c) => c[1].requestId)).size).toBe(1)
  })

  it('a landline shows at the phone field and Boka utan kort books without the card', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(400, 'guarantee sms needs a mobile number', { fromServer: true }))
      .mockResolvedValueOnce(booking({ reservationId: 'new' }))
    const onCreated = await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(await screen.findByText('Kortlänken skickas med sms. Skriv ett mobilnummer, till exempel 070 123 45 67.')).toBeInTheDocument()
    expect(phoneField()).toHaveFocus()
    expect(phoneField()).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: 'Boka utan kort' }))
    expect(createManualReservation).toHaveBeenLastCalledWith('loc-1', { ...PHONE_BOOKING, guarantee: 'waived' })
    expect(onCreated).toHaveBeenCalled()
  })

  it('editing the phone clears the field error and the no-card offer', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValueOnce(new ApiError(400, 'guarantee sms needs a mobile number', { fromServer: true }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    await screen.findByRole('button', { name: 'Boka utan kort' })
    await user.type(phoneField(), '{Backspace}8')
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()
    expect(screen.queryByText(/Kortlänken skickas med sms/)).toBeNull()
  })

  it("the guest's own mobile is asked for at the field, without the no-card offer", async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValueOnce(new ApiError(400, "guarantee sms needs the guest's own mobile number", { fromServer: true }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(await screen.findByText('Skriv gästens eget mobilnummer.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()
  })

  it('Enter after a failed sms sends the card link again, never a booking without the card', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(502, 'sms_failed', { fromServer: true }))
      .mockResolvedValueOnce({ customerName: 'Anna', startTime: '19:00', status: 'pending' })
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    await screen.findByRole('button', { name: 'Boka utan kort' })
    await user.type(screen.getByLabelText('Namn'), '{Enter}')
    await waitFor(() => expect(createManualReservation).toHaveBeenCalledTimes(2))
    expect(createManualReservation.mock.calls[1][1]).toMatchObject({ guarantee: 'sms' })
  })

  it('a failed sms keeps the form, is Booqys fault and offers Boka utan kort', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValueOnce(new ApiError(502, 'sms_failed', { fromServer: true }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Sms:et med kortlänken kunde inte skickas, så inget bokades.')
    expect(alert).toHaveTextContent('Felet ligger hos Booqy')
    expect(alert).not.toHaveTextContent('Kolla numret')
    expect(screen.getByRole('button', { name: 'Rapportera till Booqy' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Boka utan kort' })).toBeInTheDocument()
    expect(phoneField()).toHaveValue('+46701234567')
    expect(screen.getByLabelText('Namn')).toHaveValue('Anna')
  })

  it('sms unavailable and the sms limit offer Boka utan kort', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(503, 'sms_unavailable', { fromServer: true }))
      .mockRejectedValueOnce(new ApiError(429, 'sms_limit', { fromServer: true }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(await screen.findByText(/^Sms kunde inte skickas, så inget bokades\. Felet ligger hos Booqy/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Boka utan kort' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(await screen.findByText('Taket för kortlänkar är nått. Boka utan kort.')).toBeInTheDocument()
    expect(phoneField()).not.toHaveAttribute('aria-invalid')
    expect(screen.getByRole('button', { name: 'Boka utan kort' })).toBeInTheDocument()
  })

  it('Försök igen after a failed sms sends the card link again', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(502, 'sms_failed', { fromServer: true }))
      .mockResolvedValueOnce(booking({ reservationId: 'new' }))
    const onCreated = await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    await user.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(createManualReservation).toHaveBeenLastCalledWith('loc-1', PHONE_BOOKING)
    expect(onCreated).toHaveBeenCalled()
  })

  it('a failed Boka utan kort keeps the choice: the offer stays and Försök igen books without the card', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(502, 'sms_failed', { fromServer: true }))
      .mockRejectedValueOnce(new ApiError(503, 'reservation service unavailable', { fromServer: true }))
      .mockResolvedValueOnce(booking({ reservationId: 'new' }))
    const onCreated = await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    await user.click(await screen.findByRole('button', { name: 'Boka utan kort' }))
    expect(createManualReservation).toHaveBeenLastCalledWith('loc-1', { ...PHONE_BOOKING, guarantee: 'waived' })
    expect(await screen.findByRole('button', { name: 'Försök igen' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Boka utan kort' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(createManualReservation).toHaveBeenCalledTimes(3)
    expect(createManualReservation).toHaveBeenLastCalledWith('loc-1', { ...PHONE_BOOKING, guarantee: 'waived' })
    expect(onCreated).toHaveBeenCalled()
  })

  it('a new party size drops the no-card offer and the old answer', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValueOnce(new ApiError(502, 'sms_failed', { fromServer: true }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    await screen.findByRole('button', { name: 'Boka utan kort' })
    await user.type(screen.getByLabelText('Antal personer'), '{Backspace}3')
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()
    expect(screen.queryByText(/Sms:et med kortlänken/)).toBeNull()
  })

  it('a drop-in never offers Boka utan kort', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '2', seats: 2 }] },
    ]))
    createManualReservation.mockRejectedValueOnce(new ApiError(503, 'sms_unavailable', { fromServer: true }))
    render(<NewReservationModal locationId="loc-1" initialDate="2026-10-12" today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    await user.click(screen.getByRole('radio', { name: 'Drop-in' }))
    await waitFor(() => expect(screen.getByLabelText('Tid')).toHaveValue('19:00'))
    await user.click(screen.getByLabelText(/Bord 2/))
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()
  })

  it('the server asking for the phone shows at the field', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValueOnce(new ApiError(400, 'phone is required for a phone booking', { fromServer: true }))
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(await screen.findByText('Skriv gästens telefonnummer.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()
  })

  it('the confirmation checkbox explains that a card link booking always gets one', async () => {
    const user = userEvent.setup()
    await fillNewBooking(user)
    await user.type(phoneField(), '+46701234567')
    expect(screen.getByLabelText('Skicka bekräftelse till gästen')).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Förklaring: Bekräftelse' }))
    expect(screen.getByText('En bokning med kortlänk får alltid sin bekräftelse när kortet är sparat.')).toBeInTheDocument()
  })

  it('Boka without a time or a name sends nothing and says what is missing', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([]))
    render(<NewReservationModal locationId="loc-1" initialDate="2026-10-12" today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    expect(await screen.findByText('Inga lediga tider')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(screen.getByText('Välj en tid.')).toBeInTheDocument()
    expect(screen.getByText('Skriv gästens namn.')).toBeInTheDocument()
    expect(screen.getByText('Skriv ett telefonnummer.')).toBeInTheDocument()
    expect(createManualReservation).not.toHaveBeenCalled()
  })

  it('drop-ins ask for the walk-in times (running slot included)', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([]))
    render(<NewReservationModal locationId="loc-1" initialDate="2026-10-12" today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    await screen.findByText('Inga lediga tider')
    expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-10-12', { walkIn: false })
    await user.click(screen.getByRole('radio', { name: 'Drop-in' }))
    expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-10-12', { walkIn: true })
  })
})

describe('time rules in the forms', () => {
  it('an online booking keeps its phone and email', async () => {
    const user = userEvent.setup()
    render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.clear(screen.getByLabelText('Telefon'))
    expect(screen.getByText('En onlinebokning behöver ett telefonnummer. Skriv till exempel 070 123 45 67.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(updateReservation).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByLabelText('Telefon')).toHaveFocus())
  })

  it('a phone booking may drop the phone number; numbers are saved like the server does', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([]))
    updateReservation.mockResolvedValue(booking())
    render(
      <ReservationModal
        today={TODAY}
        reservation={booking({ source: 'phone', customerPhone: undefined, customerEmail: undefined })}
        isOwner
        onChanged={() => {}}
        onClose={() => {}}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.type(screen.getByLabelText(/Telefon/), '070-123 45 67')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { phone: '+46701234567' }, expect.anything())
  })

  it('editing a drop-in uses the drop-in times; editing others the normal times', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([]))
    const { unmount } = render(
      <ReservationModal today={TODAY} reservation={booking({ source: 'walk_in' })} isOwner onChanged={() => {}} onClose={() => {}} />,
    )
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-10-12', { walkIn: 'running' })
    unmount()
    render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-10-12', { walkIn: false })
  })

  it('an arrived party that outgrows its table cannot be saved until it has a bigger one', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] },
    ]))
    render(<ReservationModal today={TODAY} reservation={booking({ status: 'arrived', seats: 4 })} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.clear(screen.getByLabelText('Antal personer'))
    await user.type(screen.getByLabelText('Antal personer'), '5')
    const bigger = await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ })
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(updateReservation).not.toHaveBeenCalled()
    expect(screen.getByText('Borden rymmer inte sällskapet. Välj fler bord.')).toBeInTheDocument()
    await user.click(bigger)
    await waitFor(() => expect(screen.queryByText('Borden rymmer inte sällskapet. Välj fler bord.')).toBeNull())
  })

  it('an arrived online booking moves tables; date and time stay locked', async () => {
    const user = userEvent.setup()
    const seated = booking({ status: 'arrived', source: 'online', seats: 4 })
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] },
    ]))
    updateReservation.mockResolvedValue({ ...seated, tableIds: ['4'] })
    render(<ReservationModal today={TODAY} reservation={seated} isOwner={false} onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.click(await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ }))
    await user.click(screen.getByRole('button', { name: /^Bord 3, .*valt/ }))
    expect(screen.getByLabelText('Datum')).toBeDisabled()
    expect(document.getElementById('slot-time')).toBeDisabled()
    expect(screen.queryByText('Drop-in bokas alltid idag.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(updateReservation).toHaveBeenCalled())
    expect(updateReservation.mock.calls[0][2]).toEqual({ tableIds: ['4'] })
  })

  describe('a seated guest where the restaurant takes table orders', () => {
    const seated = booking({ status: 'arrived', seats: 4 })
    async function change(onChanged = vi.fn()) {
      const user = userEvent.setup()
      apiOn = true
      getAvailability.mockResolvedValue(avail([
        { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] },
      ]))
      render(<MemoryRouter><ReservationModal today={TODAY} reservation={seated} isOwner={false} leaveVia="orders" onChanged={onChanged} onClose={() => {}} /></MemoryRouter>)
      await user.click(screen.getByRole('button', { name: 'Ändra' }))
      await user.click(await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ }))
      await user.click(screen.getByRole('button', { name: /^Bord 3, .*valt/ }))
      return user
    }

    it('moves the guest and the open order together, without a second table change', async () => {
      const after = { ...seated, tableIds: ['4'] }
      moveGuestTables.mockResolvedValue([])
      getReservation.mockResolvedValue(after)
      const onChanged = vi.fn()
      const user = await change(onChanged)
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      await waitFor(() => expect(onChanged).toHaveBeenCalledWith(after))
      expect(moveGuestTables).toHaveBeenCalledWith('loc-1', 'r1', ['4'])
      expect(updateReservation).not.toHaveBeenCalled()
    })

    it('saves the other changes after the tables, and says when the kitchen got no ticket', async () => {
      moveGuestTables.mockResolvedValue([{ code: 'station_no_printer', text: 'Köket har ingen skrivare.' }])
      updateReservation.mockResolvedValue({ ...seated, tableIds: ['4'], notes: 'Barnstol' })
      const user = await change()
      await user.type(screen.getByLabelText('Meddelande / anteckning'), 'Barnstol')
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      expect(await screen.findByText('Köket har ingen skrivare.')).toBeInTheDocument()
      expect(updateReservation.mock.calls[0][2]).toEqual({ notes: 'Barnstol' })
    })

    it('changes the booking as before with an older backend', async () => {
      moveGuestTables.mockResolvedValue(null)
      updateReservation.mockResolvedValue({ ...seated, tableIds: ['4'] })
      const user = await change()
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      await waitFor(() => expect(updateReservation).toHaveBeenCalled())
      expect(updateReservation.mock.calls[0][2]).toEqual({ tableIds: ['4'] })
    })

    it('shows why the table is taken and goes back to the guest\'s own', async () => {
      const message = 'Bord 4 är upptaget från 20:30. Välj ett annat bord.'
      moveGuestTables.mockRejectedValue(new ApiError(409, 'table_taken', { fromServer: true, details: { error: 'table_taken', message } }))
      const user = await change()
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(await screen.findByRole('button', { name: /^Bord 3, .*valt/ })).toBeInTheDocument()
      expect(updateReservation).not.toHaveBeenCalled()
    })
  })

  it('a booking without e-mail changes table; its details still need one', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([{ startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] }]))
    updateReservation.mockResolvedValue(booking({ status: 'arrived', tableIds: ['3', '4'] }))
    render(<ReservationModal today={TODAY} reservation={booking({ status: 'arrived', seats: 4, customerEmail: undefined })} isOwner={false} onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    const missing = /^En onlinebokning behöver en e-postadress/
    expect(screen.queryByText(missing)).toBeNull()
    await user.type(screen.getByLabelText('Namn'), 'a')
    expect(screen.getByText(missing)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Namn'), '{Backspace}')
    await user.click(await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ }))
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(updateReservation).toHaveBeenCalled())
    expect(updateReservation.mock.calls[0][2]).toEqual({ tableIds: ['3', '4'] })
  })

  it('a seated guest can also take a table that is free only from now', async () => {
    const user = userEvent.setup()
    getAvailability.mockImplementation((_l: string, _d: string, o: { walkIn: unknown }) => Promise.resolve(avail([o.walkIn === true
      ? { startTime: '20:05', endTime: '22:05', layoutVersion: 1, tables: [{ tableId: '5', seats: 4 }] }
      : { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] }])))
    render(<ReservationModal today={TODAY} reservation={booking({ status: 'arrived', seats: 4 })} isOwner={false} onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    expect(await screen.findByRole('button', { name: /^Bord 5, 4 pl, ledigt/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Bord 4, 4 pl, ledigt/ })).toBeInTheDocument()
  })

  it('after midnight the guest from last evening gets the tables that are free now, under today', async () => {
    const user = userEvent.setup()
    getAvailability.mockImplementation((_l: string, day: string, o: { walkIn: unknown }) =>
      day === '2026-10-13' && o.walkIn === true
        ? Promise.resolve(avail([{ startTime: '00:20', endTime: '02:00', layoutVersion: 1, tables: [{ tableId: '5', seats: 4 }] }]))
        : Promise.reject(new ApiError(400, 'date must not be in the past')))
    const late = booking({ status: 'arrived', seats: 4, date: TODAY, startTime: '23:00', endTime: '01:00' })
    render(<ReservationModal today="2026-10-13" reservation={late} isOwner={false} onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    expect(await screen.findByRole('button', { name: /^Bord 5, 4 pl, ledigt/ })).toBeInTheDocument()
  })

  it('a booking that has left cannot move', () => {
    render(<ReservationModal today={TODAY} reservation={booking({ status: 'arrived', leftAt: '2026-10-12T18:00:00Z' })} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Ändra' })).toBeNull()
  })

  it('a table that is taken after midnight names that booking', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '23:00', endTime: '01:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] },
    ]))
    updateReservation.mockRejectedValue(new ApiError(409, 'table_taken', { fromServer: true }))
    const seated = booking({ status: 'arrived', startTime: '23:00', endTime: '01:00' })
    listReservations.mockImplementation(async (_loc: string, day: string) => (day === seated.date
      ? [booking({ reservationId: 'before', startTime: '18:00', endTime: '20:00', tableIds: ['4'] })]
      : [booking({ reservationId: 'next', date: day, startTime: '00:30', endTime: '02:30', tableIds: ['4'] })]))
    render(<ReservationModal today={TODAY} reservation={seated} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.click(await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ }))
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText(/Bordet är upptaget från 00:30\./)).toBeInTheDocument()
  })

  it('a table that is taken names when the next booking starts', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] },
    ]))
    updateReservation.mockRejectedValue(new ApiError(409, 'table_taken', { fromServer: true }))
    listReservations.mockResolvedValue([booking({ reservationId: 'next', startTime: '20:30', endTime: '22:30', tableIds: ['4'] })])
    render(<ReservationModal today={TODAY} reservation={booking({ status: 'arrived' })} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.click(await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ }))
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText(/Bordet är upptaget från 20:30\./)).toBeInTheDocument()
  })

  it.each([
    ['a booking after the visit', { startTime: '21:30', endTime: '23:00' }],
    ['a party that sat there first', { startTime: '18:30', endTime: '20:00' }],
  ])('a taken table never names the time of %s', async (_what, other) => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '4', seats: 4 }] },
    ]))
    updateReservation.mockRejectedValue(new ApiError(409, 'table_taken', { fromServer: true }))
    listReservations.mockResolvedValue([booking({ reservationId: 'other', tableIds: ['4'], ...other })])
    render(<ReservationModal today={TODAY} reservation={booking({ status: 'arrived' })} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.click(await screen.findByRole('button', { name: /^Bord 4, 4 pl, ledigt/ }))
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText(/Någon hann boka bordet\. Välj ett annat bord\./)).toBeInTheDocument()
  })

  it('a drop-in is booked today and the date cannot be changed', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([]))
    render(<NewReservationModal locationId="loc-1" initialDate="2026-10-15" today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    expect(screen.getByLabelText('Datum')).toHaveValue(formatDate('2026-10-15'))
    await user.click(screen.getByRole('radio', { name: 'Drop-in' }))
    expect(screen.getByLabelText('Datum')).toHaveValue(formatDate(TODAY))
    expect(screen.getByLabelText('Datum')).toBeDisabled()
    expect(getAvailability).toHaveBeenLastCalledWith('loc-1', TODAY, { walkIn: true })
  })

  it('a new booking never starts on a past day', () => {
    getAvailability.mockResolvedValue(avail([]))
    render(<NewReservationModal locationId="loc-1" initialDate="2026-10-01" today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    expect(screen.getByLabelText('Datum')).toHaveValue(formatDate(TODAY))
    expect(screen.getByLabelText('Datum')).toHaveAttribute('data-min', TODAY)
  })

  it('a time that went stale is explained in Swedish and the list is fetched again', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '14:00', endTime: '16:00', layoutVersion: 1, tables: [{ tableId: '2', seats: 2 }] },
    ]))
    createManualReservation.mockRejectedValue(new ApiError(400, 'startTime is not a bookable time for this date'))
    render(<NewReservationModal locationId="loc-1" initialDate={TODAY} today={TODAY} onCreated={() => {}} onCancel={() => {}} />)
    await chooseOption(await screen.findByLabelText('Tid'), '14:00')
    await user.click(screen.getByLabelText(/Bord 2/))
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    await user.type(screen.getByRole('textbox', { name: 'Telefon' }), '0701234567')
    const calls = getAvailability.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Boka' }))
    expect(await screen.findByText('Den tiden går inte att boka längre. Välj en annan tid i listan.')).toBeInTheDocument()
    expect(getAvailability.mock.calls.length).toBe(calls + 1)
    expect(screen.getByLabelText('Tid')).toHaveValue('')
  })
})

describe('SlotTablePicker refresh', () => {
  it('drops a chosen time that is no longer offered after the minute refresh', async () => {
    vi.useFakeTimers()
    try {
      getAvailability
        .mockResolvedValueOnce(avail([
          { startTime: '14:00', endTime: '16:00', layoutVersion: 1, tables: [{ tableId: '2', seats: 2 }] },
        ]))
        .mockResolvedValue(avail([
          { startTime: '14:30', endTime: '16:30', layoutVersion: 1, tables: [{ tableId: '2', seats: 2 }] },
        ]))
      const onChange = vi.fn()
      render(
        <SlotTablePicker
          locationId="loc-1"
          date={TODAY}
          startTime="14:00"
          tableIds={['2']}
          partySize={2}
          today={TODAY}
          onChange={onChange}
        />,
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(onChange).not.toHaveBeenCalled()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SLOT_REFRESH_MS)
      })
      expect(onChange).toHaveBeenCalledWith({ date: TODAY, startTime: '', tableIds: [] })
      expect(screen.getByRole('status')).toHaveTextContent('14:00 går inte att boka längre')
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops a table someone else took, keeps the time', async () => {
    vi.useFakeTimers()
    try {
      getAvailability
        .mockResolvedValueOnce(avail([
          { startTime: '14:00', endTime: '16:00', layoutVersion: 1,
            tables: [{ tableId: '2', seats: 2 }, { tableId: '3', seats: 4 }] },
        ]))
        .mockResolvedValue(avail([
          { startTime: '14:00', endTime: '16:00', layoutVersion: 1, tables: [{ tableId: '3', seats: 4 }] },
        ]))
      const onChange = vi.fn()
      render(
        <SlotTablePicker
          locationId="loc-1"
          date={TODAY}
          startTime="14:00"
          tableIds={['2', '3']}
          partySize={2}
          today={TODAY}
          onChange={onChange}
        />,
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SLOT_REFRESH_MS)
      })
      expect(onChange).toHaveBeenCalledWith({ date: TODAY, startTime: '14:00', tableIds: ['3'] })
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps the booking's own time and tables while editing", async () => {
    vi.useFakeTimers()
    try {
      getAvailability.mockResolvedValue(avail([]))
      const onChange = vi.fn()
      render(
        <SlotTablePicker
          locationId="loc-1"
          date={TODAY}
          startTime="13:00"
          tableIds={['4']}
          partySize={2}
          today={TODAY}
          keep={{ date: TODAY, startTime: '13:00', tableIds: ['4'], seats: 4 }}
          onChange={onChange}
        />,
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SLOT_REFRESH_MS)
      })
      expect(onChange).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Tid')).toHaveValue('13:00')
      expect(screen.getByText('Valda bord har 4 platser.')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ReservationModal extend', () => {
  const ruled = (over: Partial<Reservation> = {}) =>
    booking({
      startTime: '18:00',
      endTime: '19:30',
      bookingRule: { durationMinutes: 90, extensionAllowed: true, maxExtensionMinutes: 30 },
      ...over,
    })

  it('extends within the rule', async () => {
    const user = userEvent.setup()
    updateReservation.mockResolvedValue(ruled({ endTime: '20:00' }))
    render(<ReservationModal today={TODAY} reservation={ruled()} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.getByText(/1 tim 30 min · kan förlängas 30 min/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(screen.getByLabelText('Ny sluttid')).toHaveValue(String(20 * 60))
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { endTime: '20:00' }, expect.anything())
  })

  it('never starts on a shorter end for a booking past midnight', async () => {
    const user = userEvent.setup()
    updateReservation.mockResolvedValue(ruled({ startTime: '23:00', endTime: '01:00' }))
    render(<ReservationModal today={TODAY} reservation={ruled({ startTime: '23:00', endTime: '00:30' })} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    // The rule's 30 minutes more, as for any other booking.
    expect(screen.getByLabelText('Ny sluttid')).toHaveValue(String(25 * 60))
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { endTime: '01:00' }, expect.anything())
  })

  it('extends to midnight and past it', async () => {
    const user = userEvent.setup()
    const late = ruled({ startTime: '22:00', endTime: '23:59', bookingRule: { ...ruled().bookingRule!, durationMinutes: 120 } })
    updateReservation.mockResolvedValue({ ...late, endTime: '00:30' })
    render(<ReservationModal today={TODAY} reservation={late} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.getByText(/22:00-00:00 · 2 pers/)).toBeInTheDocument()
    expect(screen.queryByText(/ · nu /)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(screen.getByLabelText('Ny sluttid')).toHaveValue(String(24 * 60 + 30))
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { endTime: '00:30' }, expect.anything())
  })

  it('sends an end at midnight as the server stores it', async () => {
    const user = userEvent.setup()
    updateReservation.mockResolvedValue(ruled())
    render(<ReservationModal today={TODAY} reservation={ruled({ startTime: '22:30', endTime: '00:15' })} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    await chooseOption(screen.getByLabelText('Ny sluttid'), String(24 * 60))
    await user.click(screen.getByRole('button', { name: 'Korta bokningen' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { endTime: '23:59' }, expect.anything())
  })

  it('needs an explicit override beyond the rule', async () => {
    const user = userEvent.setup()
    updateReservation.mockResolvedValue(ruled({ endTime: '20:30' }))
    render(<ReservationModal today={TODAY} reservation={ruled()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    await chooseOption(screen.getByLabelText('Ny sluttid'), String(20 * 60 + 30))
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Kryssa i rutan')
    expect(updateReservation).not.toHaveBeenCalled()
    await user.click(screen.getByLabelText(/Förläng ändå/))
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { endTime: '20:30', overrideRule: true }, expect.anything())
  })

  it('offers the override when the server says a window blocks it', async () => {
    const user = userEvent.setup()
    updateReservation.mockRejectedValueOnce(new ApiError(409, 'window_not_extendable'))
    render(<ReservationModal today={TODAY} reservation={ruled()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('buffé')
    expect(screen.getByLabelText(/Förläng ändå/)).toBeInTheDocument()
  })

  it('shortens a booking', async () => {
    const user = userEvent.setup()
    updateReservation.mockResolvedValue(ruled({ endTime: '19:00' }))
    render(<ReservationModal today={TODAY} reservation={ruled()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Förläng' }))
    await chooseOption(screen.getByLabelText('Ny sluttid'), String(19 * 60))
    await user.click(screen.getByRole('button', { name: 'Korta bokningen' }))
    expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { endTime: '19:00' }, expect.anything())
  })
})

describe('ReservationModal history', () => {
  it('shows a shortened end neutrally', () => {
    render(
      <ReservationModal
        today={TODAY}
        reservation={booking({ history: [{ action: 'shortened', by: 'x', at: '2026-10-12T17:00:00Z', previous: '21:00', endTime: '20:30' }] })}
        isOwner
        onChanged={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/Sluttid ändrad · 21:00 till 20:30/)).toBeInTheDocument()
  })

  it('reads an end at midnight as 00:00', () => {
    const history = [{ action: 'extended', by: 'x', at: '2026-10-12T21:30:00Z', previous: '23:59', endTime: '00:30' }]
    render(<ReservationModal today={TODAY} reservation={booking({ history })} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.getByText(/ · 00:00 till 00:30/)).toBeInTheDocument()
  })

  it('names edited fields in Swedish and hides internal keys', () => {
    const fields = ['bookedFor', 'date', 'endTime', 'endsAt', 'layoutVersion', 'seats', 'startTime', 'tableIds', 'ttl']
    render(
      <ReservationModal
        today={TODAY}
        reservation={booking({ history: [{ action: 'edited', by: 'x', at: '2026-10-12T17:00:00Z', fields }] })}
        isOwner
        onChanged={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/Ändrad · tid, bord/)).toBeInTheDocument()
    expect(screen.queryByText(/bookedFor|layoutVersion|ttl/)).toBeNull()
  })

  it('shows a failed fee in Swedish, never the raw Stripe code', () => {
    const { unmount } = render(
      <ReservationModal
        today={TODAY}
        reservation={booking({
          status: 'no_show_charge_failed',
          payment: { kind: 'no_show', status: 'failed', amount: 25000, error: 'insufficient_funds' },
        })}
        isOwner
        onChanged={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/drogs inte \(för lite pengar på kortet\)/)).toBeInTheDocument()
    expect(screen.queryByText(/insufficient_funds/)).toBeNull()
    unmount()
    const declined = render(
      <ReservationModal
        today={TODAY}
        reservation={booking({
          status: 'no_show_charge_failed',
          payment: { kind: 'no_show', status: 'failed', amount: 25000, error: 'do_not_honor' },
        })}
        isOwner
        onChanged={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/drogs inte \(kortet nekades\)/)).toBeInTheDocument()
    expect(screen.queryByText(/do_not_honor/)).toBeNull()
    declined.unmount()
    render(
      <ReservationModal
        today={TODAY}
        reservation={booking({
          status: 'no_show_charge_failed',
          payment: { kind: 'no_show', status: 'failed', amount: 25000, error: 'processing_error' },
        })}
        isOwner
        onChanged={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.queryByText(/processing_error/)).toBeNull()
  })
})

describe('ReservationModal: waiting for the card', () => {
  const pending = (link: Partial<NonNullable<Reservation['guaranteeLink']>> = {}) =>
    booking({
      status: 'pending',
      source: 'phone',
      timezone: 'Europe/Stockholm',
      pendingExpiresAt: '2026-10-12T16:32:00Z',
      guarantee: { noShowFee: 20000 },
      guaranteeLink: { by: 'booqy', sends: 1, textedAt: '2026-10-12T16:00:00Z', canResend: true, ...link },
    })

  it('shows when the card link was texted and how many times', () => {
    const { unmount } = render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.getByText('Kortlänk')).toBeInTheDocument()
    expect(screen.getByText('Skickad 18:00')).toBeInTheDocument()
    unmount()
    render(<ReservationModal today={TODAY} reservation={pending({ sends: 2 })} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.getByText('Skickad 18:00 · 2 sms')).toBeInTheDocument()
  })

  it('the card link row only shows for a link that went out', () => {
    const { unmount } = render(
      <ReservationModal today={TODAY} reservation={{ ...pending(), status: 'expired' }} isOwner onChanged={() => {}} onClose={() => {}} />,
    )
    expect(screen.queryByText('Kortlänk')).toBeNull()
    unmount()
    const failed = pending()
    failed.history = [{ at: '2026-10-12T16:00:00Z', by: 'staff-sub', action: 'link_failed' }]
    render(<ReservationModal today={TODAY} reservation={failed} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.queryByText('Kortlänk')).toBeNull()
  })

  it('holds until the time the guest was told (the sms says 30 minutes)', () => {
    render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.getByText('Hålls till').nextElementSibling).toHaveTextContent('18:30')
  })

  it('a failed resend says the link was not sent (the booking is untouched) and Försök igen sends again', async () => {
    const user = userEvent.setup()
    resendGuaranteeLink
      .mockRejectedValueOnce(new ApiError(503, 'sms_unavailable', { fromServer: true }))
      .mockResolvedValueOnce(pending({ sends: 2 }))
    const onChanged = vi.fn()
    render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={onChanged} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Skicka länken igen' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Sms kan inte skickas just nu. Felet ligger hos Booqy')
    expect(alert).not.toHaveTextContent('Bokningen sparades inte')
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(resendGuaranteeLink).toHaveBeenCalledTimes(2)
    expect(onChanged).toHaveBeenCalled()
  })

  it('an unknown resend failure names the link, not the booking', async () => {
    const user = userEvent.setup()
    resendGuaranteeLink.mockRejectedValueOnce(new ApiError(500, 'something_new', { fromServer: true }))
    render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Skicka länken igen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Länken skickades inte igen\. Felet ligger hos Booqy/)
  })

  it('Skicka länken igen sends the link again', async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    resendGuaranteeLink.mockResolvedValue(pending({ sends: 2 }))
    render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={onChanged} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Skicka länken igen' }))
    expect(resendGuaranteeLink).toHaveBeenCalledWith('loc-1', 'r1')
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ guaranteeLink: expect.objectContaining({ sends: 2 }) }))
  })

  it('hides Skicka länken igen when the link cannot be sent again', () => {
    render(<ReservationModal today={TODAY} reservation={pending({ canResend: false })} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Skicka länken igen' })).toBeNull()
  })

  it('explains the resend limit and shows the latest booking', async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    const latest = pending({ sends: 3, canResend: false })
    resendGuaranteeLink.mockRejectedValue(new ApiError(409, 'resend_limit', { fromServer: true }))
    getReservation.mockResolvedValue(latest)
    render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={onChanged} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Skicka länken igen' }))
    expect(await screen.findByText('Länken är redan skickad 3 gånger. Kolla numret med gästen, eller avboka och gör en ny bokning.')).toBeInTheDocument()
    expect(getReservation).toHaveBeenCalledWith('loc-1', 'r1')
    expect(onChanged).toHaveBeenCalledWith(latest)
  })

  it('a failed resend that is not a conflict does not reload the booking', async () => {
    const user = userEvent.setup()
    resendGuaranteeLink.mockRejectedValue(new ApiError(502, 'sms_failed', { fromServer: true }))
    render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Skicka länken igen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sms:et med kortlänken kunde inte skickas. Felet ligger hos Booqy')
    expect(getReservation).not.toHaveBeenCalled()
  })

  it('a pending booking can be cancelled without telling the guest', async () => {
    const user = userEvent.setup()
    changeStatus.mockResolvedValue(booking({ status: 'cancelled_by_restaurant' }))
    render(<ReservationModal today={TODAY} reservation={pending()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Avboka' }))
    expect(screen.getByText('Borden släpps. Gästen debiteras inte.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Meddela gästen')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Avboka bordet' }))
    expect(changeStatus).toHaveBeenCalledWith('loc-1', 'r1', 'cancelled', { notifyGuest: false })
  })

  it('names the card link events in the history', async () => {
    const user = userEvent.setup()
    const r = pending({})
    r.history = [
      { at: '2026-10-12T16:00:00Z', by: 'staff-sub', action: 'created', cardSkipped: 'too_soon' },
      { at: '2026-10-12T16:01:00Z', by: 'staff-sub', action: 'link_resent' },
      { at: '2026-10-12T16:02:00Z', by: 'staff-sub', action: 'link_failed' },
      { at: '2026-10-12T16:03:00Z', by: 'staff-sub', action: 'guarantee_waived' },
    ]
    render(<ReservationModal today={TODAY} reservation={r} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByText('Historik'))
    expect(screen.getByText(/Bokad · utan kort \(för nära starttiden\)/)).toBeInTheDocument()
    expect(screen.getByText(/Kortlänk skickad igen/)).toBeInTheDocument()
    expect(screen.getByText(/Sms med kortlänk gick inte iväg, bordet släpptes/)).toBeInTheDocument()
    expect(screen.getByText(/Kortgaranti hoppades över/)).toBeInTheDocument()
  })

  describe('party change', () => {
    const carded = () =>
      booking({
        partySize: 2,
        cardOnFile: true,
        guarantee: { noShowFee: 50000, lateCancelFee: 20000, noShowFeePerPerson: 250, lateCancelFeePerPerson: 100, cancelCutoffHours: 24 },
      })
    const change = (over = {}) => ({
      from: 2, to: 4, noShowFee: 100000, lateCancelFee: 40000, previousNoShowFee: 50000, previousLateCancelFee: 20000,
      currency: 'sek', cancelCutoffHours: 24, cardOnFile: true, cardRequired: false, cardLinkSent: false, cardWaived: false, notified: true, ...over,
    })
    async function setSize(user: ReturnType<typeof userEvent.setup>, n: string) {
      await user.click(screen.getByRole('button', { name: 'Ändra' }))
      await user.clear(screen.getByLabelText('Antal personer'))
      await user.type(screen.getByLabelText('Antal personer'), n)
    }

    it('previews the fee from the stored per person amount, and shows the server numbers after saving', async () => {
      const user = userEvent.setup()
      const onChanged = vi.fn()
      updateReservation.mockResolvedValue({ ...carded(), partySize: 4, partyChange: change() })
      render(<ReservationModal today={TODAY} reservation={carded()} isOwner onChanged={onChanged} onClose={() => {}} />)
      await setSize(user, '4')
      expect(screen.getByText('Avgift vid uteblivet besök: från 500 kr till 1 000 kr')).toBeInTheDocument()
      expect(screen.getByLabelText('Meddela gästen om ändringen')).toBeChecked()
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { partySize: 4, notifyGuest: true }, expect.anything())
      const result = await screen.findByRole('region', { name: 'Säg till gästen' })
      expect(within(result).getByText('4 personer')).toBeInTheDocument()
      expect(within(result).getByText('1 000 kr')).toBeInTheDocument()
      expect(within(result).getByText('400 kr (inom 24 h)')).toBeInTheDocument()
      expect(within(result).getByText('Kort finns på bokningen')).toBeInTheDocument()
      expect(onChanged).toHaveBeenCalled()
      await user.click(within(result).getByRole('button', { name: 'Klart' }))
      expect(screen.queryByRole('region', { name: 'Säg till gästen' })).toBeNull()
    })

    it('offers to skip the card when the party crosses the threshold, says a link goes out, and sends waiveCard', async () => {
      const user = userEvent.setup()
      updateReservation.mockResolvedValue({
        ...booking(), partySize: 4, partyChange: change({ cardOnFile: false, cardWaived: true, noShowFee: 0, lateCancelFee: 0 }),
      })
      render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '4')
      expect(await screen.findByText('Kort krävs: gästen får en kortlänk i sms om det går.')).toBeInTheDocument()
      await user.click(screen.getByLabelText('Meddela gästen om ändringen'))
      expect(screen.getByText(/Kort krävs, men ingen länk skickas/)).toBeInTheDocument()
      await user.click(screen.getByLabelText('Meddela gästen om ändringen'))
      expect(screen.getByText('Avgift när kort finns: 1 000 kr')).toBeInTheDocument()
      await user.click(screen.getByLabelText('Hoppa över kort'))
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { partySize: 4, notifyGuest: true, waiveCard: true }, expect.anything())
      expect(await screen.findByText('Kort hoppades över')).toBeInTheDocument()
    })

    it('does not mention a card below the threshold', async () => {
      const user = userEvent.setup()
      render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '3')
      expect(screen.queryByText(/Kort krävs/)).toBeNull()
      expect(screen.queryByLabelText('Hoppa över kort')).toBeNull()
    })

    it('says the card is missing and that no link was sent (never a failed send), with no resend button', async () => {
      const user = userEvent.setup()
      updateReservation.mockResolvedValue({
        ...booking(), partySize: 4,
        partyChange: change({ cardOnFile: false, cardRequired: true, cardLinkSent: false, notified: false }),
      })
      render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '4')
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      const result = await screen.findByRole('region', { name: 'Säg till gästen' })
      expect(within(result).getByText('Kort saknas, ingen länk skickades')).toBeInTheDocument()
      expect(within(result).getByText('Om gästen uteblir (när kort finns)')).toBeInTheDocument()
      expect(within(result).getByText('Fick inget besked, säg till')).toBeInTheDocument()
      expect(screen.queryByText(/gick inte att skicka/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Skicka länken igen' })).toBeNull()
      expect(resendGuaranteeLink).not.toHaveBeenCalled()
    })

    it('says the card link went out when the server sent it', async () => {
      const user = userEvent.setup()
      updateReservation.mockResolvedValue({
        ...booking(), partySize: 4,
        partyChange: change({ cardOnFile: false, cardRequired: true, cardLinkSent: true }),
      })
      render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '4')
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      const result = await screen.findByRole('region', { name: 'Säg till gästen' })
      expect(within(result).getByText('Kortlänk skickad')).toBeInTheDocument()
    })

    it('says why no card link went out', async () => {
      const user = userEvent.setup()
      updateReservation.mockResolvedValue({
        ...booking(), partySize: 4,
        partyChange: change({ cardOnFile: false, cardRequired: true, cardLinkSent: false, cardLinkSkipped: 'too_soon' }),
      })
      render(<ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '4')
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      const result = await screen.findByRole('region', { name: 'Säg till gästen' })
      expect(within(result).getByText('Ingen kortlänk: för nära starttiden')).toBeInTheDocument()
    })

    it('an open card link is not sent again by a later party change', async () => {
      const user = userEvent.setup()
      const needy = booking({
        partySize: 4,
        cardNeeded: { partySize: 4, noShowFee: 100000, lateCancelFee: 40000 },
        cardLink: { sends: 1, textedAt: '2026-10-12T15:00:00Z', canSend: true },
      })
      render(<ReservationModal today={TODAY} reservation={needy} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '5')
      expect(await screen.findByText('Kort saknas, kortlänken är redan skickad.')).toBeInTheDocument()
    })

    it('a link whose sms surely failed is sent again by a party change (as the server does)', async () => {
      const user = userEvent.setup()
      const needy = booking({
        partySize: 4,
        cardNeeded: { partySize: 4, noShowFee: 100000, lateCancelFee: 40000 },
        cardLink: { sends: 1, textedAt: '2026-10-12T15:00:00Z', smsFailed: true, canSend: true },
      })
      render(<ReservationModal today={TODAY} reservation={needy} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '5')
      expect(await screen.findByText('Kort krävs: gästen får en kortlänk i sms om det går.')).toBeInTheDocument()
      expect(screen.queryByText(/redan skickad/)).toBeNull()
    })

    it('a party change with a new time gets a new link, not the old one', async () => {
      const user = userEvent.setup()
      getAvailability.mockResolvedValue(avail([
        { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '3', seats: 4 }] },
        { startTime: '20:00', endTime: '22:00', layoutVersion: 1, tables: [{ tableId: '3', seats: 4 }] },
      ]))
      const needy = booking({
        partySize: 4,
        cardNeeded: { partySize: 4, noShowFee: 100000, lateCancelFee: 40000 },
        cardLink: { sends: 1, textedAt: '2026-10-12T15:00:00Z', canSend: true },
      })
      render(<ReservationModal today={TODAY} reservation={needy} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '5')
      expect(await screen.findByText('Kort saknas, kortlänken är redan skickad.')).toBeInTheDocument()
      await chooseOption(await screen.findByLabelText('Tid'), '20:00')
      expect(await screen.findByText('Kort krävs: gästen får en kortlänk i sms om det går.')).toBeInTheDocument()
    })

    it('shows that the guest was told, from the server answer', async () => {
      const user = userEvent.setup()
      updateReservation.mockResolvedValue({ ...carded(), partySize: 4, partyChange: change() })
      render(<ReservationModal today={TODAY} reservation={carded()} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '4')
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      expect(await screen.findByText('Har fått besked')).toBeInTheDocument()
    })

    it('asks for no card and offers no notice for an arrived guest or a walk-in', async () => {
      const user = userEvent.setup()
      const { unmount } = render(
        <ReservationModal today={TODAY} reservation={booking({ status: 'arrived', seats: 4 })} isOwner onChanged={() => {}} onClose={() => {}} />,
      )
      await setSize(user, '4')
      expect(screen.queryByText(/Kort krävs/)).toBeNull()
      expect(screen.queryByLabelText('Hoppa över kort')).toBeNull()
      expect(screen.queryByLabelText('Meddela gästen om ändringen')).toBeNull()
      unmount()
      render(<ReservationModal today={TODAY} reservation={booking({ source: 'walk_in' })} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '4')
      expect(screen.queryByText(/Kort krävs/)).toBeNull()
      expect(screen.queryByLabelText('Hoppa över kort')).toBeNull()
    })

    it('shows the missing card on the booking, previews from the stored amount and can skip it', async () => {
      const user = userEvent.setup()
      const needy = booking({
        partySize: 4,
        cardNeeded: { partySize: 4, noShowFee: 100000, lateCancelFee: 40000, noShowFeePerPerson: 250, lateCancelFeePerPerson: 100 },
      })
      updateReservation.mockResolvedValue({ ...needy, cardNeeded: undefined })
      const onChanged = vi.fn()
      const { unmount } = render(<ReservationModal today={TODAY} reservation={needy} isOwner onChanged={onChanged} onClose={() => {}} />)
      expect(screen.getByText(/Kort saknas · 1 000 kr/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Hoppa över' }))
      expect(updateReservation).toHaveBeenCalledWith('loc-1', 'r1', { waiveCard: true }, expect.anything())
      unmount()
      render(<ReservationModal today={TODAY} reservation={needy} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '6')
      expect(await screen.findByText('Avgift när kort finns: från 1 000 kr till 1 500 kr')).toBeInTheDocument()
    })

    it('turns Spara off while the chosen tables do not seat the new party', async () => {
      const user = userEvent.setup()
      getAvailability.mockResolvedValue(avail([{ startTime: '19:00', endTime: '21:00', tables: [{ tableId: '2', seats: 2 }, { tableId: '4', seats: 4 }] }]))
      render(<ReservationModal today={TODAY} reservation={booking({ tableIds: ['2'], seats: 2 })} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '3')
      expect(await screen.findByText('Valda bord har 2 platser - sällskapet är 3.')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      expect(updateReservation).not.toHaveBeenCalled()
      await user.clear(screen.getByLabelText('Antal personer'))
      await user.type(screen.getByLabelText('Antal personer'), '2')
      expect(screen.queryByText(/Valda bord har 2 platser - sällskapet/)).toBeNull()
    })

    it('explains charge_started in Swedish', async () => {
      const user = userEvent.setup()
      updateReservation.mockRejectedValue(new ApiError(409, 'charge_started', { fromServer: true }))
      render(<ReservationModal today={TODAY} reservation={carded()} isOwner onChanged={() => {}} onClose={() => {}} />)
      await setSize(user, '4')
      await user.click(screen.getByRole('button', { name: 'Spara' }))
      expect(await screen.findByText(/Avgiften för den här bokningen har redan börjat dras/)).toBeInTheDocument()
    })
  })
})

describe('card link on a booking that grew past the threshold', () => {
  async function pickTable3(user: ReturnType<typeof userEvent.setup>) {
    const map = screen.getByRole('group', { name: 'Bordskarta' })
    const table = within(map).queryByRole('button', { name: /Bord 3, 4 pl, ledigt/ })
    if (table && !table.getAttribute('aria-pressed')?.includes('true')) await user.click(table)
  }

  const needy = (over: Partial<Reservation> = {}) =>
    booking({
      partySize: 4,
      timezone: 'Europe/Stockholm',
      cardNeeded: { partySize: 4, noShowFee: 100000, lateCancelFee: 40000 },
      cardLink: { sends: 1, textedAt: '2026-10-12T15:05:00Z', canSend: true },
      ...over,
    })

  it('shows when the link went out and sends a new one', async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    const next = needy({ cardLink: { sends: 2, textedAt: '2026-10-12T15:20:00Z', canSend: true }, cardLinkSent: true })
    sendCardLink.mockResolvedValue(next)
    render(<ReservationModal today={TODAY} reservation={needy()} isOwner onChanged={onChanged} onClose={() => {}} />)
    expect(screen.getByText('Kortlänk')).toBeInTheDocument()
    expect(screen.getByText('Skickad 17:05')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Skicka länk' }))
    expect(sendCardLink).toHaveBeenCalledWith('loc-1', 'r1', expect.objectContaining({ reservationId: 'r1' }))
    expect(onChanged).toHaveBeenCalledWith(next)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a new time on a booking waiting for the card says a new link goes out, and shows the answer', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '3', seats: 4 }] },
      { startTime: '20:00', endTime: '22:00', layoutVersion: 1, tables: [{ tableId: '3', seats: 4 }] },
    ]))
    updateReservation.mockResolvedValueOnce({ ...needy({ startTime: '20:00' }), cardLinkSent: true })
    render(<ReservationModal today={TODAY} reservation={needy()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await chooseOption(await screen.findByLabelText('Tid'), '20:00')
    expect(await screen.findByText('Ny tid: gästen får en ny kortlänk i sms om det går.')).toBeInTheDocument()
    await user.click(screen.getByLabelText(/Meddela gästen om den nya tiden/))
    expect(screen.getByText('Ny tid: kortlänken stängs, ingen ny skickas.')).toBeInTheDocument()
    await user.click(screen.getByLabelText(/Meddela gästen om den nya tiden/))
    await pickTable3(user)
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText('Ny kortlänk skickad')).toBeInTheDocument()
  })

  it('a new time that sent no new link says why', async () => {
    const user = userEvent.setup()
    getAvailability.mockResolvedValue(avail([
      { startTime: '19:00', endTime: '21:00', layoutVersion: 1, tables: [{ tableId: '3', seats: 4 }] },
      { startTime: '20:00', endTime: '22:00', layoutVersion: 1, tables: [{ tableId: '3', seats: 4 }] },
    ]))
    updateReservation.mockResolvedValueOnce({ ...needy({ startTime: '20:00', cardLink: undefined }), cardLinkSent: false, cardLinkSkipped: 'too_soon' })
    render(<ReservationModal today={TODAY} reservation={needy()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await chooseOption(await screen.findByLabelText('Tid'), '20:00')
    await pickTable3(user)
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByText('Ingen kortlänk: för nära starttiden')).toBeInTheDocument()
  })

  it('an unconfirmed sms, an expired page and an unconfirmed resend are told apart', async () => {
    const user = userEvent.setup()
    const { unmount } = render(
      <ReservationModal today={TODAY} reservation={needy({ cardLink: { sends: 1, textedAt: '2026-10-12T15:05:00Z', smsUnconfirmed: true, canSend: true } })} isOwner onChanged={() => {}} onClose={() => {}} />,
    )
    expect(screen.getByText('Sms:et bekräftades inte')).toBeInTheDocument()
    unmount()
    sendCardLink.mockResolvedValue({ ...needy(), cardLinkSent: false, cardLinkSkipped: 'sms_unconfirmed' })
    render(
      <ReservationModal today={TODAY} reservation={needy({ cardLink: { sends: 1, textedAt: '2020-01-01T10:00:00Z', expiresAt: '2020-01-01T12:00:00Z', canSend: true } })} isOwner onChanged={() => {}} onClose={() => {}} />,
    )
    expect(screen.getByText('Länken har gått ut')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Skicka länk' }))
    expect(await screen.findByText(/Kortlänken kan ha gått iväg/)).toBeInTheDocument()
  })

  it('says why when the server sent no link', async () => {
    const user = userEvent.setup()
    sendCardLink.mockResolvedValue({ ...needy(), cardLinkSent: false, cardLinkSkipped: 'limit' })
    render(<ReservationModal today={TODAY} reservation={needy()} isOwner onChanged={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Skicka länk' }))
    expect(await screen.findByText(/Ingen kortlänk: redan skickad 3 gånger/)).toBeInTheDocument()
  })

  it('a first link when none went out, none when the server says it cannot, or the card is in', () => {
    const { unmount } = render(
      <ReservationModal today={TODAY} reservation={needy({ cardLink: undefined })} isOwner onChanged={() => {}} onClose={() => {}} />,
    )
    expect(screen.getByRole('button', { name: 'Skicka länk' })).toBeInTheDocument()
    unmount()
    const blocked = render(
      <ReservationModal today={TODAY} reservation={needy({ cardLink: { sends: 3, textedAt: '2026-10-12T15:05:00Z', canSend: false } })} isOwner onChanged={() => {}} onClose={() => {}} />,
    )
    expect(screen.queryByRole('button', { name: 'Skicka länk' })).toBeNull()
    expect(screen.getByText('Skickad 17:05 · 3 sms')).toBeInTheDocument()
    blocked.unmount()
    render(<ReservationModal today={TODAY} reservation={booking({ partySize: 4, cardOnFile: true })} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Skicka länk' })).toBeNull()
  })

  it('a 409 shows the error and fetches the latest booking', async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    sendCardLink.mockRejectedValue(new ApiError(409, 'no_card_needed', { fromServer: true }))
    getReservation.mockResolvedValue(needy({ cardNeeded: undefined }))
    render(<ReservationModal today={TODAY} reservation={needy()} isOwner onChanged={onChanged} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Skicka länk' }))
    expect(await screen.findByText(/Bokningen behöver inget kort längre/)).toBeInTheDocument()
    expect(getReservation).toHaveBeenCalledWith('loc-1', 'r1')
    expect(onChanged).toHaveBeenCalled()
  })
})

describe('guest self-change', () => {
  const changed = (history: Reservation['history']) =>
    booking({ partySize: 4, startTime: '19:00', timezone: 'Europe/Stockholm', updatedBy: 'guest', history })

  it('shows who changed it and from what, in the details and the history', async () => {
    const user = userEvent.setup()
    const r = changed([
      { at: '2026-10-10T10:00:00Z', by: 'guest', action: 'created', status: 'reserved' },
      {
        at: '2026-10-11T08:30:00Z', by: 'guest', action: 'guest_changed',
        previousDate: '2026-10-12', previousStartTime: '18:00', previousPartySize: 2, date: '2026-10-12', startTime: '19:00', partySize: 4,
      },
    ])
    render(<ReservationModal today={TODAY} reservation={r} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.getByText('Ändrad')).toBeInTheDocument()
    expect(screen.getByText(/^Av gästen .* · tidigare 2 pers, 18:00$/)).toBeInTheDocument()
    await user.click(screen.getByText('Historik'))
    expect(screen.getByText(/Ändrad av gästen · tidigare 2 pers, 18:00/)).toBeInTheDocument()
  })

  it('a later staff edit takes over', () => {
    const r = changed([
      { at: '2026-10-11T08:30:00Z', by: 'guest', action: 'guest_changed', previousPartySize: 2, partySize: 4 },
      { at: '2026-10-11T09:00:00Z', by: 'staff-1', action: 'edited', fields: ['notes'] },
    ])
    render(<ReservationModal today={TODAY} reservation={r} isOwner onChanged={() => {}} onClose={() => {}} />)
    expect(screen.queryByText('Ändrad')).toBeNull()
  })
})

describe('ReservationModal, Har gått', () => {
  const now = new Date()
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now)
  const seated = booking({ status: 'arrived', date: today, startTime: '00:00', endTime: '23:59' })
  const show = (leaveVia: 'orders' | 'bookings' | null, onChanged = vi.fn()) =>
    render(<MemoryRouter><ReservationModal today={today} reservation={seated} isOwner={false} leaveVia={leaveVia}
      onChanged={onChanged} onClose={() => {}} /></MemoryRouter>)

  it('goes through the table orders where the restaurant takes them', async () => {
    const onChanged = vi.fn()
    const left = { ...seated, leftAt: now.toISOString() }
    setGuestLeft.mockResolvedValue({ left: true })
    getReservation.mockResolvedValue(left)
    show('orders', onChanged)
    await userEvent.click(screen.getByRole('button', { name: 'Har gått' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(left))
    expect(setGuestLeft).toHaveBeenCalledWith('loc-1', 'r1', true)
    expect(changeStatus).not.toHaveBeenCalled()
  })

  it('says why when an order is still open', async () => {
    setGuestLeft.mockRejectedValue(new ApiError(409, 'guest_has_open_order', { code: 'guest_has_open_order', fromServer: true }))
    show('orders')
    await userEvent.click(screen.getByRole('button', { name: 'Har gått' }))
    expect(await screen.findByText('Gästen har en öppen beställning. Stäng den först.')).toBeInTheDocument()
  })

  it('uses the booking without table orders, and is hidden without access to them', async () => {
    changeStatus.mockResolvedValue({ ...seated, leftAt: now.toISOString() })
    const first = show('bookings')
    await userEvent.click(screen.getByRole('button', { name: 'Har gått' }))
    await waitFor(() => expect(changeStatus.mock.calls[0]?.[2]).toBe('left'))
    first.unmount()
    show(null)
    expect(screen.queryByRole('button', { name: 'Har gått' })).toBeNull()
  })

  it('offers the undo only until two hours after the end, with Swedish history', () => {
    const gone = (endsAt: string) => booking({
      status: 'arrived', date: today, startTime: '00:00', endTime: '23:59', endsAt, leftAt: now.toISOString(),
      history: [{ at: now.toISOString(), by: 'x', action: 'left' }],
    })
    const view = (endsAt: string) => render(<MemoryRouter><ReservationModal today={today} reservation={gone(endsAt)}
      isOwner={false} onChanged={() => {}} onClose={() => {}} /></MemoryRouter>)
    const soon = view(new Date(now.getTime() - 60 * 60_000).toISOString())
    expect(screen.getByRole('button', { name: 'Ångra, gästen är kvar' })).toBeInTheDocument()
    expect(screen.queryByText(/\bleft\b/)).toBeNull()
    soon.unmount()
    view(new Date(now.getTime() - 3 * 60 * 60_000).toISOString())
    expect(screen.queryByRole('button', { name: 'Ångra, gästen är kvar' })).toBeNull()
  })
})

describe('ReservationModal closing', () => {
  function Harness({ onClose = () => {} }: { onClose?: () => void }) {
    const [open, setOpen] = useState(false)
    return (
      <MemoryRouter>
        <button type="button" onClick={() => setOpen(true)}>Öppna</button>
        {open && (
          <ReservationModal
            today={TODAY}
            reservation={booking()}
            isOwner
            onChanged={() => {}}
            onClose={() => {
              onClose()
              setOpen(false)
            }}
          />
        )}
      </MemoryRouter>
    )
  }

  it('moves focus into the booking, closes on Stäng and gives focus back to the opener', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Öppna' })
    await user.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Bokning' })
    expect(dialog).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: 'Stäng' }))
    expect(screen.queryByRole('dialog', { name: 'Bokning' })).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('closes on Escape, but Escape in a panel only goes back to the booking', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Öppna' }))
    await user.click(screen.getByRole('button', { name: 'Avboka' }))
    expect(screen.queryByRole('button', { name: 'Anlänt' })).toBeNull()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'Bokning' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anlänt' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Bokning' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Öppna' })).toHaveFocus()
  })

  it('keeps the content until the exit animation is done', async () => {
    const real = window.getComputedStyle
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const cs = real(el, pseudo)
      if (!(el instanceof Element) || !el.classList.contains('booking-modal') || !el.closest('.is-closing')) return cs
      return new Proxy(cs, { get: (t, k) => (k === 'transitionDuration' ? '0.2s' : k === 'transitionDelay' ? '0s' : Reflect.get(t, k)) })
    })
    try {
      const onClose = vi.fn()
      render(<Harness onClose={onClose} />)
      await userEvent.click(screen.getByRole('button', { name: 'Öppna' }))
      vi.useFakeTimers()
      act(() => screen.getByRole('button', { name: 'Stäng' }).click())
      expect(document.querySelector('.modal-overlay.is-closing')).not.toBeNull()
      expect(onClose).not.toHaveBeenCalled()
      act(() => {
        vi.advanceTimersByTime(250)
      })
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog', { name: 'Bokning' })).toBeNull()
    } finally {
      vi.useRealTimers()
      spy.mockRestore()
    }
  })
})

describe('closing the booking with something unsaved', () => {
  it('asks first, and keeps what was typed when staying', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    getAvailability.mockResolvedValue(avail([]))
    render(
      <MemoryRouter>
        <ReservationModal today={TODAY} reservation={booking()} isOwner onChanged={() => {}} onClose={onClose} />
        <LeaveGuard />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.type(screen.getByLabelText('Namn'), ' Ny')
    const typed = (screen.getByLabelText('Namn') as HTMLInputElement).value
    await user.click(screen.getByRole('button', { name: 'Stäng' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stanna kvar' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Namn')).toHaveValue(typed)
    await user.click(screen.getByRole('button', { name: 'Stäng' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Lämna utan att spara' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})
