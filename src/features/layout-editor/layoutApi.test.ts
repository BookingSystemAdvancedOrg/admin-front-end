import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { errorText } from '../../shared/errors'
import * as api from '../../shared/api'
import {
  LEGACY_FLOOR_ID,
  UNITS_PER_METER,
  BookingsOnRemovedTablesError,
  CANCEL_NEW_TABLES_TEXT,
  MOVE_NEW_TABLES_TEXT,
  PendingSwitchError,
  TooEarlyError,
  activateLayoutVersion,
  archiveLayoutVersion,
  cancelPendingLayoutActivation,
  diffLayout,
  listLayoutElements,
  listLayoutVersions,
  publishLayout,
  reschedulePendingLayoutActivation,
  saveLayout,
  toApiElements,
  toApiLayout,
  toFloorElements,
  toFloors,
} from './layoutApi'
import type { LayoutElement } from './layoutApi'
import type { Floor } from './data'

vi.mock('../../shared/api', async () => {
  const actual =
    await vi.importActual<typeof import('../../shared/api')>('../../shared/api')
  return { ...actual, apiFetch: vi.fn() }
})

const mockedApiFetch = vi.mocked(api.apiFetch)

function element(over: Partial<LayoutElement>): LayoutElement {
  return {
    elementId: 'el-1',
    type: 'wall',
    x: 0,
    y: 0,
    z: 0,
    width: 1,
    height: 1.8,
    depth: 0.2,
    rotationY: 0,
    updatedBy: 'sub-1',
    updatedAt: '2026-08-31T10:00:00Z',
    ...over,
  }
}

const floor: Floor = {
  id: 'floor-1',
  name: 'Våning 1',
  grounds: [{ id: 'g1', x: -100, y: -100, w: 200, h: 200 }],
  walls: [
    { id: 'w-n', dir: 'h', x: -100, y: -100, length: 200 },
    { id: 'w-w', dir: 'v', x: -100, y: -100, length: 200 },
  ],
  openings: [
    { id: 'o-1', kind: 'window', wallId: 'w-n', offset: 40, length: 60 },
  ],
  tables: [
    {
      id: 't1',
      label: 'T1',
      shape: 'square',
      seats: 4,
      zone: 'Mitten',
      x: 50,
      y: 20,
      rotation: 90,
      // Fyrsitsigt fyrkantsbord: defaultTableSize('square', 4) -> 68x45
      // enheter -> 1.36 x 0.90 m (se testet nedan).
      w: 68,
      h: 45,
    },
  ],
}

beforeEach(() => {
  mockedApiFetch.mockReset()
})

