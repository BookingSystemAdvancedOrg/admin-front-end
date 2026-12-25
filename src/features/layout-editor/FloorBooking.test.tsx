import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { msToNextMinute } from '../bokningar/SlotTablePicker'
import { FloorBooking } from './FloorBooking'

const todayNow = vi.hoisted(() => ({ value: '2026-11-13' }))
const apiFetch = vi.fn()
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  apiFetch: (...a: unknown[]) => apiFetch(...a),
  isApiConfigured: () => true,
}))

const getAvailability = vi.fn()
const createManualReservation = vi.fn()
vi.mock('../bokningar/bookingsApi', async (orig) => ({
  ...(await orig<typeof import('../bokningar/bookingsApi')>()),
  getAvailability: (...a: unknown[]) => getAvailability(...a),
  createManualReservation: (...a: unknown[]) => createManualReservation(...a),
  todayIn: () => todayNow.value,
}))

vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({
    tenant: { locations: [{ locationId: 'loc-1', name: 'Sole', timezone: 'Europe/Stockholm' }] },
    locationId: 'loc-1',
    status: 'ready',
  }),
}))

const table = (id: string, x: number, seats: number) => ({
  elementId: id, type: 'table', x, y: 0, z: 2, width: 1.2, height: 0.75, depth: 0.8, rotationY: 0,
  floorId: 'f1', shape: 'rect', seats,
})
const LAYOUT = {
  floors: [{ floorId: 'f1', name: 'Entréplan', level: 0 }],
  elements: [table('t-a', 1, 4), table('t-b', 3, 2), table('t-c', 5, 6)],
}

beforeEach(() => {
  todayNow.value = '2026-11-13'
  apiFetch.mockReset()
  getAvailability.mockReset()
  createManualReservation.mockReset()
  apiFetch.mockResolvedValue(LAYOUT)
  // The server answers a drop-in with ONE slot: the nearest, and the tables free from now.
  getAvailability.mockImplementation(async (_loc: string, _date: string, opts?: { walkIn?: boolean }) =>
    opts?.walkIn
      ? { slots: [{ startTime: '18:30', endTime: '20:30', layoutVersion: 3, tables: [{ tableId: 't-a', seats: 4 }, { tableId: 't-b', seats: 2 }] }], day: null }
      : {
          slots: [
            { startTime: '18:00', endTime: '20:00', layoutVersion: 3, tables: [{ tableId: 't-a', seats: 4 }, { tableId: 't-b', seats: 2 }] },
            { startTime: '18:30', endTime: '20:30', layoutVersion: 3, tables: [{ tableId: 't-a', seats: 4 }] },
          ],
          day: null,
        },
  )
})

function renderIt() {
  return render(
    <MemoryRouter>
      <FloorBooking />
    </MemoryRouter>,
  )
}

