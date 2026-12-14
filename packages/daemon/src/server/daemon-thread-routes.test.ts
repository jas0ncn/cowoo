import { CHIEF_THREAD_ID, ThreadStatusSummariesResponseSchema } from '@cowoo/shared'
import { Hono } from 'hono'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { startDaemonServer } from './daemon-http-server.js'
import { registerThreadRoutes } from './daemon-thread-routes.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('GET /api/threads/status-summary', () => {
  it('enforces Bearer auth and query validation on the daemon HTTP server', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-status-summary-auth-'))
    tempDirs.push(home)
    const daemon = await startDaemonServer({ cowooHome: home })
    try {
      const baseUrl = `http://${daemon.host}:${daemon.port}`
      const authHeaders = { Authorization: `Bearer ${daemon.token}` }

      expect((await fetch(`${baseUrl}/api/threads/status-summary`)).status).toBe(401)
      expect(
        (await fetch(`${baseUrl}/api/threads/status-summary?since=abc`, { headers: authHeaders }))
          .status
      ).toBe(400)
      expect(
        (await fetch(`${baseUrl}/api/threads/status-summary?since=-5`, { headers: authHeaders }))
          .status
      ).toBe(400)

      const okRes = await fetch(`${baseUrl}/api/threads/status-summary?since=0`, {
        headers: authHeaders
      })
      expect(okRes.status).toBe(200)
      expect(ThreadStatusSummariesResponseSchema.parse(await okRes.json())).toEqual({
        summaries: [expect.objectContaining({ threadId: CHIEF_THREAD_ID, status: 'idle' })],
        pendingInteractions: []
      })
    } finally {
      await daemon.close()
    }
  })

  it('returns Chief, task and direct summaries with pending interactions filtered to active threads', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-status-summary-route-'))
    tempDirs.push(home)
    const paths = resolveCowooPaths(home)
    const cowooDb = new CowooDatabase(':memory:')
    const repository = new ProjectRepository(cowooDb.db, paths)
    const memoryStore = new AgentMemoryStore(paths)
    const turnRunner = new ThreadTurnRunner({
      db: cowooDb.db,
      paths,
      repository,
      memoryStore,
      mcpEndpoint: () => ({ url: 'http://127.0.0.1:0/mcp', token: 'test-token' }),
      broadcast: () => undefined
    })

    const app = new Hono()
    registerThreadRoutes(app, {
      paths,
      db: cowooDb.db,
      repository,
      turnRunner,
      broadcast: () => undefined
    })

    try {
      const created = repository.createProjectWithManager({
        name: 'UnifiedSummary',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const taskThread = repository.createThread({
        projectId: created.project.id,
        title: 'Task A'
      })

      const controller = new AbortController()
      const activeApprovalPromise = turnRunner.requestLocalApproval({
        threadId: taskThread.id,
        messageId: 'msg-1',
        agentId: created.manager.id,
        title: 'Allow browser click',
        action: 'browser_click',
        signal: controller.signal
      })
      const ghostApprovalPromise = turnRunner.requestLocalApproval({
        threadId: 'non-existent-thread',
        messageId: 'msg-ghost',
        agentId: created.manager.id,
        title: 'Ghost approval',
        action: 'browser_click',
        signal: controller.signal
      })

      const res = await app.request('/api/threads/status-summary?since=0')
      expect(res.status).toBe(200)
      const payload = ThreadStatusSummariesResponseSchema.parse(await res.json())
      expect(payload.summaries.map((s) => s.threadId).toSorted()).toEqual(
        [CHIEF_THREAD_ID, created.thread.id, taskThread.id].toSorted()
      )
      expect(payload.pendingInteractions).toHaveLength(1)
      expect(payload.pendingInteractions[0]).toMatchObject({
        threadId: taskThread.id,
        kind: 'approval',
        title: 'Allow browser click'
      })

      controller.abort()
      await Promise.all([activeApprovalPromise, ghostApprovalPromise])
    } finally {
      await turnRunner.stop()
      cowooDb.close()
    }
  })

  it('reconciles stale running threads before returning status summaries', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-status-summary-stale-'))
    tempDirs.push(home)
    const paths = resolveCowooPaths(home)
    const cowooDb = new CowooDatabase(':memory:')
    const repository = new ProjectRepository(cowooDb.db, paths)
    const memoryStore = new AgentMemoryStore(paths)
    const turnRunner = new ThreadTurnRunner({
      db: cowooDb.db,
      paths,
      repository,
      memoryStore,
      mcpEndpoint: () => ({ url: 'http://127.0.0.1:0/mcp', token: 'test-token' }),
      broadcast: () => undefined
    })

    const app = new Hono()
    registerThreadRoutes(app, {
      paths,
      db: cowooDb.db,
      repository,
      turnRunner,
      broadcast: () => undefined
    })

    try {
      const created = repository.createProjectWithManager({
        name: 'StaleSummary',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      repository.updateThreadStatus(created.thread.id, 'running')

      const res = await app.request('/api/threads/status-summary?since=0')
      expect(res.status).toBe(200)
      const payload = ThreadStatusSummariesResponseSchema.parse(await res.json())
      expect(payload.summaries).toHaveLength(2)
      expect(payload.summaries).toContainEqual(
        expect.objectContaining({ threadId: created.thread.id, status: 'idle' })
      )
      expect(repository.getThreadById(created.thread.id)?.status).toBe('idle')
    } finally {
      await turnRunner.stop()
      cowooDb.close()
    }
  })
})
