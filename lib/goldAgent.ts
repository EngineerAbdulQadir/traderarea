import crypto from 'node:crypto'
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai'
import { getMarketNews, type NewsEvent } from './marketNews.ts'
import { getMarketStories, type MarketStory } from './marketStories.ts'

export type FundamentalBias = 'Bullish' | 'Bearish' | 'Neutral'
export type BiasConfidence = 'High' | 'Medium' | 'Low'
export type JournalAlignment = 'Aligned' | 'Caution' | 'Conflict'

export interface QuoteSnapshot {
  label: string
  symbol: string
  price: number
  changePct: number
  unit: 'usd' | 'index' | 'pct'
}

export interface HorizonView {
  bias: FundamentalBias
  confidence: BiasConfidence
  reason: string
}

export interface BriefNewsItem {
  title: string
  actual: string
  forecast: string
  previous: string
  impactOnGold: string
}

export interface BriefStoryDriver {
  headline: string
  source: string
  url: string
  takeaway: string
  horizon: string
}

export interface AgentTraderContext {
  accountTitle?: string
  accountStage?: string
  startingBalance?: number
  rules?: {
    target?: number
    daily?: number
    max?: number
    days?: number
  }
  metrics?: {
    totalTrades: number
    winRate: number
    profitFactor: number
    netPnl: number
    avgWin: number
    avgLoss: number
    maxDrawdownPct: number
    greenDays: number
    redDays: number
    goldTrades: number
    goldWinRate: number
    goldNetPnl: number
    longCount: number
    longWinRate: number
    longNetPnl: number
    shortCount: number
    shortWinRate: number
    shortNetPnl: number
    bestHourLabel?: string
    worstHourLabel?: string
    bestDayName?: string
    worstDayName?: string
    todayTradesCount: number
    todayNetPnl: number
  }
  recentTrades?: Array<{
    date: string
    openTime: string
    instrument: string
    side: string
    pnl: number
    rMultiple: number
    playbook?: string
    note?: string
  }>
  journal?: {
    todayIso: string
    todayPlanText?: string
    todayPlanBias?: string
    todayNoteText?: string
    recentNotes?: Array<{
      date: string
      planBias?: string
      planFollowed?: string
      planText?: string
      noteText?: string
    }>
  }
}

export interface MarketDriverPoint {
  factor: string
  effect: 'Bullish' | 'Bearish' | 'Mixed'
  detail: string
}

export interface GoldMarketBrief {
  generatedAt: string
  triggerReason: 'daily' | 'post-news' | 'manual'
  triggerLabel: string
  regimeLabel: string
  marketCondition: string
  goldLeadSummary: string
  marketDrivers?: MarketDriverPoint[]
  horizons: {
    shortTerm: HorizonView
    midTerm: HorizonView
    longTerm: HorizonView
  }
  newsReview: {
    summary: string
    keyReleases: BriefNewsItem[]
    nextCatalyst: string
  }
  storiesReview: {
    summary: string
    keyDrivers: BriefStoryDriver[]
  }
  journalAndMetrics: {
    alignment: JournalAlignment
    summary: string
    observations: string[]
    actionRule: string
  }
  invalidation: string
  quotes: {
    gold?: QuoteSnapshot
    dxy?: QuoteSnapshot
    us10y?: QuoteSnapshot
  }
  groundingSources: Array<{ title: string; url: string }>
}

export interface GoldBriefApiResponse {
  ok: boolean
  cached?: boolean
  brief?: GoldMarketBrief
  error?: string
  code?: 'MISSING_KEY' | 'AUTH_ERROR' | 'RATE_LIMIT' | 'UPSTREAM_ERROR'
}

const CACHE_TTL_MS = 15 * 60 * 1000
const SEARCH_COOLDOWN_MS = 30 * 60 * 1000
const KARACHI_TZ = 'Asia/Karachi'
const briefCache = new Map<string, { expiresAt: number; brief: GoldMarketBrief }>()
const inFlightRequests = new Map<string, Promise<GoldMarketBrief>>()
let searchQuotaDisabledUntil = 0

class GoldAgentError extends Error {
  statusCode: number
  code: NonNullable<GoldBriefApiResponse['code']>

