import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { CountPill } from './CountPill'

it.each([[0, ''], [9, '9'], [10, '9+']])('shows %i as "%s"', (count, text) => {
  const { container } = render(<CountPill count={count} />)
  expect(container.textContent).toBe(text)
  expect(container.querySelector('.count-pill') === null).toBe(count === 0)
})
