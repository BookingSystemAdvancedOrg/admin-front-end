import type { ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyKeysIn, PRICE_WORDS } from '../../shared/support'
import EvenemangPage from './EvenemangPage'
import EventsStats from './EventsStats'
import * as api from './api'

const SUPPORT = {
  role: 'owner_user', support: { name: 'Anna', expiresAt: null },
  entitlements: { maxLocations: null, features: { events: true } },
}
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant: SUPPORT, locationId: 'loc-a-1' }) }))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title, actions }: { title: string; actions?: ReactNode }) => <><h1>{title}</h1>{actions}</> }))
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  listEvents: vi.fn(), getEvent: vi.fn(), updateEvent: vi.fn(), createEvent: vi.fn(), listOrders: vi.fn(),
  getGuestList: vi.fn(), sendCheckIns: vi.fn(),
}))

const OCC = 'EVENT1AAAAAAAA-20261204T1800Z'
// What the server sends to support: no revenue, no refund policy.
const detail: api.EventDetail = {
  eventId: 'EVENT1AAAAAAAA', locationId: 'loc-a-1', title: 'Vinmiddag', description: 'Fem rätter.', status: 'published',
  settings: { perOrderMax: 6, transferAllowed: true, resaleAllowed: true }, version: 2,
  occurrences: [{ occurrenceId: OCC, startAt: '2036-12-04T18:00:00Z', endAt: '2036-12-04T22:00:00Z', capacity: 40, sold: 12,
    held: 0, checkedIn: 3, left: 28, status: 'scheduled', version: 1, resaleListed: 2 }],
  ticketTypes: [{ typeId: 'T1AAAAAAAA', name: 'Middag', priceOre: 89500, vatRate: 12, perOrderMax: 4, sortOrder: 0, sold: 12, held: 0, version: 1 }],
}

function at(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/evenemang" element={<EvenemangPage />} />
        <Route path="/evenemang/:eventId" element={<EvenemangPage />} />
        <Route path="/evenemang/:eventId/inslapp/:occurrenceId" element={<EvenemangPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.getEvent).mockResolvedValue(detail)
  vi.mocked(api.listEvents).mockResolvedValue({ events: [], cursor: null })
})

describe('Evenemang for Booqy-support', () => {
  it('shows the event without orders, refunds, cancel, revenue or resale', async () => {
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByRole('heading', { name: 'Vinmiddag' })).toBeInTheDocument()
    expect(api.listOrders).not.toHaveBeenCalled()
    for (const hidden of [/Köp/, /Återbetala/, /Ställ in/, /Intäkt/, /Vidareförsäljning/, /till salu i andra hand/, /NaN|undefined/]) {
      expect(screen.queryByText(hidden)).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: /Ställ in|Återbetala/ })).not.toBeInTheDocument()
    // List prices stay, and so do the owner edits the server allows.
    expect(screen.getByRole('button', { name: 'Ändra Middag' })).toBeInTheDocument()
    expect(screen.getByText(/895 kr, 12 % moms/)).toBeInTheDocument()
  })

  it('saves an edited event without refundPolicy or any money key', async () => {
    vi.mocked(api.updateEvent).mockResolvedValue(detail)
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra' }))
    expect(screen.queryByLabelText(/Villkor för återbetalning/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/sälja sin biljett vidare/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Namn/), { target: { value: 'Vinmiddag 2' } })
    fireEvent.click(screen.getByRole('button', { name: /^Spara( igen| utkast)?$/ }))
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalled())
    const body = vi.mocked(api.updateEvent).mock.calls[0][2]
    expect(body.title).toBe('Vinmiddag 2')
    expect(body.settings).not.toHaveProperty('refundPolicy')
    expect(moneyKeysIn(body, PRICE_WORDS, ['refundPolicy'])).toEqual([])
    expect(moneyKeysIn(body, PRICE_WORDS)).toEqual([])
  })

  it('creates an event with list prices only', async () => {
    vi.mocked(api.createEvent).mockResolvedValue({ ...detail, status: 'draft' })
    at('/evenemang')
    fireEvent.click(await screen.findByRole('button', { name: 'Nytt evenemang' }))
    fireEvent.change(screen.getAllByLabelText(/Namn/)[0], { target: { value: 'Quiz' } })
    fireEvent.change(screen.getByLabelText(/Datum/), { target: { value: '2026-12-10' } })
    fireEvent.change(screen.getAllByLabelText(/Namn/)[1], { target: { value: 'Inträde' } })
    fireEvent.change(screen.getByLabelText(/Pris/), { target: { value: '149,50' } })
    fireEvent.click(screen.getByRole('button', { name: /^Spara( igen| utkast)?$/ }))
    await waitFor(() => expect(api.createEvent).toHaveBeenCalled())
    const body = vi.mocked(api.createEvent).mock.calls[0][1]
    expect(body.settings).not.toHaveProperty('refundPolicy')
    expect(moneyKeysIn(body, PRICE_WORDS)).toEqual([])
  })

  it('shows the guest list without check-in controls when the server sends no scan key', async () => {
    vi.mocked(api.getGuestList).mockResolvedValue({ counters: { sold: 1, checkedIn: 0, capacity: 40 },
      tickets: [{ ticketId: 'tk1', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Eva', status: 'valid' }] } as unknown as api.GuestList)
    at(`/evenemang/EVENT1AAAAAAAA/inslapp/${OCC}`)
    expect(await screen.findByText('Eva')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Släpp in' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Biljettkod/)).not.toBeInTheDocument()
  })

  it('shows no revenue tile when the server removed revenue', () => {
    render(<EventsStats insights={{ events: [{ day: '2026-12-01', occurrences: 1, ticketsSold: 4, checkedIn: 2 }] }} />)
    expect(screen.getByText('Sålda biljetter')).toBeInTheDocument()
    expect(screen.queryByText('Biljettintäkt')).not.toBeInTheDocument()
  })
})
