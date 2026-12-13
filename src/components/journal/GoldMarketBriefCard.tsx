import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Minus,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import {
  buildAgentTraderContext,
  fetchGoldMarketBrief,
  GoldBriefClientError,
  type FundamentalBias,
  type GoldMarketBrief,
  type JournalAlignment,
  type QuoteSnapshot,
} from '@/lib/goldBrief'
import { signedMoney } from '@/lib/format'
import {
  fetchMarketNews,
  getKarachiWeekRange,
  karachiTodayISO,
} from '@/lib/news'
import { useApp } from '@/store/AppStore'
import type { PlanBias } from '@/lib/types'
import { cn } from '@/lib/cn'

const EXPANDED_STORAGE_KEY = 'ta:journal-brief-expanded:v1'
const POST_NEWS_TRIGGER_PREFIX = 'ta:post-news-brief:'

function BiasIcon({ bias }: { bias: FundamentalBias | 'Mixed' }) {
  if (bias === 'Bullish') return <TrendingUp size={12} aria-hidden="true" />
  if (bias === 'Bearish') return <TrendingDown size={12} aria-hidden="true" />
  return <Minus size={12} aria-hidden="true" />
}

function AlignmentIcon({ alignment }: { alignment: JournalAlignment }) {
  if (alignment === 'Aligned') return <CheckCircle2 size={12} aria-hidden="true" />
  if (alignment === 'Conflict') return <ShieldAlert size={12} aria-hidden="true" />
  return <AlertTriangle size={12} aria-hidden="true" />
}

function biasToneClass(bias: FundamentalBias | 'Mixed'): string {
  if (bias === 'Bullish') return 'is-pos'
  if (bias === 'Bearish') return 'is-neg'
  return 'is-neutral'
}

function formatQuoteValue(q: QuoteSnapshot): string {
  const sign = q.changePct >= 0 ? '+' : ''
  if (q.unit === 'usd') return `$${q.price.toFixed(2)} (${sign}${q.changePct.toFixed(2)}%)`
  if (q.unit === 'pct') return `${q.price.toFixed(2)}% (${sign}${q.changePct.toFixed(2)}%)`
  return `${q.price.toFixed(2)} (${sign}${q.changePct.toFixed(2)}%)`
}

function formatRelativeAge(iso: string, nowMs: number): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  return `${hrs}h ago`
}

function mapBiasToPlan(bias: FundamentalBias): PlanBias {
  if (bias === 'Bullish') return 'Long'
  if (bias === 'Bearish') return 'Short'
  return 'Neutral'
}

