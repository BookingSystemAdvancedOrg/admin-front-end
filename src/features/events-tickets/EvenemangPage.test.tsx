import { Fragment, StrictMode, type ComponentType, type ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import EvenemangPage from './EvenemangPage'
import { validateCapacity, validateType, typeForm } from './edit'
import { occurrenceWindow } from './EventEditor'
import EventsStats from './EventsStats'
import * as api from './api'
import { parseCode, signature } from './scanStore'
import { chooseOption, optionTexts } from '../../test/select'

let tenant: Record<string, unknown>
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant, locationId: 'loc-a-1' }) }))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title, actions }: { title: string; actions?: ReactNode }) => <><h1>{title}</h1>{actions}</> }))
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  listEvents: vi.fn(), createEvent: vi.fn(), getEvent: vi.fn(), updateEvent: vi.fn(), publishEvent: vi.fn(),
  cancelOccurrence: vi.fn(), getJob: vi.fn(), getGuestList: vi.fn(), sendCheckIns: vi.fn(), listOrders: vi.fn(),
  refundTicket: vi.fn(), updateTicketType: vi.fn(), updateOccurrence: vi.fn(),
}))

const OWNER = { role: 'owner_user', entitlements: { maxLocations: null, features: { events: true } } }
const STAFF = { role: 'staff_user', entitlements: { maxLocations: null, features: { events: true } } }
const OCC = 'EVENT1AAAAAAAA-20261204T1800Z'
const detail: api.EventDetail = {
  eventId: 'EVENT1AAAAAAAA', locationId: 'loc-a-1', title: 'Vinmiddag', description: 'Fem rätter.', status: 'published',
  settings: { perOrderMax: 6, transferAllowed: true }, version: 2,
  occurrences: [{ occurrenceId: OCC, startAt: '2026-12-04T18:00:00Z', endAt: '2026-12-04T22:00:00Z', capacity: 40, sold: 12,
    held: 0, checkedIn: 3, left: 28, status: 'scheduled', version: 1, revenueOre: 1074000 }],
  ticketTypes: [{ typeId: 'T1AAAAAAAA', name: 'Middag', priceOre: 89500, vatRate: 12, perOrderMax: 4, sortOrder: 0, sold: 12, held: 0, version: 1 }],
}
const SCAN_KEY = 'ab'.repeat(32)

function at(path: string, Wrap: ComponentType<{ children: ReactNode }> = Fragment) {
  return render(
    <Wrap><MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/evenemang" element={<EvenemangPage />} />
        <Route path="/evenemang/:eventId" element={<EvenemangPage />} />
        <Route path="/evenemang/:eventId/inslapp/:occurrenceId" element={<EvenemangPage />} />
      </Routes>
    </MemoryRouter></Wrap>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.listEvents).mockResolvedValue({ events: [{ eventId: 'EVENT1AAAAAAAA', title: 'Vinmiddag', status: 'published',
    nextOccurrence: '2026-12-04T18:00:00Z', sold: 12, capacity: 40 }], cursor: null })
  vi.mocked(api.getEvent).mockResolvedValue(detail)
  vi.mocked(api.listOrders).mockResolvedValue({ orders: [], cursor: null })
})

const SAVE = /^Spara( igen| utkast)?$/

/** Radens "…" och sedan valet i menyn. */
function choose(item: string, menu: RegExp | string = /^Åtgärder för /) {
  fireEvent.click(screen.getByRole('button', { name: menu }))
  fireEvent.click(screen.getByRole('button', { name: item }))
}
const toggle = () => screen.getByRole('button', { name: /^Åtgärder för / })

