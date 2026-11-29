export interface CollaboratorRecord {
  id: string
  name: string
  slug: string
  handle?: string
  dashboardKey: string
  createdAt: string
}

export interface CollaboratorSignupRecord {
  id: string
  email: string
  collaboratorSlug: string
  collaboratorName: string
  referralPath: string
  createdAt: string
}

export interface CollaboratorDashboardPayload {
  collaborator: {
    name: string
    slug: string
    handle?: string
    createdAt?: string
    waitlistPath: string
  }
  signups: CollaboratorSignupRecord[]
}

const COLLABORATORS_STORAGE_KEY = 'ta-admin-collaborators'
const SIGNUPS_STORAGE_KEY = 'ta-collaborator-signups'
const BROADCAST_CHANNEL_NAME = 'ta-collaborator-events'
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function generateClientKey(length = 12): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(length)
    crypto.getRandomValues(bytes)
    let out = ''
    for (let i = 0; i < bytes.length; i += 1) {
      out += alphabet[bytes[i] % alphabet.length]
    }
    return out
  }
  let fallback = ''
  for (let i = 0; i < length; i += 1) {
    fallback += alphabet[Math.floor(Math.random() * alphabet.length)]
  }
  return fallback
}

export function notifyCollaboratorUpdate(): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return
  try {
    const ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME)
    ch.postMessage({ type: 'updated', at: Date.now() })
    ch.close()
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts.
  }
}

export function subscribeCollaboratorUpdates(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === COLLABORATORS_STORAGE_KEY ||
      event.key === SIGNUPS_STORAGE_KEY
    ) {
      callback()
    }
  }
  window.addEventListener('storage', onStorage)

  let channel: BroadcastChannel | null = null
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME)
      channel.onmessage = () => callback()
    } catch {
      channel = null
    }
  }

  return () => {
    window.removeEventListener('storage', onStorage)
    channel?.close()
  }
}

export function buildCollaboratorSlug(name: string): string {
  return name
    .trim()
    .replace(/[/?#&=+%]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
}

export function buildCollaboratorWaitlistPath(slug: string): string {
  return `/collaborators?collaborators=${encodeURIComponent(slug)}`
}

export function buildCollaboratorWaitlistUrl(slug: string): string {
  const path = buildCollaboratorWaitlistPath(slug)
  if (typeof window === 'undefined') return path
  return `${window.location.origin}${path}`
}

export function buildCollaboratorDashboardPath(slug: string, dashboardKey?: string): string {
  const base = `/collaborators/dashboard?collaborators=${encodeURIComponent(slug)}`
  if (!dashboardKey) return base
  return `${base}&key=${encodeURIComponent(dashboardKey)}`
}

export function buildCollaboratorDashboardUrl(slug: string, dashboardKey?: string): string {
  const path = buildCollaboratorDashboardPath(slug, dashboardKey)
  if (typeof window === 'undefined') return path
  return `${window.location.origin}${path}`
}

export function resolveCollaboratorDisplayName(
  rawParam: string | null,
  savedCollaborators: CollaboratorRecord[] = [],
): string | null {
  if (!rawParam) return null
  const trimmed = rawParam.trim()
  if (!trimmed) return null

  const normalized = trimmed.toLowerCase()
  const paramSlug = buildCollaboratorSlug(trimmed).toLowerCase()
  const matched = savedCollaborators.find(
    (item) =>
      item.slug.toLowerCase() === normalized ||
      item.slug.toLowerCase() === paramSlug ||
      item.name.trim().toLowerCase() === normalized,
  )
  if (matched) return matched.name

  const spaced = trimmed.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!spaced) return null

  // If the query param is all-lowercase (e.g. "alex-rivera"), title-case words cleanly.
  if (spaced === spaced.toLowerCase()) {
    return spaced.replace(/\b\w/g, (ch) => ch.toUpperCase())
  }

  return spaced
}

export function loadCollaborators(): CollaboratorRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(COLLABORATORS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []

    let upgraded = false
    const list = parsed
      .filter(
        (item): item is Partial<CollaboratorRecord> & { id: string; name: string; slug: string } =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof item.id === 'string' &&
              typeof item.name === 'string' &&
              typeof item.slug === 'string',
          ),
      )
      .map((item): CollaboratorRecord => {
        if (typeof item.dashboardKey === 'string' && item.dashboardKey.length >= 6) {
          return {
            id: item.id,
            name: item.name,
            slug: item.slug,
            handle: item.handle,
            dashboardKey: item.dashboardKey,
            createdAt: item.createdAt ?? new Date().toISOString(),
          }
        }
        upgraded = true
        return {
          id: item.id,
          name: item.name,
          slug: item.slug,
          handle: item.handle,
          dashboardKey: generateClientKey(),
          createdAt: item.createdAt ?? new Date().toISOString(),
        }
      })

    if (upgraded) {
      saveCollaborators(list)
    }

    return list
  } catch {
    return []
  }
}

