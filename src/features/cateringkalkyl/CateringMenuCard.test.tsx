import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { CateringMenuCard } from './CateringMenuCard'
import { dropFile } from '../../test/dropFile'

const saveCateringDish = vi.fn()
const uploadMenuImage = vi.fn()
const listMenuItems = vi.fn()
const listCateringDishes = vi.fn()
const LAX = { dishId: 'd1', name: 'Laxtallrik', description: 'Ugnsbakad lax', pricePerPortion: 145, allergens: ['fish'],
  dietary: ['gluten_free'], active: true, sort: 0, version: 3,
  imageKey: 'menu-images/t/locations/loc-1/menu/lax.webp', imageFocus: { x: 20, y: 80 } }
const TARTA = { dishId: 'd2', name: 'Chokladtårta', description: '', pricePerPortion: 55, allergens: [],
  dietary: [], active: false, sort: 1, version: 1, imageKey: null }

vi.mock('../catering/cateringApi', async (orig) => ({
  ...(await orig<typeof import('../catering/cateringApi')>()),
  listCateringDishes: (...a: unknown[]) => listCateringDishes(...a),
  listCateringPackages: () => Promise.resolve([]),
  getPublicCateringMenu: () => Promise.resolve({ dishes: [LAX], packages: [] }),
  saveCateringDish: (...a: unknown[]) => saveCateringDish(...a),
  deleteCateringDish: () => Promise.resolve(),
}))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => true,
}))
vi.mock('../meny/menuApi', () => ({
  listMenuItems: (...a: unknown[]) => listMenuItems(...a),
  getPublicMenu: () => Promise.resolve([]),
  uploadMenuImage: (...a: unknown[]) => uploadMenuImage(...a),
  menuImageUrl: (key: string | null | undefined) => (key ? `https://cdn.example/${key}` : null),
}))

beforeEach(() => {
  saveCateringDish.mockReset()
  saveCateringDish.mockImplementation((_l: string, input: object, existing?: { dishId: string; version: number }) =>
    Promise.resolve({ ...input, dishId: existing?.dishId ?? 'd9', version: (existing?.version ?? 0) + 1 }))
  uploadMenuImage.mockReset()
  listMenuItems.mockReset()
  listCateringDishes.mockReset()
  listCateringDishes.mockResolvedValue([LAX, TARTA])
})

async function setup(isOwner = true) {
  const user = userEvent.setup()
  render(<CateringMenuCard locationId="loc-1" isOwner={isOwner} />)
  await screen.findByText('Laxtallrik')
  return user
}

const row = (name: string) => screen.getByText(name).closest('tr')!
const dialog = () => screen.getByRole('dialog', { name: 'Redigera rätt' })

