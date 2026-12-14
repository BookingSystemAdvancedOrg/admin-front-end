/** Den valda flikens läge och storlek i reglaget (offset*, px). */
export interface Thumb {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Tummens tre delar som transform: vänster ände, mitten (1 px bred,
 * sträckt med scaleX från vänster ände till höger ände) och höger ände.
 * Mitten börjar och slutar i ändarnas mitt så att inga skarvar syns.
 */
export function thumbParts({ x, y, w, h }: Thumb): [string, string, string] {
  const r = h / 2
  return [
    `translate3d(${x}px, ${y}px, 0)`,
    `translate3d(${x + r}px, ${y}px, 0) scaleX(${Math.max(0, w - h)})`,
    `translate3d(${x + Math.max(0, w - h)}px, ${y}px, 0)`,
  ]
}
