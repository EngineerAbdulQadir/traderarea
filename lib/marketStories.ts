import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export type StoryCategory = 'Forex' | 'Economy' | 'Commodities' | 'Equities'

export interface MarketStory {
  id: string
  title: string
  url: string
  sourceUrl: string | null
  sourceDomain: string
  sourceName: string
  category: StoryCategory
  ffCategory: string
  publishedAt: string
  timestamp: number
  summary: string
  imageUrl: string | null
  mediaType: 'article' | 'video'
  hotScore: number
}

export interface MarketStoriesResult {
  ok: boolean
  fetchedAt: string
  source: 'Forex Factory'
  stories: MarketStory[]
  hotStories: MarketStory[]
  error?: string
}

const FF_DISCOVERY_FEEDS = [
  'https://news.google.com/rss/search?q=site:forexfactory.com/news+when:1d&hl=en-US&gl=US&ceid=US:en',
  'https://news.google.com/rss/search?q=site:forexfactory.com/news+when:7d&hl=en-US&gl=US&ceid=US:en',
] as const

const FEED_CACHE_TTL_MS = 90 * 1000
const FORCE_COOLDOWN_MS = 10 * 1000
const ENRICH_TOP_COUNT = 28
const ENRICH_CONCURRENCY = 7

const FEED_DISK_CACHE_PATH = path.join(os.tmpdir(), 'traders-area-ff-stories-feed-v2.json')
const STORY_META_CACHE_PATH = path.join(os.tmpdir(), 'traders-area-ff-stories-meta-v2.json')

const HIGH_SIGNAL_KEYWORDS = [
  'fed',
  'fomc',
  'powell',
  'rate',
  'inflation',
  'cpi',
  'ppi',
  'pce',
  'nfp',
  'nonfarm',
  'payroll',
  'jobs',
  'employment',
  'ecb',
  'boe',
  'boj',
  'rba',
  'boc',
  'snb',
  'central bank',
  'dollar',
  'usd',
  'eur/usd',
  'eurusd',
  'gbp/usd',
  'gbpusd',
  'usd/jpy',
  'usdjpy',
  'gold',
  'xau',
  'oil',
  'crude',
  'opec',
  'yield',
  'treasury',
  'tariff',
  'gdp',
  'recession',
  'pmi',
  'forex',
  'fx',
]

interface RawFfRssEntry {
  guid: string
  gnUrl: string
  title: string
  publishedAtMs: number
}

interface EnrichedFfMeta {
  ffUrl: string
  sourceUrl: string | null
  sourceDomain: string
  summary: string
  imageUrl: string | null
  mediaType: 'article' | 'video'
  ffCategory: string
  postedTimestamp: number | null
  resolvedAt: number
}

interface CachedStoriesFeed {
  fetchedAt: string
  fetchedAtMs: number
  expiresAt: number
  stories: MarketStory[]
  hotStories: MarketStory[]
}

let memoryFeedCache: CachedStoriesFeed | null = null
let metaMemoryCache: Map<string, EnrichedFfMeta> | null = null
let inFlightFetch: Promise<CachedStoriesFeed> | null = null

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
}

function decodeEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&([a-zA-Z]+);/g, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
}