  constructor(
    message: string,
    statusCode: number,
    code: NonNullable<GoldBriefApiResponse['code']>,
  ) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

function getKarachiTodayIso(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: KARACHI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

function getKarachiWeekBounds(todayIso: string): { from: string; to: string } {
  const [y, m, d] = todayIso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const dow = dt.getUTCDay()
  const sun = new Date(dt.getTime() - dow * 86400 * 1000)
  const sat = new Date(sun.getTime() + 6 * 86400 * 1000)
  return {
    from: sun.toISOString().slice(0, 10),
    to: sat.toISOString().slice(0, 10),
  }
}

function formatKarachiClock(utcIso: string): string {
  const dt = new Date(utcIso)
  if (Number.isNaN(dt.getTime())) return utcIso
  return new Intl.DateTimeFormat('en-US', {
    timeZone: KARACHI_TZ,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(dt)
}

async function fetchYahooQuote(
  symbol: string,
  label: string,
  unit: QuoteSnapshot['unit'],
): Promise<QuoteSnapshot | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2400)
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TradersArea/2.0)',
          Accept: 'application/json',
        },
      },
    )
    if (!res.ok) return undefined
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number
            chartPreviousClose?: number
            previousClose?: number
          }
          indicators?: {
            quote?: Array<{ close?: Array<number | null> }>
          }
        }>
      }
    }
    const result = json.chart?.result?.[0]
    const meta = result?.meta
    const price = Number(meta?.regularMarketPrice)
    if (!Number.isFinite(price) || price <= 0) return undefined

    const closes = (result?.indicators?.quote?.[0]?.close ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0,
    )
    const prev =
      closes.length >= 2
        ? closes[closes.length - 2]
        : Number(meta?.chartPreviousClose ?? meta?.previousClose)
    const changePct =
      Number.isFinite(prev) && prev > 0 ? ((price - prev) / prev) * 100 : 0

    return {
      label,
      symbol,
      price: Number(price.toFixed(unit === 'usd' ? 2 : 3)),
      changePct: Number(changePct.toFixed(2)),
      unit,
    }
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

async function fetchMacroQuotes(): Promise<GoldMarketBrief['quotes']> {
  const [spotGold, goldFutures, dxy, us10y] = await Promise.all([
    fetchYahooQuote('XAUUSD=X', 'XAU/USD', 'usd'),
    fetchYahooQuote('GC=F', 'Gold Futures', 'usd'),
    fetchYahooQuote('DX-Y.NYB', 'DXY', 'index'),
    fetchYahooQuote('^TNX', 'US 10Y', 'pct'),
  ])

  const gold = spotGold ?? goldFutures
  return {
    ...(gold ? { gold } : {}),
    ...(dxy ? { dxy } : {}),
    ...(us10y ? { us10y } : {}),
  }
}

function stripHtmlToArticleText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(nav|header|footer|aside)[\s\S]*?<\/\1>/gi, ' ')

  const paragraphs: string[] = []
  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi
  let match: RegExpExecArray | null
  while ((match = pRegex.exec(withoutScripts)) !== null) {
    const clean = match[1]
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ')
      .trim()

    if (clean.length >= 45 && !/cookie|subscribe|sign in|javascript|all rights reserved/i.test(clean)) {
      paragraphs.push(clean)
      if (paragraphs.join(' ').length >= 1600) break
    }
  }

  return paragraphs.join(' ').slice(0, 1700).trim()
}

const DIRECT_READABLE_HOSTS = [
  'federalreserve.gov',
  'cnbc.com',
  'investing.com',
  'marketwatch.com',
  'bbc.co.uk',
  'bbc.com',
  'aljazeera.com',
]

function isDirectReadableUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    if (host.includes('news.google.com')) return false
    return DIRECT_READABLE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`))
  } catch {
    return false
  }
}

async function fetchArticleExcerpt(url: string): Promise<string> {
  if (!isDirectReadableUrl(url)) return ''
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2200)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    })
    if (!res.ok) return ''
    const ctype = (res.headers.get('content-type') || '').toLowerCase()
    if (!ctype.includes('html')) return ''
    const html = await res.text()
    return stripHtmlToArticleText(html.slice(0, 180000))
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}

function deduplicateStories(stories: MarketStory[]): MarketStory[] {
  const kept: Array<{ story: MarketStory; tokens: Set<string> }> = []
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3),
    )

  for (const story of stories) {
    const tokens = tokenize(story.title)
    let duplicate = false
    for (const prev of kept) {
      let overlap = 0
      for (const tok of tokens) {
        if (prev.tokens.has(tok)) overlap += 1
      }
      const denom = Math.max(1, Math.min(tokens.size, prev.tokens.size))
      if (overlap / denom >= 0.62) {
        duplicate = true
        break
      }
    }
    if (!duplicate) {
      kept.push({ story, tokens })
    }
    if (kept.length >= 24) break
  }

  return kept.map((item) => item.story)
}

function detectTrigger(
  events: NewsEvent[],
  requestedTrigger?: string,
): { reason: 'daily' | 'post-news' | 'manual'; label: string } {
  const nowSec = Math.floor(Date.now() / 1000)
  const recentReleased = [...events]
    .filter((ev) => ev.timestamp <= nowSec && nowSec - ev.timestamp <= 3 * 3600 && Boolean(ev.actual))
    .sort((a, b) => b.timestamp - a.timestamp)

  if (recentReleased.length > 0) {
    const latest = recentReleased[0]
    return {
      reason: requestedTrigger === 'manual' ? 'manual' : 'post-news',
      label: `Post-${latest.title}`,
    }
  }

  return {
    reason: requestedTrigger === 'manual' ? 'manual' : 'daily',
    label: 'Daily Brief',
  }
}

function computeMacroFingerprint(
  events: NewsEvent[],
  stories: MarketStory[],
): string {
  const nowSec = Math.floor(Date.now() / 1000)
  const latestReleased = events
    .filter((ev) => ev.timestamp <= nowSec)
    .slice(-5)
    .map((ev) => `${ev.id}:${ev.actual}`)
    .join('|')
  const topStoryKey = stories
    .slice(0, 8)
    .map((s) => s.id)
    .join('|')
  return crypto.createHash('sha1').update(`v2:${latestReleased}::${topStoryKey}`).digest('hex').slice(0, 14)
}

function computeContextFingerprint(ctx: AgentTraderContext | undefined): string {
  return crypto
    .createHash('sha1')
    .update(JSON.stringify(ctx ?? {}))
    .digest('hex')
    .slice(0, 12)
}

function buildBriefPrompt(params: {
  nowIso: string
  karachiToday: string
  quotes: GoldMarketBrief['quotes']
  releasedEvents: NewsEvent[]
  upcomingEvents: NewsEvent[]
  stories: Array<{ story: MarketStory; excerpt: string }>
  traderContext?: AgentTraderContext
}): string {
  const { nowIso, karachiToday, quotes, releasedEvents, upcomingEvents, stories, traderContext } = params

  const quoteLines = [
    quotes.gold
      ? `- Gold (${quotes.gold.label}): $${quotes.gold.price.toFixed(2)} (${quotes.gold.changePct >= 0 ? '+' : ''}${quotes.gold.changePct}%)`
      : '- Gold: live quote unavailable (use Google Search if needed)',
    quotes.dxy
      ? `- US Dollar Index (DXY): ${quotes.dxy.price.toFixed(2)} (${quotes.dxy.changePct >= 0 ? '+' : ''}${quotes.dxy.changePct}%)`
      : '- DXY: live quote unavailable',
    quotes.us10y
      ? `- US 10Y Treasury Yield: ${quotes.us10y.price.toFixed(3)}% (${quotes.us10y.changePct >= 0 ? '+' : ''}${quotes.us10y.changePct}%)`
      : '- US 10Y Yield: live quote unavailable',
  ].join('\n')

  const releasedText = releasedEvents.length
    ? releasedEvents
        .slice(-14)
        .map(
          (ev) =>
            `- [${ev.impact.toUpperCase()} | ${formatKarachiClock(ev.date)} PKT] ${ev.title}: Actual=${ev.actual || 'pending'} | Forecast=${ev.forecast || '—'} | Previous=${ev.previous || '—'}`,
        )
        .join('\n')
    : '- No USD High/Medium releases have printed yet this week.'

  const upcomingText = upcomingEvents.length
    ? upcomingEvents
        .slice(0, 12)
        .map(
          (ev) =>
            `- [${ev.impact.toUpperCase()} | ${formatKarachiClock(ev.date)} PKT] ${ev.title}: Forecast=${ev.forecast || '—'} | Previous=${ev.previous || '—'}`,
        )
        .join('\n')
    : '- No remaining USD High/Medium events this week.'

  const storiesText = stories.length
    ? stories
        .map(({ story, excerpt }, i) => {
          const body = excerpt ? `Full-text excerpt: ${excerpt}` : `Summary: ${story.summary}`
          return `${i + 1}. [${story.impact.toUpperCase()} | ${story.horizon}-term | ${story.topic} | ${story.sourceName} | ${formatKarachiClock(story.publishedAt)} PKT]\n   Title: ${story.title}\n   URL: ${story.url}\n   ${body}`
        })
        .join('\n\n')
    : 'No recent authorized stories loaded.'

  const metricsBlock = traderContext?.metrics
    ? `Account: ${traderContext.accountTitle ?? 'Active Account'} (${traderContext.accountStage ?? 'Active'}), Starting Balance $${traderContext.startingBalance ?? 0}
