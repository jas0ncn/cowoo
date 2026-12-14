import { CHIEF_THREAD_ID, THREAD_COMPLETION_CAP } from '@cowoo/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { listThreadStatusSummaries } from './thread-status-summary-store.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupDb() {
  const home = mkdtempSync(join(tmpdir(), 'cowoo-thread-status-summary-'))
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
    content?: string
    turnAnchor?: boolean
    turnId?: string | null
    activityJson?: string | null
  }
) {
  cowooDb.db
    .prepare(
      `INSERT INTO messages (id, thread_id, sender_type, content, status, created_at, completed_at, turn_anchor, turn_id, activity_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.id,
      params.threadId,
      params.senderType,
      params.content ?? '',
      params.status,
      params.createdAt,
      params.completedAt,
      params.turnAnchor ? 1 : 0,
      params.turnId ?? null,
      params.activityJson ?? null
    )
}

function insertHandoff(
  cowooDb: CowooDatabase,
  params: {
    id: string
    threadId: string
    sourceMessageId: string
    fromAgentId: string
    toAgentId: string
    status: 'queued' | 'pending_confirm' | 'dispatched' | 'cancelled'
    createdAt: number
  }
) {
  cowooDb.db
    .prepare(
      `INSERT INTO handoff_events
        (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Handoff', 'Details', '[]', ?, ?)`
    )
    .run(
      params.id,
      params.threadId,
      params.sourceMessageId,
      params.fromAgentId,
      params.toAgentId,
      `${params.fromAgentId}:${params.toAgentId}`,
      params.status,
      params.createdAt
    )
}

describe('thread-status-summary-store', () => {
  it('returns active task and direct threads, pending_confirm handoffs, and excludes archived entities', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const p1 = repository.createProjectWithManager({
        name: 'Alpha',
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

      const taskThread = repository.createThread({ projectId: p1.project.id, title: 'Task 1' })
      const archivedTask = repository.createThread({
        projectId: p1.project.id,
        title: 'Archived Task'
      })
      repository.updateThreadStatus(archivedTask.id, 'archived')
      const archivedAtTask = repository.createThread({
        projectId: p1.project.id,
        title: 'Archived At Task'
      })
      repository.archiveTaskThread(archivedAtTask.id, 1234)

      insertMessage(cowooDb, {
        id: 't-done',
        threadId: taskThread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 10,
        completedAt: 200
      })
      insertMessage(cowooDb, {
        id: 't-error',
        threadId: taskThread.id,
        senderType: 'agent',
        status: 'error',
        createdAt: 20,
        completedAt: 300
      })
      insertMessage(cowooDb, {
        id: 't-aborted',
        threadId: taskThread.id,
        senderType: 'agent',
        status: 'aborted',
        createdAt: 30,
        completedAt: 400
      })
      insertMessage(cowooDb, {
        id: 't-streaming',
        threadId: taskThread.id,
        senderType: 'agent',
        status: 'streaming',
        createdAt: 40,
        completedAt: null
      })
      insertMessage(cowooDb, {
        id: 't-user',
        threadId: taskThread.id,
        senderType: 'user',
        status: 'done',
        createdAt: 50,
        completedAt: 500
      })
      insertMessage(cowooDb, {
        id: 'dm-done',
        threadId: p1.thread.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 60,
        completedAt: 600
      })

      insertHandoff(cowooDb, {
        id: 'h-pending-1',
        threadId: taskThread.id,
        sourceMessageId: 't-done',
        fromAgentId: p1.manager.id,
        toAgentId: archivedAgent.agent.id,
        status: 'pending_confirm',
        createdAt: 100
      })
      insertHandoff(cowooDb, {
        id: 'h-dispatched',
        threadId: taskThread.id,
        sourceMessageId: 't-done',
        fromAgentId: p1.manager.id,
        toAgentId: archivedAgent.agent.id,
        status: 'dispatched',
        createdAt: 110
      })
      insertHandoff(cowooDb, {
        id: 'h-pending-2',
        threadId: taskThread.id,
        sourceMessageId: 't-error',
        fromAgentId: p1.manager.id,
        toAgentId: archivedAgent.agent.id,
        status: 'pending_confirm',
        createdAt: 120
      })
      repository.updateThreadStatus(taskThread.id, 'paused_guard')

      const summaries = listThreadStatusSummaries(cowooDb.db, 0)
      const byId = new Map(summaries.map((item) => [item.threadId, item]))

      expect(summaries).toHaveLength(3)
      expect(byId.get(CHIEF_THREAD_ID)).toMatchObject({ status: 'idle', recentCompletions: [] })
      expect(byId.get(taskThread.id)).toEqual({
        threadId: taskThread.id,
        projectId: p1.project.id,
        status: 'paused_guard',
        recentCompletions: [
          { id: 't-error', completedAt: 300 },
          { id: 't-done', completedAt: 200 }
        ],
        pendingConfirmHandoffIds: ['h-pending-1', 'h-pending-2']
      })
      expect(byId.get(p1.thread.id)).toEqual({
        threadId: p1.thread.id,
        projectId: p1.project.id,
        directAgentId: p1.manager.id,
        status: 'idle',
        recentCompletions: [{ id: 'dm-done', completedAt: 600 }],
        pendingConfirmHandoffIds: []
      })
      expect(byId.has(archivedProject.thread.id)).toBe(false)
      expect(byId.has(archivedAgent.thread.id)).toBe(false)
      expect(byId.has(archivedTask.id)).toBe(false)
      expect(byId.has(archivedAtTask.id)).toBe(false)
    } finally {
      cowooDb.close()
    }
  })

  it('uses inclusive >= since, deterministic (completed_at DESC, id DESC) ordering, and caps at 100', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const { project } = repository.createProjectWithManager({
        name: 'Volume',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const task = repository.createThread({ projectId: project.id, title: 'Heavy' })
      for (let i = 1; i <= 102; i += 1) {
        insertMessage(cowooDb, {
          id: `m-${String(i).padStart(3, '0')}`,
          threadId: task.id,
          senderType: 'agent',
          status: i % 4 === 0 ? 'error' : 'done',
          createdAt: i,
          completedAt: i * 10
        })
      }
      insertMessage(cowooDb, {
        id: 'same-a',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 200,
        completedAt: 2000
      })
      insertMessage(cowooDb, {
        id: 'same-c',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 201,
        completedAt: 2000
      })
      insertMessage(cowooDb, {
        id: 'same-b',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 202,
        completedAt: 2000
      })

      const all = listThreadStatusSummaries(cowooDb.db, 0).find((s) => s.threadId === task.id)!
      expect(all.recentCompletions).toHaveLength(THREAD_COMPLETION_CAP)
      expect(all.recentCompletions.slice(0, 4)).toEqual([
        { id: 'same-c', completedAt: 2000 },
        { id: 'same-b', completedAt: 2000 },
        { id: 'same-a', completedAt: 2000 },
        { id: 'm-102', completedAt: 1020 }
      ])

      // Inclusive >= since preserves all same-ms siblings at boundary 2000.
      const boundary = listThreadStatusSummaries(cowooDb.db, 2000).find(
        (s) => s.threadId === task.id
      )!
      expect(boundary.recentCompletions).toEqual([
        { id: 'same-c', completedAt: 2000 },
        { id: 'same-b', completedAt: 2000 },
        { id: 'same-a', completedAt: 2000 }
      ])
    } finally {
      cowooDb.close()
    }
  })

  it('includes error completions in Thread.lastCompletedAt via LATEST_COMPLETION_SQL', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const { project } = repository.createProjectWithManager({
        name: 'LastCompletion',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const task = repository.createThread({ projectId: project.id, title: 'Err' })
      insertMessage(cowooDb, {
        id: 'e1',
        threadId: task.id,
        senderType: 'agent',
        status: 'error',
        createdAt: 10,
        completedAt: 999
      })
      expect(repository.getThreadById(task.id)?.lastCompletedAt).toBe(999)
    } finally {
      cowooDb.close()
    }
  })

  it('counts each published agent turn once (excluding turn_id publications and silent turns)', () => {
    const { cowooDb, repository } = setupDb()
    try {
      const { project } = repository.createProjectWithManager({
        name: 'TurnDedup',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const task = repository.createThread({ projectId: project.id, title: 'Support' })

      // 1. Completed turn with 2 send_message publications -> must count as 1 (anchor only).
      insertMessage(cowooDb, {
        id: 'turn-1',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 1000,
        completedAt: 1050,
        turnAnchor: true,
        activityJson: JSON.stringify({
          explored: 2,
          edits: 0,
          commands: 1,
          memoryUpdated: false,
          memoryFailed: false,
          other: 2
        })
      })
      insertMessage(cowooDb, {
        id: 'pub-1a',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 1030,
        completedAt: 1030,
        content: 'First update',
        turnId: 'turn-1'
      })
      insertMessage(cowooDb, {
        id: 'pub-1b',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 1045,
        completedAt: 1045,
        content: 'Final answer',
        turnId: 'turn-1'
      })

      // 2. Anchor with publication even when activity_json is NULL -> must still count as 1.
      insertMessage(cowooDb, {
        id: 'turn-2',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 2000,
        completedAt: 2020,
        turnAnchor: true
      })
      insertMessage(cowooDb, {
        id: 'pub-2',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 2010,
        completedAt: 2010,
        content: 'Reply without activity summary',
        turnId: 'turn-2'
      })

      // 3. Silent completed turns (no content, no activity, no publication) -> excluded.
      insertMessage(cowooDb, {
        id: 'silent-null',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 3000,
        completedAt: 3010,
        turnAnchor: true
      })
      insertMessage(cowooDb, {
        id: 'silent-zero',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 3020,
        completedAt: 3030,
        turnAnchor: true,
        activityJson: JSON.stringify({
          explored: 0,
          edits: 0,
          commands: 0,
          memoryUpdated: false,
          memoryFailed: false,
          other: 0
        })
      })

      // 4. Activity-only turn (memoryUpdated: true) -> visible, counts as 1.
      insertMessage(cowooDb, {
        id: 'turn-mem',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 3100,
        completedAt: 3150,
        turnAnchor: true,
        activityJson: JSON.stringify({
          explored: 0,
          edits: 0,
          commands: 0,
          memoryUpdated: true,
          memoryFailed: false,
          other: 0
        })
      })

      // 5. In-progress streaming turn that already emitted a mid-turn publication -> 0 until turn finishes.
      insertMessage(cowooDb, {
        id: 'turn-live',
        threadId: task.id,
        senderType: 'agent',
        status: 'streaming',
        createdAt: 4000,
        completedAt: null,
        turnAnchor: true
      })
      insertMessage(cowooDb, {
        id: 'pub-live',
        threadId: task.id,
        senderType: 'agent',
        status: 'done',
        createdAt: 4050,
        completedAt: 4050,
        content: 'Working on it...',
        turnId: 'turn-live'
      })

      const summary = listThreadStatusSummaries(cowooDb.db, 0).find((s) => s.threadId === task.id)!
      expect(summary.recentCompletions).toEqual([
        { id: 'turn-mem', completedAt: 3150 },
        { id: 'turn-2', completedAt: 2020 },
        { id: 'turn-1', completedAt: 1050 }
      ])
      expect(repository.getThreadById(task.id)?.lastCompletedAt).toBe(3150)
    } finally {
      cowooDb.close()
    }
  })
})
