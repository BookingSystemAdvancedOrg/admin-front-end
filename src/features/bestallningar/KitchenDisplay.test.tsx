import { MemoryRouter } from 'react-router-dom'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KitchenDisplay } from './KitchenDisplay'
import { ApiError } from '../../shared/api'
import { clock } from './ordersApi'
import type { StationTicket } from './printApi'

const playTicketStrike = vi.fn(() => Promise.resolve('played'))
vi.mock('../../shared/orderAlert/alertSound', () => ({
  playTicketStrike: () => playTicketStrike(),
  onOrderAudioUnlocked: () => () => {},
  unlockOrderAudio: () => null,
}))
const getRouting = vi.fn()
const listTickets = vi.fn()
const setTicketStatus = vi.fn()
const reprintTicket = vi.fn()
vi.mock('./printApi', async (orig) => ({
  ...(await orig<typeof import('./printApi')>()),
  getRouting: (...a: unknown[]) => getRouting(...a),
  listTickets: (...a: unknown[]) => listTickets(...a),
  setTicketStatus: (...a: unknown[]) => setTicketStatus(...a),
  reprintTicket: (...a: unknown[]) => reprintTicket(...a),
}))

const KITCHEN: StationTicket = {
  sourceId: 'o1', orderId: 'o1', stationId: 'kok', stationName: 'Kök', status: 'sent', allergy: true, number: 12,
  mode: 'table', tableLabel: '7', placedAt: '2026-11-13T17:00:00Z',
  entries: [
    { name: 'Toast Skagen', quantity: 2, course: 'starters' },
    { name: 'Burgare', quantity: 1, course: 'mains', partOf: 'Burgarmeny', note: 'ingen lök', allergy: 'jordnötsallergi' },
  ],
}
const BAR: StationTicket = { ...KITCHEN, stationId: 'bar', stationName: 'Bar', allergy: false,
  entries: [{ name: 'Mojito', quantity: 1, course: 'drinks' }] }

beforeEach(() => {
  getRouting.mockReset().mockResolvedValue({
    stations: [{ stationId: 'kok', name: 'Kök', printerIds: [] }, { stationId: 'bar', name: 'Bar', printerIds: [] }],
    categories: {}, allergyTicket: true, version: 1,
  })
  listTickets.mockReset().mockResolvedValue([KITCHEN, BAR])
  setTicketStatus.mockReset().mockImplementation((_l, t, status) => Promise.resolve({ ...t, status }))
  reprintTicket.mockReset().mockResolvedValue(undefined)
})

