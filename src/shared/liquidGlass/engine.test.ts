import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  bucket,
  buildFilterGraph,
  createFilterElement,
  fillPieceMap,
  fillWholeMap,
  installLiquidGlass,
  isChromiumUA,
  lensParams,
  pieceSize,
  savedGlassLevel,
  saveGlassLevel,
  snapSeam,
  texel,
  wantsSlices,
  withAlpha,
} from './engine'
import { ADMIN_GLASS } from './registry'
import { GLASS_LEVEL_KEY } from '../storageRegistry'

function px(d: Uint8ClampedArray, cw: number, x: number, y: number) {
  const i = (y * cw + x) * 4
  return [d[i], d[i + 1], d[i + 2], d[i + 3]]
}

describe('displacement map', () => {
  const W = 200
  const H = 120
  const map = new Uint8ClampedArray(W * H * 4)
  fillWholeMap(map, W, H, 1, W, H, 20, 30)

  it('is neutral in the middle (no shift, full centre weight)', () => {
    expect(px(map, W, 100, 60)).toEqual([128, 128, 255, 255])
  })

  it('samples inward at the rim, on every side', () => {
    const [lR] = px(map, W, 1, 60) // left edge: sample to the right
    const [rR] = px(map, W, W - 2, 60) // right edge: sample to the left
    const [, tG] = px(map, W, 100, 1) // top: sample downward
    const [, bG] = px(map, W, 100, H - 2) // bottom: sample upward
    expect(lR).toBeGreaterThan(200)
    expect(rR).toBeLessThan(56)
    expect(tG).toBeGreaterThan(200)
    expect(bG).toBeLessThan(56)
  })

  it('marks outside the rounded corner with B = 0, alpha always opaque', () => {
    const [, , B, A] = px(map, W, 0, 0)
    expect(B).toBe(0)
    expect(A).toBe(255)
  })

  it('bends most at the rim and fades to nothing at the inner end of the bezel', () => {
    const at = (x: number) => Math.abs(px(map, W, x, 60)[0] - 128)
    expect(at(1)).toBeGreaterThan(at(10))
    expect(at(10)).toBeGreaterThan(at(25))
    expect(at(31)).toBe(0)
  })

  it('texel writes R/G/B/A', () => {
    const d = new Uint8ClampedArray(4)
    texel(50, 50, 100, 100, 10, 20, d, 0)
    expect(Array.from(d)).toEqual([128, 128, 255, 255])
  })
})

describe('piece maps (sliced lens)', () => {
  it('corners are K x K, edges 2 x K or K x 2, at device scale', () => {
    expect(pieceSize('tl', 40, 1)).toEqual({ cw: 40, ch: 40 })
    expect(pieceSize('t', 40, 2)).toEqual({ cw: 2, ch: 80 })
    expect(pieceSize('l', 40, 1)).toEqual({ cw: 40, ch: 2 })
  })

  it('fadeSides zeroes the sideways shift at the seam with the side strip', () => {
    const K = 40
    const { cw, ch } = pieceSize('tl', K, 1)
    const plain = new Uint8ClampedArray(cw * ch * 4)
    const faded = new Uint8ClampedArray(cw * ch * 4)
    fillPieceMap(plain, 'tl', K, 28, 40, false, 1)
    fillPieceMap(faded, 'tl', K, 28, 40, true, 1)
    // Bottom row of the top-left corner touches the left strip.
    expect(Math.abs(px(faded, cw, 1, ch - 1)[0] - 128)).toBeLessThanOrEqual(1)
    expect(Math.abs(px(plain, cw, 1, ch - 1)[0] - 128)).toBeGreaterThan(20)
    // Vertical shift is untouched.
    expect(px(faded, cw, 20, 1)[1]).toBe(px(plain, cw, 20, 1)[1])
  })
})

describe('sizes and shapes', () => {
  it('buckets sizes in about 2 % steps', () => {
    expect(bucket(100)).toBe(100)
    expect(bucket(1003)).toBe(1000)
    expect(bucket(1011)).toBe(1020)
    expect(bucket(3)).toBe(4)
  })

  it('caps the bezel and the refraction (no fold-back)', () => {
    const p = lensParams(40, 40, { radius: 999, bezel: 46, refract: 19, sat: 1, veil: '#fff', veilCenter: 0.5, veilRim: 0.1 })
    expect(p.r).toBe(20)
    expect(p.bezel).toBe(15)
    expect(p.refract).toBeCloseTo(15 * 0.42)
  })

  it('slices big and tall surfaces, never scroll containers', () => {
    expect(wantsSlices(false, 1100, 6000, 46, 860)).toBe(true)
    expect(wantsSlices(false, 900, 500, 46, 860)).toBe(true)
    expect(wantsSlices(false, 400, 300, 46, 860)).toBe(false)
    expect(wantsSlices(true, 1100, 6000, 46, 860)).toBe(false)
    expect(wantsSlices(false, 60, 6000, 46, 860)).toBe(false)
  })
})

