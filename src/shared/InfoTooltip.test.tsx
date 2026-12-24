import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { InfoTooltip } from './InfoTooltip'
import { infoMaxWidth, placeInfo } from './infoPlace'

const at = (left: number, top: number) => ({ left, top, right: left + 22, bottom: top + 22 })
const NOTCH = { top: 0, right: 59, bottom: 21, left: 59 }

describe('placeInfo', () => {
  it('sits under the i, centred on it', () => {
    expect(placeInfo(at(500, 100), { width: 300, height: 80 }, 1440, 900)).toMatchObject({ top: 130, left: 361, above: false })
  })

  it('stays inside a phone at both edges', () => {
    expect(placeInfo(at(4, 100), { width: 320, height: 80 }, 375, 667).left).toBe(8)
    expect(placeInfo(at(345, 100), { width: 320, height: 80 }, 375, 667).left).toBe(375 - 8 - 320)
    expect(infoMaxWidth(320)).toBe(304)
  })

  it('opens above when there is no room below', () => {
    const p = placeInfo(at(100, 600), { width: 300, height: 120 }, 375, 667)
    expect(p).toMatchObject({ above: true, top: 600 - 8 - 120 })
  })

  it('a long text on a phone lying down gets a lower box, clear of the notch', () => {
    const p = placeInfo(at(10, 150), { width: 320, height: 500 }, 852, 393, NOTCH)
    expect(p.left).toBe(59 + 8)
    expect(p.top).toBeGreaterThanOrEqual(8)
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(393 - 21 - 8)
  })
})

describe('InfoTooltip', () => {
  it('draws its box outside the card, so the card cannot cut it off', async () => {
    const card = vi.fn()
    render(
      <div data-testid="card" onClick={card}>
        <InfoTooltip label="Gäster idag">Antal personer</InfoTooltip>
      </div>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Förklaring: Gäster idag' }))
    const box = screen.getByRole('dialog', { name: 'Gäster idag' })
    expect(screen.getByTestId('card')).not.toContainElement(box)
    expect(screen.getByRole('button', { name: 'Förklaring: Gäster idag' })).toHaveAccessibleDescription('Antal personer')
    card.mockClear()
    await userEvent.click(within(box).getByText('Antal personer'))
    expect(card).not.toHaveBeenCalled()
    expect(box).toBeInTheDocument()
  })

  it('draws inside an open <dialog>, where the rest of the page is inert', async () => {
    render(
      <dialog open aria-label="Ruta">
        <InfoTooltip label="Pris">Per person</InfoTooltip>
      </dialog>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Förklaring: Pris' }))
    expect(screen.getByRole('dialog', { name: 'Ruta' })).toContainElement(screen.getByRole('dialog', { name: 'Pris' }))
  })

  it('closes on X, a second press and a press outside; opening another closes the first', async () => {
    render(
      <>
        <InfoTooltip label="A">Text A</InfoTooltip>
        <InfoTooltip label="B">Text B</InfoTooltip>
        <p>Utanför</p>
      </>,
    )
    const a = screen.getByRole('button', { name: 'Förklaring: A' })
    await userEvent.click(a)
    await userEvent.click(screen.getByRole('button', { name: 'Stäng' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(a).toHaveFocus()
    await userEvent.click(a)
    await userEvent.click(a)
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(a)
    await userEvent.click(screen.getByRole('button', { name: 'Förklaring: B' }))
    expect(screen.queryByRole('dialog', { name: 'A' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'B' })).toBeInTheDocument()
    await userEvent.click(screen.getByText('Utanför'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keyboard: Tab reaches the X and comes back; Escape closes only the box', async () => {
    const outer = vi.fn()
    window.addEventListener('keydown', outer)
    render(<InfoTooltip label="A">Text A</InfoTooltip>)
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Stäng' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Förklaring: A' })).toHaveFocus()
    outer.mockClear()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(outer).not.toHaveBeenCalled()
    window.removeEventListener('keydown', outer)
  })
})