describe('EvenemangPage', () => {
  it('says the feature is not in the plan while it is off', () => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: {} } }
    at('/evenemang')
    expect(screen.getByRole('heading', { level: 1, name: 'Evenemang' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Ingår inte i er plan' })).toBeInTheDocument()
    expect(api.listEvents).not.toHaveBeenCalled()
  })

  it('lists the events and lets the owner create one', async () => {
    tenant = OWNER
    at('/evenemang')
    expect(await screen.findByText('Vinmiddag')).toBeInTheDocument()
    expect(screen.getByText('12 av 40')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Nytt evenemang' }))
    expect(screen.getByRole('heading', { name: 'Nytt evenemang' })).toBeInTheDocument()
    expect(optionTexts(screen.getByLabelText(/^Moms/))).toContainEqual(expect.stringMatching(/12 % \(middag/))
  })

  it('opens an event by clicking anywhere on its row', async () => {
    tenant = OWNER
    at('/evenemang')
    fireEvent.click(await screen.findByText('12 av 40'))
    expect(await screen.findByRole('heading', { name: 'Vinmiddag' })).toBeInTheDocument()
  })

  it('sends a new event with prices in öre and the chosen VAT rate', async () => {
    tenant = OWNER
    vi.mocked(api.createEvent).mockResolvedValue({ ...detail, status: 'draft' })
    at('/evenemang')
    fireEvent.click(await screen.findByRole('button', { name: 'Nytt evenemang' }))
    fireEvent.change(screen.getAllByLabelText(/Namn/)[0], { target: { value: 'Quiz' } })
    fireEvent.change(screen.getByLabelText(/Datum/), { target: { value: '2026-12-10' } })
    fireEvent.change(screen.getAllByLabelText(/Namn/)[1], { target: { value: 'Inträde' } })
    fireEvent.change(screen.getByLabelText(/Pris/), { target: { value: '149,50' } })
    chooseOption(screen.getByLabelText(/^Moms/), '25')
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    await waitFor(() => expect(api.createEvent).toHaveBeenCalled())
    const body = vi.mocked(api.createEvent).mock.calls[0][1]
    expect(body.title).toBe('Quiz')
    expect(body.ticketTypes[0]).toMatchObject({ name: 'Inträde', priceOre: 14950, vatRate: 25 })
    expect(body.occurrences[0].capacity).toBe(40)
  })

  it('lets an event end after midnight (the end rolls to the next day)', async () => {
    tenant = OWNER
    vi.mocked(api.createEvent).mockResolvedValue({ ...detail, status: 'draft' })
    at('/evenemang')
    fireEvent.click(await screen.findByRole('button', { name: 'Nytt evenemang' }))
    fireEvent.change(screen.getAllByLabelText(/Namn/)[0], { target: { value: 'Klubbkväll' } })
    fireEvent.change(screen.getByLabelText(/Datum/), { target: { value: '2026-12-10' } })
    fireEvent.change(screen.getByLabelText(/Börjar/), { target: { value: '21:00' } })
    fireEvent.change(screen.getByLabelText(/Slutar/), { target: { value: '01:00' } })
    fireEvent.change(screen.getAllByLabelText(/Namn/)[1], { target: { value: 'Inträde' } })
    fireEvent.change(screen.getByLabelText(/Pris/), { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    await waitFor(() => expect(api.createEvent).toHaveBeenCalled())
    const { startAt, endAt } = vi.mocked(api.createEvent).mock.calls[0][1].occurrences[0]
    expect(new Date(endAt).getTime() - new Date(startAt).getTime()).toBe(4 * 3600 * 1000)
    expect(startAt).toBe(new Date('2026-12-10T21:00:00').toISOString())
    expect(endAt).toBe(new Date('2026-12-11T01:00:00').toISOString())
    // the same day when the end is after the start
    const same = occurrenceWindow('2026-12-10', '19:00', '22:00')
    expect(new Date(same.endAt).getTime() - new Date(same.startAt).getTime()).toBe(3 * 3600 * 1000)
  })

  it('shows staff the event without owner actions or money', async () => {
    tenant = STAFF
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByRole('heading', { name: 'Vinmiddag' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Insläpp' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Åtgärder för |Fler åtgärder/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Intäkt/)).not.toBeInTheDocument()
    expect(api.listOrders).not.toHaveBeenCalled()
  })

  it('lets the owner cancel an occurrence (mass refund job)', async () => {
    tenant = OWNER
    vi.mocked(api.cancelOccurrence).mockResolvedValue({ jobId: 'J1', toRefund: 12 })
    vi.mocked(api.getJob).mockResolvedValue({ jobId: 'J1', kind: 'mass_refund', done: true, toRefund: 12,
      counts: { refunded: 12, failed: 0, notified: 5 } })
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText(/Intäkt/)).toBeInTheDocument()
    choose('Ställ in')
    fireEvent.click(screen.getByRole('button', { name: 'Ställ in och återbetala' }))
    expect(await screen.findByText(/Klart. Alla köpare/)).toBeInTheDocument()
    expect(vi.mocked(api.cancelOccurrence).mock.calls[0][2]).toBe(OCC)
  })

  it('shows refund progress under StrictMode (mount, cleanup, mount keeps refs)', async () => {
    tenant = OWNER
    vi.mocked(api.cancelOccurrence).mockResolvedValue({ jobId: 'J1', toRefund: 12 })
    vi.mocked(api.getJob).mockResolvedValue({ jobId: 'J1', kind: 'mass_refund', done: false, toRefund: 12,
      counts: { refunded: 10, failed: 0, notified: 0 } })
    at('/evenemang/EVENT1AAAAAAAA', StrictMode)
    expect(await screen.findByText(/Intäkt/)).toBeInTheDocument()
    choose('Ställ in')
    fireEvent.click(screen.getByRole('button', { name: 'Ställ in och återbetala' }))
    expect(await screen.findByText('10 av 12 återbetalda')).toBeInTheDocument()
  })

  it('polls the job when the cancel call times out but the job exists', async () => {
    tenant = OWNER
    vi.mocked(api.cancelOccurrence).mockRejectedValue(new ApiError(504, 'timeout'))
    const running = { jobId: 'J1', kind: 'mass_refund', done: false, toRefund: 12, counts: { refunded: 10, failed: 2, notified: 0 } }
    vi.mocked(api.getJob).mockResolvedValueOnce(running).mockResolvedValueOnce(running)
      .mockResolvedValue({ ...running, done: true, counts: { refunded: 12, failed: 0, notified: 5 } })
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText(/Intäkt/)).toBeInTheDocument()
    choose('Ställ in')
    fireEvent.click(screen.getByRole('button', { name: 'Ställ in och återbetala' }))
    expect(await screen.findByText('10 av 12 återbetalda')).toBeInTheDocument()
    expect(screen.getByText(/2 återbetalningar väntar på Stripe/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ställ in och återbetala' })).not.toBeInTheDocument()
    const sentJobId = vi.mocked(api.cancelOccurrence).mock.calls[0][3].jobId
    expect(vi.mocked(api.getJob).mock.calls.every(([, id]) => id === sentJobId)).toBe(true)
  })

  it('keeps the cancelled state when only the progress poll fails', async () => {
    tenant = OWNER
    vi.mocked(api.cancelOccurrence).mockResolvedValue({ jobId: 'J1', toRefund: 12 })
    vi.mocked(api.getJob).mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockResolvedValue({ jobId: 'J1', kind: 'mass_refund', done: true, toRefund: 12, counts: { refunded: 12, failed: 0, notified: 5 } })
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText(/Intäkt/)).toBeInTheDocument()
    choose('Ställ in')
    fireEvent.click(screen.getByRole('button', { name: 'Ställ in och återbetala' }))
    expect(await screen.findByText(/Tillfället är inställt och återbetalningarna pågår/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ställ in och återbetala' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Visa läget igen' }))
    expect(await screen.findByText(/Klart. Alla köpare/)).toBeInTheDocument()
  })

  it('shows the error when the cancel call fails and no job was started', async () => {
    tenant = OWNER
    vi.mocked(api.cancelOccurrence).mockRejectedValue(new ApiError(409, 'changed_retry'))
    vi.mocked(api.getJob).mockRejectedValue(new ApiError(404, 'not_found'))
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText(/Intäkt/)).toBeInTheDocument()
    choose('Ställ in')
    fireEvent.click(screen.getByRole('button', { name: 'Ställ in och återbetala' }))
    await waitFor(() => expect(api.getJob).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Ställ in och återbetala' })).toBeInTheDocument()
    expect(screen.queryByText(/återbetalda/)).not.toBeInTheDocument()
  })

  it('sends resaleAllowed off by default and on when the owner ticks it', async () => {
    tenant = OWNER
    vi.mocked(api.createEvent).mockResolvedValue({ ...detail, status: 'draft' })
    at('/evenemang')
    fireEvent.click(await screen.findByRole('button', { name: 'Nytt evenemang' }))
    fireEvent.change(screen.getAllByLabelText(/Namn/)[0], { target: { value: 'Quiz' } })
    fireEvent.change(screen.getByLabelText(/Datum/), { target: { value: '2026-12-10' } })
    fireEvent.change(screen.getAllByLabelText(/Namn/)[1], { target: { value: 'Inträde' } })
    fireEvent.change(screen.getByLabelText(/Pris/), { target: { value: '100' } })
    const resale = screen.getByLabelText(/sälja sin biljett vidare/)
    expect(resale).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Förklaring: Vidareförsäljning' })).toBeInTheDocument()
    fireEvent.click(resale)
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    await waitFor(() => expect(api.createEvent).toHaveBeenCalled())
    expect(vi.mocked(api.createEvent).mock.calls[0][1].settings).toMatchObject({ transferAllowed: true, resaleAllowed: true })
  })

  it('keeps resaleAllowed when the owner edits an event that has it on', async () => {
    tenant = OWNER
    vi.mocked(api.getEvent).mockResolvedValue({ ...detail, settings: { perOrderMax: 6, transferAllowed: true, resaleAllowed: true } })
    vi.mocked(api.updateEvent).mockResolvedValue(detail)
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText(/Vidareförsäljning till samma pris är på/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ändra' }))
    expect(screen.getByLabelText(/sälja sin biljett vidare/)).toBeChecked()
    expect(screen.getByRole('button', { name: SAVE })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Villkor för återbetalning/), { target: { value: 'Ingen återbetalning.' } })
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalled())
    expect(vi.mocked(api.updateEvent).mock.calls[0][2].settings.resaleAllowed).toBe(true)
  })

  it('shows listed tickets per occurrence and marks resale orders and tickets', async () => {
    tenant = OWNER
    vi.mocked(api.getEvent).mockResolvedValue({
      ...detail, settings: { perOrderMax: 6, transferAllowed: true, resaleAllowed: true },
      occurrences: [{ ...detail.occurrences[0], resaleListed: 2 }],
    })
    vi.mocked(api.listOrders).mockResolvedValue({ cursor: null, orders: [
      { orderId: 'O1', occurrenceId: OCC, qty: 2, amountOre: 179000, refundedOre: 89500, status: 'partly_refunded', buyerName: 'Sara',
        buyerEmail: 'sara@example.se', createdAt: '2026-11-05T12:00:00Z', resale: false, tickets: [
          { ticketId: 'T1', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Sara', status: 'void', resale: 'sold' },
          { ticketId: 'T2', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Sara', status: 'valid', resale: 'listed' },
        ] },
      { orderId: 'O2', occurrenceId: OCC, qty: 1, amountOre: 89500, refundedOre: 0, status: 'paid', buyerName: 'Kim',
        buyerEmail: 'kim@example.se', createdAt: '2026-11-06T12:00:00Z', resale: true, tickets: [
          { ticketId: 'T3', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Kim', status: 'valid', resale: 'bought' },
        ] },
    ] })
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText('2 biljetter till salu i andra hand')).toBeInTheDocument()
    expect(await screen.findByText('Andrahandsköp')).toBeInTheDocument()
    expect(screen.getByText('Såld vidare')).toBeInTheDocument()
    expect(screen.getByText('Till salu i andra hand', { selector: '.evenemang-order-buyer span' })).toBeInTheDocument()
    expect(screen.getByText('Köpt i andra hand')).toBeInTheDocument()
    // the voided (resold) ticket cannot be refunded; the bought and the listed ones can
    expect(screen.getAllByRole('button', { name: /^Återbetala / })).toHaveLength(2)
  })

  it('shows one simple list of purchases with labelled totals and status', async () => {
    tenant = OWNER
    vi.mocked(api.getEvent).mockResolvedValue(detail)
    vi.mocked(api.listOrders).mockResolvedValue({ cursor: null, orders: [
      { orderId: 'O1', occurrenceId: OCC, qty: 2, amountOre: 179000, refundedOre: 0, status: 'paid', buyerName: 'Sara',
        buyerEmail: 'sara@example.se', createdAt: '2026-11-05T12:00:00Z', tickets: [
          { ticketId: 'T1', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Sara', status: 'valid' },
          { ticketId: 'T2', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Per', status: 'valid' },
        ] },
      { orderId: 'O2', occurrenceId: OCC, qty: 1, amountOre: 89500, refundedOre: 89500, status: 'refunded', buyerName: 'Kim',
        buyerEmail: 'kim@example.se', createdAt: '2026-11-06T12:00:00Z', tickets: [
          { ticketId: 'T3', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Kim', status: 'refunded' },
        ] },
    ] })
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText('Sålda biljetter')).toBeInTheDocument()
    expect(screen.getByText('Intäkt')).toBeInTheDocument()
    expect(screen.getByText('Betald')).toBeInTheDocument()
    expect(screen.getByText('Återbetald')).toBeInTheDocument()
    // two refundable tickets in one purchase: one compact button per holder
    expect(screen.getByRole('button', { name: 'Återbetala Middag, Per' })).toBeInTheDocument()
  })

  it('refunds a ticket with one txId derived from the ticket, so a retry is the same refund', () => {
    expect(api.refundTxId('T0123456789ABCDEF0123456789')).toBe('rf_T0123456789ABCDEF0123456789')
    expect(api.refundTxId('T0123456789ABCDEF0123456789')).toMatch(/^[0-9A-Za-z_]{8,40}$/)
  })

  it('checks a typed code offline against the scan key and queues it', async () => {
    tenant = STAFF
    const ticketId = 'T0123456789ABCDEF0123456789'
    vi.mocked(api.getGuestList).mockResolvedValue({ scanKey: SCAN_KEY, counters: { sold: 1, checkedIn: 0, capacity: 40 },
      tickets: [{ ticketId, typeId: 'T1', typeName: 'Middag', holderName: 'Sara Svensson', status: 'valid' }] })
    vi.mocked(api.sendCheckIns).mockRejectedValue(new Error('offline'))
    at(`/evenemang/EVENT1AAAAAAAA/inslapp/${OCC}`)
    expect(await screen.findByText('Sara Svensson')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Biljettkod/), { target: { value: `${ticketId}.0000000000000000` } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Släpp in' })[0])
    expect(await screen.findByText('Biljetten gäller inte för det här tillfället.')).toBeInTheDocument()
    const sig = await signature(SCAN_KEY, ticketId)
    fireEvent.change(screen.getByLabelText(/Biljettkod/), { target: { value: `${ticketId}.${sig}` } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Släpp in' })[0])
    expect(await screen.findByText(/Välkommen, Sara Svensson!/)).toBeInTheDocument()
    await waitFor(() => expect(api.sendCheckIns).toHaveBeenCalled())
    const sent = vi.mocked(api.sendCheckIns).mock.calls[0][3]
    expect(sent[0]).toMatchObject({ ticketId, sig })
  })
})

describe('load errors and the door', () => {
  const boom = () => new ApiError(500, 'internal_error', { code: 'internal_error', fromServer: true })

  it('says where to see the plan when events are not included', () => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: {} } }
    at('/evenemang')
    expect(screen.getByRole('link', { name: /Se abonnemanget/ })).toHaveAttribute('href', '/installningar#abonnemang')
  })

  it('shows the list error with Försök igen instead of printing forever', async () => {
    tenant = OWNER
    vi.mocked(api.listEvents).mockRejectedValueOnce(boom())
    at('/evenemang')
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByText('Vinmiddag')).toBeInTheDocument()
  })

  it('treats a 5xx on one event as an error to retry, and only a 404 as missing', async () => {
    tenant = OWNER
    vi.mocked(api.getEvent).mockRejectedValueOnce(boom())
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('heading', { name: 'Vinmiddag' })).toBeInTheDocument()
  })

  it('says the event does not exist on a 404', async () => {
    tenant = OWNER
    vi.mocked(api.getEvent).mockRejectedValueOnce(new ApiError(404, 'not_found', { code: 'not_found', fromServer: true }))
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByRole('heading', { name: 'Evenemanget finns inte' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tillbaka till evenemangen' })).toHaveAttribute('href', '/evenemang')
  })

  it('shows the guest list error with Försök igen at the door', async () => {
    tenant = STAFF
    const occ = 'EVENT1AAAAAAAA-20261205T1800Z'
    vi.mocked(api.getGuestList).mockRejectedValueOnce(boom()).mockResolvedValue({ scanKey: SCAN_KEY,
      counters: { sold: 1, checkedIn: 0, capacity: 40 },
      tickets: [{ ticketId: 'TA', typeId: 'T1', typeName: 'Middag', holderName: 'Ada', status: 'valid' }] })
    at(`/evenemang/EVENT1AAAAAAAA/inslapp/${occ}`)
    expect(screen.getByRole('status')).toHaveTextContent(/Hämtar gästlistan/)
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByText('Ada')).toBeInTheDocument()
  })

  it('keeps a check-in made while the guest list refresh is in flight', async () => {
    tenant = STAFF
    const occ = 'EVENT1AAAAAAAA-20261206T1800Z'
    const list = { scanKey: SCAN_KEY, counters: { sold: 2, checkedIn: 0, capacity: 40 },
      tickets: [
        { ticketId: 'TA', typeId: 'T1', typeName: 'Middag', holderName: 'Ada', status: 'valid' as const },
        { ticketId: 'TB', typeId: 'T1', typeName: 'Middag', holderName: 'Bo', status: 'valid' as const },
      ] }
    let release: (v: typeof list) => void = () => undefined
    vi.mocked(api.getGuestList).mockResolvedValueOnce(list)
      .mockReturnValueOnce(new Promise((res) => { release = res }))
      .mockResolvedValue(list)
    vi.mocked(api.sendCheckIns).mockImplementation(async (_l, _e, _o, batch) => ({ results: batch.map((c) => ({ clientId: c.clientId, status: 'ok' as const })) }))
    at(`/evenemang/EVENT1AAAAAAAA/inslapp/${occ}`)
    expect(await screen.findByText('Ada')).toBeInTheDocument()
    const row = (name: string) => screen.getByText(name).closest('tr')!
    fireEvent.click(row('Ada').querySelector('button')!)
    // Ada skickas, sedan hämtas listan igen (väntar). Bo släpps in under tiden.
    await waitFor(() => expect(api.getGuestList).toHaveBeenCalledTimes(2))
    fireEvent.click(row('Bo').querySelector('button')!)
    await waitFor(() => expect(row('Bo')).toHaveTextContent(/Insläppt/))
    release(list)
    // Bo köades medan Ada skickades: Bo skickas direkt efteråt, inte vid nästa intervall.
    await waitFor(() => expect(api.sendCheckIns).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.sendCheckIns).mock.calls[1][3].map((c) => c.ticketId)).toEqual(['TB'])
    expect(row('Bo')).toHaveTextContent(/Insläppt/)
    expect(row('Bo').querySelector('button')).toBeNull()
  })
})

describe('editing ticket types and occurrences after sales', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-05T12:00:00Z'))
  })
  afterEach(() => { vi.useRealTimers() })

  it('sends a new price and VAT rate for later sales and warns that the VAT change is flagged', async () => {
    tenant = OWNER
    vi.mocked(api.updateTicketType).mockResolvedValue({ ...detail.ticketTypes[0], priceOre: 99500, vatRate: 25, version: 2,
      vatReview: 'needs_accountant_review' })
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra Middag' }))
    expect(screen.getByText(/12 sålda\. Sålda och reserverade biljetter behåller sitt pris/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/^Pris/), { target: { value: '995' } })
    expect(screen.getByText(/Nya priset gäller bara nya köp. Sålda biljetter kostade 895 kr./)).toBeInTheDocument()
    chooseOption(screen.getByLabelText(/^Moms/), '25')
    expect(screen.getByText(/Momssatsen ändras från 12 % till 25 % för nya köp. Redan sålda biljetter behåller sin moms. Ändringen sparas och markeras för granskning av revisorn./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    await waitFor(() => expect(api.updateTicketType).toHaveBeenCalled())
    const [loc, eventId, typeId, body] = vi.mocked(api.updateTicketType).mock.calls[0]
    expect([loc, eventId, typeId]).toEqual(['loc-a-1', 'EVENT1AAAAAAAA', 'T1AAAAAAAA'])
    expect(body).toEqual({ name: 'Middag', priceOre: 99500, vatRate: 25, perOrderMax: 4, sortOrder: 0, version: 1 })
    expect(await screen.findByText('Momsen ändrad: revisorn ska granska')).toBeInTheDocument()
  })

  it('refuses a type capacity below sold and held in Swedish, before calling the server', async () => {
    tenant = OWNER
    vi.mocked(api.getEvent).mockResolvedValue({ ...detail, ticketTypes: [{ ...detail.ticketTypes[0], capacity: 20, held: 2 }] })
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra Middag' }))
    fireEvent.change(screen.getByLabelText(/^Antal av typen/), { target: { value: '13' } })
    fireEvent.change(screen.getByLabelText(/^Namn/), { target: { value: ' ' } })
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(await screen.findByText('Det finns redan 12 sålda och 2 reserverade i pågående köp, så antalet kan inte vara lägre än 14.')).toBeInTheDocument()
    expect(screen.getByText('Skriv ett namn på biljettypen.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Namn/)).toHaveAttribute('aria-invalid', 'true')
    expect(api.updateTicketType).not.toHaveBeenCalled()
  })

  it('shows a sale during the edit on the field (server invalid_capacity)', async () => {
    tenant = OWNER
    vi.mocked(api.updateOccurrence).mockRejectedValue(new ApiError(400, 'invalid_capacity', { code: 'invalid_capacity', field: 'capacity', fromServer: true }))
    at('/evenemang/EVENT1AAAAAAAA')
    await screen.findByRole('button', { name: /^Åtgärder för / })
    choose('Ändra platser')
    fireEvent.change(screen.getByLabelText(/^Antal platser/), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(await screen.findByText('Det finns redan 12 sålda, så antalet kan inte vara lägre än 12.')).toBeInTheDocument()
    expect(api.updateOccurrence).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(/^Antal platser/), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(await screen.findByText(/Fler platser hann säljas medan du ändrade/)).toBeInTheDocument()
    expect(vi.mocked(api.updateOccurrence).mock.calls[0].slice(2)).toEqual([OCC, { capacity: 12, version: 1 }])
  })

  it('saves a new occurrence capacity and shows it', async () => {
    tenant = OWNER
    vi.mocked(api.updateOccurrence).mockResolvedValue({ ...detail.occurrences[0], capacity: 60, left: 48, version: 2 })
    at('/evenemang/EVENT1AAAAAAAA')
    await screen.findByRole('button', { name: /^Åtgärder för / })
    choose('Ändra platser')
    fireEvent.change(screen.getByLabelText(/^Antal platser/), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(await screen.findByText('12 sålda av 60, 3 insläppta')).toBeInTheDocument()
  })

  it('offers no edits to staff or once the event is over', async () => {
    tenant = STAFF
    const { unmount } = at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByRole('heading', { name: 'Vinmiddag' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ändra Middag' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Åtgärder för / })).not.toBeInTheDocument()
    unmount()
    tenant = OWNER
    vi.setSystemTime(new Date('2026-12-05T00:00:00Z'))
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText(/Intäkt/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ändra Middag' })).not.toBeInTheDocument()
    fireEvent.click(toggle())
    expect(screen.queryByRole('button', { name: 'Ändra platser' })).not.toBeInTheDocument()
  })

  it('returns focus to the opening button after Avbryt and after a successful Spara (both modals)', async () => {
    tenant = OWNER
    vi.mocked(api.updateTicketType).mockResolvedValue({ ...detail.ticketTypes[0], version: 2 })
    vi.mocked(api.updateOccurrence).mockResolvedValue({ ...detail.occurrences[0], capacity: 50, left: 38, version: 2 })
    at('/evenemang/EVENT1AAAAAAAA')
    const typeButton = await screen.findByRole('button', { name: 'Ändra Middag' })
    typeButton.focus()
    fireEvent.click(typeButton)
    screen.getByRole('button', { name: 'Avbryt' }).focus()  // focus inside the modal (jsdom has no showModal)
    expect(screen.getByRole('button', { name: 'Avbryt' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ändra Middag' })).toHaveFocus())
    fireEvent.click(screen.getByRole('button', { name: 'Ändra Middag' }))
    expect(screen.getByRole('button', { name: SAVE })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/^Max per köp/), { target: { value: '6' } })
    screen.getByRole('button', { name: SAVE }).focus()  // focus inside the modal (jsdom has no showModal)
    expect(screen.getByRole('button', { name: SAVE })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    await waitFor(() => expect(api.updateTicketType).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ändra Middag' })).toHaveFocus())
    choose('Ändra platser')
    screen.getByRole('button', { name: 'Avbryt' }).focus()  // focus inside the modal (jsdom has no showModal)
    expect(screen.getByRole('button', { name: 'Avbryt' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    await waitFor(() => expect(toggle()).toHaveFocus())
    choose('Ändra platser')
    fireEvent.change(screen.getByLabelText(/^Antal platser/), { target: { value: '50' } })
    screen.getByRole('button', { name: SAVE }).focus()  // focus inside the modal (jsdom has no showModal)
    expect(screen.getByRole('button', { name: SAVE })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    await waitFor(() => expect(api.updateOccurrence).toHaveBeenCalled())
    await waitFor(() => expect(toggle()).toHaveFocus())
  })

  it('shows a server invalid_capacity on tier (the untilSold cap) on the capacity field', async () => {
    tenant = OWNER
    vi.mocked(api.updateTicketType).mockRejectedValue(new ApiError(400, 'invalid_capacity', { code: 'invalid_capacity', field: 'tier', fromServer: true }))
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra Middag' }))
    fireEvent.change(screen.getByLabelText(/^Max per köp/), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(await screen.findByText(/Fler biljetter hann säljas medan du ändrade/)).toBeInTheDocument()
    expect(screen.getByLabelText(/^Antal av typen/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Säljs till')).not.toHaveAttribute('aria-invalid')
  })

  it('lists the next date first, then drafts, then Tidigare', async () => {
    tenant = OWNER
    const event = (eventId: string, title: string, status: api.EventStatus, nextOccurrence: string | null) =>
      ({ eventId, title, status, nextOccurrence, sold: 0, capacity: 10 })
    vi.mocked(api.listEvents).mockResolvedValue({ cursor: null, events: [
      event('E1', 'Gammalt', 'published', null), event('E2', 'Utkastet', 'draft', null),
      event('E3', 'Sent', 'published', '2036-12-10T18:00:00Z'), event('E4', 'Snart', 'published', '2036-12-04T18:00:00Z'),
    ] })
    at('/evenemang')
    await screen.findByText('Snart')
    const rows = screen.getAllByRole('row').slice(1).map((r) => r.querySelector('td, th')?.textContent)
    expect(rows).toEqual(['Snart', 'Sent', 'Utkastet', 'Tidigare', 'Gammalt'])
  })

  it('fills only tonight\'s Insläpp and says "I dag"', async () => {
    tenant = STAFF
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'))
    vi.mocked(api.getEvent).mockResolvedValue({ ...detail, occurrences: [detail.occurrences[0],
      { ...detail.occurrences[0], occurrenceId: 'NEXT', startAt: '2026-12-11T18:00:00Z', endAt: '2026-12-11T22:00:00Z' }] })
    at('/evenemang/EVENT1AAAAAAAA')
    const [tonight, later] = await screen.findAllByRole('link', { name: 'Insläpp' })
    expect(tonight).toHaveClass('bq-btn--primary')
    expect(later).toHaveClass('bq-btn--secondary')
    expect(screen.getByText(/^I dag \d\d:00$/)).toBeInTheDocument()
  })

  it('copies an event into a new draft without dates, sales or picture', async () => {
    tenant = OWNER
    vi.mocked(api.createEvent).mockResolvedValue({ ...detail, status: 'draft' })
    at('/evenemang/EVENT1AAAAAAAA')
    await screen.findByRole('heading', { name: 'Vinmiddag' })
    choose('Kopiera', 'Fler åtgärder')
    expect(screen.getByLabelText(/^Datum/)).toHaveFocus()
    expect(screen.getByLabelText(/^Datum/)).toHaveValue('')
    fireEvent.change(screen.getByLabelText(/^Datum/), { target: { value: '2036-12-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spara utkast' }))
    await waitFor(() => expect(api.createEvent).toHaveBeenCalled())
    const body = vi.mocked(api.createEvent).mock.calls[0][1]
    expect(body.title).toBe('Vinmiddag')
    expect(body.eventId).not.toBe(detail.eventId)
    expect(body.ticketTypes[0]).toMatchObject({ name: 'Middag', priceOre: 89500, perOrderMax: 4 })
    expect(body.ticketTypes[0].typeId).not.toBe('T1AAAAAAAA')
    expect(body.imageKey).toBeUndefined()
    expect(body.settings.perOrderMax).toBe(6)
  })

  it('shows every fault at once and opens "Fler val" for one inside it', async () => {
    tenant = OWNER
    at('/evenemang')
    fireEvent.click(await screen.findByRole('button', { name: 'Nytt evenemang' }))
    expect(screen.getAllByLabelText(/^Namn/)[1]).toHaveValue('Biljett')
    fireEvent.change(screen.getByLabelText(/^Max per köp/), { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spara utkast' }))
    for (const text of ['Fyll i namnet.', 'Välj datum.', 'Fyll i priset.', 'Skriv 1 till 20.']) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    expect(screen.getByLabelText(/^Max per köp/).closest('details')).toHaveAttribute('open')
    expect(api.createEvent).not.toHaveBeenCalled()
  })

  it('keeps a failed ticket refund in the dialog and offers no retry once it is refunded', async () => {
    tenant = OWNER
    const order = (status: api.TicketStatus) => ({ cursor: null, orders: [{ orderId: 'O1', occurrenceId: OCC, qty: 1, amountOre: 89500,
      refundedOre: 0, status: 'paid', buyerName: 'Sara', createdAt: '2026-11-05T12:00:00Z',
      tickets: [{ ticketId: 'T1', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Sara', status }] }] })
    vi.mocked(api.listOrders).mockResolvedValueOnce(order('valid')).mockResolvedValue(order('refunded'))
    vi.mocked(api.refundTicket).mockRejectedValue(new ApiError(502, 'stripe_unavailable', { code: 'stripe_unavailable', fromServer: true }))
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Återbetala Middag, Sara' }))
    fireEvent.change(screen.getByLabelText(/^Anledning/), { target: { value: 'Sjuk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    // Biljetten är redan makulerad och servern skickar pengarna igen själv: inget att trycka på.
    expect(await screen.findByText(/Biljetten gäller inte längre/)).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('button', { name: 'Försök igen' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Återbetala' })).not.toBeInTheDocument()
    expect(api.refundTicket).toHaveBeenCalledTimes(1)
  })

  it('has one way to send a failed ticket refund again, and reads the purchases before offering it', async () => {
    tenant = OWNER
    const orders = { cursor: null, orders: [{ orderId: 'O1', occurrenceId: OCC, qty: 1, amountOre: 89500, refundedOre: 0, status: 'paid',
      buyerName: 'Sara', createdAt: '2026-11-05T12:00:00Z',
      tickets: [{ ticketId: 'T1', typeId: 'T1AAAAAAAA', typeName: 'Middag', holderName: 'Sara', status: 'valid' as const }] }] }
    const down = new ApiError(502, 'stripe_unavailable', { code: 'stripe_unavailable', fromServer: true })
    vi.mocked(api.listOrders).mockResolvedValueOnce(orders).mockRejectedValueOnce(down).mockResolvedValue(orders)
    vi.mocked(api.refundTicket).mockRejectedValueOnce(down).mockResolvedValue(undefined as never)
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Återbetala Middag, Sara' }))
    fireEvent.change(screen.getByLabelText(/^Anledning/), { target: { value: 'Sjuk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Återbetala' }))
    const again = await screen.findByRole('button', { name: 'Försök igen' })
    expect(screen.queryByRole('button', { name: 'Återbetala' })).not.toBeInTheDocument()
    // Köpen gick inte att läsa om: första trycket läser dem, skickar inga pengar.
    fireEvent.click(again)
    await waitFor(() => expect(api.listOrders).toHaveBeenCalledTimes(3))
    expect(api.refundTicket).toHaveBeenCalledTimes(1)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    await waitFor(() => expect(api.refundTicket).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('returns focus to the row menu when Ställ in is not carried out', async () => {
    tenant = OWNER
    at('/evenemang/EVENT1AAAAAAAA')
    await screen.findByRole('heading', { name: 'Vinmiddag' })
    choose('Ställ in')
    fireEvent.click(await screen.findByRole('button', { name: 'Avbryt' }))
    await waitFor(() => expect(toggle()).toHaveFocus())
  })

  it('keeps an event that runs past midnight on top, and its Insläpp filled', async () => {
    tenant = STAFF
    vi.setSystemTime(new Date('2026-12-05T00:30:00Z'))
    vi.mocked(api.getEvent).mockResolvedValue({ ...detail, occurrences: [{ ...detail.occurrences[0], endAt: '2026-12-05T02:00:00Z' }] })
    const { unmount } = at('/evenemang')
    await screen.findByText('Vinmiddag')
    expect(screen.queryByText('Tidigare')).not.toBeInTheDocument()
    unmount()
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByRole('link', { name: 'Insläpp' })).toHaveClass('bq-btn--primary')
  })

  it('fills the evening Insläpp once the lunch is over', async () => {
    tenant = STAFF
    vi.setSystemTime(new Date('2026-12-04T16:00:00Z'))
    vi.mocked(api.getEvent).mockResolvedValue({ ...detail, occurrences: [
      { ...detail.occurrences[0], occurrenceId: 'LUNCH', startAt: '2026-12-04T11:00:00Z', endAt: '2026-12-04T13:00:00Z' }, detail.occurrences[0]] })
    at('/evenemang/EVENT1AAAAAAAA')
    const [lunch, evening] = await screen.findAllByRole('link', { name: 'Insläpp' })
    expect(lunch).toHaveClass('bq-btn--secondary')
    expect(evening).toHaveClass('bq-btn--primary')
  })

  it('saves the ticket type again from Försök igen in the dialog', async () => {
    tenant = OWNER
    vi.setSystemTime(new Date('2026-11-20T12:00:00Z'))
    vi.mocked(api.updateTicketType).mockRejectedValueOnce(new ApiError(500, 'internal_error', { code: 'internal_error', fromServer: true }))
      .mockResolvedValue({ ...detail.ticketTypes[0], name: 'Supé' })
    at('/evenemang/EVENT1AAAAAAAA')
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra Middag' }))
    fireEvent.change(screen.getByLabelText(/^Namn/), { target: { value: 'Supé' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    await waitFor(() => expect(api.updateTicketType).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Supé')).toBeInTheDocument()
  })

  it('validates in Swedish (pure helpers)', () => {
    const t = { ...detail.ticketTypes[0], held: 1 }
    const ok = typeForm(t)
    expect(ok.priceKr).toBe('895')
    expect(validateType(ok, t)).toEqual({})
    expect(validateType({ ...ok, priceKr: '-5' }, t).priceKr).toBe('Skriv priset i kronor, till exempel 495 eller 495,50.')
    expect(validateType({ ...ok, priceKr: '12,345' }, t).priceKr).toBeDefined()
    expect(validateType({ ...ok, perOrderMax: '21' }, t).perOrderMax).toBe('Max per köp ska vara ett heltal från 1 till 20, till exempel 6.')
    expect(validateType({ ...ok, from: '2026-12-01T10:00', until: '2026-12-01T09:00' }, t).until)
      .toBe('Försäljningen slutar före den börjar. Välj ett slut efter starten.')
    expect(validateType({ ...ok, capacity: '12' }, t).capacity).toBe('Det finns redan 12 sålda och 1 reserverade i pågående köp, så antalet kan inte vara lägre än 13.')
    const o = detail.occurrences[0]
    expect(validateCapacity('', o)).toBe('Skriv antalet platser.')
    expect(validateCapacity('2,5', o)).toBe('Antalet platser ska vara ett heltal, minst 1.')
    expect(validateCapacity('10001', o)).toBe('Antalet platser får vara högst 10\u00a0000.')
    expect(validateCapacity('12', o)).toBeNull()
  })
})

describe('scan helpers', () => {
  it('reads the QR payload and a typed code', () => {
    expect(parseCode(' tabcdef0123.0123456789ABCDEF ')).toEqual({ ticketId: 'TABCDEF0123', sig: '0123456789abcdef' })
    expect(parseCode('nope')).toBeNull()
  })

  it('signs like the server (HMAC-SHA256, first 16 hex)', async () => {
    // Fixed vector: python hmac.new(bytes.fromhex("ab"*32), b"T1", sha256).hexdigest()[:16]
    expect(await signature(SCAN_KEY, 'T1')).toBe('46fadd5eb4943a49')
  })
})

describe('EventsStats', () => {
  it('renders nothing without insights data and tiles with it', () => {
    const { container, rerender } = render(<EventsStats insights={{}} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<EventsStats insights={{ events: [{ day: '2026-12-04', occurrences: 1, ticketsSold: 10, revenueOre: 895000, checkedIn: 8 }] }} />)
    expect(screen.getByText('Sålda biljetter')).toBeInTheDocument()
    expect(screen.getByText('80 %')).toBeInTheDocument()
  })
})

describe('tickets sold while the door is open', () => {
  const ticket = (ticketId: string, holderName: string) => ({ ticketId, typeId: 'T1', typeName: 'Middag', holderName, status: 'valid' as const })
  const guests = (...tickets: ReturnType<typeof ticket>[]) =>
    ({ scanKey: SCAN_KEY, counters: { sold: tickets.length, checkedIn: 0, capacity: 40 }, tickets })
  const LATE = 'TLATE0123456789ABCDEF'
  const type = async (ticketId: string) => {
    fireEvent.change(screen.getByLabelText(/Biljettkod/), { target: { value: `${ticketId}.${await signature(SCAN_KEY, ticketId)}` } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Släpp in' })[0])
  }

  it('fetches the list again before rejecting a genuine ticket it does not know', async () => {
    tenant = STAFF
    vi.mocked(api.getGuestList).mockResolvedValueOnce(guests(ticket('TA', 'Ada'))).mockResolvedValue(guests(ticket('TA', 'Ada'), ticket(LATE, 'Sen Gäst')))
    vi.mocked(api.sendCheckIns).mockResolvedValue({ results: [] })
    at('/evenemang/EVENT1AAAAAAAA/inslapp/EVENT1AAAAAAAA-20991207T1800Z')
    expect(await screen.findByText('Ada')).toBeInTheDocument()
    await type(LATE)
    expect(await screen.findByText(/Välkommen, Sen Gäst!/)).toBeInTheDocument()
  })

  it('says the ticket is not in the saved list, not that it is invalid, when the list cannot be fetched', async () => {
    tenant = STAFF
    vi.mocked(api.getGuestList).mockResolvedValueOnce(guests(ticket('TA', 'Ada'))).mockRejectedValue(new Error('offline'))
    at('/evenemang/EVENT1AAAAAAAA/inslapp/EVENT1AAAAAAAA-20991208T1800Z')
    expect(await screen.findByText('Ada')).toBeInTheDocument()
    await type(LATE)
    expect(await screen.findByText(/finns inte i den sparade gästlistan/)).toBeInTheDocument()
    expect(screen.queryByText('Biljetten gäller inte för det här tillfället.')).toBeNull()
    // the code stays, so it can be tried again
    expect((screen.getByLabelText(/Biljettkod/) as HTMLInputElement).value).toContain(LATE)
  })

  it('polls the guest list while nothing is queued', async () => {
    tenant = STAFF
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      vi.mocked(api.getGuestList).mockResolvedValueOnce(guests(ticket('TA', 'Ada'))).mockResolvedValue(guests(ticket('TA', 'Ada'), ticket(LATE, 'Sen Gäst')))
      at('/evenemang/EVENT1AAAAAAAA/inslapp/EVENT1AAAAAAAA-20991209T1800Z')
      expect(await screen.findByText('Ada')).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(16_000))
      expect(await screen.findByText('Sen Gäst')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('totals over every page', () => {
  const order = (i: number): api.Order => ({ orderId: `o${i}`, occurrenceId: OCC, qty: 1, amountOre: 10000, refundedOre: 0, status: 'paid',
    buyerName: `Köpare ${i}`, createdAt: '2026-11-01T10:00:00Z',
    tickets: [{ ticketId: `t${i}`, typeId: 'T1', typeName: 'Middag', holderName: `Gäst ${i}`, status: 'valid' }] })

  it('follows the cursor, so the tiles and refunds cover orders past the first page', async () => {
    tenant = OWNER
    vi.mocked(api.listOrders).mockImplementation(async (_l, _e, cursor) => cursor
      ? { orders: [order(2)], cursor: null } : { orders: [order(1)], cursor: 'c1' })
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText('Köpare 2')).toBeInTheDocument()
    expect(screen.getByText('Intäkt').closest('div')!.parentElement).toHaveTextContent('200 kr')
    expect(screen.queryByText(/senaste köpen/)).toBeNull()
  })

  it('stops at the page cap and says so', async () => {
    tenant = OWNER
    let n = 0
    vi.mocked(api.listOrders).mockImplementation(async () => ({ orders: [order(++n)], cursor: `c${n}` }))
    at('/evenemang/EVENT1AAAAAAAA')
    expect(await screen.findByText(/Visar de 20 senaste köpen/)).toBeInTheDocument()
    expect(api.listOrders).toHaveBeenCalledTimes(20)
  })

  it('lists events past the first page', async () => {
    tenant = OWNER
    const event = { eventId: 'E2', title: 'Quizkväll', status: 'published' as const, nextOccurrence: null, sold: 0, capacity: 1 }
    vi.mocked(api.listEvents).mockImplementation(async (_l, cursor) => cursor
      ? { events: [event], cursor: null } : { events: [{ ...event, eventId: 'E1', title: 'Vinmiddag' }], cursor: 'c1' })
    at('/evenemang')
    expect(await screen.findByText('Quizkväll')).toBeInTheDocument()
  })
})

describe('a ticket refund that failed', () => {
  const bought = (extra: Partial<api.Order>): api.Order => ({
    orderId: 'O1', occurrenceId: OCC, qty: 1, amountOre: 89500, refundedOre: 89500, status: 'refunded', buyerName: 'Kim',
    createdAt: '2026-11-06T12:00:00Z', tickets: [], ...extra,
  })

  it.each([
    [{ refundFailed: { refundId: 're_1', amountOre: 89500, at: '2026-11-07T12:00:00Z' } }, 1],
    [{}, 0],
  ])('labels the purchase only when the field is there', async (extra, count) => {
    tenant = OWNER
    vi.mocked(api.listOrders).mockResolvedValue({ cursor: null, orders: [bought(extra)] })
    at('/evenemang/EVENT1AAAAAAAA')
    await screen.findByText('Kim')
    expect(screen.queryAllByText('Återbetalning misslyckades')).toHaveLength(count)
  })
})
