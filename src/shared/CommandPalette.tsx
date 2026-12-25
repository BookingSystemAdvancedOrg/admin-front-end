import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { Loading } from './Loading'
import type { IconName } from './Icon'

/**
 * Kommandopaletten (⌘K, Ctrl+K på Windows och Linux, eller sökrutan i
 * sidhuvudet). En centrerad glasruta över en nedtonad sida: ett sökfält med
 * fokus, träffar i grupper (Bokningar idag, Åtgärder, Gå till ...), pilarna flyttar,
 * Enter kör och Esc stänger. Fokus går tillbaka dit det var.
 */

export type PaletteItem = {
  id: string
  group: 'Bokningar idag' | 'Åtgärder' | 'Gå till' | 'Inställningar' | 'Senaste' | 'Kunder'
  label: string
  hint?: string
  icon: IconName
  /** Fler ord som ska ge träff (t.ex. "tema" för Utseende). */
  keywords?: string
  /** Syns bara när man har skrivit något (enskilda inställningar). */
  searchOnly?: boolean
  /** Egen träffregel (bokningar: namn, telefon, bord) i stället för texten. */
  match?: (query: string) => boolean
  run: () => void
}

const OPEN_EVENT = 'booqy:palette'
/** Tomt fält: det senaste först. Vid sökning: gästerna först, kundregistret sist. */
const EMPTY_ORDER: PaletteItem['group'][] = ['Senaste', 'Åtgärder', 'Gå till']
const SEARCH_ORDER: PaletteItem['group'][] = ['Bokningar idag', 'Åtgärder', 'Gå till', 'Inställningar', 'Kunder']
/** Bokningar och kunder söks från två tecken. */
const GUEST_CHARS = 2

/** Öppnar paletten (sökrutan i sidhuvudet). */
export function openPalette() {
  window.dispatchEvent(new Event(OPEN_EVENT))
}

/** "⌘K" på Mac och iPad, annars "Ctrl K". */
export function paletteShortcut(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  return /Mac|iPhone|iPad/.test(ua) ? '⌘K' : 'Ctrl K'
}

/** Gemener utan accenter, så att "oversikt" hittar "Översikt". */
function fold(text: string): string {
  return text.toLocaleLowerCase('sv-SE').normalize('NFD').replace(/[̀-ͯ]/g, '')
}

