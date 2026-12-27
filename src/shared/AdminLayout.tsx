import { isApiConfigured, PLAN_CHANGED_EVENT } from './api'
import { useLiveRefresh } from './live'
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { BrandMark, BrandWordmark } from './BrandMark'
import { useAuth } from '../features/auth/useAuth'
import { primaryGroupLabel } from '../features/installningar/usersApi'
import { loadTenant, selectLocation, useTenant } from './tenant'
import { GuideProvider, useGuide } from '../features/guide/Guide'
import { LogoutConfirm } from './LogoutConfirm'
import { syncBackdropImage } from './backdropStore'
import { MyAvatarButton } from './ProfilePicture'
import { DesktopHint } from './DesktopHint'
import { usePhoneAppSync } from '../features/appinstall/install'
import type { TenantErrorCode } from './tenant'
import './admin.css'
import './brand.css'
import './receiptTile.css'
import './select.css'
import { useLiquidFill } from './motion/useLiquidFill'
import { MotionScope, sidebarPourDone, sidebarShouldPour } from './motion/MotionScope'
import { BusyBar } from './motion/BusyBar'
import { usePageCommit, usePageTransition } from './motion/viewTransition'
import { reducedMotion } from './motion/countUp'
import { DpaBanner } from '../features/dpa/DpaBanner'
import { SupportBar } from '../features/support/SupportBar'
import { supportOf, useSupport } from './support'
import { SkelCard, SkelPage, SkelTiles } from './Skeleton'
import { NAV_CLOSED_KEY } from './storageRegistry'
import { preloadPages } from '../pages'
import { NAV_FOOTER, NAV_GROUPS, navVisible, onItem, recentPages, rememberPage, requestPageAction, roleAllows, visibleNav, waitingByPath, waitingLabel } from './nav'
import type { NavItem } from './nav'
import { Icon } from './Icon'
import { BRANCHES, BRANCH_LABEL, LEAVES, branchVisible, leafVisible, treeOf } from '../features/installningar/settingsTree'
import { RoleGate } from './RoleGate'
import { PageBoundary } from './PageBoundary'
import { CommandPalette } from './CommandPalette'
import { MOCK_LOCATION_ID, isCancelled, listReservations, todayIn } from '../features/bokningar/bookingsApi'
import { matchesBooking } from '../features/bokningar/search'
import { bookingLabels, loadTables, tableNames } from './tables'
import type { PaletteItem } from './CommandPalette'
import './ds.css'
import './tapTargets.css'
import './shell.css'
import { HelpChat } from '../features/help/HelpChat'
import { helpChatEnabled, openHelpChat } from '../features/help/chatState'
import { ErrorNote } from './ErrorNote'
import { booqyFaultText } from './errors'
import { Select } from './Select'
import { BottomNav } from './BottomNav'
import { MobilebarTools } from './AdminTopbar'
import { asksContact, ContactBooqy } from './contactBooqy'
import { LeaveGuard, useGuardedNavigate } from './LeaveGuard'
import { requestLeave } from './unsaved'
import { usePhoneNav } from './dock'
import { OrderAlert } from './orderAlert/OrderAlert'
import { useWaitingCounts } from './orderAlert/store'
import { useWaitingCallbacks } from './callbacksStore'
import { CountPill } from './CountPill'
import { Toasts } from './Toast'

