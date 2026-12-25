import { describe, expect, it } from 'vitest'
import { extendOptions, holdProgress, holdSpoken, holdText, holdWindow } from './holdTimer'
import type { TableGuest } from './types'

const START = Date.parse('2026-12-12T17:00:00Z')
const guest = (over: Partial<TableGuest> = {}): TableGuest => ({
  reservationId: 'r1', name: 'Anna', partySize: 2, startTime: '18:00', endTime: '20:00',
  startsAt: '2026-12-12T17:00:00Z', endsAt: '2026-12-12T19:00:00Z', status: 'arrived', ...over,
})
const min = 60_000

describe('holdWindow', () => {
  it('runs from the booked start to the booked end', () => {
    expect(holdWindow(guest(), START + 30 * min)).toEqual({ start: START, end: START + 120 * min })
  })

  it('waits for the start unless the guest is seated', () => {
    expect(holdWindow(guest({ status: 'reserved' }), START - 10 * min)).toBeNull()
    expect(holdWindow(guest(), START - 10 * min)).not.toBeNull()
    expect(holdWindow(guest({ upcoming: true, status: 'reserved' }), START + min)).toBeNull()
    expect(holdWindow(null, START)).toBeNull()
  })

  it('reads the local times when the server sends no UTC', () => {
    const now = new Date(2026, 11, 12, 19, 0).getTime()
    const w = holdWindow(guest({ startsAt: undefined, endsAt: undefined, startTime: '18:30', endTime: '00:30' }), now)!
    expect(w.start).toBe(new Date(2026, 11, 12, 18, 30).getTime())
    expect(w.end).toBe(new Date(2026, 11, 13, 0, 30).getTime())
  })
})

describe('countdown', () => {
  const w = { start: START, end: START + 120 * min }

  it('goes from 0 to 1 and stays red after the end', () => {
    expect(holdProgress(w, START)).toBe(0)
    expect(holdProgress(w, START + 60 * min)).toBe(0.5)
    expect(holdProgress(w, START + 200 * min)).toBe(1)
  })

  it('shows mm:ss, h:mm h and the overrun', () => {
    expect(holdText(w, START + 74 * min + 48_000)).toBe('45:12')
    expect(holdText(w, START + 30 * min)).toBe('1:30 h')
    expect(holdText(w, w.end)).toBe('0:00')
    expect(holdText(w, w.end + 5 * min + 12_000)).toBe('+5:12')
    expect(holdSpoken(w, START + 86 * min)).toBe('34 min kvar')
    expect(holdSpoken(w, w.end + 5 * min)).toBe('5 min över tiden')
  })
})

describe('extendOptions', () => {
  const w = { start: START, end: START + 120 * min }

  it('adds to the booked end and stops 15 minutes before the next booking', () => {
    const opts = extendOptions(guest(), w, START + 60 * min, '2026-12-12T19:45:00Z')
    expect(opts.map((o) => [o.minutes, o.endTime, o.ok])).toEqual([
      [15, '20:15', true], [30, '20:30', true], [60, '21:00', false],
    ])
    expect(extendOptions(guest(), w, START, null).every((o) => o.ok)).toBe(true)
  })

  it('never into the past or past midnight', () => {
    expect(extendOptions(guest(), w, w.end + 20 * min).map((o) => o.ok)).toEqual([false, true, true])
    expect(extendOptions(guest({ endTime: '23:30' }), w, START).map((o) => [o.endTime, o.ok]))
      .toEqual([['23:45', true], ['00:00', true], ['00:30', false]])
  })

  it('passes midnight until closing time on an evening open past it', () => {
    const late = { start: START, end: Date.parse('2026-12-12T22:59:00Z') } // 21:00-23:59
    const closes = '2026-12-12T23:30:00Z' // 00:30
    expect(extendOptions(guest({ startTime: '21:00', endTime: '23:59' }), late, START, null, closes)
      .map((o) => [o.endTime, o.ok])).toEqual([['00:15', true], ['00:30', true], ['01:00', false]])
    const past = { start: START, end: Date.parse('2026-12-12T23:15:00Z') } // 22:15-00:15
    expect(extendOptions(guest({ startTime: '22:15', endTime: '00:15' }), past, START, null, closes)
      .map((o) => [o.endTime, o.ok])).toEqual([['00:30', true], ['00:45', false], ['01:15', false]])
  })

  it('a booking that already ends after midnight gets no later end when the server names no closing time', () => {
    const late = guest({ startTime: '23:00', endTime: '00:30' })
    expect(extendOptions(late, w, START).map((o) => o.ok)).toEqual([false, false, false])
    expect(extendOptions(guest({ startTime: '22:00', endTime: '24:00' }), w, START).every((o) => !o.ok)).toBe(true)
  })
})
