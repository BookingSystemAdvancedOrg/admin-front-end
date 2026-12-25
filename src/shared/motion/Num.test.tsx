import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Num } from './Num'
import { REVEAL_WINDOW_MS, resetMotionForTests } from './MotionScope'

const reduced = window.matchMedia
function allowMotion() {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList
}

describe('Num', () => {
  let now = 0
  beforeEach(() => {
    now = 0
    resetMotionForTests()
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      now += 100
      setTimeout(() => cb(now), 0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })
  afterEach(() => {
    window.matchMedia = reduced
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('counts fast at first and lands exactly on the formatted value', async () => {
    allowMotion()
    const { container } = render(<Num>1 250 kr</Num>)
    const el = container.firstChild as HTMLElement
    expect(el.textContent).toBe('0 kr')
    await act(() => new Promise((r) => setTimeout(r, 0)))
    const early = Number(el.textContent!.replace(/\D/g, ''))
    expect(early).toBeGreaterThan(500) // already past half after a tenth of the time
    expect(early).toBeLessThan(1250)
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(el.textContent).toBe('1 250 kr')
  })

  it('reports how far the number has grown so its colour can follow, then clears it', async () => {
    allowMotion()
    const { container } = render(<Num>1 250 kr</Num>)
    const el = container.firstChild as HTMLElement
    expect(el.style.getPropertyValue('--count')).toBe('0.000')
    await act(() => new Promise((r) => setTimeout(r, 0)))
    const mid = Number(el.style.getPropertyValue('--count'))
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(1)
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(el.style.getPropertyValue('--count')).toBe('')
  })

  it('counts on from where it stood when the value changes, as in the console', async () => {
    allowMotion()
    const { container, rerender } = render(<Num>100 kr</Num>)
    const el = container.firstChild as HTMLElement
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(el.textContent).toBe('100 kr')
    rerender(<Num>150 kr</Num>)
    expect(el.textContent).toBe('100 kr')
    await act(() => new Promise((r) => setTimeout(r, 0)))
    const mid = Number(el.textContent!.replace(/\D/g, ''))
    expect(mid).toBeGreaterThan(100)
    expect(mid).toBeLessThan(150)
    expect(el.style.getPropertyValue('--count')).toBe('')
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(el.textContent).toBe('150 kr')
  })

  it.each([
    [undefined, 450],
    ['service' as const, 300],
  ])('lands within its time (pace %s: %i ms)', async (pace, ms) => {
    allowMotion()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      setTimeout(() => cb(now), 0)
      return 1
    })
    const at = async (t: number) => {
      now = t
      await act(() => new Promise((r) => setTimeout(r, 5)))
    }
    // I "service" börjar alla tal samtidigt, även med en plats i raden.
    const { container } = render(<Num pace={pace} delayMs={pace ? 120 : 0}>1 250 kr</Num>)
    const el = container.firstChild as HTMLElement
    await at(ms - 60)
    expect(el.style.getPropertyValue('--count')).not.toBe('')
    await at(ms)
    expect(el.textContent).toBe('1 250 kr')
    expect(el.style.getPropertyValue('--count')).toBe('')
  })

  it('stands still when it first appears long after the page was shown', () => {
    allowMotion()
    render(<Num>1 kr</Num>)
    now += REVEAL_WINDOW_MS + 1
    const { container } = render(<Num>1 250 kr</Num>)
    expect(container.firstChild!.textContent).toBe('1 250 kr')
  })

  it('shows the value at once with reduced motion', () => {
    const { container } = render(<Num>6,9 %</Num>)
    expect(container.firstChild!.textContent).toBe('6,9 %')
  })
})

describe('Num digit roll', () => {
  afterEach(() => {
    vi.useRealTimers()
    window.matchMedia = reduced
  })

  it('a one-step change rolls only the changed digit, and ends on the plain value', () => {
    vi.useFakeTimers()
    allowMotion()
    resetMotionForTests()
    const { container, rerender } = render(<Num>14</Num>)
    const el = container.firstChild as HTMLElement
    act(() => vi.advanceTimersByTime(REVEAL_WINDOW_MS + 1000))
    // Fönstret för uppräkningen är över: värdet står.
    rerender(<Num>13</Num>)
    const cells = el.querySelectorAll('.roll-cell')
    expect(cells).toHaveLength(1)
    expect(cells[0].querySelector('.roll-old')!.textContent).toBe('4')
    expect(cells[0].querySelector('.roll-new')!.textContent).toBe('3')
    // Skärmläsare får slutvärdet, rullningen är dold för dem.
    expect(el.querySelector('.sr-only')!.textContent).toBe('13')
    expect(el.querySelector('.roll')!.getAttribute('aria-hidden')).toBe('true')
    act(() => vi.advanceTimersByTime(300))
    expect(el.textContent).toBe('13')
    expect(el.querySelector('.roll')).toBeNull()
  })

  it('with reduced motion the new value just stands there (no roll, no transform)', () => {
    const { container, rerender } = render(<Num>4</Num>)
    rerender(<Num>3</Num>)
    const el = container.firstChild as HTMLElement
    expect(el.textContent).toBe('3')
    expect(el.querySelector('.roll')).toBeNull()
    expect(el.style.transform).toBe('')
  })
})
