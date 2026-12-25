import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { CategoriesModal } from './CategoriesModal'

const CATS = [
  { categoryId: 'mains', name: 'Varmrätter' },
  { categoryId: 'drinks', name: 'Dryck' },
]
const stale = () => new ApiError(409, 'Någon annan har ändrat kategorierna.', { code: 'stale_categories' })

describe('CategoriesModal', () => {
  it('lays your rename on top of the latest list and saves again by itself (409 stale_categories)', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValueOnce(stale()).mockResolvedValueOnce(undefined)
    // Någon annan döpte om Dryck och lade till Efterrätter under tiden.
    const fetchLatest = vi.fn().mockResolvedValue({
      categories: [...CATS.slice(0, 1), { categoryId: 'drinks', name: 'Drycker' }, { categoryId: 'desserts', name: 'Efterrätter' }],
      version: 4,
    })
    render(<CategoriesModal categories={CATS} version={3} dishCounts={{}} onSave={onSave} fetchLatest={fetchLatest} onCancel={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Varmrätter, text och tider' }))
    const mains = screen.getByLabelText('Namn')
    await user.clear(mains)
    await user.type(mains, 'Huvudrätter')
    await user.click(screen.getByRole('button', { name: 'Spara kategorier' }))
    expect(onSave).toHaveBeenCalledTimes(2)
    expect(onSave.mock.calls[0][1]).toBe(3)
    expect(onSave.mock.calls[1]).toEqual([
      [
        { categoryId: 'mains', name: 'Huvudrätter' },
        { categoryId: 'drinks', name: 'Drycker' },
        { categoryId: 'desserts', name: 'Efterrätter' },
      ],
      4,
    ])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(/Ladda om/)).not.toBeInTheDocument()
  })

  it('stops on a name changed on both sides: keeps yours and shows theirs under the field', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValueOnce(stale()).mockResolvedValueOnce(undefined)
    const fetchLatest = vi.fn().mockResolvedValue({
      categories: [{ categoryId: 'mains', name: 'Huvudrätter' }, CATS[1]],
      version: 4,
    })
    render(<CategoriesModal categories={CATS} version={3} dishCounts={{}} onSave={onSave} fetchLatest={fetchLatest} onCancel={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Varmrätter, text och tider' }))
    const mains = screen.getByLabelText('Namn')
    await user.clear(mains)
    await user.type(mains, 'Varmt')
    await user.click(screen.getByRole('button', { name: 'Spara kategorier' }))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('alert')).toHaveTextContent('Välj namn och spara igen.')
    expect(screen.getByText('Huvudrätter', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByLabelText('Namn')).toHaveValue('Varmt')
    // Spara igen: går mot den senaste versionen.
    await user.click(screen.getByRole('button', { name: 'Spara igen' }))
    expect(onSave.mock.calls[1][1]).toBe(4)
    expect(onSave.mock.calls[1][0][0]).toEqual({ categoryId: 'mains', name: 'Varmt' })
  })

  it('"Använd" takes the other name', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <CategoriesModal categories={CATS} version={3} dishCounts={{}} onSave={vi.fn()} fetchLatest={vi.fn()} onCancel={vi.fn()} />,
    )
    // Listan hämtades om medan dialogen var öppen: Dryck heter nu Drycker.
    rerender(
      <CategoriesModal categories={[CATS[0], { categoryId: 'drinks', name: 'Drycker' }]} version={3} dishCounts={{}}
        onSave={vi.fn()} fetchLatest={vi.fn()} onCancel={vi.fn()} />,
    )
    await user.click(screen.getByRole('button', { name: 'Dryck, text och tider' }))
    expect(screen.getByLabelText('Namn')).toHaveValue('Dryck')
    expect(screen.getByRole('status')).toHaveTextContent('Ändrades nyss på en annan plats: Drycker')
    await user.click(screen.getByRole('button', { name: 'Använd' }))
    expect(screen.getByLabelText('Namn')).toHaveValue('Drycker')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows other save errors as they are', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new ApiError(503, 'Tillfälligt fel.'))
    const fetchLatest = vi.fn()
    render(<CategoriesModal categories={CATS} version={1} dishCounts={{}} onSave={onSave} fetchLatest={fetchLatest} onCancel={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Dryck, text och tider' }))
    await user.type(screen.getByLabelText('Namn'), 'r')
    await user.click(screen.getByRole('button', { name: 'Spara kategorier' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Tillfälligt fel.')
    expect(fetchLatest).not.toHaveBeenCalled()
    // Ändringarna ligger kvar och knappen säger Spara igen.
    expect(screen.getByLabelText('Namn')).toHaveValue('Dryckr')
    expect(screen.getByRole('button', { name: 'Spara igen' })).toBeEnabled()
  })

  it('keeps Spara off until the list changes, and off again after changing it back', async () => {
    const user = userEvent.setup()
    render(<CategoriesModal categories={CATS} version={1} dishCounts={{}} onSave={vi.fn()} fetchLatest={vi.fn()} onCancel={vi.fn()} />)
    const save = screen.getByRole('button', { name: 'Spara kategorier' })
    expect(save).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Flytta Dryck upp' }))
    expect(save).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Flytta Dryck ner' }))
    expect(save).toBeDisabled()
  })
})

describe('CategoriesModal closing by mistake', () => {
  it('closes at once without changes, asks first with them', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    const { unmount } = render(<CategoriesModal categories={CATS} version={1} dishCounts={{}} onSave={vi.fn()} fetchLatest={vi.fn()} onCancel={onCancel} />)
    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
    unmount()

    onCancel.mockClear()
    render(<CategoriesModal categories={CATS} version={1} dishCounts={{}} onSave={vi.fn()} fetchLatest={vi.fn()} onCancel={onCancel} />)
    await user.click(screen.getByRole('button', { name: 'Varmrätter, text och tider' }))
    await user.type(screen.getByLabelText('Namn'), 'x')
    await user.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Släng' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('CategoriesModal saving', () => {
  const ROUTING = {
    stations: [{ stationId: 'kok', name: 'Kök', printerIds: [] }, { stationId: 'bar', name: 'Dryck', printerIds: [] }],
    categories: {}, allergyTicket: true, version: 1,
  }

  it('saves a name left in Ny kategori', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onDone = vi.fn()
    render(<CategoriesModal categories={CATS} version={1} dishCounts={{}} onSave={onSave} onDone={onDone} fetchLatest={vi.fn()} onCancel={vi.fn()} />)
    await user.type(screen.getByLabelText('Ny kategori'), 'Pizzor')
    await user.click(screen.getByRole('button', { name: 'Spara kategorier' }))
    expect(onSave.mock.calls[0][0]).toContainEqual({ name: 'Pizzor' })
    expect(onDone).toHaveBeenCalled()
  })

  it('saves categories first, then the printer; a failed printer save stays with Försök igen', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue({ categories: [{ ...CATS[0], name: 'Varmt' }, CATS[1]], version: 2 })
    const onRoute = vi.fn().mockRejectedValueOnce(new Error('nej')).mockResolvedValue(undefined)
    const onDone = vi.fn()
    render(<CategoriesModal categories={CATS} version={1} dishCounts={{ mains: 4 }} onSave={onSave} onDone={onDone}
      fetchLatest={vi.fn()} onCancel={vi.fn()} routing={ROUTING} onRoute={onRoute} />)
    await user.click(screen.getByRole('button', { name: 'Varmrätter, text och tider' }))
    expect(screen.getByRole('button', { name: 'Flytta 4 rätter först' })).toBeDisabled()
    await user.type(screen.getByLabelText('Namn'), '!')
    await user.click(screen.getByRole('radio', { name: 'Dryck' }))
    expect(onRoute).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Spara kategorier' }))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onRoute).toHaveBeenCalledWith({ mains: 'bar' })
    expect(onDone).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onRoute).toHaveBeenCalledTimes(2)
    expect(onDone).toHaveBeenCalled()
  })
})
