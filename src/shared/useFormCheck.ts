import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { reducedMotion } from './motion/countUp'

/** Till fältet som är markerat (aria-invalid), annars till felrutan: mitt i bild och med fokus. */
export function goToError(scope: ParentNode): void {
  const field = scope.querySelector<HTMLElement>('[aria-invalid="true"]')
  // Ett fält i ett hopfällt avsnitt går varken att se eller fokusera.
  field?.closest('details')?.setAttribute('open', '')
  const target = field ?? scope.querySelector<HTMLElement>('.error-note, .form-error, [role="alert"]')
  target?.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  field?.focus({ preventScroll: true })
}

export type FieldRule = {
  /** Som det står i meningen "Fyll i {name}.", t.ex. "namnet". */
  name: string
  value: string | number | null | undefined
  kind?: 'text' | 'date' | 'email' | 'number'
  /** false: får vara tomt. */
  required?: boolean
  min?: number
  max?: number
  /** Sidans egen regel ("Sluttiden måste vara efter starttiden."), prövas sist. */
  fault?: string | false | null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Felet i ett fält som svensk text, eller null. */
export function fieldFault({ name, value, kind = 'text', required = true, min, max, fault }: FieldRule): string | null {
  const text = String(value ?? '').trim()
  if (!text) return required ? (kind === 'date' ? 'Välj datum.' : `Fyll i ${name}.`) : fault || null
  if (kind === 'email' && !EMAIL.test(text)) return 'Skriv e-posten så här: namn@exempel.se.'
  if (kind === 'number') {
    const n = Number(text.replace(/\s/g, '').replace(',', '.'))
    if (Number.isNaN(n) || (min !== undefined && n < min) || (max !== undefined && n > max)) {
      if (min !== undefined && max !== undefined) return `Skriv ${min} till ${max}.`
      if (min !== undefined) return `Skriv minst ${min}.`
      if (max !== undefined) return `Skriv högst ${max}.`
      return 'Skriv en siffra.'
    }
  }
  return fault || null
}

/**
 * Kontrollen av ett formulär när man sparar: alla fel på en gång, under sina
 * fält, och det första mitt i bild med fokus. Varje text försvinner när
 * fältet är rättat. Inloggningen har kvar webbläsarens egen kontroll.
 *
 *   const check = useFormCheck({ title: { name: 'titeln', value: title }, ... })
 *   <form {...check.form(save)}>
 *     <input {...check.field('title')} />
 *     {check.errors.title && <p {...check.message('title')}>{check.errors.title}</p>}
 *
 * Ett Field från @booqy/brand får texten som `error={check.errors.title}`.
 */
export function useFormCheck<K extends string>(rules: Record<K, FieldRule>) {
  const id = useId()
  const ref = useRef<HTMLFormElement>(null)
  const [flagged, setFlagged] = useState<K[]>([])
  const [attempt, setAttempt] = useState(0)

  const faults: Partial<Record<K, string>> = {}
  for (const key of Object.keys(rules) as K[]) {
    const text = fieldFault(rules[key])
    if (text) faults[key] = text
  }
  const errors: Partial<Record<K, string>> = {}
  for (const key of flagged) if (faults[key]) errors[key] = faults[key]

  useEffect(() => {
    if (attempt && ref.current) goToError(ref.current)
  }, [attempt])

  return {
    errors,
    form: (save: () => void) => ({
      ref,
      noValidate: true,
      onSubmit: (e: FormEvent) => {
        e.preventDefault()
        const wrong = Object.keys(faults) as K[]
        setFlagged(wrong)
        if (wrong.length) setAttempt((n) => n + 1)
        else save()
      },
    }),
    field: (key: K) => (errors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-${key}` } : {}),
    message: (key: K) => ({ id: `${id}-${key}`, className: 'field-error' }),
  }
}
