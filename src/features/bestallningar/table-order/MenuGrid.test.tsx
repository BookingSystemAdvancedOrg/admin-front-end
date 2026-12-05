import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { MenuGrid } from './MenuGrid'
import type { TabMenu } from './types'

const menu = {
  stations: [],
  categories: [{ categoryId: 'lunch', name: 'Dagens lunch', course: 'mains' }],
  items: [{
    menuItemId: 'm1', name: 'Dagens fisk', description: '', categoryId: 'lunch', price: 13500, alcohol: false,
    allergens: [], options: [], imageKey: null, course: 'mains', stationId: null, stationName: null,
  }],
} as TabMenu

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function setup(menuTop: number) {
  const jump = vi.fn()
  Element.prototype.scrollIntoView = jump
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: menuTop } as DOMRect)
  render(<MenuGrid menu={menu} lines={[]} onAdd={() => {}} onRemoveOne={() => {}} onEdit={() => {}} />)
  return jump
}

test('a category picked further down the page jumps to its first dish', () => {
  const jump = setup(-600)
  expect(jump).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('tab', { name: 'Dagens lunch' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Alla' }))
  expect(jump).toHaveBeenCalledTimes(2)
  expect(jump).toHaveBeenLastCalledWith({ block: 'start' })
})

test('a search further down the page jumps to the hits', () => {
  const jump = setup(-600)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fisk' } })
  expect(jump).toHaveBeenCalledTimes(1)
})

test('the page does not move when the menu top is already on screen', () => {
  const jump = setup(200)
  fireEvent.click(screen.getByRole('tab', { name: 'Dagens lunch' }))
  expect(jump).not.toHaveBeenCalled()
})
