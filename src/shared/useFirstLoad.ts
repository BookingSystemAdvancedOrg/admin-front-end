import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveRefresh } from './live'

/**
 * Första hämtningen för en nyckel (plats-id), som försöker igen tills den går
 * igenom: på pulsen (fokus, "online", med längre väntan efter varje fel) och
 * med `retry` från felrutans Försök igen. Aldrig två hämtningar samtidigt.
 * `loaded` är först sann när svaret har lagts in med `apply`.
 */
export function useFirstLoad<T>(
  key: string | null,
  load: (key: string) => Promise<T>,
  apply: (value: T, key: string) => void,
  fail: (err: unknown) => void,
): { loaded: boolean; retry: () => void } {
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const latest = useRef({ load, apply, fail })
  useEffect(() => {
    latest.current = { load, apply, fail }
  })
  const wanted = useRef(key)
  const running = useRef<string | null>(null)

  const run = useCallback(async (): Promise<boolean> => {
    if (key === null || running.current === key) return true
    running.current = key
    try {
      const value = await latest.current.load(key)
      if (wanted.current !== key) return true
      latest.current.apply(value, key)
      setLoadedKey(key)
      return true
    } catch (err) {
      if (wanted.current === key) latest.current.fail(err)
      return false
    } finally {
      if (running.current === key) running.current = null
    }
  }, [key])

  useEffect(() => {
    wanted.current = key
    void run()
    // Lämnar man sidan kastas svaret.
    return () => {
      wanted.current = null
    }
  }, [key, run])

  const loaded = key !== null && loadedKey === key
  useLiveRefresh(run, { enabled: key !== null && !loaded })
  return { loaded, retry: () => void run() }
}
