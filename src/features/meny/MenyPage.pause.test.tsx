import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MenuItem } from './menuApi'

const FUTURE = new Date(Date.now() + 2 * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z')
const PAST = new Date(Date.now() - 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z')

function item(over: Partial<MenuItem> = {}): MenuItem {
  return {
    menuItemId: 'm1', name: 'Toast Skagen', description: '', price: 145, category: 'starters', imageKey: null, active: true,
    createdBy: 'u', createdAt: '2026-11-01T10:00:00Z', updatedBy: 'u', updatedAt: '2026-11-01T10:00:00Z', ...over,
  }
}

const api = vi.hoisted(() => ({
  items: [] as unknown[],
  update: vi.fn(),
}))

vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'u1' }) }))
vi.mock('../../shared/location', () => ({ useLocationId: () => ({ locationId: 'l1', resolving: false }) }))
vi.mock('../../shared/tenant', () => ({
  useTenant: () => ({ tenant: { locations: [{ locationId: 'l1', timezone: 'Europe/Stockholm' }], entitlements: { features: {} } }, locationId: 'l1' }),
  currentLocation: () => ({ locationId: 'l1', timezone: 'Europe/Stockholm' }),
}))
vi.mock('../../shared/live', () => ({ useLiveRefresh: () => undefined }))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: () => null }))
vi.mock('./DishModal', () => ({ DishModal: () => null }))
vi.mock('../bestallningar/printApi', () => ({ getRouting: vi.fn().mockResolvedValue(null), saveCategoryRouting: vi.fn() }))
vi.mock('./menuApi', async (orig) => ({
  ...(await orig<typeof import('./menuApi')>()),
  listMenuItems: vi.fn(async () => api.items),
  getMenuCategories: vi.fn(async () => ({ categories: [{ categoryId: 'starters', name: 'Förrätter' }], version: 1 })),
  updateMenuItem: (...args: unknown[]) => api.update(...args),
}))

import MenyPage from './MenyPage'
import { Toasts } from '../../shared/Toast'

async function open(items: MenuItem[]) {
  api.items = items
  render(<MenyPage />)
  await screen.findByText('Toast Skagen')
  return userEvent.setup()
}

beforeEach(() => {
  api.update.mockReset()
})

describe('MenyPage pause', () => {
  it('switching a dish off asks how long, then saves the pause', async () => {
    api.update.mockImplementation(async (_l, _id, body) => item({ active: false, ...body }))
    const user = await open([item()])
    await user.click(screen.getByRole('switch', { name: 'Toast Skagen aktiv' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Stäng av Toast Skagen' })).toBeInTheDocument()
    expect(api.update).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: /^Hela morgondagen/ }))
    expect(api.update).toHaveBeenCalledWith('l1', 'm1', { active: false, inactiveUntil: expect.stringMatching(/Z$/) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: /^Av till / })).toBeInTheDocument()
  })

  it('Tills vidare saves null and shows plain Av', async () => {
    api.update.mockImplementation(async (_l, _id, body) => item({ active: false, ...body }))
    const user = await open([item()])
    await user.click(screen.getByRole('switch', { name: 'Toast Skagen aktiv' }))
    await user.click(screen.getByRole('button', { name: /^Tills vidare/ }))
    expect(api.update).toHaveBeenCalledWith('l1', 'm1', { active: false, inactiveUntil: null })
    expect(await screen.findByRole('button', { name: 'Av' })).toBeInTheDocument()
  })

  it('a failed save keeps the dialog open and retry works', async () => {
    api.update.mockRejectedValueOnce(new Error('nej')).mockImplementation(async (_l, _id, body) => item({ active: false, ...body }))
    const user = await open([item()])
    await user.click(screen.getByRole('switch', { name: 'Toast Skagen aktiv' }))
    await user.click(screen.getByRole('button', { name: /^Tills vidare/ }))
    expect(await screen.findByText(/Pausen sparades inte/)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(api.update).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the toast says until when and Ångra switches the dish on again', async () => {
    api.update.mockImplementation(async (_l, _id, body) => item({ name: 'Räkmacka', ...body }))
    api.items = [item({ name: 'Räkmacka' })] // eget namn: notiser från testen ovan ligger kvar
    render(<Toasts />)
    render(<MenyPage />)
    await screen.findByText('Räkmacka')
    const user = userEvent.setup()
    await user.click(screen.getByRole('switch', { name: 'Räkmacka aktiv' }))
    await user.click(screen.getByRole('button', { name: /^Resten av dagen/ }))
    const toast = await screen.findByText(/Räkmacka av till \S+ 05:00/)
    await user.click(within(toast).getByRole('button', { name: 'Ångra' }))
    expect(api.update).toHaveBeenLastCalledWith('l1', 'm1', { active: true, inactiveUntil: null })
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Räkmacka aktiv' })).toHaveAttribute('aria-checked', 'true'))
  })

  it('switching on clears the schedule at once', async () => {
    api.update.mockImplementation(async (_l, _id, body) => item({ ...body }))
    const user = await open([item({ active: false, inactiveUntil: FUTURE })])
    expect(screen.getByRole('switch', { name: 'Toast Skagen aktiv' })).toHaveAttribute('aria-checked', 'false')
    await user.click(screen.getByRole('switch', { name: 'Toast Skagen aktiv' }))
    expect(api.update).toHaveBeenCalledWith('l1', 'm1', { active: true, inactiveUntil: null })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByText('Aktiv')).toBeInTheDocument()
  })

  it('clicking the "Av till" text reopens the dialog on the saved choice', async () => {
    api.update.mockImplementation(async (_l, _id, body) => item({ active: false, ...body }))
    const user = await open([item({ active: false, inactiveUntil: FUTURE })])
    await user.click(screen.getByRole('button', { name: /^Av till / }))
    expect(screen.getByRole('radio', { name: 'Välj datum och tid' })).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('radio', { name: 'Tills vidare' }))
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(api.update).toHaveBeenCalledWith('l1', 'm1', { active: false, inactiveUntil: null })
  })

  it('a pause that has passed shows Aktiv', async () => {
    await open([item({ active: false, inactiveUntil: PAST })])
    expect(screen.getByRole('switch', { name: 'Toast Skagen aktiv' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Aktiv', { selector: '.status-badge' })).toBeInTheDocument()
    expect(within(screen.getByRole('table')).queryByRole('button', { name: /^Av/ })).toBeNull()
  })

  it('takes the Ångra notice away when a dialog opens, so it covers no button', async () => {
    api.update.mockImplementation(async (_l, _id, body) => item({ name: 'Löksoppa', active: false, ...body }))
    api.items = [item({ name: 'Löksoppa' })] // eget namn: notiser från testen ovan ligger kvar
    render(<Toasts />)
    render(<MenyPage />)
    await screen.findByText('Löksoppa')
    const user = userEvent.setup()
    await user.click(screen.getByRole('switch', { name: 'Löksoppa aktiv' }))
    await user.click(screen.getByRole('button', { name: /^Tills vidare/ }))
    const toast = (await screen.findByText(/Löksoppa av tills du slår på/)).closest('li')!
    expect(toast).toBeInTheDocument()
    await user.click(screen.getByRole('row', { name: 'Löksoppa, öppna för att redigera' }))
    await waitFor(() => expect(screen.queryByText(/Löksoppa av tills du slår på/)).toBeNull())
  })
})
