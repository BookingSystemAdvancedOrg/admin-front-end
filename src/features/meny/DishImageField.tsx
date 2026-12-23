import { useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { Icon } from '../../shared/Icon'
import { ErrorNote } from '../../shared/ErrorNote'
import { useFileDrop } from '../../shared/fileDrop'
import { FileDropHint } from '../../shared/FileDropHint'
import { menuImageFileError } from './menuImageFile'
import { ImageLightbox } from '../../shared/ImageLightbox'
import { FocusFrame } from './FocusFrame'
import { CENTRE, focusPosition, isCentre } from './imageFocus'
import type { ImageFocus } from './imageFocus'
import './dishThumb.css'
import './dishImageField.css'

/** Bland flera släppta filer: den första som menybilden godtar. */
const acceptsMenuImage = (file: File) => menuImageFileError(file) === null

export interface DishImageValue {
  /** Nyvald fil att ladda upp när rätten sparas, eller null när bilden inte bytts. */
  file: File | null
  /** Sant när den sparade bilden ska tas bort. */
  remove: boolean
  /** Vilken del av bilden som syns i beskurna ramar; CENTRE = mitten. */
  focus: ImageFocus
}

/**
 * Bildfältet i rättens popup (menyn och cateringmenyn): förhandsvisning med
 * fokuspunkt (dra), Byt/Ladda upp bild (eller släpp en bild på rutan), Ta
 * bort bild och Återställ, och bilden i stort. Förhandsvisningen av en ny fil är en lokal data-URL; själva
 * uppladdningen gör sidan (uploadMenuImage) när rätten sparas.
 */
export function DishImageField({
  name,
  initialImage,
  hadStoredKey,
  value,
  onChange,
  onLightboxChange,
  canUpload = true,
}: {
  /** Rättens namn, för bildens alt-text. */
  name: string
  /** Den sparade bildens visningsbara URL, eller null. */
  initialImage: string | null
  /** Har rätten en sparad bildnyckel? Bara då betyder Ta bort bild något för servern. */
  hadStoredKey: boolean
  value: DishImageValue
  onChange: (next: DishImageValue) => void
  /** Bilden i stort öppnas eller stängs (Escape stänger då bara den). */
  onLightboxChange?: (open: boolean) => void
  /** Uppladdningen är bara ägarens (GET /menu-images/presigned-url): erbjud den inte till personal. */
  canUpload?: boolean
}) {
  // Förhandsvisning: befintlig CDN-bild eller data-URL för nyvald fil.
  const [preview, setPreview] = useState<string | null>(initialImage)
  const [zoomed, setZoomedState] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const pickRef = useRef<HTMLButtonElement>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const alt = name.trim() || 'Rättens bild'

  function setZoomed(open: boolean) {
    setZoomedState(open)
    onLightboxChange?.(open)
  }

  /** En vald eller släppt fil: samma kontroll och förhandsvisning för båda. */
  function takeFile(file: File) {
    if (!canUpload) return
    const problem = menuImageFileError(file)
    setFileError(problem)
    if (problem) {
      // tillbaka till knappen, så att nästa försök är ett tryck bort
      pickRef.current?.focus()
      return
    }
    // ett nytt foto börjar i mitten
    onChange({ file, remove: false, focus: CENTRE })
    const reader = new FileReader()
    reader.onload = () => setPreview(String(reader.result))
    reader.readAsDataURL(file)
  }

  const drop = useFileDrop({ onFile: takeFile, accepts: acceptsMenuImage })

  function onPickImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // så att samma fil kan väljas igen efter ett byte
    e.target.value = ''
    if (file) takeFile(file)
  }

  return (
    <div className="form-field">
      <label>Bild (frivilligt)</label>
      <div className={drop.className('dish-upload')} {...drop.handlers} data-testid="dish-image-drop">
        <FileDropHint show={canUpload && drop.dragging} />
        {preview ? (
          <FocusFrame
            src={preview}
            alt={alt}
            focus={value.focus}
            onChange={(focus) => onChange({ ...value, focus })}
            onOpen={() => setZoomed(true)}
          />
        ) : (
          <span className="dish-placeholder large" aria-hidden="true">
            <Icon name="dish" size={30} />
          </span>
        )}
        <div className="dish-upload-actions">
          <div className="dish-upload-buttons">
            {canUpload && (
              <button
                ref={pickRef}
                type="button"
                className="btn outline square"
                data-help="meny:byt-bild"
                onClick={() => fileRef.current?.click()}
              >
                {preview ? 'Byt bild' : 'Ladda upp bild'}
              </button>
            )}
            {preview && (
              <button
                type="button"
                className="btn outline square"
                onClick={() => {
                  setFileError(null)
                  setPreview(null)
                  onChange({ file: null, remove: hadStoredKey, focus: CENTRE })
                }}
              >
                Ta bort bild
              </button>
            )}
            {preview && (
              <button
                type="button"
                className="btn outline square"
                data-help="meny:aterstall-bildfokus"
                disabled={isCentre(value.focus)}
                onClick={() => onChange({ ...value, focus: CENTRE })}
              >
                Återställ
              </button>
            )}
          </div>
          {!canUpload && <p className="cell-muted">Bara ägaren kan lägga till eller byta bild.</p>}
          {preview && (
            <div className="dish-focus-help">
              <img
                className="dish-focus-plate"
                src={preview}
                alt=""
                aria-hidden="true"
                draggable={false}
                style={{ objectPosition: focusPosition(value.focus) }}
              />
              <p className="dish-focus-hint">
                Dra för att välja utsnitt.
              </p>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/avif,image/jpeg,image/png,image/webp"
            hidden
            onChange={onPickImage}
          />
        </div>
      </div>
      <ErrorNote text={fileError} />
      {zoomed && preview && (
        <ImageLightbox src={preview} alt={alt} onClose={() => setZoomed(false)} />
      )}
    </div>
  )
}
