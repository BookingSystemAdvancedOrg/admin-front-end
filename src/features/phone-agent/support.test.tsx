import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyKeysIn } from '../../shared/support'
import SettingsWizard from './SettingsWizard'
import CallDetail from './CallDetail'
import { saveConfigPatch, saveLocationPatch } from './api'
import type { Config, LocationConfig } from './api'

vi.mock('../../shared/support', async (orig) => ({
  ...(await orig<typeof import('../../shared/support')>()),
  useSupport: () => ({ name: 'Sara', expiresAt: null }),
  isSupportNow: () => true,
}))
vi.mock('../../shared/tenant', () => ({
  useTenant: () => ({ tenant: { role: 'owner_user', locations: [{ locationId: 'loc-1', name: 'Bistro' }] }, locationId: 'loc-1', sub: 'support' }),
  getTenantState: () => ({ tenant: null }),
  subscribeTenant: () => () => {},
}))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => true,
  apiFetch: vi.fn(),
}))
const { apiFetch } = await import('../../shared/api')
const fetchMock = vi.mocked(apiFetch)

const CONFIG: Config = {
  agentName: 'Booqy', tone: 'friendly', languages: ['sv'], recording: { enabled: false }, minutesCapPerMonth: 300, version: 1,
}
const LOC: LocationConfig = {
  locationId: 'loc-1', enabled: false, killSwitch: false, mode: 'after_hours', agentHours: {}, greetingExtraSv: '', greetingExtraEn: '',
  transferTo: null, maxCallSeconds: 300, counterOffers: { nearbyTables: true, phoneOnlyTables: false }, number: null, version: 1,
}

beforeEach(() => fetchMock.mockReset())

describe('Telefon som Booqy-support', () => {
  it('sends no recording or minute cap, and no money anywhere', async () => {
    fetchMock.mockResolvedValue({ ...CONFIG, version: 2 })
    await saveConfigPatch(CONFIG, { tone: 'formal' })
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(body).toEqual({ agentName: 'Booqy', tone: 'formal', languages: ['sv'], version: 1 })
    expect(body).not.toHaveProperty('recording')
    expect(body).not.toHaveProperty('minutesCapPerMonth')
    fetchMock.mockReset()
    fetchMock.mockResolvedValue({ ...LOC, version: 2 })
    await saveLocationPatch('loc-1', LOC, { greetingExtraSv: 'Hej' })
    expect(moneyKeysIn(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)))).toEqual([])
  })

  it('hides the setup wizard, number purchase, minute cap and recording', async () => {
    fetchMock.mockImplementation(((path: string) => {
      if (path === '/tenant/phone-agent') {
        return Promise.resolve({ config: CONFIG, locations: [], usage: { minutes: 0, cap: 300, includedMinutes: 300, periodEnd: '' } })
      }
      if (String(path).endsWith('/phone-agent')) return Promise.resolve(LOC)
      return Promise.resolve({ businessHours: null, phoneNumber: null })
    }) as never)
    render(<MemoryRouter><SettingsWizard locationId="loc-1" onSaved={() => {}} /></MemoryRouter>)
    expect(await screen.findByText('Restaurangens ägare sätter upp numret.')).toBeInTheDocument()
    expect(screen.queryByText('Kom igång med telefonassistenten')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Skaffa nummer/ })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Ton' })).toBeInTheDocument())
    expect(screen.queryByText('Minuttak')).not.toBeInTheDocument()
    expect(screen.queryByText('Inspelning')).not.toBeInTheDocument()
  })

  it('a call without transcript or summary shows a note, not a crash', async () => {
    fetchMock.mockResolvedValue({
      callId: 'c1', startedAt: '2026-10-12T16:00:00Z', durationSec: 60, language: 'sv', outcome: 'booked', counterOffer: 'none',
      reservationId: null, callbackId: null, billedMinutes: 1, disclosure: {},
    })
    render(<MemoryRouter><CallDetail locationId="loc-1" callId="c1" owner /></MemoryRouter>)
    expect(await screen.findByText(/Utskrift och inspelning visas inte/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/NaN|undefined/)
  })
})
