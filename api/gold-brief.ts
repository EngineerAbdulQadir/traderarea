import { getGoldMarketBrief, type AgentTraderContext } from '../lib/goldAgent.ts'

interface VercelRequestLike {
  method?: string
  body?: unknown
}

interface VercelResponseLike {
  setHeader: (name: string, value: string) => void
  status: (code: number) => VercelResponseLike
  json: (body: unknown) => void
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed.' })
    return
  }

  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {}
  const traderContext =
    body.traderContext && typeof body.traderContext === 'object'
      ? (body.traderContext as AgentTraderContext)
      : undefined
  const trigger = typeof body.trigger === 'string' ? body.trigger : undefined
  const forceRefresh = Boolean(body.forceRefresh)

  const { status, payload } = await getGoldMarketBrief({
    traderContext,
    trigger,
    forceRefresh,
  })

  res.status(status).json(payload)
}