describe('KitchenDisplay', () => {
  it('still shows waiting tickets, with an error, when the routing cannot be fetched', async () => {
    getRouting.mockRejectedValue(new ApiError(500, 'internal'))
    render(<MemoryRouter><KitchenDisplay locationId="loc-1" station={null} onStation={() => {}} /></MemoryRouter>)
    expect(await screen.findByText(/Toast Skagen/)).toBeInTheDocument()
    expect(screen.queryByText('Inga bongar just nu.')).not.toBeInTheDocument()
    expect(screen.getByText(/Stationerna kunde inte hämtas/)).toBeInTheDocument()
  })

  it('shows only the station\'s ticket, by course, with the allergy marked', async () => {
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
    const ticket = await screen.findByRole('article', { name: 'Bong #12, Bord 7, skickad' })
    expect(within(ticket).getByText('Förrätt')).toBeInTheDocument()
    expect(within(ticket).getByText('Varmrätt')).toBeInTheDocument()
    expect(within(ticket).getByText('Allergi: jordnötsallergi')).toBeInTheDocument()
    expect(within(ticket).getByRole('note')).toHaveTextContent('Allergi')
    expect(screen.queryByText('Mojito')).toBeNull()
  })

  it('moves a ticket to tillagas and klar, and prints it again', async () => {
    const user = userEvent.setup()
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Påbörja' }))
    expect(setTicketStatus).toHaveBeenCalledWith('loc-1', expect.objectContaining({ stationId: 'kok' }), 'preparing')
    await user.click(screen.getByRole('button', { name: 'Klar' }))
    expect(setTicketStatus).toHaveBeenLastCalledWith('loc-1', expect.objectContaining({ stationId: 'kok' }), 'ready')
    await user.click(screen.getByRole('button', { name: 'Skriv ut bongen' }))
    await user.click(screen.getByRole('button', { name: 'Skriv ut i Kök' }))
    expect(reprintTicket).toHaveBeenCalled()
    expect(await screen.findByRole('status')).toHaveTextContent('skickad till Kök igen')
  })

  it('leaves out the ticket of an order the guest has collected, on every station and in the counts', async () => {
    const other: StationTicket = { ...KITCHEN, sourceId: 'o2', orderId: 'o2', number: 13 }
    listTickets.mockResolvedValue([KITCHEN, BAR, other])
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} collected={new Set(['o1'])} />)
    expect(await screen.findByRole('article', { name: /^Bong #13/ })).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: /^Bong #12/ })).toBeNull()
    expect(await screen.findByRole('button', { name: /^Kök/ })).toHaveTextContent('1')
    expect(screen.getByRole('button', { name: /^Bar/ })).toHaveTextContent('0')
  })

  it('keeps a finished ticket under Klara also when the guest has collected the order', async () => {
    listTickets.mockResolvedValue([{ ...KITCHEN, status: 'ready', updatedAt: new Date().toISOString() }])
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} collected={new Set(['o1'])} />)
    expect(await screen.findByRole('article', { name: /^Bong #12/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ångra klar' })).toBeInTheDocument()
  })

  it('switches station', async () => {
    const user = userEvent.setup()
    const onStation = vi.fn()
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={onStation} />)
    await user.click(await screen.findByRole('button', { name: /Bar/ }))
    expect(onStation).toHaveBeenCalledWith('bar')
  })

  it('shows a table order ticket: round, waiter, SKICKA NU and what is waiting', async () => {
    const TAB: StationTicket = {
      sourceId: `${'b'.repeat(32)}r2`, stationId: 'kok', stationName: 'Kök', status: 'sent', allergy: false,
      kind: 'tab', tabId: 'b'.repeat(32), round: 2, mode: 'table', tableId: 't5', tableLabel: '5', waiter: 'Anna', covers: 4,
      placedAt: '2026-11-19T17:42:00Z', fire: 'mains', waiting: [{ course: 'desserts', quantity: 4 }],
      entries: [{ name: 'Oxfilé', quantity: 4, course: 'mains' }],
    }
    listTickets.mockResolvedValue([KITCHEN, TAB])
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
    const ticket = await screen.findByRole('article', { name: 'Bong Bord 5, runda 2, skickad' })
    expect(within(ticket).getByText('R2')).toBeInTheDocument()
    expect(within(ticket).getByText('Anna · 4 gäster')).toBeInTheDocument()
    expect(within(ticket).getByText('SKICKA NU: VARMRÄTT')).toBeInTheDocument()
    expect(within(ticket).getByText('Väntar: Efterrätt 4')).toBeInTheDocument()
  })

  it('marks a void ticket MAKULERAD and filters by source', async () => {
    const user = userEvent.setup()
    const VOID: StationTicket = {
      sourceId: `${'b'.repeat(32)}r3`, stationId: 'kok', stationName: 'Kök', status: 'sent', allergy: false,
      kind: 'tab_void', tabId: 'b'.repeat(32), round: 3, mode: 'table', tableLabel: '5', voidReason: 'guest_changed',
      entries: [{ name: 'Burrata', quantity: 1, course: 'starters' }],
    }
    listTickets.mockResolvedValue([KITCHEN, VOID])
    const onSource = vi.fn()
    const { rerender } = render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} onSource={onSource} />)
    const ticket = await screen.findByRole('article', { name: 'Bong Bord 5, runda 3, makulerad' })
    expect(within(ticket).getByText('MAKULERAD: Gästen ändrade sig')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Bord' }))
    expect(onSource).toHaveBeenCalledWith('bord')
    rerender(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} source="bord" onSource={onSource} />)
    expect(screen.queryByRole('article', { name: /Bong #12/ })).toBeNull()
    expect(screen.getByRole('article', { name: /runda 3/ })).toBeInTheDocument()
    rerender(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} source="avhamtning" onSource={onSource} />)
    expect(screen.queryByRole('article', { name: /runda 3/ })).toBeNull()
  })

  it('prints the same table number as the card shows', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'print').mockImplementation(() => {})
    // Bongen sparades som bord 4; dagens ritning numrerar bordet 5.
    listTickets.mockResolvedValue([{ ...KITCHEN, tableId: 't9', tableLabel: '4' }])
    const { container } = render(
      <MemoryRouter>
        <KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} labels={new Map([['t9', '5']])} />
      </MemoryRouter>,
    )
    await screen.findByRole('article', { name: 'Bong #12, Bord 5, skickad' })
    await user.click(screen.getByRole('button', { name: 'Skriv ut bongen' }))
    await user.click(screen.getByRole('button', { name: 'Skriv ut här' }))
    const paper = container.querySelector('.kds-paper')!
    expect(paper).toHaveTextContent('#12 Bord 5')
    expect(paper).not.toHaveTextContent('Bord 4')
  })

  it('shows and prints the pickup time of an order for later, also without the order list', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'print').mockImplementation(() => {})
    const pickupAt = new Date(Date.now() + 20 * 60_000).toISOString()
    listTickets.mockResolvedValue([{ ...KITCHEN, mode: 'pickup', tableLabel: undefined, pickupAt }])
    const { container } = render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
    const card = await screen.findByRole('article', { name: /^Bong #12/ })
    expect(within(card).getByText(`Hämtas ${clock(pickupAt)}`)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Skriv ut bongen' }))
    await user.click(screen.getByRole('button', { name: 'Skriv ut här' }))
    expect(container.querySelector('.kds-paper')).toHaveTextContent(`HÄMTAS ${clock(pickupAt)}`)
  })

  it('shows a FLYTTAD slip as a small note, not a ticket', async () => {
    const MOVE: StationTicket = {
      sourceId: `${'b'.repeat(32)}r4`, stationId: 'kok', stationName: 'Kök', status: 'sent', allergy: false,
      kind: 'tab_move', tabId: 'b'.repeat(32), round: 4, mode: 'table', tableLabel: '7', fromLabel: '5', toLabel: '7',
      placedAt: new Date().toISOString(), entries: [],
    }
    listTickets.mockResolvedValue([MOVE])
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
    const slips = await screen.findByRole('list', { name: 'Flyttade bord' })
    expect(slips).toHaveTextContent('FLYTTAD Bord 5 till Bord 7')
    expect(screen.queryByRole('article')).toBeNull()
  })
})

