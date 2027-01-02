import { describe, expect, it } from 'vitest'
import { formatDay } from './api'

describe('Kunder datum', () => {
  it('is written as in the rest of the admin, and "-" when there is none', () => {
    expect(formatDay('2001-12-20T18:00:00Z')).toBe('20 dec 2001')
    expect(formatDay(null)).toBe('-')
    expect(formatDay('inte ett datum')).toBe('-')
  })
})
