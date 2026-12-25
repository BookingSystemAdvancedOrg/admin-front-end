import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { toast } from '@booqy/brand'
import { BackButton } from '../../shared/BackButton'
import { BrandMark } from '../../shared/BrandMark'
import { Icon } from '../../shared/Icon'
import { usePwaInstall } from '../../shared/pwa'
import { INSTALL_STEP_KEY } from '../../shared/storageRegistry'
import { useEscape } from '../../shared/useEscape'
import { useModalFocus } from '../../shared/useModalFocus'
import { CHOICES, accountChecked, detectPhone, hiddenForNow, hideForAWeek, installOffered, setKnownInstalled, stepsFor, useInstallState } from './install'
import type { Phone } from './install'
import { GlyphIcon, PhoneDrawing } from './PhoneDrawing'
import './installGuide.css'

/** Där guiden lämnades: den öppnas på samma steg igen (bara den här fliken). */
type Place = { step: number; phone: Phone | null }
const START: Place = { step: 0, phone: null }

function savedPlace(): Place {
  try {
    const raw = JSON.parse(sessionStorage.getItem(INSTALL_STEP_KEY) ?? 'null') as Partial<Place> | null
    return raw && Number.isInteger(raw.step) && raw.step! >= 0 ? { step: raw.step!, phone: raw.phone ?? null } : START
  } catch {
    return START
  }
}
function savePlace(place: Place) {
  try {
    sessionStorage.setItem(INSTALL_STEP_KEY, JSON.stringify(place))
  } catch {
    // Utan lagring börjar guiden om på steg 1.
  }
}

/** Installera direkt när webbläsaren kan (Chrome), annars guiden. Samma knapp på Översikt och i Inställningar. */
export function useInstallButton() {
  const { canPrompt, prompt } = usePwaInstall()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const show = useCallback(() => setOpen(true), [])
  const press = (e: MouseEvent<HTMLButtonElement>) => {
    // Safari ger inte en tryckt knapp fokus: utan det har fokus ingenstans att gå tillbaka till.
    e.currentTarget.focus({ preventScroll: true })
    if (!canPrompt) return show()
    void prompt().then((ok) => {
      if (!ok) return
      // Opera säger aldrig till själv (appinstalled) att appen är på plats.
      setKnownInstalled('seen')
      toast('Booqy läggs på hemskärmen. Öppna appen därifrån.', { tone: 'success' })
    })
  }
  return { label: canPrompt ? 'Installera' : 'Visa hur', press, show, sheet: open ? <InstallSheet onClose={close} /> : null }
}

/** Kortet på Översikt. Borta i appen, när den är installerad och en vecka efter att man stängt det. */
export function InstallCard() {
  useInstallState()
  const { label, press, sheet } = useInstallButton()
  const shown = installOffered() && accountChecked() && !hiddenForNow()
  return (
    <>
      {shown && (
        <section className="admin-card install-card" aria-labelledby="install-card-title">
          <BrandMark size={48} />
          <h2 id="install-card-title">Lägg Booqy på hemskärmen</h2>
          <button type="button" className="install-x" aria-label="Stäng, fråga igen om en vecka" onClick={hideForAWeek}>
            <Icon name="close" size={20} />
          </button>
          <div className="install-card__go">
            <button type="button" className="btn primary" onClick={press}>
              {label}
            </button>
            <button type="button" className="install-link" onClick={() => setKnownInstalled('told')}>
              Jag har den redan
            </button>
          </div>
        </section>
      )}
      {sheet}
    </>
  )
}

