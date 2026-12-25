import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { StatTile } from './StatTile'
import { trendOf } from '../trend'

describe('StatTile', () => {
  it('shows a dash and no trend when the load failed', () => {
    const { container } = render(<StatTile label="Gäster" value="0" failed trend={trendOf(12, 6, 'guests', 'förra veckan')} />)
    expect(container.querySelector('.stat-tile-value')).toHaveTextContent(/^-$/)
    expect(container.querySelector('.stat-tile-delta')).toBeNull()
  })

  it('keeps the trend outside the label, so a narrow tile can put it under the number', () => {
    const { container } = render(<StatTile label="Gäster" value="12" trend={trendOf(12, 6, 'guests', 'förra veckan')} />)
    expect(screen.getByText('Gäster').querySelector('.stat-tile-delta')).toBeNull()
    expect(container.querySelector('.stat-tile > .stat-tile-delta')).toHaveTextContent('%')
  })

  it('counts fast on the pages used during service', () => {
    for (const page of ['bokningar/BokningarPage', 'bestallningar/BestallningarPage', 'bestallningar/tables-board/TablesBoard']) {
      const source = readFileSync(join(__dirname, `../../features/${page}.tsx`), 'utf8')
      const numbers = source.match(/<(StatTile|Num)\b[^\n]*/g) ?? []
      expect(numbers.length, page).toBeGreaterThan(0)
      for (const n of numbers) expect(n, page).toContain('pace="service"')
    }
  })

  it('counts columns from the row\u2019s own width', () => {
    const css = readFileSync(join(__dirname, '../admin.css'), 'utf8')
    expect(css).toMatch(/@container \(min-width: 600px\) \{\s*\.stats-row \{[^}]*repeat\(var\(--stat-cols, 4\)/)
    expect(css.match(/\.stats-row[^{}]*\{[^}]*grid-template-columns/g)).toHaveLength(2)
  })
})
