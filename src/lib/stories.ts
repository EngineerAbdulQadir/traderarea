export type StoryTopic =
  | 'Central Banks'
  | 'Macro'
  | 'Policy & Geo'
  | 'Commodities'
  | 'Markets'

export type StoryHorizon = 'short' | 'mid' | 'long'
export type StoryImpact = 'high' | 'medium' | 'low'
export type GoldBias = 'bullish' | 'bearish' | 'watch'

export interface MarketStory {
  id: string
  title: string
  url: string
  sourceName: string
  topic: StoryTopic
  horizon: StoryHorizon
  impact: StoryImpact
  goldBias: GoldBias
  publishedAt: string
  timestamp: number
  summary: string
  impactScore: number
}

export interface MarketStoriesResult {
  ok: boolean
  fetchedAt: string
  stories: MarketStory[]
  error?: string
}

export const STORY_TOPICS: ('All' | StoryTopic)[] = [
  'All',
  'Central Banks',
  'Macro',
  'Policy & Geo',
  'Commodities',
  'Markets',
]

export const STORY_HORIZONS: ('all' | StoryHorizon)[] = ['all', 'short', 'mid', 'long']
export const STORY_IMPACTS: ('all' | StoryImpact)[] = ['all', 'high', 'medium', 'low']

const CLIENT_CACHE_KEY = 'ta:ff-stories:v6-authorized'
const CLIENT_CACHE_TTL_MS = 90 * 1000

function readClientCache(): MarketStoriesResult | null {
  try {
    const raw = window.sessionStorage.getItem(CLIENT_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { expiresAt: number; payload: MarketStoriesResult }
    if (
      parsed &&
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt > Date.now() &&
      parsed.payload?.ok
    ) {
      return parsed.payload
    }
    return null
  } catch {
    return null
  }
}

function writeClientCache(payload: MarketStoriesResult): void {
  try {
    window.sessionStorage.setItem(
      CLIENT_CACHE_KEY,
      JSON.stringify({ expiresAt: Date.now() + CLIENT_CACHE_TTL_MS, payload }),
    )
  } catch {
    // Ignore quota errors
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function requestStoriesApi(
  url: string,
  signal?: AbortSignal,
): Promise<{ payload: MarketStoriesResult | null; isHtml: boolean; status: number }> {
  const response = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  })

  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  const rawText = await response.text()
  const trimmed = rawText.trimStart()
  const looksHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html')

  if (looksHtml) {
    return { payload: null, isHtml: true, status: response.status }
  }

  try {
    const parsed = JSON.parse(rawText) as MarketStoriesResult
    return { payload: parsed, isHtml: false, status: response.status }
  } catch {
    return { payload: null, isHtml: false, status: response.status }
  }
}

export async function fetchMarketStories(
  signal?: AbortSignal,
  forceRefresh = false,
): Promise<MarketStoriesResult> {
  if (!forceRefresh) {
    const cached = readClientCache()
    if (cached) return cached
  }

  const url = forceRefresh ? '/api/stories?refresh=1' : '/api/stories'
  let attempt = await requestStoriesApi(url, signal)

  if (attempt.isHtml && !signal?.aborted) {
    await sleep(1000, signal)
    attempt = await requestStoriesApi(url, signal)
  }

  if (attempt.isHtml) {
    throw new Error(
      'Stories feed is not responding with JSON yet. Please try refreshing in a moment.',
    )
  }

  if (!attempt.payload) {
    throw new Error(`Invalid response from market stories API (HTTP ${attempt.status}).`)
  }

  if (!attempt.payload.ok) {
    throw new Error(
      attempt.payload.error || `Failed to load market stories (HTTP ${attempt.status}).`,
    )
  }

  writeClientCache(attempt.payload)
  return attempt.payload
}

export function formatStoryRelativeTime(timestampSec: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - timestampSec)
  if (diffSec < 60) return 'Just now'
  const totalMinutes = Math.floor(diffSec / 60)
  if (totalMinutes < 60) {
    return `${totalMinutes}m ago`
  }
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  if (hours < 24) {
    return hours < 3 && mins > 0 ? `${hours}h ${mins}m ago` : `${hours}h ago`
  }
  const days = Math.floor(hours / 24)
  return days === 1 ? '1d ago' : `${days}d ago`
}

export function formatStoryKarachiClock(publishedAt: string): string {
  const dt = new Date(publishedAt)
  if (Number.isNaN(dt.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Karachi',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(dt)
}
