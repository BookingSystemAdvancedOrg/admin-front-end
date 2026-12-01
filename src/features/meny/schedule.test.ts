import { describe, expect, it } from 'vitest'
import {
  dishStatus,
  effectiveActive,
  pauseError,
  pausePresetOf,
  pauseUntil,
  dishStatusLabel,
  matchesStatus,
  utcToZonedInput,
  zonedInputToUtc,
} from './schedule'

const TZ = 'Europe/Stockholm'

describe('zonedInputToUtc', () => {
  it('converts winter and summer time', () => {
    expect(zonedInputToUtc('2026-01-15T11:00', TZ)).toBe('2026-01-15T10:00:00Z')
    expect(zonedInputToUtc('2026-07-01T11:00', TZ)).toBe('2026-07-01T09:00:00Z')
  })

  it('rejects the spring gap on 2026-03-29', () => {
    expect(zonedInputToUtc('2026-03-29T01:59', TZ)).toBe('2026-03-29T00:59:00Z')
    expect(zonedInputToUtc('2026-03-29T02:00', TZ)).toBeNull()
    expect(zonedInputToUtc('2026-03-29T02:30', TZ)).toBeNull()
    expect(zonedInputToUtc('2026-03-29T03:00', TZ)).toBe('2026-03-29T01:00:00Z')
  })

  it('takes the earlier instant in the autumn fold on 2026-10-25', () => {
    expect(zonedInputToUtc('2026-10-25T02:30', TZ)).toBe('2026-10-25T00:30:00Z')
    expect(zonedInputToUtc('2026-10-25T03:00', TZ)).toBe('2026-10-25T02:00:00Z')
  })

  it('rejects malformed input', () => {
    expect(zonedInputToUtc('', TZ)).toBeNull()
    expect(zonedInputToUtc('2026-10-25 02:30', TZ)).toBeNull()
  })
})

describe('utcToZonedInput', () => {
  it('round trips outside the DST switches', () => {
    for (const v of ['2026-01-15T11:00', '2026-07-01T23:59', '2026-12-31T00:00']) {
      expect(utcToZonedInput(zonedInputToUtc(v, TZ), TZ)).toBe(v)
    }
  })

  it('shows both fold instants as the same wall time', () => {
    expect(utcToZonedInput('2026-10-25T00:30:00Z', TZ)).toBe('2026-10-25T02:30')
    expect(utcToZonedInput('2026-10-25T01:30:00Z', TZ)).toBe('2026-10-25T02:30')
  })

  it('is empty for no bound', () => {
    expect(utcToZonedInput(null, TZ)).toBe('')
  })
})

describe('dishStatus', () => {
  const at = (iso: string) => new Date(iso)
  const dish = { active: true, availableFrom: '2026-11-01T10:00:00Z', availableUntil: '2026-11-01T13:00:00Z' }

  it('uses an inclusive start and an exclusive end', () => {
    expect(dishStatus(dish, at('2026-11-01T09:59:59Z'))).toBe('scheduled')
    expect(dishStatus(dish, at('2026-11-01T10:00:00Z'))).toBe('active')
    expect(dishStatus(dish, at('2026-11-01T12:59:59Z'))).toBe('active')
    expect(dishStatus(dish, at('2026-11-01T13:00:00Z'))).toBe('expired')
  })

  it('lets the toggle win and treats null as no bound', () => {
    expect(dishStatus({ ...dish, active: false }, at('2026-11-01T11:00:00Z'))).toBe('off')
    expect(dishStatus({ active: true, availableFrom: null, availableUntil: null }, at('2030-01-01T00:00:00Z'))).toBe('active')
  })

  it('labels in the location time zone', () => {
    expect(dishStatusLabel(dish, at('2026-11-01T09:00:00Z'), TZ)).toBe('Schemalagd (startar 1 nov. 11:00)')
    expect(dishStatusLabel(dish, at('2026-11-01T14:00:00Z'), TZ)).toBe('Utgången (slutade 1 nov. 14:00)')
    expect(dishStatusLabel({ ...dish, active: false }, at('2026-11-01T11:00:00Z'), TZ)).toBe('Av')
  })
})

describe('matchesStatus', () => {
  it('keeps the old active/inactive result for dishes without a schedule', () => {
    expect(matchesStatus('active', 'active')).toBe(true)
    expect(matchesStatus('active', 'off')).toBe(false)
    expect(matchesStatus('inactive', 'off')).toBe(true)
    expect(matchesStatus('inactive', 'active')).toBe(false)
  })

  it('filters scheduled and expired dishes', () => {
    expect(matchesStatus('scheduled', 'scheduled')).toBe(true)
    expect(matchesStatus('expired', 'expired')).toBe(true)
    expect(matchesStatus('active', 'expired')).toBe(false)
    expect(matchesStatus('inactive', 'expired')).toBe(false)
    expect(matchesStatus('alla', 'expired')).toBe(true)
  })
})

