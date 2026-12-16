import { errorText as menuErrorText } from '../../shared/errors'
import { useLiveRefresh } from '../../shared/live'
import { RowActions } from '../../shared/RowActions'
import { useCallback, useEffect, useState } from 'react'
import { isApiConfigured } from '../../shared/api'
import { listMenuItems } from '../meny/menuApi'
import { effectiveActive } from '../meny/schedule'
import {
  deleteCateringDish,
  deleteCateringPackage,
  errorText,
  getPublicCateringMenu,
  listCateringDishes,
  listCateringPackages,
  saveCateringDish,
  saveCateringPackage,
} from '../catering/cateringApi'
import type {
  Allergen,
  CateringDish,
  CateringDishInput,
  CateringPackage,
  CateringPackageInput,
} from '../catering/cateringApi'
import { Num } from '../../shared/motion/Num'
import { StatTile } from '../../shared/motion/StatTile'
import { ImageLightbox } from '../../shared/ImageLightbox'
import { SkelTableRows } from '../../shared/Skeleton'
import type { ImageFocus } from '../meny/imageFocus'
import { isCentre } from '../meny/imageFocus'
import { CateringDishRow } from './CateringDishRow'
import { CateringDishModal } from './CateringDishModal'
import type { CateringDishFormValues } from './CateringDishModal'
import { cateringImageUrl, uploadCateringImage } from './dishImage'
import { menuError, parseKronor } from './data'
import ModalOverlay from '../../shared/ModalOverlay'
import { useDirtyForm } from '../../shared/dirtyForm'
import { ErrorNote } from '../../shared/ErrorNote'
import { TitleInfo } from '../../shared/TitleInfo'
import { Loading } from '../../shared/Loading'

const kr = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 })

/**
 * Rätten som indata till en PUT. PUT ersätter hela rätten, så bildnyckeln och
 * fokuspunkten följer alltid med (annars tar reglaget bort bilden).
 */
function dishInput(d: CateringDish): CateringDishInput {
  const { dishId: _id, version: _v, imageKey, imageFocus, ...rest } = d
  return { ...rest, imageKey: imageKey ?? null, ...(imageKey && imageFocus ? { imageFocus } : {}) }
}

type Modal =
  | { kind: 'dish'; dish: CateringDish | null }
  | { kind: 'package'; pkg: CateringPackage | null }
  | { kind: 'import' }
  | { kind: 'delete'; label: string; run: () => Promise<void> }
  | null

/**
 * Cateringmenyn: egna rätter (pris per portion, allergener, kost) och paket
 * (pris per gäst) i catering-menu-tabellen, skilda från den vanliga menyn.
 * "Hämta från menyn" kopierar rätter hit; ändringar i menyn följer inte med.
 * Bara ägaren ändrar; personalen ser det gästerna ser.
 */
