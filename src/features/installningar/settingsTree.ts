import type { IconName } from '../../shared/Icon'
import type { FeatureKey } from '../../shared/contracts'
import { BRANCH_FEATURE, featuresHave, planAllows } from '../../shared/plan'
import { canOpen } from '../../shared/access'
import type { Area } from '../../shared/access'
import { slotVisible } from '../../shared/slots'
import type { Tenant } from '../../shared/tenant'
import { SUPPORT_HIDDEN_BRANCHES, supportAllowsPath, supportOf } from '../../shared/support'
import { isDesktopShell } from '../../shared/desktopDownloads'
import { inPhoneApp } from '../appinstall/install'

/**
 * Inställningarna som ett fält med träd (ägarens bild): fältet är
 * startsidan, träden är de stora områdena, grenarna är delarna (en vy i
 * taget, med egen länk #gren) och bladen är de enskilda inställningarna.
 * Äpplena (det viktigaste, som status) räknas ut i InstallningarPage.
 *
 * Grenarnas id är de gamla flikarnas, så alla länkar (#profil,
 * #betalningar ...) fungerar som förut. scripts/help-corpus.mjs läser
 * BRANCH_LABEL, BRANCH_HINT och TREES härifrån: håll varje träd på en rad.
 */
export type BranchId =
  | 'profil'
  | 'dagar'
  | 'bord'
  | 'google'
  | 'notiser'
  | 'avbokning'
  | 'integritet'
  | 'bestallning'
  | 'skrivare'
  | 'abonnemang'
  | 'betalningar'
  | 'bokforing'
  | 'statistik'
  | 'behorighet'
  | 'booqy'
  | 'utseende'
  | 'skrivbordsappen'

export type TreeId = 'restaurangen' | 'gaster' | 'bestallningar' | 'ekonomi' | 'personalen' | 'enheten'

export const BRANCH_LABEL: Record<BranchId, string> = {
  profil: 'Profil och kontakt',
  dagar: 'Öppettider och avvikande dagar',
  bord: 'Bokning',
  google: 'Google-profil',
  notiser: 'Notiser',
  avbokning: 'Avbokning och kortgaranti',
  integritet: 'Integritet',
  bestallning: 'Beställning online',
  skrivare: 'Kvittoskrivare',
  abonnemang: 'Abonnemang',
  betalningar: 'Betalningar',
  bokforing: 'Bokföring',
  statistik: 'Statistik',
  behorighet: 'Behörigheter',
  booqy: 'Booqy-åtkomst',
  utseende: 'Utseende och ljud',
  skrivbordsappen: 'Appen',
}

/** En rad om vad varje gren ställer in. Syns inte; hjälpassistenten läser den (scripts/help-corpus.mjs). */
export const BRANCH_HINT: Record<BranchId, string> = {
  profil: 'Namn, adress, telefon, e-post och väntetid för sena gäster',
  dagar: 'Öppettider per veckodag, helgdagar, stängt eller andra tider en viss dag',
  bord: 'Bokningstid, hur många gäster varje bord tar online och kön',
  google: 'Koppla restaurangens Google-profil och svara på omdömen',
  notiser: 'Sms och mejl till gästerna, och mejl till er',
  avbokning: 'Kortgaranti och avgift om gästen inte kommer',
  integritet: 'Integritetspolicyn och gästernas uppgifter',
  bestallning: 'Beställning online med avhämtning, tillagningstid och sista beställning',
  skrivare: 'Skrivarna i köket och baren, och vad som skickas vart',
  abonnemang: 'Er plan hos Booqy, betalkortet och fakturorna',
  betalningar: 'Koppla Stripe så att gästerna kan betala online',
  bokforing: 'Exportera försäljningen till bokföringsprogrammet',
  statistik: 'När lunchen slutar och middagen börjar i statistiken',
  behorighet: 'Vilka sidor personalen får öppna, för alla eller en person i taget',
  booqy: 'Vem hos Booqy som har tillgång, öppna pass och vad som gjorts',
  utseende: 'Ljust eller mörkt läge och klickljud, bara på den här skärmen',
  skrivbordsappen: 'Booqy som app på datorn eller telefonen',
}

export interface Tree {
  id: TreeId
  label: string
  icon: IconName
  branches: BranchId[]
}

export const TREES: Tree[] = [
  { id: 'restaurangen', label: 'Restaurangen', icon: 'home', branches: ['profil', 'dagar', 'bord', 'google'] },
  { id: 'gaster', label: 'Gäster', icon: 'users', branches: ['notiser', 'avbokning', 'integritet'] },
  { id: 'bestallningar', label: 'Beställning', icon: 'bag', branches: ['bestallning', 'skrivare'] },
  { id: 'ekonomi', label: 'Ekonomi', icon: 'chart', branches: ['abonnemang', 'betalningar', 'bokforing', 'statistik'] },
  { id: 'personalen', label: 'Personal', icon: 'staff', branches: ['behorighet', 'booqy'] },
  { id: 'enheten', label: 'Den här enheten', icon: 'mobile', branches: ['utseende', 'skrivbordsappen'] },
]

