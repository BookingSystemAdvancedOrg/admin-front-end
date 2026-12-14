import { fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminLayout } from './AdminLayout'
import { resetMotionForTests } from './motion/MotionScope'

vi.mock('../features/auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 'u1', groups: [], logout: () => {} }),
}))
vi.mock('./tenant', async (orig) => ({
  ...(await orig<typeof import('./tenant')>()),
  useTenant: () => ({
    tenant: { tenantId: 't1', name: 'Roma', role: 'owner_user', locations: [], entitlements: { maxLocations: null, features: { reservations: true } } },
    status: 'ready', error: null, locationId: null, refresh: async () => null,
  }),
}))
vi.mock('../features/dpa/DpaBanner', () => ({ DpaBanner: () => null }))

/** jsdom has no layout: every nav row is 200 x 40, stacked 44 px apart. */
function fakeLayout() {
  const w = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const rows = Array.from(document.querySelectorAll('.admin-nav-item'))
    const i = rows.indexOf(this)
    const top = i < 0 ? 0 : i * 44
    return { left: 0, top, width: i < 0 ? 240 : 200, height: i < 0 ? 800 : 40, right: 200, bottom: top + 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect
  })
  return () => {
    w.mockRestore()
    rect.mockRestore()
  }
}

describe('sidebar nav pill', () => {
  let restore = () => {}
  beforeEach(() => {
    resetMotionForTests()
    // The sidebar pour has already played this login.
    localStorage.setItem('booqy-motion-seen', '1')
    restore = fakeLayout()
  })
  afterEach(() => {
    restore()
    localStorage.removeItem('booqy-motion-seen')
  })

  it('moves to the active row with a transform and keeps the row size at rest', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route path="*" element={<p>sida</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const pill = container.querySelector<HTMLElement>('.nav-pill')!
    expect(container.querySelector('.admin-sidebar')).toHaveClass('has-pill')
    expect(pill.style.transform).toMatch(/^translate3d\(0px, \d+px, 0\)$/)
    expect(pill.style.width).toBe('200px')
    expect(pill.style.height).toBe('40px')
    const before = pill.style.transform
    fireEvent.click(screen.getByRole('link', { name: 'Bokningar' }))
    expect(pill.style.transform).not.toBe(before)
    expect(pill.style.width).toBe('200px')
  })

  it('animates only transform and opacity in CSS', () => {
    const css = readFileSync(resolve(__dirname, 'admin.css'), 'utf8')
    const block = css.slice(css.indexOf('.nav-pill {'), css.indexOf('}', css.indexOf('.nav-pill {')))
    const transition = block.slice(block.indexOf('transition:'))
    expect(transition).toMatch(/transform/)
    expect(transition).not.toMatch(/\b(width|height)\b/)
  })
})