/** Grupperna i sidomenyn som användaren har fällt ihop (sparas i webbläsaren). */
function storedClosedGroups(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(NAV_CLOSED_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const TENANT_ERROR: Record<TenantErrorCode, { title: string; text: string }> = {
  tenant_inactive: {
    title: 'Kontot är inte aktivt',
    text: 'Restaurangens konto är pausat. Ägaren kan öppna det igen genom att kontakta Booqy.',
  },
  no_tenant: {
    title: 'Inloggningen är inte kopplad till någon restaurang',
    text: 'Be ägaren bjuda in dig igen under Personal. Logga sedan in igen.',
  },
  unauthorized: {
    title: 'Du är utloggad',
    text: 'Logga in igen för att fortsätta.',
  },
  unavailable: {
    title: 'Restaurangen kunde inte visas',
    text: 'Restaurangens uppgifter kom inte fram.',
  },
}

/**
 * Admin-skalet: sidebar, sidhuvud och ⌘K.
 * Ritas runt varje sida via <Outlet /> (se App.tsx).
 *
 * Sidebaren visar RESTAURANGEN (tenant) från GET /tenant, och - när den har
 * flera - en väljare för platsen. Sidan monteras om vid platsbyte
 * (`key`), så ingen sida kan bära med sig osparat eller inläst innehåll från
 * en plats till en annan.
 */
export function AdminLayout() {
  // Egen bild bakom glaset: hämtas när man är inloggad (shared/backdropStore.ts).
  useEffect(() => syncBackdropImage(), [])
  const { email, sub, groups, logout } = useAuth()
  const { tenant, status, error, locationId, refresh } = useTenant()
  const support = useSupport()
  // Appen på telefonen: sparas på kontot, och webbläsaren slutar föreslå den.
  usePhoneAppSync(status === 'ready' ? (sub ?? email ?? null) : null)
  // Restaurangen (platser, Stripe-läget, avtalet, abonnemanget) är levande som
  // sidorna: ändras den på annat håll syns det av sig självt.
  useLiveRefresh(() => refresh(), { enabled: status === 'ready' && isApiConfigured() })
  // Ett anrop som svarar "ingår inte i planen": hämta restaurangen direkt, så
  // försvinner sidan och länkarna utan att någon laddar om.
  useEffect(() => {
    const onPlanChanged = () => void loadTenant(sub, { force: true })
    window.addEventListener(PLAN_CHANGED_EVENT, onPlanChanged)
    return () => window.removeEventListener(PLAN_CHANGED_EVENT, onPlanChanged)
  }, [sub])
  const { pathname } = useLocation()
  // Sidomenyns grupper är öppna från början; en grupp man fäller ihop förblir
  // hopfälld i den här webbläsaren.
  const [closedGroups, setClosedGroups] = useState<string[]>(storedClosedGroups)
  // Telefon (även liggande) och telefonappen: ingen sidomeny och ingen
  // menyknapp uppe, utan menyn längst ner där tummen är (BottomNav).
  // Surfplattor och datorer har sidomenyn.
  const phone = usePhoneNav()
  useEffect(() => {
    rememberPage(pathname)
  }, [pathname])
  // Skalet och första sidan är uppe: resten av sidorna hämtas i bakgrunden.
  useEffect(() => {
    if (status === 'ready') preloadPages()
  }, [status])

  // Går man till en sida i en hopfälld grupp (en länk, eller guiden) öppnas
  // gruppen igen, så att sidan man står på alltid syns i menyn.
  useEffect(() => {
    const group = NAV_GROUPS.find((g) => g.label && g.items.some((item) => onItem(pathname, item)))
    if (group && closedGroups.includes(group.id)) toggleGroup(group.id, false)
    // bara när sidan byts, inte när användaren fäller ihop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])
  function toggleGroup(id: string, open: boolean) {
    setClosedGroups((prev) => {
      const next = open ? [...prev.filter((x) => x !== id), id] : prev.filter((x) => x !== id)
      try {
        localStorage.setItem(NAV_CLOSED_KEY, JSON.stringify(next))
      } catch {
        /* privat läge utan lagring: valet gäller tills sidan laddas om */
      }
      return next
    })
  }
  // Visningsnamn = det som står innan '@' i e-posten, t.ex. "anna@..." -> "anna".
  const displayName = email ? email.split('@')[0] : 'Personal'
  const locations = tenant?.locations ?? []
  const locationName = locations.find((l) => l.locationId === locationId)?.name ?? ''
  // Sidomenyns "Logga ut" frågar först (felrutorna nedan loggar ut direkt -
  // där går appen ändå inte att använda).
  const [confirmLogout, setConfirmLogout] = useState(false)
  const cancelLogout = useCallback(() => setConfirmLogout(false), [])

  // En gång per inloggning: väggen fylls med vinrött (samma vatten som
  // nyckeltalsrutorna). Sidbyten, flikbyten och omladdningar rör den inte.
  const [pour] = useState(sidebarShouldPour)
  const sidebarRef = useRef<HTMLElement>(null)
  const sidebarCanvas = useRef<HTMLCanvasElement>(null)
  const [poured, setPoured] = useState(!pour)
  const wall = useLiquidFill(sidebarRef, sidebarCanvas, {
    active: pour && status === 'ready',
    // Telefon: sidomenyn syns inte, så den fylls inte; flaggan sätts ändå (onStatic).
    enabled: !phone,
    fillMs: 1900,
    pourAt: 0.5,
    onProgress: (_, done) => {
      if (done) {
        sidebarPourDone()
        setPoured(true)
      }
    },
    onStatic: () => {
      sidebarPourDone()
      setPoured(true)
    },
  })

  // Sidan har EN rullning. Datorns meny är skärmhög och rullar för sig bara om
  // den inte ryms; då fick man två rullningar bredvid varandra (menyn och
  // sidan) och menyns var död när pekaren låg på sidan. Ryms den inte
  // släpps den därför in i sidans flöde (rullar med sidan) i stället.
  const [sidebarFlow, setSidebarFlow] = useState(false)
  useEffect(() => {
    const aside = sidebarRef.current
    const scroller = aside?.querySelector<HTMLElement>('.admin-sidebar-scroll')
    if (!aside || !scroller) return
    const measure = () => {
      if (!window.matchMedia('(min-width: 901px)').matches) {
        setSidebarFlow(false)
        return
      }
      // Menyns egen höjd, oavsett om den rullar eller flyter: panelens höjd
      // minus rullytans synliga del plus allt innehåll i den.
      const natural = aside.offsetHeight - scroller.clientHeight + scroller.scrollHeight
      const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--support-bar-h')) || 0
      setSidebarFlow(natural > window.innerHeight - 24 - bar)
    }
    measure()
    window.addEventListener('resize', measure)
    let ro: ResizeObserver | undefined
    let mo: MutationObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure)
      const watch = () => {
        ro?.disconnect()
        for (const child of Array.from(scroller.children)) ro?.observe(child)
      }
      watch()
      if (typeof MutationObserver !== 'undefined') {
        mo = new MutationObserver(watch)
        mo.observe(scroller, { childList: true })
      }
    }
    return () => {
      window.removeEventListener('resize', measure)
      ro?.disconnect()
      mo?.disconnect()
    }
  }, [status])

  // Den valda sidans mörka märke: ett enda märke som glider till raden man
  // valt (280 ms, --e-move) i stället för att bakgrunden hoppar mellan raderna.
  // Först efter vinfyllningen (en gång per inloggning); i en hopfälld grupp
  // tonar det bort. Minskad rörelse: hoppar direkt dit.
  const pillRef = useRef<HTMLSpanElement>(null)
  const [pill, setPill] = useState(false)
  const pillGroups = useRef<string[] | null>(null)
  useLayoutEffect(() => {
    const aside = sidebarRef.current
    const scroller = aside?.querySelector<HTMLElement>('.admin-sidebar-scroll')
    const mark = pillRef.current
    if (!poured || phone || status !== 'ready' || !scroller || !mark) {
      setPill(false)
      return
    }
    // Först alla mätningar, sedan alla skrivningar (ingen tvingad layout mitt
    // i en bildruta). Bara transform och opacity glider; storleken (alla rader
    // är lika breda och höga) sätts utan övergång och bara när den ändrats.
    const place = () => {
      const active = scroller.querySelector<HTMLElement>('.admin-nav-item.active')
      const shown = !!active && active.offsetWidth > 0
      let x = 0
      let y = 0
      let w = ''
      let h = ''
      let radius = ''
      let hidden = true
      if (active && shown) {
        const sr = scroller.getBoundingClientRect()
        const lr = active.getBoundingClientRect()
        x = Math.round(lr.left - sr.left + scroller.scrollLeft)
        y = Math.round(lr.top - sr.top + scroller.scrollTop)
        w = `${Math.round(lr.width)}px`
        h = `${Math.round(lr.height)}px`
        radius = getComputedStyle(active).borderRadius
        hidden = !!active.closest('.admin-nav-group.closed')
      }
      if (!shown) {
        mark.style.opacity = '0'
        return
      }
      const transform = `translate3d(${x}px, ${y}px, 0)`
      if (mark.style.width !== w) mark.style.width = w
      if (mark.style.height !== h) mark.style.height = h
      if (mark.style.borderRadius !== radius) mark.style.borderRadius = radius
      if (mark.style.transform !== transform) mark.style.transform = transform
      mark.style.opacity = hidden ? '0' : '1'
    }
    const first = !pill
    if (first || reducedMotion()) mark.classList.add('nav-pill--snap')
    place()
    setPill(true)
    let raf = 0
    let until = 0
    // En grupp som fälls ut eller ihop flyttar raderna under en stund: märket följer med.
    const follow = () => {
      mark.classList.add('nav-pill--snap')
      until = performance.now() + 420
      if (!raf) {
        const tick = () => {
          place()
          raf = performance.now() < until ? requestAnimationFrame(tick) : 0
          if (!raf && !reducedMotion()) mark.classList.remove('nav-pill--snap')
        }
        raf = requestAnimationFrame(tick)
      }
    }
    const unsnap = requestAnimationFrame(() => {
      if (!reducedMotion() && !raf) mark.classList.remove('nav-pill--snap')
    })
    if (pillGroups.current !== closedGroups) {
      if (pillGroups.current !== null) follow()
      pillGroups.current = closedGroups
    }
    let seen = false
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          if (seen) follow()
          seen = true
        })
      : null
    ro?.observe(scroller)
    window.addEventListener('resize', follow)
    return () => {
      cancelAnimationFrame(unsnap)
      if (raf) cancelAnimationFrame(raf)
      ro?.disconnect()
      window.removeEventListener('resize', follow)
    }
    // `pill` bara för första placeringen; inte en anledning att mäta om.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, closedGroups, poured, phone, status, tenant, sidebarFlow])

  // Det som väntar, vid sina sidor i menyn (också sedan larmrutan stängts).
  const counts = useWaitingCounts()
  const phoneNav = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.to === '/telefon')!
  const callbacks = useWaitingCallbacks(locationId, status === 'ready' && navVisible(phoneNav, tenant))
  const waiting = waitingByPath(counts, callbacks)

  const go = usePageTransition()
  // Sidövergången tar den nya bilden först när den nya sidan ritats.
  usePageCommit()
  const link = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      onClick={go(item.to)}
      data-vt="page"
      data-tour={item.tour}
      data-help={`nav:${item.to}`}
      // En länk till en del av en sida (#) markeras inte: sidan själv (Inställningar) är aktiv.
      className={({ isActive }) => (isActive && !item.to.includes('#') ? 'admin-nav-item active' : 'admin-nav-item')}
      aria-label={waiting[item.to] ? waitingLabel(item, waiting[item.to]) : undefined}
    >
      <Icon name={item.icon} size={18} className="admin-nav-icon" />
      <span className="admin-nav-label">{item.label}</span>{waiting[item.to] ? ' ' : null}
      <CountPill count={waiting[item.to] ?? 0} />
    </NavLink>
  )

  return (
    <GuideProvider
      user={sub ?? email ?? null}
      context={{
        isOwner: tenant?.role === 'owner_user',
        features: tenant?.entitlements.features ?? {},
        locations: locations.length,
        allows: (path) => roleAllows(path, tenant),
      }}
      autoStart={status === 'ready' && import.meta.env.MODE !== 'test'}
    >
    <div className="admin-shell">
      <a
        className="skip-link"
        href="#innehall"
        onClick={(e) => {
          e.preventDefault()
          const main = document.querySelector<HTMLElement>('.admin-main')
          if (!main) return
          main.tabIndex = -1
          main.focus()
        }}
      >
        Till innehållet
      </a>
      {support && <SupportBar support={support} onLogout={logout} />}
      <ShellPalette onLogout={() => setConfirmLogout(true)} />
      {/* Telefonens rad överst: märket, restaurangen, sök och hjälp (menyn är längst ner; ljud och tema ligger i Mer). */}
      <header className="admin-mobilebar">
        <span className="admin-mobilebar-brand">
          <BrandWordmark height={18} />
        </span>
        <span
          className="admin-mobilebar-name"
          title={[tenant?.name, locations.length > 1 ? locationName : ''].filter(Boolean).join(' · ') || undefined}
        >
          {tenant?.name ?? ''}
          {locations.length > 1 && locationName && <span className="admin-mobilebar-place"> · {locationName}</span>}
        </span>
        {phone && status === 'ready' && <MobilebarTools />}
      </header>
      {/* Även vid fel: Logga ut och resten av menyn finns kvar, som i sidomenyn. */}
      {phone && (status === 'ready' || status === 'error') && (
        <BottomNav
          tenant={tenant}
          locationId={locationId}
          person={{ name: displayName, role: support ? 'Booqy-support' : primaryGroupLabel(tenant ? [tenant.role] : groups) }}
          email={email}
          intro={pour}
          waiting={waiting}
          onLogout={() => setConfirmLogout(true)}
        />
      )}
      <aside
        id="admin-sidebar"
        ref={sidebarRef}
        className={`admin-sidebar${poured ? ' admin-sidebar--full' : ' admin-sidebar--pouring'}${sidebarFlow ? ' admin-sidebar--flow' : ''}${pill ? ' has-pill' : ''}`}
        onPointerMove={(e) => {
          if (poured || Math.random() > 0.2) return
          const rect = e.currentTarget.getBoundingClientRect()
          wall.touch((e.clientX - rect.left) / rect.width, 0.4)
        }}
      >
        {pour && !poured && <canvas ref={sidebarCanvas} className="admin-sidebar-liquid" aria-hidden="true" />}
        {/* Allt i menyn ligger i en egen rullyta: glaset (linsen) stannar på
            panelen, och telefonens låda går att rulla till sista raden. */}
        <div className="admin-sidebar-scroll">
        <span ref={pillRef} className="nav-pill" aria-hidden="true" />
        <div className="admin-logo">
          <span className="admin-logo-badge" aria-hidden="true">
            <BrandMark />
          </span>
          <span className="admin-logo-text">
            <span className="admin-logo-brand">
              <BrandWordmark height={22} />
              <span className="admin-logo-tag">ADMIN</span>
            </span>
            <span className="admin-logo-name">{tenant?.name ?? ''}</span>
          </span>
        </div>

        {locations.length > 1 && (
          <div className="admin-location-picker" data-tour="location-picker">
            <label htmlFor="admin-location">Plats</label>
            <Select
              id="admin-location"
              value={locationId ?? ''}
              onChange={(e) => {
                // Sidan byggs om för den nya platsen: osparat skulle försvinna.
                const id = e.target.value
                requestLeave(() => selectLocation(id))
              }}
            >
              {locations.map((l) => (
                <option key={l.locationId} value={l.locationId}>
                  {l.name || 'Namnlös plats'}
                </option>
              ))}
            </Select>
          </div>
        )}

        <nav className="admin-nav" aria-label="Huvudmeny">
          {NAV_GROUPS.map((group) => {
            const items = group.items.filter((item) => navVisible(item, tenant))
            if (items.length === 0) return null
            const headingId = `nav-group-${group.id}`
            const listId = `nav-list-${group.id}`
            // Öppen från början; hopfälld bara om användaren har fällt ihop den.
            const open = !group.label || !closedGroups.includes(group.id)
            const links = items.map(link)
            return (
              <div
                key={group.id}
                className={open ? 'admin-nav-group' : 'admin-nav-group closed'}
                role={group.label ? 'group' : undefined}
                aria-labelledby={group.label ? headingId : undefined}
              >
                {group.label ? (
                  <>
                    <button
                      type="button"
                      className="admin-nav-heading admin-nav-toggle"
                      id={headingId}
                      aria-expanded={open}
                      aria-controls={listId}
                      onClick={() => toggleGroup(group.id, open)}
                    >
                      {group.label}
                      {/* Hopfälld grupp: en prick säger att något väntar i den. */}
                      {!open && items.some((i) => waiting[i.to]) && <span className="nav-waiting-dot" aria-hidden="true" />}
                      <Icon name="chevron-down" size={14} className="admin-nav-chevron" />
                    </button>
                    <div className="admin-nav-items" id={listId}>
                      <div>{links}</div>
                    </div>
                  </>
                ) : (
                  links
                )}
              </div>
            )
          })}
        </nav>

        <div className="admin-sidebar-spacer" />

        <nav className="admin-nav admin-nav--bottom" aria-label="Inställningar och hjälp">
          {NAV_FOOTER.filter((item) => navVisible(item, tenant)).map(link)}
        </nav>

        <DesktopHint />

        <div className="admin-user">
          <div className="admin-user-row" title={email ?? undefined}>
            <MyAvatarButton name={displayName} email={email} />
            {/* Rollen enligt servern när restaurangen är laddad. Booqy-support har inget eget konto att ställa in. */}
            {support ? (
              <span className="admin-user-name">
                {displayName} <span className="admin-user-role">Booqy-support</span>
              </span>
            ) : (
              <NavLink to="/konto" className="admin-user-name" title="Mitt konto">
                {displayName}{' '}
                <span className="admin-user-role">{primaryGroupLabel(tenant ? [tenant.role] : groups)}</span>
              </NavLink>
            )}
          </div>
          <button
            type="button"
            className="admin-logout"
            aria-haspopup="dialog"
            onClick={() => setConfirmLogout(true)}
          >
            <Icon name="logout" size={16} />
            Logga ut
          </button>
        </div>
        </div>
      </aside>
      {confirmLogout && <LogoutConfirm onConfirm={logout} onCancel={cancelLogout} />}
      {/* Ny onlinebeställning: ljud och rutan, på varje sida (shared/orderAlert). */}
      <OrderAlert />
      <Toasts />

      <div className="admin-right">
        <BusyBar />
        <LeaveGuard />
        {status === 'error' && error ? (
          <main className="admin-main">
            <section className="admin-card table-card tenant-notice" role="alert">
              <h2 className="card-title">{TENANT_ERROR[error].title}</h2>
              {error === 'unavailable' ? (
                <ErrorNote text={booqyFaultText(TENANT_ERROR[error].text)} onRetry={() => void refresh()} />
              ) : (
                <p className="cell-muted">{TENANT_ERROR[error].text}</p>
              )}
              <div className="row-actions">
                {asksContact(TENANT_ERROR[error].text) && <ContactBooqy />}
                {error !== 'unavailable' && (
                  <button type="button" className="btn outline square" onClick={logout}>
                    Logga ut
                  </button>
                )}
              </div>
            </section>
          </main>
        ) : status === 'ready' ? (
          <MotionScope>
            {!support && <DpaBanner />}
            {/* Sidans kod hämtas när den öppnas (App.tsx); under tiden samma skelett som när restaurangen hämtas. */}
            <PageBoundary resetKey={`${locationId ?? ''}${pathname}`}>
              <Suspense fallback={<main className="admin-main"><SkelPage label="Hämtar sidan"><SkelTiles /><SkelCard rows={5} /></SkelPage></main>}>
                <RoleGate>
                  <Outlet key={locationId ?? 'no-location'} />
                </RoleGate>
              </Suspense>
            </PageBoundary>
          </MotionScope>
        ) : (
          <main className="admin-main">
            <SkelPage label="Hämtar restaurangen">
              <SkelTiles />
              <SkelCard rows={5} />
            </SkelPage>
          </main>
        )}
      </div>
      {/* Sist: den ligger över sidan, och Tab når den efter innehållet. */}
      <HelpChat />
    </div>
    </GuideProvider>
  )
}

