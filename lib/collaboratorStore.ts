import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

interface StoreData {
  collaborators: CollaboratorRecord[]
  signups: CollaboratorSignupRecord[]
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')
const DATA_DIR = path.resolve(PROJECT_ROOT, '.data')
const STORE_PATH = path.resolve(DATA_DIR, 'collaborators.json')

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function assertSafeStorePath(targetPath: string): void {
  const resolved = path.resolve(targetPath)
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Unsafe storage path.')
  }
}

function generateDashboardKey(): string {
  return crypto.randomBytes(9).toString('base64url')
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

export function resolveDisplayNameFromSlug(rawSlug: string): string {
  const spaced = rawSlug.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!spaced) return 'Partner'
  if (spaced === spaced.toLowerCase()) {
    return spaced.replace(/\b\w/g, (ch) => ch.toUpperCase())
  }
  return spaced
}

function readStore(): StoreData {
  assertSafeStorePath(STORE_PATH)
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return { collaborators: [], signups: [] }
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<StoreData>
    const collaborators = Array.isArray(parsed.collaborators)
      ? parsed.collaborators.filter(
          (item): item is CollaboratorRecord =>
            Boolean(
              item &&
                typeof item === 'object' &&
                typeof item.id === 'string' &&
                typeof item.name === 'string' &&
                typeof item.slug === 'string',
            ),
        )
      : []
    const signups = Array.isArray(parsed.signups)
      ? parsed.signups.filter(
          (item): item is CollaboratorSignupRecord =>
            Boolean(
              item &&
                typeof item === 'object' &&
                typeof item.id === 'string' &&
                typeof item.email === 'string' &&
                typeof item.collaboratorSlug === 'string',
            ),
        )
      : []

    let dirty = false
    const normalizedCollaborators = collaborators.map((item) => {
      if (typeof item.dashboardKey === 'string' && item.dashboardKey.length >= 6) {
        return item
      }
      dirty = true
      return {
        ...item,
        dashboardKey: generateDashboardKey(),
      }
    })

    if (dirty) {
      writeStore({ collaborators: normalizedCollaborators, signups })
    }

    return { collaborators: normalizedCollaborators, signups }
  } catch {
    return { collaborators: [], signups: [] }
  }
}

function writeStore(data: StoreData): void {
  assertSafeStorePath(STORE_PATH)
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true })
  }
  const tmpPath = path.resolve(DATA_DIR, `collaborators.${process.pid}.tmp.json`)
  assertSafeStorePath(tmpPath)
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
  fs.renameSync(tmpPath, STORE_PATH)
}

function keysEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8')
  const bufB = Buffer.from(b, 'utf-8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export function listCollaboratorsWithCounts(): {
  collaborators: CollaboratorRecord[]
  counts: Record<string, number>
} {
  const store = readStore()
  const counts: Record<string, number> = {}
  for (const signup of store.signups) {
    const key = signup.collaboratorSlug.toLowerCase()
    counts[key] = (counts[key] ?? 0) + 1
  }
  return {
    collaborators: store.collaborators,
    counts,
  }
}

export function createCollaborator(input: {
  name: string
  handle?: string
  id?: string
  dashboardKey?: string
  createdAt?: string
}): CollaboratorRecord {
  const cleanName = input.name.trim().replace(/\s+/g, ' ').slice(0, 80)
  const cleanHandle = input.handle ? input.handle.trim().slice(0, 80) : undefined
  const slug = buildCollaboratorSlug(cleanName)

  if (!cleanName || !slug) {
    throw new Error('Enter a valid collaborator name.')
  }

  const store = readStore()
  const existing = store.collaborators.find(
    (item) => item.slug.toLowerCase() === slug.toLowerCase(),
  )
  if (existing) {
    throw new Error(`A collaborator link for "${existing.name}" already exists.`)
  }

  const record: CollaboratorRecord = {
    id:
      input.id && /^[a-zA-Z0-9_-]{4,64}$/.test(input.id)
        ? input.id
        : `col_${crypto.randomUUID()}`,
    name: cleanName,
    slug,
    handle: cleanHandle || undefined,
    dashboardKey:
      input.dashboardKey && /^[a-zA-Z0-9_-]{6,64}$/.test(input.dashboardKey)
        ? input.dashboardKey
        : generateDashboardKey(),
    createdAt: input.createdAt && !Number.isNaN(Date.parse(input.createdAt))
      ? input.createdAt
      : new Date().toISOString(),
  }

  writeStore({
    collaborators: [record, ...store.collaborators],
    signups: store.signups,
  })

  return record
}

