import { ApiError, DATA_CHANGED_EVENT } from '../../shared/api'
import { withBusy } from '../../shared/motion/busy'
import type {
  CodeLookup, CodeRegistered, Day, ExportFile, Inspection, Kind, NewCode, Person, PersonInput, Row,
} from './api'

/**
 * Personalliggaren utan API (VITE_API_BASE_URL osatt): samma regler som servern,
 * i minnet. Gäller alla anrop i api.ts, så sidan går att prova från början till slut.
 *
 * Reglerna för personlig kod (samma som backend):
 * - sex siffror, unik per restaurang, slumpad och aldrig enkel (000000, 123456, 121212 ...)
 * - koden visas en gång när den skapas och finns aldrig i listor
 * - uppslag och kodinloggning svarar lika för okänd och ej tilldelad kod
 * - fem fel inom tio minuter låser tangentbordet i fem minuter
 * - dubbel incheckning och utcheckning utan incheckning ger 409
 */

export const LOCK_AFTER = 5
export const LOCK_WINDOW_MS = 10 * 60_000
export const LOCK_MS = 5 * 60_000
const TICKET_MS = 60_000

interface Stored extends Person {
  /** Bara i mocken, som i tabellen i servern en HMAC: aldrig i något svar. */
  code?: string
}
interface Record_ extends Row {
  correctsSeq?: number
  recordId?: string
}

const EMPLOYER = { legalName: 'Exempelrestaurangen AB', orgNumber: '556000-0000' }
const PREMISES = { name: 'Bistro', address: 'Storgatan 1, Stockholm' }
export const MOCK_USER_PERSON = 'mock-p1'

let persons: Stored[] = []
let records: Record_[] = []
let tickets = new Map<string, { personId: string; kind?: Kind; expires: number; recordId?: string }>()
let wrong: number[] = []
let lockedUntil = 0
let used = new Map<string, string>()

const seed = (): Stored[] => [
  { personId: MOCK_USER_PERSON, name: 'Anna Andersson', personalIdentity: '19900101-0017', userSub: 'mock-user', locationIds: [], active: true, version: 1 },
  { personId: 'mock-p2', name: 'Erik Berg', personalIdentity: '19850709-1236', userSub: null, locationIds: [], active: true, version: 1 },
  { personId: 'mock-p3', name: 'Sofia Lund', personalIdentity: '19930315-2386', userSub: null, locationIds: [], active: true, version: 1 },
]

/** Tillbaka till utgångsläget (tester, och när mocken laddas). */
export function resetMockLedger(): void {
  persons = seed()
  records = []
  tickets = new Map()
  wrong = []
  lockedUntil = 0
  used = new Map()
}
resetMockLedger()

/** Mocken gör också en strimma överst och meddelar sidorna, som ett riktigt skrivande anrop. */
function write<T>(work: () => T): Promise<T> {
  return withBusy(async () => {
    const out = work()
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { path: 'mock' } }))
    return out
  })
}
const read = <T>(work: () => T): Promise<T> => Promise.resolve().then(work)

const fail = (status: number, code: string, extra: { retryAfter?: number; details?: Record<string, unknown> } = {}) =>
  new ApiError(status, code, { code, fromServer: true, ...extra })

function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
}
const clockOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' })

// --- Kodens regler -----------------------------------------------------------------------------

/** Enkla koder som aldrig delas ut: 000000, 123456, 654321, 012345, 121212, 112233. */
export function isTrivialCode(code: string): boolean {
  if (!/^\d{6}$/.test(code)) return true
  const d = [...code].map(Number)
  if (d.every((x) => x === d[0])) return true
  const step = d[1] - d[0]
  if ((step === 1 || step === -1) && d.every((x, i) => i === 0 || x - d[i - 1] === step)) return true
  if (code.slice(0, 2) === code.slice(2, 4) && code.slice(2, 4) === code.slice(4)) return true
  if (d[0] === d[1] && d[2] === d[3] && d[4] === d[5]) return true
  return false
}

function randomCode(): string {
  const buf = new Uint32Array(1)
  for (let i = 0; i < 200; i++) {
    crypto.getRandomValues(buf)
    const code = String(buf[0] % 1_000_000).padStart(6, '0')
    if (!isTrivialCode(code) && !used.has(code)) return code
  }
  throw fail(503, 'service_unavailable')
}

function give(p: Stored): NewCode {
  if (!p.active) throw fail(400, 'inactive_person')
  if (p.code) used.delete(p.code)
  const code = randomCode()
  p.code = code
  used.set(code, p.personId)
  const now = new Date().toISOString()
  p.hasCode = true
  if (p.codeSetAt) p.codeRotatedAt = now
  else p.codeSetAt = now
  return { code, setAt: now }
}

