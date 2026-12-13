import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CalendarDays, Clock, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { parseISODate } from '@/lib/dates'
import {
  decodeGoldImpact,
  eventKarachiIsoDate,
  fetchMarketNews,
  formatEventKarachiTime,
  formatKarachiDayHeading,
  formatLiveCountdown,
  formatRelativeRelease,
  getKarachiWeekRange,
  getNextNewsGroup,
  impactLabel,
  KARACHI_TIMEZONE,
  karachiTodayISO,
  type NewsEvent,
  type NewsImpact,
} from '@/lib/news'
import { cn } from '@/lib/cn'

type RangeMode = 'upcoming' | 'week' | 'today'
type ImpactFilter = 'all' | 'high' | 'medium'
type StatusFilter = 'all' | 'pending' | 'released'
type EventTypeFilter = 'all' | 'inflation_jobs' | 'fed_rates' | 'growth_spending'

const RANGE_OPTIONS: { value: RangeMode; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'week', label: 'This week' },
  { value: 'today', label: 'Today' },
]

const IMPACT_OPTIONS: { value: ImpactFilter; label: string; impact?: NewsImpact }[] = [
  { value: 'all', label: 'All' },
  { value: 'high', label: 'High', impact: 'high' },
  { value: 'medium', label: 'Medium', impact: 'medium' },
]

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'released', label: 'Released' },
]

const TYPE_OPTIONS: { value: EventTypeFilter; label: string }[] = [
  { value: 'all', label: 'All events' },
  { value: 'inflation_jobs', label: 'Inflation & Jobs' },
  { value: 'fed_rates', label: 'Fed & Rates' },
  { value: 'growth_spending', label: 'Growth & Spending' },
]

const INFLATION_JOBS_RE =
  /\b(cpi|ppi|pce|inflation|nfp|non[- ]?farm|payroll|unemployment|jobless|claims|jolts|adp|employment|wage|earnings)\b/i
const FED_RATES_RE =
  /\b(fomc|fed\b|federal reserve|powell|rate|rates|minutes|statement|projection|dot plot|speaks|speech|testimony|treasury)\b/i
const GROWTH_SPENDING_RE =
  /\b(gdp|pmi|ism|retail sales|consumer|sentiment|confidence|manufacturing|services|industrial|durable|housing|home sales|trade balance)\b/i

const SKELETON_ROWS = [
  { eventWidth: '62%', numWidth: '42px' },
  { eventWidth: '76%', numWidth: '38px' },
  { eventWidth: '48%', numWidth: '44px' },
  { eventWidth: '70%', numWidth: '36px' },
  { eventWidth: '58%', numWidth: '40px' },
] as const

const pktBannerDayFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: KARACHI_TIMEZONE,
  weekday: 'long',
  month: 'short',
  day: 'numeric',
})

function ImpactMeter({ impact, hideLabel = false }: { impact: NewsImpact; hideLabel?: boolean }) {
  const bars = impact === 'high' ? 3 : impact === 'medium' ? 2 : 1
  return (
    <span className={cn('news-impact', `is-${impact}`)}>
      <span className="news-impact-bars" aria-hidden="true">
        <i className={bars >= 1 ? 'is-lit' : ''} />
        <i className={bars >= 2 ? 'is-lit' : ''} />
        <i className={bars >= 3 ? 'is-lit' : ''} />
      </span>
      {!hideLabel && <span className="news-impact-text">{impactLabel(impact)}</span>}
    </span>
  )
}

