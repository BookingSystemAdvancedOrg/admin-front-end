import { useEffect, useRef } from 'react'
import { ErrorNote } from './ErrorNote'
import './dialogResult.css'

/** Svaret på det man tryckte på i en dialog. */
export interface Outcome { ok?: string; error?: string; retry?: () => void }

/** Visas i dialogen, ovanför knapparna, och rullas i bild. Fel kan ha Försök igen och Rapportera till Booqy. */
export function DialogResult({ result }: { result: Outcome | null }) {
  const ref = useRef<HTMLDivElement>(null)
  const text = result?.error ?? result?.ok
  useEffect(() => { if (text) ref.current?.scrollIntoView?.({ block: 'center' }) }, [text])
  if (!result || !text) return null
  return (
    <div ref={ref} className="dialog-result">
      {result.error
        ? <ErrorNote text={result.error} onRetry={result.retry} alwaysRetry={Boolean(result.retry)} />
        : <p role="status">{result.ok}</p>}
    </div>
  )
}
