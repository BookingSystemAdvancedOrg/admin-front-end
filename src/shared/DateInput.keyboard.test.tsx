import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DateInput } from './DateInput'

// jsdom räknar popover-panelen som dold: därav hidden: true, och rutnätets tabbdag läses ur DOM:en.
const tabDay = () => document.querySelector('.date-cal-day[tabindex="0"]')?.getAttribute('data-iso')

describe('DateInput med tangentbord', () => {
  it('keeps a day in the tab order after a month button, without stealing focus', async () => {
    const user = userEvent.setup()
    render(<DateInput aria-label="Dag" value="2026-01-31" onChange={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Öppna kalender' }))
    const next = screen.getByRole('button', { name: 'Nästa månad', hidden: true })
    await user.click(next)
    expect(document.activeElement).toBe(next)
    expect(tabDay()).toBe('2026-02-28')
  })

  it('clamps to min, and returns focus to the field on Escape', async () => {
    const user = userEvent.setup()
    render(<DateInput aria-label="Dag" value="2026-03-05" min="2026-02-20" onChange={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Öppna kalender' }))
    await user.click(screen.getByRole('button', { name: 'Föregående månad', hidden: true }))
    expect(tabDay()).toBe('2026-02-20')
    await user.keyboard('{Escape}')
    expect(document.querySelector('.date-cal')).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('Dag'))
  })
})
