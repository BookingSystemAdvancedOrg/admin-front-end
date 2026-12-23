import { useEffect, useRef, useState } from 'react'
import { errorText } from '../../shared/errors'
import { Icon } from '../../shared/Icon'
import { useModalFocus } from '../../shared/useModalFocus'
import ModalOverlay from '../../shared/ModalOverlay'
import { useConfirm } from '../../shared/ConfirmDialog'
import { defaultCourse } from './data'
import type { MenuCategoryEntry } from './data'
import type { Course } from '../bestallningar/table-order/types'
import { Select } from '../../shared/Select'
import type { MenuCategories, MenuCategoryInput } from './menuApi'
import { isConflict } from '../../shared/merge'
import { ChangedNote } from '../../shared/ChangedNote'
import { categoryListError, cleanDescription, DESCRIPTION_MAX, MAX_CATEGORIES, mergeCategoryRows, NAME_MAX } from './menuForm'
import type { CategoryRow } from './menuForm'
import { ServingSection, toPeriodDrafts } from './ServingSection'
import type { PeriodDraft } from './ServingSection'
import { normalizeServing, periodsValid, servingLabel } from './serving'
import { DEFAULT_TIMEZONE } from '../installningar/data'
import { ErrorNote } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { NO_TICKET, printErrorText } from '../bestallningar/printApi'
import type { TicketRouting } from '../bestallningar/printApi'
import { SendTo } from '../printers/SendTo'
import { categoryStation, soundsLikeDrinks } from '../printers/kinds'

/** En kategori i listan, med rätten på bordsbeställningar (saknas = standard). */
type Row = {
  categoryId?: string
  name: string
  course?: Course
  /** Texten under rubriken, som den skrivs. */
  description: string
  mode: 'always' | 'chosen'
  periods: PeriodDraft[]
  /** Text och tider utfällda. */
  open: boolean
}

function toRow(c: CategoryRow & { course?: Course }, open = false): Row {
  return {
    ...(c.categoryId ? { categoryId: c.categoryId } : {}),
    name: c.name,
    ...(c.course ? { course: c.course } : {}),
    description: c.description ?? '',
    mode: c.serving?.length ? 'chosen' : 'always',
    periods: toPeriodDrafts(c.serving),
    open,
  }
}

const hoursOf = (r: Row) => (r.mode === 'chosen' ? normalizeServing(r.periods) : null)
const hoursValid = (r: Row) => periodsValid(r.mode, r.periods)

/**
 * Raden som den sparas. description/serving skickas när de har ett värde,
 * och som null när det sparade (base) hade ett som nu tagits bort.
 */
function toEntry(r: Row, base: MenuCategoryEntry[]): MenuCategoryInput {
  const was = r.categoryId ? base.find((c) => c.categoryId === r.categoryId) : undefined
  const description = cleanDescription(r.description)
  const serving = hoursOf(r)
  return {
    ...(r.categoryId ? { categoryId: r.categoryId } : {}),
    name: r.name.trim(),
    ...(r.course ? { course: r.course } : {}),
    ...(description || was?.description ? { description: description || null } : {}),
    ...(serving || was?.serving?.length ? { serving } : {}),
  }
}

const payload = (rows: Row[], base: MenuCategoryEntry[]) => rows.map((r) => toEntry(r, base))

/** Det sparade, i samma form som det som skickas, för att se om något ändrats. */
const savedPayload = (base: MenuCategoryEntry[]) => payload(base.map((c) => toRow(c)), base)

/** Rätterna i den ordning de serveras, som i bordsbeställningen. */
const COURSES: { id: Course; label: string }[] = [
  { id: 'starters', label: 'Förrätt' },
  { id: 'mains', label: 'Varmrätt' },
  { id: 'desserts', label: 'Efterrätt' },
  { id: 'drinks', label: 'Dryck' },
  { id: 'other', label: 'Övrigt' },
]

