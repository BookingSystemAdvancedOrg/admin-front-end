import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useFlipList } from './flip'
import { mockAnimate, mockReducedMotion } from '../../test/motion'

function List({ ids }: { ids: string[] }) {
  const ref = useRef<HTMLDivElement>(null)
  useFlipList(ref)
  return <div ref={ref}>{ids.map((id) => <div key={id} data-flip={id}>{id}</div>)}</div>
}

describe('useFlipList (the Bokningar row move)', () => {
  let anim: ReturnType<typeof mockAnimate>
  let motion: () => void
  let orig: typeof HTMLElement.prototype.getBoundingClientRect
  let order: string[] = []
  beforeEach(() => {
    anim = mockAnimate()
    motion = mockReducedMotion(false)
    orig = HTMLElement.prototype.getBoundingClientRect
    // Raderna står där ordningen säger, 64 px var (jsdom ritar inget).
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const i = this.dataset.flip ? order.indexOf(this.dataset.flip) : 0
      return { top: i * 64, left: 0, width: 100, height: 64, bottom: i * 64 + 64, right: 100, x: 0, y: i * 64, toJSON: () => ({}) } as DOMRect
    }
  })
  afterEach(() => {
    anim.restore()
    motion()
    HTMLElement.prototype.getBoundingClientRect = orig
  })

  function show(ids: string[], rerender?: (ui: React.ReactElement) => void) {
    order = ids
    if (rerender) {
      rerender(<List ids={ids} />)
      return null
    }
    return render(<List ids={ids} />)
  }

  it('a row that changes place glides from where it was (transform only)', () => {
    const { rerender } = show(['a', 'b', 'c'])!
    show(['b', 'c', 'a'], rerender)
    expect(anim.moved()).toBe(true)
  })

  it('with reduced motion nothing gets a transform', () => {
    const restore = mockReducedMotion(true)
    const { rerender } = show(['a', 'b', 'c'])!
    show(['b', 'c', 'a'], rerender)
    expect(anim.moved()).toBe(false)
    restore()
  })

  it('a new row feeds in like a printed ticket', () => {
    const { rerender } = show(['a', 'b', 'c', 'd'])!
    show(['a', 'new', 'b', 'c', 'd'], rerender)
    const feed = anim.calls.find((c) => (c.el as HTMLElement).dataset.flip === 'new')
    expect(feed?.frames[0]).toMatchObject({ clipPath: 'inset(0 0 100% 0)', opacity: 0 })
  })

  it('a refetch with the same rows does nothing', () => {
    const { rerender } = show(['a', 'b'])!
    show(['a', 'b'], rerender)
    expect(anim.calls).toHaveLength(0)
  })
})
