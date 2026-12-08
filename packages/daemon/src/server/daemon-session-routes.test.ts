import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { SessionIndexService } from '../sessions/session-index-service.js'
import { SessionLiveWatcher } from '../sessions/session-live-watcher.js'
import { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { registerSessionRoutes } from './daemon-session-routes.js'

it('skips scanning for policy-only saves that request a compact response', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-session-routes-'))
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(paths.dbFile)
  try {
    const repository = new ProjectRepository(database.db, paths)
    const settingsStore = new ExternalSessionSettingsStore(paths)
    const indexService = new SessionIndexService({
      db: database.db,
      paths,
      repository,
      settingsStore,
      externalProviders: []
    })
    const scan = vi.spyOn(indexService, 'getSourceStatuses')
    const liveWatcher = new SessionLiveWatcher(indexService, () => {})
    const app = new Hono()
    registerSessionRoutes(app, { repository, indexService, liveWatcher, settingsStore })

    const path = '/api/settings/external-sessions'
    const patch = (url: string, body: object) =>
      app.request(url, { method: 'PATCH', body: JSON.stringify(body) })

    const policy = await patch(`${path}?includeSources=false`, { accessPolicy: 'project_search' })
    expect(policy.status).toBe(200)
    expect(await policy.json()).toEqual({ settings: settingsStore.get() })
    expect(new ExternalSessionSettingsStore(paths).get().accessPolicy).toBe('project_search')
    expect(scan).not.toHaveBeenCalled()

    const groups = await patch(`${path}?includeSources=false`, { enabledGroups: { codex: false } })
    expect(await groups.json()).toEqual({ settings: settingsStore.get(), sources: [] })
    const rescan = await app.request(path)
    expect(await rescan.json()).toEqual({ settings: settingsStore.get(), sources: [] })
    expect(scan).toHaveBeenCalledTimes(2)

    const globalList = await app.request('/api/sessions/external?q=test')
    expect(globalList.status).toBe(200)
    expect(await globalList.json()).toEqual({ total: 0, groups: [], sessions: [], hasMore: false })

    const grouped = await app.request('/api/sessions/external/grouped')
    expect(grouped.status).toBe(200)
    expect(await grouped.json()).toMatchObject({
      totalSessions: 0,
      totalRegularGroups: 0,
      hasMoreGroups: false,
      remainingRegularGroups: 0,
      availableSourceGroups: [],
      groups: [],
      ungrouped: null,
      activeGroupId: null
    })

    const missingGroupId = await app.request('/api/sessions/external/group-sessions')
    expect(missingGroupId.status).toBe(400)

    const groupSessions = await app.request(
      '/api/sessions/external/group-sessions?groupId=ungrouped'
    )
    expect(groupSessions.status).toBe(200)
    expect(await groupSessions.json()).toEqual({
      groupId: 'ungrouped',
      total: 0,
      hasMore: false,
      sessions: []
    })
  } finally {
    database.db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
