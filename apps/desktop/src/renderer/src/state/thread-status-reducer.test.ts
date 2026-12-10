import {
  THREAD_COMPLETION_CAP,
  type HandoffEvent,
  type PendingInteraction,
  type ThreadStatusSummary
} from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  aggregateCollapsedProject,
  aggregateDirectGroup,
  aggregateHiddenTaskThreads,
  countUnreadCompletions,
  formatUnreadCount,
  isThreadWaiting,
  mergeThreadCompletions,
  reduceHandoffUpdated,
  reduceHydrateSummaries,
  resolveFourLevelMode,
  type ThreadStatusData
} from './thread-status-reducer'

const EMPTY_DATA: ThreadStatusData = {
  byThreadId: {},
  directKeyToThreadId: {},
  entriesByProject: {}
}

const baselineCursorFor = () => ({ at: 1000, id: null })

function makeInteraction(requestId: string, threadId: string): PendingInteraction {
  return {
    requestId,
    kind: 'approval',
    threadId,
    messageId: `m-${requestId}`,
    agentId: 'a1',
    title: 'Approve',
    action: 'Bash',
    options: [{ id: 'allow_once', label: 'Allow', kind: 'allow_once' }],
    createdAt: 1
  }
}

function makeHandoff(id: string, threadId: string, status: HandoffEvent['status']): HandoffEvent {
  return {
    id,
    threadId,
    sourceMessageId: 'm1',
    fromAgentId: 'a1',
    toAgentId: 'a2',
    pairKey: 'a1:a2',
    title: 'Handoff',
    content: 'Work',
    refs: [],
    status,
    createdAt: 10
  }
}

