import { useState } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DishModal } from './DishModal'
import type { Dish } from './data'
import { dropFile } from '../../test/dropFile'

const CATS = [{ categoryId: 'mains', name: 'Varmrätter' }, { categoryId: 'desserts', name: 'Efterrätter' }]
const DISH: Dish = {
  id: 'd1', name: 'Torskrygg', description: 'Brynt smör', category: 'mains', price: 189, active: true, alcohol: false,
  imageKey: '', image: null, imageFocus: null, availableFrom: null, availableUntil: null, updatedAt: '2026-11-14T10:00:00Z',
}

function modal(latest: Dish | null, onSave = vi.fn().mockResolvedValue(undefined)) {
  return (
    <DishModal title="Redigera rätt" initial={DISH} latest={latest} timeZone="Europe/Stockholm" categories={CATS}
      onSave={onSave} onCancel={vi.fn()} />
  )
}

describe('DishModal while the dish changes somewhere else', () => {
  it('keeps what you typed and shows the other value on the field', async () => {
    const user = userEvent.setup()
    const { rerender } = render(modal(DISH))
    await user.clear(screen.getByLabelText('Pris (kr)'))
    await user.type(screen.getByLabelText('Pris (kr)'), '199')
    // Listan hämtades om: en kollega satte 129 kr på en annan plats.
    rerender(modal({ ...DISH, price: 129, updatedAt: '2026-11-14T10:05:00Z' }))
    expect(screen.getByLabelText('Pris (kr)')).toHaveValue('199')
    expect(screen.getByRole('status')).toHaveTextContent('Ändrades nyss på en annan plats: 129 kr')
    expect(screen.queryByText(/Ladda om/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Använd' }))
    expect(screen.getByLabelText('Pris (kr)')).toHaveValue('129')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows nothing when the change there is the same as yours', async () => {
    const user = userEvent.setup()
    const { rerender } = render(modal(DISH))
    await user.clear(screen.getByLabelText('Namn'))
    await user.type(screen.getByLabelText('Namn'), 'Torsk')
    rerender(modal({ ...DISH, name: 'Torsk' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('DishModal closing by mistake', () => {
  function open(onCancel = vi.fn()) {
    render(
      <DishModal title="Redigera rätt" initial={DISH} latest={DISH} timeZone="Europe/Stockholm" categories={CATS}
        onSave={vi.fn()} onCancel={onCancel} />,
    )
    return onCancel
  }

  it('closes at once on Escape when nothing changed', async () => {
    const user = userEvent.setup()
    const onCancel = open()
    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('asks before throwing away edits on Escape or a tap outside', async () => {
    const user = userEvent.setup()
    const onCancel = open()
    await user.type(screen.getByLabelText('Pris (kr)'), '0')
    await user.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Fortsätt redigera' }))
    expect(screen.getByLabelText('Pris (kr)')).toHaveValue('1890')

    const overlay = document.querySelector('.modal-overlay') as HTMLElement
    fireEvent.pointerDown(overlay)
    expect(onCancel).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Släng' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('DishModal Skickas till', () => {
  it('follows the category, shows the ticket it lands on and takes one tap to change', async () => {
    const user = userEvent.setup()
    render(
      <DishModal title="Lägg till rätt" initial={null} timeZone="Europe/Stockholm" categories={CATS}
        locationId="loc-1" onSave={vi.fn()} onCancel={vi.fn()} />,
    )
    await user.click(screen.getByRole('button', { name: /^Bong/ }))
    const group = await screen.findByRole('radiogroup', { name: 'Skickas till' })
    expect(screen.getByRole('radio', { name: /Som varmrätter \(Kök\)/ })).toHaveAttribute('aria-checked', 'true')
    expect(document.querySelector('.ticket-preview')).toHaveTextContent('Kök · Köket')
    await user.click(screen.getByRole('radio', { name: 'Dryck' }))
    expect(screen.getByRole('radio', { name: 'Dryck' })).toHaveAttribute('aria-checked', 'true')
    expect(document.querySelector('.ticket-preview')).toHaveTextContent('Dryck')
    await user.click(screen.getByRole('radio', { name: 'Ingen bong' }))
    expect(document.querySelector('.ticket-preview')).toHaveTextContent('Ingen bong')
    expect(group).toBeInTheDocument()
  })
})

describe('DishModal Spara follows the changes', () => {
  it('is off while nothing changed, on after a change and off again after changing it back', async () => {
    const user = userEvent.setup()
    render(modal(DISH))
    const save = screen.getByRole('button', { name: 'Spara ändringar' })
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('Namn'), ' med smör')
    expect(save).toBeEnabled()
    await user.clear(screen.getByLabelText('Namn'))
    await user.type(screen.getByLabelText('Namn'), 'Torskrygg')
    expect(save).toBeDisabled()
    // En kryssruta räknas också, och ångras den är det orört igen.
    await user.click(screen.getByRole('checkbox', { name: 'Gluten' }))
    expect(save).toBeEnabled()
    await user.click(screen.getByRole('checkbox', { name: 'Gluten' }))
    expect(save).toBeDisabled()
  })

  it('an image dropped on the image field is saved with the dish (Meny)', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(modal(DISH, onSave))
    const file = new File(['x'], 'torsk.jpg', { type: 'image/jpeg' })
    dropFile(screen.getByTestId('dish-image-drop'), file)
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ imageFile: file }))
  })

  it('keeps the changes and says Spara igen when the save fails', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new Error('nope'))
    render(modal(DISH, onSave))
    await user.clear(screen.getByLabelText('Pris (kr)'))
    await user.type(screen.getByLabelText('Pris (kr)'), '199')
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('button', { name: 'Spara igen' })).toBeEnabled()
    expect(screen.getByLabelText('Pris (kr)')).toHaveValue('199')
  })

  it('a new dish has a filled button that shows every missing field at once', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <DishModal title="Lägg till rätt" initial={null} timeZone="Europe/Stockholm" categories={CATS}
        onSave={onSave} onCancel={vi.fn()} />,
    )
    const add = screen.getByRole('button', { name: 'Lägg till rätt' })
    expect(add).toBeEnabled()
    await user.click(add)
    expect(screen.getByText('Skriv ett namn på rätten.')).toBeInTheDocument()
    expect(screen.getByText('Skriv ett pris.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Namn')).toHaveFocus())
    expect(onSave).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Namn'), 'Pannkakor')
    expect(screen.queryByText('Skriv ett namn på rätten.')).toBeNull()
    await user.type(screen.getByLabelText('Pris (kr)'), '95')
    await user.click(add)
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Pannkakor', price: 95, options: [] }))
  })

  it('an empty option group is dropped on save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(modal(DISH, onSave))
    await user.click(screen.getByRole('button', { name: /^Tillval/ }))
    await user.click(screen.getByRole('button', { name: 'Lägg till tillval' }))
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ options: [] }))
  })

  it('Avbryt asks before throwing away changes', async () => {
    const user = userEvent.setup()
    render(modal(DISH))
    await user.type(screen.getByLabelText('Namn'), ' ny')
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(screen.getByRole('alertdialog', { name: 'Släng ändringarna?' })).toBeInTheDocument()
  })
})

