import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { BusinessHoursEditor } from './BusinessHoursEditor'
import { EMPTY_BUSINESS_HOURS } from './data'
import type { BusinessHours } from './locationApi'

let hours: BusinessHours

function Form({ start }: { start: BusinessHours }) {
  const [value, setValue] = useState(start)
  return <BusinessHoursEditor value={value} onChange={(next) => { hours = next; setValue(next) }} />
}

const lunch = [{ opensAt: '11:00', closesAt: '14:00' }]

describe('Kopiera tider', () => {
  it('sets five equal weekdays in three presses, only on days with times', async () => {
    const user = userEvent.setup()
    render(<Form start={{ ...EMPTY_BUSINESS_HOURS, tuesday: lunch }} />)
    expect(screen.getAllByRole('button', { name: /^Kopiera / })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Kopiera tisdagens tider' }))
    await user.click(screen.getByRole('button', { name: 'Vardagar' }))
    await user.click(screen.getByRole('button', { name: 'Kopiera' }))
    for (const d of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const) expect(hours[d]).toEqual(lunch)
    expect(hours.saturday).toEqual([])
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Kopiera tisdagens tider' })).toHaveFocus()
  })

  it('closes on Escape and gives the focus back', async () => {
    const user = userEvent.setup()
    render(<Form start={{ ...EMPTY_BUSINESS_HOURS, monday: lunch }} />)
    await user.click(screen.getByRole('button', { name: 'Kopiera måndagens tider' }))
    await user.click(screen.getByRole('checkbox', { name: 'Sön' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Kopiera måndagens tider' })).toHaveFocus()
  })

  it('copies to the ticked days, and hides Lägg till tid when the day is full', async () => {
    const user = userEvent.setup()
    render(<Form start={{ ...EMPTY_BUSINESS_HOURS, monday: [{ opensAt: '00:00', closesAt: '23:59' }] }} />)
    expect(screen.getAllByRole('button', { name: 'Lägg till tid' })).toHaveLength(6)
    await user.click(screen.getByRole('button', { name: 'Kopiera måndagens tider' }))
    await user.click(screen.getByRole('checkbox', { name: 'Sön' }))
    await user.click(screen.getByRole('button', { name: 'Kopiera' }))
    expect(hours.sunday).toEqual(hours.monday)
    expect(hours.tuesday).toEqual([])
  })
})
