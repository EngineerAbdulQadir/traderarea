import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  BarChart3,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
} from 'lucide-react'
import logoDark from '../../assets/logodark.png'
import logoLight from '../../assets/logolight.png'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { useTheme } from '@/hooks/useTheme'
import { useApp } from '@/store/AppStore'
import { useAuth } from '@/store/AuthProvider'
import { hasDevOwnerSession, isAuthorizedOwner } from '@/lib/access'
import { isFirebaseConfigured } from '@/lib/firebase'
import { listWaitlistEntries, type WaitlistEntry } from '@/lib/cloud'
import {
  buildCollaboratorDashboardPath,
  buildCollaboratorDashboardUrl,
  buildCollaboratorSlug,
  buildCollaboratorWaitlistPath,
  buildCollaboratorWaitlistUrl,
  createCollaboratorRemote,
  deleteCollaboratorRemote,
  fetchCollaboratorsDirectory,
  loadCollaborators,
  subscribeCollaboratorUpdates,
  subscribeOwnerCollaboratorSignups,
  type CollaboratorRecord,
} from '@/lib/collaborators'
import { cn } from '@/lib/cn'

type AdminSection = 'waitlist' | 'collaborators'

function formatDate(iso?: string | null): string {
  if (!iso) return '—'
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return '—'
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function csvCell(value: string): string {
  const escaped = value.replace(/"/g, '""')
  return `"${escaped}"`
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'TA'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function AdminDashboardPage() {
  const navigate = useNavigate()
  const { isDark } = useTheme()
  const { user } = useAuth()
  const { showToast } = useApp()

  const isAdmin = isAuthorizedOwner(user) || hasDevOwnerSession()

  const [activeSection, setActiveSection] = useState<AdminSection>('waitlist')

  // Waitlist directory state
  const [waitlistSearch, setWaitlistSearch] = useState('')
  const [waitlistEntries, setWaitlistEntries] = useState<WaitlistEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')

  // Collaborators directory state
  const [collaborators, setCollaborators] = useState<CollaboratorRecord[]>(() => loadCollaborators())
  const [signupCounts, setSignupCounts] = useState<Record<string, number>>({})
  const [collabLoading, setCollabLoading] = useState(false)
  const [collabSubmitting, setCollabSubmitting] = useState(false)
  const [collabName, setCollabName] = useState('')
  const [collabHandle, setCollabHandle] = useState('')
  const [collabError, setCollabError] = useState('')
  const [collabSearch, setCollabSearch] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [lastCreated, setLastCreated] = useState<CollaboratorRecord | null>(null)

  const loadWaitlist = useCallback(async () => {
    if (!isAdmin) return
    if (!isFirebaseConfigured) {
      setWaitlistEntries([])
      setLoadError('')
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      const data = await listWaitlistEntries()
      setWaitlistEntries(data)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load waitlist entries.')
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  const loadCollaboratorsDirectory = useCallback(async () => {
    if (!isAdmin) return
    setCollabLoading(true)
    try {
      const result = await fetchCollaboratorsDirectory()
      setCollaborators(result.collaborators)
      setSignupCounts(result.counts)
      setCollabError('')
    } catch (error) {
      setCollabError(
        error instanceof Error ? error.message : 'Could not load collaborators directory.',
      )
    } finally {
      setCollabLoading(false)
    }
  }, [isAdmin])

  useEffect(() => {
    void loadWaitlist()
    void loadCollaboratorsDirectory()
  }, [loadWaitlist, loadCollaboratorsDirectory])

  useEffect(() => {
    const unsubLocal = subscribeCollaboratorUpdates(() => {
      void loadCollaboratorsDirectory()
    })
    const unsubRemote = subscribeOwnerCollaboratorSignups(() => {
      void loadCollaboratorsDirectory()
    })
    return () => {
      unsubLocal()
      unsubRemote()
    }
  }, [loadCollaboratorsDirectory])

  const filteredWaitlist = useMemo(() => {
    const q = waitlistSearch.trim().toLowerCase()
    if (!q) return waitlistEntries
    return waitlistEntries.filter(
      (entry) =>
        entry.email.toLowerCase().includes(q) || (entry.source ?? '').toLowerCase().includes(q),
    )
  }, [waitlistEntries, waitlistSearch])

  const filteredCollaborators = useMemo(() => {
    const q = collabSearch.trim().toLowerCase()
    if (!q) return collaborators
    return collaborators.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.slug.toLowerCase().includes(q) ||
        (item.handle ?? '').toLowerCase().includes(q),
    )
  }, [collaborators, collabSearch])

  const totalPartnerSignups = useMemo(() => {
    return collaborators.reduce(
      (sum, item) => sum + (signupCounts[item.slug.toLowerCase()] ?? 0),
      0,
    )
  }, [collaborators, signupCounts])

  const previewSlug = useMemo(() => buildCollaboratorSlug(collabName), [collabName])

  if (!isAdmin) {
    return <Navigate to="/metrics" replace />
  }

  const handleExportWaitlist = () => {
    if (!filteredWaitlist.length) return
    const lines = [
      ['Email', 'Joined At', 'Source'].map(csvCell).join(','),
      ...filteredWaitlist.map((entry) =>
        [entry.email, entry.createdAt ?? '', entry.source ?? 'web'].map(csvCell).join(','),
      ),
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `traders-area-waitlist-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    showToast('Waitlist exported', `${filteredWaitlist.length} records downloaded as CSV.`, 'success')
  }

  const handleAddCollaborator = async (event: FormEvent) => {
    event.preventDefault()
    setCollabError('')
    setCollabSubmitting(true)
    try {
      const record = await createCollaboratorRemote(collabName, collabHandle, collaborators)
      const next = [record, ...collaborators.filter((item) => item.id !== record.id)]
      setCollaborators(next)
      setLastCreated(record)
      setCollabName('')
      setCollabHandle('')
      showToast(
        'Collaborator added',
        `Generated waitlist & tracker dashboard links for Traders Area × ${record.name}.`,
        'success',
      )
    } catch (error) {
      setCollabError(error instanceof Error ? error.message : 'Could not add collaborator.')
    } finally {
      setCollabSubmitting(false)
    }
  }

  const handleCopyUrl = async (copyId: string, label: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedKey(copyId)
      showToast(`${label} copied`, url, 'success')
      window.setTimeout(() => {
        setCopiedKey((current) => (current === copyId ? null : current))
      }, 2000)
    } catch {
      showToast('Copy failed', 'Unable to write link to clipboard.', 'error')
    }
  }

  const handleRemoveCollaborator = async (record: CollaboratorRecord) => {
    try {
      const next = await deleteCollaboratorRemote(record.id, collaborators)
      setCollaborators(next)
      if (lastCreated?.id === record.id) {
        setLastCreated(null)
      }
      showToast('Collaborator removed', `${record.name} was removed from this list.`, 'info')
    } catch (error) {
      showToast(
        'Remove failed',
        error instanceof Error ? error.message : 'Could not remove collaborator.',
        'error',
      )
    }
  }

  const handleExportCollaborators = () => {
    if (!filteredCollaborators.length) return
    const lines = [
      [
        'Collaborator',
        'Co-Brand',
        'Handle',
        'Signups',
        'Waitlist URL',
        'Dashboard URL',
        'Added At',
      ]
        .map(csvCell)
        .join(','),
      ...filteredCollaborators.map((item) =>
        [
          item.name,
          `Traders Area × ${item.name}`,
          item.handle ?? '',
          String(signupCounts[item.slug.toLowerCase()] ?? 0),
          buildCollaboratorWaitlistUrl(item.slug),
          buildCollaboratorDashboardUrl(item.slug, item.dashboardKey),
          item.createdAt,
        ]
          .map(csvCell)
          .join(','),
      ),
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `traders-area-collaborators-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    showToast(
      'Collaborators exported',
      `${filteredCollaborators.length} partner links downloaded as CSV.`,
      'success',
    )
  }

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <button
            type="button"
            className="admin-brand-btn"
            onClick={() => navigate('/metrics')}
            aria-label="Return to Traders Area workspace"
          >
            <img
              className="admin-logo"
              src={isDark ? logoDark : logoLight}
              alt="Traders Area"
              draggable={false}
            />
          </button>
          <span className="admin-topbar-divider" aria-hidden="true" />
          <span className="admin-topbar-label">Admin Console</span>
        </div>

        <div className="admin-topbar-right">
          <span
            className={cn('admin-sync-chip', isFirebaseConfigured ? 'is-live' : 'is-local')}
            title={
              isFirebaseConfigured
                ? `Connected to Firebase Firestore (${user?.email ?? 'Admin'})`
                : 'Previewing local device storage'
            }
          >
            <i aria-hidden="true" />
            <span>{isFirebaseConfigured ? 'Firestore Live' : 'Local Mode'}</span>
          </span>
          <Button variant="ghost" size="sm" onClick={() => navigate('/metrics')}>
            <ArrowLeft size={14} />
            <span>Back to app</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => navigate('/waitlist')}>
            <ExternalLink size={14} />
            <span>Waitlist</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={loading || collabLoading}
            onClick={() => {
              void loadWaitlist()
              void loadCollaboratorsDirectory()
            }}
          >
            <RefreshCw size={14} />
            <span>Refresh</span>
          </Button>
          <ThemeToggle />
        </div>
      </header>

      <div className="admin-workspace">
        <aside className="admin-rail" aria-label="Admin sections">
          <nav className="admin-rail-nav">
            <button
              type="button"
              className={cn('admin-rail-btn', activeSection === 'waitlist' && 'is-active')}
              onClick={() => setActiveSection('waitlist')}
            >
              <span className="admin-rail-left">
                <Users size={15} aria-hidden="true" />
                <span>Waitlist Signups</span>
              </span>
              <span className="admin-rail-count num">{waitlistEntries.length}</span>
            </button>

            <button
              type="button"
              className={cn('admin-rail-btn', activeSection === 'collaborators' && 'is-active')}
              onClick={() => setActiveSection('collaborators')}
            >
              <span className="admin-rail-left">
                <Link2 size={15} aria-hidden="true" />
                <span>Collaborators</span>
              </span>
              <span className="admin-rail-count num">{collaborators.length}</span>
            </button>
          </nav>

          <div className="admin-rail-policy">
            <span className="admin-rail-policy-kicker">Partner Attribution</span>
            <strong>Waitlist + Dashboard</strong>
            <span>
              Every partner gets a waitlist link and a private dashboard link to track signups.
            </span>
            <button
              type="button"
              className="admin-rail-policy-btn"
              onClick={() => navigate('/collaborators')}
            >
              <span>Preview default page</span>
              <ExternalLink size={12} aria-hidden="true" />
            </button>
          </div>
        </aside>

        <main className="admin-canvas">
          {loadError && (
            <div className="admin-alert" role="alert">
              <span>{loadError}</span>
              <Button variant="ghost" size="sm" onClick={loadWaitlist}>
                Retry
              </Button>
            </div>
          )}

          {activeSection === 'waitlist' ? (
            <div className="admin-section-stack">
              <div className="admin-head">
                <div className="admin-head-copy">
                  <span className="page-kicker">Directory</span>
                  <h1 className="page-title">Waitlist Signups</h1>
                  <p className="page-subtitle">
                    Search and export traders registered on the pre-launch waitlist.
                  </p>
                </div>
              </div>

              <section className="admin-surface" aria-label="Waitlist signups">
                <div className="admin-toolbar">
                  <label className="admin-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="search"
                      value={waitlistSearch}
                      onChange={(event) => setWaitlistSearch(event.target.value)}
                      placeholder="Search waitlist emails…"
                      aria-label="Search waitlist signups"
                    />
                  </label>

                  <div className="admin-toolbar-right">
                    <span className="admin-toolbar-meta num">
                      {filteredWaitlist.length} of {waitlistEntries.length}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={filteredWaitlist.length === 0}
                      onClick={handleExportWaitlist}
                    >
                      <Download size={14} />
                      <span>Export CSV</span>
                    </Button>
                  </div>
                </div>

                {loading && waitlistEntries.length === 0 ? (
                  <div className="admin-loading">Loading waitlist directory…</div>
                ) : filteredWaitlist.length === 0 ? (
                  <EmptyState
                    icon={<Users size={20} />}
                    title={
                      !isFirebaseConfigured
                        ? 'Waitlist directory requires Firebase'
                        : waitlistEntries.length === 0
                          ? 'No waitlist signups yet'
                          : 'No matching waitlist emails'
                    }
                    description={
                      !isFirebaseConfigured
                        ? 'Connect Firebase Firestore to inspect and export live waitlist registrations.'
                        : waitlistEntries.length === 0
                          ? 'New waitlist entries submitted on the landing page will list here.'
                          : 'Try adjusting your search query.'
                    }
                  />
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Email</th>
                          <th>Joined</th>
                          <th>Source</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredWaitlist.map((entry) => (
                          <tr key={entry.email}>
                            <td className="admin-mono">{entry.email}</td>
                            <td className="num">{formatDate(entry.createdAt)}</td>
                            <td>{entry.source ?? 'web'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : (
            <div className="admin-section-stack">
              <div className="admin-head">
                <div className="admin-head-copy">
                  <span className="page-kicker">Partners</span>
                  <h1 className="page-title">Collaborators</h1>
                  <p className="page-subtitle">
                    Add collaborators to generate both their co-branded waitlist link and a dedicated tracker dashboard link.
                  </p>
                </div>
              </div>

              <div className="admin-kpi-strip">
                <div className="admin-kpi-cell">
                  <span className="admin-kpi-label">Collaborators</span>
                  <span className="admin-kpi-value num">{collaborators.length}</span>
                  <span className="admin-kpi-meta">Active link profiles</span>
                </div>
                <div className="admin-kpi-cell">
                  <span className="admin-kpi-label">Partner Signups</span>
                  <span className="admin-kpi-value is-pos num">{totalPartnerSignups}</span>
                  <span className="admin-kpi-meta">Tracked across all links</span>
                </div>
                <div className="admin-kpi-cell">
                  <span className="admin-kpi-label">Waitlist Route</span>
                  <span className="admin-kpi-value admin-mono" style={{ fontSize: 15 }}>
                    ?collaborators=
                  </span>
                  <span className="admin-kpi-meta">Traders Area × Name</span>
                </div>
                <div className="admin-kpi-cell">
                  <span className="admin-kpi-label">Partner Portal</span>
                  <span className="admin-kpi-value admin-mono" style={{ fontSize: 15 }}>
                    /collaborators/dashboard
                  </span>
                  <span className="admin-kpi-meta">Private tracker per partner</span>
                </div>
              </div>

              {/* Add Collaborator Form */}
              <section className="admin-control-panel" aria-labelledby="add-collab-title">
                <div className="admin-control-head">
                  <h3 id="add-collab-title">Add Collaborator &amp; Generate Links</h3>
                  <p>
                    Enter the collaborator&apos;s name to generate a shareable{' '}
                    <span className="admin-mono">Waitlist Link</span> and a private{' '}
                    <span className="admin-mono">Dashboard Link</span> to track referrals.
                  </p>
                </div>

                <form className="admin-collab-form" onSubmit={handleAddCollaborator} noValidate>
                  <div className="admin-collab-field">
                    <label htmlFor="admin-collab-name">Collaborator Name</label>
                    <input
                      id="admin-collab-name"
                      type="text"
                      className="input"
                      placeholder="e.g. Alex Rivera or Northstar FX"
                      value={collabName}
                      onChange={(event) => {
                        setCollabName(event.target.value)
                        if (collabError) setCollabError('')
                      }}
                      required
                    />
                  </div>

                  <div className="admin-collab-field">
                    <label htmlFor="admin-collab-handle">Handle or Channel (Optional)</label>
                    <input
                      id="admin-collab-handle"
                      type="text"
                      className="input"
                      placeholder="e.g. @alexrivera · YouTube"
                      value={collabHandle}
                      onChange={(event) => setCollabHandle(event.target.value)}
                    />
                  </div>

                  <Button type="submit" variant="primary" size="md" loading={collabSubmitting}>
                    <Plus size={14} />
                    <span>Add Collaborator</span>
                  </Button>
                </form>

                {collabError && (
                  <p className="admin-collab-error" role="alert">
                    {collabError}
                  </p>
                )}

                {previewSlug && (
                  <div className="admin-collab-preview-grid" aria-live="polite">
                    <div className="admin-collab-preview">
                      <span className="admin-collab-preview-brand">
                        <span>Traders Area</span>
                        <em>×</em>
                        <span>{collabName.trim()}</span>
                      </span>
                      <span className="admin-collab-preview-tag">Live Preview</span>
                    </div>
                    <div className="admin-collab-preview-links">
                      <div className="admin-collab-preview-item">
                        <span className="admin-collab-preview-label">Waitlist Link</span>
                        <span className="admin-collab-preview-url">
                          {buildCollaboratorWaitlistUrl(previewSlug)}
                        </span>
                      </div>
                      <div className="admin-collab-preview-item">
                        <span className="admin-collab-preview-label">Dashboard Link</span>
                        <span className="admin-collab-preview-url">
                          {buildCollaboratorDashboardUrl(previewSlug)}&amp;key=auto-generated
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {!previewSlug && lastCreated && (
                  <div className="admin-collab-created" aria-live="polite">
                    <div className="admin-collab-created-head">
                      <span>
                        Generated links for <strong>Traders Area × {lastCreated.name}</strong>
                      </span>
                      <button
                        type="button"
                        className="admin-collab-dismiss"
                        onClick={() => setLastCreated(null)}
                      >
                        Dismiss
                      </button>
                    </div>
                    <div className="admin-collab-created-rows">
                      <div className="admin-collab-created-row">
                        <span className="admin-collab-preview-label">Waitlist Link</span>
                        <span className="admin-collab-preview-url">
                          {buildCollaboratorWaitlistUrl(lastCreated.slug)}
                        </span>
                        <div className="admin-row-actions">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              handleCopyUrl(
                                `created-wl-${lastCreated.id}`,
                                'Waitlist link',
                                buildCollaboratorWaitlistUrl(lastCreated.slug),
                              )
                            }
                          >
                            {copiedKey === `created-wl-${lastCreated.id}` ? (
                              <Check size={13} />
                            ) : (
                              <Copy size={13} />
                            )}
                            <span>
                              {copiedKey === `created-wl-${lastCreated.id}` ? 'Copied' : 'Copy'}
                            </span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => navigate(buildCollaboratorWaitlistPath(lastCreated.slug))}
                          >
                            <ExternalLink size={13} />
                            <span>Open</span>
                          </Button>
                        </div>
                      </div>

                      <div className="admin-collab-created-row">
                        <span className="admin-collab-preview-label">Dashboard Link</span>
                        <span className="admin-collab-preview-url">
                          {buildCollaboratorDashboardUrl(
                            lastCreated.slug,
                            lastCreated.dashboardKey,
                          )}
                        </span>
                        <div className="admin-row-actions">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              handleCopyUrl(
                                `created-db-${lastCreated.id}`,
                                'Dashboard link',
                                buildCollaboratorDashboardUrl(
                                  lastCreated.slug,
                                  lastCreated.dashboardKey,
                                ),
                              )
                            }
                          >
                            {copiedKey === `created-db-${lastCreated.id}` ? (
                              <Check size={13} />
                            ) : (
                              <Copy size={13} />
                            )}
                            <span>
                              {copiedKey === `created-db-${lastCreated.id}` ? 'Copied' : 'Copy'}
                            </span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              navigate(
                                buildCollaboratorDashboardPath(
                                  lastCreated.slug,
                                  lastCreated.dashboardKey,
                                ),
                              )
                            }
                          >
                            <BarChart3 size={13} />
                            <span>Open</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Collaborators Table */}
              <section className="admin-surface" aria-label="Collaborators directory">
                <div className="admin-toolbar">
                  <label className="admin-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="search"
                      value={collabSearch}
                      onChange={(event) => setCollabSearch(event.target.value)}
                      placeholder="Search collaborators or links…"
                      aria-label="Search collaborators"
                    />
                  </label>

                  <div className="admin-toolbar-right">
                    <span className="admin-toolbar-meta num">
                      {filteredCollaborators.length} of {collaborators.length}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={filteredCollaborators.length === 0}
                      onClick={handleExportCollaborators}
                    >
                      <Download size={14} />
                      <span>Export CSV</span>
                    </Button>
                  </div>
                </div>

                {filteredCollaborators.length === 0 ? (
                  <EmptyState
                    icon={<Link2 size={20} />}
                    title={
                      collaborators.length === 0
                        ? 'No collaborators added yet'
                        : 'No matching collaborators'
                    }
                    description={
                      collaborators.length === 0
                        ? 'Add a collaborator above to generate both their Waitlist Link and Partner Dashboard Link.'
                        : 'Try adjusting your search query.'
                    }
                  />
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Collaborator</th>
                          <th>Signups</th>
                          <th>Waitlist Link</th>
                          <th>Dashboard Link</th>
                          <th>Added</th>
                          <th className="text-right">Remove</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredCollaborators.map((item) => {
                          const waitlistPath = buildCollaboratorWaitlistPath(item.slug)
                          const waitlistUrl = buildCollaboratorWaitlistUrl(item.slug)
                          const dashboardPath = buildCollaboratorDashboardPath(
                            item.slug,
                            item.dashboardKey,
                          )
                          const dashboardUrl = buildCollaboratorDashboardUrl(
                            item.slug,
                            item.dashboardKey,
                          )
                          const count = signupCounts[item.slug.toLowerCase()] ?? 0
                          const copiedWaitlist = copiedKey === `wl-${item.id}`
                          const copiedDashboard = copiedKey === `db-${item.id}`

                          return (
                            <tr key={item.id}>
                              <td>
                                <div className="admin-user-row">
                                  <span className="admin-user-avatar" aria-hidden="true">
                                    {initialsFor(item.name)}
                                  </span>
                                  <div className="admin-user-cell">
                                    <strong>{item.name}</strong>
                                    <span>
                                      Traders Area × {item.name}
                                      {item.handle ? ` · ${item.handle}` : ''}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="num">
                                <span className={cn('admin-collab-count', count > 0 && 'is-pos')}>
                                  {count}
                                </span>
                              </td>
                              <td>
                                <div className="admin-link-cell">
                                  <span className="admin-mono admin-link-path" title={waitlistUrl}>
                                    {waitlistPath}
                                  </span>
                                  <div className="admin-row-actions">
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() =>
                                        handleCopyUrl(`wl-${item.id}`, 'Waitlist link', waitlistUrl)
                                      }
                                    >
                                      {copiedWaitlist ? <Check size={12} /> : <Copy size={12} />}
                                      <span>{copiedWaitlist ? 'Copied' : 'Copy'}</span>
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => navigate(waitlistPath)}
                                      title={`Open ${waitlistPath}`}
                                    >
                                      <ExternalLink size={12} />
                                      <span>Open</span>
                                    </Button>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div className="admin-link-cell">
                                  <span className="admin-mono admin-link-path" title={dashboardUrl}>
                                    {dashboardPath}
                                  </span>
                                  <div className="admin-row-actions">
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() =>
                                        handleCopyUrl(
                                          `db-${item.id}`,
                                          'Dashboard link',
                                          dashboardUrl,
                                        )
                                      }
                                    >
                                      {copiedDashboard ? <Check size={12} /> : <Copy size={12} />}
                                      <span>{copiedDashboard ? 'Copied' : 'Copy'}</span>
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => navigate(dashboardPath)}
                                      title={`Open ${dashboardPath}`}
                                    >
                                      <BarChart3 size={12} />
                                      <span>Dashboard</span>
                                    </Button>
                                  </div>
                                </div>
                              </td>
                              <td className="num">{formatDate(item.createdAt)}</td>
                              <td>
                                <div className="admin-row-actions">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => void handleRemoveCollaborator(item)}
                                    aria-label={`Remove ${item.name}`}
                                    title={`Remove ${item.name}`}
                                  >
                                    <Trash2 size={13} />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
