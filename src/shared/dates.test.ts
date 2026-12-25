import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDay, formatDayTime, formatWeekday } from './dates'

describe('dates', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('writes day, weekday and time without a full stop after the month', () => {
    expect(formatDay('2026-12-18')).toBe('18 dec')
    expect(formatWeekday('2026-12-18')).toBe('fre 18 dec')
    expect(formatDayTime('2026-12-18T10:30:00Z')).toBe('fre 18 dec 11:30')
    expect(formatDayTime('2026-12-18T11:30')).toBe('fre 18 dec 11:30')
    expect(formatDay('2026-01-05')).toBe('5 jan')
  })

  it('follows Stockholm over New Year and shows the year only when it is not this year', () => {
    expect(formatDay('2026-12-31')).toBe('31 dec')
    expect(formatDay('2027-01-01')).toBe('1 jan 2027')
    expect(formatDayTime('2026-12-31T22:59:00Z')).toBe('tors 31 dec 23:59')
    expect(formatDayTime('2026-12-31T23:00:00Z')).toBe('fre 1 jan 2027 00:00')
    // Nyårsnatten i Stockholm är redan nästa år, fast UTC inte är det.
    vi.setSystemTime(new Date('2026-12-31T23:30:00Z'))
    expect(formatDay('2027-01-01')).toBe('1 jan')
    expect(formatDay('2026-12-31')).toBe('31 dec 2026')
  })

  it('gives nothing for a value that is not a date', () => {
    expect(formatDay('')).toBe('')
  })
})
