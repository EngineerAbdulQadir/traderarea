import { useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  CalendarCheck2,
  ImagePlus,
  NotebookPen,
  Plus,
  ShieldCheck,
  Sunrise,
  Upload,
} from 'lucide-react'
import { isBrokerAccount, titleFor } from '@/lib/accounts'
import { useApp } from '@/store/AppStore'
import { useAuth } from '@/store/AuthProvider'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Calendar } from '@/components/calendar/Calendar'
import { ImportTradesModal } from '@/components/modals/ImportTradesModal'
import {
  DailySessionBrief,
  type DailySessionStep,
} from '@/components/journal/DailySessionBrief'
import {
  type DailyMindset,
  isDailyPrepDoneForDate,
  readDailyPrep,
  writeDailyPrep,
} from '@/lib/dailyPrep'
import { evaluatePersonalDailyRules } from '@/lib/stats'
import { getCachedNoteImages, loadNoteImages } from '@/lib/cloud'
import { formatUsd2, signedMoney } from '@/lib/format'
import { todayISO } from '@/lib/dates'
import { cn } from '@/lib/cn'

export function JournalPage() {
  const [importOpen, setImportOpen] = useState(false)
  const [focusDate, setFocusDate] = useState('')
  const [manualBriefOpen, setManualBriefOpen] = useState(false)
  const [briefStep, setBriefStep] = useState<DailySessionStep>('welcome')
  const [briefRevision, setBriefRevision] = useState(0)
  const [planThumb, setPlanThumb] = useState<string | null>(null)

  const {
    activeAccount,
    activeTrades,
    activeNotes,
    openDayReview,
    openTradeEditor,
    openChallenge,
    openEditChallenge,
    openEditBrokerAccount,
    viewingPhaseIndex,
    setViewingPhase,
    syncStatus,
    cloudUserId,
  } = useApp()
  const { user } = useAuth()

  const today = todayISO()
  const accountId = activeAccount?.id ?? ''
  const todayNote = activeNotes[today]

  // Load thumbnail of today's chart plan if saved in local or cloud notes
  useEffect(() => {
    if (!todayNote) {
      setPlanThumb(null)
      return
    }
    if (todayNote.images?.length) {
      setPlanThumb(todayNote.images[0])
      return
    }
    const ids = todayNote.imageIds ?? []
    if (!ids.length) {
      setPlanThumb(null)
      return
    }
    const cached = getCachedNoteImages([ids[0]])
    if (cached && cached[0]) {
      setPlanThumb(cached[0])
      return
    }
    if (!user) {
      setPlanThumb(null)
      return
    }
    let cancelled = false
    loadNoteImages(user.uid, [ids[0]])
      .then((urls) => {
        if (!cancelled) setPlanThumb(urls[0] ?? null)
      })
      .catch(() => {
        if (!cancelled) setPlanThumb(null)
      })
    return () => {
      cancelled = true
    }
  }, [todayNote, user])

  const personalDaily = useMemo(
    () => evaluatePersonalDailyRules(activeAccount, activeTrades, today),
    [activeAccount, activeTrades, today],
  )

  const dailyPrep = useMemo(
    () => (accountId ? readDailyPrep(cloudUserId, accountId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cloudUserId, accountId, today, briefRevision],
  )

  const prepDoneToday = Boolean(
    accountId && isDailyPrepDoneForDate(cloudUserId, accountId, today),
  )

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

  const syncReady = syncStatus === 'local' || syncStatus === 'ready'
  const mustCompleteDailyBrief =
    syncReady && viewingPhaseIndex === null && !prepDoneToday
  const showFullPageBrief = mustCompleteDailyBrief || manualBriefOpen

  const handleCompleteBrief = (result: {
    newsReviewedAt?: string
    hasChartPlan: boolean
    mindset?: DailyMindset
    checklist?: string[]
  }) => {
    writeDailyPrep(cloudUserId, activeAccount.id, {
      date: today,
      status: 'completed',
      newsReviewedAt: result.newsReviewedAt,
      planSavedAt: new Date().toISOString(),
      hasChartPlan: result.hasChartPlan,
      mindset: result.mindset,
      checklist: result.checklist,
      updatedAt: new Date().toISOString(),
    })
    setBriefRevision((v) => v + 1)
    setManualBriefOpen(false)
  }

  const openBriefAt = (nextStep: DailySessionStep) => {
    setBriefStep(nextStep)
    setManualBriefOpen(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  if (showFullPageBrief) {
    return (
      <div className="page journal-page journal-brief-page">
        <DailySessionBrief
          initialStep={mustCompleteDailyBrief ? 'welcome' : briefStep}
          existingPrep={dailyPrep}
          canExit={!mustCompleteDailyBrief}
          onBackToJournal={() => {
            setManualBriefOpen(false)
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }}
          onComplete={handleCompleteBrief}
        />
      </div>
    )
  }

  const hasTodayPlan = Boolean(planThumb || todayNote?.text?.trim())
  const showSessionStrip = hasTodayPlan || personalDaily.hasRules || prepDoneToday

  return (
    <div className="page journal-page">
      <div className="journal-top-bar">
        <div className="journal-top-actions">
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<Sunrise size={14} />}
            onClick={() => openBriefAt('welcome')}
          >
            Daily brief
          </Button>
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<Upload size={14} />}
            onClick={() => setImportOpen(true)}
          >
            Import history
          </Button>
          <Button variant="primary" size="sm" iconLeft={<Plus size={14} />} onClick={() => openTradeEditor()}>
            Log trade
          </Button>
        </div>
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

      {showSessionStrip && viewingPhaseIndex === null && (
        <section className="journal-session-strip" aria-label="Today's session plan and daily rules">
          <div className="journal-session-plan">
            {planThumb ? (
              <button
                type="button"
                className="journal-plan-thumb-btn"
                onClick={() => openDayReview(today)}
                title="View today's chart plan and journal entry"
              >
                <img src={planThumb} alt="Today's visual chart plan" />
              </button>
            ) : (
              <button
                type="button"
                className="journal-plan-placeholder-btn"
                onClick={() => openBriefAt('plan')}
                title="Attach today's visual chart plan"
              >
                <ImagePlus size={15} />
              </button>
            )}

            <div className="journal-session-plan-copy">
              <div className="journal-session-plan-head">
                <span className="journal-session-kicker">
                  <CalendarCheck2 size={12} />
                  <span>Today’s visual plan</span>
                </span>
                <span className="journal-session-sep" aria-hidden="true">·</span>
                <button
                  type="button"
                  className="journal-session-link"
                  onClick={() => openBriefAt('plan')}
                >
                  {planThumb ? 'Update chart' : 'Add chart'}
                </button>
              </div>
              <p className="journal-session-plan-note">
                {todayNote?.text?.trim()
                  ? todayNote.text.trim()
                  : planThumb
                    ? 'Chart markup attached for today’s session.'
                    : 'No chart plan uploaded yet — attach your pre-market setup.'}
              </p>
            </div>
          </div>

          {personalDaily.hasRules && (
            <div className="journal-session-rules" aria-label="Personal daily limits">
              {personalDaily.maxLossPerDay > 0 && (
                <div className={cn('journal-rule-metric num', personalDaily.lossBreached && 'is-limit')}>
                  <span>Max loss / day</span>
                  <b>
                    {formatUsd2(personalDaily.lossUsed)} <small>/ {formatUsd2(personalDaily.maxLossPerDay)}</small>
                  </b>
                </div>
              )}
              {personalDaily.maxProfitPerDay > 0 && (
                <div className={cn('journal-rule-metric num', personalDaily.profitHit && 'is-goal')}>
                  <span>Max profit / day</span>
                  <b>
                    {signedMoney(personalDaily.todayPnl)} <small>/ +{formatUsd2(personalDaily.maxProfitPerDay)}</small>
                  </b>
                </div>
              )}
              {personalDaily.maxTradesPerDay > 0 && (
                <div className={cn('journal-rule-metric num', personalDaily.tradesReached && 'is-limit')}>
                  <span>Max trades / day</span>
                  <b>
                    {personalDaily.todayTrades} <small>/ {personalDaily.maxTradesPerDay}</small>
                  </b>
                </div>
              )}

              {(personalDaily.lossBreached || personalDaily.tradesReached) && (
                <span className="journal-rule-alert" title={personalDaily.stopReasons.join(' · ')}>
                  <AlertCircle size={13} />
                  <span>Daily cap reached</span>
                </span>
              )}

              <button
                type="button"
                className="journal-rules-edit-btn"
                onClick={() =>
                  isBrokerAccount(activeAccount)
                    ? openEditBrokerAccount(activeAccount)
                    : openEditChallenge(activeAccount)
                }
                title="Edit personal daily rules"
              >
                <ShieldCheck size={12} />
                <span>Rules</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Full-width Calendar */}
      <Card className="calendar-card journal-calendar-full w-full">
        <Calendar trades={activeTrades} notes={activeNotes} onOpenDay={openDayReview} focusDate={focusDate} />
      </Card>

      <ImportTradesModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(result) => setFocusDate(result.to)}
      />
    </div>
  )
}
