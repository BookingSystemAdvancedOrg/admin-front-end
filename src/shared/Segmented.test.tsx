import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Segmented } from './Segmented'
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

describe('Segmented thumb', () => {
  it('is one whole pill of the size of the active tab, never pieces that can come apart', () => {
    const w = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
    const h = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    const { container } = render(<Harness />)
    const thumbs = container.querySelectorAll<HTMLElement>('.segctl-thumb')
    expect(thumbs).toHaveLength(1)
    expect(thumbs[0].children).toHaveLength(0)
    expect(thumbs[0]).toHaveStyle({ width: '100px', height: '40px' })
    expect(thumbs[0].style.transform).toMatch(/^translate3d\(/)
    w.mockRestore()
    h.mockRestore()
  })
})
