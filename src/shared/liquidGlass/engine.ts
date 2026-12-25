/**
 * Booqy liquid glass (engine v2, port of the prototype that becomes
 * @booqy/brand effects/liquidGlass). Real glass instead of CSS blur:
 * what lies behind stays sharp and is bent by a thick convex lens, strongly
 * at the rounded rim, almost not at all in the middle, with a lit edge
 * (R and B within 2 % of G, so almost no colour split). No blur anywhere (no blur filter, no Gaussian primitive).
 *
 * A lens per element: a rounded-rect bezel displacement map (canvas -> PNG
 * data URL) feeds an SVG filter with three displacement passes (R, G, B at
 * slightly different strengths = chromatic aberration) and a centre veil
 * (tint for text, clear at the rim).
 *
 * Two lens shapes:
 *   whole   small surfaces (menus, pills, dialogs, bars): one filter on the
 *           element, one map per size bucket.
 *   sliced  big or tall surfaces (main panels, sidebars): 9 pieces. Corners
 *           and edges carry the lens with tiny size-independent maps; the
 *           centre has no filter at all (just the veil). Cost follows the
 *           bezel area, not the element area, and a resize never builds a
 *           map. The middle-row strips are clamped to the viewport.
 *
 * Modes on <html data-lg>:
 *   backdrop  Chromium/Electron: backdrop-filter: url(#lg-...) bends whatever is behind.
 *   mirror    WebKit/Firefox: a viewport-aligned copy of the wallpaper inside the
 *             element gets filter: url(#lg-...). Over-content glass, void
 *             elements and scroll containers get flat glass (tint + rim + RGB edge).
 *   off       prefers-reduced-transparency: solid surfaces, no filters.
 *
 * Engine internals that must stay (each one was a real bug in the prototype):
 *  1. Filter region objectBoundingBox 0/0/1/1, primitiveUnits userSpaceOnUse,
 *     sRGB, feImage without x/y/width/height (WebKit paints nothing otherwise).
 *  2. Mirror DOM is lens (filter) > clip (overflow hidden, contain paint) > wall.
 *  3. Shape clip uses a discrete feComponentTransfer on B (not a x255 matrix).
 *  4. No will-change or 3D transform on .lg-wall (escapes the SVG filter in WebKit).
 *  5. The filter clips its own output to the shape (WebKit ignores border-radius there).
 *  6. Refraction capped at 0.42 x bezel with the quadratic profile (no fold-back).
 *  7. Chromium detection /(Chrome|Chromium|Edg)\/\d+/ minus CriOS/EdgiOS/FxiOS.
 *  8. Wallpaper height from a hidden 100lvh probe.
 *  9. Big surfaces are sliced.
 * 10. A sliced element has backdrop-filter: none itself (CSS).
 * 11. Side-strip clamping quantised to 256 px.
 * 12. Mirror walls re-align on animationend/transitionend and body resize.
 * 13. Veil colours converted to rgba() via canvas (no color-mix, iOS 15).
 * 14. Theme/token change rebuilds the lens; flat/off items keep their state.
 */

import { GLASS_LEVEL_KEY } from '../storageRegistry'

const SVGNS = 'http://www.w3.org/2000/svg'
// 0 for B = 0, 1 for B >= 1/255.
const STEP_TABLE = '0' + new Array(256).join(' 1')
const PIECES = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'] as const
type Piece = (typeof PIECES)[number]
type Row = 't' | 'm' | 'b'
type Col = 'l' | 'm' | 'r'
// Row (t/m/b) and column (l/m/r) of each piece in the 3 x 3 grid.
export const GRID: Record<Piece, { row: Row; col: Col }> = {
  tl: { row: 't', col: 'l' }, t: { row: 't', col: 'm' }, tr: { row: 't', col: 'r' },
  l: { row: 'm', col: 'l' }, c: { row: 'm', col: 'm' }, r: { row: 'm', col: 'r' },
  bl: { row: 'b', col: 'l' }, b: { row: 'b', col: 'm' }, br: { row: 'b', col: 'r' },
}

export type GlassMode = 'backdrop' | 'mirror' | 'off'
export type GlassVariant = 'panel' | 'bar' | 'pop' | 'control' | 'clear'
export interface GlassRegistryEntry {
  selector: string
  over?: 'wallpaper' | 'content'
  on?: 'scrim'
}
export interface LiquidGlassOptions {
  /** Default '[data-glass]'. */
  selector?: string
  /** Tags elements by CSS selector (CSS-only surfaces, injected toasts). */
  registry?: Partial<Record<GlassVariant, string | GlassRegistryEntry | (string | GlassRegistryEntry)[]>>
}
export interface LiquidGlass {
  readonly mode: GlassMode | null
  refresh(el?: Element): void
  destroy(): void
  stats(): { elements: number; sliced: number; filters: number; maps: number }
}

// ---------------------------------------------------------------- mode

/** Chromium (and Electron) gets the real backdrop lens; iOS browsers are WebKit. */
export function isChromiumUA(ua: string): boolean {
  return /(Chrome|Chromium|Edg)\/\d+/.test(ua) && !/\b(CriOS|EdgiOS|FxiOS)\b/.test(ua)
}

function detectMode(): GlassMode {
  const forced = document.documentElement.getAttribute('data-lg-force')
  if (forced === 'backdrop' || forced === 'mirror' || forced === 'off') return forced
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-transparency: reduce)').matches) return 'off'
  return isChromiumUA(navigator.userAgent) ? 'backdrop' : 'mirror'
}

// ---------------------------------------------------------------- maps

const mapCache = new Map<string, string>() // key -> data URL

/** ~2 % steps (min 4 px): one map serves many sizes, stretched by at most 1 %. */
export function bucket(v: number): number {
  const step = Math.max(4, Math.round((v * 0.02) / 4) * 4)
  return Math.max(step, Math.round(v / step) * step)
}

