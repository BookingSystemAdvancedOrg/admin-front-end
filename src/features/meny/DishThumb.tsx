import { useState } from 'react'
import { Icon } from '../../shared/Icon'
import { focusPosition } from './imageFocus'
import type { ImageFocus } from './imageFocus'
import './dishThumb.css'

/**
 * Rättens bild med platshållare som reserv (menyn och cateringmenyn). Bild-URL:en
 * byggs från VITE_MENU_IMAGE_BASE_URL + imageKey; pekar basen fel (eller saknas
 * CDN-regeln) svarar CDN:et med HTML och webbläsaren hade visat en trasig
 * ikon - då är platshållaren ärligare, och felet syns i nätverksfliken.
 * Med en bild är den en knapp som visar bilden i stort.
 */
export function DishThumb({
  name,
  image,
  imageFocus,
  onPreview,
}: {
  name: string
  image: string | null
  imageFocus: ImageFocus | null | undefined
  onPreview: () => void
}) {
  const [failed, setFailed] = useState(false)
  if (!image || failed) {
    return (
      <span className="dish-placeholder" aria-hidden="true">
        <Icon name="dish" size={22} />
      </span>
    )
  }
  return (
    <button
      type="button"
      className="dish-thumb"
      aria-label={`Visa bilden på ${name}`}
      title="Visa bilden"
      data-help="meny:visa-bild"
      onClick={onPreview}
    >
      <img
        className="dish-photo"
        src={image}
        alt={name}
        style={{ objectPosition: focusPosition(imageFocus ?? null) }}
        onError={() => setFailed(true)}
      />
    </button>
  )
}