describe('editor -> API mapping', () => {
  it('places a horizontal wall by its centre, not its start point', () => {
    const wall = toApiElements(floor).get('w-n')
    expect(wall).toMatchObject({ type: 'wall', rotationY: 0 })
    // Start -100, längd 200 -> mittpunkt 0 i editorenheter.
    expect(wall?.x).toBe(0)
    expect(wall?.z).toBe(-100 / UNITS_PER_METER)
    expect(wall?.width).toBe(200 / UNITS_PER_METER)
  })

  it('marks a vertical wall with rotationY 90 and offsets along z', () => {
    const wall = toApiElements(floor).get('w-w')
    expect(wall).toMatchObject({ rotationY: 90 })
    expect(wall?.x).toBe(-100 / UNITS_PER_METER)
    expect(wall?.z).toBe(0)
  })

  it('positions an opening at its absolute point on the wall', () => {
    const opening = toApiElements(floor).get('o-1')
    // Vägg startar på -100, öppningen 40 in med längd 60 -> mitt på -30.
    expect(opening).toMatchObject({ type: 'window', wallId: 'w-n' })
    expect(opening?.x).toBe(-30 / UNITS_PER_METER)
    expect(opening?.width).toBe(60 / UNITS_PER_METER)
  })

  it('maps a table to the spec example dimensions', () => {
    const table = toApiElements(floor).get('t1')
    // Fyrsitsigt fyrkantsbord: 68x45 enheter -> 1.36 x 0.90 m.
    expect(table).toMatchObject({
      type: 'table',
      shape: 'rect',
      seats: 4,
      zone: 'Mitten',
      height: 0.75,
      rotationY: 90,
    })
    expect(table?.width).toBe(1.36)
    expect(table?.depth).toBe(0.9)
  })

  it('includes grounds as real floorArea elements and never writes a cashRegister', () => {
    const els = toApiElements(floor)
    expect([...els.keys()]).toEqual(['g1', 'w-n', 'w-w', 'o-1', 't1'])
    expect(els.get('g1')).toMatchObject({ type: 'floorArea' })
    expect([...els.values()].some((e) => e.type === 'cashRegister')).toBe(false)
  })

  it('centres a floorArea on the ground rect, which is stored as a corner', () => {
    // g1: hörn (-100,-100), 200x200 -> mittpunkt (0,0) i editorenheter.
    const ground = toApiElements(floor).get('g1')
    expect(ground?.x).toBe(0)
    expect(ground?.z).toBe(0)
    expect(ground?.width).toBe(4)
    expect(ground?.depth).toBe(4)
  })

  it('tags a door element with its entrance/kitchen kind, never a window', () => {
    const kitchenFloor: Floor = {
      ...floor,
      openings: [
        { id: 'o-2', kind: 'kitchen', wallId: 'w-n', offset: 0, length: 60 },
      ],
    }
    expect(toApiElements(kitchenFloor).get('o-2')).toMatchObject({
      type: 'door',
      kind: 'kitchen',
    })
    expect(toApiElements(floor).get('o-1')).not.toHaveProperty('kind')
  })

  it('skips zero-length walls the API would reject as dimension <= 0', () => {
    const degenerate: Floor = {
      ...floor,
      walls: [{ id: 'w-0', dir: 'h', x: 0, y: 0, length: 0 }],
      openings: [],
    }
    expect(toApiElements(degenerate).has('w-0')).toBe(false)
  })

  it('drops an opening whose wall is gone rather than misplacing it', () => {
    const orphaned: Floor = { ...floor, walls: [], openings: floor.openings }
    expect(toApiElements(orphaned).has('o-1')).toBe(false)
  })
})

describe('API -> editor mapping', () => {
  it('round-trips walls, openings and tables back to the same geometry', () => {
    const desired = toApiElements(floor)
    const stored: LayoutElement[] = [...desired].map(([id, el]) =>
      element({ ...el, elementId: id }),
    )

    const back = toFloorElements(stored)
    expect(back.walls).toEqual(floor.walls)
    expect(back.grounds).toEqual(floor.grounds)
    expect(back.openings[0]).toMatchObject({
      wallId: 'w-n',
      offset: 40,
      length: 60,
    })
    expect(back.tables[0]).toMatchObject({
      shape: 'square',
      seats: 4,
      zone: 'Mitten',
      x: 50,
      y: 20,
      rotation: 90,
      // Manuellt satt storlek (t.ex. via resize-handtagen) ska också
      // rundtripa - inte bara härledas om ur seats vid varje inläsning.
      w: 68,
      h: 45,
    })
  })

  it('relabels tables by list order, since the API has no label field', () => {
    const tables = toFloorElements([
      element({ elementId: 'a', type: 'table', shape: 'round', seats: 2, zone: 'Bar' }),
      element({ elementId: 'b', type: 'table', shape: 'rect', seats: 4, zone: 'Bar' }),
    ]).tables
    expect(tables.map((t) => t.label)).toEqual(['T1', 'T2'])
  })

  it('reads a door\'s entrance/kitchen kind straight from the API element', () => {
    const { openings } = toFloorElements([
      element({ elementId: 'w1', type: 'wall', width: 4 }),
      element({ elementId: 'd1', type: 'door', width: 1, wallId: 'w1', kind: 'kitchen' }),
    ])
    expect(openings[0].kind).toBe('kitchen')
  })

  it('defaults a legacy door without `kind` to entrance', () => {
    const { openings } = toFloorElements([
      element({ elementId: 'w1', type: 'wall', width: 4 }),
      element({ elementId: 'd1', type: 'door', width: 1, wallId: 'w1' }),
    ])
    expect(openings[0].kind).toBe('entrance')
  })

  it('ignores an opening whose wall is missing from the response', () => {
    const { openings } = toFloorElements([
      element({ elementId: 'd1', type: 'door', wallId: 'gone' }),
    ])
    expect(openings).toEqual([])
  })
})