/**
 * Restaurangens egna kategorier: lägg till, byt namn, flytta upp och ner,
 * ta bort. En kategori med rätter kan inte tas bort (servern säger samma
 * sak); flytta rätterna först. Hela listan sparas på en gång.
 *
 * Under "Text och tider" har varje kategori texten under rubriken och sina
 * serveringstider (gäller rätter utan egna).
 *
 * Sparade någon annan listan under tiden (409) hämtas den senaste och dina
 * ändringar läggs ovanpå (mergeCategoryRows); sparningen görs en gång till.
 * Bara ett fält som ändrats på båda hållen stannar, med deras värde under fältet.
 */
export function CategoriesModal({
  categories,
  version,
  dishCounts,
  onSave,
  fetchLatest,
  onCancel,
  routing,
  onRoute,
  timeZone = DEFAULT_TIMEZONE,
}: {
  /** Listan som den ser ut nu (hämtas levande medan dialogen är öppen). */
  categories: MenuCategoryEntry[]
  /** Listans version när dialogen öppnades. */
  version: number
  /** Antal rätter per categoryId. */
  dishCounts: Record<string, number>
  onSave: (rows: MenuCategoryInput[], version: number) => Promise<void>
  /** Den senaste sparade listan (efter 409). */
  fetchLatest: () => Promise<MenuCategories>
  onCancel: () => void
  /** Bongarna: varje sparad kategori får "Skickas till" (sparas direkt). Saknas = inga beställningar. */
  routing?: TicketRouting
  onRoute?: (categoryId: string, next: string) => Promise<void>
  /** Platsens tidszon; serveringstiderna gäller den. */
  timeZone?: string
}) {
  const dialogRef = useModalFocus()
  const [routeError, setRouteError] = useState<string | null>(null)
  const [routePending, setRoutePending] = useState<Record<string, string>>({})
  async function route(categoryId: string, next: string) {
    if (!onRoute) return
    setRouteError(null)
    setRoutePending((p) => ({ ...p, [categoryId]: next }))
    try {
      await onRoute(categoryId, next)
    } catch (err) {
      setRouteError(printErrorText(err))
    } finally {
      setRoutePending((p) => {
        const rest = { ...p }
        delete rest[categoryId]
        return rest
      })
    }
  }
  // Listan och versionen som dina ändringar utgår från.
  const [base, setBase] = useState<{ categories: MenuCategoryEntry[]; version: number }>(() => ({ categories, version }))
  const [rows, setRows] = useState<Row[]>(() => categories.map((c) => toRow(c)))
  const patch = (i: number, next: Partial<Row>) => setRows((prev) => prev.map((x, k) => (k === i ? { ...x, ...next } : x)))
  /** Fältet som servern sa nej till; markeras tills det ändras. */
  const [invalid, setInvalid] = useState<string | null>(null)
  /** Fältet som ett sparfel gäller; fokuseras när raden fällts ut. */
  const [focus, setFocus] = useState<{ id: string } | null>(null)
  useEffect(() => {
    if (!focus) return
    const el = document.getElementById(focus.id)
    el?.scrollIntoView?.({ block: 'nearest' })
    el?.focus()
  }, [focus])
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const listError = categoryListError(rows)
  /** Fält som ändrats på båda hållen vid sparningen: deras värde per "categoryId:fält". */
  const [conflicts, setConflicts] = useState<Record<string, string>>({})
  /** Namnet på annat håll, per categoryId, när det skiljer sig från både utgångsläget och ditt. */
  const changedThere = (id: string | undefined, mine: string): string | null => {
    if (!id) return null
    const clash = conflicts[`${id}:name`]
    if (clash !== undefined) return clash.trim() !== mine.trim() ? clash : null
    const was = base.categories.find((c) => c.categoryId === id)?.name
    const now = categories.find((c) => c.categoryId === id)?.name
    return now !== undefined && was !== undefined && now.trim() !== was.trim() && now.trim() !== mine.trim() ? now : null
  }

  /** Samma för texten och tiderna: deras värde, eller null när det inte skiljer sig. */
  const extraThere = (r: Row, field: 'description' | 'serving') => {
    if (!r.categoryId) return null
    const was = base.categories.find((c) => c.categoryId === r.categoryId)
    const now = categories.find((c) => c.categoryId === r.categoryId)
    const key = (v: { description?: string | null; serving?: PeriodDraft[] | MenuCategoryEntry['serving'] }) =>
      JSON.stringify(field === 'serving' ? normalizeServing(v.serving) : cleanDescription(v.description ?? ''))
    if (!was || !now) return null
    // Efter en krock är det sparade (base) deras; annars det som hämtats levande.
    const clash = conflicts[`${r.categoryId}:${field}`] !== undefined
    const theirs = clash ? was : now
    if (key(theirs) === key({ description: r.description, serving: hoursOf(r) })) return null
    return clash || key(was) !== key(now) ? theirs : null
  }

  // Ändrade kategorier: ett klick utanför eller Escape frågar först.
  // Spara följer listan: avstängd tills något lagts till, ändrats, flyttats eller tagits bort.
  const changed = JSON.stringify(payload(rows, base.categories)) !== JSON.stringify(savedPayload(base.categories))
  const timesOk = rows.every(hoursValid)
  const dirty = newName.trim() !== '' || changed || !timesOk
  const [confirmEl, ask] = useConfirm()
  const closeRef = useRef<() => void>(() => {})
  closeRef.current = () => {
    if (!dirty) {
      onCancel()
      return
    }
    void ask({ title: 'Släng ändringarna?', confirmLabel: 'Släng', cancelLabel: 'Fortsätt redigera', danger: true }).then(
      (ok) => ok && onCancel(),
    )
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function move(i: number, by: number) {
    setRows((prev) => {
      const next = prev.slice()
      const [row] = next.splice(i, 1)
      next.splice(i + by, 0, row)
      return next
    })
  }

  function add() {
    const name = newName.trim()
    if (!name || rows.length >= MAX_CATEGORIES) return
    setRows((prev) => [...prev, toRow({ name })])
    setNewName('')
  }

  /** Rätten som visas: ägarens val, annars det bordsbeställningen gör av sig själv. */
  function shownCourse(r: Row): Course {
    if (r.course) return r.course
    const station = routing && r.categoryId ? categoryStation(routing, r.categoryId, r.name) : null
    return defaultCourse(r.categoryId ?? '', station === 'bar' || soundsLikeDrinks(r.name))
  }

  async function save() {
    if (busy || listError || !changed || !timesOk) return
    setBusy(true)
    setError(null)
    let sent = rows
    try {
      try {
        await onSave(payload(rows, base.categories), base.version)
      } catch (err) {
        if (!isConflict(err)) throw err
        // Någon annan sparade emellan: lägg dina ändringar ovanpå det senaste.
        const latest = await fetchLatest()
        const merged = mergeCategoryRows(base.categories, payload(rows, base.categories), latest.categories)
        // Sammanslagningen rör inte rätten: dina val läggs tillbaka, annars deras.
        const mergedRows: Row[] = merged.rows.map((r) => {
          const mine = rows.find((x) => (r.categoryId ? x.categoryId === r.categoryId : !x.categoryId && x.name.trim() === r.name))
          const course = mine?.course ?? latest.categories.find((x) => x.categoryId === r.categoryId)?.course
          const clash = merged.conflicts.some((c) => c.categoryId === r.categoryId && c.field)
          return toRow({ ...r, ...(course ? { course } : {}) }, clash || Boolean(mine?.open))
        })
        setBase({ categories: latest.categories, version: latest.version })
        setRows(mergedRows)
        sent = mergedRows
        setConflicts(Object.fromEntries(merged.conflicts.map((c) => [`${c.categoryId}:${c.field ?? 'name'}`, c.theirs])))
        if (merged.conflicts.length) {
          setError(
            merged.conflicts.every((c) => !c.field)
              ? 'Någon annan bytte namn på samma kategori nyss. Välj namn och spara igen.'
              : 'Någon annan ändrade samma kategori nyss. Välj vad som ska gälla och spara igen.',
          )
          return
        }
        await onSave(payload(mergedRows, latest.categories), latest.version)
      }
    } catch (err) {
      setError(errorText(err, 'Kategorierna sparades inte.'))
      highlight(err, sent)
    } finally {
      setBusy(false)
    }
  }

  /** Ett valideringsfel från servern: fäll ut raden och flytta fokus till fältet. */
  function highlight(err: unknown, list: Row[]) {
    const path = (err as { field?: unknown } | null)?.field
    if (typeof path !== 'string') return
    const field = (['description', 'serving', 'name'] as const).find((f) => path.includes(f))
    if (!field) return
    const index = /\d+/.exec(path)?.[0]
    // Utan radnummer i svaret: den första raden där fältet ändrats.
    const i = index !== undefined ? Number(index) : list.findIndex((r) => {
      const was = base.categories.find((c) => c.categoryId === r.categoryId)
      if (field === 'name') return r.name.trim() !== was?.name
      if (field === 'description') return cleanDescription(r.description) !== (was?.description ?? '')
      return JSON.stringify(hoursOf(r)) !== JSON.stringify(normalizeServing(was?.serving))
    })
    if (!list[i]) return
    if (field !== 'name') patch(i, { open: true })
    setFocus({ id: field === 'name' ? `cat-${i}` : field === 'description' ? `cat-${i}-description` : `cat-${i}-serving` })
    setInvalid(field === 'name' ? `cat-${i}` : `cat-${i}-${field}`)
  }

  /** "Text och tider": ihopfälld rad med en kort sammanfattning; utfälld text och serveringstider. */
  function categoryExtras(r: Row, i: number) {
    const label = r.name || 'Kategorin'
    const valid = hoursValid(r)
    const summary = [cleanDescription(r.description), servingLabel(valid ? hoursOf(r) : null)].filter(Boolean).join(' · ')
    const textThere = extraThere(r, 'description')
    const hoursThere = extraThere(r, 'serving')
    // Ändrat på annat håll syns även på en ihopfälld rad.
    const note = !valid ? 'Tiderna är inte klara' : textThere || hoursThere ? 'Ändrad på annan plats' : null
    return (
      <div className="meny-category-extras">
        <button type="button" className="meny-category-more" aria-expanded={r.open} aria-label={`${label}, text och tider`}
          aria-describedby={`cat-${i}-summary`} onClick={() => patch(i, { open: !r.open })}>
          <span className="meny-category-more-label">Text och tider</span>
          <span id={`cat-${i}-summary`} className={`meny-category-summary${!valid && !r.open ? ' is-invalid' : ''}`}>
            {r.open ? '' : note ?? summary}
          </span>
          <Icon name="chevron-down" size={16} />
        </button>
        {r.open && (
          <div className="meny-category-panel">
            <div className="form-field">
              <label htmlFor={`cat-${i}-description`}>Text under rubriken</label>
              <input id={`cat-${i}-description`} value={r.description} maxLength={DESCRIPTION_MAX} placeholder="Till exempel Dryck ingår"
                aria-invalid={invalid === `cat-${i}-description` ? true : undefined}
                onChange={(e) => { setInvalid(null); patch(i, { description: e.target.value }) }} />
              {textThere && (
                <ChangedNote value={textThere.description ?? ''} onUse={() => patch(i, { description: textThere.description ?? '' })} />
              )}
            </div>
            <ServingSection
              id={`cat-${i}-serving`}
              info="Gäller alla rätter i kategorin som inte har egna tider. Utanför tiderna går de inte att beställa."
              mode={r.mode}
              periods={r.periods}
              timeZone={timeZone}
              onMode={(mode) => patch(i, { mode })}
              onChange={(periods) => patch(i, { periods })}
            />
            {hoursThere && (
              <ChangedNote value={servingLabel(hoursThere.serving) || 'alltid'}
                onUse={() => patch(i, { mode: hoursThere.serving?.length ? 'chosen' : 'always', periods: toPeriodDrafts(hoursThere.serving) })} />
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && closeRef.current()}>
      <div ref={dialogRef} className="modal meny-categories" role="dialog" aria-modal="true" aria-label="Kategorier">
        <div className="title-info">
          <h2>Kategorier</h2>
          {routing ? (
            <InfoTooltip label="Skickas till">
              Skickas till: vilken skrivare hela kategorins bongar hamnar på. Ett tryck sparar direkt. En rätt kan välja egen.
              Bordsbeställningar följer samma val. Rätt: om kategorin är förrätt, varmrätt, efterrätt eller dryck när personalen tar beställningen vid bordet.
            </InfoTooltip>
          ) : null}
        </div>
        <ol className="meny-category-list">
          {rows.map((r, i) => {
            const count = r.categoryId ? dishCounts[r.categoryId] ?? 0 : 0
            return (
              <li key={r.categoryId ?? `new-${i}`} className="meny-category-row">
                <div className="form-field">
                  <label htmlFor={`cat-${i}`} className="sr-only">Kategori {i + 1}</label>
                  <input id={`cat-${i}`} value={r.name} maxLength={NAME_MAX} aria-invalid={invalid === `cat-${i}` ? true : undefined}
                    onChange={(e) => { setInvalid(null); patch(i, { name: e.target.value }) }} />
                  {(() => {
                    const there = changedThere(r.categoryId, r.name)
                    return there === null ? null : (
                      <ChangedNote value={there}
                        onUse={() => patch(i, { name: there })} />
                    )
                  })()}
                </div>
                <span className="cell-muted meny-category-count">{count} {count === 1 ? 'rätt' : 'rätter'}</span>
                <button type="button" className="btn outline square meny-icon-btn" aria-label={`Flytta ${r.name || 'kategorin'} upp`}
                  disabled={i === 0} onClick={() => move(i, -1)}>
                  <Icon name="arrow-up" size={16} />
                </button>
                <button type="button" className="btn outline square meny-icon-btn" aria-label={`Flytta ${r.name || 'kategorin'} ner`}
                  disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                  <Icon name="arrow-down" size={16} />
                </button>
                <button type="button" className="btn outline square meny-icon-btn" aria-label={`Ta bort ${r.name || 'kategorin'}`}
                  title={count ? 'Flytta rätterna till en annan kategori först' : 'Ta bort'}
                  disabled={count > 0 || rows.length === 1}
                  onClick={() => setRows((prev) => prev.filter((_, k) => k !== i))}>
                  <Icon name="trash" size={16} />
                </button>
                {categoryExtras(r, i)}
                {routing ? (
                  <div className="meny-category-sendto" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label htmlFor={`cat-course-${i}`} className="cell-muted">Rätt</label>
                    <Select id={`cat-course-${i}`} value={shownCourse(r)}
                      aria-label={`${r.name || 'Kategorin'}, rätt`}
                      onChange={(e) => {
                        const course = e.target.value as Course
                        setRows((prev) => prev.map((x, k) => (k === i ? { ...x, course } : x)))
                      }}>
                      {COURSES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                    </Select>
                  </div>
                ) : null}
                {routing && r.categoryId ? (
                  <div className="meny-category-sendto">
                    <SendTo label={`${r.name || 'Kategorin'} skickas till`} stations={routing.stations} compact
                      disabled={!onRoute}
                      value={routePending[r.categoryId] ?? categoryStation(routing, r.categoryId, r.name) ?? NO_TICKET}
                      onChange={(next) => void route(r.categoryId!, next)} />
                  </div>
                ) : null}
              </li>
            )
          })}
        </ol>
        {rows.length < MAX_CATEGORIES && (
          <div className="meny-category-add">
            <div className="form-field">
              <label htmlFor="cat-new">Ny kategori</label>
              <input id="cat-new" value={newName} maxLength={NAME_MAX} placeholder="Till exempel Pizzor"
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    add()
                  }
                }} />
            </div>
            <button type="button" className="btn outline square" disabled={!newName.trim()} onClick={add}>
              <Icon name="plus" size={14} /> Lägg till
            </button>
          </div>
        )}
        <ErrorNote text={listError ?? error ?? routeError} />
        <div className="modal-actions modal-actions--pinned">
          <button type="button" className="btn outline square" onClick={onCancel}>Avbryt</button>
          <button type="button" className="btn primary square" disabled={!changed || !timesOk || Boolean(listError) || busy} onClick={() => void save()}>
            {busy ? 'Sparar…' : error ? 'Spara igen' : 'Spara kategorier'}
          </button>
        </div>
      </div>
    </ModalOverlay>
    {confirmEl}
    </>
  )
}
