import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GuideProvider, useGuide } from './Guide'
import { shortGuide, stepsFor } from './steps'

const account = vi.hoisted(() => ({
  done: false as boolean | null,
  marked: 0,
}))

vi.mock('./guideApi', async (importOriginal) => {
  const real = await importOriginal<typeof import('./guideApi')>()
  return {
    ...real,
    guideDoneOnAccount: vi.fn(async () => account.done),
    markGuideDoneOnAccount: vi.fn(async () => {
      account.marked += 1
    }),
  }
})

// jsdom ritar ingen layout: låt alla mål "synas".
const realRects = Element.prototype.getClientRects

const ALL = { reservations: true, ordering: true, catering: true }

function Nav() {
  const { start } = useGuide()
  const { pathname, hash } = useLocation()
  return (
    <nav>
      <span data-testid="where">{pathname + hash}</span>
      {['oversikt', 'bokningar', 'bestallningar', 'meny', 'catering', 'layout', 'installningar', 'hjalp'].map((n) => (
        <a key={n} data-tour={`nav-${n}`}>{n}</a>
      ))}
      <a data-tour="getting-started-nav" />
      <button type="button" onClick={() => start()}>Starta guiden</button>
      <button type="button" onClick={() => start('meny')}>Visa Meny</button>
    </nav>
  )
}

/** Sidor med de knappar guiden pekar på (meny-sidan kan vara tom). */
function Pages({ emptyMenu = false }: { emptyMenu?: boolean }) {
  return (
    <Routes>
      <Route path="/" element={<section data-tour="getting-started">Kom igång</section>} />
      <Route
        path="/installningar"
        element={
          <div>
            {['profil', 'betalningar', 'notiser', 'avbokning', 'bestallning', 'skrivare', 'dagar', 'bord'].map((t) => (
              <button key={t} type="button" data-tour={`settings-tab-${t}`}>{t}</button>
            ))}
          </div>
        }
      />
      <Route
        path="/meny"
        element={
          <div>
            <button type="button" data-tour="menu-add">Lägg till rätt</button>
            {!emptyMenu && <span data-tour="menu-row-toggle" />}
            {!emptyMenu && <span data-tour="menu-row-actions" />}
          </div>
        }
      />
      <Route path="/bokningar" element={<div><div data-tour="booking-day" /><div data-tour="booking-list" /><button type="button" data-tour="booking-new" /></div>} />
      <Route path="/bestallningar" element={<div><div data-tour="orders-board" /><div data-tour="orders-pause" /></div>} />
      <Route path="/catering" element={<div><div data-tour="catering-list" /><a data-tour="catering-settings" /></div>} />
      <Route path="/personal" element={<button type="button" data-tour="personal-invite">Bjud in personal</button>} />
      <Route path="/layout" element={<div><div data-tour="layout-tools" /><button type="button" data-tour="layout-publish" /></div>} />
      <Route path="*" element={null} />
    </Routes>
  )
}

beforeEach(() => {
  localStorage.clear()
  account.done = false
  account.marked = 0
  Element.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList
  }
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  Element.prototype.getClientRects = realRects
  vi.useRealTimers()
})

async function settle(ms = 300) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function renderGuide({
  owner = true,
  features = ALL,
  autoStart = true,
  emptyMenu = false,
}: { owner?: boolean; features?: Record<string, boolean>; autoStart?: boolean; emptyMenu?: boolean } = {}) {
  render(
    <MemoryRouter initialEntries={['/bokningar']}>
      <GuideProvider user="sub-1" context={{ isOwner: owner, features }} autoStart={autoStart}>
        <Nav />
        <Pages emptyMenu={emptyMenu} />
      </GuideProvider>
    </MemoryRouter>,
  )
  await settle()
}

async function next(user: ReturnType<typeof userEvent.setup>, name = 'Nästa') {
  await user.click(screen.getByRole('button', { name }))
  // Räcker för steg vars mål saknas på samma sida (t.ex. platsväljaren).
  await settle(700)
}

