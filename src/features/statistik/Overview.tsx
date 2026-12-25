import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ColumnChart } from './charts'
import { STATS_REFRESH_MS, WEEKDAY_LABELS } from './insights'
import type { InsightsResponse } from './insights'
import { fetchInsights, insightsQuery } from './insightsApi'
import type { InsightsQuery } from './insightsApi'
import { sampleInsights } from './insightsSample'
import { Card } from './parts'
import { useLiveRefresh } from '../../shared/live'
import { addDays, datesIn, fmtInt, fmtPct, shortDate, weekdayOf } from './stats'
import { WEEKS, byWeek } from './weeks'

/**
 * Det som inte beror på den valda perioden: de kommande bokningarna och de
 * senaste veckorna. Ett anrop: åtta veckor bakåt plus sju dagar framåt
 * (servern räknar idag och framåt direkt ur bokningarna).
 */

const AHEAD = 7
const NO_SHOW_DAYS = 30

export function useOverview({ locationId, today, money, sample, sampleName, enabled }: {
  locationId: string
  today: string
  money: boolean
  sample: boolean
  sampleName: string
  enabled: boolean
}) {
  const monday = addDays(today, -weekdayOf(today))
  const q: InsightsQuery = {
    from: addDays(monday, -7 * (WEEKS - 1)),
    to: today,
    locationId,
    service: 'all',
    channel: 'all',
    compare: 'none',
    ahead: AHEAD,
  }
  const key = `${insightsQuery(q)}|${sample ? 'sample' : 'live'}`
  const [loaded, setLoaded] = useState<{ key: string; data: InsightsResponse } | null>(null)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useLiveRefresh(() => setTick((n) => n + 1), { enabled: enabled && !sample, everyMs: STATS_REFRESH_MS })

  useEffect(() => {
    if (!enabled || sample) return
    let cancelled = false
    fetchInsights(q, { fresh: tick > 0 })
      .then((data) => {
        if (cancelled) return
        setLoaded({ key, data })
        setErrorKey(null)
      })
      .catch(() => !cancelled && setErrorKey(key))
    return () => {
      cancelled = true
    }
    // q följer key; tick hämtar om samma sak
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, sample, enabled])

  const data = !enabled
    ? null
    : sample
      ? sampleInsights({ ...q, preset: 'custom' }, today, money, sampleName)
      : loaded?.key === key
        ? loaded.data
        : null
  return {
    data,
    failed: enabled && errorKey === key && !data,
    retry: () => {
      setErrorKey(null)
      setTick((n) => n + 1)
    },
  }
}

const dayLabel = (iso: string) => `${WEEKDAY_LABELS[weekdayOf(iso)]} ${shortDate(iso)}`

const upcomingOf = (data: InsightsResponse, today: string) =>
  data.upcoming ?? datesIn(addDays(today, 1), addDays(today, AHEAD)).map((date) => ({ date, bookings: 0, guests: 0 }))

export function UpcomingCard({ data, today }: { data: InsightsResponse; today: string }) {
  const upcoming = upcomingOf(data, today)
  const guests = upcoming.reduce((n, u) => n + u.guests, 0)
  const bookings = upcoming.reduce((n, u) => n + u.bookings, 0)
  return (
    <div className="sk-charts">
      <Card
        title={`${fmtInt(guests)} gäster bokade kommande ${AHEAD} dagar`}
        label="Kommande bokningar"
        info={`Bokningar som ligger inne för de ${AHEAD} dagarna efter idag, utan avbokade. Visas direkt när någon bokar.`}
        table
        wide
      >
        <p className="sk-insight">{fmtInt(bookings)} bokningar</p>
        <ColumnChart
          unit="count"
          format={fmtInt}
          seriesLabel="Gäster"
          ariaLabel="Bokade gäster de kommande dagarna"
          points={upcoming.map((u) => ({
            key: u.date,
            label: WEEKDAY_LABELS[weekdayOf(u.date)],
            heading: dayLabel(u.date),
            value: u.guests,
            detail: `${fmtInt(u.bookings)} bokningar`,
            title: `${dayLabel(u.date)}: ${fmtInt(u.guests)} gäster i ${fmtInt(u.bookings)} bokningar`,
          }))}
          tableHead={['Dag', 'Gäster', 'Bokningar']}
          tableRows={upcoming.map((u) => [dayLabel(u.date), u.guests, u.bookings])}
        />
        <Link className="card-link" to="/bokningar">
          Till bokningarna →
        </Link>
      </Card>
    </div>
  )
}

