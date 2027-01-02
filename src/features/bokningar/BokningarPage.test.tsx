import { readFileSync } from 'node:fs'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BokningarPage from './BokningarPage'
import { addDays, dayLabel, todayIn } from './bookingsApi'
import { ApiError } from '../../shared/api'
import { refreshNow } from '../../shared/live'
import type { Reservation } from './bookingsApi'
import { clearVersionLabelsCache } from '../../shared/bookingTables'

const listReservations = vi.fn()
const changeStatus = vi.fn()
const getReservation = vi.fn()
vi.mock('./bookingsApi', async (orig) => ({
  ...(await orig<typeof import('./bookingsApi')>()),
  listReservations: (...a: unknown[]) => listReservations(...a),
  changeStatus: (...a: unknown[]) => changeStatus(...a),
  getReservation: (...a: unknown[]) => getReservation(...a),
}))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => true,
}))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}))
// Dagens ritning (GET /layout/active); null = inte hämtad, som när den inte går att nå.
let activeLabels: Map<string, string> | null = null
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: activeLabels, error: false }),
}))
const loadVersionPlans = vi.fn()
vi.mock('../layout-editor/activeLayout', async (orig) => ({
  ...(await orig<typeof import('../layout-editor/activeLayout')>()),
  loadVersionPlans: (...a: unknown[]) => loadVersionPlans(...a),
}))
const location = { locationId: 'loc-1', name: 'Roma', timezone: 'Europe/Stockholm' }
let tenantLocationId: string | null = 'loc-1'
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant: { role: 'owner_user', locations: [location] }, locationId: tenantLocationId, status: 'ready' }),
  currentLocation: () => location,
}))

