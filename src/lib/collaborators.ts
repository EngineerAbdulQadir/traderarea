import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore'
import { auth, db, isFirebaseConfigured } from '@/lib/firebase'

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

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const

export type OperationType = (typeof OperationType)[keyof typeof OperationType]

export interface FirestoreErrorInfo {
  error: string
  operationType: OperationType
  path: string | null
  authInfo: {
    userId: string | undefined
    email: string | null | undefined
    emailVerified: boolean | undefined
    isAnonymous: boolean | undefined
    tenantId: string | null | undefined
    providerInfo: {
      providerId: string
      displayName: string | null
      email: string | null
      photoUrl: string | null
    }[]
  }
}

interface FirestoreCollaboratorDoc {
  id: string
  name: string
  slug: string
  slugKey: string
  handle?: string
  dashboardKey: string
  dashboardKeyHash: string
  ownerUid: string
  createdAt: string
}

interface FirestoreCollaboratorLinkDoc {
  name: string
  slug: string
  slugKey: string
  ownerUid: string
  createdAt: string
}

interface FirestoreCollaboratorPortalDoc {
  name: string
  slug: string
  slugKey: string
  handle?: string
  ownerUid: string
  createdAt: string
}

interface FirestoreCollaboratorSignupDoc {
  id: string
  email: string
  collaboratorSlug: string
  collaboratorSlugKey: string
  collaboratorName: string
  referralPath: string
  ownerUid: string
  createdAt: string
}

const COLLABORATORS_STORAGE_KEY = 'ta-admin-collaborators'
const SIGNUPS_STORAGE_KEY = 'ta-collaborator-signups'
const BROADCAST_CHANNEL_NAME = 'ta-collaborator-events'
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const VALID_KEY_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/
const BATCH_LIMIT = 400

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const currentUser = auth?.currentUser
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) ?? [],
    },
    operationType,
    path,
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo))
  throw new Error(JSON.stringify(errInfo))
}

let connectionVerified = false

export async function testConnection(): Promise<void> {
  if (!isFirebaseConfigured || !db || connectionVerified) return
  connectionVerified = true
  try {
    await getDocFromServer(doc(db, 'test', 'connection'))
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.')
    }
  }
}

function getFirestoreCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code)
  }
  return ''
}

function generateClientKey(length = 22): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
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

function fallbackSha256Hex(message: string): string {
  const rightRotate = (value: number, amount: number) =>
    (value >>> amount) | (value << (32 - amount))

  const mathPow = Math.pow
  const maxWord = mathPow(2, 32)
  let result = ''

  const words: number[] = []
  const bytes = new TextEncoder().encode(message)
  const asciiBitLength = bytes.length * 8

  const hash: number[] = []
  const k: number[] = []
  let primeCounter = 0

  const isComposite: Record<number, boolean> = {}
  for (let candidate = 2; primeCounter < 64; candidate += 1) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) {
        isComposite[i] = true
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0
      k[primeCounter] = (mathPow(candidate, 1 / 3) * maxWord) | 0
      primeCounter += 1
    }
  }

  for (let i = 0; i < bytes.length; i += 1) {
    words[i >> 2] |= bytes[i] << (((3 - i) % 4) * 8)
  }
  words[bytes.length >> 2] |= 0x80 << (((3 - (bytes.length % 4)) % 4) * 8)
  const bitLenIndex = (((bytes.length + 8) >> 6) + 1) * 16 - 1
  while (words.length <= bitLenIndex) {
    words.push(0)
  }
  words[bitLenIndex - 1] = Math.floor(asciiBitLength / maxWord)
  words[bitLenIndex] = asciiBitLength | 0

  for (let j = 0; j < words.length; j += 16) {
    const w = words.slice(j, j + 16)
    const oldHash = hash.slice(0)

    for (let i = 0; i < 64; i += 1) {
      if (i >= 16) {
        const w15 = w[i - 15]
        const w2 = w[i - 2]
        const s0 = rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)
        const s1 = rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
      }

      const a = hash[0]
      const e = hash[4]
      const temp1 =
        (hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          w[i]) |
        0
      const temp2 =
        ((rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]))) |
        0

      hash.unshift((temp1 + temp2) | 0)
      hash.pop()
      hash[4] = (hash[4] + temp1) | 0
    }

    for (let i = 0; i < 8; i += 1) {
      hash[i] = (hash[i] + oldHash[i]) | 0
    }
  }

  for (let i = 0; i < 8; i += 1) {
    for (let j = 3; j + 1; j -= 1) {
      const b = (hash[i] >> (j * 8)) & 255
      result += (b < 16 ? '0' : '') + b.toString(16)
    }
  }
  return result
}