Rules: Target $${traderContext.rules?.target ?? 0}, Daily Loss Limit $${traderContext.rules?.daily ?? 0}, Max Drawdown $${traderContext.rules?.max ?? 0}
Overall Metrics: ${traderContext.metrics.totalTrades} trades, Win Rate ${traderContext.metrics.winRate.toFixed(1)}%, Profit Factor ${traderContext.metrics.profitFactor.toFixed(2)}, Net P&L $${traderContext.metrics.netPnl.toFixed(2)}, Avg Win $${traderContext.metrics.avgWin.toFixed(2)}, Avg Loss $${traderContext.metrics.avgLoss.toFixed(2)}, Max DD ${traderContext.metrics.maxDrawdownPct.toFixed(2)}%, Green/Red Days ${traderContext.metrics.greenDays}/${traderContext.metrics.redDays}
Gold (XAU/USD) Specific: ${traderContext.metrics.goldTrades} trades, Win Rate ${traderContext.metrics.goldWinRate.toFixed(1)}%, Net P&L $${traderContext.metrics.goldNetPnl.toFixed(2)}
Direction Split: Longs (${traderContext.metrics.longCount}, WR ${traderContext.metrics.longWinRate.toFixed(1)}%, Net $${traderContext.metrics.longNetPnl.toFixed(2)}) vs Shorts (${traderContext.metrics.shortCount}, WR ${traderContext.metrics.shortWinRate.toFixed(1)}%, Net $${traderContext.metrics.shortNetPnl.toFixed(2)})
Timing Edge: Best Hour=${traderContext.metrics.bestHourLabel || 'n/a'}, Worst Hour=${traderContext.metrics.worstHourLabel || 'n/a'}, Best Day=${traderContext.metrics.bestDayName || 'n/a'}, Worst Day=${traderContext.metrics.worstDayName || 'n/a'}
Today's P&L so far: ${traderContext.metrics.todayTradesCount} trades, $${traderContext.metrics.todayNetPnl.toFixed(2)}`
    : 'No closed trade metrics logged yet on this account.'

  const recentTradesText = traderContext?.recentTrades?.length
    ? traderContext.recentTrades
        .slice(0, 10)
        .map(
          (t) =>
            `- ${t.date} ${t.openTime} ${t.instrument} ${t.side} | P&L $${t.pnl.toFixed(2)} (${t.rMultiple.toFixed(2)}R)${t.playbook ? ` | Playbook: ${t.playbook}` : ''}${t.note ? ` | Note: ${t.note.slice(0, 140)}` : ''}`,
        )
        .join('\n')
    : 'No recent trades logged.'

  const journalNotesText = traderContext?.journal?.recentNotes?.length
    ? traderContext.journal.recentNotes
        .map(
          (n) =>
            `- ${n.date}: PlanBias=${n.planBias || 'none'}, Followed=${n.planFollowed || 'unreviewed'}${n.planText ? ` | Plan: ${n.planText.slice(0, 220)}` : ''}${n.noteText ? ` | Review: ${n.noteText.slice(0, 220)}` : ''}`,
        )
        .join('\n')
    : 'No recent daily journal reflections logged.'

  return `You are a senior institutional Gold (XAU/USD) macro & trading execution analyst inside Traders Area.
Current UTC time: ${nowIso}
Trader Local Date (PKT): ${karachiToday}

CRITICAL ANALYTICAL RULES:
1. Keep the OBJECTIVE GOLD FUNDAMENTAL BIAS (shortTerm, midTerm, longTerm) 100% independent of the user's personal metrics. Personal wins/losses NEVER make Gold fundamentally bullish or bearish—only macro data, yields, USD, central bank policy, and geopolitical/risk flows do.
2. Review the FULL week of USD releases (compare Actual vs Forecast vs Previous, weigh concurrent releases together, and inspect upcoming catalysts).
3. Review ALL provided authorized stories and excerpts, and use Google Search grounding only to verify breaking context on the top stories or live Fed/macro developments when needed.
4. Then cross-check that objective macro environment against the trader's Metrics, recent Trades, and Journal notes/Pre-trade Plan to give honest, concrete execution guidance (journalAndMetrics).
5. Never invent fake prices, fake economic numbers, or fake URLs. Only cite URLs from the provided stories or grounded search results.
6. CLARITY & FORMAT RULE: Write short, scannable plain-English lines so a trader can read the whole brief in 10 seconds. Keep marketCondition under 35 words, goldLeadSummary under 35 words, each marketDrivers detail under 14 words, each horizon reason under 16 words, and each journalAndMetrics observation under 18 words. No markdown inside JSON string fields.

=== LIVE MARKET PRICING SNAPSHOT ===
${quoteLines}

=== THIS WEEK USD HIGH & MEDIUM RELEASES (ALREADY RELEASED) ===
${releasedText}

=== UPCOMING USD HIGH & MEDIUM CATALYSTS ===
${upcomingText}

=== AUTHORIZED MARKET STORIES & FULL-TEXT EXCERPTS ===
${storiesText}

=== TRADER METRICS ===
${metricsBlock}

=== RECENT TRADES ===
${recentTradesText}

=== JOURNAL PRE-TRADE PLAN & RECENT REFLECTIONS ===
Today's Pre-trade Plan Bias: ${traderContext?.journal?.todayPlanBias || 'Not set'}
Today's Pre-trade Plan Text: ${traderContext?.journal?.todayPlanText || 'None written yet'}
Today's Session Note: ${traderContext?.journal?.todayNoteText || 'None'}
Recent Journal History:
${journalNotesText}`
}

