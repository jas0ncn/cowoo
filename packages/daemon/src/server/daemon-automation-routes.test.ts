import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DaemonWsEvent } from '@cowoo/shared'
import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AutomationStore } from '../automations/automation-store.js'
import type { AutomationScheduler } from '../automations/automation-scheduler.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerAutomationRoutes } from './daemon-automation-routes.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function setupHarness(callerThreadId?: string) {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-automation-routes-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(paths.dbFile)
  const repository = new ProjectRepository(database.db, paths)
  const { project, manager } = repository.createProjectWithManager(
    { name: 'Automation Routes', repoPaths: [], defaultWorkspaceMode: 'local' },
    'claude'
  )
  const callerThread =
    callerThreadId ??
    repository.createThread({ projectId: project.id, title: 'Caller', workspaceMode: 'local' }).id
  const otherThread = repository.createThread({
    projectId: project.id,
    title: 'Other',
    workspaceMode: 'local'
  })
  const store = new AutomationStore(database.db, repository)
  const events: DaemonWsEvent[] = []
  const app = new Hono()
  app.use('/api/*', async (c, next) => {
    c.set('principal', {
      kind: 'agent_turn',
      grant: {
        caller: {
          projectId: project.id,
          threadId: callerThread,
          agentId: manager.id,
          sourceMessageId: 'source-message'
        },
        browser: false,
        permissionMode: 'auto'
      }
    })
    await next()
  })
  registerAutomationRoutes(app, {
    store,
    scheduler: { runNow: vi.fn() } as unknown as AutomationScheduler,
    broadcast: (event) => events.push(event)
  })

  return { app, database, project, manager, callerThread, otherThread, events }
}

describe('agent automation routes', () => {
  it('defaults fixed_thread creation to the caller thread and clears bindings for new_thread', async () => {
    const { app, database, project, manager, callerThread, otherThread, events } = setupHarness()
    try {
      const createRes = await app.request('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Review',
          prompt: 'Review changes.',
          schedule: '@hourly',
          agentId: manager.id,
          runContext: 'fixed_thread'
        })
      })
      expect(createRes.status).toBe(201)
      const created = ((await createRes.json()) as { automation: Record<string, unknown> })
        .automation
      expect(created).toMatchObject({
        projectId: project.id,
        agentId: manager.id,
        runContext: 'fixed_thread',
        threadId: callerThread,
        createdBy: 'agent'
      })
      expect(events).toContainEqual({
        kind: 'automation_updated',
        automation: expect.objectContaining({ id: created.id })
      })

      const currentRes = await app.request('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Rebind current',
          prompt: 'Check status.',
          schedule: '@daily',
          agentId: manager.id,
          runContext: 'fixed_thread',
          threadId: 'current'
        })
      })
      expect(currentRes.status).toBe(201)
      expect(await currentRes.json()).toMatchObject({
        automation: { threadId: callerThread }
      })

      const newThreadRes = await app.request('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad binding',
          prompt: 'Check status.',
          schedule: '@daily',
          agentId: manager.id,
          runContext: 'new_thread',
          threadId: otherThread.id
        })
      })
      expect(newThreadRes.status).toBe(400)
      expect(await newThreadRes.json()).toMatchObject({ error: expect.stringContaining('thread_id') })
    } finally {
      database.close()
    }
  })

  it('keeps existing bindings and binds the caller thread when switching to fixed_thread', async () => {
    const { app, database, project, manager, callerThread, otherThread } = setupHarness()
    try {
      const create = (threadId?: string) =>
        app.request('/api/automations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Update test',
            prompt: 'Check status.',
            schedule: '@hourly',
            agentId: manager.id,
            ...(threadId ? { threadId, runContext: 'fixed_thread' } : {})
          })
        })
      const newThread = ((await (await create()).json()) as { automation: { id: string } })
        .automation
      const explicit = (
        (await (await create(otherThread.id)).json()) as { automation: { id: string } }
      ).automation

      const switchRes = await app.request(`/api/automations/${newThread.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runContext: 'fixed_thread' })
      })
      expect(switchRes.status).toBe(200)
      expect(await switchRes.json()).toMatchObject({
        automation: { runContext: 'fixed_thread', threadId: callerThread }
      })

      const renameRes = await app.request(`/api/automations/${explicit.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Renamed' })
      })
      expect(renameRes.status).toBe(200)
      expect(await renameRes.json()).toMatchObject({
        automation: { name: 'Renamed', runContext: 'fixed_thread', threadId: otherThread.id }
      })

      const crossProjectPatch = await app.request('/api/automations/missing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false })
      })
      expect(crossProjectPatch.status).toBe(404)
      expect(project.id).toBeTruthy()
    } finally {
      database.close()
    }
  })
})
