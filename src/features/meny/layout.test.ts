import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/features/meny/meny.css', 'utf8')

describe('meny.css category headers', () => {
  it('sticks the whole row in the card layout, where the cell alone has nowhere to slide', () => {
    const cards = css.slice(css.indexOf('@container meny-list (max-width: 600px)'))
    const row = /\.meny-table tr\.meny-group \{([^}]*)\}/.exec(cards)?.[1] ?? ''
    expect(row).toMatch(/position: sticky/)
    expect(row).toMatch(/top: var\(--meny-top/)
  })
})

describe('meny.css dish dialog title', () => {
  it('keeps the Aktiv switch inside the row: the shared toggle row is full width by default', () => {
    expect(/\.meny-dish-head \.meny-active \{([^}]*)\}/.exec(css)?.[1]).toMatch(/width: auto/)
  })
})
