import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import QueuePanel from './QueuePanel'
import * as api from './api'

vi.mock('../bokningar/SlotTablePicker', () => ({
  SlotTablePicker: ({ walkIn }: { walkIn?: boolean | 'running' }) => <p>walkIn:{String(walkIn)}</p>,
}))
vi.mock('../../shared/tenant', async (orig) => ({ ...(await orig<typeof import('../../shared/tenant')>()), useTenant: () => ({ tenant: { role: 'owner_user', locations: [] }, locationId: 'loc-1' }) }))
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: new Map(), error: false }),
}))
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), getQueue: vi.fn() }))

const sara: api.Entry = {
  entryId: 'e1', date: '2026-11-04', name: 'Sara', partySize: 2, phone: '+46701234567', source: 'site',
  status: 'waiting', joinedAt: '2026-11-04T16:00:00Z', position: 1, version: 1,
}

describe('QueuePanel table picker', () => {
  // Placera sits the party down now (the server books the walk-in slot); an offer keeps the running times.
  it.each([['Placera nu', 'walkIn:true'], ['Erbjud bord', 'walkIn:running']])('%s asks for %s', async (button, expected) => {
    vi.mocked(api.getQueue).mockResolvedValue({ settings: { enabled: true, holdMinutes: 10, maxWaiting: 50, publicJoin: true, version: 1 }, entries: [sara], suggestions: [] })
    render(<MemoryRouter><QueuePanel locationId="loc-1" date="2026-11-04" /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: button }))
    expect(await screen.findByText(expected)).toBeInTheDocument()
  })
})
