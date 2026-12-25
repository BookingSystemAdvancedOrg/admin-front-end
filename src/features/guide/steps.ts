/**
 * Introduktionsguidens steg, i den ordning de visas.
 *
 * - `route`: sidan (och ev. #gren) guiden går till innan bubblan visas.
 * - `target`: värdet på ett `data-tour`-attribut på den sidan. Finns målet
 *   inte (t.ex. en tom meny) hoppar guiden vidare till nästa steg.
 *   Steg utan `target` visas mitt på skärmen.
 * - `ownerOnly`: bara restaurangens ägare (personal kan inte ändra det).
 * - `feature`: bara när restaurangens plan har funktionen.
 */
import type { FeatureKey } from '../../shared/contracts'
import { featuresHave, pathAllowedBy } from '../../shared/plan'
import { isSupportNow, supportAllowsTo } from '../../shared/support'

export interface GuideStep {
  id: string
  route?: string
  target?: string
  title: string
  text: string
  ownerOnly?: boolean
  /** En lista betyder minst en av dem (som i sidomenyn). */
  feature?: FeatureKey | FeatureKey[]
  /** Bara när restaurangen har flera platser (platsväljaren). */
  multiLocation?: boolean
  /** Delen steget hör till: spelas från sin rad på Hjälp (Visa). */
  group?: string
  /** Rubrik i Hjälp-sidans lista (bara på stegen som beskriver en hel del). */
  section?: string
}

