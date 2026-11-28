import { act, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AdminLayout } from './AdminLayout'

// Restaurangen (och planen) hämtas om när fönstret får fokus igen, så en
// funktion som Booqy stänger av försvinner utan att någon laddar om.

const refresh = vi.fn(async () => null)
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  isApiConfigured: () => true,
}))
vi.mock('../features/auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 'u1', groups: [], logout: () => {} }),
}))
vi.mock('./tenant', async (orig) => ({
  ...(await orig<typeof import('./tenant')>()),
  useTenant: () => ({
    tenant: { tenantId: 't1', name: 'Roma', role: 'owner_user', locations: [], entitlements: { maxLocations: null, features: {} } },
    status: 'ready',
    error: null,
    locationId: null,
    refresh,
  }),
}))
vi.mock('../features/dpa/DpaBanner', () => ({ DpaBanner: () => null }))
vi.mock('./orderAlert/OrderAlert', () => ({ OrderAlert: () => null }))
vi.mock('./backdropStore', () => ({ syncBackdropImage: () => undefined }))

describe('AdminLayout keeps the plan live', () => {
  it('fetches the restaurant again when the window gets focus', () => {
    render(<MemoryRouter><AdminLayout /></MemoryRouter>)
    refresh.mockClear()
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