/** ⌘K: sidorna man får se, några åtgärder och de senast besökta sidorna. */
function ShellPalette({ onLogout }: { onLogout: () => void }) {
  const navigate = useGuardedNavigate()
  const { tenant, locationId } = useTenant()
  const { start } = useGuide()
  const items = useCallback((): PaletteItem[] => {
    const nav = visibleNav(tenant)
    const canBook = nav.some((n) => n.to === '/bokningar')
    const actions: PaletteItem[] = [
      ...(canBook
        ? [{ id: 'a-booking', group: 'Åtgärder' as const, label: 'Ny bokning', icon: 'plus' as const, keywords: 'boka bord gäst', run: () => navigate('/bokningar/ny') }]
        : []),
      ...(nav.some((n) => n.to === '/personal')
        ? [{ id: 'a-staff', group: 'Åtgärder' as const, label: 'Bjud in personal', icon: 'staff' as const, keywords: 'medarbetare anställd användare inloggning', run: () => { requestPageAction('invite-staff'); navigate('/personal') } }]
        : []),
      ...(nav.some((n) => n.to === '/meny')
        ? [{ id: 'a-dish', group: 'Åtgärder' as const, label: 'Lägg till rätt', icon: 'dish' as const, keywords: 'meny mat', run: () => { requestPageAction('new-dish'); navigate('/meny') } }]
        : []),
      ...(supportOf(tenant)
        ? []
        : [{ id: 'a-account', group: 'Åtgärder' as const, label: 'Mitt konto', icon: 'lock' as const, keywords: 'tvåstegsinloggning tvåfaktor 2fa kod autentiseringsapp lösenord', run: () => navigate('/konto') }]),
      { id: 'a-look', group: 'Åtgärder', label: 'Utseende och ljud', hint: 'Inställningar', icon: 'gear', keywords: 'mörkt ljust tema klickljud', run: () => navigate('/installningar#utseende') },
      { id: 'a-guide', group: 'Åtgärder', label: 'Starta guiden', icon: 'book', keywords: 'hjälp introduktion', run: start },
      ...(helpChatEnabled()
        ? [{ id: 'a-ask', group: 'Åtgärder' as const, label: 'Fråga Booqy', icon: 'help' as const, keywords: 'hjälpassistenten chatt fråga hur gör jag assistent', run: () => openHelpChat() }]
        : []),
      { id: 'a-logout', group: 'Åtgärder', label: 'Logga ut', icon: 'logout', searchOnly: true, run: onLogout },
    ]
    const goto: PaletteItem[] = nav.map((n) => ({ id: `n-${n.to}`, group: 'Gå till', label: n.label, icon: n.icon, keywords: n.keywords, run: () => navigate(n.to) }))
    // Inställningarnas grenar och blad: syns när man söker, leder rätt in.
    const settings: PaletteItem[] = BRANCHES.filter((b) => branchVisible(b, tenant)).flatMap((b) => [
      {
        id: `s-${b}`, group: 'Inställningar' as const, label: BRANCH_LABEL[b], hint: treeOf(b).label, icon: 'gear' as const, searchOnly: true,
        keywords: LEAVES.filter((l) => l.branch === b && leafVisible(l, tenant)).map((l) => l.label).join(' '),
        run: () => navigate(`/installningar#${b}`),
      },
      ...LEAVES.filter((l) => l.branch === b && l.label !== BRANCH_LABEL[b] && leafVisible(l, tenant)).map((l) => ({
        id: `s-${b}-${l.label}`, group: 'Inställningar' as const, label: l.label, hint: BRANCH_LABEL[b], icon: 'gear' as const, searchOnly: true,
        keywords: l.keywords,
        run: () => navigate(`/installningar#${b}`, { state: { leaf: l.label } }),
      })),
    ])
    const here = window.location.pathname
    const recent: PaletteItem[] = recentPages()
      .filter((p) => p !== here)
      .map((p) => nav.find((n) => onItem(p, n)))
      .filter((n): n is NavItem => Boolean(n))
      .filter((n, i, arr) => arr.indexOf(n) === i)
      .slice(0, 4)
      .map((n) => ({ id: `r-${n.to}`, group: 'Senaste', label: n.label, icon: n.icon, run: () => navigate(n.to) }))
    return [...actions, ...goto, ...settings, ...recent]
  }, [tenant, navigate, start, onLogout])
  const nav = visibleNav(tenant)
  const canBook = nav.some((n) => n.to === '/bokningar')
  const canGuests = nav.some((n) => n.to === '/kunder')
  const timezone = tenant?.locations.find((l) => l.locationId === locationId)?.timezone
  const bookings = useCallback(async (): Promise<PaletteItem[]> => {
    const place = locationId ?? MOCK_LOCATION_ID
    const [list, tables] = await Promise.all([
      listReservations(place, todayIn(timezone)),
      // Utan planritningen visas bokningen ändå, med bordets antal.
      loadTables(place).catch(() => null),
    ])
    const labels = tables && new Map(tables.map((t) => [t.tableId, t.label]))
    return list
      .filter((r) => !isCancelled(r.status) && r.status !== 'expired')
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((r) => {
        const own = bookingLabels(r, labels)
        return {
          id: `b-${r.reservationId}`,
          group: 'Bokningar idag' as const,
          label: r.customerName || 'Gäst',
          hint: `${r.startTime} · ${r.partySize} pers · ${tableNames(r.tableIds, own)}`,
          icon: 'calendar' as const,
          match: (q: string) => matchesBooking(r, q, r.tableIds.map((id) => own?.get(id) ?? id)),
          run: () => navigate('/bokningar', { state: { open: r.reservationId } }),
        }
      })
  }, [locationId, timezone, navigate])
  const guestSearch = useCallback((search: string) => navigate('/kunder', { state: { search } }), [navigate])
  return <CommandPalette items={items} bookings={canBook ? bookings : undefined} onGuestSearch={canGuests ? guestSearch : undefined} />
}
