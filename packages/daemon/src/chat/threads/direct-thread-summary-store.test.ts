import { DIRECT_THREAD_COMPLETION_CAP } from '@cowoo/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { getThreadRoutingMeta, listDirectThreadSummaries } from './direct-thread-summary-store.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupDb() {
  const home = mkdtempSync(join(tmpdir(), 'cowoo-dm-summary-test-'))
  tempDirs.push(home)
  const paths = resolveCowooPaths(home)
  const cowooDb = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(cowooDb.db, paths)
  return { cowooDb, repository }
}

function insertMessage(
  cowooDb: CowooDatabase,
  params: {
    id: string
    threadId: string
    senderType: 'user' | 'agent' | 'system'
    status: 'streaming' | 'done' | 'error' | 'aborted'
    createdAt: number
    completedAt: number | null
    turnAnchor?: boolean
    turnId?: string | null
  }
) {
  cowooDb.db
    .prepare(
      `INSERT INTO messages (id, thread_id, sender_type, content, status, created_at, completed_at, turn_anchor, turn_id)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, ?)`
    )
    .run(
      params.id,
      params.threadId,
      params.senderType,
      params.status,
      params.createdAt,
      params.completedAt,
      params.turnAnchor ? 1 : 0,
      params.turnId ?? null
    )
}