describe('FloorBooking', () => {
  it('books a drop-in at the one nearest time, with no list of times', async () => {
    const user = userEvent.setup()
    createManualReservation.mockResolvedValue({ customerName: 'Anna', startTime: '18:30' })
    renderIt()
    // tables are numbered like the guest site: 1, 2, 3 in drawing order
    await screen.findByRole('button', { name: /Bord 1, 4 pl, 2 lediga tider/ })
    expect(screen.getByRole('button', { name: /Bord 3, 6 pl, fullbokat/ })).toHaveAttribute('aria-disabled', 'true')

    await user.click(screen.getByRole('radio', { name: 'Drop-in' }))
    expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-11-13', { walkIn: true })
    const first = await screen.findByRole('button', { name: /Bord 1, 4 pl, ledigt/ })
    // The time is shown once, read only; the date is locked to today.
    expect(screen.getByLabelText('Tid')).toHaveValue('18:30')
    expect(screen.getByLabelText('Tid')).toBeDisabled()
    expect(screen.getByLabelText('Datum')).toBeDisabled()
    await user.click(first)
    expect(screen.queryByRole('radiogroup', { name: 'Tid' })).toBeNull()
    expect(screen.queryByText('Lediga tider')).toBeNull()
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))

    expect(createManualReservation).toHaveBeenCalledWith('loc-1', {
      date: '2026-11-13',
      startTime: '18:30',
      tableIds: ['t-a'],
      partySize: 2,
      name: 'Anna',
      source: 'walk_in',
      notifyGuest: false,
      requestId: expect.any(String),
    })
    expect(await screen.findByText('Bokat: Anna, bord 1 kl 18:30.')).toBeInTheDocument()
  })

  it('a table that is too small or not free cannot be picked: stop, not clickable', async () => {
    const user = userEvent.setup()
    renderIt()
    await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
    const size = screen.getByLabelText('Antal personer')
    await user.clear(size)
    await user.type(size, '3')
    // Bord 2 has 2 seats: free for the drop-in but too small for 3. Bord 3 is not in the slot.
    const small = await screen.findByRole('button', { name: /Bord 2, 2 pl, för litet/ })
    const full = screen.getByRole('button', { name: /Bord 3, 6 pl, fullbokat/ })
    for (const el of [small, full]) {
      expect(el).toHaveAttribute('aria-disabled', 'true')
      expect(el).toHaveAttribute('tabindex', '-1')
      expect(el.className).toContain('is-blocked')
      await user.click(el)
    }
    expect(small.className).toContain('is-small')
    expect(full.className).toContain('is-full')
    expect(screen.getByText('Tryck på ett ledigt bord.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bord 1, 4 pl, ledigt/ })).not.toHaveAttribute('aria-disabled')
  })

  it('a party bigger than every free table books several tables together', async () => {
    const user = userEvent.setup()
    createManualReservation.mockResolvedValue({ customerName: 'Stor', startTime: '18:30' })
    renderIt()
    await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
    const size = screen.getByLabelText('Antal personer')
    await user.clear(size)
    await user.type(size, '6')
    // Free: Bord 1 (4) and Bord 2 (2); none fits 6, so nothing is "för litet" and they combine.
    const one = await screen.findByRole('button', { name: /Bord 1, 4 pl, ledigt/ })
    const two = screen.getByRole('button', { name: /Bord 2, 2 pl, ledigt/ })
    expect(one).not.toHaveAttribute('aria-disabled')
    await user.click(one)
    expect(screen.getByText('Borden har 4 platser, sällskapet är 6. Tryck på fler lediga bord.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Namn'), 'Stor')
    expect(screen.getByRole('button', { name: 'Boka bordet' })).toBeDisabled()
    await user.click(two)
    expect(screen.getByRole('button', { name: 'Boka bordet' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(createManualReservation).toHaveBeenCalledWith('loc-1', expect.objectContaining({ tableIds: ['t-a', 't-b'], partySize: 6, startTime: '18:30' }))
  })

  it('a table picked first and then outgrown by the party cannot be booked', async () => {
    const user = userEvent.setup()
    renderIt()
    await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
    await user.click(await screen.findByRole('button', { name: /Bord 2, 2 pl, ledigt/ }))
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    expect(screen.getByRole('button', { name: 'Boka bordet' })).toBeEnabled()
    const size = screen.getByLabelText('Antal personer')
    await user.clear(size)
    await user.type(size, '3')
    // Bord 1 (4 seats) is free and roomy: Bord 2 is now too small, still selected, and not bookable.
    expect(screen.getByText('Bordet har 2 platser, sällskapet är 3.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Boka bordet' })).toBeDisabled()
  })

  it('a drop-in follows today over midnight: the date sent is today now, not the day it was opened', async () => {
    const user = userEvent.setup()
    createManualReservation.mockResolvedValue({ customerName: 'Nat', startTime: '18:30' })
    renderIt()
    await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
    todayNow.value = '2026-11-14'
    // Any re-render (here: typing) sees the new day.
    await user.clear(screen.getByLabelText('Antal personer'))
    await user.type(screen.getByLabelText('Antal personer'), '2')
    await waitFor(() => expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-11-14', { walkIn: true }))
    await user.click(await screen.findByRole('button', { name: /Bord 1, 4 pl, ledigt/ }))
    await user.type(screen.getByLabelText('Namn'), 'Nat')
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(createManualReservation).toHaveBeenCalledWith('loc-1', expect.objectContaining({ date: '2026-11-14', source: 'walk_in' }))
  })

  it('moves the drop-in time on silently and keeps a table that is still free', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderIt()
      await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
      await user.click(await screen.findByRole('button', { name: /Bord 1, 4 pl, ledigt/ }))
      getAvailability.mockImplementation(async () => ({
        slots: [{ startTime: '19:00', endTime: '21:00', layoutVersion: 3, tables: [{ tableId: 't-a', seats: 4 }] }],
        day: null,
      }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(msToNextMinute())
      })
      await waitFor(() => expect(screen.getByLabelText('Tid')).toHaveValue('19:00'))
      expect(screen.getByRole('heading', { name: 'Bord 1' })).toBeInTheDocument()
      expect(screen.queryByText(/inte längre ledigt/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says so when there is no drop-in time and every table is fullbokat', async () => {
    const user = userEvent.setup()
    getAvailability.mockImplementation(async () => ({ slots: [], day: null }))
    renderIt()
    await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
    expect(await screen.findByText('Inga lediga bord just nu.')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Bord 1, 4 pl, fullbokat/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByLabelText('Tid')).toHaveValue('-')
  })

  it('a drop-in that lost the race shows the error and fetches the nearest time again', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValue(new ApiError(409, 'table_taken'))
    renderIt()
    await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
    await user.click(await screen.findByRole('button', { name: /Bord 2, 2 pl, ledigt/ }))
    await user.type(screen.getByLabelText('Namn'), 'Bo')
    const calls = getAvailability.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(getAvailability.mock.calls.length).toBeGreaterThan(calls)
  })

  it('draws the tables as the Layout scene, with a 2D/3D switch that is remembered', async () => {
    const user = userEvent.setup()
    window.localStorage.removeItem('booqy-floor-view')
    const { container } = renderIt()
    await screen.findByRole('button', { name: /Bord 1, 4 pl/ })
    expect(container.querySelector('.floor-world')).not.toBeNull()
    expect(container.querySelector('.table-el .table-seat')).not.toBeNull()
    expect(screen.getByRole('button', { name: '3D' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '2D' }))
    expect(screen.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector<HTMLElement>('.floor-world')!.style.getPropertyValue('--tilt')).toBe('0deg')
    expect(window.localStorage.getItem('booqy-floor-view')).toBe('2d')
    window.localStorage.removeItem('booqy-floor-view')
  })

  it('keeps the visible table text out of the accessible name (axe label-content-name-mismatch)', async () => {
    renderIt()
    const first = await screen.findByRole('button', { name: /Bord 1, 4 pl, 2 lediga tider/ })
    // The number and seats on the table top are decoration for sighted users: the button is named by its label.
    expect(first.querySelector('.table-labels')).toHaveAttribute('aria-hidden', 'true')
    expect(first.textContent).toBe('T1P4')
  })

  it('a phone booking that lost the race shows the server error and refetches the times', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValue(new ApiError(409, 'table_taken'))
    renderIt()
    await user.click(await screen.findByRole('button', { name: /Bord 2, 2 pl/ }))
    await user.click(screen.getByRole('radio', { name: '18:00' }))
    await user.type(screen.getByLabelText('Namn'), 'Bo')
    await user.type(screen.getByRole('textbox', { name: 'Telefon' }), '070-123 45 67')
    const calls = getAvailability.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(createManualReservation.mock.calls[0][1]).toMatchObject({ source: 'phone', tableIds: ['t-b'], phone: '+46701234567', guarantee: 'sms' })
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(getAvailability.mock.calls.length).toBeGreaterThan(calls)
  })

  it('a phone booking needs the phone and says when the card link went out', async () => {
    const user = userEvent.setup()
    createManualReservation.mockResolvedValue({
      customerName: 'Bo', startTime: '18:00', status: 'pending', pendingExpiresAt: '2026-11-13T16:32:00Z', timezone: 'Europe/Stockholm',
      guaranteeLink: { by: 'booqy', sends: 1, sms: 'sent' },
    })
    renderIt()
    await user.click(await screen.findByRole('button', { name: /Bord 2, 2 pl/ }))
    await user.click(screen.getByRole('radio', { name: '18:00' }))
    await user.type(screen.getByLabelText('Namn'), 'Bo')
    expect(screen.getByRole('button', { name: 'Boka bordet' })).toBeDisabled()
    await user.click(screen.getByRole('textbox', { name: 'Telefon' }))
    await user.tab()
    expect(screen.getByText('Skriv gästens telefonnummer.')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Telefon' }), '0701234567')
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    // Gästens 30 minuter (bokningen hålls 2 minuter till).
    expect(await screen.findByText('Kortlänk skickad: Bo, bord 2 kl 18:00. Hålls till 17:30.')).toBeInTheDocument()
  })

  /** Bord 2 kl 18:00, namnet Bo och ett mobilnummer, på Telefon. */
  async function fillPhoneBooking(user: ReturnType<typeof userEvent.setup>) {
    renderIt()
    await user.click(await screen.findByRole('button', { name: /Bord 2, 2 pl/ }))
    await user.click(screen.getByRole('radio', { name: '18:00' }))
    await user.type(screen.getByLabelText('Namn'), 'Bo')
    await user.type(screen.getByRole('textbox', { name: 'Telefon' }), '0701234567')
  }

  it('a failed sms is Booqys fault, offers Boka utan kort and Försök igen sends the link again', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(502, 'sms_failed', { fromServer: true }))
      .mockResolvedValueOnce({ customerName: 'Bo', startTime: '18:00', status: 'reserved' })
    await fillPhoneBooking(user)
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Sms:et med kortlänken kunde inte skickas, så inget bokades.')
    expect(alert).not.toHaveTextContent('Kolla numret')
    expect(screen.getByRole('button', { name: 'Rapportera till Booqy' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Boka utan kort' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(createManualReservation.mock.calls[1][1]).toMatchObject({ guarantee: 'sms' })
  })

  it('a failed Boka utan kort keeps the choice and Försök igen books without the card', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(503, 'sms_unavailable', { fromServer: true }))
      .mockRejectedValueOnce(new ApiError(503, 'reservation service unavailable', { fromServer: true }))
      .mockResolvedValueOnce({ customerName: 'Bo', startTime: '18:00', status: 'reserved' })
    await fillPhoneBooking(user)
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await user.click(await screen.findByRole('button', { name: 'Boka utan kort' }))
    await screen.findByRole('button', { name: 'Försök igen' })
    expect(screen.getByRole('button', { name: 'Boka utan kort' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(createManualReservation.mock.calls.map((c) => c[1].guarantee)).toEqual(['sms', 'waived', 'waived'])
    expect(await screen.findByText('Bokat: Bo, bord 2 kl 18:00.')).toBeInTheDocument()
  })

  it('another table, another time or Avbryt drops the no-card offer', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValue(new ApiError(502, 'sms_failed', { fromServer: true }))
    await fillPhoneBooking(user)
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('button', { name: 'Boka utan kort' })
    await user.click(screen.getByRole('button', { name: /Bord 1, 4 pl/ }))
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()

    await user.click(screen.getByRole('radio', { name: '18:00' }))
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('button', { name: 'Boka utan kort' })
    await user.click(screen.getByRole('radio', { name: '18:30' }))
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('button', { name: 'Boka utan kort' })
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    await user.click(screen.getByRole('button', { name: /Bord 1, 4 pl/ }))
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()
  })

  it('the sms limit shows at the phone field with Boka utan kort, the number not marked wrong', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValueOnce(new ApiError(429, 'sms_limit', { fromServer: true }))
    await fillPhoneBooking(user)
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(await screen.findByText('Taket för kortlänkar är nått. Boka utan kort.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Telefon' })).not.toHaveAttribute('aria-invalid')
    expect(screen.getByRole('button', { name: 'Boka utan kort' })).toBeInTheDocument()
  })

  it('a booking too close to the start is booked without the card and says so', async () => {
    const user = userEvent.setup()
    createManualReservation.mockResolvedValueOnce({ customerName: 'Bo', startTime: '18:00', status: 'reserved', guaranteeSkipped: 'too_soon' })
    await fillPhoneBooking(user)
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(await screen.findByText('Bokad utan kort (för nära starttiden): Bo, bord 2 kl 18:00.')).toBeInTheDocument()
  })

  it('a drop-in never offers Boka utan kort', async () => {
    const user = userEvent.setup()
    createManualReservation.mockRejectedValueOnce(new ApiError(503, 'sms_unavailable', { fromServer: true }))
    renderIt()
    await user.click(await screen.findByRole('radio', { name: 'Drop-in' }))
    await user.click(await screen.findByRole('button', { name: /Bord 2, 2 pl, ledigt/ }))
    await user.type(screen.getByLabelText('Namn'), 'Bo')
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('alert')
    expect(createManualReservation.mock.calls[0][1]).not.toHaveProperty('guarantee')
    expect(screen.queryByRole('button', { name: 'Boka utan kort' })).toBeNull()
  })

  it('a landline shows at the phone field and Boka utan kort books without the card', async () => {
    const user = userEvent.setup()
    createManualReservation
      .mockRejectedValueOnce(new ApiError(400, 'guarantee sms needs a mobile number', { fromServer: true }))
      .mockResolvedValueOnce({ customerName: 'Bo', startTime: '18:00', status: 'reserved' })
    renderIt()
    await user.click(await screen.findByRole('button', { name: /Bord 2, 2 pl/ }))
    await user.click(screen.getByRole('radio', { name: '18:00' }))
    await user.type(screen.getByLabelText('Namn'), 'Bo')
    await user.type(screen.getByRole('textbox', { name: 'Telefon' }), '08-123 45 67')
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(await screen.findByText(/Kortlänken skickas med sms/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Telefon' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Boka utan kort' }))
    expect(createManualReservation.mock.calls[1][1]).toMatchObject({ phone: '+4681234567', guarantee: 'waived' })
    expect(await screen.findByText('Bokat: Bo, bord 2 kl 18:00.')).toBeInTheDocument()
  })

  it('opens on the linked table: its floor, its day, selected and highlighted', async () => {
    apiFetch.mockResolvedValue({
      floors: [{ floorId: 'f1', name: 'Entréplan', level: 0 }, { floorId: 'f2', name: 'Övervåning', level: 1 }],
      elements: [table('t-a', 1, 4), { ...table('t-up', 2, 2), floorId: 'f2' }],
    })
    render(
      <MemoryRouter>
        <FloorBooking focus={{ tableIds: ['t-up'], date: '2026-11-15' }} />
      </MemoryRouter>,
    )
    // numbered across floors like the guest site: the upstairs table is Bord 2
    const up = await screen.findByRole('button', { name: /^Bord 2, 2 pl/ })
    expect(up).toHaveAttribute('aria-pressed', 'true')
    expect(up.getAttribute('class')).toContain('is-focus')
    expect(screen.getByRole('tab', { name: 'Övervåning' })).toHaveAttribute('aria-selected', 'true')
    // the day's times are fetched in the effect after the commit that marks the table, so wait for it
    await waitFor(() => expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-11-15', { walkIn: false }))
    expect(screen.getByRole('heading', { name: 'Bord 2' })).toBeInTheDocument()
  })

  it('a booking at two tables highlights both, selects neither and marks their floor', async () => {
    apiFetch.mockResolvedValue({
      floors: [{ floorId: 'f1', name: 'Entréplan', level: 0 }, { floorId: 'f2', name: 'Övervåning', level: 1 }],
      elements: [table('t-a', 1, 4), { ...table('t-b', 3, 2), floorId: 'f2' }, { ...table('t-c', 5, 2), floorId: 'f2' }],
    })
    render(
      <MemoryRouter>
        <FloorBooking focus={{ tableIds: ['t-b', 't-c'], date: null }} />
      </MemoryRouter>,
    )
    const b = await screen.findByRole('button', { name: /^Bord 2, 2 pl/ })
    const c = screen.getByRole('button', { name: /^Bord 3, 2 pl/ })
    for (const el of [b, c]) {
      expect(el.getAttribute('class')).toContain('is-linked')
      expect(el).toHaveAttribute('aria-pressed', 'false')
    }
    const up = screen.getByRole('tab', { name: 'Övervåning' })
    expect(up).toHaveAttribute('aria-selected', 'true')
    expect(up.className).toContain('has-linked')
    expect(screen.getByRole('heading', { name: 'Bord 2 + 3' })).toBeInTheDocument()
  })

  it('the date field ends at today + 21, and a link to that day opens it', async () => {
    render(
      <MemoryRouter>
        <FloorBooking focus={{ tableIds: ['t-a'], date: '2026-12-04' }} />
      </MemoryRouter>,
    )
    const field = await screen.findByLabelText('Datum')
    expect(field).toHaveAttribute('data-max', '2026-12-04')
    expect(await screen.findByRole('heading', { name: 'Bord 1' })).toBeInTheDocument()
    await waitFor(() => expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-12-04', { walkIn: false }))
  })

  it('a link to a day past the booking window stays on today', async () => {
    render(
      <MemoryRouter>
        <FloorBooking focus={{ tableIds: ['t-a'], date: '2026-12-05' }} />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: 'Bord 1' })).toBeInTheDocument()
    expect(getAvailability).toHaveBeenLastCalledWith('loc-1', '2026-11-13', { walkIn: false })
  })

  it('explains when no layout is published', async () => {
    apiFetch.mockRejectedValue(new ApiError(404, 'not found'))
    renderIt()
    expect(await screen.findByText('Ingen bordskarta än')).toBeInTheDocument()
  })

  it('treats the empty plan the API returns before any activation as no layout', async () => {
    apiFetch.mockResolvedValue({ floors: [], elements: [] })
    renderIt()
    expect(await screen.findByText('Ingen bordskarta än')).toBeInTheDocument()
    expect(getAvailability).not.toHaveBeenCalled()
  })

  it('says the restaurant takes no bookings when availability is 404, not that a booking is missing', async () => {
    getAvailability.mockRejectedValue(new ApiError(404, 'location not found', { fromServer: true }))
    renderIt()
    expect(await screen.findByText(/tar inte emot bokningar just nu/)).toBeInTheDocument()
    expect(screen.queryByText(/Bokningen hittades inte/)).toBeNull()
  })
})
