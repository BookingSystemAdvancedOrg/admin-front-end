import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SHEET_BACK_MS, SHEET_CLOSE_MS, rubberBand, useSheetDrag } from './sheet'
import { mockReducedMotion } from '../../test/motion'

function Sheet({ onClose }: { onClose: () => void }) {
  const drag = useSheetDrag(onClose)
  return (
    <div className="modal" data-testid="sheet">
      <span data-testid="handle" {...drag} />
    </div>
  )
}

/** jsdom has no layout: the sheet is 400 px high. */
function setup() {
  const onClose = vi.fn()
  render(<Sheet onClose={onClose} />)
  const sheet = screen.getByTestId('sheet')
  Object.defineProperty(sheet, 'offsetHeight', { configurable: true, value: 400 })
  return { onClose, sheet, handle: screen.getByTestId('handle') }
}

/** A pointer event at a given time (jsdom ignores timeStamp in the init dict). */
function pointer(type: 'pointerDown' | 'pointerMove' | 'pointerUp', el: HTMLElement, clientY: number, timeStamp: number) {
  const ev = createEvent[type](el, { pointerId: 1, button: 0, clientY })
  Object.defineProperty(ev, 'timeStamp', { value: timeStamp })
  Object.defineProperty(ev, 'pointerId', { value: 1 })
  Object.defineProperty(ev, 'clientY', { value: clientY })
  fireEvent(el, ev)
}

function drag(handle: HTMLElement, dy: number, ms: number) {
  // React falls back to Date.now() for a timeStamp of 0: start at 1000.
  pointer('pointerDown', handle, 100, 1000)
  pointer('pointerMove', handle, 100 + dy, 1000 + ms)
  pointer('pointerUp', handle, 100 + dy, 1000 + ms)
}

describe('rubberBand', () => {
  it('starts at 0, grows slower than the finger and never reaches the sheet height', () => {
    expect(rubberBand(0, 400)).toBe(0)
    expect(rubberBand(100, 400)).toBeCloseTo((1 - 1 / (55 / 400 + 1)) * 400, 6)
    expect(rubberBand(100, 400)).toBeLessThan(100)
    expect(rubberBand(1e6, 400)).toBeLessThan(400)
    expect(rubberBand(200, 400)).toBeGreaterThan(rubberBand(100, 400))
  })
})

describe('useSheetDrag', () => {
  let restore: () => void = () => {}
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    restore()
    vi.useRealTimers()
  })

  it('follows the finger down and rubber-bands upwards', () => {
    restore = mockReducedMotion(false)
    const { sheet, handle } = setup()
    pointer('pointerDown', handle, 100, 1000)
    pointer('pointerMove', handle, 150, 1500)
    expect(sheet.style.translate).toBe('0 50px')
    pointer('pointerMove', handle, 0, 2000)
    expect(sheet.style.translate).toBe(`0 ${-rubberBand(100, 400)}px`)
  })

  it('closes past 30 % of the height', () => {
    restore = mockReducedMotion(false)
    const { onClose, sheet, handle } = setup()
    drag(handle, 130, 2000)
    expect(sheet.style.translate).toBe('0 400px')
    expect(sheet.style.transition).toContain(`translate ${SHEET_CLOSE_MS}ms`)
    expect(onClose).not.toHaveBeenCalled()
    vi.advanceTimersByTime(SHEET_CLOSE_MS)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on a fast flick even when short (over 0.5 px/ms)', () => {
    restore = mockReducedMotion(false)
    const { onClose, handle } = setup()
    drag(handle, 60, 100)
    vi.advanceTimersByTime(SHEET_CLOSE_MS)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('springs back when short and slow', () => {
    restore = mockReducedMotion(false)
    const { onClose, sheet, handle } = setup()
    drag(handle, 100, 2000)
    expect(sheet.style.translate).toBe('0 0')
    expect(sheet.style.transition).toContain(`translate ${SHEET_BACK_MS}ms`)
    vi.advanceTimersByTime(1000)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('with reduced motion it fades out instead of sliding, and returns without motion', () => {
    restore = mockReducedMotion(true)
    const { onClose, sheet, handle } = setup()
    drag(handle, 100, 2000)
    expect(sheet.style.transition).toBe('none')
    drag(handle, 200, 2000)
    expect(sheet.style.opacity).toBe('0')
    expect(sheet.style.transition).toContain('opacity')
    expect(sheet.style.transition).not.toContain('translate')
    vi.advanceTimersByTime(150)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