export const GUIDE_STEPS: GuideStep[] = [
  {
    id: 'welcome',
    route: '/',
    title: 'Välkommen till Booqy Admin',
    text:
      'Fem saker att känna till.',
  },
  {
    id: 'location',
    group: 'oversikt',
    target: 'location-picker',
    multiLocation: true,
    title: 'Plats',
    text: 'Har ni flera restauranger väljer du här vilken du arbetar med. Allt du ser gäller den valda platsen.',
  },

  // --- Översikt ------------------------------------------------------------
  {
    id: 'oversikt',
    group: 'oversikt',
    route: '/',
    target: 'nav-oversikt',
    section: 'Översikt',
    title: 'Översikt',
    text: 'Dagens läge på ett ställe och det som väntar på dig.',
  },
  {
    id: 'kom-igang',
    group: 'oversikt',
    route: '/',
    target: 'getting-started',
    ownerOnly: true,
    title: 'Kom igång',
    text:
      'Överst på Översikt: din checklista för att bli redo - öppettider, meny, planritning, betalningar och personal. ' +
      'Tryck på ett steg för att gå dit. När allt är klart flyttar listan längst ner.',
  },

  // --- Inställningar (viktigast för ägaren) ---------------------------------
  {
    id: 'installningar',
    group: 'installningar',
    route: '/installningar',
    target: 'nav-installningar',
    section: 'Inställningar',
    title: 'Inställningar',
    text:
      'Det viktigaste att gå igenom först. Inställningarna är ordnade i områden, och det viktigaste (som Stripe och sms) syns direkt på varje kort. Vi tar delarna en i taget.',
  },
  {
    id: 'set-profil',
    group: 'installningar',
    route: '/installningar#profil',
    target: 'settings-tab-profil',
    ownerOnly: true,
    title: 'Profil och kontakt',
    text: 'Namn, adress, telefon och e-post. Gästerna ser detta på er webbplats.',
  },
  {
    id: 'set-dagar',
    group: 'installningar',
    route: '/installningar#dagar',
    target: 'settings-tab-dagar',
    ownerOnly: true,
    title: 'Öppettider och avvikande dagar',
    text:
      'Öppettider per veckodag, och helgdagar, andra tider eller fullbokat för ett sällskap. Gästerna kan bara boka online när ni har öppet och inte är fullbokade.',
  },
  {
    id: 'set-personal',
    group: 'installningar',
    route: '/personal',
    target: 'personal-invite',
    ownerOnly: true,
    title: 'Personal',
    text:
      'Bjud in medarbetare med "Bjud in personal". De får ett mejl, loggar in och ser det du har bockat i för dem.',
  },
  {
    id: 'set-betalningar',
    group: 'installningar',
    route: '/installningar#betalningar',
    target: 'settings-tab-betalningar',
    ownerOnly: true,
    title: 'Betalningar',
    text:
      'Koppla restaurangens konto hos Stripe för att ta betalt online. Pengarna går direkt till er.',
  },
  {
    id: 'set-notiser',
    group: 'installningar',
    route: '/installningar#notiser',
    target: 'settings-tab-notiser',
    ownerOnly: true,
    title: 'Notiser',
    text: 'Välj om gästerna får sms och vilka mejl ni vill få.',
  },
  {
    id: 'set-avbokning',
    group: 'installningar',
    route: '/installningar#avbokning',
    target: 'settings-tab-avbokning',
    ownerOnly: true,
    feature: 'reservations',
    title: 'Avbokning och kortgaranti',
    text:
      'Kortgaranti för större sällskap: gästen lägger in sitt kort när hen bokar, och ni kan ta en avgift om ingen kommer.',
  },
  {
    id: 'set-bestallning',
    group: 'installningar',
    route: '/installningar#bestallning',
    target: 'settings-tab-bestallning',
    ownerOnly: true,
    feature: 'ordering',
    title: 'Beställning online',
    text: 'Slå på beställning online: gästerna beställer och betalar på er hemsida och hämtar maten hos er.',
  },
  {
    id: 'set-skrivare',
    group: 'installningar',
    route: '/installningar#skrivare',
    target: 'settings-tab-skrivare',
    ownerOnly: true,
    feature: 'ordering',
    title: 'Kvittoskrivare',
    text: 'Lägg till en skrivare per plats och välj Kök eller Dryck. Maten skrivs ut i köket, drycken i baren.',
  },
  {
    id: 'set-bord',
    group: 'installningar',
    route: '/installningar#bord',
    target: 'settings-tab-bord',
    ownerOnly: true,
    feature: 'reservations',
    title: 'Bokning',
    text:
      'Hur länge en bokning varar, hur många gäster varje bord passar online och vilka bord som kan ställas ihop för större sällskap.',
  },

  // --- Meny ------------------------------------------------------------------
  {
    id: 'meny',
    group: 'meny',
    route: '/meny',
    target: 'nav-meny',
    section: 'Meny',
    title: 'Meny',
    text: 'Här finns alla rätter som visas på er webbplats och som gästerna kan beställa.',
  },
  {
    id: 'menu-add',
    group: 'meny',
    route: '/meny',
    target: 'menu-add',
    title: 'Lägg till en rätt',
    text: 'Fyll i namn, beskrivning, pris och kategori - och lägg gärna till en bild. Rätten syns direkt på webbplatsen.',
  },
  {
    id: 'menu-toggle',
    group: 'meny',
    route: '/meny',
    target: 'menu-row-toggle',
    title: 'Dölj en rätt tillfälligt',
    text: 'Slut för dagen? Slå av reglaget så döljs rätten för gästerna. Slå på det igen när den finns.',
  },
  {
    id: 'menu-edit',
    group: 'meny',
    route: '/meny',
    target: 'menu-row-actions',
    title: 'Ändra eller ta bort',
    text: '"Redigera" ändrar pris, text eller bild. "Radera" tar bort rätten helt.',
  },

  // --- Bokningar -------------------------------------------------------------
  {
    id: 'bokningar',
    group: 'bokningar',
    route: '/bokningar',
    target: 'nav-bokningar',
    feature: 'reservations',
    section: 'Bokningar',
    title: 'Bokningar',
    text: 'Alla bordsbokningar - både de gästerna gör online och de ni lägger in själva.',
  },
  {
    id: 'booking-day',
    group: 'bokningar',
    route: '/bokningar',
    target: 'booking-day',
    feature: 'reservations',
    title: 'Välj dag',
    text: 'Bläddra mellan dagar med pilarna eller välj ett datum.',
  },
  {
    id: 'booking-list',
    group: 'bokningar',
    route: '/bokningar',
    target: 'booking-list',
    feature: 'reservations',
    title: 'Hantera en bokning',
    text:
      'Tryck på en bokning för att markera gästen som anländ, ändra tid eller bord, markera utebliven eller avboka. Gästen får besked automatiskt.',
  },
  {
    id: 'booking-new',
    group: 'bokningar',
    route: '/bokningar',
    target: 'booking-new',
    feature: 'reservations',
    title: 'Ny bokning',
    text: 'Ringer en gäst eller kommer in direkt? Lägg in bokningen här så blir bordet upptaget online också.',
  },

  // --- Beställningar ---------------------------------------------------------
  {
    id: 'bestallningar',
    group: 'bestallningar',
    route: '/bestallningar',
    target: 'nav-bestallningar',
    feature: 'ordering',
    section: 'Beställningar',
    title: 'Beställningar',
    text: 'Matbeställningar från gästerna, betalda i förväg.',
  },
  {
    id: 'orders-board',
    group: 'bestallningar',
    route: '/bestallningar?vy=ordrar',
    target: 'orders-board',
    feature: 'ordering',
    title: 'Från ny till klar',
    text:
      'Nya → Tillagas → Klara. Tryck "Påbörja" när köket börjar laga (gästen får ett sms) och "Klar" när maten kan hämtas eller serveras.',
  },
  {
    id: 'orders-pause',
    group: 'bestallningar',
    route: '/bestallningar?vy=ordrar',
    target: 'orders-pause',
    feature: 'ordering',
    title: 'Pausa vid rusning',
    text: 'Hinner köket inte med? Pausa nya beställningar en stund - de som redan kommit in påverkas inte.',
  },

  // --- Catering --------------------------------------------------------------
  {
    id: 'catering',
    group: 'catering',
    route: '/catering',
    target: 'nav-catering',
    feature: 'catering',
    section: 'Catering',
    title: 'Catering',
    text: 'Förfrågningar från gäster som vill beställa catering via er webbplats.',
  },
  {
    id: 'catering-list',
    group: 'catering',
    route: '/catering',
    target: 'catering-list',
    feature: 'catering',
    title: 'Svara med en offert',
    text:
      'Öppna en förfrågan, justera rätter och pris och skicka offerten. Kunden signerar först, sedan signerar ni med BankID.',
  },
  {
    id: 'catering-settings',
    group: 'catering',
    route: '/catering',
    target: 'catering-settings',
    feature: 'catering',
    ownerOnly: true,
    title: 'Catering på webbplatsen',
    text: 'Här slår du på catering för gästerna och ställer in minsta antal portioner, leveranspriser och rabatter.',
  },

  // --- Personalliggare --------------------------------------------------------
  {
    id: 'personalliggare',
    group: 'personalliggare',
    route: '/personalliggare',
    target: 'nav-personalliggare',
    feature: 'personalliggare',
    section: 'Personalliggare',
    title: 'Personalliggare',
    text: 'Checka in och ut när ni jobbar. Visa liggaren direkt om Skatteverket kommer på besök.',
  },

  // --- Telefon -----------------------------------------------------------------
  {
    id: 'telefon',
    group: 'telefon',
    route: '/telefon',
    target: 'nav-telefon',
    feature: 'phoneAgent',
    section: 'Telefon',
    title: 'Telefon',
    text: 'Låt assistenten svara när ni inte hinner. Se samtalen, vem som vill bli uppringd och stäng av när ni vill.',
  },

  // --- Layout ----------------------------------------------------------------
  {
    id: 'layout',
    group: 'layout',
    route: '/layout',
    target: 'nav-layout',
    feature: ['reservations', 'ordering'],
    section: 'Layout',
    title: 'Layout',
    text: 'Rita matsalen. Gästerna väljer bord på den här planritningen när de bokar online.',
  },
  {
    id: 'layout-tools',
    group: 'layout',
    route: '/layout',
    target: 'layout-tools',
    feature: ['reservations', 'ordering'],
    title: 'Rita',
    text: 'Välj ett verktyg (eller tryck dess bokstav): rita mark (väggar kommer automatiskt), lägg till fönster, entré och bord. Dra för att flytta, Cmd/Ctrl+Z ångrar. Tryck ? för alla kortkommandon.',
  },
  {
    id: 'layout-publish',
    group: 'layout',
    route: '/layout',
    target: 'layout-publish',
    feature: ['reservations', 'ordering'],
    title: 'Publicera',
    text: 'Ändringar sparas som utkast. När du publicerar ser gästerna den nya planritningen.',
  },

  // --- Kunder och presentkort ----------------------------------------------------
  {
    id: 'gaster',
    group: 'gaster',
    route: '/kunder',
    target: 'nav-kunder',
    feature: 'guestCrm',
    section: 'Kunder',
    title: 'Kunder',
    text: 'Se vilka kunder som kommer tillbaka och vad de har bokat och beställt.',
  },
  {
    id: 'presentkort',
    group: 'presentkort',
    route: '/presentkort',
    target: 'nav-presentkort',
    feature: 'giftCards',
    ownerOnly: true,
    section: 'Presentkort',
    title: 'Presentkort',
    text: 'Sälj presentkort på er hemsida och se vad som finns kvar att lösa in.',
  },

  // --- Evenemang ---------------------------------------------------------------
  {
    id: 'evenemang',
    group: 'evenemang',
    route: '/evenemang',
    target: 'nav-evenemang',
    feature: 'events',
    section: 'Evenemang',
    title: 'Evenemang',
    text: 'Sälj biljetter till kvällar och middagar, scanna vid dörren och se vad som är sålt.',
  },

  // --- Statistik -------------------------------------------------------------
  {
    id: 'statistik',
    group: 'statistik',
    route: '/statistik',
    target: 'nav-statistik',
    ownerOnly: true,
    section: 'Statistik',
    title: 'Statistik',
    text:
      'Restaurangens siffror för en period i taget, jämfört med perioden före.',
  },

  // --- Marknadsföring --------------------------------------------------------
  {
    id: 'marknadsforing',
    group: 'marknadsforing',
    route: '/marknadsforing',
    target: 'nav-marknadsforing',
    feature: 'marketing',
    ownerOnly: true,
    section: 'Marknadsföring',
    title: 'Marknadsföring',
    text:
      'Se varifrån besökarna på er webbplats kommer och vad det ger i bokningar, utan cookies. Skicka nyhetsbrev och erbjudanden till gäster som själva bett om det.',
  },

  // --- Hjälp -----------------------------------------------------------------
  {
    id: 'hjalp',
    target: 'nav-hjalp',
    title: 'Hjälp',
    text: 'Här hittar du guiden igen och en kort förklaring av varje del. Lycka till!',
  },
]

