// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { frostedOutputs, hasBlur, stripBlur } from '../scripts/no-blur.mjs'

/**
 * Riktigt glas, aldrig oskärpa (ägaren 2026-11-29). Ingen CSS, TS eller JS i
 * appen (src, index.html, public, desktop, scripts) får frosta: ingen
 * blur() i filter eller backdrop-filter, inget backdropFilter med blur från
 * script, inga Tailwind-klasser backdrop-blur/blur-*, inget feGaussianBlur.
 * Glaset är shared/liquidGlass (en lins, ingen oskärpa). element.blur() och
 * 'blur'-händelser är tillåtna.
 */
const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SKIP = new Set(['node_modules', 'dist', 'build', 'release', 'out', '.vite', '.vitest'])
const EXT = /\.(css|scss|ts|tsx|js|jsx|cjs|mjs|html|svg)$/

function files(dir: string): string[] {
  if (!existsSync(dir)) return []
  if (statSync(dir).isFile()) return [dir]
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return []
    const p = join(dir, name)
    return statSync(p).isDirectory() ? files(p) : EXT.test(name) ? [p] : []
  })
}

const SOURCES = ['src', 'index.html', 'public', 'desktop', 'scripts'].flatMap((d) => files(join(ROOT, d)))
// This file and the plugin describe the patterns they look for.
const SELF = [join(ROOT, 'src/glassGuard.test.ts'), join(ROOT, 'scripts/no-blur.mjs')]

const RULES: [string, RegExp][] = [
  ['blur() in a filter', /[^.a-zA-Z]blur\(/],
  ['feGaussianBlur', /feGaussianBlur/],
  ['backdropFilter with blur', /backdropFilter\s*[:=][^;\n]*blur/i],
  ['Tailwind blur class', /(^|[\s"'`])(backdrop-blur(-[a-z0-9[\]]+)?|blur-[a-z0-9[\]]+)(?=[\s"'`])/],
]

function strip(text: string, file: string): string {
  // Comments describe the old blur; only code counts.
  let t = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')
  if (!file.endsWith('.css') && !file.endsWith('.html') && !file.endsWith('.svg')) t = t.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
  return t
}

describe('glass guard: no CSS blur anywhere', () => {
  it('scans the app (sanity: the glass engine and its CSS are found)', () => {
    const rel = SOURCES.map((f) => f.slice(ROOT.length))
    expect(rel).toContain('src/shared/liquidGlass/engine.ts')
    expect(rel).toContain('src/shared/liquidGlass/liquid-glass.css')
    expect(rel).toContain('desktop/updates.cjs')
  })

  for (const [name, re] of RULES) {
    it(`has no ${name}`, () => {
      const offenders: string[] = []
      for (const f of SOURCES) {
        if (SELF.includes(f)) continue
        const lines = strip(readFileSync(f, 'utf8'), f).split('\n')
        lines.forEach((line, i) => {
          if (re.test(line)) offenders.push(`${f.slice(ROOT.length)}:${i + 1}: ${line.trim().slice(0, 120)}`)
        })
      }
      expect(offenders).toEqual([])
    })
  }

  it('the old noise refraction and the desktop see-through page are gone', () => {
    const offenders = SOURCES.filter((f) => !SELF.includes(f) && !/\.test\.tsx?$/.test(f)).filter((f) =>
      /glass-refract|installGlassFilter|id="booqy-glass"|#booqy-glass|is-desktop-glass\b[^'"]|--blur-(main|side|pop|modal)/.test(strip(readFileSync(f, 'utf8'), f)),
    )
    expect(offenders.map((f) => f.slice(ROOT.length))).toEqual([])
  })

  it('ships no blur from the vendored @booqy/brand stylesheet (scripts/no-blur.mjs)', () => {
    const brand = join(ROOT, 'node_modules/@booqy/brand/dist/brand.css')
    if (!existsSync(brand)) return
    const css = readFileSync(brand, 'utf8')
    const out = stripBlur(css)
    expect(hasBlur(out)).toBe(false)
    // Everything else of the stylesheet is still there.
    expect(out.length).toBeGreaterThan(css.length * 0.95)
    expect(out).toContain('.bq-skel-block{')
  })

  it('the static brand stylesheet is stripped the same way, and nothing imports brand internals', () => {
    const dir = join(ROOT, 'node_modules/@booqy/brand/dist/static')
    for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.css')) : []) {
      expect(hasBlur(stripBlur(readFileSync(join(dir, f), 'utf8')))).toBe(false)
    }
    const deep = SOURCES.filter((f) => !SELF.includes(f) && /@booqy\/brand\/(dist|src)\b|brand-static/.test(strip(readFileSync(f, 'utf8'), f)))
    expect(deep.map((f) => f.slice(ROOT.length))).toEqual([])
  })

  it('the build fails on frosted output (CSS blur, Gaussian blur or #booqy-glass in JS)', () => {
    expect(
      frostedOutputs({
        'assets/a.css': { type: 'asset', source: '.a{color:red}/* blur(4px) */' },
        'assets/a.js': { type: 'chunk', code: 'const a="feDisplacementMap"' },
      }),
    ).toEqual([])
    expect(
      frostedOutputs({
        'assets/b.css': { type: 'asset', source: '.b{backdrop-filter:blur(24px)}' },
        'assets/c.js': { type: 'chunk', code: 'n("feGaussianBlur")' },
        'assets/d.js': { type: 'chunk', code: 'x.id="booqy-glass"' },
      }),
    ).toEqual(['assets/b.css', 'assets/c.js', 'assets/d.js'])
  })

  it('stripBlur removes declarations and @supports probes, keeps the rest', () => {
    const css =
      '.a{color:red;-webkit-backdrop-filter:blur(24px)saturate(1.4);backdrop-filter:blur(24px)saturate(1.4);padding:1px}' +
      '.b{filter:blur(4px)}.c{filter:drop-shadow(0 1px 2px #000)}' +
      '@supports not ((-webkit-backdrop-filter:blur(1px)) or (backdrop-filter:blur(1px))){.a{background:red}}.d{margin:0}'
    const out = stripBlur(css)
    expect(hasBlur(out)).toBe(false)
    expect(out).toContain('.a{color:red;padding:1px}')
    expect(out).toContain('.c{filter:drop-shadow(0 1px 2px #000)}')
    expect(out).toContain('.d{margin:0}')
    expect(out).not.toContain('@supports')
  })
})
