import {
  DIRECT_THREAD_COMPLETION_CAP,
  type Agent,
  type DirectThreadSummary,
  type Message,
  type Thread
} from '@cowoo/shared'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const storageMap = new Map<string, string>()
let docVisibility: DocumentVisibilityState = 'visible'
let docHasFocus = true

type DirectStatusModule = typeof import('./direct-thread-status-store')
type ReadStateModule = typeof import('./thread-read-state')
type WorkspaceModule = typeof import('./workspace-store')
type UiShellModule = typeof import('./ui-shell-store')
type ExternalSessionsModule = typeof import('./external-sessions-store')

let directStatus: DirectStatusModule
let readState: ReadStateModule
let useWorkspaceStore: WorkspaceModule['useWorkspaceStore']
let useUiShellStore: UiShellModule['useUiShellStore']
let useExternalSessionsStore: ExternalSessionsModule['useExternalSessionsStore']

beforeAll(async () => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storageMap.set(key, value)
    },
    removeItem: (key: string) => {
      storageMap.delete(key)
    }
  })
  vi.stubGlobal('document', {
    get visibilityState() {
      return docVisibility
    },
    hasFocus: () => docHasFocus
  })
  directStatus = await import('./direct-thread-status-store')
  readState = await import('./thread-read-state')
  ;({ useWorkspaceStore } = await import('./workspace-store'))
  ;({ useUiShellStore } = await import('./ui-shell-store'))
  ;({ useExternalSessionsStore } = await import('./external-sessions-store'))
})

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'msg-1',
    threadId: 'dm-1',
    senderType: 'agent',
    senderAgentId: 'agent-1',
    targetAgentId: null,
    content: 'Reply',
    steps: [],
    status: 'done',
    usage: null,
    createdAt: 1000,
    completedAt: 2000,
    ...overrides
  }
}

function makeDirectThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 'dm-1',
    projectId: 'proj-1',
    directAgentId: 'agent-1',
    title: 'Lead',
    pinned: false,
    workspaceMode: 'local',
    worktrees: [],
    status: 'idle',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

beforeEach(() => {
  docVisibility = 'visible'
  docHasFocus = true
  storageMap.clear()
  readState.useReadThrough.setState({ [readState.BASELINE_KEY]: 1000 }, true)
  directStatus.useDirectThreadStatusStore.setState({
    byKey: {},
    keyByThreadId: {},
    entriesByProject: {}
  })
  useWorkspaceStore.setState({
    activeProjectId: 'proj-1',
    activeThreadId: 'other-thread',
    pendingDirectAgentId: null
  })
  useUiShellStore.setState({ workspaceView: 'chat', settingsOpen: false })
  useExternalSessionsStore.setState({ activeExternalSession: null })
})