describe('CateringMenuCard', () => {
  it('shows the menu numbers, the description and the photo', async () => {
    await setup()
    expect(screen.getByText('Ugnsbakad lax')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Rätter · 2' })).toBeInTheDocument()
    expect(document.querySelector('.stat-tile')).toBeNull()
    const thumb = screen.getByRole('button', { name: 'Visa bilden på Laxtallrik' })
    expect(within(thumb).getByRole('img')).toHaveAttribute('src', `https://cdn.example/${LAX.imageKey}`)
  })

  it('a row click opens the popup; the switch, the actions and the thumb do not', async () => {
    const user = await setup()
    await user.click(screen.getByRole('switch', { name: 'Laxtallrik aktiv' }))
    await user.click(screen.getByRole('button', { name: 'Visa bilden på Laxtallrik' }))
    await user.click(screen.getByRole('button', { name: 'Stäng bilden' }))
    await user.click(within(row('Laxtallrik')).getAllByRole('button', { name: 'Radera' })[0])
    expect(screen.queryByRole('dialog', { name: 'Redigera rätt' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    await user.click(screen.getByText('Ugnsbakad lax'))
    expect(dialog()).toBeInTheDocument()
  })

  it('opens with Enter on the focused row', async () => {
    const user = await setup()
    row('Chokladtårta').focus()
    await user.keyboard('{Enter}')
    expect(dialog()).toBeInTheDocument()
  })

  it('the thumb opens the large view, cropped at the focal point in the row', async () => {
    const user = await setup()
    const thumb = screen.getByRole('button', { name: 'Visa bilden på Laxtallrik' })
    expect(within(thumb).getByRole('img')).toHaveStyle({ objectPosition: '20% 80%' })
    await user.click(thumb)
    const big = screen.getByRole('dialog', { name: 'Laxtallrik' })
    expect(within(big).getByRole('img')).toHaveAttribute('src', `https://cdn.example/${LAX.imageKey}`)
  })

  it('a save with a new image uploads first, then sends imageKey and imageFocus', async () => {
    uploadMenuImage.mockResolvedValue('menu-images/t/locations/loc-1/menu/new.webp')
    const user = await setup()
    await user.click(screen.getByText('Ugnsbakad lax'))
    const file = new File(['x'], 'lax.png', { type: 'image/png' })
    await user.upload(dialog().querySelector<HTMLInputElement>('input[type=file]')!, file)
    await user.click(within(dialog()).getByRole('button', { name: 'Spara ändringar' }))
    await waitFor(() => expect(saveCateringDish).toHaveBeenCalled())
    expect(uploadMenuImage).toHaveBeenCalledWith('loc-1', file)
    expect(uploadMenuImage.mock.invocationCallOrder[0]).toBeLessThan(saveCateringDish.mock.invocationCallOrder[0])
    // Ett nytt foto börjar i mitten; rätten hade ett fokus, så mitten skickas.
    expect(saveCateringDish).toHaveBeenCalledWith('loc-1', expect.objectContaining({
      imageKey: 'menu-images/t/locations/loc-1/menu/new.webp', imageFocus: { x: 50, y: 50 }, pricePerPortion: 145,
    }), LAX)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Redigera rätt' })).not.toBeInTheDocument())
  })

  it('an image dropped on the popup uploads on save, like a picked one', async () => {
    uploadMenuImage.mockResolvedValue('menu-images/t/locations/loc-1/menu/dropped.webp')
    const user = await setup()
    await user.click(screen.getByText('Ugnsbakad lax'))
    const file = new File(['x'], 'lax.png', { type: 'image/png' })
    dropFile(within(dialog()).getByTestId('dish-image-drop'), file)
    await user.click(within(dialog()).getByRole('button', { name: 'Spara ändringar' }))
    await waitFor(() => expect(saveCateringDish).toHaveBeenCalled())
    expect(uploadMenuImage).toHaveBeenCalledWith('loc-1', file)
    expect(saveCateringDish).toHaveBeenCalledWith('loc-1', expect.objectContaining({
      imageKey: 'menu-images/t/locations/loc-1/menu/dropped.webp',
    }), LAX)
  })

  it('a save without a new image keeps the stored key and focus', async () => {
    const user = await setup()
    await user.click(screen.getByText('Ugnsbakad lax'))
    const price = within(dialog()).getByLabelText('Pris per portion (kr inkl. moms)')
    await user.clear(price)
    await user.type(price, '150')
    await user.click(within(dialog()).getByRole('button', { name: 'Spara ändringar' }))
    await waitFor(() => expect(saveCateringDish).toHaveBeenCalledWith('loc-1', expect.objectContaining({
      pricePerPortion: 150, imageKey: LAX.imageKey, imageFocus: LAX.imageFocus, sort: 0,
    }), LAX))
    expect(uploadMenuImage).not.toHaveBeenCalled()
  })

  it('the switch sends the stored imageKey and the version', async () => {
    const user = await setup()
    await user.click(screen.getByRole('switch', { name: 'Laxtallrik aktiv' }))
    await waitFor(() => expect(saveCateringDish).toHaveBeenCalledWith('loc-1', expect.objectContaining({
      active: false, imageKey: LAX.imageKey, imageFocus: LAX.imageFocus,
    }), expect.objectContaining({ dishId: 'd1', version: 3 })))
  })

  it('Ta bort bild sends null', async () => {
    const user = await setup()
    await user.click(screen.getByText('Ugnsbakad lax'))
    await user.click(within(dialog()).getByRole('button', { name: 'Ta bort bild' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Spara ändringar' }))
    await waitFor(() => expect(saveCateringDish).toHaveBeenCalled())
    const sent = saveCateringDish.mock.calls[0][1]
    expect(sent.imageKey).toBeNull()
    expect(sent).not.toHaveProperty('imageFocus')
  })

  it('Hämta från menyn copies the image and its focus', async () => {
    listMenuItems.mockResolvedValue([
      { menuItemId: 'm1', name: 'Köttbullar', description: 'Lingon', price: 135, category: 'mains', active: true,
        alcohol: false, allergens: ['gluten', 'milk'], imageKey: 'menu-images/t/locations/loc-1/menu/kb.webp',
        imageFocus: { x: 30, y: 40 } },
    ])
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Hämta från menyn' }))
    await user.click(await screen.findByRole('checkbox', { name: /Köttbullar/ }))
    await user.click(screen.getByRole('button', { name: 'Hämta rätten' }))
    await waitFor(() => expect(saveCateringDish).toHaveBeenCalledWith('loc-1', expect.objectContaining({
      name: 'Köttbullar', pricePerPortion: 135, sourceMenuItemId: 'm1', allergens: ['gluten', 'milk'],
      imageKey: 'menu-images/t/locations/loc-1/menu/kb.webp', imageFocus: { x: 30, y: 40 },
    })))
  })

  it('Hämta från menyn shows an error instead of an empty list when the menu fails', async () => {
    listMenuItems.mockRejectedValue(new ApiError(500, 'internal'))
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Hämta från menyn' }))
    const d = await screen.findByRole('dialog', { name: 'Hämta från menyn' })
    expect(await within(d).findByText(/Menyn kunde inte hämtas/)).toBeInTheDocument()
    expect(within(d).queryByText('Inga aktiva rätter.')).not.toBeInTheDocument()
  })

  it('a failed save shows the error in the popup and says Spara igen', async () => {
    saveCateringDish.mockRejectedValue(new ApiError(409, 'changed_retry'))
    const user = await setup()
    await user.click(screen.getByText('Ugnsbakad lax'))
    await user.click(within(dialog()).getByLabelText('Vegetarisk'))
    await user.click(within(dialog()).getByRole('button', { name: 'Spara ändringar' }))
    expect(await within(dialog()).findByText(/Någon annan ändrade menyn nyss/)).toBeInTheDocument()
    expect(within(dialog()).getByRole('button', { name: 'Spara igen' })).toBeEnabled()
    expect(within(dialog()).getByLabelText('Vegetarisk')).toBeChecked()
  })

  it('Spara igen after a conflict sends the latest version and keeps the edit', async () => {
    saveCateringDish.mockRejectedValueOnce(new ApiError(409, 'changed_retry'))
    const user = await setup()
    await user.click(screen.getByText('Ugnsbakad lax'))
    await user.clear(within(dialog()).getByLabelText(/Pris per portion/))
    await user.type(within(dialog()).getByLabelText(/Pris per portion/), '160')
    // En kollega ändrade rätten under tiden: listan har nu version 4 och en ny bild.
    const newer = { ...LAX, version: 4, active: false, imageKey: 'menu-images/t/locations/loc-1/menu/ny.webp' }
    listCateringDishes.mockResolvedValue([newer, TARTA])
    await user.click(within(dialog()).getByRole('button', { name: 'Spara ändringar' }))
    await within(dialog()).findByText(/Någon annan ändrade menyn nyss/)
    expect(saveCateringDish.mock.calls[0][2]).toMatchObject({ version: 3 })
    expect(within(dialog()).getByLabelText(/Pris per portion/)).toHaveValue('160')
    await user.click(within(dialog()).getByRole('button', { name: 'Spara igen' }))
    await waitFor(() => expect(saveCateringDish).toHaveBeenCalledTimes(2))
    const [, sent, existing] = saveCateringDish.mock.calls[1]
    expect(existing).toMatchObject({ dishId: 'd1', version: 4 })
    expect(sent).toMatchObject({ pricePerPortion: 160, imageKey: newer.imageKey })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Redigera rätt' })).not.toBeInTheDocument())
  })

  it('Escape asks before throwing away edits, and closes at once without edits', async () => {
    const user = await setup()
    await user.click(screen.getByText('Ugnsbakad lax'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Redigera rätt' })).not.toBeInTheDocument()
    await user.click(screen.getByText('Ugnsbakad lax'))
    await user.type(within(dialog()).getByLabelText('Namn'), ' XL')
    await user.keyboard('{Escape}')
    expect(dialog()).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Släng' }))
    expect(screen.queryByRole('dialog', { name: 'Redigera rätt' })).not.toBeInTheDocument()
    expect(saveCateringDish).not.toHaveBeenCalled()
  })

  it('read only: rows do not open and there is no switch', async () => {
    const user = await setup(false)
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    await user.click(screen.getByText('Ugnsbakad lax'))
    expect(screen.queryByRole('dialog', { name: 'Redigera rätt' })).not.toBeInTheDocument()
  })
})
