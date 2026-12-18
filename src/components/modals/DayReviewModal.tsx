import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Crosshair,
  ImagePlus,
  Maximize2,
  PenLine,
  Plus,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react'
import { Modal, ModalClose } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { useApp } from '@/store/AppStore'
import { IntradayCurve } from '@/components/charts/IntradayCurve'
import { buildIntradaySeries, computeStats, getStartingBalance } from '@/lib/stats'
import { formatLongDate, formatNumericDate, dayName, todayISO } from '@/lib/dates'
import { formatPrice, plainPercent, signedMoney } from '@/lib/format'
import { hasNoteContent, hasPlanContent, noteSavedLabel } from '@/lib/notes'
import { getCachedNoteImages, loadNoteImages } from '@/lib/cloud'
import { useAuth } from '@/store/AuthProvider'
import { cn } from '@/lib/cn'

export function DayReviewModal() {
  const {
    dayReview,
    closeDayReview,
    activeAccount,
    activeTrades,
    activeNotes,
    saveNote,
    savePlan,
    savePlanReview,
    openTradeEditor,
    deleteTrade,
    deleteTrades,
    restoreTrades,
    showToast,
  } = useApp()
  const { user } = useAuth()

  const date = dayReview?.date ?? ''
  const note = date ? activeNotes[date] : undefined

  // Pre-trade plan state
  const [editingPlan, setEditingPlan] = useState(false)
  const [planDraft, setPlanDraft] = useState('')
  const [planImages, setPlanImages] = useState<string[]>([])
  const [planImagesLoading, setPlanImagesLoading] = useState(false)
  const [confirmPlanDelete, setConfirmPlanDelete] = useState(false)

  // Post-trade / session note state
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [imagesLoading, setImagesLoading] = useState(false)
  const [confirmNoteDelete, setConfirmNoteDelete] = useState(false)

  const [pasteTarget, setPasteTarget] = useState<'plan' | 'note'>('plan')
  const [zoomImage, setZoomImage] = useState<string | null>(null)
  const [hoverTradeId, setHoverTradeId] = useState<string | null>(null)

  const planTextareaRef = useRef<HTMLTextAreaElement>(null)
  const planFileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Reset modal editing state only when dayReview opens or switches day/mode
  useEffect(() => {
    if (!dayReview) return
    const n = activeNotes[dayReview.date]
    const hasTradesOnDay = activeTrades.some((trade) => trade.date === dayReview.date)

    setEditingPlan(!!dayReview.editPlan)
    setPlanDraft(n?.planText ?? '')
    setConfirmPlanDelete(false)

    setEditing(!!dayReview.editNote)
    setDraft(n?.text ?? '')
    setConfirmNoteDelete(false)

    setHoverTradeId(null)
    setZoomImage(null)

    if (dayReview.editPlan) setPasteTarget('plan')
    else if (dayReview.editNote) setPasteTarget('note')
    else if (!hasPlanContent(n) && !hasTradesOnDay) setPasteTarget('plan')
    else setPasteTarget('note')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayReview])

  // Sync note text (when not actively editing) and fetch cloud screenshots on demand
  useEffect(() => {
    if (!dayReview) return
    const n = activeNotes[dayReview.date]

    if (!editingPlan) {
      setPlanDraft(n?.planText ?? '')
    }
    if (!editing) {
      setDraft(n?.text ?? '')
    }

    if (!n) {
      setImages([])
      setImagesLoading(false)
      setPlanImages([])
      setPlanImagesLoading(false)
      return
    }

    let cancelled = false

    const resolveGallery = (
      inlineImages: string[] | undefined,
      ids: string[] | undefined,
      setGallery: (urls: string[]) => void,
      setLoading: (loading: boolean) => void,
    ) => {
      if (inlineImages?.length) {
        setGallery(inlineImages)
        setLoading(false)
        return
      }
      const list = ids ?? []
      if (!list.length) {
        setGallery([])
        setLoading(false)
        return
      }
      const cached = getCachedNoteImages(list)
      if (cached) {
        setGallery(cached)
        setLoading(false)
        return
      }
      if (!user) {
        setGallery([])
        setLoading(false)
        return
      }
      setGallery([])
      setLoading(true)
      loadNoteImages(user.uid, list)
        .then((urls) => {
          if (!cancelled) setGallery(urls)
        })
        .catch(() => {
          if (!cancelled) setGallery([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }

    resolveGallery(n.images, n.imageIds, setImages, setImagesLoading)
    resolveGallery(n.planImages, n.planImageIds, setPlanImages, setPlanImagesLoading)

    return () => {
      cancelled = true
    }
  }, [dayReview, activeNotes, user, editing, editingPlan])

  // Esc key for Lightbox zoom preview
  useEffect(() => {
    if (!dayReview) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (zoomImage && e.key === 'Escape') {
        setZoomImage(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dayReview, zoomImage])

  // Auto focus plan textarea when entering plan editing mode
  useEffect(() => {
    if (!editingPlan) return
    const timer = window.setTimeout(() => {
      const input = planTextareaRef.current
      if (!input) return
      input.focus({ preventScroll: true })
      input.setSelectionRange(input.value.length, input.value.length)
    }, 90)
    return () => window.clearTimeout(timer)
  }, [editingPlan])

  // Auto focus note textarea when entering note editing mode
  useEffect(() => {
    if (!editing) return
    const timer = window.setTimeout(() => {
      const input = textareaRef.current
      if (!input) return
      input.focus({ preventScroll: true })
      input.setSelectionRange(input.value.length, input.value.length)
    }, 90)
    return () => window.clearTimeout(timer)
  }, [editing])

  // Process & compress screenshot attachments (max 1100px, 72% quality).
  // Screenshots are stored as individual Firestore docs, so keep each one small.
  const processImageFile = useCallback(
    (file: File, target: 'plan' | 'note') => {
      if (!file.type.startsWith('image/')) {
        showToast('Invalid file', 'Please select an image file (PNG, JPG, WebP).', 'info')
        return
      }
      const reader = new FileReader()
      reader.onload = (e) => {
        const src = e.target?.result as string
        if (!src) return

        const img = new Image()
        img.onload = () => {
          const MAX_DIM = 1100
          let { width, height } = img
          if (width > MAX_DIM || height > MAX_DIM) {
            if (width > height) {
              height = Math.round((height * MAX_DIM) / width)
              width = MAX_DIM
            } else {
              width = Math.round((width * MAX_DIM) / height)
              height = MAX_DIM
            }
          }
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const ctx = canvas.getContext('2d')
          if (!ctx) return
          ctx.drawImage(img, 0, 0, width, height)
          let compressed = canvas.toDataURL('image/jpeg', 0.72)
          if (compressed.length > 900_000) {
            compressed = canvas.toDataURL('image/jpeg', 0.55)
          }
          if (compressed.length > 940_000) {
            showToast(
              'Screenshot too large',
              'Try cropping the chart before attaching it. Each image must stay under 1 MB.',
              'error',
            )
            return
          }

          if (target === 'plan') {
            setPlanImages((prev) => {
              const updated = [...prev, compressed]
              if (!editingPlan && activeAccount && dayReview) {
                savePlan(activeAccount.id, dayReview.date, planDraft, updated, '')
              }
              return updated
            })
            showToast('Plan chart attached', 'Screenshot added to your pre-trade plan.', 'success')
          } else {
            setImages((prev) => {
              const updated = [...prev, compressed]
              if (!editing && activeAccount && dayReview) {
                saveNote(activeAccount.id, dayReview.date, draft, updated)
              }
              return updated
            })
            showToast('Chart attached', 'Screenshot added to this session note.', 'success')
          }
        }
        img.src = src
      }
      reader.readAsDataURL(file)
    },
    [
      activeAccount,
      dayReview,
      draft,
      editing,
      editingPlan,
      planDraft,
      saveNote,
      savePlan,
      showToast,
    ],
  )

  // Clipboard paste listener: ⌘V / Ctrl+V attaches to active Plan or Note section
  useEffect(() => {
    if (!dayReview) return
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items
      if (!items) return
      const resolvedTarget: 'plan' | 'note' =
        editingPlan && !editing
          ? 'plan'
          : editing && !editingPlan
            ? 'note'
            : pasteTarget
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            e.preventDefault()
            processImageFile(file, resolvedTarget)
            break
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [dayReview, editing, editingPlan, pasteTarget, processImageFile])

  const dayTrades = activeTrades
    .filter((trade) => trade.date === date)
    .slice()
    .sort((a, b) => (a.openTime || '').localeCompare(b.openTime || ''))
  const stats = computeStats(dayTrades, getStartingBalance(activeAccount))
  const intraday = buildIntradaySeries(dayTrades)
  const winningTrades = dayTrades.filter((trade) => trade.pnl > 0)
  const losingTrades = dayTrades.filter((trade) => trade.pnl < 0)
  const bestTrade = winningTrades.length
    ? winningTrades.reduce((best, trade) => (trade.pnl > best.pnl ? trade : best))
    : null
  const worstTrade = losingTrades.length
    ? losingTrades.reduce((worst, trade) => (trade.pnl < worst.pnl ? trade : worst))
    : null

  // Pre-trade plan actions
  const startEditPlan = () => {
    setPlanDraft(note?.planText ?? '')
    setEditingPlan(true)
    setConfirmPlanDelete(false)
    setPasteTarget('plan')
  }

  const cancelEditPlan = () => {
    setEditingPlan(false)
    setPlanDraft(note?.planText ?? '')
    setConfirmPlanDelete(false)
  }

  const saveCurrentPlan = () => {
    if (!dayReview || !activeAccount) return
    if (planImagesLoading) {
      showToast('Still loading plan charts', 'Give the screenshots a moment, then save again.', 'info')
      return
    }
    const text = planDraft.trim()
    savePlan(activeAccount.id, dayReview.date, text, planImages, '')
    setEditingPlan(false)
    setConfirmPlanDelete(false)
    const hasAny = Boolean(text || planImages.length)
    showToast(
      hasAny ? 'Pre-trade plan saved' : 'Pre-trade plan cleared',
      hasAny
        ? `Pre-trade plan updated for ${formatLongDate(dayReview.date)}.`
        : 'The pre-trade plan was removed from this day.',
      hasAny ? 'success' : 'info',
    )
  }

  const deleteCurrentPlan = () => {
    if (!dayReview || !activeAccount) return
    savePlan(activeAccount.id, dayReview.date, '', [], '')
    setPlanDraft('')
    setPlanImages([])
    setEditingPlan(false)
    setConfirmPlanDelete(false)
    showToast('Pre-trade plan deleted', `The pre-trade plan for ${formatLongDate(dayReview.date)} was removed.`, 'info')
  }

  const removePlanImage = (indexToRemove: number) => {
    const updated = planImages.filter((_, idx) => idx !== indexToRemove)
    setPlanImages(updated)
    if (!editingPlan && activeAccount && dayReview) {
      savePlan(activeAccount.id, dayReview.date, planDraft, updated, '')
    }
  }

  // Post-trade note actions
  const startEdit = () => {
    setDraft(note?.text ?? '')
    setEditing(true)
    setConfirmNoteDelete(false)
    setPasteTarget('note')
  }

  const cancelEdit = () => {
    setEditing(false)
    setDraft(note?.text ?? '')
    setConfirmNoteDelete(false)
  }

  const saveCurrentNote = () => {
    if (!dayReview || !activeAccount) return
    if (imagesLoading) {
      showToast('Still loading screenshots', 'Give the images a moment, then save again.', 'info')
      return
    }
    const text = draft.trim()
    saveNote(activeAccount.id, dayReview.date, text, images)
    setEditing(false)
    setConfirmNoteDelete(false)
    showToast(
      text || images.length ? 'Note saved' : 'Note cleared',
      text || images.length
        ? `Journal entry updated for ${formatLongDate(dayReview.date)}.`
        : 'The journal entry was removed from this session.',
      text || images.length ? 'success' : 'info',
    )
  }

  const deleteCurrentNote = () => {
    if (!dayReview || !activeAccount) return
    saveNote(activeAccount.id, dayReview.date, '', [])
    setDraft('')
    setImages([])
    setEditing(false)
    setConfirmNoteDelete(false)
    showToast('Note deleted', `The note for ${formatLongDate(dayReview.date)} was removed.`, 'info')
  }

  const removeImage = (indexToRemove: number) => {
    const updated = images.filter((_, idx) => idx !== indexToRemove)
    setImages(updated)
    if (!editing && activeAccount && dayReview) {
      saveNote(activeAccount.id, dayReview.date, draft, updated)
    }
  }

  const editTrade = (tradeId: string) => {
    const trade = activeTrades.find((candidate) => candidate.id === tradeId) || dayTrades.find((item) => item.id === tradeId)
    if (!trade) return
    closeDayReview()
    openTradeEditor({ trade })
  }

  const handleDeleteDayTrades = () => {
    if (!dayTrades.length) return
    const removed = dayTrades.slice()
    deleteTrades(removed.map((trade) => trade.id))
    showToast(
      'Day trades deleted',
      `Removed ${removed.length} trade${removed.length === 1 ? '' : 's'} from ${formatLongDate(date)}.`,
      'info',
      {
        label: 'Undo',
        onClick: () => restoreTrades(removed),
      },
    )
  }

  const handleDeleteSingleTrade = (event: React.MouseEvent, tradeId: string) => {
    event.stopPropagation()
    const trade = dayTrades.find((item) => item.id === tradeId)
    if (!trade) return
    deleteTrade(trade.id)
    showToast(
      'Trade deleted',
      `${trade.ticker} (${signedMoney(trade.pnl)}) was removed.`,
      'info',
      {
        label: 'Undo',
        onClick: () => restoreTrades([trade]),
      },
    )
  }

  const statRows: { label: string; value: string; tone?: string }[] = [
    { label: 'Net P&L', value: signedMoney(stats.net), tone: stats.net > 0 ? 'is-pos' : stats.net < 0 ? 'is-neg' : '' },
    { label: 'Trades', value: String(stats.count) },
    { label: 'Win rate', value: `${plainPercent(stats.winRate)}%` },
    { label: 'Profit factor', value: stats.grossLoss ? stats.pf.toFixed(2) : stats.grossProfit ? '∞' : '0' },
    { label: 'Avg win', value: stats.avgWin ? signedMoney(stats.avgWin) : '0', tone: stats.avgWin ? 'is-pos' : '' },
    { label: 'Avg loss', value: stats.avgLoss ? signedMoney(-stats.avgLoss) : '0', tone: stats.avgLoss ? 'is-neg' : '' },
    { label: 'Best trade', value: bestTrade ? signedMoney(bestTrade.pnl) : '0', tone: bestTrade ? 'is-pos' : '' },
    { label: 'Worst trade', value: worstTrade ? signedMoney(worstTrade.pnl) : '0', tone: worstTrade ? 'is-neg' : '' },
  ]

  const hasPlan = hasPlanContent(note)
  const hasNote = hasNoteContent(note)
  const today = todayISO()
  const isToday = date === today
  const isPastDay = Boolean(date && date < today)

  return (
    <>
      <Modal
        open={!!dayReview}
        onClose={closeDayReview}
        size="xl"
        labelledBy="day-review-title"
        className="day-modal"
        initialFocus={dayReview?.editPlan ? '#day-plan-input' : dayReview?.editNote ? '#day-note-input' : undefined}
      >
        <header className="modal-head day-modal-head">
          <div className="modal-head-copy">
            <h2 className="modal-title" id="day-review-title">
              {date ? formatNumericDate(date) : 'Day review'}
            </h2>
            <p className="modal-sub">
              {date ? dayName(date) : 'Day review'} ·{' '}
              {isToday
                ? 'Pre-trade plan, execution and trade detail.'
                : 'Your pre-trade plan, session results and trade detail.'}
            </p>
          </div>
          <div className="day-head-actions">
            <div className="day-head-meta">
              <span className={cn('day-head-chip', !stats.count && 'is-dim')}>
                {stats.count ? `${stats.count} trade${stats.count === 1 ? '' : 's'}` : 'No trades'}
              </span>
              {stats.count > 0 && (
                <span className="day-head-chip is-split">
                  <b className="is-pos">{stats.wins}W</b>
                  <i>/</i>
                  <b className="is-neg">{stats.losses}L</b>
                </span>
              )}
              {hasPlan && (
                <span className="day-head-chip is-plan">
                  <Crosshair size={10} />
                  Plan
                </span>
              )}
              {hasNote && (
                <span className="day-head-chip is-note">
                  <PenLine size={10} />
                  Note
                </span>
              )}
            </div>
            <span className={cn('day-net num', stats.net > 0 && 'is-pos', stats.net < 0 && 'is-neg')}>
              {dayTrades.length ? signedMoney(stats.net) : '—'}
            </span>
            {dayTrades.length > 0 && (
              <Button
                variant="danger"
                size="sm"
                type="button"
                className="day-delete-trades-btn whitespace-nowrap"
                iconLeft={<Trash2 size={12} />}
                onClick={handleDeleteDayTrades}
                title={`Delete all ${dayTrades.length} trade${dayTrades.length === 1 ? '' : 's'} on this day`}
              >
                Delete trades
              </Button>
            )}
            <ModalClose onClick={closeDayReview} />
          </div>
        </header>

        <div className="day-modal-scroll">
          {/* Hidden file inputs for Plan & Note screenshot attachments */}
          <input
            ref={planFileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Upload pre-trade plan chart screenshot"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) {
                setPasteTarget('plan')
                processImageFile(file, 'plan')
              }
              e.target.value = ''
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Upload chart screenshot"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) {
                setPasteTarget('note')
                processImageFile(file, 'note')
              }
              e.target.value = ''
            }}
          />

          {/* 1. Pre-trade Plan Section (Before Trading) */}
          {editingPlan ? (
            <section
              className={cn('day-note day-plan is-editing', pasteTarget === 'plan' && 'is-paste-target')}
              onClick={() => setPasteTarget('plan')}
            >
              <div className="day-note-head">
                <span>
                  <Crosshair size={12} /> Pre-trade plan
                </span>
                {note?.planUpdatedAt && <time>{noteSavedLabel(note.planUpdatedAt)}</time>}
              </div>

              <textarea
                ref={planTextareaRef}
                className="textarea day-note-input"
                id="day-plan-input"
                aria-label="Pre-trade plan"
                maxLength={2400}
                placeholder="Write your plan before trading: key levels, setup rules, invalidation and risk. Paste chart screenshots (⌘V)..."
                value={planDraft}
                onFocus={() => setPasteTarget('plan')}
                onChange={(event) => setPlanDraft(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault()
                    saveCurrentPlan()
                  }
                }}
              />

              {planImages.length > 0 && (
                <div className="day-note-images">
                  {planImages.map((img, idx) => (
                    <div key={idx} className="day-note-img-thumb" onClick={() => setZoomImage(img)}>
                      <img src={img} alt={`Pre-trade plan chart ${idx + 1}`} />
                      <div className="day-note-img-overlay">
                        <span className="day-note-img-zoom" title="View full size">
                          <Maximize2 size={12} />
                        </span>
                        <button
                          type="button"
                          className="day-note-img-remove"
                          title="Remove plan chart"
                          onClick={(e) => {
                            e.stopPropagation()
                            removePlanImage(idx)
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="day-note-foot">
                <span className="day-note-hint">
                  Press <b>⌘V / Ctrl+V</b> to paste charts · <b>⌘/Ctrl + Enter</b> to save
                </span>
                <div className="day-note-btn-group">
                  <button
                    type="button"
                    className="day-attach-btn whitespace-nowrap"
                    onClick={() => planFileInputRef.current?.click()}
                  >
                    <ImagePlus size={12} />
                    <span>Attach chart</span>
                  </button>
                  {hasPlan && (
                    <Button variant="ghost" size="sm" type="button" onClick={() => setConfirmPlanDelete(true)}>
                      Delete
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" type="button" onClick={cancelEditPlan}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" type="button" onClick={saveCurrentPlan}>
                    Save plan
                  </Button>
                </div>
              </div>

              {confirmPlanDelete && (
                <div className="form-confirm compact">
                  <div className="form-confirm-icon"><Trash2 size={14} /></div>
                  <div>
                    <b>Delete pre-trade plan?</b>
                    <span>The trading plan and attached screenshots for this day will be removed.</span>
                  </div>
                  <div className="form-confirm-actions">
                    <Button variant="ghost" size="sm" type="button" onClick={() => setConfirmPlanDelete(false)}>
                      Keep
                    </Button>
                    <Button variant="danger" size="sm" type="button" onClick={deleteCurrentPlan}>
                      Delete plan
                    </Button>
                  </div>
                </div>
              )}
            </section>
          ) : hasPlan ? (
            <section
              className={cn('day-note day-plan', pasteTarget === 'plan' && 'is-paste-target')}
              onClick={() => setPasteTarget('plan')}
            >
              <div className="day-note-head">
                <span>
                  <Crosshair size={12} /> Pre-trade plan
                </span>
                <div className="day-note-actions">
                  {note?.planUpdatedAt && <time>{noteSavedLabel(note.planUpdatedAt)}</time>}
                  <button
                    type="button"
                    className="day-attach-btn-compact"
                    onClick={() => planFileInputRef.current?.click()}
                    title="Attach chart screenshot (or press ⌘V)"
                  >
                    <ImagePlus size={12} />
                    <span>Attach</span>
                  </button>
                  <button type="button" onClick={startEditPlan}>Edit</button>
                  <button className="is-danger" type="button" onClick={() => setConfirmPlanDelete(true)}>Delete</button>
                </div>
              </div>

              {note?.planText && <p className="day-note-text">{note.planText}</p>}

              {planImagesLoading ? (
                <div className="day-note-images-loading">Loading plan chart screenshots…</div>
              ) : (
                planImages.length > 0 && (
                  <div className="day-note-images">
                    {planImages.map((img, idx) => (
                      <div key={idx} className="day-note-img-thumb" onClick={() => setZoomImage(img)}>
                        <img src={img} alt={`Pre-trade plan chart ${idx + 1}`} />
                        <div className="day-note-img-overlay">
                          <span className="day-note-img-zoom" title="View full size">
                            <Maximize2 size={12} />
                          </span>
                          <button
                            type="button"
                            className="day-note-img-remove"
                            title="Remove plan chart"
                            onClick={(e) => {
                              e.stopPropagation()
                              removePlanImage(idx)
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {isPastDay && activeAccount && (
                <div className="day-plan-review-row">
                  <span className="day-plan-review-label">
                    {note?.planFollowed === 'yes' ? (
                      <>
                        <CheckCircle2 size={13} className="is-pos" />
                        <span>Followed this plan</span>
                      </>
                    ) : note?.planFollowed === 'no' ? (
                      <>
                        <XCircle size={13} className="is-neg" />
                        <span>Did not follow this plan</span>
                      </>
                    ) : (
                      <span>Have you followed this plan?</span>
                    )}
                  </span>
                  <div className="day-plan-review-actions">
                    <button
                      type="button"
                      className={cn('day-plan-review-btn is-yes', note?.planFollowed === 'yes' && 'is-active')}
                      onClick={(e) => {
                        e.stopPropagation()
                        savePlanReview(
                          activeAccount.id,
                          date,
                          note?.planFollowed === 'yes' ? '' : 'yes',
                        )
                      }}
                    >
                      <Check size={11} />
                      <span>Yes</span>
                    </button>
                    <button
                      type="button"
                      className={cn('day-plan-review-btn is-no', note?.planFollowed === 'no' && 'is-active')}
                      onClick={(e) => {
                        e.stopPropagation()
                        savePlanReview(
                          activeAccount.id,
                          date,
                          note?.planFollowed === 'no' ? '' : 'no',
                        )
                      }}
                    >
                      <X size={11} />
                      <span>No</span>
                    </button>
                  </div>
                </div>
              )}

              {confirmPlanDelete && (
                <div className="form-confirm compact">
                  <div className="form-confirm-icon"><Trash2 size={14} /></div>
                  <div>
                    <b>Delete pre-trade plan?</b>
                    <span>The trading plan and attached screenshots for this day will be removed.</span>
                  </div>
                  <div className="form-confirm-actions">
                    <Button variant="ghost" size="sm" type="button" onClick={() => setConfirmPlanDelete(false)}>
                      Keep
                    </Button>
                    <Button variant="danger" size="sm" type="button" onClick={deleteCurrentPlan}>
                      Delete plan
                    </Button>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <div
              className="day-note-empty-card day-plan-empty-card"
              role="button"
              tabIndex={0}
              onClick={startEditPlan}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  startEditPlan()
                }
              }}
            >
              <div className="day-note-empty-left">
                <span className="day-note-empty-icon"><Crosshair size={15} /></span>
                <div>
                  <b>Attach pre-trade plan &amp; chart screenshots</b>
                  <p>Write your trading plan and key levels before taking entries. Paste charts with ⌘V / Ctrl+V.</p>
                </div>
              </div>
              <div className="day-note-empty-right">
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  className="whitespace-nowrap"
                  iconLeft={<Plus size={12} />}
                  onClick={(e) => {
                    e.stopPropagation()
                    startEditPlan()
                  }}
                >
                  Write plan
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  className="whitespace-nowrap"
                  iconLeft={<ImagePlus size={12} />}
                  title="Attach chart screenshot"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPasteTarget('plan')
                    planFileInputRef.current?.click()
                  }}
                >
                  Attach chart
                </Button>
              </div>
            </div>
          )}

          {/* 2. Post-Trade / Session Note Section */}
          {editing ? (
            <section
              className={cn('day-note is-editing', pasteTarget === 'note' && 'is-paste-target')}
              onClick={() => setPasteTarget('note')}
            >
              <div className="day-note-head">
                <span><PenLine size={12} /> Session note</span>
                {note?.updatedAt && <time>{noteSavedLabel(note.updatedAt)}</time>}
              </div>
              <textarea
                ref={textareaRef}
                className="textarea day-note-input"
                id="day-note-input"
                aria-label="Session note"
                maxLength={2400}
                placeholder="Record your session: what you saw, execution against your plan and key lessons. Paste chart screenshots (⌘V)..."
                value={draft}
                onFocus={() => setPasteTarget('note')}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault()
                    saveCurrentNote()
                  }
                }}
              />

              {/* Image previews inside editor */}
              {images.length > 0 && (
                <div className="day-note-images">
                  {images.map((img, idx) => (
                    <div key={idx} className="day-note-img-thumb" onClick={() => setZoomImage(img)}>
                      <img src={img} alt={`Chart screenshot ${idx + 1}`} />
                      <div className="day-note-img-overlay">
                        <span className="day-note-img-zoom" title="View full size">
                          <Maximize2 size={12} />
                        </span>
                        <button
                          type="button"
                          className="day-note-img-remove"
                          title="Remove screenshot"
                          onClick={(e) => {
                            e.stopPropagation()
                            removeImage(idx)
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="day-note-foot">
                <span className="day-note-hint">
                  Press <b>⌘V / Ctrl+V</b> to paste charts · <b>⌘/Ctrl + Enter</b> to save
                </span>
                <div className="day-note-btn-group">
                  <button
                    type="button"
                    className="day-attach-btn whitespace-nowrap"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus size={12} />
                    <span>Attach chart</span>
                  </button>
                  {hasNote && (
                    <Button variant="ghost" size="sm" type="button" onClick={() => setConfirmNoteDelete(true)}>
                      Delete
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" type="button" onClick={cancelEdit}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" type="button" onClick={saveCurrentNote}>
                    Save note
                  </Button>
                </div>
              </div>

              {confirmNoteDelete && (
                <div className="form-confirm compact">
                  <div className="form-confirm-icon"><Trash2 size={14} /></div>
                  <div>
                    <b>Delete this note?</b>
                    <span>The notes and attached screenshots for this session will be removed.</span>
                  </div>
                  <div className="form-confirm-actions">
                    <Button variant="ghost" size="sm" type="button" onClick={() => setConfirmNoteDelete(false)}>
                      Keep
                    </Button>
                    <Button variant="danger" size="sm" type="button" onClick={deleteCurrentNote}>
                      Delete note
                    </Button>
                  </div>
                </div>
              )}
            </section>
          ) : hasNote ? (
            <section
              className={cn('day-note', pasteTarget === 'note' && 'is-paste-target')}
              onClick={() => setPasteTarget('note')}
            >
              <div className="day-note-head">
                <span><PenLine size={12} /> Session note</span>
                <div className="day-note-actions">
                  {note?.seeded && <Badge tone="violet">Sample</Badge>}
                  {note?.updatedAt && <time>{noteSavedLabel(note.updatedAt)}</time>}
                  <button
                    type="button"
                    className="day-attach-btn-compact"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach chart screenshot (or press ⌘V)"
                  >
                    <ImagePlus size={12} />
                    <span>Attach</span>
                  </button>
                  <button type="button" onClick={startEdit}>Edit</button>
                  <button className="is-danger" type="button" onClick={() => setConfirmNoteDelete(true)}>Delete</button>
                </div>
              </div>

              {note?.text && <p className="day-note-text">{note.text}</p>}

              {/* Attached Chart Screenshots Gallery */}
              {imagesLoading ? (
                <div className="day-note-images-loading">Loading session screenshots…</div>
              ) : (
                images.length > 0 && (
                  <div className="day-note-images">
                    {images.map((img, idx) => (
                      <div key={idx} className="day-note-img-thumb" onClick={() => setZoomImage(img)}>
                        <img src={img} alt={`Chart screenshot ${idx + 1}`} />
                        <div className="day-note-img-overlay">
                          <span className="day-note-img-zoom" title="View full size">
                            <Maximize2 size={12} />
                          </span>
                          <button
                            type="button"
                            className="day-note-img-remove"
                            title="Remove screenshot"
                            onClick={(e) => {
                              e.stopPropagation()
                              removeImage(idx)
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {confirmNoteDelete && (
                <div className="form-confirm compact">
                  <div className="form-confirm-icon"><Trash2 size={14} /></div>
                  <div>
                    <b>Delete this note?</b>
                    <span>The notes and attached screenshots for this session will be removed.</span>
                  </div>
                  <div className="form-confirm-actions">
                    <Button variant="ghost" size="sm" type="button" onClick={() => setConfirmNoteDelete(false)}>
                      Keep
                    </Button>
                    <Button variant="danger" size="sm" type="button" onClick={deleteCurrentNote}>
                      Delete note
                    </Button>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <div
              className="day-note-empty-card"
              role="button"
              tabIndex={0}
              onClick={startEdit}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  startEdit()
                }
              }}
            >
              <div className="day-note-empty-left">
                <span className="day-note-empty-icon"><PenLine size={15} /></span>
                <div>
                  <b>Add session note &amp; chart screenshots</b>
                  <p>Review how you executed against your plan, mistakes made and lessons. Paste charts with ⌘V / Ctrl+V.</p>
                </div>
              </div>
              <div className="day-note-empty-right">
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  className="whitespace-nowrap"
                  iconLeft={<Plus size={12} />}
                  onClick={(e) => {
                    e.stopPropagation()
                    startEdit()
                  }}
                >
                  Write note
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  className="whitespace-nowrap"
                  iconLeft={<ImagePlus size={12} />}
                  title="Attach chart screenshot"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPasteTarget('note')
                    fileInputRef.current?.click()
                  }}
                >
                  Attach chart
                </Button>
              </div>
            </div>
          )}

          {/* Performance Overview: Intraday Curve & 2x4 Stats Grid */}
          {dayTrades.length > 0 && (
            <div className="dm-overview">
              <section className="day-curve">
                <div className="day-section-head">
                  <span>Intraday cumulative P&amp;L</span>
                  <span className={cn('num', stats.net >= 0 ? 'is-pos' : 'is-neg')}>
                    {signedMoney(stats.net)}
                  </span>
                </div>
                <IntradayCurve
                  points={intraday}
                  height={168}
                  highlightTradeId={hoverTradeId}
                  onHoverTrade={setHoverTradeId}
                />
              </section>

              <section className="dm-stats">
                {statRows.map((row) => (
                  <div className="dm-stat" key={row.label}>
                    <span>{row.label}</span>
                    <b className={cn('num', row.tone)}>{row.value}</b>
                  </div>
                ))}
              </section>
            </div>
          )}

          {/* Trades Table */}
          {dayTrades.length ? (
            <div className="table-wrap day-table-wrap">
              <table className="data-table day-table">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Side</th>
                    <th className="r">Entry</th>
                    <th className="r">Stop loss</th>
                    <th className="r">Take profit</th>
                    <th className="r">P&amp;L</th>
                    <th className="r"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {dayTrades.map((trade) => {
                    const isHovered = hoverTradeId === trade.id
                    return (
                      <tr
                        key={trade.id}
                        className={cn('day-table-row', isHovered && 'is-active-hover')}
                        onMouseEnter={() => setHoverTradeId(trade.id)}
                        onMouseLeave={() => setHoverTradeId(null)}
                        onClick={() => editTrade(trade.id)}
                        title={`Click to edit ${trade.ticker} trade`}
                      >
                        <td>
                          <b className="t-sym">{trade.ticker}</b>
                          {trade.playbook && trade.playbook !== '—' && (
                            <small>{trade.playbook}</small>
                          )}
                        </td>
                        <td>{trade.side === 'LONG' ? 'BUY' : 'SELL'}</td>
                        <td className="r num">{formatPrice(trade.entry)}</td>
                        <td className="r num is-stop">{trade.stopLoss ? formatPrice(trade.stopLoss) : '0'}</td>
                        <td className="r num is-target">{trade.takeProfit ? formatPrice(trade.takeProfit) : '0'}</td>
                        <td className={cn('r num entry-pnl', trade.pnl > 0 && 'is-pos', trade.pnl < 0 && 'is-neg')}>
                          <b>{signedMoney(trade.pnl)}</b>
                        </td>
                        <td className="r day-table-action-cell">
                          <button
                            type="button"
                            className="day-trade-delete-btn"
                            title={`Delete ${trade.ticker} trade`}
                            aria-label={`Delete ${trade.ticker} trade`}
                            onClick={(event) => handleDeleteSingleTrade(event, trade.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="day-empty">
              <span className="day-empty-icon"><Sparkles size={19} /></span>
              <div>
                <b>No trades on this day</b>
                <p>Attach your pre-trade plan above before entering a trade, or capture session lessons.</p>
              </div>
            </div>
          )}

          {/* Modal Footer */}
          <div className="day-foot">
            <span>
              {stats.count > 0 ? (
                <>
                  {stats.greenDays ? <TrendingUp size={12} className="is-pos" /> : <TrendingDown size={12} className="is-neg" />}
                  {' '}Times shown in your local timezone · P&amp;L is net of fees.
                </>
              ) : (
                'A clear plan before the bell keeps execution disciplined.'
              )}
            </span>
            <Button variant="ghost" size="sm" type="button" onClick={closeDayReview}>
              Close review
            </Button>
          </div>
        </div>
      </Modal>

      {/* Lightbox / Zoom View for Chart Screenshots */}
      {zoomImage && (
        <div className="day-img-lightbox" onClick={() => setZoomImage(null)}>
          <div className="day-img-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={zoomImage} alt="Chart execution screenshot" className="day-img-lightbox-img" />
            <div className="day-img-lightbox-bar">
              <span>Chart screenshot preview</span>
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
    </>
  )
}
