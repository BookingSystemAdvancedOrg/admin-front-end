/**
 * "Lägg Booqy på hemskärmen" på telefon och surfplatta: vilken telefon och
 * webbläsare det är, stegen för just den, och när vi slutar fråga.
 * Samma form som phoneApp/install.ts i Booqy Console (där på engelska).
 */
import { useEffect, useSyncExternalStore } from 'react'
import { isDesktopShell, isPhoneOrTablet } from '../../shared/desktopDownloads'
import { isIos, isStandalone, showPhoneInstallNav } from '../../shared/pwa'
import { isSupportNow } from '../../shared/support'
import { INSTALL_KNOWN_KEY, INSTALL_LATER_KEY, INSTALL_SAVED_KEY_PREFIX } from '../../shared/storageRegistry'
import { phoneAppsOnAccount, savePhoneAppOnAccount } from '../guide/guideApi'
import type { PhoneApp } from '../guide/guideApi'

export type Browser = 'safari' | 'chrome' | 'edge' | 'firefox' | 'samsung' | 'opera' | 'inapp'
export type Phone = {
  os: PhoneApp
  tablet: boolean
  browser: Browser
  version: number | null
  /** iPhone med Safari 26 eller senare: Dela-knappen står direkt i raden (fliklayouten Upptill eller Nedtill). */
  shareInBar?: boolean
}

type Nav = Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>

/** Telefonen och webbläsaren sidan är öppen i; null på en dator. */
export function detectPhone(nav: Nav = navigator, referrer: string = document.referrer): Phone | null {
  const ua = nav.userAgent
  if (isDesktopShell(ua) || !isPhoneOrTablet({ ua, platform: nav.platform, maxTouchPoints: nav.maxTouchPoints })) return null
  const major = (re: RegExp) => {
    const m = re.exec(ua)
    return m ? Number(m[1]) : null
  }
  if (isIos(ua, nav.platform, nav.maxTouchPoints)) {
    const own = /CriOS\//.test(ua) ? 'chrome' : /EdgiOS\//.test(ua) ? 'edge' : /FxiOS\//.test(ua) ? 'firefox' : null
    // En sida inuti en annan app saknar "Safari/" i sin user agent.
    const inapp = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|GSA\//.test(ua) || (!own && !/Safari\//.test(ua))
    // Safaris version, aldrig iOS-versionen: den står still på 18 i nyare Safari.
    return { os: 'ios', tablet: !/iPhone|iPod/.test(ua), browser: inapp ? 'inapp' : (own ?? 'safari'), version: major(/Version\/(\d+)/) }
  }
  const browser: Browser =
    /Instagram|FBAN|FBAV|FB_IAB|; wv\)/.test(ua) || /^android-app:\/\/com\.(google\.android\.gm|microsoft\.office\.outlook)/.test(referrer)
      ? 'inapp'
      : /SamsungBrowser\//.test(ua)
        ? 'samsung'
        : /EdgA\//.test(ua)
          ? 'edge'
          : /OPR\//.test(ua)
            ? 'opera'
            : /Firefox\//.test(ua)
              ? 'firefox'
              : 'chrome'
  return { os: 'android', tablet: !/Mobile/.test(ua), browser, version: major(/Chrome\/(\d+)/) }
}

/** Slags telefon eller surfplatta; null på en dator. */
const kindHere = (): PhoneApp | null => detectPhone()?.os ?? null

/** Där knappen verkligen sitter på skärmen. */
export type Spot = 'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-right'
export type Glyph = 'share' | 'more' | 'page' | 'dots' | 'lines' | 'plus'
/** null = en rad vars text vi inte visar (den ska inte tryckas på). */
export type Row = string | null
export type Drawing =
  | { kind: 'bar'; spot: Spot; glyph: Glyph }
  | { kind: 'list'; from: 'bottom' | 'top'; rows: Row[]; target: number }
  | { kind: 'addsheet'; toggle: boolean }
  | { kind: 'dialog'; other: Row; button: string }
  | { kind: 'page'; button: string }
  | { kind: 'home' }

/** Texterna: **ord** är det som ska tryckas på. */
export type Step = {
  text: string
  hint?: string
  /** Sista raden: knappen sitter utanför guiden, som ska stå kvar öppen. */
  keep?: string
  drawing: Drawing
  action?: 'install' | 'copy'
  /** Knappen ser annorlunda ut hos en del: byt till stegen för den. */
  other?: { label: string; glyph: Glyph; phone: Phone }
}