export const BRANCHES = TREES.flatMap((t) => t.branches)

export function isBranch(id: string): id is BranchId {
  return id in BRANCH_LABEL
}

export function isTree(id: string): id is TreeId {
  return TREES.some((t) => t.id === id)
}

export function treeOf(branch: BranchId): Tree {
  return TREES.find((t) => t.branches.includes(branch)) as Tree
}

/** Grenar som bara ägaren ser (personalen ser de andra, utan att kunna ändra). */
const OWNER_ONLY: BranchId[] = ['abonnemang', 'bokforing', 'statistik', 'behorighet', 'integritet']

/**
 * Syns grenen för den inloggade (roll, plan, skrivbordsappen)? Grenarnas
 * funktioner står i plan.ts (BRANCH_FEATURE): Bokning och Avbokning och
 * kortgaranti bara med bordsbokning, Beställning och Kvittoskrivare bara med
 * beställning.
 */
export function branchVisible(branch: BranchId, tenant: Tenant | null | undefined): boolean {
  // Booqy-support: pengar, konton, avtal och gästernas uppgifter finns inte.
  if (supportOf(tenant) && (SUPPORT_HIDDEN_BRANCHES as readonly string[]).concat('integritet').includes(branch)) return false
  if (branch === 'booqy') return tenant?.role === 'owner_user'
  if (OWNER_ONLY.includes(branch)) return tenant?.role === 'owner_user'
  if (!featuresHave(tenant?.entitlements.features, BRANCH_FEATURE[branch])) return false
  if (branch === 'google') return slotVisible(tenant, 'installningar.verksamhet.google')
  if (branch === 'skrivbordsappen') return !isDesktopShell() && !inPhoneApp()
  return true
}

/**
 * Bladen som sökfältet hittar: namnet som syns, grenen det ligger i och
 * eventuellt andra ord man kan söka på. `find` är texten i kortet som lyses
 * upp när den skiljer sig från namnet (flera skiljs med |).
 */
export interface Leaf {
  label: string
  branch: BranchId
  find?: string
  keywords?: string
  /** Bara när planen har funktionen (grenen kan synas ändå). */
  feature?: FeatureKey
}

/** Syns bladet (grenen och bladets egen funktion)? */
export function leafVisible(leaf: Leaf, tenant: Tenant | null | undefined): boolean {
  return branchVisible(leaf.branch, tenant) && featuresHave(tenant?.entitlements.features, leaf.feature)
}

