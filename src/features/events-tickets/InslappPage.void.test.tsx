import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import * as api from './api'
import InslappPage from './InslappPage'
import { signature } from './scanStore'

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getGuestList: vi.fn(), sendCheckIns: vi.fn(),
}))

const KEY = 'ab'.repeat(32)

async function admit(status: api.CheckInResult['status'], at?: (sentAt: string) => string) {
  const list = { scanKey: KEY, counters: { sold: 1, checkedIn: 0, capacity: 40 },
    tickets: [{ ticketId: 'TICKETAAA', typeId: 't', typeName: 'Entré', holderName: 'Bo', status: 'valid' as const }] }
  vi.mocked(api.getGuestList).mockReset().mockResolvedValue(list)
  vi.mocked(api.sendCheckIns).mockReset().mockImplementation(async (_l, _e, _o, batch) => ({
    results: batch.map((c) => ({ clientId: c.clientId, status, at: at?.(c.at) })),
  }))
  const user = userEvent.setup()
  render(<MemoryRouter><InslappPage locationId="loc" eventId="ev" occurrenceId={`2026-12-01T18:00:00Z-${status}`} /></MemoryRouter>)
  await screen.findByText('Bo')
  await user.type(screen.getByRole('textbox', { name: /kod/i }), `TICKETAAA.${await signature(KEY, 'TICKETAAA')}{Enter}`)
  await waitFor(() => expect(api.sendCheckIns).toHaveBeenCalled())
  await waitFor(() => expect(api.getGuestList).toHaveBeenCalledTimes(2))
}

describe('Insläpp: serverns svar', () => {
  it.each(['void', 'invalid'] as const)('says to stop the guest on %s and does not keep the admission', async (status) => {
    await admit(status)
    expect(await screen.findByText('Biljetten gäller inte, stoppa gästen: Bo.')).toBeInTheDocument()
    expect(screen.queryByText(/Välkommen/)).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Släpp in' }).length).toBeGreaterThan(0)
  })

  it("does not warn about the device's own admission when the server's time has no milliseconds", async () => {
    await admit('already', (sent) => sent.replace(/\.\d{3}Z$/, 'Z'))
    expect(screen.getByText(/Välkommen, Bo/)).toBeInTheDocument()
    expect(screen.queryByText(/Redan insläppt \d/)).toBeNull()
  })
})
