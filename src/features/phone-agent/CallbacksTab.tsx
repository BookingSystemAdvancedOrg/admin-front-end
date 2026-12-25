import { useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, LinkButton, toast } from '@booqy/brand'
import { CountPill } from '../../shared/CountPill'
import { ErrorNote } from '../../shared/ErrorNote'
import { Icon } from '../../shared/Icon'
import { SkelRows } from '../../shared/Skeleton'
import { errorText } from '../../shared/errors'
import { formatPhone } from '../../shared/phone'
import { ERRORS, closeCallback, listCallbacks, type Callback } from './api'
import { callTime } from './callTime'
import './telefon.css'

/** Så länge går "Klar" att ångra innan återuppringningen stängs. */
export const UNDO_MS = 6000

type CountProps = { locationId: string; onCount?: (n: number) => void }

/** Telefon > Återuppringningar: alla som vill bli uppringda. Samma lista som panelen i Bokningar. */
export default function CallbacksTab(props: CountProps) {
  return <CallbackList {...props} title="Vill bli uppringda" />
}

export function CallbackList({ locationId, title, compact = false, onCount }: CountProps & { title: string; compact?: boolean }) {
  const [items, setItems] = useState<Callback[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [closing, setClosing] = useState<string[]>([])
  // Det som väntar på att stängas. Skilt från listan, så att en levande hämtning inte rör det.
  const pending = useRef(new Map<string, { cb: Callback; timer: number }>())

  const show = useCallback((list: Callback[]) => {
    for (const [id, p] of pending.current) {
      const fresh = list.find((c) => c.callbackId === id)
      if (fresh) p.cb = fresh
      else { window.clearTimeout(p.timer); pending.current.delete(id) }
    }
    setClosing([...pending.current.keys()])
    setItems([...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
    setError(null)
  }, [])

  const load = useCallback(async () => {
    try {
      show(await listCallbacks(locationId))
    } catch (err) {
      // Ett fel är inte en tom lista: listan står kvar (eller hämtas inte), felet visas i kortet.
      setError(errorText(err, 'Återuppringningarna kunde inte visas.', ERRORS))
    }
  }, [locationId, show])

  useEffect(() => { void load() }, [load])
  useLiveRefresh(async () => show(await listCallbacks(locationId)))

  const waiting = items ? items.length - closing.length : null
  useEffect(() => { if (waiting !== null) onCount?.(waiting) }, [waiting, onCount])

  const commit = useCallback(async (id: string) => {
    const p = pending.current.get(id)
    if (!p) return
    window.clearTimeout(p.timer)
    pending.current.delete(id)
    try {
      await closeCallback(locationId, p.cb)
      setItems((list) => list?.filter((c) => c.callbackId !== id) ?? null)
      setClosing([...pending.current.keys()])
    } catch (err) {
      toast(errorText(err, 'Återuppringningen markerades inte som klar.', ERRORS), { tone: 'danger' })
      setClosing([...pending.current.keys()])
    }
    await load()
  }, [locationId, load])

  // Lämnar man sidan inom ångertiden stängs den direkt, annars går "Klar" förlorad.
  useEffect(() => {
    const map = pending.current
    const flush = () => { for (const id of [...map.keys()]) void commit(id) }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [commit])

  function done(cb: Callback) {
    pending.current.set(cb.callbackId, { cb, timer: window.setTimeout(() => void commit(cb.callbackId), UNDO_MS) })
    setClosing([...pending.current.keys()])
  }

  function undo(id: string) {
    window.clearTimeout(pending.current.get(id)?.timer)
    pending.current.delete(id)
    setClosing([...pending.current.keys()])
  }

  if (compact && !error && (!items || items.length === 0)) return null
  const first = items?.find((c) => c.phone && !closing.includes(c.callbackId))?.callbackId
  return (
    <Card title={<>{title} <CountPill count={waiting ?? 0} label={`${waiting} väntar`} /></>}>
      <ErrorNote text={error} onRetry={() => void load()} />
      {!items ? (error ? null : <div role="status" aria-label="Hämtar återuppringningarna"><SkelRows n={3} cols={2} /></div>) : items.length === 0 ? <p className="admin-empty">Inga återuppringningar.</p> : (
        <ul className="telefon-callbacks">
          {items.map((cb) => (
            <li key={cb.callbackId}>
              <div className="telefon-callbacks__who">
                <p>
                  <strong>{cb.name || 'Okänt namn'}</strong>
                  <span className="cell-muted telefon-nowrap">{callTime(cb.createdAt)}</span>
                </p>
                <p>
                  {cb.topic}{' '}
                  <Link className="telefon-link" to={`/telefon/samtal/${encodeURIComponent(cb.callId)}`}>Visa samtalet</Link>
                </p>
                {cb.preferredTime ? <p>Ring helst: {cb.preferredTime}</p> : null}
                {cb.phone ? <p className="telefon-mono">{formatPhone(cb.phone)}</p> : null}
              </div>
              {closing.includes(cb.callbackId) ? (
                <p className="telefon-callbacks__done" role="status">
                  Klar · <button type="button" className="telefon-link" onClick={() => undo(cb.callbackId)}>Ångra</button>
                </p>
              ) : (
                <div className="telefon-callbacks__actions">
                  {cb.phone ? (
                    <LinkButton variant={cb.callbackId === first ? 'primary' : 'secondary'} className="telefon-call" href={`tel:${cb.phone}`}
                      aria-label={`Ring upp ${cb.name || formatPhone(cb.phone)}`}>
                      <Icon name="phone" size={18} /> Ring upp
                    </LinkButton>
                  ) : null}
                  <Button variant="secondary" onClick={() => done(cb)}>Klar</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
