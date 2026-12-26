import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpecialDaysCard } from './SpecialDaysCard'
import { chooseOption } from '../../test/select'

const getLocation = vi.fn()
const updateLocation = vi.fn()
const listReservations = vi.fn()
vi.mock('./locationApi', async (orig) => ({
  ...(await orig<typeof import('./locationApi')>()),
  getLocation: (...a: unknown[]) => getLocation(...a),
  updateLocation: (...a: unknown[]) => updateLocation(...a),
}))
vi.mock('../bokningar/bookingsApi', async (orig) => ({
  ...(await orig<typeof import('../bokningar/bookingsApi')>()),
  listReservations: (...a: unknown[]) => listReservations(...a),
}))
const plan = { features: { reservations: true } as Record<string, boolean> }
vi.mock('../../shared/tenant', async (orig) => ({
  hasFeature: (await orig<typeof import('../../shared/tenant')>()).hasFeature,
  useTenant: () => ({ tenant: { entitlements: { features: plan.features } }, locationId: 'loc-1' }),
  currentLocation: () => ({ locationId: 'loc-1', timezone: 'Europe/Stockholm' }),
}))

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-12T10:00:00Z'))
  getLocation.mockReset()
  updateLocation.mockReset()
  listReservations.mockReset()
  listReservations.mockResolvedValue([])
  plan.features = { reservations: true }
  updateLocation.mockImplementation(async (_id, body) => ({ locationId: 'loc-1', ...body }))
})
afterEach(() => vi.useRealTimers())