const BRIEF_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    regimeLabel: {
      type: Type.STRING,
      description: '2 to 4 word label describing current Gold macro regime, e.g. Yield-Capped Consolidation.',
    },
    marketCondition: {
      type: Type.STRING,
      description: '1 to 2 short plain-English sentences (max 35 words) summarizing current market conditions.',
    },
    goldLeadSummary: {
      type: Type.STRING,
      description: '1 to 2 direct plain-English sentences (max 35 words) explaining where fundamentals are leading Gold and why.',
    },
    marketDrivers: {
      type: Type.ARRAY,
      description: 'Exactly 3 crisp macro forces moving Gold right now (e.g. USD & Yields, Fed & Central Banks, Geopolitics & Risk).',
      items: {
        type: Type.OBJECT,
        properties: {
          factor: { type: Type.STRING, description: 'Short 2-3 word label like USD & Yields or Fed Policy.' },
          effect: { type: Type.STRING, enum: ['Bullish', 'Bearish', 'Mixed'] },
          detail: { type: Type.STRING, description: 'One short plain-English line (max 14 words) explaining this driver.' },
        },
        required: ['factor', 'effect', 'detail'],
      },
    },
    horizons: {
      type: Type.OBJECT,
      properties: {
        shortTerm: {
          type: Type.OBJECT,
          properties: {
            bias: { type: Type.STRING, enum: ['Bullish', 'Bearish', 'Neutral'] },
            confidence: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
            reason: { type: Type.STRING, description: '1 short sentence (max 16 words) for today/intraday Gold bias.' },
          },
          required: ['bias', 'confidence', 'reason'],
        },
        midTerm: {
          type: Type.OBJECT,
          properties: {
            bias: { type: Type.STRING, enum: ['Bullish', 'Bearish', 'Neutral'] },
            confidence: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
            reason: { type: Type.STRING, description: '1 short sentence (max 16 words) for this week/swing Gold bias.' },
          },
          required: ['bias', 'confidence', 'reason'],
        },
        longTerm: {
          type: Type.OBJECT,
          properties: {
            bias: { type: Type.STRING, enum: ['Bullish', 'Bearish', 'Neutral'] },
            confidence: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
            reason: { type: Type.STRING, description: '1 short sentence (max 16 words) for structural/regime Gold bias.' },
          },
          required: ['bias', 'confidence', 'reason'],
        },
      },
      required: ['shortTerm', 'midTerm', 'longTerm'],
    },
    newsReview: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING, description: '1 short sentence synthesizing released USD news vs forecasts.' },
        keyReleases: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              actual: { type: Type.STRING },
              forecast: { type: Type.STRING },
              previous: { type: Type.STRING },
              impactOnGold: { type: Type.STRING, description: 'Short phrase e.g. Hot print -> Gold pressure' },
            },
            required: ['title', 'actual', 'forecast', 'previous', 'impactOnGold'],
          },
        },
        nextCatalyst: { type: Type.STRING, description: 'Next key USD event, time in PKT, and what flips Gold.' },
      },
      required: ['summary', 'keyReleases', 'nextCatalyst'],
    },
    storiesReview: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING, description: '1 short sentence summarizing what top stories signal for Gold.' },
        keyDrivers: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              source: { type: Type.STRING },
              url: { type: Type.STRING },
              takeaway: { type: Type.STRING, description: '1 short sentence (max 16 words) on how this affects Gold.' },
              horizon: { type: Type.STRING, description: 'Short-term, Mid-term, or Long-term' },
            },
            required: ['headline', 'source', 'url', 'takeaway', 'horizon'],
          },
        },
      },
      required: ['summary', 'keyDrivers'],
    },
    journalAndMetrics: {
      type: Type.OBJECT,
      properties: {
        alignment: { type: Type.STRING, enum: ['Aligned', 'Caution', 'Conflict'] },
        summary: { type: Type.STRING, description: '1 short sentence connecting macro conditions with trader metrics & journal.' },
        observations: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '3 short single-line bullets (max 18 words each) referencing real stats, trades, or journal notes.',
        },
        actionRule: { type: Type.STRING, description: '1 clear, actionable execution rule for today.' },
      },
      required: ['alignment', 'summary', 'observations', 'actionRule'],
    },
    invalidation: {
      type: Type.STRING,
      description: '1 short sentence stating what event, yield level, or headline flips this Gold bias.',
    },
  },
  required: [
    'regimeLabel',
    'marketCondition',
    'goldLeadSummary',
    'marketDrivers',
    'horizons',
    'newsReview',
    'storiesReview',
    'journalAndMetrics',
    'invalidation',
  ],
}

