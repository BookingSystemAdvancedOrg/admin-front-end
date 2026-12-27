import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { resetTenantStore } from '../../shared/tenant'
import type { Tenant } from '../../shared/tenant'
import { DPA_VERSION } from './dpaText'
import { TERMS_VERSION } from './termsText'

// Sidan Avtal i den riktiga appen (skal, sidor, restaurangens butik): vad
// ägaren ser efter att ha godkänt avtalet eller villkoren.

const server = vi.hoisted(() => ({ tenant: null as unknown }))

vi.mock('../../shared/api', async (orig) => {
  const api = await orig<typeof import('../../shared/api')>()
  return {
    ...api,
    isApiConfigured: () => true,
    apiFetch: vi.fn(async (path: string) => {
      const tenant = server.tenant as Tenant
      if (path === '/tenant') return tenant
      if (path === '/tenant/dpa/accept') {
        server.tenant = { ...tenant, dpa: { ...tenant.dpa, acceptedVersion: DPA_VERSION, acceptedAt: '2026-12-27T06:17:00Z', upToDate: true } }
        return server.tenant
      }
      if (path === '/tenant/terms/accept') {
        server.tenant = { ...tenant, terms: { ...tenant.terms, acceptedVersion: TERMS_VERSION, acceptedAt: '2026-12-27T06:13:00Z', upToDate: true } }
        return server.tenant
      }
      throw new api.ApiError(404, 'not_found')
    }),
  }
})
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 'u1', groups: ['owner_user'], logout: () => {} }),
}))

function restaurant(accepted: { dpa: boolean; terms: boolean }): Tenant {
  const doc = (version: string, done: boolean) => ({
    currentVersion: version, acceptedVersion: done ? version : null,
    acceptedAt: done ? '2026-12-01T10:00:00Z' : null, upToDate: done,
  })
  return {
    tenantId: 't1', name: 'Roma', slug: 'roma', status: 'active', planId: 'free',
    entitlements: { maxLocations: 1, features: {} }, locationCount: 0,
    stripe: { connected: false, chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false },
    primaryDomain: null, senderName: null, replyToEmail: null,
    notifications: { sms: false, staffEmails: true, reminderHours: 24 },
    dpa: { ...doc(DPA_VERSION, accepted.dpa), required: true },
    terms: doc(TERMS_VERSION, accepted.terms),
    role: 'owner_user', locations: [],
  }
}

async function accept(button: string) {
  const user = userEvent.setup()
  const submit = await screen.findByRole('button', { name: button }, { timeout: 5000 })
  await user.click(submit.closest('form')!.querySelector('input[type="checkbox"]')!)
  await user.click(submit)
}

const open = () => render(<MemoryRouter initialEntries={['/avtal']}><App /></MemoryRouter>)
const onOversikt = () => screen.findByRole('heading', { level: 1, name: 'Översikt' }, { timeout: 5000 })

beforeEach(() => resetTenantStore())

describe('Godkänna på sidan Avtal', () => {
  it('opens Översikt after the agreement', async () => {
    server.tenant = restaurant({ dpa: false, terms: true })
    open()
    await accept('Godkänn avtalet')
    await onOversikt()
    expect(await screen.findByText('Avtalet är godkänt.')).toBeInTheDocument()
  })

  it('opens Översikt after the terms when nothing else is left', async () => {
    server.tenant = restaurant({ dpa: true, terms: false })
    open()
    await accept('Godkänn villkoren')
    await onOversikt()
    expect(await screen.findByText('Villkoren är godkända.')).toBeInTheDocument()
  })

  it('says the agreement is left after the terms, and then opens Översikt', async () => {
    server.tenant = restaurant({ dpa: false, terms: false })
    open()
    await accept('Godkänn villkoren')
    expect(await screen.findByText('Villkoren är godkända. Personuppgiftsbiträdesavtalet återstår.')).toBeInTheDocument()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    await userEvent.click(screen.getByRole('button', { name: 'Visa avtalet' }))
    expect(scroll).toHaveBeenCalled()
    await accept('Godkänn avtalet')
    await onOversikt()
    await waitFor(() => expect(screen.getByText('Avtalet är godkänt.')).toBeInTheDocument())
  })
})