function booking(over: Partial<Reservation> = {}): Reservation {
  return {
    reservationId: 'r1',
    locationId: 'loc-1',
    date: todayIn('Europe/Stockholm'),
    startTime: '19:00',
    endTime: '21:00',
    tableIds: ['3'],
    partySize: 2,
    status: 'reserved',
    customerName: 'Lamo',
    source: 'phone',
    ...over,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

beforeEach(() => {
  // Dagtid: före 06:00 hämtar sidan också gårdagen, och testerna räknar hämtningarna.
  vi.setSystemTime(new Date(`${todayIn('Europe/Stockholm')}T10:00:00Z`))
  tenantLocationId = 'loc-1'
  activeLabels = null
  loadVersionPlans.mockReset()
  clearVersionLabelsCache()
  listReservations.mockReset()
  changeStatus.mockReset()
  getReservation.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

function renderCreated(created: Reservation) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/bokningar', state: { created } }]}>
      <BokningarPage />
    </MemoryRouter>,
  )
}

describe('BokningarPage', () => {
  it('marks a booking the guest changed and a card link that went out', async () => {
    listReservations.mockResolvedValue([
      booking({ history: [{ at: '2026-10-11T08:30:00Z', by: 'guest', action: 'guest_changed', previousPartySize: 2, partySize: 4 }] }),
      booking({
        reservationId: 'r2', customerName: 'Sara', startTime: '20:00', partySize: 6,
        cardNeeded: { partySize: 6, noShowFee: 150000, lateCancelFee: 60000 },
        cardLink: { sends: 1, textedAt: '2026-10-11T08:30:00Z', canSend: true },
      }),
      booking({ reservationId: 'r3', customerName: 'Nils', startTime: '21:00', partySize: 6, cardNeeded: { partySize: 6, noShowFee: 150000, lateCancelFee: 60000 } }),
    ])
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    expect(await screen.findByText('Ändrad av gästen')).toBeInTheDocument()
    expect(screen.getByText('Kort saknas · länk skickad')).toBeInTheDocument()
    expect(screen.getByText('Kort saknas')).toBeInTheDocument()
  })

  it('keeps Visa avbokade on its own line at the left, by a rule that matches it', async () => {
    listReservations.mockResolvedValue([booking(), booking({ reservationId: 'r2', status: 'cancelled_no_charge' })])
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    const link = await screen.findByRole('button', { name: 'Visa avbokade (1)' })
    const css = readFileSync('src/features/bokningar/bokningar.css', 'utf8')
    const selector = /\n([^\n{}]*\.link-btn) \{\s*align-self:\s*flex-start;\s*margin-top:\s*12px/.exec(css)![1]
    expect(link.matches(selector)).toBe(true)
  })

  it("names a booking's tables in its own layout version, like the email", async () => {
    // Dagens ritning numrerar bordet 5; bokningen gäller version 2 där det är 6.
    activeLabels = new Map([['8ed5290e-t', '5']])
    listReservations.mockResolvedValue([booking({ tableIds: ['8ed5290e-t'], tableLabels: ['6'], layoutVersion: 2 })])
    const { container } = render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    expect(await screen.findByRole('link', { name: 'Bord 6, visa i bordskartan' })).toBeInTheDocument()
    expect(screen.queryByText('Bord 5')).toBeNull()
    expect(container.textContent).not.toContain('8ed5290e')
    expect(loadVersionPlans).not.toHaveBeenCalled()
  })

  it("looks up an older booking's table in its version before calling it removed", async () => {
    activeLabels = new Map([['t-a', '1']])
    loadVersionPlans.mockResolvedValue({ current: 1, plans: new Map([[2, { floors: [], labels: new Map([['t-new', '8']]) }]]) })
    listReservations.mockResolvedValue([booking({ tableIds: ['t-new'], layoutVersion: 2 })])
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    expect(await screen.findByRole('link', { name: 'Bord 8, visa i bordskartan' })).toBeInTheDocument()
    expect(screen.queryByText('Borttaget bord')).toBeNull()
    expect(loadVersionPlans).toHaveBeenCalledWith('loc-1')
  })

  it('shows the shared no-location card when the restaurant has no location', () => {
    tenantLocationId = null
    render(
      <MemoryRouter>
        <BokningarPage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Ingen plats än' })).toBeInTheDocument()
    expect(listReservations).not.toHaveBeenCalled()
  })

  it("never shows another day's bookings under the wrong heading", async () => {
    const user = userEvent.setup()
    const first = deferred<Reservation[]>()
    const second = deferred<Reservation[]>()
    listReservations.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)

    await act(async () => first.resolve([booking({ customerName: 'Anna' })]))
    expect(await screen.findByText('Anna')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Nästa dag' }))
    expect(screen.queryByText('Anna')).toBeNull()
    expect(screen.getAllByText('…').length).toBeGreaterThan(0)

    await act(async () => second.resolve([booking({ reservationId: 'r2', customerName: 'Bertil' })]))
    expect(await screen.findByText('Bertil')).toBeInTheDocument()
    expect(listReservations.mock.calls[1][1]).not.toBe(listReservations.mock.calls[0][1])
  })

  it('ignores a slow answer for a day you already left', async () => {
    const user = userEvent.setup()
    const slow = deferred<Reservation[]>()
    const fast = deferred<Reservation[]>()
    listReservations.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise)
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)

    await user.click(screen.getByRole('button', { name: 'Nästa dag' }))
    await act(async () => fast.resolve([booking({ reservationId: 'r2', customerName: 'Bertil' })]))
    expect(await screen.findByText('Bertil')).toBeInTheDocument()

    await act(async () => slow.resolve([booking({ customerName: 'Anna' })]))
    expect(screen.getByText('Bertil')).toBeInTheDocument()
    expect(screen.queryByText('Anna')).toBeNull()
  })

  it('a refresh that started before a change does not undo it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const refresh = deferred<Reservation[]>()
    // After the old refresh, the save's own refetch runs (it is queued, not dropped) and sees the change.
    listReservations.mockResolvedValueOnce([booking()]).mockReturnValueOnce(refresh.promise)
      .mockResolvedValue([booking({ status: 'arrived' })])
    changeStatus.mockResolvedValue(booking({ status: 'arrived' }))
    const { container } = render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    const row = () => container.querySelector('.bookings-table tbody tr.booking-row') as HTMLElement

    expect(await screen.findByText('Lamo')).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(listReservations).toHaveBeenCalledTimes(2)

    await user.click(row())
    await user.click(screen.getByRole('button', { name: 'Anlänt' }))
    expect(within(row()).getByText('Anlänt')).toBeInTheDocument()

    await act(async () => refresh.resolve([booking()]))
    expect(within(row()).getByText('Anlänt')).toBeInTheDocument()
    expect(listReservations).toHaveBeenCalledTimes(3)
  })

  it('keeps the list quietly when a live refresh fails, and picks up changes on the next one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    listReservations
      .mockResolvedValueOnce([booking()])
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue([booking(), booking({ reservationId: 'r2', customerName: 'Nadia', startTime: '20:00' })])
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    expect(await screen.findByText('Lamo')).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(15_000)
    })
    expect(listReservations).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Lamo')).toBeInTheDocument()
    // Efter ett fel väntar nästa hämtning längre (30 s), sedan kommer den nya bokningen av sig själv.
    await act(async () => {
      vi.advanceTimersByTime(15_000)
    })
    expect(listReservations).toHaveBeenCalledTimes(2)
    await act(async () => {
      vi.advanceTimersByTime(30_000)
    })
    expect(await screen.findByText('Nadia')).toBeInTheDocument()
  })

  it('Ny bokning opens the table map page on the chosen day', async () => {
    const user = userEvent.setup()
    listReservations.mockResolvedValue([])
    const today = todayIn('Europe/Stockholm')
    function Where() {
      const l = useLocation()
      return <p>at {l.pathname + l.search}</p>
    }
    render(
      <MemoryRouter initialEntries={['/bokningar']}>
        <Routes>
          <Route path="/bokningar" element={<BokningarPage />} />
          <Route path="/bokningar/ny" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Ny bokning' }))
    expect(await screen.findByText(`at /bokningar/ny?datum=${today}`)).toBeInTheDocument()
  })

  it('a booking just made on Ny bokning shows on its day, marked', async () => {
    const day = '2026-12-01'
    listReservations.mockResolvedValue([booking({ reservationId: 'r9', date: day, customerName: 'Cecilia' })])
    renderCreated(booking({ reservationId: 'r9', date: day, customerName: 'Cecilia' }))
    expect(await screen.findByText('Cecilia')).toBeInTheDocument()
    expect(listReservations).toHaveBeenLastCalledWith(expect.anything(), day)
    expect(screen.getByText('Bokningen är sparad')).toBeInTheDocument()
  })

  it('a booking waiting for the card shows until when it is held, in the list and after creating it', async () => {
    const today = todayIn('Europe/Stockholm')
    const pending = booking({
      reservationId: 'r7',
      date: today,
      customerName: 'Nora',
      partySize: 6,
      startTime: '20:00',
      status: 'pending',
      timezone: 'Europe/Stockholm',
      pendingExpiresAt: '2026-10-12T16:32:00Z',
      guaranteeLink: { by: 'booqy', sends: 1, textedAt: '2026-10-12T16:00:00Z', canResend: true },
    })
    // Utan kortlänk (kortsteget på sajten): hela hållningen.
    const online = booking({
      reservationId: 'r9',
      date: today,
      customerName: 'Olle',
      startTime: '21:00',
      status: 'pending',
      timezone: 'Europe/Stockholm',
      pendingExpiresAt: '2026-10-12T16:47:00Z',
    })
    listReservations.mockResolvedValue([pending, online])
    renderCreated(pending)
    expect(await screen.findByText('Nora')).toBeInTheDocument()
    expect(screen.getAllByText('Väntar på kort')).toHaveLength(2)
    // Gästen fick 30 minuter i sms:et; bokningen hålls 2 minuter till.
    expect(screen.getByText('hålls till 18:30')).toBeInTheDocument()
    expect(screen.getByText('hålls till 18:47')).toBeInTheDocument()

    const status = await screen.findByText('Kortlänk skickad')
    expect(status.closest('.peak')).toHaveTextContent(/20:00 · 6 pers · hålls till 18:30$/)
  })

  it('a booking that skipped the card for the start time says so', async () => {
    listReservations.mockResolvedValue([])
    renderCreated(booking({ reservationId: 'r8', guaranteeSkipped: 'too_soon' }))
    expect(await screen.findByText('Bokad utan kort (för nära starttiden)')).toBeInTheDocument()
  })

  it('searches by name, phone or table, tolerant of case and accents, in time order', async () => {
    const user = userEvent.setup()
    activeLabels = new Map([['t-7', '7'], ['t-2', '2']])
    listReservations.mockResolvedValue([
      booking({ reservationId: 'r2', customerName: 'Bo Ek', startTime: '20:00', tableIds: ['t-2'], customerPhone: '+46701234567' }),
      booking({ reservationId: 'r1', customerName: 'Åsa Öberg', startTime: '18:00', tableIds: ['t-7'] }),
    ])
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    await screen.findByText('Bo Ek')
    const names = () => screen.getAllByRole('row').filter((r) => r.classList.contains('booking-row')).map((r) => r.querySelector('.bk-guest .cell-strong')?.textContent ?? r.textContent)
    expect(names()).toEqual(['Åsa Öberg', 'Bo Ek'])
    const search = screen.getByRole('searchbox', { name: 'Sök namn, telefon, tid eller bord' })
    await user.type(search, 'asa ob')
    expect(names()).toEqual(['Åsa Öberg'])
    await user.clear(search)
    await user.type(search, '070-123')
    expect(names()).toEqual(['Bo Ek'])
    await user.clear(search)
    await user.type(search, 'bord 7')
    expect(names()).toEqual(['Åsa Öberg'])
    await user.clear(search)
    await user.type(search, 'zzz')
    expect(screen.getByText('Ingen bokning matchar.')).toBeInTheDocument()
  })

  it('marks arrived from the row and then goes straight to that guest order, without opening the booking', async () => {
    const user = userEvent.setup()
    listReservations.mockResolvedValue([booking({ tableIds: ['t-7'] })])
    changeStatus.mockResolvedValue(booking({ tableIds: ['t-7'], status: 'arrived' }))
    render(
      <MemoryRouter initialEntries={['/bokningar']}>
        <BokningarPage />
        <Where />
      </MemoryRouter>,
    )
    await user.click(await screen.findByRole('button', { name: 'Anlänt: Lamo 19:00' }))
    expect(changeStatus).toHaveBeenCalledWith('loc-1', 'r1', 'arrived')
    expect(screen.queryByRole('dialog')).toBeNull()
    const take = await screen.findByRole('button', { name: 'Ta beställning: Lamo 19:00' })
    await new Promise((r) => setTimeout(r, 750))
    await user.click(take)
    expect(screen.getByTestId('at')).toHaveTextContent('/bestallningar/bord/ny?bord=t-7&bokning=r1')
  })

  it('Drop-in opens a new booking with drop-in chosen', async () => {
    const user = userEvent.setup()
    listReservations.mockResolvedValue([])
    render(
      <MemoryRouter initialEntries={['/bokningar']}>
        <BokningarPage />
        <Where />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Drop-in' }))
    expect(screen.getByTestId('at')).toHaveTextContent('/bokningar/ny?typ=dropin')
  })
})

