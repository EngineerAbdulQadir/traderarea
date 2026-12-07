import { getMarketStories } from '../lib/marketStories.ts'

interface VercelRequestLike {
  method?: string
  url?: string
  query?: Record<string, string | string[] | undefined>
}

interface VercelResponseLike {
  setHeader: (name: string, value: string) => void
  status: (code: number) => VercelResponseLike
  json: (body: unknown) => void
}

function readQueryParam(
  req: VercelRequestLike,
  searchParams: URLSearchParams | null,
  key: string,
): string {
  const fromQuery = req.query?.[key]
  if (typeof fromQuery === 'string') return fromQuery.trim()
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0].trim()
  return (searchParams?.get(key) ?? '').trim()
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')

  if (req.method && req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method not allowed.' })
    return
  }

  const searchParams = req.url ? new URL(req.url, 'http://localhost').searchParams : null
  const refresh = readQueryParam(req, searchParams, 'refresh') === '1'

  const result = await getMarketStories({ forceRefresh: refresh })

  if (!result.ok) {
    res.status(502).json(result)
    return
  }

  res.setHeader('Cache-Control', 's-maxage=90, stale-while-revalidate=180')
  res.status(200).json(result)
}
