import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowDown, ArrowUpRight, Globe, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import {
  eventKarachiIsoDate,
  formatKarachiDayHeading,
  impactLabel,
  karachiTodayISO,
} from '@/lib/news'
import {
  fetchMarketStories,
  formatStoryKarachiClock,
  formatStoryRelativeTime,
  STORY_HORIZONS,
  STORY_IMPACTS,
  STORY_TOPICS,
  type GoldBias,
  type MarketStory,
  type StoryHorizon,
  type StoryImpact,
  type StoryTopic,
} from '@/lib/stories'
import { cn } from '@/lib/cn'

const INITIAL_COUNT = 24
const LOAD_MORE_STEP = 18

const HORIZON_LABELS: Record<'all' | StoryHorizon, string> = {
  all: 'All',
  short: 'Short',
  mid: 'Mid',
  long: 'Long',
}

const HORIZON_ROW_LABELS: Record<StoryHorizon, string> = {
  short: 'Short-term',
  mid: 'Mid-term',
  long: 'Long-term',
}

const IMPACT_OPTIONS: { value: 'all' | StoryImpact; label: string; impact?: StoryImpact }[] =
  STORY_IMPACTS.map((imp) => ({
    value: imp,
    label: imp === 'all' ? 'All' : imp.charAt(0).toUpperCase() + imp.slice(1),
    impact: imp === 'all' ? undefined : imp,
  }))

const HORIZON_OPTIONS: { value: 'all' | StoryHorizon; label: string }[] = STORY_HORIZONS.map(
  (h) => ({
    value: h,
    label: HORIZON_LABELS[h],
  }),
)

const BIAS_OPTIONS: { value: 'all' | GoldBias; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'bullish', label: 'Bullish ↑' },
  { value: 'bearish', label: 'Bearish ↓' },
  { value: 'watch', label: 'Neutral' },
]

const CORE_SOURCES = [
  'Forex Factory',
  'Bloomberg',
  'Reuters',
  'Financial Times',
  'CNBC',
  'Wall Street Journal',
  'Investing.com',
  'FXStreet',
]

function topicClassName(topic: StoryTopic): string {
  switch (topic) {
    case 'Central Banks':
      return 'is-central-banks'
    case 'Macro':
      return 'is-macro'
    case 'Policy & Geo':
      return 'is-policy-geo'
    case 'Commodities':
      return 'is-commodities'
    case 'Markets':
      return 'is-markets'
  }
}

function biasText(bias: GoldBias): string | null {
  if (bias === 'bullish') return 'Bullish Gold ↑'
  if (bias === 'bearish') return 'Bearish Gold ↓'
  return null
}

