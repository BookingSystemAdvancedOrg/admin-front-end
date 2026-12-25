import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { CategoriesModal } from './CategoriesModal'
import type { Dish, MenuCategoryEntry } from './data'
import { DishModal } from './DishModal'
import { DishRow } from './DishRow'
import { cleanDescription, mergeCategoryRows } from './menuForm'
import { effectiveServing, DINNER, LUNCH } from './serving'

const ZONE = 'Europe/Stockholm'
const CATS: MenuCategoryEntry[] = [
  { categoryId: 'mains', name: 'Lunch', description: 'Dryck ingår', serving: [LUNCH] },
  { categoryId: 'drinks', name: 'Drycker' },
]
const DISH: Dish = {
  id: 'd1', name: 'Buffé', description: '', category: 'mains', price: 135, active: true, alcohol: false,
  imageKey: '', image: null, imageFocus: null, availableFrom: null, availableUntil: null,
}

function open(props: Partial<Parameters<typeof CategoriesModal>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined)
  render(<CategoriesModal categories={CATS} version={1} dishCounts={{}} onSave={onSave} fetchLatest={vi.fn()} onCancel={vi.fn()} {...props} />)
  return { user: userEvent.setup(), onSave: (props.onSave as typeof onSave) ?? onSave }
}
const more = (name: string) => screen.getByRole('button', { name: `${name}, text och tider` })
const save = () => screen.getByRole('button', { name: /^Spara (kategorier|igen)$/ })

describe('effectiveServing', () => {
  it('prefers the dish, then the category, then always', () => {
    expect(effectiveServing([DINNER], [LUNCH])).toEqual([DINNER])
    expect(effectiveServing(null, [LUNCH])).toEqual([LUNCH])
    expect(effectiveServing([], null)).toBeNull()
  })
})

describe('Categories dialog: text and serving times', () => {
  it('is collapsed with a summary on the row', () => {
    open()
    expect(more('Lunch')).toHaveAttribute('aria-expanded', 'false')
    expect(more('Lunch')).toHaveTextContent('Dryck ingår · mån-fre 11-14')
    expect(screen.queryByLabelText('Text under rubriken')).toBeNull()
    expect(save()).toBeDisabled()
  })

  it('saves a new text and times', async () => {
    const { user, onSave } = open()
    await user.click(more('Drycker'))
    await user.type(screen.getByLabelText('Text under rubriken'), '  Fråga   oss ')
    await user.click(screen.getByRole('radio', { name: 'Valda dagar och tider' }))
    expect(save()).toBeDisabled()
    await user.click(more('Drycker'))
    expect(more('Drycker')).toHaveTextContent('Tiderna är inte klara')
    await user.click(more('Drycker'))
    await user.click(screen.getByRole('button', { name: 'Middag' }))
    await user.click(save())
    expect(onSave).toHaveBeenCalledWith(
      [
        { categoryId: 'mains', name: 'Lunch', description: 'Dryck ingår', serving: [LUNCH] },
        { categoryId: 'drinks', name: 'Drycker', description: 'Fråga oss', serving: [DINNER] },
      ],
      1,
    )
  })

  it('sends null to clear', async () => {
    const { user, onSave } = open()
    await user.click(more('Lunch'))
    await user.clear(screen.getByLabelText('Text under rubriken'))
    await user.click(screen.getByRole('radio', { name: 'Alltid' }))
    await user.click(save())
    expect(vi.mocked(onSave).mock.calls[0][0][0]).toEqual({ categoryId: 'mains', name: 'Lunch', description: null, serving: null })
  })

  it('409: keeps your times and takes their text', async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new ApiError(409, 'x', { code: 'stale_categories' })).mockResolvedValue(undefined)
    const fetchLatest = vi.fn().mockResolvedValue({ categories: [{ ...CATS[0], description: 'Kaffe ingår' }, CATS[1]], version: 2 })
    const { user } = open({ onSave, fetchLatest })
    await user.click(more('Lunch'))
    await user.click(screen.getByRole('button', { name: 'Middag' }))
    await user.click(save())
    expect(onSave.mock.calls[1]).toEqual([
      [{ categoryId: 'mains', name: 'Lunch', description: 'Kaffe ingår', serving: [LUNCH, DINNER] }, { categoryId: 'drinks', name: 'Drycker' }],
      2,
    ])
  })

  it('409: the same text changed on both sides stops and shows theirs', async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new ApiError(409, 'x', { code: 'stale_categories' })).mockResolvedValue(undefined)
    const fetchLatest = vi.fn().mockResolvedValue({ categories: [{ ...CATS[0], description: 'Kaffe ingår' }, CATS[1]], version: 2 })
    const { user } = open({ onSave, fetchLatest })
    await user.click(more('Lunch'))
    const text = screen.getByLabelText('Text under rubriken')
    await user.clear(text)
    await user.type(text, 'Sallad ingår')
    await user.click(save())
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('alert')).toHaveTextContent('Välj vad som ska gälla')
    expect(text).toHaveValue('Sallad ingår')
    await user.click(within(screen.getByText('Kaffe ingår', { selector: 'strong' }).closest('.changed-note') as HTMLElement).getByRole('button', { name: 'Använd' }))
    expect(text).toHaveValue('Kaffe ingår')
  })

  it('a refused field opens its row, takes focus and is marked', async () => {
    const onSave = vi.fn().mockRejectedValue(new ApiError(400, 'Kolla texten.', { field: 'description' }))
    const { user } = open({ onSave })
    await user.click(more('Drycker'))
    await user.type(screen.getByLabelText('Text under rubriken'), 'Hej')
    await user.click(more('Drycker'))
    await user.click(save())
    const text = await screen.findByLabelText('Text under rubriken')
    expect(text).toHaveFocus()
    expect(text).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Spara igen' })).toBeEnabled()
  })
})