export const LEAVES: Leaf[] = [
  { label: 'Namn', branch: 'profil', find: 'Namn', keywords: 'restaurangens namn' },
  { label: 'Telefon', branch: 'profil', keywords: 'telefonnummer kontakt' },
  { label: 'Adress', branch: 'profil', keywords: 'gatuadress' },
  { label: 'E-post', branch: 'profil', keywords: 'mejl kontakt' },
  { label: 'Väntetid för sena gäster', branch: 'profil', keywords: 'sen grace' },
  { label: 'Öppettider', branch: 'dagar', keywords: 'öppet stänger veckodagar öppetider' },
  { label: 'Avvikande öppettider', branch: 'dagar', keywords: 'helgdag stängt fullbokat jul midsommar' },
  { label: 'Bokningstid', branch: 'bord', keywords: 'sittning längd' },
  { label: 'Sista sittning', branch: 'bord', find: 'Sista sittning' },
  { label: 'Bord vid onlinebokning', branch: 'bord', keywords: 'bordsregler sällskap kombinationer' },
  { label: 'Kö', branch: 'bord', find: 'Kö', keywords: 'väntelista hålltid', feature: 'waitlist' },
  { label: 'Google-profil', branch: 'google', keywords: 'omdömen recensioner' },
  { label: 'SMS till gästen', branch: 'notiser', keywords: 'sms', feature: 'reservations' },
  { label: 'Avsändarnamn i SMS', branch: 'notiser' },
  { label: 'Påminnelse före besöket', branch: 'notiser', keywords: 'påminnelse', feature: 'reservations' },
  { label: 'E-post till restaurangen', branch: 'notiser', keywords: 'mejl bokning', feature: 'reservations' },
  { label: 'Kortgaranti', branch: 'avbokning', keywords: 'kort garanti' },
  { label: 'No-show-avgift', branch: 'avbokning', find: 'No-show', keywords: 'utebliven' },
  { label: 'Avgift vid sen avbokning', branch: 'avbokning', find: 'Avgift sen avbokning', keywords: 'avboka' },
  { label: 'Integritetspolicy för gäster', branch: 'integritet', keywords: 'gdpr' },
  { label: 'Gästens uppgifter och samtycken', branch: 'integritet', keywords: 'radera exportera gdpr samtycke' },
  { label: 'Ta emot beställningar', branch: 'bestallning', keywords: 'beställa online' },
  { label: 'Avhämtning', branch: 'bestallning', find: 'Ta emot beställningar', keywords: 'takeaway hämta' },
  { label: 'Kvittoskrivare', branch: 'skrivare', keywords: 'skrivare kök bong bongskrivare dryck bar simulerad' },
  { label: 'Vad skickas vart?', branch: 'skrivare', keywords: 'station bar kök dryck kategori skickas till allergi' },
  { label: 'Abonnemang', branch: 'abonnemang', find: 'Abonnemang', keywords: 'plan pris' },
  { label: 'Betalkort', branch: 'abonnemang', find: 'Betalning', keywords: 'kort byt kort faktura kvitto betala booqy' },
  { label: 'Stripe', branch: 'betalningar', find: 'Betalningar', keywords: 'kortbetalning utbetalning swish klarna apple pay google pay' },
  { label: 'Exportera till bokföringen', branch: 'bokforing', keywords: 'sie csv fortnox visma' },
  { label: 'Konton', branch: 'bokforing', keywords: 'kontoplan verifikation räkenskapsår moms momssats' },
  { label: 'Lunchen slutar', branch: 'statistik', keywords: 'lunch middag' },
  { label: 'Personalens behörighet', branch: 'behorighet', keywords: 'personal sidor åtkomst' },
  { label: 'Vem har åtkomst', branch: 'booqy', keywords: 'support pass logg åtgärder' },
  { label: 'Ljust eller mörkt', branch: 'utseende', keywords: 'tema mörkt läge' },
  { label: 'Bakgrund', branch: 'utseende', keywords: 'bild färg' },
  { label: 'Klickljud', branch: 'utseende', keywords: 'ljud' },
  { label: 'Volym', branch: 'utseende', keywords: 'ljud' },
  { label: 'Appen', branch: 'skrivbordsappen', find: 'Skrivbordsappen|Appen på telefonen', keywords: 'ladda ner installera skrivbordsappen telefon' },
]

/** Träffar på andra sidor: sökningen leder dit när plan och roll tillåter det. */
export interface PageLeaf {
  label: string
  to: string
  area: Area
  /** Var den ligger, visas under träffen. */
  path: string
  keywords?: string
  /** Sidans åtgärd (nav.ts requestPageAction). */
  action?: string
}

export const PAGE_LEAVES: PageLeaf[] = [
  { label: 'Bjud in personal', to: '/personal', area: 'personal', path: 'Personal', keywords: 'ny medarbetare inbjudan konto', action: 'invite-staff' },
  { label: 'Personal och inloggningar', to: '/personal', area: 'personal', path: 'Personal', keywords: 'lösenord användare inloggning' },
  { label: 'Telefonassistent', to: '/telefon', area: 'telefon', path: 'Telefon', keywords: 'samtal röst' },
  { label: 'Cateringinställningar', to: '/cateringkalkyl', area: 'catering', path: 'Catering', keywords: 'catering priser leverans' },
  { label: 'Presentkort', to: '/presentkort', area: 'presentkort', path: 'Presentkort', keywords: 'gåvokort' },
]

export function searchPages(query: string, tenant: Tenant | null | undefined): PageLeaf[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return PAGE_LEAVES.filter((page) => {
    if (supportOf(tenant) && !supportAllowsPath(page.to)) return false
    if (!canOpen(tenant, page.area) || !planAllows(page.to, tenant)) return false
    const hay = fold(`${page.label} ${page.path} ${page.keywords ?? ''}`)
    return words.every((w) => hay.includes(w))
  })
}

/** Små bokstäver utan accenter, för sökningen. */
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

/** Blad som matchar sökningen (namn, grenens och trädets namn, sökord). */
export function searchLeaves(query: string, visible: (b: BranchId) => boolean, leafOk: (leaf: Leaf) => boolean = () => true): Leaf[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return LEAVES.filter((leaf) => {
    if (!visible(leaf.branch) || !leafOk(leaf)) return false
    const hay = fold(`${leaf.label} ${BRANCH_LABEL[leaf.branch]} ${treeOf(leaf.branch).label} ${leaf.keywords ?? ''}`)
    return words.every((w) => hay.includes(w))
  })
    .sort((a, b) => Number(!fold(a.label).startsWith(words[0])) - Number(!fold(b.label).startsWith(words[0])))
    .slice(0, 8)
}