describe('filter graph', () => {
  it('uses the bounding box region, px primitives, sRGB, and no blur', () => {
    const f = createFilterElement('lg-test')
    buildFilterGraph(f, 'data:image/png;base64,AA', 12, 0.16, { sat: 1.3, veil: '#fdfaf6', veilCenter: 0.6, veilRim: 0.1 })
    expect(f.getAttribute('filterUnits')).toBe('objectBoundingBox')
    expect(f.getAttribute('primitiveUnits')).toBe('userSpaceOnUse')
    expect(f.getAttribute('color-interpolation-filters')).toBe('sRGB')
    expect([f.getAttribute('x'), f.getAttribute('y'), f.getAttribute('width'), f.getAttribute('height')]).toEqual(['0', '0', '1', '1'])
    const img = f.querySelector('feImage')!
    expect(img.hasAttribute('x') || img.hasAttribute('width')).toBe(false)
    // Three displacement passes for the RGB fringe, scales S(1-c), S, S(1+c).
    const scales = Array.from(f.querySelectorAll('feDisplacementMap')).map((n) => Number(n.getAttribute('scale')))
    expect(scales).toEqual([20.16, 24, 27.84])
    expect(f.querySelector('feComponentTransfer feFuncA')?.getAttribute('type')).toBe('discrete')
    expect(f.innerHTML).not.toMatch(/GaussianBlur|blur/i)
  })

  it('one pass without chroma', () => {
    const f = createFilterElement('lg-test2')
    buildFilterGraph(f, '', 10, 0, { sat: 1, veil: '#000', veilCenter: 0.5, veilRim: 0 })
    expect(f.querySelectorAll('feDisplacementMap')).toHaveLength(1)
  })
})

