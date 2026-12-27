import { errorText } from '../../shared/errors'
import { useEffect, useRef, useState } from 'react'
import { useLiveRefresh } from '../../shared/live'
import { ConflictError, isConflict } from '../../shared/merge'
import { ApiError } from '../../shared/api'
import { onPageAction, takePageAction } from '../../shared/nav'
import { CtaButton } from '../../shared/CtaButton'
import { StatTile } from '../../shared/motion/StatTile'
import { dismissToast, toast } from '@booqy/brand'
import { useAuth } from '../auth/useAuth'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { useLocationId } from '../../shared/location'
import { currentLocation, useTenant } from '../../shared/tenant'
import { DEFAULT_TIMEZONE } from '../installningar/data'
import { allergenText, DEFAULT_CATEGORIES } from './data'
import type { Dish, DishCategory, MenuCategoryEntry } from './data'
import { DishModal } from './DishModal'
import type { DishFormValues } from './DishModal'
import { CategoriesModal } from './CategoriesModal'
import { getRouting, saveCategoryRouting } from '../bestallningar/printApi'
import type { TicketRouting } from '../bestallningar/printApi'
import {
  createMenuItem,
  deleteMenuItem,
  dishAsCreate,
  dishChanges,
  getMenuCategories,
  listMenuItems,
  putMenuCategories,
  toDish,
  updateMenuItem,
  uploadMenuImage,
} from './menuApi'
import type { MenuCategoryInput, MenuItemCreate } from './menuApi'
import { dishStatus, effectiveActive, matchesStatus, pauseEndLabel } from './schedule'
import { PauseDialog } from './PauseDialog'
import type { StatusFilter } from './schedule'
import './meny.css'
import { ImageLightbox } from '../../shared/ImageLightbox'
import { DishRow } from './DishRow'
import { effectiveServing } from './serving'
import { isCentre } from './imageFocus'
import { SkelTableRows } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { EmptyReceipt } from '../../shared/EmptyReceipt'
import { isApiConfigured } from '../../shared/api'
import { Select } from '../../shared/Select'
import { NoLocation } from '../../shared/NoLocation'
import { useConfirm } from '../../shared/ConfirmDialog'

/**
 * `base` är rätten som dialogen öppnades med (dina ändringar räknas mot den,
 * även när listan hämtas om under tiden); `updatedAt` den version som skickas
 * med sparningen (byts när en krock har lagts ihop med det senaste).
 */
type ModalState = { mode: 'add' } | { mode: 'edit'; id: string; base: Dish; updatedAt: string | undefined } | null

