import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TablePicker } from './TablePicker'
import { listTabs } from './tableOrderApi'
import { mockFloors, resetMockStore } from './tableOrderMock'
import type { TabsResponse } from './types'

async function data(): Promise<TabsResponse> {
  const res = await listTabs('mock')
  if ('unchanged' in res) throw new Error('unexpected')
  return res
}

beforeEach(() => resetMockStore())

describe('TablePicker', () => {
  it('lists the tables per floor with guest and state, and filters by guest', async () => {
    const { tables, tabs } = await data()
    const onPick = vi.fn()
    render(<TablePicker tables={tables} tabs={tabs} floors={mockFloors()} now={Date.now()} view="lista" onView={() => {}} onPick={onPick} />)
    expect(screen.getByRole('heading', { name: 'Matsal' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Uteservering' })).toBeInTheDocument()
    const bord3 = screen.getByRole('button', { name: /^Bord 3/ })
    expect(bord3).toHaveTextContent('Åsa Öberg')
    expect(bord3).toHaveTextContent('Har beställt')
    expect(screen.getByRole('button', { name: /^Bord 4/ })).toHaveTextContent('Redo att beställa')
    // booked but not here, and free: shown, never pickable
    expect(screen.getByRole('button', { name: /^Bord 7/ })).toHaveTextContent('Bokad, ej här')
    expect(screen.getByRole('button', { name: /^Bord 7/ })).toBeDisabled()
    for (const free of screen.getAllByRole('button', { name: /Ledigt bord$/ })) expect(free).toBeDisabled()
    await userEvent.type(screen.getByRole('searchbox'), 'maja')
    expect(screen.queryByRole('button', { name: /^Bord 3/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Bord 10/ }))
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ label: '10', tabId: expect.any(String) }))
  })

  it('draws the floor plan with each table state and switches floors', async () => {
    const { tables, tabs } = await data()
    const onPick = vi.fn()
    render(<TablePicker tables={tables} tabs={tabs} floors={mockFloors()} now={Date.now()} view="karta" onView={() => {}} onPick={onPick} />)
    const map = screen.getByRole('group', { name: 'Välj bord, Matsal' })
    expect(within(map).getByRole('button', { name: /^Bord 3, Har beställt, Åsa Öberg, 4 pers/ })).toBeInTheDocument()
    expect(within(map).getByRole('button', { name: /^Bord 1, Ledigt bord/ })).toBeDisabled()
    expect(within(map).getByRole('button', { name: /^Bord 7, Bokad, ej här, Johan Lind/ })).toBeDisabled()
    await userEvent.click(within(map).getByRole('button', { name: /^Bord 7,/ }))
    expect(onPick).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Förklaring: Förklaring' }))
    expect(within(screen.getByRole('list', { name: 'Förklaring' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['Klar att servera', 'Redo att beställa', 'Har beställt', 'Bokad, ej här', 'Ledigt bord'])
    await userEvent.click(within(map).getByRole('button', { name: /^Bord 4, Redo att beställa, Anna Berg/ }))
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ label: '4' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Uteservering' }))
    expect(screen.getByRole('button', { name: /^Bord 13, Bokad, ej här, Sara Ek/ })).toBeDisabled()
  })

  it('jumps to a table from the keypad', async () => {
    const { tables, tabs } = await data()
    const onPick = vi.fn()
    render(<TablePicker tables={tables} tabs={tabs} floors={[]} now={Date.now()} view="karta" onView={() => {}} onPick={onPick} />)
    // no geometry: the list is shown and there is no Karta toggle
    expect(screen.queryByRole('tab', { name: 'Karta' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Skriv bordsnummer' }))
    await userEvent.click(screen.getByRole('button', { name: '9' }))
    await userEvent.click(screen.getByRole('button', { name: '9' }))
    await userEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(await screen.findByText('Bord 99 finns inte. Kolla numret.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Radera en siffra' }))
    await userEvent.click(screen.getByRole('button', { name: 'Radera en siffra' }))
    await userEvent.click(screen.getByRole('button', { name: '7' }))
    await userEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.getByText('Bord 7: Johan har inte kommit. Markera Anlänt i Bokningar.')).toBeInTheDocument()
    expect(onPick).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Radera en siffra' }))
    await userEvent.click(screen.getByRole('button', { name: '4' }))
    await userEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ label: '4' }))
  })
})

describe('flat map', () => {
  it('keeps every table at least 52 px and remembers 2D or 3D on the device', async () => {
    const { tables, tabs } = await data()
    const props = { tables, tabs, floors: mockFloors(), now: Date.now(), view: 'karta' as const, onView: () => {}, onPick: () => {} }
    const first = render(<TablePicker {...props} />)
    await userEvent.click(screen.getByRole('button', { name: '2D' }))
    for (const t of within(screen.getByRole('group', { name: 'Välj bord, Matsal' })).getAllByRole('button')) {
      expect(parseFloat(t.style.width)).toBeGreaterThanOrEqual(52)
      expect(parseFloat(t.style.height)).toBeGreaterThanOrEqual(52)
    }
    first.unmount()
    render(<TablePicker {...props} />)
    expect(screen.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('drawnSize', () => {
  it('never draws a table smaller than its text needs, with air inside', async () => {
    const { drawnSize } = await import('./FloorMap')
    const tiny = drawnSize({ w: 40, h: 40, shape: 'square', rotation: 0 }, 0.3)
    expect(tiny.w).toBeGreaterThanOrEqual(64)
    expect(tiny.h).toBeGreaterThanOrEqual(56)
    expect(tiny.textW).toBeLessThanOrEqual(tiny.w - 16)
    const round = drawnSize({ w: 40, h: 40, shape: 'round', rotation: 0 }, 0.3)
    expect(round.w).toBeGreaterThanOrEqual(68)
    expect(round.textW).toBeGreaterThan(30)
    const turned = drawnSize({ w: 200, h: 80, shape: 'square', rotation: 90 }, 1)
    expect(turned.boxW).toBeCloseTo(80)
    expect(turned.boxH).toBeCloseTo(200)
    expect(turned.textW).toBe(60)
  })
})