function StoryImpactMeter({ impact, hideLabel = false }: { impact: StoryImpact; hideLabel?: boolean }) {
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

function StoriesSkeleton() {
  return (
    <Card className="stories-feed-card" aria-busy="true" aria-label="Loading market stories">
      <div className="stories-day-divider is-first" aria-hidden="true">
        <span className="stories-skel-bar" style={{ width: '120px', height: '11px' }} />
      </div>
      <div className="stories-feed-list">
        {Array.from({ length: 7 }).map((_, idx) => (
          <div key={idx} className="stories-feed-row" aria-hidden="true">
            <div className="stories-row-meta">
              <span className="stories-skel-bar" style={{ width: '64px', height: '11px' }} />
              <span className="stories-skel-bar" style={{ width: '82px', height: '11px' }} />
              <span className="stories-skel-bar" style={{ width: '120px', height: '11px' }} />
            </div>
            <span
              className="stories-skel-bar"
              style={{ width: `${72 + (idx % 3) * 8}%`, height: '16px' }}
            />
            {idx % 2 === 0 && (
              <span
                className="stories-skel-bar"
                style={{ width: `${55 + (idx % 2) * 18}%`, height: '12px' }}
              />
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}

export function StoriesPage() {
  const [stories, setStories] = useState<MarketStory[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [impactFilter, setImpactFilter] = useState<'all' | StoryImpact>('all')
  const [topic, setTopic] = useState<'All' | StoryTopic>('All')
  const [horizon, setHorizon] = useState<'all' | StoryHorizon>('all')
  const [biasFilter, setBiasFilter] = useState<'all' | GoldBias>('all')
  const [sourceFilter, setSourceFilter] = useState<string>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const filterRef = useRef<HTMLDivElement>(null)
  const [visibleCount, setVisibleCount] = useState(INITIAL_COUNT)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const today = useMemo(() => karachiTodayISO(), [Math.floor(nowMs / 60_000)])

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

  const loadStories = useCallback(
    async (forceRefresh: boolean, background: boolean, signal?: AbortSignal) => {
      if (background) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError(null)

      try {
        const result = await fetchMarketStories(signal, forceRefresh)
        if (!signal?.aborted) {
          setStories(result.stories)
        }
      } catch (err) {
        if (signal?.aborted) return
        setError(err instanceof Error ? err.message : 'Unable to load market stories.')
      } finally {
        if (!signal?.aborted) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadStories(false, false, controller.signal)
    return () => controller.abort()
  }, [loadStories])

  useEffect(() => {
    const clockTimer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 30_000)
    return () => window.clearInterval(clockTimer)
  }, [])

  const availableSources = useMemo(() => {
    const counts = new Map<string, number>()
    stories.forEach((s) => {
      counts.set(s.sourceName, (counts.get(s.sourceName) ?? 0) + 1)
    })
    const ordered = CORE_SOURCES.filter((name) => counts.has(name))
    const extras = Array.from(counts.keys())
      .filter((name) => !CORE_SOURCES.includes(name))
      .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
    return [...ordered, ...extras].slice(0, 8)
  }, [stories])

  const filteredStories = useMemo(() => {
    return stories.filter((item) => {
      if (impactFilter !== 'all' && item.impact !== impactFilter) return false
      if (topic !== 'All' && item.topic !== topic) return false
      if (horizon !== 'all' && item.horizon !== horizon) return false
      if (biasFilter !== 'all' && item.goldBias !== biasFilter) return false
      if (sourceFilter !== 'all' && item.sourceName !== sourceFilter) return false
      return true
    })
  }, [biasFilter, horizon, impactFilter, sourceFilter, stories, topic])

  useEffect(() => {
    setVisibleCount(INITIAL_COUNT)
  }, [impactFilter, topic, horizon, biasFilter, sourceFilter])

  const visibleStories = useMemo(
    () => filteredStories.slice(0, visibleCount),
    [filteredStories, visibleCount],
  )

  const hasMore = visibleStories.length < filteredStories.length
  const remainingCount = filteredStories.length - visibleStories.length
  const activeFilterCount =
    Number(impactFilter !== 'all') +
    Number(topic !== 'All') +
    Number(horizon !== 'all') +
    Number(biasFilter !== 'all') +
    Number(sourceFilter !== 'all')

  const handleManualRefresh = () => {
    void loadStories(true, stories.length > 0)
  }

  const resetFilters = () => {
    setImpactFilter('all')
    setTopic('All')
    setHorizon('all')
    setBiasFilter('all')
    setSourceFilter('all')
  }

  return (
    <div className="page stories-page">
      {/* Top Page Action Bar */}
      <div className="stories-actions-bar">
        <Button
          variant="secondary"
          size="sm"
          className="whitespace-nowrap"
          iconLeft={
            <RefreshCw
              size={13}
              className={loading || refreshing ? 'animate-spin' : undefined}
            />
          }
          onClick={handleManualRefresh}
          disabled={loading || refreshing}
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
                className="filter-pop is-stories"
                role="dialog"
                aria-label="Filter market stories"
                initial={{ opacity: 0, y: 5, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 5, scale: 0.98 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="filter-pop-head">
                  <b>Filter</b>
                  <div className="filter-pop-head-right">
                    <span className="filter-pop-count num">
                      {filteredStories.length} {filteredStories.length === 1 ? 'story' : 'stories'}
                    </span>
                    {activeFilterCount > 0 && (
                      <button type="button" className="filter-pop-reset" onClick={resetFilters}>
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
                          {opt.impact && <StoryImpactMeter impact={opt.impact} hideLabel />}
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Horizon</span>
                    <div className="filter-chip-row">
                      {HORIZON_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={cn('filter-chip', horizon === opt.value && 'is-active')}
                          onClick={() => setHorizon(opt.value)}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Gold Bias</span>
                    <div className="filter-chip-row">
                      {BIAS_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={cn('filter-chip', biasFilter === opt.value && 'is-active')}
                          onClick={() => setBiasFilter(opt.value)}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="filter-pop-section">
                    <span className="filter-pop-label">Category</span>
                    <div className="filter-chip-row">
                      {STORY_TOPICS.map((item) => (
                        <button
                          key={item}
                          type="button"
                          className={cn('filter-chip', topic === item && 'is-active')}
                          onClick={() => setTopic(item)}
                        >
                          <span>{item}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {availableSources.length > 0 && (
                    <div className="filter-pop-section">
                      <span className="filter-pop-label">Source</span>
                      <div className="filter-chip-row">
                        <button
                          type="button"
                          className={cn('filter-chip', sourceFilter === 'all' && 'is-active')}
                          onClick={() => setSourceFilter('all')}
                        >
                          <span>All</span>
                        </button>
                        {availableSources.map((src) => (
                          <button
                            key={src}
                            type="button"
                            className={cn('filter-chip', sourceFilter === src && 'is-active')}
                            onClick={() => setSourceFilter(src)}
                          >
                            <span>{src}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {error && (
        <div className="news-error-banner" role="alert">
          <div className="news-error-copy">
            <AlertCircle size={15} />
            <div>
              <b>Stories unavailable</b>
              <span>{error}</span>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={handleManualRefresh}>
            Retry
          </Button>
        </div>
      )}

      {loading && stories.length === 0 ? (
        <StoriesSkeleton />
      ) : filteredStories.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Globe size={20} />}
            title={activeFilterCount > 0 ? 'No matching stories' : 'No stories right now'}
            description={
              activeFilterCount > 0
                ? 'Try resetting the filters to see all authorized market stories.'
                : 'Live market stories from authorized wires will appear here.'
            }
            actions={
              activeFilterCount > 0 ? (
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Reset filters
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={handleManualRefresh}>
                  Refresh
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <Card className="stories-feed-card">
          <div className="stories-feed-list">
            {visibleStories.map((story, index) => {
              const storyDay = eventKarachiIsoDate(story.publishedAt)
              const prevDay =
                index > 0 ? eventKarachiIsoDate(visibleStories[index - 1].publishedAt) : null
              const showDayDivider = Boolean(storyDay) && storyDay !== prevDay
              const rel = formatStoryRelativeTime(story.timestamp, nowMs)
              const clock = formatStoryKarachiClock(story.publishedAt)
              const bias = biasText(story.goldBias)

              return (
                <Fragment key={story.id}>
                  {showDayDivider && (
                    <div className={cn('stories-day-divider', index === 0 && 'is-first')}>
                      <span>{formatKarachiDayHeading(storyDay)}</span>
                      {storyDay === today && <small className="is-today">Today</small>}
                    </div>
                  )}

                  <article className="stories-feed-row">
                    <div className="stories-row-meta num">
                      <StoryImpactMeter impact={story.impact} />
                      <span className="news-toolbar-sep" aria-hidden="true">·</span>
                      <span className={cn('stories-row-topic', topicClassName(story.topic))}>
                        {story.topic}
                      </span>
                      <span className="news-toolbar-sep" aria-hidden="true">·</span>
                      <span className="stories-row-horizon">{HORIZON_ROW_LABELS[story.horizon]}</span>
                      {bias && (
                        <>
                          <span className="news-toolbar-sep" aria-hidden="true">·</span>
                          <span className={cn('stories-row-bias', `is-${story.goldBias}`)}>
                            {bias}
                          </span>
                        </>
                      )}
                      <span className="news-toolbar-sep" aria-hidden="true">·</span>
                      <span className="stories-row-source">{story.sourceName}</span>
                      <span className="news-toolbar-sep" aria-hidden="true">·</span>
                      <span className="stories-row-time">
                        {clock ? `${clock} PKT (${rel})` : rel}
                      </span>
                    </div>

                    <a
                      href={story.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="stories-row-link"
                    >
                      <span className="stories-row-headline">{story.title}</span>
                      <ArrowUpRight size={14} className="stories-ext-icon" aria-hidden="true" />
                    </a>

                    {story.summary && <p className="stories-row-summary">{story.summary}</p>}
                  </article>
                </Fragment>
              )
            })}
          </div>

          {hasMore && (
            <div className="stories-wire-foot">
              <button
                type="button"
                className="stories-more-btn"
                onClick={() => setVisibleCount((c) => c + LOAD_MORE_STEP)}
              >
                <ArrowDown size={13} />
                <span>
                  Show {Math.min(LOAD_MORE_STEP, remainingCount)} more ({remainingCount} remaining)
                </span>
              </button>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
