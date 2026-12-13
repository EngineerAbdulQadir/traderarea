import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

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

interface FeedSpec {
  name: string
  url: string
  mode: 'direct' | 'gn_wire' | 'gn_ff'
  strictGeoOnly?: boolean
}

const STORY_FEEDS: FeedSpec[] = [
  // Official & Tier-1 Direct Publisher RSS Feeds (100% authentic publisher <pubDate>)
  {
    name: 'Federal Reserve',
    url: 'https://www.federalreserve.gov/feeds/press_monetary.xml',
    mode: 'direct',
  },
  {
    name: 'CNBC',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100727362',
    mode: 'direct',
  },
  {
    name: 'CNBC',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
    mode: 'direct',
  },
  {
    name: 'CNBC',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258',
    mode: 'direct',
  },
  {
    name: 'CNBC',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839069',
    mode: 'direct',
  },
  {
    name: 'Financial Times',
    url: 'https://www.ft.com/markets?format=rss',
    mode: 'direct',
  },
  {
    name: 'MarketWatch',
    url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories',
    mode: 'direct',
  },
  {
    name: 'Investing.com',
    url: 'https://www.investing.com/rss/news.rss',
    mode: 'direct',
  },
  {
    name: 'Investing.com',
    url: 'https://www.investing.com/rss/news_1.rss',
    mode: 'direct',
  },
  {
    name: 'Investing.com',
    url: 'https://www.investing.com/rss/news_11.rss',
    mode: 'direct',
  },
  {
    name: 'Investing.com',
    url: 'https://www.investing.com/rss/news_14.rss',
    mode: 'direct',
  },
  {
    name: 'Investing.com',
    url: 'https://www.investing.com/rss/news_25.rss',
    mode: 'direct',
  },
  {
    name: 'BBC News',
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    mode: 'direct',
  },
  {
    name: 'Al Jazeera',
    url: 'https://www.aljazeera.com/xml/rss/all.xml',
    mode: 'direct',
    strictGeoOnly: true,
  },
  // Tier-1 Wires via Google News (strictly restricted to authorized financial domains)
  {
    name: 'Tier-1 Wires',
    url: 'https://news.google.com/rss/search?q=(site:reuters.com+OR+site:bloomberg.com+OR+site:wsj.com+OR+site:fxstreet.com+OR+site:barrons.com)+(Fed+OR+FOMC+OR+ECB+OR+BOJ+OR+BOE+OR+inflation+OR+CPI+OR+rates+OR+yields+OR+Trump+OR+tariffs+OR+war+OR+Iran+OR+Hormuz+OR+gold+OR+oil+OR+stocks+OR+dollar)+when:2d&hl=en-US&gl=US&ceid=US:en',
    mode: 'gn_wire',
  },
  {
    name: 'Forex Factory',
    url: 'https://news.google.com/rss/search?q=site:forexfactory.com/news+when:2d&hl=en-US&gl=US&ceid=US:en',
    mode: 'gn_ff',
  },
]

const FEED_CACHE_TTL_MS = 2 * 60 * 1000
const FORCE_COOLDOWN_MS = 10 * 1000
const MAX_AGE_MS = 5 * 24 * 3600 * 1000

const FEED_DISK_CACHE_PATH = path.join(os.tmpdir(), 'traders-area-authorized-stories-v6.json')

