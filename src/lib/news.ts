import { addDays, dateToISO, parseISODate } from '@/lib/dates'

export type NewsImpact = 'high' | 'medium' | 'low' | 'holiday'

export interface NewsEvent {
  id: string
  title: string
  indicator: string
  country: string
  currency: string
  date: string
  timestamp: number
  impact: NewsImpact
  actual: string
  forecast: string
  previous: string
  unit: string
  period: string
  source: string
  sourceUrl: string
  comment: string
}

export interface NewsFeedResult {
  ok: boolean
  from: string
  to: string
  fetchedAt: string
  source: 'Forex Factory'
  events: NewsEvent[]
  upcomingEvents?: NewsEvent[]
  error?: string
}

export const NEWS_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'AUD',
  'CAD',
  'CHF',
  'NZD',
  'CNY',
] as const

export const KARACHI_TIMEZONE = 'Asia/Karachi'

const CLIENT_CACHE_PREFIX = 'ta:ff-news:v5-usd-hm:'
const CLIENT_CACHE_TTL_MS = 2 * 60 * 1000

const karachiDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: KARACHI_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const karachiTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: KARACHI_TIMEZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})

function readClientCache(key: string): NewsFeedResult | null {
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { expiresAt: number; payload: NewsFeedResult }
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

function writeClientCache(key: string, payload: NewsFeedResult): void {
  try {
    window.sessionStorage.setItem(
      key,
      JSON.stringify({ expiresAt: Date.now() + CLIENT_CACHE_TTL_MS, payload }),
    )
  } catch {
    // Ignore storage quota errors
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

async function requestJsonApi<T>(
  url: string,
  signal?: AbortSignal,
): Promise<{ payload: T | null; isHtml: boolean; status: number }> {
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
    const parsed = JSON.parse(rawText) as T
    return { payload: parsed, isHtml: false, status: response.status }
  } catch {
    return { payload: null, isHtml: false, status: response.status }
  }
}

export async function fetchMarketNews(
  from: string,
  to: string,
  signal?: AbortSignal,
  forceRefresh = false,
): Promise<NewsFeedResult> {
  const cacheKey = `${CLIENT_CACHE_PREFIX}${from}:${to}`
  if (!forceRefresh) {
    const cached = readClientCache(cacheKey)
    if (cached) return cached
  }

  const params = new URLSearchParams({ from, to })
  const url = `/api/news?${params.toString()}`

  let attempt = await requestJsonApi<NewsFeedResult>(url, signal)

  if (attempt.isHtml && !signal?.aborted) {
    await sleep(1000, signal)
    attempt = await requestJsonApi<NewsFeedResult>(url, signal)
  }

  if (attempt.isHtml) {
    throw new Error(
      'News API is not responding with JSON yet. If the app was just updated, please refresh in a moment.',
    )
  }

  if (!attempt.payload) {
    throw new Error(`Invalid response from economic calendar API (HTTP ${attempt.status}).`)
  }

  if (!attempt.payload.ok) {
    throw new Error(
      attempt.payload.error || `Failed to load economic calendar (HTTP ${attempt.status}).`,
    )
  }

  writeClientCache(cacheKey, attempt.payload)
  return attempt.payload
}

/**
 * Returns today's YYYY-MM-DD date in Karachi, Pakistan (Asia/Karachi, UTC+5).
 */
export function karachiTodayISO(now: Date = new Date()): string {
  return karachiDateFormatter.format(now)
}

/**
 * Returns Sunday–Saturday bounds for the current Forex Factory week around `todayIso`.
 */
export function getKarachiWeekRange(todayIso: string): { from: string; to: string } {
  const dt = parseISODate(todayIso)
  const dow = dt.getDay() // 0 = Sun ... 6 = Sat
  const sunday = addDays(dt, -dow)
  const saturday = addDays(sunday, 6)
  return {
    from: dateToISO(sunday),
    to: dateToISO(saturday),
  }
}

/**
 * Converts a UTC ISO timestamp to YYYY-MM-DD in Karachi, Pakistan (Asia/Karachi).
 */
export function eventKarachiIsoDate(utcIso: string): string {
  const dt = new Date(utcIso)
  if (Number.isNaN(dt.getTime())) return utcIso.slice(0, 10)
  return karachiDateFormatter.format(dt)
}

/**
 * Formats a UTC ISO timestamp in Karachi, Pakistan (Asia/Karachi) with AM/PM.
 */
export function formatEventKarachiTime(utcIso: string): string {
  const dt = new Date(utcIso)
  if (Number.isNaN(dt.getTime())) return '—'
  return karachiTimeFormatter.format(dt)
}

export function formatKarachiDayHeading(iso: string): string {
  const dt = parseISODate(iso)
  return dt.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
}

export function formatRelativeRelease(
  timestampSec: number,
  nowMs: number = Date.now(),
): { label: string; state: 'released' | 'soon' | 'upcoming' } {
  const diffSec = timestampSec - Math.floor(nowMs / 1000)
  if (diffSec <= -60) return { label: 'Released', state: 'released' }
  if (diffSec <= 60) return { label: 'Now', state: 'soon' }
  const totalMin = Math.ceil(diffSec / 60)
  if (totalMin < 60) {
    return { label: `in ${totalMin}m`, state: totalMin <= 30 ? 'soon' : 'upcoming' }
  }
  const hours = Math.floor(totalMin / 60)
  const mins = totalMin % 60
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    const remHours = hours % 24
    return {
      label: remHours ? `in ${days}d ${remHours}h` : `in ${days}d`,
      state: 'upcoming',
    }
  }
  return {
    label: mins ? `in ${hours}h ${mins}m` : `in ${hours}h`,
    state: 'upcoming',
  }
}

export function formatLiveCountdown(
  timestampSec: number,
  nowMs: number = Date.now(),
): { text: string; state: 'live' | 'soon' | 'upcoming' } {
  const diffSec = Math.floor(timestampSec - nowMs / 1000)
  if (diffSec <= 0) {
    return { text: 'LIVE NOW', state: 'live' }
  }
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const mins = Math.floor((diffSec % 3600) / 60)
  const secs = diffSec % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  const state = diffSec <= 1800 ? 'soon' : 'upcoming'
  if (days > 0) {
    return { text: `${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`, state }
  }
  if (hours > 0) {
    return { text: `${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`, state }
  }
  return { text: `${pad(mins)}m ${pad(secs)}s`, state }
}

export function impactLabel(impact: NewsImpact): string {
  if (impact === 'high') return 'High'
  if (impact === 'medium') return 'Medium'
  if (impact === 'holiday') return 'Holiday'
  return 'Low'
}

export interface GoldImpactDecode {
  mode: 'numeric' | 'speech'
  highLabel: string
  highTone: 'pos' | 'neg'
  lowLabel: string
  lowTone: 'pos' | 'neg'
  shortRule: string
}

const SPEECH_RE = /\b(speaks?|speech|testif(?:y|ies|ied)|minutes|statement|press conference|beige book)\b/i
const INVERSE_USD_RE = /\b(unemployment|jobless claims|continuing claims|job cuts|layoffs)\b/i

/**
 * Decodes how a USD economic release typically moves XAU/USD (Gold):
 * - Strong USD data -> Gold Bearish (down)
 * - Weak USD data -> Gold Bullish (up)
 * - Inverse indicators (Unemployment Claims / Unemployment Rate): higher reading = weak USD = Gold Bullish
 */
export function decodeGoldImpact(title: string): GoldImpactDecode {
  if (SPEECH_RE.test(title)) {
    return {
      mode: 'speech',
      highLabel: 'Hawkish → Gold Bearish',
      highTone: 'neg',
      lowLabel: 'Dovish → Gold Bullish',
      lowTone: 'pos',
      shortRule: 'Hawkish → Gold ↓ · Dovish → Gold ↑',
    }
  }

  if (INVERSE_USD_RE.test(title)) {
    return {
      mode: 'numeric',
      highLabel: 'Comes High → Gold Bullish',
      highTone: 'pos',
      lowLabel: 'Comes Low → Gold Bearish',
      lowTone: 'neg',
      shortRule: 'High → Gold ↑ · Low → Gold ↓',
    }
  }

  return {
    mode: 'numeric',
    highLabel: 'Comes High → Gold Bearish',
    highTone: 'neg',
    lowLabel: 'Comes Low → Gold Bullish',
    lowTone: 'pos',
    shortRule: 'High → Gold ↓ · Low → Gold ↑',
  }
}

/**
 * Groups all USD High/Medium releases occurring at the earliest upcoming timestamp.
 */
export function getNextNewsGroup(
  events: NewsEvent[],
  nowMs: number = Date.now(),
): NewsEvent[] {
  const nowSec = Math.floor(nowMs / 1000)
  const upcoming = events
    .filter((ev) => ev.timestamp > nowSec - 60)
    .sort((a, b) => a.timestamp - b.timestamp || a.title.localeCompare(b.title))
  if (!upcoming.length) return []
  const nextTs = upcoming[0].timestamp
  return upcoming.filter((ev) => ev.timestamp === nextTs)
}
