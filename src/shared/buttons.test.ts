// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(join(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const index = read('../index.css')
const admin = read('admin.css')
const confirm = read('confirmDialog.css')

type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const mix = (a: Rgb, b: Rgb, share: number) => a.map((v, i) => v * share + b[i] * (1 - share)) as Rgb
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)

/** Färgtoken i index.css, ljust eller mörkt (--on-accent är --bq-snow i ljust). */
function token(name: string, dark: boolean): Rgb {
  const block = dark ? index.slice(index.indexOf(":root[data-theme='dark'] {")) : index
  const value = new RegExp(`${name}:\\s*(#[0-9a-f]{6}|var\\(--bq-snow\\))`).exec(block)![1]
  return rgb(value.startsWith('#') ? value : '#fdfaf6')
}
const share = (css: string, selector: string) => {
  const at = css.indexOf(selector)
  expect(at, selector).toBeGreaterThan(-1)
  return Number(/color-mix\(in srgb, var\(--[a-z]+\) (\d+)%/.exec(css.slice(at))![1]) / 100
}

describe.each([
  ['light', false, '#fdfaf6', '#000000'],
  ['dark', true, '#2a1d16', '#ffffff'],
] as const)('buttons in %s', (_name, dark, surface, press) => {
  it('the danger button stays red under the pointer, with a readable label', () => {
    const danger = token('--danger', dark)
    const label = token('--on-accent', dark)
    expect(contrast(danger, label)).toBeGreaterThanOrEqual(4.5)
    // Lika tung som .btn.primary:hover:not(:disabled) räcker inte: den här måste vinna.
    for (const state of ['hover', 'active']) {
      const s = share(confirm, `.btn.primary[data-danger='true']:not(:disabled):${state} {`)
      expect(contrast(mix(danger, rgb(press), s), label)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a disabled primary keeps a fill stronger than the outline button and a readable label', () => {
    const s = share(admin, '.btn.primary:disabled {')
    expect(s).toBeGreaterThan(0.08)
    expect(contrast(mix(token('--ink', dark), rgb(surface), s), token('--muted', dark))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('the quiet button', () => {
  it('is filled with the sand of --pill, with a readable label in both themes', () => {
    expect(index).toMatch(/--btn-quiet:\s*var\(--pill\)/)
    expect(admin).toMatch(/\.btn\.outline \{\s*background: var\(--btn-quiet\)/)
    for (const dark of [false, true]) expect(contrast(token('--pill', dark), token('--ink', dark))).toBeGreaterThanOrEqual(4.5)
  })

  it('the dark primary stands 3:1 against the card and keeps white text readable', () => {
    expect(contrast(token('--cta', true), token('--surface', true))).toBeGreaterThanOrEqual(3)
    for (const name of ['--cta', '--cta-hover', '--cta-active']) expect(contrast(token(name, true), rgb('#ffffff'))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('focus ring', () => {
  it('is one 2 px ink outline, without a shadow ring', () => {
    const rule = /:focus-visible\s*\{([^}]*)\}/.exec(index)![1]
    expect(rule).toMatch(/outline:\s*2px solid var\(--ink\)/)
    expect(rule).toMatch(/outline-offset:\s*2px/)
    expect(rule).not.toMatch(/box-shadow/)
  })
})
