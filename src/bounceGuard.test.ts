// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Ingen studs (2026-12-14, "the pass"): rörelsen är mekanisk och dämpad.
 * Ingen cubic-bezier vars y går över 1,2 eller under -0,2 (studs eller
 * stor översväng). Den dämpade fjädern --e-spring (motion.css) är en
 * linear()-kurva med 3 % översväng och räknas inte hit.
 */
const ROOT = fileURLToPath(new URL('./', import.meta.url))
const EXT = /\.(css|ts|tsx)$/

function files(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules') return []
    const p = join(dir, name)
    return statSync(p).isDirectory() ? files(p) : EXT.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx') ? [p] : []
  })
}

describe('no bounce easing', () => {
  it('every cubic-bezier stays within a small overshoot', () => {
    const bad: string[] = []
    for (const f of files(ROOT)) {
      const text = readFileSync(f, 'utf8')
      for (const m of text.matchAll(/cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/g)) {
        const y1 = Number(m[2])
        const y2 = Number(m[4])
        if (y1 > 1.2 || y2 > 1.2 || y1 < -0.2 || y2 < -0.2) bad.push(`${relative(ROOT, f)}: ${m[0]}`)
      }
    }
    expect(bad).toEqual([])
  })
})
