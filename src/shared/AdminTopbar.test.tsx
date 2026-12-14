import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AdminTopbar } from './AdminTopbar'

const summary = vi.hoisted(() => ({ value: null as { name: string; address: string } | null }))
vi.mock('./location', () => ({ useLocationSummary: () => summary.value }))

describe('AdminTopbar tools', () => {
  it('has Hjälp, the click sound and the theme toggle next to each other on every page', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <AdminTopbar title="Bokningar" subtitle="Sole" actions={<button type="button">Ny bokning</button>} />
      </MemoryRouter>,
    )
    const group = screen.getByRole('group', { name: 'Hjälp, ljud och utseende' })
    expect(screen.getByRole('link', { name: 'Hjälp' })).toHaveAttribute('href', '/hjalp')
    const sound = screen.getByRole('button', { name: 'Klickljud' })
    const theme = screen.getByRole('button', { name: /läge, byt till/ })
    expect(group).toContainElement(sound)
    expect(group).toContainElement(theme)

    const pressed = sound.getAttribute('aria-pressed')
    await user.click(sound)
    expect(sound.getAttribute('aria-pressed')).not.toBe(pressed)

    const before = document.documentElement.dataset.theme
    await user.click(theme)
    const after = document.documentElement.dataset.theme
    expect(after).not.toBe(before)
    expect(localStorage.getItem('booqy-theme')).toBe(after)
  })

  it('shows the location without a dangling separator when the address is missing', () => {
    summary.value = { name: 'Demo', address: '' }
    const { unmount } = render(
      <MemoryRouter>
        <AdminTopbar title="Bokningar" />
      </MemoryRouter>,
    )
    expect(screen.getByText('Demo', { selector: 'p' }).textContent).toBe('Demo')
    unmount()

    summary.value = { name: 'Demo', address: 'Storgatan 1' }
    render(
      <MemoryRouter>
        <AdminTopbar title="Bokningar" />
      </MemoryRouter>,
    )
    expect(screen.getByText('Demo · Storgatan 1')).toBeInTheDocument()
    summary.value = null
  })

  it('marks an explicit subtitle to stay on phones; the default location line does not', () => {
    summary.value = { name: 'Demo', address: 'Storgatan 1' }
    const { unmount } = render(
      <MemoryRouter>
        <AdminTopbar title="Catering" subtitle="2 väntar på dig" />
      </MemoryRouter>,
    )
    expect(screen.getByText('2 väntar på dig')).toHaveClass('admin-topbar-sub--keep')
    unmount()
    render(
      <MemoryRouter>
        <AdminTopbar title="Översikt" />
      </MemoryRouter>,
    )
    expect(screen.getByText('Demo · Storgatan 1')).not.toHaveClass('admin-topbar-sub--keep')
    summary.value = null
  })
})

describe('phone header CSS (ds.css)', () => {
  const css = readFileSync(resolve(__dirname, 'ds.css'), 'utf8')
  const phone = css.slice(css.indexOf('/* --- Telefonens huvud'), css.indexOf('/* --- Etiketter i meningsform'))

  it('makes only outline buttons with an icon icon-only (a text-only button keeps its label)', () => {
    const rules = phone.split('}').filter((r) => /font-size:\s*0\b/.test(r))
    expect(rules.length).toBeGreaterThan(0)
    for (const r of rules) expect(r).toMatch(/\.btn\.outline:has\(svg\)/)
  })

  it('never hides an explicit subtitle or the date, and never truncates the page name to one line', () => {
    expect(phone).toMatch(/p:not\(\.admin-topbar-sub--keep\)/)
    const hidden = phone.split('}').filter((r) => /display:\s*none/.test(r)).join('}')
    expect(hidden).not.toMatch(/admin-topbar-date/)
    const h1 = phone.split('}').find((r) => /admin-topbar-titles h1\s*\{/.test(r)) ?? ''
    expect(h1).not.toMatch(/white-space:\s*nowrap/)
    expect(h1).toMatch(/line-clamp:\s*2/)
  })
})