/** Gäster och uteblivna per vecka: alltid de senaste åtta veckorna. */
export function WeeklyCards({ data, today }: { data: InsightsResponse; today: string }) {
  const s = data.current
  const weeks = byWeek(s.byDay, upcomingOf(data, today), today)
  const thisWeek = weeks[weeks.length - 1]
  const lastWeek = weeks[weeks.length - 2]
  // Veckan är inte slut förrän söndagen är över.
  const soFar = (start: string) => (start === thisWeek.start ? ' hittills' : '')
  // Uteblivna: de senaste 30 avslutade dagarna (idag är inte över än).
  const past = s.byDay.filter((d) => d.date < today && d.date >= addDays(today, -NO_SHOW_DAYS))
  const pastBookings = past.reduce((n, d) => n + d.bookings, 0)
  const pastNoShows = past.reduce((n, d) => n + d.noShows, 0)
  const noShowPct = pastBookings > 0 ? (pastNoShows / pastBookings) * 100 : null
  const fixed = `Senaste ${WEEKS} veckorna, oavsett vald period`
  return (
    <>
      <Card
        title={`${fmtInt(thisWeek.guests)} gäster vecka ${thisWeek.week} hittills`}
        label="Gäster per vecka"
        info="Gäster i bokningar som inte är avbokade, per vecka från måndag till söndag. Denna vecka räknar dagarna som varit och det som redan är bokat resten av veckan. Uteblivna räknas med."
        table
      >
        <p className="sk-insight">
          {fixed} · förra veckan {fmtInt(lastWeek.guests)}
        </p>
        <ColumnChart
          unit="count"
          format={fmtInt}
          seriesLabel="Gäster"
          ariaLabel="Gäster per vecka"
          points={weeks.map((w) => ({
            key: w.start,
            label: `v.${w.week}`,
            heading: `v.${w.week}${soFar(w.start)}`,
            highlight: w === thisWeek,
            value: w.guests,
            detail: `${fmtInt(w.bookings)} bokningar`,
            title: `Vecka ${w.week}${soFar(w.start)}: ${fmtInt(w.guests)} gäster i ${fmtInt(w.bookings)} bokningar${w.ahead ? `, varav ${fmtInt(w.ahead)} bokade framåt` : ''}`,
          }))}
          tableHead={['Vecka', 'Gäster', 'Bokningar']}
          tableRows={weeks.map((w) => [`v.${w.week}${soFar(w.start)} (från ${shortDate(w.start)})`, w.guests, w.bookings])}
        />
      </Card>

      <Card
        title={noShowPct !== null ? `${fmtPct(noShowPct)} uteblev de senaste ${NO_SHOW_DAYS} dagarna` : 'Uteblivna'}
        label="Uteblivna"
        info={`Bokningar som personalen markerat som Kom inte, delat med alla bokningar som inte avbokats, de senaste ${NO_SHOW_DAYS} dagarna före idag. Avbokningar räknas inte som uteblivna. ${
          noShowPct !== null && noShowPct >= 5
            ? 'Över 5 % uteblir. Kräv kortgaranti för större sällskap och skicka en påminnelse dagen före.'
            : 'Markera Kommit och Kom inte i Bokningar, så blir siffran rätt. Under 5 % är bra.'
        }`}
        table
      >
        <p className="sk-insight">
          {fixed} · {fmtInt(pastNoShows)} av {fmtInt(pastBookings)} bokningar
        </p>
        <ColumnChart
          unit="count"
          format={fmtInt}
          seriesLabel="Uteblivna"
          ariaLabel="Uteblivna per vecka"
          points={weeks.map((w) => ({
            key: w.start,
            label: `v.${w.week}`,
            heading: `v.${w.week}${soFar(w.start)}`,
            value: w.noShows,
            title: `Vecka ${w.week}${soFar(w.start)}: ${fmtInt(w.noShows)} uteblivna`,
          }))}
          tableHead={['Vecka', 'Uteblivna']}
          tableRows={weeks.map((w) => [`v.${w.week}${soFar(w.start)} (från ${shortDate(w.start)})`, w.noShows])}
        />
      </Card>
    </>
  )
}
