import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminLayout } from '../AdminLayout'

vi.mock('../../features/auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 'u1', groups: [], logout: () => {} }),
}))
vi.mock('../tenant', async (orig) => ({
  ...(await orig<typeof import('../tenant')>()),
  useTenant: () => ({
    tenant: { tenantId: 't1', name: 'Roma', role: 'owner_user', locations: [], entitlements: { maxLocations: null, features: { reservations: true } } },
    status: 'ready', error: null, locationId: null, refresh: async () => null,
  }),
}))
vi.mock('../../features/dpa/DpaBanner', () => ({ DpaBanner: () => null }))

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

function renderAt(path = '/') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="*" element={<Where />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('page transitions', () => {
  const doc = document as unknown as Record<string, unknown>
  let start: ReturnType<typeof vi.fn>
  beforeEach(() => {
    start = vi.fn((update: () => void) => {
      update()
      return { finished: Promise.resolve() }
    })
    doc.startViewTransition = start
  })
  afterEach(() => {
    delete doc.startViewTransition
    delete document.documentElement.dataset.vt
  })

  it('every sidebar link carries the view transition', () => {
    renderAt()
    const nav = screen.getByRole('navigation', { name: 'Huvudmeny' })
    for (const a of within(nav).getAllByRole('link')) expect(a).toHaveAttribute('data-vt', 'page')
  })

  it('a sidebar click changes the page inside a view transition', () => {
    renderAt('/')
    fireEvent.click(screen.getByRole('link', { name: 'Bokningar' }))
    expect(start).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('where')).toHaveTextContent('/bokningar')
  })

  it('a click with Cmd (new tab) or to the same page is left to the browser', () => {
    renderAt('/bokningar')
    fireEvent.click(screen.getByRole('link', { name: 'Bokningar' }))
    fireEvent.click(screen.getByRole('link', { name: 'Statistik' }), { metaKey: true })
    expect(start).not.toHaveBeenCalled()
  })

  it('without the API the page changes at once, as before', () => {
    delete doc.startViewTransition
    renderAt('/')
    fireEvent.click(screen.getByRole('link', { name: 'Statistik' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/statistik')
  })
})

describe('page transitions in a BrowserRouter (navigation inside startTransition)', () => {
  const doc = document as unknown as Record<string, unknown>
  afterEach(() => {
    delete doc.startViewTransition
    delete document.documentElement.dataset.vt
    window.history.replaceState(null, '', '/')
  })

  it('the new snapshot is taken only when the new page is in the DOM', async () => {
    window.history.replaceState(null, '', '/')
    // Like the browser: the new snapshot is taken when the update callback
    // returns, or when the promise it returns resolves.
    let snapshot: string | null = null
    doc.startViewTransition = vi.fn((update: () => void | Promise<void>) => {
      const take = () => {
        snapshot = screen.getByTestId('where').textContent
      }
      const out = update()
      const finished = out && typeof (out as Promise<void>).then === 'function' ? (out as Promise<void>).then(take) : Promise.resolve(take())
      return { finished }
    })
    render(
      <BrowserRouter>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route path="*" element={<Where />} />
          </Route>
        </Routes>
      </BrowserRouter>,
    )
    fireEvent.click(screen.getByRole('link', { name: 'Bokningar' }))
    await waitFor(() => expect(snapshot).not.toBeNull())
    expect(snapshot).toBe('/bokningar')
  })
})

