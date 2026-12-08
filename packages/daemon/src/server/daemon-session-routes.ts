import {
  ExternalSessionGroupKeySchema,
  ExternalSessionSourceKindSchema,
  SessionSourceKindSchema,
  UpdateExternalSessionSettingsInputSchema
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { ProjectRepository } from '../db/project-repository.js'
import {
  clampInt,
  parseExpandGroupIds
} from '../sessions/external-session-index-helpers.js'
import type { SessionIndexService } from '../sessions/session-index-service.js'
import type { SessionLiveWatcher } from '../sessions/session-live-watcher.js'
import type { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

function parseExternalGroup(rawGroup: string | undefined) {
  if (!rawGroup) return { ok: true as const, group: undefined }
  const parsed = ExternalSessionGroupKeySchema.safeParse(rawGroup)
  if (!parsed.success) return { ok: false as const }
  return { ok: true as const, group: parsed.data }
}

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

  app.get('/api/sessions/external/grouped', async (c) => {
    const parsedGroup = parseExternalGroup(c.req.query('group'))
    if (!parsedGroup.ok) return c.json({ error: 'Invalid external session group' }, 400)
    const result = await indexService.listGroupedExternalSessions({
      group: parsedGroup.group,
      query: c.req.query('q') ?? '',
      groupLimit: clampInt(Number(c.req.query('groupLimit') ?? 20), 20, 1, 100),
      groupOffset: clampInt(Number(c.req.query('groupOffset') ?? 0), 0, 0, 10_000),
      sessionsPerGroup: clampInt(Number(c.req.query('sessionsPerGroup') ?? 6), 6, 1, 200),
      expandGroupId: parseExpandGroupIds(c.req.queries('expandGroupId')),
      activeSessionKey: c.req.query('activeSessionKey') || undefined,
      projectOrder: c.req.query('projectOrder') || undefined,
      refresh: c.req.query('refresh') === '1'
    })
    return c.json(result)
  })

  app.get('/api/sessions/external/group-sessions', async (c) => {
    const groupId = (c.req.query('groupId') ?? '').trim()
    if (!groupId) return c.json({ error: 'groupId is required' }, 400)
    const parsedGroup = parseExternalGroup(c.req.query('group'))
    if (!parsedGroup.ok) return c.json({ error: 'Invalid external session group' }, 400)
    const result = await indexService.listExternalGroupSessions({
      groupId,
      group: parsedGroup.group,
      query: c.req.query('q') ?? '',
      limit: clampInt(Number(c.req.query('limit') ?? 200), 200, 1, 1000),
      offset: clampInt(Number(c.req.query('offset') ?? 0), 0, 0, 10_000),
      projectOrder: c.req.query('projectOrder') || undefined
    })
    return c.json(result)
  })

  app.get('/api/sessions/external', async (c) => {
    const parsedGroup = parseExternalGroup(c.req.query('group'))
    if (!parsedGroup.ok) return c.json({ error: 'Invalid external session group' }, 400)
    const limit = Number(c.req.query('limit') ?? 20)
    const offset = Number(c.req.query('offset') ?? 0)
    const result = await indexService.listExternalSessions({
      group: parsedGroup.group,
      query: c.req.query('q') ?? '',
      limit: Number.isFinite(limit) ? limit : 20,
      offset: Number.isFinite(offset) ? offset : 0,
      refresh: c.req.query('refresh') === '1',
      projectOrder: c.req.query('projectOrder') || undefined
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
    const settings = settingsStore.update(parsed.data)
    if (c.req.query('includeSources') === 'false' && !parsed.data.enabledGroups) {
      return c.json({ settings })
    }
    const sources = await indexService.getSourceStatuses()
    return c.json({ settings, sources })
  })
}
