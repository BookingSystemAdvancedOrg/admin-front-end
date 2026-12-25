import type { ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import EvenemangPage from './EvenemangPage'
import * as api from './api'

vi.mock('../../shared/tenant', () => ({
  useTenant: () => ({
    tenant: { role: 'owner_user', entitlements: { maxLocations: null, features: { events: true } } }, locationId: 'loc-a-1',
  }),
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title, actions }: { title: string; actions?: ReactNode }) => <><h1>{title}</h1>{actions}</> }))
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  listEvents: vi.fn(), getEvent: vi.fn(), listOrders: vi.fn(), deleteEvent: vi.fn(),
}))

const detail: api.EventDetail = {
  eventId: 'EV1', locationId: 'loc-a-1', title: 'test', description: '', status: 'draft',
  settings: { perOrderMax: 6, transferAllowed: true }, version: 1,
  occurrences: [{ occurrenceId: 'O1', startAt: '2026-12-04T18:00:00Z', endAt: '2026-12-04T22:00:00Z', capacity: 40, sold: 0,
    held: 0, checkedIn: 0, left: 40, status: 'scheduled', version: 1 }],
  ticketTypes: [],
}

function at(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/evenemang" element={<EvenemangPage />} />
        <Route path="/evenemang/:eventId" element={<EvenemangPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** "Radera" ligger i "…" på evenemangets sida. */
async function deleteFromDetail() {
  fireEvent.click(await screen.findByRole('button', { name: 'Fler åtgärder' }))
  fireEvent.click(screen.getByRole('button', { name: 'Radera' }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.getEvent).mockResolvedValue(detail)
  vi.mocked(api.listOrders).mockResolvedValue({ orders: [], cursor: null })
  vi.mocked(api.listEvents).mockResolvedValue({ events: [{ eventId: 'EV1', title: 'test', status: 'draft', nextOccurrence: null, sold: 0, capacity: 40 }], cursor: null })
})

describe('Radera evenemang', () => {
  it('asks first, focuses Avbryt, and does not delete on cancel', async () => {
    at('/evenemang/EV1')
    await deleteFromDetail()
    expect(await screen.findByRole('alertdialog', { name: 'Radera test?' })).toBeTruthy()
    expect(screen.getByText('Sålda biljetter')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Avbryt' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(api.deleteEvent).not.toHaveBeenCalled()
  })

  it('deletes from the detail page and returns to the list', async () => {
    vi.mocked(api.deleteEvent).mockResolvedValue(undefined)
    at('/evenemang/EV1')
    await deleteFromDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, radera evenemanget' }))
    await waitFor(() => expect(api.deleteEvent).toHaveBeenCalledWith('loc-a-1', 'EV1'))
    await waitFor(() => expect(api.listEvents).toHaveBeenCalled())
  })

  it('deletes from the list row action and reloads the list', async () => {
    vi.mocked(api.deleteEvent).mockResolvedValue(undefined)
    at('/evenemang')
    await screen.findByText('test')
    fireEvent.click(screen.getByRole('button', { name: 'Radera' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, radera evenemanget' }))
    await waitFor(() => expect(api.deleteEvent).toHaveBeenCalledWith('loc-a-1', 'EV1'))
    await waitFor(() => expect(api.listEvents).toHaveBeenCalledTimes(2))
  })

  it('on 409 has_active_tickets says who acts and does not delete', async () => {
    vi.mocked(api.deleteEvent).mockRejectedValue(new ApiError(409, 'has_active_tickets', { fromServer: true, details: { activeTickets: 3 } }))
    at('/evenemang/EV1')
    await deleteFromDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, radera evenemanget' }))
    expect(await screen.findByText('Evenemanget har 3 sålda biljetter. Avboka och återbetala först.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Visa tillfällen' })).toBeTruthy()
    expect(api.listEvents).not.toHaveBeenCalled()
  })

  it('on other failures keeps the event and shows an error', async () => {
    vi.mocked(api.deleteEvent).mockRejectedValue(new ApiError(500, 'internal_error', { fromServer: true }))
    at('/evenemang/EV1')
    await deleteFromDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, radera evenemanget' }))
    await waitFor(() => expect(api.deleteEvent).toHaveBeenCalled())
    expect(screen.getByRole('heading', { name: 'test' })).toBeTruthy()
    expect(await screen.findByRole('dialog', { name: 'test raderades inte' })).toBeTruthy()
    vi.mocked(api.deleteEvent).mockResolvedValue(undefined)
    fireEvent.click(screen.getByRole('button', { name: /Försök igen/ }))
    await waitFor(() => expect(api.deleteEvent).toHaveBeenCalledTimes(2))
  })
})
