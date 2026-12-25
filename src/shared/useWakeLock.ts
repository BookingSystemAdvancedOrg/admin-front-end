import { useEffect, useState } from 'react'

type Lock = { release: () => Promise<void> }
type WakeLock = { request: (type: 'screen') => Promise<Lock> }

/**
 * Skärmen får inte somna medan vyn står uppe (kiosken, köksskärmen).
 * `true` = webbläsaren vägrade eller kan inte: skärmen kan slockna.
 */
export function useWakeLock(): boolean {
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    let lock: Lock | null = null
    let gone = false
    const ask = () => {
      const wl = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock
      if (!wl) return setRefused(true)
      wl.request('screen').then(
        (l) => {
          if (gone) return void l.release()
          lock = l
          setRefused(false)
        },
        () => !gone && document.visibilityState === 'visible' && setRefused(true),
      )
    }
    ask()
    const again = () => { if (document.visibilityState === 'visible') ask() }
    document.addEventListener('visibilitychange', again)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', again)
      void lock?.release().catch(() => undefined)
    }
  }, [])
  return refused
}
