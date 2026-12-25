import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MenuItem } from './menuApi'
import { ApiError } from '../../shared/api'

function item(over: Partial<MenuItem> = {}): MenuItem {
  return {
    menuItemId: 'm1', name: 'Toast Skagen', description: '', price: 145, category: 'starters', imageKey: null, active: true,
    createdBy: 'u', createdAt: '2026-11-01T10:00:00Z', updatedBy: 'u', updatedAt: '2026-11-01T10:00:00Z', ...over,
  }
}

const api = vi.hoisted(() => ({
  items: [] as unknown[],
  fail: null as Error | null,
  configured: false,
  update: vi.fn(),
}))

vi.mock('../../shared/api', async (orig) => ({ ...(await orig<typeof import('../../shared/api')>()), isApiConfigured: () => api.configured }))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'u1' }) }))
vi.mock('../../shared/location', () => ({ useLocationId: () => ({ locationId: 'l1', resolving: false }) }))
vi.mock('../../shared/tenant', () => ({
  useTenant: () => ({ tenant: { locations: [{ locationId: 'l1', timezone: 'Europe/Stockholm' }], entitlements: { features: {} } }, locationId: 'l1' }),
  currentLocation: () => ({ locationId: 'l1', timezone: 'Europe/Stockholm' }),
}))
vi.mock('../../shared/live', () => ({ useLiveRefresh: () => undefined }))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: () => null }))
vi.mock('../bestallningar/printApi', () => ({ getRouting: vi.fn().mockResolvedValue(null), saveCategoryRouting: vi.fn() }))
vi.mock('./menuApi', async (orig) => ({
  ...(await orig<typeof import('./menuApi')>()),
  listMenuItems: vi.fn(async () => {
    if (api.fail) throw api.fail
    return api.items
  }),
  getMenuCategories: vi.fn(async () => ({ categories: [{ categoryId: 'starters', name: 'Förrätter' }], version: 1 })),
  updateMenuItem: (...args: unknown[]) => api.update(...args),
}))

import MenyPage from './MenyPage'

beforeEach(() => {
  api.items = []
  api.fail = null
  api.configured = false
})

describe('MenyPage order', () => {
  it('lists the dishes as the guest sees them: category order, then name in Swedish, unknown last', async () => {
    api.items = [
      item({ menuItemId: 'a', name: 'Öl', category: 'x-gone' }),
      item({ menuItemId: 'b', name: 'Östronsoppa' }),
      item({ menuItemId: 'c', name: 'Anka' , active: false }),
      item({ menuItemId: 'd', name: 'Ärtsoppa' }),
    ]
    render(<MenyPage />)
    await screen.findByText('Anka')
    expect(screen.getAllByRole('row').slice(1).map((r) => r.querySelector('.cell-strong')?.firstChild?.textContent ?? r.textContent)).toEqual([
      'Förrätter 3', 'Anka', 'Ärtsoppa', 'Östronsoppa', 'Övrigt 1', 'Öl',
    ])
    expect(screen.queryByRole('columnheader', { name: 'Kategori' })).toBeNull()
  })
})

describe('MenyPage empty and mock states', () => {
  it('an empty menu is a receipt with one action, and no bare table header', async () => {
    render(<MenyPage />)
    expect(await screen.findByText('Inga rätter än')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lägg till rätt' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Rätt' })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('the header comes back with the first dish', async () => {
    api.items = [item()]
    render(<MenyPage />)
    await screen.findByText('Toast Skagen')
    expect(screen.getByRole('columnheader', { name: 'Rätt' })).toBeInTheDocument()
  })

  it('without an API (mock mode) the restaurant never sees the env var: just the empty menu', async () => {
    api.fail = new Error('VITE_API_BASE_URL är inte satt - appen kör på mockdata. Se docs/BACKEND-KOPPLING.md.')
    render(<MenyPage />)
    expect(await screen.findByText('Inga rätter än')).toBeInTheDocument()
    expect(screen.queryByText(/VITE_API_BASE_URL/)).toBeNull()
  })

  it('the two tickets filter the list, and no match offers Rensa filter', async () => {
    api.items = [item(), item({ menuItemId: 'm2', name: 'Sill', active: false })]
    render(<MenyPage />)
    await screen.findByText('Toast Skagen')
    const off = screen.getByRole('button', { name: 'Avstängda 1' })
    fireEvent.click(off)
    expect(off).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('Toast Skagen')).toBeNull()
    fireEvent.click(off)
    expect(screen.getByText('Toast Skagen')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aktiva 1 av 2' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.change(screen.getByLabelText('Sök rätt'), { target: { value: 'zzz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rensa filter' }))
    expect(screen.getByText('Sill')).toBeInTheDocument()
  })

  it('with an API a failed load still says who acts (Booqys fel), with no table header', async () => {
    api.configured = true
    api.fail = new ApiError(500, 'boom')
    render(<MenyPage />)
    expect(await screen.findByText(/Menyn kunde inte visas/)).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Rätt' })).toBeNull()
  })
})
