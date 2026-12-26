import { useEffect, useState } from 'react'

/** Under den här bredden visas inte layoutredigeraren (LayoutEditorPage). */
export const LAYOUT_TOO_SMALL = '(max-width: 767px)'

/** Sant medan skärmen matchar frågan (false utan matchMedia). */
export function useMedia(query: string): boolean {
  const get = () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [match, setMatch] = useState(get)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const on = () => setMatch(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [query])
  return match
}
