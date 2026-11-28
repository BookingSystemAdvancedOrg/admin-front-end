import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRESS_MIN_MS, installPress, pressIn, signal } from './press'

describe('pressIn', () => {
  afterEach(() => vi.useRealTimers())

  it('squeezes on press and lets go on release, after at least the minimum', () => {
    vi.useFakeTimers()
    const btn = document.createElement('button')
    const release = pressIn(btn)
    expect(btn.classList.contains('is-pressed')).toBe(true)
    release()
    // a very quick tap still shows the squeeze for PRESS_MIN_MS
    expect(btn.classList.contains('is-pressed')).toBe(true)
    vi.advanceTimersByTime(PRESS_MIN_MS)
    expect(btn.classList.contains('is-pressed')).toBe(false)
    expect(btn.classList.contains('is-released')).toBe(true)
    vi.advanceTimersByTime(200)
    expect(btn.classList.contains('is-released')).toBe(false)
  })

  it('dims a text link instead of squeezing it', () => {
    const a = document.createElement('a')
    a.href = '#'
    pressIn(a)
    expect(a.classList.contains('is-pressed-text')).toBe(true)
  })

  it('releases only once', () => {
    vi.useFakeTimers()
    const btn = document.createElement('button')
    const release = pressIn(btn)
    vi.advanceTimersByTime(PRESS_MIN_MS)
    release()
    release()
    expect(btn.classList.contains('is-pressed')).toBe(false)
  })

  it("adds the squeeze to the element's own transition inline and gives it back after", () => {
    vi.useFakeTimers()
    const btn = document.createElement('button')
    btn.style.transition = 'color 1s'
    document.body.appendChild(btn)
    const release = pressIn(btn)
    expect(btn.style.transition).toContain('scale')
    release()
    vi.advanceTimersByTime(PRESS_MIN_MS + 200)
    expect(btn.style.transition).toBe('color 1s')
    btn.remove()
  })
})

describe('signal (the click rings, as in Booqy Console)', () => {
  const realMatch = window.matchMedia
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  })
  afterEach(() => {
    window.matchMedia = realMatch
    vi.useRealTimers()
    document.querySelectorAll('.press-ripple').forEach((r) => r.remove())
  })

  function tap(target: Element, x = 40, y = 60) {
    const e = new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, button: 0 })
    Object.defineProperty(e, 'pointerType', { value: 'mouse' })
    Object.defineProperty(e, 'pointerId', { value: 1 })
    target.dispatchEvent(e)
  }

  it('draws a dot with two rings where you press and cleans up', () => {
    vi.useFakeTimers()
    signal(12, 34)
    const ripple = document.querySelector('.press-ripple') as HTMLElement
    expect(ripple).not.toBeNull()
    expect(ripple.className).toBe('press-ripple')
    expect(ripple.style.left).toBe('12px')
    expect(ripple.style.top).toBe('34px')
    expect(ripple.getAttribute('aria-hidden')).toBe('true')
    vi.advanceTimersByTime(620)
    expect(document.querySelector('.press-ripple')).toBeNull()
  })

  it('rings on every press in the app: empty space, a table cell, a disabled button', () => {
    installPress()
    const empty = document.createElement('div')
    const table = document.createElement('table')
    table.className = 'data-table'
    table.innerHTML = '<tbody><tr><td>Rad</td></tr></tbody>'
    const off = document.createElement('button')
    off.disabled = true
    document.body.append(empty, table, off)
    for (const el of [empty, table.querySelector('td')!, off]) tap(el)
    expect(document.querySelectorAll('.press-ripple')).toHaveLength(3)
    document.querySelectorAll('.press-ripple').forEach((r) => expect(r.className).toBe('press-ripple'))
    empty.remove()
    table.remove()
    off.remove()
  })

  it('a right click draws nothing', () => {
    installPress()
    const e = new MouseEvent('pointerdown', { bubbles: true, button: 2 })
    Object.defineProperty(e, 'pointerType', { value: 'mouse' })
    document.body.dispatchEvent(e)
    expect(document.querySelector('.press-ripple')).toBeNull()
  })
})
