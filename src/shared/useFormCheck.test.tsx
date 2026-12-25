import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fieldFault, useFormCheck } from './useFormCheck'

function Form({ onSave }: { onSave: () => void }) {
  const [v, setV] = useState({ title: '', seats: '0', mail: 'anna' })
  const check = useFormCheck({
    title: { name: 'titeln', value: v.title },
    seats: { name: 'antalet platser', value: v.seats, kind: 'number', min: 1, max: 200 },
    mail: { name: 'e-posten', value: v.mail, kind: 'email' },
  })
  const row = (key: keyof typeof v, label: string) => (
    <>
      <input aria-label={label} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} {...check.field(key)} />
      {check.errors[key] && <p {...check.message(key)}>{check.errors[key]}</p>}
    </>
  )
  return (
    <form {...check.form(onSave)}>
      {row('title', 'Titel')}
      {row('seats', 'Platser')}
      {row('mail', 'E-post')}
      <button type="submit">Spara</button>
    </form>
  )
}

const TEXTS = ['Fyll i titeln.', 'Skriv 1 till 200.', 'Skriv e-posten så här: namn@exempel.se.']
const shown = () => TEXTS.filter((t) => screen.queryByText(t))
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Spara' }))

describe('useFormCheck', () => {
  it('shows every fault at once, focuses the first and clears them one at a time', () => {
    const onSave = vi.fn()
    render(<Form onSave={onSave} />)
    expect(shown()).toEqual([])
    save()
    expect(onSave).not.toHaveBeenCalled()
    expect(shown()).toEqual(TEXTS)
    const title = screen.getByLabelText('Titel')
    expect(title).toHaveFocus()
    expect(title).toBeInvalid()
    expect(title).toHaveAccessibleDescription('Fyll i titeln.')

    fireEvent.change(title, { target: { value: 'Jul' } })
    expect(shown()).toEqual(TEXTS.slice(1))
    expect(title).not.toHaveAttribute('aria-invalid')
    save()
    expect(screen.getByLabelText('Platser')).toHaveFocus()
    // Samma fel en gång till: tillbaka till fältet.
    screen.getByLabelText('Platser').blur()
    save()
    expect(screen.getByLabelText('Platser')).toHaveFocus()

    fireEvent.change(screen.getByLabelText('Platser'), { target: { value: '40' } })
    fireEvent.change(screen.getByLabelText('E-post'), { target: { value: 'anna@exempel.se' } })
    expect(shown()).toEqual([])
    save()
    expect(onSave).toHaveBeenCalledOnce()
  })

  it('asks for a date by choosing it, and lets optional fields be empty', () => {
    expect(fieldFault({ name: 'datumet', value: '', kind: 'date' })).toBe('Välj datum.')
    expect(fieldFault({ name: 'e-posten', value: '', kind: 'email', required: false })).toBeNull()
    expect(fieldFault({ name: 'priset', value: '12,5', kind: 'number', min: 0 })).toBeNull()
    expect(fieldFault({ name: 'sluttiden', value: '10:00', fault: 'Sluttiden är före starttiden.' })).toBe('Sluttiden är före starttiden.')
  })
})
