import { Navigate } from 'react-router-dom'
import { isDesktopShell } from '../../shared/desktopDownloads'
import { inPhoneApp } from '../appinstall/install'

/**
 * Länkar till /ladda-ner: i webbläsaren till kortet Skrivbordsappen (på telefonen
 * öppnas guiden för hemskärmen där), i den installerade appen till startsidan.
 */
export function DownloadRedirect() {
  return <Navigate to={isDesktopShell() || inPhoneApp() ? '/' : '/installningar#skrivbordsappen'} replace />
}