const bar = (spot: Spot, glyph: Glyph): Drawing => ({ kind: 'bar', spot, glyph })
const list = (from: 'bottom' | 'top', rows: Row[], target: number): Drawing => ({ kind: 'list', from, rows, target })
const keep = (where: 'Nedanför' | 'Ovanför' | 'Utanför', app: string) => `Låt guiden vara öppen. Knappen finns ${where.toLowerCase()} den, i ${app}.`

const ADD_ROW = 'Lägg till på hemskärmen'
const FINAL_TEXT = '**Öppna Booqy från hemskärmen** och logga in en gång.'
const IOS_FINAL: Step = { text: FINAL_TEXT, hint: 'Appen har sin egen inloggning.', drawing: { kind: 'home' } }
const ANDROID_FINAL: Step = { text: FINAL_TEXT, hint: 'Är du redan inloggad kommer du rakt in.', drawing: { kind: 'home' } }

function iosSteps(phone: Phone): Step[] {
  const { tablet, browser, version } = phone
  const from = tablet ? 'top' : 'bottom'
  const scroll: Step = {
    text: `Rulla nedåt och tryck på **${ADD_ROW}**.`,
    hint: 'Ser du det inte? Tryck på Visa mer först.',
    drawing: list(from, [null, null, ADD_ROW, 'Visa mer'], 2),
  }
  const add: Step = { text: 'Tryck på **Lägg till**.', drawing: { kind: 'addsheet', toggle: false } }
  const useSafari = 'Hittar du det inte? Öppna sidan i Safari i stället.'

  if (browser === 'chrome') {
    return [
      {
        text: 'Tryck på **Dela** till höger om adressen.',
        hint: `Sedan: ${ADD_ROW} och Lägg till.`,
        keep: keep('Utanför', 'Chrome'),
        drawing: bar('top-right', 'share'),
      },
      scroll,
      { ...add, text: 'Kontrollera namnet och tryck på **Lägg till**.' },
      IOS_FINAL,
    ]
  }
  if (browser === 'edge') {
    return [
      { text: 'Öppna **menyn** i Edge.', hint: 'Den är oftast längst ned till höger.', keep: keep('Utanför', 'Edge'), drawing: bar('bottom-right', 'lines') },
      { text: 'Tryck på **Dela**.', drawing: list('bottom', [null, 'Dela', null], 1) },
      { ...scroll, text: `Tryck på **${ADD_ROW}**.`, hint: useSafari, drawing: list(from, [null, ADD_ROW, null], 1), action: 'copy' },
      add,
      IOS_FINAL,
    ]
  }
  if (browser === 'firefox') {
    return [
      {
        text: 'Tryck på **Dela** vid adressen.',
        hint: 'Ser du den inte? Öppna menyn och tryck på Dela.',
        keep: keep('Utanför', 'Firefox'),
        drawing: bar(tablet ? 'top-right' : 'bottom-right', 'share'),
      },
      { ...scroll, text: `Tryck på **${ADD_ROW}**.`, hint: useSafari, drawing: list(from, [null, ADD_ROW, null], 1), action: 'copy' },
      add,
      IOS_FINAL,
    ]
  }

  const recent = version !== null && version >= 26
  const addApp: Step = recent
    ? { text: 'Låt **Öppna som webbapp** vara på och tryck på **Lägg till**.', drawing: { kind: 'addsheet', toggle: true } }
    : { ...add, text: 'Tryck på **Lägg till** uppe till höger.' }

  if (tablet) {
    const share: Step = {
      text: 'Tryck på **Dela** uppe till höger.',
      hint: `Sedan: ${ADD_ROW} och Lägg till.`,
      keep: keep('Ovanför', 'Safari'),
      drawing: bar('top-right', 'share'),
    }
    if (!recent) return [share, { text: `Tryck på **${ADD_ROW}**.`, drawing: list('top', [null, null, ADD_ROW], 2) }, addApp, IOS_FINAL]
    const more: Step =
      version >= 27
        ? { text: 'Tryck på **Visa mer**.', drawing: list('top', [null, null, 'Visa mer'], 2) }
        : { text: 'Tryck på **•••** i rutan som öppnas.', drawing: list('top', [null, null, '•••'], 2) }
    return [share, more, { text: `Tryck på **${ADD_ROW}**.`, drawing: list('top', [null, ADD_ROW, null], 1) }, addApp, IOS_FINAL]
  }

  if (!recent || phone.shareInBar) {
    return [
      {
        text: 'Tryck på **Dela** längst ned.',
        hint: `Sedan: ${ADD_ROW} och Lägg till.`,
        keep: keep('Nedanför', 'Safari'),
        drawing: bar('bottom-center', 'share'),
        ...(phone.shareInBar
          ? { other: { label: 'Min knapp ser ut så här', glyph: version === 26 ? 'more' : 'page', phone: { ...phone, shareInBar: false } } satisfies Step['other'] }
          : {}),
      },
      recent
        ? scroll
        : {
            ...scroll,
            hint: version === null ? scroll.hint : 'Saknas det? Tryck på Redigera åtgärder längst ned i listan och lägg till det.',
            drawing: version === null ? scroll.drawing : list('bottom', [null, null, ADD_ROW], 2),
          },
      addApp,
      IOS_FINAL,
    ]
  }

  const other = { label: 'Min knapp ser ut så här', glyph: 'share' as const, phone: { ...phone, shareInBar: true } }
  const then = `Sedan: Dela, ${ADD_ROW} och Lägg till.`
  const first: Step =
    version >= 27
      ? { text: 'Tryck på **sidmenyknappen** vid adressen.', hint: then, keep: keep('Nedanför', 'Safari'), drawing: bar('bottom-left', 'page'), other }
      : { text: 'Tryck på **•••** längst ned till höger.', hint: then, keep: keep('Nedanför', 'Safari'), drawing: bar('bottom-right', 'more'), other }
  return [first, { text: 'Tryck på **Dela**.', drawing: list('bottom', ['Dela', null, null], 0) }, scroll, addApp, IOS_FINAL]
}

