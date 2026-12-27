import type { Floor, Opening, WallSegment } from './data'

/** Vilken sida av väggen rummet ligger på: +1 nedåt/höger, -1 uppåt/vänster. */
export function roomSide(grounds: Floor['grounds'], wall: WallSegment, o: Opening): 1 | -1 {
  const along = o.offset + o.length / 2
  const x = wall.dir === 'h' ? wall.x + along : wall.x + 10
  const y = wall.dir === 'h' ? wall.y + 10 : wall.y + along
  return grounds.some((g) => x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h) ? 1 : -1
}

/** Bladets längd: högst 60, två blad när öppningen är bred. */
export function leaves(length: number): { r: number; double: boolean } {
  const double = length > 70
  return { r: Math.min(double ? length / 2 : length, 60), double }
}

/**
 * Arkitektritningens dörr, sedd ovanifrån: blad och svängbåge in i rummet.
 * Koordinaterna är (längs väggen, in i rummet). Köket har pendeldörrar och
 * svänger därför åt båda håll (utåt streckat).
 */
export function DoorSwing({ kind, length }: { kind: 'entrance' | 'kitchen'; length: number }) {
  const { r, double } = leaves(length)
  const leaf = (sign: 1 | -1) =>
    `M0 0V${sign * r}A${r} ${r} 0 0 ${sign > 0 ? 0 : 1} ${r} 0`
  const both = (path: string, cls: string) => (
    <>
      <path className={cls} d={path} />
      {double && <path className={cls} d={path} transform={`translate(${length} 0) scale(-1 1)`} />}
    </>
  )
  return (
    <g className={`fp-swing fp-swing--${kind}`}>
      {both(leaf(1), 'fp-leaf')}
      {kind === 'kitchen' && both(leaf(-1), 'fp-leaf fp-leaf--out')}
    </g>
  )
}
