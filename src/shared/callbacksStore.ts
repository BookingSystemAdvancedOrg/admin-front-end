import { useEffect, useState } from 'react'
import { listCallbacks } from '../features/phone-agent/api'
import { useLiveRefresh } from './live'

/**
 * Hur många som väntar på att bli uppringda (sidomenyn och Mer). 0 = visa
 * inget: avstängt, inte hämtat än, eller hämtningen misslyckades.
 */
export function useWaitingCallbacks(locationId: string | null, enabled: boolean): number {
  const key = enabled ? locationId : null
  const [got, setGot] = useState<{ key: string; count: number } | null>(null)
  const load = async () => {
    if (!key) return
    try {
      const open = await listCallbacks(key)
      setGot({ key, count: open.length })
    } catch (err) {
      setGot(null)
      throw err
    }
  }
  useEffect(() => {
    load().catch(() => undefined)
    // load läser bara key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useLiveRefresh(load, { enabled: key !== null })
  return got && got.key === key ? got.count : 0
}