describe('diffLayout', () => {
  it('creates elements that have no server counterpart', () => {
    const diff = diffLayout(toApiElements(floor), [])
    // 1 markyta + 2 väggar + 1 öppning + 1 bord.
    expect(diff.created).toHaveLength(5)
    expect(diff.updated).toEqual([])
    expect(diff.deleted).toEqual([])
  })

  it('reports no work when local and server agree', () => {
    const desired = toApiElements(floor)
    const stored = [...desired].map(([id, el]) => element({ ...el, elementId: id }))
    const diff = diffLayout(desired, stored)
    expect(diff).toEqual({ created: [], updated: [], deleted: [] })
  })

  it('sends only the fields that changed, never the immutable type', () => {
    const desired = toApiElements(floor)
    const stored = [...desired].map(([id, el]) => element({ ...el, elementId: id }))
    const moved = new Map(desired)
    moved.set('t1', { ...desired.get('t1')!, x: 9 })

    const diff = diffLayout(moved, stored)
    expect(diff.updated).toEqual([['t1', { x: 9 }]])
    expect(diff.updated[0][1]).not.toHaveProperty('type')
  })

  it('deletes server elements the editor no longer has', () => {
    const diff = diffLayout(new Map(), [element({ elementId: 'orphan' })])
    expect(diff.deleted).toEqual(['orphan'])
  })

  it('replaces an element whose type changed, since type is immutable', () => {
    const desired = toApiElements(floor)
    const stored = [element({ elementId: 'w-n', type: 'table' })]
    const diff = diffLayout(desired, stored)
    expect(diff.deleted).toContain('w-n')
    expect(diff.created.map(([id]) => id)).toContain('w-n')
  })
})

describe('floors: editor -> API', () => {
  it('emits one floor element per floor, levelled by list order, and stamps children with floorId', () => {
    const upper: Floor = {
      ...floor,
      id: 'floor-2',
      name: 'Plan 2',
      grounds: [],
      walls: [{ id: 'w-up', dir: 'h', x: 0, y: 0, length: 100 }],
      openings: [],
      tables: [],
    }
    const out = toApiLayout([floor, upper])
    expect(out.get('floor-1')).toMatchObject({ type: 'floor', name: 'Våning 1', level: 0 })
    expect(out.get('floor-2')).toMatchObject({ type: 'floor', name: 'Plan 2', level: 1 })
    expect(out.get('w-n')).toMatchObject({ type: 'wall', floorId: 'floor-1' })
    expect(out.get('t1')).toMatchObject({ type: 'table', floorId: 'floor-1' })
    expect(out.get('w-up')).toMatchObject({ type: 'wall', floorId: 'floor-2' })
  })

  it('leaves floorId out of a flat (legacy) mapping', () => {
    for (const el of toApiElements(floor).values()) {
      expect(el).not.toHaveProperty('floorId')
    }
  })
})