// Convex lens profile: 0 at the inner end of the bezel, 1 at the rim.
// Quadratic so the slope is bounded: with refract <= 0.42 * bezel the
// sample position never folds back (max ~6x magnification right at the rim).
function profile(t: number): number {
  return t * t
}
function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

/** One map texel for point (px, py) in a w x h rounded rect (radius rr). */
export function texel(px: number, py: number, w: number, h: number, rr: number, bezel: number, d: Uint8ClampedArray, i: number): void {
  const hw = w / 2
  const hh = h / 2
  const dx = px - hw
  const ax = Math.abs(dx)
  const qx = ax - (hw - rr)
  const sx = dx < 0 ? -1 : 1
  const dy = py - hh
  const ay = Math.abs(dy)
  const qy = ay - (hh - rr)
  const sy = dy < 0 ? -1 : 1
  let sd: number
  let nx: number
  let ny: number
  if (qx > 0 && qy > 0) {
    const L = Math.hypot(qx, qy)
    sd = L - rr
    nx = qx / L
    ny = qy / L
  } else if (qx > qy) {
    sd = qx - rr
    nx = 1
    ny = 0
  } else {
    sd = qy - rr
    nx = 0
    ny = 1
  }
  const dist = -sd // distance inside the edge
  let R = 128
  let G = 128
  let B = 255
  // B carries two things: 0 = outside the rounded rect (the filter clips its
  // own output with it; WebKit does not clip filter output), and 1..255 =
  // centre weight for the veil (1 at the rim, 255 in the middle). Alpha stays
  // opaque: a premultiplied map would corrupt R/G at the edge.
  if (dist < 0) {
    B = 0
  } else if (dist < bezel) {
    const t = 1 - dist / bezel // 1 at the rim
    const m = profile(t)
    // Sample inward (toward the centre): the rim magnifies and bends the
    // backdrop toward the edge, and never samples outside the element.
    R = 128 - sx * nx * m * 127
    G = 128 - sy * ny * m * 127
    B = 1 + 254 * (1 - smooth(t))
  }
  d[i] = R
  d[i + 1] = G
  d[i + 2] = B
  d[i + 3] = 255
}

function toUrl(cw: number, ch: number, fill: (d: Uint8ClampedArray) => void): string {
  const cv = document.createElement('canvas')
  cv.width = cw
  cv.height = ch
  const ctx = cv.getContext('2d')
  if (!ctx) return ''
  const img = ctx.createImageData(cw, ch)
  fill(img.data)
  ctx.putImageData(img, 0, 0)
  return cv.toDataURL('image/png')
}

/** Pixels of a whole-element map (exported for tests). */
export function fillWholeMap(d: Uint8ClampedArray, cw: number, ch: number, s: number, bw: number, bh: number, rr: number, bezel: number): void {
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) texel((x + 0.5) / s, (y + 0.5) / s, bw, bh, rr, bezel, d, (y * cw + x) * 4)
  }
}

/** Whole-element map, cached by size bucket. */
function buildMap(bw: number, bh: number, r: number, bezel: number): string {
  const key = 'w' + bw + 'x' + bh + 'r' + r + 'b' + bezel
  const hit = mapCache.get(key)
  if (hit) return hit
  const s = bw * bh > 160000 ? 0.5 : 1 // big: half resolution
  const cw = Math.max(2, Math.round(bw * s))
  const ch = Math.max(2, Math.round(bh * s))
  const rr = Math.min(r, bw / 2, bh / 2)
  const url = toUrl(cw, ch, (d) => fillWholeMap(d, cw, ch, s, bw, bh, rr, bezel))
  mapCache.set(key, url)
  return url
}

/** Canvas size of a piece map (exported for tests). */
export function pieceSize(piece: Piece, K: number, s: number): { cw: number; ch: number } {
  const g = GRID[piece]
  return { cw: g.col === 'm' ? 2 : Math.round(K * s), ch: g.row === 'm' ? 2 : Math.round(K * s) }
}

/** Pixels of a piece map (exported for tests). */
export function fillPieceMap(d: Uint8ClampedArray, piece: Piece, K: number, r: number, bezel: number, fadeSides: boolean, s: number): void {
  const V = 4 * K // virtual rect big enough for every piece
  const g = GRID[piece]
  const horiz = g.col === 'm' // edge strips: constant along the edge
  const vert = g.row === 'm'
  const corner = !horiz && !vert
  const { cw, ch } = pieceSize(piece, K, s)
  const ox = g.col === 'l' ? 0 : g.col === 'r' ? V - K : 2 * K
  const oy = g.row === 't' ? 0 : g.row === 'b' ? V - K : 2 * K
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const px = horiz ? ox : ox + (x + 0.5) / s
      const py = vert ? oy : oy + (y + 0.5) / s
      const i = (y * cw + x) * 4
      texel(px, py, V, V, r, bezel, d, i)
      if (fadeSides && corner) {
        const ly = g.row === 't' ? K - (y + 0.5) / s : (y + 0.5) / s // distance from the seam
        const f = smooth(Math.max(0, Math.min(1, ly / (K * 0.6))))
        d[i] = 128 + (d[i] - 128) * f
      }
    }
  }
}

// Piece map for a sliced lens. Size depends only on K (= max(radius, bezel)):
// corners are K x K, edges are 2 x K (or K x 2) and get stretched along the
// edge, where the map is constant anyway. fadeSides (mirror mode): the side
// strips are flat there, so the corners fade their sideways (x) displacement
// to zero at the seam with the strip.
function buildPieceMap(piece: Piece, K: number, r: number, bezel: number, fadeSides: boolean): string {
  const key = 'p' + piece + 'k' + K + 'r' + r + 'b' + bezel + (fadeSides ? 'f' : '')
  const hit = mapCache.get(key)
  if (hit) return hit
  const s = Math.min(2, window.devicePixelRatio || 1) // tiny maps: render at device scale
  const { cw, ch } = pieceSize(piece, K, s)
  const url = toUrl(cw, ch, (d) => fillPieceMap(d, piece, K, r, bezel, fadeSides, s))
  mapCache.set(key, url)
  return url
}

