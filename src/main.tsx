import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ScrollToTop } from './shared/ScrollToTop'
import '@booqy/brand/styles.css'
import './index.css'
import { installPress } from './shared/press'
import { installOrderAlertAudio } from './shared/orderAlert/alertSound'
import { installOrderAlertKeys } from './shared/orderAlert/store'
import { installDialogOrigin } from './shared/motion/origin'
import { installTableLabels } from './shared/tableLabels'
import { installGlide } from './shared/glide'
import { installLiquidGlass } from './shared/liquidGlass/engine'
import { ADMIN_GLASS } from './shared/liquidGlass/registry'
import { installDesktopGlass } from './shared/desktopGlass'
import { installFileDropGuard } from './shared/fileDrop'
import { startUpdateNotice } from './shared/updateNotice'
import { BUILT_N } from './whatsNew'
import { hasUnsaved } from './shared/unsaved'
import { installPwa } from './shared/pwa'
import App from './App.tsx'
import { AuthProvider } from './features/auth/AuthContext.tsx'
import { RequireAuth } from './features/auth/RequireAuth.tsx'
import LoginPage from './features/auth/LoginPage.tsx'
import NewPasswordPage from './features/auth/NewPasswordPage.tsx'
import ForgotPasswordPage from './features/auth/ForgotPasswordPage.tsx'
import ResetPasswordPage from './features/auth/ResetPasswordPage.tsx'
import CookiesPage from './features/cookies/CookiesPage.tsx'
import SupportPage from './features/support/SupportPage.tsx'
import { SupportEndedGate } from './features/support/SupportEndedPage.tsx'
// Rörelsens tider och kurvor, tryck, menyer och dialoger (efter appens stilar).
import './shared/motion/motion.css'
// Riktigt glas (lins i stället för oskärpa): efter ytornas egna regler.
import './shared/liquidGlass/liquid-glass.css'
// Sist: inga kanter någonstans (shared/edges.css vinner över allt ovan).
import './shared/edges.css'

// Top-level router. Only /logga-in, /nytt-losenord, the forgot-password
// pages (/glomt-losenord, /aterstall-losenord - the emailed reset link), /cookies
// and /support (Booqy's one-time support link) are reachable while signed out; everything else is the admin panel (App.tsx)
// and is gated by RequireAuth, which redirects signed-out visitors to
// /logga-in.
installPress()
// Larmet för nya beställningar: varje tryck (även Logga in) håller dess ljud vaket.
installOrderAlertAudio()
// Escape stänger rutan Ny beställning före alla dialoger under den (installeras först).
installOrderAlertKeys()
installDialogOrigin()
installTableLabels()
installGlide()
// Riktigt glas: en lins böjer det som ligger bakom, ingen oskärpa (shared/liquidGlass).
installLiquidGlass({ registry: ADMIN_GLASS })
installDesktopGlass()
// En fil som släpps bredvid en släppyta öppnas inte i webbläsaren (appen lämnas inte).
installFileDropGuard()
// "Ny version finns" efter en deploy (bara i bygget, inte i npm run dev).
// Osparade utkast (bordskarta) frågas om innan omladdningen.
// Rutan listar även det som är nytt sedan det här bygget (src/whatsNew.ts).
if (import.meta.env.PROD) startUpdateNotice({ hasUnsaved, whatsNew: { since: BUILT_N } })
// Appen på telefonen: service worker och installationsknappen (bara i bygget).
if (import.meta.env.PROD) installPwa()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ScrollToTop />
      <AuthProvider>
       <SupportEndedGate>
        <Routes>
          <Route path="/logga-in" element={<LoginPage />} />
          <Route path="/nytt-losenord" element={<NewPasswordPage />} />
          <Route path="/glomt-losenord" element={<ForgotPasswordPage />} />
          <Route path="/aterstall-losenord" element={<ResetPasswordPage />} />
          <Route path="/cookies" element={<CookiesPage />} />
          <Route path="/support" element={<SupportPage />} />
          <Route
            path="/*"
            element={
              <RequireAuth>
                <App />
              </RequireAuth>
            }
          />
        </Routes>
       </SupportEndedGate>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
