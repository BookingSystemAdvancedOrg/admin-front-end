import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@booqy/brand'
import { ApiError } from '../../shared/api'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'
import { Loading } from '../../shared/Loading'
import {
  CODE_LENGTH, ERRORS, clock, lockSeconds, lookupCode, newId, registerWithCode,
  type CodeLookup, type Kind,
} from './api'
import { CodeKeypad } from './CodeKeypad'

/** Tid utan tryck innan inslagna siffror, namnet och felet rensas. */
export const IDLE_MS = 20_000
/** Hur länge "Anna incheckad 08:02" står kvar innan sifferknapparna är tillbaka. */
export const DONE_MS = 4_000
/** Hur länge tangentbordet skakar vid fel kod. */
export const SHAKE_MS = 300

type Phase =
  | { s: 'entry' }
  | { s: 'looking' }
  | { s: 'confirm'; who: CodeLookup; recordId: string; note?: string }
  | { s: 'acting'; who: CodeLookup; recordId: string }
  | { s: 'done'; text: string }
  | { s: 'locked'; until: number }

/**
 * Checka in eller ut med personlig kod, på en enhet där vem som helst i personalen
 * kan vara inloggad (inloggningen är bara enheten).
 *
 * Sex siffror -> uppslag -> namnet stort och en knapp ("Checka in" eller "Checka ut")
 * -> bekräftelse i 4 sekunder -> sifferknapparna igen. Fel kod skakar och räknas mot
 * låset (fem fel på tio minuter låser i fem minuter, servern håller räkningen).
 * Inget rensas av tid medan någon står i registreringen: tjugo sekunder utan tryck
 * ger tomma siffror igen.
 *
 * `global`: tar emot fysiska siffertangenter var som helst på sidan (kioskläget).
 * Annars bara när rutan har fokus, så att siffror i andra fält på sidan lämnas ifred.
 */