async function sha256Hex(value: string): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const encoded = new TextEncoder().encode(value)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded)
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  }
  return fallbackSha256Hex(value)
}

interface BatchOp {
  type: 'set' | 'delete'
  ref: DocumentReference
  data?: DocumentData
}

async function commitBatchOps(ops: BatchOp[]): Promise<void> {
  if (!db || !ops.length) return
  for (let idx = 0; idx < ops.length; idx += BATCH_LIMIT) {
    const batch = writeBatch(db)
    for (const op of ops.slice(idx, idx + BATCH_LIMIT)) {
      if (op.type === 'delete') batch.delete(op.ref)
      else batch.set(op.ref, op.data ?? {})
    }
    await batch.commit()
  }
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

/** Realtime listener on `/collaborator_signups` while admin console is open. */
export function subscribeOwnerCollaboratorSignups(onUpdate: () => void): () => void {
  if (!isFirebaseConfigured || !db) return () => {}
  const uid = auth?.currentUser?.uid
  if (!uid) return () => {}

  const signupsQuery = query(
    collection(db, 'collaborator_signups'),
    where('ownerUid', '==', uid),
  )

  const unsubscribe: Unsubscribe = onSnapshot(
    signupsQuery,
    () => {
      onUpdate()
    },
    () => {
      // Errors are surfaced during explicit fetches.
    },
  )

  return unsubscribe
}

export function buildCollaboratorSlug(name: string): string {
  return name
    .trim()
    .replace(/[^a-zA-Z0-9_\-\s]+/g, ' ')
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

export async function resolveCollaboratorRemoteName(
  rawParam: string | null,
): Promise<string | null> {
  const fallback = resolveCollaboratorDisplayName(rawParam, loadCollaborators())
  if (!rawParam || !isFirebaseConfigured || !db) return fallback

  const slug = buildCollaboratorSlug(rawParam)
  if (!slug) return fallback
  const slugKey = slug.toLowerCase()

  try {
    const snap = await getDoc(doc(db, 'collaborator_links', slugKey))
    if (snap.exists()) {
      const data = snap.data() as Partial<FirestoreCollaboratorLinkDoc>
      if (typeof data.name === 'string' && data.name.trim()) {
        return data.name.trim()
      }
    }
  } catch {
    // Fall back silently to URL-derived display name.
  }

  return fallback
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
        if (typeof item.dashboardKey === 'string' && VALID_KEY_PATTERN.test(item.dashboardKey)) {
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

  const normalizedRecord: CollaboratorRecord = {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `col_${crypto.randomUUID()}`
        : `col_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    slug,
    dashboardKey: generateClientKey(),
    createdAt: new Date().toISOString(),
  }

  if (cleanHandle) {
    normalizedRecord.handle = cleanHandle
  }

  return normalizedRecord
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

async function writeCollaboratorDocsToFirestore(
  record: CollaboratorRecord,
  ownerUid: string,
): Promise<string> {
  if (!db) throw new Error('Firebase is not configured.')
  const slug = buildCollaboratorSlug(record.slug || record.name) || 'partner'
  const slugKey = slug.toLowerCase()
  const dashboardKeyHash = await sha256Hex(record.dashboardKey)

  const collabDoc: FirestoreCollaboratorDoc = {
    id: record.id,
    name: record.name,
    slug,
    slugKey,
    dashboardKey: record.dashboardKey,
    dashboardKeyHash,
    ownerUid,
    createdAt: record.createdAt,
    ...(record.handle ? { handle: record.handle } : {}),
  }

  const linkDoc: FirestoreCollaboratorLinkDoc = {
    name: record.name,
    slug,
    slugKey,
    ownerUid,
    createdAt: record.createdAt,
  }

  const portalDoc: FirestoreCollaboratorPortalDoc = {
    name: record.name,
    slug,
    slugKey,
    ownerUid,
    createdAt: record.createdAt,
    ...(record.handle ? { handle: record.handle } : {}),
  }

  const batch = writeBatch(db)
  batch.set(doc(db, 'collaborators', slugKey), collabDoc)
  batch.set(doc(db, 'collaborator_links', slugKey), linkDoc)
  batch.set(doc(db, 'collaborator_portals', dashboardKeyHash), portalDoc)
  await batch.commit()
  return dashboardKeyHash
}

async function syncSignupsToPartnerPortals(
  ownerUid: string,
  collabDocs: FirestoreCollaboratorDoc[],
  signups: FirestoreCollaboratorSignupDoc[],
): Promise<void> {
  if (!db || !collabDocs.length || !signups.length) return

  const signupsBySlug = new Map<string, FirestoreCollaboratorSignupDoc[]>()
  for (const signup of signups) {
    const key = signup.collaboratorSlugKey.toLowerCase()
    const bucket = signupsBySlug.get(key)
    if (bucket) bucket.push(signup)
    else signupsBySlug.set(key, [signup])
  }

  const ops: BatchOp[] = []

  for (const collab of collabDocs) {
    const matchedSignups = signupsBySlug.get(collab.slugKey.toLowerCase())
    if (!matchedSignups?.length) continue

    const portalHash = collab.dashboardKeyHash || (await sha256Hex(collab.dashboardKey))
    const entriesRef = collection(db, 'collaborator_portals', portalHash, 'entries')

    let existingIds = new Set<string>()
    try {
      const existingSnap = await getDocs(
        query(entriesRef, where('portalHash', '==', portalHash)),
      )
      existingIds = new Set(existingSnap.docs.map((item) => item.id))
    } catch {
      // Proceed to upsert entries cleanly if portal entries query could not pre-check.
    }

    for (const signup of matchedSignups) {
      if (existingIds.has(signup.id)) continue
      ops.push({
        type: 'set',
        ref: doc(entriesRef, signup.id),
        data: {
          id: signup.id,
          portalHash,
          email: signup.email,
          collaboratorSlug: signup.collaboratorSlug,
          collaboratorName: signup.collaboratorName,
          referralPath: signup.referralPath,
          ownerUid,
          createdAt: signup.createdAt,
        },
      })
    }
  }

  if (ops.length) {
    await commitBatchOps(ops)
  }
}

export async function fetchCollaboratorsDirectory(): Promise<{
  collaborators: CollaboratorRecord[]
  counts: Record<string, number>
}> {
  const localRecords = loadCollaborators()
  const localSignups = loadLocalCollaboratorSignups()

  if (isFirebaseConfigured && db) {
    void testConnection()
    const ownerUid = auth?.currentUser?.uid
    if (!ownerUid) {
      return {
        collaborators: localRecords,
        counts: localCountsMap(localSignups),
      }
    }

    let collabDocs: FirestoreCollaboratorDoc[] = []
    try {
      const collabSnap = await getDocs(
        query(collection(db, 'collaborators'), where('ownerUid', '==', ownerUid)),
      )
      collabDocs = collabSnap.docs.map((item) => item.data() as FirestoreCollaboratorDoc)
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'collaborators')
    }

    const remoteSlugKeys = new Set(collabDocs.map((item) => item.slugKey.toLowerCase()))

    // Backfill any locally-created collaborators into Firestore so links immediately work across devices.
    for (const localItem of localRecords) {
      const cleanSlug = buildCollaboratorSlug(localItem.slug || localItem.name)
      if (!cleanSlug) continue
      const slugKey = cleanSlug.toLowerCase()
      if (remoteSlugKeys.has(slugKey)) continue
      try {
        const portalHash = await writeCollaboratorDocsToFirestore(localItem, ownerUid)
        collabDocs.push({
          id: localItem.id,
          name: localItem.name,
          slug: cleanSlug,
          slugKey,
          dashboardKey: localItem.dashboardKey,
          dashboardKeyHash: portalHash,
          ownerUid,
          createdAt: localItem.createdAt,
          ...(localItem.handle ? { handle: localItem.handle } : {}),
        })
        remoteSlugKeys.add(slugKey)
      } catch {
        // Skip if slugKey already belongs to another record or write fails.
      }
    }

    let signups: FirestoreCollaboratorSignupDoc[] = []
    try {
      const signupSnap = await getDocs(
        query(collection(db, 'collaborator_signups'), where('ownerUid', '==', ownerUid)),
      )
      signups = signupSnap.docs.map((item) => item.data() as FirestoreCollaboratorSignupDoc)
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'collaborator_signups')
    }

    // Sync any newly arrived waitlist referrals into each partner's private dashboard portal.
    try {
      await syncSignupsToPartnerPortals(ownerUid, collabDocs, signups)
    } catch {
      // Non-fatal sync failure; admin directory counts remain accurate.
    }

    const counts: Record<string, number> = {}
    for (const entry of signups) {
      const key = entry.collaboratorSlugKey.toLowerCase()
      counts[key] = (counts[key] ?? 0) + 1
    }

    const collaborators: CollaboratorRecord[] = collabDocs
      .map((item) => ({
        id: item.id,
        name: item.name,
        slug: item.slug,
        ...(item.handle ? { handle: item.handle } : {}),
        dashboardKey: item.dashboardKey,
        createdAt: item.createdAt,
      }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))

    saveCollaborators(collaborators)
    return { collaborators, counts }
  }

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

  if (isFirebaseConfigured && db) {
    const ownerUid = auth?.currentUser?.uid
    if (!ownerUid) {
      throw new Error('Sign in with your admin Firebase account to save collaborators.')
    }

    const slugKey = localDraft.slug.toLowerCase()
    try {
      await writeCollaboratorDocsToFirestore(localDraft, ownerUid)
    } catch (error) {
      const code = getFirestoreCode(error)
      if (code === 'permission-denied' || code === 'already-exists') {
        throw new Error(`A collaborator link for "${localDraft.name}" already exists.`)
      }
      handleFirestoreError(error, OperationType.WRITE, `collaborators/${slugKey}`)
    }

    const next = [localDraft, ...existing.filter((item) => item.id !== localDraft.id)]
    saveCollaborators(next)
    notifyCollaboratorUpdate()
    return localDraft
  }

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
  if (isFirebaseConfigured && db) {
    const ownerUid = auth?.currentUser?.uid
    const target = existing.find((item) => item.id === id)
    if (ownerUid && target) {
      const slugKey = (buildCollaboratorSlug(target.slug || target.name) || target.slug).toLowerCase()
      const portalHash = await sha256Hex(target.dashboardKey)
      const ops: BatchOp[] = []

      try {
        const entriesSnap = await getDocs(
          query(
            collection(db, 'collaborator_portals', portalHash, 'entries'),
            where('portalHash', '==', portalHash),
          ),
        )
        for (const entryDoc of entriesSnap.docs) {
          ops.push({ type: 'delete', ref: entryDoc.ref })
        }
      } catch {
        // Continue deleting parent records even if entries cleanup fails.
      }

      ops.push({ type: 'delete', ref: doc(db, 'collaborators', slugKey) })
      ops.push({ type: 'delete', ref: doc(db, 'collaborator_links', slugKey) })
      ops.push({ type: 'delete', ref: doc(db, 'collaborator_portals', portalHash) })

      try {
        await commitBatchOps(ops)
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `collaborators/${slugKey}`)
      }
    }

    const next = existing.filter((item) => item.id !== id)
    saveCollaborators(next)
    notifyCollaboratorUpdate()
    return next
  }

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

  if (isFirebaseConfigured && db) {
    void testConnection()
    const createdAt = new Date().toISOString()

    // Direct `/collaborators` submission without a partner query param routes to the main waitlist.
    if (!rawParam || slug === 'direct') {
      try {
        await setDoc(doc(db, 'waitlist', normalizedEmail), {
          email: normalizedEmail,
          createdAt,
          source: 'collaborators',
        })
      } catch (error) {
        const code = getFirestoreCode(error)
        if (code === 'permission-denied' || code === 'already-exists') {
          throw new Error('This email is already on the waitlist.')
        }
        handleFirestoreError(error, OperationType.CREATE, `waitlist/${normalizedEmail}`)
      }

      return {
        id: `wl_${Date.now()}`,
        email: normalizedEmail,
        collaboratorSlug: 'direct',
        collaboratorName: 'Direct',
        referralPath: '/collaborators',
        createdAt,
      }
    }

    const slugKey = slug.toLowerCase()
    let linkData: FirestoreCollaboratorLinkDoc | null = null
    try {
      const linkSnap = await getDoc(doc(db, 'collaborator_links', slugKey))
      if (linkSnap.exists()) {
        linkData = linkSnap.data() as FirestoreCollaboratorLinkDoc
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `collaborator_links/${slugKey}`)
    }

    if (!linkData) {
      throw new Error('This collaborator waitlist link is not active.')
    }

    const signupId = await sha256Hex(`${linkData.slugKey}:${normalizedEmail}`)
    const referralPath = buildCollaboratorWaitlistPath(linkData.slug)
    const signupDoc: FirestoreCollaboratorSignupDoc = {
      id: signupId,
      email: normalizedEmail,
      collaboratorSlug: linkData.slug,
      collaboratorSlugKey: linkData.slugKey,
      collaboratorName: linkData.name,
      referralPath,
      ownerUid: linkData.ownerUid,
      createdAt,
    }

    try {
      await setDoc(doc(db, 'collaborator_signups', signupId), signupDoc)
    } catch (error) {
      const code = getFirestoreCode(error)
      if (code === 'permission-denied' || code === 'already-exists') {
        throw new Error('This email is already on the waitlist under this link.')
      }
      handleFirestoreError(error, OperationType.CREATE, `collaborator_signups/${signupId}`)
    }

    notifyCollaboratorUpdate()
    return {
      id: signupDoc.id,
      email: signupDoc.email,
      collaboratorSlug: signupDoc.collaboratorSlug,
      collaboratorName: signupDoc.collaboratorName,
      referralPath: signupDoc.referralPath,
      createdAt: signupDoc.createdAt,
    }
  }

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

  if (isFirebaseConfigured && db) {
    void testConnection()
    const providedKey = input.key?.trim() || ''
    if (!providedKey) {
      throw new Error(
        'Invalid or missing collaborator dashboard key. Ask your admin for your dashboard link.',
      )
    }

    const paramSlugKey = buildCollaboratorSlug(rawParam).toLowerCase()
    const portalHash = await sha256Hex(providedKey)

    let portalData: FirestoreCollaboratorPortalDoc | null = null
    try {
      const portalSnap = await getDoc(doc(db, 'collaborator_portals', portalHash))
      if (portalSnap.exists()) {
        portalData = portalSnap.data() as FirestoreCollaboratorPortalDoc
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `collaborator_portals/${portalHash}`)
    }

    if (
      !portalData ||
      (paramSlugKey &&
        portalData.slugKey.toLowerCase() !== paramSlugKey &&
        portalData.name.trim().toLowerCase() !== rawParam.toLowerCase())
    ) {
      throw new Error(
        'Invalid or missing collaborator dashboard key. Ask your admin for your dashboard link.',
      )
    }

    let portalEntries: CollaboratorSignupRecord[] = []
    try {
      const entriesSnap = await getDocs(
        query(
          collection(db, 'collaborator_portals', portalHash, 'entries'),
          where('portalHash', '==', portalHash),
        ),
      )
      portalEntries = entriesSnap.docs.map((item) => {
        const d = item.data() as {
          id: string
          email: string
          collaboratorSlug: string
          collaboratorName: string
          referralPath: string
          createdAt: string
        }
        return {
          id: d.id,
          email: d.email,
          collaboratorSlug: d.collaboratorSlug,
          collaboratorName: d.collaboratorName,
          referralPath: d.referralPath,
          createdAt: d.createdAt,
        }
      })
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.LIST,
        `collaborator_portals/${portalHash}/entries`,
      )
    }

    // If the owner is viewing this dashboard, merge any un-synced live signups and backfill portal entries.
    const currentUid = auth?.currentUser?.uid
    if (currentUid && currentUid === portalData.ownerUid) {
      try {
        const signupsSnap = await getDocs(
          query(
            collection(db, 'collaborator_signups'),
            where('ownerUid', '==', currentUid),
            where('collaboratorSlugKey', '==', portalData.slugKey),
          ),
        )
        const existingIds = new Set(portalEntries.map((item) => item.id))
        const backfillOps: BatchOp[] = []

        for (const docSnap of signupsSnap.docs) {
          const s = docSnap.data() as FirestoreCollaboratorSignupDoc
          if (!existingIds.has(s.id)) {
            portalEntries.push({
              id: s.id,
              email: s.email,
              collaboratorSlug: s.collaboratorSlug,
              collaboratorName: s.collaboratorName,
              referralPath: s.referralPath,
              createdAt: s.createdAt,
            })
            backfillOps.push({
              type: 'set',
              ref: doc(db, 'collaborator_portals', portalHash, 'entries', s.id),
              data: {
                id: s.id,
                portalHash,
                email: s.email,
                collaboratorSlug: s.collaboratorSlug,
                collaboratorName: s.collaboratorName,
                referralPath: s.referralPath,
                ownerUid: currentUid,
                createdAt: s.createdAt,
              },
            })
          }
        }

        if (backfillOps.length) {
          await commitBatchOps(backfillOps)
        }
      } catch {
        // Keep portal entries already loaded.
      }
    }

    portalEntries.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))

    return {
      collaborator: {
        name: portalData.name,
        slug: portalData.slug,
        ...(portalData.handle ? { handle: portalData.handle } : {}),
        createdAt: portalData.createdAt,
        waitlistPath: buildCollaboratorWaitlistPath(portalData.slug),
      },
      signups: portalEntries,
    }
  }

  try {
    const queryParams = new URLSearchParams({ collaborators: rawParam })
    if (input.key?.trim()) {
      queryParams.set('key', input.key.trim())
    }
    const res = await fetch(`/api/collaborators/dashboard?${queryParams.toString()}`, {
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