export function CommandPalette({
  items,
  bookings,
  onGuestSearch,
}: {
  items: () => PaletteItem[]
  /** Dagens bokningar, hämtade när paletten öppnas. Saknas = rollen har inte Bokningar. */
  bookings?: () => Promise<PaletteItem[]>
  /** Sista raden vid sökning: sök texten bland kunderna. */
  onGuestSearch?: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // Valet följer raden, inte platsen: bokningarna kommer efteråt och får inte byta det under handen (null = första).
  const [activeId, setActiveId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const [today, setToday] = useState<PaletteItem[] | 'loading' | 'error'>('loading')
  const loads = useRef(0)
  const loadToday = useCallback(() => {
    if (!bookings) return
    const mine = ++loads.current
    setToday('loading')
    bookings().then(
      (found) => mine === loads.current && setToday(found),
      () => mine === loads.current && setToday('error'),
    )
  }, [bookings])
  const baseId = useId()

  const show = useCallback(() => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setQuery('')
    setActiveId(null)
    setOpen(true)
    loadToday()
  }, [loadToday])
  const close = useCallback(() => {
    setOpen(false)
    // Tillbaka till knappen eller fältet man stod på.
    requestAnimationFrame(() => returnTo.current?.focus?.())
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (open) close()
        else show()
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener(OPEN_EVENT, show)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(OPEN_EVENT, show)
    }
  }, [open, show, close])

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    const html = document.documentElement
    const prev = html.style.overflow
    html.style.overflow = 'hidden'
    return () => {
      html.style.overflow = prev
    }
  }, [open])

  // Listan räknas när paletten öppnas (rätt sidor och senaste för stunden).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const all = useMemo(() => (open ? items() : []), [open])
  const text = query.trim()
  const guestQuery = text.length >= GUEST_CHARS
  const results = useMemo(() => {
    const q = fold(text)
    if (!q) return EMPTY_ORDER.flatMap((g) => all.filter((i) => i.group === g && !i.searchOnly))
    const hit = all.filter((i) => fold(`${i.label} ${i.hint ?? ''} ${i.keywords ?? ''}`).includes(q))
    if (guestQuery && Array.isArray(today)) hit.push(...today.filter((i) => i.match?.(text)))
    if (guestQuery && onGuestSearch) {
      hit.push({ id: 'guests', group: 'Kunder', label: `Sök ”${text}” bland kunder`, icon: 'users', run: () => onGuestSearch(text) })
    }
    // Samma namn två gånger (en sida och dess inställning): den första står kvar. Två gäster får heta lika.
    const seen = new Set<string>()
    return SEARCH_ORDER.flatMap((g) => hit.filter((i) => i.group === g)).filter((i) => {
      if (i.group === 'Bokningar idag') return true
      const name = fold(i.label)
      if (seen.has(name)) return false
      seen.add(name)
      return true
    })
  }, [all, text, today, guestQuery, onGuestSearch])
  const current = Math.max(results.findIndex((r) => r.id === activeId), 0)
  const setActive = (i: number) => setActiveId(results[i]?.id ?? null)

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [current, results])

  if (!open) return null

  const optionId = (i: number) => `${baseId}-opt-${i}`
  const run = (item: PaletteItem | undefined) => {
    if (!item) return
    setOpen(false)
    returnTo.current = null
    item.run()
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    // Knapparna (Stäng, Försök igen) sköter sina egna tangenter.
    if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === 'Tab')) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive(results.length ? (current + 1) % results.length : 0)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(results.length ? (current - 1 + results.length) % results.length : 0)
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setActive(Math.max(results.length - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(results[current])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Tab') {
      // Fokus stannar i fältet; pilarna väljer.
      e.preventDefault()
    }
  }

  let index = -1
  const groups = text ? SEARCH_ORDER : EMPTY_ORDER
  const searching = Boolean(bookings) && guestQuery
  return createPortal(
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Sök och kommandon" onKeyDown={onKeyDown}>
        <div className="palette-search">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${baseId}-list`}
            aria-activedescendant={results.length ? optionId(current) : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            placeholder="Sök gäst, sida eller åtgärd"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveId(null)
            }}
          />
          <kbd className="palette-kbd">Esc</kbd>
          <button type="button" className="palette-close" onClick={close}>Stäng</button>
        </div>
        <div className="palette-list" id={`${baseId}-list`} role="listbox" aria-label="Träffar" ref={listRef}>
          {searching && today === 'loading' && (
            <div className="palette-status"><Loading variant="inline" label="Hämtar dagens bokningar" /></div>
          )}
          {searching && today === 'error' && (
            <div className="palette-status" role="alert">
              Dagens bokningar kunde inte hämtas.
              <button type="button" className="palette-retry" onClick={() => { loadToday(); inputRef.current?.focus() }}>Försök igen</button>
            </div>
          )}
          {results.length === 0 && <p className="palette-empty">Inga träffar för ”{text}”.</p>}
          {groups.map((group) => {
            const inGroup = results.filter((r) => r.group === group)
            if (inGroup.length === 0) return null
            const headId = `${baseId}-g${groups.indexOf(group)}`
            return (
              <div key={group} role="group" aria-labelledby={headId} className="palette-group">
                <p className="palette-group-label" id={headId}>
                  {group}
                </p>
                {inGroup.map((item) => {
                  index += 1
                  const i = index
                  return (
                    <div
                      key={item.id}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === current}
                      className="palette-option"
                      onMouseMove={() => i !== current && setActive(i)}
                      onClick={() => run(item)}
                    >
                      <span className="palette-option-icon" aria-hidden="true">
                        <Icon name={item.icon} size={18} />
                      </span>
                      <span className="palette-option-label">{item.label}</span>
                      {item.hint && <span className="palette-option-hint">{item.hint}</span>}
                      <Icon name="arrow-right" size={16} className="palette-option-go" />
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
        <p className="palette-foot" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> välj</span>
          <span><kbd>Enter</kbd> öppna</span>
          <span><kbd>Esc</kbd> stäng</span>
        </p>
      </div>
    </div>,
    document.body,
  )
}

/** Den lilla sökrutan i sidhuvudet: öppnar paletten. */
export function PaletteTrigger() {
  return (
    <button
      type="button"
      className="palette-trigger"
      onClick={openPalette}
      aria-label="Sök"
      aria-keyshortcuts={paletteShortcut() === '⌘K' ? 'Meta+K' : 'Control+K'}
    >
      <Icon name="search" size={16} />
      <span className="palette-trigger-text">Sök</span>
      {/* Genvägen ritas med CSS: namnet är "Sök", genvägen står i aria-keyshortcuts. */}
      <kbd className="palette-trigger-kbd" data-key={paletteShortcut()} aria-hidden="true" />
    </button>
  )
}
