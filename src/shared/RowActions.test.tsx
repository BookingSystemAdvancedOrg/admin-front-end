import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { placeMenu } from './infoPlace'
import { RowActions } from './RowActions'

function Row({ onRow, onDelete = () => {} }: { onRow?: () => void; onDelete?: () => void }) {
  return (
    <div data-testid="row" onClick={onRow}>
      <RowActions label="Åtgärder" menu="always">
        <button type="button">Redigera</button>
        <button type="button" onClick={onDelete}>Radera</button>
      </RowActions>
    </div>
  )
}
const toggle = () => screen.getByRole('button', { name: 'Åtgärder' })

describe('RowActions', () => {
  it('draws the open list outside the row and never opens the row from it', async () => {
    const user = userEvent.setup()
    const onRow = vi.fn()
    const onDelete = vi.fn()
    render(<Row onRow={onRow} onDelete={onDelete} />)
    await user.click(toggle())
    onRow.mockClear()
    expect(within(screen.getByTestId('row')).queryByRole('button', { name: 'Radera' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Radera' }))
    expect(onDelete).toHaveBeenCalledOnce()
    expect(onRow).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Radera' })).toBeNull()
    expect(toggle()).toHaveFocus()
  })

  it('draws the list in the open dialog when the row is in one', async () => {
    const user = userEvent.setup()
    render(<dialog open data-testid="dialog"><Row /></dialog>)
    await user.click(toggle())
    expect(screen.getByRole('button', { name: 'Radera' }).closest('dialog')).toBe(screen.getByTestId('dialog'))
  })

  it.each([
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ['a press outside', () => fireEvent.pointerDown(document.body)],
    ['scroll', () => fireEvent.scroll(document)],
    ['resize', () => fireEvent(window, new Event('resize'))],
  ])('closes on %s and returns focus to the button', async (_name, act) => {
    const user = userEvent.setup()
    render(<Row />)
    await user.click(toggle())
    expect(screen.getByRole('button', { name: 'Redigera' })).toHaveFocus()
    act()
    expect(screen.queryByRole('button', { name: 'Radera' })).toBeNull()
    expect(toggle()).toHaveFocus()
  })

  it('keeps the buttons in the row by default', () => {
    render(<RowActions label="Åtgärder"><button type="button">Redigera</button></RowActions>)
    expect(screen.getByRole('button', { name: 'Redigera' })).toBeInTheDocument()
  })
})

describe('placeMenu', () => {
  const size = { width: 180, height: 140 }
  const safe = { top: 0, right: 0, bottom: 96, left: 0 }
  it('hangs under the button with the right edges in line', () => {
    expect(placeMenu({ top: 100, bottom: 144, left: 330, right: 374 }, size, 390, 844, safe)).toMatchObject({ top: 152, left: 194, above: false })
  })
  it('opens upwards on the last row, above the bottom bar', () => {
    const at = placeMenu({ top: 690, bottom: 734, left: 330, right: 374 }, size, 390, 844, safe)
    expect(at.above).toBe(true)
    expect(at.top + size.height).toBeLessThanOrEqual(690)
  })
})
