import { act, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lazy } from 'react'
import { AdminLayout } from './AdminLayout'
import { PLAN_CHANGED_EVENT } from './api'

let tenant: Record<string, unknown>
const loadTenant = vi.fn(async () => null)
vi.mock('../features/auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 'u1', groups: [], logout: () => {} }),
}))
vi.mock('./tenant', async (orig) => ({
  ...(await orig<typeof import('./tenant')>()),
  useTenant: () => ({ tenant, status: 'ready', error: null, locationId: null, refresh: async () => null }),
  loadTenant: (...a: unknown[]) => loadTenant(...(a as [])),
}))
vi.mock('../features/dpa/DpaBanner', () => ({ DpaBanner: () => null }))

function owner(features: Record<string, boolean>, role = 'owner_user') {
  tenant = { tenantId: 't1', name: 'Roma', role, locations: [], entitlements: { maxLocations: null, features } }
}

function navLabels(): string[] {
  const nav = screen.getByRole('navigation', { name: 'Huvudmeny' })
  return within(nav).getAllByRole('link').map((a) => a.textContent ?? '')
}

function renderLayout() {
  render(
    <MemoryRouter>
      <AdminLayout />
    </MemoryRouter>,
  )
}

const NEW = ['Personalliggare', 'Kunder', 'Presentkort']

describe('AdminLayout sidebar', () => {
  beforeEach(() => owner({}))

  it('hides the new items and Marknadsföring while their features are off', () => {
    renderLayout()
    const labels = navLabels()
    for (const l of [...NEW, 'Marknadsföring']) expect(labels).not.toContain(l)
    expect(labels).toEqual(['Översikt', 'Statistik', 'Meny', 'Personal'])
  })

  it('shows Bokningar and Layout only with reservations in the plan, Layout also with ordering', () => {
    owner({ reservations: true })
    renderLayout()
    expect(navLabels()).toEqual(['Översikt', 'Statistik', 'Bokningar', 'Meny', 'Layout', 'Personal'])
  })

  it('removes Catering from the menu when the plan no longer has it', () => {
    owner({ catering: true })
    const { rerender } = render(<MemoryRouter><AdminLayout /></MemoryRouter>)
    expect(navLabels()).toContain('Catering')
    owner({})
    rerender(<MemoryRouter><AdminLayout /></MemoryRouter>)
    expect(navLabels()).not.toContain('Catering')
  })

  it('shows the new items in contract order when on', () => {
    owner({ reservations: true, catering: true, personalliggare: true, guestCrm: true, giftCards: true, marketing: true })
    renderLayout()
    expect(navLabels()).toEqual([
      'Översikt', 'Statistik', 'Bokningar', 'Catering', 'Personalliggare',
      'Meny', 'Layout', 'Personal', 'Kunder', 'Presentkort', 'Marknadsföring',
    ])
  })

  it('keeps Inställningar, Hjälp and Ladda ner appen at the foot of the menu', () => {
    renderLayout()
    const foot = screen.getByRole('navigation', { name: 'Inställningar och hjälp' })
    expect(within(foot).getAllByRole('link').map((a) => a.textContent)).toEqual(['Inställningar', 'Hjälp', 'Ladda ner appen'])
  })

  it('shows Marknadsföring when any one of its four features is on', () => {
    owner({ googleBusiness: true })
    renderLayout()
    expect(navLabels()).toContain('Marknadsföring')
  })

  it('hides owner-only items from staff', () => {
    owner({ personalliggare: true, guestCrm: true, giftCards: true, metaAds: true }, 'staff_user')
    renderLayout()
    const labels = navLabels()
    expect(labels).toContain('Personalliggare')
    expect(labels).toContain('Kunder')
    for (const l of ['Personal', 'Presentkort', 'Marknadsföring']) expect(labels).not.toContain(l)
  })

  it('hides Telefon and Evenemang while phoneAgent and events are off', () => {
    owner({ personalliggare: true })
    renderLayout()
    const labels = navLabels()
    expect(labels).not.toContain('Telefon')
    expect(labels).not.toContain('Evenemang')
  })

  it('shows Telefon after Personalliggare and Evenemang after Personal when on', () => {
    owner({ reservations: true, personalliggare: true, phoneAgent: true, events: true })
    renderLayout()
    expect(navLabels()).toEqual([
      'Översikt', 'Statistik', 'Bokningar', 'Personalliggare', 'Telefon',
      'Meny', 'Layout', 'Personal', 'Evenemang',
    ])
  })

  it('shows Telefon and Evenemang to staff', () => {
    owner({ phoneAgent: true, events: true }, 'staff_user')
    renderLayout()
    const labels = navLabels()
    expect(labels).toContain('Telefon')
    expect(labels).toContain('Evenemang')
  })
})