function parseJsonResponse(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  return JSON.parse(cleaned) as Record<string, unknown>
}

function sanitizeBias(v: unknown): FundamentalBias {
  if (v === 'Bullish' || v === 'Bearish' || v === 'Neutral') return v
  return 'Neutral'
}

function sanitizeConfidence(v: unknown): BiasConfidence {
  if (v === 'High' || v === 'Medium' || v === 'Low') return v
  return 'Medium'
}

function sanitizeAlignment(v: unknown): JournalAlignment {
  if (v === 'Aligned' || v === 'Caution' || v === 'Conflict') return v
  return 'Caution'
}

function extractGroundingSources(
  response: unknown,
): Array<{ title: string; url: string }> {
  const seen = new Set<string>()
  const out: Array<{ title: string; url: string }> = []
  const chunks = (
    response as {
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>
        }
      }>
    }
  )?.candidates?.[0]?.groundingMetadata?.groundingChunks

  if (!Array.isArray(chunks)) return out

  for (const chunk of chunks) {
    const uri = chunk.web?.uri?.trim()
    const title = chunk.web?.title?.trim()
    if (!uri || seen.has(uri)) continue
    seen.add(uri)
    out.push({ title: title || uri, url: uri })
    if (out.length >= 6) break
  }

  return out
}

function mapGeminiError(error: unknown): GoldAgentError {
  if (error instanceof GoldAgentError) return error
  const msg = error instanceof Error ? error.message : String(error ?? 'Unknown error')
  const lower = msg.toLowerCase()
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403') || lower.includes('api key')) {
    return new GoldAgentError(
      'Gemini API key is invalid or unauthorized. Please verify your key in Settings > Secrets.',
      401,
      'AUTH_ERROR',
    )
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new GoldAgentError(
      'Gemini rate limit reached. Please wait a moment before refreshing the brief.',
      429,
      'RATE_LIMIT',
    )
  }
  return new GoldAgentError(
    `Failed to generate Gold Market Brief: ${msg}`,
    422,
    'UPSTREAM_ERROR',
  )
}