export function deleteCollaboratorById(id: string): boolean {
  const cleanId = id.trim()
  if (!cleanId) return false
  const store = readStore()
  const next = store.collaborators.filter((item) => item.id !== cleanId)
  if (next.length === store.collaborators.length) return false
  writeStore({
    collaborators: next,
    signups: store.signups,
  })
  return true
}

export function recordCollaboratorWaitlistSignup(input: {
  email: string
  collaboratorParam?: string | null
}): CollaboratorSignupRecord {
  const normalizedEmail = input.email.trim().toLowerCase()
  if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_PATTERN.test(normalizedEmail)) {
    throw new Error('Enter a valid email address to continue.')
  }

  const store = readStore()
  const rawParam = (input.collaboratorParam ?? '').trim()
  let canonicalSlug = 'direct'
  let canonicalName = 'Direct'

  if (rawParam) {
    const paramSlug = buildCollaboratorSlug(rawParam)
    const matched = store.collaborators.find(
      (item) =>
        item.slug.toLowerCase() === rawParam.toLowerCase() ||
        item.slug.toLowerCase() === paramSlug.toLowerCase() ||
        item.name.trim().toLowerCase() === rawParam.toLowerCase(),
    )

    if (matched) {
      canonicalSlug = matched.slug
      canonicalName = matched.name
    } else if (paramSlug) {
      canonicalSlug = paramSlug
      canonicalName = resolveDisplayNameFromSlug(rawParam)
    }
  }

  const duplicate = store.signups.find(
    (entry) =>
      entry.email.toLowerCase() === normalizedEmail &&
      entry.collaboratorSlug.toLowerCase() === canonicalSlug.toLowerCase(),
  )

  if (duplicate) {
    const err = new Error('This email is already on the waitlist under this link.') as Error & {
      statusCode?: number
    }
    err.statusCode = 409
    throw err
  }

  const referralPath =
    canonicalSlug === 'direct'
      ? '/collaborators'
      : `/collaborators?collaborators=${encodeURIComponent(canonicalSlug)}`

  const signup: CollaboratorSignupRecord = {
    id: `cwl_${crypto.randomUUID()}`,
    email: normalizedEmail,
    collaboratorSlug: canonicalSlug,
    collaboratorName: canonicalName,
    referralPath,
    createdAt: new Date().toISOString(),
  }

  writeStore({
    collaborators: store.collaborators,
    signups: [signup, ...store.signups],
  })

  return signup
}

export function getCollaboratorDashboardData(input: {
  collaboratorParam?: string | null
  key?: string | null
}): {
  collaborator: {
    name: string
    slug: string
    handle?: string
    createdAt?: string
    waitlistPath: string
  }
  signups: CollaboratorSignupRecord[]
} {
  const rawParam = (input.collaboratorParam ?? '').trim()
  if (!rawParam) {
    const err = new Error('Missing collaborator identifier in dashboard link.') as Error & {
      statusCode?: number
    }
    err.statusCode = 400
    throw err
  }

  const store = readStore()
  const paramSlug = buildCollaboratorSlug(rawParam)
  const matched = store.collaborators.find(
    (item) =>
      item.slug.toLowerCase() === rawParam.toLowerCase() ||
      item.slug.toLowerCase() === paramSlug.toLowerCase() ||
      item.name.trim().toLowerCase() === rawParam.toLowerCase(),
  )

  if (matched) {
    const providedKey = (input.key ?? '').trim()
    if (!providedKey || !keysEqual(providedKey, matched.dashboardKey)) {
      const err = new Error(
        'Invalid or missing collaborator dashboard key. Ask your admin for your dashboard link.',
      ) as Error & { statusCode?: number }
      err.statusCode = 403
      throw err
    }
  }

  const targetSlug = matched ? matched.slug : paramSlug || rawParam
  const targetName = matched ? matched.name : resolveDisplayNameFromSlug(rawParam)

  const signups = store.signups
    .filter((entry) => entry.collaboratorSlug.toLowerCase() === targetSlug.toLowerCase())
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))

  return {
    collaborator: {
      name: targetName,
      slug: targetSlug,
      handle: matched?.handle,
      createdAt: matched?.createdAt,
      waitlistPath: `/collaborators?collaborators=${encodeURIComponent(targetSlug)}`,
    },
    signups,
  }
}