describe('floors: API -> editor', () => {
  const groundFloor = element({ elementId: 'f-ground', type: 'floor', name: 'Entréplan', level: 0 })
  const upperFloor = element({ elementId: 'f-upper', type: 'floor', name: 'Plan 2', level: 1 })

  it('groups elements onto their floors, ordered by level', () => {
    const floors = toFloors([
      upperFloor,
      element({ elementId: 'w-up', type: 'wall', floorId: 'f-upper' }),
      groundFloor,
      element({ elementId: 't-ground', type: 'table', floorId: 'f-ground', seats: 2 }),
    ])
    expect(floors.map((f) => [f.id, f.name])).toEqual([
      ['f-ground', 'Entréplan'],
      ['f-upper', 'Plan 2'],
    ])
    expect(floors[0].tables.map((t) => t.id)).toEqual(['t-ground'])
    expect(floors[0].walls).toEqual([])
    expect(floors[1].walls.map((w) => w.id)).toEqual(['w-up'])
  })

  it('numbers tables across all floors by level, as the guest site and Bokningar do', () => {
    const floors = toFloors([
      upperFloor,
      element({ elementId: 't-up', type: 'table', floorId: 'f-upper', seats: 2 }),
      groundFloor,
      element({ elementId: 't-g1', type: 'table', floorId: 'f-ground', seats: 2 }),
      element({ elementId: 't-g2', type: 'table', floorId: 'f-ground', seats: 4 }),
    ])
    expect(floors[0].tables.map((t) => t.label)).toEqual(['T1', 'T2'])
    // Första bordet på våning 2 är bord 3, inte bord 1.
    expect(floors[1].tables.map((t) => t.label)).toEqual(['T3'])
  })

  it("keeps a table's own label and still counts it", () => {
    const floors = toFloors([
      groundFloor,
      element({ elementId: 't-1', type: 'table', floorId: 'f-ground', seats: 2, label: ' Bar ' }),
      element({ elementId: 't-2', type: 'table', floorId: 'f-ground', seats: 2 }),
    ])
    expect(floors[0].tables.map((t) => t.label)).toEqual(['Bar', 'T2'])
  })

  it('parks elements with no or an unknown floor on the first floor', () => {
    const floors = toFloors([
      groundFloor,
      upperFloor,
      element({ elementId: 'w-orphan', type: 'wall' }),
      element({ elementId: 'w-dangling', type: 'wall', floorId: 'f-deleted' }),
    ])
    expect(floors[0].walls.map((w) => w.id)).toEqual(['w-orphan', 'w-dangling'])
    expect(floors[1].walls).toEqual([])
  })

  it('reads a flat legacy layout as a single floor and drops an old cashRegister', () => {
    const stored: LayoutElement[] = [
      element({ elementId: 'w-1', type: 'wall' }),
      element({ elementId: 'g-1', type: 'floorArea', width: 2, depth: 2 }),
      element({ elementId: 'fx-1', type: 'cashRegister', width: 2, depth: 0.7, label: 'Kassa' }),
    ]
    const floors = toFloors(stored)
    expect(floors).toHaveLength(1)
    expect(floors[0].id).toBe(LEGACY_FLOOR_ID)
    expect(floors[0].walls.map((w) => w.id)).toEqual(['w-1'])
    expect(floors[0].grounds.map((g) => g.id)).toEqual(['g-1'])
    expect(floors[0]).not.toHaveProperty('fixtures')
    expect(JSON.stringify(floors)).not.toContain('fx-1')
  })

  it('deletes an old cashRegister on the server at the next save', () => {
    const legacy = element({ elementId: 'fx-1', type: 'cashRegister', width: 2, depth: 0.7, label: 'Kassa' })
    const floors = toFloors([element({ elementId: 'w-1', type: 'wall' }), legacy])
    const diff = diffLayout(toApiElements(floors[0]), [
      element({ elementId: 'w-1', type: 'wall' }),
      legacy,
    ])
    expect(diff.deleted).toEqual(['fx-1'])
    expect(diff.created.some(([, el]) => el.type === 'cashRegister')).toBe(false)
  })

  it('assigns grounds to the floor their floorId points at and drops cashRegisters', () => {
    const floors = toFloors([
      groundFloor,
      upperFloor,
      element({ elementId: 'g-ground', type: 'floorArea', floorId: 'f-ground', width: 2, depth: 2 }),
      element({
        elementId: 'fx-upper',
        type: 'cashRegister',
        floorId: 'f-upper',
        width: 2,
        depth: 0.7,
        label: 'Kassa',
      }),
    ])
    expect(floors[0].grounds.map((g) => g.id)).toEqual(['g-ground'])
    expect(floors[1].grounds).toEqual([])
    expect(JSON.stringify(floors)).not.toContain('fx-upper')
  })
})

