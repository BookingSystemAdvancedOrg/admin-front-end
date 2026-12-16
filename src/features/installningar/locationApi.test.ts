import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import * as api from '../../shared/api'
import {
  createLocation,
  emptyBusinessHours,
  getLocation,
  locationChanges,
  updateLocation,
  validateAddress,
  validateBookingDuration,
  validateBusinessHours,
  validateDayIntervals,
  isOvernight,
  validateEmail,
  validateGracePeriod,
  validateName,
  validatePhoneNumber,
  validateTimezone,
} from './locationApi'
import type { Location } from './locationApi'

vi.mock('../../shared/api', async () => {
  const actual =
    await vi.importActual<typeof import('../../shared/api')>('../../shared/api')
  return { ...actual, apiFetch: vi.fn() }
})

const mockedApiFetch = vi.mocked(api.apiFetch)

const baseLocation: Location = {
  locationId: 'loc-1',
  name: 'Central Bistro',
  address: 'Main Street 1, Stockholm',
  email: 'bookings@centralbistro.se',
  phoneNumber: '+46812345678',
  timezone: 'Europe/Stockholm',
  businessHours: emptyBusinessHours(),
  bookingDurationHours: 2,
  gracePeriodHours: 0.25,
  createdBy: 'sub-owner',
  createdAt: '2026-01-01T00:00:00Z',
}

beforeEach(() => {
  mockedApiFetch.mockReset()
})

describe('field validation (mirrors create-location Lambda rules)', () => {
  it('requires a non-blank name and address', () => {
    expect(validateName('')).not.toBeNull()
    expect(validateName('Restaurangen')).toBeNull()
    expect(validateAddress('')).not.toBeNull()
    expect(validateAddress('Gatan 1')).toBeNull()
  })

  it('requires a non-blank timezone', () => {
    expect(validateTimezone('')).not.toBeNull()
    expect(validateTimezone('Europe/Stockholm')).toBeNull()
  })

  it('requires bookingDurationHours to be strictly greater than zero', () => {
    expect(validateBookingDuration(0)).not.toBeNull()
    expect(validateBookingDuration(-1)).not.toBeNull()
    expect(validateBookingDuration(NaN)).not.toBeNull()
    expect(validateBookingDuration(2)).toBeNull()
  })

  it('allows a grace period of 15 to 60 minutes only', () => {
    expect(validateGracePeriod(0.25)).toBeNull()
    expect(validateGracePeriod(1)).toBeNull()
    expect(validateGracePeriod(0)).not.toBeNull()
    expect(validateGracePeriod(1.25)).not.toBeNull()
    expect(validateGracePeriod(-0.5)).not.toBeNull()
    expect(validateGracePeriod(0)).toContain('Väntetiden för sena gäster')
  })

  it('requires a well-formed email address', () => {
    expect(validateEmail('')).not.toBeNull()
    expect(validateEmail('not-an-email')).not.toBeNull()
    expect(validateEmail('bookings@centralbistro.se')).toBeNull()
  })

  it('requires an E.164 phone number', () => {
    expect(validatePhoneNumber('')).not.toBeNull()
    expect(validatePhoneNumber('0701234567')).not.toBeNull()
    expect(validatePhoneNumber('+46701234567')).toBeNull()
  })
})

