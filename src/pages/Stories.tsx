import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Flame,
  Newspaper,
  Play,
  Radio,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import {
  fetchMarketStories,
  formatStoryKarachiClock,
  formatStoryRelativeTime,
  STORY_CATEGORIES,
  type MarketStory,
  type StoryCategory,
} from '@/lib/stories'
import { cn } from '@/lib/cn'

const INITIAL_LATEST_COUNT = 10
const LOAD_MORE_STEP = 12
const STREAM_POLL_MS = 60_000

function formatCompactAge(timestampSec: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - timestampSec)
  if (diffSec < 60) return 'now'
  const totalMin = Math.floor(diffSec / 60)
  if (totalMin < 60) return `${totalMin}m`
  const hours = Math.floor(totalMin / 60)
  const mins = totalMin % 60
  if (hours < 24) {
    return hours < 3 && mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  }
  const days = Math.floor(hours / 24)
  return `${days}d`
}

function StoryThumbnail({
  src,
  alt,
  domain,
  category,
  isVideo,
}: {
  src: string | null
  alt: string
  domain: string
  category: StoryCategory
  isVideo: boolean
}) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [src])

  const monogram = domain
    .replace(/^www\./, '')
    .split('.')[0]
    .slice(0, 3)
    .toUpperCase()

  if (!src || failed) {
    return (
      <div className="stories-media stories-media-fallback" aria-hidden="true">
        <span className="stories-media-cat">{category}</span>
        <b className="stories-media-mono">{monogram || 'FF'}</b>
        {isVideo && (
          <span className="stories-media-play">
            <Play size={12} fill="currentColor" />
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="stories-media">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
      {isVideo && (
        <span className="stories-media-play" aria-hidden="true">
          <Play size={12} fill="currentColor" />
        </span>
      )}
    </div>
  )
}

function StoriesSkeleton() {
  return (
    <div className="stories-layout" aria-busy="true" aria-label="Loading Forex Factory stories">
      <Card className="stories-hero-card">
        <div className="stories-hero-top">
          <span className="stories-skel-bar" style={{ width: '190px', height: '12px' }} />
          <span className="stories-skel-bar" style={{ width: '74px', height: '24px' }} />
        </div>
        <div className="stories-hero-main">
          <span className="stories-skel-bar" style={{ width: '92%', height: '22px' }} />
          <span className="stories-skel-bar" style={{ width: '68%', height: '22px' }} />
          <div className="stories-hero-split">
            <span className="stories-skel-thumb" />
            <div className="stories-hero-copy">
              <span className="stories-skel-bar" style={{ width: '100%', height: '13px' }} />
              <span className="stories-skel-bar" style={{ width: '96%', height: '13px' }} />
              <span className="stories-skel-bar" style={{ width: '88%', height: '13px' }} />
              <span className="stories-skel-bar" style={{ width: '52%', height: '13px' }} />
            </div>
          </div>
        </div>
        <div className="stories-trending-section">
          <div className="stories-trending-head">
            <span className="stories-skel-bar" style={{ width: '130px', height: '12px' }} />
          </div>
          <div className="stories-trending-grid">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="stories-trending-cell" aria-hidden="true">
                <span className="stories-skel-bar" style={{ width: '48%', height: '10px' }} />
                <span className="stories-skel-bar" style={{ width: '90%', height: '14px' }} />
                <span className="stories-skel-bar" style={{ width: '72%', height: '12px' }} />
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card className="stories-wire-card">
        <div className="stories-wire-head">
          <span className="stories-skel-bar" style={{ width: '96px', height: '14px' }} />
          <span className="stories-skel-bar" style={{ width: '56px', height: '11px' }} />
        </div>
        <div className="stories-wire-list">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="stories-wire-row stories-wire-skel" aria-hidden="true">
              <span className="stories-skel-bar" style={{ width: '34px', height: '12px' }} />
              <div className="stories-wire-main">
                <span
                  className="stories-skel-bar"
                  style={{ width: `${74 + (idx % 3) * 8}%`, height: '13px' }}
                />
                <span
                  className="stories-skel-bar"
                  style={{ width: `${42 + (idx % 2) * 14}%`, height: '10px' }}
                />
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

export function StoriesPage() {
  const [stories, setStories] = useState<MarketStory[]>([])
  const [hotStories, setHotStories] = useState<MarketStory[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [category, setCategory] = useState<'All' | StoryCategory>('All')
  const [query, setQuery] = useState('')
  const [streaming, setStreaming] = useState(true)
  const [visibleCount, setVisibleCount] = useState(INITIAL_LATEST_COUNT)
  const [hotIndex, setHotIndex] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())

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
          setHotStories(result.hotStories)
          setHotIndex((prev) => (prev < result.hotStories.length ? prev : 0))
        }
      } catch (err) {
        if (signal?.aborted) return
        setError(err instanceof Error ? err.message : 'Unable to load Forex Factory stories.')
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

  useEffect(() => {
    if (!streaming) return
    const controller = new AbortController()
    const timer = window.setInterval(() => {
      void loadStories(true, true, controller.signal)
    }, STREAM_POLL_MS)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [streaming, loadStories])

  const normalizedQuery = query.trim().toLowerCase()

  const matchesFilters = useCallback(
    (item: MarketStory) => {
      if (category !== 'All' && item.category !== category) return false
      if (!normalizedQuery) return true
      const haystack =
        `${item.title} ${item.sourceDomain} ${item.summary} ${item.ffCategory ?? ''}`.toLowerCase()
      return haystack.includes(normalizedQuery)
    },
    [category, normalizedQuery],
  )

  const filteredStories = useMemo(
    () => stories.filter(matchesFilters),
    [stories, matchesFilters],
  )

  const filteredHotStories = useMemo(() => {
    const matchingHot = hotStories.filter(matchesFilters)
    if (matchingHot.length > 0) return matchingHot
    return filteredStories.slice(0, 6)
  }, [hotStories, filteredStories, matchesFilters])

  useEffect(() => {
    setVisibleCount(INITIAL_LATEST_COUNT)
    setHotIndex(0)
  }, [category, normalizedQuery])

  const visibleLatest = useMemo(
    () => filteredStories.slice(0, visibleCount),
    [filteredStories, visibleCount],
  )

  const featuredHot = filteredHotStories[hotIndex] ?? filteredHotStories[0] ?? null
  const trendingBriefs = useMemo(
    () => filteredHotStories.filter((item) => item.id !== featuredHot?.id).slice(0, 4),
    [filteredHotStories, featuredHot],
  )

  const hasMoreLatest = visibleLatest.length < filteredStories.length
  const remainingCount = filteredStories.length - visibleLatest.length

  const handleManualRefresh = () => {
    void loadStories(true, stories.length > 0)
  }

  const resetFilters = () => {
    setCategory('All')
    setQuery('')
  }

  const hasActiveFilter = category !== 'All' || normalizedQuery.length > 0

  return (
    <div className="page stories-page">
      <PageHeader
        className="page-head--actions-end dashboard-toolbar stories-header"
        actions={
          <div className="stories-toolbar">
            <div className="search-input stories-search">
              <Search size={13} aria-hidden="true" />
              <input
                type="search"
                className="input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search Forex Factory stories…"
                aria-label="Search Forex Factory stories"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  className="stories-search-clear"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="stories-topic-seg" role="group" aria-label="Filter stories by topic">
              {STORY_CATEGORIES.map((topic) => {
                const active = category === topic
                return (
                  <button
                    key={topic}
                    type="button"
                    className={cn('stories-topic-btn', active && 'is-active')}
                    aria-pressed={active}
                    onClick={() => setCategory(topic)}
                  >
                    {topic}
                  </button>
                )
              })}
            </div>

            <div className="stories-toolbar-btns">
              <Button
                variant="secondary"
                size="sm"
                iconLeft={
                  <RefreshCw
                    size={14}
                    className={loading || refreshing ? 'animate-spin' : undefined}
                  />
                }
                onClick={handleManualRefresh}
                disabled={loading || refreshing}
              >
                Refresh
              </Button>

              <Button
                variant={streaming ? 'primary' : 'secondary'}
                size="sm"
                iconLeft={<Radio size={14} />}
                aria-pressed={streaming}
                onClick={() => setStreaming((prev) => !prev)}
              >
                {streaming ? 'Live stream' : 'Stream'}
              </Button>
            </div>
          </div>
        }
      />

      {error && (
        <div className="news-error-banner" role="alert">
          <div className="news-error-copy">
            <AlertCircle size={15} />
            <div>
              <b>Forex Factory stories unavailable</b>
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
            icon={<Newspaper size={20} />}
            title={hasActiveFilter ? 'No matching stories' : 'No Forex Factory stories right now'}
            description={
              hasActiveFilter
                ? 'Try clearing your search or switching back to all market topics.'
                : 'Live Forex Factory headlines will appear here as soon as the feed responds.'
            }
            actions={
              hasActiveFilter ? (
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
        <div className="stories-layout">
          {/* Primary Editorial Column: Featured Hot Story + Trending Briefs */}
          <Card className="stories-hero-card">
            {featuredHot && (
              <>
                <div className="stories-hero-top">
                  <div
                    className="stories-hero-kicker num"
                    title={formatStoryKarachiClock(featuredHot.publishedAt)}
                  >
                    <Flame size={13} className="stories-hot-flame" aria-hidden="true" />
                    <span>Hot Story</span>
                    <span aria-hidden="true">·</span>
                    <span>{featuredHot.ffCategory || featuredHot.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatStoryRelativeTime(featuredHot.timestamp, nowMs)}</span>
                  </div>

                  {filteredHotStories.length > 1 && (
                    <div className="stories-hot-nav" aria-label="Cycle hot stories">
                      <button
                        type="button"
                        className="stories-hot-step"
                        aria-label="Previous hot story"
                        onClick={() =>
                          setHotIndex((idx) =>
                            idx === 0 ? filteredHotStories.length - 1 : idx - 1,
                          )
                        }
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span className="stories-hot-pos num">
                        {String(hotIndex + 1).padStart(2, '0')} /{' '}
                        {String(filteredHotStories.length).padStart(2, '0')}
                      </span>
                      <button
                        type="button"
                        className="stories-hot-step"
                        aria-label="Next hot story"
                        onClick={() =>
                          setHotIndex((idx) => (idx + 1) % filteredHotStories.length)
                        }
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="stories-hero-main">
                  <a
                    href={featuredHot.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="stories-hero-headline"
                  >
                    {featuredHot.title}
                  </a>

                  <div className="stories-hero-split">
                    <a
                      href={featuredHot.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="stories-media-link"
                      tabIndex={-1}
                    >
                      <StoryThumbnail
                        src={featuredHot.imageUrl}
                        alt={featuredHot.title}
                        domain={featuredHot.sourceDomain}
                        category={featuredHot.category}
                        isVideo={featuredHot.mediaType === 'video'}
                      />
                    </a>

                    <div className="stories-hero-copy">
                      <p className="stories-hero-summary">
                        {featuredHot.summary ||
                          `Featured ${featuredHot.category.toLowerCase()} story published on Forex Factory. Open the full story to read the complete market commentary.`}
                      </p>

                      <div className="stories-hero-actions">
                        <a
                          href={featuredHot.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="stories-hero-cta"
                        >
                          <span>Read on Forex Factory</span>
                          <ArrowUpRight size={13} />
                        </a>

                        <a
                          href={featuredHot.sourceUrl || featuredHot.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="stories-hero-source"
                        >
                          <span>From {featuredHot.sourceDomain}</span>
                          <ArrowUpRight size={12} />
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {trendingBriefs.length > 0 && (
              <div className="stories-trending-section">
                <div className="stories-trending-head">
                  <span>More trending stories</span>
                  <span className="stories-trending-sub num">Forex Factory</span>
                </div>

                <div className="stories-trending-grid">
                  {trendingBriefs.map((item, idx) => {
                    const rank = String(idx + 2).padStart(2, '0')
                    const rel = formatStoryRelativeTime(item.timestamp, nowMs)
                    return (
                      <article key={item.id} className="stories-trending-cell">
                        <div className="stories-trending-meta num">
                          <span className="stories-trending-rank">{rank}</span>
                          <span aria-hidden="true">·</span>
                          <span className="stories-trending-domain">{item.sourceDomain}</span>
                          <span aria-hidden="true">·</span>
                          <span>{rel}</span>
                        </div>

                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="stories-trending-title"
                        >
                          <span>{item.title}</span>
                          <ArrowUpRight size={12} className="stories-ext-icon" aria-hidden="true" />
                        </a>

                        {item.summary && (
                          <p className="stories-trending-excerpt">{item.summary}</p>
                        )}
                      </article>
                    )
                  })}
                </div>
              </div>
            )}
          </Card>

          {/* Secondary Column: Chronological Latest Wire */}
          <Card className="stories-wire-card">
            <div className="stories-wire-head">
              <div className="stories-wire-title">
                <Newspaper size={14} aria-hidden="true" />
                <span>Latest Stories</span>
              </div>
              <span className="stories-wire-count num">
                {filteredStories.length} {filteredStories.length === 1 ? 'story' : 'stories'}
              </span>
            </div>

            <div className="stories-wire-list">
              {visibleLatest.map((story) => {
                const compactAge = formatCompactAge(story.timestamp, nowMs)
                const exactClock = formatStoryKarachiClock(story.publishedAt)
                const fullRel = formatStoryRelativeTime(story.timestamp, nowMs)

                return (
                  <article key={story.id} className="stories-wire-row">
                    <span
                      className="stories-wire-age num"
                      title={`${fullRel}${exactClock ? ` · ${exactClock}` : ''}`}
                    >
                      {compactAge}
                    </span>

                    <a
                      href={story.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="stories-wire-link"
                    >
                      <span className="stories-wire-headline">
                        <span>{story.title}</span>
                        <ArrowUpRight size={12} className="stories-ext-icon" aria-hidden="true" />
                      </span>
                      <span className="stories-wire-meta num">
                        From {story.sourceDomain} · {story.ffCategory || story.category}
                        {story.mediaType === 'video' ? ' · Video' : ''}
                      </span>
                    </a>
                  </article>
                )
              })}
            </div>

            <div className="stories-wire-foot">
              {hasMoreLatest ? (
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
              ) : (
                <span className="stories-foot-done num">
                  Showing all {filteredStories.length} stories
                </span>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
