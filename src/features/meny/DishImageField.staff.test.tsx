import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DishImageField } from './DishImageField'

// GET /menu-images/presigned-url är bara ägarens: personal erbjuds ingen uppladdning.
describe('DishImageField for staff', () => {
  it('has no upload button, ignores a dropped file and says who can', () => {
    const onChange = vi.fn()
    render(<DishImageField name="Soppa" initialImage={null} hadStoredKey={false} value={{ file: null, remove: false, focus: { x: 50, y: 50 } }} onChange={onChange} canUpload={false} />)
    expect(screen.queryByRole('button', { name: 'Ladda upp bild' })).toBeNull()
    expect(screen.getByText('Bara ägaren kan lägga till eller byta bild.')).toBeInTheDocument()
    fireEvent.drop(screen.getByTestId('dish-image-drop'), { dataTransfer: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], types: ['Files'] } })
    expect(onChange).not.toHaveBeenCalled()
  })
})
