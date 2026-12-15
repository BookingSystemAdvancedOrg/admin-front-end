import { SEAT_D, SEAT_W, WORKSPACE, seatPositions, tableSize } from './data'
import type { Floor, WallSegment } from './data'

/** Mått och beräkningar för golvplanen i CSS-3D (delas av Layout och bordskartan). */

export const TILT_DEG = 55
/** Hur rakt ovanifrån och hur långt från sidan man får vrida kameran (3D). */
export const TILT_MIN = 8
export const TILT_MAX = 80
export const PERSPECTIVE = 1600
export const TABLE_HEIGHT = 22
export const WALL_HEIGHT = 90
/** Sockelhöjd för väggar som vetter mot kameran - borden ska alltid synas. */
export const WALL_LOW = 16
export const WALL_THICKNESS = 10
export const OPENING_THICKNESS = 14
export const HALF_W = WORKSPACE.w / 2
export const HALF_H = WORKSPACE.h / 2

export interface SceneBounds {
  x: number
  y: number
  w: number
  h: number
}

/** Innehållets omslutande rektangel - styr auto-zoom och centrering. */
export function contentBounds(floor: Floor): SceneBounds {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    minX = Math.min(minX, x0)
    minY = Math.min(minY, y0)
    maxX = Math.max(maxX, x1)
    maxY = Math.max(maxY, y1)
  }
  for (const g of floor.grounds) add(g.x, g.y, g.x + g.w, g.y + g.h)
  for (const w of floor.walls) {
    if (w.dir === 'h') add(w.x, w.y, w.x + w.length, w.y)
    else add(w.x, w.y, w.x, w.y + w.length)
  }
  for (const t of floor.tables) {
    const s = tableSize(t)
    add(t.x - s.w / 2, t.y - s.h / 2, t.x + s.w / 2, t.y + s.h / 2)
  }
  if (!Number.isFinite(minX)) {
    return { x: -400, y: -260, w: 800, h: 520 }
  }
  const w = Math.max(maxX - minX, 400)
  const h = Math.max(maxY - minY, 300)
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  return { x: cx - w / 2, y: cy - h / 2, w, h }
}

/**
 * Zoomen som passar in `bounds` (med luft) i en scen av storleken `size`.
 * Samma beräkning för Layout och bordskartan.
 */
export function sceneFit(
  bounds: SceneBounds,
  size: { w: number; h: number },
  is3d: boolean,
  spin: number,
  pad = 90,
  /** Rakt framifrån (ingen vridning, som i bordskartan): fyller rutan i stället för att räkna med ett vridet rum. */
  front = false,
): number {
  const bw = bounds.w + pad * 2
  const bh = bounds.h + pad * 2
  if (is3d && front) {
    const T = (TILT_DEG * Math.PI) / 180
    // Bredden som den är; höjden är golvets djup lutat plus väggarnas höjd, och lite luft för perspektivet.
    return 0.92 * Math.min(size.w / bw, size.h / (bh * Math.cos(T) + WALL_HEIGHT * Math.sin(T) + 20))
  }
  if (is3d) {
    const T = (TILT_DEG * Math.PI) / 180
    const diag = (bw + bh) * 0.707
    return Math.min(size.w / diag, size.h / (diag * Math.cos(T) + 150))
  }
  const straight = spin % 180 === 0
  const quarter = spin % 90 === 0 && !straight
  const pw = straight ? bw : quarter ? bh : Math.hypot(bw, bh)
  const ph = straight ? bh : quarter ? bw : Math.hypot(bw, bh)
  return Math.min(size.w / pw, size.h / ph)
}

/**
 * Lokalens mittpunkt utifrån väggarnas utsträckning. Behövs för att veta
 * vilket håll som är "inomhus" när det inte finns någon ritad markyta -
 * vilket alltid är fallet för en layout som lästs in från API:t, eftersom
 * markytor bara sparas lokalt.
 */
