import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DishThumb } from './DishThumb'

describe('DishThumb', () => {
  it('shows the photo cropped at the focal point and opens the preview', async () => {
    const onPreview = vi.fn()
    render(<DishThumb name="Toast Skagen" image="https://cdn.example/a.webp" imageFocus={{ x: 20, y: 80 }} onPreview={onPreview} />)
    const thumb = screen.getByRole('button', { name: 'Visa bilden på Toast Skagen' })
    expect(screen.getByRole('img', { name: 'Toast Skagen' })).toHaveStyle({ objectPosition: '20% 80%' })
    await userEvent.setup().click(thumb)
    expect(onPreview).toHaveBeenCalledTimes(1)
  })

  it('shows the placeholder without an image', () => {
    const { container } = render(<DishThumb name="Toast" image={null} imageFocus={null} onPreview={() => {}} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(container.querySelector('.dish-placeholder')).not.toBeNull()
  })

  it('falls back to the placeholder when the image does not load', () => {
    const { container } = render(<DishThumb name="Toast" image="https://cdn.example/broken.webp" imageFocus={null} onPreview={() => {}} />)
    fireEvent.error(screen.getByRole('img'))
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(container.querySelector('.dish-placeholder')).not.toBeNull()
  })
})
