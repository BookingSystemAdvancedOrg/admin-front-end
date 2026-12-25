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

  it('keeps the tools apart from the page buttons, and draws no empty button row', () => {
    const { container, unmount } = render(
      <MemoryRouter>
        <AdminTopbar title="Bokningar" subtitle="Sole" actions={<button type="button">Ny bokning</button>} />
      </MemoryRouter>,
    )
    const tools = container.querySelector('.admin-topbar-tools')!
    const actions = container.querySelector('.admin-topbar-actions')!
    expect(tools).toContainElement(screen.getByRole('group', { name: 'Hjälp, ljud och utseende' }))
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Ny bokning' }))
    expect(actions.contains(tools) || tools.contains(actions)).toBe(false)
    unmount()
    const bare = render(
      <MemoryRouter>
        <AdminTopbar title="Kunder" subtitle="Sole" />
      </MemoryRouter>,
    )
    expect(bare.container.querySelector('.admin-topbar-tools')).not.toBeNull()
    expect(bare.container.querySelector('.admin-topbar-actions')).toBeNull()
  })

  it('never breaks the line inside the postcode', () => {
    summary.value = { name: 'Demo', address: 'Storgatan 1, 118 46 Stockholm' }
    const { container } = render(
      <MemoryRouter>
        <AdminTopbar title="Kunder" />
      </MemoryRouter>,
    )
    expect(container.querySelector('.admin-topbar-titles p')?.textContent).toBe('Demo · Storgatan 1, 118\u00a046 Stockholm')
    summary.value = null
  })
})

describe('tablet header CSS (ds.css)', () => {
  const css = readFileSync(resolve(__dirname, 'ds.css'), 'utf8')
  const from = css.indexOf('@media (min-width: 601px) and (max-width: 1100px) {\n  .admin-right > .admin-topbar {')
  const tablet = css.slice(from, css.indexOf('\n}\n', from))
  const rule = (sel: string) => tablet.split('}').find((r) => r.split('{')[0].includes(sel)) ?? ''

  it('puts the tools beside the title and the page buttons on one row below', () => {
    expect(from).toBeGreaterThan(-1)
    expect(rule('.admin-topbar-titles h1')).toMatch(/grid-area:\s*1 \/ 1;/)
    expect(rule('.admin-topbar-tools')).toMatch(/grid-area:\s*1 \/ 2;/)
    expect(rule('.admin-topbar-actions')).toMatch(/grid-area:\s*3 \/ 1/)
  })

  it('shows the tools as 44 px icons and keeps their names for screen readers', () => {
    expect(rule('.palette-trigger')).toMatch(/width:\s*44px;\s*height:\s*44px/)
    const text = rule('.palette-trigger-text')
    expect(text).toMatch(/clip-path:\s*inset\(50%\)/)
    expect(text).not.toMatch(/display:\s*none/)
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