const AUTHORIZED_SOURCE_RE =
  /^(forex factory|reuters|bloomberg|bloomberg\.com|wsj|the wall street journal|wall street journal|financial times|ft|cnbc|marketwatch|barron'?s|investing\.com|fxstreet|forex\.com|federal reserve|bbc|bbc news|associated press|ap news|afp|afp\.com|al jazeera|the economist|yahoo finance|s&p global|euronews|euronews\.com)$/i

const NOISE_REJECT_RE =
  /\b(gold and blue|black and gold|gold medal|gold buckle|olympic|rodeo|calfroping|ncaa|nfl|nba|nhl|mlb|fifa|wvu|graduates|graduation|obituary|facebook|tiktok|celebrity|movie|box office|netflix|spotify|gaming|ai shelf|iphone|retail shelf|in 2023|lake powell|el ni[nñ]o|reservoir|drought|suicide|school closure|school closures|journalists|archives|museum|celebrates|anniversary|horoscope|recipe|travel guide|weather forecast|arrested|murder trial|tire inflation|black wall street|national monument|hidden cost of trading|wrong stock market data|golf course|escaped.*zoo|tiger.*zoo|fleeing a riot|finfluencer|retirement accounts)\b/i

const NON_NEWS_TITLE_RE = /^(news|market news|forex factory|home|crude oil futures|gold futures)$/i

const CENTRAL_BANK_RE =
  /\b(fed|fomc|federal reserve|jerome powell|chair powell|kevin warsh|warsh|waller|bowman|williams|cook|ecb|european central bank|lagarde|boj|bank of japan|ueda|boe|bank of england|bailey|pboc|rba|rbnz|boc|bank of canada|snb|central bank|central banks|rate cut|rate cuts|rate hike|rate hikes|interest rate|interest rates|monetary policy|dovish|hawkish|not qe|qe\b|qt\b|quantitative easing|quantitative tightening)\b/i

const MACRO_RE =
  /\b(inflation|cpi|pce|ppi|nonfarm|payroll|payrolls|unemployment|jobless|jobs report|gdp|pmi|ism|retail sales|treasury yield|treasury yields|bond yield|bond yields|us yields|sovereign debt|national debt|fiscal deficit|debt ceiling|government shutdown|recession|stagflation|credit crunch|banking crisis|bank run|stimulus|economy|economic)\b/i

const POLICY_GEO_RE =
  /\b(trump|white house|tariff|tariffs|trade deal|trade truce|trade war|xi jinping|bessent|treasury secretary|sanctions|war|airstrike|airstrikes|missile|missiles|military strike|strikes|ceasefire|peace deal|truce|hormuz|red sea|nuclear|blockade|tanker|pipeline|escalat|retaliat|pentagon|nato|regime change|expands attacks)\b/i

const GEO_MARKET_CONTEXT_RE =
  /\b(iran|israel|ukraine|russia|putin|zelensky|zelenskyy|hormuz|red sea|middle east|china|taiwan|nato|oil|gold|market|markets|economy|tariff|trade|dollar|stocks|energy|shipping|supply|sanctions|shutdown|debt|lng|gas)\b/i

const COMMODITIES_RE =
  /\b(gold price|gold prices|spot gold|gold bars|bullion|xau|xau\/usd|silver price|crude oil|brent|wti|oil prices|opec|opec\+|natural gas|lng|commodities|safe[- ]haven|oil)\b/i

const MARKETS_RE =
  /\b(s&p 500|nasdaq|dow jones|wall street|stock market|stocks|equities|global stocks|bond market|treasuries|dollar index|dxy|greenback|usd\b|eurusd|usdjpy|gbpusd|fx market|currency|currencies|vix|volatility|sell[- ]off|selloff|market crash|liquidity|fiat currency|dollar debasement|shares|investors|ipo|acquisition|merger|buyout|earnings|dividend)\b/i

// Impact tier triggers
const HIGH_IMPACT_RE =
  /\b(fomc|federal reserve|fed\s+(cut|hike|hold|pause|decision|issues|statement)|jerome powell|chair powell|rate decision|rate cut|rate cuts|rate hike|rate hikes|ecb.*(hike|cut|rate)|boe.*(hike|cut|rate)|boj.*(hike|cut|rate)|cpi|pce|ppi|nonfarm|payroll|payrolls|gdp|recession|stagflation|tariff|tariffs|trade war|war\b|airstrike|airstrikes|missile|missiles|hormuz|blockade|ceasefire|peace deal|sanctions|shutdown|debt ceiling|banking crisis|crash|plunge|plunges|surge|surges|soars|tumbles|collapses|record high|expands attacks|throttle.*oil|oil exports)\b/i

const MEDIUM_IMPACT_RE =
  /\b(central bank|fed|ecb|boe|boj|yield|yields|treasury|treasuries|inflation|unemployment|jobs|pmi|ism|outlook|forecast|projections|opec|crude oil|brent|wti|gold|xau|bullion|dollar|dxy|s&p 500|nasdaq|dow|wall street|stock market|equities|stimulus|china|trump|trade deal|truce|energy crisis|lng|oil exports)\b/i

// Horizon classifiers
const LONG_TERM_RE =
  /\b(long[- ]term|structural|secular|multi[- ]year|decade|2027|2028|2029|2030|de-dollarization|dedollarization|reserve currency|debt trajectory|fiscal sustainability|supercycle|aging demographics|energy transition|long run)\b/i

const MID_TERM_RE =
  /\b(outlook|forecast|next week|next month|quarter|quarterly|q1|q2|q3|q4|2026|projections|dot plot|summary of economic projections|months ahead|within months|in months|over the coming|path of rates|rate path|negotiations|talks|upcoming|preparing to|extends|truce|guidance|year ahead|week ahead)\b/i

const SHORT_TERM_RE =
  /\b(today|now|live|breaking|surges|jumps|plunges|slides|drops|tumbles|slips|rebounds|rallies|falls|fell|spikes|hits|struck|hit|claims|ahead of|after data|intraday|session|minutes|decision|locked in|unexpectedly)\b/i

const BULLISH_GOLD_RE =
  /\b(rate cut|rate cuts|dovish|restarts.*qe|not qe|quantitative easing|escalat|airstrike|missile|strike|sanctions|tariff.*threat|trade war|debasement|buys.*gold|gold.*rally|gold.*surge|gold.*jumps|haven|ceasefire violation)\b/i

const BEARISH_GOLD_RE =
  /\b(rate hike|rate hikes|more hikes|hawkish|tightening|ceasefire(?!\s+violation)|peace deal|tariff truce|trade deal|stop escalating|gold.*fell|gold.*drops|gold.*decline|yields rise|rise in.*bond yields)\b/i

interface RawRssEntry {
  guid: string
  link: string
  title: string
  summary: string
  sourceLabel: string
  publishedAtMs: number
  mode: FeedSpec['mode']
  strictGeoOnly?: boolean
}

interface CachedFeed {
  fetchedAt: string
  fetchedAtMs: number
  expiresAt: number
  stories: MarketStory[]
}

let memoryFeedCache: CachedFeed | null = null
let inFlightFetch: Promise<CachedFeed> | null = null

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

function parseRssTimestampMs(rawDate: string): number {
  const trimmed = decodeEntities(rawDate).trim()
  if (!trimmed) return Number.NaN
  // Investing.com emits "YYYY-MM-DD HH:MM:SS" in UTC without timezone suffix
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return Date.parse(`${trimmed.replace(' ', 'T')}Z`)
  }
  return Date.parse(trimmed)
}