/** **ord** blir fetstil: det man trycker på. */
function Rich({ text }: { text: string }) {
  return <>{text.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</>
}
const plain = (text: string) => text.replaceAll('**', '')

/** Hur långt (px) eller fort (px/ms) guiden dras ned innan den stängs. */
const CLOSE_DISTANCE = 90
const CLOSE_SPEED = 0.6

/** Guiden över hela skärmen: ett steg i taget för just den här telefonen och webbläsaren. */
export function InstallSheet({ onClose }: { onClose: () => void }) {
  const { canPrompt, installed, prompt } = usePwaInstall()
  const [place, setPlace] = useState(savedPlace)
  const [choosing, setChoosing] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const focusRef = useModalFocus()
  const setBox = useCallback(
    (el: HTMLDivElement | null) => {
      box.current = el
      return focusRef(el)
    },
    [focusRef],
  )
  useEscape(onClose)
  // Sidan bakom står still.
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('drawer-lock')
    return () => root.classList.remove('drawer-lock')
  }, [])

  const detected = detectPhone()
  const phone = place.phone ?? detected ?? CHOICES[0].items[0].phone
  const direct = !place.phone && canPrompt
  const steps = stepsFor(phone, direct)
  // Installerad medan guiden är öppen: direkt till "Öppna från hemskärmen".
  // Öppnas guiden senare, för en ny telefon, går den att bläddra som vanligt.
  const [before, setBefore] = useState(installed)
  const done = installed && !before
  // Kan webbläsaren installera direkt är steget knappen, också när erbjudandet kommer mitt i guiden.
  const at = done ? steps.length - 1 : direct ? 0 : Math.min(place.step, steps.length - 1)
  const step = steps[at]
  const last = at === steps.length - 1
  const ends = step.drawing.kind === 'home'
  const link = `${window.location.origin}/ladda-ner`

  function go(next: Place) {
    setPlace(next)
    savePlace(next)
    setCopied(null)
  }
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [at, choosing, phone])

  useEffect(() => {
    if (done) savePlace(START)
  }, [done])

  function next() {
    if (!last) return go({ ...place, step: at + 1 })
    savePlace(START)
    if (ends) setKnownInstalled('told')
    onClose()
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied('yes')
    } catch {
      setCopied('no')
    }
  }

  // Dra ned i huvudet för att stänga.
  const drag = useRef<{ y: number; t: number } | null>(null)
  const onDown = (e: ReactPointerEvent) => {
    if ((e.target as Element).closest('button')) return
    drag.current = { y: e.clientY, t: e.timeStamp }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onMove = (e: ReactPointerEvent) => {
    if (drag.current && box.current) box.current.style.translate = `0 ${Math.max(0, e.clientY - drag.current.y)}px`
  }
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || !box.current) return
    const dy = e.clientY - d.y
    if (e.type === 'pointerup' && (dy > CLOSE_DISTANCE || (dy > 24 && dy / Math.max(1, e.timeStamp - d.t) > CLOSE_SPEED))) onClose()
    else box.current.style.translate = ''
  }

  return createPortal(
    <div className="install-sheet" role="dialog" aria-modal="true" aria-label="Lägg Booqy på hemskärmen" ref={setBox}>
      <div className="install-sheet__head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <p className="install-sheet__count">{choosing ? 'Välj telefon och webbläsare' : `Steg ${at + 1} av ${steps.length}`}</p>
        <button type="button" className="install-x" aria-label="Stäng" onClick={onClose}>
          <Icon name="close" size={22} />
        </button>
        {!choosing && (
          <div className="install-sheet__bar" aria-hidden="true">
            {steps.map((_, i) => (
              <span key={i} className={i <= at ? 'is-done' : undefined} />
            ))}
          </div>
        )}
      </div>

      {choosing ? (
        <div className="install-sheet__choices" ref={body}>
          {CHOICES.map(({ group, items }) => (
            <section key={group} aria-label={group}>
              <h3>{group}</h3>
              <ul>
                {items.map((c) => (
                  <li key={c.label}>
                    <button
                      type="button"
                      className="btn outline"
                      onClick={() => {
                        setChoosing(false)
                        setBefore(installed)
                        go({ step: 0, phone: c.phone })
                        box.current?.focus({ preventScroll: true })
                      }}
                    >
                      {c.label}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <div className="install-sheet__body" ref={body}>
          <PhoneDrawing drawing={step.drawing} tablet={phone.tablet} />
          <div className="install-sheet__words">
            <p className="install-sheet__text">
              <Rich text={step.text} />
            </p>
            {step.hint && <p className="install-sheet__hint">{step.hint}</p>}
            {step.other && (
              <button type="button" className="install-sheet__other" onClick={() => go({ step: 0, phone: step.other!.phone })}>
                {step.other.label}
                <GlyphIcon glyph={step.other.glyph} />
              </button>
            )}
            {step.action === 'copy' && (
              <button type="button" className="btn outline" onClick={() => void copy()}>
                {copied === 'yes' ? 'Länken är kopierad' : 'Kopiera länken'}
              </button>
            )}
            {copied === 'no' && <p className="install-sheet__hint install-sheet__address">Skriv adressen själv: {link}</p>}
            {!ends && <p className="install-sheet__upright">Håll telefonen upprätt, så ser det ut som på bilden.</p>}
          </div>
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {choosing ? 'Välj telefon och webbläsare' : [`Steg ${at + 1} av ${steps.length}.`, plain(step.text), step.hint, step.keep].filter(Boolean).join(' ')}
        {copied === 'yes' ? ' Länken är kopierad.' : ''}
      </p>

      <div className="install-sheet__foot">
        {choosing ? (
          <BackButton onClick={() => setChoosing(false)}>Tillbaka till stegen</BackButton>
        ) : (
          <>
            {step.keep && <p className="install-sheet__keep">{step.keep}</p>}
            <div className="install-sheet__nav">
              {at > 0 && !done && (
                <BackButton onClick={() => go({ ...place, step: at - 1 })} />
              )}
              {step.action === 'install' ? (
                <button type="button" className="btn primary" onClick={() => void prompt().then((ok) => ok && setKnownInstalled('seen'))}>
                  Installera
                </button>
              ) : (
                <button type="button" className="btn primary" onClick={next}>
                  {!last ? 'Nästa' : ends ? 'Klar, jag har den' : 'Stäng'}
                </button>
              )}
            </div>
            <button type="button" className="install-link" onClick={() => setChoosing(true)}>
              Annan telefon eller webbläsare
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