describe('saveLayout', () => {
  // Testerna här handlar om skapandeordning (våning -> vägg -> resten), inte
  // markytor - de nollställs för att inte krocka på delade lokala id:n
  // med `floor`-fixturen och för att hålla de mockade anropssekvenserna korta.
  const fresh: Floor = {
    ...floor,
    grounds: [],
    walls: [{ id: 'local-wall', dir: 'h', x: 0, y: 0, length: 100 }],
    openings: [
      { id: 'local-op', kind: 'window', wallId: 'local-wall', offset: 0, length: 20 },
    ],
    tables: [],
  }

  it('creates the floor first, then walls, then openings - each rewritten to served ids', async () => {
    mockedApiFetch
      .mockResolvedValueOnce({ items: [] }) // listan innan
      .mockResolvedValueOnce(element({ elementId: 'server-floor', type: 'floor' }))
      .mockResolvedValueOnce(element({ elementId: 'server-wall', type: 'wall' }))
      .mockResolvedValueOnce(element({ elementId: 'server-op', type: 'window' }))
      .mockResolvedValueOnce({ items: [] }) // listan efter

    const result = await saveLayout('loc-1', [fresh], [])

    const bodies = mockedApiFetch.mock.calls.map((c) =>
      c[1]?.body ? JSON.parse(String(c[1].body)) : null,
    )
    expect(bodies[1]).toMatchObject({ type: 'floor', name: 'Våning 1', level: 0 })
    expect(bodies[2]).toMatchObject({ type: 'wall', floorId: 'server-floor' })
    expect(bodies[3]).toMatchObject({
      type: 'window',
      wallId: 'server-wall',
      floorId: 'server-floor',
    })
    expect(result.idMap.get('floor-1')).toBe('server-floor')
  })

  it('migrates a legacy flat draft: existing elements get the new floor id via update', async () => {
    const existing: Floor = {
      ...floor,
      grounds: [],
      walls: [{ id: 'old-wall', dir: 'h', x: 0, y: 0, length: 100 }],
      openings: [],
      tables: [],
    }
    mockedApiFetch
      .mockResolvedValueOnce({
        items: [
          element({ elementId: 'old-wall', type: 'wall', x: 1, z: 0, width: 2, rotationY: 0 }),
        ],
      })
      .mockResolvedValueOnce(element({ elementId: 'server-floor', type: 'floor' }))
      .mockResolvedValueOnce(element({ elementId: 'old-wall', type: 'wall' }))
      .mockResolvedValueOnce({ items: [] })

    await saveLayout('loc-1', [existing], [element({ elementId: 'old-wall', type: 'wall', x: 1, z: 0, width: 2, rotationY: 0 })])

    const updateCall = mockedApiFetch.mock.calls[2]
    expect(updateCall[0]).toBe('/locations/loc-1/layout-elements/items/old-wall')
    expect(updateCall[1]?.method).toBe('PUT')
    expect(JSON.parse(String(updateCall[1]?.body))).toMatchObject({
      floorId: 'server-floor',
    })
  })

  it('points what still stands on a recreated floor to its new id', async () => {
    // Våningen togs bort i en avbruten sparning; bordet på den hann inte tas bort.
    const table = element({ elementId: 't1', type: 'table', floorId: 'gone' })
    const [upper] = toFloors([element({ elementId: 'gone', type: 'floor', name: 'Över', level: 0 }), table])
    mockedApiFetch
      .mockResolvedValueOnce({ items: [table] })
      .mockResolvedValueOnce(element({ elementId: 'server-floor', type: 'floor' }))
      .mockResolvedValueOnce({ ...table, floorId: 'server-floor' })
      .mockResolvedValueOnce({ items: [] })
    await saveLayout('loc-1', [upper], [table])
    const [path, init] = mockedApiFetch.mock.calls[2]
    expect([init?.method, path]).toEqual(['PUT', '/locations/loc-1/layout-elements/items/t1'])
    expect(JSON.parse(String(init?.body))).toMatchObject({ floorId: 'server-floor' })
  })

  it('never retries flat on a 400: the error surfaces and nothing else is deleted', async () => {
    mockedApiFetch
      .mockResolvedValueOnce({ items: [] })
      .mockRejectedValueOnce(new ApiError(400, 'bad floor name'))
    await expect(saveLayout('loc-1', [fresh], [])).rejects.toThrow(/Layouten sparades inte/)
    expect(mockedApiFetch).toHaveBeenCalledTimes(2)
  })

  it('surfaces a permission error on the floor as is', async () => {
    mockedApiFetch
      .mockResolvedValueOnce({ items: [] })
      .mockRejectedValueOnce(new ApiError(403, 'forbidden'))
    await expect(saveLayout('loc-1', [fresh], [])).rejects.toThrow(/får inte ändra layouten/)
  })

  it('uses the location-scoped layout path', async () => {
    mockedApiFetch.mockResolvedValue({ items: [] })
    await listLayoutElements('loc 1')
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/locations/loc%201/layout-elements/items',
    )
  })
})

