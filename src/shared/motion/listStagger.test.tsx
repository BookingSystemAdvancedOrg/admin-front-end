import { act, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MotionScope, claimListStagger, resetMotionForTests } from './MotionScope'
import { STAGGER_HOLD_MS, useListStagger } from './stagger'

function List({ ready }: { ready: boolean }) {
  const on = useListStagger('rows', ready)
  return <p data-testid="list">{on ? 'stagger' : 'still'}</p>
}

const nav = { go: (() => {}) as (to: string) => void }
function Nav() {
  const navigate = useNavigate()
  useEffect(() => {
    nav.go = navigate
  }, [navigate])
  return null
}

function app(ready: boolean) {
  return (
    <MemoryRouter initialEntries={['/a']}>
      <Nav />
      <Routes>
        <Route path="*" element={<MotionScope><List ready={ready} /></MotionScope>} />
      </Routes>
    </MemoryRouter>
  )
}

describe('claimListStagger', () => {
  beforeEach(resetMotionForTests)

  it('says yes once per list and page visit', () => {
    render(app(false))
    expect(claimListStagger('x')).toBe(true)
    expect(claimListStagger('x')).toBe(false)
    expect(claimListStagger('y')).toBe(true)
  })

  it('a new page visit lets the list in again', () => {
    render(app(false))
    expect(claimListStagger('x')).toBe(true)
    act(() => nav.go('/b'))
    expect(claimListStagger('x')).toBe(true)
  })
})

describe('useListStagger', () => {
  beforeEach(() => {
    resetMotionForTests()
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('staggers the first render with data, then turns off and never again in the same visit', () => {
    const { rerender, unmount } = render(app(false))
    expect(screen.getByTestId('list')).toHaveTextContent('still')
    rerender(app(true))
    expect(screen.getByTestId('list')).toHaveTextContent('stagger')
    act(() => vi.advanceTimersByTime(STAGGER_HOLD_MS))
    expect(screen.getByTestId('list')).toHaveTextContent('still')
    // A refetch remounts the list in the same visit: no second stagger.
    unmount()
    render(app(true))
    expect(screen.getByTestId('list')).toHaveTextContent('still')
  })
})
