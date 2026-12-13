import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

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

interface ForexFactoryItem {
  title?: string
  country?: string
  date?: string
  impact?: string
  forecast?: string
  previous?: string
  actual?: string
}

interface TradingViewActualItem {
  id?: string | number
  title?: string
  indicator?: string
  country?: string
  currency?: string
  date?: string
  importance?: number
  actual?: number | string | null
  forecast?: number | string | null
  previous?: number | string | null
  unit?: string
  source?: string
  comment?: string
}

const FF_CALENDAR_URLS = [
  'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
] as const
const TV_COUNTRIES = 'US'
const CACHE_TTL_MS = 30 * 60 * 1000
const TV_CACHE_TTL_MS = 2 * 60 * 1000
const RATE_LIMIT_COOLDOWN_MS = 30 * 1000
const DISK_CACHE_PATH = path.join(os.tmpdir(), 'traders-area-ff-calendar-v1.json')
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

interface CachedWeek {
  fetchedAt: string
  expiresAt: number
  events: NewsEvent[]
}

let memoryCache: CachedWeek | null = null
let inFlightFetch: Promise<CachedWeek> | null = null
let rateLimitedUntil = 0

const tvActualCache = new Map<string, { expiresAt: number; items: TradingViewActualItem[] }>()

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}

function mapImpact(impact: string | undefined): NewsImpact {
  const norm = String(impact ?? '').trim().toLowerCase()
  if (norm === 'high') return 'high'
  if (norm === 'medium') return 'medium'
  if (norm === 'holiday' || norm === 'non-economic') return 'holiday'
  return 'low'
}

function normalizeEvent(raw: ForexFactoryItem, index: number): NewsEvent | null {
  const dateStr = typeof raw.date === 'string' ? raw.date.trim() : ''
  if (!dateStr) return null
  const ms = Date.parse(dateStr)
  if (!Number.isFinite(ms)) return null

  const title = String(raw.title ?? '').trim()
  if (!title) return null

  const rawCountry = String(raw.country ?? '').trim()
  const currency =
    rawCountry.toLowerCase() === 'all' || !rawCountry ? 'ALL' : rawCountry.toUpperCase()

  return {
    id: `${dateStr}-${currency}-${title}-${index}`,
    title,
    indicator: title,
    country: currency,
    currency,
    date: new Date(ms).toISOString(),
    timestamp: Math.floor(ms / 1000),
    impact: mapImpact(raw.impact),
    actual: String(raw.actual ?? '').trim(),
    forecast: String(raw.forecast ?? '').trim(),
    previous: String(raw.previous ?? '').trim(),
    unit: '',
    period: '',
    source: 'Forex Factory',
    sourceUrl: 'https://www.forexfactory.com/calendar',
    comment: '',
  }
}