describe('DishModal unfinished times in a closed row', () => {
  it('opens the row and says what is wrong when you press save', async () => {
    const user = userEvent.setup()
    render(modal(DISH))
    const row = screen.getByRole('button', { name: /^Tider/ })
    await user.click(row)
    await user.click(screen.getByRole('radio', { name: 'Till datum' }))
    await user.click(row)
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Tiderna är inte klara.')
  })
})

describe('DishModal pause', () => {
  function open(initial: Dish, onSave = vi.fn().mockResolvedValue(undefined)) {
    render(
      <DishModal title="Redigera rätt" initial={initial} latest={initial} timeZone="Europe/Stockholm" categories={CATS}
        onSave={onSave} onCancel={vi.fn()} />,
    )
    return onSave
  }

  it('shows the pause options only while the switch is off, and saves the choice', async () => {
    const user = userEvent.setup()
    const onSave = open(DISH)
    expect(screen.queryByRole('radiogroup', { name: 'Avaktivera till' })).toBeNull()
    await user.click(screen.getByRole('switch', { name: 'Aktiv' }))
    expect(within(screen.getByRole('radiogroup', { name: 'Avaktivera till' })).getByRole('radio', { name: 'Tills vidare' })).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('radio', { name: 'Hela morgondagen' }))
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ active: false, inactiveUntil: expect.stringMatching(/T0[34]:00:00Z$/) }))
  })

  it('switching on drops the pause from the saved values', async () => {
    const user = userEvent.setup()
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z')
    const onSave = open({ ...DISH, active: false, inactiveUntil: until })
    expect(screen.getByRole('radio', { name: 'Välj datum och tid' })).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('switch', { name: 'Aktiv' }))
    expect(screen.queryByRole('radiogroup', { name: 'Avaktivera till' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ active: true, inactiveUntil: null }))
  })

  it('an untouched pause keeps its stored time and a lapsed one opens as active', async () => {
    const user = userEvent.setup()
    const until = new Date(Date.now() + 3 * 86_400_000 + 7 * 1000).toISOString().replace(/\.\d+Z$/, 'Z')
    const onSave = open({ ...DISH, active: false, inactiveUntil: until })
    await user.type(screen.getByLabelText('Namn'), 'x')
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ active: false, inactiveUntil: until }))
  })

  it('a lapsed pause opens with the switch on', () => {
    open({ ...DISH, active: false, inactiveUntil: '2026-11-01T10:00:00Z' })
    expect(screen.getByRole('switch', { name: 'Aktiv' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('radiogroup', { name: 'Avaktivera till' })).toBeNull()
  })
})

describe('DishModal keyboard focus', () => {
  function Host() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Öppna</button>
        {open && <DishModal title="Redigera rätt" initial={DISH} latest={DISH} timeZone="Europe/Stockholm" categories={CATS}
          onSave={vi.fn()} onCancel={() => setOpen(false)} />}
      </>
    )
  }

  it('moves focus in, keeps Tab inside and gives it back to the opener', async () => {
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'Öppna' }))
    const dialog = screen.getByRole('dialog', { name: 'Redigera rätt' })
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    await user.tab({ shift: true })
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    const last = document.activeElement
    await user.tab()
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    expect(document.activeElement).not.toBe(last)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Öppna' })).toHaveFocus()
  })

  it('gives focus back to the opener after the discard confirm', async () => {
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'Öppna' }))
    await user.type(screen.getByLabelText('Namn'), 'x')
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Släng' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Öppna' })).toHaveFocus()
  })
})