export function CodeCheckIn({
  locationId,
  global = false,
  onRegistered,
}: {
  locationId: string
  global?: boolean
  onRegistered?: () => void
}) {
  const [phase, setPhase] = useState<Phase>({ s: 'entry' })
  const [digits, setDigits] = useState('')
  const [shake, setShake] = useState(false)
  const [wrong, setWrong] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [fault, setFault] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const inflight = useRef(false)
  const alive = useRef(true)
  const phaseRef = useRef(phase)
  phaseRef.current = phase

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const reset = useCallback(() => {
    setPhase({ s: 'entry' })
    setDigits('')
    setWrong(false)
    setNotice(null)
    setFault(null)
  }, [])

  const lookup = useCallback(async (code: string) => {
    if (inflight.current) return
    inflight.current = true
    setPhase({ s: 'looking' })
    try {
      const who = await lookupCode(locationId, code)
      if (!alive.current) return
      setPhase({ s: 'confirm', who, recordId: newId() })
    } catch (err) {
      if (!alive.current) return
      setDigits('')
      if (err instanceof ApiError && err.code === 'code_locked') {
        setPhase({ s: 'locked', until: Date.now() + lockSeconds(err) * 1000 })
        setNow(Date.now())
      } else if (err instanceof ApiError && err.code === 'invalid_code') {
        setPhase({ s: 'entry' })
        setWrong(true)
        setShake(true)
        window.setTimeout(() => { if (alive.current) setShake(false) }, SHAKE_MS)
      } else {
        setPhase({ s: 'entry' })
        setFault(errorText(err, 'Koden kunde inte kontrolleras.', ERRORS))
      }
    } finally {
      inflight.current = false
    }
  }, [locationId])

  // Sjätte siffran: slå upp direkt.
  useEffect(() => {
    if (phase.s === 'entry' && digits.length === CODE_LENGTH) void lookup(digits)
  }, [digits, phase.s, lookup])

  // Tjugo sekunder utan tryck: börja om (siffror, namn och fel).
  useEffect(() => {
    const waiting = (phase.s === 'entry' && (digits.length > 0 || wrong || fault || notice)) || phase.s === 'confirm'
    if (!waiting) return
    const t = window.setTimeout(reset, IDLE_MS)
    return () => window.clearTimeout(t)
  }, [phase, digits, wrong, fault, notice, reset])

  // Bekräftelsen står i fyra sekunder.
  useEffect(() => {
    if (phase.s !== 'done') return
    const t = window.setTimeout(reset, DONE_MS)
    return () => window.clearTimeout(t)
  }, [phase, reset])

  // Låset räknar ned och släpper av sig självt.
  useEffect(() => {
    if (phase.s !== 'locked') return
    const until = phase.until
    const tick = window.setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= until) reset()
    }, 1000)
    return () => window.clearInterval(tick)
  }, [phase, reset])

  const press = useCallback((d: string) => {
    if (phaseRef.current.s !== 'entry') return
    setWrong(false)
    setNotice(null)
    setFault(null)
    setDigits((cur) => (cur.length < CODE_LENGTH ? cur + d : cur))
  }, [])
  const back = useCallback(() => {
    if (phaseRef.current.s !== 'entry') return
    setWrong(false)
    setDigits((cur) => cur.slice(0, -1))
  }, [])

  /** Fysiskt tangentbord: siffror, Backspace och Escape. Ger true när tangenten togs. */
  const handleKey = useCallback((key: string): boolean => {
    const s = phaseRef.current.s
    if (/^\d$/.test(key)) {
      if (s !== 'entry') return false
      press(key)
      return true
    }
    if (key === 'Backspace' && s === 'entry') {
      back()
      return true
    }
    if (key === 'Escape' && (s === 'entry' || s === 'confirm')) {
      reset()
      return true
    }
    return false
  }, [press, back, reset])

  useEffect(() => {
    if (!global) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"], dialog[open]')) return
      if (handleKey(e.key)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [global, handleKey])

  async function act(kind: Kind) {
    if (phase.s !== 'confirm') return
    const { who, recordId } = phase
    setPhase({ s: 'acting', who, recordId })
    try {
      const res = await registerWithCode(locationId, { ticket: who.ticket, kind, recordId })
      if (!alive.current) return
      setPhase({ s: 'done', text: `${res.name} ${kind === 'check_in' ? 'incheckad' : 'utcheckad'} ${clock(res.eventTime)}` })
      onRegistered?.()
    } catch (err) {
      if (!alive.current) return
      if (err instanceof ApiError && (err.code === 'already_checked_in' || err.code === 'not_checked_in')) {
        // Läget ändrades under tiden: visa det verkliga och erbjud det andra valet.
        const present = err.code === 'already_checked_in'
        setPhase({
          s: 'confirm', who: { ...who, present, since: present ? who.since : undefined }, recordId: newId(),
          note: present ? 'Du var redan incheckad.' : 'Du var inte incheckad.',
        })
      } else if (err instanceof ApiError && (err.code === 'ticket_expired' || err.code === 'invalid_ticket' || err.code === 'record_id_reused')) {
        reset()
        setNotice(ERRORS[err.code])
      } else {
        setPhase({ s: 'confirm', who, recordId })
        setFault(errorText(err, 'Registreringen sparades inte.', ERRORS))
      }
    }
  }

  const keypad = phase.s === 'entry' || phase.s === 'looking' || phase.s === 'locked'
  const left = phase.s === 'locked' ? Math.max(0, Math.ceil((phase.until - now) / 1000)) : 0

  return (
    <div
      className="pl-code"
      tabIndex={global ? undefined : 0}
      role="group"
      aria-label="Checka in med kod"
      onKeyDown={global ? undefined : (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        if (handleKey(e.key)) e.preventDefault()
      }}
    >
      {keypad ? (
        <>
          <CodeKeypad length={digits.length} shake={shake} disabled={phase.s !== 'entry'} onDigit={press} onBackspace={back} />
          <div className="pl-code__status" aria-live="polite">
            {phase.s === 'looking' ? <Loading variant="inline" label="Kontrollerar" /> : null}
            {phase.s === 'locked' ? <p className="pl-code__lock" role="alert">Försök igen om {Math.max(1, Math.ceil(left / 60))} min</p> : null}
            {wrong && phase.s === 'entry' ? <p className="pl-code__wrong" role="alert">Fel kod</p> : null}
            {notice && phase.s === 'entry' ? <p className="pl-code__wrong" role="alert">{notice}</p> : null}
          </div>
          <ErrorNote text={fault} onRetry={() => setFault(null)} />
        </>
      ) : null}

      {phase.s === 'confirm' || phase.s === 'acting' ? (
        <div className="pl-who">
          <h3 className="pl-who__name" aria-live="polite">{phase.who.name}</h3>
          <p className="pl-who__state">
            {phase.who.present ? `Du är incheckad${phase.who.since ? ` sedan ${clock(phase.who.since)}` : ''}` : 'Du är inte incheckad'}
          </p>
          {'note' in phase && phase.note ? <p className="pl-code__wrong" role="status">{phase.note}</p> : null}
          <ErrorNote text={fault} />
          <div className="pl-who__actions">
            <Button
              size="md" wide autoFocus
              variant={phase.who.present ? 'secondary' : 'primary'}
              busy={phase.s === 'acting'} busyLabel={phase.who.present ? 'Checkar ut…' : 'Checkar in…'}
              onClick={() => { setFault(null); void act(phase.who.present ? 'check_out' : 'check_in') }}
            >
              {phase.who.present ? 'Checka ut' : 'Checka in'}
            </Button>
            <Button size="md" wide variant="ghost" disabled={phase.s === 'acting'} onClick={reset}>Avbryt</Button>
          </div>
        </div>
      ) : null}

      {phase.s === 'done' ? <p className="pl-done" role="status">{phase.text}</p> : null}
    </div>
  )
}