async function readDiskCache(): Promise<CachedWeek | null> {
  try {
    const raw = await fs.readFile(DISK_CACHE_PATH, 'utf8')
    const parsed = JSON.parse(raw) as CachedWeek
    if (parsed && Array.isArray(parsed.events) && typeof parsed.expiresAt === 'number') {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

async function writeDiskCache(entry: CachedWeek): Promise<void> {
  try {
    await fs.writeFile(DISK_CACHE_PATH, JSON.stringify(entry), 'utf8')
  } catch {
    // Non-fatal if tmp storage is unavailable
  }
}

async function fetchJsonFromFeed(url: string): Promise<ForexFactoryItem[]> {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    signal: AbortSignal.timeout(10000),
  })

  const contentType = response.headers.get('content-type') || ''
  if (!response.ok || !contentType.includes('application/json')) {
    const isRateLimited = response.status === 429 || !contentType.includes('application/json')
    throw new Error(
      isRateLimited
        ? 'Forex Factory rate limit reached (max 2 requests per 5 minutes). Please retry in a few minutes.'
        : `Forex Factory feed returned HTTP ${response.status}.`,
    )
  }

  const rawList = (await response.json()) as ForexFactoryItem[]
  if (!Array.isArray(rawList)) {
    throw new Error('Unexpected response format from Forex Factory feed.')
  }
  return rawList
}

async function fetchForexFactoryWeek(): Promise<CachedWeek> {
  const now = Date.now()
  if (memoryCache && memoryCache.expiresAt > now) {
    return memoryCache
  }

  if (!memoryCache) {
    const disk = await readDiskCache()
    if (disk) {
      memoryCache = disk
      if (disk.expiresAt > now) {
        return disk
      }
    }
  }

  if (now < rateLimitedUntil) {
    if (memoryCache && memoryCache.events.length > 0) {
      return memoryCache
    }
    throw new Error(
      'Forex Factory rate limit reached (max 2 requests per 5 minutes). Please retry in a few minutes.',
    )
  }

  if (inFlightFetch) {
    return inFlightFetch
  }

  inFlightFetch = (async () => {
    try {
      let rawList: ForexFactoryItem[] | null = null
      let lastError: unknown = null

      for (const url of FF_CALENDAR_URLS) {
        try {
          rawList = await fetchJsonFromFeed(url)
          break
        } catch (err) {
          lastError = err
        }
      }

      if (!rawList) {
        rateLimitedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS
        if (memoryCache && memoryCache.events.length > 0) {
          return memoryCache
        }
        throw lastError instanceof Error
          ? lastError
          : new Error('Unable to reach Forex Factory calendar feed.')
      }

      const events: NewsEvent[] = []
      rawList.forEach((item, index) => {
        const normalized = normalizeEvent(item, index)
        if (normalized) events.push(normalized)
      })

      events.sort((a, b) => a.timestamp - b.timestamp || a.title.localeCompare(b.title))

      const fresh: CachedWeek = {
        fetchedAt: new Date().toISOString(),
        expiresAt: Date.now() + CACHE_TTL_MS,
        events,
      }
      memoryCache = fresh
      rateLimitedUntil = 0
      await writeDiskCache(fresh)
      return fresh
    } catch (err) {
      if (memoryCache && memoryCache.events.length > 0) {
        return memoryCache
      }
      throw err
    } finally {
      inFlightFetch = null
    }
  })()

  return inFlightFetch
}

const COUNTRY_SYNONYMS: Record<string, string[]> = {
  german: ['de'],
  french: ['fr'],
  italian: ['it'],
  spanish: ['es'],
  eurozone: ['eu'],
}

function normalizeTitleTokens(raw: string): {
  tokens: Set<string>
  period: string
  countryTag: string
} {
  let clean = raw
    .toLowerCase()
    .replace(/m\/m/g, ' mom ')
    .replace(/q\/q/g, ' qoq ')
    .replace(/y\/y/g, ' yoy ')
    .replace(/preliminary/g, ' prelim ')
    .replace(/non-manufacturing/g, ' nonmanufacturing ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

  let period = ''
  if (/\bmom\b/.test(clean)) period = 'mom'
  else if (/\bqoq\b/.test(clean)) period = 'qoq'
  else if (/\byoy\b/.test(clean)) period = 'yoy'

  let countryTag = ''
  for (const word of Object.keys(COUNTRY_SYNONYMS)) {
    if (clean.includes(word)) {
      countryTag = word
      break
    }
  }

  const stopWords = new Set([
    'growth',
    'rate',
    'index',
    'final',
    's',
    'a',
    'the',
    'of',
    'to',
    'in',
    'nbs',
    'ism',
    'caixin',
    'flash',
    'revised',
  ])

  const tokens = new Set(
    clean
      .split(/\s+/)
      .filter((t) => t.length > 0 && !stopWords.has(t)),
  )
  return { tokens, period, countryTag }
}

function formatTvActual(actual: number | string | null | undefined, unit: string | undefined): string {
  if (actual === null || actual === undefined || actual === '') return ''
  const str = typeof actual === 'number' ? String(Number(actual.toFixed(4))) : String(actual).trim()
  if (!str) return ''
  const u = (unit ?? '').trim()
  if (!u || str.endsWith(u)) return str
  if (u === '%' || u === 'K' || u === 'M' || u === 'B') return `${str}${u}`
  return `${str} ${u}`
}

function tvCurrencyMatches(ffCurrency: string, tv: TradingViewActualItem): boolean {
  const tvCcy = String(tv.currency ?? '').trim().toUpperCase()
  const tvCountry = String(tv.country ?? '').trim().toUpperCase()
  if (tvCcy === ffCurrency) return true
  if (ffCurrency === 'EUR' && ['EU', 'DE', 'FR', 'IT', 'ES'].includes(tvCountry)) return true
  return false
}

async function fetchTradingViewActuals(fromIso: string, toIso: string): Promise<TradingViewActualItem[]> {
  const cacheKey = `${fromIso}_${toIso}`
  const hit = tvActualCache.get(cacheKey)
  if (hit && hit.expiresAt > Date.now()) {
    return hit.items
  }

  const queryFrom = `${fromIso}T00:00:00.000Z`
  const queryTo = `${toIso}T23:59:59.000Z`
  const url = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(queryFrom)}&to=${encodeURIComponent(queryTo)}&countries=${TV_COUNTRIES}`

  try {
    const response = await fetch(url, {
      headers: {
        Origin: 'https://www.tradingview.com',
        Referer: 'https://www.tradingview.com/',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; TradersArea/2.0)',
      },
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return []
    const json = (await response.json()) as { result?: TradingViewActualItem[] }
    const items = Array.isArray(json?.result) ? json.result : []
    tvActualCache.set(cacheKey, { expiresAt: Date.now() + TV_CACHE_TTL_MS, items })
    return items
  } catch {
    return []
  }
}

function findBestActualMatch(
  ffEvent: NewsEvent,
  tvItems: TradingViewActualItem[],
): string {
  const ffInfo = normalizeTitleTokens(ffEvent.title)
  if (ffInfo.tokens.size === 0) return ''

  let bestScore = 0
  let bestActual = ''

  for (const tv of tvItems) {
    if (tv.actual === null || tv.actual === undefined || tv.actual === '') continue
    if (!tvCurrencyMatches(ffEvent.currency, tv)) continue

    const tvMs = tv.date ? Date.parse(tv.date) : NaN
    if (!Number.isFinite(tvMs)) continue
    if (Math.abs(tvMs / 1000 - ffEvent.timestamp) > 900) continue

    const tvRawTitle = String(tv.title ?? tv.indicator ?? '').trim()
    if (!tvRawTitle) continue
    const tvInfo = normalizeTitleTokens(tvRawTitle)

    // Period must match if Forex Factory specifies mom/qoq/yoy
    if (ffInfo.period && tvInfo.period && ffInfo.period !== tvInfo.period) continue

    // If FF specifies a Eurozone member country (e.g. German/French/Italian), require matching country
    if (ffInfo.countryTag) {
      const expectedCodes = COUNTRY_SYNONYMS[ffInfo.countryTag] ?? []
      const tvCountry = String(tv.country ?? '').trim().toLowerCase()
      if (!expectedCodes.includes(tvCountry) && !tvInfo.tokens.has(ffInfo.countryTag)) {
        continue
      }
    }

    let overlap = 0
    for (const tok of ffInfo.tokens) {
      if (tvInfo.tokens.has(tok)) overlap += 1
    }

    const recall = overlap / ffInfo.tokens.size
    const precision = overlap / Math.max(1, tvInfo.tokens.size)
    // Require strong recall so mismatched items like "Company Pre-Tax Profits" never attach falsely
    if (recall >= 0.75 && precision >= 0.5) {
      const score = recall * 2 + precision
      if (score > bestScore) {
        bestScore = score
        bestActual = formatTvActual(tv.actual, tv.unit)
      }
    }
  }

  return bestActual
}

function isUsdHighOrMedium(ev: NewsEvent): boolean {
  return ev.currency === 'USD' && (ev.impact === 'high' || ev.impact === 'medium')
}

const TV_NOISE_RE =
  /\b(bill auction|note auction|bond auction|tips auction|crude oil|gasoline|distillate|natural gas|baker hughes|monthly budget|wholesale inventories|business inventories|import prices|export prices|consumer credit|tic net|redbook|mba mortgage|mortgage applications|vehicle sales|wasde|ibd\/tipp|nahb|nfib)\b/i

function tvItemsToNewsEvents(tvItems: TradingViewActualItem[]): NewsEvent[] {
  const result: NewsEvent[] = []
  tvItems.forEach((tv, index) => {
    const ccy = String(tv.currency ?? '').trim().toUpperCase()
    const country = String(tv.country ?? '').trim().toUpperCase()
    if (ccy !== 'USD' && country !== 'US') return

    const impNum = typeof tv.importance === 'number' ? tv.importance : -1
    if (impNum < 0) return
    const hasForecast = tv.forecast !== null && tv.forecast !== undefined && tv.forecast !== ''
    if (impNum === 0 && !hasForecast) return

    const rawTitle = String(tv.title ?? tv.indicator ?? '').trim()
    if (!rawTitle) return
    if (impNum === 0 && TV_NOISE_RE.test(rawTitle)) return

    const ms = tv.date ? Date.parse(tv.date) : NaN
    if (!Number.isFinite(ms)) return

    const impact: NewsImpact = impNum >= 1 ? 'high' : 'medium'
    result.push({
      id: `tv-${tv.id ?? index}-${ms}`,
      title: rawTitle,
      indicator: String(tv.indicator ?? rawTitle).trim(),
      country: 'USD',
      currency: 'USD',
      date: new Date(ms).toISOString(),
      timestamp: Math.floor(ms / 1000),
      impact,
      actual: formatTvActual(tv.actual, tv.unit),
      forecast: formatTvActual(tv.forecast, tv.unit),
      previous: formatTvActual(tv.previous, tv.unit),
      unit: String(tv.unit ?? ''),
      period: '',
      source: 'Forex Factory',
      sourceUrl: 'https://www.forexfactory.com/calendar',
      comment: String(tv.comment ?? ''),
    })
  })
  return result.sort((a, b) => a.timestamp - b.timestamp || a.title.localeCompare(b.title))
}

export async function getUsdNewsForRange(fromIso: string, toIso: string): Promise<{
  fetchedAt: string
  events: NewsEvent[]
  upcomingEvents: NewsEvent[]
}> {
  const paddedFrom = shiftIsoDate(fromIso, -1)
  const paddedTo = shiftIsoDate(toIso, 1)
  const startMs = Date.parse(`${paddedFrom}T00:00:00.000Z`)
  const endMs = Date.parse(`${paddedTo}T23:59:59.999Z`)
  const nowSec = Math.floor(Date.now() / 1000)

  const week = await fetchForexFactoryWeek()
  const ffUsdEvents = week.events.filter(isUsdHighOrMedium)
  const upcomingEvents = ffUsdEvents.filter((ev) => ev.timestamp > nowSec - 60)

  const ffInRange = ffUsdEvents.filter((ev) => {
    const ms = ev.timestamp * 1000
    return ms >= startMs && ms <= endMs
  })

  // Check if FF week covers the requested past/range dates; if not (e.g. Saturday rollover),
  // supplement with TradingView US High/Medium macro releases.
  const ffMinMs = ffUsdEvents.length ? ffUsdEvents[0].timestamp * 1000 : Infinity
  const needsTvEvents = ffInRange.length === 0 || startMs < ffMinMs - 12 * 3600 * 1000
  const needsActuals = ffInRange.some(
    (ev) => !ev.actual && ev.timestamp <= nowSec,
  )

  let events = ffInRange
  if (needsTvEvents || needsActuals) {
    const tvItems = await fetchTradingViewActuals(paddedFrom, paddedTo)
    if (tvItems.length > 0) {
      if (needsActuals) {
        events = events.map((ev) => {
          if (ev.actual || ev.timestamp > nowSec) return ev
          const matchedActual = findBestActualMatch(ev, tvItems)
          return matchedActual ? { ...ev, actual: matchedActual } : ev
        })
      }
      if (needsTvEvents) {
        const tvEvents = tvItemsToNewsEvents(tvItems).filter((ev) => {
          const ms = ev.timestamp * 1000
          return ms >= startMs && ms <= endMs
        })
        if (events.length === 0) {
          events = tvEvents
        } else {
          // Merge only TV events for dates earlier than FF's earliest event so we never duplicate
          const olderTv = tvEvents.filter((ev) => ev.timestamp * 1000 < ffMinMs - 6 * 3600 * 1000)
          if (olderTv.length > 0) {
            events = [...olderTv, ...events].sort(
              (a, b) => a.timestamp - b.timestamp || a.title.localeCompare(b.title),
            )
          }
        }
      }
    }
  }

  return {
    fetchedAt: week.fetchedAt,
    events,
    upcomingEvents,
  }
}

export async function getMarketNews(params: {
  from?: string
  to?: string
}): Promise<NewsFeedResult> {
  const today = new Date().toISOString().slice(0, 10)
  const from = params.from && ISO_DATE_RE.test(params.from) ? params.from : today
  const to = params.to && ISO_DATE_RE.test(params.to) ? params.to : from

  const orderedFrom = from <= to ? from : to
  const orderedTo = from <= to ? to : from

  try {
    const { fetchedAt, events, upcomingEvents } = await getUsdNewsForRange(orderedFrom, orderedTo)
    return {
      ok: true,
      from: orderedFrom,
      to: orderedTo,
      fetchedAt,
      source: 'Forex Factory',
      events,
      upcomingEvents,
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to reach Forex Factory calendar feed.'
    return {
      ok: false,
      from: orderedFrom,
      to: orderedTo,
      fetchedAt: new Date().toISOString(),
      source: 'Forex Factory',
      events: [],
      upcomingEvents: [],
      error: message,
    }
  }
}
