import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BestallningarPage from './BestallningarPage'
import { TabCard } from './tables-board/TabCard'
import { TabDetail } from './tables-board/TabDetail'
import { DishTile } from './table-order/DishTile'
import { OrderSummary, SendPreview } from './table-order/OrderSummary'
import { SendBar } from './table-order/SendBar'
import type { Order, OrderList } from './ordersApi'
import type { Tab, TabMenuItem } from './table-order/types'

const listOrders = vi.fn()
vi.mock('../../shared/support', async (orig) => ({
  ...(await orig<typeof import('../../shared/support')>()),
  useSupport: () => ({ name: 'Sara', expiresAt: null }),
  isSupportNow: () => true,
}))
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant: { role: 'owner_user' } }),
  useFeatureOn: () => true,
}))
vi.mock('../../shared/tables', async (orig) => ({
  ...(await orig<typeof import('../../shared/tables')>()),
  useTables: () => ({ tables: null, labels: null, error: false }),
}))
vi.mock('./ordersApi', async (orig) => ({
  ...(await orig<typeof import('./ordersApi')>()),
  listOrders: (...a: unknown[]) => listOrders(...a),
  listLate: async () => [],
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'support' }) }))
vi.mock('../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))

/** Som servern svarar support: inga belopp. */
function order(extra: Partial<Order> = {}): Order {
  return {
    orderId: 'a'.repeat(32), locationId: 'loc-1', number: 7, status: 'confirmed', mode: 'pickup',
    lines: [{ menuItemId: 'pizza', name: 'Margherita', quantity: 2 }] as never,
    customerName: 'Anna', confirmedAt: '2026-10-12T16:00:00Z', ...extra,
  } as Order
}

beforeEach(() => {
  window.history.replaceState(null, '', '/bestallningar?vy=ordrar')
  listOrders.mockReset()
})

describe('Beställningar som Booqy-support', () => {
  it('shows no money, no cancel and no refund, and keeps the kitchen steps', async () => {
    const list: OrderList = {
      date: '2026-10-12', ordering: { open: true },
      orders: [order(), order({ orderId: 'c'.repeat(32), number: 9, status: 'completed' }), order({ orderId: 'd'.repeat(32), number: 10, status: 'cancelled' })],
    }
    listOrders.mockResolvedValue(list)
    render(<MemoryRouter><BestallningarPage /></MemoryRouter>)
    expect(await screen.findByText('#7')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Påbörja/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Avbryt' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Återbetala/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Betalt online idag')).not.toBeInTheDocument()
    await act(async () => {})
    expect(document.body.textContent).not.toMatch(/NaN|undefined|\bkr\b/)
    // förra veckans omsättning hämtas inte; bara idag och det som är kvar sedan igår
    expect(listOrders.mock.calls.map(([, day]) => day)).toEqual([undefined, '2026-10-11'])
  })
})

const dish: TabMenuItem = {
  menuItemId: 'm1', name: 'Toast Skagen', description: '', price: 14500, categoryId: 'c1', alcohol: false,
  allergens: [], options: [], imageKey: null, course: 'starters', stationId: null, stationName: 'Kök',
}

function tab(): Tab {
  return {
    tabId: 'a'.repeat(32), status: 'open', tableId: 't5', tableLabel: '5', covers: 4, guestName: 'Åsa', reservationId: null,
    items: [{ itemId: 'i1', menuItemId: 'm1', name: 'Toast', quantity: 2, options: [], course: 'starters', stationId: 'kok',
      stationName: 'Kök', state: 'sent', round: 1, addedAt: '2026-11-19T18:00:00Z', addedByName: 'Anna' }],
    rounds: [], openedAt: '2026-11-19T18:00:00Z', openedByName: 'Anna', version: 1, updatedAt: '2026-11-19T18:00:00Z',
  } as unknown as Tab
}

describe('Bord och beställning som Booqy-support', () => {
  it('hides prices, totals and closing on the table board', () => {
    const noop = () => {}
    const { unmount } = render(<TabCard tab={tab()} now={Date.parse('2026-11-19T18:40:00Z')} onOpen={noop} onAdd={noop} onFire={noop} onClose={noop} />)
    // Everything is sent: for staff the next step would be Betald.
    expect(screen.queryByRole('button', { name: /Stäng|Betald/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Att slå in')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/NaN|undefined|\bkr\b/)
    unmount()
    render(<TabDetail tab={tab()} now={Date.parse('2026-11-19T18:40:00Z')} onDismiss={noop} onAdd={noop} onFire={noop} onVoid={noop} onMove={noop} onClose={noop} onRedispatch={noop} />)
    fireEvent.click(screen.getByRole('button', { name: /^Mer/ }))
    expect(screen.getByRole('button', { name: 'Flytta' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Stäng$|Betald/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Att slå in')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/NaN|undefined|\bkr\b/)
  })

  it('hides prices in the order taking screens', () => {
    const noop = () => {}
    render(
      <>
        <DishTile item={dish} count={0} station={undefined} onAdd={noop} onRemoveOne={noop} onEdit={noop} />
        <OrderSummary lines={[{ key: 'k', menuItemId: 'm1', name: 'Toast', unitPrice: 14500, quantity: 1, options: [], note: '', allergy: false, course: 'starters', stationId: 'kok', stationName: 'Kök' } as never]}
          hold={{ drinks: false, starters: false, mains: false, desserts: false } as never} onHold={noop} onQuantity={noop} onEdit={noop} tab={null} footer={<SendPreview lines={[]} hold={{} as never} menu={null} />} />
        <SendBar count={2} total={29000} open={false} onToggle={noop} send={null} label="Beställning" />
      </>,
    )
    expect(screen.getByRole('button', { name: 'Toast Skagen' })).toBeInTheDocument()
    expect(screen.queryByText('Att slå in')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\bkr\b/)
    expect(screen.getByText(/2 rätter/)).toBeInTheDocument()
  })
})
