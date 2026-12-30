import { Hono } from 'hono'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createOrJoinDiscussion,
  recordPeerMessage
} from '../coordinator/discussions/discussion-store.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerDiscussionRoutes } from './daemon-discussion-routes.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupRouteFixture() {
  const home = mkdtempSync(join(tmpdir(), 'cowoo-discussion-routes-'))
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

  const project = repository.createProject({
    name: 'Routes Project',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const alice = repository.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Alice',
    engine: 'claude',
    model: null,
    config: {}
  })
  const bob = repository.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Bob',
    engine: 'codex',
    model: null,
    config: {}
  })
  const thread = repository.createThread({ projectId: project.id, title: 'Route Thread' })

  const app = new Hono()
  registerDiscussionRoutes(app, { db: cowooDb.db, repository, turnRunner })

  return { app, cowooDb, repository, turnRunner, thread, alice, bob }
}

describe('daemon discussion HTTP routes', () => {
  it('pages a closed discussion with tied timestamps and cascades thread deletion', async () => {
    const { app, cowooDb, turnRunner, thread, alice, bob } = setupRouteFixture()
    try {
      const { discussion } = createOrJoinDiscussion(cowooDb.db, {
        threadId: thread.id,
        initiatorAgentId: alice.id,
        topic: 'History',
        participantAgentIds: [bob.id],
        now: 1
      })
      const base = `/api/threads/${thread.id}/discussions/${discussion.id}`
      for (let i = 0; i < 101; i++)
        recordPeerMessage(cowooDb.db, {
          discussionId: discussion.id,
          threadId: thread.id,
          fromAgentId: alice.id,
          toAgentId: bob.id,
          content: String(i),
          now: 2
        })
      cowooDb.db
        .prepare("UPDATE discussion_messages SET delivery_status='dispatched' WHERE content='0'")
        .run()
      await app.request(base + '/force-close', { method: 'POST' })
      const page = (await (await app.request(base + '/messages?limit=999')).json()) as {
        messages: unknown[]
        nextBefore: string
      }
      expect(page).toMatchObject({ totalCount: 101, hasMore: true })
      expect(page).toMatchObject({ earlierByAgent: { [alice.id]: 1, [bob.id]: 1 } })
      expect(page.messages).toHaveLength(100)
      expect(page.messages.at(-1)).toMatchObject({ content: '100', deliveryStatus: 'cancelled' })
      expect(
        await (await app.request(base + '/messages?before=' + page.nextBefore)).json()
      ).toMatchObject({
        hasMore: false,
        totalCount: 101,
        messages: [{ content: '0', deliveryStatus: 'dispatched' }]
      })
      cowooDb.db.prepare('DELETE FROM threads WHERE id=?').run(thread.id)
      expect(
        cowooDb.db
          .prepare('SELECT 1 FROM discussion_messages WHERE discussion_id=?')
          .get(discussion.id)
      ).toBeUndefined()
    } finally {
      await turnRunner.stop()
      cowooDb.close()
    }
  })

  it('lists discussions, peeks messages while open, and retains history after force-close', async () => {
    const { app, cowooDb, turnRunner, thread, alice, bob } = setupRouteFixture()
    try {
      const { discussion } = createOrJoinDiscussion(cowooDb.db, {
        threadId: thread.id,
        initiatorAgentId: alice.id,
        topic: 'API review',
        participantAgentIds: [bob.id],
        now: 1000
      })
      recordPeerMessage(cowooDb.db, {
        discussionId: discussion.id,
        threadId: thread.id,
        fromAgentId: alice.id,
        toAgentId: bob.id,
        content: 'Check route errors.',
        now: 1100
      })

      const listRes = await app.request(`/api/threads/${thread.id}/discussions`)
      expect(listRes.status).toBe(200)
      const listJson = (await listRes.json()) as { discussions: { id: string }[] }
      expect(listJson.discussions).toHaveLength(1)
      expect(listJson.discussions[0]!.id).toBe(discussion.id)

      const peekRes = await app.request(
        `/api/threads/${thread.id}/discussions/${discussion.id}/messages`
      )
      expect(peekRes.status).toBe(200)
      const peekJson = (await peekRes.json()) as { messages: { content: string }[] }
      expect(peekJson.messages.map((m) => m.content)).toEqual(['Check route errors.'])

      const closeRes = await app.request(
        `/api/threads/${thread.id}/discussions/${discussion.id}/force-close`,
        { method: 'POST' }
      )
      expect(closeRes.status).toBe(200)
      const closeJson = (await closeRes.json()) as { discussion: { status: string } }
      expect(closeJson.discussion.status).toBe('closed')

      const peekAfterRes = await app.request(
        `/api/threads/${thread.id}/discussions/${discussion.id}/messages`
      )
      expect(peekAfterRes.status).toBe(200)
      const peekAfterJson = (await peekAfterRes.json()) as { messages: unknown[] }
      expect(peekAfterJson).toMatchObject({
        totalCount: 1,
        hasMore: false,
        messages: [{ deliveryStatus: 'cancelled' }]
      })
      expect(
        (
          await app.request(
            `/api/threads/${thread.id}/discussions/${discussion.id}/messages?before=bad`
          )
        ).status
      ).toBe(400)

      // Re-closing returns 409.
      const reCloseRes = await app.request(
        `/api/threads/${thread.id}/discussions/${discussion.id}/force-close`,
        { method: 'POST' }
      )
      expect(reCloseRes.status).toBe(409)
    } finally {
      await turnRunner.stop()
      cowooDb.close()
    }
  })

  it('supports approve and request-close and validates 404/409 boundaries', async () => {
    const { app, cowooDb, turnRunner, thread, alice, bob } = setupRouteFixture()
    try {
      const missingRes = await app.request('/api/threads/missing-thread/discussions')
      expect(missingRes.status).toBe(404)

      const { discussion } = createOrJoinDiscussion(cowooDb.db, {
        threadId: thread.id,
        initiatorAgentId: alice.id,
        topic: 'Guard + Wrap-up',
        participantAgentIds: [bob.id],
        now: 1000
      })

      // Approve when not paused returns 409.
      const notPausedRes = await app.request(
        `/api/threads/${thread.id}/discussions/${discussion.id}/approve`,
        { method: 'POST' }
      )
      expect(notPausedRes.status).toBe(409)

      // Simulate paused_guard and stub coordinator.approveDiscussion / requestClose.
      cowooDb.db
        .prepare(
          "UPDATE thread_discussions SET status = 'paused_guard', guard_reason = 'Limit' WHERE id = ?"
        )
        .run(discussion.id)
      vi.spyOn(turnRunner.discussionCoordinator, 'approveDiscussion').mockReturnValue({
        ...discussion,
        status: 'open'
      })
      const approveRes = await app.request(
        `/api/threads/${thread.id}/discussions/${discussion.id}/approve`,
        { method: 'POST' }
      )
      expect(approveRes.status).toBe(200)

      const reqCloseSpy = vi
        .spyOn(turnRunner.discussionCoordinator, 'requestClose')
        .mockReturnValue(discussion)
      const reqCloseRes = await app.request(
        `/api/threads/${thread.id}/discussions/${discussion.id}/request-close`,
        { method: 'POST' }
      )
      expect(reqCloseRes.status).toBe(200)
      expect(reqCloseSpy).toHaveBeenCalledWith(discussion.id)
    } finally {
      await turnRunner.stop()
      cowooDb.close()
    }
  })
})
