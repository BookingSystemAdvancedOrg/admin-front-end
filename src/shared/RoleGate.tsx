import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { roleAllows } from './nav'
import { planAllows } from './plan'
import { supportAllowsPath, supportOf } from './support'
import { useTenant } from './tenant'

/**
 * Sidor som inte ingår i restaurangens plan finns inte: adressen, ett
 * bokmärke eller en funktion som Booqy tar bort medan sidan är öppen leder
 * tyst till Översikt (planAllows, plan.ts).
 *
 * Personal som öppnar en sida de inte har behörighet till (adressen, ett
 * gammalt bokmärke, eller ägaren tar bort behörigheten medan sidan är öppen)
 * skickas till Översikt med en kort förklaring, i stället för att se en halv sida.
 * Förklaringen står kvar på Översikt (även om guiden startar) och försvinner
 * vid nästa sidbyte.
 */
export function RoleGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const { tenant } = useTenant()
  // En sida som inte ingår i planen finns inte: tyst till Översikt, utan
  // förklaring (Booqy kan ta bort en funktion medan sidan är öppen).
  if (!planAllows(pathname, tenant)) return <Navigate to="/" replace />
  // Booqy-support: sidor om pengar, konton och avtal finns inte, tyst till Översikt.
  if (supportOf(tenant) && !supportAllowsPath(pathname)) return <Navigate to="/" replace />
  return <AreaGate pathname={pathname}>{children}</AreaGate>
}

function AreaGate({ pathname, children }: { pathname: string; children: ReactNode }) {
  const { tenant } = useTenant()
  const blocked = !roleAllows(pathname, tenant)
  const [notice, setNotice] = useState(false)
  useEffect(() => {
    if (blocked) setNotice(true)
    else if (pathname !== '/') setNotice(false)
  }, [blocked, pathname])
  if (blocked) return <Navigate to="/" replace />
  return (
    <>
      {notice && pathname === '/' && (
        <div className="role-notice-wrap">
          <p className="role-notice" role="status">
            Du har inte behörighet till den sidan. Be ägaren om behörighet.
          </p>
        </div>
      )}
      {children}
    </>
  )
}
