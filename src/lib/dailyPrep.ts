import { readJSON, writeJSON } from '@/lib/storage'

export type DailyMindset = 'sharp' | 'steady' | 'cautious'

export interface DailyPrepRecord {
  date: string
  status: 'completed'
  newsReviewedAt?: string
  planSavedAt?: string
  hasChartPlan: boolean
  mindset?: DailyMindset
  checklist?: string[]
  updatedAt: string
}

const DAILY_PREP_PREFIX = 'ta-daily-prep-v1:'

function storageKey(userId: string | null | undefined, accountId: string): string {
  const scope = userId?.trim() || 'local'
  return `${DAILY_PREP_PREFIX}${scope}:${accountId}`
}

export function readDailyPrep(
  userId: string | null | undefined,
  accountId: string,
): DailyPrepRecord | null {
  if (!accountId) return null
  const record = readJSON<Partial<DailyPrepRecord> | null>(storageKey(userId, accountId), null)
  if (!record || typeof record.date !== 'string') return null
  if (record.status !== 'completed') return null
  return {
    date: record.date,
    status: 'completed',
    newsReviewedAt: record.newsReviewedAt,
    planSavedAt: record.planSavedAt,
    hasChartPlan: Boolean(record.hasChartPlan),
    mindset: record.mindset,
    checklist: Array.isArray(record.checklist) ? record.checklist : undefined,
    updatedAt: record.updatedAt ?? new Date().toISOString(),
  }
}

export function writeDailyPrep(
  userId: string | null | undefined,
  accountId: string,
  record: DailyPrepRecord,
): void {
  if (!accountId) return
  writeJSON(storageKey(userId, accountId), record)
}

export function isDailyPrepDoneForDate(
  userId: string | null | undefined,
  accountId: string,
  dateIso: string,
): boolean {
  const record = readDailyPrep(userId, accountId)
  return Boolean(
    record &&
      record.date === dateIso &&
      record.status === 'completed' &&
      record.hasChartPlan,
  )
}
