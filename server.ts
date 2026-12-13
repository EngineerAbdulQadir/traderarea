import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express, { type Request, type Response } from 'express'
import { getMarketNews } from './lib/marketNews.ts'
import { getMarketStories } from './lib/marketStories.ts'
import { getGoldMarketBrief, type AgentTraderContext } from './lib/goldAgent.ts'
import {
  createCollaborator,
  deleteCollaboratorById,
  getCollaboratorDashboardData,
  listCollaboratorsWithCounts,
  recordCollaboratorWaitlistSignup,
} from './lib/collaboratorStore.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT) || 3000
const IS_PROD = process.env.NODE_ENV === 'production'

async function createApp() {
  const app = express()
  app.use(express.json({ limit: '256kb' }))

  app.get('/api/collaborators', (_req: Request, res: Response) => {
    const data = listCollaboratorsWithCounts()
    res.json({ ok: true, ...data })
  })

  app.post('/api/collaborators', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const name = typeof body.name === 'string' ? body.name : ''
    const handle = typeof body.handle === 'string' ? body.handle : undefined
    const id = typeof body.id === 'string' ? body.id : undefined
    const dashboardKey = typeof body.dashboardKey === 'string' ? body.dashboardKey : undefined
    const createdAt = typeof body.createdAt === 'string' ? body.createdAt : undefined

    try {
      const collaborator = createCollaborator({ name, handle, id, dashboardKey, createdAt })
      res.status(201).json({ ok: true, collaborator })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not create collaborator.'
      const status = message.includes('already exists') ? 409 : 400
      res.status(status).json({ ok: false, error: message })
    }
  })

  app.delete('/api/collaborators/:id', (req: Request, res: Response) => {
    const id = String(req.params.id ?? '')
    const removed = deleteCollaboratorById(id)
    if (!removed) {
      res.status(404).json({ ok: false, error: 'Collaborator not found.' })
      return
    }
    res.json({ ok: true })
  })

  app.post('/api/collaborators/waitlist', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const email = typeof body.email === 'string' ? body.email : ''
    const collaboratorParam =
      typeof body.collaboratorSlug === 'string'
        ? body.collaboratorSlug
        : typeof body.collaborators === 'string'
          ? body.collaborators
          : null

    try {
      const signup = recordCollaboratorWaitlistSignup({ email, collaboratorParam })
      res.status(201).json({ ok: true, signup })
    } catch (error) {
      const err = error as Error & { statusCode?: number }
      res.status(err.statusCode ?? 400).json({
        ok: false,
        error: err.message || 'Could not register waitlist email.',
      })
    }
  })

  app.get('/api/collaborators/dashboard', (req: Request, res: Response) => {
    const collaboratorParam = String(
      req.query.collaborators ?? req.query.collaborator ?? '',
    ).trim()
    const key = String(req.query.key ?? '').trim()

    try {
      const data = getCollaboratorDashboardData({ collaboratorParam, key })
      res.json({ ok: true, ...data })
    } catch (error) {
      const err = error as Error & { statusCode?: number }
      res.status(err.statusCode ?? 400).json({
        ok: false,
        error: err.message || 'Could not load collaborator dashboard.',
      })
    }
  })

  app.get('/api/news', async (req: Request, res: Response) => {
    const from = String(req.query.from ?? '').trim()
    const to = String(req.query.to ?? '').trim()

    const result = await getMarketNews({ from, to })

    if (!result.ok) {
      res.status(502).json(result)
      return
    }

    res.json(result)
  })

  app.get('/api/stories', async (req: Request, res: Response) => {
    const refresh = String(req.query.refresh ?? '').trim() === '1'
    const result = await getMarketStories({ forceRefresh: refresh })

    if (!result.ok) {
      res.status(502).json(result)
      return
    }

    res.json(result)
  })

  app.post('/api/gold-brief', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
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
  })

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite')
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'custom',
    })
    app.use(vite.middlewares)
    app.use(async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(404).json({ ok: false, error: 'API endpoint not found.' })
        return
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html')
        const rawHtml = fs.readFileSync(indexPath, 'utf-8')
        const html = await vite.transformIndexHtml(req.originalUrl, rawHtml)
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html)
      } catch (err) {
        vite.ssrFixStacktrace(err as Error)
        next(err)
      }
    })
  } else {
    const distDir = path.resolve(__dirname, 'dist')
    app.use(express.static(distDir))
    app.use((req, res) => {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(404).json({ ok: false, error: 'API endpoint not found.' })
        return
      }
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`)
  })
}

createApp().catch((err) => {
  console.error('Failed to start server:', err)
  process.exit(1)
})