function androidSteps({ tablet, browser, version }: Phone, canPrompt: boolean): Step[] {
  if (canPrompt) {
    return [
      {
        text: 'Tryck på **Installera** här nedanför.',
        hint: 'Tryck sedan på Installera i rutan som kommer upp.',
        drawing: { kind: 'dialog', other: null, button: 'Installera' },
        action: 'install',
      },
      ANDROID_FINAL,
    ]
  }
  const confirm = (text: string, button: string, hint?: string, other: Row = null): Step => ({ text, hint, drawing: { kind: 'dialog', other, button } })
  if (browser === 'samsung') {
    return [
      {
        text: `Tryck på **menyn med tre streck** ${tablet ? 'i webbläsaren' : 'längst ned till höger'}.`,
        keep: tablet ? keep('Utanför', 'webbläsaren') : keep('Nedanför', 'webbläsaren'),
        drawing: bar(tablet ? 'top-right' : 'bottom-right', 'lines'),
      },
      { text: 'Tryck på **Lägg till sida på**.', hint: 'Det kan också stå Lägg till sida i.', drawing: list(tablet ? 'top' : 'bottom', [null, 'Lägg till sida på', null], 1) },
      { text: 'Tryck på **Startskärm**.', hint: 'Det kan också stå Hemskärm.', drawing: list(tablet ? 'top' : 'bottom', [null, null, 'Startskärm'], 2) },
      confirm('Tryck på **Lägg till**.', 'Lägg till'),
      ANDROID_FINAL,
    ]
  }
  if (browser === 'firefox') {
    return [
      {
        text: 'Tryck på menyn **⋮** vid adressen.',
        hint: 'Har du adressen längst ned finns menyn där.',
        keep: keep('Utanför', 'Firefox'),
        drawing: bar('top-right', 'dots'),
      },
      { text: 'Tryck på **Mer**.', drawing: list('top', [null, null, 'Mer'], 2) },
      { text: 'Tryck på **Lägg till app på startskärmen**.', hint: 'Det kan också stå Lägg till på startsidan.', drawing: list('top', [null, 'Lägg till app på startskärmen', null], 1) },
      confirm('Tryck på **Lägg till**.', 'Lägg till', 'Det kan också stå Lägg till automatiskt.'),
      ANDROID_FINAL,
    ]
  }
  if (browser === 'edge') {
    return [
      { text: 'Öppna **menyn** i Edge.', hint: 'Den är oftast längst ned: tre streck eller tre prickar.', keep: keep('Utanför', 'Edge'), drawing: bar('bottom-right', 'lines') },
      { text: 'Tryck på **Lägg till på telefonen**.', hint: 'Det kan också stå Installera app eller Lägg till på startskärmen.', drawing: list('bottom', [null, 'Lägg till på telefonen', null], 1) },
      confirm('Tryck på **Installera**.', 'Installera', 'Det kan också stå Lägg till.'),
      ANDROID_FINAL,
    ]
  }
  if (browser === 'opera') {
    return [
      { text: 'Tryck på **menyn med tre prickar**.', hint: 'Den är oftast längst ned till höger.', keep: keep('Utanför', 'Opera'), drawing: bar('bottom-right', 'dots') },
      { text: 'Tryck på **Lägg till i** och sedan **Startskärmen**.', drawing: list('bottom', [null, 'Lägg till i', null], 1) },
      confirm('Tryck på **Lägg till**.', 'Lägg till', 'Frågar telefonen igen: Lägg till automatiskt.'),
      ANDROID_FINAL,
    ]
  }
  const menu: Step = {
    text: 'Tryck på menyn **⋮** vid adressen.',
    hint: 'Har du adressen längst ned finns menyn där.',
    keep: keep('Utanför', 'Chrome'),
    drawing: bar('top-right', 'dots'),
  }
  if (version !== null && version < 150) {
    return [
      menu,
      { text: 'Tryck på **Installera appen**.', hint: 'Det kan också stå Lägg till på startskärmen.', drawing: list('top', [null, null, 'Installera appen'], 2) },
      confirm('Tryck på **Installera**.', 'Installera', 'Det kan också stå Lägg till.'),
      ANDROID_FINAL,
    ]
  }
  return [
    menu,
    { text: 'Tryck på **Installera och skapa genväg**.', drawing: list('top', [null, null, 'Installera och skapa genväg'], 2) },
    confirm('Tryck på **Installera**, inte Skapa genväg.', 'Installera', 'Kommer det en ruta till? Tryck på Installera igen.', 'Skapa genväg'),
    ANDROID_FINAL,
  ]
}

