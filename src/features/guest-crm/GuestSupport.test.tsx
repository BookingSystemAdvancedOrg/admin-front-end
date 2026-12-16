import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyKeysIn, PRICE_WORDS } from '../../shared/support'
import GasterPage from './GasterPage'
import SegmentsPanel from './SegmentsPanel'
import * as api from './api'

const tenant = {
  role: 'owner_user', support: { name: 'Anna', expiresAt: null },
  entitlements: { maxLocations: null, features: { guestCrm: true } }, locations: [{ locationId: 'loc-1', name: 'Bistro' }],
}
vi.mock('../../shared/tenant', async (orig) => ({ ...(await orig<typeof import('../../shared/tenant')>()), useTenant: () => ({ tenant }) }))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  listGuests: vi.fn(), getGuest: vi.fn(), updateGuest: vi.fn(), listSegments: vi.fn(), saveSegment: vi.fn(), previewSegment: vi.fn(),
}))

// What the server sends to support: no history, no spend.
const anna = { guestId: 'g1', name: 'Anna Andersson', lastSeenAt: '2026-10-01T18:00:00Z', visits: 3, returning: true }
const detail = {
  ...anna, firstSeenAt: '2026-01-01T18:00:00Z', noShows: 1, orders: 2, cateringRequests: 0, locations: ['loc-1'],
  tags: ['stamgäst'], note: null, birthday: null, segmentsExcluded: false, version: 4,
  contact: { email: 'anna@example.se' }, consent: { email: 'granted', sms: 'none' },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.listGuests).mockResolvedValue({ guests: [anna], cursor: null })
  vi.mocked(api.getGuest).mockResolvedValue(detail as unknown as api.GuestDetail)
  vi.mocked(api.listSegments).mockResolvedValue({ segments: [], templates: [] })
  vi.mocked(api.previewSegment).mockResolvedValue({ total: 1, reachable: 1, sample: [] })
})

describe('Kunder for Booqy-support', () => {
  it('opens a guest without history, spend or NaN, and saves a note without money keys', async () => {
    vi.mocked(api.updateGuest).mockResolvedValue(detail as unknown as api.GuestProfile)
    render(<MemoryRouter><GasterPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Anna Andersson' }))
    expect(await screen.findByText('anna@example.se')).toBeInTheDocument()
    expect(screen.queryByText('Historik')).not.toBeInTheDocument()
    expect(screen.queryByText('Handlat för')).not.toBeInTheDocument()
    expect(screen.queryByText('Belopp')).not.toBeInTheDocument()
    expect(screen.queryByText(/NaN|undefined| kr$/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Anteckning'), { target: { value: 'Gillar fönsterbord' } })
    fireEvent.click(screen.getByRole('button', { name: /^Spara( igen)?$/ }))
    await waitFor(() => expect(api.updateGuest).toHaveBeenCalled())
    expect(moneyKeysIn(vi.mocked(api.updateGuest).mock.calls[0][1], PRICE_WORDS)).toEqual([])
  })

  it('offers no spend rule in a segment and saves rules without it', async () => {
    vi.mocked(api.saveSegment).mockResolvedValue({ segmentId: 's1', name: 'Stam', rules: {}, version: 1 })
    vi.mocked(api.listSegments).mockResolvedValue({
      segments: [], templates: [{ templateId: 't1', name: 'Stam', rules: { minVisits: 5, minSpendSek: 1000 } }],
    })
    render(<SegmentsPanel />)
    fireEvent.click(await screen.findByRole('button', { name: 'Stam' }))
    expect(screen.queryByLabelText(/Handlat för minst/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Spara( igen)?$/ }))
    await waitFor(() => expect(api.saveSegment).toHaveBeenCalled())
    const body = vi.mocked(api.saveSegment).mock.calls[0][1]
    expect(body.rules).toEqual({ minVisits: 5 })
    expect(moneyKeysIn(body, PRICE_WORDS)).toEqual([])
  })
})
