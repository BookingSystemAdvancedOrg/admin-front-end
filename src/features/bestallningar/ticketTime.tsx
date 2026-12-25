import { useEffect, useState } from 'react'
import { clock } from './ordersApi'

/** Nu, omräknat var 30:e sekund (ålder och "om 9 min" på lapparna). */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])
  return now
}

/** "9 min", "2 h 30 min". */
function duration(min: number): string {
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
}

/** "Hämtas 10:17" med "om 9 min" under: gul vid 5 min eller mindre, röd efter utsatt tid. Till ett bord: "Klar". */
export function PromisedTime({ at, now, table = false }: { at: string; now: number; table?: boolean }) {
  const left = Date.parse(at) - now
  if (Number.isNaN(left)) return null
  const tone = left < 0 ? ' is-late' : left <= 5 * 60_000 ? ' is-soon' : ''
  return (
    <span className={`ticket-time${tone}`}>
      <span className="ticket-time-main">{table ? 'Klar' : 'Hämtas'} {clock(at)}</span>
      <span className="ticket-time-sub">{left < 0 ? `Sen ${Math.ceil(-left / 60_000)} min` : `om ${duration(Math.ceil(left / 60_000))}`}</span>
    </span>
  )
}

/** Minuter sedan beställningen kom, klockan under: gul från 15, röd från 25. */
export function TicketAge({ at, now }: { at: string; now: number }) {
  const min = Math.max(Math.floor((now - Date.parse(at)) / 60_000), 0)
  if (Number.isNaN(min)) return null
  const tone = min >= 25 ? ' is-late' : min >= 15 ? ' is-soon' : ''
  return (
    <span className={`ticket-time${tone}`}>
      <span className="ticket-time-main">{min >= 25 ? `Sen ${min} min` : `${min} min`}</span>
      <span className="ticket-time-sub">{clock(at)}</span>
    </span>
  )
}

/** Utsatt tid, annars när den kom: äldst lovad överst. */
export function byDue(a: string | undefined, b: string | undefined): number {
  return (Date.parse(a ?? '') || Infinity) - (Date.parse(b ?? '') || Infinity) || 0
}
