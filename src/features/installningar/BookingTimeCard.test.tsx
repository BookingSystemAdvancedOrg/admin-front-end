import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingTimeCard } from './BookingTimeCard'
import { chooseOption } from '../../test/select'

const getLocation = vi.fn()
const updateLocation = vi.fn()
vi.mock('./locationApi', async (orig) => ({
  ...(await orig<typeof import('./locationApi')>()),
  getLocation: (...a: unknown[]) => getLocation(...a),
  updateLocation: (...a: unknown[]) => updateLocation(...a),
}))

beforeEach(() => {
  getLocation.mockReset()
  updateLocation.mockReset()
  updateLocation.mockImplementation(async (_id, body) => ({ locationId: 'loc-1', gracePeriodHours: 0.25, ...body }))
})

describe('BookingTimeCard', () => {
  it('shows an older location its current length and saves new rules with a buffet', async () => {
    const user = userEvent.setup()
    getLocation.mockResolvedValue({ locationId: 'loc-1', bookingDurationHours: 2, gracePeriodHours: 0.25 })
    render(<BookingTimeCard locationId="loc-1" isOwner />)
    expect(await screen.findByText(/Nu: 2 tim per bokning, ingen förlängning/)).toBeInTheDocument()

    await chooseOption(screen.getByLabelText('Standardlängd'), '90')
    await user.click(screen.getByLabelText('Personalen får förlänga bokningar om bordet är ledigt'))
    await user.click(screen.getByRole('button', { name: 'Lägg till specialtid' }))
    await user.click(screen.getByRole('button', { name: 'Spara bokningstid' }))

    expect(updateLocation).toHaveBeenCalledTimes(1)
    const [, body] = updateLocation.mock.calls[0]
    expect(body.bookingDurationHours).toBe(1.5)
    expect(body.bookingTimeRules).toMatchObject({
      defaultMinutes: 90,
      extension: { allowed: true, maxMinutes: 30 },
      lastSeatingMinutes: 120,
      windows: [{ name: 'Lunchbuffé', durationMinutes: 60, extension: { allowed: false, maxMinutes: 0 } }],
    })
    expect(await screen.findByText(/befintliga behåller sin tid/)).toBeInTheDocument()
  })

  it('refuses overlapping windows with the same priority before saving', async () => {
    const user = userEvent.setup()
    getLocation.mockResolvedValue({ locationId: 'loc-1', bookingDurationHours: 2, gracePeriodHours: 0.25 })
    render(<BookingTimeCard locationId="loc-1" isOwner />)
    await screen.findByText(/Nu: 2 tim/)
    await user.click(screen.getByRole('button', { name: 'Lägg till specialtid' }))
    await user.click(screen.getByRole('button', { name: 'Lägg till specialtid' }))
    await user.click(screen.getByRole('button', { name: 'Spara bokningstid' }))
    expect(screen.getByRole('alert')).toHaveTextContent('samma prioritet')
    expect(updateLocation).not.toHaveBeenCalled()
  })

  it('Spara bokningstid follows changes and Ångra ändringar restores the saved rules', async () => {
    const user = userEvent.setup()
    getLocation.mockResolvedValue({ locationId: 'loc-1', bookingDurationHours: 2, gracePeriodHours: 0.25 })
    render(<BookingTimeCard locationId="loc-1" isOwner />)
    await screen.findByText(/Nu: 2 tim/)
    const save = screen.getByRole('button', { name: 'Spara bokningstid' })
    expect(save).toBeDisabled()

    await chooseOption(screen.getByLabelText('Standardlängd'), '90')
    expect(save).toBeEnabled()
    await chooseOption(screen.getByLabelText('Standardlängd'), '120')
    expect(save).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Lägg till specialtid' }))
    expect(save).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Ångra ändringar' }))
    expect(screen.getByText('Inga specialtider.')).toBeInTheDocument()
    expect(save).toBeDisabled()
    expect(updateLocation).not.toHaveBeenCalled()
  })

  it('is read only for staff', async () => {
    getLocation.mockResolvedValue({
      locationId: 'loc-1', bookingDurationHours: 1.5, gracePeriodHours: 0.25,
      bookingTimeRules: { defaultMinutes: 90, extension: { allowed: true, maxMinutes: 30 }, lastSeatingMinutes: 120, windows: [] },
    })
    render(<BookingTimeCard locationId="loc-1" isOwner={false} />)
    expect(await screen.findByText('Bara ägaren kan ändra.')).toBeInTheDocument()
    expect(screen.getByLabelText('Standardlängd')).toBeDisabled()
  })
})

/** Sidan hämtar om (som vid ett nytt puls-slag). */
const poll = () => act(async () => { window.dispatchEvent(new Event('online')) })

describe('bokningstid som sparats på en annan plats', () => {
  const at = (hours: number) => ({ locationId: 'loc-1', bookingDurationHours: hours, gracePeriodHours: 0.25 })

  it('syns av sig själv, och det du ändrat här står kvar med en rad om det andra', async () => {
    const user = userEvent.setup()
    getLocation.mockResolvedValue(at(2))
    render(<BookingTimeCard locationId="loc-1" isOwner />)
    await screen.findByText(/Nu: 2 tim/)
    getLocation.mockResolvedValue(at(3))
    await poll()
    expect(await screen.findByText(/Nu: 3 tim/)).toBeInTheDocument()

    await chooseOption(screen.getByLabelText('Standardlängd'), '90')
    getLocation.mockResolvedValue(at(1))
    await poll()
    expect(await screen.findByText(/Ändrades nyss på en annan plats/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Använd' }))
    expect(screen.getByText(/Nu: 1 tim/)).toBeInTheDocument()
  })
})
