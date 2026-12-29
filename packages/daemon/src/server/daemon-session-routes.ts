import {
  ExternalSessionGroupKeySchema,
  ExternalSessionSourceKindSchema,
  SessionSourceKindSchema,
  UpdateExternalSessionSettingsInputSchema
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { ProjectRepository } from '../db/project-repository.js'
import type { SessionIndexService } from '../chat/session-history/session-index-service.js'
import type { SessionLiveWatcher } from '../chat/session-history/session-live-watcher.js'
import type { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerSessionRoutes(
  app: Hono,
  deps: {
    readonly repository: ProjectRepository
    readonly indexService: SessionIndexService
    readonly liveWatcher: SessionLiveWatcher
    readonly settingsStore: ExternalSessionSettingsStore
  }
): void {
  const { repository, indexService, liveWatcher, settingsStore } = deps

  app.get('/api/sessions/external', async (c) => {
    const rawGroup = c.req.query('group')
    const parsedGroup = rawGroup ? ExternalSessionGroupKeySchema.safeParse(rawGroup) : null
    if (parsedGroup && !parsedGroup.success) {
      return c.json({ error: 'Invalid external session group' }, 400)
    }
    const query = c.req.query('q') ?? ''
    const limit = Number(c.req.query('limit') ?? 20)
    const offset = Number(c.req.query('offset') ?? 0)
    const refresh = c.req.query('refresh') === '1'
    const result = await indexService.listExternalSessions({
      group: parsedGroup?.data,
      query,
      limit: Number.isFinite(limit) ? limit : 20,
      offset: Number.isFinite(offset) ? offset : 0,
      refresh
    })
    return c.json(result)
  })

  app.get('/api/projects/:projectId/sessions/external', async (c) => {
    const projectId = c.req.param('projectId')
    if (!repository.getProjectById(projectId)) {
      return c.json({ error: 'Project not found' }, 404)
    }
    const rawGroup = c.req.query('group')
    const parsedGroup = rawGroup ? ExternalSessionGroupKeySchema.safeParse(rawGroup) : null
    if (parsedGroup && !parsedGroup.success) {
      return c.json({ error: 'Invalid external session group' }, 400)
    }
    const limit = Number(c.req.query('limit') ?? 20)
    const offset = Number(c.req.query('offset') ?? 0)
    const refresh = c.req.query('refresh') === '1'
    const result = await indexService.listProjectExternalSessions(projectId, {
      group: parsedGroup?.data,
      limit: Number.isFinite(limit) ? limit : 20,
      offset: Number.isFinite(offset) ? offset : 0,
      refresh
    })
    return c.json(result)
  })

  app.get('/api/sessions/mentions', async (c) => {
    const query = c.req.query('q') ?? ''
    const threadId = c.req.query('threadId') ?? null
    const result = await indexService.searchSessionMentions(null, { query, threadId })
    return c.json(result)
  })

  app.get('/api/projects/:projectId/sessions/mentions', async (c) => {
    const projectId = c.req.param('projectId')
    if (!repository.getProjectById(projectId)) {
      return c.json({ error: 'Project not found' }, 404)
    }
    const query = c.req.query('q') ?? ''
    const threadId = c.req.query('threadId') ?? null
    const result = await indexService.searchSessionMentions(projectId, { query, threadId })
    return c.json(result)
  })

  app.get('/api/sessions/:source/:sessionId', async (c) => {
    const parsedSource = SessionSourceKindSchema.safeParse(c.req.param('source'))
    if (!parsedSource.success) {
      return c.json({ error: 'Invalid session source' }, 400)
    }
    const sessionId = c.req.param('sessionId')
    const rawBefore = c.req.query('beforeTurn')
    const beforeTurn = rawBefore !== undefined ? Number(rawBefore) : undefined
    const rawLimit = Number(c.req.query('limit') ?? 30)
    const page = await indexService.readTranscript(parsedSource.data, sessionId, {
      beforeTurn:
        typeof beforeTurn === 'number' && Number.isFinite(beforeTurn) ? beforeTurn : undefined,
      limit: Number.isFinite(rawLimit) ? rawLimit : 30
    })
    if (!page) {
      return c.json({ error: 'Session not found or unavailable' }, 404)
    }
    return c.json(page)
  })

  app.post('/api/sessions/:source/:sessionId/watch', async (c) => {
    const parsedSource = ExternalSessionSourceKindSchema.safeParse(c.req.param('source'))
    if (!parsedSource.success) {
      return c.json({ error: 'Only external sessions support live watch' }, 400)
    }
    const watching = await liveWatcher.watchSession(parsedSource.data, c.req.param('sessionId'))
    return c.json({ watching })
  })

  app.delete('/api/sessions/:source/:sessionId/watch', (c) => {
    const parsedSource = ExternalSessionSourceKindSchema.safeParse(c.req.param('source'))
    if (!parsedSource.success) {
      return c.json({ error: 'Invalid external session source' }, 400)
    }
    liveWatcher.unwatchSession(parsedSource.data, c.req.param('sessionId'))
    return c.json({ ok: true })
  })

  app.get('/api/settings/external-sessions', async (c) => {
    const sources = await indexService.getSourceStatuses()
    return c.json({
      settings: settingsStore.get(),
      sources
    })
  })

  app.patch('/api/settings/external-sessions', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateExternalSessionSettingsInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    const settings = await settingsStore.update(parsed.data)
    if (c.req.query('includeSources') === 'false' && !parsed.data.enabledGroups) {
      return c.json({ settings })
    }
    const sources = await indexService.getSourceStatuses()
    return c.json({ settings, sources })
  })
}
