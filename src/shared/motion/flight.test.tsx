import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useTicketFlight } from './flight'
import { mockAnimate, mockReducedMotion } from '../../test/motion'

function Board({ waiting }: { waiting: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useTicketFlight(ref)
  return (
    <div ref={ref}>
      {waiting && <div className="ticket" data-ticket="t4">Anna, 2</div>}
      <div data-ticket-target="t4">Bord 4</div>
    </div>
  )
}

describe('useTicketFlight', () => {
  let restore: (() => void)[] = []
  afterEach(() => {
    restore.forEach((r) => r())
    restore = []
    document.body.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove())
  })

  it('flies a copy of a ticket that left to its table, then removes the copy and squashes the table', () => {
    restore.push(mockReducedMotion(false))
    const anim = mockAnimate()
    restore.push(anim.restore)
    const { rerender, getByText } = render(<Board waiting />)
    rerender(<Board waiting={false} />)
    const clone = document.body.querySelector<HTMLElement>(':scope > div[aria-hidden="true"]')
    expect(clone).not.toBeNull()
    expect(clone!.style.position).toBe('fixed')
    expect(clone!.style.pointerEvents).toBe('none')
    expect(clone!.textContent).toBe('Anna, 2')
    expect(clone!.firstElementChild).toHaveClass('ticket', 'is-flying')
    expect(anim.moved()).toBe(true)
    // The y animation finishing lands the ticket: copy gone, table squashes.
    const fly = anim.calls.find((c) => c.el === clone!.firstElementChild)!
    const handle = (HTMLElement.prototype.animate as unknown as { mock: { results: { value: Animation }[] } }).mock.results[anim.calls.indexOf(fly)].value
    handle.onfinish?.(new Event('finish') as AnimationPlaybackEvent)
    expect(clone!.isConnected).toBe(false)
    expect(anim.calls.some((c) => c.el === getByText('Bord 4'))).toBe(true)
  })

  it('does nothing with reduced motion', () => {
    restore.push(mockReducedMotion(true))
    const anim = mockAnimate()
    restore.push(anim.restore)
    const { rerender } = render(<Board waiting />)
    rerender(<Board waiting={false} />)
    expect(document.body.querySelector(':scope > div[aria-hidden="true"]')).toBeNull()
    expect(anim.calls).toHaveLength(0)
  })
})