describe('ticket age', () => {
  afterEach(() => void vi.useRealTimers())
  const at = (iso: string) => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(iso) })

  it.each([
    ['2026-11-13T17:14:00Z', '14 min', ''],
    ['2026-11-13T17:15:00Z', '15 min', 'is-soon'],
    ['2026-11-13T17:25:00Z', 'Sen 25 min', 'is-late'],
  ])('at %s shows %s', async (now, text, tone) => {
    at(now)
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
    const time = (await screen.findByText(text)).parentElement!
    expect(time.className).toBe(`ticket-time ${tone}`.trim())
  })

  it('uses the promised time for pickup tickets and shows only the clock once ready', async () => {
    at('2026-11-13T17:21:00Z')
    listTickets.mockResolvedValue([
      { ...KITCHEN, mode: 'pickup' },
      { ...KITCHEN, sourceId: 'o2', orderId: 'o2', number: 13, status: 'ready', updatedAt: '2026-11-13T17:20:00Z' },
    ])
    render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}}
      readyTimes={new Map([['o1', '2026-11-13T17:20:00Z']])} />)
    expect(await screen.findByText('Sen 1 min')).toBeInTheDocument()
    expect(screen.getByText('Hämtas 18:20')).toBeInTheDocument()
    expect(within(screen.getByRole('article', { name: /#13/ })).queryByText(/min/)).toBeNull()
  })
})

