import { CODE_LENGTH } from './api'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

/**
 * Sifferknappar och sex punkter för den personliga koden. Bara visning: den som
 * äger tillståndet (CodeCheckIn) tar emot siffrorna. Siffrorna visas aldrig,
 * bara punkterna, så ingen bredvid kan läsa koden.
 * Rutnät 3 x 4, knappar på minst 44 px (64 px och uppåt på surfplatta).
 */
export function CodeKeypad({
  length,
  disabled = false,
  shake = false,
  onDigit,
  onBackspace,
}: {
  /** Antal siffror inslagna hittills. */
  length: number
  disabled?: boolean
  shake?: boolean
  onDigit: (d: string) => void
  onBackspace: () => void
}) {
  return (
    <div className="pl-keypad">
      <div
        className={`pl-dots${shake ? ' pl-dots--shake' : ''}`}
        role="img"
        aria-label={`Kod: ${length} av ${CODE_LENGTH} siffror`}
      >
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <span key={i} className={`pl-dot${i < length ? ' pl-dot--on' : ''}`} aria-hidden="true" />
        ))}
      </div>
      <div className="pl-keys" role="group" aria-label="Siffror">
        {KEYS.map((k) => (
          <button key={k} type="button" className="pl-key" disabled={disabled} onClick={() => onDigit(k)}>{k}</button>
        ))}
        <span aria-hidden="true" />
        <button type="button" className="pl-key" disabled={disabled} onClick={() => onDigit('0')}>0</button>
        <button type="button" className="pl-key pl-key--back" disabled={disabled || length === 0} onClick={onBackspace} aria-label="Radera sista siffran">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z" />
            <path d="m13 10 4 4m0-4-4 4" />
          </svg>
        </button>
      </div>
    </div>
  )
}
