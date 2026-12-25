import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../shared/Icon'
import { Loading } from '../../shared/Loading'
import { requestPageAction } from '../../shared/nav'
import { useTenant } from '../../shared/tenant'
import { HelpLimited, HelpOff, HelpUnavailable, askHelp, getHelpStatus } from './helpApi'
import { ErrorActions } from '../../shared/ErrorNote'
import { asksContact, ContactBooqy } from '../../shared/contactBooqy'
import { BOOQY_FAULT } from '../../shared/errors'
import type { ErrorInfo } from '../../shared/errors'
import { METRICS, resolveLive } from './live'
import { spotlight } from './spotlight'
import type { HelpTurn } from './helpApi'
import { CLOSE_EVENT, OPEN_EVENT, helpChatEnabled, setHelpChatEnabled, withContext } from './chatState'
import type { HelpContext } from './chatState'
import { KB, actionAllowed, actionHref, entryVisible, viewOf } from './kb'
import type { HelpAction, HelpAnswer } from './kb'
import { OWNER_TEXT, REFUSE_TEXT } from './retrieve'
import './helpChat.css'

/**
 * Hjälpassistenten: en glaspanel till höger (hela skärmen på mobil) där man
 * frågar hur Booqy fungerar. Svaret är steg för steg ur hjälptexterna och
 * har knappar som tar en direkt till rätt sida, ibland med formuläret öppet.
 * Knapparna kontrolleras här (kb.ts actionAllowed), oavsett vad servern
 * skickar. Samtalet finns bara i fliken och försvinner vid utloggning.
 *
 * Öppnas med Fråga Booqy i sidhuvudet, från Hjälp, Mer eller ⌘K.
 * Från ? vid ett steg i Kom igång öppnas den med steget som sammanhang:
 * stegets frågor föreslås och stegets namn följer med varje fråga.
 */

type Message =
  | { id: number; role: 'user'; text: string; sent: string }
  | { id: number; role: 'assistant'; answer: HelpAnswer }
  | { id: number; role: 'notice'; text: string; info?: ErrorInfo; retry?: string }

let nextId = 1