describe('AdminLayout command palette', () => {
  const options = () => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))
    })
    const dialog = screen.getByRole('dialog', { name: 'Sök och kommandon' })
    return within(dialog).getAllByRole('option').map((o) => o.textContent ?? '')
  }

  it('offers Ny bokning and Bokningar only with reservations in the plan', () => {
    owner({ ordering: true })
    renderLayout()
    const off = options()
    expect(off.some((o) => o.includes('Ny bokning'))).toBe(false)
    expect(off.some((o) => o.startsWith('Bokningar'))).toBe(false)
    expect(off.some((o) => o.startsWith('Beställningar'))).toBe(true)
  })

  it('offers them when the plan has reservations', () => {
    owner({ reservations: true })
    renderLayout()
    const on = options()
    expect(on.some((o) => o.includes('Ny bokning'))).toBe(true)
    expect(on.some((o) => o.startsWith('Bokningar'))).toBe(true)
  })
})

describe('AdminLayout role gate', () => {
  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route index element={<p>Översiktssidan</p>} />
            <Route path="personal" element={<p>Personalsidan</p>} />
            <Route path="bokningar" element={<p>Bokningssidan</p>} />
            <Route path="bokningar/ny" element={<p>Ny bokning</p>} />
            <Route path="cateringkalkyl" element={<p>Cateringinställningar</p>} />
            <Route path="layout" element={<p>Layoutsidan</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  it('sends staff from an owner page to Översikt with a notice', () => {
    owner({}, 'staff_user')
    renderAt('/personal')
    expect(screen.queryByText('Personalsidan')).toBeNull()
    expect(screen.getByText('Översiktssidan')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Be ägaren om behörighet')
  })

  it('lets the owner open the page, without a notice', () => {
    owner({})
    renderAt('/personal')
    expect(screen.getByText('Personalsidan')).toBeInTheDocument()
    expect(screen.queryByText(/Be ägaren om behörighet/)).toBeNull()
  })

  it('sends anyone from a page outside the plan to Översikt quietly, also sub-pages', () => {
    for (const path of ['/bokningar', '/bokningar/ny', '/cateringkalkyl', '/layout']) {
      owner({})
      const { unmount } = renderAt(path)
      expect(screen.getByText('Översiktssidan')).toBeInTheDocument()
      expect(screen.queryByRole('status')).toBeNull()
      unmount()
    }
  })

  it('opens the page when the plan has it', () => {
    owner({ reservations: true })
    renderAt('/bokningar')
    expect(screen.getByText('Bokningssidan')).toBeInTheDocument()
  })

  it('fetches the restaurant at once when an API call says the feature is not in the plan', () => {
    owner({ reservations: true })
    loadTenant.mockClear()
    renderAt('/bokningar')
    act(() => {
      window.dispatchEvent(new CustomEvent(PLAN_CHANGED_EVENT, { detail: { path: '/locations/l1/reservations' } }))
    })
    expect(loadTenant).toHaveBeenCalledWith('u1', { force: true })
  })
})

describe('AdminLayout när en sida inte går att hämta', () => {
  it('visar rutan i sidans ställe och behåller sidomenyn', async () => {
    owner({})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const Broken = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')))
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route index element={<Broken />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Sidan kunde inte hämtas')).toBeInTheDocument()
    expect(navLabels()).toContain('Meny')
    vi.restoreAllMocks()
  })
})
