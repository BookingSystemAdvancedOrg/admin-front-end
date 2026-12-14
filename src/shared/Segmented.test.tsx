import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Segmented } from './Segmented'
import { thumbParts } from './segmentedThumb'
import { mockReducedMotion } from '../test/motion'

const KEY = 'segmented-test-view'

function Harness() {
  // Som Karta/Kort: valet sparas och läses tillbaka.
  const [view, setView] = useState<'karta' | 'kort'>(() => (localStorage.getItem(KEY) === 'kort' ? 'kort' : 'karta'))
  return (
    <Segmented
      label="Visa som"
      value={view}
      onChange={(v) => {
        setView(v)
        localStorage.setItem(KEY, v)
      }}
      options={[
        { value: 'karta', label: 'Karta' },
        { value: 'kort', label: 'Kort' },
      ]}
    />
  )
}

describe('Segmented', () => {
  afterEach(() => localStorage.removeItem(KEY))

  it('is a tablist: a click selects the tab and the stored view follows', () => {
    render(<Harness />)
    expect(screen.getByRole('tablist', { name: 'Visa som' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Karta' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: 'Kort' }))
    expect(screen.getByRole('tab', { name: 'Kort' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Karta' })).toHaveAttribute('aria-selected', 'false')
    expect(localStorage.getItem(KEY)).toBe('kort')
  })

  it('keeps the stored choice after a remount', () => {
    localStorage.setItem(KEY, 'kort')
    render(<Harness />)
    expect(screen.getByRole('tab', { name: 'Kort' })).toHaveAttribute('aria-selected', 'true')
  })

  it('moves with the arrow keys, Home and End (roving focus)', () => {
    render(<Harness />)
    const karta = screen.getByRole('tab', { name: 'Karta' })
    const kort = screen.getByRole('tab', { name: 'Kort' })
    expect(karta).toHaveAttribute('tabindex', '0')
    expect(kort).toHaveAttribute('tabindex', '-1')
    karta.focus()
    fireEvent.keyDown(karta, { key: 'ArrowRight' })
    expect(kort).toHaveAttribute('aria-selected', 'true')
    expect(kort).toHaveFocus()
    fireEvent.keyDown(kort, { key: 'Home' })
    expect(karta).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(karta, { key: 'End' })
    expect(kort).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(kort, { key: 'ArrowLeft' })
    expect(karta).toHaveAttribute('aria-selected', 'true')
  })

  it('as a toggle (2D/3D) the buttons say pressed instead', () => {
    render(<Segmented kind="pressed" label="Vy" value="3d" onChange={() => {}} options={[{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]} />)
    expect(screen.getByRole('group', { name: 'Vy' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '3D' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('with reduced motion the thumb never gets a transform or a transition', () => {
    const restore = mockReducedMotion(true)
    const { container } = render(<Harness />)
    fireEvent.click(screen.getByRole('tab', { name: 'Kort' }))
    const thumb = container.querySelector<HTMLElement>('.segctl-thumb')
    expect(thumb?.style.transform ?? '').toBe('')
    expect(thumb?.style.transition ?? '').toBe('')
    restore()
  })
})

describe('Segmented thumb (transform only)', () => {
  it('is two round caps and a stretched middle, placed with transforms', () => {
    expect(thumbParts({ x: 4, y: 4, w: 120, h: 40 })).toEqual([
      'translate3d(4px, 4px, 0)',
      'translate3d(24px, 4px, 0) scaleX(80)',
      'translate3d(84px, 4px, 0)',
    ])
    // a tab narrower than it is high: the caps overlap, the middle is gone
    expect(thumbParts({ x: 0, y: 0, w: 30, h: 40 })[1]).toBe('translate3d(20px, 0px, 0) scaleX(0)')
  })

  it('renders the parts when the active tab has a size, and animates only transform in CSS', () => {
    const w = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
    const h = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    const { container } = render(<Harness />)
    const parts = container.querySelectorAll<HTMLElement>('.segctl-thumb > i')
    expect(parts).toHaveLength(3)
    for (const p of parts) expect(p.style.transform).toMatch(/^translate3d\(/)
    expect(container.querySelector<HTMLElement>('.segctl-thumb')!.style.clipPath).toBe('')
    w.mockRestore()
    h.mockRestore()
    const css = readFileSync(resolve(__dirname, 'segmented.css'), 'utf8')
    const transitions = css.match(/transition:[^;]+;/g) ?? []
    expect(transitions.join(' ')).not.toMatch(/clip-path|width|height/)
  })
})