describe('pauseUntil', () => {
  it('rest of day ends 05:00 local the next morning, or today before 05:00', () => {
    // 2026-12-01 20:00 UTC = 21:00 Stockholm
    expect(pauseUntil('rest', new Date('2026-12-01T20:00:00Z'), TZ)).toBe('2026-12-02T04:00:00Z')
    // 02:00 local on the 2nd: still tonight, ends 05:00 the same day
    expect(pauseUntil('rest', new Date('2026-12-02T01:00:00Z'), TZ)).toBe('2026-12-02T04:00:00Z')
    // exactly 05:00 local: next day
    expect(pauseUntil('rest', new Date('2026-12-02T04:00:00Z'), TZ)).toBe('2026-12-03T04:00:00Z')
  })

  it('tomorrow is the same 05:00 one calendar day later', () => {
    expect(pauseUntil('tomorrow', new Date('2026-12-01T20:00:00Z'), TZ)).toBe('2026-12-03T04:00:00Z')
  })

  it('uses calendar days across the spring DST change (2026-03-29)', () => {
    // 28 Mar 21:00 local (CET): rest = 29 Mar 05:00 CEST = 03:00Z
    expect(pauseUntil('rest', new Date('2026-03-28T20:00:00Z'), TZ)).toBe('2026-03-29T03:00:00Z')
    // tomorrow = 30 Mar 05:00 CEST = 03:00Z (23 h after, not 24)
    expect(pauseUntil('tomorrow', new Date('2026-03-28T20:00:00Z'), TZ)).toBe('2026-03-30T03:00:00Z')
    // from 27 Mar evening, tomorrow crosses the change: 29 Mar 05:00 CEST
    expect(pauseUntil('tomorrow', new Date('2026-03-27T20:00:00Z'), TZ)).toBe('2026-03-29T03:00:00Z')
  })

  it('uses calendar days across the autumn change (2026-10-25)', () => {
    expect(pauseUntil('tomorrow', new Date('2026-10-24T20:00:00Z'), TZ)).toBe('2026-10-26T04:00:00Z')
  })

  it('forever is null, custom converts the local input, empty custom is invalid', () => {
    const now = new Date('2026-12-01T10:00:00Z')
    expect(pauseUntil('forever', now, TZ)).toBeNull()
    expect(pauseUntil('custom', now, TZ, '2026-12-03T14:00')).toBe('2026-12-03T13:00:00Z')
    expect(pauseUntil('custom', now, TZ, '')).toBeUndefined()
    expect(pauseUntil('custom', now, TZ, '2027-03-28T02:30')).toBeUndefined()
  })
})

describe('pauseError', () => {
  const now = new Date('2026-12-01T10:00:00Z')
  it('accepts null and a time within 366 days', () => {
    expect(pauseError(null, now)).toBeNull()
    expect(pauseError('2026-12-01T10:00:01Z', now)).toBeNull()
    expect(pauseError('2027-12-02T10:00:00Z', now)).toBeNull()
  })
  it('rejects past, now, too far ahead and unparsable', () => {
    expect(pauseError('2026-12-01T10:00:00Z', now)).toMatch(/passerat/)
    expect(pauseError('2026-11-30T10:00:00Z', now)).toMatch(/passerat/)
    expect(pauseError('2027-12-03T10:00:00Z', now)).toMatch(/366/)
    expect(pauseError(undefined, now)).toMatch(/Välj/)
  })
})

describe('pause status', () => {
  const base = { active: false, availableFrom: null, availableUntil: null }
  const now = new Date('2026-12-02T12:00:00Z')

  it('shows "Av till ..." with the paused time, plain "Av" when indefinite', () => {
    expect(dishStatusLabel({ ...base, inactiveUntil: '2026-12-03T13:00:00Z' }, now, TZ)).toBe('Av till 3 dec. 14:00')
    expect(dishStatusLabel({ ...base, inactiveUntil: null }, now, TZ)).toBe('Av')
    expect(dishStatus({ ...base }, now)).toBe('off')
  })

  it('a lapsed pause is active again, a future one is not', () => {
    expect(effectiveActive({ ...base, inactiveUntil: '2026-12-02T11:59:59Z' }, now)).toBe(true)
    expect(effectiveActive({ ...base, inactiveUntil: '2026-12-02T12:00:00Z' }, now)).toBe(true)
    expect(effectiveActive({ ...base, inactiveUntil: '2026-12-02T12:00:01Z' }, now)).toBe(false)
    expect(dishStatus({ ...base, inactiveUntil: '2026-12-02T11:00:00Z' }, now)).toBe('active')
    expect(dishStatusLabel({ ...base, inactiveUntil: '2026-12-02T11:00:00Z' }, now, TZ)).toBe('Aktiv')
  })

  it('a lapsed pause still obeys the availability window', () => {
    const d = { ...base, inactiveUntil: '2026-12-02T11:00:00Z', availableUntil: '2026-12-02T11:30:00Z' }
    expect(dishStatus(d, now)).toBe('expired')
  })
})

describe('pausePresetOf', () => {
  const now = new Date('2026-12-01T20:00:00Z')
  it('maps a stored pause back to its option', () => {
    expect(pausePresetOf(null, now, TZ)).toBe('forever')
    expect(pausePresetOf('2026-12-02T04:00:00Z', now, TZ)).toBe('rest')
    expect(pausePresetOf('2026-12-03T04:00:00Z', now, TZ)).toBe('tomorrow')
    expect(pausePresetOf('2026-12-05T10:00:00Z', now, TZ)).toBe('custom')
  })
})