describe('validateDayIntervals / validateBusinessHours', () => {
  it('accepts an empty (closed) day', () => {
    expect(validateDayIntervals('monday', [])).toBeNull()
  })

  it('accepts hours past midnight and refuses equal times', () => {
    // Lördag 18:00-02:00 closes Sunday 02:00; 17:00-00:00 closes at midnight.
    expect(validateDayIntervals('saturday', [{ opensAt: '18:00', closesAt: '02:00' }])).toBeNull()
    expect(validateDayIntervals('friday', [{ opensAt: '17:00', closesAt: '00:00' }])).toBeNull()
    expect(
      validateDayIntervals('monday', [{ opensAt: '11:00', closesAt: '11:00' }]),
    ).toBe('Måndag: öppnar och stänger på samma tid. Ändra en av tiderna.')
  })

  it('lets only the last interval of a day run past midnight', () => {
    expect(
      validateDayIntervals('saturday', [
        { opensAt: '11:00', closesAt: '14:00' },
        { opensAt: '18:00', closesAt: '02:00' },
      ]),
    ).toBeNull()
    expect(
      validateDayIntervals('saturday', [
        { opensAt: '18:00', closesAt: '02:00' },
        { opensAt: '22:00', closesAt: '23:00' },
      ]),
    ).toBe('Lördag: tiderna får inte överlappa varandra.')
  })

  it('isOvernight: closes before it opens, or at midnight', () => {
    expect(isOvernight({ opensAt: '18:00', closesAt: '02:00' })).toBe(true)
    expect(isOvernight({ opensAt: '18:00', closesAt: '00:00' })).toBe(true)
    expect(isOvernight({ opensAt: '11:00', closesAt: '22:00' })).toBe(false)
  })

  it('isOvernight: an empty or half typed time is not overnight', () => {
    expect(isOvernight({ opensAt: '18:00', closesAt: '' })).toBe(false)
    expect(isOvernight({ opensAt: '18:00', closesAt: '0' })).toBe(false)
    expect(isOvernight({ opensAt: '18:00', closesAt: '01:' })).toBe(false)
    expect(isOvernight({ opensAt: '', closesAt: '02:00' })).toBe(false)
  })

  it('rejects malformed time strings', () => {
    expect(
      validateDayIntervals('monday', [{ opensAt: '9:00', closesAt: '17:00' }]),
    ).not.toBeNull()
    expect(
      validateDayIntervals('monday', [{ opensAt: '25:00', closesAt: '17:00' }]),
    ).not.toBeNull()
  })

  it('rejects overlapping intervals regardless of input order', () => {
    expect(
      validateDayIntervals('monday', [
        { opensAt: '11:00', closesAt: '15:00' },
        { opensAt: '14:00', closesAt: '18:00' },
      ]),
    ).not.toBeNull()
    // Same overlap, given out of order - the validator sorts before checking.
    expect(
      validateDayIntervals('monday', [
        { opensAt: '14:00', closesAt: '18:00' },
        { opensAt: '11:00', closesAt: '15:00' },
      ]),
    ).not.toBeNull()
  })

  it('accepts back-to-back non-overlapping intervals', () => {
    expect(
      validateDayIntervals('monday', [
        { opensAt: '11:00', closesAt: '14:00' },
        { opensAt: '14:00', closesAt: '18:00' },
      ]),
    ).toBeNull()
  })

  it('validateBusinessHours checks every day and names it in Swedish', () => {
    const hours = emptyBusinessHours()
    hours.wednesday = [{ opensAt: '18:00', closesAt: '18:00' }]
    expect(validateBusinessHours(hours)).toBe('Onsdag: öppnar och stänger på samma tid. Ändra en av tiderna.')
    hours.wednesday = [{ opensAt: '18:00', closesAt: '02:00' }]
    expect(validateBusinessHours(hours)).toBeNull()
  })

  it('the hours after midnight must end before the next day opens', () => {
    const hours = emptyBusinessHours()
    hours.saturday = [{ opensAt: '18:00', closesAt: '02:00' }]
    hours.sunday = [{ opensAt: '02:00', closesAt: '04:00' }]
    expect(validateBusinessHours(hours)).toBeNull()
    hours.sunday = [{ opensAt: '12:00', closesAt: '20:00' }, { opensAt: '01:00', closesAt: '03:00' }]
    expect(validateBusinessHours(hours)).toBe(
      'Lördag: tiden efter midnatt (till 02:00) krockar med söndagens första tid (01:00).',
    )
    // Sunday night runs into Monday.
    const week = emptyBusinessHours()
    week.sunday = [{ opensAt: '20:00', closesAt: '03:00' }]
    week.monday = [{ opensAt: '02:00', closesAt: '05:00' }]
    expect(validateBusinessHours(week)).toMatch(/^Söndag: .*måndagens första tid/)
  })
})

