import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { PAGE_LEAVES, TREES, branchVisible, leafVisible, searchLeaves, searchPages } from './settingsTree'
import { SettingsField } from './SettingsTreeView'
import { OPEN_EVENT, setHelpChatEnabled } from '../help/chatState'
import { supportAllowsPath } from '../../shared/support'
import type { Tenant } from '../../shared/tenant'

const all = () => true
const tenant = (role: Tenant['role'], features: Record<string, boolean> = {}) =>
  ({ role, entitlements: { maxLocations: 1, features } }) as unknown as Tenant
const owner = tenant('owner_user', { phoneAgent: true, catering: true, giftCards: true })

describe('search words', () => {
  it.each([
    ['swish', 'Stripe'], ['klarna', 'Stripe'], ['apple pay', 'Stripe'], ['google pay', 'Stripe'],
    ['moms', 'Konton'], ['momssats', 'Konton'],
    ['kvitto', 'Betalkort'], ['betala booqy', 'Betalkort'],
    ['öppetider', 'Öppettider'],
  ])('%s finds %s', (word, label) => {
    expect(searchLeaves(word, all).map((l) => l.label)).toContain(label)
  })

  it.each([
    ['bjud in', 'Bjud in personal'], ['lösenord', 'Personal och inloggningar'], ['telefonassistent', 'Telefonassistent'],
    ['cateringinställningar', 'Cateringinställningar'], ['presentkort', 'Presentkort'],
  ])('%s leads to %s', (word, label) => {
    expect(searchPages(word, owner).map((p) => p.label)).toContain(label)
  })

  it('never leads to a page the plan or the role locks', () => {
    for (const page of PAGE_LEAVES.filter((p) => p.area !== 'personal')) {
      expect(searchPages(page.label, tenant('owner_user')), page.label).toEqual([])
    }
    const staff = { ...owner, role: 'staff_user', access: { areas: [] } } as unknown as Tenant
    for (const page of PAGE_LEAVES) expect(searchPages(page.label, staff), page.label).toEqual([])
    expect(searchLeaves('moms', (b) => branchVisible(b, staff), (l) => leafVisible(l, staff))).toEqual([])
  })

  it('never leads a Booqy support pass to a page it cannot open', () => {
    const support = { ...owner, support: { expiresAt: '2099-01-01T00:00:00Z' } } as unknown as Tenant
    for (const page of PAGE_LEAVES.filter((p) => !supportAllowsPath(p.to))) {
      expect(searchPages(page.label, support).map((p) => p.to), page.label).not.toContain(page.to)
    }
    expect(PAGE_LEAVES.some((p) => !supportAllowsPath(p.to))).toBe(true)
  })

  it('opens page hits, and offers Fråga Booqy with the text when nothing is found', async () => {
    const user = userEvent.setup()
    const onPage = vi.fn()
    const asked = vi.fn()
    const listen = (e: Event) => asked((e as CustomEvent).detail)
    window.addEventListener(OPEN_EVENT, listen)
    setHelpChatEnabled(true)
    render(
      <SettingsField trees={TREES} apples={{}} visible={all} onTree={() => {}} onBranch={() => {}} onLeaf={() => {}}
        onPersonal={() => {}} pages={(q) => searchPages(q, owner)} onPage={onPage} />,
    )
    const box = screen.getByRole('combobox', { name: 'Sök inställning' })
    await user.type(box, 'bjud{Enter}')
    expect(onPage).toHaveBeenCalledWith(expect.objectContaining({ to: '/personal', action: 'invite-staff' }))
    await user.clear(box)
    await user.type(box, 'enhörning')
    expect(screen.getByText(/Inga träffar för/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Fråga Booqy' }))
    expect(asked).toHaveBeenCalledWith('enhörning')
    setHelpChatEnabled(false)
    window.removeEventListener(OPEN_EVENT, listen)
  })
})
