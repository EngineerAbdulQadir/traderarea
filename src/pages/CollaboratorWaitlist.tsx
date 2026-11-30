import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  Mail,
} from 'lucide-react'

import logoDark from '../../assets/logodark.png'
import logoLight from '../../assets/logolight.png'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { useTheme } from '@/hooks/useTheme'
import {
  loadCollaborators,
  resolveCollaboratorDisplayName,
  resolveCollaboratorRemoteName,
  submitCollaboratorWaitlist,
} from '@/lib/collaborators'

type Status = 'idle' | 'loading' | 'success' | 'error'
type HorizonRange = '30d' | '90d'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EASE: [number, number, number, number] = [0.16, 1, 0.3, 1]

const HORIZON_DATA: Record<
  HorizonRange,
  {
    netLabel: string
    path: string
    areaPath: string
    endY: number
    executions: { pair: string; session: string; side: 'LONG' | 'SHORT'; r: string; net: string }[]
    metrics: { pf: string; winRate: string; sharpe: string; expectancy: string }
  }
> = {
  '30d': {
    netLabel: '+$9,420 · +7.8R',
    path: 'M0 84 L40 76 L80 80 L120 62 L160 66 L200 48 L240 53 L280 34 L320 38 L360 22',
    areaPath:
      'M0 84 L40 76 L80 80 L120 62 L160 66 L200 48 L240 53 L280 34 L320 38 L360 22 L360 104 L0 104 Z',
    endY: 22,
    executions: [
      { pair: 'NAS100', session: 'NY', side: 'LONG', r: '+2.1R', net: '+$1,680' },
      { pair: 'EURUSD', session: 'LDN', side: 'SHORT', r: '+1.6R', net: '+$1,280' },
      { pair: 'XAUUSD', session: 'NY', side: 'LONG', r: '+2.4R', net: '+$1,920' },
      { pair: 'NQ1!', session: 'NY', side: 'LONG', r: '+1.7R', net: '+$1,360' },
    ],
    metrics: { pf: '2.31', winRate: '61.8%', sharpe: '1.94', expectancy: '+0.74R' },
  },
  '90d': {
    netLabel: '+$24,840 · +18.4R',
    path: 'M0 88 L32 84 L64 72 L96 77 L132 58 L164 63 L198 44 L234 48 L272 28 L312 32 L360 12',
    areaPath:
      'M0 88 L32 84 L64 72 L96 77 L132 58 L164 63 L198 44 L234 48 L272 28 L312 32 L360 12 L360 104 L0 104 Z',
    endY: 12,
    executions: [
      { pair: 'NAS100', session: 'NY', side: 'LONG', r: '+2.4R', net: '+$1,920' },
      { pair: 'EURUSD', session: 'LDN', side: 'LONG', r: '+1.8R', net: '+$1,440' },
      { pair: 'XAUUSD', session: 'NY', side: 'SHORT', r: '+3.1R', net: '+$2,480' },
      { pair: 'ES1!', session: 'NY', side: 'LONG', r: '+2.0R', net: '+$1,600' },
    ],
    metrics: { pf: '2.48', winRate: '63.4%', sharpe: '2.18', expectancy: '+0.84R' },
  },
}