export function GoldMarketBriefCard({ todayIso }: { todayIso: string }) {
  const { activeAccount, activeTrades, activeNotes, savePlan, openDayReview, showToast } = useApp()

  const [brief, setBrief] = useState<GoldMarketBrief | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(EXPANDED_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })

  const abortRef = useRef<AbortController | null>(null)

  const traderContext = useMemo(() => {
    if (!activeAccount) return null
    return buildAgentTraderContext({
      account: activeAccount,
      trades: activeTrades,
      notes: activeNotes,
      todayIso,
    })
  }, [activeAccount, activeTrades, activeNotes, todayIso])

  const loadBrief = useCallback(
    async (opts?: { forceRefresh?: boolean; trigger?: 'daily' | 'post-news' | 'manual' }) => {
      if (!activeAccount || !traderContext) return
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      const isManualRefresh = Boolean(opts?.forceRefresh)
      if (isManualRefresh) setRefreshing(true)
      else if (!brief) setLoading(true)
      setError('')
      setErrorCode(undefined)

      try {
        const res = await fetchGoldMarketBrief({
          accountId: activeAccount.id,
          traderContext,
          trigger: opts?.trigger ?? (isManualRefresh ? 'manual' : 'daily'),
          forceRefresh: isManualRefresh,
          signal: controller.signal,
        })
        if (!controller.signal.aborted) {
          setBrief(res.brief)
          setNowMs(Date.now())
        }
      } catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof GoldBriefClientError) {
          setError(err.message)
          setErrorCode(err.code)
        } else {
          setError(err instanceof Error ? err.message : 'Could not load Gold market brief.')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [activeAccount, traderContext, brief],
  )

  useEffect(() => {
    if (!activeAccount || !traderContext) return
    void loadBrief()
    return () => {
      abortRef.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAccount?.id, todayIso])

  useEffect(() => {
    if (!activeAccount || !traderContext) return
    let cancelled = false

    const checkPostNews = async () => {
      try {
        const kToday = karachiTodayISO()
        const { from, to } = getKarachiWeekRange(kToday)
        const feed = await fetchMarketNews(from, to)
        if (cancelled || !feed.ok) return
        const nowSec = Math.floor(Date.now() / 1000)
        const justReleased = feed.events.find((ev) => {
          const age = nowSec - ev.timestamp
          return age >= 60 && age <= 15 * 60 && Boolean(ev.actual)
        })
        if (!justReleased) return
        const seenKey = `${POST_NEWS_TRIGGER_PREFIX}${justReleased.id}`
        try {
          if (window.sessionStorage.getItem(seenKey)) return
          window.sessionStorage.setItem(seenKey, '1')
        } catch {
          // Ignore storage error
        }
        await loadBrief({ forceRefresh: true, trigger: 'post-news' })
      } catch {
        // Silent watch failure; existing brief stays visible
      }
    }

    const timer = window.setInterval(() => {
      void checkPostNews()
      setNowMs(Date.now())
    }, 60 * 1000)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [activeAccount, traderContext, loadBrief])

  const toggleExpanded = () => {
    const next = !expanded
    setExpanded(next)
    try {
      window.localStorage.setItem(EXPANDED_STORAGE_KEY, next ? '1' : '0')
    } catch {
      // Ignore storage error
    }
  }

  const handleApplyBiasToPlan = () => {
    if (!activeAccount || !brief) return
    const existing = activeNotes[todayIso]
    const nextBias = mapBiasToPlan(brief.horizons.shortTerm.bias)
    const existingText = existing?.planText?.trim() ?? ''

    if (!existingText) {
      const catalystNote = [
        `Macro (${brief.regimeLabel}): ${brief.goldLeadSummary}`,
        brief.newsReview.nextCatalyst ? `Next catalyst: ${brief.newsReview.nextCatalyst}` : '',
        brief.journalAndMetrics.actionRule ? `Rule: ${brief.journalAndMetrics.actionRule}` : '',
      ]
        .filter(Boolean)
        .join('\n')

      savePlan(activeAccount.id, todayIso, catalystNote, existing?.planImages, nextBias)
      openDayReview(todayIso, { editPlan: true })
      showToast('Pre-trade plan drafted', `Applied ${nextBias} bias from today’s brief.`, 'success')
      return
    }

    savePlan(activeAccount.id, todayIso, existingText, existing?.planImages, nextBias)
    showToast('Bias updated', `Today’s plan bias set to ${nextBias}.`, 'success')
  }

  if (!activeAccount) return null

  const m = traderContext?.metrics

  return (
    <Card className="journal-brief-card" aria-busy={loading || refreshing}>
      <div className="journal-brief-head">
        <div className="journal-brief-title-wrap">
          <div className="journal-brief-icon" aria-hidden="true">
            <Compass size={16} />
          </div>
          <div className="journal-brief-heading-copy">
            <div className="journal-brief-title-row">
              <h2 className="journal-brief-title">Gold market brief · XAU/USD</h2>
              {brief && (
                <>
                  <span className="journal-plan-sep" aria-hidden="true">·</span>
                  <span className="journal-brief-regime">{brief.regimeLabel}</span>
                  <span className="journal-plan-sep" aria-hidden="true">·</span>
                  <span className="journal-brief-meta">
                    {brief.triggerLabel} · {formatRelativeAge(brief.generatedAt, nowMs)}
                  </span>
                </>
              )}
            </div>

            {brief && (brief.quotes.gold || brief.quotes.dxy || brief.quotes.us10y) && (
              <div className="journal-brief-quotes num">
                {brief.quotes.gold && (
                  <span>
                    Gold <b>{formatQuoteValue(brief.quotes.gold)}</b>
                  </span>
                )}
                {brief.quotes.dxy && (
                  <>
                    <span className="journal-plan-sep" aria-hidden="true">·</span>
                    <span>
                      DXY <b>{formatQuoteValue(brief.quotes.dxy)}</b>
                    </span>
                  </>
                )}
                {brief.quotes.us10y && (
                  <>
                    <span className="journal-plan-sep" aria-hidden="true">·</span>
                    <span>
                      US 10Y <b>{formatQuoteValue(brief.quotes.us10y)}</b>
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="journal-brief-actions">
          {brief && (
            <Button
              variant="ghost"
              size="sm"
              className="whitespace-nowrap"
              iconRight={expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              onClick={toggleExpanded}
            >
              {expanded ? 'Hide details' : 'Full review'}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            className="whitespace-nowrap"
            disabled={loading || refreshing}
            iconLeft={<RefreshCw size={12} className={refreshing ? 'spin' : undefined} />}
            onClick={() => void loadBrief({ forceRefresh: true, trigger: 'manual' })}
          >
            {refreshing ? 'Updating' : 'Refresh'}
          </Button>
        </div>
      </div>

      {loading && !brief ? (
        <div className="journal-brief-skeleton" aria-label="Analyzing news, stories, metrics and journal">
          <div className="journal-brief-skel-line" style={{ width: '88%' }} />
          <div className="journal-brief-skel-line" style={{ width: '72%' }} />
          <div className="journal-brief-skel-horizons">
            <div className="journal-brief-skel-col" />
            <div className="journal-brief-skel-col" />
            <div className="journal-brief-skel-col" />
          </div>
        </div>
      ) : error && !brief ? (
        <div className="journal-brief-error" role="alert">
          <div className="journal-brief-error-copy">
            <AlertCircle size={15} />
            <div>
              <b>
                {errorCode === 'MISSING_KEY'
                  ? 'Gemini API key required for live market brief'
                  : 'Market brief unavailable'}
              </b>
              <span>{error}</span>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadBrief({ forceRefresh: true, trigger: 'manual' })}
          >
            Retry
          </Button>
        </div>
      ) : brief ? (
        <>
          {error && (
            <div className="journal-brief-inline-warn" role="status">
              <AlertCircle size={13} />
              <span>Showing last brief — refresh failed: {error}</span>
            </div>
          )}

          {/* 1. Clear 2-column summary: Market Conditions vs Gold Direction */}
          <div className="journal-brief-summary-grid">
            <div className="journal-brief-summary-col">
              <span className="journal-brief-kicker">Market conditions</span>
              <p className="journal-brief-lead-text">{brief.marketCondition}</p>
            </div>
            <div className="journal-brief-summary-col">
              <span className="journal-brief-kicker">Where fundamentals lead Gold</span>
              <p className="journal-brief-lead-text">{brief.goldLeadSummary}</p>
            </div>
          </div>

          {/* 2. What's pulling Gold right now (3 crisp driver bullets) */}
          {brief.marketDrivers && brief.marketDrivers.length > 0 && (
            <div className="journal-brief-drivers-strip">
              {brief.marketDrivers.map((drv, idx) => (
                <div key={`${drv.factor}-${idx}`} className="journal-brief-driver-item">
                  <div className="journal-brief-driver-top">
                    <b>{drv.factor}</b>
                    <span className={cn('journal-brief-bias', biasToneClass(drv.effect))}>
                      <BiasIcon bias={drv.effect} />
                      <span>{drv.effect === 'Mixed' ? 'Two-way' : drv.effect}</span>
                    </span>
                  </div>
                  <p>{drv.detail}</p>
                </div>
              ))}
            </div>
          )}

          {/* 3. Horizon Bias Outlook */}
          <div className="journal-brief-horizons">
            {[
              { label: 'Today · Intraday', item: brief.horizons.shortTerm },
              { label: 'This week · Swing', item: brief.horizons.midTerm },
              { label: 'Long-term · Regime', item: brief.horizons.longTerm },
            ].map(({ label, item }) => (
              <div key={label} className="journal-brief-horizon-col">
                <div className="journal-brief-horizon-top">
                  <span className="journal-brief-horizon-label">{label}</span>
                  <span className={cn('journal-brief-bias', biasToneClass(item.bias))}>
                    <BiasIcon bias={item.bias} />
                    <span>{item.bias}</span>
                    <small>{item.confidence}</small>
                  </span>
                </div>
                <p className="journal-brief-horizon-reason">{item.reason}</p>
              </div>
            ))}
          </div>

          {/* 4. Expanded Full Review: Balanced 2-row grid */}
          {expanded && (
            <div className="journal-brief-expanded">
              <div className="journal-brief-two-col">
                {/* Left: News Releases & Next Catalyst */}
                <div className="journal-brief-panel">
                  <div className="journal-brief-detail-head">
                    <h3>Economic news &amp; next catalyst</h3>
                    <Link to="/news" className="journal-brief-nav-link">
                      Open calendar <ArrowUpRight size={12} />
                    </Link>
                  </div>
                  <p className="journal-brief-detail-summary">{brief.newsReview.summary}</p>
                  {brief.newsReview.keyReleases.length > 0 && (
                    <ul className="journal-brief-list">
                      {brief.newsReview.keyReleases.map((rel, idx) => (
                        <li key={`${rel.title}-${idx}`}>
                          <div className="journal-brief-list-top">
                            <b>{rel.title}</b>
                            <span className="num">
                              {rel.actual} vs {rel.forecast} (prev {rel.previous})
                            </span>
                          </div>
                          <span>{rel.impactOnGold}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {brief.newsReview.nextCatalyst && (
                    <div className="journal-brief-callout-box">
                      <span className="journal-brief-kicker">Next catalyst</span>
                      <p>{brief.newsReview.nextCatalyst}</p>
                    </div>
                  )}
                </div>

                {/* Right: Personal Metrics & Journal Alignment */}
                <div className="journal-brief-panel">
                  <div className="journal-brief-detail-head">
                    <h3>Your metrics &amp; journal check</h3>
                    <span
                      className={cn(
                        'journal-brief-align',
                        brief.journalAndMetrics.alignment === 'Aligned' && 'is-pos',
                        brief.journalAndMetrics.alignment === 'Conflict' && 'is-neg',
                        brief.journalAndMetrics.alignment === 'Caution' && 'is-warn',
                      )}
                    >
                      <AlignmentIcon alignment={brief.journalAndMetrics.alignment} />
                      <span>{brief.journalAndMetrics.alignment}</span>
                    </span>
                  </div>

                  {m && m.totalTrades > 0 && (
                    <div className="journal-brief-stat-strip num">
                      <span>
                        Win rate <b>{m.winRate.toFixed(0)}%</b>
                      </span>
                      <span className="journal-plan-sep" aria-hidden="true">·</span>
                      <span>
                        PF <b>{m.profitFactor.toFixed(2)}</b>
                      </span>
                      <span className="journal-plan-sep" aria-hidden="true">·</span>
                      <span>
                        Net <b>{signedMoney(m.netPnl)}</b>
                      </span>
                      <span className="journal-plan-sep" aria-hidden="true">·</span>
                      <span>
                        XAU trades <b>{m.goldTrades}</b>
                      </span>
                    </div>
                  )}

                  <p className="journal-brief-detail-summary">{brief.journalAndMetrics.summary}</p>
                  {brief.journalAndMetrics.observations.length > 0 && (
                    <ul className="journal-brief-bullets">
                      {brief.journalAndMetrics.observations.map((obs, idx) => (
                        <li key={idx}>{obs}</li>
                      ))}
                    </ul>
                  )}
                  {brief.journalAndMetrics.actionRule && (
                    <div className="journal-brief-callout-box is-rule">
                      <span className="journal-brief-kicker">Today’s session rule</span>
                      <p>{brief.journalAndMetrics.actionRule}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom: 2x2 Grid of Top Stories Moving Gold */}
              <div className="journal-brief-stories-section">
                <div className="journal-brief-detail-head">
                  <div>
                    <h3>Top stories moving Gold</h3>
                    <p className="journal-brief-stories-sub">{brief.storiesReview.summary}</p>
                  </div>
                  <Link to="/stories" className="journal-brief-nav-link whitespace-nowrap">
                    All stories <ArrowUpRight size={12} />
                  </Link>
                </div>

                {brief.storiesReview.keyDrivers.length > 0 && (
                  <div className="journal-brief-stories-grid">
                    {brief.storiesReview.keyDrivers.slice(0, 4).map((drv, idx) => (
                      <div key={`${drv.headline}-${idx}`} className="journal-brief-story-item">
                        <div className="journal-brief-story-meta">
                          <span>{drv.source}</span>
                          <span className="journal-plan-sep" aria-hidden="true">·</span>
                          <span>{drv.horizon}</span>
                        </div>
                        {drv.url ? (
                          <a
                            href={drv.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="journal-brief-story-link"
                          >
                            {drv.headline}
                          </a>
                        ) : (
                          <b className="journal-brief-story-title">{drv.headline}</b>
                        )}
                        <p>{drv.takeaway}</p>
                      </div>
                    ))}
                  </div>
                )}

                {brief.groundingSources.length > 0 && (
                  <div className="journal-brief-grounding">
                    <span>Verified web sources:</span>
                    {brief.groundingSources.map((src, i) => (
                      <a
                        key={`${src.url}-${i}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {src.title}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="journal-brief-foot">
            <p className="journal-brief-invalidation">
              <b>What flips this bias:</b> {brief.invalidation}
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="whitespace-nowrap"
              onClick={handleApplyBiasToPlan}
            >
              Apply {mapBiasToPlan(brief.horizons.shortTerm.bias).toLowerCase()} bias to today’s plan
            </Button>
          </div>
        </>
      ) : null}
    </Card>
  )
}
