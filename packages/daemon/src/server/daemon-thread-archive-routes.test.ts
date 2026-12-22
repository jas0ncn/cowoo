import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateAgentInputSchema, type DaemonWsEvent, type PendingInteraction } from '@cowoo/shared'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import type { DistillationCoordinator } from '../agents/distillation-coordinator.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { resolveCowooPaths, threadAttachmentsDir } from '../paths/cowoo-paths.js'
import { SkillSettingsStore } from '../settings/skill-settings-store.js'
import { saveThreadAttachment } from '../workspace/thread-attachments.js'
import type { WorkspaceFileWatcher } from '../workspace/workspace-file-watcher.js'
import { registerFileBrowserRoutes } from './daemon-file-browser-routes.js'
import { registerGitRoutes } from './daemon-git-routes.js'
import { registerThreadRoutes } from './daemon-thread-routes.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupRoutes() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-archive-routes-'))
  tempDirs.push(root)
  const repoDir = join(root, 'repo')
  mkdirSync(repoDir, { recursive: true })
  writeFileSync(join(repoDir, 'notes.txt'), 'initial\n', 'utf8')

  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(database.db, paths)
  const project = repository.createProject({
    name: 'Archive Demo',
    repoPaths: [repoDir],
    defaultWorkspaceMode: 'local'
  })
  const agent = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'Dev',
      engine: 'claude'
    })
  )
  const thread = repository.createThread({
    projectId: project.id,
    title: 'Feature Task',
    workspaceMode: 'local'
  })
  const events: DaemonWsEvent[] = []
  const archivedThreadIds: string[] = []
  let activeTurnsThreadIds = new Set<string>()
  const interactions = new Map<string, PendingInteraction>()
  const queue: Array<{
    id: string
    threadId: string
    targetAgentId: string
    content: string
    createdAt: number
  }> = []

  const turnRunner = {
    hasActiveTurnsInThread: (threadId: string) => activeTurnsThreadIds.has(threadId),
    listThreadQueue: (threadId: string) => queue.filter((item) => item.threadId === threadId),
    listThreadInteractions: (threadId: string) =>
      [...interactions.values()].filter((item) => item.threadId === threadId),
    getInteractionThreadId: (requestId: string) => interactions.get(requestId)?.threadId ?? null,
    approveHandoff: () => {
      throw new Error('should not be called on archived thread')
    },
    cancelHandoff: () => {
      throw new Error('should not be called on archived thread')
    },
    abortTurn: () => false,
    abortThread: () => false,
    removeQueuedTurn: () => false,
    steerQueuedTurn: async () => ({ steered: false }),
    sendUserMessage: () => {
      throw new Error('should not be called on archived thread')
    },
    retryResume: () => {
      throw new Error('should not be called on archived thread')
    },
    respondToInteraction: async () => {
      throw new Error('should not be called on archived thread')
    },
    listThreadMessages: () => [],
    listThreadHandoffs: () => []
  } as unknown as ThreadTurnRunner

  const distillationCoordinator = {
    onThreadArchived: (threadId: string) => archivedThreadIds.push(threadId)
  } as unknown as DistillationCoordinator
  const app = new Hono()
  registerThreadRoutes(app, {
    paths,
    db: database.db,
    repository,
    turnRunner,
    distillationCoordinator,
    broadcast: (event) => events.push(event)
  })
  registerGitRoutes(app, { repository, db: database.db })
  const fileWatcher = {
    subscribe: async () => 'w1',
    unsubscribe: () => undefined
  } as unknown as WorkspaceFileWatcher
  registerFileBrowserRoutes(
    app,
    paths,
    repository,
    new SkillSettingsStore(paths),
    fileWatcher,
    database.db
  )

  return {
    app,
    database,
    repository,
    paths,
    project,
    agent,
    thread,
    events,
    archivedThreadIds,
    activeTurnsThreadIds,
    interactions,
    queue
  }
}

