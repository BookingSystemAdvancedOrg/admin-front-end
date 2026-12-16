import { describe, expect, it } from 'vitest'
import { nextInterval } from './BusinessHoursEditor'

describe('nextInterval', () => {
  it('starts an empty day at 11-22', () => {
    expect(nextInterval([])).toEqual({ opensAt: '11:00', closesAt: '22:00' })
  })

  it('places the new interval after lunch without overlapping', () => {
    expect(nextInterval([{ opensAt: '11:00', closesAt: '14:00' }])).toEqual({ opensAt: '17:00', closesAt: '21:00' })
  })

  it('caps the new interval before midnight', () => {
    expect(nextInterval([{ opensAt: '12:00', closesAt: '22:00' }])).toEqual({ opensAt: '23:00', closesAt: '23:59' })
  })

  it('falls back to 17-22 after an interval that runs past midnight', () => {
    expect(nextInterval([{ opensAt: '20:00', closesAt: '02:00' }])).toEqual({ opensAt: '17:00', closesAt: '22:00' })
  })
})