describe('direct-thread-status-store', () => {
  it('enforces P1 loading > P2 unread > P3 idle and accumulates unread across turns', () => {
    const store = directStatus.useDirectThreadStatusStore
    store.getState().registerDirectThreads([makeDirectThread()])

    const unreadFor = (threadId: string) => {
      const key = store.getState().keyByThreadId[threadId]!
      const entry = store.getState().byKey[key]!
      const wm = readState.readWatermark(readState.useReadThrough.getState(), threadId)
      const unreadCount = directStatus.countUnreadCompletions(entry.recentCompletions, wm)
      return {
        mode: directStatus.resolveDirectBubbleMode(entry.status === 'running', unreadCount),
        unreadCount
      }
    }

    expect(unreadFor('dm-1')).toEqual({ mode: 'idle', unreadCount: 0 })

    // Turn 1 starts -> loading, then completes while viewing another thread -> unread (1).
    store.getState().applyThreadStatusChanged('dm-1', 'running', 'proj-1', 'agent-1')
    expect(unreadFor('dm-1')).toEqual({ mode: 'loading', unreadCount: 0 })

    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'm1', completedAt: 2000 }))
    store.getState().applyThreadStatusChanged('dm-1', 'idle', 'proj-1', 'agent-1')
    expect(unreadFor('dm-1')).toEqual({ mode: 'unread', unreadCount: 1 })

    // Turn 2 starts while unread -> loading takes priority over unread, then completes -> unread (2).
    store.getState().applyThreadStatusChanged('dm-1', 'running', 'proj-1', 'agent-1')
    expect(unreadFor('dm-1')).toEqual({ mode: 'loading', unreadCount: 1 })

    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'm2', completedAt: 3000 }))
    store.getState().applyThreadStatusChanged('dm-1', 'idle', 'proj-1', 'agent-1')
    expect(unreadFor('dm-1')).toEqual({ mode: 'unread', unreadCount: 2 })
  })

  it('counts 1..99 and 99+, dedupes duplicate updates, preserves same-ms messages, and merges HTTP/WS races', () => {
    const store = directStatus.useDirectThreadStatusStore
    store.getState().registerDirectThreads([makeDirectThread()])

    // Same-millisecond distinct message IDs are both counted; duplicate message ID is ignored.
    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'a', completedAt: 2000 }))
    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'b', completedAt: 2000 }))
    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'a', completedAt: 2000 }))

    const entry = store.getState().byKey['proj-1:agent-1']!
    expect(entry.recentCompletions).toHaveLength(2)

    // HTTP snapshot arrives late without in-flight WS completion 'b', plus older 'c' -> union preserves both!
    const snapshot: DirectThreadSummary[] = [
      {
        threadId: 'dm-1',
        projectId: 'proj-1',
        agentId: 'agent-1',
        status: 'idle',
        recentCompletions: [
          { id: 'a', completedAt: 2000 },
          { id: 'c', completedAt: 1500 }
        ]
      }
    ]
    store.getState().hydrateSummaries(snapshot)
    expect(store.getState().byKey['proj-1:agent-1']!.recentCompletions.map((c) => c.id)).toEqual([
      'b',
      'a',
      'c'
    ])

    // Cap at 100 completions and verify 99+ formatting.
    const bulk: DirectThreadSummary[] = [
      {
        threadId: 'dm-1',
        projectId: 'proj-1',
        agentId: 'agent-1',
        status: 'idle',
        recentCompletions: Array.from({ length: 120 }, (_, i) => ({
          id: `bulk-${i}`,
          completedAt: 5000 + i
        }))
      }
    ]
    store.getState().hydrateSummaries(bulk)
    const count = directStatus.countUnreadCompletions(
      store.getState().byKey['proj-1:agent-1']!.recentCompletions,
      1000
    )
    expect(count).toBe(DIRECT_THREAD_COMPLETION_CAP)
    expect(directStatus.formatUnreadCount(99)).toBe('99')
    expect(directStatus.formatUnreadCount(count)).toBe('99+')
  })

  it('ignores welcome/aborted/user messages, counts error completions, and clears stale completions on resume retry', () => {
    const store = directStatus.useDirectThreadStatusStore
    store.getState().registerDirectThreads([makeDirectThread()])

    // Welcome (completedAt: null), aborted, and user messages do not increment unread.
    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'welcome', completedAt: null }))
    store
      .getState()
      .recordDirectMessageUpdate(
        makeMessage({ id: 'aborted', status: 'aborted', completedAt: 2100 })
      )
    store
      .getState()
      .recordDirectMessageUpdate(makeMessage({ id: 'user', senderType: 'user', completedAt: 2200 }))
    expect(store.getState().byKey['proj-1:agent-1']!.recentCompletions).toEqual([])

    // Error completion with completedAt increments unread.
    store
      .getState()
      .recordDirectMessageUpdate(makeMessage({ id: 'err-1', status: 'error', completedAt: 2300 }))
    expect(store.getState().byKey['proj-1:agent-1']!.recentCompletions).toEqual([
      { id: 'err-1', completedAt: 2300 }
    ])

    // Resume retry resets error message back to streaming and removes stale completion.
    store
      .getState()
      .recordDirectMessageUpdate(
        makeMessage({ id: 'err-1', status: 'streaming', completedAt: null })
      )
    expect(store.getState().byKey['proj-1:agent-1']!.recentCompletions).toEqual([])
  })

  it('strictly isolates normal task threads and cross-project global agents', () => {
    const store = directStatus.useDirectThreadStatusStore
    store
      .getState()
      .registerDirectThreads([
        makeDirectThread({ id: 'dm-p1', projectId: 'proj-1', directAgentId: 'global-lead' }),
        makeDirectThread({ id: 'dm-p2', projectId: 'proj-2', directAgentId: 'global-lead' }),
        makeDirectThread({ id: 'task-1', projectId: 'proj-1', directAgentId: undefined })
      ])

    // Task thread status and messages are strictly ignored.
    store.getState().applyThreadStatusChanged('task-1', 'running', 'proj-1')
    store
      .getState()
      .recordDirectMessageUpdate(makeMessage({ id: 'tm-1', threadId: 'task-1', completedAt: 2500 }))
    expect(store.getState().keyByThreadId['task-1']).toBeUndefined()

    // Global agent activity in proj-1 never leaks into proj-2.
    store.getState().applyThreadStatusChanged('dm-p1', 'running', 'proj-1', 'global-lead')
    store
      .getState()
      .recordDirectMessageUpdate(makeMessage({ id: 'm-p1', threadId: 'dm-p1', completedAt: 2600 }))
    expect(store.getState().byKey['proj-1:global-lead']!.status).toBe('running')
    expect(store.getState().byKey['proj-1:global-lead']!.recentCompletions).toHaveLength(1)
    expect(store.getState().byKey['proj-2:global-lead']!.status).toBe('idle')
    expect(store.getState().byKey['proj-2:global-lead']!.recentCompletions).toEqual([])
  })

  it('aggregates hidden overflow agents and collapsed projects and prunes archived projects/agents', () => {
    const store = directStatus.useDirectThreadStatusStore
    store.getState().hydrateSummaries([
      {
        threadId: 'dm-1',
        projectId: 'proj-1',
        agentId: 'a1',
        status: 'idle',
        recentCompletions: [{ id: 'm1', completedAt: 2000 }]
      },
      {
        threadId: 'dm-2',
        projectId: 'proj-1',
        agentId: 'a2',
        status: 'running',
        recentCompletions: [{ id: 'm2', completedAt: 2100 }]
      },
      {
        threadId: 'dm-3',
        projectId: 'proj-1',
        agentId: 'a3',
        status: 'idle',
        recentCompletions: [
          { id: 'm3', completedAt: 2200 },
          { id: 'm4', completedAt: 2300 }
        ]
      }
    ])

    const entries = store.getState().entriesByProject['proj-1']!
    const snapshotRead = readState.useReadThrough.getState()
    const readFor = (tid: string) => readState.readWatermark(snapshotRead, tid)

    // Collapsed project aggregates all agents in proj-1.
    expect(directStatus.countGroupLoading(entries, null)).toBe(1)
    expect(directStatus.countGroupUnread(entries, null, readFor)).toBe(4)

    // Hidden overflow set {a1, a3} sees only hidden agents (0 loading, 3 unread).
    const hidden = new Set(['a1', 'a3'])
    expect(directStatus.countGroupLoading(entries, hidden)).toBe(0)
    expect(directStatus.countGroupUnread(entries, hidden, readFor)).toBe(3)

    // Archiving agent a2 removes only a2.
    store.getState().handleAgentUpdated({ id: 'a2', archivedAt: 9999 } as Agent, null)
    expect(store.getState().byKey['proj-1:a2']).toBeUndefined()
    expect(store.getState().entriesByProject['proj-1']).toHaveLength(2)

    // Removing project clears all entries for proj-1.
    store.getState().removeProject('proj-1')
    expect(store.getState().entriesByProject['proj-1']).toBeUndefined()
    expect(store.getState().byKey).toEqual({})
  })

  it('clears unread synchronously with zero flicker only when all 5 view/focus conditions hold', () => {
    const store = directStatus.useDirectThreadStatusStore
    store.getState().registerDirectThreads([makeDirectThread()])

    // Focused & active on dm-1 in chat view -> synchronously advances watermark.
    useWorkspaceStore.setState({ activeThreadId: 'dm-1' })
    expect(readState.isThreadActivelyViewedAndFocused('dm-1')).toBe(true)
    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'm-focus', completedAt: 2000 }))
    expect(readState.useReadThrough.getState()['dm-1']).toBe(2000)
    expect(
      directStatus.countUnreadCompletions(
        store.getState().byKey['proj-1:agent-1']!.recentCompletions,
        readState.readWatermark(readState.useReadThrough.getState(), 'dm-1')
      )
    ).toBe(0)

    // Unfocused window -> does NOT advance watermark.
    docHasFocus = false
    expect(readState.isThreadActivelyViewedAndFocused('dm-1')).toBe(false)
    store.getState().recordDirectMessageUpdate(makeMessage({ id: 'm-blur', completedAt: 3000 }))
    expect(readState.useReadThrough.getState()['dm-1']).toBe(2000)
    docHasFocus = true

    // Hidden visibility -> does NOT advance watermark.
    docVisibility = 'hidden'
    expect(readState.isThreadActivelyViewedAndFocused('dm-1')).toBe(false)
    docVisibility = 'visible'

    // Settings open -> does NOT advance watermark.
    useUiShellStore.setState({ settingsOpen: true })
    expect(readState.isThreadActivelyViewedAndFocused('dm-1')).toBe(false)
    useUiShellStore.setState({ settingsOpen: false })

    // Automations view -> does NOT advance watermark.
    useUiShellStore.setState({ workspaceView: 'automations' })
    expect(readState.isThreadActivelyViewedAndFocused('dm-1')).toBe(false)
    useUiShellStore.setState({ workspaceView: 'chat' })

    // Active external session -> does NOT advance watermark.
    useExternalSessionsStore.setState({ activeExternalSession: { sessionKey: 'codex:1' } as never })
    expect(readState.isThreadActivelyViewedAndFocused('dm-1')).toBe(false)
    useExternalSessionsStore.setState({ activeExternalSession: null })

    // Confirm unread is 1 until marked read.
    expect(
      directStatus.countUnreadCompletions(
        store.getState().byKey['proj-1:agent-1']!.recentCompletions,
        readState.readWatermark(readState.useReadThrough.getState(), 'dm-1')
      )
    ).toBe(1)
  })

  it('restores exact multi-unread counts across cold-start restart and respects __baseline__', () => {
    // Persisted watermarks before restart: baseline=1000, dm-read=4000, dm-multi=1500.
    readState.useReadThrough.setState(
      { [readState.BASELINE_KEY]: 1000, 'dm-read': 4000, 'dm-multi': 1500 },
      true
    )
    expect(readState.getMinReadWatermark()).toBe(1000)

    const store = directStatus.useDirectThreadStatusStore
    store.getState().hydrateSummaries([
      {
        threadId: 'dm-read',
        projectId: 'proj-1',
        agentId: 'a-read',
        status: 'idle',
        recentCompletions: [{ id: 'r1', completedAt: 4000 }]
      },
      {
        threadId: 'dm-multi',
        projectId: 'proj-1',
        agentId: 'a-multi',
        status: 'idle',
        recentCompletions: [
          { id: 'u3', completedAt: 3000 },
          { id: 'u2', completedAt: 2500 },
          { id: 'u1', completedAt: 2000 },
          { id: 'old', completedAt: 1500 }
        ]
      },
      {
        threadId: 'dm-historical',
        projectId: 'proj-1',
        agentId: 'a-hist',
        status: 'idle',
        recentCompletions: [{ id: 'h1', completedAt: 900 }]
      }
    ])

    const state = readState.useReadThrough.getState()
    const countOf = (key: string) => {
      const entry = store.getState().byKey[key]!
      return directStatus.countUnreadCompletions(
        entry.recentCompletions,
        readState.readWatermark(state, entry.threadId)
      )
    }
    expect(countOf('proj-1:a-read')).toBe(0)
    expect(countOf('proj-1:a-multi')).toBe(3)
    expect(countOf('proj-1:a-hist')).toBe(0)
  })
})
