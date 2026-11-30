import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  ImagePlus,
  Lock,
  Maximize2,
  Newspaper,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Button } from '@/components/ui/Button'
import { useApp } from '@/store/AppStore'
import { useAuth } from '@/store/AuthProvider'
import { accountStageLabel, isBrokerAccount, titleFor } from '@/lib/accounts'
import { compressChartImage } from '@/lib/imageUtils'
import { getCachedNoteImages, loadNoteImages } from '@/lib/cloud'
import type { DailyMindset, DailyPrepRecord } from '@/lib/dailyPrep'
import {
  computeStats,
  evaluateAccount,
  evaluatePersonalDailyRules,
  getStartingBalance,
} from '@/lib/stats'
import { formatLongDate, todayISO } from '@/lib/dates'
import { formatMoney, formatUsd2, signedMoney } from '@/lib/format'
import {
  eventKarachiIsoDate,
  fetchMarketNews,
  formatEventKarachiTime,
  formatRelativeRelease,
  impactLabel,
  karachiTodayISO,
  type NewsEvent,
  type NewsImpact,
} from '@/lib/news'
import { DEFAULT_PROFILE } from '@/lib/profile'
import { useProfile } from '@/hooks/useProfile'
import { cn } from '@/lib/cn'

export type DailySessionStep = 'welcome' | 'news' | 'plan'

interface DailySessionBriefProps {
  initialStep?: DailySessionStep
  existingPrep: DailyPrepRecord | null
  canExit: boolean
  onBackToJournal: () => void
  onComplete: (result: {
    newsReviewedAt?: string
    hasChartPlan: boolean
    mindset?: DailyMindset
    checklist?: string[]
  }) => void
}

const STEPS: { key: DailySessionStep; index: string; label: string }[] = [
  { key: 'welcome', index: '01', label: 'Session brief' },
  { key: 'news', index: '02', label: 'News overview' },
  { key: 'plan', index: '03', label: 'Visual chart plan' },
]

const DISCIPLINE_MAXIMS = [
  'Protect the downside first. One clean A+ setup beats five forced trades.',
  'Wait for price to reach your pre-marked level — never chase mid-range noise.',
  'Size stays defined before entry; discipline happens before the click.',
  'Your daily profit and loss caps exist to keep tomorrow winnable.',
  'Treat today like an institutional risk desk: define risk, follow news, execute cleanly.',
]

const MINDSET_OPTIONS: {
  id: DailyMindset
  label: string
  hint: string
}[] = [
  { id: 'sharp', label: 'Locked in', hint: 'Clear read · standard A+ risk' },
  { id: 'steady', label: 'Patient & selective', hint: 'Wait for clean confirmation' },
  { id: 'cautious', label: 'Low energy', hint: 'Cut size 50% or observe' },
]

const COMMITMENT_ITEMS: { id: string; label: string }[] = [
  { id: 'poi', label: 'Wait for my pre-marked POI and confirmation before entering' },
  { id: 'caps', label: 'Stop immediately if my daily loss, profit, or trade cap triggers' },
  { id: 'news', label: 'Avoid impulsive clicks inside high-impact news spikes' },
]

const PLAN_TEMPLATE = `HTF Bias:
Key POI / Liquidity Levels:
Invalidation Level:
News Caution Windows (PKT):`

function pickDailyMaxim(iso: string): string {
  let hash = 0
  for (let i = 0; i < iso.length; i += 1) {
    hash = (hash * 31 + iso.charCodeAt(i)) | 0
  }
  return DISCIPLINE_MAXIMS[Math.abs(hash) % DISCIPLINE_MAXIMS.length]
}

function getKarachiClockParts(date: Date): {
  timeText: string
  minutesOfDay: number
  weekday: string
  sessionLabel: string
} {
  const timeText = date.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Karachi',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  })
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Karachi',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? ''
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
  const minutesOfDay = hour * 60 + minute

  let sessionLabel = 'Asian Liquidity Window'
  if (weekday === 'Sat' || weekday === 'Sun') {
    sessionLabel = 'Weekend · Futures / Spot Preparation'
  } else if (hour >= 17 && hour < 21) {
    sessionLabel = 'London–New York Overlap · Peak Volume'
  } else if (hour >= 12 && hour < 17) {
    sessionLabel = 'London Session Active'
  } else if (hour >= 21 || hour < 2) {
    sessionLabel = 'New York Afternoon Session'
  } else if (hour >= 5 && hour < 12) {
    sessionLabel = 'Tokyo / Asian Session'
  } else {
    sessionLabel = 'Pre-Tokyo Rollover Window'
  }

  return { timeText, minutesOfDay, weekday, sessionLabel }
}

