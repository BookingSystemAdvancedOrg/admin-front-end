import { Icon } from './Icon'
import { useEffect, useState, type MouseEvent } from 'react'
import { useSupport } from './support'
import { BackdropLibrary } from './BackdropLibrary'
import { getLibrary, selectedItem } from './backdropStore'
import {
  hasBackdropImage,
  readGlassBackdrop,
  setGlassBackdrop,
  subscribeGlassBackdrop,
  SWATCHES,
  type GlassBackdrop,
} from './glassBackdrop'

const at = (e: MouseEvent) => (e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined)

type Tab = 'colour' | 'image'

/**
 * Bakgrund bakom glaset, samma i skrivbordsappen och webbläsaren: Färg (med
 * Booqys bakgrund, läget 'clear', som standard) eller Egen bild. Glaset bryter
 * alltid appens egen bakgrund; skrivbordet syns aldrig igenom.
 */
export function BackdropSetting() {
  const [value, setValue] = useState<GlassBackdrop>(readGlassBackdrop)
  const [hasImage, setHasImage] = useState(hasBackdropImage)
  const [lastColour, setLastColour] = useState(value.mode === 'colour' ? value.colour : SWATCHES[0].colour)
  // Booqy-support kan inte ladda upp eller välja egna bilder (servern stänger det): bara färg.
  const support = useSupport() !== null
  const [tab, setTab] = useState<Tab>(value.mode === 'image' && !support ? 'image' : 'colour')

  useEffect(
    () =>
      subscribeGlassBackdrop(() => {
        setValue(readGlassBackdrop())
        setHasImage(hasBackdropImage())
      }),
    [],
  )

  const colour = value.mode === 'colour' ? value.colour : null
  const pick = (c: string, e?: MouseEvent) => {
    setLastColour(c)
    setGlassBackdrop({ mode: 'colour', colour: c }, e ? at(e) : undefined)
  }
  const clear = (e: MouseEvent) => setGlassBackdrop({ mode: 'clear' }, at(e))

  const choose = (next: Tab, e: MouseEvent) => {
    setTab(next)
    if (next === 'image' && (hasImage || (getLibrary().loaded && selectedItem()))) setGlassBackdrop({ mode: 'image' }, at(e))
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'colour', label: 'Färg' },
    ...(support ? [] : [{ id: 'image' as const, label: 'Egen bild' }]),
  ]

  return (
    <div className="backdrop-setting">
      {!support && (
        <div className="backdrop-segment" role="group" aria-label="Bakgrund">
          {tabs.map((t) => (
            <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={(e) => choose(t.id, e)}>
              {t.label}
            </button>
          ))}
        </div>
      )}

      {tab === 'colour' && (
        <div className="backdrop-swatches" role="group" aria-label="Färg bakom glaset">
          <button
            type="button"
            className="backdrop-swatch backdrop-swatch--brand"
            aria-pressed={value.mode === 'clear'}
            aria-label="Booqys bakgrund"
            title="Booqys bakgrund"
            onClick={clear}
          />
          {SWATCHES.map((s) => (
            <button
              key={s.colour}
              type="button"
              className="backdrop-swatch"
              style={{ background: s.colour }}
              aria-pressed={colour === s.colour}
              aria-label={s.name}
              title={s.name}
              onClick={(e) => pick(s.colour, e)}
            />
          ))}
          <label
            className="backdrop-swatch backdrop-swatch--custom"
            title="Egen färg"
            data-selected={colour !== null && !SWATCHES.some((s) => s.colour === colour) ? 'true' : undefined}
            style={colour && !SWATCHES.some((s) => s.colour === colour) ? { background: colour } : undefined}
          >
            <Icon name="plus" size={18} />
            <input type="color" aria-label="Egen färg" value={colour ?? lastColour} onChange={(e) => pick(e.currentTarget.value)} />
          </label>
        </div>
      )}

      {tab === 'image' && !support && <BackdropLibrary />}
    </div>
  )
}
