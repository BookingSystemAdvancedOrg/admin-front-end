import { useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { FloorBooking } from '../layout-editor/FloorBooking'
import { BackButton } from '../../shared/BackButton'
import { currentLocation, useTenant } from '../../shared/tenant'
import { NewReservationModal } from './NewReservationModal'
import { todayIn } from './bookingsApi'
import type { Reservation } from './bookingsApi'
import '../layout-editor/floor-booking.css'

/**
 * Bokningar, Ny bokning: personalen bokar på bordskartan (telefon eller
 * drop-in). Det är det enda stället där personalen bokar ett bord; Layout
 * redigerar bara planen. ?typ=dropin börjar på drop-in. ?datum=YYYY-MM-DD
 * börjar på Bokningars dag och
 * ?bord=<id>[,<id>] (länken "Bord 3" från Bokningar, Översikt eller Kön)
 * markerar bokningens bord. Saknar platsen publicerad bordskarta bokas
 * tid och bord ur listan i stället. En sparad bokning går tillbaka till
 * Bokningar, där den markeras i listan.
 */
export default function NewBookingPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const tenantState = useTenant()
  const { locationId } = tenantState
  const today = todayIn(currentLocation(tenantState)?.timezone)
  const tableParam = params.get('bord')
  const date = params.get('datum')
  const channel = params.get('typ') === 'dropin' ? ('walk_in' as const) : ('phone' as const)
  const focus = useMemo(
    () => (tableParam ? { tableIds: tableParam.split(',').filter(Boolean), date } : null),
    [tableParam, date],
  )
  const done = (created: Reservation) => navigate('/bokningar', { state: { created } })

  return (
    <FloorBooking
      title="Ny bokning"
      actions={<BackButton to="/bokningar" />}
      focus={focus}
      initialDate={date}
      initialChannel={channel}
      onCreated={done}
      fallback={
        locationId ? (
          <NewReservationModal
            inline
            initialSource={channel}
            locationId={locationId}
            initialDate={date ?? today}
            today={today}
            timezone={currentLocation(tenantState)?.timezone ?? null}
            onCreated={done}
            onCancel={() => navigate('/bokningar')}
          />
        ) : undefined
      }
    />
  )
}
