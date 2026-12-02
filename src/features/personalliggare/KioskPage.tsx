import { Suspense, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@booqy/brand'
import { isApiConfigured } from '../../shared/api'
import { BrandMark } from '../../shared/BrandMark'
import { BusyBar } from '../../shared/motion/BusyBar'
import './kiosk.css'
import { useLiveRefresh } from '../../shared/live'
import { Loading } from '../../shared/Loading'
import { NoLocation } from '../../shared/NoLocation'
import { PlanLocked } from '../../shared/PlanLocked'
import { currentLocation, useTenant } from '../../shared/tenant'
import { CodeCheckIn } from './CodeCheckIn'
import './personalliggare.css'

const timeOf = (d: Date) => d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' })
const dateOf = (d: Date) => d.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Stockholm' })

/**
 * Kioskläget för personalliggaren: en helskärmsvy för en delad surfplatta, utan
 * sidomeny och sidhuvud, bara märket, platsens namn, klockan och sifferknapparna.
 * Vem som helst i personalen kan vara inloggad: inloggningen är bara enheten, den som
 * checkar in identifieras av sin kod. Vyn hämtar restaurangen om var 15:e sekund,
 * vilket håller inloggningen vid liv och plockar upp en ändrad plan.
 * Inga namn eller listor visas här, bara det som hör till koden som slås in.
 */
export default function KioskPage() {
  const state = useTenant()
  const navigate = useNavigate()
  const location = currentLocation(state)
  const enabled = Boolean(state.tenant?.entitlements?.features?.personalliggare)
  const [clock, setClock] = useState(() => new Date())

  useLiveRefresh(() => state.refresh(), { enabled: isApiConfigured() && state.status === 'ready' })

  useEffect(() => {
    const t = window.setInterval(() => setClock(new Date()), 10_000)
    return () => window.clearInterval(t)
  }, [])

  // Skärmen får inte somna medan kiosken står uppe (stöds inte överallt: då gör det inget).
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    let gone = false
    const ask = () => {
      const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
      wl?.request('screen').then((l) => { if (gone) void l.release(); else lock = l }).catch(() => undefined)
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

  let body
  if (!state.tenant) body = <Loading variant="screen" label="Hämtar" />
  else if (!enabled) body = <main className="pl-kiosk__plain"><PlanLocked /></main>
  else if (!location) body = <main className="pl-kiosk__plain"><NoLocation /></main>
  else body = (
    <main className="pl-kiosk__body">
      <section className="pl-kiosk__time" aria-label="Klockan">
        <p className="pl-kiosk__clock">{timeOf(clock)}</p>
        <p className="pl-kiosk__date">{dateOf(clock)}</p>
      </section>
      <section className="pl-kiosk__pad" aria-label="Checka in eller ut med kod">
        <CodeCheckIn locationId={location.locationId} global />
      </section>
    </main>
  )

  return (
    <div className="pl-kiosk">
      <BusyBar />
      <header className="pl-kiosk__head">
        <span className="pl-kiosk__brand"><BrandMark size={36} /><h1 className="pl-kiosk__place">{location?.name ?? 'Personalliggare'}</h1></span>
        <Button size="sm" variant="secondary" onClick={() => navigate('/personalliggare')}>Lämna kiosk</Button>
      </header>
      <Suspense fallback={<Loading variant="screen" label="Hämtar" />}>{body}</Suspense>
    </div>
  )
}
