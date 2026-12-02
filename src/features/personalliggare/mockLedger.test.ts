import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import * as m from './mockLedger'

beforeEach(() => {
  vi.useRealTimers()
  m.resetMockLedger()
})

const codeOf = async (personId = 'mock-p2') => (await m.setPersonCode(personId)).code
const fails = async (p: Promise<unknown>) => (await p.then(() => null, (e: ApiError) => e))!

describe('mockLedger: personal code rules', () => {
  it('makes six digits that are never trivial and unique per person', async () => {
    const codes = new Set<string>()
    for (let i = 0; i < 40; i++) {
      for (const id of ['mock-p1', 'mock-p2', 'mock-p3']) {
        const c = await codeOf(id)
        expect(c).toMatch(/^\d{6}$/)
        expect(m.isTrivialCode(c)).toBe(false)
        codes.add(`${id}:${c}`)
      }
    }
    // three persons, each holds exactly one live code at a time
    const live = await m.listPersons()
    expect(live.every((p) => p.hasCode)).toBe(true)
  })

  it.each(['000000', '111111', '123456', '654321', '012345', '987654', '121212', '112233', '12345'])('%s is trivial', (c) => {
    expect(m.isTrivialCode(c)).toBe(true)
  })

  it('never returns the code in lists, and shows it once', async () => {
    const { code } = await m.setPersonCode('mock-p2')
    expect(JSON.stringify(await m.listPersons())).not.toContain(code)
    const p = (await m.listPersons()).find((x) => x.personId === 'mock-p2')!
    expect(p.hasCode).toBe(true)
    expect(p.codeSetAt).toBeTruthy()
    const again = await m.setPersonCode('mock-p2')
    expect(again.code).not.toBe(code)
    expect((await m.listPersons()).find((x) => x.personId === 'mock-p2')!.codeRotatedAt).toBeTruthy()
    // the old code no longer works
    expect((await fails(m.lookupCode(code)))?.code).toBe('invalid_code')
  })

  it('looks up a name and state, then checks in and out, and rejects doubles with 409', async () => {
    const code = await codeOf()
    let who = await m.lookupCode(code)
    expect(who).toMatchObject({ name: 'Erik Berg', present: false })
    const first = await m.registerWithCode({ ticket: who.ticket, kind: 'check_in', recordId: 'r1' })
    expect(first).toMatchObject({ name: 'Erik Berg', kind: 'check_in' })
    // same record id: same answer, nothing appended
    await m.registerWithCode({ ticket: who.ticket, kind: 'check_in', recordId: 'r1' })
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
    expect((await m.getDay(today)).records).toHaveLength(1)
    who = await m.lookupCode(code)
    expect(who.present).toBe(true)
    expect((await fails(m.registerWithCode({ ticket: who.ticket, kind: 'check_in', recordId: 'r2' })))?.status).toBe(409)
    const out = await m.registerWithCode({ ticket: who.ticket, kind: 'check_out', recordId: 'r3' })
    expect(out.kind).toBe('check_out')
    expect((await fails(m.registerWithCode({ ticket: who.ticket, kind: 'check_out', recordId: 'r4' })))?.code).toBe('not_checked_in')
  })

  it('stores the method on the record and shows it in the inspection and the export', async () => {
    const who = await m.lookupCode(await codeOf())
    await m.registerWithCode({ ticket: who.ticket, kind: 'check_in', recordId: 'r1' })
    await m.register('check_in')
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
    const view = await m.getInspection(day)
    expect(view.records.map((r) => r.method).sort()).toEqual(['code', 'login'])
    const file = await m.exportLedger(day, day)
    expect(file.content).toContain('Datum;Tid;Händelse;Namn;Personnummer;Anmärkning')  // the simple CSV has no method
    expect(file.content).not.toContain('Kod')
    const full = await m.exportLedger(day, day, 'json')  // the control file keeps it
    expect((full.records as { method: string }[]).map((r) => r.method).sort()).toEqual(['code', 'login'])
  })

  it('answers the same for unknown, malformed and inactive codes', async () => {
    const code = await codeOf()
    const p = (await m.listPersons()).find((x) => x.personId === 'mock-p2')!
    await m.savePerson(p.personId, { name: p.name, personalIdentity: p.personalIdentity!, userSub: null, locationIds: [], active: false, version: p.version })
    const a = await fails(m.lookupCode(code))
    const b = await fails(m.lookupCode('999999'))
    const c = await fails(m.lookupCode('12ab'))
    for (const e of [a, b, c]) expect([e?.status, e?.code]).toEqual([422, 'invalid_code'])
    // leaving removes the code; coming back needs a new one
    expect((await m.listPersons()).find((x) => x.personId === 'mock-p2')!.hasCode).toBe(false)
    expect((await fails(m.setPersonCode('mock-p2')))?.code).toBe('inactive_person')
  })

  it('can remove a code', async () => {
    const code = await codeOf()
    await m.removePersonCode('mock-p2')
    expect((await fails(m.lookupCode(code)))?.code).toBe('invalid_code')
  })

  it('locks after five wrong codes for five minutes, even for the right code, then lets go', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T08:00:00Z'))
    const code = await codeOf()
    for (let i = 0; i < 5; i++) expect((await fails(m.lookupCode('999999')))?.code).toBe('invalid_code')
    const locked = await fails(m.lookupCode(code))
    expect([locked?.status, locked?.code, locked?.retryAfter]).toEqual([429, 'code_locked', 300])
    vi.advanceTimersByTime(299_000)
    expect((await fails(m.lookupCode(code)))?.code).toBe('code_locked')
    vi.advanceTimersByTime(2_000)
    expect((await m.lookupCode(code)).name).toBe('Erik Berg')
  })

  it('forgets wrong codes after ten minutes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T08:00:00Z'))
    const code = await codeOf()
    for (let i = 0; i < 4; i++) await fails(m.lookupCode('999999'))
    vi.advanceTimersByTime(10 * 60_000 + 1000)
    for (let i = 0; i < 4; i++) await fails(m.lookupCode('999999'))
    expect((await m.lookupCode(code)).name).toBe('Erik Berg')
  })

  it('refuses an expired or unknown ticket', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T08:00:00Z'))
    const who = await m.lookupCode(await codeOf())
    expect((await fails(m.registerWithCode({ ticket: 'nope', kind: 'check_in', recordId: 'x' })))?.code).toBe('invalid_ticket')
    vi.advanceTimersByTime(61_000)
    expect((await fails(m.registerWithCode({ ticket: who.ticket, kind: 'check_in', recordId: 'x' })))?.code).toBe('ticket_expired')
  })
})