function drop(p: Stored): void {
  if (p.code) used.delete(p.code)
  delete p.code
  p.hasCode = false
  delete p.codeSetAt
  delete p.codeRotatedAt
}

// --- Liggaren ----------------------------------------------------------------------------------

const present = (personId: string): Row | null => {
  const mine = records.filter((r) => r.personId === personId && (r.kind === 'check_in' || r.kind === 'check_out'))
  const last = mine[mine.length - 1]
  return last && last.kind === 'check_in' ? last : null
}

function append(p: Person, kind: Kind, extra: Partial<Row> = {}): Row {
  if (kind === 'check_in' && present(p.personId)) throw fail(409, 'already_checked_in')
  if (kind === 'check_out' && !present(p.personId)) throw fail(409, 'not_checked_in')
  const now = new Date().toISOString()
  const row: Row = {
    seq: records.length + 1, kind, personId: p.personId, name: p.name, personalIdentity: p.personalIdentity,
    eventTime: now, localTime: clockOf(now), recordedAt: now, recordedBy: { role: 'staff' }, method: 'login', ...extra,
  }
  records.push(row)
  return row
}

const view = (r: Record_): Row => {
  const fix = records.find((x) => x.kind === r.kind && x.correctsSeq === r.seq)
  return fix ? { ...fix, original: r } : r
}

function daily(day: string): Row[] {
  const fixed = new Set(records.map((r) => r.correctsSeq).filter(Boolean))
  return records.filter((r) => dayOf(r.eventTime) === day && !fixed.has(r.seq)).map((r) => ({ ...r }))
}

export const getDay = (day: string): Promise<Day> => read(() => {
  const rows = daily(day)
  const me = persons.find((p) => p.personId === MOCK_USER_PERSON)!
  return {
    day,
    present: persons.filter((p) => present(p.personId)).map((p) => {
      const r = present(p.personId)!
      return { personId: p.personId, name: p.name, since: r.eventTime, checkInSeq: r.seq }
    }),
    records: rows,
    me: { personId: me.personId, name: me.name, present: Boolean(present(me.personId)), worksHere: true, hasCode: Boolean(me.hasCode) },
  }
})

export const register = (kind: Kind, personId?: string): Promise<Row> => write(() => {
  const p = persons.find((x) => x.personId === (personId ?? MOCK_USER_PERSON))
  if (!p) throw fail(404, 'person_not_found')
  return append(p, kind)
})

export const correct = (body: { personId: string; kind: Kind; eventTime: string; reason: string; correctsSeq?: number }): Promise<Row> => write(() => {
  const p = persons.find((x) => x.personId === body.personId)
  if (!p) throw fail(404, 'person_not_found')
  if (body.reason.trim().length < 5) throw fail(400, 'reason_required')
  if (new Date(body.eventTime).getTime() > Date.now()) throw fail(400, 'invalid_event_time')
  const row: Record_ = {
    seq: records.length + 1, kind: body.kind, personId: p.personId, name: p.name, personalIdentity: p.personalIdentity,
    eventTime: body.eventTime, localTime: clockOf(body.eventTime), recordedAt: new Date().toISOString(),
    recordedBy: { role: 'owner' }, method: 'login', reason: body.reason, late: !body.correctsSeq, correctsSeq: body.correctsSeq,
  }
  records.push(row)
  return view(row)
})

export const getInspection = (day: string): Promise<Inspection> => read(() => ({
  day, employer: EMPLOYER, premises: PREMISES, generatedAt: new Date().toISOString(),
  present: persons.filter((p) => present(p.personId)).map((p) => {
    const r = present(p.personId)!
    return { personId: p.personId, name: p.name, since: r.eventTime, checkInSeq: r.seq, personalIdentity: p.personalIdentity }
  }),
  records: daily(day),
}))