describe('mode detection', () => {
  it('Chromium and Electron get the backdrop lens, iOS browsers and Safari and Firefox do not', () => {
    expect(isChromiumUA('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36')).toBe(true)
    expect(isChromiumUA('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0')).toBe(true)
    expect(isChromiumUA('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0 Electron/38.0 Safari/537.36 BooqyDesktop/1.4.0')).toBe(true)
    expect(isChromiumUA('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 CriOS/140.0 Mobile/15E148 Safari/604.1')).toBe(false)
    expect(isChromiumUA('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15')).toBe(false)
    expect(isChromiumUA('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe(false)
  })
})

describe('withAlpha', () => {
  it('turns hex and rgb() colours into rgba() without color-mix', () => {
    expect(withAlpha('#fdfaf6', 0.5)).toBe('rgba(253,250,246,0.500)')
    expect(withAlpha('rgb(26, 18, 14)', 0.66)).toBe('rgba(26,18,14,0.660)')
    expect(withAlpha('rgba(26, 18, 14, 0.5)', 0.5)).toBe('rgba(26,18,14,0.250)')
  })
})

describe('admin registry', () => {
  it('never turns reading surfaces and floating bars into glass (solid, ds.css)', () => {
    const solid = ['help-panel', 'modal', 'modal-actions--pinned', 'row-menu-list', 'guide-bubble', 'bq-dock', 'bq-bar--stuck', 'to-menu-bar', 'to-sendbar', 'tab-detail', 'to-sheet']
    class Observer {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', Observer)
    vi.stubGlobal('IntersectionObserver', Observer)
    document.body.innerHTML = `<main class="admin-main"></main>${solid.map((c) => `<div class="${c}"></div>`).join('')}`
    const glass = installLiquidGlass({ registry: ADMIN_GLASS })
    try {
      expect(document.querySelector('.admin-main')).toHaveAttribute('data-glass', 'panel')
      for (const c of solid) expect(document.querySelector(`.${c}`), c).not.toHaveAttribute('data-glass')
    } finally {
      glass.destroy()
      document.body.innerHTML = ''
      vi.unstubAllGlobals()
    }
  })

  it('gives every one of them the solid surface', () => {
    const css = ['../ds.css', '../../features/help/helpChat.css'].map((f) => readFileSync(join(__dirname, f), 'utf8')).join('\n')
    for (const c of ['help-panel', 'modal', 'modal-actions--pinned', 'row-menu-list', 'guide-bubble', 'bq-dock', 'bq-bar--stuck', 'to-menu-bar', 'to-sendbar', 'tab-detail', 'to-sheet']) {
      expect(css, c).toMatch(new RegExp(`\\.${c}(,[^{}]*)?\\s*\\{[^{}]*background: var\\(--bq-surface\\)`))
    }
  })

  it('keeps the pinned buttons in the table dialogs solid, so rows never show through them', () => {
    const read = (f: string) => readFileSync(join(__dirname, f), 'utf8')
    expect(read('../../features/bestallningar/tables-board/tablesBoard.css')).toMatch(/\.board-dialog-actions \{[^}]*background: var\(--glass-modal/)
    expect(read('../ds.css')).toMatch(/\.modal,[^{}]*\{[^}]*--glass-modal: var\(--bq-surface\)/)
  })

  it('only names classes the app still draws', () => {
    const src = join(__dirname, '../..')
    const code = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !f.includes('node_modules') && !f.includes('.test.') && !f.endsWith('registry.ts'))
      .map((f) => readFileSync(join(src, f), 'utf8'))
      .join('\n')
    const names = Object.values(ADMIN_GLASS)
      .flat()
      .flatMap((e) => [...(typeof e === 'string' ? e : e!.selector).matchAll(/\.([\w-]+)/g)].map((m) => m[1]))
    expect(names.length).toBeGreaterThan(20)
    expect(names.filter((n) => !new RegExp(`(?<![\\w-])${n}(?![\\w-])`).test(code))).toEqual([])
  })

  it('has no receipt or scrim in it (those are paper and plain tint)', () => {
    const selectors = Object.values(ADMIN_GLASS)
      .flat()
      .map((e) => (typeof e === 'string' ? e : e!.selector))
    for (const s of ['.auth-card', '.stat-tile', '.modal-overlay', '.tab-detail-scrim', '.booqy-curtain', '.palette-backdrop']) {
      expect(selectors).not.toContain(s)
    }
    expect(selectors).toContain('.admin-main')
    expect(selectors).toContain('.admin-sidebar')
  })
})

const offPixel = (v: number) => Math.abs(v - Math.round(v))

describe('sliced seams on device pixels (WebKit mirror)', () => {
  it('grows the outer row so the seam lands on a device pixel', () => {
    // Panel top at 217.640625 css px, K = 46, 2x screen: seam 527.28 -> 528.
    const kt = snapSeam(217.640625, 46, 2)
    expect(kt).toBeGreaterThanOrEqual(46)
    expect(kt).toBeLessThanOrEqual(46.5)
    expect(offPixel((217.640625 + kt) * 2)).toBeLessThan(0.01)
  })
  it('bottom and right edges move the seam toward the centre', () => {
    const bottom = 217.640625 + 1000.3
    const kb = snapSeam(-bottom, 46, 2)
    expect(kb).toBeGreaterThanOrEqual(46)
    expect(offPixel((bottom - kb) * 2)).toBeLessThan(0.01)
  })
  it('leaves an aligned seam alone', () => {
    expect(snapSeam(200, 46, 1)).toBe(46)
    expect(snapSeam(200.5, 46, 2)).toBe(46)
  })
})

describe('frame governor level per device', () => {
  const DAY = 24 * 60 * 60 * 1000
  beforeEach(() => localStorage.clear())

  it('is kept for the same version and forgotten after 7 days', () => {
    saveGlassLevel(1, 'a.js', 0)
    saveGlassLevel(2, 'a.js', 5 * DAY)
    expect(savedGlassLevel('a.js', 6 * DAY)).toBe(2)
    expect(savedGlassLevel('a.js', 7 * DAY)).toBe(0)
    expect(localStorage).toHaveLength(0)
  })

  it('starts over with a new app version, or a broken value', () => {
    saveGlassLevel(3, 'a.js', 0)
    expect(savedGlassLevel('b.js', 1)).toBe(0)
    expect(localStorage).toHaveLength(0)
    localStorage.setItem(GLASS_LEVEL_KEY, '{')
    expect(savedGlassLevel('b.js', 1)).toBe(0)
  })
})