describe('publishing', () => {
  it('POSTs to layout/publish with no body - the API numbers the version', async () => {
    mockedApiFetch.mockResolvedValue({ version: 1, label: 'Version 1', elements: [] })
    const snapshot = await publishLayout('loc-1')
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/locations/loc-1/layout/publish',
      { method: 'POST' },
    )
    expect(snapshot.version).toBe(1)
  })

  it('lists versions newest first, unwrapping the items envelope', async () => {
    mockedApiFetch.mockResolvedValue({
      items: [
        { version: 2, label: 'Version 2', elements: [] },
        { version: 1, label: 'Version 1', elements: [] },
      ],
    })
    const versions = await listLayoutVersions('loc-1')
    expect(versions.map((v) => v.version)).toEqual([2, 1])
    expect(mockedApiFetch).toHaveBeenCalledWith('/locations/loc-1/layout/versions')
  })

  it('treats a location with no published versions as an empty list', async () => {
    mockedApiFetch.mockResolvedValue({ items: [] })
    expect(await listLayoutVersions('loc-1')).toEqual([])
  })

  it('activates a version with no body, on the numbered path', async () => {
    mockedApiFetch.mockResolvedValue({
      status: 'active',
      version: 1,
      effectiveFrom: '2026-09-10T10:00:00Z',
    })
    const res = await activateLayoutVersion('loc-1', 1)
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/locations/loc-1/layout/versions/1/activate',
      { method: 'POST' },
    )
    expect(res.status).toBe('active')
  })

  it('reports a scheduled cutover rather than pretending the switch happened', async () => {
    mockedApiFetch.mockResolvedValue({
      status: 'pending',
      version: 2,
      currentVersion: 1,
      cutoverAt: '2026-10-08T01:00:00Z',
    })
    const res = await activateLayoutVersion('loc-1', 2)
    expect(res).toMatchObject({
      status: 'pending',
      currentVersion: 1,
      cutoverAt: '2026-10-08T01:00:00Z',
    })
  })

  it('explains a 409 as a pending cutover, not a concurrent edit', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(409, 'another layout activation is pending'))
    const err = await activateLayoutVersion('loc-1', 3).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PendingSwitchError)
    expect((err as Error).message).toMatch(/annan version väntar redan/)
  })

  it('sends the chosen date and explains too_early with the earliest date', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(409, 'layout version cannot activate before 2026-12-09T23:00:00Z', {
      code: 'too_early', fromServer: true,
      details: { code: 'too_early', earliestCutoverAt: '2026-12-09T23:00:00Z' },
    }))
    const err = await activateLayoutVersion('loc-1', 3, '2026-12-01').catch((e: unknown) => e)
    expect(mockedApiFetch).toHaveBeenLastCalledWith(
      '/locations/loc-1/layout/versions/3/activate',
      { method: 'POST', body: JSON.stringify({ effectiveDate: '2026-12-01' }) },
    )
    expect(err).toBeInstanceOf(TooEarlyError)
    expect((err as Error).message).toBe('Det datumet är för tidigt. Välj 10 december 2026 eller senare.')
  })

  it('explains a 409 bookings_on_removed_tables in our own words (never the server text) with the bookings', async () => {
    const serverText = 'There are bookings on removed tables.'
    const message = 'Det finns bokningar på bord som inte finns i den nya layouten. Flytta bokningarna till andra bord, eller lägg tillbaka borden. Aktivera sedan igen.'
    mockedApiFetch.mockRejectedValue(new ApiError(409, serverText, {
      code: 'bookings_on_removed_tables',
      fromServer: true,
      details: {
        error: serverText,
        code: 'bookings_on_removed_tables',
        reservations: [
          { reservationId: 'r1', date: '2026-11-20', startTime: '18:00', tableIds: ['t9'] },
          { bogus: true },
        ],
      },
    }))
    const err = await activateLayoutVersion('loc-1', 3).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BookingsOnRemovedTablesError)
    const typed = err as BookingsOnRemovedTablesError
    expect(typed.status).toBe(409)
    expect(typed.message).toBe(message)
    expect(typed.tablesIn).toBe('current')
    expect(typed.message).not.toMatch(/redan inbokat/)
    expect(typed.bookings).toEqual([
      { reservationId: 'r1', date: '2026-11-20', startTime: '18:00', tableIds: ['t9'] },
    ])
    expect(errorText(typed, 'Kunde inte aktivera versionen.')).toBe(message)
  })

  it('says what to do for any other 409 (a concurrent change)', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(409, 'layout activation changed; retry request', { code: 'conflict', fromServer: true }))
    const err = await activateLayoutVersion('loc-1', 3).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(BookingsOnRemovedTablesError)
    expect(err).not.toBeInstanceOf(PendingSwitchError)
    expect((err as Error).message).toMatch(/försök en gång till/)
  })

  it('maps 403 on activate to the permission message (staff may not activate)', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(403, 'forbidden'))
    await expect(activateLayoutVersion('loc-1', 1)).rejects.toThrow(
      /får inte ändra layouten/,
    )
  })

  it('maps 403 on publish to the permission message (staff may not publish)', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(403, 'forbidden'))
    await expect(publishLayout('loc-1')).rejects.toThrow(/får inte ändra layouten/)
  })

  it('URL-encodes the location id', async () => {
    mockedApiFetch.mockResolvedValue({ items: [] })
    await listLayoutVersions('loc 1')
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/locations/loc%201/layout/versions',
    )
  })
})