export interface GuideContext {
  isOwner: boolean
  features: Record<string, boolean>
  /** Antal platser restaurangen har. */
  locations?: number
  /** Får rollen öppna sidan? (nav.ts roleAllows) */
  allows?: (path: string) => boolean
}

/**
 * Stegen för just den här användaren (roll och restaurangens plan). Ett
 * steg vars sida inte ingår i planen visas aldrig (plan.ts), även om steget
 * själv saknar `feature`: guiden skulle annars gå till en sida som inte finns.
 */
export function stepsFor(ctx: GuideContext): GuideStep[] {
  return GUIDE_STEPS.filter(
    (s) =>
      (!isSupportNow() || !s.route || supportAllowsTo(s.route)) &&
      (!s.ownerOnly || ctx.isOwner) &&
      featuresHave(ctx.features, s.feature) &&
      (!s.route || pathAllowedBy(ctx.features, s.route)) &&
      (!s.route || !ctx.allows || ctx.allows(s.route.split(/[?#]/)[0])) &&
      (!s.multiLocation || (ctx.locations ?? 1) > 1),
  )
}

const COUNT_WORD = ['', 'En sak', 'Två saker', 'Tre saker', 'Fyra saker', 'Fem saker']

/** Den korta guiden (första inloggningen och Starta guiden): högst fem steg. */
export function shortGuide(ctx: GuideContext): GuideStep[] {
  const ids = ['welcome', 'oversikt', 'bokningar', 'bestallningar', ctx.isOwner ? 'kom-igang' : 'hjalp']
  const all = stepsFor(ctx)
  // I den här ordningen (Kom igång sist), inte i delarnas.
  const steps = ids.flatMap((id) => all.filter((s) => s.id === id))
  return steps.map((s) => (s.id === 'welcome' ? { ...s, text: `${COUNT_WORD[steps.length]} att känna till.` } : s))
}
