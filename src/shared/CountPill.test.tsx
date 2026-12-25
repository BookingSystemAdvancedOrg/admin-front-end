import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { CountPill } from './CountPill'

it.each([[0, ''], [9, '9'], [10, '9+']])('shows %i as "%s"', (count, text) => {
  const { container } = render(<CountPill count={count} />)
  expect(container.textContent).toBe(text)
  expect(container.querySelector('.count-pill') === null).toBe(count === 0)
})

it('is hidden from screen readers without a label, and read by its label with one', () => {
  const { container, rerender } = render(<CountPill count={3} />)
  expect(container.querySelector('.count-pill')?.getAttribute('aria-hidden')).toBe('true')
  rerender(<CountPill count={3} label="3 nya" />)
  expect(container.querySelector('.count-pill')?.hasAttribute('aria-hidden')).toBe(false)
  expect(container.querySelector('.sr-only')?.textContent).toBe('3 nya')
})
