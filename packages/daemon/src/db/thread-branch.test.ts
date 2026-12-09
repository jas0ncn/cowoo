import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateAgentInputSchema } from '@cowoo/shared'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb,
  loadAgentSessionHandle,
  saveAgentSessionHandle
} from '../orchestrator/thread-message-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { CowooDatabase } from './cowoo-database.js'
import { ProjectRepository } from './project-repository.js'
import { prependPiHistory } from './pi-history.js'
import { branchThreadFromMessage } from './thread-branch.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('branchThreadFromMessage', () => {
  it('copies messages up to the anchor and preserves Claude and Codex session handles', async () => {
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
      const m2 = {
        ...createStreamingAgentMessage(thread.id, fe.id, 101),
        status: 'done' as const,
        content: 'FE answer'
      }
      const m3 = createUserMessage(thread.id, be.id, 'Later question', 200)
      insertMessageRow(db.db, m1)
      insertMessageRow(db.db, m2)
      insertMessageRow(db.db, m3)

      saveAgentSessionHandle(db.db, thread.id, fe, 'claude-sess-1')
      saveAgentSessionHandle(db.db, thread.id, be, 'codex-sess-2')

      const branched = await branchThreadFromMessage(db.db, paths, thread.id, m2.id)
      expect(branched).not.toBeNull()
      expect(branched!.id).not.toBe(thread.id)
      expect(branched!.title).toBe('API Design (Branch)')
      expect(branched!.directAgentId).toBeUndefined()

      const branchedMessages = listThreadMessagesFromDb(db.db, branched!.id)
      expect(branchedMessages.map((m) => m.content)).toEqual(['First question', 'FE answer'])

      expect(loadAgentSessionHandle(db.db, branched!.id, fe)?.nativeSessionId).toBe('claude-sess-1')
      expect(loadAgentSessionHandle(db.db, branched!.id, be)?.nativeSessionId).toBe('codex-sess-2')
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
            engine: 'pi'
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
      insertMessageRow(db, createUserMessage(thread.id, pi!.id, 'late text', 101))
      saveAgentSessionHandle(db, thread.id, pi!, 'parent')

      const branch = (await branchThreadFromMessage(db, paths, thread.id, anchor.id))!
      insertMessageRow(db, createUserMessage(branch.id, pi!.id, 'after branch', 102))
      const input = prependPiHistory(db, branch.id, pi!.id, 'current request')
      expect(input).toContain('visible question')
      expect(input).toContain('visible answer')
      expect(input).not.toMatch(
        /foreign text|unfinished|late text|after branch|private tool result/
      )
      expect(input.endsWith('current request')).toBe(true)
      expect(loadAgentSessionHandle(db, branch.id, pi!)).toBeUndefined()
      expect(prependPiHistory(db, branch.id, other!.id, 'next')).not.toContain('visible answer')

      saveAgentSessionHandle(db, branch.id, pi!, 'independent')
      expect(prependPiHistory(db, branch.id, pi!.id, 'next')).toBe('next')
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

      const branched = await branchThreadFromMessage(db.db, paths, direct.id, m1.id)
      expect(branched).not.toBeNull()
      expect(branched!.directAgentId).toBeUndefined()
      expect(loadAgentSessionHandle(db.db, branched!.id, fe)?.nativeSessionId).toBe('direct-sess-1')
    } finally {
      db.close()
    }
  })
})
