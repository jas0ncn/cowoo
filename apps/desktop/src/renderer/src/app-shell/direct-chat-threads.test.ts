import type { Thread, ThreadActivity } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { parseSidebarScope } from '../state/right-sidebar-session'
import { selectParticipatedTaskThreads } from './direct-chat-threads'

function makeThread(overrides: Partial<Thread> & { id: string }): Thread {
  return {
    projectId: 'p1',
    title: overrides.id,
    pinned: false,
    workspaceMode: 'local',
    worktrees: [],
    status: 'idle',
    createdAt: 100,
    updatedAt: 100,
    ...overrides
  }
}

describe('selectParticipatedTaskThreads', () => {
  it('excludes direct chats and unrelated task threads, and includes live + fallback activity', () => {
    const threads: Thread[] = [
      makeThread({
        id: 't-direct',
        directAgentId: 'ag-fe',
        updatedAt: 999,
        activity: { participantAgentIds: ['ag-fe'] }
      }),
      makeThread({
        id: 't-other',
        updatedAt: 500,
        activity: { participantAgentIds: ['ag-be'] }
      }),
      makeThread({
        id: 't-fallback',
        updatedAt: 200,
        activity: { participantAgentIds: ['ag-fe'] }
      }),
      makeThread({
        id: 't-live',
        updatedAt: 400
      })
    ]
    const liveActivity: Record<string, ThreadActivity> = {
      't-live': { participantAgentIds: ['ag-fe', 'ag-qa'] }
    }

    const result = selectParticipatedTaskThreads(threads, liveActivity, 'ag-fe')
    expect(result.map((t) => t.id)).toEqual(['t-live', 't-fallback'])
  })

  it('excludes archived task threads from participated threads (AC-11b)', () => {
    const threads: Thread[] = [
      makeThread({
        id: 't-active',
        updatedAt: 200,
        activity: { participantAgentIds: ['ag-fe'] }
      }),
      makeThread({
        id: 't-archived-status',
        status: 'archived',
        archivedAt: 300,
        updatedAt: 500,
        activity: { participantAgentIds: ['ag-fe'] }
      }),
      makeThread({
        id: 't-archived-ts',
        archivedAt: 400,
        updatedAt: 600,
        activity: { participantAgentIds: ['ag-fe'] }
      })
    ]
    const result = selectParticipatedTaskThreads(threads, {}, 'ag-fe')
    expect(result.map((t) => t.id)).toEqual(['t-active'])
  })

  it('sorts strictly by pinned DESC then updatedAt DESC', () => {
    const threads: Thread[] = [
      makeThread({
        id: 't-unpinned-new',
        pinned: false,
        updatedAt: 900,
        activity: { participantAgentIds: ['ag-fe'] }
      }),
      makeThread({
        id: 't-pinned-old',
        pinned: true,
        updatedAt: 100,
        activity: { participantAgentIds: ['ag-fe'] }
      }),
      makeThread({
        id: 't-pinned-new',
        pinned: true,
        updatedAt: 500,
        activity: { participantAgentIds: ['ag-fe'] }
      }),
      makeThread({
        id: 't-unpinned-old',
        pinned: false,
        updatedAt: 300,
        activity: { participantAgentIds: ['ag-fe'] }
      })
    ]

    const result = selectParticipatedTaskThreads(threads, {}, 'ag-fe')
    expect(result.map((t) => t.id)).toEqual([
      't-pinned-new',
      't-pinned-old',
      't-unpinned-new',
      't-unpinned-old'
    ])
  })
})

describe('parseSidebarScope', () => {
  it('distinguishes pending direct chats, persisted threads, external sessions, and no-project scopes', () => {
    expect(parseSidebarScope(JSON.stringify(['p1', null, 'direct', 'ag-fe']))).toEqual({
      projectId: 'p1',
      threadId: null,
      pendingDirectAgentId: 'ag-fe'
    })

    expect(parseSidebarScope(JSON.stringify(['p1', 'th-1']))).toEqual({
      projectId: 'p1',
      threadId: 'th-1',
      pendingDirectAgentId: null
    })

    expect(parseSidebarScope(JSON.stringify([null, null, 'codex', 'sess-123']))).toEqual({
      projectId: null,
      threadId: null,
      pendingDirectAgentId: null
    })

    expect(parseSidebarScope(JSON.stringify([null, null, 'direct', 'fake-ext']))).toEqual({
      projectId: null,
      threadId: null,
      pendingDirectAgentId: null
    })

    expect(parseSidebarScope(JSON.stringify([null, null]))).toEqual({
      projectId: null,
      threadId: null,
      pendingDirectAgentId: null
    })
  })
})
