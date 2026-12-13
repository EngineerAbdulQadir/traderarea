import { titleFor } from '@/lib/accounts'
import { computeStats, getStartingBalance, groupStats, hourLabel, tradeDow, WEEKDAYS } from '@/lib/stats'
import { tradeHour } from '@/lib/trades'
import type { Account, AccountNotes, Trade } from '@/lib/types'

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

const GOLD_SYMBOL_RE = /(xau|gold)/i
const CLIENT_CACHE_PREFIX = 'ta:gold-brief:v2:'
const CLIENT_CACHE_TTL_MS = 12 * 60 * 1000

export function buildAgentTraderContext(params: {
  account: Account
  trades: Trade[]
  notes: AccountNotes
  todayIso: string
}): AgentTraderContext {
  const { account, trades, notes, todayIso } = params
  const starting = getStartingBalance(account)
  const stats = computeStats(trades, starting)

  const goldTrades = trades.filter(
    (t) => GOLD_SYMBOL_RE.test(t.instrument) || GOLD_SYMBOL_RE.test(t.ticker),
  )
  const goldStats = computeStats(goldTrades, starting)

  const longs = trades.filter((t) => t.side === 'LONG')
  const shorts = trades.filter((t) => t.side === 'SHORT')
  const longStats = computeStats(longs, starting)
  const shortStats = computeStats(shorts, starting)

  const hourGroups = Array.from(groupStats(trades, tradeHour).values()).filter((g) => g.count >= 2)
  const bestHour = hourGroups.length
    ? hourGroups.reduce((a, b) => (b.net > a.net ? b : a))
    : null
  const worstHour = hourGroups.length
    ? hourGroups.reduce((a, b) => (b.net < a.net ? b : a))
    : null

  const dowGroups = Array.from(groupStats(trades, tradeDow).values()).filter((g) => g.count >= 2)
  const bestDow = dowGroups.length
    ? dowGroups.reduce((a, b) => (b.net > a.net ? b : a))
    : null
  const worstDow = dowGroups.length
    ? dowGroups.reduce((a, b) => (b.net < a.net ? b : a))
    : null

  const todayTrades = trades.filter((t) => t.date === todayIso)
  const todayNetPnl = todayTrades.reduce((sum, t) => sum + t.pnl, 0)

  const recentTrades = [...trades]
    .sort((a, b) => `${b.date}${b.openTime}`.localeCompare(`${a.date}${a.openTime}`))
    .slice(0, 10)
    .map((t) => ({
      date: t.date,
      openTime: t.openTime,
      instrument: t.instrument || t.ticker,
      side: t.side,
      pnl: Number(t.pnl.toFixed(2)),
      rMultiple: Number((Number(t.rMultiple) || 0).toFixed(2)),
      playbook: t.playbook || undefined,
      note: t.note?.trim() ? t.note.trim().slice(0, 140) : undefined,
    }))

  const todayNote = notes[todayIso]
  const recentNotes = Object.entries(notes)
    .filter(([date, entry]) => {
      if (!entry) return false
      const hasContent = Boolean(entry.planText?.trim() || entry.text?.trim() || entry.planBias)
      return date <= todayIso && hasContent
    })
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 7)
    .map(([date, entry]) => ({
      date,
      planBias: entry.planBias || undefined,
      planFollowed: entry.planFollowed || undefined,
      planText: entry.planText?.trim() ? entry.planText.trim().slice(0, 220) : undefined,
      noteText: entry.text?.trim() ? entry.text.trim().slice(0, 220) : undefined,
    }))

  return {
    accountTitle: titleFor(account),
    accountStage: account.stage,
    startingBalance: starting,
    rules: {
      target: account.rules?.target,
      daily: account.rules?.daily,
      max: account.rules?.max,
      days: account.rules?.days,
    },
    metrics: {
      totalTrades: stats.count,
      winRate: Number(stats.winRate.toFixed(1)),
      profitFactor: Number(stats.pf.toFixed(2)),
      netPnl: Number(stats.net.toFixed(2)),
      avgWin: Number(stats.avgWin.toFixed(2)),
      avgLoss: Number(stats.avgLoss.toFixed(2)),
      maxDrawdownPct: Number(stats.maxDrawdownPct.toFixed(2)),
      greenDays: stats.greenDays,
      redDays: stats.redDays,
      goldTrades: goldStats.count,
      goldWinRate: Number(goldStats.winRate.toFixed(1)),
      goldNetPnl: Number(goldStats.net.toFixed(2)),
      longCount: longStats.count,
      longWinRate: Number(longStats.winRate.toFixed(1)),
      longNetPnl: Number(longStats.net.toFixed(2)),
      shortCount: shortStats.count,
      shortWinRate: Number(shortStats.winRate.toFixed(1)),
      shortNetPnl: Number(shortStats.net.toFixed(2)),
      bestHourLabel: bestHour ? hourLabel(Number(bestHour.key)) : undefined,
      worstHourLabel: worstHour && worstHour.key !== bestHour?.key ? hourLabel(Number(worstHour.key)) : undefined,
      bestDayName: bestDow ? WEEKDAYS[Number(bestDow.key)] : undefined,
      worstDayName: worstDow && worstDow.key !== bestDow?.key ? WEEKDAYS[Number(worstDow.key)] : undefined,
      todayTradesCount: todayTrades.length,
      todayNetPnl: Number(todayNetPnl.toFixed(2)),
    },
    recentTrades,
    journal: {
      todayIso,
      todayPlanText: todayNote?.planText?.trim() || undefined,
      todayPlanBias: todayNote?.planBias || undefined,
      todayNoteText: todayNote?.text?.trim() || undefined,
      recentNotes,
    },
  }
}