export function saveCollaborators(records: CollaboratorRecord[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(COLLABORATORS_STORAGE_KEY, JSON.stringify(records))
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function loadLocalCollaboratorSignups(): CollaboratorSignupRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(SIGNUPS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is CollaboratorSignupRecord =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.email === 'string' &&
            typeof item.collaboratorSlug === 'string',
        ),
    )
  } catch {
    return []
  }
}

function saveLocalCollaboratorSignups(records: CollaboratorSignupRecord[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SIGNUPS_STORAGE_KEY, JSON.stringify(records))
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function createCollaboratorRecord(
  name: string,
  handle?: string,
  existing: CollaboratorRecord[] = [],
): CollaboratorRecord {
  const cleanName = name.trim().replace(/\s+/g, ' ').slice(0, 80)
  const cleanHandle = handle?.trim().slice(0, 80) || undefined
  const slug = buildCollaboratorSlug(cleanName)

  if (!cleanName || !slug) {
    throw new Error('Enter a valid collaborator name.')
  }

  const duplicate = existing.find((item) => item.slug.toLowerCase() === slug.toLowerCase())
  if (duplicate) {
    throw new Error(`A collaborator link for "${duplicate.name}" already exists.`)
  }

  return {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `col_${crypto.randomUUID()}`
        : `col_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    slug,
    handle: cleanHandle,
    dashboardKey: generateClientKey(),
    createdAt: new Date().toISOString(),
  }
}

class FallbackToLocalError extends Error {}

function extractApiErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const obj = payload as { ok?: unknown; error?: unknown }
  // Only treat as our backend's domain error if `ok === false` and `error` is a non-empty string.
  if (obj.ok === false && typeof obj.error === 'string' && obj.error.trim()) {
    return obj.error.trim()
  }
  return null
}

async function parseCollaboratorApiResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  if (
    res.status === 404 ||
    res.status === 405 ||
    res.status >= 500 ||
    !contentType.includes('application/json')
  ) {
    throw new FallbackToLocalError()
  }

  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new FallbackToLocalError()
  }

  const domainError = extractApiErrorMessage(json)
  if (!res.ok) {
    if (domainError) {
      throw new Error(domainError)
    }
    throw new FallbackToLocalError()
  }

  if (!json || typeof json !== 'object' || (json as { ok?: unknown }).ok !== true) {
    if (domainError) {
      throw new Error(domainError)
    }
    throw new FallbackToLocalError()
  }

  return json as T
}

function isFallbackError(error: unknown): boolean {
  return error instanceof FallbackToLocalError || error instanceof TypeError
}

function localCountsMap(signups: CollaboratorSignupRecord[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of signups) {
    const k = item.collaboratorSlug.toLowerCase()
    counts[k] = (counts[k] ?? 0) + 1
  }
  return counts
}

export async function fetchCollaboratorsDirectory(): Promise<{
  collaborators: CollaboratorRecord[]
  counts: Record<string, number>
}> {
  const localRecords = loadCollaborators()
  const localSignups = loadLocalCollaboratorSignups()

  try {
    const res = await fetch('/api/collaborators', {
      headers: { Accept: 'application/json' },
    })
    const json = await parseCollaboratorApiResponse<{
      ok: true
      collaborators: CollaboratorRecord[]
      counts?: Record<string, number>
    }>(res)

    if (!Array.isArray(json.collaborators)) {
      throw new FallbackToLocalError()
    }

    const merged = [...json.collaborators]
    const serverSlugs = new Set(merged.map((c) => c.slug.toLowerCase()))

    // Sync any pre-existing browser-local collaborators to the server store once.
    const missingOnServer = localRecords.filter(
      (localItem) => !serverSlugs.has(localItem.slug.toLowerCase()),
    )
    if (missingOnServer.length > 0) {
      for (const item of missingOnServer) {
        try {
          const pushRes = await fetch('/api/collaborators', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item),
          })
          const pushed = await parseCollaboratorApiResponse<{
            ok: true
            collaborator: CollaboratorRecord
          }>(pushRes)
          if (pushed.collaborator) {
            merged.push(pushed.collaborator)
            serverSlugs.add(pushed.collaborator.slug.toLowerCase())
          }
        } catch {
          // Keep going if individual sync fails.
        }
      }
    }

    saveCollaborators(merged)
    return {
      collaborators: merged,
      counts: json.counts ?? {},
    }
  } catch {
    return {
      collaborators: localRecords,
      counts: localCountsMap(localSignups),
    }
  }
}

export async function createCollaboratorRemote(
  name: string,
  handle: string | undefined,
  existing: CollaboratorRecord[],
): Promise<CollaboratorRecord> {
  const localDraft = createCollaboratorRecord(name, handle, existing)

  try {
    const res = await fetch('/api/collaborators', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(localDraft),
    })
    const json = await parseCollaboratorApiResponse<{
      ok: true
      collaborator: CollaboratorRecord
    }>(res)

    const next = [
      json.collaborator,
      ...existing.filter((item) => item.id !== json.collaborator.id),
    ]
    saveCollaborators(next)
    notifyCollaboratorUpdate()
    return json.collaborator
  } catch (error) {
    if (!isFallbackError(error)) {
      throw error
    }
    const next = [localDraft, ...existing]
    saveCollaborators(next)
    notifyCollaboratorUpdate()
    return localDraft
  }
}

export async function deleteCollaboratorRemote(
  id: string,
  existing: CollaboratorRecord[],
): Promise<CollaboratorRecord[]> {
  try {
    await fetch(`/api/collaborators/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  } catch {
    // Ignore network fallback and remove locally.
  }
  const next = existing.filter((item) => item.id !== id)
  saveCollaborators(next)
  notifyCollaboratorUpdate()
  return next
}

export async function submitCollaboratorWaitlist(input: {
  email: string
  collaboratorParam: string | null
}): Promise<CollaboratorSignupRecord> {
  const normalizedEmail = input.email.trim().toLowerCase()
  if (!normalizedEmail || !EMAIL_PATTERN.test(normalizedEmail)) {
    throw new Error('Enter a valid email address to continue.')
  }

  const savedCollaborators = loadCollaborators()
  const rawParam = input.collaboratorParam?.trim() || ''
  const slug = rawParam ? buildCollaboratorSlug(rawParam) || 'direct' : 'direct'
  const displayName =
    resolveCollaboratorDisplayName(rawParam || null, savedCollaborators) ?? 'Direct'

  try {
    const res = await fetch('/api/collaborators/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: normalizedEmail,
        collaborators: rawParam || undefined,
      }),
    })
    const json = await parseCollaboratorApiResponse<{
      ok: true
      signup: CollaboratorSignupRecord
    }>(res)

    const existingLocal = loadLocalCollaboratorSignups()
    const nextLocal = [
      json.signup,
      ...existingLocal.filter((entry) => entry.id !== json.signup.id),
    ]
    saveLocalCollaboratorSignups(nextLocal)
    notifyCollaboratorUpdate()
    return json.signup
  } catch (error) {
    if (!isFallbackError(error)) {
      throw error
    }

    const existingLocal = loadLocalCollaboratorSignups()
    const duplicate = existingLocal.find(
      (entry) =>
        entry.email.toLowerCase() === normalizedEmail &&
        entry.collaboratorSlug.toLowerCase() === slug.toLowerCase(),
    )
    if (duplicate) {
      throw new Error('This email is already on the waitlist under this link.')
    }

    const localSignup: CollaboratorSignupRecord = {
      id: `cwl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      email: normalizedEmail,
      collaboratorSlug: slug,
      collaboratorName: displayName,
      referralPath:
        slug === 'direct' ? '/collaborators' : buildCollaboratorWaitlistPath(slug),
      createdAt: new Date().toISOString(),
    }
    saveLocalCollaboratorSignups([localSignup, ...existingLocal])
    notifyCollaboratorUpdate()
    return localSignup
  }
}

export async function fetchCollaboratorDashboard(input: {
  collaboratorParam: string | null
  key: string | null
}): Promise<CollaboratorDashboardPayload> {
  const rawParam = input.collaboratorParam?.trim() || ''
  if (!rawParam) {
    throw new Error('Missing collaborator identifier in this dashboard link.')
  }

  try {
    const query = new URLSearchParams({ collaborators: rawParam })
    if (input.key?.trim()) {
      query.set('key', input.key.trim())
    }
    const res = await fetch(`/api/collaborators/dashboard?${query.toString()}`, {
      headers: { Accept: 'application/json' },
    })
    const json = await parseCollaboratorApiResponse<{
      ok: true
      collaborator: CollaboratorDashboardPayload['collaborator']
      signups: CollaboratorSignupRecord[]
    }>(res)

    if (!json.collaborator || !Array.isArray(json.signups)) {
      throw new FallbackToLocalError()
    }

    return {
      collaborator: json.collaborator,
      signups: json.signups,
    }
  } catch (error) {
    if (!isFallbackError(error)) {
      throw error
    }

    const localCollaborators = loadCollaborators()
    const paramSlug = buildCollaboratorSlug(rawParam)
    const matched = localCollaborators.find(
      (item) =>
        item.slug.toLowerCase() === rawParam.toLowerCase() ||
        item.slug.toLowerCase() === paramSlug.toLowerCase() ||
        item.name.trim().toLowerCase() === rawParam.toLowerCase(),
    )

    if (matched) {
      const providedKey = input.key?.trim() || ''
      if (!providedKey || providedKey !== matched.dashboardKey) {
        throw new Error(
          'Invalid or missing collaborator dashboard key. Ask your admin for your dashboard link.',
        )
      }
    }

    const targetSlug = matched ? matched.slug : paramSlug || rawParam
    const targetName =
      matched?.name ?? resolveCollaboratorDisplayName(rawParam, localCollaborators) ?? 'Partner'

    const signups = loadLocalCollaboratorSignups()
      .filter((entry) => entry.collaboratorSlug.toLowerCase() === targetSlug.toLowerCase())
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))

    return {
      collaborator: {
        name: targetName,
        slug: targetSlug,
        handle: matched?.handle,
        createdAt: matched?.createdAt,
        waitlistPath: buildCollaboratorWaitlistPath(targetSlug),
      },
      signups,
    }
  }
}