function timeOfDayGreeting(now: Date = new Date()): string {
  const hourPart = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Karachi',
      hour: '2-digit',
      hour12: false,
    }).format(now),
  ) % 24
  if (hourPart < 12) return 'Good morning'
  if (hourPart < 17) return 'Good afternoon'
  return 'Good evening'
}

function ImpactMeter({ impact }: { impact: NewsImpact }) {
  const lit = impact === 'high' ? 3 : impact === 'medium' ? 2 : impact === 'low' ? 1 : 0
  return (
    <span className={cn('news-impact', `is-${impact}`)}>
      <span className="news-impact-bars" aria-hidden="true">
        {[1, 2, 3].map((step) => (
          <i key={step} className={cn(step <= lit && 'is-lit')} />
        ))}
      </span>
      <span className="news-impact-text">{impactLabel(impact)}</span>
    </span>
  )
}

function SessionTimeline({
  minutesOfDay,
  reducedMotion,
}: {
  minutesOfDay: number
  reducedMotion: boolean
}) {
  // PKT 24h windows mapped cleanly to percentage across 0..1440m:
  // Tokyo 05:00-14:00 (300-840), London 12:00-21:00 (720-1260), NY 17:00-02:00 (1020-1440 + 0-120)
  const nowPct = Math.min(99.5, Math.max(0.5, (minutesOfDay / 1440) * 100))

  return (
    <div className="daily-timeline" aria-label="24-hour global trading sessions in Karachi time">
      <div className="daily-timeline-head">
        <span>Global Liquidity Windows (PKT)</span>
        <span className="num">00:00 — 24:00 PKT</span>
      </div>
      <div className="daily-timeline-track">
        <span
          className="daily-session-band is-asia"
          style={{ left: '20.83%', width: '37.5%' }}
          title="Tokyo / Asian Session: 5:00 AM – 2:00 PM PKT"
        >
          <span>Asia · 5A–2P</span>
        </span>
        <span
          className="daily-session-band is-london"
          style={{ left: '50%', width: '37.5%' }}
          title="London Session: 12:00 PM – 9:00 PM PKT"
        >
          <span>London · 12P–9P</span>
        </span>
        <span
          className="daily-session-band is-ny"
          style={{ left: '70.83%', width: '29.17%' }}
          title="New York Main Window: 5:00 PM – 12:00 AM+ PKT"
        >
          <span>New York · 5P–2A</span>
        </span>

        <motion.div
          className="daily-timeline-needle"
          initial={reducedMotion ? false : { opacity: 0, scaleY: 0.4 }}
          animate={{ opacity: 1, scaleY: 1 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          style={{ left: `${nowPct}%` }}
        >
          <span className="daily-timeline-needle-cap">Now</span>
        </motion.div>
      </div>
      <div className="daily-timeline-ticks num" aria-hidden="true">
        <span>12 AM</span>
        <span>6 AM</span>
        <span>12 PM</span>
        <span>6 PM</span>
        <span>12 AM</span>
      </div>
    </div>
  )
}

export function DailySessionBrief({
  initialStep = 'welcome',
  existingPrep,
  canExit,
  onBackToJournal,
  onComplete,
}: DailySessionBriefProps) {
  const {
    activeAccount,
    activeTrades,
    activeNotes,
    saveNote,
    openEditChallenge,
    openEditBrokerAccount,
    showToast,
  } = useApp()
  const { user } = useAuth()
  const profile = useProfile()
  const reducedMotion = !!useReducedMotion()

  const today = todayISO()
  const karachiToday = karachiTodayISO()
  const existingNote = activeNotes[today]

  const [step, setStep] = useState<DailySessionStep>(initialStep)
  const [newsReviewedAt, setNewsReviewedAt] = useState<string | undefined>(
    existingPrep?.date === today ? existingPrep.newsReviewedAt : undefined,
  )
  const [mindset, setMindset] = useState<DailyMindset>(
    existingPrep?.date === today && existingPrep.mindset ? existingPrep.mindset : 'sharp',
  )
  const [checklist, setChecklist] = useState<string[]>(
    existingPrep?.date === today && existingPrep.checklist?.length
      ? existingPrep.checklist
      : [],
  )

  // Live Karachi clock
  const [nowDate, setNowDate] = useState(() => new Date())

  // News state for today (Asia/Karachi)
  const [events, setEvents] = useState<NewsEvent[]>([])
  const [newsLoading, setNewsLoading] = useState(true)
  const [newsError, setNewsError] = useState('')
  const [newsFilter, setNewsFilter] = useState<'key' | 'all'>('key')
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL')
  const [reloadTick, setReloadTick] = useState(0)

  // Chart plan state
  const [planText, setPlanText] = useState(existingNote?.text ?? '')
  const [planImages, setPlanImages] = useState<string[]>([])
  const [imagesLoading, setImagesLoading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [zoomImage, setZoomImage] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const forceRefreshRef = useRef(false)

  const displayName =
    user?.displayName?.trim() ||
    (profile.name !== DEFAULT_PROFILE.name
      ? profile.name
      : user?.email?.split('@')[0] || 'Trader')

  useEffect(() => {
    setStep(initialStep)
  }, [initialStep])

  // Tick Karachi clock every second
  useEffect(() => {
    const timer = window.setInterval(() => setNowDate(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // Scroll smoothly to top when switching steps
  const goToStep = useCallback((next: DailySessionStep) => {
    setStep(next)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  // Load existing today note & images
  useEffect(() => {
    setPlanText(existingNote?.text ?? '')
    if (!existingNote) {
      setPlanImages([])
      setImagesLoading(false)
      return
    }
    if (existingNote.images?.length) {
      setPlanImages(existingNote.images)
      setImagesLoading(false)
      return
    }
    const ids = existingNote.imageIds ?? []
    if (!ids.length) {
      setPlanImages([])
      setImagesLoading(false)
      return
    }
    const cached = getCachedNoteImages(ids)
    if (cached) {
      setPlanImages(cached)
      setImagesLoading(false)
      return
    }
    if (!user) {
      setPlanImages([])
      setImagesLoading(false)
      return
    }
    let cancelled = false
    setImagesLoading(true)
    loadNoteImages(user.uid, ids)
      .then((urls) => {
        if (!cancelled) setPlanImages(urls)
      })
      .catch(() => {
        if (!cancelled) setPlanImages([])
      })
      .finally(() => {
        if (!cancelled) setImagesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [existingNote, user])

  // Fetch today's Forex Factory news right on mount
  useEffect(() => {
    const controller = new AbortController()
    const force = forceRefreshRef.current
    forceRefreshRef.current = false
    setNewsLoading(true)
    setNewsError('')

    fetchMarketNews(karachiToday, karachiToday, controller.signal, force)
      .then((result) => {
        if (controller.signal.aborted) return
        const todayOnly = result.events
          .filter((item) => eventKarachiIsoDate(item.date) === karachiToday)
          .sort((a, b) => a.timestamp - b.timestamp)
        setEvents(todayOnly)
        setNewsLoading(false)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setNewsError(err instanceof Error ? err.message : 'Unable to load economic calendar.')
        setNewsLoading(false)
      })

    return () => controller.abort()
  }, [karachiToday, reloadTick])

  const attachImageFile = useCallback(
    async (file: File) => {
      try {
        const compressed = await compressChartImage(file)
        setPlanImages((prev) => [...prev, compressed])
        showToast('Chart plan attached', 'Visual chart added to today’s session plan.', 'success')
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not attach chart image.'
        showToast('Chart upload failed', message, 'error')
      }
    },
    [showToast],
  )

  // Support Ctrl+V / Cmd+V clipboard chart paste when on plan step
  useEffect(() => {
    if (step !== 'plan') return
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items
      if (!items) return
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i]
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            event.preventDefault()
            void attachImageFile(file)
            break
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [step, attachImageFile])

  useEffect(() => {
    if (!zoomImage) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setZoomImage(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomImage])

  const clock = useMemo(() => getKarachiClockParts(nowDate), [nowDate])
  const nowMs = nowDate.getTime()

  const startingBalance = getStartingBalance(activeAccount)
  const stats = useMemo(
    () => computeStats(activeTrades, startingBalance),
    [activeTrades, startingBalance],
  )
  const evaluation = useMemo(
    () => (activeAccount ? evaluateAccount(activeAccount, stats) : null),
    [activeAccount, stats],
  )
  const currentEquity = startingBalance + stats.net
  const personalDaily = useMemo(
    () => evaluatePersonalDailyRules(activeAccount, activeTrades, today),
    [activeAccount, activeTrades, today],
  )

  const newsCounts = useMemo(() => {
    let high = 0
    let medium = 0
    let low = 0
    const currencies = new Set<string>()
    events.forEach((ev) => {
      currencies.add(ev.currency)
      if (ev.impact === 'high') high += 1
      else if (ev.impact === 'medium') medium += 1
      else if (ev.impact === 'low') low += 1
    })
    const nowSec = Math.floor(nowMs / 1000)
    const nextUpcoming =
      events.find((ev) => ev.impact === 'high' && ev.timestamp >= nowSec) ||
      events.find((ev) => ev.impact === 'medium' && ev.timestamp >= nowSec) ||
      events.find((ev) => ev.timestamp >= nowSec) ||
      null
    return {
      high,
      medium,
      low,
      total: events.length,
      currencies: Array.from(currencies),
      nextUpcoming,
    }
  }, [events, nowMs])

  const visibleEvents = useMemo(() => {
    let list = events
    if (newsFilter === 'key') {
      const keyOnly = events.filter((ev) => ev.impact === 'high' || ev.impact === 'medium')
      if (keyOnly.length) list = keyOnly
    }
    if (currencyFilter !== 'ALL') {
      list = list.filter((ev) => ev.currency === currencyFilter)
    }
    return list
  }, [events, newsFilter, currencyFilter])

  const stepIndex = STEPS.findIndex((s) => s.key === step)
  const progressRatio = (stepIndex + 1) / STEPS.length

  const toggleCommitment = (id: string) => {
    setChecklist((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleConfirmNews = () => {
    setNewsReviewedAt(new Date().toISOString())
    goToStep('plan')
  }

  const handleSaveAndEnter = () => {
    if (!activeAccount) return
    if (imagesLoading) {
      showToast('Loading chart preview', 'Wait a moment for your existing chart image to load.', 'info')
      return
    }
    if (planImages.length === 0) {
      showToast(
        'Visual chart plan required',
        'Upload or paste at least one marked-up chart screenshot to unlock today’s journal.',
        'info',
      )
      return
    }
    saveNote(activeAccount.id, today, planText.trim(), planImages)
    onComplete({
      newsReviewedAt: newsReviewedAt ?? new Date().toISOString(),
      hasChartPlan: true,
      mindset,
      checklist,
    })
    showToast(
      'Session plan locked',
      'Your visual chart plan is saved to today’s journal. Trade with discipline.',
      'success',
    )
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleRefreshNews = () => {
    forceRefreshRef.current = true
    setReloadTick((v) => v + 1)
  }

  const openEditRules = () => {
    if (!activeAccount) return
    if (isBrokerAccount(activeAccount)) openEditBrokerAccount(activeAccount)
    else openEditChallenge(activeAccount)
  }

  const drawdownRemaining = evaluation?.maxLimit
    ? Math.max(0, currentEquity - (startingBalance - evaluation.maxLimit))
    : null
  const drawdownPctLeft =
    evaluation?.maxLimit && drawdownRemaining !== null
      ? Math.min(100, Math.max(0, (drawdownRemaining / evaluation.maxLimit) * 100))
      : null

  const stepMotion = reducedMotion
    ? { initial: false, animate: { opacity: 1 }, exit: { opacity: 1 } }
    : {
        initial: { opacity: 0, y: 12 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -8 },
        transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const },
      }

  const activeMindsetMeta =
    MINDSET_OPTIONS.find((item) => item.id === mindset) ?? MINDSET_OPTIONS[0]

  return (
    <div className="daily-page-shell">
      {/* Top progression rail */}
      <header className="daily-page-bar">
        <nav className="daily-stepper" aria-label="Daily preparation steps">
          {STEPS.map((item, idx) => {
            const isActive = item.key === step
            const isDone = idx < stepIndex || (canExit && item.key !== step)
            const canClick = canExit || idx <= stepIndex || (item.key === 'plan' && !!newsReviewedAt)
            return (
              <button
                key={item.key}
                type="button"
                disabled={!canClick}
                className={cn(
                  'daily-step-tab',
                  isActive && 'is-active',
                  isDone && 'is-done',
                )}
                onClick={() => canClick && goToStep(item.key)}
              >
                <span className="daily-step-num num">
                  {isDone ? <Check size={10} strokeWidth={3} /> : item.index}
                </span>
                <span className="daily-step-label">{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="daily-page-bar-right">
          {canExit ? (
            <Button
              variant="secondary"
              size="sm"
              type="button"
              iconLeft={<ArrowLeft size={13} />}
              onClick={onBackToJournal}
            >
              Back to journal
            </Button>
          ) : (
            <span className="daily-lock-note">
              <Lock size={12} />
              <span>Required daily check-in · Step {stepIndex + 1} of 3</span>
            </span>
          )}
        </div>

        <motion.span
          className="daily-progress-bar"
          aria-hidden="true"
          animate={{ scaleX: progressRatio }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { duration: 0.36, ease: [0.22, 1, 0.36, 1] }
          }
        />
      </header>

      <AnimatePresence mode="wait">
        {step === 'welcome' && (
          <motion.section key="welcome" className="daily-stage is-welcome" {...stepMotion}>
            {/* Atmospheric Kinetic Hero */}
            <div className="daily-hero-card">
              <div className="daily-hero-meta">
                <span className="daily-hero-date">
                  {formatLongDate(today)} · {clock.sessionLabel}
                </span>
                <span className="daily-hero-clock num">
                  {clock.timeText} PKT
                </span>
              </div>

              <div className="daily-hero-split">
                <div className="daily-hero-copy">
                  <motion.h1
                    className="daily-hero-title"
                    initial={reducedMotion ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.36, delay: 0.05 }}
                  >
                    {timeOfDayGreeting(nowDate)}, {displayName}.
                  </motion.h1>

                  <motion.p
                    className="daily-hero-maxim"
                    initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.36, delay: 0.12 }}
                  >
                    {pickDailyMaxim(today)}
                  </motion.p>

                  <SessionTimeline minutesOfDay={clock.minutesOfDay} reducedMotion={reducedMotion} />

                  <div className="daily-hero-cta-row">
                    <Button
                      variant="primary"
                      size="md"
                      type="button"
                      iconRight={<ArrowRight size={15} />}
                      onClick={() => goToStep('news')}
                    >
                      Begin today’s news brief
                    </Button>
                    <span className="daily-hero-cta-hint">
                      News check + chart plan required before opening journal
                    </span>
                  </div>
                </div>

                {/* Risk & Account Cockpit */}
                <motion.aside
                  className="daily-cockpit-card"
                  initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.38, delay: 0.16 }}
                >
                  <div className="daily-cockpit-top">
                    <div>
                      <span className="daily-cockpit-kicker">Active account</span>
                      <h2 className="daily-cockpit-name">
                        {activeAccount ? titleFor(activeAccount) : 'Workspace'}
                      </h2>
                      <span className="daily-cockpit-stage">
                        {activeAccount ? accountStageLabel(activeAccount) : '—'}
                      </span>
                    </div>
                    <div className="daily-cockpit-equity num">
                      <span>Equity</span>
                      <strong>
                        {activeAccount ? formatMoney(currentEquity, activeAccount.currency) : '—'}
                      </strong>
                      <small className={stats.net >= 0 ? 'pos' : 'neg'}>
                        {signedMoney(stats.net)} net
                      </small>
                    </div>
                  </div>

                  {drawdownRemaining !== null && drawdownPctLeft !== null && (
                    <div className="daily-cockpit-meter">
                      <div className="daily-cockpit-meter-row">
                        <span>Drawdown buffer left</span>
                        <b className="num">
                          {formatUsd2(drawdownRemaining)} ({drawdownPctLeft.toFixed(0)}%)
                        </b>
                      </div>
                      <div className="daily-cockpit-track">
                        <motion.span
                          className="daily-cockpit-fill"
                          initial={reducedMotion ? false : { scaleX: 0 }}
                          animate={{ scaleX: drawdownPctLeft / 100 }}
                          transition={{ duration: 0.65, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="daily-cockpit-rules">
                    <div className="daily-cockpit-rules-head">
                      <span>
                        <ShieldCheck size={13} /> Personal daily limits
                      </span>
                      {activeAccount && (
                        <button type="button" className="daily-inline-edit" onClick={openEditRules}>
                          {personalDaily.hasRules ? 'Edit rules' : 'Set rules'}
                        </button>
                      )}
                    </div>

                    {personalDaily.hasRules ? (
                      <div className="daily-cockpit-rule-grid num">
                        {personalDaily.maxLossPerDay > 0 && (
                          <div>
                            <span>Max loss / day</span>
                            <b>−{formatUsd2(personalDaily.maxLossPerDay)}</b>
                          </div>
                        )}
                        {personalDaily.maxProfitPerDay > 0 && (
                          <div>
                            <span>Max profit / day</span>
                            <b className="pos">+{formatUsd2(personalDaily.maxProfitPerDay)}</b>
                          </div>
                        )}
                        {personalDaily.maxTradesPerDay > 0 && (
                          <div>
                            <span>Max trades / day</span>
                            <b>{personalDaily.maxTradesPerDay} trades</b>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="daily-cockpit-empty">
                        Set personal max loss, profit goal, and max trades per day to protect your focus.
                      </p>
                    )}
                  </div>
                </motion.aside>
              </div>
            </div>

            {/* Interactive Pre-Market Check-in + News Radar */}
            <div className="daily-engagement-grid">
              <div className="daily-engage-card">
                <div className="daily-engage-head">
                  <h2>How sharp is your edge right now?</h2>
                  <span>Sets your session risk posture</span>
                </div>

                <div className="daily-mindset-row" role="radiogroup" aria-label="Session mindset">
                  {MINDSET_OPTIONS.map((opt) => {
                    const selected = mindset === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={cn('daily-mindset-btn', selected && 'is-selected')}
                        onClick={() => setMindset(opt.id)}
                      >
                        <strong>{opt.label}</strong>
                        <span>{opt.hint}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="daily-engage-card">
                <div className="daily-engage-head">
                  <h2>Pre-market commitments</h2>
                  <span className="num">
                    {checklist.length} / {COMMITMENT_ITEMS.length} locked
                  </span>
                </div>

                <div className="daily-checklist">
                  {COMMITMENT_ITEMS.map((item) => {
                    const checked = checklist.includes(item.id)
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={checked}
                        className={cn('daily-check-row', checked && 'is-checked')}
                        onClick={() => toggleCommitment(item.id)}
                      >
                        <span className="daily-check-box" aria-hidden="true">
                          {checked && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span>{item.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* News Radar Teaser */}
            <div className="daily-radar-bar">
              <div className="daily-radar-left">
                <CalendarClock size={16} />
                <div>
                  <b>Today’s macro radar (PKT)</b>
                  <span>
                    {newsLoading
                      ? 'Syncing Forex Factory schedule…'
                      : newsError
                        ? 'Calendar fetch paused — check details in Step 2'
                        : newsCounts.nextUpcoming
                          ? `Next: ${newsCounts.nextUpcoming.currency} ${newsCounts.nextUpcoming.title} at ${formatEventKarachiTime(newsCounts.nextUpcoming.date)}`
                          : `${newsCounts.total} scheduled events · ${newsCounts.high} High · ${newsCounts.medium} Medium`}
                  </span>
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                iconRight={<ArrowRight size={13} />}
                onClick={() => goToStep('news')}
              >
                Open news overview
              </Button>
            </div>
          </motion.section>
        )}

        {step === 'news' && (
          <motion.section key="news" className="daily-stage is-news" {...stepMotion}>
            <div className="daily-stage-head">
              <div>
                <h1 className="daily-stage-title">Today’s news overview</h1>
                <p className="daily-stage-sub">
                  {formatLongDate(karachiToday)} · Times in Karachi (PKT) ·{' '}
                  {newsLoading
                    ? 'Loading Forex Factory calendar…'
                    : `${newsCounts.high} high · ${newsCounts.medium} medium · ${newsCounts.total} total events`}
                </p>
              </div>

              <div className="daily-news-toolbar">
                <div className="news-preset-seg daily-news-seg" role="tablist" aria-label="Filter impact">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={newsFilter === 'key'}
                    className={cn('news-preset-btn', newsFilter === 'key' && 'is-active')}
                    onClick={() => setNewsFilter('key')}
                  >
                    Key events
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={newsFilter === 'all'}
                    className={cn('news-preset-btn', newsFilter === 'all' && 'is-active')}
                    onClick={() => setNewsFilter('all')}
                  >
                    All ({newsCounts.total})
                  </button>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  className="news-action-btn"
                  iconLeft={<RefreshCw size={12} className={newsLoading ? 'spin' : undefined} />}
                  onClick={handleRefreshNews}
                  disabled={newsLoading}
                >
                  Refresh
                </Button>
              </div>
            </div>

            {/* Currency quick selector when multiple currencies exist */}
            {!newsLoading && newsCounts.currencies.length > 1 && (
              <div className="daily-ccy-bar" role="tablist" aria-label="Filter by currency">
                <button
                  type="button"
                  role="tab"
                  aria-selected={currencyFilter === 'ALL'}
                  className={cn('daily-ccy-tab', currencyFilter === 'ALL' && 'is-active')}
                  onClick={() => setCurrencyFilter('ALL')}
                >
                  All currencies
                </button>
                {newsCounts.currencies.map((ccy) => (
                  <button
                    key={ccy}
                    type="button"
                    role="tab"
                    aria-selected={currencyFilter === ccy}
                    className={cn('daily-ccy-tab', currencyFilter === ccy && 'is-active')}
                    onClick={() => setCurrencyFilter(ccy)}
                  >
                    {ccy}
                  </button>
                ))}
              </div>
            )}

            {/* Next Catalyst Spotlight */}
            {!newsLoading && newsCounts.nextUpcoming && (
              <div className="daily-catalyst-spotlight">
                <div className="daily-catalyst-main">
                  <span className="daily-catalyst-kicker">Next scheduled catalyst</span>
                  <strong>
                    {newsCounts.nextUpcoming.currency} · {newsCounts.nextUpcoming.title}
                  </strong>
                </div>
                <div className="daily-catalyst-meta num">
                  <div>
                    <span>Time (PKT)</span>
                    <b>{formatEventKarachiTime(newsCounts.nextUpcoming.date)}</b>
                  </div>
                  <div>
                    <span>Window</span>
                    <b>{formatRelativeRelease(newsCounts.nextUpcoming.timestamp, nowMs).label}</b>
                  </div>
                  <div>
                    <span>Forecast</span>
                    <b>{newsCounts.nextUpcoming.forecast || '—'}</b>
                  </div>
                  <div>
                    <span>Previous</span>
                    <b>{newsCounts.nextUpcoming.previous || '—'}</b>
                  </div>
                </div>
              </div>
            )}

            {newsError ? (
              <div className="news-error-banner">
                <div className="news-error-copy">
                  <AlertTriangle size={15} />
                  <div>
                    <b>Unable to load today’s news</b>
                    <span>{newsError}</span>
                  </div>
                </div>
                <Button variant="secondary" size="sm" type="button" onClick={handleRefreshNews}>
                  Retry
                </Button>
              </div>
            ) : newsLoading ? (
              <div className="daily-news-table-card">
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
                    {[0, 1, 2, 3, 4, 5].map((row) => (
                      <tr key={row} className="news-skel-tr" aria-hidden="true">
                        <td><span className="news-skel-bar is-time" /></td>
                        <td><span className="news-skel-bar is-ccy" /></td>
                        <td><span className="news-skel-bar is-impact-label" /></td>
                        <td><span className="news-skel-bar is-event" style={{ width: `${55 + (row % 3) * 14}%` }} /></td>
                        <td className="r"><span className="news-skel-bar is-num" style={{ width: 42 }} /></td>
                        <td className="r"><span className="news-skel-bar is-num" style={{ width: 42 }} /></td>
                        <td className="r"><span className="news-skel-bar is-num" style={{ width: 42 }} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : visibleEvents.length === 0 ? (
              <div className="daily-news-empty">
                <Newspaper size={20} />
                <div>
                  <b>No scheduled economic events matching this view</b>
                  <span>Clean macro backdrop for technical setups — continue to plan your chart.</span>
                </div>
              </div>
            ) : (
              <div className="daily-news-table-card">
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
                    {visibleEvents.map((ev) => {
                      const rel = formatRelativeRelease(ev.timestamp, nowMs)
                      return (
                        <tr key={ev.id}>
                          <td className="news-cell-time num">
                            <span className="news-time-val">{formatEventKarachiTime(ev.date)}</span>
                            <span className={cn('news-time-rel', `is-${rel.state}`)}>{rel.label}</span>
                          </td>
                          <td>
                            <span className="news-ccy-label">{ev.currency}</span>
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
                            {ev.forecast ? ev.forecast : <span className="is-empty">—</span>}
                          </td>
                          <td className="r num news-cell-val">
                            {ev.previous ? ev.previous : <span className="is-empty">—</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="daily-stage-foot">
              <Button
                variant="ghost"
                type="button"
                iconLeft={<ArrowLeft size={14} />}
                onClick={() => goToStep('welcome')}
              >
                Back to brief
              </Button>
              <Button
                variant="primary"
                type="button"
                iconRight={<ArrowRight size={14} />}
                onClick={handleConfirmNews}
              >
                News reviewed · Plan my chart
              </Button>
            </div>
          </motion.section>
        )}

        {step === 'plan' && (
          <motion.section key="plan" className="daily-stage is-plan" {...stepMotion}>
            <div className="daily-stage-head">
              <div>
                <h1 className="daily-stage-title">Today’s visual trading plan</h1>
                <p className="daily-stage-sub">
                  Upload or paste (⌘V / Ctrl+V) your marked-up chart screenshot to unlock today’s journal.
                </p>
              </div>
              <div className="daily-plan-posture">
                <span>Posture:</span>
                <b>{activeMindsetMeta.label}</b>
              </div>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              aria-label="Upload chart plan image"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? [])
                files.forEach((file) => {
                  void attachImageFile(file)
                })
                event.target.value = ''
              }}
            />

            <div className="daily-plan-studio">
              <div
                className={cn(
                  'daily-plan-dropzone is-fullpage',
                  dragging && 'is-dragging',
                  planImages.length > 0 && 'has-images',
                )}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragging(false)
                  const files = Array.from(event.dataTransfer.files ?? [])
                  files.forEach((file) => {
                    if (file.type.startsWith('image/')) void attachImageFile(file)
                  })
                }}
              >
                {planImages.length > 0 ? (
                  <div className="daily-plan-gallery">
                    <div className="daily-plan-primary-preview is-fullpage">
                      <img
                        src={planImages[0]}
                        alt="Primary visual chart plan"
                        onClick={() => setZoomImage(planImages[0])}
                      />
                      <div className="day-note-img-overlay">
                        <button
                          type="button"
                          className="day-note-img-zoom"
                          title="Inspect chart full size"
                          onClick={() => setZoomImage(planImages[0])}
                        >
                          <Maximize2 size={13} />
                        </button>
                        <button
                          type="button"
                          className="day-note-img-remove"
                          title="Remove chart image"
                          onClick={() => setPlanImages((prev) => prev.filter((_, idx) => idx !== 0))}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="daily-plan-thumbs">
                      {planImages.slice(1).map((img, idx) => {
                        const realIdx = idx + 1
                        return (
                          <div key={realIdx} className="day-note-img-thumb" onClick={() => setZoomImage(img)}>
                            <img src={img} alt={`Chart plan ${realIdx + 1}`} />
                            <div className="day-note-img-overlay">
                              <span className="day-note-img-zoom" title="View full size">
                                <Maximize2 size={11} />
                              </span>
                              <button
                                type="button"
                                className="day-note-img-remove"
                                title="Remove image"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setPlanImages((prev) => prev.filter((_, i) => i !== realIdx))
                                }}
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </div>
                        )
                      })}

                      <button
                        type="button"
                        className="daily-plan-add-more"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <ImagePlus size={15} />
                        <span>Add chart</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="daily-plan-empty-trigger"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <span className="daily-plan-upload-icon">
                      <Upload size={20} />
                    </span>
                    <b>Upload or paste your chart markup</b>
                    <span>
                      Drop PNG/JPG here, click to browse, or press <b>⌘V / Ctrl+V</b> straight from TradingView.
                    </span>
                  </button>
                )}
              </div>

              <div className="daily-plan-side">
                <div className="daily-plan-notes-head">
                  <label className="daily-plan-notes-label" htmlFor="daily-plan-bias">
                    Session bias, POI &amp; invalidation
                  </label>
                  {!planText.trim() && (
                    <button
                      type="button"
                      className="daily-inline-edit"
                      onClick={() => setPlanText(PLAN_TEMPLATE)}
                    >
                      Insert template
                    </button>
                  )}
                </div>
                <textarea
                  id="daily-plan-bias"
                  className="textarea daily-plan-textarea is-fullpage"
                  maxLength={2400}
                  placeholder="Write your HTF bias, key liquidity zones, invalidation level, and news caution windows..."
                  value={planText}
                  onChange={(event) => setPlanText(event.target.value)}
                />

                <div className="daily-plan-rules-box">
                  <div className="daily-plan-rules-head">
                    <span>
                      <ShieldCheck size={13} /> Session guardrails
                    </span>
                    {activeAccount && (
                      <button type="button" className="daily-inline-edit" onClick={openEditRules}>
                        Edit rules
                      </button>
                    )}
                  </div>
                  {personalDaily.hasRules ? (
                    <dl className="daily-plan-rules-list num">
                      {personalDaily.maxLossPerDay > 0 && (
                        <div>
                          <dt>Max loss / day</dt>
                          <dd>−{formatUsd2(personalDaily.maxLossPerDay)}</dd>
                        </div>
                      )}
                      {personalDaily.maxProfitPerDay > 0 && (
                        <div>
                          <dt>Max profit / day</dt>
                          <dd className="pos">+{formatUsd2(personalDaily.maxProfitPerDay)}</dd>
                        </div>
                      )}
                      {personalDaily.maxTradesPerDay > 0 && (
                        <div>
                          <dt>Max trades / day</dt>
                          <dd>{personalDaily.maxTradesPerDay} trades</dd>
                        </div>
                      )}
                    </dl>
                  ) : (
                    <p className="daily-plan-rules-empty">
                      No personal daily limits set on {activeAccount ? titleFor(activeAccount) : 'this account'}.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="daily-stage-foot">
              <Button
                variant="ghost"
                type="button"
                iconLeft={<ArrowLeft size={14} />}
                onClick={() => goToStep('news')}
              >
                Back to news
              </Button>

              <div className="daily-foot-cta-group">
                {planImages.length === 0 && (
                  <span className="daily-plan-req-note">
                    Attach at least 1 chart image to continue
                  </span>
                )}
                <Button
                  variant="primary"
                  size="md"
                  type="button"
                  disabled={planImages.length === 0 || imagesLoading}
                  iconRight={<ArrowRight size={15} />}
                  onClick={handleSaveAndEnter}
                >
                  Save plan &amp; start trading
                </Button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {zoomImage && (
        <div className="day-img-lightbox" onClick={() => setZoomImage(null)}>
          <div className="day-img-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={zoomImage} alt="Visual trading plan preview" className="day-img-lightbox-img" />
            <div className="day-img-lightbox-bar">
              <span>Today’s visual chart plan</span>
              <button
                type="button"
                className="day-img-lightbox-close"
                onClick={() => setZoomImage(null)}
                title="Close preview (Esc)"
              >
                <X size={15} />
                <span>Close</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