/** Menysidan: rätterna hämtas per plats från menu-API:t (menuApi.ts) och alla ändringar skrivs dit. */
export default function MenyPage() {
  const { sub } = useAuth()
  const { locationId, resolving: resolvingLocation } = useLocationId(sub)
  const [confirmEl, ask] = useConfirm()
  const tenantState = useTenant()
  const timeZone = currentLocation(tenantState)?.timezone || DEFAULT_TIMEZONE
  // Vart kategorierna skickas (bongar): bara när platsen har beställningar.
  const ordering = Boolean(tenantState.tenant?.entitlements.features.ordering)
  const [routing, setRouting] = useState<TicketRouting | null>(null)
  useEffect(() => {
    if (!ordering || !locationId) return
    let cancelled = false
    getRouting(locationId).then((r) => !cancelled && setRouting(r)).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [ordering, locationId])
  // Schemats status räknas om varje hel minut, så badgen byter utan omladdning.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setTimeout(() => setNow(new Date()), 60_000 - (Date.now() % 60_000))
    return () => window.clearTimeout(id)
  }, [now])
  const [dishes, setDishes] = useState<Dish[]>([])
  // En paus som går ut: raden blir Aktiv när tiden är ute, utan omladdning.
  const nextPauseEnd = dishes.reduce<number | null>((min, d) => {
    const t = !d.active && d.inactiveUntil ? Date.parse(d.inactiveUntil) : NaN
    return Number.isFinite(t) && t > now.getTime() && (min === null || t < min) ? t : min
  }, null)
  useEffect(() => {
    if (nextPauseEnd === null) return
    const wait = Math.min(nextPauseEnd - Date.now() + 500, 2_000_000_000)
    const id = window.setTimeout(() => setNow(new Date()), Math.max(wait, 0))
    return () => window.clearTimeout(id)
  }, [nextPauseEnd, now])
  /** Rätten vars "Avaktivera till"-ruta är öppen; edit = ändra en pågående paus. */
  const [pause, setPause] = useState<{ id: string; edit: boolean } | null>(null)
  /** Platsens kategorier i visningsordning; standard tills de hämtats. */
  const [categories, setCategories] = useState<MenuCategoryEntry[]>(DEFAULT_CATEGORIES)
  const [categoriesVersion, setCategoriesVersion] = useState(0)
  const [categoriesOpen, setCategoriesOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  /** Rader med ett pågående anrop (reglage eller radering). */
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const markBusy = (id: string, on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  /** Rätten vars bild visas i stort (bildrutan). */
  const [preview, setPreview] = useState<Dish | null>(null)
  const [modal, setModal] = useState<ModalState>(() => (takePageAction('new-dish') ? { mode: 'add' } : null))
  // Grupprubrikerna fastnar under toppfältet, som har olika höjd på olika skärmar.
  const pageRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.admin-topbar')
    if (!bar || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => {
      const stuck = getComputedStyle(bar).position === 'sticky'
      pageRef.current?.style.setProperty('--meny-top', stuck ? `${bar.offsetHeight}px` : '0px')
    })
    watch.observe(bar)
    return () => watch.disconnect()
  }, [])
  // Kommandopaletten (⌘K) kan öppna formuläret direkt.
  useEffect(() => onPageAction('new-dish', () => setModal({ mode: 'add' })), [])

  const [filterName, setFilterName] = useState('')
  const [filterCategory, setFilterCategory] = useState<DishCategory | 'alla'>('alla')
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('alla')
  const [filterPriceMin, setFilterPriceMin] = useState('')
  const [filterPriceMax, setFilterPriceMax] = useState('')
  /** En nyss tillagd rätt: rullas fram och lyser i 1,5 s. */
  const [addedId, setAddedId] = useState<string | null>(null)
  useEffect(() => {
    if (!addedId) return
    document.querySelector(`[data-dish="${addedId}"]`)?.scrollIntoView?.({ block: 'center' })
    const id = window.setTimeout(() => setAddedId(null), 1500)
    return () => window.clearTimeout(id)
  }, [addedId])

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    // Kategorierna: utan svar (äldre API) gäller de fyra standard.
    getMenuCategories(locationId)
      .then((res) => {
        if (cancelled || !res.categories?.length) return
        setCategories(res.categories)
        setCategoriesVersion(res.version ?? 0)
      })
      .catch(() => undefined)
    listMenuItems(locationId)
      .then((items) => {
        if (cancelled) return
        setDishes(items.map(toDish))
      })
      .catch((err) => {
        if (cancelled) return
        // Utan API (mockläget): en tom meny, aldrig ett konfigurationsfel för restaurangen.
        if (!isApiConfigured()) {
          setDishes([])
          return
        }
        setLoadError(errorText(err, 'Menyn kunde inte visas.'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [locationId])

  // Levande: rätter och kategorier som en kollega eller en annan plats ändrar
  // syns av sig själva. Ett svar som hämtades före en egen ändring härifrån
  // (reglaget, en radering) skriver inte över den.
  const edits = useRef(0)
  useLiveRefresh(async () => {
    if (!locationId) return
    const at = edits.current
    const [items, cats] = await Promise.all([
      listMenuItems(locationId),
      getMenuCategories(locationId).catch(() => null),
    ])
    if (edits.current !== at) return
    setDishes(items.map(toDish))
    setLoadError(null)
    if (cats?.categories?.length) {
      setCategories(cats.categories)
      setCategoriesVersion(cats.version ?? 0)
    }
  }, { enabled: Boolean(locationId) && !loading })

  // Härledd i stället för att sättas synkront i effekten: "hämtar" gäller
  // medan platsen letas upp eller medan menyn för en känd plats laddas.
  const fetching = resolvingLocation || (Boolean(locationId) && loading)
  const categoryServing = (id: string) => categories.find((c) => c.categoryId === id)?.serving
  /** Status med tiderna som gäller: rättens egna, annars kategorins. */
  const statusOf = (d: Dish) =>
    dishStatus({ ...d, serving: effectiveServing(d.serving, categoryServing(d.category)) }, now, timeZone)
  // "Aktiva" = går att beställa just nu (växeln på, inom schemat och tiderna).
  const activeCount = dishes.filter((d) => statusOf(d) === 'active').length
  const offCount = dishes.filter((d) => statusOf(d) === 'off').length
  const failed = Boolean(loadError)
  const tiles = [
    { label: 'Rätter', value: String(dishes.length) },
    { label: 'Aktiva', value: String(activeCount) },
    { label: 'Avstängda', value: String(offCount) },
  ]
  const tickets = [
    { label: 'Aktiva', value: `${activeCount} av ${dishes.length}`, filter: 'active' as const },
    { label: 'Avstängda', value: String(offCount), filter: 'inactive' as const },
  ]
  /** Rätten som den ser ut i listan nu (kan ha ändrats på annat håll sedan dialogen öppnades). */
  const editingDish =
    modal?.mode === 'edit' ? dishes.find((d) => d.id === modal.id) ?? null : null
  const editBase = modal?.mode === 'edit' ? modal.base : null
  const canEdit = Boolean(locationId)
  const pauseDishRow = pause ? dishes.find((d) => d.id === pause.id) ?? null : null
  const dishCounts = dishes.reduce<Record<string, number>>((acc, d) => {
    acc[d.category] = (acc[d.category] ?? 0) + 1
    return acc
  }, {})
  async function saveCategories(rows: MenuCategoryInput[], version: number) {
    if (!locationId) return
    const saved = await putMenuCategories(locationId, rows, version)
    edits.current += 1
    setCategories(saved.categories)
    setCategoriesVersion(saved.version)
    return saved
  }

  /** Den senaste sparade kategorilistan (CategoriesModal lägger ihop vid 409). */
  async function latestCategories() {
    if (!locationId) throw new Error('Välj en plats först.')
    const res = await getMenuCategories(locationId)
    const latest = { categories: res.categories?.length ? res.categories : DEFAULT_CATEGORIES, version: res.version ?? 0 }
    setCategories(latest.categories)
    setCategoriesVersion(latest.version)
    return latest
  }

  const priceMin = filterPriceMin.trim() ? Number(filterPriceMin) : null
  const priceMax = filterPriceMax.trim() ? Number(filterPriceMax) : null
  const hasActiveFilters =
    filterName.trim() !== '' ||
    filterCategory !== 'alla' ||
    filterStatus !== 'alla' ||
    priceMin !== null ||
    priceMax !== null
  function passes(d: Dish) {
    if (
      filterName.trim() &&
      !d.name.toLowerCase().includes(filterName.trim().toLowerCase())
    ) {
      return false
    }
    if (filterCategory !== 'alla' && d.category !== filterCategory) return false
    if (filterStatus === 'unanswered' ? allergenText(d) !== null : !matchesStatus(filterStatus, statusOf(d))) return false
    if (priceMin !== null && Number.isFinite(priceMin) && d.price < priceMin) {
      return false
    }
    if (priceMax !== null && Number.isFinite(priceMax) && d.price > priceMax) {
      return false
    }
    return true
  }
  const filteredDishes = dishes.filter(passes)

  // Samma ordning som gästen ser: kategorierna i sin ordning, rätterna efter namn; okända sist.
  const byName = (list: Dish[]) => [...list].sort((a, b) => a.name.localeCompare(b.name, 'sv'))
  const known = new Set(categories.map((c) => c.categoryId))
  const groups = [
    ...categories.map((c, tone) => ({ id: c.categoryId, name: c.name, tone, dishes: byName(filteredDishes.filter((d) => d.category === c.categoryId)) })),
    { id: 'ovrigt', name: 'Övrigt', tone: -1, dishes: byName(filteredDishes.filter((d) => !known.has(d.category))) },
  ].filter((g) => g.dishes.length > 0)
  const firstId = groups[0]?.dishes[0]?.id

  function clearFilters() {
    setFilterName('')
    setFilterCategory('alla')
    setFilterStatus('alla')
    setFilterPriceMin('')
    setFilterPriceMax('')
  }

  function replaceDish(updated: Dish) {
    edits.current += 1
    setDishes((prev) => prev.map((d) => (d.id === updated.id ? updated : d)))
  }

  /**
   * Reglaget: på byter direkt (optimistiskt) och rensar en paus; av öppnar
   * "Avaktivera till". Svarar API:t med fel går raden tillbaka till hur den
   * var och felet visas ovanför listan.
   */
  async function toggleActive(dish: Dish) {
    if (!locationId || busyIds.has(dish.id)) return
    if (effectiveActive(dish, now)) {
      setRowError(null)
      setPause({ id: dish.id, edit: false })
      return
    }
    await switchOn(dish)
  }

  async function switchOn(dish: Dish) {
    if (!locationId) return
    setRowError(null)
    markBusy(dish.id, true)
    replaceDish({ ...dish, active: true, inactiveUntil: null })
    try {
      const saved = await updateMenuItem(locationId, dish.id, { active: true, inactiveUntil: null })
      replaceDish(toDish(saved))
    } catch (err) {
      setDishes((prev) => prev.map((d) => (d.id === dish.id && d.active ? dish : d)))
      setRowError(errorText(err, `${dish.name} aktiverades inte.`))
    } finally {
      markBusy(dish.id, false)
    }
  }

  /** Sparar en paus (tid, eller null = tills vidare); kastar vid fel så rutan stannar kvar med Försök igen. */
  async function pauseDish(dish: Dish, until: string | null, undoable: boolean) {
    if (!locationId) return
    markBusy(dish.id, true)
    try {
      const saved = toDish(await updateMenuItem(locationId, dish.id, { active: false, inactiveUntil: until }))
      replaceDish(saved)
      setPause(null)
      if (undoable) offerUndo(saved, until)
    } finally {
      markBusy(dish.id, false)
    }
  }

  // En dialog som öppnas: notisen lades annars över dialogens knappar.
  const undoToast = useRef<number | null>(null)
  const dialogOpen = modal !== null || categoriesOpen
  useEffect(() => {
    if (dialogOpen && undoToast.current !== null) dismissToast(undoToast.current)
  }, [dialogOpen])

  function offerUndo(dish: Dish, until: string | null) {
    const end = until ? `till ${pauseEndLabel(until, new Date(), timeZone)}` : 'tills du slår på'
    const id: number = toast(
      <span className="meny-undo">
        {dish.name} av {end}
        <button
          type="button"
          className="link-action"
          onClick={() => {
            dismissToast(id)
            void switchOn(dish)
          }}
        >
          Ångra
        </button>
      </span>,
      { tone: 'success', timeoutMs: 6000 },
    )
    undoToast.current = id
  }

  async function removeDish(dish: Dish) {
    if (!locationId) return
    if (!(await ask({ title: `Ta bort ${dish.name}?`, text: 'Går inte att ångra.', confirmLabel: 'Ta bort', danger: true }))) return
    setRowError(null)
    markBusy(dish.id, true)
    try {
      await deleteMenuItem(locationId, dish.id)
      edits.current += 1
      setDishes((prev) => prev.filter((d) => d.id !== dish.id))
    } catch (err) {
      setRowError(errorText(err, 'Rätten togs inte bort.'))
    } finally {
      markBusy(dish.id, false)
    }
  }

  /** Kastar vidare till DishModal, som visar felet i dialogen. */
  async function handleSave(values: DishFormValues) {
    if (!locationId) {
      throw new Error(
        'Ingen restaurangplats är sparad än - spara restaurangprofilen under Inställningar först.',
      )
    }
    // Ny bild laddas upp till S3 först; rätten sparas med nyckeln vi får
    // tillbaka. Utan ny fil behålls den befintliga nyckeln; bilden är
    // frivillig, så en ny rätt utan bild sparas utan nyckel.
    let imageKey: string | null = values.removeImage ? null : editBase?.imageKey || null
    if (values.imageFile) {
      imageKey = await uploadMenuImage(locationId, values.imageFile)
    }
    const desired: MenuItemCreate = {
      name: values.name,
      description: values.description,
      price: values.price,
      category: values.category,
      imageKey,
      active: values.active,
      alcohol: values.alcohol,
      availableFrom: values.availableFrom,
      availableUntil: values.availableUntil,
      inactiveUntil: values.active ? null : values.inactiveUntil,
      station: values.station,
      components: values.components,
      allergens: values.allergens,
      options: values.options,
      // Bara när svaret är eller var "inga", så ett äldre API utan fältet inte påverkas.
      ...(values.allergensNone || editBase?.allergensNone ? { allergensNone: values.allergensNone ? true : null } : {}),
    }
    // Fokuspunkten skickas bara när den inte är mitten (ny rätt) eller när
    // den ändrats (dishChanges), så äldre API:er utan fältet inte påverkas.
    if (!isCentre(values.imageFocus) || editBase?.imageFocus) {
      desired.imageFocus = values.imageFocus
    }

    // Serveringstider likadant: bara när rätten har eller får sådana.
    if (values.serving || editBase?.serving) desired.serving = values.serving
    if (modal?.mode === 'edit') {
      const base = modal.base
      // Bara det du ändrat sedan dialogen öppnades; API:t kräver minst ett fält.
      const updates = dishChanges(base, desired)
      if (Object.keys(updates).length > 0) {
        try {
          // updatedAt som dialogen laddade: har någon annan sparat sedan dess blir det 409.
          replaceDish(toDish(await updateMenuItem(locationId, base.id, updates, modal.updatedAt)))
        } catch (err) {
          if (!isConflict(err)) throw err
          // Någon annan sparade rätten emellan: hämta den, lägg dina fält ovanpå och spara en gång till.
          const latest = (await listMenuItems(locationId)).map(toDish).find((d) => d.id === base.id)
          if (!latest) throw new ApiError(404, 'Rätten finns inte längre; den har tagits bort på en annan plats.')
          replaceDish(latest)
          const theirs = dishChanges(base, dishAsCreate(latest)) as Record<string, unknown>
          const clashes = Object.entries(updates)
            .filter(([field, mine]) => field in theirs && JSON.stringify(theirs[field]) !== JSON.stringify(mine))
            .map(([field, mine]) => ({ field, mine, theirs: theirs[field] }))
          if (clashes.length) {
            // Nästa sparning går mot den senaste versionen; ditt värde står kvar i fältet.
            setModal({ ...modal, updatedAt: latest.updatedAt })
            throw new ConflictError(clashes, latest)
          }
          replaceDish(toDish(await updateMenuItem(locationId, base.id, updates, latest.updatedAt)))
        }
      }
    } else {
      const { imageKey: key, ...rest } = desired
      const created = await createMenuItem(locationId, key ? desired : (rest as MenuItemCreate))
      edits.current += 1
      const added = toDish(created)
      setDishes((prev) => [...prev, added])
      // Den nya rätten ska synas: ett filter som döljer den tas bort.
      if (!passes(added)) clearFilters()
      setAddedId(added.id)
    }
    setModal(null)
  }

  return (
    <>
      <AdminTopbar
        title="Meny"
        actions={
          <>
          <button type="button" className="btn outline square" disabled={!canEdit} onClick={() => setCategoriesOpen(true)}>
            Kategorier
          </button>
          <CtaButton
            label="Lägg till rätt"
            // Det tomma läget har huvudknappen: då är den här sekundär.
            className={dishes.length === 0 && !fetching && canEdit ? 'outline' : ''}
            icon="plus"
            win="Kör!"
            data-tour="menu-add"
            disabled={!canEdit}
            onClick={() => setModal({ mode: 'add' })}
          />
          </>
        }
      />
      <main className="admin-main">
        {!locationId && !resolvingLocation ? (
          <NoLocation />
        ) : (
        <>
        <div className="meny-page" ref={pageRef}>
        <div className="meny-tickets" role="group" aria-label="Visa">
          {tickets.map((t) => (
            <button
              key={t.label}
              type="button"
              className="admin-card meny-ticket"
              aria-pressed={filterStatus === t.filter}
              disabled={fetching || failed}
              onClick={() => setFilterStatus((prev) => (prev === t.filter ? 'alla' : t.filter))}
            >
              <span className="meny-ticket-label">{t.label}</span>{' '}
              <span className="meny-ticket-value">{fetching ? '…' : failed ? '-' : t.value}</span>
            </button>
          ))}
        </div>
        <section className="stats-row meny-stats" aria-label="Menyns siffror">
          {tiles.map((t, i) => (
            <StatTile key={t.label} {...t} loading={fetching} failed={failed} index={i} />
          ))}
        </section>
        <section className="admin-card table-card meny-card">
          <h2 className="sr-only">Menyrätter</h2>
          <div className="meny-filters">
            <div className="form-field meny-search">
              <label htmlFor="menu-filter-name">Sök rätt</label>
              <input
                id="menu-filter-name"
                placeholder="Sök rätt"
                value={filterName}
                onChange={(e) => setFilterName(e.target.value)}
              />
            </div>
            <div className="form-field meny-category-filter">
              <label htmlFor="menu-filter-category">Kategori</label>
              <Select
                id="menu-filter-category"
                value={filterCategory}
                onChange={(e) =>
                  setFilterCategory(e.target.value as DishCategory | 'alla')
                }
              >
                <option value="alla">Alla kategorier</option>
                {categories.map((c) => (
                  <option key={c.categoryId} value={c.categoryId}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="form-field meny-status" data-on={filterStatus !== 'alla' || undefined}>
              <label htmlFor="menu-filter-status">Status</label>
              <Select
                id="menu-filter-status"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as StatusFilter)}
              >
                <option value="alla">Alla</option>
                <option value="active">Aktiva</option>
                <option value="resting">Inte nu</option>
                <option value="scheduled">Schemalagda</option>
                <option value="expired">Utgångna</option>
                <option value="inactive">Avstängda</option>
                <option value="unanswered">Allergener saknas</option>
              </Select>
            </div>
            {hasActiveFilters && filteredDishes.length > 0 && (
              <div className="form-field meny-filters-clear">
                <label aria-hidden="true">&nbsp;</label>
                <button type="button" className="btn outline square" onClick={clearFilters}>
                  Rensa filter
                </button>
              </div>
            )}
          </div>
          <div className="meny-chips" role="group" aria-label="Kategori">
            {[{ categoryId: 'alla', name: 'Alla' }, ...categories].map((c) => (
              <button
                key={c.categoryId}
                type="button"
                className="meny-chip"
                aria-pressed={filterCategory === c.categoryId}
                onClick={(e) => {
                  setFilterCategory(c.categoryId)
                  // Den valda brickan ska synas hel, inte halvvägs utanför raden.
                  e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'center' })
                }}
              >
                {c.name}
              </button>
            ))}
          </div>
          {!fetching && hasActiveFilters && filteredDishes.length > 0 && (
            <p className="cell-muted meny-count" role="status">{`${filteredDishes.length} av ${dishes.length}`}</p>
          )}
          {(loadError ?? rowError) && (
            <ErrorNote text={loadError ?? rowError} />
          )}
          {Boolean(locationId) && !fetching && dishes.length === 0 && !loadError ? (
            <EmptyReceipt label="Inga rätter än" action={canEdit ? 'Lägg till rätt' : undefined} onAction={() => setModal({ mode: 'add' })} />
          ) : Boolean(locationId) && !fetching && dishes.length > 0 && filteredDishes.length === 0 && !loadError ? (
            <div className="meny-nomatch">
              <p className="cell-muted">Inga rätter matchar filtret.</p>
              <button type="button" className="btn outline square" onClick={clearFilters}>
                Rensa filter
              </button>
            </div>
          ) : !fetching && filteredDishes.length === 0 ? null : (
          <div className="table-scroll meny-scroll" tabIndex={0}>
            <table className="data-table meny-table">
              <thead>
                <tr>
                  <th aria-label="Bild" />
                  <th>Rätt</th>
                  <th>Pris</th>
                  <th>Status</th>
                  <th className="right"><span className="sr-only">Åtgärder</span></th>
                </tr>
              </thead>
              {fetching ? (
                <tbody>
                  <SkelTableRows n={5} cols={5} />
                </tbody>
              ) : (
                groups.map((g) => (
                  <tbody key={g.id}>
                    <tr className="meny-group">
                      <th colSpan={5} scope="colgroup">
                        {g.name} <span className="meny-group-count">{g.dishes.length}</span>
                      </th>
                    </tr>
                    {g.dishes.map((d) => (
                      <DishRow
                        key={d.id}
                        dish={d}
                        index={d.id === firstId ? 0 : 1}
                        added={d.id === addedId}
                        now={now}
                        timeZone={timeZone}
                        canEdit={canEdit}
                        busy={busyIds.has(d.id)}
                        locationId={locationId}
                        onOpen={(dish) => setModal({ mode: 'edit', id: dish.id, base: dish, updatedAt: dish.updatedAt })}
                        onToggle={toggleActive}
                        onPause={(dish) => setPause({ id: dish.id, edit: true })}
                        onDelete={removeDish}
                        onPreview={setPreview}
                        categoryServing={categoryServing(d.category)}
                      />
                    ))}
                  </tbody>
                ))
              )}
            </table>
          </div>
          )}
        </section>
        </div>
        </>
        )}
      </main>

      {confirmEl}
      {pauseDishRow && (
        <PauseDialog
          key={pauseDishRow.id}
          dishName={pauseDishRow.name}
          edit={pause?.edit}
          inactiveUntil={pause?.edit ? pauseDishRow.inactiveUntil : null}
          timeZone={timeZone}
          onSave={(until) => pauseDish(pauseDishRow, until, !pause?.edit)}
          onCancel={() => setPause(null)}
        />
      )}
      {modal && (
        <DishModal
          key={modal.mode === 'edit' ? modal.id : 'new'}
          title={modal.mode === 'add' ? 'Lägg till rätt' : 'Redigera rätt'}
          initial={editBase}
          canUploadImage={tenantState.tenant?.role !== 'staff_user'}
          latest={editingDish}
          timeZone={timeZone}
          locationId={locationId}
          categories={categories}
          onSave={handleSave}
          onCancel={() => setModal(null)}
        />
      )}
      {categoriesOpen && (
        <CategoriesModal
          routing={ordering && routing ? routing : undefined}
          onRoute={canEdit && locationId ? async (next) => setRouting(await saveCategoryRouting(locationId, next)) : undefined}
          categories={categories}
          timeZone={timeZone}
          version={categoriesVersion}
          dishCounts={dishCounts}
          onSave={saveCategories}
          fetchLatest={latestCategories}
          onDone={() => setCategoriesOpen(false)}
          onCancel={() => setCategoriesOpen(false)}
        />
      )}
      {preview?.image && (
        <ImageLightbox src={preview.image} alt={preview.name} onClose={() => setPreview(null)} />
      )}
    </>
  )
}
