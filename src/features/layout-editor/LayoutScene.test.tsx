import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutScene } from './LayoutScene'
import type { TableView } from './FloorTabs'
import type { Floor, TableElement } from './data'

const table = (id: string, x: number, seats: number, shape: 'square' | 'round' = 'square'): TableElement => ({
  id, label: `T${id}`, shape, seats, zone: 'Mitten', x, y: 0, rotation: 0, w: 70, h: 50,
})

const FLOOR: Floor = {
  id: 'f1',
  name: 'Entréplan',
  grounds: [{ id: 'g1', x: -300, y: -200, w: 600, h: 400 }],
  walls: [
    { id: 'w1', dir: 'h', x: -300, y: -200, length: 600 },
    { id: 'w2', dir: 'h', x: -300, y: 200, length: 600 },
  ],
  openings: [{ id: 'o1', kind: 'entrance', wallId: 'w2', offset: 100, length: 120 }],
  tables: [table('1', -150, 4), table('2', 0, 2, 'round'), table('3', 150, 6)],
}

const states: Record<string, TableView['state']> = { '1': 'free', '2': 'small', '3': 'full' }

function view(onPick: (id: string) => void, selected = '') {
  return (t: TableElement): TableView => {
    const state = states[t.id]
    const off = state !== 'free'
    return {
      state,
      selected: t.id === selected,
      extra: t.id === '1' ? ' is-focus is-linked' : '',
      focusable: !off,
      disabled: off,
      name: `Bord ${t.id}, ${t.seats} pl, ${state}`,
      onPick: () => {
        if (!off) onPick(t.id)
      },
    }
  }
}

beforeEach(() => window.localStorage.removeItem('booqy-floor-view'))

describe('LayoutScene', () => {
  it('draws the floor like Layout: grounds, walls, an opening, tables with chairs and labels', () => {
    const { container } = render(<LayoutScene floor={FLOOR} view={view(() => {})} />)
    expect(screen.getByRole('group', { name: 'Bord på Entréplan' })).toBeInTheDocument()
    expect(container.querySelectorAll('.ground')).toHaveLength(1)
    expect(container.querySelectorAll('.seg.wall')).toHaveLength(2)
    expect(container.querySelectorAll('.seg.entrance')).toHaveLength(1)
    expect(container.querySelectorAll('.table-el')).toHaveLength(3)
    // one chair per seat, number and seats on the top
    expect(container.querySelectorAll('.table-el')[0].querySelectorAll('.table-seat')).toHaveLength(4)
    expect(container.querySelector('.table-el .table-label')?.textContent).toBe('T1')
    expect(container.querySelector('.table-el .table-seats')?.textContent).toBe('P4')
    expect(container.querySelector('.table-el.round')).not.toBeNull()
  })

  it('only a free table can be picked; small and full are aria-disabled, with a stop badge', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn()
    render(<LayoutScene floor={FLOOR} view={view(onPick)} />)
    const free = screen.getByRole('button', { name: /^Bord 1,/ })
    const small = screen.getByRole('button', { name: /^Bord 2,/ })
    const full = screen.getByRole('button', { name: /^Bord 3,/ })
    expect(free).not.toHaveAttribute('aria-disabled')
    expect(free).toHaveAttribute('tabindex', '0')
    expect(free).toHaveClass('is-free', 'is-focus', 'is-linked')
    for (const el of [small, full]) {
      expect(el).toHaveAttribute('aria-disabled', 'true')
      expect(el).toHaveAttribute('tabindex', '-1')
      expect(el).toHaveClass('is-blocked')
      expect(el.querySelector('.scene-stop')).not.toBeNull()
      await user.click(el)
      fireEvent.keyDown(el, { key: 'Enter' })
    }
    expect(small).toHaveClass('is-small')
    expect(full).toHaveClass('is-full')
    expect(onPick).not.toHaveBeenCalled()
    await user.click(free)
    fireEvent.keyDown(free, { key: ' ' })
    expect(onPick).toHaveBeenCalledTimes(2)
  })

  it('marks the selected table', () => {
    render(<LayoutScene floor={FLOOR} view={view(() => {}, '1')} />)
    const first = screen.getByRole('button', { name: /^Bord 1,/ })
    expect(first).toHaveAttribute('aria-pressed', 'true')
    expect(first).toHaveClass('selected')
  })

  it('has a 2D/3D switch (3D first) and remembers the choice on this device', async () => {
    const user = userEvent.setup()
    const { container, unmount } = render(<LayoutScene floor={FLOOR} view={view(() => {})} />)
    const world = () => container.querySelector<HTMLElement>('.floor-world')!
    expect(screen.getByRole('button', { name: '3D' })).toHaveAttribute('aria-pressed', 'true')
    expect(world().style.getPropertyValue('--tilt')).toBe('55deg')
    await user.click(screen.getByRole('button', { name: '2D' }))
    expect(world().style.getPropertyValue('--tilt')).toBe('0deg')
    expect(window.localStorage.getItem('booqy-floor-view')).toBe('2d')
    unmount()
    const again = render(<LayoutScene floor={FLOOR} view={view(() => {})} />)
    expect(screen.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true')
    expect(again.container.querySelector<HTMLElement>('.floor-world')!.style.getPropertyValue('--tilt')).toBe('0deg')
    await user.click(screen.getByRole('button', { name: '3D' }))
    expect(window.localStorage.getItem('booqy-floor-view')).toBe('3d')
  })

  it('works when storage is blocked', async () => {
    const user = userEvent.setup()
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      render(<LayoutScene floor={FLOOR} view={view(() => {})} />)
      await user.click(screen.getByRole('button', { name: '2D' }))
      expect(screen.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true')
    } finally {
      get.mockRestore()
      set.mockRestore()
    }
  })

  it('lowers the walls that face the camera in 3D and never in 2D', async () => {
    const user = userEvent.setup()
    const { container } = render(<LayoutScene floor={FLOOR} view={view(() => {})} />)
    // The south wall stands between the camera and the room.
    expect(container.querySelectorAll('.seg.wall.lowered')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: '2D' }))
    expect(container.querySelectorAll('.seg.lowered')).toHaveLength(0)
  })

  it('draws an empty floor without crashing', () => {
    render(<LayoutScene floor={{ id: 'f', name: 'Tom', grounds: [], walls: [], openings: [], tables: [] }} view={view(() => {})} />)
    expect(screen.getByRole('group', { name: 'Bord på Tom' })).toBeInTheDocument()
  })
})