export function CateringMenuCard({ locationId, isOwner }: { locationId: string | null; isOwner: boolean }) {
  const [dishes, setDishes] = useState<CateringDish[]>([])
  const [packages, setPackages] = useState<CateringPackage[]>([])
  const [error, setError] = useState<string | null>(null)
  const [modal, setModal] = useState<Modal>(null)
  const [loaded, setLoaded] = useState(false)
  /** Rätten vars bild visas i stort (utanför tabellen: portalens klick bubblar annars till raden). */
  const [preview, setPreview] = useState<CateringDish | null>(null)
  /** Rader med ett pågående anrop (reglaget). */
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())

  /** Hämtar rätter och paket; ger rätterna tillbaka (popupen byter då till den senaste versionen). */
  const reload = useCallback(async (): Promise<CateringDish[] | undefined> => {
    if (!locationId) return undefined
    if (isOwner) {
      const [d, p] = await Promise.all([listCateringDishes(locationId), listCateringPackages(locationId)])
      setDishes(d)
      setPackages(p)
      return d
    }
    const m = await getPublicCateringMenu(locationId)
    setDishes(m.dishes)
    setPackages(m.packages)
    return m.dishes
  }, [locationId, isOwner])

  useEffect(() => {
    reload()
      .catch((err: unknown) => setError(errorText(err, 'Cateringmenyn kunde inte visas.')))
      .finally(() => setLoaded(true))
  }, [reload])
  // Levande: rätter och paket som en kollega ändrar syns av sig själva (dialogen har sin egen kopia).
  useLiveRefresh(reload, { enabled: Boolean(locationId) })

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setError(null)
    try {
      await action()
      return true
    } catch (err) {
      setError(menuError(err))
      return false
    } finally {
      await reload().catch(() => undefined)
    }
  }

  const dishName = (id: string) => dishes.find((d) => d.dishId === id)?.name ?? 'Borttagen rätt'
  const canEdit = isOwner && Boolean(locationId)
  const loading = Boolean(locationId) && !loaded
  const tiles = [
    { label: 'Rätter', value: String(dishes.length) },
    { label: 'Aktiva', value: String(dishes.filter((d) => d.active).length) },
    { label: 'Med bild', value: String(dishes.filter((d) => d.imageKey).length) },
    { label: 'Paket', value: String(packages.length) },
  ]

  async function toggleDish(d: CateringDish) {
    if (!locationId) return
    setBusyIds((prev) => new Set(prev).add(d.dishId))
    await run(() => saveCateringDish(locationId, { ...dishInput(d), active: !d.active }, d))
    setBusyIds((prev) => {
      const next = new Set(prev)
      next.delete(d.dishId)
      return next
    })
  }

  /**
   * Sparar popupens rätt; kastar vid fel (popupen visar det och säger Spara igen).
   * En ny bild laddas upp först (menybildernas uppladdning) och rätten sparas
   * med nyckeln; utan ny fil behålls den sparade nyckeln.
   */
  async function saveDish(base: CateringDish | null, values: CateringDishFormValues) {
    if (!locationId) return
    let imageKey: string | null = values.image.remove ? null : base?.imageKey ?? null
    if (values.image.file) imageKey = await uploadCateringImage(locationId, values.image.file)
    const focus: ImageFocus | undefined =
      imageKey && (!isCentre(values.image.focus) || base?.imageFocus) ? values.image.focus : undefined
    const input: CateringDishInput = {
      name: values.name,
      description: values.description,
      pricePerPortion: values.pricePerPortion,
      allergens: values.allergens,
      dietary: values.dietary,
      active: values.active,
      sort: base?.sort ?? dishes.length,
      ...(base?.sourceMenuItemId ? { sourceMenuItemId: base.sourceMenuItemId } : {}),
      imageKey,
      ...(focus ? { imageFocus: focus } : {}),
    }
    try {
      await saveCateringDish(locationId, input, base ?? undefined)
    } catch (err) {
      // "Någon annan ändrade": popupen behåller ägarens ändringar men byter grund till
      // den senaste versionen, så Spara igen skickar rätt version (och den senaste bilden).
      const fresh = await reload().catch(() => undefined)
      const latest = base && fresh?.find((d) => d.dishId === base.dishId)
      if (latest) setModal((m) => (m?.kind === 'dish' && m.dish?.dishId === latest.dishId ? { kind: 'dish', dish: latest } : m))
      throw err
    }
    await reload().catch(() => undefined)
    setModal(null)
  }

  return (
    <section className="admin-card table-card cm-card">
      <div className="card-head">
        <div>
          <TitleInfo title="Cateringmeny" info="Rätter och paket som gästen kan välja i kalkylen. Skild från den vanliga menyn." />
        </div>
        {isOwner && locationId && (
          <span className="cm-head-actions">
            <button type="button" className="btn outline" onClick={() => setModal({ kind: 'import' })}>
              Hämta från menyn
            </button>
            <button type="button" className="btn outline" onClick={() => setModal({ kind: 'package', pkg: null })}
              disabled={dishes.length === 0}>
              + Nytt paket
            </button>
            <button type="button" className="btn outline" onClick={() => setModal({ kind: 'dish', dish: null })}>
              + Ny rätt
            </button>
          </span>
        )}
      </div>
      <ErrorNote text={error} />

      <section className="stats-row cm-stats" aria-label="Cateringmenyns siffror">
        {tiles.map((t, i) => (
          <StatTile key={t.label} {...t} loading={loading} index={i} />
        ))}
      </section>

      <h3 className="cm-subtitle">Rätter</h3>
      {!loading && dishes.length === 0 ? (
        <p className="cm-empty">
          Inga rätter än.
        </p>
      ) : (
        <div className="table-scroll cm-dish-scroll">
          <table className="data-table cm-dish-table">
            <thead>
              <tr>
                <th aria-label="Bild" />
                <th>Rätt</th>
                <th>Pris per portion</th>
                <th>Status</th>
                {canEdit && <th className="right">Åtgärder</th>}
              </tr>
            </thead>
            <tbody>
              {loading && <SkelTableRows n={3} cols={canEdit ? 5 : 4} />}
              {!loading && dishes.map((d) => (
                <CateringDishRow
                  key={d.dishId}
                  dish={d}
                  canEdit={canEdit}
                  busy={busyIds.has(d.dishId)}
                  onOpen={(dish) => setModal({ kind: 'dish', dish })}
                  onToggle={(dish) => void toggleDish(dish)}
                  onDelete={(dish) => setModal({ kind: 'delete', label: dish.name,
                    run: async () => { await deleteCateringDish(locationId!, dish.dishId) } })}
                  onPreview={setPreview}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="cm-subtitle">Paket</h3>
      {packages.length === 0 ? (
        <p className="cm-empty">Inga paket än.</p>
      ) : (
        <div className="table-scroll" tabIndex={0}>
          <table className="data-table cm-table">
            <thead>
              <tr>
                <th>Paket</th>
                <th>Pris per gäst</th>
                <th>Rätter</th>
                <th>Minst</th>
                <th>Status</th>
                {isOwner && <th className="right">Åtgärder</th>}
              </tr>
            </thead>
            <tbody>
              {packages.map((p) => (
                <tr key={p.packageId}>
                  <td className="cell-strong cm-name">{p.name}</td>
                  <td className="cell-price"><Num>{`${kr.format(p.pricePerGuest)} kr`}</Num></td>
                  <td className="cm-allergens">{p.dishIds.map(dishName).join(', ')}</td>
                  <td className="cm-min">{p.minGuests ? `${p.minGuests} gäster` : <span className="cell-muted">-</span>}</td>
                  <td className="cm-status">
                    <span className={`status-badge ${p.active ? 'reserved' : 'cancelled-free'}`}>
                      {p.active ? 'Aktivt' : 'Inaktivt'}
                    </span>
                  </td>
                  {isOwner && (
                    <td className="right cm-actions">
                      <RowActions label="Åtgärder">
                        <button type="button" className="link-action" onClick={() => setModal({ kind: 'package', pkg: p })}>
                          Redigera
                        </button>
                        <button type="button" className="link-action danger"
                          onClick={() => setModal({ kind: 'delete', label: p.name,
                            run: async () => { await deleteCateringPackage(locationId!, p.packageId) } })}>
                          Radera
                        </button>
                      </RowActions>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal?.kind === 'dish' && locationId && (
        <CateringDishModal key={modal.dish?.dishId ?? 'new'} dish={modal.dish} onCancel={() => setModal(null)}
          onSave={(values) => saveDish(modal.dish, values)} />
      )}
      {modal?.kind === 'package' && locationId && (
        <PackageModal pkg={modal.pkg} dishes={dishes} nextSort={packages.length} onCancel={() => setModal(null)}
          onSave={async (input) => {
            if (await run(() => saveCateringPackage(locationId, input, modal.pkg ?? undefined))) setModal(null)
          }} />
      )}
      {modal?.kind === 'import' && locationId && (
        <ImportModal locationId={locationId} dishes={dishes} onCancel={() => setModal(null)}
          onImport={async (inputs) => {
            const done = await run(async () => {
              // En i taget: varje rätt är en egen skrivning (fel på en stoppar resten).
              for (const [i, input] of inputs.entries()) {
                await saveCateringDish(locationId, { ...input, sort: dishes.length + i })
              }
            })
            if (done) setModal(null)
          }} />
      )}
      {modal?.kind === 'delete' && (
        <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && setModal(null)}>
          <div className="modal modal--confirm" role="dialog" aria-modal="true" aria-label={`Radera ${modal.label}`}>
            <h2>Radera {modal.label}?</h2>
            <p className="modal-text">
              Redan skickade offerter påverkas inte. Det går inte att ångra.
            </p>
            <div className="modal-actions">
              <button type="button" className="btn outline square" autoFocus onClick={() => setModal(null)}>Avbryt</button>
              <button type="button" className="btn danger-outline square"
                onClick={() => { const m = modal; setModal(null); void run(m.run) }}>
                Radera
              </button>
            </div>
          </div>
        </ModalOverlay>
      )}
      {preview && cateringImageUrl(preview.imageKey) && (
        <ImageLightbox src={cateringImageUrl(preview.imageKey)!} alt={preview.name} onClose={() => setPreview(null)} />
      )}
    </section>
  )
}

function useEscape(onCancel: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

function ModalShell({ title, onCancel, children }: { title: string; onCancel: () => void; children: React.ReactNode }) {
  useEscape(onCancel)
  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal cm-modal" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </ModalOverlay>
  )
}

function PackageModal({ pkg, dishes, nextSort, onSave, onCancel }: {
  pkg: CateringPackage | null
  dishes: CateringDish[]
  nextSort: number
  onSave: (input: CateringPackageInput) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState(pkg?.name ?? '')
  const [description, setDescription] = useState(pkg?.description ?? '')
  const [price, setPrice] = useState(pkg ? String(pkg.pricePerGuest).replace('.', ',') : '')
  const [minGuests, setMinGuests] = useState(pkg?.minGuests ? String(pkg.minGuests) : '')
  const [dishIds, setDishIds] = useState<string[]>(pkg?.dishIds.filter((id) => dishes.some((d) => d.dishId === id)) ?? [])
  const [active, setActive] = useState(pkg?.active ?? true)
  const [saving, setSaving] = useState(false)
  const parsed = parseKronor(price)
  const min = minGuests.trim() === '' ? undefined : Number(minGuests.replace(/[^\d]/g, ''))
  const minValid = min === undefined || (min >= 1 && min <= 5000)
  const valid = name.trim() !== '' && parsed !== null && dishIds.length > 0 && dishIds.length <= 40 && minValid
  const form = { name, description, price, minGuests, dishIds: [...dishIds].sort(), active }
  const [opened] = useState(form)
  const dirty = useDirtyForm(form, opened)

  async function save() {
    if (!valid || parsed === null) return
    setSaving(true)
    await onSave({ name: name.trim(), description: description.trim(), pricePerGuest: parsed,
      dishIds: dishes.filter((d) => dishIds.includes(d.dishId)).map((d) => d.dishId),
      ...(min !== undefined ? { minGuests: min } : {}), active, sort: pkg?.sort ?? nextSort })
    setSaving(false)
  }

  return (
    <ModalShell title={pkg ? 'Redigera paket' : 'Nytt paket'} onCancel={onCancel}>
      <div className="form-field">
        <label htmlFor="cm-pkg-name">Namn</label>
        <input id="cm-pkg-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="form-field">
        <label htmlFor="cm-pkg-desc">Beskrivning (valfri)</label>
        <textarea id="cm-pkg-desc" rows={2} maxLength={500} value={description}
          onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="form-grid">
        <div className="form-field">
          <label htmlFor="cm-pkg-price">Pris per gäst (kr inkl. moms)</label>
          <input id="cm-pkg-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)}
            aria-invalid={price !== '' && parsed === null} />
        </div>
        <div className="form-field">
          <label htmlFor="cm-pkg-min">Minsta antal gäster (valfritt)</label>
          <input id="cm-pkg-min" inputMode="numeric" value={minGuests} onChange={(e) => setMinGuests(e.target.value)}
            aria-invalid={!minValid} />
        </div>
      </div>
      {price !== '' && parsed === null && <p className="field-hint">Ange 0-10 000 kr, högst två decimaler.</p>}
      <fieldset className="cm-fieldset">
        <legend>Rätter i paketet</legend>
        <div className="cm-checks cm-checks--wide">
          {dishes.map((d) => (
            <label key={d.dishId} className="cm-check">
              <input type="checkbox" checked={dishIds.includes(d.dishId)} onChange={() => setDishIds(toggle(dishIds, d.dishId))} />
              {d.name}{!d.active && <span className="cell-muted"> (inaktiv)</span>}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="toggle-row">
        <span className="toggle-row-label" id="cm-pkg-active">Aktivt (gästerna kan välja paketet)</span>
        <button type="button" role="switch" aria-checked={active} aria-labelledby="cm-pkg-active" className="switch"
          onClick={() => setActive((a) => !a)} />
      </div>
      <p className="field-note">Paketet visas bara för gäster när alla dess rätter är aktiva.</p>
      <div className="modal-actions modal-actions--pinned">
        <button type="button" className="btn outline square" onClick={onCancel}>Avbryt</button>
        <button type="button" className="btn primary square" disabled={!dirty || !valid || saving} onClick={() => void save()}>
          {saving ? 'Sparar…' : 'Spara paket'}
        </button>
      </div>
    </ModalShell>
  )
}

interface MenuChoice {
  id: string
  name: string
  description: string
  price: number
  allergens: Allergen[]
  imageKey: string | null
  imageFocus: ImageFocus | null
}

// Utan API: några rätter att prova "Hämta från menyn" med.
const MOCK_MENU: MenuChoice[] = [
  { id: 'm1', name: 'Köttbullar med potatismos', description: 'Lingon och pressgurka', price: 135, allergens: ['gluten', 'milk'],
    imageKey: 'mock/kottbullar', imageFocus: { x: 55, y: 50 } },
  { id: 'm2', name: 'Caesarsallad', description: 'Kyckling, krutonger, parmesan', price: 125, allergens: ['gluten', 'eggs', 'milk'], imageKey: null, imageFocus: null },
  { id: 'm3', name: 'Vegetarisk lasagne', description: 'Spenat och ricotta', price: 120, allergens: ['milk'], imageKey: null, imageFocus: null },
]

function ImportModal({ locationId, dishes, onImport, onCancel }: {
  locationId: string
  dishes: CateringDish[]
  onImport: (inputs: CateringDishInput[]) => Promise<void>
  onCancel: () => void
}) {
  const [menu, setMenu] = useState<MenuChoice[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [picked, setPicked] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const copied = new Set(dishes.map((d) => d.sourceMenuItemId).filter(Boolean))

  useEffect(() => {
    let cancelled = false
    async function load(): Promise<MenuChoice[]> {
      if (!isApiConfigured()) return MOCK_MENU
      // Alkohol hör inte till catering.
      return (await listMenuItems(locationId)).filter((m) => effectiveActive(m, new Date()) && !m.alcohol)
        .map((m) => ({ id: m.menuItemId, name: m.name, description: m.description, price: Number(m.price),
          allergens: m.allergens ?? [], imageKey: m.imageKey || null, imageFocus: m.imageFocus ?? null }))
    }
    setLoadError(null)
    load().then((m) => !cancelled && setMenu(m))
      .catch((err) => !cancelled && setLoadError(menuErrorText(err, 'Menyn kunde inte hämtas.')))
    return () => {
      cancelled = true
    }
  }, [locationId, attempt])

  async function save() {
    const chosen = (menu ?? []).filter((m) => picked.includes(m.id))
    setSaving(true)
    await onImport(chosen.map((m) => ({ name: m.name.slice(0, 120), description: m.description.slice(0, 500),
      pricePerPortion: m.price, allergens: m.allergens, dietary: [], active: true, sort: 0, sourceMenuItemId: m.id,
      // Bilden följer med (samma menybild); en egen bild går att välja efteråt.
      imageKey: m.imageKey, ...(m.imageKey && m.imageFocus && !isCentre(m.imageFocus) ? { imageFocus: m.imageFocus } : {}) })))
    setSaving(false)
  }

  return (
    <ModalShell title="Hämta från menyn" onCancel={onCancel}>
      <p className="modal-subtitle">
        Kopieras med bild, namn, beskrivning, pris och allergener.
      </p>
      {loadError ? (
        <ErrorNote text={loadError} onRetry={() => { setMenu(null); setAttempt((n) => n + 1) }} />
      ) : menu === null ? (
        <Loading variant="inline" label="Hämtar menyn" />
      ) : menu.length === 0 ? (
        <p className="cm-empty">Inga aktiva rätter.</p>
      ) : (
        <div className="cm-checks cm-checks--wide">
          {menu.map((m) => (
            <label key={m.id} className="cm-check">
              <input type="checkbox" disabled={copied.has(m.id)} checked={copied.has(m.id) || picked.includes(m.id)}
                onChange={() => setPicked(toggle(picked, m.id))} />
              <span>
                {m.name} <span className="cell-muted">{copied.has(m.id) ? 'redan hämtad' : `${kr.format(m.price)} kr`}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="btn outline square" onClick={onCancel}>Avbryt</button>
        <button type="button" className="btn primary square" disabled={picked.length === 0 || saving}
          onClick={() => void save()}>
          {saving ? 'Hämtar…' : picked.length > 1 ? `Hämta ${picked.length} rätter` : picked.length === 1 ? 'Hämta rätten' : 'Hämta'}
        </button>
      </div>
    </ModalShell>
  )
}
