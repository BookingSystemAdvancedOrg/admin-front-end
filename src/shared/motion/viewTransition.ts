import { useCallback, useLayoutEffect } from 'react'
import type { MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import type { NavigateOptions } from 'react-router-dom'

/**
 * Sidbyten och temabyten som en vy-övergång (View Transitions API). Admin
 * körs med BrowserRouter (inte en data-router), så react-routers egen
 * `viewTransition` gör inget här: vi startar övergången själva.
 * BrowserRouter lägger varje sidbyte i React.startTransition, och flushSync
 * tvingar inte fram en sådan uppdatering. Övergångens uppdatering väntar
 * därför tills den nya platsen faktiskt ritats (usePageCommit i skalet
 * säger till), högst PAGE_COMMIT_MS, så att den nya bilden är den nya sidan.
 * Utan API:t (Firefox, äldre Safari, jsdom) byts sidan direkt som förut.
 * Rörelsen bor i motion.css (::view-transition-*), även minskad rörelse.
 */
type VTDocument = Document & { startViewTransition?: (update: () => void | Promise<void>) => { finished: Promise<void> } }

/** Längsta väntan på att den nya sidan ritats innan övergången går ändå. */
export const PAGE_COMMIT_MS = 300

let pendingCommit: (() => void) | null = null

/** Den nya platsen är ritad: släpp en övergång som väntar på den. */
export function pageCommitted(): void {
  const done = pendingCommit
  pendingCommit = null
  done?.()
}

/**
 * I skalet (AdminLayout): säger till när en ny plats (location.key) har
 * ritats, så att sidövergången tar den nya bilden först då.
 */
export function usePageCommit(): void {
  const { key } = useLocation()
  useLayoutEffect(() => {
    pageCommitted()
  }, [key])
}

/**
 * Byter sida och väntar tills den nya sidan ritats (eller PAGE_COMMIT_MS).
 * Används som uppdateringen i en vy-övergång.
 */
export function navigateAndCommit(navigate: () => void): Promise<void> {
  pageCommitted()
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      if (pendingCommit === done) pendingCommit = null
      resolve()
    }, PAGE_COMMIT_MS)
    const done = () => {
      window.clearTimeout(timer)
      resolve()
    }
    pendingCommit = done
    navigate()
  })
}

export function canViewTransition(): boolean {
  return typeof document !== 'undefined' && typeof (document as VTDocument).startViewTransition === 'function'
}

/**
 * Kör `update` i en vy-övergång om det går, annars direkt. `kind` blir data-vt
 * på <html> under övergången. En synkron uppdatering ritas med flushSync; en
 * som ger ett löfte (navigateAndCommit) får övergången att vänta på det.
 */
export function startViewTransition(update: () => void | Promise<void>, kind = 'page'): void {
  const doc = document as VTDocument
  if (!canViewTransition()) {
    void update()
    return
  }
  const root = document.documentElement
  root.dataset.vt = kind
  try {
    const t = doc.startViewTransition!(() => {
      let out: void | Promise<void> = undefined
      flushSync(() => {
        out = update()
      })
      return out
    })
    void t.finished.finally(() => {
      if (root.dataset.vt === kind) delete root.dataset.vt
    })
  } catch {
    delete root.dataset.vt
    void update()
  }
}

/**
 * onClick för en länk (sidomenyn, telefonens meny, Tillbaka): byter sida i en
 * vy-övergång. Ett klick med Cmd/Ctrl/Shift (ny flik) eller till samma sida
 * går som vanligt. LeaveGuard fångar klicket först (capture) när något är
 * osparat, så frågan om osparade ändringar kommer som förut.
 */
export function usePageTransition(): (to: string, opts?: NavigateOptions) => (e: MouseEvent<HTMLAnchorElement>) => void {
  const navigate = useNavigate()
  const here = useLocation()
  return useCallback(
    (to: string, opts?: NavigateOptions) => (e: MouseEvent<HTMLAnchorElement>) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      if (!canViewTransition()) return
      const target = e.currentTarget.getAttribute('target')
      if (target && target !== '_self') return
      const url = new URL(e.currentTarget.getAttribute('href') ?? '', window.location.href)
      if (url.pathname === here.pathname && url.search === here.search) return
      e.preventDefault()
      startViewTransition(() => navigateAndCommit(() => navigate(to, opts)), 'page')
    },
    [navigate, here.pathname, here.search],
  )
}
