import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminLayout } from './AdminLayout'
import { PHONE_NAV_QUERY } from './dock'

vi.mock('../features/auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 'u1', groups: [], logout: () => {} }),
}))
const tenant = { tenantId: 't1', name: 'Roma', role: 'owner_user', locations: [], entitlements: { maxLocations: null, features: { ordering: true, catering: true, phoneAgent: true } } }
vi.mock('./tenant', async (orig) => ({
  ...(await orig<typeof import('./tenant')>()),
  useTenant: () => ({ tenant, status: 'ready', error: null, locationId: 'l1', refresh: async () => null }),
}))
vi.mock('../features/dpa/DpaBanner', () => ({ DpaBanner: () => null }))
vi.mock('./orderAlert/OrderAlert', () => ({ OrderAlert: () => null }))
vi.mock('./orderAlert/store', async (orig) => ({
  ...(await orig<typeof import('./orderAlert/store')>()),
  useWaitingCounts: () => ({ orders: 2, catering: 0 }),
}))
vi.mock('./callbacksStore', () => ({ useWaitingCallbacks: () => 1 }))

const realMatchMedia = window.matchMedia
afterEach(() => {
  window.matchMedia = realMatchMedia
})

const renderShell = () => render(
  <MemoryRouter>
    <Routes>
      <Route element={<AdminLayout />}>
        <Route path="*" element={<main className="admin-main">Sidan</main>} />
      </Route>
    </Routes>
  </MemoryRouter>,
)

describe('AdminLayout shell', () => {
  it('shows what waits beside its page in the sidebar', () => {
    renderShell()
    const nav = screen.getByRole('navigation', { name: 'Huvudmeny' })
    expect(within(nav).getByRole('link', { name: 'Beställningar, 2 nya' })).toHaveTextContent('2')
    expect(within(nav).getByRole('link', { name: 'Telefon, 1 ny' })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Catering' })).toBeInTheDocument()
  })

  it('shows it on the phone bar, on Mer and in the sheet', () => {
    window.matchMedia = (query: string) =>
      ({ matches: query === PHONE_NAV_QUERY, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }) as unknown as MediaQueryList
    renderShell()
    const dock = screen.getByRole('navigation', { name: 'Snabbmeny' })
    expect(within(dock).getByRole('link', { name: 'Beställningar, 2 nya' })).toHaveTextContent('2')
    fireEvent.click(within(dock).getByRole('button', { name: 'Mer, något väntar' }))
    expect(within(screen.getByRole('dialog', { name: 'Mer' })).getByRole('link', { name: 'Telefon, 1 ny' })).toBeInTheDocument()
  })

  it('starts with a skip link that moves focus to the content', async () => {
    const { container } = renderShell()
    const skip = screen.getByRole('link', { name: 'Till innehållet' })
    expect(container.querySelector('.admin-shell')!.firstElementChild).toBe(skip)
    await screen.findByText('Sidan')
    fireEvent.click(skip)
    expect(document.activeElement).toBe(container.querySelector('main.admin-main'))
  })
})
