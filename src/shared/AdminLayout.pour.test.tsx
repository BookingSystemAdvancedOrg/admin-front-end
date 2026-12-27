import { render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminLayout } from './AdminLayout'
import { resetMotion } from './motion/MotionScope'

// Fyllningen en gång per inloggning målas på en canvas i temats färg. När den
// är klar tas den bort: annars ligger den ljusa färgen kvar i mörkt läge och
// sidomenyn går inte att läsa.

vi.mock('../features/auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 'u1', groups: [], logout: () => {} }),
}))
vi.mock('./tenant', async (orig) => ({
  ...(await orig<typeof import('./tenant')>()),
  useTenant: () => ({
    tenant: { tenantId: 't1', name: 'Roma', role: 'owner_user', locations: [], entitlements: { maxLocations: null, features: {} } },
    status: 'ready', error: null, locationId: null, refresh: vi.fn(async () => null),
  }),
}))
vi.mock('../features/dpa/DpaBanner', () => ({ DpaBanner: () => null }))
vi.mock('./orderAlert/OrderAlert', () => ({ OrderAlert: () => null }))
vi.mock('./backdropStore', () => ({ syncBackdropImage: () => undefined }))

beforeEach(() => {
  sessionStorage.clear()
  resetMotion()
})

describe('AdminLayout sidebar fill', () => {
  it('leaves no painted layer behind once the fill is done', async () => {
    const { container } = render(<MemoryRouter><AdminLayout /></MemoryRouter>)
    await waitFor(() => expect(container.querySelector('.admin-sidebar--full')).not.toBeNull())
    expect(container.querySelector('.admin-sidebar canvas')).toBeNull()
  })
})
