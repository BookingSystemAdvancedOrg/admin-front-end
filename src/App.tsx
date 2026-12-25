import { lazy, Suspense } from 'react'
import { Loading } from './shared/Loading'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AdminLayout } from './shared/AdminLayout'
import { pages } from './pages'
import { RoleGate } from './shared/RoleGate'
import { PageBoundary } from './shared/PageBoundary'
import { DownloadRedirect } from './features/installningar/DownloadRedirect'

const OversiktPage = lazy(pages.oversikt)
const BokningarPage = lazy(pages.bokningar)
const NewBookingPage = lazy(pages.nyBokning)
const BestallningarPage = lazy(pages.bestallningar)
const KitchenFullscreenPage = lazy(() => import('./features/bestallningar/KitchenFullscreenPage'))
const MenyPage = lazy(pages.meny)
const CateringkalkylPage = lazy(pages.cateringkalkyl)
const CateringPage = lazy(pages.catering)
const CateringRequestPage = lazy(pages.cateringRequest)
const LayoutEditorPage = lazy(pages.layout)
const InstallningarPage = lazy(pages.installningar)
const HjalpPage = lazy(pages.hjalp)
const MarknadsforingPage = lazy(pages.marknadsforing)
const StatistikPage = lazy(pages.statistik)
const AvtalPage = lazy(pages.avtal)
const KontoPage = lazy(pages.konto)
const PersonalPage = lazy(pages.personal)
const PersonalliggarePage = lazy(pages.personalliggare)
const PersonalliggareKioskPage = lazy(pages.personalliggareKiosk)
const GasterPage = lazy(pages.gaster)
const PresentkortPage = lazy(pages.presentkort)
const TelefonPage = lazy(pages.telefon)
const EvenemangPage = lazy(pages.evenemang)
const TakeOrderPage = lazy(pages.bordsbestallning)


/**
 * Stripe skickar tillbaka ägaren hit efter onboardingen (return/refresh-URL:er
 * som backend bygger: ADMIN_APP_URL/settings/payments?stripe=return|refresh).
 * Frågesträngen följer med till Inställningar, som visar resultatet.
 */
function StripeReturn() {
  const { search } = useLocation()
  return <Navigate to={`/installningar${search}#betalningar`} replace />
}

/**
 * Admin-panelen (skyddad av RequireAuth i main.tsx). AdminLayout ritar
 * sidebaren och lägger varje sida i <Outlet />; okända sökvägar skickas
 * tillbaka till översikten istället för att visa 404.
 */
function App() {
  return (
    <Routes>
      {/* Kioskläget för personalliggaren: helskärm utan sidomeny, bara för plan och behörighet som sidan själv. */}
      <Route
        path="personalliggare/kiosk"
        element={(
          <RoleGate>
            <PageBoundary resetKey="kiosk" screen>
              <Suspense fallback={<Loading variant="screen" label="Hämtar" />}>
                <PersonalliggareKioskPage />
              </Suspense>
            </PageBoundary>
          </RoleGate>
        )}
      />
      {/* Köksskärmen i helskärm: inget skal, samma plan och behörighet som Beställningar. */}
      <Route
        path="bestallningar/kok"
        element={(
          <RoleGate>
            <PageBoundary resetKey="kok">
              <Suspense fallback={<Loading variant="screen" label="Hämtar" />}>
                <KitchenFullscreenPage />
              </Suspense>
            </PageBoundary>
          </RoleGate>
        )}
      />
      <Route element={<AdminLayout />}>
        <Route index element={<OversiktPage />} />
        <Route path="statistik" element={<StatistikPage />} />
        <Route path="bokningar" element={<BokningarPage />} />
        <Route path="bokningar/ny" element={<NewBookingPage />} />
        <Route path="bestallningar" element={<BestallningarPage />} />
        <Route path="bestallningar/bord/ny" element={<TakeOrderPage />} />
        <Route path="bestallningar/bord/:tabId/lagg-till" element={<TakeOrderPage />} />
        <Route path="meny" element={<MenyPage />} />
        <Route path="cateringkalkyl" element={<CateringkalkylPage />} />
        <Route path="catering" element={<CateringPage />} />
        <Route path="catering/:locationId/:requestId" element={<CateringRequestPage />} />
        <Route path="personal" element={<PersonalPage />} />
        <Route path="personalliggare" element={<PersonalliggarePage />} />
        <Route path="telefon" element={<TelefonPage />} />
        <Route path="telefon/samtal/:callId" element={<TelefonPage />} />
        <Route path="layout" element={<LayoutEditorPage />} />
        <Route path="kunder" element={<GasterPage />} />
        {/* Gäster heter nu Kunder: gamla länkar och bokmärken. */}
        <Route path="gaster/*" element={<Navigate to="/kunder" replace />} />
        <Route path="presentkort" element={<PresentkortPage />} />
        <Route path="evenemang" element={<EvenemangPage />} />
        <Route path="evenemang/:eventId" element={<EvenemangPage />} />
        <Route path="evenemang/:eventId/inslapp/:occurrenceId" element={<EvenemangPage />} />
        <Route path="marknadsforing" element={<MarknadsforingPage />} />
        <Route path="installningar" element={<InstallningarPage />} />
        <Route path="hjalp" element={<HjalpPage />} />
        <Route path="ladda-ner" element={<DownloadRedirect />} />
        <Route path="avtal" element={<AvtalPage />} />
        <Route path="konto" element={<KontoPage />} />
        <Route path="settings/payments" element={<StripeReturn />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default App