describe('thread-status-reducer', () => {
  it('merges completions deterministically by (completedAt DESC, id DESC) and caps at 100', () => {
    const merged = mergeThreadCompletions(
      [{ id: 'a', completedAt: 2000 }],
      [
        { id: 'c', completedAt: 2000 },
        { id: 'b', completedAt: 2000 },
        { id: 'a', completedAt: 2000 }
      ]
    )
    expect(merged).toEqual([
      { id: 'c', completedAt: 2000 },
      { id: 'b', completedAt: 2000 },
      { id: 'a', completedAt: 2000 }
    ])

    const bulk = Array.from({ length: 120 }, (_, i) => ({
      id: `m-${i}`,
      completedAt: 5000 + i
    }))
    const capped = mergeThreadCompletions([], bulk)
    expect(capped).toHaveLength(THREAD_COMPLETION_CAP)
    expect(formatUnreadCount(99)).toBe('99')
    expect(formatUnreadCount(capped.length)).toBe('99+')
    expect(countUnreadCompletions(capped, { at: 0, id: null })).toBe(THREAD_COMPLETION_CAP)
  })

  it('computes waiting union and keeps plain-text done threads non-waiting (AC-16)', () => {
    const plainDone = {
      threadId: 't-plain',
      projectId: 'p1',
      status: 'idle' as const,
      recentCompletions: [{ id: 'm1', completedAt: 2000 }],
      pendingConfirmHandoffIds: []
    }
    expect(isThreadWaiting(plainDone, [], [])).toBe(false)
    expect(isThreadWaiting(plainDone, [makeInteraction('r1', 't-plain')], [])).toBe(true)
    expect(isThreadWaiting({ ...plainDone, pendingConfirmHandoffIds: ['h1'] }, [], [])).toBe(true)
    expect(isThreadWaiting(plainDone, [], [makeHandoff('h1', 't-plain', 'pending_confirm')])).toBe(
      true
    )
    expect(isThreadWaiting({ ...plainDone, status: 'paused_guard' }, [], [])).toBe(true)
    expect(isThreadWaiting(plainDone, [], [makeHandoff('h1', 't-plain', 'dispatched')])).toBe(false)
  })

  it('aggregates 4-level priority across DM, +N overflow, >6 hidden tasks, and D2 collapsed projects', () => {
    expect(resolveFourLevelMode(1, 2, 5)).toBe('waiting')
    expect(resolveFourLevelMode(0, 1, 5)).toBe('loading')
    expect(resolveFourLevelMode(0, 0, 5)).toBe('unread')
    expect(resolveFourLevelMode(0, 0, 0)).toBe('idle')

    const summaries: ThreadStatusSummary[] = [
      {
        threadId: 'task-1',
        projectId: 'p1',
        status: 'running',
        recentCompletions: [
          { id: 't1-m1', completedAt: 2000 },
          { id: 't1-m2', completedAt: 2100 }
        ],
        pendingConfirmHandoffIds: []
      },
      {
        threadId: 'task-hidden-wait',
        projectId: 'p1',
        status: 'idle',
        recentCompletions: [{ id: 'th-m1', completedAt: 2200 }],
        pendingConfirmHandoffIds: ['h-1']
      },
      {
        threadId: 'dm-1',
        projectId: 'p1',
        directAgentId: 'a1',
        status: 'running',
        recentCompletions: [{ id: 'd1-m1', completedAt: 2300 }],
        pendingConfirmHandoffIds: []
      },
      {
        threadId: 'dm-2',
        projectId: 'p1',
        directAgentId: 'a2',
        status: 'idle',
        recentCompletions: [
          { id: 'd2-m1', completedAt: 2400 },
          { id: 'd2-m2', completedAt: 2500 }
        ],
        pendingConfirmHandoffIds: []
      }
    ]
    const hydrated = reduceHydrateSummaries(EMPTY_DATA, summaries)
    const entries = hydrated.entriesByProject['p1']!
    // dm-1 has 2 parallel interactions; still counts as 1 waiting thread (G2).
    const interactionsByThread = {
      'dm-1': [makeInteraction('r1', 'dm-1'), makeInteraction('r2', 'dm-1')]
    }

    // D2 collapsed project aggregates both task and DM threads.
    expect(aggregateCollapsedProject(entries, interactionsByThread, {}, baselineCursorFor)).toEqual(
      {
        mode: 'waiting',
        waitingCount: 2,
        loadingCount: 1,
        taskUnreadCount: 3,
        dmUnreadCount: 3,
        totalUnreadCount: 6
      }
    )

    // DM group strictly excludes task threads; dm-1 waiting overrides running.
    expect(
      aggregateDirectGroup(entries, null, interactionsByThread, {}, baselineCursorFor)
    ).toEqual({
      mode: 'waiting',
      waitingCount: 1,
      loadingCount: 0,
      unreadCount: 3
    })
    expect(
      aggregateDirectGroup(entries, new Set(['a2']), interactionsByThread, {}, baselineCursorFor)
    ).toEqual({
      mode: 'unread',
      waitingCount: 0,
      loadingCount: 0,
      unreadCount: 2
    })

    // >6 hidden task threads reports waiting and unread side-by-side.
    expect(
      aggregateHiddenTaskThreads(
        entries,
        new Set(['task-hidden-wait']),
        interactionsByThread,
        {},
        baselineCursorFor
      )
    ).toEqual({ waitingCount: 1, unreadCount: 1 })
  })

  it('updates pendingConfirmHandoffIds idempotently on handoff_updated events', () => {
    const initial = reduceHydrateSummaries(EMPTY_DATA, [
      {
        threadId: 't1',
        projectId: 'p1',
        status: 'idle',
        recentCompletions: [],
        pendingConfirmHandoffIds: []
      }
    ])
    const pending = makeHandoff('h1', 't1', 'pending_confirm')
    const added = reduceHandoffUpdated(initial, pending)
    expect(added.byThreadId['t1']!.pendingConfirmHandoffIds).toEqual(['h1'])
    expect(reduceHandoffUpdated(added, pending)).toBe(added)

    const cleared = reduceHandoffUpdated(added, { ...pending, status: 'dispatched' })
    expect(cleared.byThreadId['t1']!.pendingConfirmHandoffIds).toEqual([])
  })
})
