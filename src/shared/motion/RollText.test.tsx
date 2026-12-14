import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RollText } from './RollText'
import { ROLL_MS, rollPlan } from './roll'
import { mockReducedMotion } from '../../test/motion'

describe('rollPlan', () => {
  it('rolls only the digits that changed', () => {
    expect(rollPlan('12 min', '11 min')).toEqual([
      { ch: '1', was: null },
      { ch: '1', was: '2' },
      ...' min'.split('').map((ch) => ({ ch, was: null })),
    ])
    // 10 to 9: the tens digit rolls away
    expect(rollPlan('10', '9')).toEqual([{ ch: '', was: '1' }, { ch: '9', was: '0' }])
  })
})

describe('RollText', () => {
  let restore = () => {}
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    restore()
    vi.useRealTimers()
  })

  it('shows the first value as plain text, then rolls only the changed digits', () => {
    restore = mockReducedMotion(false)
    const { container, rerender } = render(<RollText>12 min</RollText>)
    const el = container.firstElementChild as HTMLElement
    expect(el.textContent).toBe('12 min')
    expect(el.querySelector('.roll')).toBeNull()
    rerender(<RollText>11 min</RollText>)
    const cells = el.querySelectorAll('.roll-cell')
    expect(cells).toHaveLength(1)
    expect(cells[0].querySelector('.roll-old')?.textContent).toBe('2')
    expect(cells[0].querySelector('.roll-new')?.textContent).toBe('1')
    expect(el.querySelector('.roll')).toHaveAttribute('aria-hidden', 'true')
    expect(el.querySelector('.sr-only')?.textContent).toBe('11 min')
    vi.advanceTimersByTime(ROLL_MS)
    expect(el.textContent).toBe('11 min')
    expect(el.querySelector('.roll')).toBeNull()
  })

  it('with reduced motion the text changes at once', () => {
    restore = mockReducedMotion(true)
    const { container, rerender } = render(<RollText>3</RollText>)
    rerender(<RollText>2</RollText>)
    const el = container.firstElementChild as HTMLElement
    expect(el.querySelector('.roll')).toBeNull()
    expect(el.textContent).toBe('2')
  })
})
