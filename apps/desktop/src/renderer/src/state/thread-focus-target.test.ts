import type { Thread } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  nextActiveThreadAfterArchive,
  nextActiveThreadAfterDelete,
  sortActiveTaskThreads,
  sortArchivedTaskThreads
} from './thread-focus-target'

function makeThread(overrides: Partial<Thread> & { id: string }): Thread {
  return {
    projectId: 'p1',
    title: overrides.id,
    pinned: false,
    workspaceMode: 'local',
    worktrees: [],
    status: 'idle',
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    ...overrides
  }
}

describe('thread-focus-target', () => {
  it('sorts active threads by pinned/lastUserMessageAt/updatedAt and archived by archivedAt DESC', () => {
    const list: Thread[] = [
      makeThread({ id: 'direct', directAgentId: 'a1', updatedAt: 999 }),
      makeThread({ id: 'act-old', createdAt: 100, updatedAt: 100 }),
      makeThread({ id: 'act-new', lastUserMessageAt: 500, updatedAt: 500 }),
      makeThread({ id: 'act-pin', pinned: true, createdAt: 50, updatedAt: 50 }),
      makeThread({ id: 'arch-old', status: 'archived', archivedAt: 1000, createdAt: 10 }),
      makeThread({ id: 'arch-new', status: 'archived', archivedAt: 3000, createdAt: 20 })
    ]

    expect(sortActiveTaskThreads(list).map((t) => t.id)).toEqual(['act-pin', 'act-new', 'act-old'])
    expect(sortArchivedTaskThreads(list).map((t) => t.id)).toEqual(['arch-new', 'arch-old'])
  })

  it('computes archive focus target per AC-03 (next, previous, null, unchanged)', () => {
    const threads: Thread[] = [
      makeThread({ id: 't1', lastUserMessageAt: 300 }),
      makeThread({ id: 't2', lastUserMessageAt: 200 }),
      makeThread({ id: 't3', lastUserMessageAt: 100 }),
      makeThread({ id: 'arch-1', status: 'archived', archivedAt: 500 })
    ]

    // Archiving middle active thread focuses next active thread.
    expect(nextActiveThreadAfterArchive(threads, 't2', 't2')).toBe('t3')
    // Archiving last active thread focuses previous active thread.
    expect(nextActiveThreadAfterArchive(threads, 't3', 't3')).toBe('t2')
    // Archiving non-active thread leaves focus unchanged.
    expect(nextActiveThreadAfterArchive(threads, 't2', 't1')).toBe('t1')
    // Archiving sole active thread yields null (never jumps to archived).
    expect(nextActiveThreadAfterArchive([threads[0]!, threads[3]!], 't1', 't1')).toBeNull()
  })

  it('computes delete focus target for archived and active threads per AC-10', () => {
    const activeA = makeThread({ id: 'a1', lastUserMessageAt: 400 })
    const activeB = makeThread({ id: 'a2', lastUserMessageAt: 200 })
    const arch1 = makeThread({ id: 'z1', status: 'archived', archivedAt: 900 })
    const arch2 = makeThread({ id: 'z2', status: 'archived', archivedAt: 600 })
    const threads = [activeA, activeB, arch1, arch2]

    // Deleting first archived thread focuses next archived thread.
    expect(nextActiveThreadAfterDelete(threads, arch1, 'z1')).toBe('z2')
    // Deleting last archived thread focuses previous archived thread.
    expect(nextActiveThreadAfterDelete(threads, arch2, 'z2')).toBe('z1')
    // Deleting sole archived thread falls back to first active thread.
    expect(nextActiveThreadAfterDelete([activeA, arch1], arch1, 'z1')).toBe('a1')
    // Deleting sole archived thread when no active threads exist falls back to null.
    expect(nextActiveThreadAfterDelete([arch1], arch1, 'z1')).toBeNull()
    // Deleting sole active thread never jumps into archived list.
    expect(nextActiveThreadAfterDelete([activeA, arch1], activeA, 'a1')).toBeNull()
    // Deleting non-active thread keeps focus intact.
    expect(nextActiveThreadAfterDelete(threads, arch2, 'a1')).toBe('a1')
  })
})
