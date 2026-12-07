import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CalendarDays, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { parseISODate } from '@/lib/dates'
import {
  eventKarachiIsoDate,
  fetchMarketNews,
  formatEventKarachiTime,
  formatKarachiDayHeading,
  formatRelativeRelease,
  getKarachiWeekRange,
  impactLabel,
  karachiTodayISO,
  NEWS_CURRENCIES,
  type NewsEvent,
  type NewsImpact,
} from '@/lib/news'
import { cn } from '@/lib/cn'

type DatePreset = 'today' | 'week' | 'custom'

const IMPACT_CHOICES: NewsImpact[] = ['high', 'medium', 'low', 'holiday']

const DATE_PRESET_OPTIONS: { value: 'today' | 'week'; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
]

const SKELETON_ROWS = [
  { eventWidth: '58%', numWidth: '42px' },
  { eventWidth: '74%', numWidth: '38px' },
  { eventWidth: '46%', numWidth: '44px' },
  { eventWidth: '68%', numWidth: '36px' },
  { eventWidth: '62%', numWidth: '40px' },
  { eventWidth: '78%', numWidth: '42px' },
  { eventWidth: '52%', numWidth: '38px' },
  { eventWidth: '66%', numWidth: '44px' },
] as const

function NewsTableSkeleton() {
  return (
    <div className="table-wrap news-table-wrap" aria-busy="true" aria-label="Loading economic calendar">
      <table className="data-table news-table news-skeleton-table">
        <thead>
          <tr>
            <th className="news-col-time">Time (PKT)</th>
            <th className="news-col-ccy">Currency</th>
            <th className="news-col-impact">Impact</th>
            <th>Event</th>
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
              <td>
                <span className="news-skel-impact">
                  <span className="news-skel-bars">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="news-skel-bar is-impact-label" />
                </span>
              </td>
              <td className="news-cell-event">
                <span className="news-skel-bar is-event" style={{ width: row.eventWidth }} />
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

function ImpactMeter({ impact }: { impact: NewsImpact }) {
  const bars = impact === 'high' ? 3 : impact === 'medium' ? 2 : impact === 'low' ? 1 : 0
  return (
    <span className={cn('news-impact', `is-${impact}`)}>
      <span className="news-impact-bars" aria-hidden="true">
        <i className={bars >= 1 ? 'is-lit' : ''} />
        <i className={bars >= 2 ? 'is-lit' : ''} />
        <i className={bars >= 3 ? 'is-lit' : ''} />
      </span>
      <span className="news-impact-text">{impactLabel(impact)}</span>
    </span>
  )
}

export function NewsPage() {
  const [today, setToday] = useState(() => karachiTodayISO())
  const weekRange = useMemo(() => getKarachiWeekRange(today), [today])

  const [dateFrom, setDateFrom] = useState(() => karachiTodayISO())
  const [dateTo, setDateTo] = useState(() => karachiTodayISO())
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null)
  const [rangeHover, setRangeHover] = useState<string | null>(null)
  const [selectedImpacts, setSelectedImpacts] = useState<NewsImpact[]>([])
  const [selectedCurrencies, setSelectedCurrencies] = useState<string[]>([])
  const [filterOpen, setFilterOpen] = useState(false)
  const filterRef = useRef<HTMLDivElement>(null)

  const [events, setEvents] = useState<NewsEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
      const next = karachiTodayISO()
      setToday((prevToday) => {
        if (prevToday === next) return prevToday
        setDateFrom((cur) => (cur === prevToday ? next : cur))
        setDateTo((cur) => (cur === prevToday ? next : cur))
        return next
      })
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!filterOpen) {
      setRangeAnchor(null)
      setRangeHover(null)
      return
    }
    const onPointerDown = (event: MouseEvent) => {
      if (!filterRef.current?.contains(event.target as Node)) {
        setFilterOpen(false)
      }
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

  const orderedFrom = dateFrom <= dateTo ? dateFrom : dateTo
  const orderedTo = dateFrom <= dateTo ? dateTo : dateFrom

  const weekDays = useMemo(() => {
    const start = parseISODate(weekRange.from)
    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
      const yyyy = dt.getFullYear()
      const mm = String(dt.getMonth() + 1).padStart(2, '0')
      const dd = String(dt.getDate()).padStart(2, '0')
      return {
        iso: `${yyyy}-${mm}-${dd}`,
        dow: dt.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2),
        dayNum: dt.getDate(),
      }
    })
  }, [weekRange.from])

  const loadNews = useCallback(
    async (forceRefresh: boolean, signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const result = await fetchMarketNews(orderedFrom, orderedTo, signal, forceRefresh)
        if (!signal?.aborted) {
          setEvents(result.events)
        }
      } catch (err) {
        if (signal?.aborted) return
        setError(err instanceof Error ? err.message : 'Unable to load economic calendar.')
        setEvents([])
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [orderedFrom, orderedTo],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadNews(refreshTick > 0, controller.signal)
    return () => controller.abort()
  }, [loadNews, refreshTick])

  // Keep events falling within the selected Karachi date range
  const rangeEvents = useMemo(
    () =>
      events.filter((ev) => {
        const d = eventKarachiIsoDate(ev.date)
        return d >= orderedFrom && d <= orderedTo
      }),
    [events, orderedFrom, orderedTo],
  )

  const currencyChoices = useMemo(() => {
    const list: string[] = [...NEWS_CURRENCIES]
    if (rangeEvents.some((ev) => ev.currency === 'ALL')) {
      list.push('ALL')
    }
    return list
  }, [rangeEvents])

  const filteredEvents = useMemo(() => {
    return rangeEvents.filter((ev) => {
      if (selectedImpacts.length > 0 && !selectedImpacts.includes(ev.impact)) return false
      if (selectedCurrencies.length > 0 && !selectedCurrencies.includes(ev.currency)) return false
      return true
    })
  }, [rangeEvents, selectedCurrencies, selectedImpacts])

  const isMultiDay = orderedFrom !== orderedTo

  const datePreset: DatePreset = useMemo(() => {
    if (orderedFrom === today && orderedTo === today) return 'today'
    if (orderedFrom === weekRange.from && orderedTo === weekRange.to) return 'week'
    return 'custom'
  }, [orderedFrom, orderedTo, today, weekRange.from, weekRange.to])

  const isSingleWeekend = useMemo(() => {
    if (isMultiDay) return false
    const dow = parseISODate(orderedFrom).getDay()
    return dow === 0 || dow === 6
  }, [isMultiDay, orderedFrom])

  const activeFilterCount =
    (datePreset !== 'today' ? 1 : 0) +
    (selectedImpacts.length > 0 ? 1 : 0) +
    (selectedCurrencies.length > 0 ? 1 : 0)

  const applyDatePreset = (preset: 'today' | 'week') => {
    setRangeAnchor(null)
    setRangeHover(null)
    if (preset === 'today') {
      setDateFrom(today)
      setDateTo(today)
      return
    }
    setDateFrom(weekRange.from)
    setDateTo(weekRange.to)
  }

  const pickWeekDay = (iso: string) => {
    if (!rangeAnchor) {
      setRangeAnchor(iso)
      setRangeHover(null)
      setDateFrom(iso)
      setDateTo(iso)
      return
    }
    const start = rangeAnchor <= iso ? rangeAnchor : iso
    const end = rangeAnchor <= iso ? iso : rangeAnchor
    setDateFrom(start)
    setDateTo(end)
    setRangeAnchor(null)
    setRangeHover(null)
  }

  const previewRange = useMemo(() => {
    if (rangeAnchor && rangeHover) {
      return rangeAnchor <= rangeHover
        ? { from: rangeAnchor, to: rangeHover }
        : { from: rangeHover, to: rangeAnchor }
    }
    return { from: orderedFrom, to: orderedTo }
  }, [orderedFrom, orderedTo, rangeAnchor, rangeHover])

  const dateRangeLabel = useMemo(() => {
    const fmt = (iso: string) =>
      parseISODate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    if (rangeAnchor) return `${fmt(rangeAnchor)} – pick end`
    if (orderedFrom === orderedTo) return fmt(orderedFrom)
    return `${fmt(orderedFrom)} – ${fmt(orderedTo)}`
  }, [orderedFrom, orderedTo, rangeAnchor])

  const toggleImpact = (impact: NewsImpact) => {
    setSelectedImpacts((prev) =>
      prev.includes(impact) ? prev.filter((item) => item !== impact) : [...prev, impact],
    )
  }

  const toggleCurrency = (code: string) => {
    setSelectedCurrencies((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    )
  }

  const clearAllFilters = () => {
    setRangeAnchor(null)
    setRangeHover(null)
    setDateFrom(today)
    setDateTo(today)
    setSelectedImpacts([])
    setSelectedCurrencies([])
  }

  return (
    <div className="page news-page">
      <PageHeader
        className="page-head--actions-end dashboard-toolbar"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              iconLeft={<RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />}
              onClick={() => setRefreshTick((t) => t + 1)}
              disabled={loading}
            >
              Refresh
            </Button>

            <div className="news-filter-wrap" ref={filterRef}>
              <Button
                variant="primary"
                size="sm"
                iconLeft={<SlidersHorizontal size={14} />}
                aria-expanded={filterOpen}
                aria-haspopup="dialog"
                onClick={() => setFilterOpen((open) => !open)}
              >
                {activeFilterCount > 0 ? `Filter (${activeFilterCount})` : 'Filter'}
              </Button>

          {filterOpen && (
            <div className="news-filter-popover" role="dialog" aria-label="Filter news">
              <div className="news-filter-head">
                <span className="news-filter-title">Filters</span>
                {activeFilterCount > 0 && (
                  <button type="button" className="news-clear-btn" onClick={clearAllFilters}>
                    Reset all
                  </button>
                )}
              </div>

              <div className="news-filter-field">
                <div className="news-filter-label-row">
                  <span className="news-filter-label">Date range</span>
                  <span className="news-filter-value num">{dateRangeLabel}</span>
                </div>

                <div className="news-preset-seg" role="group" aria-label="Date range preset">
                  {DATE_PRESET_OPTIONS.map((opt) => {
                    const active = datePreset === opt.value && !rangeAnchor
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        className={cn('news-preset-btn', active && 'is-active')}
                        aria-pressed={active}
                        onClick={() => applyDatePreset(opt.value)}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>

                <div
                  className="news-week-strip"
                  onMouseLeave={() => setRangeHover(null)}
                  role="group"
                  aria-label="Select day or range in this week"
                >
                  {weekDays.map((day) => {
                    const inRange = day.iso >= previewRange.from && day.iso <= previewRange.to
                    const isStart = inRange && day.iso === previewRange.from
                    const isEnd = inRange && day.iso === previewRange.to
                    const isEdge = day.iso === previewRange.from || day.iso === previewRange.to
                    const isToday = day.iso === today
                    return (
                      <button
                        key={day.iso}
                        type="button"
                        className={cn(
                          'news-week-day',
                          inRange && 'is-in-range',
                          isStart && 'is-range-start',
                          isEnd && 'is-range-end',
                          isEdge && 'is-edge',
                          isToday && 'is-today',
                        )}
                        aria-pressed={inRange}
                        onClick={() => pickWeekDay(day.iso)}
                        onMouseEnter={() => {
                          if (rangeAnchor) setRangeHover(day.iso)
                        }}
                      >
                        <span className="news-week-dow">{day.dow}</span>
                        <span className="news-week-num num">{day.dayNum}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="news-filter-field">
                <span className="news-filter-label">Impact</span>
                <div className="news-impact-grid">
                  {IMPACT_CHOICES.map((imp) => {
                    const active = selectedImpacts.includes(imp)
                    return (
                      <button
                        key={imp}
                        type="button"
                        className={cn('news-filter-chip', active && 'is-active')}
                        aria-pressed={active}
                        onClick={() => toggleImpact(imp)}
                      >
                        <ImpactMeter impact={imp} />
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="news-filter-field">
                <span className="news-filter-label">Currencies</span>
                <div className="news-ccy-grid">
                  {currencyChoices.map((code) => {
                    const active = selectedCurrencies.includes(code)
                    return (
                      <button
                        key={code}
                        type="button"
                        className={cn('news-filter-chip num', active && 'is-active')}
                        aria-pressed={active}
                        onClick={() => toggleCurrency(code)}
                      >
                        {code}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
          </>
        }
      />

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

      <Card className="news-card">
        {loading ? (
          <NewsTableSkeleton />
        ) : filteredEvents.length > 0 ? (
          <div className="table-wrap news-table-wrap">
            <table className="data-table news-table">
              <thead>
                <tr>
                  <th className="news-col-time">Time (PKT)</th>
                  <th className="news-col-ccy">Currency</th>
                  <th className="news-col-impact">Impact</th>
                  <th>Event</th>
                  <th className="r news-col-num">Actual</th>
                  <th className="r news-col-num">Forecast</th>
                  <th className="r news-col-num">Previous</th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.map((ev, index) => {
                  const evDay = eventKarachiIsoDate(ev.date)
                  const prevDay =
                    index > 0 ? eventKarachiIsoDate(filteredEvents[index - 1].date) : null
                  const showDayDivider = isMultiDay && evDay !== prevDay
                  const rel = formatRelativeRelease(ev.timestamp, nowMs)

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
                      <tr className="news-event-row">
                        <td className="num news-cell-time">
                          <span className="news-time-val">{formatEventKarachiTime(ev.date)}</span>
                          <small className={cn('news-time-rel', `is-${rel.state}`)}>
                            {rel.label}
                          </small>
                        </td>
                        <td>
                          <span className="news-ccy-label num">{ev.currency}</span>
                        </td>
                        <td>
                          <ImpactMeter impact={ev.impact} />
                        </td>
                        <td className="news-cell-event">
                          <span className="news-event-title">{ev.title}</span>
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
              rangeEvents.length > 0 && (selectedImpacts.length > 0 || selectedCurrencies.length > 0)
                ? 'No matching events'
                : isSingleWeekend
                  ? 'Markets closed today'
                  : 'No events scheduled'
            }
            description={
              rangeEvents.length > 0 && (selectedImpacts.length > 0 || selectedCurrencies.length > 0)
                ? `${rangeEvents.length} event${rangeEvents.length === 1 ? '' : 's'} hidden by your current filters.`
                : isSingleWeekend
                  ? 'Major forex and equity markets are closed for the weekend.'
                  : 'There are no Forex Factory events scheduled for the selected date range.'
            }
            actions={
              activeFilterCount > 0 ? (
                <Button variant="secondary" size="sm" onClick={clearAllFilters}>
                  Reset filters
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>
    </div>
  )
}