function canonicalSourceName(raw: string): string {
  const s = raw.trim()
  if (/^wsj$/i.test(s) || /wall street journal/i.test(s)) return 'Wall Street Journal'
  if (/^ft$/i.test(s) || /^financial times$/i.test(s)) return 'Financial Times'
  if (/^bloomberg/i.test(s)) return 'Bloomberg'
  if (/^afp/i.test(s)) return 'AFP'
  if (/^ap news$|^associated press$/i.test(s)) return 'Associated Press'
  if (/^bbc/i.test(s)) return 'BBC News'
  if (/^euronews/i.test(s)) return 'Euronews'
  if (/^barron/i.test(s)) return "Barron's"
  return s
}

function inferHorizon(text: string, topic: StoryTopic): StoryHorizon {
  if (LONG_TERM_RE.test(text)) return 'long'
  if (SHORT_TERM_RE.test(text) && !MID_TERM_RE.test(text)) return 'short'
  if (MID_TERM_RE.test(text)) return 'mid'
  if (topic === 'Central Banks' || topic === 'Macro') return 'mid'
  return 'short'
}

function inferImpact(text: string, isFf: boolean): StoryImpact {
  if (HIGH_IMPACT_RE.test(text)) return 'high'
  if (isFf || MEDIUM_IMPACT_RE.test(text)) return 'medium'
  return 'low'
}