describe('mergeCategoryRows extras', () => {
  it('keeps a new category with its text and flags times changed on both sides', () => {
    const base = [{ categoryId: 'a', name: 'A' }]
    const { rows, conflicts } = mergeCategoryRows(
      base,
      [{ categoryId: 'a', name: 'A', serving: [LUNCH] }, { name: 'Ny', description: 'x' }],
      [{ categoryId: 'a', name: 'A', serving: [DINNER] }],
    )
    expect(rows).toEqual([{ categoryId: 'a', name: 'A', serving: [LUNCH] }, { name: 'Ny', description: 'x' }])
    expect(conflicts).toEqual([{ categoryId: 'a', field: 'serving', theirs: '' }])
  })
  it('cleans the text', () => {
    expect(cleanDescription(' a\t\n b\u0007 ')).toBe('a b')
  })
})

describe('dish following its category', () => {
  it('names the category hours in the first choice and saves null', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<DishModal title="Redigera rätt" initial={DISH} timeZone={ZONE} categories={CATS} onSave={onSave} onCancel={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /^Tider/ }))
    expect(screen.getByRole('radio', { name: 'Som kategorin mån-fre 11-14' })).toBeChecked()
    expect(screen.queryByRole('radio', { name: 'Alltid' })).toBeNull()
    await user.type(screen.getByLabelText('Namn'), ' ny')
    await user.click(screen.getByRole('button', { name: 'Spara ändringar' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ serving: null }))
  })

  it('shows the category hours and Inte nu in the list', () => {
    const noop = () => undefined
    const row = (serving: Dish['serving']) => (
      <table><tbody>
        <DishRow dish={{ ...DISH, serving }} index={0} now={new Date('2026-12-07T16:00:00Z')} timeZone={ZONE} canEdit busy={false}
          locationId={null} onOpen={noop} onToggle={noop} onDelete={noop} onPreview={noop} categoryServing={[LUNCH]} />
      </tbody></table>
    )
    const { rerender } = render(row(null))
    expect(screen.getByText('mån-fre 11-14')).toBeInTheDocument()
    expect(screen.getByText('Inte nu')).toBeInTheDocument()
    rerender(row([DINNER]))
    expect(screen.getByText('alla dagar 17-22')).toBeInTheDocument()
    expect(screen.getByText('Aktiv')).toBeInTheDocument()
  })
})
