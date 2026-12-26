import { useEffect, useState } from 'react'
import type { TableGuest } from './types'

/**
 * How long a booked table is held: from the booking's start to its end. The
 * end is the restaurant's booking length (Inställningar, Bokningstid) plus
 * any extension, so the map counts down to the time the restaurant set. The
 * server sends both as UTC (startsAt, endsAt); without them the local
 * "18:00"/"20:00" are read on the day of `now`.
 */
export interface HoldWindow {
  start: number
  end: number
}

const DAY = 86_400_000
const HOUR = 3_600_000

function clockOn(now: number, hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm)
  if (!m) return NaN
  const d = new Date(now)
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  return d.getTime()
}

/** The table's held time, once the booking has begun or the guest is seated; else null. */
export function holdWindow(guest: TableGuest | null | undefined, now: number): HoldWindow | null {
  if (!guest || guest.upcoming) return null
  let start = guest.startsAt ? Date.parse(guest.startsAt) : NaN
  let end = guest.endsAt ? Date.parse(guest.endsAt) : NaN
  if (Number.isNaN(start) || Number.isNaN(end)) {
    start = clockOn(now, guest.startTime)
    end = clockOn(now, guest.endTime)
    if (Number.isNaN(start) || Number.isNaN(end)) return null
    if (end <= start) end += DAY
    // Just after midnight: last night's booking.
    if (start > now + 12 * HOUR) {
      start -= DAY
      end -= DAY
    }
  }
  // Seated early: the clock runs from now, still to the booked end.
  if (!(end > start) || (now < start && guest.status !== 'arrived')) return null
  return { start, end }
}

/** 0 at the start, 1 at the end and after: how far the table has gone towards red. */
export function holdProgress(w: HoldWindow, now: number): number {
  return Math.min(1, Math.max(0, (now - w.start) / (w.end - w.start)))
}

/** "45:12" left, "1:30 h" when an hour or more; "+5:12" past the end. */
export function holdText(w: HoldWindow, now: number): string {
  const ms = w.end - now
  const over = ms < 0
  const s = over ? Math.floor(-ms / 1000) : Math.ceil(ms / 1000)
  const text = s >= 3600
    ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} h`
    : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  return over && s > 0 ? `+${text}` : text
}

/** For screen readers: "34 min kvar", "5 min över tiden". */
export function holdSpoken(w: HoldWindow, now: number): string {
  const ms = w.end - now
  const min = Math.ceil(Math.abs(ms) / 60_000)
  return ms >= 0 ? `${min} min kvar` : `${min} min över tiden`
}

/**
 * `now` from the parent (which may tick every 30 s), moved on every second
 * while `active`, for a live countdown. A new `now` from the parent wins.
 */
export function useLiveNow(now: number, active: boolean): number {
  const [tick, setTick] = useState({ base: now, live: now })
  useEffect(() => {
    if (!active) return
    // Seconds counted from the parent's `now`, so a fixed clock stays fixed until it ticks.
    const from = Date.now()
    const t = window.setInterval(() => setTick({ base: now, live: now + Date.now() - from }), 1000)
    return () => window.clearInterval(t)
  }, [now, active])
  return active && tick.base === now ? Math.max(tick.live, now) : now
}

/** Air kept before the next booking on the table when extending. */
export const EXTEND_BUFFER_MIN = 15
export const EXTEND_STEPS = [15, 30, 60] as const

export interface ExtendOption {
  minutes: number
  /** The new local end ("21:15", midnight "00:00"). */
  endTime: string
  ok: boolean
}

/**
 * The extensions a seated table may get: each adds to the booked end, past
 * midnight only until `closesAt` (an evening open past it), never into the
 * past and never within EXTEND_BUFFER_MIN of the next booking on the table.
 */
export function extendOptions(
  guest: TableGuest, w: HoldWindow, now: number, nextStartsAt?: string | null, closesAt?: string | null,
): ExtendOption[] {
  const m = /^(\d{1,2}):(\d{2})/.exec(guest.endTime)
  const s = /^(\d{1,2}):(\d{2})/.exec(guest.startTime)
  const ended = m ? Number(m[1]) * 60 + Number(m[2]) : NaN
  const startMin = s ? Number(s[1]) * 60 + Number(s[2]) : NaN
  // An end at or before the start is after midnight (23:00-00:30); midnight itself is stored as 23:59.
  const cut = ended === 24 * 60 - 1
  const endMin = cut ? 24 * 60 : ended <= startMin ? ended + 24 * 60 : ended
  const end = cut ? w.end + 60_000 : w.end
  const closes = closesAt ? Date.parse(closesAt) : NaN
  const next = nextStartsAt ? Date.parse(nextStartsAt) : NaN
  return EXTEND_STEPS.map((minutes) => {
    const to = endMin + minutes
    const at = end + minutes * 60_000
    const ok = Number.isFinite(endMin) && (to <= 24 * 60 || at <= closes) && at > now
      && (Number.isNaN(next) || at + EXTEND_BUFFER_MIN * 60_000 <= next)
    const endTime = Number.isFinite(endMin) ? `${String(Math.floor(to / 60) % 24).padStart(2, '0')}:${String(to % 60).padStart(2, '0')}` : ''
    return { minutes, endTime, ok }
  })
}