export function wallsCentre(floor: Floor): { x: number; y: number } | null {
  if (floor.walls.length === 0) return null
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const w of floor.walls) {
    const x2 = w.dir === 'h' ? w.x + w.length : w.x
    const y2 = w.dir === 'v' ? w.y + w.length : w.y
    minX = Math.min(minX, w.x, x2)
    maxX = Math.max(maxX, w.x, x2)
    minY = Math.min(minY, w.y, y2)
    maxY = Math.max(maxY, w.y, y2)
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}

/**
 * En vägg sänks till sockel när den står mellan kameran och rummet - så att
 * borden alltid syns. `viewDir` är riktningen i golvkoordinater som pekar mot
 * kameran (skärmens nederkant). Bara i 3D; den som anropar avgör vilka
 * väggar som hålls uppe (t.ex. den som är vald i Layout).
 */
export function wallIsLowered(floor: Floor, w: WallSegment, viewDir: { x: number; y: number }): boolean {
  const groundContains = (x: number, y: number) =>
    floor.grounds.some((g) => x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h)
  const midX = w.dir === 'h' ? w.x + w.length / 2 : w.x
  const midY = w.dir === 'h' ? w.y : w.y + w.length / 2
  const n = w.dir === 'h' ? { x: 0, y: 1 } : { x: 1, y: 0 }
  const off = 14
  const aIn = groundContains(midX + n.x * off, midY + n.y * off)
  const bIn = groundContains(midX - n.x * off, midY - n.y * off)

  let nInt: { x: number; y: number }
  if (aIn !== bIn) {
    nInt = aIn ? n : { x: -n.x, y: -n.y }
  } else {
    // Ingen markyta att gå på (t.ex. en layout inläst från API:t, där
    // markytor inte lagras). Använd lokalens mitt som "inomhus" istället,
    // annars skulle ingen vägg någonsin sänkas och de närmaste väggarna
    // skymma hela rummet.
    const centre = wallsCentre(floor)
    if (!centre) return false
    const toCentre = { x: centre.x - midX, y: centre.y - midY }
    const dot = n.x * toCentre.x + n.y * toCentre.y
    // Väggen går genom mitten - den skymmer inget, låt den stå.
    if (Math.abs(dot) < 1) return false
    nInt = dot > 0 ? n : { x: -n.x, y: -n.y }
  }
  return nInt.x * viewDir.x + nInt.y * viewDir.y < 0
}

/** En punkt på golvplanen: x och y i golvenheter, h = höjd över golvet. */
export type ScenePoint = [x: number, y: number, h: number]

/**
 * Hörnen på allt som ritas på våningen (marker, väggar, öppningar, bord och
 * stolar), med höjd. Underlag för att passa in det projicerade rummet i rutan.
 */
export function drawnPoints(floor: Floor, lowered: Map<string, boolean>): ScenePoint[] {
  const pts: ScenePoint[] = []
  const box = (x0: number, y0: number, x1: number, y1: number, h: number) => {
    for (const x of [x0, x1])
      for (const y of [y0, y1]) {
        pts.push([x, y, 0])
        if (h > 0) pts.push([x, y, h])
      }
  }
  for (const g of floor.grounds) box(g.x, g.y, g.x + g.w, g.y + g.h, 0)
  for (const w of floor.walls) {
    const t = WALL_THICKNESS
    const h = lowered.get(w.id) ? WALL_LOW : WALL_HEIGHT
    const len = Math.max(w.length, 2)
    if (w.dir === 'h') box(w.x - t / 2, w.y - t / 2, w.x + len + t / 2, w.y + t / 2, h)
    else box(w.x - t / 2, w.y - t / 2, w.x + t / 2, w.y + len + t / 2, h)
  }
  for (const o of floor.openings) {
    const w = floor.walls.find((x) => x.id === o.wallId)
    if (!w) continue
    const t = OPENING_THICKNESS
    const h = lowered.get(w.id) ? WALL_LOW : WALL_HEIGHT
    const len = Math.max(o.length, 2)
    if (w.dir === 'h') box(w.x + o.offset, w.y - t / 2, w.x + o.offset + len, w.y + t / 2, h)
    else box(w.x - t / 2, w.y + o.offset, w.x + t / 2, w.y + o.offset + len, h)
  }
  for (const t of floor.tables) {
    const s = tableSize(t)
    box(t.x - s.w / 2, t.y - s.h / 2, t.x + s.w / 2, t.y + s.h / 2, TABLE_HEIGHT)
    for (const p of seatPositions(t)) {
      // Stolens hörn, vridna runt dess mitt.
      const a = (p.rot * Math.PI) / 180
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const lx = (dx * SEAT_W) / 2
        const ly = (dy * SEAT_D) / 2
        pts.push([
          t.x + p.x + lx * Math.cos(a) - ly * Math.sin(a),
          t.y + p.y + lx * Math.sin(a) + ly * Math.cos(a),
          TABLE_HEIGHT / 2,
        ])
      }
    }
  }
  return pts
}

