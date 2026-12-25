import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import InstallningarPage from './InstallningarPage'
import { EMPTY_BUSINESS_HOURS } from './data'

const updateLocation = vi.fn()
vi.mock('./locationApi', async (orig) => ({
  ...(await orig<typeof import('./locationApi')>()),
  getLocation: async () => ({
    locationId: 'loc-1', name: 'Roma', address: 'Storgatan 1', email: 'roma@example.se', phoneNumber: '+46701234567',
    timezone: 'Europe/Stockholm', businessHours: EMPTY_BUSINESS_HOURS, bookingDurationHours: 2, gracePeriodHours: 0.25,
  }),
  updateLocation: (...a: unknown[]) => updateLocation(...a),
}))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  apiFetch: vi.fn(async () => ({ items: [] })),
}))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ email: 'a@example.se', sub: 's1', groups: ['owner_user'] }) }))
vi.mock('../../shared/location', async (orig) => ({
  ...(await orig<typeof import('../../shared/location')>()),
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))
const tenant = {
  tenantId: 't', role: 'owner_user', entitlements: { maxLocations: 1, features: {} }, locations: [],
  notifications: { sms: true, staffEmails: true, reminderHours: 24 }, stripe: { chargesEnabled: false },
}
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant, refresh: async () => {} }),
}))
vi.mock('./NotificationsCard', () => ({ NotificationsCard: () => <p>notiserna</p> }))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ actions }: { actions?: ReactNode }) => <div>{actions}</div>,
}))

beforeEach(() => {
  updateLocation.mockReset()
  updateLocation.mockResolvedValue({})
})

async function open() {
  render(<MemoryRouter initialEntries={['/installningar#profil']}><InstallningarPage /></MemoryRouter>)
  await waitFor(() => expect(field('Namn')).toHaveValue('Roma'))
}
const field = (label: string) => screen.getByLabelText(label, { selector: 'input' })
const pane = (branch: string) => document.querySelector(`.settings-branch[data-branch="${branch}"]`) as HTMLElement
const save = () => within(pane('profil')).getByRole('button', { name: /Spara (ändringar|igen)/ })
const marks = () => screen.queryAllByText('Osparade ändringar', { selector: '.sr-only' })

describe('osparade ändringar syns', () => {
  it('marks the changed branch and the back button, also from another branch, until undone', async () => {
    const user = userEvent.setup()
    await open()
    expect(marks()).toHaveLength(0)
    await user.type(field('Namn'), 'x')
    const rowOf = (name: RegExp) => screen.getByRole('treeitem', { name })
    expect(rowOf(/Profil och kontakt/).querySelector('.stree-dot')).not.toBeNull()
    expect(rowOf(/Öppettider/).querySelector('.stree-dot')).toBeNull()
    await user.click(screen.getByRole('treeitem', { name: 'Gäster' }))
    await user.click(screen.getByRole('treeitem', { name: 'Notiser' }))
    expect(document.querySelector('.settings-back .stree-dot')).not.toBeNull()
    await user.click(screen.getByRole('treeitem', { name: 'Restaurangen' }))
    expect(screen.getByRole('treeitem', { name: 'Restaurangen, osparade ändringar' })).toBeInTheDocument()
    await user.click(within(pane('profil')).getByRole('button', { name: 'Ångra ändringar', hidden: true }))
    expect(document.querySelector('.stree-dot')).toBeNull()
  })

  it('has the guide mark on the profile save bar only', async () => {
    await open()
    const marked = document.querySelectorAll('[data-tour="settings-save"]')
    expect(marked).toHaveLength(1)
    expect(marked[0]).toHaveClass('save-bar')
    expect(pane('profil')).toContainElement(marked[0] as HTMLElement)
  })
})

describe('felen står vid sina fält', () => {
  it('names every fault under its field, focuses the first both times, and drops it when fixed', async () => {
    const user = userEvent.setup()
    await open()
    await user.clear(field('Namn'))
    await user.clear(field('E-post'))
    await user.type(field('E-post'), 'fel')
    await user.click(save())
    expect(screen.getByText('Skriv e-posten så här: namn@exempel.se.')).toHaveClass('field-error')
    expect(screen.getByText(/Skriv platsens namn/)).toHaveClass('field-error')
    await waitFor(() => expect(field('Namn')).toHaveFocus())
    field('Adress').focus()
    await user.click(save())
    await waitFor(() => expect(field('Namn')).toHaveFocus())
    await user.type(field('Namn'), 'Roma')
    expect(screen.queryByText(/Skriv platsens namn/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(updateLocation).not.toHaveBeenCalled()
  })

  it('shows a server fault under its field, and a fault without a field on top', async () => {
    const user = userEvent.setup()
    await open()
    updateLocation.mockRejectedValueOnce(new ApiError(400, 'invalid_value', { code: 'invalid_value', field: 'email', fromServer: true }))
    await user.type(field('Namn'), 'x')
    await user.click(save())
    expect(await screen.findByText(/Kolla e-postadressen/)).toHaveClass('field-error')
    expect(screen.queryByRole('alert')).toBeNull()
    updateLocation.mockRejectedValueOnce(new ApiError(500, 'internal_error', { code: 'internal_error' }))
    await user.click(save())
    expect((await screen.findAllByRole('alert'))[0]).toHaveClass('settings-form-error')
  })

  it('shows an hours fault under that day, in the hours pane only', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('treeitem', { name: 'Öppettider och avvikande dagar' }))
    const hours = within(pane('dagar'))
    await user.click(hours.getAllByRole('button', { name: 'Lägg till tid' })[1])
    await user.clear(hours.getByLabelText('Tisdag stänger'))
    await user.type(hours.getByLabelText('Tisdag stänger'), '1100')
    await user.click(hours.getByRole('button', { name: 'Spara ändringar' }))
    expect(hours.getByText(/Tisdag: öppnar och stänger på samma tid/)).toHaveClass('field-error')
    await waitFor(() => expect(hours.getByLabelText('Tisdag öppnar')).toHaveFocus())
    expect(within(pane('profil')).queryByText(/samma tid/)).toBeNull()
  })
})
