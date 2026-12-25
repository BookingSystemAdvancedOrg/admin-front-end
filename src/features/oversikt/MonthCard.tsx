import { useLiveRefresh } from '../../shared/live'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../shared/Icon'
import { isApiConfigured } from '../../shared/api'
import { Num, REVEAL_MS } from '../../shared/motion/Num'
import { TrendBadge } from '../../shared/TrendBadge'
import { useTrendPop } from '../../shared/motion/useTrendPop'
import { toneClass, trendOf } from '../../shared/trend'
import type { Trend, TrendMetric } from '../../shared/trend'
import { Ring } from '../statistik/charts'
import { NO_SHOW_WARN_PCT, STATS_REFRESH_MS, presetRange } from '../statistik/insights'
import type { Filters, InsightsSummary } from '../statistik/insights'
import { fetchInsights } from '../statistik/insightsApi'
import { sampleInsights } from '../statistik/insightsSample'
import { fmtInt, fmtKr, fmtPct } from '../statistik/stats'
import '../statistik/statistik.css'
import { SkelLines } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'

/**
 * "Den här månaden" på Översikt: månaden hittills i fyra siffror och en
 * ring, med en länk till Statistik för diagrammen. Varje siffra jämförs
 * med lika många dagar innan (ton och pil efter om det går bättre eller
 * sämre, shared/trend). Samma anrop som Statistik (GET /insights med
 * förra perioden, ett för hela månaden) och samma cache i fliken, så
 * Statistik öppnas direkt efteråt.
 *
 * Månaden hämtas först när kortet syns, så den som bara tittar på dagens
 * bokningar inte belastar API:t. Omsättningen visas bara när svaret har
 * belopp (ägaren).
 */
