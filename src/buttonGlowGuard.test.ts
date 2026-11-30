// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Inga knappar med sken under sig (ägaren 2026-11-30). Plana, rena knappar:
 * ingen box-shadow med förskjutning eller oskärpa, ingen drop-shadow, ingen
 * elevationstoken och ingen lyft-på-hover på knappliknande kontroller.
 * Fokusringar (0 0 0 Npx) och hårfina inre linjer (inset) är tillåtna. Kort,
 * dialoger och glasytor behåller sina skuggor: bara knappväljare granskas.
 */
const ROOT = fileURLToPath(new URL('../', import.meta.url))

function cssFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith('.css') ? [p] : []
  })
}

// Selektorer som är knappar eller beter sig som knappar.
const BUTTONISH =
  /\.btn\b|\bbutton\b|\.row-action|-btn\b|-btn[.:\s,[]|\.cta\b|\.auth-submit|\.admin-nav-item|\.appearance-toggle|\.sk-chip|\.board-chip|\.move-table|\.mk-tab|\.mk-swatch|\.backdrop-swatch|\.bg-preview-nav|\.lightbox-close|\.help-launcher|\.compact-select|\.switch\b|\.to-map-table|\.to-map-top|\.scene-table|\.to-tile|\.to-tstep|\.to-table-chip|\.to-table-row|\.bq-dock__disc|\.pset-kind-btn|\.pset-add-plus|\.pset-pick-tile|\.orders-views|\.kds-stations|\[data-glide\]|\.table-chip-link|\.mk-starter|\.desktop-app__list a|\.bq-btn|\.sk-export|\.tool-btn|\[data-glass='control'\]/
// Elevationstokens som ger sken under en yta.
const GLOW_TOKEN = /var\(--(elev-\d|shadow(-lg)?|lg-shadow|dock-shadow|liquid-depth|bq-shadow-(sm|md|lg))\b/

function layers(v: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of v) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** En skuggskikt är sken om den ligger utanför (inte inset) med förskjutning eller oskärpa. */
export function isGlowLayer(layer: string): boolean {
  if (/^none$/i.test(layer) || /^inset\b|\binset$/i.test(layer)) return false
  if (GLOW_TOKEN.test(layer)) return true
  const nums = layer.replace(/(rgba?|hsla?|color-mix|var)\([^)]*(\([^)]*\))?[^)]*\)/gi, '').match(/-?\d*\.?\d+(px|rem|em)?/g) ?? []
  const [x = '0', y = '0', blur = '0'] = nums
  return parseFloat(x) !== 0 || parseFloat(y) !== 0 || parseFloat(blur) !== 0
}

type Hit = { file: string; selector: string; decl: string }

function scan(): Hit[] {
  const hits: Hit[] = []
  for (const file of cssFiles(join(ROOT, 'src'))) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const re = /([^{}]+)\{([^{}]*)\}/g
    let m: RegExpExecArray | null
    while ((m = re.exec(css))) {
      const selector = m[1].trim().replace(/\s+/g, ' ')
      if (!BUTTONISH.test(selector)) continue
      // Hoppa över fokus (ringen) och pseudoelement för spår; kontroller granskas i grundläge, hover och active.
      // Delar med fokus hoppas över per del, så en kombinerad hover + focus-regel granskas ändå.
      const parts = selector.split(',').map((x) => x.trim()).filter((x) => !/:focus-visible|:focus-within|::-webkit|::-moz/.test(x))
      if (!parts.some((x) => BUTTONISH.test(x))) continue
      for (const d of m[2].split(';')) {
        const mm = d.match(/^\s*(box-shadow|filter|translate|transform|--lg-shadow)\s*:\s*([\s\S]+)$/)
        if (!mm) continue
        const prop = mm[1]
        const value = mm[2].replace(/\s*!important/, '').trim().replace(/\s+/g, ' ')
        const where = `${file.slice(ROOT.length)} :: ${selector} { ${prop}: ${value} }`
        if (prop === 'box-shadow' || prop === '--lg-shadow') {
          if (layers(value).some(isGlowLayer)) hits.push({ file, selector, decl: where })
        } else if (prop === 'filter') {
          if (/drop-shadow\(/.test(value)) hits.push({ file, selector, decl: where })
        } else if (/:hover/.test(selector) && /^0(px)? -\d+(\.\d+)?px|^translateY\(-\d+(\.\d+)?px\)/.test(value)) {
          // Lyft på hover (translate: 0 -2px eller translateY(-1px)).
          hits.push({ file, selector, decl: where })
        }
      }
    }
  }
  return hits
}

describe('button glow guard: flat buttons, no light underneath', () => {
  it('recognises glow and flat shadow layers', () => {
    expect(isGlowLayer('0 10px 24px -14px rgb(var(--cta-rgb) / 0.9)')).toBe(true)
    expect(isGlowLayer('0 2px 6px -2px rgba(0, 0, 0, 0.35)')).toBe(true)
    expect(isGlowLayer('0 0 10px 4px rgba(0,0,0,.2)')).toBe(true)
    expect(isGlowLayer('var(--elev-1)')).toBe(true)
    expect(isGlowLayer('0 0 0 3px var(--focus)')).toBe(false)
    expect(isGlowLayer('inset 0 1px 0 rgba(255,255,255,.4)')).toBe(false)
    expect(isGlowLayer('var(--liquid-edge)')).toBe(false)
    expect(isGlowLayer('none')).toBe(false)
  })

  it('finds the button rules (sanity)', () => {
    const files = cssFiles(join(ROOT, 'src'))
    expect(files.length).toBeGreaterThan(20)
    expect(BUTTONISH.test('.btn.primary:hover:not(:disabled)')).toBe(true)
  })

  it('no button selector casts a shadow, drop-shadow or hover lift', () => {
    expect(scan().map((h) => h.decl)).toEqual([])
  })
})
