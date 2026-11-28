import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DishImageField } from './DishImageField'
import type { DishImageValue } from './DishImageField'
import { CENTRE } from './imageFocus'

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
})