describe('archiveLayoutVersion', () => {
  it('DELETEs the numbered version, no body', async () => {
    mockedApiFetch.mockResolvedValue(undefined)
    await archiveLayoutVersion('loc-1', 3)
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/locations/loc-1/layout/versions/3',
      { method: 'DELETE' },
    )
  })

  it('explains a 409 as current/pending, not a generic conflict', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(409, 'pending layout version cannot be archived'))
    await expect(archiveLayoutVersion('loc-1', 3)).rejects.toThrow(
      /gäller eller väntar/,
    )
  })

  it('maps 403 to the permission message (staff may not archive)', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(403, 'forbidden'))
    await expect(archiveLayoutVersion('loc-1', 3)).rejects.toThrow(/får inte ändra layouten/)
  })
})

describe('cancelPendingLayoutActivation', () => {
  it('DELETEs the pending-activation resource, no body', async () => {
    mockedApiFetch.mockResolvedValue(undefined)
    await cancelPendingLayoutActivation('loc-1')
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/locations/loc-1/layout/pending-activation',
      { method: 'DELETE' },
    )
  })

  it('explains a 409 as an already-completed or concurrent change', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(409, 'cutover already applied'))
    await expect(cancelPendingLayoutActivation('loc-1')).rejects.toThrow(
      /hann redan genomföras/,
    )
  })

  it('maps 403 to the permission message (staff may not cancel)', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(403, 'forbidden'))
    await expect(cancelPendingLayoutActivation('loc-1')).rejects.toThrow(/får inte ändra layouten/)
  })

  it('a 409 bookings_on_removed_tables lists the bookings on tables only the new version has', async () => {
    mockedApiFetch.mockRejectedValue(onNewTables())
    const err = await cancelPendingLayoutActivation('loc-1').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BookingsOnRemovedTablesError)
    const typed = err as BookingsOnRemovedTablesError
    expect(typed.status).toBe(409)
    expect(typed.message).toBe(CANCEL_NEW_TABLES_TEXT)
    expect(typed.message).toBe('Bytet går inte att stoppa: det finns bokningar på bord som bara finns i den nya versionen. Flytta dem till andra bord först.')
    expect(typed.tablesIn).toBe('next')
    expect(typed.bookings).toEqual([
      { reservationId: 'r1', date: '2026-12-01', startTime: '18:00', tableIds: ['t-new'] },
    ])
    expect(errorText(typed, 'Kunde inte stoppa bytet.')).toBe(CANCEL_NEW_TABLES_TEXT)
  })
})