function NewsHeroBannerSkeleton() {
  return (
    <Card className="news-hero-banner news-hero-skeleton" aria-busy="true" aria-label="Loading next USD news">
      <div className="news-hero-top">
        <div className="news-hero-left">
          <div className="news-hero-meta-row">
            <span className="news-skel-bar" style={{ width: '92px', height: '11px' }} />
            <span className="news-skel-bar" style={{ width: '54px', height: '11px' }} />
            <span className="news-skel-bar" style={{ width: '160px', height: '11px' }} />
          </div>
          <span className="news-skel-bar news-hero-skel-title" />
        </div>

        <div className="news-hero-timer news-hero-skel-timer" aria-hidden="true">
          <span className="news-skel-bar" style={{ width: '64px', height: '10px' }} />
          <span className="news-skel-bar" style={{ width: '118px', height: '17px' }} />
        </div>
      </div>

      <div className="news-hero-releases">
        {[0, 1].map((idx) => (
          <div key={idx} className="news-hero-release-row">
            <div className="news-hero-release-name">
              <span className="news-skel-bar" style={{ width: '48px', height: '12px' }} />
              <span className="news-skel-bar" style={{ width: idx === 0 ? '145px' : '120px', height: '13px' }} />
            </div>
            <div className="news-hero-release-nums">
              <span className="news-skel-bar" style={{ width: '82px', height: '12px' }} />
              <span className="news-skel-bar" style={{ width: '82px', height: '12px' }} />
            </div>
            <div className="news-hero-decode">
              <span className="news-skel-bar" style={{ width: '146px', height: '22px', borderRadius: '6px' }} />
              <span className="news-skel-bar" style={{ width: '140px', height: '22px', borderRadius: '6px' }} />
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

function NewsTableSkeleton() {
  return (
    <div className="table-wrap news-table-wrap" aria-busy="true" aria-label="Loading USD news calendar">
      <table className="data-table news-table news-skeleton-table">
        <thead>
          <tr>
            <th className="news-col-time">Time (PKT)</th>
            <th className="news-col-impact">Impact</th>
            <th>Event</th>
            <th>Gold Decode</th>
            <th className="r news-col-num">Actual</th>
            <th className="r news-col-num">Forecast</th>
            <th className="r news-col-num">Previous</th>
          </tr>
        </thead>
        <tbody>
          {SKELETON_ROWS.map((row, idx) => (
            <tr key={idx} className="news-skel-tr" aria-hidden="true">
              <td className="news-cell-time">
                <span className="news-skel-bar is-time" />
                <span className="news-skel-bar is-sub" />
              </td>
              <td>
                <span className="news-skel-bar is-ccy" />
              </td>
              <td className="news-cell-event">
                <span className="news-skel-bar is-event" style={{ width: row.eventWidth }} />
              </td>
              <td>
                <span className="news-skel-bar is-event" style={{ width: '130px' }} />
              </td>
              <td className="r">
                <span className="news-skel-bar is-num" style={{ width: row.numWidth }} />
              </td>
              <td className="r">
                <span className="news-skel-bar is-num" style={{ width: row.numWidth }} />
              </td>
              <td className="r">
                <span className="news-skel-bar is-num" style={{ width: row.numWidth }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function formatCompactRange(from: string, to: string): string {
  const start = parseISODate(from)
  const end = parseISODate(to)
  if (from === to) {
    return start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  }
  if (start.getMonth() === end.getMonth()) {
    return `${start.toLocaleDateString('en-US', { month: 'short' })} ${start.getDate()} – ${end.getDate()}`
  }
  return `${start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}

function matchesEventType(title: string, filter: EventTypeFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'inflation_jobs') return INFLATION_JOBS_RE.test(title)
  if (filter === 'fed_rates') return FED_RATES_RE.test(title)
  return GROWTH_SPENDING_RE.test(title)
}

export function NewsPage() {
  const [today, setToday] = useState(() => karachiTodayISO())
  const defaultRange: RangeMode = useMemo(() => {
    const dow = parseISODate(karachiTodayISO()).getDay()
    return dow === 6 ? 'upcoming' : 'week'
  }, [])
  const [rangeMode, setRangeMode] = useState<RangeMode>(defaultRange)
  const [impactFilter, setImpactFilter] = useState<ImpactFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [typeFilter, setTypeFilter] = useState<EventTypeFilter>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const filterRef = useRef<HTMLDivElement>(null)
  const weekRange = useMemo(() => getKarachiWeekRange(today), [today])

  const [events, setEvents] = useState<NewsEvent[]>([])
  const [upcomingEvents, setUpcomingEvents] = useState<NewsEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!filterOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (!filterRef.current?.contains(event.target as Node)) setFilterOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFilterOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [filterOpen])

  // Live 1-second timer for the Next News countdown banner
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
      const next = karachiTodayISO()
      setToday((prev) => (prev === next ? prev : next))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const loadNews = useCallback(
    async (forceRefresh: boolean, signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const result = await fetchMarketNews(weekRange.from, weekRange.to, signal, forceRefresh)
        if (!signal?.aborted) {
          setEvents(result.events)
          setUpcomingEvents(result.upcomingEvents ?? [])
        }
      } catch (err) {
        if (signal?.aborted) return
        setError(err instanceof Error ? err.message : 'Unable to load economic calendar.')
        setEvents([])
        setUpcomingEvents([])
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [weekRange.from, weekRange.to],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadNews(refreshTick > 0, controller.signal)
    return () => controller.abort()
  }, [loadNews, refreshTick])

  // Filter strictly to USD High & Medium impact
  const weekUsdEvents = useMemo(
    () =>
      events.filter(
        (ev) => ev.currency === 'USD' && (ev.impact === 'high' || ev.impact === 'medium'),
      ),
    [events],
  )

  const upcomingUsdEvents = useMemo(
    () =>
      upcomingEvents.filter(
        (ev) => ev.currency === 'USD' && (ev.impact === 'high' || ev.impact === 'medium'),
      ),
    [upcomingEvents],
  )

  // Combined pool for finding the very next upcoming release
  const nextPool = useMemo(() => {
    const map = new Map<string, NewsEvent>()
    ;[...weekUsdEvents, ...upcomingUsdEvents].forEach((ev) => {
      map.set(`${ev.timestamp}|${ev.title}`, ev)
    })
    return Array.from(map.values())
  }, [upcomingUsdEvents, weekUsdEvents])

  const nextGroup = useMemo(() => getNextNewsGroup(nextPool, nowMs), [nextPool, nowMs])
  const nextAnchor = nextGroup[0] ?? null
  const nextCountdown = nextAnchor ? formatLiveCountdown(nextAnchor.timestamp, nowMs) : null
  const nextTopImpact: NewsImpact = nextGroup.some((ev) => ev.impact === 'high') ? 'high' : 'medium'

  // Table source based on rangeMode
  const scopedEvents = useMemo(() => {
    if (rangeMode === 'upcoming') {
      return upcomingUsdEvents.length > 0
        ? upcomingUsdEvents
        : weekUsdEvents.filter((ev) => ev.timestamp > Math.floor(nowMs / 1000) - 60)
    }
    if (rangeMode === 'today') {
      return weekUsdEvents.filter((ev) => eventKarachiIsoDate(ev.date) === today)
    }
    return weekUsdEvents
  }, [nowMs, rangeMode, today, upcomingUsdEvents, weekUsdEvents])

  const visibleEvents = useMemo(() => {
    const nowSec = Math.floor(nowMs / 1000)
    return scopedEvents.filter((ev) => {
      if (impactFilter !== 'all' && ev.impact !== impactFilter) return false
      if (statusFilter === 'pending' && ev.timestamp <= nowSec && Boolean(ev.actual)) return false
      if (statusFilter === 'released' && ev.timestamp > nowSec && !ev.actual) return false
      if (!matchesEventType(ev.title, typeFilter)) return false
      return true
    })
  }, [impactFilter, nowMs, scopedEvents, statusFilter, typeFilter])

  const isMultiDay = rangeMode !== 'today'
  const rangeLabel = useMemo(() => {
    if (rangeMode === 'today') {
      return parseISODate(today).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    }
    if (rangeMode === 'upcoming' && upcomingUsdEvents.length > 0) {
      const firstDay = eventKarachiIsoDate(upcomingUsdEvents[0].date)
      const lastDay = eventKarachiIsoDate(upcomingUsdEvents[upcomingUsdEvents.length - 1].date)
      return formatCompactRange(firstDay, lastDay)
    }
    return formatCompactRange(weekRange.from, weekRange.to)
  }, [rangeMode, today, upcomingUsdEvents, weekRange.from, weekRange.to])

  const nextGroupTimestamp = nextAnchor?.timestamp ?? null
  const activeFilterCount =
    Number(impactFilter !== 'all') +
    Number(rangeMode !== defaultRange) +
    Number(statusFilter !== 'all') +
    Number(typeFilter !== 'all')

  const resetAllFilters = () => {
    setImpactFilter('all')
    setRangeMode(defaultRange)
    setStatusFilter('all')
    setTypeFilter('all')
  }

  return (
    <div className="page news-page">
      {/* Top Page Action Bar */}
      <div className="news-actions-bar">
        <Button
          variant="secondary"
          size="sm"
          className="whitespace-nowrap"
          iconLeft={<RefreshCw size={13} className={loading ? 'animate-spin' : undefined} />}
          onClick={() => setRefreshTick((t) => t + 1)}
          disabled={loading}
        >
          Refresh
        </Button>

        <div className="filter-pop-wrap" ref={filterRef}>
          <Button
            variant="primary"
            size="sm"
            className={cn('whitespace-nowrap', filterOpen && 'is-open')}
            iconLeft={<SlidersHorizontal size={13} />}
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((open) => !open)}
          >
            <span>Filter</span>
            {activeFilterCount > 0 && (
              <span className="filter-btn-count num">{activeFilterCount}</span>
            )}
          </Button>

          <AnimatePresence>
            {filterOpen && (
              <motion.div
                className="filter-pop"
                role="dialog"
                aria-label="Filter economic calendar"
                initial={{ opacity: 0, y: 5, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 5, scale: 0.98 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="filter-pop-head">
                  <b>Filter</b>
                  <div className="filter-pop-head-right">
                    <span className="filter-pop-count num">
                      {visibleEvents.length} {visibleEvents.length === 1 ? 'release' : 'releases'}
                    </span>
                    {activeFilterCount > 0 && (
                      <button type="button" className="filter-pop-reset" onClick={resetAllFilters}>
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                <div className="filter-pop-body">
                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Impact</span>
                    <div className="filter-chip-row">
                      {IMPACT_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={cn('filter-chip', impactFilter === opt.value && 'is-active')}
                          onClick={() => setImpactFilter(opt.value)}
                        >
                          {opt.impact && <ImpactMeter impact={opt.impact} hideLabel />}
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Range</span>
                    <div className="filter-chip-row">
                      {RANGE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={cn('filter-chip', rangeMode === opt.value && 'is-active')}
                          onClick={() => setRangeMode(opt.value)}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Status</span>
                    <div className="filter-chip-row">
                      {STATUS_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={cn('filter-chip', statusFilter === opt.value && 'is-active')}
                          onClick={() => setStatusFilter(opt.value)}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Catalyst</span>
                    <div className="filter-chip-row">
                      {TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={cn('filter-chip', typeFilter === opt.value && 'is-active')}
                          onClick={() => setTypeFilter(opt.value)}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* 1. Top Next News Banner */}
      {loading ? (
        <NewsHeroBannerSkeleton />
      ) : (
        !error &&
        nextAnchor &&
        nextCountdown && (
          <Card className={cn('news-hero-banner', nextTopImpact === 'high' ? 'is-high' : 'is-medium')}>
            <div className="news-hero-top">
              <div className="news-hero-left">
                <div className="news-hero-meta-row">
                  <span className="news-hero-kicker">Next USD News</span>
                  <span className="news-toolbar-sep" aria-hidden="true">·</span>
                  <ImpactMeter impact={nextTopImpact} />
                  <span className="news-toolbar-sep" aria-hidden="true">·</span>
                  <span className="news-hero-datetime num">
                    {pktBannerDayFmt.format(new Date(nextAnchor.timestamp * 1000))} · {formatEventKarachiTime(nextAnchor.date)} PKT
                  </span>
                </div>

                <h2 className="news-hero-title">
                  {nextGroup.map((ev) => ev.title).join(' + ')}
                </h2>
              </div>

              <div className={cn('news-hero-timer', `is-${nextCountdown.state}`)}>
                <span className="news-hero-timer-label">
                  <Clock size={11} />
                  <span>Releases in</span>
                </span>
                <strong className="news-hero-timer-val num">{nextCountdown.text}</strong>
              </div>
            </div>

            <div className="news-hero-releases">
              {nextGroup.map((ev) => {
                const gold = decodeGoldImpact(ev.title)
                return (
                  <div key={ev.id} className="news-hero-release-row">
                    <div className="news-hero-release-name">
                      <ImpactMeter impact={ev.impact} />
                      <b>{ev.title}</b>
                    </div>

                    <div className="news-hero-release-nums num">
                      <div className="news-hero-num-item">
                        <span>Forecast</span>
                        <b>{ev.forecast || '—'}</b>
                      </div>
                      <div className="news-hero-num-item">
                        <span>Previous</span>
                        <b>{ev.previous || '—'}</b>
                      </div>
                    </div>

                    <div className="news-hero-decode">
                      <span className={cn('news-decode-chip', `is-${gold.highTone}`)}>
                        {gold.highLabel}
                      </span>
                      <span className={cn('news-decode-chip', `is-${gold.lowTone}`)}>
                        {gold.lowLabel}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>
        )
      )}

      {error && (
        <div className="news-error-banner" role="alert">
          <div className="news-error-copy">
            <AlertCircle size={15} />
            <div>
              <b>Economic calendar unavailable</b>
              <span>{error}</span>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setRefreshTick((t) => t + 1)}>
            Retry
          </Button>
        </div>
      )}

      {/* 2. USD High & Medium Impact Calendar */}
      <Card className="news-card">
        {loading ? (
          <NewsTableSkeleton />
        ) : visibleEvents.length > 0 ? (
          <div className="table-wrap news-table-wrap">
            <table className="data-table news-table">
              <thead>
                <tr>
                  <th className="news-col-time">Time (PKT)</th>
                  <th className="news-col-impact">Impact</th>
                  <th>Event</th>
                  <th>Gold Decode (XAU/USD)</th>
                  <th className="r news-col-num">Actual</th>
                  <th className="r news-col-num">Forecast</th>
                  <th className="r news-col-num">Previous</th>
                </tr>
              </thead>
              <tbody>
                {visibleEvents.map((ev, index) => {
                  const evDay = eventKarachiIsoDate(ev.date)
                  const prevDay =
                    index > 0 ? eventKarachiIsoDate(visibleEvents[index - 1].date) : null
                  const showDayDivider = isMultiDay && evDay !== prevDay
                  const rel = formatRelativeRelease(ev.timestamp, nowMs)
                  const isNext = nextGroupTimestamp !== null && ev.timestamp === nextGroupTimestamp
                  const isReleased = rel.state === 'released'
                  const gold = decodeGoldImpact(ev.title)

                  return (
                    <Fragment key={ev.id}>
                      {showDayDivider && (
                        <tr className="news-day-divider">
                          <td colSpan={7}>
                            <span>{formatKarachiDayHeading(evDay)}</span>
                            {evDay === today && <small className="is-today">Today</small>}
                          </td>
                        </tr>
                      )}
                      <tr
                        className={cn(
                          'news-event-row',
                          isNext && 'is-next',
                          isReleased && 'is-released',
                        )}
                      >
                        <td className="num news-cell-time">
                          <span className="news-time-val">{formatEventKarachiTime(ev.date)}</span>
                          <small className={cn('news-time-rel', `is-${rel.state}`)}>
                            {rel.label}
                          </small>
                        </td>
                        <td>
                          <ImpactMeter impact={ev.impact} />
                        </td>
                        <td className="news-cell-event">
                          <div className="news-event-line">
                            <span className="news-event-title">{ev.title}</span>
                            <span className="news-event-ccy num">USD</span>
                          </div>
                        </td>
                        <td className="news-cell-decode">
                          <span className="news-decode-inline">
                            <span className={cn(`is-${gold.highTone}`)}>
                              {gold.mode === 'speech' ? 'Hawkish' : 'High'} → {gold.highTone === 'pos' ? 'Gold ↑' : 'Gold ↓'}
                            </span>
                            <span className="news-toolbar-sep" aria-hidden="true">·</span>
                            <span className={cn(`is-${gold.lowTone}`)}>
                              {gold.mode === 'speech' ? 'Dovish' : 'Low'} → {gold.lowTone === 'pos' ? 'Gold ↑' : 'Gold ↓'}
                            </span>
                          </span>
                        </td>
                        <td className="r num news-cell-actual">
                          {ev.actual ? <b>{ev.actual}</b> : <span className="is-empty">—</span>}
                        </td>
                        <td className="r num news-cell-val">
                          {ev.forecast || <span className="is-empty">—</span>}
                        </td>
                        <td className="r num news-cell-val">
                          {ev.previous || <span className="is-empty">—</span>}
                        </td>
                      </tr>
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={<CalendarDays size={20} />}
            title={
              activeFilterCount > 0
                ? 'No releases match these filters'
                : rangeMode === 'today'
                  ? 'No USD high or medium news today'
                  : 'No USD high or medium events scheduled'
            }
            description={
              activeFilterCount > 0
                ? 'Try resetting your calendar filters to view all USD high and medium releases.'
                : rangeMode === 'today' && upcomingUsdEvents.length > 0
                  ? `${upcomingUsdEvents.length} upcoming USD release${upcomingUsdEvents.length === 1 ? '' : 's'} scheduled ahead.`
                  : `There are no USD high or medium releases scheduled for ${rangeLabel}.`
            }
            actions={
              activeFilterCount > 0 ? (
                <Button variant="secondary" size="sm" onClick={resetAllFilters}>
                  Reset filters
                </Button>
              ) : rangeMode === 'today' && upcomingUsdEvents.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setRangeMode('upcoming')}>
                  View upcoming
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>
    </div>
  )
}
