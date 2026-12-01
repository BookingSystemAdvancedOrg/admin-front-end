// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * EN rullning per sida (testare 2026-12-01: Layout hade två rullningar och en
 * av dem gick inte att använda).
 *  1. Ritytan i Layout får inte fånga vanlig scroll: bara Cmd/Ctrl (zoom) och
 *     Shift (panorera) stoppas, annars är sidans rullning död över planen.
 *  2. Menyn som inte ryms i fönstret släpps in i sidans flöde
 *     (admin-sidebar--flow) i stället för att rulla för sig bredvid sidan.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('en rullning per sida', () => {
  it('ritytans wheel-lyssnare stoppar bara zoom och Shift-panorering', () => {
    const src = read('./features/layout-editor/LayoutEditorPage.tsx')
    const start = src.indexOf('const onWheel = (e: WheelEvent) => {')
    expect(start).toBeGreaterThan(-1)
    const body = src.slice(start, src.indexOf("scene.addEventListener('wheel'", start))
    // Första satsen i lyssnaren får inte vara ett villkorslöst preventDefault.
    const first = body.split('\n')[1].trim()
    expect(first).not.toMatch(/^e\.preventDefault\(\)/)
    // Varje preventDefault ligger inuti ett villkor (ctrl/meta eller shift).
    const calls = body.match(/e\.preventDefault\(\)/g) ?? []
    expect(calls.length).toBe(2)
    expect(body).toMatch(/if \(e\.ctrlKey \|\| e\.metaKey\) \{\s*e\.preventDefault\(\)/)
    expect(body).toMatch(/if \(e\.shiftKey\) \{\s*e\.preventDefault\(\)/)
  })

  it('menyn flyter med sidan när den inte ryms, utan egen rullning', () => {
    const css = read('./shared/brand.css')
    const rule = css.match(/\.admin-sidebar--flow \.admin-sidebar-scroll \{([^}]*)\}/)
    expect(rule, 'regeln för flytande meny saknas').not.toBeNull()
    expect(rule![1]).toMatch(/overflow:\s*visible/)
    const panel = css.match(/\.admin-sidebar\.admin-sidebar--flow,[^{]*\{([^}]*)\}/)
    expect(panel![1]).toMatch(/height:\s*auto/)
    expect(panel![1]).toMatch(/overflow:\s*visible/)
    expect(read('./shared/AdminLayout.tsx')).toContain('admin-sidebar--flow')
  })
})
