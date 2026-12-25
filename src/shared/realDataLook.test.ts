import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Fel som bara syntes med riktig data (godkännandet på dev 25 december 2026). */
const read = (file: string) => readFileSync(resolve(__dirname, '..', file), 'utf8')

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('look with real data', () => {
  it('draws the marketing bars at 3:1 on the light and the dark card', () => {
    const css = read('features/marknadsforing/marknadsforing.css')
    const [light, dark] = [...css.matchAll(/--mk-visits:\s*(#[0-9a-f]{6})/g)].map((m) => m[1])
    expect(contrast(light, '#fffcf7')).toBeGreaterThanOrEqual(3)
    expect(contrast(dark, '#2b1c13')).toBeGreaterThanOrEqual(3)
    expect(css).toMatch(/\.mk-bar \{\s*fill: var\(--mk-visits\)/)
  })

  it('gives the tables of a booking their own width below the button on the phone', () => {
    expect(read('features/bokningar/bokningar.css')).toMatch(/'time guest guest action'\s*'time pers tables tables'/)
  })

  it('lets the time chips wrap instead of overflowing on the smallest phone', () => {
    expect(read('features/layout-editor/floor-booking.css')).toMatch(/repeat\(auto-fill, minmax\(68px, 1fr\)\)/)
  })

  it('keeps finished bookings readable', () => {
    const muted = /\.booking-row\.muted td \{[^}]*opacity:\s*([\d.]+)/.exec(read('features/bokningar/bokningar.css'))
    expect(Number(muted?.[1])).toBeGreaterThanOrEqual(0.8)
  })

  it('shrinks the table sign with the tilt in the booking map, never below its readable size', () => {
    const css = read('features/layout-editor/layout-scene.css')
    expect(css).toMatch(/--label-fit: min\(1, max\(cos\(var\(--tilt, 0deg\)\), calc\(1 \/ var\(--zoom, 1\)\)\)\)/)
    // The sign itself is shared with the editor: drawn at --px and scaled back, times the fit.
    expect(css).not.toMatch(/\.table-labels \{[^}]*transform:/)
    const sign = read('features/layout-editor/layout-editor.css').match(/\n\.table-labels \{[^}]*\}/)![0]
    expect(sign).toMatch(/--sign: calc\(var\(--label-fit, 1\) \/ var\(--px\)\);/)
    expect(sign).toMatch(/transform:[^;]*scale\(var\(--sign\)\);/)
  })

  it('paints the state of a table on a solid top, so the body never shines through', () => {
    const css = read('features/layout-editor/layout-scene.css')
    for (const state of ['free', 'small']) expect(css).toMatch(new RegExp(`linear-gradient\\(var\\(--floor-${state}, [^;]*\\) var\\(--surface\\);`))
  })

  it('puts the number beside the seats on the low 3D tables of the layout editor', () => {
    expect(read('features/layout-editor/layout-editor.css')).toMatch(/\.floor-world\.is-3d \.table-labels \{\s*flex-flow: row wrap;/)
  })
})
