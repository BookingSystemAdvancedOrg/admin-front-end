import type { Ref } from 'react'

export const CODE_MISSING = 'Skriv de sex siffrorna från appen.'

/** Siffrorna ur "123 456"; null tills de är sex. */
export function sixDigits(text: string): string | null {
  const digits = text.replace(/\s/g, '')
  return /^\d{6}$/.test(digits) ? digits : null
}

/** Fältet för den sexsiffriga koden ur autentiseringsappen: siffertangenter och telefonens egen ifyllning. */
export function CodeField({
  id,
  label,
  className = 'form-field',
  value,
  onChange,
  invalid,
  autoFocus,
  inputRef,
}: {
  id: string
  label: string
  className?: string
  value: string
  onChange: (value: string) => void
  /** Id på feltexten när koden inte godtogs. */
  invalid?: string
  autoFocus?: boolean
  inputRef?: Ref<HTMLInputElement>
}) {
  return (
    <div className={className}>
      <label htmlFor={id}>{label}</label>
      <input
        ref={inputRef}
        id={id}
        className="code-field"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={7}
        placeholder="123 456"
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid}
      />
    </div>
  )
}