describe('direct-thread-summary-store', () => {
  it('filters out task threads, welcome/aborted/streaming/user messages, archived entities, and unlinked global agents', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const p1 = repository.createProjectWithManager({
        name: 'Alpha',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const p2 = repository.createProjectWithManager({
        name: 'Beta',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const archivedProject = repository.createProjectWithManager({
        name: 'Archived',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      cowooDb.db
        .prepare('UPDATE projects SET archived_at = ? WHERE id = ?')
        .run(100, archivedProject.project.id)

      const archivedAgent = repository.createAgentWithWelcome(
        p1.project.id,
        {
          scope: 'project',
          projectId: p1.project.id,
          name: 'Retired',
          engine: 'claude',
          model: null,
          config: {}
        },
        'Welcome'
      )
      repository.setAgentArchived(archivedAgent.agent.id, true)

      const globalAgent = repository.createAgent({
        scope: 'global',
        projectId: null,
        name: 'GlobalHelper',
        engine: 'claude',
        model: null,
        config: {}
      })
      cowooDb.db
        .prepare(
          'INSERT INTO project_global_agents (project_id, agent_id, added_at) VALUES (?, ?, ?)'
        )
        .run(p1.project.id, globalAgent.id, 1)
      cowooDb.db
        .prepare(
          'INSERT INTO project_global_agents (project_id, agent_id, added_at) VALUES (?, ?, ?)'
        )
        .run(p2.project.id, globalAgent.id, 1)

      const globalDmP1 = repository.getOrCreateDirectThread(p1.project.id, globalAgent.id)!
      const globalDmP2 = repository.getOrCreateDirectThread(p2.project.id, globalAgent.id)!

      // Create an unlinked global agent whose direct thread remains in SQLite after unlink.
      const unlinkedGlobal = repository.createAgent({
        scope: 'global',
        projectId: null,
        name: 'UnlinkedGlobal',
        engine: 'claude',
        model: null,
        config: {}
      })
      cowooDb.db
        .prepare(
          'INSERT INTO project_global_agents (project_id, agent_id, added_at) VALUES (?, ?, ?)'
        )
        .run(p1.project.id, unlinkedGlobal.id, 1)
      const unlinkedDm = repository.getOrCreateDirectThread(p1.project.id, unlinkedGlobal.id)!
      cowooDb.db
        .prepare('DELETE FROM project_global_agents WHERE project_id = ? AND agent_id = ?')
        .run(p1.project.id, unlinkedGlobal.id)

      const taskThread = repository.createThread({ projectId: p1.project.id, title: 'Task' })

      // Populate messages on p1 manager DM: welcome (completedAt=null already inserted), done, error, aborted, streaming, user.
      insertMessage(cowooDb, {
        id: 'u1',
        threadId: p1.thread.id,
        senderType: 'user',
        status: 'done',
        createdAt: 10,
        completedAt: 10
      })
      insertMessage(cowooDb, {
        id: 'a-done',
        threadId: p1.thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 20,
        completedAt: 200
      })
      insertMessage(cowooDb, {
        id: 'a-error',
        threadId: p1.thread.id,
        senderType: 'agent',
        status: 'error',
        createdAt: 30,
        completedAt: 300
      })
      insertMessage(cowooDb, {
        id: 'a-aborted',
        threadId: p1.thread.id,
        senderType: 'agent',
        status: 'aborted',
        createdAt: 40,
        completedAt: 400
      })
      insertMessage(cowooDb, {
        id: 'a-streaming',
        threadId: p1.thread.id,
        senderType: 'agent',
        status: 'streaming',
        createdAt: 50,
        completedAt: null
      })

      // Messages on task thread, archived entities, unlinked global agent, and P1/P2 global DMs.
      insertMessage(cowooDb, {
        id: 'task-done',
        threadId: taskThread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 10,
        completedAt: 500
      })
      insertMessage(cowooDb, {
        id: 'archived-proj-done',
        threadId: archivedProject.thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 10,
        completedAt: 500
      })
      insertMessage(cowooDb, {
        id: 'archived-agent-done',
        threadId: archivedAgent.thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 10,
        completedAt: 500
      })
      insertMessage(cowooDb, {
        id: 'unlinked-done',
        threadId: unlinkedDm.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 10,
        completedAt: 500
      })
      insertMessage(cowooDb, {
        id: 'g-p1-1',
        threadId: globalDmP1.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 10,
        completedAt: 600
      })
      insertMessage(cowooDb, {
        id: 'g-p2-1',
        threadId: globalDmP2.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 10,
        completedAt: 700
      })
      repository.updateThreadStatus(globalDmP1.id, 'running')

      const summaries = listDirectThreadSummaries(cowooDb.db, 0)
      const byKey = new Map(summaries.map((s) => [`${s.projectId}:${s.agentId}`, s]))

      expect(summaries).toHaveLength(4)
      expect(byKey.get(`${p1.project.id}:${p1.manager.id}`)?.recentCompletions).toEqual([
        { id: 'a-error', completedAt: 300 },
        { id: 'a-done', completedAt: 200 }
      ])
      expect(byKey.get(`${p2.project.id}:${p2.manager.id}`)?.recentCompletions).toEqual([])
      expect(byKey.get(`${p1.project.id}:${globalAgent.id}`)).toEqual({
        threadId: globalDmP1.id,
        projectId: p1.project.id,
        agentId: globalAgent.id,
        status: 'running',
        recentCompletions: [{ id: 'g-p1-1', completedAt: 600 }]
      })
      expect(byKey.get(`${p2.project.id}:${globalAgent.id}`)).toEqual({
        threadId: globalDmP2.id,
        projectId: p2.project.id,
        agentId: globalAgent.id,
        status: 'idle',
        recentCompletions: [{ id: 'g-p2-1', completedAt: 700 }]
      })
      expect(summaries.some((s) => s.threadId === taskThread.id)).toBe(false)
      expect(summaries.some((s) => s.threadId === archivedProject.thread.id)).toBe(false)
      expect(summaries.some((s) => s.threadId === archivedAgent.thread.id)).toBe(false)
      expect(summaries.some((s) => s.threadId === unlinkedDm.id)).toBe(false)
    } finally {
      cowooDb.close()
    }
  })

  it('respects since filter, preserves same-ms completions, orders DESC, and caps at 100', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const { thread } = repository.createProjectWithManager({
        name: 'Volume',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      // Insert 105 completions, including two sharing the same millisecond timestamp.
      for (let i = 1; i <= 103; i += 1) {
        insertMessage(cowooDb, {
          id: `m-${i}`,
          threadId: thread.id,
          senderType: 'agent',
          status: i % 5 === 0 ? 'error' : 'done',
          createdAt: i,
          completedAt: i * 10
        })
      }
      insertMessage(cowooDb, {
        id: 'same-ms-a',
        threadId: thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 104,
        completedAt: 2000
      })
      insertMessage(cowooDb, {
        id: 'same-ms-b',
        threadId: thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 105,
        completedAt: 2000
      })

      const all = listDirectThreadSummaries(cowooDb.db, 0)
      expect(all[0]!.recentCompletions).toHaveLength(DIRECT_THREAD_COMPLETION_CAP)
      expect(all[0]!.recentCompletions.slice(0, 3)).toEqual([
        { id: 'same-ms-b', completedAt: 2000 },
        { id: 'same-ms-a', completedAt: 2000 },
        { id: 'm-103', completedAt: 1030 }
      ])

      const sinceFiltered = listDirectThreadSummaries(cowooDb.db, 1020)
      expect(sinceFiltered[0]!.recentCompletions).toEqual([
        { id: 'same-ms-b', completedAt: 2000 },
        { id: 'same-ms-a', completedAt: 2000 },
        { id: 'm-103', completedAt: 1030 }
      ])
    } finally {
      cowooDb.close()
    }
  })

  it('resolves thread routing metadata for direct threads, task threads, and missing ids', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const {
        project,
        manager,
        thread: directThread
      } = repository.createProjectWithManager({
        name: 'Routing',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const taskThread = repository.createThread({ projectId: project.id, title: 'Task' })

      expect(getThreadRoutingMeta(cowooDb.db, directThread.id)).toEqual({
        projectId: project.id,
        directAgentId: manager.id
      })
      expect(getThreadRoutingMeta(cowooDb.db, taskThread.id)).toEqual({
        projectId: project.id
      })
      expect(getThreadRoutingMeta(cowooDb.db, 'missing')).toBeNull()
    } finally {
      cowooDb.close()
    }
  })

  it('excludes turn_id publication sub-rows and silent turns from direct thread completions', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const { thread } = repository.createProjectWithManager({
        name: 'DirectDedup',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      insertMessage(cowooDb, {
        id: 'dm-turn',
        threadId: thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 100,
        completedAt: 250,
        turnAnchor: true
      })
      insertMessage(cowooDb, {
        id: 'dm-pub',
        threadId: thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 200,
        completedAt: 200,
        turnId: 'dm-turn'
      })
      insertMessage(cowooDb, {
        id: 'dm-silent',
        threadId: thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 300,
        completedAt: 310,
        turnAnchor: true
      })

      const summaries = listDirectThreadSummaries(cowooDb.db, 0)
      expect(summaries[0]?.recentCompletions).toEqual([{ id: 'dm-turn', completedAt: 250 }])
    } finally {
      cowooDb.close()
    }
  })
})