export function HelpChat() {
  const { tenant, status, locationId } = useTenant()
  const navigate = useNavigate()
  const location = useLocation()
  const [enabled, setEnabled] = useState(false)
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [waiting, setWaiting] = useState(false)
  // Steget man frågar om (Kom igång), och om dess förslag redan använts.
  const [context, setContext] = useState<HelpContext | null>(null)
  const [contextAsked, setContextAsked] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // En fråga som kom med öppningen (fältet på Hjälp).
  const [pending, setPending] = useState<string | null>(null)
  const logRef = useRef<HTMLOListElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const panelId = useId()
  const panelRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (status !== 'ready') return
    let live = true
    void getHelpStatus().then((s) => {
      if (!live) return
      setHelpChatEnabled(s.enabled)
      setEnabled(s.enabled)
    })
    return () => {
      live = false
      setHelpChatEnabled(false)
    }
  }, [status])

  const show = useCallback((e?: Event) => {
    if (!helpChatEnabled()) return
    const detail = e instanceof CustomEvent ? (e.detail as HelpContext | { ask: string } | string | undefined) : undefined
    // Text: ett utkast att skriva klart. { ask }: frågan ställs direkt. Annars platsen hjälpen öppnades från.
    if (typeof detail === 'string') setDraft(detail)
    const next = detail && typeof detail === 'object' && 'key' in detail ? detail : undefined
    if (detail && typeof detail === 'object' && 'ask' in detail && detail.ask) setPending(detail.ask)
    if (next) {
      setContext(next)
      setContextAsked(false)
    }
    // Safari fokuserar inte knappar vid klick: då är det <body>, inget att gå tillbaka till.
    const from = document.activeElement
    returnTo.current = from instanceof HTMLElement && from !== document.body ? from : null
    setOpen(true)
  }, [])
  const close = useCallback(() => {
    setOpen(false)
    // Tillbaka dit man var. Öppnad från arket bakom Mer: tillbaka till Mer.
    // Raden längst ner visas igen först en bild senare (den var gömd under
    // panelen och går inte att fokusera förrän då): två bildrutor.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const back = returnTo.current?.isConnected
          ? returnTo.current
          : document.querySelector<HTMLElement>('.bq-dock__more') ?? document.querySelector<HTMLElement>('.topbar-help')
        back?.focus?.()
      }),
    )
  }, [])

  useEffect(() => {
    window.addEventListener(OPEN_EVENT, show)
    return () => window.removeEventListener(OPEN_EVENT, show)
  }, [show])

  useEffect(() => {
    const hide = () => {
      // Bara helskärmen döljer sidan; på större skärmar står panelen kvar.
      if (window.matchMedia?.('(max-width: 600px)').matches) setOpen(false)
    }
    window.addEventListener(CLOSE_EVENT, hide)
    return () => window.removeEventListener(CLOSE_EVENT, hide)
  }, [])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open, context])

  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [messages, waiting, context])

  const ask = async (question: string) => {
    const text = question.trim()
    if (!text || waiting) return
    const sent = withContext(text, context)
    const history: HelpTurn[] = messages.flatMap((m): HelpTurn[] =>
      m.role === 'user' ? [{ role: 'user', text: m.sent }] : m.role === 'assistant' ? [{ role: 'assistant', text: m.answer.text }] : [],
    )
    setMessages((ms) => [...ms, { id: nextId++, role: 'user', text, sent }])
    setDraft('')
    setContextAsked(true)
    setWaiting(true)
    try {
      let answer = await askHelp(sent, history, viewOf(tenant))
      if (answer.live) answer = await withLive(answer)
      setMessages((ms) => [...ms, { id: nextId++, role: 'assistant', answer }])
      // En levande siffra visas också där den står (Statistik), upplyst.
      if (answer.live && answer.actions[0] && actionAllowed(answer.actions[0], tenant)) go(answer.actions[0], { keepOpen: true })
    } catch (err) {
      if (err instanceof HelpOff) {
        // Booqy har stängt av assistenten: borta direkt, knappen och ⌘K också.
        turnOff()
        return
      }
      if (err instanceof HelpLimited) {
        setMessages((ms) => [...ms, { id: nextId++, role: 'notice', text: 'Du har ställt många frågor på kort tid. Vänta en stund och fråga igen.' }])
        return
      }
      const fault = err instanceof HelpUnavailable ? err : new HelpUnavailable(null)
      const notice = `Assistenten kunde inte svara just nu. ${BOOQY_FAULT}`
      const info: ErrorInfo = {
        text: notice,
        actor: 'booqy',
        code: fault.code,
        status: fault.status,
        ...(fault.requestId ? { requestId: fault.requestId } : {}),
      }
      setMessages((ms) => [...ms, { id: nextId++, role: 'notice', text: notice, info, retry: text }])
    } finally {
      setWaiting(false)
      inputRef.current?.focus()
    }
  }

  useEffect(() => {
    if (!open || !pending || waiting) return
    setPending(null)
    void ask(pending)
    // ask ritas om varje gång; frågan ställs en gång
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pending, waiting])

  // Telefon: panelen tar hela skärmen, så resten går inte att nå.
  const full = open && Boolean(window.matchMedia?.('(max-width: 600px)').matches)
  useEffect(() => {
    if (!full) return
    const rest = Array.from(document.body.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.inert && !el.contains(panelRef.current),
    )
    rest.forEach((el) => (el.inert = true))
    inputRef.current?.focus()
    return () => rest.forEach((el) => (el.inert = false))
  }, [full])

  const restart = () => {
    setMessages([])
    setContext(null)
  }

  const turnOff = () => {
    setHelpChatEnabled(false)
    restart()
    close()
    setEnabled(false)
  }

  const withLive = async (answer: HelpAnswer): Promise<HelpAnswer> => {
    const live = answer.live!
    const metric = METRICS[live.metric]
    const isOwner = tenant?.role === 'owner_user'
    let text: string | null = null
    try {
      text = await resolveLive(live, { locationId, timezone: tenant?.locations.find((l) => l.locationId === locationId)?.timezone ?? null, isOwner })
    } catch {
      text = null
    }
    if (text) return { ...answer, text }
    return {
      ...answer,
      text: metric?.money && !isOwner ? 'Den siffran ser bara restaurangens ägare.' : 'Jag kunde inte hämta siffran just nu. Den finns på Statistik.',
    }
  }

  /** Dit knappen pekar, och lys upp målen. Står man redan där skrollar den bara dit. */
  function go(action: HelpAction, opts: { keepOpen?: boolean } = {}) {
    if (!actionAllowed(action, tenant)) return
    const href = actionHref(action)
    const here = `${location.pathname}${location.search}${location.hash}`
    const samePage = location.pathname === action.to && (!action.hash || location.hash === `#${action.hash}`) &&
      Object.entries(action.query ?? {}).every(([k, v]) => new URLSearchParams(location.search).get(k) === v)
    if (action.pageAction) requestPageAction(action.pageAction)
    if (!samePage || (action.pageAction && here !== href)) navigate(href)
    // På mobil täcker panelen sidan: stäng så att man ser dit man kom.
    if (!opts.keepOpen && window.matchMedia?.('(max-width: 600px)').matches) close()
    if (action.highlight?.length) {
      void spotlight(action.highlight).then((lit) => {
        // Panelen får inte skymma det som lyses upp: då stängs den (svaret finns kvar när den öppnas igen).
        const panel = panelRef.current?.getBoundingClientRect()
        const covered = panel && lit.some((el) => {
          const r = el.getBoundingClientRect()
          return r.right > panel.left && r.left < panel.right && r.bottom > panel.top && r.top < panel.bottom && r.width > 0
        })
        if (covered) close()
      })
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void ask(draft)
  }
  const onInputKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void ask(draft)
    }
  }

  if (!enabled || status !== 'ready') return null

  const view = viewOf(tenant)
  const suggestions = KB.entries
    .filter((e) => e.suggestion && entryVisible(e, view))
    .slice(0, 3)
    .map((e) => e.suggestion as string)
  const contextQuestions = context && !contextAsked ? context.questions.slice(0, 3) : []
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')?.id

  if (!open) return null

  const panel = (
    <section
      id={panelId}
      ref={panelRef}
      className="help-panel"
      role="dialog"
      aria-modal={full}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
      }}
    >
      <header className="help-head">
        <div>
          <h2 className="help-title" id={titleId}>
            Hjälpassistenten
          </h2>
          <p className="help-sub">Svarar utifrån Booqys hjälptexter</p>
        </div>
        <div className="help-head-actions">
          {messages.length > 0 && (
            <button type="button" className="help-icon-btn" onClick={restart} aria-label="Börja om">
              <Icon name="undo" size={16} />
            </button>
          )}
          <button type="button" className="help-icon-btn" onClick={close} aria-label="Stäng Fråga Booqy">
            <Icon name="close" size={16} />
          </button>
        </div>
      </header>

      {context && (
        <div className="help-context">
          <span className="help-context__pill" data-help-context={context.key}>
            <span className="help-context__label">{context.label}</span>
            <button
              type="button"
              className="help-context__clear"
              onClick={() => setContext(null)}
              aria-label={`Sluta fråga om ${context.label}`}
            >
              <Icon name="close" size={12} />
            </button>
          </span>
        </div>
      )}

      <ol className="help-log" ref={logRef} aria-live="polite" aria-label="Samtal">
        {messages.length === 0 && !context && (
          <li className="help-empty">
            <p>Fråga hur något fungerar.</p>
            {suggestions.length > 0 && (
              <div className="help-suggestions">
                {suggestions.map((s) => (
                  <button key={s} type="button" className="help-chip" onClick={() => void ask(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </li>
        )}
        {messages.map((m) =>
          m.role === 'user' ? (
            <li key={m.id} className="help-msg help-msg--user">
              <span className="sr-only">Du: </span>
              {m.text}
            </li>
          ) : m.role === 'notice' ? (
            <li key={m.id} className={`help-msg help-msg--notice${m.info ? ' help-msg--fault' : ''}`}>
              <span role="status">{m.text}</span>
              {m.info && (
                <ErrorActions text={m.text} info={m.info} onRetry={m.retry ? () => void ask(m.retry!) : undefined} />
              )}
            </li>
          ) : (
            <li key={m.id} className="help-msg help-msg--bot">
              <span className="sr-only">Assistenten: </span>
              <p className="help-answer">{m.answer.text}</p>
              {m.answer.steps.length > 0 && (
                <ol className="help-steps">
                  {m.answer.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              )}
              <Actions
                actions={m.answer.actions.filter((a) => actionAllowed(a, tenant))}
                primary={m.id === lastAssistant}
                contact={needsContact(m.answer)}
                onGo={go}
              />
            </li>
          ),
        )}
        {contextQuestions.length > 0 && (
          <li className="help-empty help-context-ask">
            <div className="help-suggestions">
              {contextQuestions.map((s) => (
                <button key={s} type="button" className="help-chip" onClick={() => void ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </li>
        )}
        {waiting && (
          <li className="help-msg help-msg--bot help-msg--waiting">
            <Loading variant="inline" label="Letar i hjälpen" />
          </li>
        )}
      </ol>

      <form className="help-compose" onSubmit={onSubmit}>
        <label className="sr-only" htmlFor={`${panelId}-q`}>
          Din fråga
        </label>
        <textarea
          id={`${panelId}-q`}
          ref={inputRef}
          className="help-input"
          rows={1}
          maxLength={500}
          placeholder="Till exempel: Hur lägger jag till en rätt?"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onInputKey}
        />
        <button type="submit" className="help-send" disabled={!draft.trim() || waiting} aria-label="Skicka frågan">
          <Icon name="send" size={18} />
        </button>
      </form>
      <button
        type="button"
        className="help-all"
        onClick={() => {
          close()
          navigate('/hjalp')
        }}
      >
        Alla guider
      </button>
    </section>
  )
  return full ? createPortal(panel, document.body) : panel
}

/** Inget svar i hjälpen (inte ägarens sak, inte en hemlighet), eller ett svar som hänvisar till Booqy. */
function needsContact(answer: HelpAnswer): boolean {
  return asksContact(answer.text) || (!answer.known && answer.text !== OWNER_TEXT && answer.text !== REFUSE_TEXT)
}

function Actions({ actions, primary, contact, onGo }: { actions: HelpAction[]; primary: boolean; contact: boolean; onGo: (a: HelpAction) => void }) {
  if (actions.length === 0 && !contact) return null
  return (
    <div className="help-actions">
      {actions.map((a, i) => (
        <button
          key={a.id}
          type="button"
          className={`btn ${primary && i === 0 ? 'primary' : 'outline'} square help-go`}
          onClick={() => onGo(a)}
        >
          {a.label}
          <Icon name="arrow-right" size={16} />
        </button>
      ))}
      {contact && <ContactBooqy className="btn outline square help-go" />}
    </div>
  )
}