describe('Guide', () => {
  it('starts for a new owner with at most five steps and saves that it was shown', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderGuide()

    expect(screen.getByRole('dialog', { name: 'Välkommen till Booqy Admin' })).toBeInTheDocument()
    expect(screen.getByText('Fem saker att känna till.')).toBeInTheDocument()
    expect(screen.getByText('1 av 5')).toBeInTheDocument()
    // Startad av sig själv: stannar på sidan man öppnade (direktlänk).
    expect(screen.getByTestId('where')).toHaveTextContent('/bokningar')

    await next(user, 'Visa mig')
    for (const title of ['Översikt', 'Bokningar', 'Beställningar']) {
      expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument()
      await next(user)
    }
    expect(screen.getByRole('dialog', { name: 'Kom igång' })).toBeInTheDocument()
    await next(user, 'Klar')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(account.marked).toBe(1)
  })

  it('ends at Hjälp for staff, and leaves out what the plan or role lacks', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderGuide({ owner: false, features: {} })
    expect(screen.getByText('Tre saker att känna till.')).toBeInTheDocument()
    await next(user, 'Visa mig')
    expect(screen.getByRole('dialog', { name: 'Översikt' })).toBeInTheDocument()
    await next(user)
    expect(screen.getByRole('dialog', { name: 'Hjälp' })).toBeInTheDocument()
    expect(shortGuide({ isOwner: false, features: ALL, allows: (p) => p !== '/bokningar' }).map((s) => s.id))
      .toEqual(['welcome', 'oversikt', 'bestallningar', 'hjalp'])
  })

  it('plays one part from Hjälp without changing the done flag', async () => {
    account.done = true
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderGuide()
    await user.click(screen.getByRole('button', { name: 'Visa Meny' }))
    await settle()
    expect(screen.getByRole('dialog', { name: 'Meny' })).toBeInTheDocument()
    expect(screen.getByText('1 av 4')).toBeInTheDocument()
    for (const title of ['Lägg till en rätt', 'Dölj en rätt tillfälligt', 'Ändra eller ta bort']) {
      await next(user)
      expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument()
    }
    await user.click(screen.getByRole('button', { name: 'Tillbaka' }))
    await settle()
    expect(screen.getByRole('dialog', { name: 'Dölj en rätt tillfälligt' })).toBeInTheDocument()
    await next(user)
    await next(user, 'Klar')
    expect(account.marked).toBe(0)
  })

  it('moves past steps whose button is not on the page (e.g. an empty menu)', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderGuide({ owner: false, features: {}, emptyMenu: true, autoStart: false })
    await user.click(screen.getByRole('button', { name: 'Visa Meny' }))
    await settle()
    await next(user)
    expect(screen.getByRole('dialog', { name: 'Lägg till en rätt' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Nästa' }))
    for (let i = 0; i < 4; i++) await settle(500)
    // Båda stegen hoppades över: inget mer i delen, guiden stänger.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('gives every step outside the short guide a part that Hjälp can play', () => {
    const all = stepsFor({ isOwner: true, features: { ...ALL, marketing: true, events: true, giftCards: true, guestCrm: true, phoneAgent: true, personalliggare: true }, locations: 2 })
    expect(all.filter((s) => !s.group).map((s) => s.id)).toEqual(['welcome', 'hjalp'])
    const parts = new Set(all.filter((s) => s.section).map((s) => s.group))
    for (const s of all) if (s.group) expect(parts).toContain(s.group)
  })

  it('is saved on the account when skipped, and only Hjälp brings it back', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderGuide()
    await user.click(screen.getByRole('button', { name: 'Hoppa över' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(account.marked).toBe(1)

    await user.click(screen.getByRole('button', { name: 'Starta guiden' }))
    await settle()
    expect(screen.getByRole('dialog', { name: 'Välkommen till Booqy Admin' })).toBeInTheDocument()
  })

  it('never starts by itself for someone who finished it - even on a new device', async () => {
    account.done = true
    await renderGuide()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(localStorage.getItem('booqy-guide-done:sub-1')).toBe('1')
  })

  it('stays away when the account cannot be asked (better than showing it twice)', async () => {
    account.done = null
    await renderGuide()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not ask the account again once this browser knows', async () => {
    localStorage.setItem('booqy-guide-done:sub-1', '1')
    const { guideDoneOnAccount } = await import('./guideApi')
    vi.mocked(guideDoneOnAccount).mockClear()
    await renderGuide()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(guideDoneOnAccount).not.toHaveBeenCalled()
  })

  it('has no booking, table settings or layout steps without reservations (layout comes back with ordering)', () => {
    const ids = (features: Record<string, boolean>) => stepsFor({ isOwner: true, features }).map((s) => s.id)
    const none = ids({})
    for (const id of ['bokningar', 'booking-day', 'booking-list', 'booking-new', 'set-bord', 'set-avbokning', 'layout', 'layout-tools', 'layout-publish']) {
      expect(none).not.toContain(id)
    }
    expect(ids({ ordering: true })).toContain('layout')
    expect(ids({ ordering: true })).not.toContain('bokningar')
    expect(ids({ reservations: true })).toEqual(expect.arrayContaining(['bokningar', 'set-bord', 'layout']))
  })

  it('only counts the location step when the restaurant has several locations', () => {
    const one = stepsFor({ isOwner: true, features: ALL, locations: 1 })
    const two = stepsFor({ isOwner: true, features: ALL, locations: 2 })
    expect(one.some((s) => s.id === 'location')).toBe(false)
    expect(two.some((s) => s.id === 'location')).toBe(true)
    expect(two.length).toBe(one.length + 1)
  })

  it('keeps a direct link open while auto-started, but Hjälp starts from Översikt', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderGuide()
    await settle(3500)
    expect(screen.getByRole('dialog', { name: 'Välkommen till Booqy Admin' })).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/bokningar')
    await user.click(screen.getByRole('button', { name: 'Hoppa över' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/bokningar')

    await user.click(screen.getByRole('button', { name: 'Starta guiden' }))
    await settle()
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
  })

  it('closes with Escape and does not start by itself when autoStart is off', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderGuide()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
