import { formatDayTime } from '../../shared/dates'

const day = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })

/** "Idag 10:12", "Igår 10:12", annars "fre 18 dec 10:12". */
export function callTime(iso: string, now = new Date()): string {
  const at = new Date(iso)
  const time = at.toLocaleTimeString('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit' })
  if (day(at) === day(now)) return `Idag ${time}`
  if (day(at) === day(new Date(now.getTime() - 86_400_000))) return `Igår ${time}`
  return formatDayTime(iso)
}

export function callLength(sec: number): string {
  return sec < 60 ? 'Under 1 min' : `${Math.round(sec / 60)} min`
}