export interface SceneFit {
  zoom: number
  /** Skärmförskjutning (px) som centrerar det projicerade rummet. */
  panX: number
  panY: number
  /** Det projicerade rummets storlek (px) vid den zoomen. */
  w: number
  h: number
  /** Mitten i golvkoordinater (förskjutning av planen). */
  cx: number
  cy: number
}

/**
 * Zoom och förskjutning så att det projicerade rummet (lutat, med perspektiv
 * i 3D) fyller `avail` minus `margin` på varje sida. Samma matris som CSS:
 * översätt, skala, rotateX, med perspektivet i scenens mitt. Är `avail.h`
 * null begränsar bara bredden (används för att välja rutans höjd).
 */
export function fitProjected(
  pts: ScenePoint[],
  avail: { w: number; h: number | null },
  is3d: boolean,
  margin = 16,
  maxZoom = 4,
  /** Kameran vriden (grader) och lutad: rummet passas in som det syns från den vinkeln. */
  spinDeg = 0,
  tiltDeg = TILT_DEG,
): SceneFit {
  if (pts.length === 0) return { zoom: 1, panX: 0, panY: 0, w: 0, h: 0, cx: 0, cy: 0 }
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (const [x, y] of pts) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const T = is3d ? (tiltDeg * Math.PI) / 180 : 0
  const cos = Math.cos(T)
  const sin = Math.sin(T)
  const S = (spinDeg * Math.PI) / 180
  const sc = Math.cos(S)
  const ss = Math.sin(S)

  const project = (z: number, panX: number, panY: number) => {
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity
    for (const [px, py, h] of pts) {
      const dx = px - cx
      const dy = py - cy
      // Samma vridning som unproject i Layout: golvet vrids kring sin mitt före lutningen.
      const x = dx * sc - dy * ss
      const y = dx * ss + dy * sc
      const X = panX + z * x
      const Y = panY + z * (y * cos - h * sin)
      // scale(z) skalar bara x och y (inte djupet).
      const Z = y * sin + h * cos
      // Perspektivet gäller även 2D: väggarnas höjd förstoras något mot kanterna.
      const k = PERSPECTIVE / Math.max(PERSPECTIVE - Z, 1)
      x0 = Math.min(x0, X * k)
      x1 = Math.max(x1, X * k)
      y0 = Math.min(y0, Y * k)
      y1 = Math.max(y1, Y * k)
    }
    return { x0, x1, y0, y1 }
  }
  const place = (z: number) => {
    let panX = 0
    let panY = 0
    let b = project(z, panX, panY)
    // Perspektivet gör förskjutningen något olinjär: närma sig mitten.
    for (let i = 0; i < 6; i++) {
      panX -= (b.x0 + b.x1) / 2
      panY -= (b.y0 + b.y1) / 2
      b = project(z, panX, panY)
    }
    return { panX, panY, w: b.x1 - b.x0, h: b.y1 - b.y0 }
  }
  const availW = Math.max(avail.w - margin * 2, 10)
  const availH = avail.h === null ? Infinity : Math.max(avail.h - margin * 2, 10)
  let lo = 0.02
  let hi = maxZoom
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    const r = place(mid)
    if (r.w <= availW && r.h <= availH) lo = mid
    else hi = mid
  }
  return { zoom: lo, ...place(lo), cx, cy }
}
