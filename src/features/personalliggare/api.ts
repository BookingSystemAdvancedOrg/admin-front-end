import { apiFetch, isApiConfigured } from '../../shared/api'
import * as mock from './mockLedger'

/** Personalliggare (CONTRACTS.md 6.H, H1-H8). Under juridisk granskning. */

export type Kind = 'check_in' | 'check_out'
export type Method = 'login' | 'code'
export interface Row {
  seq: number
  kind: Kind | 'correction' | 'system_note'
  personId: string | null
  name: string
  personalIdentity?: string
  eventTime: string
  localTime?: string
  recordedAt: string
  recordedBy: { role?: string }
  /** 'code' = personlig kod på en delad enhet, annars egen inloggning. */
  method?: Method
  /** Inloggningen på enheten som koden slogs in på (bara i identitetsvyerna). */
  deviceUserId?: string
  reason?: string
  late?: boolean
  correctedBySeq?: number
  original?: Row
}
export interface Present { personId: string; name: string; since: string; checkInSeq: number; personalIdentity?: string }
export interface Day {
  day: string
  present: Present[]
  records: Row[]
  me: { personId: string; name: string; present: boolean; worksHere: boolean; hasCode?: boolean } | null
}
export interface Inspection {
  day: string
  employer: { legalName: string; orgNumber: string }
  premises: { name: string; address: string }
  present: Present[]
  records: Row[]
  generatedAt: string
}
export interface Person {
  personId: string
  name: string
  personalIdentity?: string
  userSub: string | null
  locationIds: string[]
  active: boolean
  version: number
  /** Personen har en personlig kod. Koden själv lämnar aldrig servern efter att den visats. */
  hasCode?: boolean
  codeSetAt?: string
  codeRotatedAt?: string
}
export interface PersonInput {
  name: string
  personalIdentity: string
  userSub: string | null
  locationIds: string[]
  active: boolean
  version: number
}
export interface ExportFile {
  filename: string
  format: 'csv' | 'json'
  count: number
  chainOk: boolean
  firstBadSeq?: number
  content?: string
  records?: unknown[]
}

const loc = (id: string) => `/locations/${encodeURIComponent(id)}/personalliggare`

