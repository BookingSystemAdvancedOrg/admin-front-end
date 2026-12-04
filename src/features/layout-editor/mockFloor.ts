import { defaultTableSize } from './data'
import type { Floor, TableElement, TableShape } from './data'

/** Exempelplanen utan API (lokal utveckling): samma bord för bokningarna, borden och bordskartan. */

const FLOOR_MAIN = 'mock-floor-1'
const FLOOR_OUT = 'mock-floor-2'

function table(id: number, x: number, y: number, seats: number, shape: TableShape = 'square'): TableElement {
  const size = defaultTableSize(shape, seats)
  // a little larger than the editor's default, so the demo map reads well on a phone
  const w = Math.round(size.w * 1.3)
  const h = Math.round(size.h * 1.3)
  return { id: `mock-t${id}`, label: String(id), shape, seats, zone: '', x, y, rotation: 0, w, h }
}

/** The floor plan geometry (what the published layout would hold). */
export function mockFloors(): Floor[] {
  return [
    {
      id: FLOOR_MAIN,
      name: 'Matsal',
      grounds: [{ id: 'g1', x: -420, y: -240, w: 840, h: 480 }],
      walls: [
        { id: 'w1', dir: 'h', x: -420, y: -240, length: 840 },
        { id: 'w2', dir: 'h', x: -420, y: 240, length: 840 },
        { id: 'w3', dir: 'v', x: -420, y: -240, length: 480 },
        { id: 'w4', dir: 'v', x: 420, y: -240, length: 480 },
      ],
      openings: [],
      tables: [
        table(1, -320, -150, 2),
        table(2, -180, -150, 2),
        table(3, -20, -150, 4),
        table(4, 150, -150, 4),
        table(5, 310, -150, 4, 'round'),
        table(6, -320, 20, 4, 'round'),
        table(7, -160, 20, 2),
        table(8, 10, 20, 4),
        table(9, 180, 20, 2, 'round'),
        table(10, 40, 160, 6),
      ],
    },
    {
      id: FLOOR_OUT,
      name: 'Uteservering',
      grounds: [{ id: 'g2', x: -300, y: -140, w: 600, h: 280 }],
      walls: [{ id: 'w5', dir: 'h', x: -300, y: -140, length: 600 }],
      openings: [],
      tables: [
        table(11, -200, -40, 2, 'round'),
        table(12, -60, -40, 2, 'round'),
        table(13, 80, -40, 4, 'round'),
        table(14, 210, 50, 4, 'round'),
      ],
    },
  ]
}

export function mockTableList(): { table: TableElement; floor: Floor }[] {
  return mockFloors().flatMap((floor) => floor.tables.map((t) => ({ table: t, floor })))
}
