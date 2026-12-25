import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import QueuePanel from './QueuePanel'
import * as api from './api'

vi.mock('../bokningar/SlotTablePicker', () => ({
  SlotTablePicker: ({ walkIn, date, startTime, onChange }: {
    walkIn?: boolean | 'running'; date: string; startTime: string
    onChange: (v: { date: string; startTime: string; tableIds: string[] }) => void
  }) => (
    <>
      <p>walkIn:{String(walkIn)}</p>
      <button type="button" onClick={() => onChange({ date, startTime, tableIds: ['t4'] })}>välj bord 4</button>
    </>
  ),
}))
vi.mock('../../shared/tenant', async (orig) => ({ ...(await orig<typeof import('../../shared/tenant')>()), useTenant: () => ({ tenant: { role: 'owner_user', locations: [] }, locationId: 'loc-1' }) }))
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: new Map(), error: false }),
}))
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), getQueue: vi.fn(), offerTable: vi.fn() }))

const sara: api.Entry = {
  entryId: 'e1', date: '2026-11-04', name: 'Sara', partySize: 2, phone: '+46701234567', source: 'site',
  status: 'waiting', joinedAt: '2026-11-04T16:00:00Z', position: 1, version: 1,
}

describe('QueuePanel table picker', () => {
  // Placera sits the party down now (the server books the walk-in slot); an offer keeps the running times.
  it.each([['Placera', 'walkIn:true'], ['Erbjud bord', 'walkIn:running']])('%s asks for %s', async (button, expected) => {
    vi.mocked(api.getQueue).mockResolvedValue({ settings: { enabled: true, holdMinutes: 10, maxWaiting: 50, publicJoin: true, version: 1 }, entries: [sara], suggestions: [] })
    render(<MemoryRouter><QueuePanel locationId="loc-1" date="2026-11-04" /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /^Kö 1/ }))
    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(await screen.findByText(expected)).toBeInTheDocument()
  })
})

describe('QueuePanel offer time', () => {
  // The server only takes the walk-in slot it suggested, also when the table is picked by hand.
  const suggestion = { entryId: 'e1', tableIds: ['t1'], startTime: '18:35' }
  beforeEach(() => {
    vi.mocked(api.getQueue).mockResolvedValue({ settings: { enabled: true, holdMinutes: 10, maxWaiting: 50, publicJoin: true, version: 1 }, entries: [sara], suggestions: [suggestion] })
    vi.mocked(api.offerTable).mockReset().mockResolvedValue(sara)
  })

  it('sends the suggestion time from the banner', async () => {
    render(<MemoryRouter><QueuePanel locationId="loc-1" date="2026-11-04" /></MemoryRouter>)
    fireEvent.click((await screen.findAllByRole('button', { name: 'Erbjud bord' }))[0])
    await waitFor(() => expect(api.offerTable).toHaveBeenCalledWith('loc-1', sara, ['t1'], '18:35'))
  })

  it('starts the manual choice at the suggestion time and sends it', async () => {
    render(<MemoryRouter><QueuePanel locationId="loc-1" date="2026-11-04" /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /^Kö 1/ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Erbjud bord' })[1])
    fireEvent.click(await screen.findByRole('button', { name: 'välj bord 4' }))
    fireEvent.click(screen.getByRole('button', { name: 'Erbjud' }))
    await waitFor(() => expect(api.offerTable).toHaveBeenCalledWith('loc-1', sara, ['t4'], '18:35'))
  })
})