describe('thread archive HTTP routes, busy guard, and 409 matrix', () => {
  it('blocks archiving and deleting busy threads across all 5 busy states (AC-08)', async () => {
    const { app, database, repository, thread, agent, activeTurnsThreadIds, interactions, queue } =
      setupRoutes()
    try {
      // 1. paused_guard
      repository.updateThreadStatus(thread.id, 'paused_guard')
      let res = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(res.status).toBe(409)
      expect((await res.json()).reason).toBe('paused_guard')
      expect((await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })).status).toBe(
        409
      )
      repository.updateThreadStatus(thread.id, 'idle')

      // 2. pending_interaction
      interactions.set('req-1', {
        requestId: 'req-1',
        kind: 'approval',
        threadId: thread.id,
        messageId: 'm1',
        agentId: agent.id,
        title: 'Run shell',
        action: 'bash',
        options: [],
        createdAt: Date.now()
      })
      res = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(res.status).toBe(409)
      expect((await res.json()).reason).toBe('pending_interaction')
      expect((await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })).status).toBe(
        409
      )
      interactions.clear()

      // 3. streaming (active turn or streaming message row)
      activeTurnsThreadIds.add(thread.id)
      res = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(res.status).toBe(409)
      expect((await res.json()).reason).toBe('streaming')
      activeTurnsThreadIds.clear()

      const streamingMsg = createStreamingAgentMessage(thread.id, agent.id, Date.now())
      insertMessageRow(database.db, streamingMsg)
      res = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(res.status).toBe(409)
      expect((await res.json()).reason).toBe('streaming')
      database.db.prepare('DELETE FROM messages WHERE id = ?').run(streamingMsg.id)

      // 4. queued turn
      queue.push({
        id: 'q1',
        threadId: thread.id,
        targetAgentId: agent.id,
        content: 'next',
        createdAt: Date.now()
      })
      res = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(res.status).toBe(409)
      expect((await res.json()).reason).toBe('queued')
      expect((await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })).status).toBe(
        409
      )
      queue.length = 0

      // 5. pending_handoff
      const userMsg = createUserMessage(thread.id, agent.id, 'kick off', Date.now())
      insertMessageRow(database.db, userMsg)
      database.db
        .prepare(
          `INSERT INTO handoff_events
            (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, status, created_at)
           VALUES ('h-pending', ?, ?, ?, ?, 'a:b', 'Handoff', 'Details', 'pending_confirm', ?)`
        )
        .run(thread.id, userMsg.id, agent.id, agent.id, Date.now())
      res = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(res.status).toBe(409)
      expect((await res.json()).reason).toBe('pending_handoff')
      expect((await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })).status).toBe(
        409
      )
    } finally {
      database.close()
    }
  })

  it('notifies distillation on archive but not on unarchive', async () => {
    const { app, database, thread, archivedThreadIds } = setupRoutes()
    try {
      const archived = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(archived.status).toBe(200)
      expect(archivedThreadIds).toEqual([thread.id])

      const restored = await app.request(`/api/threads/${thread.id}/unarchive`, { method: 'POST' })
      expect(restored.status).toBe(200)
      expect(archivedThreadIds).toEqual([thread.id])
    } finally {
      database.close()
    }
  })

  it('rejects direct chats on /archive and /unarchive with 400 (AC-13)', async () => {
    const { app, database, repository, project, agent } = setupRoutes()
    try {
      const direct = repository.getOrCreateDirectThread(project.id, agent.id)!
      const arch = await app.request(`/api/threads/${direct.id}/archive`, { method: 'POST' })
      expect(arch.status).toBe(400)
      const unarch = await app.request(`/api/threads/${direct.id}/unarchive`, { method: 'POST' })
      expect(unarch.status).toBe(400)
    } finally {
      database.close()
    }
  })

  it('enforces the full AC-07 409 write-protection matrix while allowing GET, unarchive, delete, and branch', async () => {
    const { app, database, repository, paths, project, agent, thread, interactions } = setupRoutes()
    try {
      const userMsg = createUserMessage(thread.id, agent.id, 'saved context', 1000)
      insertMessageRow(database.db, userMsg)
      const reply = {
        ...createStreamingAgentMessage(thread.id, agent.id, 1001),
        status: 'done' as const,
        content: 'Saved reply'
      }
      insertMessageRow(database.db, reply)
      database.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'turn', checkpoint_sid = 'native-123', checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(reply.id)
      const savedAttachment = await saveThreadAttachment(paths, thread.id, {
        name: 'spec.txt',
        mimeType: 'text/plain',
        bytes: new TextEncoder().encode('preserved')
      })
      database.db
        .prepare(
          `INSERT INTO thread_agent_sessions (thread_id, agent_id, transport, engine, native_session_id, updated_at)
           VALUES (?, ?, 'claude-sdk', 'claude', 'native-123', 1000)`
        )
        .run(thread.id, agent.id)
      database.db
        .prepare(
          `INSERT INTO handoff_events
            (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, status, created_at)
           VALUES ('h-done', ?, ?, ?, ?, 'a:b', 'Past Handoff', 'Body', 'dispatched', 1000)`
        )
        .run(thread.id, userMsg.id, agent.id, agent.id)

      repository.updateThread(thread.id, { pinned: true })
      const archiveRes = await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })
      expect(archiveRes.status).toBe(200)
      const archiveJson = (await archiveRes.json()) as {
        thread: { status: string; archivedAt: number | null; pinned: boolean }
        previousPinned: boolean
      }
      expect(archiveJson.previousPinned).toBe(true)
      expect(archiveJson.thread.status).toBe('archived')
      expect(archiveJson.thread.archivedAt).not.toBeNull()
      expect(archiveJson.thread.pinned).toBe(false)

      // Register a defensive interaction pointing at the archived thread to ensure 409 before take().
      interactions.set('req-arch', {
        requestId: 'req-arch',
        kind: 'approval',
        threadId: thread.id,
        messageId: userMsg.id,
        agentId: agent.id,
        title: 'Defensive',
        action: 'bash',
        options: [],
        createdAt: 1000
      })

      const jsonHeaders = { 'content-type': 'application/json' }
      const blockedCases: Array<[string, RequestInit]> = [
        [
          `/api/threads/${thread.id}/messages`,
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({ content: 'hello', targetAgentId: agent.id })
          }
        ],
        [`/api/threads/${thread.id}/messages/${userMsg.id}/retry`, { method: 'POST' }],
        [`/api/threads/${thread.id}/messages/${userMsg.id}/fork`, { method: 'POST' }],
        [`/api/threads/${thread.id}/queue/missing-q/steer`, { method: 'POST' }],
        [`/api/threads/${thread.id}/queue/missing-q`, { method: 'DELETE' }],
        [
          `/api/threads/${thread.id}/attachments?name=a.txt`,
          { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'data' }
        ],
        [`/api/threads/${thread.id}/attachments/${savedAttachment.id}`, { method: 'DELETE' }],
        [
          `/api/threads/${thread.id}`,
          { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ title: 'Renamed' }) }
        ],
        [
          `/api/threads/${thread.id}/worktrees`,
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({ repos: ['repo'], branchName: 'feat/test' })
          }
        ],
        [`/api/threads/${thread.id}/worktrees`, { method: 'DELETE' }],
        [
          `/api/threads/${thread.id}/git/stage`,
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({ repoId: 'repo', paths: ['notes.txt'] })
          }
        ],
        [
          `/api/threads/${thread.id}/git/unstage`,
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({ repoId: 'repo', paths: ['notes.txt'] })
          }
        ],
        [
          `/api/threads/${thread.id}/git/discard`,
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({ repoId: 'repo', files: [] })
          }
        ],
        [
          `/api/threads/${thread.id}/git/commit`,
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({ repoId: 'repo', message: 'msg' })
          }
        ],
        [
          '/api/interactions/req-arch/respond',
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({ kind: 'approval', decision: 'allow_once' })
          }
        ],
        ['/api/handoffs/h-done/approve', { method: 'POST' }],
        ['/api/handoffs/h-done/cancel', { method: 'POST' }],
        [
          `/api/projects/${project.id}/files/preview?threadId=${thread.id}&path=notes.txt`,
          {
            method: 'PUT',
            headers: jsonHeaders,
            body: JSON.stringify({ content: 'modified', expectedMtimeMs: 0 })
          }
        ]
      ]

      for (const [url, init] of blockedCases) {
        const resp = await app.request(url, init)
        expect(resp.status, `${init.method} ${url}`).toBe(409)
      }

      // Allowed read-only endpoints & branch on archived thread.
      expect((await app.request(`/api/threads/${thread.id}/messages`)).status).toBe(200)
      expect(
        (await app.request(`/api/threads/${thread.id}/attachments/${savedAttachment.id}`)).status
      ).toBe(200)
      expect(
        (await app.request(`/api/threads/${thread.id}/attachments/${savedAttachment.id}/meta`))
          .status
      ).toBe(200)
      expect((await app.request(`/api/threads/${thread.id}/handoffs`)).status).toBe(200)
      expect((await app.request(`/api/threads/${thread.id}/queue`)).status).toBe(200)

      const branchRes = await app.request(`/api/threads/${thread.id}/branch`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ sourceMessageId: reply.id })
      })
      expect(branchRes.status).toBe(201)
      const branched = (await branchRes.json()).thread
      expect(branched.status).toBe('idle')
      expect(branched.archivedAt).toBeNull()

      // Archiving preserves attachments & native sessions (AC-10).
      expect(existsSync(threadAttachmentsDir(paths, thread.id))).toBe(true)
      const nativeRow = database.db
        .prepare('SELECT native_session_id FROM thread_agent_sessions WHERE thread_id = ?')
        .get(thread.id) as { native_session_id: string } | undefined
      expect(nativeRow?.native_session_id).toBe('native-123')

      // Unarchive with restorePinned: true restores pinned state; empty body also works.
      const undoRes = await app.request(`/api/threads/${thread.id}/unarchive`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ restorePinned: true })
      })
      expect(undoRes.status).toBe(200)
      expect((await undoRes.json()).thread.pinned).toBe(true)

      // Re-archive and delete permanently (AC-10): removes DB row and attachments dir.
      interactions.clear()
      expect(
        (await app.request(`/api/threads/${thread.id}/archive`, { method: 'POST' })).status
      ).toBe(200)
      expect((await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })).status).toBe(
        200
      )
      expect(repository.getThreadById(thread.id)).toBeNull()
      // Wait for the background async rm() instead of relying on a fixed delay.
      await vi.waitFor(
        () => expect(existsSync(threadAttachmentsDir(paths, thread.id))).toBe(false),
        { timeout: 5_000 }
      )
    } finally {
      database.close()
    }
  })

  it('leaves user folders referenced by folder attachments completely intact when permanently deleting a thread', async () => {
    const { app, database, repository, paths, agent, thread } = setupRoutes()
    const externalFolder = mkdtempSync(join(tmpdir(), 'cowoo-user-folder-keep-'))
    tempDirs.push(externalFolder)
    const keepFile = join(externalFolder, 'important.txt')
    writeFileSync(keepFile, 'must survive thread deletion', 'utf8')
    try {
      const userMsg = createUserMessage(thread.id, agent.id, 'inspect this folder', 1000, [
        {
          id: '11111111-2222-3333-4444-555555555555',
          kind: 'folder',
          name: 'external',
          path: externalFolder,
          entryCount: 1,
          entryCountTruncated: false
        }
      ])
      insertMessageRow(database.db, userMsg)
      await saveThreadAttachment(paths, thread.id, {
        name: 'note.txt',
        mimeType: 'text/plain',
        bytes: new TextEncoder().encode('ephemeral')
      })

      expect((await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })).status).toBe(
        200
      )
      expect(repository.getThreadById(thread.id)).toBeNull()
      await vi.waitFor(
        () => expect(existsSync(threadAttachmentsDir(paths, thread.id))).toBe(false),
        { timeout: 5_000 }
      )
      expect(existsSync(externalFolder)).toBe(true)
      expect(existsSync(keepFile)).toBe(true)
    } finally {
      database.close()
    }
  })
})
