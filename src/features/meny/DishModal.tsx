import { errorText, focusErrorField } from '../../shared/errors'
import { useEffect, useRef, useState } from 'react'
import { ALLERGENS, ALLERGEN_LABEL, categoryName } from './data'
import type { Allergen, Dish, DishCategory, DishComponent, MenuCategoryEntry, OptionGroup } from './data'
import { getRouting, NO_TICKET } from '../bestallningar/printApi'
import type { TicketRouting } from '../bestallningar/printApi'
import { SendTo, TicketPreview } from '../printers/SendTo'
import { categoryStation, dishStation, stationLabel, stationPrinters } from '../printers/kinds'
import { parsePrice, validateDishName } from './menuApi'
import { ChangedNote } from '../../shared/ChangedNote'
import { serverChanges } from '../../shared/merge'
import { OptionsEditor } from './OptionsEditor'
import { draftToGroups, toDraft } from './menuForm'
import type { DraftGroup } from './menuForm'
import { effectiveActive, pausePresetOf, resolvePause, utcToZonedInput, zonedInputToUtc } from './schedule'
import type { PauseChoice } from './schedule'
import { PauseOptions } from './PauseOptions'
import { DateTimeInput } from '../../shared/DateInput'
import { Choice, ServingSection, toPeriodDrafts } from './ServingSection'
import { normalizeServing, periodsValid, servingLabel } from './serving'
import type { ServingPeriod } from './serving'
import { Slot } from '../../shared/slots'
import { useSupport } from '../../shared/support'
import { useModalFocus } from '../../shared/useModalFocus'
import ModalOverlay from '../../shared/ModalOverlay'
import { DishImageField } from './DishImageField'
import type { DishImageValue } from './DishImageField'
import { CENTRE } from './imageFocus'
import type { ImageFocus } from './imageFocus'
import { ErrorNote } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { Select } from '../../shared/Select'
import { useConfirm } from '../../shared/ConfirmDialog'

export interface DishFormValues {
  name: string
  description: string
  category: DishCategory
  price: number
  active: boolean
  /** Innehåller alkohol - 25 % moms, kan inte beställas online. */
  alcohol: boolean
  /**
   * Nyvald bildfil att ladda upp till S3, eller null när bilden inte bytts.
   * Förhandsvisningen i dialogen är en lokal data-URL; den riktiga nyckeln
   * skapas av sidan via uploadMenuImage när rätten sparas.
   */
  imageFile: File | null
  /** Sant när den sparade bilden ska tas bort (rätten visas med platshållare). */
  removeImage: boolean
  /** Vilken del av bilden som syns i beskurna ramar; CENTRE = mitten. */
  imageFocus: ImageFocus
  /** Schemat i UTC ("...Z"), null = ingen gräns. */
  availableFrom: string | null
  availableUntil: string | null
  /** Paus (UTC) som går ut av sig själv; null = tills vidare. Bara när active är false. */
  inactiveUntil: string | null
  /** Serveringstider (platsens tid); null = alltid. */
  serving: ServingPeriod[] | null
  /** Bongens station, "none" = ingen bong, null = kategorins. */
  station: string | null
  /** Meny/combo: delarna (tomma namn är borttagna). */
  components: DishComponent[]
  allergens: Allergen[]
  options: OptionGroup[]
}

const GAP_ERROR =
  'Den tiden finns inte (klockan ställs fram en timme vid sommartid). Välj en annan tid.'

/**
 * Inmatat schemafält -> UTC. Oförändrat fält behåller det sparade värdet,
 * så en tid i höstens dubbeltimme eller med sekunder ändras inte av en
 * omöjlig tur-och-retur. undefined = tiden finns inte.
 */
function scheduleValue(
  input: string,
  initialInput: string,
  stored: string | null,
  timeZone: string,
): string | null | undefined {
  if (!input) return null
  if (input === initialInput) return stored
  return zonedInputToUtc(input, timeZone) ?? undefined
}

