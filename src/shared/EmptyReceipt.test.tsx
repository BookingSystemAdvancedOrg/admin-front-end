import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EmptyReceipt } from './EmptyReceipt'

describe('EmptyReceipt', () => {
  it('shows the label and one action for someone who can edit', () => {
    const onAction = vi.fn()
    render(<EmptyReceipt label="Inga rätter än" action="Lägg till rätt" onAction={onAction} />)
    expect(screen.getByRole('status')).toHaveTextContent('Inga rätter än')
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till rätt' }))
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  it('hides the action when the user cannot edit (no action label)', () => {
    // As MenyPage passes it: action={canEdit ? 'Lägg till rätt' : undefined}
    const canEdit = false
    render(<EmptyReceipt label="Inga rätter än" action={canEdit ? 'Lägg till rätt' : undefined} onAction={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('Inga rätter än')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