/** Serverns 409 när bokningar står på bord som bara den väntande versionen har. */
function onNewTables(missingFrom: 'current' | 'new' = 'current'): ApiError {
  const serverText = 'bookings would end up on tables the current layout lacks'
  return new ApiError(409, serverText, {
    code: 'bookings_on_removed_tables',
    fromServer: true,
    details: {
      error: serverText,
      code: 'bookings_on_removed_tables',
      missingFrom,
      reservations: [
        { reservationId: 'r1', date: '2026-12-01', startTime: '18:00', tableIds: ['t-new'] },
        'bogus',
      ],
    },
  })
}

describe('reschedulePendingLayoutActivation', () => {
  it('PUTs the new date to the pending-activation resource', async () => {
    mockedApiFetch.mockResolvedValue({ status: 'pending', version: 2, currentVersion: 1, cutoverAt: '2026-12-19T23:00:00Z' })
    await reschedulePendingLayoutActivation('loc-1', '2026-12-20')
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/locations/loc-1/layout/pending-activation',
      { method: 'PUT', body: JSON.stringify({ effectiveDate: '2026-12-20' }) },
    )
  })

  it('a 409 bookings_on_removed_tables lists the bookings on tables only the new version has', async () => {
    mockedApiFetch.mockRejectedValue(onNewTables())
    const err = await reschedulePendingLayoutActivation('loc-1', '2026-12-20').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BookingsOnRemovedTablesError)
    const typed = err as BookingsOnRemovedTablesError
    expect(typed.message).toBe(MOVE_NEW_TABLES_TEXT)
    expect(typed.message).toBe('Datumet går inte att flytta: det finns bokningar på bord som bara finns i den nya versionen. Flytta dem till andra bord först.')
    expect(typed.tablesIn).toBe('next')
    expect(typed.bookings).toEqual([
      { reservationId: 'r1', date: '2026-12-01', startTime: '18:00', tableIds: ['t-new'] },
    ])
  })

  it('an earlier date refused for tables the new version removes keeps the activation wording', async () => {
    mockedApiFetch.mockRejectedValue(onNewTables('new'))
    const err = await reschedulePendingLayoutActivation('loc-1', '2026-12-12').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BookingsOnRemovedTablesError)
    const typed = err as BookingsOnRemovedTablesError
    expect(typed.message).toMatch(/inte finns i den nya layouten/)
    expect(typed.tablesIn).toBe('current')
  })

  it('keeps too_early and other 409s apart from the bookings case', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(409, 'too early', {
      code: 'too_early', fromServer: true, details: { earliestCutoverAt: '2026-12-11T23:00:00Z' },
    }))
    const early = await reschedulePendingLayoutActivation('loc-1', '2026-12-01').catch((e: unknown) => e)
    expect(early).toBeInstanceOf(TooEarlyError)
    mockedApiFetch.mockRejectedValue(new ApiError(409, 'cutover already applied', { code: 'conflict', fromServer: true }))
    const other = await reschedulePendingLayoutActivation('loc-1', '2026-12-20').catch((e: unknown) => e)
    expect(other).not.toBeInstanceOf(BookingsOnRemovedTablesError)
    expect((other as Error).message).toMatch(/hann redan ske/)
  })
})

describe('error mapping', () => {
  it('maps 403 to a Swedish permission message', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(403, 'forbidden'))
    await expect(listLayoutElements('loc-1')).rejects.toThrow(/får inte ändra layouten/)
  })

  it('maps 503 to a try-again message', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(503, 'layout service unavailable'))
    await expect(listLayoutElements('loc-1')).rejects.toThrow(/går inte att nå just nu/)
  })
})