function cleanText(raw: string): string {
  const decoded = decodeEntities(raw)
  const noTags = decoded
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(noTags)
    .replace(/\(\s*full story\s*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const match = block.match(re)
  return match ? match[1].trim() : ''
}

function inferCategory(title: string, summary: string, ffCategory: string): StoryCategory {
  const text = `${title} ${summary} ${ffCategory}`.toLowerCase()
  if (
    /\b(eur\/usd|eurusd|gbp\/usd|gbpusd|usd\/jpy|usdjpy|aud\/usd|usd\/cad|usd\/chf|nzd\/usd|eur\/gbp|forex|fx|dollar index|dxy|greenback|yen|euro|sterling|swiss franc|loonie)\b/.test(
      text,
    )
  ) {
    return 'Forex'
  }
  if (
    /\b(gold|silver|xau|crude|oil|brent|wti|opec|natural gas|copper|commodity|commodities|hormuz|mine)\b/.test(
      text,
    )
  ) {
    return 'Commodities'
  }
  if (
    /\b(nvidia|apple|microsoft|alphabet|google|meta|amazon|tesla|openai|anthropic|s&p 500|nasdaq|dow|stock|shares|equity|equities|10-q|earnings|ipo)\b/.test(
      text,
    )
  ) {
    return 'Equities'
  }
  return 'Economy'
}

function computeHotScore(story: Omit<MarketStory, 'hotScore'>, nowMs: number): number {
  const ageHours = Math.max(0, (nowMs - story.timestamp * 1000) / (3600 * 1000))
  const recencyScore = Math.max(0, 64 - ageHours * 2.1)

  const haystack = `${story.title} ${story.summary}`.toLowerCase()
  let keywordScore = 0
  for (const kw of HIGH_SIGNAL_KEYWORDS) {
    if (haystack.includes(kw)) keywordScore += 7
  }
  keywordScore = Math.min(35, keywordScore)

  const summaryBonus = story.summary.length >= 80 ? 22 : story.summary.length > 0 ? 10 : 0
  const imageBonus = story.imageUrl ? 12 : 0
  const catLower = story.ffCategory.toLowerCase()
  const ffCatBonus =
    catLower.includes('high impact')
      ? 14
      : catLower.includes('medium impact')
        ? 9
        : catLower.includes('fundamental')
          ? 8
          : catLower.includes('breaking')
            ? 6
            : 2

  return (
    Math.round((recencyScore + keywordScore + summaryBonus + imageBonus + ffCatBonus) * 10) / 10
  )
}

function normalizeFfCategory(raw: string): string {
  const cleaned = cleanText(raw)
    .replace(/([a-z])([A-Z])/g, '$1 · $2')
    .trim()
  return cleaned || 'Market News'
}

function extractSourceLabel(fromHref: string | null, fromText: string | null, hasTwitter: boolean): {
  sourceDomain: string
  sourceUrl: string | null
} {
  if (fromText) {
    const label = cleanText(fromText)
      .replace(/^From\s+/i, '')
      .trim()
    if (label) {
      return {
        sourceDomain: label,
        sourceUrl: fromHref ? decodeEntities(fromHref) : null,
      }
    }
  }
  if (fromHref) {
    try {
      const parsed = new URL(decodeEntities(fromHref))
      return {
        sourceDomain: parsed.hostname.replace(/^www\./i, ''),
        sourceUrl: parsed.toString(),
      }
    } catch {
      // Ignore malformed href
    }
  }
  if (hasTwitter) {
    return { sourceDomain: 'x.com', sourceUrl: null }
  }
  return { sourceDomain: 'forexfactory.com', sourceUrl: null }
}

async function loadMetaCache(): Promise<Map<string, EnrichedFfMeta>> {
  if (metaMemoryCache) return metaMemoryCache
  const map = new Map<string, EnrichedFfMeta>()
  try {
    const raw = await fs.readFile(STORY_META_CACHE_PATH, 'utf8')
    const parsed = JSON.parse(raw) as Record<string, EnrichedFfMeta>
    if (parsed && typeof parsed === 'object') {
      const cutoff = Date.now() - 7 * 24 * 3600 * 1000
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.ffUrl === 'string' && v.resolvedAt > cutoff) {
          map.set(k, v)
        }
      }
    }
  } catch {
    // Cache doesn't exist yet
  }
  metaMemoryCache = map
  return map
}

async function saveMetaCache(map: Map<string, EnrichedFfMeta>): Promise<void> {
  try {
    const obj: Record<string, EnrichedFfMeta> = {}
    // Keep up to 160 newest entries
    const entries = Array.from(map.entries())
      .sort((a, b) => b[1].resolvedAt - a[1].resolvedAt)
      .slice(0, 160)
    for (const [k, v] of entries) {
      obj[k] = v
    }
    await fs.writeFile(STORY_META_CACHE_PATH, JSON.stringify(obj), 'utf8')
  } catch {
    // Non-fatal
  }
}

