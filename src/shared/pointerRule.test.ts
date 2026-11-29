import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? files(p) : [p]
  })
}

describe('the mouse pointer', () => {
  it('is always the regular arrow: one global rule, no other cursor declarations in the app', () => {
    const css = files(SRC).filter((f) => f.endsWith('.css'))
    const found: string[] = []
    for (const f of css) {
      const text = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of text.matchAll(/(^|[;{\s])cursor\s*:\s*([^;}]+)/g)) found.push(`${f.slice(SRC.length + 1)}: ${m[2].trim()}`)
    }
    expect(found).toEqual(['index.css: default !important'])
  })

  it('is not set from script either', () => {
    const code = files(SRC).filter((f) => /\.(tsx?|jsx?)$/.test(f) && !/\.test\.tsx?$/.test(f))
    const offenders = code.filter((f) => /\.style\.cursor\b|style=\{\{[^}]*\bcursor\s*:/.test(readFileSync(f, 'utf8')))
    expect(offenders.map((f) => f.slice(SRC.length + 1))).toEqual([])
  })

  it('the global rule covers every element and pseudo element', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8')
    expect(css).toMatch(/\*,\s*\*::before,\s*\*::after\s*\{\s*cursor:\s*default\s*!important;\s*\}/)
  })

  it('has no resize grip on any textarea (the grip brings its own resize pointer)', () => {
    const css = files(SRC).filter((f) => f.endsWith('.css'))
    const found: string[] = []
    for (const f of css) {
      const text = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of text.matchAll(/(^|[;{\s])resize\s*:\s*([^;}]+)/g)) {
        if (m[2].trim() !== 'none') found.push(`${f.slice(SRC.length + 1)}: ${m[2].trim()}`)
      }
    }
    expect(found).toEqual([])
    expect(readFileSync(join(SRC, 'index.css'), 'utf8')).toMatch(/textarea\s*\{\s*resize:\s*none;/)
  })

  it('also holds in documents the app writes itself: the poster window, the desktop offline page and toast', () => {
    const rule = /\*,\s*\*::before,\s*\*::after\s*\{\s*cursor:\s*default\s*!important/
    const read = (...p: string[]) => readFileSync(join(SRC, '..', ...p), 'utf8')
    expect(read('src', 'features', 'events-tickets', 'posterPrint.ts')).toMatch(rule)
    expect(read('desktop', 'main.cjs')).toMatch(rule)
    expect(read('desktop', 'updates.cjs')).not.toMatch(/cursor:\s*pointer/)
  })
})
