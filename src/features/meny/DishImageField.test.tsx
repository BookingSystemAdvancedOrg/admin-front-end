import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DishImageField } from './DishImageField'
import type { DishImageValue } from './DishImageField'
import { CENTRE } from './imageFocus'
import { dropFile } from '../../test/dropFile'

function Harness({ initialImage, hadStoredKey, focus = CENTRE, spy }: {
  initialImage: string | null
  hadStoredKey: boolean
  focus?: DishImageValue['focus']
  spy: (v: DishImageValue) => void
}) {
  const [value, setValue] = useState<DishImageValue>({ file: null, remove: false, focus })
  return (
    <DishImageField name="Lax" initialImage={initialImage} hadStoredKey={hadStoredKey} value={value}
      onChange={(v) => { spy(v); setValue(v) }} />
  )
}

describe('DishImageField', () => {
  it('picks a file: the preview shows it and the focus starts in the middle', async () => {
    const spy = vi.fn()
    const { container } = render(<Harness initialImage={null} hadStoredKey={false} focus={{ x: 10, y: 10 }} spy={spy} />)
    const file = new File(['x'], 'lax.png', { type: 'image/png' })
    await userEvent.setup().upload(container.querySelector<HTMLInputElement>('input[type=file]')!, file)
    expect(spy).toHaveBeenLastCalledWith({ file, remove: false, focus: CENTRE })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Byt bild' })).toBeInTheDocument())
  })

  it('removes a stored image (remove only when there was a stored key)', async () => {
    const spy = vi.fn()
    render(<Harness initialImage="https://cdn.example/a.webp" hadStoredKey spy={spy} />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ta bort bild' }))
    expect(spy).toHaveBeenLastCalledWith({ file: null, remove: true, focus: CENTRE })
    expect(screen.getByRole('button', { name: 'Ladda upp bild' })).toBeInTheDocument()
  })

  it('removing an image that was never saved does not ask the server to remove one', async () => {
    const spy = vi.fn()
    render(<Harness initialImage="https://cdn.example/a.webp" hadStoredKey={false} spy={spy} />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ta bort bild' }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ remove: false }))
  })

  it('moves the focus with the arrow keys and Återställ puts it back in the middle', async () => {
    const spy = vi.fn()
    const user = userEvent.setup()
    render(<Harness initialImage="https://cdn.example/a.webp" hadStoredKey focus={{ x: 30, y: 60 }} spy={spy} />)
    const reset = screen.getByRole('button', { name: 'Återställ' })
    expect(reset).toBeEnabled()
    await user.click(reset)
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ focus: CENTRE }))
    expect(reset).toBeDisabled()
    screen.getByRole('group', { name: /Bildens fokus/ }).focus()
    await user.keyboard('{ArrowRight}')
    expect(spy.mock.lastCall?.[0].focus).not.toEqual(CENTRE)
  })

  it('opens the large view and tells the popup', async () => {
    const onLightbox = vi.fn()
    render(
      <DishImageField name="Lax" initialImage="https://cdn.example/a.webp" hadStoredKey
        value={{ file: null, remove: false, focus: CENTRE }} onChange={() => {}} onLightboxChange={onLightbox} />,
    )
    const user = userEvent.setup()
    screen.getByRole('group', { name: /Bildens fokus/ }).focus()
    await user.keyboard('{Enter}')
    expect(onLightbox).toHaveBeenLastCalledWith(true)
    await user.keyboard('{Escape}')
    expect(onLightbox).toHaveBeenLastCalledWith(false)
  })
  it('a dropped image takes the same path as a picked one', async () => {
    const spy = vi.fn()
    render(<Harness initialImage={null} hadStoredKey={false} focus={{ x: 10, y: 10 }} spy={spy} />)
    const file = new File(['x'], 'lax.webp', { type: 'image/webp' })
    dropFile(screen.getByTestId('dish-image-drop'), file)
    expect(spy).toHaveBeenLastCalledWith({ file, remove: false, focus: CENTRE })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Byt bild' })).toBeInTheDocument())
  })

  it('a dropped non-image or too large file shows the upload error and changes nothing', () => {
    const spy = vi.fn()
    render(<Harness initialImage={null} hadStoredKey={false} spy={spy} />)
    dropFile(screen.getByTestId('dish-image-drop'), new File(['x'], 'meny.pdf', { type: 'application/pdf' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Den bildtypen går inte. Välj en JPG-, PNG-, WebP- eller AVIF-bild.')
    expect(screen.getByRole('button', { name: 'Ladda upp bild' })).toHaveFocus()
    const big = new File(['x'], 'stor.png', { type: 'image/png' })
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 })
    dropFile(screen.getByTestId('dish-image-drop'), big)
    expect(screen.getByRole('alert')).toHaveTextContent('Bilden är för stor. Välj en bild på högst 10 MB.')
    expect(spy).not.toHaveBeenCalled()
  })

  it('several dropped files: takes the first one the menu image accepts (HEIC then JPG gives the JPG)', async () => {
    const spy = vi.fn()
    render(<Harness initialImage={null} hadStoredKey={false} spy={spy} />)
    const heic = new File(['x'], 'IMG_1.heic', { type: 'image/heic' })
    const jpg = new File(['x'], 'IMG_2.jpg', { type: 'image/jpeg' })
    dropFile(screen.getByTestId('dish-image-drop'), [heic, jpg])
    expect(spy).toHaveBeenLastCalledWith({ file: jpg, remove: false, focus: CENTRE })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Byt bild' })).toBeInTheDocument())
  })
})
