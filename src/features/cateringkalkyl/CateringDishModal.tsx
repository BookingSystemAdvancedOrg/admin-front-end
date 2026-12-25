import { useEffect, useRef, useState } from 'react'
import { useModalFocus } from '../../shared/useModalFocus'
import ModalOverlay from '../../shared/ModalOverlay'
import { ErrorNote } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { useFormCheck } from '../../shared/useFormCheck'
import { useConfirm } from '../../shared/ConfirmDialog'
import { focusErrorField } from '../../shared/errors'
import { ALLERGENS, ALLERGEN_LABEL, DIETARY, DIETARY_LABEL } from '../catering/cateringApi'
import type { Allergen, CateringDish, Dietary } from '../catering/cateringApi'
import { DishImageField } from '../meny/DishImageField'
import type { DishImageValue } from '../meny/DishImageField'
import { CENTRE } from '../meny/imageFocus'
import { menuError, parseKronor } from './data'
import { cateringImageUrl } from './dishImage'

export interface CateringDishFormValues {
  name: string
  description: string
  pricePerPortion: number
  allergens: Allergen[]
  dietary: Dietary[]
  active: boolean
  /** Ny fil, ta bort och fokuspunkt; sidan laddar upp filen när rätten sparas. */
  image: DishImageValue
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

/**
 * Popup för en cateringrätt, byggd som menyns DishModal: bild med fokuspunkt,
 * namn, beskrivning, pris per portion, allergener, kost och Aktiv. Rätten och
 * priset är cateringmenyns egna; inget här ändrar den vanliga menyn.
 * onSave kastar vid fel: felet visas här och knappen blir "Spara igen".
 */
export function CateringDishModal({
  dish,
  onSave,
  onCancel,
}: {
  dish: CateringDish | null
  onSave: (values: CateringDishFormValues) => Promise<void>
  onCancel: () => void
}) {
  const dialogRef = useModalFocus()
  const [name, setName] = useState(dish?.name ?? '')
  const [description, setDescription] = useState(dish?.description ?? '')
  const [price, setPrice] = useState(dish ? String(dish.pricePerPortion).replace('.', ',') : '')
  const [allergens, setAllergens] = useState<Allergen[]>(dish?.allergens ?? [])
  const [dietary, setDietary] = useState<Dietary[]>(dish?.dietary ?? [])
  const [active, setActive] = useState(dish?.active ?? true)
  const [image, setImage] = useState<DishImageValue>(() => ({
    file: null, remove: false, focus: dish?.imageFocus ?? CENTRE,
  }))
  const [zoomed, setZoomed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const parsed = parseKronor(price)
  const priceError = price.trim() !== '' && parsed === null
  // Ny rätt: knappen går alltid att trycka på, felen visas då under fälten.
  const check = useFormCheck({
    name: { name: '', value: name, required: false, fault: !name.trim() && 'Skriv ett namn' },
    price: { name: '', value: price, required: false, fault: !price.trim() ? 'Skriv ett pris' : priceError && 'Ange 0-10 000 kr, högst två decimaler.' },
  })

  // Ändrat något? Då frågar Escape eller ett klick utanför först.
  const snapshot = JSON.stringify([
    name, description, price, [...allergens].sort(), [...dietary].sort(), active,
    image.file ? [image.file.name, image.file.size] : null, image.remove, image.focus,
  ])
  const [initialSnapshot] = useState(snapshot)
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

  // Escape stänger (inte när bilden visas stort: då stänger Escape bara den).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !zoomedRef.current) closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function save() {
    if (busy || parsed === null) return
    setError(null)
    setBusy(true)
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        pricePerPortion: parsed,
        allergens: ALLERGENS.filter((a) => allergens.includes(a)),
        dietary: DIETARY.filter((d) => dietary.includes(d)),
        active,
        image: { ...image, remove: image.remove && !image.file },
      })
    } catch (err) {
      setError(menuError(err, 'Rätten sparades inte.'))
      focusErrorField(err, { name: 'cm-dish-name', description: 'cm-dish-desc', pricePerPortion: 'cm-dish-price' })
    } finally {
      setBusy(false)
    }
  }

  const title = dish ? 'Redigera rätt' : 'Ny cateringrätt'
  return (
    <>
      <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && closeRef.current()}>
        <div ref={dialogRef} className="modal meny-dish-modal cm-dish-modal" role="dialog" aria-modal="true" aria-label={title}>
          <form {...check.form(() => void save())}>
          <h2>{title}</h2>

          <DishImageField
            name={name}
            initialImage={cateringImageUrl(dish?.imageKey)}
            hadStoredKey={Boolean(dish?.imageKey)}
            value={image}
            onChange={setImage}
            onLightboxChange={setZoomed}
          />

          <div className="form-field">
            <label htmlFor="cm-dish-name">Namn</label>
            <input {...check.field('name')} id="cm-dish-name" maxLength={120} value={name} placeholder="t.ex. Laxtallrik med dillsås"
              onChange={(e) => setName(e.target.value)} />
            {check.errors.name && <p {...check.message('name')}>{check.errors.name}</p>}
          </div>

          <div className="form-field">
            <label htmlFor="cm-dish-desc">Beskrivning (frivilligt)</label>
            <textarea id="cm-dish-desc" rows={2} maxLength={500} value={description}
              placeholder="t.ex. Ugnsbakad lax, kokt potatis"
              onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div className="form-field">
            <label htmlFor="cm-dish-price">Pris per portion (kr inkl. moms)</label>
            <input id="cm-dish-price" inputMode="decimal" placeholder="t.ex. 145" value={price}
              onChange={(e) => setPrice(e.target.value)}
              {...check.field('price')}
              {...(priceError ? { 'aria-invalid': true, 'aria-describedby': 'cm-dish-price-error' } : {})} />
            {priceError && (
              <p id="cm-dish-price-error" className="form-error">Ange 0-10 000 kr, högst två decimaler.</p>
            )}
            {check.errors.price && !priceError && <p {...check.message('price')}>{check.errors.price}</p>}
          </div>

          <fieldset className="cm-fieldset">
            <legend>Allergener</legend>
            <div className="cm-checks">
              {ALLERGENS.map((a) => (
                <label key={a} className="cm-check">
                  <input type="checkbox" checked={allergens.includes(a)} onChange={() => setAllergens((p) => toggle(p, a))} />
                  {ALLERGEN_LABEL[a]}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="cm-fieldset">
            <legend>Kost</legend>
            <div className="cm-checks">
              {DIETARY.map((d) => (
                <label key={d} className="cm-check">
                  <input type="checkbox" checked={dietary.includes(d)} onChange={() => setDietary((p) => toggle(p, d))} />
                  {DIETARY_LABEL[d]}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="toggle-row">
            <span className="toggle-row-label">
              Aktiv
              <InfoTooltip label="Aktiv">Gästerna kan välja rätten i cateringkalkylen.</InfoTooltip>
            </span>
            <button type="button" role="switch" aria-checked={active} aria-label="Aktiv" className="switch"
              onClick={() => setActive((a) => !a)} />
          </div>

          {error && (
            <div className="dish-save-error">
              <ErrorNote text={error} />
            </div>
          )}

          <div className="modal-actions modal-actions--pinned">
            <button type="button" className="btn outline square" onClick={onCancel}>Avbryt</button>
            <button type="submit" className="btn primary square" disabled={busy || (Boolean(dish) && !dirty)}>
              {busy ? 'Sparar…' : error ? 'Spara igen' : dish ? 'Spara ändringar' : 'Lägg till rätt'}
            </button>
          </div>
          </form>
        </div>
      </ModalOverlay>
      {confirmEl}
    </>
  )
}
