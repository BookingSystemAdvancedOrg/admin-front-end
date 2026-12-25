import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { canOpen } from '../../shared/access'
import { Icon } from '../../shared/Icon'
import { SERVICE_MAX_BACKOFF_MS, useLiveRefresh } from '../../shared/live'
import { useLocationId } from '../../shared/location'
import { BusyBar } from '../../shared/motion/BusyBar'
import { NoLocation } from '../../shared/NoLocation'
import { acknowledgeKind, feedOrders, useOrderAlerts } from '../../shared/orderAlert/store'
import { useOrderWatch } from '../../shared/orderAlert/watch'
import { useTables } from '../../shared/tables'
import { hasFeature, useTenant } from '../../shared/tenant'
import { useWakeLock } from '../../shared/useWakeLock'
import { Loading } from '../../shared/Loading'
import { useAuth } from '../auth/useAuth'
import { kdsSource, kdsStation, saveKdsSource, saveKdsStation } from './kdsChoice'
import { KitchenDisplay } from './KitchenDisplay'
import { clock, listOrders } from './ordersApi'
import type { Order } from './ordersApi'
import { PrinterFault } from './PrinterFault'
import { useNow } from './ticketTime'
import './bestallningar.css'

const ORDERS_EVERY_MS = 10_000
const BACK = '/bestallningar?vy=kok'

/**
 * Köksskärmen i helskärm (/bestallningar/kok): stationsraden, klockan och
 * bongarna, inget skal. Nya beställningar ljuder men öppnar ingen ruta.
 */
export default function KitchenFullscreenPage() {
  const { sub } = useAuth()
  const { tenant } = useTenant()
  const { locationId, resolving } = useLocationId(sub)
  const { labels } = useTables(locationId)
  const refused = useWakeLock()
  const now = useNow()
  const [station, setStation] = useState(kdsStation)
  const [source, setSource] = useState<string | null>(kdsSource)
  const [orders, setOrders] = useState<Order[]>([])
  const [date, setDate] = useState<string>()

  const enabled = Boolean(locationId) && Boolean(tenant) && hasFeature(tenant, 'ordering') && canOpen(tenant, 'bestallningar')
  const refresh = useCallback(async () => {
    if (!locationId) return
    try {
      const startedAt = Date.now()
      const list = await listOrders(locationId)
      feedOrders(locationId, list.orders, 'page', { startedAt })
      setOrders(list.orders)
      setDate(list.date)
    } catch {
      // Bongarna visar själva sina fel; hämttiderna står kvar.
      return false
    }
  }, [locationId])
  useEffect(() => void refresh(), [refresh])
  useLiveRefresh(refresh, { enabled: Boolean(locationId), everyMs: ORDERS_EVERY_MS, maxBackoffMs: SERVICE_MAX_BACKOFF_MS })
  // Tar över när skärmen är dold, så att ljudet hörs ändå.
  useOrderWatch(locationId, enabled)
  const { muted } = useOrderAlerts()
  // Det som ljudit här har setts: rutan ska inte dyka upp när helskärmen stängs.
  useEffect(() => () => acknowledgeKind('orders'), [])

  const tableIds = useMemo(() => new Map(orders.filter((o) => o.tableId).map((o) => [o.orderId, o.tableId!])), [orders])
  const readyTimes = useMemo(
    () => new Map(orders.filter((o) => o.readyEstimate).map((o) => [o.orderId, o.readyEstimate!])),
    [orders],
  )
  const tools = (
    <div className="kds-tools">
      {refused && <span className="kds-sleep" role="status">Skärmen kan slockna</span>}
      <span className="kds-clock">{clock(new Date(now).toISOString())}</span>
      <Link className="kds-close" to={BACK} aria-label="Stäng helskärm">
        <Icon name="close" size={24} />
      </Link>
    </div>
  )

  return (
    <main className="kds-screen">
      <BusyBar />
      <h1 className="sr-only">Köksskärm</h1>
      <PrinterFault locationId={locationId} />
      {locationId ? (
        <KitchenDisplay locationId={locationId} station={station} source={source} labels={labels} tableIds={tableIds}
          date={date} readyTimes={readyTimes} tools={tools} muted={muted}
          onStation={(next) => { saveKdsStation(next); setStation(next) }}
          onSource={(next) => { saveKdsSource(next); setSource(next) }} />
      ) : (
        <>
          {tools}
          {resolving || !tenant ? <Loading variant="screen" label="Hämtar" /> : <NoLocation />}
        </>
      )}
    </main>
  )
}
