import { useEffect, useState, useSyncExternalStore } from 'react'

const PHONE = '(max-width: 600px)'
const query = () => (typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : null)

/** Telefonens bredd, samma gräns som stilarna. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const mq = query()
      mq?.addEventListener?.('change', changed)
      return () => mq?.removeEventListener?.('change', changed)
    },
    () => Boolean(query()?.matches),
  )
}

/** Klockan, omritad när minuten byts. */
export function useMinute(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow((was) => (Math.floor(was.getTime() / 60_000) === Math.floor(Date.now() / 60_000) ? was : new Date()))
    }, 5_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}