function Where() {
  const l = useLocation()
  return <output data-testid="at">{l.pathname}{l.search}</output>
}

describe('BokningarPage, the open booking leaves the list', () => {
  const tomorrow = addDays(todayIn('Europe/Stockholm'), 1)
  const refresh = () => act(async () => void refreshNow())

  async function openAndType(user: ReturnType<typeof userEvent.setup>) {
    listReservations.mockResolvedValueOnce([booking()]).mockResolvedValue([])
    const view = render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    await user.click(await screen.findByText('Lamo'))
    await user.click(screen.getByRole('button', { name: 'Ändra' }))
    await user.type(screen.getByLabelText('Meddelande / anteckning'), 'Fönsterbord')
    return view
  }

  it('keeps the dialog and the typed text, and shows where a moved booking went, with one fetch', async () => {
    const user = userEvent.setup()
    getReservation.mockResolvedValue(booking({ date: tomorrow, startTime: '20:00' }))
    await openAndType(user)
    await refresh()
    const dialog = screen.getByRole('dialog', { name: 'Bokning' })
    expect(await within(dialog).findByText(`${dayLabel(tomorrow)} 20:00`)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Meddelande / anteckning')).toHaveValue('Fönsterbord')
    await refresh()
    await refresh()
    expect(getReservation).toHaveBeenCalledTimes(1)
    expect(getReservation).toHaveBeenCalledWith('loc-1', 'r1')
  })

  it('says a removed booking no longer exists and keeps the typed text', async () => {
    const user = userEvent.setup()
    getReservation.mockRejectedValue(new ApiError(404, 'reservation not found', { fromServer: true }))
    await openAndType(user)
    await refresh()
    expect(await screen.findByText(/Bokningen finns inte längre/)).toBeInTheDocument()
    expect(screen.getByLabelText('Meddelande / anteckning')).toHaveValue('Fönsterbord')
    expect(screen.getByRole('button', { name: 'Spara' })).toBeDisabled()
    expect(getReservation).toHaveBeenCalledTimes(1)
  })

  it('closes when the location changes', async () => {
    const user = userEvent.setup()
    getReservation.mockResolvedValue(booking({ date: tomorrow }))
    const view = await openAndType(user)
    tenantLocationId = 'loc-2'
    view.rerender(<MemoryRouter><BokningarPage /></MemoryRouter>)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('gives the live list reads a 10 s limit, not the first one', async () => {
    listReservations.mockResolvedValue([booking()])
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    await screen.findByText('Lamo')
    await refresh()
    expect(listReservations).toHaveBeenNthCalledWith(1, 'loc-1', todayIn('Europe/Stockholm'))
    expect(listReservations).toHaveBeenLastCalledWith('loc-1', todayIn('Europe/Stockholm'), 10_000)
  })

  it('keeps the dialog of a booking that already moved away when something is done in it', async () => {
    const user = userEvent.setup()
    listReservations.mockResolvedValueOnce([booking()]).mockResolvedValue([])
    getReservation.mockResolvedValue(booking({ date: tomorrow }))
    changeStatus.mockResolvedValue(booking({ date: tomorrow, status: 'arrived' }))
    render(<MemoryRouter><BokningarPage /></MemoryRouter>)
    await user.click(await screen.findByText('Lamo'))
    await refresh()
    const dialog = screen.getByRole('dialog', { name: 'Bokning' })
    await waitFor(() => expect(dialog).toHaveTextContent(dayLabel(tomorrow)))
    await user.click(within(dialog).getByRole('button', { name: 'Anlänt' }))
    await waitFor(() => expect(changeStatus).toHaveBeenCalled())
    await waitFor(() => expect(dialog.querySelector('.status-badge')).toHaveTextContent('Anlänt'))
    expect(dialog).toBeInTheDocument()
  })
})

describe('BokningarPage, late guests and opening from elsewhere', () => {
  const page = (entry: string | { pathname: string; search?: string; state?: unknown } = '/bokningar') =>
    render(
      <MemoryRouter initialEntries={[entry]}>
        <BokningarPage />
        <Where />
      </MemoryRouter>,
    )

  it.each([
    ['19:04', null],
    ['19:05', 'Sen 5 min'],
    ['19:15', 'Sen 15 min'],
  ])('at %s shows %s for a booking at 19:00', async (clock, badge) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(`2026-11-14T${clock}:00+01:00`))
    listReservations.mockResolvedValue([booking({ customerName: 'Sara Ek', customerPhone: '+46709876543' })])
    page()
    await screen.findByText('Sara Ek')
    if (!badge) {
      expect(screen.queryByText(/^Sen \d/)).toBeNull()
      expect(screen.queryByRole('link', { name: 'Ring Sara Ek' })).toBeNull()
      return
    }
    expect(screen.getByText(badge).classList.contains('danger')).toBe(badge === 'Sen 15 min')
    const call = screen.getByRole('link', { name: 'Ring Sara Ek' })
    expect(call).toHaveAttribute('href', 'tel:+46709876543')
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(call)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('counts up each minute without a reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-11-14T19:04:00+01:00'))
    listReservations.mockResolvedValue([booking()])
    page()
    await screen.findByText('Lamo')
    await act(async () => {
      vi.advanceTimersByTime(65_000)
    })
    expect(screen.getByText('Sen 5 min')).toBeInTheDocument()
    expect(document.querySelector('.bk-stage th')).toHaveTextContent(/Kommer .* · 1 sen/)
  })

  it('opens the booking the router state names, then forgets it', async () => {
    listReservations.mockResolvedValue([booking()])
    page({ pathname: '/bokningar', state: { open: 'r1' } })
    expect(await screen.findByRole('dialog', { name: 'Bokning' })).toHaveTextContent('Lamo')
    expect(screen.getByTestId('at')).toHaveTextContent(/^\/bokningar$/)
  })

  it('opens ?datum=&bokning= on its day and clears the address', async () => {
    listReservations.mockResolvedValue([booking({ date: '2026-12-01' })])
    page('/bokningar?datum=2026-12-01&bokning=r1')
    expect(await screen.findByRole('dialog', { name: 'Bokning' })).toHaveTextContent('Lamo')
    expect(listReservations).toHaveBeenLastCalledWith('loc-1', '2026-12-01')
    expect(screen.getByTestId('at')).toHaveTextContent(/^\/bokningar$/)
  })

  it('opens the day of ?date=, the address in e-mails already sent', async () => {
    listReservations.mockResolvedValue([booking({ date: '2026-12-01' })])
    page('/bokningar?date=2026-12-01')
    await waitFor(() => expect(listReservations).toHaveBeenLastCalledWith('loc-1', '2026-12-01'))
    await waitFor(() => expect(screen.getByTestId('at')).toHaveTextContent(/^\/bokningar$/))
  })

  it('says when the named booking is gone', async () => {
    listReservations.mockResolvedValue([])
    getReservation.mockRejectedValue(new ApiError(404, 'reservation not found', { fromServer: true }))
    page('/bokningar?bokning=gone')
    expect(await screen.findByText('Bokningen finns inte längre.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('answers again when the same missing booking is opened twice, and the notice goes with the day', async () => {
    const user = userEvent.setup()
    listReservations.mockResolvedValue([])
    getReservation.mockRejectedValue(new ApiError(404, 'reservation not found', { fromServer: true }))
    function Again() {
      const go = useNavigate()
      return <button type="button" onClick={() => go('/bokningar', { state: { open: 'gone' } })}>Igen</button>
    }
    render(<MemoryRouter initialEntries={['/bokningar?bokning=gone']}><BokningarPage /><Again /></MemoryRouter>)
    await screen.findByText('Bokningen finns inte längre.')
    await user.click(screen.getByRole('button', { name: 'Nästa dag' }))
    await waitFor(() => expect(screen.queryByText('Bokningen finns inte längre.')).toBeNull())
    await user.click(screen.getByRole('button', { name: 'Föregående dag' }))
    await user.click(screen.getByRole('button', { name: 'Igen' }))
    expect(await screen.findByText('Bokningen finns inte längre.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Igen' }))
    await waitFor(() => expect(getReservation).toHaveBeenCalledTimes(3))
    expect(await screen.findByText('Bokningen finns inte längre.')).toBeInTheDocument()
  })

  it('Back goes to the page the guest was opened from', async () => {
    const user = userEvent.setup()
    listReservations.mockResolvedValue([booking()])
    function Back() {
      const go = useNavigate()
      return <button type="button" onClick={() => go(-1)}>Bakåt</button>
    }
    render(
      <MemoryRouter initialEntries={['/telefon', '/bokningar?bokning=r1']} initialIndex={1}>
        <Routes>
          <Route path="/bokningar" element={<BokningarPage />} />
          <Route path="*" element={<p>annan sida</p>} />
        </Routes>
        <Back />
        <Where />
      </MemoryRouter>,
    )
    await screen.findByRole('dialog', { name: 'Bokning' })
    await user.click(screen.getByRole('button', { name: 'Bakåt' }))
    await waitFor(() => expect(screen.getByTestId('at')).toHaveTextContent(/^\/telefon$/))
  })
})

describe('just after midnight', () => {
  // 00:20 in Stockholm on 13 October.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-12T22:20:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const night = (over: Partial<Reservation>) => booking({ date: '2026-10-12', startTime: '23:00', endTime: '01:00', ...over })

  it('Idag keeps the bookings still running from last evening, marked igår', async () => {
    listReservations.mockImplementation(async (_loc: string, day: string) => (day === '2026-10-13'
      ? [booking({ reservationId: 'today', date: day, startTime: '18:00', endTime: '20:00', customerName: 'Dagens', partySize: 4 })]
      : [
          night({ reservationId: 'late', customerName: 'Sena' }),
          night({ reservationId: 'here', customerName: 'Sitter', status: 'arrived', startTime: '22:30', endTime: '00:30' }),
          night({ reservationId: 'over', customerName: 'Slut', startTime: '22:15', endTime: '00:15' }),
          night({ reservationId: 'cut', customerName: 'Midnatt', endTime: '23:59' }),
          night({ reservationId: 'left', customerName: 'Gått', status: 'arrived', leftAt: '2026-10-12T22:00:00Z' }),
        ]))
    changeStatus.mockResolvedValue(night({ reservationId: 'late', customerName: 'Sena', status: 'arrived' }))
    render(<MemoryRouter initialEntries={['/bokningar']}><BokningarPage /></MemoryRouter>)

    const row = (await screen.findByText('Sena')).closest('tr')!
    expect(row).toHaveTextContent('23:00 igår')
    expect(row).toHaveTextContent('Sen 80 min')
    expect(screen.getByText('Sitter')).toBeInTheDocument()
    expect(screen.getByText('Dagens').closest('tr')).not.toHaveTextContent('igår')
    for (const gone of ['Slut', 'Midnatt', 'Gått']) expect(screen.queryByText(gone)).toBeNull()

    await userEvent.click(within(row).getByRole('button', { name: 'Anlänt: Sena 23:00' }))
    await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('loc-1', 'late', 'arrived'))
    // The strip under the row names the guest too.
    const now = () => screen.getByText('Sena', { selector: '.cell-strong' }).closest('tr')
    await waitFor(() => expect(now()).toHaveTextContent('Anlänt'))
    expect(now()).toHaveTextContent('igår')
  })

  it('another day asks for that day only', async () => {
    listReservations.mockResolvedValue([])
    render(<MemoryRouter initialEntries={['/bokningar?datum=2026-10-20']}><BokningarPage /></MemoryRouter>)
    await waitFor(() => expect(listReservations).toHaveBeenLastCalledWith('loc-1', '2026-10-20'))
    expect(listReservations).not.toHaveBeenCalledWith('loc-1', '2026-10-19')
  })
})