export function CollaboratorWaitlistPage() {
  const { isDark } = useTheme()
  const [searchParams] = useSearchParams()

  const rawCollaborator =
    searchParams.get('collaborators') ?? searchParams.get('collaborator')
  const fallbackCollaboratorName = useMemo(
    () => resolveCollaboratorDisplayName(rawCollaborator, loadCollaborators()),
    [rawCollaborator],
  )
  const [remoteCollaboratorName, setRemoteCollaboratorName] = useState<string | null>(null)
  const collaboratorName = remoteCollaboratorName ?? fallbackCollaboratorName

  useEffect(() => {
    let active = true
    setRemoteCollaboratorName(null)
    if (!rawCollaborator) return () => { active = false }

    void resolveCollaboratorRemoteName(rawCollaborator).then((resolved) => {
      if (active && resolved) {
        setRemoteCollaboratorName(resolved)
      }
    })

    return () => {
      active = false
    }
  }, [rawCollaborator])

  useEffect(() => {
    const previousTitle = document.title
    document.title = collaboratorName
      ? `Traders Area × ${collaboratorName} — Waitlist`
      : 'Traders Area — Partner Waitlist'
    return () => {
      document.title = previousTitle
    }
  }, [collaboratorName])

  const [email, setEmail] = useState('')
  const [submittedEmail, setSubmittedEmail] = useState('')
  const [status, setStatus] = useState<Status>('idle')
  const [message, setMessage] = useState('')
  const [range, setRange] = useState<HorizonRange>('90d')

  const horizon = HORIZON_DATA[range]
  const coBrandLabel = collaboratorName ? `Traders Area × ${collaboratorName}` : null

  const submitWaitlist = async (event: FormEvent) => {
    event.preventDefault()
    const value = email.trim().toLowerCase()

    if (!value || !EMAIL_PATTERN.test(value)) {
      setStatus('error')
      setMessage('Enter a valid email address to continue.')
      return
    }

    setStatus('loading')
    setMessage('')

    try {
      await submitCollaboratorWaitlist({
        email: value,
        collaboratorParam: rawCollaborator,
      })
      setSubmittedEmail(value)
      setStatus('success')
    } catch (error) {
      setStatus('error')
      setMessage(
        error instanceof Error ? error.message : 'Something went wrong. Please try again.',
      )
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-dvh flex flex-col bg-[var(--bg)] text-[var(--text)] font-[DM_Sans,var(--font-sans)] overflow-x-hidden selection:bg-[var(--selection-bg)]">
        {/* Architectural trading coordinate grid + soft overhead spotlight */}
        <div
          aria-hidden="true"
          className="fixed inset-0 z-0 pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(rgb(var(--overlay-rgb) / 0.038) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--overlay-rgb) / 0.038) 1px, transparent 1px)',
            backgroundSize: '56px 56px',
            maskImage: 'radial-gradient(88% 70% at 50% 18%, #000 10%, transparent 84%)',
            WebkitMaskImage: 'radial-gradient(88% 70% at 50% 18%, #000 10%, transparent 84%)',
          }}
        />
        <div
          aria-hidden="true"
          className="fixed inset-0 z-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(820px 400px at 50% -8%, rgb(var(--accent-rgb) / 0.16), transparent 68%), radial-gradient(660px 340px at 50% 62%, rgb(var(--info-rgb) / 0.065), transparent 72%)',
          }}
        />

        {/* Minimal Topbar */}
        <header className="relative z-20 mx-auto flex w-full max-w-[1160px] items-center justify-between gap-8 px-6 py-5">
          <div className="cwl-topbar-cobrand">
            <Link
              to={
                rawCollaborator
                  ? `/collaborators?collaborators=${encodeURIComponent(rawCollaborator)}`
                  : '/collaborators'
              }
              className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:rounded-md"
              aria-label={coBrandLabel ?? 'Traders Area'}
            >
              <img
                className="h-11 w-auto block select-none"
                src={isDark ? logoDark : logoLight}
                alt="Traders Area"
                draggable={false}
              />
            </Link>

            {collaboratorName && (
              <>
                <span className="cwl-topbar-sep" aria-hidden="true" />
                <div className="cwl-topbar-plate" aria-label={`Traders Area × ${collaboratorName}`}>
                  <span className="cwl-topbar-x" aria-hidden="true">
                    ×
                  </span>
                  <span className="cwl-topbar-partner">{collaboratorName}</span>
                </div>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <ThemeToggle />
          </div>
        </header>

        {/* Centered Editorial + Trading Telemetry Stage */}
        <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 pt-4 pb-10">
          <div className="w-full max-w-[960px] flex flex-col items-center text-center">
            {/* Quiet Fintech Eyebrow */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="flex items-center gap-3 mb-5 text-[11px] font-['JetBrains_Mono',monospace] uppercase tracking-[0.18em] text-[var(--accent-dim)]"
            >
              <span
                className="hidden sm:inline-block w-7 h-px bg-[var(--line-strong)]"
                aria-hidden="true"
              />
              <span>Partner Cohort · Waitlist</span>
              <span
                className="hidden sm:inline-block w-7 h-px bg-[var(--line-strong)]"
                aria-hidden="true"
              />
            </motion.div>

            {/* Classy Display Headline */}
            <motion.h1
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.44, delay: 0.04, ease: EASE }}
              className="font-['Plus_Jakarta_Sans',var(--font-sans)] text-[clamp(2.4rem,4.8vw,4rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[var(--text)] max-w-[17ch]"
              style={{ textWrap: 'balance' }}
            >
              A sharper journal for disciplined traders.
            </motion.h1>

            {/* Sleek Precision Waitlist Bar */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.46, delay: 0.1, ease: EASE }}
              className="mt-8 w-full max-w-[520px]"
            >
              <AnimatePresence mode="wait">
                {status === 'success' ? (
                  <motion.div
                    key="success"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.22, ease: EASE }}
                    role="status"
                    aria-live="polite"
                    className="relative rounded-[14px] border border-[var(--line-strong)] bg-[var(--panel)] px-5 py-4 text-left shadow-[var(--shadow-pop)]"
                  >
                    <div
                      aria-hidden="true"
                      className="absolute top-0 inset-x-0 h-px"
                      style={{
                        background:
                          'linear-gradient(90deg, transparent 10%, rgb(var(--pos-rgb) / 0.72) 50%, transparent 90%)',
                      }}
                    />

                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <span
                          aria-hidden="true"
                          className="mt-0.5 grid place-items-center w-8 h-8 rounded-[9px] border border-[var(--pos-border)] bg-[var(--pos-soft)] text-[var(--pos-text)] shrink-0"
                        >
                          <Check size={15} strokeWidth={2.4} />
                        </span>
                        <div>
                          <p className="font-['Plus_Jakarta_Sans',var(--font-sans)] text-[15px] font-semibold text-[var(--text)]">
                            You&apos;re on the waitlist
                          </p>
                          <p className="mt-0.5 text-[13px] text-[var(--muted)]">
                            Reserved for{' '}
                            <span className="font-['JetBrains_Mono',monospace] text-[var(--text)]">
                              {submittedEmail}
                            </span>
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setStatus('idle')
                          setEmail('')
                          setMessage('')
                        }}
                        className="text-[12px] font-medium text-[var(--muted)] hover:text-[var(--text)] underline underline-offset-4 decoration-[var(--line-strong)] whitespace-nowrap shrink-0 mt-1"
                      >
                        Change
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.form
                    key="form"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    onSubmit={submitWaitlist}
                    noValidate
                    className="w-full"
                  >
                    <div className="cwl-bar">
                      <label className="cwl-input-wrap">
                        <span className="sr-only">Email address</span>
                        <Mail
                          size={15}
                          aria-hidden="true"
                          className="cwl-input-icon"
                        />
                        <input
                          type="email"
                          name="email"
                          placeholder="Enter your email address"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value)
                            if (status === 'error') {
                              setStatus('idle')
                              setMessage('')
                            }
                          }}
                          disabled={status === 'loading'}
                          required
                          className="cwl-input"
                        />
                      </label>

                      <button
                        type="submit"
                        disabled={status === 'loading'}
                        className="cwl-submit"
                      >
                        {status === 'loading' ? (
                          <>
                            <Loader2 size={15} className="wl-spin" aria-hidden="true" />
                            <span>Joining</span>
                          </>
                        ) : (
                          <>
                            <span>Join Waitlist</span>
                            <ArrowRight size={15} aria-hidden="true" />
                          </>
                        )}
                      </button>
                    </div>

                    <p className="cwl-note">
                      Partner Waitlist · Priority Queue
                    </p>
                  </motion.form>
                )}
              </AnimatePresence>

              {status === 'error' && message && (
                <p role="alert" className="cwl-error">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>{message}</span>
                </p>
              )}
            </motion.div>

            {/* Interactive Trading Telemetry Terminal Preview */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.16, ease: EASE }}
              className="relative mt-11 w-full rounded-[16px] border border-[var(--line-strong)] bg-[var(--panel)]/94 shadow-[var(--shadow-pop)] overflow-hidden text-left"
              style={{
                boxShadow: 'inset 0 1px 0 rgb(var(--overlay-rgb) / 0.07), var(--shadow-pop)',
                maskImage: 'linear-gradient(to bottom, #000 74%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to bottom, #000 74%, transparent 100%)',
              }}
            >
              {/* Top specular hairline */}
              <div
                aria-hidden="true"
                className="h-px w-full"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 5%, rgb(var(--accent-rgb) / 0.65) 50%, transparent 95%)',
                }}
              />

              {/* Terminal Header Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[var(--line)] bg-[var(--panel-2)]/70">
                <div className="flex items-center gap-2.5 text-[11.5px] font-['JetBrains_Mono',monospace] text-[var(--faint)]">
                  <span className="text-[var(--text-2)] font-medium">Execution Terminal</span>
                  <span aria-hidden="true">·</span>
                  <span>Account #04</span>
                </div>

                <div className="flex items-center gap-2">
                  {/* Horizon Switch: 30D vs 90D */}
                  <div
                    role="tablist"
                    aria-label="Preview horizon"
                    className="inline-flex items-center gap-0.5 p-0.5 rounded-[8px] border border-[var(--line)] bg-[var(--bg-soft)]"
                  >
                    {(['30d', '90d'] as const).map((key) => {
                      const active = range === key
                      return (
                        <button
                          key={key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setRange(key)}
                          className={`cwl-seg-btn uppercase ${active ? 'is-active' : ''}`}
                        >
                          {key}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-[var(--line)]">
                {/* Panel 1: Equity Curve */}
                <div className="md:col-span-5 p-5">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-medium text-[var(--muted)]">Net Equity Curve</span>
                    <span className="font-['JetBrains_Mono',monospace] tabular-nums text-[var(--pos-text)]">
                      {horizon.netLabel}
                    </span>
                  </div>

                  <div className="mt-4 h-[112px] w-full">
                    <AnimatePresence mode="wait">
                      <motion.svg
                        key={`eq-${range}`}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.18 }}
                        viewBox="0 0 360 104"
                        className="w-full h-full overflow-visible"
                        role="img"
                        aria-label="Illustrative equity growth curve"
                      >
                        <defs>
                          <linearGradient id="finHorizonFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--chart-line)" stopOpacity="0.26" />
                            <stop offset="100%" stopColor="var(--chart-line)" stopOpacity="0.0" />
                          </linearGradient>
                        </defs>
                        {[24, 56, 88].map((y) => (
                          <line
                            key={y}
                            x1="0"
                            y1={y}
                            x2="360"
                            y2={y}
                            stroke="var(--chart-grid)"
                            strokeDasharray="3 4"
                          />
                        ))}
                        <path d={horizon.areaPath} fill="url(#finHorizonFill)" />
                        <motion.path
                          d={horizon.path}
                          fill="none"
                          stroke="var(--chart-line)"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          initial={{ pathLength: 0.25, opacity: 0.45 }}
                          animate={{ pathLength: 1, opacity: 1 }}
                          transition={{ duration: 0.65, ease: EASE }}
                        />
                        <circle cx="360" cy={horizon.endY} r="3.5" fill="var(--chart-line)" />
                      </motion.svg>
                    </AnimatePresence>
                  </div>
                </div>

                {/* Panel 2: Execution Ledger */}
                <div className="md:col-span-4 p-5">
                  <div className="flex items-center justify-between text-[11.5px] mb-3">
                    <span className="font-medium text-[var(--muted)]">Execution Ledger</span>
                    <span className="font-['JetBrains_Mono',monospace] text-[var(--faint)]">UTC</span>
                  </div>
                  <div className="divide-y divide-[var(--line-soft)] font-['JetBrains_Mono',monospace] text-[11.5px] tabular-nums">
                    {horizon.executions.map((row) => (
                      <div key={`${range}-${row.pair}`} className="py-1.5 flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[var(--text)] font-medium">{row.pair}</span>
                          <span className="text-[10px] text-[var(--faint)]">{row.session}</span>
                        </div>
                        <span
                          className={
                            row.side === 'LONG' ? 'text-[var(--pos-text)]' : 'text-[var(--neg-text)]'
                          }
                        >
                          {row.side}
                        </span>
                        <span className="text-[var(--text-2)]">{row.r}</span>
                        <span className="text-[var(--pos-text)]">{row.net}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Panel 3: Risk & Edge Telemetry */}
                <div className="md:col-span-3 p-5 flex flex-col justify-between">
                  <div className="text-[11.5px] font-medium text-[var(--muted)]">
                    Edge Telemetry
                  </div>
                  <div className="mt-3 space-y-2 font-['JetBrains_Mono',monospace] tabular-nums">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-[var(--faint)]">Profit Factor</span>
                      <span className="text-[13.5px] font-semibold text-[var(--text)]">
                        {horizon.metrics.pf}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-[var(--faint)]">Win Rate</span>
                      <span className="text-[13.5px] font-semibold text-[var(--text)]">
                        {horizon.metrics.winRate}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-[var(--faint)]">Sharpe</span>
                      <span className="text-[13.5px] font-semibold text-[var(--text)]">
                        {horizon.metrics.sharpe}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-[var(--faint)]">Expectancy</span>
                      <span className="text-[13.5px] font-semibold text-[var(--pos-text)]">
                        {horizon.metrics.expectancy}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </main>

        {/* Quiet Footer */}
        <footer className="relative z-10 mx-auto flex w-full max-w-[1160px] items-center justify-center px-6 py-5 text-[12px] text-[var(--faint)]">
          <span>© 2026 Traders Area</span>
        </footer>
      </div>
    </MotionConfig>
  )
}
