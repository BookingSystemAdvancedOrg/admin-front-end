import { describe, expect, it } from 'vitest'
import { axisTicks, niceMax } from './chartScale'
import type { DayPoint } from './insights'
import { addDays, datesIn } from './stats'
import { groupDays, groupUnit } from './weeks'

describe('axisTicks', () => {
  it('keeps four equal steps when they are whole numbers or money', () => {
    expect(axisTicks(100, 'count')).toEqual([0, 25, 50, 75, 100])
    expect(axisTicks(5000, 'kr')).toEqual([0, 1250, 2500, 3750, 5000])
  })

  it('uses whole numbers for small counts', () => {
    expect(axisTicks(5, 'count')).toEqual([0, 1, 2, 3, 4, 5])
    expect(axisTicks(1, 'count')).toEqual([0, 1])
    expect(axisTicks(25, 'count')).toEqual([0, 5, 10, 15, 20, 25])
  })
})

describe('niceMax', () => {
  it('steps closely enough that the bars fill the plot', () => {
    expect([515, 101, 150, 190, 300, 7, 81].map(niceMax)).toEqual([600, 150, 150, 200, 300, 8, 100])
  })
})

const day = (date: string): DayPoint => ({
  date, bookings: 1, guests: 2, arrived: 0, orders: 0, noShows: 0, cancelled: 0, visits: 0, occupancy: null, revenue: 100,
})
/** `n` dagar med start måndagen den 5 januari 2026. */
const days = (n: number) => datesIn('2026-01-05', addDays('2026-01-05', n - 1)).map(day)

describe('groupDays', () => {
  it('groups by day up to 45 days, by week up to 180 and by month above', () => {
    expect([45, 46, 180, 181].map(groupUnit)).toEqual(['day', 'week', 'week', 'month'])
    expect(groupDays(days(45), undefined, '2027-01-01')).toHaveLength(45)
    const w46 = groupDays(days(46), undefined, '2027-01-01')
    expect(w46).toHaveLength(7)
    expect(w46[0]).toMatchObject({ label: 'v.2', partial: false, sums: { guests: 14, revenue: 700 } })
    expect(w46[6]).toMatchObject({ partial: true, heading: 'v.8, 4 av 7 dagar' })
    expect(groupDays(days(180), undefined, '2027-01-01')).toHaveLength(26)
    const months = groupDays(days(181), undefined, '2027-01-01')
    expect(months.map((m) => m.label)).toEqual(['jan', 'feb', 'mars', 'apr', 'maj', 'juni', 'juli'])
    expect(months[0].heading).toBe('jan, 27 av 31 dagar')
    expect(months[1]).toMatchObject({ partial: false, sums: { guests: 56 } })
  })

  it('says "hittills" for the group that is not over, and pairs the period before by position', () => {
    const current = days(46)
    const before = current.map((d, i) => ({ ...day(addDays(d.date, -49)), guests: i < 7 ? 1 : 3 }))
    const out = groupDays(current, before, current[45].date)
    expect(out[6].heading).toBe('v.8, hittills')
    expect(out[0].previous?.guests).toBe(7)
    expect(out[1].previous?.guests).toBe(21)
    expect(out[6].previous?.guests).toBe(12)
  })
})