/** Stegen för telefonen och webbläsaren. canPrompt: webbläsaren kan installera direkt. */
export function stepsFor(phone: Phone, canPrompt = false): Step[] {
  if (phone.browser !== 'inapp') return phone.os === 'ios' ? iosSteps(phone) : androidSteps(phone, canPrompt)
  const target = phone.os === 'ios' ? 'Safari' : 'Chrome'
  const glyph = phone.os === 'ios' ? 'more' : 'dots'
  return [
    {
      text: `Öppna sidan i **${target}** först. Tryck på menyn **${phone.os === 'ios' ? '•••' : '⋮'}**.`,
      hint: `Appen du är i kan inte lägga till Booqy. Hittar du ingen meny: kopiera länken och klistra in den i ${target}.`,
      drawing: bar('top-right', glyph),
      action: 'copy',
    },
    {
      text: 'Välj att öppna i **webbläsaren**.',
      hint: `Det kan stå Öppna i ${target} eller Öppna i extern webbläsare.`,
      drawing: list('top', [null, 'Öppna i webbläsare', null], 1),
      action: 'copy',
    },
    { text: `Logga in i ${target} och tryck på **Visa hur**.`, hint: 'Guiden fortsätter där.', drawing: { kind: 'page', button: 'Visa hur' } },
  ]
}

const ios = (browser: Browser, version: number | null, tablet = false): Phone => ({ os: 'ios', tablet, browser, version })
const android = (browser: Browser, version: number | null = null): Phone => ({ os: 'android', tablet: false, browser, version })

/** "Annan telefon eller webbläsare": när gissningen blev fel. */
export const CHOICES: { group: string; items: { label: string; phone: Phone }[] }[] = [
  {
    group: 'iPhone',
    items: [
      { label: 'Safari, iOS 27', phone: ios('safari', 27) },
      { label: 'Safari, iOS 26', phone: ios('safari', 26) },
      { label: 'Safari, iOS 18 eller äldre', phone: ios('safari', 18) },
      { label: 'Chrome', phone: ios('chrome', null) },
      { label: 'Edge', phone: ios('edge', null) },
      { label: 'Firefox', phone: ios('firefox', null) },
      { label: 'Instagram, Facebook eller Gmail', phone: ios('inapp', null) },
    ],
  },
  {
    group: 'iPad',
    items: [
      { label: 'Safari, iPadOS 27', phone: ios('safari', 27, true) },
      { label: 'Safari, iPadOS 26', phone: ios('safari', 26, true) },
      { label: 'Safari, iPadOS 18 eller äldre', phone: ios('safari', 18, true) },
    ],
  },
  {
    group: 'Samsung och andra Android',
    items: [
      { label: 'Chrome', phone: android('chrome') },
      { label: 'Samsung Internet', phone: android('samsung') },
      { label: 'Firefox', phone: android('firefox') },
      { label: 'Edge', phone: android('edge') },
      { label: 'Opera', phone: android('opera') },
      { label: 'Instagram, Facebook eller Gmail', phone: android('inapp') },
    ],
  },
]