describe('request shaping', () => {
  it('createLocation POSTs the exact payload to /locations', async () => {
    mockedApiFetch.mockResolvedValue(baseLocation)
    const input = {
      name: 'Central Bistro',
      address: 'Main Street 1, Stockholm',
      email: 'bookings@centralbistro.se',
      phoneNumber: '+46812345678',
      timezone: 'Europe/Stockholm',
      businessHours: emptyBusinessHours(),
      bookingDurationHours: 2,
      gracePeriodHours: 0.25,
    }
    const result = await createLocation(input)
    expect(result).toEqual(baseLocation)
    expect(mockedApiFetch).toHaveBeenCalledWith('/locations', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  })

  it('getLocation GETs /locations/{locationId}', async () => {
    mockedApiFetch.mockResolvedValue(baseLocation)
    await getLocation('loc-1')
    expect(mockedApiFetch).toHaveBeenCalledWith('/locations/loc-1')
  })

  it('a read after a save never shares a read that started before it', async () => {
    const stale = { ...baseLocation, name: 'Old' }
    const fresh = { ...baseLocation, name: 'New' }
    let release: (l: Location) => void = () => {}
    mockedApiFetch.mockReset()
    mockedApiFetch.mockImplementationOnce(() => new Promise<Location>((r) => { release = r }) as never)
    const before = getLocation('loc-1')
    mockedApiFetch.mockResolvedValueOnce(fresh)
    await updateLocation('loc-1', { name: 'New' })
    mockedApiFetch.mockResolvedValueOnce(fresh)
    const after = await getLocation('loc-1')
    release(stale)
    await before
    expect(after.name).toBe('New')
  })
})

describe('updateLocation', () => {
  const base = {
    name: 'Test AB',
    address: 'Storgatan 1',
    email: 'bookings@testab.se',
    phoneNumber: '+46701234567',
    timezone: 'Europe/Stockholm',
    businessHours: emptyBusinessHours(),
    bookingDurationHours: 2,
    gracePeriodHours: 0.25,
  }

  it('PUTs to the location path', async () => {
    mockedApiFetch.mockResolvedValue({})
    await updateLocation('loc 1', { name: 'Nytt namn' })
    expect(mockedApiFetch).toHaveBeenCalledWith('/locations/loc%201', {
      method: 'PUT',
      body: JSON.stringify({ name: 'Nytt namn' }),
    })
  })

  it('reports no changes when nothing was edited', () => {
    expect(locationChanges(base, { ...base })).toEqual({})
  })

  it('includes only the fields that actually differ', () => {
    const changes = locationChanges(base, { ...base, gracePeriodHours: 1 })
    expect(changes).toEqual({ gracePeriodHours: 1 })
  })

  it('detects a nested business-hours edit', () => {
    const next = {
      ...base,
      businessHours: {
        ...base.businessHours,
        monday: [{ opensAt: '11:00', closesAt: '22:00' }],
      },
    }
    expect(locationChanges(base, next)).toHaveProperty('businessHours')
  })

  it('sends email and phoneNumber together even if only one changed', () => {
    const changes = locationChanges(base, { ...base, email: 'new@testab.se' })
    expect(changes).toEqual({
      email: 'new@testab.se',
      phoneNumber: base.phoneNumber,
    })
  })
})

describe('error mapping', () => {
  it('maps 404 to a not-found message', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(404, 'location not found'))
    await expect(getLocation('missing')).rejects.toThrow('Platsen finns inte längre.')
  })

  it('maps 403 to a forbidden message', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(403, 'forbidden'))
    await expect(getLocation('loc-1')).rejects.toThrow(/får inte göra det här/)
  })

  it('names the refused field in Swedish, never the server text', async () => {
    mockedApiFetch.mockRejectedValue(
      new ApiError(400, 'bookingDurationHours must be greater than zero', {
        fromServer: true, code: 'invalid_value', field: 'bookingDurationHours',
      }),
    )
    await expect(
      createLocation({
        name: 'x',
        address: 'x',
        email: 'x@example.com',
        phoneNumber: '+46701234567',
        timezone: 'Europe/Stockholm',
        businessHours: emptyBusinessHours(),
        bookingDurationHours: 0,
        gracePeriodHours: 0,
      }),
    ).rejects.toThrow('Platsen sparades inte. Kolla bokningstiden och försök igen.')
  })
})