export function newId(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

export const getDay = (locationId: string, day: string) =>
  isApiConfigured() ? apiFetch<Day>(`${loc(locationId)}?day=${day}`) : mock.getDay(day)
export const checkIn = (locationId: string, personId?: string) =>
  !isApiConfigured() ? mock.register('check_in', personId) : apiFetch<Row>(`${loc(locationId)}/check-in`, { method: 'POST', body: JSON.stringify({ recordId: newId(), ...(personId ? { personId } : {}) }) })
export const checkOut = (locationId: string, personId?: string) =>
  !isApiConfigured() ? mock.register('check_out', personId) : apiFetch<Row>(`${loc(locationId)}/check-out`, { method: 'POST', body: JSON.stringify({ recordId: newId(), ...(personId ? { personId } : {}) }) })
export const correct = (locationId: string, body: { personId: string; kind: Kind; eventTime: string; reason: string; correctsSeq?: number }) =>
  !isApiConfigured() ? mock.correct(body) : apiFetch<Row>(`${loc(locationId)}/corrections`, { method: 'POST', body: JSON.stringify({ recordId: newId(), ...body }) })
export const getInspection = (locationId: string, day: string) =>
  isApiConfigured() ? apiFetch<Inspection>(`${loc(locationId)}/inspection?day=${day}`) : mock.getInspection(day)
export const exportLedger = (locationId: string, from: string, to: string, format: 'csv' | 'json' = 'csv') =>
  !isApiConfigured() ? mock.exportLedger(from, to, format) : apiFetch<ExportFile>(`${loc(locationId)}/export?from=${from}&to=${to}&format=${format}`)
export const listPersons = () =>
  isApiConfigured() ? apiFetch<{ persons: Person[] }>('/tenant/personalliggare/persons').then((r) => r.persons) : mock.listPersons()
export const savePerson = (personId: string, input: PersonInput) =>
  !isApiConfigured() ? mock.savePerson(personId, input) : apiFetch<Person>(`/tenant/personalliggare/persons/${encodeURIComponent(personId)}`, { method: 'PUT', body: JSON.stringify(input) })

// --- Personlig kod (SPEC: personlig kod för in- och utcheckning) -----------------------------------

/** Svaret på uppslaget: vem koden tillhör och om hen är på plats. Biljetten gäller 60 sekunder. */
export interface CodeLookup { ticket: string; name: string; present: boolean; since?: string }
export interface CodeRegistered { name: string; kind: Kind; eventTime: string; localTime?: string }
/** Koden visas en enda gång, direkt efter att den skapats. */
export interface NewCode { code: string; setAt: string }

/** Koden är sex siffror. */
export const CODE_LENGTH = 6

/** C1: slå upp en kod. Kräver bara enhetens inloggning, aldrig personens. */
export const lookupCode = (locationId: string, code: string) =>
  !isApiConfigured() ? mock.lookupCode(code) : apiFetch<CodeLookup>(`${loc(locationId)}/code/lookup`, { method: 'POST', body: JSON.stringify({ code }) })
/** C2: registrera med biljetten från uppslaget. recordId är ny per uppslag, så ett dubbelklick blir ett. */
export const registerWithCode = (locationId: string, body: { ticket: string; kind: Kind; recordId: string }) =>
  !isApiConfigured() ? mock.registerWithCode(body) : apiFetch<CodeRegistered>(`${loc(locationId)}/code/register`, { method: 'POST', body: JSON.stringify(body) })
/** C3 (ägaren): skapa eller byt en annan persons kod. */
export const setPersonCode = (personId: string) =>
  !isApiConfigured() ? mock.setPersonCode(personId) : apiFetch<NewCode>(`/tenant/personalliggare/persons/${encodeURIComponent(personId)}/code`, { method: 'PUT' })
/** C4 (ägaren): ta bort en persons kod. */
export const removePersonCode = (personId: string) =>
  !isApiConfigured() ? mock.removePersonCode(personId) : apiFetch<void>(`/tenant/personalliggare/persons/${encodeURIComponent(personId)}/code`, { method: 'DELETE' })
/** C5: skapa eller byt min egen kod (kräver nyligen inloggad). */
export const setMyCode = (locationId: string) =>
  !isApiConfigured() ? mock.setMyCode() : apiFetch<NewCode>(`${loc(locationId)}/me/code`, { method: 'PUT' })
/** C6: ta bort min egen kod. */
export const removeMyCode = (locationId: string) =>
  !isApiConfigured() ? mock.removeMyCode() : apiFetch<void>(`${loc(locationId)}/me/code`, { method: 'DELETE' })

export const METHOD_LABEL: Record<Method, string> = { login: 'Egen inloggning', code: 'Kod' }
/** Metoden som text i liggaren: en rad utan metod är från egen inloggning. */
export const methodLabel = (m: Method | undefined): string => METHOD_LABEL[m ?? 'login']

/** Sekunderna ett 429 säger att koden är låst (Retry-After eller retryAfterSeconds), annars fem minuter. */
export function lockSeconds(err: { retryAfter?: number; details?: Record<string, unknown> }): number {
  const raw = err.retryAfter ?? Number(err.details?.retryAfterSeconds)
  return Number.isFinite(raw) && (raw as number) > 0 ? Math.ceil(raw as number) : 300
}

export const ERRORS: Record<string, string> = {
  already_checked_in: 'Personen är redan incheckad. Ingen ny incheckning behövs.',
  not_checked_in: 'Personen är inte incheckad och kan inte checkas ut. Checka in först.',
  no_person_for_user: 'Din inloggning finns inte i liggaren. Be ägaren lägga till dig under Personer.',
  changed_retry: 'Någon annan registrerade samtidigt. Nu syns det senaste. Försök igen.',
  reason_required: 'Skriv en orsak på 5 till 300 tecken, till exempel: Glömde checka ut.',
  invalid_event_time: 'Tiden kan inte ligga i framtiden eller för långt bak. Välj en tid som redan har varit.',
  wrong_person: 'Rättelsen ska gälla samma person som registreringen. Välj den personen.',
  invalid_personal_identity: 'Personnumret ser fel ut. Skriv det så här: 19900101-1234.',
  user_already_linked: 'Den inloggningen hör redan till en annan person. Välj en annan inloggning.',
  invalid_range: 'Datumen går inte ihop. Välj högst ett år och sätt från-datumet först.',
  owner_only: 'Bara ägaren kan göra det här. Be ägaren om hjälp.',
  invalid_code: 'Fel kod.',
  code_locked: 'Försök igen om en stund.',
  ticket_expired: 'Det tog för lång tid. Skriv koden igen.',
  invalid_ticket: 'Det tog för lång tid. Skriv koden igen.',
  record_id_reused: 'Registreringen gick inte att göra. Skriv koden igen.',
  recent_login_required: 'Logga in igen för att byta din kod, och försök sedan på nytt.',
  inactive_person: 'Personen arbetar inte här längre. Sätt personen som aktiv först.',
  export_too_large: 'Exporten blir för stor. Välj en kortare period, till exempel en månad.',
}

/** Klockslag i Stockholmstid, "08:15". */
export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' })
}

/** Dagens datum i restaurangens tidszon (utan den Stockholm), "2026-11-05". */
export function today(zone?: string | null): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: zone || 'Europe/Stockholm' })
}

export const KIND_LABEL: Record<Kind, string> = { check_in: 'In', check_out: 'Ut' }

/** "2026-11-05" + "08:15" i Stockholmstid -> ISO i UTC. */
export function stockholmIso(date: string, time: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Stockholm', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(guess))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  return new Date(guess - (shown - guess)).toISOString().replace('.000Z', 'Z')
}