async function readFeedDiskCache(): Promise<CachedStoriesFeed | null> {
  try {
    const raw = await fs.readFile(FEED_DISK_CACHE_PATH, 'utf8')
    const parsed = JSON.parse(raw) as CachedStoriesFeed
    if (
      parsed &&
      Array.isArray(parsed.stories) &&
      Array.isArray(parsed.hotStories) &&
      typeof parsed.expiresAt === 'number'
    ) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

async function writeFeedDiskCache(entry: CachedStoriesFeed): Promise<void> {
  try {
    await fs.writeFile(FEED_DISK_CACHE_PATH, JSON.stringify(entry), 'utf8')
  } catch {
    // Non-fatal
  }
}

async function resolveAndEnrichFfStory(entry: RawFfRssEntry): Promise<EnrichedFfMeta | null> {
  try {
    const gnRes = await fetch(entry.gnUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(5000),
    })
    if (!gnRes.ok) return null
    const gnHtml = await gnRes.text()

    const sig = gnHtml.match(/data-n-a-sg="([^"]+)"/)?.[1]
    const ts = gnHtml.match(/data-n-a-ts="([^"]+)"/)?.[1]
    const id = gnHtml.match(/data-n-a-id="([^"]+)"/)?.[1]
    if (!sig || !ts || !id) return null

    const body = new URLSearchParams({
      'f.req': JSON.stringify([
        [
          [
            'Fbv4je',
            JSON.stringify([
              'garturlreq',
              [
                ['en-US', 'US', ['FINANCE_TOP_INDICES', 'WEB_TEST_1_0_0'], null, null, 1, 1, 'US:en', null, 180, null, null, null, null, null, 0, null, null, [1608992183, 723341000]],
                'en-US',
                'US',
                1,
                [2, 3, 4, 8],
                1,
                0,
                '655000234',
                0,
                0,
                null,
                0,
              ],
              id,
              Number(ts),
              sig,
            ]),
            null,
            'generic',
          ],
        ],
      ]),
    })

    const batchRes = await fetch(
      'https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
        body,
        signal: AbortSignal.timeout(5000),
      },
    )
    if (!batchRes.ok) return null

    const batchTxt = await batchRes.text()
    const payloadLine = batchTxt.split('\n').find((line) => line.startsWith('[['))
    if (!payloadLine) return null

    const outer = JSON.parse(payloadLine) as unknown[][]
    const innerRaw = outer?.[0]?.[2]
    if (typeof innerRaw !== 'string') return null
    const inner = JSON.parse(innerRaw) as unknown[]
    const resolvedUrl = typeof inner?.[1] === 'string' ? inner[1] : ''
    if (!resolvedUrl || !resolvedUrl.includes('forexfactory.com/news/')) return null

    const canonicalFfUrl = resolvedUrl.replace(/\/amp\/?$/i, '')
    const ampUrl = resolvedUrl.endsWith('/amp')
      ? resolvedUrl
      : `${canonicalFfUrl.replace(/\/$/, '')}/amp`
    const ampCdnUrl = ampUrl.replace(
      /^https?:\/\//i,
      'https://www-forexfactory-com.cdn.ampproject.org/c/s/',
    )

    const ampRes = await fetch(ampCdnUrl, {
      signal: AbortSignal.timeout(5500),
    })

    if (!ampRes.ok) {
      return {
        ffUrl: canonicalFfUrl,
        sourceUrl: null,
        sourceDomain: 'forexfactory.com',
        summary: '',
        imageUrl: null,
        mediaType: 'article',
        ffCategory: 'Market News',
        postedTimestamp: null,
        resolvedAt: Date.now(),
      }
    }

    const ampHtml = await ampRes.text()
    const storySection = ampHtml.match(/<section class=story>[\s\S]*?<\/section>/i)?.[0] ?? ''
    const statsSection = ampHtml.match(/<section class=stats>[\s\S]*?<\/section>/i)?.[0] ?? ''

    const fromMatch = storySection.match(
      /<a\b[^>]*class=(?:"from"|from)[^>]*href=(?:"([^"]+)"|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/i,
    )
    const fromHref = fromMatch?.[1] ?? fromMatch?.[2] ?? null
    const fromText = fromMatch?.[3] ?? null

    const tweetIdMatch = storySection.match(
      /<amp-twitter[^>]*data-tweetid=(?:"([^"]+)"|([^\s>]+))/i,
    )
    const tweetId = tweetIdMatch?.[1] ?? tweetIdMatch?.[2] ?? null

    const ytMatch = storySection.match(
      /<amp-youtube[^>]*data-videoid=(?:"([^"]+)"|([^\s>]+))/i,
    )
    const youtubeId = ytMatch?.[1] ?? ytMatch?.[2] ?? null

    const { sourceDomain, sourceUrl } = extractSourceLabel(
      fromHref,
      fromText,
      Boolean(tweetId),
    )

    const resolvedSourceUrl =
      sourceUrl || (tweetId ? `https://x.com/i/web/status/${tweetId}` : null)

    const thumbMatch = storySection.match(
      /src=["']?(https:\/\/assets-faireconomy-media\.cdn\.ampproject\.org\/i\/s\/assets\.faireconomy\.media\/nfs\/(?:public|npd)\/[^"'\s>]+)["']?/i,
    )
    const imageUrl =
      thumbMatch?.[1] ??
      (youtubeId ? `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg` : null)

    const videoCaption =
      storySection.match(/<p\b[^>]*class="video-caption[^"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? ''
    const articleParagraph =
      storySection.match(/<p\b[^>]*style="font-size:\s*13\.44px[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? ''

    let summary = cleanText(videoCaption || articleParagraph)
    if (summary.length > 360) {
      summary = `${summary.slice(0, 357).replace(/\s+\S*$/, '')}…`
    }

    const rawCat = statsSection.match(/Category:\s*([^<\n]+)/i)?.[1] ?? ''
    const ffCategory = normalizeFfCategory(rawCat)

    const postedSecStr = statsSection.match(/timestamp-seconds=(\d+)/i)?.[1]
    const postedTimestamp = postedSecStr ? Number(postedSecStr) : null

    const mediaType: 'article' | 'video' =
      youtubeId || /youtube\.com|youtu\.be|vimeo\.com/i.test(resolvedSourceUrl ?? '')
        ? 'video'
        : 'article'

    return {
      ffUrl: canonicalFfUrl,
      sourceUrl: resolvedSourceUrl,
      sourceDomain,
      summary,
      imageUrl,
      mediaType,
      ffCategory,
      postedTimestamp: Number.isFinite(postedTimestamp) ? postedTimestamp : null,
      resolvedAt: Date.now(),
    }
  } catch {
    return null
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0

  async function worker() {
    while (nextIndex < items.length) {
      const idx = nextIndex
      nextIndex += 1
      results[idx] = await fn(items[idx])
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker())
  await Promise.all(workers)
  return results
}

function parseGoogleFfRss(xml: string, nowMs: number): RawFfRssEntry[] {
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []
  const out: RawFfRssEntry[] = []

  for (const block of blocks) {
    const rawTitle = cleanText(extractTag(block, 'title'))
    const title = rawTitle.replace(/\s*-\s*Forex Factory$/i, '').trim()
    if (!title) continue

    const link = decodeEntities(extractTag(block, 'link')).trim()
    if (!link || !/^https?:\/\//i.test(link)) continue

    const guid = cleanText(extractTag(block, 'guid')) || link
    const pubMs = Date.parse(extractTag(block, 'pubDate').trim())
    if (!Number.isFinite(pubMs)) continue
    if (nowMs - pubMs > 8 * 24 * 3600 * 1000) continue
    if (pubMs - nowMs > 3600 * 1000) continue

    out.push({ guid, gnUrl: link, title, publishedAtMs: pubMs })
  }

  return out
}

async function fetchForexFactoryStories(forceRefresh: boolean): Promise<CachedStoriesFeed> {
  const nowMs = Date.now()

  if (!forceRefresh && memoryFeedCache && memoryFeedCache.expiresAt > nowMs) {
    return memoryFeedCache
  }

  if (forceRefresh && memoryFeedCache && nowMs - memoryFeedCache.fetchedAtMs < FORCE_COOLDOWN_MS) {
    return memoryFeedCache
  }

  if (!memoryFeedCache) {
    const disk = await readFeedDiskCache()
    if (disk) {
      memoryFeedCache = disk
      if (!forceRefresh && disk.expiresAt > nowMs) {
        return disk
      }
    }
  }

  if (inFlightFetch) {
    return inFlightFetch
  }

  inFlightFetch = (async () => {
    try {
      const settled = await Promise.allSettled(
        FF_DISCOVERY_FEEDS.map(async (url) => {
          const res = await fetch(url, {
            headers: {
              Accept: 'application/rss+xml, application/xml, text/xml, */*',
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            },
            signal: AbortSignal.timeout(8000),
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return parseGoogleFfRss(await res.text(), nowMs)
        }),
      )

      const rawMap = new Map<string, RawFfRssEntry>()
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue
        for (const item of result.value) {
          const normTitle = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
          const existing = rawMap.get(normTitle)
          if (!existing || item.publishedAtMs > existing.publishedAtMs) {
            rawMap.set(normTitle, item)
          }
        }
      }

      if (rawMap.size === 0) {
        if (memoryFeedCache && memoryFeedCache.stories.length > 0) {
          return memoryFeedCache
        }
        throw new Error('Unable to fetch Forex Factory news stories right now.')
      }

      const sortedRaw = Array.from(rawMap.values())
        .sort((a, b) => b.publishedAtMs - a.publishedAtMs)
        .slice(0, 90)

      const metaCache = await loadMetaCache()
      const toEnrich = sortedRaw
        .slice(0, ENRICH_TOP_COUNT)
        .filter((entry) => !metaCache.has(entry.guid))

      if (toEnrich.length > 0) {
        const enrichedList = await mapWithConcurrency(
          toEnrich,
          ENRICH_CONCURRENCY,
          resolveAndEnrichFfStory,
        )
        let added = 0
        enrichedList.forEach((meta, idx) => {
          if (meta) {
            metaCache.set(toEnrich[idx].guid, meta)
            added += 1
          }
        })
        if (added > 0) {
          await saveMetaCache(metaCache)
        }
      }

      const stories: MarketStory[] = sortedRaw.map((entry) => {
        const meta = metaCache.get(entry.guid)
        const timestamp = meta?.postedTimestamp ?? Math.floor(entry.publishedAtMs / 1000)
        const publishedAt = new Date(timestamp * 1000).toISOString()
        const ffCategory = meta?.ffCategory ?? 'Market News'
        const summary = meta?.summary ?? ''
        const category = inferCategory(entry.title, summary, ffCategory)

        const base: Omit<MarketStory, 'hotScore'> = {
          id: meta?.ffUrl ?? entry.guid,
          title: entry.title,
          url: meta?.ffUrl ?? entry.gnUrl,
          sourceUrl: meta?.sourceUrl ?? null,
          sourceDomain: meta?.sourceDomain ?? 'forexfactory.com',
          sourceName: 'Forex Factory',
          category,
          ffCategory,
          publishedAt,
          timestamp,
          summary,
          imageUrl: meta?.imageUrl ?? null,
          mediaType: meta?.mediaType ?? 'article',
        }

        return {
          ...base,
          hotScore: computeHotScore(base, nowMs),
        }
      })

      stories.sort((a, b) => b.timestamp - a.timestamp || b.hotScore - a.hotScore)

      const recentWithSummary = stories
        .filter((s) => s.summary.length >= 40)
        .sort((a, b) => b.hotScore - a.hotScore || b.timestamp - a.timestamp)

      const hotStories =
        recentWithSummary.length >= 6
          ? recentWithSummary.slice(0, 6)
          : [...stories]
              .sort((a, b) => b.hotScore - a.hotScore || b.timestamp - a.timestamp)
              .slice(0, 6)

      const fresh: CachedStoriesFeed = {
        fetchedAt: new Date().toISOString(),
        fetchedAtMs: Date.now(),
        expiresAt: Date.now() + FEED_CACHE_TTL_MS,
        stories,
        hotStories,
      }

      memoryFeedCache = fresh
      await writeFeedDiskCache(fresh)
      return fresh
    } catch (err) {
      if (memoryFeedCache && memoryFeedCache.stories.length > 0) {
        return memoryFeedCache
      }
      throw err
    } finally {
      inFlightFetch = null
    }
  })()

  return inFlightFetch
}

export async function getMarketStories(options?: {
  forceRefresh?: boolean
}): Promise<MarketStoriesResult> {
  try {
    const cached = await fetchForexFactoryStories(Boolean(options?.forceRefresh))
    return {
      ok: true,
      fetchedAt: cached.fetchedAt,
      source: 'Forex Factory',
      stories: cached.stories,
      hotStories: cached.hotStories,
    }
  } catch (err) {
    return {
      ok: false,
      fetchedAt: new Date().toISOString(),
      source: 'Forex Factory',
      stories: [],
      hotStories: [],
      error: err instanceof Error ? err.message : 'Unable to load Forex Factory stories.',
    }
  }
}