// ---------------------------------------------------------------- filters

interface FilterEntry {
  el: SVGFilterElement
  refs: number
  used: number
}
const filters = new Map<string, FilterEntry>() // filter id -> entry
const MAX_FILTERS = 96
const BIG_AREA = 400000 // px^2, about 800 x 500
let svgRoot: SVGSVGElement | null = null

function ensureSvg(): SVGSVGElement {
  if (svgRoot && svgRoot.isConnected) return svgRoot
  svgRoot = document.createElementNS(SVGNS, 'svg')
  svgRoot.setAttribute('aria-hidden', 'true')
  svgRoot.setAttribute('width', '0')
  svgRoot.setAttribute('height', '0')
  svgRoot.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none'
  svgRoot.id = 'booqy-liquid-glass'
  document.body.appendChild(svgRoot)
  return svgRoot
}

function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const n = document.createElementNS(SVGNS, tag)
  for (const k in attrs) n.setAttribute(k, String(attrs[k]))
  if (parent) parent.appendChild(n)
  return n
}

function hash(str: string): string {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

interface LensConfig {
  radius: number
  bezel: number
  refract: number
  chroma: number
  sat: number
  veil: string
  veilCenter: number
  veilRim: number
  position: string
  scroller: boolean
}

/** Builds the shared filter graph into `el` (exported for tests). */
export function buildFilterGraph(el: SVGFilterElement, map: string, refract: number, chroma: number, cfg: Pick<LensConfig, 'sat' | 'veil' | 'veilCenter' | 'veilRim'>): void {
  node('feImage', { href: map, preserveAspectRatio: 'none', result: 'map' }, el)
  const S = refract * 2 // max shift = scale / 2
  const c = chroma
  const passes: [string, number, string][] = [
    ['R', S * (1 - c), '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
    ['G', S, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
    ['B', S * (1 + c), '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'],
  ]
  if (c > 0) {
    for (const p of passes) {
      node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: p[1].toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'd' + p[0] }, el)
      node('feColorMatrix', { in: 'd' + p[0], type: 'matrix', values: p[2], result: 'c' + p[0] }, el)
    }
    node('feComposite', { in: 'cR', in2: 'cG', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'rg' }, el)
    node('feComposite', { in: 'rg', in2: 'cB', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'lens' }, el)
  } else {
    node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: S.toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'lens' }, el)
  }
  node('feColorMatrix', { in: 'lens', type: 'saturate', values: cfg.sat, result: 'sat' }, el)
  // Centre veil: alpha = rim + (centre - rim) * B (B is 1 in the middle, 0 at the rim).
  const vc = cfg.veilCenter
  const vr = cfg.veilRim
  // shape = B > 0. A discrete table instead of a x255 matrix: WebKit leaves
  // out-of-range matrix results unclamped and the final 'in' then paints nothing.
  node('feColorMatrix', { in: 'map', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', result: 'sb' }, el)
  const ct = node('feComponentTransfer', { in: 'sb', result: 'shape' }, el)
  node('feFuncA', { type: 'discrete', tableValues: STEP_TABLE }, ct)
  node('feColorMatrix', { in: 'map', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 ' + (vc - vr).toFixed(3) + ' 0 0', result: 'vb' }, el)
  node('feComposite', { in: 'vb', in2: 'shape', operator: 'arithmetic', k1: 0, k2: 1, k3: vr.toFixed(3), k4: 0, result: 'va' }, el)
  node('feFlood', { 'flood-color': cfg.veil, 'flood-opacity': 1, result: 'vf' }, el)
  node('feComposite', { in: 'vf', in2: 'va', operator: 'in', result: 'veil' }, el)
  node('feComposite', { in: 'veil', in2: 'sat', operator: 'over', result: 'glass' }, el)
  node('feComposite', { in: 'glass', in2: 'shape', operator: 'in' }, el)
}

/** A filter element with the right region and units (exported for tests). */
export function createFilterElement(id: string): SVGFilterElement {
  // WebKit renders nothing when feImage has userSpaceOnUse geometry on an
  // HTML element, so: filter region = bounding box, feImage without x/y/w/h
  // (fills the region), primitive units in px so scale stays in pixels.
  return node('filter', {
    id,
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    filterUnits: 'objectBoundingBox',
    primitiveUnits: 'userSpaceOnUse',
    'color-interpolation-filters': 'sRGB',
  })
}

function makeFilter(key: string, map: (() => string) | null, refract: number, chroma: number, cfg: LensConfig): string {
  const id = 'lg-' + hash(key)
  const f = filters.get(id)
  if (f) {
    f.refs++
    f.used = Date.now()
    return id
  }
  const el = createFilterElement(id)
  buildFilterGraph(el, map ? map() : '', refract, chroma, cfg)
  ensureSvg().appendChild(el)
  filters.set(id, { el, refs: 1, used: Date.now() })
  gcFilters()
  return id
}

export function lensParams(w: number, h: number, cfg: Pick<LensConfig, 'radius' | 'bezel' | 'refract' | 'sat' | 'veil' | 'veilCenter' | 'veilRim'>) {
  const r = Math.round(Math.min(cfg.radius, w / 2, h / 2))
  const bezel = Math.round(Math.max(4, Math.min(cfg.bezel, Math.min(w, h) * 0.38)))
  const refract = Math.min(cfg.refract, bezel * 0.42)
  const cfgKey = [cfg.sat, cfg.veil, cfg.veilCenter, cfg.veilRim].join('|')
  return { r, bezel, refract, cfgKey }
}

function wholeFilter(w: number, h: number, cfg: LensConfig): string {
  const p = lensParams(w, h, cfg)
  const bw = bucket(w)
  const bh = bucket(h)
  const rb = Math.round((p.r * bw) / w) // radius scaled into the bucket
  // Big surfaces: one displacement pass instead of three.
  const chroma = w * h > BIG_AREA ? 0 : cfg.chroma
  const key = ['w', bw, bh, rb, p.bezel, p.refract, chroma, p.cfgKey].join('|')
  return makeFilter(key, () => buildMap(bw, bh, rb, p.bezel), p.refract, chroma, cfg)
}

function release(id: string): void {
  const f = filters.get(id)
  if (f) f.refs = Math.max(0, f.refs - 1)
}

function gcFilters(): void {
  if (filters.size <= MAX_FILTERS) return
  const idle: [number, string][] = []
  filters.forEach((f, id) => {
    if (!f.refs) idle.push([f.used, id])
  })
  idle.sort((a, b) => a[0] - b[0])
  while (filters.size > MAX_FILTERS && idle.length) {
    const id = idle.shift()![1]
    filters.get(id)!.el.remove()
    filters.delete(id)
  }
}

// ---------------------------------------------------------------- elements

type ItemKind = 'backdrop' | 'mirror' | 'flat' | 'off'
interface PieceRef {
  name: Piece | 'whole'
  el: HTMLElement
  wall: HTMLElement | null
  x?: number
  y?: number
}
interface Item {
  el: HTMLElement
  ids: string[]
  w: number
  h: number
  lens: HTMLElement | null
  pieces: PieceRef[] | null
  kind: ItemKind
  shape: 'whole' | 'sliced' | null
  visible: boolean
  scroller: boolean
  isVoid: boolean
  over: string
  sig?: string
  dirty?: boolean
  K: number
  cl: string | null
  /** Mirror: piece edges snapped to device pixels ("kt|kb|kl|kr"). */
  snap?: string
  /** Governor step 1: the sliced side strips lose their filter (veil ramp only). */
  sidesFlat?: boolean
}

interface State {
  mode: GlassMode
  selector: string
  registry: LiquidGlassOptions['registry'] | null
  opts: LiquidGlassOptions
  probe: HTMLElement
  ro: ResizeObserver
  io: IntersectionObserver
  mo: MutationObserver
  themeMo: MutationObserver
}

let state: State | null = null
const items = new Map<Element, Item>()

function num(cs: CSSStyleDeclaration, name: string, fallback: number): number {
  const v = parseFloat(cs.getPropertyValue(name))
  return isNaN(v) ? fallback : v
}

function readConfig(el: Element): LensConfig {
  const cs = getComputedStyle(el)
  return {
    radius: parseFloat(cs.borderTopLeftRadius) || 0,
    bezel: num(cs, '--lg-bezel', 20),
    refract: num(cs, '--lg-refract', 18),
    chroma: num(cs, '--lg-chroma', 0.02),
    sat: num(cs, '--lg-sat', 1.2),
    veil: (cs.getPropertyValue('--lg-veil') || '#FDFAF6').trim(),
    veilCenter: num(cs, '--lg-veil-center', 0.5),
    veilRim: num(cs, '--lg-veil-rim', 0.05),
    position: cs.position,
    scroller: /(auto|scroll)/.test(cs.overflowY + ' ' + cs.overflowX),
  }
}

// Any CSS colour + alpha -> rgba() (no color-mix: iOS 15 has none).
let colorCtx: CanvasRenderingContext2D | null = null
export function withAlpha(color: string, a: number): string {
  if (!colorCtx) colorCtx = document.createElement('canvas').getContext('2d')
  let c = color
  if (colorCtx) {
    colorCtx.fillStyle = '#000'
    colorCtx.fillStyle = color
    c = String(colorCtx.fillStyle) // '#rrggbb' or 'rgba(r, g, b, a)'
  }
  let r = 0
  let g = 0
  let b = 0
  let a0 = 1
  if (c.charAt(0) === '#' && c.length >= 7) {
    r = parseInt(c.substring(1, 3), 16)
    g = parseInt(c.substring(3, 5), 16)
    b = parseInt(c.substring(5, 7), 16)
  } else {
    const m = c.match(/[\d.]+/g)
    if (m && m.length >= 3) {
      r = +m[0]
      g = +m[1]
      b = +m[2]
      a0 = m[3] != null ? +m[3] : 1
    }
  }
  return 'rgba(' + r + ',' + g + ',' + b + ',' + (a * a0).toFixed(3) + ')'
}

function span(cls: string, parent?: HTMLElement): HTMLElement {
  const s = document.createElement('span')
  s.className = cls
  if (parent) parent.appendChild(s)
  return s
}

function attach(el: HTMLElement): void {
  const st = state
  if (!st || items.has(el)) return
  const item: Item = { el, ids: [], w: 0, h: 0, lens: null, pieces: null, kind: 'backdrop', shape: null, visible: true, scroller: false, isVoid: false, over: 'wallpaper', K: 0, cl: null }
  items.set(el, item)
  // Glass inside glass always sits over content: in WebKit a wallpaper copy
  // there would punch a hole through the parent's veil.
  const nested = !!(el.parentElement && el.parentElement.closest('[data-glass]'))
  const over = nested ? 'content' : el.getAttribute('data-glass-over') || 'wallpaper'
  // Void elements (input, textarea, select, img) cannot hold the lens spans.
  const isVoid = /^(INPUT|TEXTAREA|SELECT|IMG|VIDEO|CANVAS|IFRAME)$/.test(el.tagName)
  const cfg = readConfig(el)
  if (st.mode === 'off') item.kind = 'off'
  else if (gov.level >= ALL_FLAT || (gov.level >= 2 && over === 'content')) item.kind = 'flat'
  // A lens inside a scroll container scrolls away with the content: flat in
  // WebKit; Chromium puts the filter on the element itself (never sliced).
  else if (st.mode === 'mirror') item.kind = over === 'content' || isVoid || cfg.scroller ? 'flat' : 'mirror'
  item.sidesFlat = gov.level >= 1
  item.scroller = cfg.scroller
  item.isVoid = isVoid
  item.over = over
  el.setAttribute('data-lg-el', item.kind)
  if (item.kind === 'off' || item.kind === 'flat') return
  if (cfg.position === 'static' && !isVoid) el.style.position = 'relative'
  st.ro.observe(el)
  st.io.observe(el)
  schedule(item)
}

function clearLens(item: Item): void {
  item.ids.forEach(release)
  item.ids = []
  if (item.lens) item.lens.remove()
  item.lens = null
  item.pieces = null
  item.shape = null
  item.el.style.removeProperty('--lg-filter')
  item.el.removeAttribute('data-lg-shape')
  item.snap = undefined
}

function detach(el: Element): void {
  const item = items.get(el)
  if (!item || !state) return
  clearLens(item)
  state.ro.unobserve(el)
  state.io.unobserve(el)
  el.removeAttribute('data-lg-el')
  items.delete(el)
}

/** Build a whole lens (one filter) for item. */
function buildWhole(item: Item, w: number, h: number, cfg: LensConfig): void {
  const id = wholeFilter(w, h, cfg)
  const val = 'url(#' + id + ')'
  if (item.kind === 'backdrop') {
    item.el.style.setProperty('--lg-filter', val)
  } else {
    const lens = span('lg-lens')
    lens.setAttribute('aria-hidden', 'true')
    // lens (filter) > clip (overflow hidden + contain: paint) > wall. WebKit
    // sizes the filter region from the painted content; without the
    // contained clip a moved wall shifts the whole lens.
    const clip = span('lg-clip', lens)
    const wall = span('lg-wall', clip)
    lens.style.filter = val
    item.el.insertBefore(lens, item.el.firstChild)
    item.lens = lens
    item.pieces = [{ name: 'whole', el: lens, wall }]
  }
  item.ids = [id]
}

/** Build a sliced lens (9 pieces) for item. */
function buildSliced(item: Item, w: number, h: number, cfg0: LensConfig): void {
  const p = lensParams(w, h, cfg0)
  const K = Math.max(p.r, p.bezel)
  const lens = span('lg-lens lg-lens--sliced')
  lens.setAttribute('aria-hidden', 'true')
  const ids: string[] = []
  const pieces: PieceRef[] = []
  // Sliced lenses skip saturation (the centre has no filter at all, the real
  // backdrop shows through its veil, so a saturated rim would leave a seam).
  // The colour split is capped at 2 % (2026-12-14: lit edge, no rainbow); it
  // is zero at the inner end of the bezel, so it leaves no seam either.
  const cfg: LensConfig = { ...cfg0, sat: 1, chroma: Math.min(cfg0.chroma, 0.02) }
  const mix = (a: number) => withAlpha(cfg.veil, a)
  const veilCss = mix(cfg.veilCenter)
  for (const name of PIECES) {
    const pc = span('lg-p lg-p--' + name, lens)
    const piece: PieceRef = { name, el: pc, wall: null }
    if (name === 'c') {
      // Centre: no displacement, no filter, no wallpaper copy: just the veil
      // (matches B = 255 in the maps). Costs nothing per frame.
      pc.style.background = veilCss
      pieces.push(piece)
      continue
    }
    if ((item.kind === 'mirror' || item.sidesFlat) && (name === 'l' || name === 'r')) {
      // WebKit re-runs a filter whenever its wallpaper copy moves, and the
      // long side strips of a panel that scrolls with the page cost ~30 ms
      // per frame. Sides stay clear glass with the veil ramp; the corners and
      // the top and bottom edges keep the lens. Veil ramp = the map's: rim
      // alpha at the edge, smoothstep to the centre alpha over the bezel.
      const stops = [0, 0.25, 0.5, 0.75, 1].map((q) => {
        const t = 1 - q
        return mix(cfg.veilRim + (cfg.veilCenter - cfg.veilRim) * (1 - smooth(t))) + ' ' + Math.round(q * p.bezel) + 'px'
      })
      pc.style.background = 'linear-gradient(to ' + (name === 'l' ? 'right' : 'left') + ', ' + stops.join(', ') + ')'
      pieces.push(piece)
      continue
    }
    const fade = item.kind === 'mirror'
    const key = ['p', name, K, p.r, p.bezel, p.refract, cfg.chroma, p.cfgKey, fade].join('|')
    const id = makeFilter(key, () => buildPieceMap(name, K, p.r, p.bezel, fade), p.refract, cfg.chroma, cfg)
    ids.push(id)
    const val = 'url(#' + id + ')'
    if (item.kind === 'backdrop') {
      pc.style.setProperty('-webkit-backdrop-filter', val)
      pc.style.setProperty('backdrop-filter', val)
    } else pc.style.filter = val
    if (item.kind === 'mirror') piece.wall = span('lg-wall', span('lg-clip', pc))
    pieces.push(piece)
  }
  lens.style.setProperty('--lg-k', K + 'px')
  item.el.insertBefore(lens, item.el.firstChild)
  item.el.setAttribute('data-lg-shape', 'sliced')
  item.lens = lens
  item.pieces = pieces
  item.ids = ids
  item.K = K
}

const pending = new Set<Item>()
let rafId = 0
function schedule(item: Item): void {
  pending.add(item)
  if (!rafId) rafId = requestAnimationFrame(flush)
}

/** Whole vs sliced (exported for tests). */
export function wantsSlices(scroller: boolean, w: number, h: number, K: number, viewportH: number): boolean {
  if (scroller) return false
  if (w < 2 * K + 8 || h < 2 * K + 8) return false
  return h > viewportH * 0.9 || w * h > BIG_AREA
}

function flush(): void {
  rafId = 0
  const list = Array.from(pending)
  pending.clear()
  if (!state) return
  if (!viewport.h) measureViewport()
  // Read phase.
  const reads = list.map((item) => {
    const el = item.el
    return { item, w: Math.round(el.offsetWidth), h: Math.round(el.offsetHeight), cfg: readConfig(el) }
  })
  // Write phase.
  for (const r of reads) {
    const item = r.item
    // items.get(el) === item: a detach + re-attach (registry tagging, an attribute
    // change) leaves the old item in `pending`; building it too left an orphan
    // lens on the element that nobody cleared (double cost per frame).
    if (!item.el.isConnected || !r.w || !r.h || items.get(item.el) !== item) continue
    if (item.kind !== 'backdrop' && item.kind !== 'mirror') continue // flat (governor) or off
    const p = lensParams(r.w, r.h, r.cfg)
    const shape = wantsSlices(item.scroller, r.w, r.h, Math.max(p.r, p.bezel), viewport.h) ? 'sliced' : 'whole'
    const sig = [shape, p.r, p.bezel, p.refract, r.cfg.chroma, p.cfgKey].join('|')
    // Sliced lenses are size independent: a resize only moves pieces (CSS).
    if (!item.dirty && item.shape === 'sliced' && shape === 'sliced' && item.sig === sig) {
      // The bottom clamp is measured from the height: re-clamp on a new height.
      if (item.h !== r.h) item.cl = null
      item.w = r.w
      item.h = r.h
      continue
    }
    if (!item.dirty && item.shape === 'whole' && shape === 'whole' && item.sig === sig && bucket(r.w) === bucket(item.w) && bucket(r.h) === bucket(item.h)) {
      item.w = r.w
      item.h = r.h
      continue
    }
    clearLens(item)
    if (shape === 'sliced') buildSliced(item, r.w, r.h, r.cfg)
    else buildWhole(item, r.w, r.h, r.cfg)
    item.shape = shape
    item.sig = sig
    item.w = r.w
    item.h = r.h
    item.dirty = false
    item.cl = null
    item.pieces?.forEach((pc) => {
      pc.x = pc.y = undefined
    })
  }
  align()
}

// ---------------------------------------------------------------- scroll alignment
// Mirror: move each wall so the copy lines up with the fixed wallpaper.
// Sliced (both modes): clamp the l/c/r pieces to the viewport (plus a margin),
// so a tall panel only renders the part that is on screen.
const viewport = { w: 0, h: 0 }
// Clamp margin above and below the viewport, so a fling scroll never shows an
// unrendered band before the next frame re-clamps. Small on purpose: in
// Chromium every strip pixel is re-filtered each scroll frame, and the 256 px
// quantisation already adds up to a step of slack on each side (a half
// viewport margin made a 900 px window filter ~2000 px tall strips).
function margin(): number {
  return Math.max(96, Math.round(viewport.h * 0.12))
}
function measureViewport(): void {
  const probe = state && state.probe
  viewport.w = document.documentElement.clientWidth
  viewport.h = probe ? probe.offsetHeight : window.innerHeight
  document.documentElement.style.setProperty('--lg-vw', viewport.w + 'px')
  document.documentElement.style.setProperty('--lg-vh', viewport.h + 'px')
}

let alignRaf = 0
function onScroll(): void {
  if (!alignRaf)
    alignRaf = requestAnimationFrame(() => {
      alignRaf = 0
      align()
    })
}

// ---------------------------------------------------------------- frame governor
// Safety net for slow GPUs (old Windows laptops in Electron, mid Android, old
// iPhones): while the user scrolls, sample frame times; if the median of 40
// frames is over 25 ms, degrade and repeat if still slow. Step 1 drops the
// filter from the long side strips of sliced panels (the biggest per-frame
// cost; they keep the veil ramp, corners and top/bottom keep the lens).
// After that, a third of the lenses per step become flat glass (glass over
// content first, then the largest). Opt out for measurements with
// <html data-lg-governor="off">. No work while idle.
// The level is kept per device, so a slow computer does not stutter through
// the same steps on every page load. A new app version or 7 days starts over.
// Glass that appears later follows it: level 1 no side strips, level 2 flat
// over content, level 4 (three rounds of a third) all flat.
const gov = { frames: [] as number[], last: 0, until: 0, raf: 0, level: 0 }
const ALL_FLAT = 4
const LEVEL_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** The bundle's own address: hashed, so it changes with every build. */
const BUILD = import.meta.url

export function savedGlassLevel(build = BUILD, now = Date.now()): number {
  try {
    const raw = localStorage.getItem(GLASS_LEVEL_KEY)
    if (!raw) return 0
    const saved = JSON.parse(raw) as { level?: unknown; build?: unknown; at?: unknown }
    const fresh = saved.build === build && typeof saved.at === 'number' && now - saved.at < LEVEL_TTL_MS
    if (fresh && typeof saved.level === 'number') return saved.level
    localStorage.removeItem(GLASS_LEVEL_KEY)
  } catch {
    // No storage or a broken value: start with the full glass.
  }
  return 0
}

export function saveGlassLevel(level: number, build = BUILD, now = Date.now()): void {
  try {
    // The first save decides the 7 days: more steps do not extend them.
    const at = savedGlassLevel(build, now) ? (JSON.parse(localStorage.getItem(GLASS_LEVEL_KEY)!) as { at: number }).at : now
    localStorage.setItem(GLASS_LEVEL_KEY, JSON.stringify({ level, build, at }))
  } catch {
    // No storage: the level lasts for this page load.
  }
}

function onScrollSample(): void {
  if (document.documentElement.getAttribute('data-lg-governor') === 'off') return
  gov.until = performance.now() + 300
  if (!gov.raf) gov.raf = requestAnimationFrame(sample)
}
function sample(t: number): void {
  if (gov.last) gov.frames.push(t - gov.last)
  gov.last = t
  if (gov.frames.length >= 40) {
    const sorted = gov.frames.slice().sort((a, b) => a - b)
    gov.frames = []
    if (sorted[20] > 25) degrade()
  }
  if (state && performance.now() < gov.until) gov.raf = requestAnimationFrame(sample)
  else {
    gov.raf = 0
    gov.last = 0
    gov.frames = []
  }
}
function degrade(): void {
  const st = state
  if (!st) return
  const live: Item[] = []
  items.forEach((it) => {
    if (it.kind === 'backdrop' || it.kind === 'mirror') live.push(it)
  })
  if (!live.length) return
  const sides = live.filter((it) => it.kind === 'backdrop' && it.shape === 'sliced' && !it.sidesFlat)
  if (sides.length) {
    for (const it of sides) {
      it.sidesFlat = true
      it.dirty = true
      schedule(it)
    }
  } else {
    live.sort((a, b) => Number(b.over === 'content') - Number(a.over === 'content') || b.w * b.h - a.w * a.h)
    for (const it of live.slice(0, Math.ceil(live.length / 3))) {
      clearLens(it)
      it.kind = 'flat'
      it.el.setAttribute('data-lg-el', 'flat')
      st.ro.unobserve(it.el)
    }
  }
  gov.level++
  document.documentElement.setAttribute('data-lg-degraded', String(gov.level))
  saveGlassLevel(gov.level)
}

function align(): void {
  if (!state) return
  const todo: [Item, number, number, number, number][] = []
  items.forEach((item) => {
    if (!item.visible || !item.lens) return
    if (item.kind !== 'mirror' && item.shape !== 'sliced') return
    const el = item.el
    const rect = el.getBoundingClientRect()
    todo.push([item, rect.left + el.clientLeft, rect.top + el.clientTop, rect.width - 2 * el.clientLeft, rect.height - 2 * el.clientTop])
  })
  const dpr = window.devicePixelRatio || 1
  for (const [item, left, top, bw, bh] of todo) {
    if (item.shape === 'sliced' && item.pieces) {
      const K = item.K
      const h = item.h
      // Mirror: WebKit rounds each filter's output out to whole device
      // pixels, so on a panel at a fractional position the filtered top row
      // and the veil below both paint the boundary pixel row (a 1 px light
      // seam on 2x screens). Grow the outer rows/columns a fraction of a
      // pixel so every seam sits on a device pixel. Scrolling moves by whole
      // device pixels, so this changes only when the layout does.
      let kt = K
      let kb = K
      let kl = K
      let kr = K
      if (item.kind === 'mirror') {
        kt = snapSeam(top, K, dpr)
        kb = snapSeam(-(top + bh), K, dpr)
        kl = snapSeam(left, K, dpr)
        kr = snapSeam(-(left + bw), K, dpr)
        const snap = kt + '|' + kb + '|' + kl + '|' + kr
        if (item.snap !== snap) {
          item.snap = snap
          const ls = item.lens!.style
          ls.setProperty('--lg-kt', kt + 'px')
          ls.setProperty('--lg-kb', kb + 'px')
          ls.setProperty('--lg-kl', kl + 'px')
          ls.setProperty('--lg-kr', kr + 'px')
        }
      }
      // Visible band of the middle row, in element coordinates. Quantised to
      // 256 px steps: the strips change size a few times per screen of
      // scrolling, not every frame (each size change re-creates the filter
      // buffers in WebKit).
      const M = margin()
      const Q = 256
      const y0 = Math.max(kt, Math.floor((-top - M) / Q) * Q)
      let y1 = Math.min(h - kb, Math.ceil((viewport.h - top + M) / Q) * Q)
      if (y1 < y0) y1 = y0
      const cl = y0 + ':' + y1
      if (item.cl !== cl) {
        item.cl = cl
        item.lens!.style.setProperty('--lg-y0', y0 + 'px')
        item.lens!.style.setProperty('--lg-y1', h - y1 + 'px')
      }
      if (item.kind !== 'mirror') continue
      for (const pc of item.pieces) {
        if (pc.name === 'whole') continue
        const g = GRID[pc.name]
        const ox = g.col === 'l' ? 0 : g.col === 'r' ? bw - kr : kl
        const oy = g.row === 't' ? 0 : g.row === 'b' ? bh - kb : y0
        setWall(pc, -Math.round((left + ox) * 2) / 2, -Math.round((top + oy) * 2) / 2)
      }
    } else if (item.pieces) {
      setWall(item.pieces[0], -Math.round(left * 2) / 2, -Math.round(top * 2) / 2)
    }
  }
}

/**
 * Width of an outer row/column (nominally K) so the seam at `start + K`
 * lands on a device pixel (exported for tests). For the bottom and right
 * edges pass the negated far edge: the seam then moves toward the centre the
 * same way. At most one device pixel larger than K.
 */
export function snapSeam(start: number, K: number, dpr: number): number {
  const seam = (start + K) * dpr
  const snapped = Math.ceil(seam - 0.01)
  return Math.round((K + (snapped - seam) / dpr) * 1000) / 1000
}

function setWall(pc: PieceRef, x: number, y: number): void {
  if (!pc.wall || (pc.x === x && pc.y === y)) return
  pc.x = x
  pc.y = y
  pc.wall.style.transform = 'translate(' + x + 'px,' + y + 'px)'
}

// ---------------------------------------------------------------- install
// Optional registry: { panel: '.admin-main', pop: { selector: '.menu', over: 'content' } }
// tags matching elements with data-glass (and data-glass-over / -on) so
// CSS-only surfaces and runtime-injected toasts need no JSX change.
function entries(reg: NonNullable<LiquidGlassOptions['registry']>): [GlassVariant, GlassRegistryEntry][] {
  const out: [GlassVariant, GlassRegistryEntry][] = []
  for (const variant of Object.keys(reg) as GlassVariant[]) {
    const spec = reg[variant]
    const list = Array.isArray(spec) ? spec : spec ? [spec] : []
    for (const s of list) out.push([variant, typeof s === 'string' ? { selector: s } : s])
  }
  return out
}

let tagCache: { reg: unknown; list: [GlassVariant, GlassRegistryEntry][]; all: string } | null = null
function tag(root: Element): void {
  const reg = state?.registry
  if (!reg) return
  if (!tagCache || tagCache.reg !== reg) {
    const list = entries(reg)
    tagCache = { reg, list, all: list.map((e) => e[1].selector).join(', ') }
  }
  // One combined check first: most added nodes (rows, cells) hold no glass.
  if (!root.matches(tagCache.all) && !root.querySelector(tagCache.all)) return
  for (const [variant, spec] of tagCache.list) {
    const mark = (n: Element) => {
      if (!n.hasAttribute('data-glass')) n.setAttribute('data-glass', variant)
      if (spec.over && !n.hasAttribute('data-glass-over')) n.setAttribute('data-glass-over', spec.over)
      if (spec.on && !n.hasAttribute('data-glass-on')) n.setAttribute('data-glass-on', spec.on)
    }
    if (root.matches(spec.selector)) mark(root)
    root.querySelectorAll(spec.selector).forEach(mark)
  }
}

function scan(root: Node, selector: string): void {
  if (root.nodeType !== 1) return
  const el = root as Element
  tag(el)
  if (el.matches(selector) && el instanceof HTMLElement) attach(el)
  el.querySelectorAll<HTMLElement>(selector).forEach(attach)
}

let listeners: [EventTarget, string, EventListener, AddEventListenerOptions | boolean | undefined][] = []
function listen(target: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions | boolean): void {
  target.addEventListener(type, fn, opts)
  listeners.push([target, type, fn, opts])
}

const api: LiquidGlass = {
  get mode() {
    return state ? state.mode : null
  },
  refresh,
  destroy,
  stats() {
    let sliced = 0
    items.forEach((it) => {
      if (it.shape === 'sliced') sliced++
    })
    return { elements: items.size, sliced, filters: filters.size, maps: mapCache.size }
  },
}

export function installLiquidGlass(opts: LiquidGlassOptions = {}): LiquidGlass {
  if (state) return api
  if (typeof document === 'undefined' || typeof window === 'undefined') return api
  // jsdom and very old browsers: no observers, nothing to do (CSS flat glass stays).
  if (typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return api
  const selector = opts.selector || '[data-glass]'
  const html = document.documentElement
  const mode = detectMode()
  html.setAttribute('data-lg', mode)
  gov.level = html.getAttribute('data-lg-governor') === 'off' ? 0 : savedGlassLevel()
  if (gov.level) html.setAttribute('data-lg-degraded', String(gov.level))

  const probe = document.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:100lvh;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)

  const ro = new ResizeObserver((list) => {
    for (const e of list) {
      if (e.target === document.body) {
        onScroll()
        continue
      }
      const it = items.get(e.target)
      if (it) schedule(it)
    }
  })
  const io = new IntersectionObserver(
    (list) => {
      for (const e of list) {
        const it = items.get(e.target)
        if (it) it.visible = e.isIntersecting
      }
      onScroll()
    },
    { rootMargin: '200px' },
  )
  const mo = new MutationObserver((records) => {
    const redone = new Set<Element>()
    for (const rec of records) {
      if (rec.type === 'attributes') {
        const t = rec.target as Element
        // Unchanged value, or this element was already redone in this batch.
        if (rec.oldValue === t.getAttribute(rec.attributeName || '') || redone.has(t)) continue
        redone.add(t)
        if (t.matches && t.matches(selector) && t instanceof HTMLElement) {
          if (items.has(t)) detach(t)
          attach(t)
        } else detach(t)
        continue
      }
      rec.addedNodes.forEach((n) => {
        if (n.nodeType === 1 && !(n as Element).classList.contains('lg-lens')) scan(n, selector)
      })
      rec.removedNodes.forEach((n) => {
        if (n.nodeType !== 1) return
        const el = n as Element
        if (items.has(el)) detach(el)
        el.querySelectorAll('[data-lg-el]').forEach(detach)
      })
    }
  })
  // Theme switch: veil colours and tokens change.
  const themeMo = new MutationObserver(() => refresh())
  state = { mode, selector, registry: opts.registry || null, opts, probe, ro, io, mo, themeMo }
  measureViewport()
  // Layout shifts move glass without resizing it: re-align on body resize.
  ro.observe(document.body)

  if (mode !== 'off') {
    // Only mirror walls and clamped slices need scroll work; Chromium with
    // whole lenses does nothing here (align() skips them).
    listen(document, 'scroll', onScroll, { capture: true, passive: true })
    listen(document, 'scroll', onScrollSample, { capture: true, passive: true })
    listen(
      window,
      'resize',
      () => {
        measureViewport()
        onScroll()
      },
      { passive: true },
    )
    // Entry animations (scale/translate) move glass without a resize.
    listen(document, 'animationend', onScroll, true)
    listen(document, 'transitionend', onScroll, true)
  }

  scan(document.body, selector)
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-glass', 'data-glass-over'] })
  themeMo.observe(html, { attributes: true, attributeFilter: ['data-theme'] })

  const mqT = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-transparency: reduce)') : null
  if (mqT && typeof mqT.addEventListener === 'function')
    listen(mqT, 'change', () => {
      destroy()
      installLiquidGlass(opts)
    })
  return api
}

function refresh(el?: Element): void {
  if (!state) return
  const list = el ? [items.get(el)].filter((x): x is Item => !!x) : Array.from(items.values())
  for (const it of list) {
    it.dirty = true
    schedule(it)
  }
}

function destroy(): void {
  if (!state) return
  Array.from(items.keys()).forEach(detach)
  state.ro.disconnect()
  state.io.disconnect()
  state.mo.disconnect()
  state.themeMo.disconnect()
  for (const l of listeners) l[0].removeEventListener(l[1], l[2], l[3])
  listeners = []
  state.probe.remove()
  filters.forEach((f) => f.el.remove())
  filters.clear()
  document.documentElement.removeAttribute('data-lg')
  state = null
}