describe('SpecialDaysCard', () => {
  it('lists upcoming special days with their kind and note', async () => {
    getLocation.mockResolvedValue({
      locationId: 'loc-1',
      specialDays: [
        { date: '2026-10-11', kind: 'closed' },
        { date: '2026-12-24', kind: 'closed', note: 'Julafton' },
        { date: '2026-10-20', kind: 'hours', intervals: [{ opensAt: '17:00', closesAt: '22:00' }] },
      ],
    })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    expect(await screen.findByText(/Andra öppettider 17:00-22:00/)).toBeInTheDocument()
    expect(screen.getByText(/Stängt · ”Julafton”/)).toBeInTheDocument()
    // A passed day is not shown (and is dropped on the next save).
    expect(screen.queryByText(/Söndag 11 oktober/)).toBeNull()
  })

  it('adds a closed day with a note and saves the list', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')

    await user.type(screen.getByLabelText('Datum'), '24/12/2026')
    await user.type(screen.getByLabelText('Anteckning till gästerna (valfritt)'), 'Julafton')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByText('Osparade ändringar')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))

    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      specialDays: [{ date: '2026-12-24', kind: 'closed', note: 'Julafton' }],
    })
    expect(await screen.findByText(/Sparat/)).toBeInTheDocument()
  })

  it('closes a date range: every day saved, one row, one Ta bort', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')

    await user.type(screen.getByLabelText('Datum'), '30/12/2026')
    await user.type(screen.getByLabelText('Till och med (valfritt)'), '02/01/2027')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByText('Onsdag 30 december - Lördag 2 januari')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Ta bort / })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      specialDays: ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'].map((date) => ({ date, kind: 'closed' })),
    })

    await user.click(screen.getByRole('button', { name: 'Ta bort Onsdag 30 december - Lördag 2 januari' }))
    expect(screen.getByText('Inga avvikande dagar.')).toBeInTheDocument()
  })

  it('a range that would overwrite a saved day is refused', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-31', kind: 'no_online' }] })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText(/Ingen onlinebokning/)

    await user.type(screen.getByLabelText('Datum'), '30/12/2026')
    await user.type(screen.getByLabelText('Till och med (valfritt)'), '02/01/2027')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByText(/Torsdag 31 december finns redan i listan/)).toBeInTheDocument()
  })

  it('special hours need valid times', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    await user.type(screen.getByLabelText('Datum'), '30/10/2026')
    await chooseOption(screen.getByLabelText('Typ'), 'hours')
    await user.clear(screen.getByLabelText('Stänger (tid 1)'))
    await user.type(screen.getByLabelText('Stänger (tid 1)'), '16:00')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Stängningstiden är före öppningstiden. Ändra tiderna, till exempel 11:00 till 22:00.')
  })

  it('adds several fully booked periods, lists them as booked and saves them', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    await user.type(screen.getByLabelText('Datum'), '30/10/2026')
    await user.click(screen.getByRole('combobox', { name: 'Typ' }))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(
      ['Stängt', 'Fullbokat vissa tider', 'Andra öppettider (öppet bara då)', 'Ingen onlinebokning'],
    )
    await user.keyboard('{Escape}')
    await chooseOption(screen.getByLabelText('Typ'), 'closed_hours')
    await user.click(screen.getByRole('button', { name: 'Lägg till tid' }))
    expect(screen.getAllByText('Fullbokat från')).toHaveLength(2)
    expect(screen.getAllByText('Fullbokat till')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByText(/Fullbokat 11:00-14:00, 17:00-22:00/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      specialDays: [{
        date: '2026-10-30',
        kind: 'closed_hours',
        intervals: [{ opensAt: '11:00', closesAt: '14:00' }, { opensAt: '17:00', closesAt: '22:00' }],
      }],
    })
  })

  it('fully booked periods need valid times', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    await user.type(screen.getByLabelText('Datum'), '30/10/2026')
    await chooseOption(screen.getByLabelText('Typ'), 'closed_hours')
    await user.clear(screen.getByLabelText('Fullbokat till (tid 1)'))
    await user.type(screen.getByLabelText('Fullbokat till (tid 1)'), '16:00')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Fullbokat till måste vara efter Fullbokat från.')
  })

  it('takes Fullbokat till 00:00 as the rest of the night', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    await user.click(screen.getByRole('button', { name: 'Förklaring: Avvikande öppettider' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Fullbokat till 00:00 gäller resten av natten.')
    await user.type(screen.getByLabelText('Datum'), '30/10/2026')
    await chooseOption(screen.getByLabelText('Typ'), 'closed_hours')
    await user.clear(screen.getByLabelText('Fullbokat från (tid 1)'))
    await user.type(screen.getByLabelText('Fullbokat från (tid 1)'), '21:00')
    await user.clear(screen.getByLabelText('Fullbokat till (tid 1)'))
    await user.type(screen.getByLabelText('Fullbokat till (tid 1)'), '00:00')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText(/Fullbokat 21:00-00:00/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      specialDays: [{ date: '2026-10-30', kind: 'closed_hours', intervals: [{ opensAt: '21:00', closesAt: '23:59' }] }],
    })
  })

  it('a period booked to midnight still collides with a later one', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    await user.type(screen.getByLabelText('Datum'), '30/10/2026')
    await chooseOption(screen.getByLabelText('Typ'), 'closed_hours')
    await user.clear(screen.getByLabelText('Fullbokat till (tid 1)'))
    await user.type(screen.getByLabelText('Fullbokat till (tid 1)'), '00:00')
    await user.click(screen.getByRole('button', { name: 'Lägg till tid' }))
    await user.clear(screen.getByLabelText('Fullbokat från (tid 2)'))
    await user.type(screen.getByLabelText('Fullbokat från (tid 2)'), '22:00')
    await user.clear(screen.getByLabelText('Fullbokat till (tid 2)'))
    await user.type(screen.getByLabelText('Fullbokat till (tid 2)'), '23:00')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Två fullbokade tider går in i varandra.')
  })

  it('tells that bookings on a fully booked day stay', async () => {
    getLocation.mockResolvedValue({
      locationId: 'loc-1',
      specialDays: [{ date: '2026-10-15', kind: 'closed_hours', intervals: [{ opensAt: '17:00', closesAt: '22:00' }] }],
    })
    listReservations.mockResolvedValue([{ reservationId: 'a', status: 'reserved' }])
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    expect(await screen.findByText(/1 bokning finns den dagen - Fullbokat 17:00-22:00 gäller bara nya onlinebokningar/)).toBeInTheDocument()
  })

  it('refuses a date twice and a passed date', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-24', kind: 'closed' }] })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText(/Torsdag 24 december/)
    await user.type(screen.getByLabelText('Datum'), '24/12/2026')
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(screen.getByRole('alert')).toHaveTextContent('finns redan')
  })

  it('warns about bookings on a day that is closed', async () => {
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-10-15', kind: 'closed' }] })
    listReservations.mockResolvedValue([
      { reservationId: 'a', status: 'reserved' },
      { reservationId: 'b', status: 'cancelled_by_guest' },
      { reservationId: 'c', status: 'pending' },
    ])
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    expect(await screen.findByText(/2 bokningar finns den dagen - de avbokas inte automatiskt/)).toBeInTheDocument()
    expect(listReservations).toHaveBeenCalledWith('loc-1', '2026-10-15')
  })

  it('closes online booking for today in one click', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await user.click(await screen.findByRole('button', { name: 'Stäng onlinebokning idag' }))
    expect(screen.getByText(/Idag/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stäng onlinebokning idag' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      specialDays: [{ date: '2026-10-12', kind: 'no_online' }],
    })
  })

  it('without reservations in the plan: no bookings per day, no quick close, no Ingen onlinebokning', async () => {
    plan.features = {}
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-10-15', kind: 'closed' }] })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    expect(await screen.findByRole('button', { name: /Ta bort/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stäng onlinebokning idag' })).toBeNull()
    expect(listReservations).not.toHaveBeenCalled()
    await user.click(screen.getByRole('combobox', { name: 'Typ' }))
    expect(screen.queryByRole('option', { name: 'Ingen onlinebokning' })).toBeNull()
  })

  it('offers no quick close when today already has special hours', async () => {
    getLocation.mockResolvedValue({
      locationId: 'loc-1',
      specialDays: [{ date: '2026-10-12', kind: 'hours', intervals: [{ opensAt: '12:00', closesAt: '16:00' }] }],
    })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    expect(await screen.findByText(/Idag/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stäng onlinebokning idag' })).toBeNull()
  })

  it('removing the last day saves an empty list as none', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-24', kind: 'closed' }] })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await user.click(await screen.findByRole('button', { name: 'Ta bort Torsdag 24 december' }))
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))
    expect(updateLocation).toHaveBeenCalledWith('loc-1', { specialDays: null })
  })

  it('Spara dagar follows changes: off when clean, on after a change, off again after reverting', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-24', kind: 'closed' }] })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    const save = await screen.findByRole('button', { name: 'Spara dagar' })
    expect(save).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Ångra ändringar' })).toBeNull()

    // A typed but not added day does not count.
    await user.type(screen.getByLabelText('Datum'), '31/12/2026')
    expect(save).toBeDisabled()

    // Adding a day is a change.
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    expect(save).toBeEnabled()
    expect(screen.getByText('Osparade ändringar')).toBeInTheDocument()

    // Removing it again brings back the saved list: clean.
    await user.click(screen.getByRole('button', { name: 'Ta bort Torsdag 31 december' }))
    expect(save).toBeDisabled()
    expect(screen.queryByText('Osparade ändringar')).toBeNull()

    // Removing a saved day is a change too.
    await user.click(screen.getByRole('button', { name: 'Ta bort Torsdag 24 december' }))
    expect(save).toBeEnabled()
  })

  it('Ångra ändringar restores the saved days', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-24', kind: 'closed', note: 'Julafton' }] })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await user.click(await screen.findByRole('button', { name: 'Ta bort Torsdag 24 december' }))
    expect(screen.getByText('Inga avvikande dagar.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Ångra ändringar' }))
    expect(screen.getByText(/Stängt · ”Julafton”/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Spara dagar' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Ångra ändringar' })).toBeNull()
    expect(updateLocation).not.toHaveBeenCalled()
  })

  it('a failed save keeps the changes and offers Spara igen', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-24', kind: 'closed' }] })
    updateLocation.mockRejectedValueOnce(new Error('nätverket'))
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await user.click(await screen.findByRole('button', { name: 'Ta bort Torsdag 24 december' }))
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))
    expect(await screen.findByRole('button', { name: 'Spara igen' })).toBeEnabled()
    expect(screen.getByText('Inga avvikande dagar.')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})

