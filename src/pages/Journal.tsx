import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Crosshair,
  History,
  Lock,
  NotebookPen,
  PenLine,
  Plus,
  Upload,
  X,
} from 'lucide-react'
import { titleFor } from '@/lib/accounts'
import { addDays, dateToISO, formatShortDate, shortDayName, startOfDay, todayISO } from '@/lib/dates'
import { signedMoney } from '@/lib/format'
import { hasPlanContent } from '@/lib/notes'
import { getCachedNoteImages, loadNoteImages } from '@/lib/cloud'
import { useApp } from '@/store/AppStore'
import { useAuth } from '@/store/AuthProvider'
import type { PlanFollowed } from '@/lib/types'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Calendar } from '@/components/calendar/Calendar'
import { GoldMarketBriefCard } from '@/components/journal/GoldMarketBriefCard'
import { ImportTradesModal } from '@/components/modals/ImportTradesModal'
import { cn } from '@/lib/cn'

export function JournalPage() {
  const [importOpen, setImportOpen] = useState(false)
  const [focusDate, setFocusDate] = useState('')
  const [planThumbs, setPlanThumbs] = useState<string[]>([])
  const { user } = useAuth()
  const {
    activeAccount,
    activeTrades,
    activeNotes,
    openDayReview,
    openTradeEditor,
    openChallenge,
    savePlanReview,
    deleteTrades,
    restoreTrades,
    showToast,
    viewingPhaseIndex,
    setViewingPhase,
  } = useApp()

  const today = todayISO()
  const todayEntry = activeNotes[today]

  const followUpTarget = useMemo(() => {
    const todayStart = startOfDay(new Date())
    const yesterdayIso = dateToISO(addDays(todayStart, -1))
    const yesterdayEntry = activeNotes[yesterdayIso]
    if (hasPlanContent(yesterdayEntry) && !yesterdayEntry?.planFollowed) {
      return { date: yesterdayIso, isYesterday: true }
    }
    for (let offset = 2; offset <= 3; offset += 1) {
      const candidateIso = dateToISO(addDays(todayStart, -offset))
      const candidateEntry = activeNotes[candidateIso]
      if (hasPlanContent(candidateEntry)) {
        if (!candidateEntry?.planFollowed) {
          return { date: candidateIso, isYesterday: false }
        }
        break
      }
    }
    return null
  }, [activeNotes])

  const followUpEntry = followUpTarget ? activeNotes[followUpTarget.date] : undefined
  const followUpTrades = useMemo(
    () => (followUpTarget ? activeTrades.filter((trade) => trade.date === followUpTarget.date) : []),
    [activeTrades, followUpTarget],
  )
  const followUpNet = followUpTrades.reduce((sum, trade) => sum + trade.pnl, 0)
  const followUpSummary = followUpTrades.length
    ? `${followUpTrades.length} trade${followUpTrades.length === 1 ? '' : 's'} · ${signedMoney(followUpNet)}`
    : ''
  const followUpPlanPreview = followUpEntry?.planText?.trim() ?? ''

  useEffect(() => {
    if (!todayEntry) {
      setPlanThumbs([])
      return
    }
    if (todayEntry.planImages?.length) {
      setPlanThumbs(todayEntry.planImages)
      return
    }
    const ids = todayEntry.planImageIds ?? []
    if (!ids.length) {
      setPlanThumbs([])
      return
    }
    const cached = getCachedNoteImages(ids)
    if (cached) {
      setPlanThumbs(cached)
      return
    }
    if (!user) {
      setPlanThumbs([])
      return
    }
    let cancelled = false
    loadNoteImages(user.uid, ids)
      .then((urls) => {
        if (!cancelled) setPlanThumbs(urls)
      })
      .catch(() => {
        if (!cancelled) setPlanThumbs([])
      })
    return () => {
      cancelled = true
    }
  }, [todayEntry, user])

  if (!activeAccount) {
    return (
      <div className="page journal-page">
        <EmptyState
          icon={<NotebookPen size={22} />}
          title="Build your trading journal"
          description="Start a challenge to unlock the session calendar, daily reflections and P&L tracking."
          actions={
            <Button variant="primary" iconLeft={<Plus size={14} />} onClick={openChallenge}>
              Start a challenge
            </Button>
          }
        />
      </div>
    )
  }

  const hasTodayPlan = hasPlanContent(todayEntry)
  const todayPlanImages = planThumbs.length || todayEntry?.planImages?.length || todayEntry?.planImageIds?.length || 0
  const todayPlanText = todayEntry?.planText?.trim() ?? ''
  const gateTooltip = "Attach today's pre-trade plan first"

  const handlePlanFollowUp = (answer: PlanFollowed) => {
    if (!activeAccount || !followUpTarget) return
    savePlanReview(activeAccount.id, followUpTarget.date, answer)
    if (answer === 'yes') {
      showToast(
        'Plan discipline logged',
        `Marked ${formatShortDate(followUpTarget.date)} as followed.`,
        'success',
      )
    } else if (answer === 'no') {
      showToast(
        'Plan review saved',
        `Marked ${formatShortDate(followUpTarget.date)} as not followed.`,
        'info',
      )
    }
  }

  const handleDeleteDayTrades = (date: string) => {
    const dayTrades = activeTrades.filter((trade) => trade.date === date)
    if (!dayTrades.length) return
    deleteTrades(dayTrades.map((trade) => trade.id))
    showToast(
      'Day trades deleted',
      `Removed ${dayTrades.length} trade${dayTrades.length === 1 ? '' : 's'} from ${formatShortDate(date)}.`,
      'info',
      {
        label: 'Undo',
        onClick: () => restoreTrades(dayTrades),
      },
    )
  }

  return (
    <div className="page journal-page">
      <div className="journal-actions-bar">
        <Button
          variant="secondary"
          size="sm"
          className="whitespace-nowrap"
          disabled={!hasTodayPlan}
          title={!hasTodayPlan ? gateTooltip : 'Import MetaTrader history'}
          iconLeft={hasTodayPlan ? <Upload size={13} /> : <Lock size={12} />}
          onClick={() => setImportOpen(true)}
        >
          Import history
        </Button>
        <Button
          variant="primary"
          size="sm"
          className="whitespace-nowrap"
          disabled={!hasTodayPlan}
          title={!hasTodayPlan ? gateTooltip : 'Log a new trade'}
          iconLeft={hasTodayPlan ? <Plus size={13} /> : <Lock size={12} />}
          onClick={() => openTradeEditor()}
        >
          Log trade
        </Button>
      </div>

      {viewingPhaseIndex !== null && (
        <div className="phase-view-banner">
          <span>
            Reviewing {activeAccount?.stage ?? 'previous phase'} history for{' '}
            {activeAccount ? titleFor(activeAccount) : 'this account'}.
          </span>
          <Button variant="ghost" size="sm" onClick={() => setViewingPhase(null)}>
            Back to current phase
          </Button>
        </div>
      )}

      {followUpTarget && followUpEntry && (
        <Card className="journal-plan-card journal-followup-card">
          <div className="journal-plan-main">
            <div className="journal-plan-icon" aria-hidden="true">
              <History size={16} />
            </div>

            <div className="journal-plan-copy">
              <div className="journal-plan-title-row">
                <h2 className="journal-plan-title">
                  {followUpTarget.isYesterday
                    ? 'Have you followed your plan yesterday?'
                    : `Have you followed your plan on ${shortDayName(followUpTarget.date)}?`}
                </h2>
                <span className="journal-plan-sep" aria-hidden="true">·</span>
                <span className="journal-plan-date">{formatShortDate(followUpTarget.date)}</span>
                {followUpSummary && (
                  <>
                    <span className="journal-plan-sep" aria-hidden="true">·</span>
                    <span className={cn('journal-plan-meta', followUpNet > 0 && 'is-pos', followUpNet < 0 && 'is-neg')}>
                      {followUpSummary}
                    </span>
                  </>
                )}
              </div>

              <p className="journal-plan-sub">
                {followUpPlanPreview || 'Pre-trade chart screenshots attached.'}
              </p>
            </div>
          </div>

          <div className="journal-plan-right">
            <div className="journal-plan-cta">
              <Button
                variant="ghost"
                size="sm"
                className="whitespace-nowrap"
                onClick={() => openDayReview(followUpTarget.date)}
              >
                View plan
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="whitespace-nowrap"
                iconLeft={<X size={13} />}
                onClick={() => handlePlanFollowUp('no')}
              >
                No
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="whitespace-nowrap"
                iconLeft={<Check size={13} />}
                onClick={() => handlePlanFollowUp('yes')}
              >
                Yes, followed
              </Button>
              <button
                type="button"
                className="journal-followup-dismiss"
                title="Dismiss"
                aria-label="Dismiss plan check"
                onClick={() => handlePlanFollowUp('skipped')}
              >
                <X size={13} />
              </button>
            </div>
          </div>
        </Card>
      )}

      {/* Clean, modern Pre-trade Plan Container */}
      <Card className={cn('journal-plan-card', hasTodayPlan && 'is-ready')}>
        <div className="journal-plan-main">
          <div className="journal-plan-icon" aria-hidden="true">
            {hasTodayPlan ? <CheckCircle2 size={16} /> : <Crosshair size={16} />}
          </div>

          <div className="journal-plan-copy">
            <div className="journal-plan-title-row">
              <h2 className="journal-plan-title">Pre-trade plan</h2>
              <span className="journal-plan-sep" aria-hidden="true">·</span>
              <span className="journal-plan-date">{formatShortDate(today)}</span>
              {!hasTodayPlan ? (
                <>
                  <span className="journal-plan-sep" aria-hidden="true">·</span>
                  <span className="journal-plan-meta">Required before trading</span>
                </>
              ) : (
                <>
                  {todayPlanImages > 0 && (
                    <>
                      <span className="journal-plan-sep" aria-hidden="true">·</span>
                      <span className="journal-plan-meta">
                        {todayPlanImages} chart{todayPlanImages === 1 ? '' : 's'}
                      </span>
                    </>
                  )}
                </>
              )}
            </div>

            <p className={cn('journal-plan-sub', hasTodayPlan && 'is-filled')}>
              {hasTodayPlan
                ? todayPlanText || 'Pre-trade chart markup attached for today’s session.'
                : 'Write your trading plan, key levels and rules or attach chart screenshots to unlock logging and import.'}
            </p>
          </div>
        </div>

        <div className="journal-plan-right">
          {hasTodayPlan && planThumbs.length > 0 && (
            <button
              type="button"
              className="journal-plan-thumbs"
              onClick={() => openDayReview(today, { editPlan: true })}
              title="View attached pre-trade charts"
            >
              {planThumbs.slice(0, 3).map((src, index) => (
                <img key={index} src={src} alt={`Pre-trade plan chart ${index + 1}`} />
              ))}
              {planThumbs.length > 3 && (
                <span className="journal-plan-thumb-more">+{planThumbs.length - 3}</span>
              )}
            </button>
          )}

          <div className="journal-plan-cta">
            {hasTodayPlan ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  className="whitespace-nowrap"
                  iconLeft={<PenLine size={13} />}
                  onClick={() => openDayReview(today, { editPlan: true })}
                >
                  Edit plan
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="whitespace-nowrap"
                  onClick={() => openDayReview(today)}
                >
                  View day
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                size="sm"
                className="whitespace-nowrap"
                iconLeft={<Crosshair size={13} />}
                onClick={() => openDayReview(today, { editPlan: true })}
              >
                Attach plan
              </Button>
            )}
          </div>
        </div>
      </Card>

      <GoldMarketBriefCard todayIso={today} />

      {/* Full-width Calendar */}
      <Card className="calendar-card journal-calendar-full w-full">
        <Calendar
          trades={activeTrades}
          notes={activeNotes}
          onOpenDay={openDayReview}
          onDeleteDayTrades={handleDeleteDayTrades}
          focusDate={focusDate}
        />
      </Card>

      <ImportTradesModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(result) => setFocusDate(result.to)}
      />
    </div>
  )
}
