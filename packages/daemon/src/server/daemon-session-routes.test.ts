import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { SessionIndexService } from '../chat/session-history/session-index-service.js'
import { SessionLiveWatcher } from '../chat/session-history/session-live-watcher.js'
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

    const globalMentions = await app.request('/api/sessions/mentions?q=test')
    expect(globalMentions.status).toBe(200)
    expect(await globalMentions.json()).toEqual({
      items: [],
      totalInProject: 0,
      hiddenArchivedCount: 0
    })
  } finally {
    database.db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