function classifyMarketStory(
  entry: RawRssEntry,
  summary: string,
): { topic: StoryTopic; horizon: StoryHorizon; impact: StoryImpact; score: number } | null {
  const text = `${entry.title} ${summary}`
  if (NON_NEWS_TITLE_RE.test(entry.title.trim())) return null
  if (NOISE_REJECT_RE.test(text)) return null

  const isFf = entry.mode === 'gn_ff'
  const isCentralBank = CENTRAL_BANK_RE.test(text)
  const isMacro = MACRO_RE.test(text)
  const isPolicyGeo = POLICY_GEO_RE.test(text) && GEO_MARKET_CONTEXT_RE.test(text)
  const isCommodities = COMMODITIES_RE.test(text)
  const isMarkets = MARKETS_RE.test(text)

  if (entry.strictGeoOnly && !isPolicyGeo && !isCommodities) {
    return null
  }

  const matchCount =
    Number(isCentralBank) +
    Number(isMacro) +
    Number(isPolicyGeo) +
    Number(isCommodities) +
    Number(isMarkets)

  // Every story (even from authorized sources) must relate to markets/economy/macro/geopolitics
  if (!isFf && matchCount === 0) return null

  // For Policy & Geo without explicit economic/market keyword, ensure clear market-relevant geo trigger
  if (
    !isFf &&
    isPolicyGeo &&
    !isCentralBank &&
    !isMacro &&
    !isCommodities &&
    !isMarkets &&
    !/\b(tariff|sanction|war|airstrike|missile|ceasefire|hormuz|red sea|trade|oil|gold|china|iran|ukraine|russia|shutdown|debt|lng)\b/i.test(
      text,
    )
  ) {
    return null
  }

  let topic: StoryTopic = 'Markets'
  if (isCentralBank && (CENTRAL_BANK_RE.test(entry.title) || !isCommodities)) {
    topic = 'Central Banks'
  } else if (isCommodities && COMMODITIES_RE.test(entry.title)) {
    topic = 'Commodities'
  } else if (isMacro && (MACRO_RE.test(entry.title) || !isPolicyGeo)) {
    topic = 'Macro'
  } else if (isPolicyGeo) {
    topic = 'Policy & Geo'
  } else if (isCommodities) {
    topic = 'Commodities'
  } else {
    topic = 'Markets'
  }

  const horizon = inferHorizon(text, topic)
  const impact = inferImpact(text, isFf)

  let score = isFf ? 18 : 12
  if (impact === 'high') score += 30
  else if (impact === 'medium') score += 16
  if (isCentralBank) score += 20
  if (isMacro) score += 16
  if (isPolicyGeo) score += 16
  if (isCommodities) score += 14
  if (summary.length >= 60) score += 6

  return { topic, horizon, impact, score }
}

function inferGoldBias(title: string, summary: string, topic: StoryTopic): GoldBias {
  if (topic === 'Markets' && !/\b(gold|xau|bullion|fed|rate|yield|dollar|dxy|war|tariff)\b/i.test(title)) {
    return 'watch'
  }
  const text = `${title} ${summary}`
  const bull = BULLISH_GOLD_RE.test(text)
  const bear = BEARISH_GOLD_RE.test(text)
  if (bull && !bear) return 'bullish'
  if (bear && !bull) return 'bearish'
  return 'watch'
}