describe('a new ticket', () => {
  const tab = (id: string): StationTicket => ({
    ...KITCHEN, sourceId: id, orderId: undefined, kind: 'tab', tabId: id, round: 1, allergy: false,
  })
  const poll = () => act(async () => { window.dispatchEvent(new Event('online')) })
  const show = () => render(<KitchenDisplay locationId="loc-1" station="kok" onStation={() => {}} />)
  beforeEach(() => playTicketStrike.mockClear())

  it('is silent and unmarked on the first load', async () => {
    listTickets.mockResolvedValue([tab('a')])
    show()
    await screen.findByRole('article')
    expect(screen.queryByText('NY')).toBeNull()
    expect(playTicketStrike).not.toHaveBeenCalled()
  })

  it('strikes once for three at once, stamps them until started', async () => {
    const user = userEvent.setup()
    listTickets.mockResolvedValue([])
    show()
    await screen.findByText('Inga bongar just nu.')
    listTickets.mockResolvedValue([tab('a'), tab('b'), tab('c'), { ...tab('d'), stationId: 'bar' }])
    await poll()
    expect(screen.getAllByText('NY')).toHaveLength(3)
    expect(playTicketStrike).toHaveBeenCalledTimes(1)
    await user.click(screen.getAllByRole('button', { name: 'Påbörja' })[0])
    expect(screen.getAllByText('NY')).toHaveLength(2)
  })

  it('prints an empty queue on a receipt, readable across the kitchen', async () => {
    listTickets.mockResolvedValue([])
    show()
    expect((await screen.findByText('Inga bongar just nu.')).closest('.empty-receipt')).not.toBeNull()
  })

  it('leaves the pickup orders to the order alert', async () => {
    listTickets.mockResolvedValue([])
    show()
    await screen.findByText('Inga bongar just nu.')
    listTickets.mockResolvedValue([{ ...KITCHEN, mode: 'pickup' }])
    await poll()
    expect(screen.getByText('NY')).toBeInTheDocument()
    expect(playTicketStrike).not.toHaveBeenCalled()
  })

  it('is still new after a failed fetch followed by a good one', async () => {
    listTickets.mockResolvedValue([])
    show()
    await screen.findByText('Inga bongar just nu.')
    listTickets.mockRejectedValueOnce(new ApiError(500, 'internal'))
    await poll()
    listTickets.mockResolvedValue([tab('a')])
    await poll()
    expect(screen.getByText('NY')).toBeInTheDocument()
    expect(playTicketStrike).toHaveBeenCalledTimes(1)
  })

  it('feeds in once: not again when it moves to Klara', async () => {
    const user = userEvent.setup()
    listTickets.mockResolvedValue([])
    show()
    await screen.findByText('Inga bongar just nu.')
    listTickets.mockResolvedValue([tab('a')])
    await poll()
    expect(screen.getByRole('article').className).toContain('is-arriving')
    await user.click(screen.getByRole('button', { name: 'Påbörja' }))
    await user.click(await screen.findByRole('button', { name: 'Klar' }))
    await screen.findByRole('button', { name: 'Ångra klar' })
    expect(screen.getByRole('article').className).not.toContain('is-arriving')
  })

  it('gives a station the routing does not know a tab, loads the routing again once, and is heard there', async () => {
    const pizza = (id: string): StationTicket => ({ ...tab(id), stationId: 'a123', stationName: 'Pizza' })
    listTickets.mockResolvedValue([])
    const view = show()
    await screen.findByText('Inga bongar just nu.')
    expect(getRouting).toHaveBeenCalledTimes(1)
    listTickets.mockResolvedValue([pizza('a')])
    await poll()
    expect(screen.getByRole('button', { name: /^Pizza/ })).toHaveTextContent('1')
    expect(getRouting).toHaveBeenCalledTimes(2)
    await poll()
    expect(getRouting).toHaveBeenCalledTimes(2)
    view.rerender(<KitchenDisplay locationId="loc-1" station="a123" onStation={() => {}} />)
    expect(screen.getByRole('article')).toBeInTheDocument()
    playTicketStrike.mockClear()
    listTickets.mockResolvedValue([pizza('a'), pizza('b')])
    await poll()
    expect(playTicketStrike).toHaveBeenCalledTimes(1)
  })

  it('keeps the known tabs when the reload for a new station fails', async () => {
    listTickets.mockResolvedValue([])
    show()
    await screen.findByText('Inga bongar just nu.')
    getRouting.mockRejectedValue(new ApiError(500, 'internal'))
    listTickets.mockResolvedValue([{ ...tab('a'), stationId: 'a123', stationName: 'Pizza' }])
    await poll()
    expect(await screen.findByText(/Stationerna kunde inte hämtas/)).toBeInTheDocument()
    for (const name of [/^Kök/, /^Bar/, /^Pizza/]) expect(screen.getByRole('button', { name })).toBeInTheDocument()
  })

  it('is heard on an empty screen whose stations could not be fetched', async () => {
    getRouting.mockRejectedValue(new ApiError(500, 'internal'))
    listTickets.mockResolvedValue([])
    show()
    await screen.findByText('Inga bongar just nu.')
    listTickets.mockResolvedValue([tab('a')])
    await poll()
    expect(playTicketStrike).toHaveBeenCalledTimes(1)
  })
})