async function generateBriefCore(options: {
  traderContext?: AgentTraderContext
  trigger?: string
  forceRefresh?: boolean
}): Promise<{ brief: GoldMarketBrief; cached: boolean }> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()
  if (!apiKey) {
    throw new GoldAgentError(
      'Gemini API key is not available to the server yet. In Settings > Secrets, select your key in the top GEMINI_API_KEY dropdown (or add GOOGLE_API_KEY), then refresh the app.',
      200,
      'MISSING_KEY',
    )
  }

  const karachiToday = getKarachiTodayIso()
  const { from, to } = getKarachiWeekBounds(karachiToday)

  const [newsRes, storiesRes, quotes] = await Promise.all([
    getMarketNews({ from, to }),
    getMarketStories({ forceRefresh: Boolean(options.forceRefresh) }),
    fetchMacroQuotes(),
  ])

  const events = newsRes.ok ? newsRes.events : []
  const stories = storiesRes.ok ? storiesRes.stories : []

  const macroKey = computeMacroFingerprint(events, stories)
  const ctxKey = computeContextFingerprint(options.traderContext)
  const cacheKey = `${macroKey}:${ctxKey}`

  if (!options.forceRefresh) {
    const hit = briefCache.get(cacheKey)
    if (hit && hit.expiresAt > Date.now()) {
      return { brief: hit.brief, cached: true }
    }
  }

  const existingInFlight = !options.forceRefresh ? inFlightRequests.get(cacheKey) : undefined
  if (existingInFlight) {
    const brief = await existingInFlight
    return { brief, cached: true }
  }

  const runPromise = (async (): Promise<GoldMarketBrief> => {
    const nowSec = Math.floor(Date.now() / 1000)
    const releasedEvents = events.filter((ev) => ev.timestamp <= nowSec || Boolean(ev.actual))
    const upcomingEvents = events.filter((ev) => ev.timestamp > nowSec && !ev.actual)

    const rankedStories = deduplicateStories(
      [...stories].sort((a, b) => {
        const impRank = (v: MarketStory['impact']) => (v === 'high' ? 3 : v === 'medium' ? 2 : 1)
        const diff = impRank(b.impact) - impRank(a.impact)
        if (diff !== 0) return diff
        return b.timestamp - a.timestamp
      }),
    )

    // Deep-read up to 8 direct non-paywalled stories in parallel
    const topUrls = rankedStories.slice(0, 14)
    let deepReads = 0
    const enrichedStories = await Promise.all(
      topUrls.map(async (story) => {
        if (deepReads < 8 && isDirectReadableUrl(story.url)) {
          deepReads += 1
          const excerpt = await fetchArticleExcerpt(story.url)
          return { story, excerpt }
        }
        return { story, excerpt: '' }
      }),
    )

    const prompt = buildBriefPrompt({
      nowIso: new Date().toISOString(),
      karachiToday,
      quotes,
      releasedEvents,
      upcomingEvents,
      stories: enrichedStories,
      traderContext: options.traderContext,
    })

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })

    const runModel = async (opts: { model: string; useSearch: boolean; useThinking: boolean }) =>
      ai.models.generateContent({
        model: opts.model,
        contents: prompt,
        config: {
          ...(opts.useThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } } : {}),
          ...(opts.useSearch ? { tools: [{ googleSearch: {} }] } : {}),
          responseMimeType: 'application/json',
          responseSchema: BRIEF_RESPONSE_SCHEMA,
        },
      })

    const isQuotaErr = (err: unknown) =>
      /(resource_exhausted|429|quota)/i.test(err instanceof Error ? err.message : String(err ?? ''))

    let response
    const trySearch = Date.now() >= searchQuotaDisabledUntil
    if (trySearch) {
      try {
        response = await runModel({ model: 'gemini-4-hydrogen', useSearch: true, useThinking: true })
      } catch (err) {
        if (isQuotaErr(err)) {
          searchQuotaDisabledUntil = Date.now() + SEARCH_COOLDOWN_MS
        }
        const msg = err instanceof Error ? err.message : String(err)
        if (!isQuotaErr(err) && !/400|invalid|schema|mime|tool/i.test(msg)) {
          throw mapGeminiError(err)
        }
      }
    }

    if (!response) {
      try {
        response = await runModel({ model: 'gemini-4-hydrogen', useSearch: false, useThinking: true })
      } catch (err) {
        if (isQuotaErr(err)) {
          try {
            response = await runModel({ model: 'gemini-3.5-flash-lite', useSearch: false, useThinking: false })
          } catch (fallbackErr) {
            throw mapGeminiError(fallbackErr)
          }
        } else {
          throw mapGeminiError(err)
        }
      }
    }

    const rawText = (response.text ?? '').trim()
    if (!rawText) {
      throw new GoldAgentError('Model returned an empty response.', 422, 'UPSTREAM_ERROR')
    }

    let parsed: Record<string, unknown>
    try {
      parsed = parseJsonResponse(rawText)
    } catch {
      throw new GoldAgentError('Failed to parse structured Market Brief output.', 422, 'UPSTREAM_ERROR')
    }

    const triggerMeta = detectTrigger(events, options.trigger)
    const rawHorizons = (parsed.horizons ?? {}) as Record<string, Record<string, unknown>>
    const rawNews = (parsed.newsReview ?? {}) as Record<string, unknown>
    const rawStories = (parsed.storiesReview ?? {}) as Record<string, unknown>
    const rawJournal = (parsed.journalAndMetrics ?? {}) as Record<string, unknown>

    const toHorizon = (entry?: Record<string, unknown>): HorizonView => ({
      bias: sanitizeBias(entry?.bias),
      confidence: sanitizeConfidence(entry?.confidence),
      reason: String(entry?.reason ?? '').trim() || 'Monitoring macro drivers.',
    })

    const sanitizeEffect = (v: unknown): 'Bullish' | 'Bearish' | 'Mixed' => {
      if (v === 'Bullish' || v === 'Bearish' || v === 'Mixed') return v
      return 'Mixed'
    }

    const brief: GoldMarketBrief = {
      generatedAt: new Date().toISOString(),
      triggerReason: triggerMeta.reason,
      triggerLabel: triggerMeta.label,
      regimeLabel: String(parsed.regimeLabel ?? 'Macro Watch').trim(),
      marketCondition: String(parsed.marketCondition ?? '').trim(),
      goldLeadSummary: String(parsed.goldLeadSummary ?? '').trim(),
      marketDrivers: Array.isArray(parsed.marketDrivers)
        ? parsed.marketDrivers.slice(0, 3).map((m) => {
            const row = (m ?? {}) as Record<string, unknown>
            return {
              factor: String(row.factor ?? '').trim(),
              effect: sanitizeEffect(row.effect),
              detail: String(row.detail ?? '').trim(),
            }
          }).filter((m) => m.factor && m.detail)
        : [],
      horizons: {
        shortTerm: toHorizon(rawHorizons.shortTerm),
        midTerm: toHorizon(rawHorizons.midTerm),
        longTerm: toHorizon(rawHorizons.longTerm),
      },
      newsReview: {
        summary: String(rawNews.summary ?? '').trim(),
        keyReleases: Array.isArray(rawNews.keyReleases)
          ? rawNews.keyReleases.slice(0, 5).map((r) => {
              const row = (r ?? {}) as Record<string, unknown>
              return {
                title: String(row.title ?? ''),
                actual: String(row.actual ?? '—'),
                forecast: String(row.forecast ?? '—'),
                previous: String(row.previous ?? '—'),
                impactOnGold: String(row.impactOnGold ?? ''),
              }
            })
          : [],
        nextCatalyst: String(rawNews.nextCatalyst ?? '').trim(),
      },
      storiesReview: {
        summary: String(rawStories.summary ?? '').trim(),
        keyDrivers: Array.isArray(rawStories.keyDrivers)
          ? rawStories.keyDrivers.slice(0, 5).map((d) => {
              const row = (d ?? {}) as Record<string, unknown>
              return {
                headline: String(row.headline ?? ''),
                source: String(row.source ?? ''),
                url: String(row.url ?? ''),
                takeaway: String(row.takeaway ?? ''),
                horizon: String(row.horizon ?? 'Short-term'),
              }
            })
          : [],
      },
      journalAndMetrics: {
        alignment: sanitizeAlignment(rawJournal.alignment),
        summary: String(rawJournal.summary ?? '').trim(),
        observations: Array.isArray(rawJournal.observations)
          ? rawJournal.observations.slice(0, 4).map((o) => String(o))
          : [],
        actionRule: String(rawJournal.actionRule ?? '').trim(),
      },
      invalidation: String(parsed.invalidation ?? '').trim(),
      quotes,
      groundingSources: extractGroundingSources(response),
    }

    briefCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, brief })
    if (briefCache.size > 40) {
      const oldest = briefCache.keys().next().value
      if (oldest) briefCache.delete(oldest)
    }

    return brief
  })()

  inFlightRequests.set(cacheKey, runPromise)
  try {
    const brief = await runPromise
    return { brief, cached: false }
  } catch (err) {
    throw mapGeminiError(err)
  } finally {
    inFlightRequests.delete(cacheKey)
  }
}

export async function getGoldMarketBrief(options: {
  traderContext?: AgentTraderContext
  trigger?: string
  forceRefresh?: boolean
}): Promise<{ status: number; payload: GoldBriefApiResponse }> {
  try {
    const { brief, cached } = await generateBriefCore(options)
    return {
      status: 200,
      payload: { ok: true, cached, brief },
    }
  } catch (err) {
    const agentErr = mapGeminiError(err)
    return {
      status: agentErr.statusCode,
      payload: {
        ok: false,
        code: agentErr.code,
        error: agentErr.message,
      },
    }
  }
}
