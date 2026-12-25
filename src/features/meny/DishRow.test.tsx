import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DishRow } from './DishRow'
import type { Dish } from './data'
import { shouldOpenRow } from './rowClick'

const dish: Dish = {
  id: 'm1',
  name: 'Toast Skagen',
  description: 'Klassikern',
  category: 'starters',
  price: 145,
  active: true,
  alcohol: false,
  imageKey: 'menu-images/t/locations/l/menu/a.webp',
  image: 'https://cdn.example/a.webp',
  imageFocus: { x: 20, y: 80 },
  availableFrom: null,
  availableUntil: null,
}

function setup(over: Partial<Parameters<typeof DishRow>[0]> = {}) {
  const props = {
    dish,
    index: 0,
    now: new Date('2026-11-13T12:00:00Z'),
    timeZone: 'Europe/Stockholm',
    canEdit: true,
    busy: false,
    locationId: null,
    onOpen: vi.fn(),
    onToggle: vi.fn(),
    onDelete: vi.fn(),
    onPreview: vi.fn(),
    ...over,
  }
  render(
    <table>
      <tbody>
        <DishRow {...props} />
      </tbody>
    </table>,
  )
  return { ...props, user: userEvent.setup(), row: screen.getByRole('row') }
}

describe('DishRow', () => {
  it('shows the switch off for an expired dish and opens the editor instead of toggling', async () => {
    const expired = { ...dish, availableUntil: '2026-11-13T08:27:00Z' }
    const { user, row, onOpen, onToggle } = setup({ dish: expired })
    const toggle = within(row).getByRole('switch')
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(within(row).getByText(/Utgången/)).toBeInTheDocument()
    await user.click(toggle)
    expect(onToggle).not.toHaveBeenCalled()
    expect(onOpen).toHaveBeenCalledWith(expired)
  })

  it('never lets unanswered allergens look like none', () => {
    const { row } = setup()
    expect(within(row).getByText('Allergener saknas')).toHaveClass('is-missing')
    cleanup()
    expect(within(setup({ dish: { ...dish, allergensNone: true } }).row).getByText('Inga allergener')).not.toHaveClass('is-missing')
    cleanup()
    expect(within(setup({ dish: { ...dish, allergens: ['fish', 'milk', 'eggs'] } }).row).getByText('Fisk, mjölk, ägg')).toBeInTheDocument()
  })

  it('keeps the switch on for a dish whose end time is still ahead', () => {
    const { row } = setup({ dish: { ...dish, availableUntil: '2026-11-14T08:27:00Z' } })
    expect(within(row).getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  })

  it('opens the editor when any plain part of the row is clicked', async () => {
    const { user, row, onOpen } = setup()
    await user.click(within(row).getByText('Toast Skagen'))
    await user.click(within(row).getByText('145 kr'))
    expect(onOpen).toHaveBeenCalledTimes(2)
    expect(onOpen).toHaveBeenCalledWith(dish)
  })

  it('opens with Enter on the focused row', async () => {
    const { user, row, onOpen } = setup()
    row.focus()
    expect(row).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('the status switch toggles without opening the editor', async () => {
    const { user, onOpen, onToggle } = setup()
    await user.click(screen.getByRole('switch', { name: 'Toast Skagen aktiv' }))
    expect(onToggle).toHaveBeenCalledWith(dish)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('Redigera opens once and Radera only deletes', async () => {
    const { user, onOpen, onDelete } = setup()
    const menu = () => user.click(screen.getByRole('button', { name: 'Åtgärder för rätten' }))
    await menu()
    await user.click(screen.getByRole('button', { name: 'Redigera' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    await menu()
    await user.click(screen.getByRole('button', { name: 'Radera' }))
    expect(onDelete).toHaveBeenCalledWith(dish)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('the image opens the preview, not the editor, and is cropped at the focal point', async () => {
    const { user, onOpen, onPreview } = setup()
    const thumb = screen.getByRole('button', { name: 'Visa bilden på Toast Skagen' })
    expect(within(thumb).getByRole('img', { name: 'Toast Skagen' })).toHaveStyle({ objectPosition: '20% 80%' })
    await user.click(thumb)
    expect(onPreview).toHaveBeenCalledWith(dish)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('Enter on a button inside the row does not open the editor as well', async () => {
    const { user, onOpen, onToggle } = setup()
    screen.getByRole('switch').focus()
    await user.keyboard('{Enter}')
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('a read-only or busy row does not open', async () => {
    const readOnly = setup({ canEdit: false })
    expect(readOnly.row).not.toHaveAttribute('tabindex')
    await readOnly.user.click(within(readOnly.row).getByText('Toast Skagen'))
    expect(readOnly.onOpen).not.toHaveBeenCalled()
  })
})

describe('shouldOpenRow', () => {
  it('ignores targets outside the row, such as a portal', () => {
    const row = document.createElement('tr')
    const outside = document.createElement('div')
    expect(shouldOpenRow(outside, row)).toBe(false)
    expect(shouldOpenRow(null, row)).toBe(false)
  })

  describe('pause', () => {
    const paused: Dish = { ...dish, active: false, inactiveUntil: '2026-12-03T13:00:00Z' }
    const now = new Date('2026-12-01T12:00:00Z')

    it('shows "Av till ..." as a button that reopens the pause dialog', async () => {
      const onPause = vi.fn()
      const { user } = setup({ dish: paused, now, onPause })
      expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
      await user.click(screen.getByRole('button', { name: 'Av till 3 dec. 14:00' }))
      expect(onPause).toHaveBeenCalledWith(paused)
    })

    it('plain "Av" when indefinite', () => {
      setup({ dish: { ...paused, inactiveUntil: null }, now, onPause: vi.fn() })
      expect(screen.getByRole('button', { name: 'Av' })).toBeInTheDocument()
    })

    it('a lapsed pause shows Aktiv with the switch on and no pause button', () => {
      setup({ dish: paused, now: new Date('2026-12-03T13:00:01Z'), onPause: vi.fn() })
      expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByText('Aktiv')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Av/ })).toBeNull()
    })

    it('viewers cannot change the pause', () => {
      setup({ dish: paused, now, canEdit: false, onPause: vi.fn() })
      expect(screen.queryByRole('button', { name: /Av till/ })).toBeNull()
      expect(screen.getByText('Av till 3 dec. 14:00')).toBeInTheDocument()
    })
  })
})