/**
 * Popup för att lägga till eller redigera en rätt: bild, namn, beskrivning,
 * kategori, pris och aktiv-status. Samma dialog för båda flödena.
 *
 * Bilden är frivillig för alla rätter (en dryck behöver ingen); utan bild
 * visas en neutral platshållare i listan och på sajten.
 */
export function DishModal({
  title,
  initial,
  timeZone,
  locationId = null,
  categories,
  onSave,
  onCancel,
  latest = null,
  canUploadImage = true,
}: {
  title: string
  initial: Dish | null
  /** Platsens tidszon (IANA); schemat matas in och visas i den. */
  timeZone: string
  /** Platsen rätten hör till; behövs för planfunktionernas fält (Slot). */
  locationId?: string | null
  /** Platsens kategorier i visningsordning. */
  categories: MenuCategoryEntry[]
  onSave: (values: DishFormValues) => Promise<void>
  onCancel: () => void
  /**
   * Rätten som den ser ut på servern just nu (listan hämtas levande). Skiljer
   * den sig från `initial`, som formuläret öppnades med, har någon annan
   * ändrat den under tiden: fälten får en rad med det nya värdet, ditt står kvar.
   */
  latest?: Dish | null
  /** Bara ägaren får ladda upp en ny bild. */
  canUploadImage?: boolean
}) {
  const dialogRef = useModalFocus()
  const support = useSupport() !== null
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [category, setCategory] = useState<DishCategory>(
    initial?.category ??
      (categories.some((c) => c.categoryId === 'mains') ? 'mains' : categories[0]?.categoryId ?? 'mains'),
  )
  const [allergens, setAllergens] = useState<Allergen[]>(initial?.allergens ?? [])
  const [optionDrafts, setOptionDrafts] = useState<DraftGroup[]>(() => toDraft(initial?.options))
  const [price, setPrice] = useState(initial ? String(initial.price) : '')
  const [openedAt] = useState(() => Date.now())
  const [active, setActive] = useState(() => (initial ? effectiveActive(initial, new Date(openedAt)) : true))
  // En lapsad paus räknas som på (raden visar Aktiv), så rutan visar samma.
  const [storedPause] = useState<string | null>(() =>
    initial && !effectiveActive(initial, new Date(openedAt)) ? initial.inactiveUntil ?? null : null,
  )
  const [initialPause] = useState<PauseChoice>(() => {
    const preset = pausePresetOf(storedPause, new Date(openedAt), timeZone)
    return { preset, custom: preset === 'custom' ? utcToZonedInput(storedPause, timeZone) : '' }
  })
  const [pauseChoice, setPauseChoice] = useState<PauseChoice>(initialPause)
  const [alcohol, setAlcohol] = useState(initial?.alcohol ?? false)
  // Bildfältet (DishImageField): ny fil, ta bort, fokuspunkt.
  const [image, setImage] = useState<DishImageValue>(() => ({
    file: null, remove: false, focus: initial?.imageFocus ?? CENTRE,
  }))
  const { file: imageFile, remove: removeImage, focus: imageFocus } = image
  const [zoomed, setZoomed] = useState(false)
  const [initialFrom] = useState(() => utcToZonedInput(initial?.availableFrom ?? null, timeZone))
  const [initialUntil] = useState(() => utcToZonedInput(initial?.availableUntil ?? null, timeZone))
  const [fromInput, setFromInput] = useState(initialFrom)
  const [untilInput, setUntilInput] = useState(initialUntil)
  // Gäller: tills vidare (inget slutdatum) om inget annat valts. Startdatumet visas bara när det används.
  const [untilMode, setUntilMode] = useState<'forever' | 'date'>(initialUntil ? 'date' : 'forever')
  const [fromShown, setFromShown] = useState(Boolean(initialFrom))
  const [servingMode, setServingMode] = useState<'always' | 'chosen'>(initial?.serving?.length ? 'chosen' : 'always')
  const [periods, setPeriods] = useState(() => toPeriodDrafts(initial?.serving))
  const [station, setStation] = useState<string>(initial?.station ?? '')
  const [parts, setParts] = useState<DishComponent[]>(initial?.components ?? [])
  const [routing, setRouting] = useState<TicketRouting | null>(null)
  const stations = routing?.stations ?? []
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Stationerna (Kök, Bar ...) för bongvalet; utan dem visas bara kategorins.
  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    getRouting(locationId).then((r) => !cancelled && setRouting(r)).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [locationId])

  // Ändrat något i formuläret? Då frågar ett klick utanför eller Escape först.
  const snapshot = JSON.stringify([
    name, description, category, allergens, optionDrafts, removeImage, price, active, pauseChoice, alcohol,
    imageFile ? [imageFile.name, imageFile.size] : null, imageFocus, fromInput, untilMode, untilMode === 'date' ? untilInput : '',
    servingMode, servingMode === 'chosen' ? periods : null, station, parts,
  ])
  const [initialSnapshot] = useState(snapshot)
  // Spara följer ändringarna: avstängd tills något skiljer sig från det dialogen öppnades med.
  const dirty = snapshot !== initialSnapshot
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
  const zoomedRef = useRef(zoomed)
  zoomedRef.current = zoomed

  // Stäng med Escape (inte när bilden visas stort: Escape stänger då bara den).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !zoomedRef.current) closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // "195", "129,50" och "129.50" går bra; "abc", "-10" och tre decimaler ger fel.
  const priceResult = parsePrice(price)
  const parsedPrice = priceResult.value ?? 0
  const priceError = priceResult.error
  const nameError = validateDishName(name)
  const optionsResult = draftToGroups(optionDrafts)
  const availableFrom = scheduleValue(fromInput, initialFrom, initial?.availableFrom ?? null, timeZone)
  const untilMissing = untilMode === 'date' && !untilInput
  const availableUntil =
    untilMode === 'forever' ? null : untilMissing ? undefined : scheduleValue(untilInput, initialUntil, initial?.availableUntil ?? null, timeZone)
  const untilGap = availableUntil === undefined && !untilMissing
  const serving = servingMode === 'chosen' ? normalizeServing(periods) : null
  const servingValid = periodsValid(servingMode, periods)
  // Utan egna tider följer rätten den valda kategorins.
  const categoryHours = normalizeServing(categories.find((c) => c.categoryId === category)?.serving)
  const orderError =
    availableFrom && availableUntil && Date.parse(availableUntil) <= Date.parse(availableFrom)
      ? 'Sluttiden är före starttiden. Välj en sluttid efter starten.'
      : null
  const scheduleWarning =
    !orderError && availableUntil && Date.parse(availableUntil) <= openedAt
      ? 'Sluttiden har redan passerat - rätten visas inte för gäster.'
      : null
  // Pausen: oförändrat val behåller det sparade värdet (inga omräknade 05:00).
  const pauseResult = resolvePause(pauseChoice, new Date(), timeZone)
  const pauseUnchanged = JSON.stringify(pauseChoice) === JSON.stringify(initialPause)
  const keepPause = pauseUnchanged && storedPause !== null
  const inactiveUntil = active ? null : keepPause ? storedPause : pauseResult.until
  const pauseOk = active || keepPause || (pauseResult.until !== undefined && !pauseResult.error)
  const scheduleValid = availableFrom !== undefined && availableUntil !== undefined && !orderError
  const valid = !nameError && !priceError && !optionsResult.error && scheduleValid && pauseOk && servingValid
  // Ändrat på annat håll sedan dialogen öppnades (bara fält som skiljer sig från formuläret).
  const drift = initial ? serverChanges(initial, latest, ['name', 'description', 'price', 'category', 'active']) : {}
  const driftName = drift.name !== undefined && drift.name !== name.trim() ? drift.name : undefined
  const driftDescription = drift.description !== undefined && drift.description !== description.trim() ? drift.description : undefined
  const driftPrice = drift.price !== undefined && drift.price !== parsedPrice ? drift.price : undefined
  const driftCategory = drift.category !== undefined && drift.category !== category ? drift.category : undefined
  const driftActive = drift.active !== undefined && drift.active !== active ? drift.active : undefined

  async function save() {
    if (busy || !dirty || !valid || availableFrom === undefined || availableUntil === undefined || !optionsResult.groups || inactiveUntil === undefined) return
    setError(null)
    setBusy(true)
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        category,
        price: parsedPrice,
        active,
        alcohol,
        imageFile,
        removeImage: removeImage && !imageFile,
        imageFocus,
        availableFrom,
        availableUntil,
        inactiveUntil,
        serving,
        station: station || null,
        components: parts
          .map((p) => ({ name: p.name.trim(), ...(p.station ? { station: p.station } : {}) }))
          .filter((p) => p.name),
        allergens: ALLERGENS.filter((a) => allergens.includes(a)),
        options: optionsResult.groups,
      })
    } catch (err) {
      setError(errorText(err, 'Rätten sparades inte.'))
      focusErrorField(err, {
        name: 'dish-name', description: 'dish-description', category: 'dish-category', price: 'dish-price', serving: 'dish-serving',
        availableFrom: 'dish-available-from', availableUntil: 'dish-available-until',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <ModalOverlay
      onPointerDown={(e) => e.target === e.currentTarget && closeRef.current()}
    >
      <div ref={dialogRef} className="modal meny-dish-modal" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>

        <DishImageField
          canUpload={canUploadImage}
          name={name}
          initialImage={initial?.image ?? null}
          hadStoredKey={Boolean(initial?.imageKey)}
          value={image}
          onChange={setImage}
          onLightboxChange={setZoomed}
        />

        <div className="form-field">
          <label htmlFor="dish-name">Namn</label>
          <input
            id="dish-name"
            value={name}
            placeholder="t.ex. Smörstekt Torskrygg"
            onChange={(e) => setName(e.target.value)}
          />
          {driftName !== undefined && <ChangedNote value={driftName} onUse={() => setName(driftName)} />}
        </div>

        <div className="form-field">
          <label htmlFor="dish-description">Beskrivning (frivilligt)</label>
          <input
            id="dish-description"
            value={description}
            placeholder="t.ex. Serveras med brynt smör och pepparrot"
            onChange={(e) => setDescription(e.target.value)}
          />
          {driftDescription !== undefined && (
            <ChangedNote value={driftDescription} onUse={() => setDescription(driftDescription)} />
          )}
        </div>

        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="dish-category">Kategori</label>
            <Select
              id="dish-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as DishCategory)}
            >
              {categories.map((c) => (
                <option key={c.categoryId} value={c.categoryId}>
                  {c.name}
                </option>
              ))}
              {!categories.some((c) => c.categoryId === category) && (
                <option value={category}>Övrigt</option>
              )}
            </Select>
            {driftCategory !== undefined && (
              <ChangedNote value={categoryName(categories, driftCategory)} onUse={() => setCategory(driftCategory)} />
            )}
          </div>
          <div className="form-field">
            <label htmlFor="dish-price">Pris (kr)</label>
            <input
              id="dish-price"
              inputMode="decimal"
              placeholder="t.ex. 195"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              aria-invalid={price.trim() !== '' && priceError ? true : undefined}
              aria-describedby={price.trim() !== '' && priceError ? 'dish-price-error' : undefined}
            />
            {price.trim() !== '' && priceError && (
              <p id="dish-price-error" className="form-error">{priceError}</p>
            )}
            {driftPrice !== undefined && (
              <ChangedNote value={`${driftPrice.toLocaleString('sv-SE')} kr`} onUse={() => setPrice(String(driftPrice))} />
            )}
          </div>
        </div>
        {/* Booqy-support: kostnad och marginal på rätten är pengar, inget fält. */}
        {locationId && initial && !support && (
          <Slot
            id="meny.dish.cost"
            props={{ locationId, menuItemId: initial.id, priceSek: parsedPrice, alcohol }}
          />
        )}

        <fieldset className="dish-allergens">
          <legend>Allergener</legend>
          <div className="meny-checks">
            {ALLERGENS.map((a) => (
              <label key={a} className="meny-check">
                <input
                  type="checkbox"
                  checked={allergens.includes(a)}
                  onChange={() =>
                    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]))
                  }
                />
                {ALLERGEN_LABEL[a]}
              </label>
            ))}
          </div>
        </fieldset>

        <OptionsEditor value={optionDrafts} onChange={setOptionDrafts} />
        {optionDrafts.length > 0 && optionsResult.error && (
          <p className="form-error">{optionsResult.error}</p>
        )}

        <div className="toggle-row">
          <span className="toggle-row-label">
            Aktiv
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={active}
            aria-label="Aktiv"
            className="switch"
            onClick={() => setActive((a) => !a)}
          />
        </div>
        {driftActive !== undefined && (
          <ChangedNote value={driftActive ? 'aktiv' : 'pausad'} onUse={() => setActive(driftActive)} />
        )}
        {!active && (
          <PauseOptions value={pauseChoice} onChange={setPauseChoice} now={new Date()} timeZone={timeZone} disabled={busy} />
        )}

        <ServingSection
          alwaysLabel={categoryHours ? <>Som kategorin <span className="dish-chip-sub">{servingLabel(categoryHours)}</span></> : undefined}
          info={categoryHours ? 'Rätten följer kategorins tider. Valda dagar och tider gäller i stället för kategorins. Utanför tiderna går rätten inte att beställa.' : undefined}
          mode={servingMode}
          periods={periods}
          timeZone={timeZone}
          onMode={setServingMode}
          onChange={setPeriods}
        />

        <fieldset className="dish-serving dish-validity">
          <legend>
            Gäller
            <InfoTooltip label="Gäller">
              Hur länge rätten finns på menyn. Tills vidare: tills du ändrar. Till datum: rätten är borta på till-tiden (till 14:00 = borta 14:00). Tiderna gäller platsens tid ({timeZone}).
            </InfoTooltip>
          </legend>
          <Choice
            label="Gäller"
            value={untilMode}
            options={[
              { value: 'forever', label: 'Tills vidare' },
              { value: 'date', label: 'Till datum' },
            ]}
            onChange={setUntilMode}
          />
          {untilMode === 'date' && (
            <div className="form-field">
              <label htmlFor="dish-available-until">Visas till</label>
              <DateTimeInput
                id="dish-available-until" timeLabel="Visas till, tid"
                value={untilInput}
                onChange={(e) => setUntilInput(e.target.value)}
                aria-invalid={untilGap || orderError ? true : undefined}
                aria-describedby={untilMissing || untilGap || orderError ? 'dish-until-error' : undefined}
              />
              {untilMissing && <p id="dish-until-error" className="dish-serving-empty">Välj datum och tid.</p>}
              {(untilGap || orderError) && (
                <p id="dish-until-error" className="form-error">{untilGap ? GAP_ERROR : orderError}</p>
              )}
            </div>
          )}
          {fromShown ? (
            <div className="form-field">
              <label htmlFor="dish-available-from">Visas från</label>
              <DateTimeInput
                id="dish-available-from" timeLabel="Visas från, tid"
                value={fromInput}
                onChange={(e) => setFromInput(e.target.value)}
                aria-invalid={availableFrom === undefined ? true : undefined}
                aria-describedby={availableFrom === undefined ? 'dish-from-error' : undefined}
              />
              {availableFrom === undefined && <p id="dish-from-error" className="form-error">{GAP_ERROR}</p>}
              <button type="button" className="link-action dish-from-toggle" onClick={() => { setFromInput(''); setFromShown(false) }}>
                Ta bort startdatum
              </button>
            </div>
          ) : (
            <button type="button" className="link-action dish-from-toggle" onClick={() => setFromShown(true)}>
              Välj startdatum
            </button>
          )}
          {scheduleWarning && <p className="dish-schedule-warning">{scheduleWarning}</p>}
        </fieldset>

        <div className="toggle-row">
          <span className="toggle-row-label">
            Innehåller alkohol
            <InfoTooltip label="Alkohol">25 % moms. Kan inte beställas online.</InfoTooltip>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={alcohol}
            aria-label="Innehåller alkohol"
            className="switch"
            onClick={() => setAlcohol((a) => !a)}
          />
        </div>

        <fieldset className="dish-ticket">
          <legend>
            Bong
            <InfoTooltip label="Bong">
              Skickas till: vilken skrivare bongen hamnar på. Mat går till Kök, dryck till Dryck. En meny eller combo delas upp: varje del får sin egen bong, till exempel burgare till Kök och drycken till Dryck.
            </InfoTooltip>
          </legend>
          {routing ? (
            <div className="form-field dish-sendto">
              <span className="pset-field-label" id="dish-station-label">Skickas till</span>
              <SendTo label="Skickas till" stations={stations} value={station} onChange={setStation}
                inherit={{
                  text: `Som ${categoryName(categories, category).toLowerCase()}`,
                  resolves: alcohol && !routing.categories[category] && stations.some((s) => s.stationId === 'bar')
                    ? 'bar'
                    : categoryStation(routing, category, categoryName(categories, category)),
                }} />
              {(() => {
                const sid = dishStation(routing, station || null, category, alcohol, categoryName(categories, category))
                const target = stations.find((s) => s.stationId === sid) ?? null
                return <TicketPreview station={target} printers={target ? stationPrinters(target) : []} />
              })()}
            </div>
          ) : null}
          {parts.map((part, i) => (
            <div key={i} className="dish-part">
              <div className="form-field">
                <label htmlFor={`dish-part-${i}`}>Del {i + 1}</label>
                <input id={`dish-part-${i}`} value={part.name} maxLength={60} placeholder="Till exempel Pommes"
                  onChange={(e) => setParts((prev) => prev.map((p, j) => (j === i ? { ...p, name: e.target.value } : p)))} />
              </div>
              <div className="form-field">
                <label htmlFor={`dish-part-station-${i}`}>Bong</label>
                <Select id={`dish-part-station-${i}`} value={part.station ?? ''}
                  onChange={(e) => setParts((prev) => prev.map((p, j) => (j === i ? { ...p, station: e.target.value || null } : p)))}>
                  <option value="">Som rätten</option>
                  {stations.map((s) => (
                    <option key={s.stationId} value={s.stationId}>{stationLabel(s)}</option>
                  ))}
                  <option value={NO_TICKET}>Ingen bong</option>
                </Select>
              </div>
              <button type="button" className="btn outline square" aria-label={`Ta bort del ${i + 1}`}
                onClick={() => setParts((prev) => prev.filter((_, j) => j !== i))}>
                Ta bort
              </button>
            </div>
          ))}
          {parts.length < 8 && (
            <button type="button" className="btn outline square dish-part-add"
              onClick={() => setParts((prev) => [...prev, { name: '' }])}>
              {parts.length ? 'Lägg till del' : 'Dela upp som meny/combo'}
            </button>
          )}
        </fieldset>

        {error && (
          <div className="dish-save-error">
            <ErrorNote text={error} />
          </div>
        )}

        <div className="modal-actions modal-actions--pinned">
          <button type="button" className="btn outline square" onClick={onCancel}>
            Avbryt
          </button>
          <button
            type="button"
            className="btn primary square"
            disabled={!dirty || !valid || busy}
            onClick={save}
          >
            {busy ? 'Sparar…' : error ? 'Spara igen' : initial ? 'Spara ändringar' : 'Lägg till rätt'}
          </button>
        </div>
      </div>
    </ModalOverlay>
    {confirmEl}
    </>
  )
}