/** Sidan hämtar om (som vid ett nytt puls-slag). */
const poll = () => act(async () => { window.dispatchEvent(new Event('online')) })

describe('dagar som sparats på en annan plats', () => {
  const xmas = { date: '2026-12-24', kind: 'closed' }
  const addDay = async (user: ReturnType<typeof userEvent.setup>, date: string) => {
    await user.type(screen.getByLabelText('Datum'), date)
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))
    await user.click(screen.getByRole('button', { name: 'Spara dagar' }))
  }

  it('syns av sig själva så länge inget är ändrat här', async () => {
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [xmas] })
    await poll()
    expect(await screen.findByText('Torsdag 24 december')).toBeInTheDocument()
  })

  it('tas inte bort av en sparning härifrån', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [xmas] })
    await addDay(user, '31/12/2026')
    expect(updateLocation).toHaveBeenCalledWith('loc-1', { specialDays: [xmas, { date: '2026-12-31', kind: 'closed' }] })
    expect(await screen.findByText('Torsdag 24 december')).toBeInTheDocument()
  })

  it('stoppar sparningen när samma dag ändrats på båda hållen, och nästa sparning behåller din', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-24', kind: 'no_online' }] })
    await addDay(user, '24/12/2026')
    expect(await screen.findByText(/Torsdag 24 december har ändrats på en annan plats/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Använd' })).toBeInTheDocument()
    expect(updateLocation).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Spara igen' }))
    expect(updateLocation).toHaveBeenCalledWith('loc-1', { specialDays: [xmas] })
  })

  it('Använd efter en stoppad sparning tar det allra senaste', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    getLocation.mockResolvedValue({ locationId: 'loc-1' })
    render(<SpecialDaysCard locationId="loc-1" isOwner />)
    await screen.findByText('Inga avvikande dagar.')
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-24', kind: 'no_online' }] })
    await addDay(user, '24/12/2026')
    await screen.findByText(/har ändrats på en annan plats/)
    getLocation.mockResolvedValue({ locationId: 'loc-1', specialDays: [{ date: '2026-12-26', kind: 'closed' }] })
    await poll()
    await user.click(screen.getByRole('button', { name: 'Använd' }))
    expect(await screen.findByText('Lördag 26 december')).toBeInTheDocument()
    expect(screen.queryByText('Torsdag 24 december')).toBeNull()
  })
})
