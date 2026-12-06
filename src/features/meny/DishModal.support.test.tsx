import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DishModal } from './DishModal'
import type { Dish } from './data'

let support = true
vi.mock('../../shared/support', async (orig) => ({
  ...(await orig<typeof import('../../shared/support')>()),
  useSupport: () => (support ? { name: 'Sara', expiresAt: null } : null),
}))
vi.mock('../../shared/slots', () => ({ Slot: ({ id }: { id: string }) => <div data-testid={id} /> }))

const DISH: Dish = {
  id: 'd1', name: 'Torskrygg', description: '', category: 'mains', price: 189, active: true, alcohol: false,
  imageKey: '', image: null, imageFocus: null, availableFrom: null, availableUntil: null, updatedAt: '2026-11-14T10:00:00Z',
}
const modal = () => (
  <DishModal title="Redigera rätt" initial={DISH} latest={DISH} timeZone="Europe/Stockholm" locationId="loc-1"
    categories={[{ categoryId: 'mains', name: 'Varmrätter' }]} onSave={vi.fn()} onCancel={vi.fn()} />
)

describe('DishModal som Booqy-support', () => {
  it('keeps the list price but hides the cost and margin slot', () => {
    support = true
    const { unmount } = render(modal())
    expect(screen.getByLabelText('Pris (kr)')).toHaveValue('189')
    expect(screen.queryByTestId('meny.dish.cost')).not.toBeInTheDocument()
    unmount()
    support = false
    render(modal())
    expect(screen.getByTestId('meny.dish.cost')).toBeInTheDocument()
  })
})