const csvCell = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/^(.*[;"\r\n].*)$/s, (m) => `"${m.replace(/"/g, '""')}"`)

export const exportLedger = (from: string, to: string, format: 'csv' | 'json' = 'csv'): Promise<ExportFile> => read(() => {
  const rows = records.filter((r) => dayOf(r.eventTime) >= from && dayOf(r.eventTime) <= to)
  const filename = `Personalliggare_Demo_${from}_${to}.${format}`
  if (format === 'json') return { filename, format: 'json', count: rows.length, chainOk: true, records: rows }
  const head = 'Datum;Tid;Händelse;Namn;Personnummer;Anmärkning'
  const lines = rows.map((r) => [dayOf(r.eventTime), r.eventTime.slice(11, 16), r.kind === 'check_out' ? 'Utcheckning' : 'Incheckning', r.name, r.personalIdentity ?? '', ''].map(csvCell).join(';'))
  return { filename, format: 'csv', count: rows.length, chainOk: true, content: `\ufeff${[head, ...lines].join('\r\n')}\r\n` }
})

// --- Personer ----------------------------------------------------------------------------------

const copy = (p: Stored): Person => {
  const { code: _code, ...rest } = p
  return { ...rest }
}

export const listPersons = (): Promise<Person[]> => read(() => persons.map(copy))

export const savePerson = (personId: string, input: PersonInput): Promise<Person> => write(() => {
  if (!/^\d{8}-?\d{4}$/.test(input.personalIdentity)) throw fail(400, 'invalid_personal_identity')
  const at = persons.findIndex((p) => p.personId === personId)
  if (at >= 0 && persons[at].version !== input.version) throw fail(409, 'changed_retry')
  if (input.userSub && persons.some((p) => p.personId !== personId && p.userSub === input.userSub)) throw fail(409, 'user_already_linked')
  const next: Stored = at >= 0 ? { ...persons[at], ...input, version: input.version + 1 } : { ...input, personId, version: 1 }
  // Slutar personen försvinner koden; kommer personen tillbaka får hen en ny.
  if (!next.active) drop(next)
  if (at >= 0) persons[at] = next
  else persons.push(next)
  return copy(next)
})

// --- Personlig kod -----------------------------------------------------------------------------

export const setPersonCode = (personId: string): Promise<NewCode> => write(() => {
  const p = persons.find((x) => x.personId === personId)
  if (!p) throw fail(404, 'person_not_found')
  return give(p)
})

export const removePersonCode = (personId: string): Promise<void> => write(() => {
  const p = persons.find((x) => x.personId === personId)
  if (!p) throw fail(404, 'person_not_found')
  drop(p)
})

export const setMyCode = (): Promise<NewCode> => setPersonCode(MOCK_USER_PERSON)
export const removeMyCode = (): Promise<void> => removePersonCode(MOCK_USER_PERSON)

/** C1: samma svar för okänd kod och kod utan person; fem fel inom tio minuter låser i fem. */
export const lookupCode = (code: string): Promise<CodeLookup> => write(() => {
  const now = Date.now()
  if (lockedUntil > now) throw fail(429, 'code_locked', { retryAfter: Math.ceil((lockedUntil - now) / 1000), details: { retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000) } })
  wrong = wrong.filter((t) => now - t < LOCK_WINDOW_MS)
  if (wrong.length >= LOCK_AFTER) {
    lockedUntil = now + LOCK_MS
    wrong = []
    throw fail(429, 'code_locked', { retryAfter: LOCK_MS / 1000, details: { retryAfterSeconds: LOCK_MS / 1000 } })
  }
  const person = /^\d{6}$/.test(code) ? persons.find((p) => p.code === code && p.active) : undefined
  if (!person) {
    wrong.push(now)
    throw fail(422, 'invalid_code')
  }
  const ticket = `t${now}-${Math.random().toString(36).slice(2)}`
  tickets.set(ticket, { personId: person.personId, expires: now + TICKET_MS })
  const here = present(person.personId)
  return { ticket, name: person.name, present: Boolean(here), ...(here ? { since: here.eventTime } : {}) }
})

/** C2: biljetten gäller en minut och en registrering; samma recordId igen ger samma svar utan ny rad. */
export const registerWithCode = (body: { ticket: string; kind: Kind; recordId: string }): Promise<CodeRegistered> => write(() => {
  const t = tickets.get(body.ticket)
  if (!t) throw fail(400, 'invalid_ticket')
  if (t.expires < Date.now()) throw fail(400, 'ticket_expired')
  const person = persons.find((p) => p.personId === t.personId && p.active)
  if (!person) throw fail(400, 'invalid_ticket')
  const seen = [...records].reverse().find((r) => (r as Record_).recordId === body.recordId)
  if (seen) {
    if (seen.personId !== person.personId) throw fail(409, 'record_id_reused')
    return { name: seen.name, kind: seen.kind as Kind, eventTime: seen.eventTime, localTime: seen.localTime }
  }
  const row = append(person, body.kind, { method: 'code', deviceUserId: 'mock-user' })
  ;(row as Record_).recordId = body.recordId
  return { name: row.name, kind: body.kind, eventTime: row.eventTime, localTime: row.localTime }
})
