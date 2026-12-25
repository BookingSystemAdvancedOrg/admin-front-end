import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPwa } from '../../shared/pwa'
import { NAV_FOOTER, navVisible } from '../../shared/nav'
import { INSTALL_KNOWN_KEY, INSTALL_LATER_KEY } from '../../shared/storageRegistry'
import { actionAllowed, entryVisible, KB, viewOf } from '../help/kb'
import { DesktopAppCard } from '../installningar/DesktopAppCard'
import { branchVisible } from '../installningar/settingsTree'
import { CHOICES, detectPhone, stepsFor, usePhoneAppSync } from './install'
import { InstallCard } from './InstallGuide'

const api = vi.hoisted(() => ({ configured: true, fetch: vi.fn() }))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => api.configured,
  apiFetch: api.fetch,
}))

const iphone = (tail: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${tail}`
const safari = (v: string) => iphone(`Version/${v} Mobile/15E148 Safari/604.1`)
const ipad = (v: string) => `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Safari/605.1.15`
const droid = (tail: string) => `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) ${tail}`
const CHROME = droid('Chrome/150.0.0.0 Mobile Safari/537.36')
const platformOf = (ua: string) => (ua.includes('Macintosh') ? 'MacIntel' : ua.includes('iPhone') ? 'iPhone' : 'Linux armv8l')

function as(ua: string, { standalone = false, touch = 5 } = {}) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platformOf(ua))
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true })
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: standalone && q.includes('standalone'), media: q, addEventListener() {}, removeEventListener() {} }))
}

let user = 0
/** Skalet och Översikt: en ny användare per test (kontots svar minns per användare). */
function Shell({ id }: { id: string }) {
  usePhoneAppSync(id)
  return <InstallCard />
}
const open = (path = '/') => {
  user += 1
  return render(<MemoryRouter initialEntries={[path]}><Shell id={`user-${user}`} /></MemoryRouter>)
}
const card = () => screen.queryByRole('heading', { name: 'Lägg Booqy på hemskärmen' })
/** Ger kontots svar tid att komma, så att "syns inte" inte bara är "syns inte än". */
const settled = async () => {
  await waitFor(() => expect(api.fetch).toHaveBeenCalled())
  await act(async () => {
    await Promise.resolve()
  })
}
const installItem = NAV_FOOTER.find((n) => n.label === 'Installera appen')!

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  api.configured = true
  api.fetch.mockReset().mockResolvedValue({ completed: true, completedAt: null })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, 'maxTouchPoints')
  Reflect.deleteProperty(navigator, 'getInstalledRelatedApps')
})

describe('each phone and browser gets its own steps', () => {
  const stepsOf = (ua: string, referrer = '') => {
    const phone = detectPhone({ userAgent: ua, platform: platformOf(ua), maxTouchPoints: 5 }, referrer)!
    return { phone, steps: stepsFor(phone) }
  }

  it.each([
    ['iPhone Safari 27', safari('27.0'), 'Tryck på **sidmenyknappen** vid adressen.', 'bottom-left', 5],
    ['iPhone Safari 26', safari('26.0'), 'Tryck på **•••** längst ned till höger.', 'bottom-right', 5],
    ['iPhone Safari 18', safari('18.6'), 'Tryck på **Dela** längst ned.', 'bottom-center', 4],
    ['iPhone Safari without version', iphone('Mobile/15E148 Safari/604.1'), 'Tryck på **Dela** längst ned.', 'bottom-center', 4],
    ['iPhone Chrome', iphone('CriOS/150.0 Mobile/15E148 Safari/604.1'), 'Tryck på **Dela** till höger om adressen.', 'top-right', 4],
    ['iPhone Edge', iphone('Version/26.0 EdgiOS/150.0 Mobile/15E148 Safari/604.1'), 'Öppna **menyn** i Edge.', 'bottom-right', 5],
    ['iPhone Firefox', iphone('FxiOS/150.0 Mobile/15E148 Safari/604.1'), 'Tryck på **Dela** vid adressen.', 'bottom-right', 4],
    ['iPad Safari 27', ipad('27.0'), 'Tryck på **Dela** uppe till höger.', 'top-right', 5],
    ['iPad Safari 18', ipad('18.6'), 'Tryck på **Dela** uppe till höger.', 'top-right', 4],
    ['Android Chrome', CHROME, 'Tryck på menyn **⋮** vid adressen.', 'top-right', 4],
    ['Samsung', droid('SamsungBrowser/29.0 Chrome/140.0 Mobile Safari/537.36'), 'Tryck på **menyn med tre streck** längst ned till höger.', 'bottom-right', 5],
    ['Android Firefox', 'Mozilla/5.0 (Android 16; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0', 'Tryck på menyn **⋮** vid adressen.', 'top-right', 5],
    ['Android Edge', droid('Chrome/150.0 Mobile Safari/537.36 EdgA/150.0'), 'Öppna **menyn** i Edge.', 'bottom-right', 4],
    ['Android Opera', droid('Chrome/150.0 Mobile Safari/537.36 OPR/90.0'), 'Tryck på **menyn med tre prickar**.', 'bottom-right', 4],
  ])('%s', (_, ua, first, spot, count) => {
    const { steps } = stepsOf(ua)
    expect(steps[0].text).toBe(first)
    expect(steps[0].drawing).toMatchObject({ kind: 'bar', spot })
    expect(steps[0].keep).toContain('Låt guiden vara öppen')
    expect(steps).toHaveLength(count)
    expect(steps.at(-1)!.text).toBe('**Öppna Booqy från hemskärmen** och logga in en gång.')
  })

  it('Chrome before 150 on Android has other words in its menu', () => {
    expect(stepsOf(droid('Chrome/141.0.0.0 Mobile Safari/537.36')).steps[1].text).toBe('Tryck på **Installera appen**.')
    expect(stepsOf(CHROME).steps[1].text).toBe('Tryck på **Installera och skapa genväg**.')
  })

  it.each([
    ['Instagram on iPhone', iphone('Mobile/15E148 Instagram 455.0'), '', 'Safari'],
    ['another app on iPhone', iphone('Mobile/15E148'), '', 'Safari'],
    ['Facebook on Android', droid('Chrome/150.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/500.0]'), '', 'Chrome'],
    ['Gmail on Android', CHROME, 'android-app://com.google.android.gm/', 'Chrome'],
  ])('%s: open the page in the real browser first, with a link to copy', (_, ua, referrer, target) => {
    const { phone, steps } = stepsOf(ua, referrer)
    expect(phone.browser).toBe('inapp')
    expect(steps[0].text).toContain(`Öppna sidan i **${target}** först`)
    expect(steps[0].action).toBe('copy')
  })

  it('a big Android tablet that asks for the desktop site is still an Android tablet', () => {
    const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
    const at = (platform: string, maxTouchPoints: number) => detectPhone({ userAgent: ua, platform, maxTouchPoints }, '')
    expect(at('Linux armv81', 5)).toMatchObject({ os: 'android', tablet: true, browser: 'chrome' })
    // En Linux-dator med pekskärm är fortfarande en dator.
    expect(at('Linux x86_64', 10)).toBeNull()
  })

  it('a computer has no steps', () => {
    expect(detectPhone({ userAgent: ipad('26.0'), platform: 'MacIntel', maxTouchPoints: 0 }, '')).toBeNull()
  })

  it('every choice has steps that name what to press', () => {
    for (const { phone } of CHOICES.flatMap((g) => g.items)) {
      for (const step of stepsFor(phone)) expect(step.text).toMatch(/\*\*[^*]+\*\*/)
    }
  })
})

describe('the card and the guide', () => {
  it('one step at a time, focus in and back, and the same step when it is opened again', async () => {
    as(safari('26.0'))
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Visa hur' }))
    const sheet = screen.getByRole('dialog', { name: 'Lägg Booqy på hemskärmen' })
    expect(sheet).toHaveFocus()
    expect(screen.getByText('Steg 1 av 5')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Nästa' }))
    expect(screen.getByText('Steg 2 av 5')).toBeInTheDocument()
    expect(sheet.querySelector('[aria-live]')).toHaveTextContent('Steg 2 av 5. Tryck på Dela.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Visa hur' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Visa hur' }))
    expect(screen.getByText('Steg 2 av 5')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Tillbaka' }))
    expect(screen.getByText('Steg 1 av 5')).toBeInTheDocument()
  })

  it('a button that looks different, or another phone, changes the steps', async () => {
    as(safari('26.0'))
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Visa hur' }))
    await userEvent.click(screen.getByRole('button', { name: 'Min knapp ser ut så här' }))
    expect(screen.getByText('Steg 1 av 4')).toBeInTheDocument()
    expect(document.querySelector('.pd')).toHaveAttribute('data-spot', 'bottom-center')
    await userEvent.click(screen.getByRole('button', { name: 'Annan telefon eller webbläsare' }))
    await userEvent.click(screen.getByRole('button', { name: 'Samsung Internet' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('menyn med tre streck')
  })

  it('done on the last step: the card is gone', async () => {
    as(safari('18.6'))
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Visa hur' }))
    for (let i = 0; i < 3; i++) await userEvent.click(screen.getByRole('button', { name: 'Nästa' }))
    await userEvent.click(screen.getByRole('button', { name: 'Klar, jag har den' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(card()).toBeNull()
  })

  it('hidden for 7 days after closing, then back', async () => {
    as(safari('26.0'))
    const { unmount } = open()
    await userEvent.click(await screen.findByRole('button', { name: 'Stäng, fråga igen om en vecka' }))
    expect(card()).toBeNull()
    unmount()
    const until = Number(localStorage.getItem(INSTALL_LATER_KEY))
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(until - 60_000)
    const second = open()
    await settled()
    expect(card()).toBeNull()
    second.unmount()
    now.mockReturnValue(until + 1)
    open()
    expect(await screen.findByRole('heading', { name: 'Lägg Booqy på hemskärmen' })).toBeInTheDocument()
    expect(until - Date.now()).toBeLessThan(0)
  })
})

describe('gone once it is on the phone', () => {
  const view = viewOf(null)
  const help = KB.entries.find((e) => e.id === 'app-pa-telefonen')!

  it('the installed app shows nothing about installing and tells the account once', async () => {
    as(safari('26.0'), { standalone: true })
    const { rerender } = open()
    await waitFor(() => expect(api.fetch).toHaveBeenCalledWith('/users/me/guide', { method: 'PUT', body: '{"phoneApp":"ios"}', quiet: true }))
    expect(card()).toBeNull()
    expect(navVisible(installItem, null)).toBe(false)
    expect(branchVisible('skrivbordsappen', null)).toBe(false)
    expect(entryVisible(help, view)).toBe(false)
    expect(actionAllowed(help.actions![0], null)).toBe(false)
    const settings = render(<MemoryRouter><DesktopAppCard /></MemoryRouter>)
    expect(settings.container).toBeEmptyDOMElement()
    await waitFor(() => expect(localStorage.getItem(`booqy-install-saved:user-${user}`)).toBe('ios'))
    rerender(<span />)
    rerender(<MemoryRouter><Shell id={`user-${user}`} /></MemoryRouter>)
    expect(api.fetch).toHaveBeenCalledTimes(1)
  })

  it('the browser on the same kind of phone reads it from the account', async () => {
    api.fetch.mockResolvedValue({ completed: true, phoneApps: ['ios'] })
    as(safari('26.0'))
    open('/installningar#skrivbordsappen')
    await settled()
    expect(card()).toBeNull()
    expect(navVisible(installItem, null)).toBe(false)
    render(<MemoryRouter initialEntries={['/installningar#skrivbordsappen']}><DesktopAppCard /></MemoryRouter>)
    expect(screen.getByText(/Appen är installerad/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Visa guiden igen' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('an app on another kind of phone does not hide it', async () => {
    api.fetch.mockResolvedValue({ completed: true, phoneApps: ['android'] })
    as(safari('26.0'))
    open()
    expect(await screen.findByRole('button', { name: 'Visa hur' })).toBeInTheDocument()
  })

  it.each([
    ['without the new field', () => api.fetch.mockResolvedValue({ completed: false, completedAt: null })],
    ['when the call fails', () => api.fetch.mockRejectedValue(new Error('503'))],
  ])('works %s', async (_, answer) => {
    answer()
    as(CHROME)
    open()
    expect(await screen.findByRole('button', { name: 'Visa hur' })).toBeInTheDocument()
    expect(navVisible(installItem, null)).toBe(true)
  })

  it('appinstalled hides it; a later install offer from Chrome brings it back', async () => {
    as(CHROME)
    open()
    expect(await screen.findByRole('button', { name: 'Visa hur' })).toBeInTheDocument()
    act(() => void window.dispatchEvent(new Event('appinstalled')))
    expect(card()).toBeNull()
    expect(navVisible(installItem, null)).toBe(false)
    act(() => void window.dispatchEvent(new Event('beforeinstallprompt')))
    expect(card()).toBeInTheDocument()
  })

  it('Jag har den redan stays, also when Chrome offers to install', async () => {
    as(CHROME)
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Jag har den redan' }))
    expect(card()).toBeNull()
    act(() => void window.dispatchEvent(new Event('beforeinstallprompt')))
    expect(card()).toBeNull()
  })

  it('installs straight from the card when the browser can, and says where it went', async () => {
    as(CHROME)
    installPwa()
    open()
    await screen.findByRole('button', { name: 'Visa hur' })
    const offer = (outcome: string) => Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome }) })
    const no = offer('dismissed')
    act(() => void window.dispatchEvent(no))
    await userEvent.click(screen.getByRole('button', { name: 'Installera' }))
    expect(no.prompt).toHaveBeenCalledTimes(1)
    // Frågan går bara att använda en gång: sedan visar guiden menyn.
    expect(await screen.findByRole('button', { name: 'Visa hur' })).toBeInTheDocument()
    act(() => void window.dispatchEvent(offer('accepted')))
    await userEvent.click(screen.getByRole('button', { name: 'Installera' }))
    act(() => void window.dispatchEvent(new Event('appinstalled')))
    await waitFor(() => expect(card()).toBeNull())
  })

  it('gone after a direct install also where the browser never says so (Opera), and the whole guide is there again for a new phone', async () => {
    as(CHROME)
    installPwa()
    sessionStorage.setItem('booqy-install-step', JSON.stringify({ step: 2, phone: null }))
    open()
    await screen.findByRole('heading', { name: 'Lägg Booqy på hemskärmen' })
    act(() => void window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'accepted' }) })))
    await userEvent.click(screen.getByRole('button', { name: 'Installera' }))
    await waitFor(() => expect(card()).toBeNull())
    expect(navVisible(installItem, null)).toBe(false)
    sessionStorage.clear()
    render(<MemoryRouter><DesktopAppCard /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: 'Visa guiden igen' }))
    expect(screen.getByText('Steg 1 av 4')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Annan telefon eller webbläsare' }))
    await userEvent.click(screen.getByRole('button', { name: 'Safari, iOS 26' }))
    expect(screen.getByText('Steg 1 av 5')).toBeInTheDocument()
  })

  it('an install offer in the middle of the guide shows the install button, never "open it" before it is installed', async () => {
    as(CHROME)
    installPwa()
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Visa hur' }))
    await userEvent.click(screen.getByRole('button', { name: 'Nästa' }))
    await userEvent.click(screen.getByRole('button', { name: 'Nästa' }))
    act(() => void window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) })))
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveTextContent('Steg 1 av 2')
    // Sagt nej i rutan: menyn, från där man var.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Installera' }))
    expect(await within(sheet).findByText('Steg 3 av 4')).toBeInTheDocument()
  })

  it('help: the phone guide has its button on a phone, not on a computer', () => {
    as(safari('26.0'))
    expect(actionAllowed(help.actions![0], null)).toBe(true)
    as(ipad('26.0'), { touch: 0 })
    expect(actionAllowed(help.actions![0], null)).toBe(false)
  })

  it('Android Chrome finds the installed app by itself', async () => {
    as(CHROME)
    Object.defineProperty(navigator, 'getInstalledRelatedApps', { value: async () => [{ platform: 'webapp' }], configurable: true })
    open()
    await waitFor(() => expect(localStorage.getItem(INSTALL_KNOWN_KEY)).toBe('seen'))
    expect(card()).toBeNull()
  })

  it('the menu link to Settings opens the same guide', async () => {
    as(safari('26.0'))
    user += 1
    render(
      <MemoryRouter initialEntries={['/installningar#skrivbordsappen']}>
        <Shell id={`user-${user}`} />
        <DesktopAppCard />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('dialog', { name: 'Lägg Booqy på hemskärmen' })).toBeInTheDocument()
  })

  it('a computer never sees the card', async () => {
    as(ipad('26.0'), { touch: 0 })
    open()
    await act(async () => {
      await Promise.resolve()
    })
    expect(card()).toBeNull()
    expect(api.fetch).not.toHaveBeenCalled()
  })
})
