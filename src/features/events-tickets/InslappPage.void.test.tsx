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

async function admit(status: api.CheckInResult['status'], at?: (sentAt: string) => string, refreshFails = false) {
  const list = { scanKey: KEY, counters: { sold: 1, checkedIn: 0, capacity: 40 },
    tickets: [{ ticketId: 'TICKETAAA', typeId: 't', typeName: 'Entré', holderName: 'Bo', status: 'valid' as const }] }
  vi.mocked(api.getGuestList).mockReset().mockResolvedValue(list)
  if (refreshFails) vi.mocked(api.getGuestList).mockResolvedValueOnce(list).mockRejectedValue(new TypeError('Failed to fetch'))
  vi.mocked(api.sendCheckIns).mockReset().mockImplementation(async (_l, _e, _o, batch) => ({
    results: batch.map((c) => ({ clientId: c.clientId, status, at: at?.(c.at) })),
  }))
  const user = userEvent.setup()
  render(<MemoryRouter><InslappPage locationId="loc" eventId="ev" occurrenceId={`2026-12-01T18:00:00Z-${status}${refreshFails ? '-off' : ''}`} /></MemoryRouter>)
  await screen.findByText('Bo')
  await user.type(screen.getByRole('textbox', { name: /kod/i }), `TICKETAAA.${await signature(KEY, 'TICKETAAA')}{Enter}`)
  await waitFor(() => expect(api.sendCheckIns).toHaveBeenCalled())
  await waitFor(() => expect(api.getGuestList).toHaveBeenCalledTimes(2))
  return user
}

describe('Insläpp: serverns svar', () => {
  it.each(['void', 'invalid'] as const)('says to stop the guest on %s and does not keep the admission', async (status) => {
    await admit(status)
    expect(await screen.findByText('Biljetten gäller inte, stoppa gästen: Bo.')).toBeInTheDocument()
    expect(screen.queryByText(/Välkommen/)).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Släpp in' }).length).toBeGreaterThan(0)
  })

  it.each(['void', 'invalid'] as const)('does not welcome the same code after %s when the list cannot be fetched again', async (status) => {
    const user = await admit(status, undefined, true)
    await screen.findByText('Biljetten gäller inte, stoppa gästen: Bo.')
    await user.type(screen.getByRole('textbox', { name: /kod/i }), `TICKETAAA.${await signature(KEY, 'TICKETAAA')}{Enter}`)
    expect(await screen.findByText('Biljetten gäller inte (ogiltig).')).toBeInTheDocument()
    expect(screen.queryByText(/Välkommen/)).toBeNull()
    expect(api.sendCheckIns).toHaveBeenCalledTimes(1)
  })

  it("does not warn about the device's own admission when the server's time has no milliseconds", async () => {
    await admit('already', (sent) => sent.replace(/\.\d{3}Z$/, 'Z'))
    expect(screen.getByText(/Välkommen, Bo/)).toBeInTheDocument()
    expect(screen.queryByText(/Redan insläppt \d/)).toBeNull()
  })

  it('shows the answer above the code field and the camera, where a phone has room for it', async () => {
    await admit('void')
    const text = await screen.findByText('Biljetten gäller inte, stoppa gästen: Bo.')
    const field = screen.getByRole('textbox', { name: /kod/i })
    expect(text.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('Insläpp: äkta kod som inte finns i gästlistan', () => {
  async function scan(refreshFails: boolean) {
    const list = { scanKey: KEY, counters: { sold: 1, checkedIn: 0, capacity: 40 },
      tickets: [{ ticketId: 'TICKETAAA', typeId: 't', typeName: 'Entré', holderName: 'Bo', status: 'valid' as const }] }
    vi.mocked(api.sendCheckIns).mockReset()
    vi.mocked(api.getGuestList).mockReset().mockResolvedValue(list)
    if (refreshFails) vi.mocked(api.getGuestList).mockResolvedValueOnce(list).mockRejectedValue(new TypeError('Failed to fetch'))
    const user = userEvent.setup()
    render(<MemoryRouter><InslappPage locationId="loc" eventId="ev" occurrenceId={`2026-12-01T18:00:00Z-gone${refreshFails}`} /></MemoryRouter>)
    await screen.findByText('Bo')
    const field = screen.getByRole('textbox', { name: /kod/i })
    await user.type(field, `TICKETOLD.${await signature(KEY, 'TICKETOLD')}{Enter}`)
    await waitFor(() => expect(api.getGuestList).toHaveBeenCalledTimes(2))
    return field
  }

  it('refuses a ticket given to someone else when the fresh list lacks it', async () => {
    const field = await scan(false)
    expect(await screen.findByText('Biljetten gäller inte. Den kan ha lämnats över till någon annan.')).toBeInTheDocument()
    expect(screen.queryByText(/uppkopplingen/)).toBeNull()
    // Färdigt svar: fältet töms, och kameran provar inte samma kod igen.
    await waitFor(() => expect(field).toHaveValue(''))
  })

  it('keeps the code to try again when the list could not be fetched', async () => {
    const field = await scan(true)
    expect(await screen.findByText(/Kontrollera uppkopplingen och försök igen/)).toBeInTheDocument()
    expect(field).not.toHaveValue('')
  })
})
