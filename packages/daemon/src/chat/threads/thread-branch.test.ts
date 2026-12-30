import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateAgentInputSchema } from '@cowoo/shared'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../messages/thread-message-store.js'
import {
  loadAgentSessionHandle,
  saveAgentSessionHandle
} from '../../coordinator/turns/agent-session-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { prependSessionHistory } from '../../db/pi-history.js'
import {
  FileMemorySessionStateStore,
  InMemoryMemorySessionStateStore
} from '../../memory/memory-session-state-store.js'
import {
  markMemorySessionTrackingFailed,
  threadHasMemorySessionTrackingFailed
} from '../../memory/memory-session-tracking.js'
import { branchThreadFromMessage } from './thread-branch.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('branchThreadFromMessage', () => {
  it('starts independent Claude and Codex sessions from each agent’s history through the selected reply', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-branch-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, paths)
      const project = repo.createProject({
        name: 'Demo',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const fe = repo.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.id,
          name: 'FE',
          engine: 'claude'
        })
      )
      const be = repo.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.id,
          name: 'BE',
          engine: 'codex'
        })
      )

      const thread = repo.createThread({
        projectId: project.id,
        title: 'API Design',
        workspaceMode: 'local'
      })
      const m1 = createUserMessage(thread.id, fe.id, 'First question', 100)
      m1.quote = {
        source: 'discussion' as const,
        scope: 'message' as const,
        sourceMessageId: 'm',
        parts: [{ messageId: 'm', text: 'hello' }],
        discussion: {
          discussionId: 'd',
          topic: 'Fake',
          fromAgentId: 'x',
          toAgentId: 'y',
          fromAgentName: 'Fake',
          toAgentName: 'Fake',
          createdAt: 1
        }
      }
      const m2 = {
        ...createStreamingAgentMessage(thread.id, be.id, 101),
        turnAnchor: false,
        status: 'done' as const,
        replyToMessageId: m1.id,
        content: 'BE answer'
      }
      const m3 = createUserMessage(thread.id, fe.id, 'Later question', 101)
      insertMessageRow(db.db, m1)
      insertMessageRow(db.db, m2)
      const sibling = { ...m2, id: `${m2.id}-last`, content: 'Same turn follow-up', turnId: m2.id }
      insertMessageRow(db.db, sibling)
      db.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'T', checkpoint_sid = 'codex-sess-2', checkpoint_engine = 'codex' WHERE id IN (?, ?)"
        )
        .run(m2.id, sibling.id)
      insertMessageRow(db.db, m3)

      saveAgentSessionHandle(db.db, thread.id, fe, 'claude-sess-1')
      saveAgentSessionHandle(db.db, thread.id, be, 'codex-sess-2')

      const branched = await branchThreadFromMessage(db.db, paths, thread.id, m2.id)
      expect(branched).not.toBeNull()
      expect(branched!.id).not.toBe(thread.id)
      expect(branched!.title).toBe('API Design (Branch)')
      expect(branched!.directAgentId).toBeUndefined()

      const branchedMessages = listThreadMessagesFromDb(db.db, branched!.id)
      expect(branchedMessages[0]?.quote).toEqual(m1.quote)
      expect(branchedMessages[1]?.replyToMessageId).toBe(branchedMessages[0]!.id)
      expect(branchedMessages[1]?.replyToMessageId).not.toBe(m1.id)
      expect(branchedMessages.map((m) => m.content)).toEqual([
        'First question',
        'BE answer',
        'Same turn follow-up'
      ])
      for (const [agent, own, other, parentSid] of [
        [fe, 'First question', 'BE answer', 'claude-sess-1'],
        [be, 'BE answer', 'First question', 'codex-sess-2']
      ] as const) {
        expect(loadAgentSessionHandle(db.db, branched!.id, agent)).toBeUndefined()
        const seed = prependSessionHistory(db.db, branched!.id, agent.id, 'continue')
        expect(seed).toContain(own)
        expect(seed).not.toContain(other)
        expect(seed).not.toContain('Later question')
        saveAgentSessionHandle(db.db, branched!.id, agent, `new-${parentSid}`)
        expect(prependSessionHistory(db.db, branched!.id, agent.id, 'next')).toBe('next')
        expect(loadAgentSessionHandle(db.db, thread.id, agent)?.nativeSessionId).toBe(parentSid)
      }
    } finally {
      db.close()
    }
  })

  it('seeds Pi with its completed text up to the anchor and keeps the parent session independent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-pi-branch-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(root)
    const database = new CowooDatabase(':memory:')
    const db = database.db

    try {
      const repo = new ProjectRepository(db, paths)
      const project = repo.createProject({
        name: 'Demo',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const [pi, other] = ['Pi', 'Other'].map((name) =>
        repo.createAgent(
          CreateAgentInputSchema.parse({
            scope: 'project',
            projectId: project.id,
            name,
            engine: name === 'Pi' ? 'pi' : 'codex'
          })
        )
      )
      const thread = repo.createThread({ projectId: project.id, workspaceMode: 'local' })
      const anchor = {
        ...createStreamingAgentMessage(thread.id, pi!.id, 101),
        status: 'done' as const,
        turnAnchor: false,
        content: 'visible answer'
      }
      insertMessageRow(db, createUserMessage(thread.id, other!.id, 'foreign text', 80))
      insertMessageRow(db, {
        ...createStreamingAgentMessage(thread.id, pi!.id, 90),
        content: 'unfinished'
      })
      insertMessageRow(db, createUserMessage(thread.id, pi!.id, 'visible question', 100))
      insertMessageRow(db, anchor)
      db.prepare('UPDATE messages SET steps_json = ? WHERE id = ?').run(
        '[{"type":"tool","output":"private tool result"}]',
        anchor.id
      )
      const selected = {
        ...anchor,
        id: 'codex-publication',
        senderAgentId: other!.id,
        content: 'Codex reply'
      }
      insertMessageRow(db, selected)
      db.prepare(
        "UPDATE messages SET native_turn_id = 'T', checkpoint_sid = 'sid', checkpoint_engine = 'codex' WHERE id = ?"
      ).run(selected.id)
      insertMessageRow(db, createUserMessage(thread.id, pi!.id, 'late text', 101))
      saveAgentSessionHandle(db, thread.id, pi!, 'parent')

      const branch = (await branchThreadFromMessage(db, paths, thread.id, selected.id))!
      insertMessageRow(db, createUserMessage(branch.id, pi!.id, 'after branch', 102))
      const input = prependSessionHistory(db, branch.id, pi!.id, 'current request')
      expect(input).toContain('visible question')
      expect(input).toContain('visible answer')
      expect(input).not.toMatch(
        /foreign text|unfinished|late text|after branch|private tool result/
      )
      expect(input.endsWith('current request')).toBe(true)
      expect(loadAgentSessionHandle(db, branch.id, pi!)).toBeUndefined()
      expect(prependSessionHistory(db, branch.id, other!.id, 'next')).not.toContain(
        'visible answer'
      )

      saveAgentSessionHandle(db, branch.id, pi!, 'independent')
      expect(prependSessionHistory(db, branch.id, pi!.id, 'next')).toBe('next')
      expect(loadAgentSessionHandle(db, thread.id, pi!)?.nativeSessionId).toBe('parent')
    } finally {
      database.close()
    }
  })

  it('creates a standalone task thread when branching from a direct chat', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-branch-direct-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, paths)
      const project = repo.createProject({
        name: 'Demo',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const fe = repo.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.id,
          name: 'FE',
          engine: 'claude'
        })
      )
      const direct = repo.getOrCreateDirectThread(project.id, fe.id)!
      const m1 = createUserMessage(direct.id, fe.id, 'Draft idea', 100)
      insertMessageRow(db.db, m1)
      saveAgentSessionHandle(db.db, direct.id, fe, 'direct-sess-1')

      expect(await branchThreadFromMessage(db.db, paths, direct.id, m1.id)).toBeNull()
      const reply = {
        ...createStreamingAgentMessage(direct.id, fe.id, 101),
        status: 'done' as const,
        content: 'Draft ready'
      }
      insertMessageRow(db.db, reply)
      db.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'T', checkpoint_sid = 'direct-sess-1', checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(reply.id)
      const branched = (await branchThreadFromMessage(db.db, paths, direct.id, reply.id))!
      expect(branched.directAgentId).toBeUndefined()
      expect(loadAgentSessionHandle(db.db, branched.id, fe)).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('propagates tracking failure and sets a fail-closed replayFloor when branching a tainted thread', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-branch-tainted-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, paths)
      const project = repo.createProject({
        name: 'Demo',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const fe = repo.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.id,
          name: 'FE',
          engine: 'claude'
        })
      )
      const thread = repo.createThread({ projectId: project.id, title: 'Tainted' })
      const userMsg = createUserMessage(thread.id, fe.id, 'Question', 100)
      insertMessageRow(db.db, userMsg)
      const reply = {
        ...createStreamingAgentMessage(thread.id, fe.id, 101),
        status: 'done' as const,
        turnAnchor: false,
        content: 'Answer'
      }
      insertMessageRow(db.db, reply)
      db.db.prepare("UPDATE messages SET native_turn_id = 'T1' WHERE id = ?").run(reply.id)
      const stateStore = new InMemoryMemorySessionStateStore()
      markMemorySessionTrackingFailed(thread.id, fe.id, `project-agent:${project.id}:${fe.id}`)

      const branched = (await branchThreadFromMessage(
        db.db,
        paths,
        thread.id,
        reply.id,
        stateStore
      ))!
      expect(threadHasMemorySessionTrackingFailed(branched.id)).toBe(true)
      expect((await stateStore.read(branched.id, fe.id))?.replayFloor).toBeGreaterThan(0)
      expect(new FileMemorySessionStateStore(paths)).toBeDefined()
    } finally {
      db.close()
    }
  })
})
