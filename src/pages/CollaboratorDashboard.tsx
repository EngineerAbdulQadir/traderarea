import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react'

import logoDark from '../../assets/logodark.png'
import logoLight from '../../assets/logolight.png'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { useTheme } from '@/hooks/useTheme'
import { useApp } from '@/store/AppStore'
import {
  buildCollaboratorWaitlistPath,
  buildCollaboratorWaitlistUrl,
  fetchCollaboratorDashboard,
  loadCollaborators,
  resolveCollaboratorDisplayName,
  subscribeCollaboratorUpdates,
  type CollaboratorDashboardPayload,
} from '@/lib/collaborators'

type DateFilter = 'all' | '7d' | 'today'

function csvCell(value: string): string {
  const escaped = value.replace(/"/g, '""')
  return `"${escaped}"`
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—'
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return '—'
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatShortDay(date: Date): string {
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function CollaboratorDashboardPage() {
  const { isDark } = useTheme()
  const navigate = useNavigate()
  const { showToast } = useApp()
  const [searchParams] = useSearchParams()

  const rawCollaborator =
    searchParams.get('collaborators') ?? searchParams.get('collaborator')
  const keyParam = searchParams.get('key')

  const fallbackName = useMemo(
    () => resolveCollaboratorDisplayName(rawCollaborator, loadCollaborators()),
    [rawCollaborator],
  )

  const [payload, setPayload] = useState<CollaboratorDashboardPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [dateFilter, setDateFilter] = useState<DateFilter>('all')
  const [copiedWaitlist, setCopiedWaitlist] = useState(false)

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await fetchCollaboratorDashboard({
        collaboratorParam: rawCollaborator,
        key: keyParam,
      })
      setPayload(data)
    } catch (err) {
      setPayload(null)
      setError(
        err instanceof Error ? err.message : 'Unable to load collaborator dashboard.',
      )
    } finally {
      setLoading(false)
    }
  }, [rawCollaborator, keyParam])

  useEffect(() => {
    void loadDashboard()
  }, [loadDashboard])

  useEffect(() => {
    return subscribeCollaboratorUpdates(() => {
      void loadDashboard()
    })
  }, [loadDashboard])

  const partnerName = payload?.collaborator.name ?? fallbackName ?? 'Partner'
  const partnerSlug = payload?.collaborator.slug ?? (rawCollaborator?.trim() || '')
  const partnerHandle = payload?.collaborator.handle
  const waitlistPath = partnerSlug ? buildCollaboratorWaitlistPath(partnerSlug) : '/collaborators'
  const waitlistUrl = partnerSlug
    ? buildCollaboratorWaitlistUrl(partnerSlug)
    : typeof window !== 'undefined'
      ? `${window.location.origin}/collaborators`
      : '/collaborators'

  useEffect(() => {
    const prevTitle = document.title
    document.title = `Traders Area × ${partnerName} — Partner Dashboard`
    return () => {
      document.title = prevTitle
    }
  }, [partnerName])

  const signups = payload?.signups ?? []

  const metrics = useMemo(() => {
    const now = new Date()
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    let todayCount = 0
    let weekCount = 0

    for (const entry of signups) {
      const dt = new Date(entry.createdAt)
      if (Number.isNaN(dt.getTime())) continue
      if (isSameLocalDay(dt, now)) todayCount += 1
      if (dt >= sevenDaysAgo) weekCount += 1
    }

    return {
      total: signups.length,
      weekCount,
      todayCount,
      latest: signups[0]?.createdAt ? formatDateTime(signups[0].createdAt) : '—',
    }
  }, [signups])

  const dailySeries = useMemo(() => {
    const today = new Date()
    const days: { key: string; label: string; count: number }[] = []

    for (let offset = 13; offset >= 0; offset -= 1) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate(),
      ).padStart(2, '0')}`
      days.push({
        key,
        label: formatShortDay(d),
        count: 0,
      })
    }

    const indexByKey = new Map(days.map((d, i) => [d.key, i]))
    for (const entry of signups) {
      const dt = new Date(entry.createdAt)
      if (Number.isNaN(dt.getTime())) continue
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
        dt.getDate(),
      ).padStart(2, '0')}`
      const idx = indexByKey.get(key)
      if (idx !== undefined) {
        days[idx].count += 1
      }
    }

    const maxCount = Math.max(1, ...days.map((d) => d.count))
    return { days, maxCount }
  }, [signups])

  const filteredSignups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const now = new Date()
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

    return signups.filter((entry) => {
      if (q && !entry.email.toLowerCase().includes(q)) return false
      if (dateFilter !== 'all') {
        const dt = new Date(entry.createdAt)
        if (Number.isNaN(dt.getTime())) return false
        if (dateFilter === 'today' && !isSameLocalDay(dt, now)) return false
        if (dateFilter === '7d' && dt < sevenDaysAgo) return false
      }
      return true
    })
  }, [signups, search, dateFilter])

  const handleCopyWaitlistLink = async () => {
    try {
      await navigator.clipboard.writeText(waitlistUrl)
      setCopiedWaitlist(true)
      showToast('Waitlist link copied', waitlistUrl, 'success')
      window.setTimeout(() => setCopiedWaitlist(false), 2000)
    } catch {
      showToast('Copy failed', 'Unable to copy link to clipboard.', 'error')
    }
  }

  const handleExportCsv = () => {
    if (!filteredSignups.length) return
    const lines = [
      ['Email', 'Collaborator', 'Referral Link', 'Joined At'].map(csvCell).join(','),
      ...filteredSignups.map((entry) =>
        [entry.email, entry.collaboratorName, entry.referralPath, entry.createdAt]
          .map(csvCell)
          .join(','),
      ),
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${(partnerSlug || 'partner').toLowerCase()}-waitlist-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    showToast(
      'Waitlist exported',
      `${filteredSignups.length} referrals downloaded as CSV.`,
      'success',
    )
  }

  return (
    <div className="cdb-shell">
      <header className="cdb-topbar">
        <div className="cdb-topbar-inner">
          <div className="cwl-topbar-cobrand">
            <Link
              to={waitlistPath}
              className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:rounded-md"
              aria-label={`Traders Area × ${partnerName}`}
            >
              <img
                className="h-10 w-auto block select-none"
                src={isDark ? logoDark : logoLight}
                alt="Traders Area"
                draggable={false}
              />
            </Link>

            {partnerName && (
              <>
                <span className="cwl-topbar-sep" aria-hidden="true" />
                <div className="cwl-topbar-plate" aria-label={`Traders Area × ${partnerName}`}>
                  <span className="cwl-topbar-x" aria-hidden="true">
                    ×
                  </span>
                  <span className="cwl-topbar-partner">{partnerName}</span>
                </div>
              </>
            )}
          </div>

          <div className="cdb-topbar-actions">
            {!error && partnerSlug && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate(waitlistPath)}
              >
                <ExternalLink size={14} />
                <span>Open Waitlist</span>
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={() => void loadDashboard()}
            >
              <RefreshCw size={14} />
              <span>Refresh</span>
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="cdb-main">
        {error ? (
          <section className="cdb-error-panel" role="alert">
            <div className="cdb-error-icon" aria-hidden="true">
              <AlertCircle size={20} />
            </div>
            <div className="cdb-error-copy">
              <h1>Partner dashboard unavailable</h1>
              <p>{error}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void loadDashboard()}>
              <RefreshCw size={14} />
              <span>Retry</span>
            </Button>
          </section>
        ) : (
          <div className="cdb-stack">
            {/* Title + Subtitle */}
            <div className="cdb-head">
              <div className="cdb-head-copy">
                <span className="page-kicker">Partner Waitlist Tracker</span>
                <h1 className="cdb-title">People joined under your link</h1>
                <p className="cdb-subtitle">
                  Track every trader who joined the Traders Area waitlist via{' '}
                  <span className="cdb-mono">{waitlistPath}</span>
                  {partnerHandle ? (
                    <>
                      {' '}
                      <span aria-hidden="true">·</span> <span>{partnerHandle}</span>
                    </>
                  ) : null}
                </p>
              </div>
            </div>

            {/* Shareable Waitlist Link Strip */}
            <section className="cdb-link-bar" aria-label="Your tracked waitlist link">
              <div className="cdb-link-meta">
                <Link2 size={15} className="cdb-link-icon" aria-hidden="true" />
                <span className="cdb-link-label">Your Waitlist Link</span>
                <span className="cdb-link-url">{waitlistUrl}</span>
              </div>
              <div className="cdb-link-actions">
                <Button variant="secondary" size="sm" onClick={handleCopyWaitlistLink}>
                  {copiedWaitlist ? (
                    <>
                      <Check size={13} />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={13} />
                      <span>Copy Link</span>
                    </>
                  )}
                </Button>
                <Button variant="primary" size="sm" onClick={() => navigate(waitlistPath)}>
                  <ExternalLink size={13} />
                  <span>Preview Page</span>
                </Button>
              </div>
            </section>

            {/* 4-Cell KPI Strip */}
            <section className="admin-kpi-strip" aria-label="Waitlist performance metrics">
              <div className="admin-kpi-cell">
                <span className="admin-kpi-label">Total Joined</span>
                <span className="admin-kpi-value num">{metrics.total}</span>
                <span className="admin-kpi-meta">All-time referrals under your link</span>
              </div>
              <div className="admin-kpi-cell">
                <span className="admin-kpi-label">Last 7 Days</span>
                <span className="admin-kpi-value is-pos num">{metrics.weekCount}</span>
                <span className="admin-kpi-meta">Rolling 7-day signups</span>
              </div>
              <div className="admin-kpi-cell">
                <span className="admin-kpi-label">Joined Today</span>
                <span className="admin-kpi-value num">{metrics.todayCount}</span>
                <span className="admin-kpi-meta">Registered today</span>
              </div>
              <div className="admin-kpi-cell">
                <span className="admin-kpi-label">Latest Signup</span>
                <span className="admin-kpi-value num" style={{ fontSize: 15 }}>
                  {metrics.latest}
                </span>
                <span className="admin-kpi-meta">Most recent registration</span>
              </div>
            </section>

            {/* 14-Day Activity Chart */}
            <section className="cdb-chart-panel" aria-label="14-day signup velocity">
              <div className="cdb-chart-head">
                <div>
                  <h2>14-Day Signup Activity</h2>
                  <p>Daily waitlist registrations attributed to your collaborator link.</p>
                </div>
                <span className="cdb-chart-total num">
                  {dailySeries.days.reduce((sum, day) => sum + day.count, 0)} in last 14 days
                </span>
              </div>

              <div className="cdb-chart-bars" role="img" aria-label="Daily signups over the past 14 days">
                {dailySeries.days.map((day) => {
                  const pct = day.count === 0 ? 4 : Math.max(10, Math.round((day.count / dailySeries.maxCount) * 100))
                  return (
                    <div
                      key={day.key}
                      className="cdb-chart-col"
                      title={`${day.label}: ${day.count} signup${day.count === 1 ? '' : 's'}`}
                    >
                      <span className="cdb-chart-count num">
                        {day.count > 0 ? day.count : ''}
                      </span>
                      <div className="cdb-chart-track">
                        <div
                          className={`cdb-chart-fill ${day.count > 0 ? 'has-value' : ''}`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="cdb-chart-day">{day.label}</span>
                    </div>
                  )
                })}
              </div>
            </section>

            {/* Signups Directory Table */}
            <section className="admin-surface" aria-label="People joined under your link">
              <div className="admin-toolbar">
                <div className="cdb-toolbar-left">
                  <label className="admin-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search joined emails…"
                      aria-label="Search joined emails"
                    />
                  </label>

                  <div className="cdb-filter-group" role="tablist" aria-label="Time filter">
                    {(
                      [
                        { id: 'all', label: 'All Time' },
                        { id: '7d', label: '7 Days' },
                        { id: 'today', label: 'Today' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={dateFilter === item.id}
                        onClick={() => setDateFilter(item.id)}
                        className={`cdb-filter-btn ${dateFilter === item.id ? 'is-active' : ''}`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="admin-toolbar-right">
                  <span className="admin-toolbar-meta num">
                    {filteredSignups.length} of {signups.length}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={filteredSignups.length === 0}
                    onClick={handleExportCsv}
                  >
                    <Download size={14} />
                    <span>Export CSV</span>
                  </Button>
                </div>
              </div>

              {loading && !payload ? (
                <div className="cdb-skeleton-list" aria-label="Loading waitlist entries">
                  {[0, 1, 2, 3].map((idx) => (
                    <div key={idx} className="cdb-skeleton-row" />
                  ))}
                </div>
              ) : filteredSignups.length === 0 ? (
                <EmptyState
                  icon={<Users size={20} />}
                  title={
                    signups.length === 0
                      ? 'No signups under your link yet'
                      : 'No matching waitlist emails'
                  }
                  description={
                    signups.length === 0
                      ? `Share ${waitlistPath} with your audience. Every trader who registers there appears here immediately.`
                      : 'Try clearing your search or switching the date filter.'
                  }
                  actions={
                    signups.length === 0 ? (
                      <Button variant="primary" size="sm" onClick={handleCopyWaitlistLink}>
                        <Copy size={13} />
                        <span>Copy Waitlist Link</span>
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th style={{ width: 56 }}>#</th>
                        <th>Email</th>
                        <th>Joined Under Link</th>
                        <th className="text-right">Joined At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSignups.map((entry, idx) => (
                        <tr key={entry.id}>
                          <td className="num text-[var(--faint)]">
                            {String(filteredSignups.length - idx).padStart(2, '0')}
                          </td>
                          <td className="admin-mono">{entry.email}</td>
                          <td className="admin-mono text-[var(--muted)]">{entry.referralPath}</td>
                          <td className="text-right num">{formatDateTime(entry.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      <footer className="cdb-footer">
        <span>© 2026 Traders Area</span>
      </footer>
    </div>
  )
}