export function MonthCard({
  locationId,
  today,
  sample,
  showRevenue,
  showBookings = true,
  showOrders = false,
}: {
  locationId: string
  /** Platsens datum idag, YYYY-MM-DD. */
  today: string
  sample: boolean
  /** Restaurangen har beställning eller catering, så omsättning finns att visa. */
  showRevenue: boolean
  /** Bordsbokning ingår i planen: ringen och bokningarnas siffror. */
  showBookings?: boolean
  /** Beställning ingår: antal beställningar när bokningarna inte visas. */
  showOrders?: boolean
}) {
  const range = presetRange('month', today)
  const filters: Filters = { preset: 'month', ...range, locationId, service: 'all', channel: 'all', compare: 'previous' }
  const offline = !isApiConfigured()
  const key = `${locationId}|${range.from}|${range.to}|${sample || offline ? 'sample' : 'live'}`
  const ref = useRef<HTMLElement>(null)
  // Utan IntersectionObserver (äldre webbläsare, tester) hämtas månaden direkt.
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [loaded, setLoaded] = useState<{ key: string; summary: InsightsSummary; previous: InsightsSummary | null; money: boolean } | null>(null)
  const [failed, setFailed] = useState<{ key: string; error: unknown } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || visible) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible])

  const { from, to } = range
  const useSample = sample || offline
  // Exemplet räknas direkt; bara riktiga siffror hämtas.
  const sampleResponse = useSample ? sampleInsights({ ...filters, from, to }, today, true) : null
  const sampleSummary = sampleResponse?.current ?? null

  // Levande som Statistik: efter egna ändringar, vid fokus och varje minut medan fliken syns.
  const [tick, setTick] = useState(0)
  useLiveRefresh(() => setTick((n) => n + 1), { enabled: visible && !useSample, everyMs: STATS_REFRESH_MS })
  useEffect(() => {
    if (!visible || useSample) return
    let cancelled = false
    fetchInsights({ from, to, locationId, service: 'all', channel: 'all', compare: 'previous' })
      .then((r) => !cancelled && setLoaded({ key, summary: r.current, previous: r.previous, money: r.money }))
      .catch((error: unknown) => !cancelled && setFailed({ key, error }))
    return () => {
      cancelled = true
    }
  }, [visible, useSample, key, from, to, locationId, tick])

  const s = sampleSummary ?? (loaded?.key === key ? loaded.summary : null)
  const p = sampleResponse ? sampleResponse.previous : loaded?.key === key ? loaded.previous : null
  // Förra perioden ligger hela veckor bakåt (GET /insights), så veckodagarna stämmer.
  const against = 'samma veckodagar innan'
  const versus = (cur: number | null | undefined, prev: number | null | undefined, metric: TrendMetric) =>
    trendOf(cur, prev, metric, against)
  const noShowWarn = s !== null && s.noShowPct !== null && s.noShowPct >= NO_SHOW_WARN_PCT
  const money = sampleSummary ? true : loaded?.key === key ? loaded.money : false
  const error = failed?.key === key && !s
  const monthName = new Intl.DateTimeFormat('sv-SE', { month: 'long' }).format(new Date(`${today}T12:00:00`))
  const empty =
    s !== null && (showBookings ? s.bookings + s.cancelled : 0) === 0 && (showRevenue ? (s.revenue ?? 0) : 0) === 0 && (showOrders ? s.orders : 0) === 0
  // Bara det planen har nämns (catering ensam: omsättningen).
  const emptyText = showBookings
    ? `Inga ${showOrders ? 'bokningar eller beställningar' : 'bokningar'} än i ${monthName}.`
    : showOrders
      ? `Inga beställningar än i ${monthName}.`
      : `Ingen omsättning än i ${monthName}.`

  return (
    <section ref={ref} className="admin-card month-card" aria-labelledby="month-card-title">
      <div className="card-head">
        <div>
          <h2 className="card-title" id="month-card-title">
            Den här månaden
          </h2>
          <span className="cell-muted month-card-against">mot {against}</span>
        </div>
        <Link className="card-link" to="/statistik?period=month">
          Hela statistiken
          <Icon name="arrow-right" size={16} />
        </Link>
      </div>

      {error ? (
        <ErrorNote
          text={errorText(failed!.error, 'Månadens siffror kunde inte visas.')}
          onRetry={() => {
            setFailed(null)
            setTick((n) => n + 1)
          }}
        />
      ) : !s ? (
        <div className="month-card-loading" role="status">
          <SkelLines n={4} />
        </div>
      ) : empty ? (
        <p className="admin-empty">
          {emptyText}
        </p>
      ) : (
        <div className={showBookings ? 'month-card-body' : 'month-card-body month-card-body--kpis'}>
          {showBookings && <Ring
            title="Hur bokningarna slutade"
            total={s.bookings + s.cancelled}
            centerLabel="kom"
            empty="Inga bokningar"
            format={fmtInt}
            segments={[
              { key: 'completed', label: 'Genomförda', value: s.bookings - s.noShows, tone: 'ink' },
              { key: 'noshow', label: 'Uteblivna', value: s.noShows, tone: 'red' },
              { key: 'cancelled', label: 'Avbokade', value: s.cancelled, tone: 'steel' },
            ]}
          />}
          <dl className="month-card-kpis">
            {showRevenue && money && (
              <div className="month-kpi month-kpi--hero">
                <dt>Omsättning</dt>
                <KpiValue trend={versus(s.revenue, p?.revenue, 'revenue')} index={0}>
                  {fmtKr(s.revenue)}
                </KpiValue>
              </div>
            )}
            {showBookings && <>
            <div className="month-kpi">
              <dt>Bokningar</dt>
              <KpiValue trend={versus(s.bookings, p?.bookings, 'bookings')} index={1}>
                {fmtInt(s.bookings)}
              </KpiValue>
            </div>
            <div className="month-kpi">
              <dt>Gäster</dt>
              <KpiValue trend={versus(s.guests, p?.guests, 'guests')} index={2}>
                {fmtInt(s.guests)}
              </KpiValue>
            </div>
            <div className={`month-kpi${noShowWarn ? ' month-kpi--warn' : ''}`}>
              <dt>Uteblivna</dt>
              <KpiValue trend={versus(s.noShowPct, p?.noShowPct, 'noShows')} index={3} warn={noShowWarn}>
                {fmtPct(s.noShowPct)}
              </KpiValue>
            </div>
            </>}
            {!showBookings && showOrders && (
              <div className="month-kpi">
                <dt>Beställningar</dt>
                <KpiValue trend={versus(s.orders, p?.orders, 'orders')} index={1}>
                  {fmtInt(s.orders)}
                </KpiValue>
              </div>
            )}
          </dl>
        </div>
      )}
    </section>
  )
}

/** Ett av månadens tal: ton efter om det går bättre eller sämre än dagarna innan, med förändringen som chip (pil och procent). */
function KpiValue({ trend, index, warn = false, children }: { trend: Trend; index: number; warn?: boolean; children: string }) {
  // Varningen (många uteblivna) går före tonen.
  const tone = warn ? 'neutral' : trend.tone
  const ref = useTrendPop<HTMLElement>(tone, REVEAL_MS + index * 60)
  return (
    <>
      <dd ref={ref} className={toneClass(tone).trim() || undefined}>
        <Num>{children}</Num>
      </dd>
      {/* Chipet i en egen dd: en dl får bara ha dt och dd i sina grupper. */}
      <dd className="month-kpi-trend-cell">
        <TrendBadge trend={trend} chip className="month-kpi-trend" />
      </dd>
    </>
  )
}
