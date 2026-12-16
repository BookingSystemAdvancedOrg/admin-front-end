import type { KeyboardEvent } from 'react'
import { Icon } from '../../shared/Icon'

/**
 * Piltangenter i en radiogrupp: nästa eller förra alternativet väljs och får
 * fokus. Används tillsammans med `radioTabIndex` (bara det valda är ett
 * tabbstopp), som en vanlig radiogrupp beter sig.
 */
export function radioGroupKeys(e: KeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)')]
  const at = radios.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  const next = radios[(at + step + radios.length) % radios.length]
  next.focus()
  next.click()
}

/** Tabbstopp i en radiogrupp: det valda alternativet, annars det första. */
export const radioTabIndex = (selected: boolean, anySelected: boolean, index: number) =>
  selected || (!anySelected && index === 0) ? 0 : -1

export type StaffChannel = 'phone' | 'walk_in'

const OPTIONS: { value: StaffChannel; label: string; hint: string; icon: 'phone' | 'users' }[] = [
  { value: 'phone', label: 'Telefon', hint: 'Gästen ringde', icon: 'phone' },
  { value: 'walk_in', label: 'Drop-in', hint: 'Gästen kom in', icon: 'users' },
]

/**
 * Hur gästen bokade, när personalen bokar: telefon eller drop-in. Sparas som
 * bokningens `source` (phone, walk_in) och räknas i Statistik under "Hur
 * gästerna bokar". Två stora knappar mitt i kortet, lätta att träffa i telefonen.
 */
export function ChannelPicker({
  value,
  onChange,
}: {
  value: StaffChannel
  onChange: (next: StaffChannel) => void
}) {
  return (
    <div className="channel-picker" role="radiogroup" aria-label="Typ av bokning" onKeyDown={radioGroupKeys}>
      {OPTIONS.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={radioTabIndex(value === o.value, true, i)}
          aria-label={o.label}
          className={value === o.value ? 'channel-option active' : 'channel-option'}
          onClick={() => onChange(o.value)}
        >
          <Icon name={o.icon} size={22} />
          <span className="channel-option-text">
            <span className="channel-option-label">{o.label}</span>
            <span className="channel-option-hint" aria-hidden="true">{o.hint}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
