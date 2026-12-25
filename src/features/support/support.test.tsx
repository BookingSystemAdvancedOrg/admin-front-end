import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadTenant, resetTenantStore, supportDemoTenant } from '../../shared/tenant'
import { NAV_FOOTER, NAV_GROUPS, roleAllows, visibleNav } from '../../shared/nav'
import { RoleGate } from '../../shared/RoleGate'
import { markSupportEnded, resetSupportEnded } from '../../shared/supportEnded'
import { moneyKeysIn, supportAllowsTo, without } from '../../shared/support'
import { notificationsEdit } from '../installningar/NotificationsCard'
import { locationChanges } from '../installningar/locationApi'
import { BRANCHES, branchVisible, leafVisible, LEAVES } from '../installningar/settingsTree'
import { MOCK_PASSWORD, MOCK_SUPPORT_EMAIL, tryMockSignIn } from '../auth/mockAuth'
import { SupportEndedGate } from './SupportEndedPage'

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ logout: vi.fn(), groups: ['super_user'], email: 'support@test.se', sub: null, status: 'signed-in' }),
}))

const MONEY_AREAS = ['/presentkort', '/personalliggare', '/avtal', '/personal']

async function signInAsSupport() {
  tryMockSignIn(MOCK_SUPPORT_EMAIL, MOCK_PASSWORD)
  await loadTenant('sub-support', { force: true })
}

beforeEach(() => {
  resetTenantStore()
  resetSupportEnded()
})
afterEach(() => resetSupportEnded())

describe('Booqy-support: menyn', () => {
  it('has no money, account or legal pages in the navigation', () => {
    const tenant = supportDemoTenant()
    const to = visibleNav(tenant).map((i) => i.to)
    for (const path of MONEY_AREAS) expect(to).not.toContain(path)
    // Allt annat ägaren har finns kvar.
    expect(to).toEqual(expect.arrayContaining(['/', '/bokningar', '/bestallningar', '/meny', '/installningar']))
    // En vanlig ägare ser fortfarande allt.
    const owner = { ...supportDemoTenant(), support: null }
    const ownerTo = visibleNav(owner).map((i) => i.to)
    expect(ownerTo).toEqual(expect.arrayContaining(MONEY_AREAS.filter((p) => NAV_GROUPS.concat([{ label: '', items: NAV_FOOTER }] as never).flatMap((g) => g.items).some((i) => i.to === p))))
  })

  it('hides the settings branches about money, accounts and legal text, and shows Booqy-åtkomst', () => {
    const tenant = supportDemoTenant()
    for (const b of ['abonnemang', 'betalningar', 'bokforing', 'statistik', 'behorighet', 'avbokning', 'integritet'] as const) {
      expect(branchVisible(b, tenant)).toBe(false)
    }
    expect(branchVisible('booqy', tenant)).toBe(true)
    expect(branchVisible('profil', tenant)).toBe(true)
    expect(BRANCHES.filter((b) => branchVisible(b, tenant))).toContain('booqy')
    expect(LEAVES.filter((l) => leafVisible(l, tenant)).map((l) => l.branch)).not.toContain('betalningar')
  })

  it('leads links and guide steps away from hidden pages', () => {
    expect(supportAllowsTo('/presentkort')).toBe(false)
    expect(supportAllowsTo('/installningar#betalningar')).toBe(false)
    expect(supportAllowsTo('/installningar#profil')).toBe(true)
    // Mitt konto (tvåstegsinloggning) är användarens eget; support loggar in med engångskonton.
    expect(supportAllowsTo('/konto')).toBe(false)
  })
})

describe('Booqy-support: direkta adresser', () => {
  function Where() {
    return <p data-testid="where">{useLocation().pathname}</p>
  }
  function at(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<RoleGate><Where /></RoleGate>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('redirects every hidden page to the start page, silently', async () => {
    await signInAsSupport()
    for (const path of MONEY_AREAS) expect(roleAllows(path, supportDemoTenant())).toBe(false)
    for (const path of MONEY_AREAS) {
      const { container, unmount } = at(path)
      await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/'))
      expect(container.querySelector('.role-notice')).toBeNull()
      unmount()
    }
  })

  it('lets an allowed page through', async () => {
    await signInAsSupport()
    at('/bokningar')
    expect(screen.getByTestId('where').textContent).toBe('/bokningar')
  })
})

describe('Booqy-support: sparningar utan pengar', () => {
  it('notification saves carry only sms, reminder and sender name', () => {
    const body = notificationsEdit({ sms: true, staffEmails: false, reminderHours: 24 }, 'Bistro', true)
    expect(body).toEqual({ notifications: { sms: true, reminderHours: 24 }, senderName: 'Bistro' })
    expect(moneyKeysIn(body, [])).toEqual([])
  })

  it('location saves leave out e-mail and phone, which the server refuses for support', () => {
    const saved = { name: 'A', address: 'B', email: 'a@x.se', phoneNumber: '+46701234567', timezone: 'Europe/Stockholm', businessHours: {}, bookingDurationHours: 2, gracePeriodHours: 0.25 }
    const next = { ...saved, name: 'C', email: 'z@x.se', phoneNumber: '+46701111111' }
    const updates = locationChanges(saved as never, next as never, { contact: false })
    expect(updates).toEqual({ name: 'C' })
    expect(locationChanges(saved as never, next as never)).toMatchObject({ email: 'z@x.se' })
  })

  it('without() drops named keys', () => {
    expect(without({ a: 1, guarantee: { x: 1 } }, 'guarantee')).toEqual({ a: 1 })
  })
})

describe('Booqy-support: passet är slut', () => {
  it('replaces the app with a clear screen when the session has ended', () => {
    render(
      <MemoryRouter>
        <SupportEndedGate>
          <p>Appen</p>
        </SupportEndedGate>
      </MemoryRouter>,
    )
    expect(screen.getByText('Appen')).toBeTruthy()
    act(() => markSupportEnded())
    expect(screen.queryByText('Appen')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Passet är slut')
    expect(screen.getByRole('button', { name: 'Till inloggningen' })).toBeTruthy()
  })
})
