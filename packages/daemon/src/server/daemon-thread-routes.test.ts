import {
  WOO_THREAD_ID,
  type DaemonWsEvent,
  ThreadStatusSummariesResponseSchema
} from '@cowoo/shared'
import { Hono } from 'hono'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TurnCredentials } from '../auth/turn-credentials.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { resolveCowooPaths, threadWorkspaceDir } from '../paths/cowoo-paths.js'
import { startDaemonServer } from './daemon-http-server.js'
import { registerThreadRoutes } from './daemon-thread-routes.js'
import { WebSocket } from 'ws'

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
        summaries: [expect.objectContaining({ threadId: WOO_THREAD_ID, status: 'idle' })],
        pendingInteractions: []
      })
    } finally {
      await daemon.close()
    }
  })

  it('returns Woo, task and direct summaries with pending interactions filtered to active threads', async () => {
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
        [WOO_THREAD_ID, created.thread.id, taskThread.id].toSorted()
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

describe('POST /api/projects/:projectId/threads & worktree lock', () => {
  it('supports agent_turn local subdir creation, idempotency, archived 409, worktree 400, safe delete, and master draft broadcast gating', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-thread-subdir-routes-'))
    const repoDir = mkdtempSync(join(tmpdir(), 'cowoo-thread-subdir-repo-'))
    tempDirs.push(home, repoDir)
    mkdirSync(join(repoDir, 'apps', 'web'), { recursive: true })
    writeFileSync(join(repoDir, 'apps', 'web', 'index.html'), '<h1>keep</h1>')

    const paths = resolveCowooPaths(home)
    const cowooDb = new CowooDatabase(paths.dbFile)
    const repository = new ProjectRepository(cowooDb.db, paths)
    const memoryStore = new AgentMemoryStore(paths)
    const events: DaemonWsEvent[] = []
    const turnRunner = new ThreadTurnRunner({
      db: cowooDb.db,
      paths,
      repository,
      memoryStore,
      mcpEndpoint: () => ({ url: 'http://127.0.0.1:0/mcp', token: 'test-token' }),
      broadcast: (event) => {
        events.push(event)
      }
    })
    const credentials = new TurnCredentials()
    const created = repository.createProjectWithManager({
      name: 'LocalSubdirApp',
      repoPaths: [repoDir],
      defaultWorkspaceMode: 'local'
    })
    const worker = repository.createAgent({
      scope: 'project',
      projectId: created.project.id,
      name: 'Worker',
      engine: 'claude',
      model: null,
      config: {}
    })
    const sourceThread = repository.createThread({
      projectId: created.project.id,
      title: 'Source'
    })
    const now = Date.now()
    const userMsgId = 'user-trigger-1'
    const turnMsgId = 'agent-turn-1'
    cowooDb.db
      .prepare(
        `INSERT INTO messages (id, thread_id, sender_type, content, status, created_at, turn_anchor)
         VALUES (?, ?, 'user', 'Create a web thread', 'done', ?, 0)`
      )
      .run(userMsgId, sourceThread.id, now - 10)
    cowooDb.db
      .prepare(
        `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at, turn_anchor)
         VALUES (?, ?, 'agent', ?, '', 'streaming', ?, 1)`
      )
      .run(turnMsgId, sourceThread.id, created.manager.id, now)

    const agentToken = credentials.issue(
      {
        projectId: created.project.id,
        threadId: sourceThread.id,
        agentId: created.manager.id,
        sourceMessageId: turnMsgId
      },
      false,
      new AbortController().signal
    )

    const app = new Hono()
    app.use('*', async (c, next) => {
      const auth = c.req.header('authorization') ?? ''
      if (auth === 'Bearer master-tok') {
        c.set('principal', { kind: 'master' })
      } else if (auth.startsWith('Bearer ')) {
        const grant = credentials.resolve(auth.slice(7))
        if (grant) c.set('principal', { kind: 'agent_turn', grant })
      }
      await next()
    })
    registerThreadRoutes(app, {
      paths,
      db: cowooDb.db,
      repository,
      turnRunner,
      broadcast: (event) => {
        events.push(event)
      },
      agentRestDeps: {
        db: cowooDb.db,
        paths,
        repository,
        memoryStore,
        getActiveTurnTrigger: () => userMsgId,
        broadcast: (event) => {
          events.push(event)
        }
      }
    })

    try {
      // 1. Master untitled draft thread does NOT broadcast thread_updated; titled master thread DOES.
      const draftRes = await app.request(`/api/projects/${created.project.id}/threads`, {
        method: 'POST',
        headers: { Authorization: 'Bearer master-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      })
      expect(draftRes.status).toBe(201)
      expect(events.filter((e) => e.kind === 'thread_updated')).toHaveLength(0)

      const masterTitledRes = await app.request(`/api/projects/${created.project.id}/threads`, {
        method: 'POST',
        headers: { Authorization: 'Bearer master-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Master Subdir',
          localWorkspace: { mode: 'existing', path: 'apps/web' }
        })
      })
      expect(masterTitledRes.status).toBe(201)
      expect(events.filter((e) => e.kind === 'thread_updated')).toHaveLength(1)

      // Master rejects openingMessages with 400.
      const masterBadRes = await app.request(`/api/projects/${created.project.id}/threads`, {
        method: 'POST',
        headers: { Authorization: 'Bearer master-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Bad', openingMessages: ['@Worker hi'] })
      })
      expect(masterBadRes.status).toBe(400)

      // 2. Agent turn rejects conflicting localWorkspace + subdir and unsupported workspaceMode.
      const conflictRes = await app.request('/api/projects/current/threads', {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Conflict',
          localWorkspace: { mode: 'existing', path: 'apps/web' },
          subdir: 'apps/web'
        })
      })
      expect(conflictRes.status).toBe(400)

      const unsupportedRes = await app.request('/api/projects/current/threads', {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Unsupported', workspaceMode: 'worktree' })
      })
      expect(unsupportedRes.status).toBe(400)

      // 3. Agent turn creates thread in apps/web with openingMessages, Idempotency-Key, symlink mount, and broadcast.
      events.length = 0
      const createRes = await app.request('/api/projects/current/threads', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agentToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'rest-idem-1'
        },
        body: JSON.stringify({
          title: 'Web Debug',
          localWorkspace: { mode: 'existing', path: './apps/web' },
          openingMessages: [`<mention>@${worker.name}</mention> Check header alignment.`]
        })
      })
      expect(createRes.status).toBe(201)
      const payload = (await createRes.json()) as {
        thread_id: string
        title: string
        link: string
        local_workspace_subpath?: string
      }
      expect(payload).toMatchObject({
        title: 'Web Debug',
        link: `cowoo-thread:${created.project.id}/${payload.thread_id}`,
        local_workspace_subpath: 'apps/web'
      })
      expect(
        events.some((e) => e.kind === 'thread_updated' && e.thread.id === payload.thread_id)
      ).toBe(true)
      expect(
        events.some((e) => e.kind === 'handoff_updated' && e.handoff.threadId === payload.thread_id)
      ).toBe(true)

      const linkPath = join(threadWorkspaceDir(paths, payload.thread_id), 'web')
      expect(lstatSync(linkPath).isSymbolicLink()).toBe(true)
      expect(realpathSync(linkPath)).toBe(realpathSync(join(repoDir, 'apps', 'web')))

      const originRow = cowooDb.db
        .prepare(
          "SELECT thread_origin_json FROM messages WHERE thread_id = ? AND sender_type = 'system'"
        )
        .get(payload.thread_id) as { thread_origin_json: string } | undefined
      expect(JSON.parse(originRow?.thread_origin_json ?? '{}')).toMatchObject({
        sourceThreadId: sourceThread.id,
        sourceMessageId: userMsgId
      })

      // Idempotency-Key replay returns exact same thread without creating duplicates.
      const replayRes = await app.request('/api/projects/current/threads', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agentToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'rest-idem-1'
        },
        body: JSON.stringify({
          title: 'Web Debug',
          localWorkspace: { mode: 'existing', path: 'apps/web' }
        })
      })
      expect(replayRes.status).toBe(201)
      expect(await replayRes.json()).toEqual(payload)

      // 4. POST /api/threads/current/worktrees rejects local-subdir thread with 400 (resolveThreadIdParam fix).
      const subTurnToken = credentials.issue(
        {
          projectId: created.project.id,
          threadId: payload.thread_id,
          agentId: worker.id,
          sourceMessageId: 'sub-turn-1'
        },
        false,
        new AbortController().signal
      )
      const wtRes = await app.request('/api/threads/current/worktrees', {
        method: 'POST',
        headers: { Authorization: `Bearer ${subTurnToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ repos: ['repo'], branchName: 'feat-x' })
      })
      expect(wtRes.status).toBe(400)
      expect(await wtRes.json()).toEqual({
        error: 'Threads with a custom local working directory cannot switch to worktree mode.'
      })

      // 5. Creating with mode='create' provisions missing dir, and deleting removes only the managed symlink container.
      const createNewRes = await app.request('/api/projects/current/threads', {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Created Subdir',
          localWorkspace: { mode: 'create', path: 'workspaces/q2-campaign' }
        })
      })
      expect(createNewRes.status).toBe(201)
      const createdNew = (await createNewRes.json()) as {
        thread_id: string
        local_workspace_subpath?: string
      }
      expect(createdNew.local_workspace_subpath).toBe('workspaces/q2-campaign')
      writeFileSync(join(repoDir, 'workspaces', 'q2-campaign', 'notes.md'), 'keep me')
      const delRes = await app.request(`/api/threads/${createdNew.thread_id}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer master-tok' }
      })
      expect(delRes.status).toBe(200)
      expect(existsSync(threadWorkspaceDir(paths, createdNew.thread_id))).toBe(false)
      expect(existsSync(join(repoDir, 'workspaces', 'q2-campaign', 'notes.md'))).toBe(true)

      // 6. Archived source thread returns 409 Conflict.
      cowooDb.db
        .prepare("UPDATE threads SET status = 'archived', archived_at = ? WHERE id = ?")
        .run(now, sourceThread.id)
      const archivedRes = await app.request('/api/projects/current/threads', {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'After Archive' })
      })
      expect(archivedRes.status).toBe(409)
    } finally {
      await turnRunner.stop()
      cowooDb.close()
    }
  })

  it('streams thread_updated over WebSocket when a titled thread is created via live daemon HTTP server', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-live-subdir-ws-'))
    const repoDir = mkdtempSync(join(tmpdir(), 'cowoo-live-subdir-repo-'))
    tempDirs.push(home, repoDir)
    mkdirSync(join(repoDir, 'workspaces', 'alpha'), { recursive: true })
    const daemon = await startDaemonServer({ cowooHome: home })
    try {
      const baseUrl = `http://${daemon.host}:${daemon.port}`
      const createProj = await fetch(`${baseUrl}/api/projects`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${daemon.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'LiveWs',
          repoPaths: [repoDir],
          defaultWorkspaceMode: 'local'
        })
      })
      const { project } = (await createProj.json()) as { project: { id: string } }

      const ws = new WebSocket(`ws://${daemon.host}:${daemon.port}/ws?token=${daemon.token}`)
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve())
        ws.once('error', reject)
      })
      const received = new Promise<DaemonWsEvent>((resolve) => {
        ws.on('message', (raw) => {
          const event = JSON.parse(String(raw)) as DaemonWsEvent
          if (event.kind === 'thread_updated' && event.thread.title === 'Alpha Work') {
            resolve(event)
          }
        })
      })

      const createThread = await fetch(`${baseUrl}/api/projects/${project.id}/threads`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${daemon.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Alpha Work',
          localWorkspace: { mode: 'existing', path: 'workspaces/alpha' }
        })
      })
      expect(createThread.status).toBe(201)
      const wsEvent = await received
      expect(wsEvent.kind).toBe('thread_updated')
      if (wsEvent.kind === 'thread_updated') {
        expect(wsEvent.thread.localWorkspaceSubpath).toBe('workspaces/alpha')
      }
      ws.close()
    } finally {
      await daemon.close()
    }
  })
})
