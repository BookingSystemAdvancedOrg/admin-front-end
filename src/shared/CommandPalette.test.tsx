import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CommandPalette, PaletteTrigger } from './CommandPalette'
import type { PaletteItem } from './CommandPalette'
import { CtaButton } from './CtaButton'

function setup() {
  const go = vi.fn()
  const items = (): PaletteItem[] => [
    { id: 'a', group: 'Åtgärder', label: 'Ny bokning', icon: 'plus', run: () => go('ny') },
    { id: 'n1', group: 'Gå till', label: 'Översikt', icon: 'home', run: () => go('/') },
    { id: 'n2', group: 'Gå till', label: 'Statistik', icon: 'chart', run: () => go('/statistik') },
    { id: 'r', group: 'Senaste', label: 'Meny', icon: 'book', run: () => go('/meny') },
  ]
  render(
    <>
      <PaletteTrigger />
      <CommandPalette items={items} />
    </>,
  )
  return go
}

describe('CommandPalette', () => {
  it('opens on Ctrl+K with the input focused and grouped results', () => {
    setup()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('combobox')
    expect(document.activeElement).toBe(input)
    expect(screen.getByRole('group', { name: 'Åtgärder' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Gå till' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Senaste' })).toBeInTheDocument()
  })

  it('filters without accents and runs the chosen item with arrows and Enter', () => {
    const go = setup()
    fireEvent.click(screen.getByRole('button', { name: /Sök/ }))
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'oversikt' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Översikt'])
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    // Tomt fält: Senaste, Åtgärder, Gå till.
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Meny', 'Ny bokning', 'Översikt', 'Statistik'])
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getAllByRole('option')[3]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(go).toHaveBeenCalledWith('/statistik')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('finds a booking from two characters, shows loading and errors, and offers the guest register last', async () => {
    const open = vi.fn()
    const search = vi.fn()
    const load = vi.fn<() => Promise<PaletteItem[]>>()
    load.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([
      { id: 'b1', group: 'Bokningar idag', label: 'Margareta Lindqvist', hint: '18:30 · 4 pers · Bord 7', icon: 'calendar', match: (q) => 'margareta'.startsWith(q), run: open },
    ])
    render(<CommandPalette items={() => []} bookings={load} onGuestSearch={search} />)
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('combobox', {})
    fireEvent.change(input, { target: { value: 'marg' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('option', { name: /Margareta Lindqvist/ })).toHaveTextContent('18:30 · 4 pers · Bord 7')
    expect(screen.getAllByRole('option').at(-1)).toHaveTextContent('Sök ”marg” bland kunder')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(open).toHaveBeenCalled()
  })

  it('keeps the row moved to when today\'s bookings arrive after it', async () => {
    const go = vi.fn()
    let arrive: (items: PaletteItem[]) => void = () => undefined
    const load = () => new Promise<PaletteItem[]>((resolve) => (arrive = resolve))
    const items = (): PaletteItem[] => [
      { id: 'a', group: 'Åtgärder', label: 'Annons', icon: 'plus', run: () => go('a') },
      { id: 'b', group: 'Åtgärder', label: 'Analys', icon: 'plus', run: () => go('b') },
    ]
    render(<CommandPalette items={items} bookings={load} />)
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'an' } })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await act(async () => arrive([{ id: 'g', group: 'Bokningar idag', label: 'Anna', icon: 'calendar', match: () => true, run: () => go('g') }]))
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(go).toHaveBeenCalledWith('b')
  })

  it('closes on Esc', () => {
    setup()
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    act(() => {
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('CtaButton', () => {
  it('is named by its label only; the win phrase is decoration', () => {
    render(<CtaButton label="Spara ändringar" win="Klart!" />)
    expect(screen.getByRole('button', { name: 'Spara ändringar' })).toHaveClass('btn', 'primary', 'cta')
  })
})
