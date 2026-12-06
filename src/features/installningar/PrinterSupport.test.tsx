import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PrinterCard } from './PrinterCard'
import { moneyKeysIn } from '../../shared/support'
import type { PrintOverview } from '../bestallningar/printApi'

const api = vi.hoisted(() => ({ getPrinting: vi.fn(), savePrintSettings: vi.fn(), saveCategoryRouting: vi.fn() }))
vi.mock('../bestallningar/printApi', async (orig) => ({
  ...(await orig<typeof import('../bestallningar/printApi')>()),
  getPrinting: (...a: unknown[]) => api.getPrinting(...a),
  savePrintSettings: (...a: unknown[]) => api.savePrintSettings(...a),
  saveCategoryRouting: (...a: unknown[]) => api.saveCategoryRouting(...a),
}))
vi.mock('../meny/menuApi', async (orig) => ({
  ...(await orig<typeof import('../meny/menuApi')>()),
  getMenuCategories: async () => ({ categories: [{ categoryId: 'mains', name: 'Varmrätter' }], version: 1 }),
}))
vi.mock('../../shared/support', async (orig) => ({
  ...(await orig<typeof import('../../shared/support')>()),
  useSupport: () => ({ name: 'Anna', expiresAt: null }),
}))

const PRINTER = { deviceId: 'd'.repeat(32), name: 'Köket', online: true, lastSeenAt: '2026-10-12T16:00:00Z', kind: 'kok' as const,
  serverUrl: `https://api.example/print/cloudprnt/${'d'.repeat(32)}` }
const DATA: PrintOverview = {
  settings: { autoPrint: false, printerId: PRINTER.deviceId, paperWidth: 80, version: 1 },
  devices: [PRINTER],
  status: { autoPrint: false, printerConfigured: true, online: true, unprinted: 0, failed: 0, orders: {}, printerCount: 1 },
  routing: { stations: [{ stationId: 'kok', name: 'Kök', printerIds: [PRINTER.deviceId], kind: 'kok' }],
    categories: { mains: 'kok' }, allergyTicket: false, version: 1 },
}

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getPrinting.mockResolvedValue(DATA)
  api.saveCategoryRouting.mockResolvedValue(DATA.routing)
})

describe('PrinterCard for Booqy-support', () => {
  it('cannot add a printer or rotate a key, but can rename, test and remove', async () => {
    render(<PrinterCard locationId="loc-1" isOwner />)
    expect(await screen.findByRole('list', { name: 'Skrivare' })).toHaveTextContent('Köket')
    expect(screen.queryByRole('button', { name: 'Lägg till skrivare' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ny nyckel' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Byt namn' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ta bort Köket' })).toBeInTheDocument()
  })

  it('saves print settings without any money key', async () => {
    const user = userEvent.setup()
    api.savePrintSettings.mockResolvedValue({ ...DATA.settings, paperWidth: 58, version: 2 })
    render(<PrinterCard locationId="loc-1" isOwner />)
    await screen.findByRole('list', { name: 'Skrivare' })
    await user.click(screen.getByText('Mer inställningar'))
    await user.click(screen.getByRole('switch', { name: 'Skriv ut bongar automatiskt' }))
    await user.click(screen.getByRole('button', { name: 'Spara skrivare' }))
    const body = api.savePrintSettings.mock.calls[0][1]
    expect(body).toMatchObject({ autoPrint: true, version: 1 })
    expect(moneyKeysIn(body)).toEqual([])
  })
})