function quickHash(input: string): string {
  let hash = 5381
  for (let i = 0; i < input.length; i += 1) {
    hash = ((hash << 5) + hash) ^ input.charCodeAt(i)
  }
  return (hash >>> 0).toString(36)
}

function readCachedBrief(cacheKey: string): GoldMarketBrief | null {
  try {
    const raw = window.sessionStorage.getItem(cacheKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { expiresAt: number; brief: GoldMarketBrief }
    if (parsed && parsed.expiresAt > Date.now() && parsed.brief) {
      return parsed.brief
    }
    return null
  } catch {
    return null
  }
}

function writeCachedBrief(cacheKey: string, brief: GoldMarketBrief): void {
  try {
    window.sessionStorage.setItem(
      cacheKey,
      JSON.stringify({ expiresAt: Date.now() + CLIENT_CACHE_TTL_MS, brief }),
    )
  } catch {
    // Ignore storage quota errors
  }
}

export class GoldBriefClientError extends Error {
  code?: GoldBriefApiResponse['code']

  constructor(message: string, code?: GoldBriefApiResponse['code']) {
    super(message)
    this.code = code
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

async function requestBriefApi(
  traderContext: AgentTraderContext,
  trigger: 'daily' | 'post-news' | 'manual',
  forceRefresh: boolean,
  signal?: AbortSignal,
): Promise<{ payload: GoldBriefApiResponse | null; isHtml: boolean; status: number }> {
  const response = await fetch('/api/gold-brief', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      traderContext,
      trigger,
      forceRefresh,
    }),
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
    const parsed = JSON.parse(rawText) as GoldBriefApiResponse
    return { payload: parsed, isHtml: false, status: response.status }
  } catch {
    return { payload: null, isHtml: false, status: response.status }
  }
}

export async function fetchGoldMarketBrief(params: {
  accountId: string
  traderContext: AgentTraderContext
  trigger?: 'daily' | 'post-news' | 'manual'
  forceRefresh?: boolean
  signal?: AbortSignal
}): Promise<{ brief: GoldMarketBrief; cached: boolean }> {
  const { accountId, traderContext, trigger = 'daily', forceRefresh = false, signal } = params
  const cacheKey = `${CLIENT_CACHE_PREFIX}${accountId}:${quickHash(JSON.stringify(traderContext))}`

  if (!forceRefresh) {
    const cached = readCachedBrief(cacheKey)
    if (cached) return { brief: cached, cached: true }
  }

  let attempt = await requestBriefApi(traderContext, trigger, forceRefresh, signal)

  if (attempt.isHtml && !signal?.aborted) {
    await sleep(1000, signal)
    attempt = await requestBriefApi(traderContext, trigger, forceRefresh, signal)
  }

  if (attempt.isHtml) {
    throw new GoldBriefClientError(
      'Market brief API is not responding with JSON yet. If the app was just updated or waking up, wait a moment and click Retry.',
      'UPSTREAM_ERROR',
    )
  }

  if (!attempt.payload) {
    throw new GoldBriefClientError(
      `Market brief API returned an invalid response (HTTP ${attempt.status}).`,
      'UPSTREAM_ERROR',
    )
  }

  if (!attempt.payload.ok || !attempt.payload.brief) {
    throw new GoldBriefClientError(
      attempt.payload.error || `Failed to load Gold Market Brief (HTTP ${attempt.status}).`,
      attempt.payload.code,
    )
  }

  writeCachedBrief(cacheKey, attempt.payload.brief)
  return { brief: attempt.payload.brief, cached: Boolean(attempt.payload.cached) }
}