async function readFeedDiskCache(): Promise<CachedFeed | null> {
  try {
    const raw = await fs.readFile(FEED_DISK_CACHE_PATH, 'utf8')
    const parsed = JSON.parse(raw) as CachedFeed
    if (parsed && Array.isArray(parsed.stories) && typeof parsed.expiresAt === 'number') {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

async function writeFeedDiskCache(entry: CachedFeed): Promise<void> {
  try {
    await fs.writeFile(FEED_DISK_CACHE_PATH, JSON.stringify(entry), 'utf8')
  } catch {
    // Non-fatal
  }
}

function parseRssFeed(xml: string, spec: FeedSpec, nowMs: number): RawRssEntry[] {
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []
  const out: RawRssEntry[] = []

  for (const block of blocks) {
    const rawTitle = cleanText(extractTag(block, 'title'))
    const rawSource = cleanText(extractTag(block, 'source'))
    let strippedTitle = rawTitle

    if (spec.mode === 'gn_ff') {
      strippedTitle = rawTitle.replace(/\s*-\s*Forex Factory$/i, '').trim()
    } else if (spec.mode === 'gn_wire' && rawSource && rawTitle.endsWith(` - ${rawSource}`)) {
      strippedTitle = rawTitle.slice(0, -(` - ${rawSource}`).length).trim()
    }

    if (!strippedTitle) continue

    const link = decodeEntities(extractTag(block, 'link')).trim()
    if (!link || !/^https?:\/\//i.test(link)) continue

    const guid = cleanText(extractTag(block, 'guid')) || link
    const pubMs = parseRssTimestampMs(extractTag(block, 'pubDate'))
    if (!Number.isFinite(pubMs)) continue

    // Strictly reject items older than MAX_AGE_MS or more than 1h in the future
    if (nowMs - pubMs > MAX_AGE_MS) continue
    if (pubMs - nowMs > 3600 * 1000) continue

    const rawSourceName =
      spec.mode === 'direct'
        ? spec.name
        : spec.mode === 'gn_ff'
          ? 'Forex Factory'
          : rawSource

    if (!rawSourceName || !AUTHORIZED_SOURCE_RE.test(rawSourceName)) continue

    let summary = cleanText(extractTag(block, 'description'))
    if (summary === strippedTitle || summary.startsWith(strippedTitle)) {
      summary = ''
    }
    if (summary.length > 260) {
      summary = `${summary.slice(0, 257).replace(/\s+\S*$/, '')}…`
    }

    out.push({
      guid,
      link,
      title: strippedTitle,
      summary,
      sourceLabel: canonicalSourceName(rawSourceName),
      publishedAtMs: pubMs,
      mode: spec.mode,
      strictGeoOnly: spec.strictGeoOnly,
    })
  }

  return out
}

function normalizeHeadlineKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 7)
    .join(' ')
}

async function fetchHighImpactStories(forceRefresh: boolean): Promise<CachedFeed> {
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
        STORY_FEEDS.map(async (feed) => {
          const res = await fetch(feed.url, {
            headers: {
              Accept: 'application/rss+xml, application/xml, text/xml, */*',
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            },
            signal: AbortSignal.timeout(7000),
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return parseRssFeed(await res.text(), feed, nowMs)
        }),
      )

      const deduped = new Map<string, RawRssEntry>()
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue
        for (const item of result.value) {
          if (NON_NEWS_TITLE_RE.test(item.title) || NOISE_REJECT_RE.test(item.title)) continue
          const key = normalizeHeadlineKey(item.title)
          if (!key) continue
          const existing = deduped.get(key)
          if (!existing) {
            deduped.set(key, item)
            continue
          }
          // Prefer direct publisher RSS over Google News wrappers so timestamps are exact
          const itemPriority = item.mode === 'direct' ? 3 : item.mode === 'gn_wire' ? 2 : 1
          const existingPriority =
            existing.mode === 'direct' ? 3 : existing.mode === 'gn_wire' ? 2 : 1
          if (
            itemPriority > existingPriority ||
            (itemPriority === existingPriority && item.publishedAtMs > existing.publishedAtMs)
          ) {
            deduped.set(key, item)
          }
        }
      }

      if (deduped.size === 0) {
        if (memoryFeedCache && memoryFeedCache.stories.length > 0) {
          return memoryFeedCache
        }
        throw new Error('Unable to fetch authorized market stories right now.')
      }

      const candidates = Array.from(deduped.values()).sort(
        (a, b) => b.publishedAtMs - a.publishedAtMs,
      )

      const stories: MarketStory[] = []
      const nowSec = Math.floor(nowMs / 1000)

      for (const entry of candidates) {
        const timestamp = Math.floor(entry.publishedAtMs / 1000)
        const ageMs = nowMs - timestamp * 1000
        if (ageMs > MAX_AGE_MS || timestamp - nowSec > 3600) continue

        const summary = entry.summary
        const classified = classifyMarketStory(entry, summary)
        if (!classified) continue

        const ageHours = Math.max(0, ageMs / (3600 * 1000))
        const recencyScore = Math.max(0, 60 - ageHours * 1.35)

        stories.push({
          id: entry.guid,
          title: entry.title,
          url: entry.link,
          sourceName: entry.sourceLabel,
          topic: classified.topic,
          horizon: classified.horizon,
          impact: classified.impact,
          goldBias: inferGoldBias(entry.title, summary, classified.topic),
          publishedAt: new Date(timestamp * 1000).toISOString(),
          timestamp,
          summary,
          impactScore: Math.round((recencyScore + classified.score) * 10) / 10,
        })
      }

      // Strictly newest-first by authentic publication timestamp
      stories.sort((a, b) => b.timestamp - a.timestamp || b.impactScore - a.impactScore)

      const trimmed = stories.slice(0, 120)
      const fresh: CachedFeed = {
        fetchedAt: new Date().toISOString(),
        fetchedAtMs: Date.now(),
        expiresAt: Date.now() + FEED_CACHE_TTL_MS,
        stories: trimmed,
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
    const cached = await fetchHighImpactStories(Boolean(options?.forceRefresh))
    return {
      ok: true,
      fetchedAt: cached.fetchedAt,
      stories: cached.stories,
    }
  } catch (err) {
    return {
      ok: false,
      fetchedAt: new Date().toISOString(),
      stories: [],
      error: err instanceof Error ? err.message : 'Unable to load authorized market stories.',
    }
  }
}