/* --- När vi slutar fråga ---------------------------------------------------- */

const LATER_MS = 7 * 24 * 60 * 60 * 1000
const listeners = new Set<() => void>()
let version = 0
function changed() {
  version++
  listeners.forEach((l) => l())
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Privat läge utan lagring: frågan kommer tillbaka nästa gång.
  }
  changed()
}

/** Telefonerna kontot har appen på; null = inte hämtat än. */
let account: PhoneApp[] | null = null
let accountUser: string | null = null

/**
 * Appen finns på telefonen, så långt vi vet: webbläsaren såg installationen
 * ('seen'), användaren sa det ('told') eller kontot har den på samma slags telefon.
 */
export function knownInstalled(): boolean {
  const kind = kindHere()
  return read(INSTALL_KNOWN_KEY) !== null || (kind !== null && (account ?? []).includes(kind))
}
export function setKnownInstalled(how: 'seen' | 'told'): void {
  write(INSTALL_KNOWN_KEY, how)
}
export function hideForAWeek(): void {
  write(INSTALL_LATER_KEY, String(Date.now() + LATER_MS))
}
export function hiddenForNow(): boolean {
  return Number(read(INSTALL_LATER_KEY)) > Date.now()
}

/** Den installerade appen på en telefon eller surfplatta: inget om att installera visas. */
export function inPhoneApp(): boolean {
  return kindHere() !== null && (isStandalone() || !!window.matchMedia?.('(display-mode: minimal-ui)').matches)
}

/** Kan vi erbjuda appen här: telefon i webbläsaren, inte installerad, inte Booqy-support. */
export function installOffered(): boolean {
  return showPhoneInstallNav() && !inPhoneApp() && !knownInstalled() && !isSupportNow()
}

/** Kontot har svarat (eller gick inte att nå): först då visas kortet, så att det inte blinkar till. */
export function accountChecked(): boolean {
  return account !== null
}

if (typeof window !== 'undefined') {
  window.addEventListener('appinstalled', () => setKnownInstalled('seen'))
  // Chrome erbjuder bara det som inte är installerat: appen är borttagen.
  // Det användaren själv har sagt står kvar.
  window.addEventListener('beforeinstallprompt', () => {
    if (read(INSTALL_KNOWN_KEY) === 'seen') write(INSTALL_KNOWN_KEY, null)
  })
}

/** Ritar om när något av ovanstående ändras. */
export function useInstallState(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => version,
  )
}

/** Android svarar via manifestets related_applications; andra webbläsare vet inte. */
async function askBrowser(): Promise<void> {
  const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> }
  if (!nav.getInstalledRelatedApps || read(INSTALL_KNOWN_KEY) !== null) return
  try {
    if ((await nav.getInstalledRelatedApps()).length > 0) setKnownInstalled('seen')
  } catch {
    // Går inte att fråga här.
  }
}

/** Så länge väntar kortet på kontot. */
const ACCOUNT_WAIT_MS = 4000

/**
 * En gång i skalet (AdminLayout). I appen: spara på kontot att användaren har
 * den på den här sortens telefon. I telefonens webbläsare: läs det.
 */
export function usePhoneAppSync(user: string | null): void {
  useInstallState()
  useEffect(() => {
    const kind = kindHere()
    if (!user || !kind || isSupportNow()) return
    if (inPhoneApp()) {
      const key = `${INSTALL_SAVED_KEY_PREFIX}${user}`
      if (user.includes('@') || read(key) === kind) return
      void savePhoneAppOnAccount(kind).then((ok) => {
        if (ok) write(key, kind)
      })
      return
    }
    if (accountUser !== user) {
      accountUser = user
      account = null
      changed()
    }
    let alive = true
    const settle = (apps: PhoneApp[]) => {
      if (!alive || accountUser !== user) return
      account = apps
      changed()
    }
    const timer = window.setTimeout(() => settle([]), ACCOUNT_WAIT_MS)
    void Promise.all([phoneAppsOnAccount(), askBrowser()]).then(([apps]) => {
      window.clearTimeout(timer)
      settle(apps)
    })
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [user])
}
