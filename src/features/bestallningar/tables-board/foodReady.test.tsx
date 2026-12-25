import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { pollVersion, TAB_POLL_MS } from '../table-order/tableOrderApi'
import type { Tab, TabItem } from '../table-order/types'
import { TabCard } from './TabCard'
import { readyCourses } from './tabState'

const item = (extra: Partial<TabItem>): TabItem => ({
  itemId: 'i1', menuItemId: 'm1', name: 'Oxfilé', unitPrice: 32500, quantity: 2, options: [], course: 'mains',
  stationId: 'kok', stationName: 'Kök', state: 'sent', round: 1, addedAt: '2026-11-19T18:00:00Z', addedByName: 'Anna', ...extra,
})

function tab(ticket: { readyAt?: string; servedAt?: string }, extra: TabItem[] = []): Tab {
  return {
    tabId: 't1', status: 'open', tableId: 'b3', tableLabel: '3', covers: 2, guestName: null, reservationId: null,
    items: [item({}), ...extra], referenceTotal: 0, openedAt: new Date().toISOString(), openedByName: 'Anna', version: 1, updatedAt: '',
    rounds: [{
      round: 1, kind: 'order', at: '', byName: 'Anna', courses: ['mains'], itemIds: ['i1'], dispatched: true, stations: [], sourceId: 't1r1',
      tickets: [{ stationId: 'kok', stationName: 'Kök', status: 'ready', ...ticket }],
    }],
  }
}

const card = (t: Tab, onServe = vi.fn()) =>
  render(<TabCard tab={t} now={Date.now()} onOpen={vi.fn()} onAdd={vi.fn()} onFire={vi.fn()} onClose={vi.fn()} onServe={onServe} />)

describe('food ready', () => {
  it('is ready until served; a server without readyAt never says so', () => {
    expect(readyCourses(tab({ readyAt: '2026-11-19T18:10:00Z' }))).toEqual(['mains'])
    expect(readyCourses(tab({ readyAt: '2026-11-19T18:10:00Z', servedAt: '2026-11-19T18:11:00Z' }))).toEqual([])
    expect(readyCourses(tab({}))).toEqual([])
  })

  it('Serverad is filled with nothing waiting', async () => {
    const onServe = vi.fn()
    card(tab({ readyAt: '2026-11-19T18:10:00Z' }), onServe)
    expect(screen.getByText('Varmrätt klar')).toBeInTheDocument()
    const served = screen.getByRole('button', { name: 'Varmrätt serverad' })
    expect(served).toHaveClass('primary')
    await userEvent.setup().click(served)
    expect(onServe).toHaveBeenCalledWith(expect.anything(), 'mains')
  })

  it('a held course keeps Skicka as the filled one', () => {
    card(tab({ readyAt: '2026-11-19T18:10:00Z' }, [item({ itemId: 'i2', course: 'desserts', state: 'held', round: undefined })]))
    expect(screen.getByRole('button', { name: 'Varmrätt serverad' })).toHaveClass('outline')
    expect(screen.getByRole('button', { name: /Skicka efterrätt/ })).toHaveClass('primary')
  })

  it('fills only one Serverad when two courses are ready', () => {
    const t = tab({ readyAt: '2026-11-19T18:10:00Z' }, [item({ itemId: 'i2', course: 'starters' })])
    card(t)
    expect(screen.getByRole('button', { name: 'Förrätt serverad' })).toHaveClass('primary')
    expect(screen.getByRole('button', { name: 'Varmrätt serverad' })).toHaveClass('outline')
  })

  it('loads the whole list at every poll while something is cooking', () => {
    const cooking = tab({})
    cooking.rounds[0]!.tickets![0]!.status = 'preparing'
    const now = 100_000
    expect(pollVersion(4, [cooking], now - TAB_POLL_MS, now)).toBeUndefined()
  })
})
