import type { Agent, Message, Thread } from '@cowoo/shared'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const storageMap = new Map<string, string>()
let docVisibility: DocumentVisibilityState = 'visible'
let docHasFocus = true

type StatusStoreModule = typeof import('./thread-status-store')
type StatusSelectorsModule = typeof import('./thread-status-selectors')
type ReadStateModule = typeof import('./thread-read-state')
type InteractionsModule = typeof import('./thread-interactions-store')
type HandoffsModule = typeof import('./thread-handoffs-store')
type WorkspaceModule = typeof import('./workspace-store')
type UiShellModule = typeof import('./ui-shell-store')
type ExternalSessionsModule = typeof import('./external-sessions-store')

let statusStore: StatusStoreModule
let selectors: StatusSelectorsModule
let readState: ReadStateModule
let interactionsStore: InteractionsModule
let handoffsStore: HandoffsModule
let useWorkspaceStore: WorkspaceModule['useWorkspaceStore']
let useUiShellStore: UiShellModule['useUiShellStore']
let useExternalSessionsStore: ExternalSessionsModule['useExternalSessionsStore']

beforeAll(async () => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => storageMap.set(key, value),
    removeItem: (key: string) => storageMap.delete(key)
  })
  vi.stubGlobal('document', {
    get visibilityState() {
      return docVisibility
    },
    hasFocus: () => docHasFocus
  })
  statusStore = await import('./thread-status-store')
  selectors = await import('./thread-status-selectors')
  readState = await import('./thread-read-state')
  interactionsStore = await import('./thread-interactions-store')
  handoffsStore = await import('./thread-handoffs-store')
  ;({ useWorkspaceStore } = await import('./workspace-store'))
  ;({ useUiShellStore } = await import('./ui-shell-store'))
  ;({ useExternalSessionsStore } = await import('./external-sessions-store'))
})

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 'task-1',
    projectId: 'p1',
    title: 'Task 1',
    pinned: false,
    workspaceMode: 'local',
    worktrees: [],
    status: 'idle',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    threadId: 'task-1',
    senderType: 'agent',
    senderAgentId: 'a1',
    targetAgentId: null,
    content: 'Done',
    steps: [],
    status: 'done',
    usage: null,
    createdAt: 1500,
    completedAt: 2000,
    ...overrides
  }
}

beforeEach(() => {
  docVisibility = 'visible'
  docHasFocus = true
  storageMap.clear()
  readState.useReadThrough.setState({ [readState.BASELINE_KEY]: 1000 }, true)
  readState.setActiveThreadBottomState(null, false, false)
  statusStore.useThreadStatusStore.setState({
    byThreadId: {},
    directKeyToThreadId: {},
    entriesByProject: {},
    userSentSeqByThread: {}
  })
  interactionsStore.useThreadInteractionsStore.setState({
    interactionsByThread: {},
    busyRequestId: null
  })
  handoffsStore.useThreadHandoffsStore.setState({
    handoffsByThread: {},
    guardReasonByHandoff: {},
    busyHandoffId: null
  })
  useWorkspaceStore.setState({
    activeProjectId: 'p1',
    activeThreadId: 'other-thread',
    pendingDirectAgentId: null,
    threadsByProject: {}
  })
  useUiShellStore.setState({ workspaceView: 'chat', settingsOpen: false })
  useExternalSessionsStore.setState({ activeExternalSession: null })
})

describe('thread-status-store', () => {
  it('counts done/error completions on task and DM threads and decrements on error->streaming retry', () => {
    const store = statusStore.useThreadStatusStore.getState()
    store.registerThreads([
      makeThread({ id: 'task-1' }),
      makeThread({ id: 'dm-1', directAgentId: 'a1' })
    ])

    store.recordMessageUpdate(makeMessage({ id: 'w', completedAt: null }))
    store.recordMessageUpdate(makeMessage({ id: 'ab', status: 'aborted', completedAt: 2100 }))
    store.recordMessageUpdate(makeMessage({ id: 'u', senderType: 'user', completedAt: 2200 }))
    expect(
      statusStore.useThreadStatusStore.getState().byThreadId['task-1']!.recentCompletions
    ).toEqual([])

    store.recordMessageUpdate(makeMessage({ id: 'e1', status: 'error', completedAt: 2300 }))
    expect(
      selectors.countUnreadCompletions(
        statusStore.useThreadStatusStore.getState().byThreadId['task-1']!.recentCompletions,
        readState.readCursor(readState.useReadThrough.getState(), 'task-1')
      )
    ).toBe(1)

    // Retry resets error message to streaming -> -1.
    store.recordMessageUpdate(makeMessage({ id: 'e1', status: 'streaming', completedAt: null }))
    expect(
      statusStore.useThreadStatusStore.getState().byThreadId['task-1']!.recentCompletions
    ).toEqual([])
  })

  it('ignores turnId publications and silent turns, counting each published turn once via its anchor', () => {
    const store = statusStore.useThreadStatusStore.getState()
    store.registerThreads([makeThread({ id: 'task-1' })])

    // Publication sub-row must never be counted independently.
    store.recordMessageUpdate(makeMessage({ id: 'pub-1', turnId: 'turn-1', completedAt: 2100 }))
    // Silent completed turn without publications/activity must be ignored.
    store.recordMessageUpdate(
      makeMessage({ id: 'silent-1', turnAnchor: true, content: '', completedAt: 2200 })
    )
    expect(
      statusStore.useThreadStatusStore.getState().byThreadId['task-1']!.recentCompletions
    ).toEqual([])

    // Anchor with publication (even with empty content/activity) counts once.
    store.recordMessageUpdate(
      makeMessage({ id: 'turn-1', turnAnchor: true, content: '', completedAt: 2300 }),
      true
    )
    expect(
      statusStore.useThreadStatusStore.getState().byThreadId['task-1']!.recentCompletions
    ).toEqual([{ id: 'turn-1', completedAt: 2300 }])
  })

  it('auto-advances watermark ONLY when focused AND settled at bottom; scrolled-up accumulates unread', () => {
    const store = statusStore.useThreadStatusStore.getState()
    store.registerThreads([makeThread({ id: 'task-1' })])
    useWorkspaceStore.setState({ activeThreadId: 'task-1' })

    // Scrolled up reading history (atBottom = false) -> must NOT clear unread!
    readState.setActiveThreadBottomState('task-1', false, true)
    store.recordMessageUpdate(makeMessage({ id: 'm-up', completedAt: 2000 }))
    expect(
      selectors.countUnreadCompletions(
        statusStore.useThreadStatusStore.getState().byThreadId['task-1']!.recentCompletions,
        readState.readCursor(readState.useReadThrough.getState(), 'task-1')
      )
    ).toBe(1)

    // Resting at bottom and focused -> synchronously advances watermark with zero flash.
    readState.setActiveThreadBottomState('task-1', true, true)
    store.recordMessageUpdate(makeMessage({ id: 'm-bot', completedAt: 3000 }))
    expect(readState.useReadThrough.getState()['task-1']).toBe(3000)
    expect(
      selectors.countUnreadCompletions(
        statusStore.useThreadStatusStore.getState().byThreadId['task-1']!.recentCompletions,
        readState.readCursor(readState.useReadThrough.getState(), 'task-1')
      )
    ).toBe(0)

    // User sends message -> advances watermark & bumps userSentSeq to clear divider.
    store.recordUserMessageSent('task-1', 4000)
    expect(readState.useReadThrough.getState()['task-1']).toBe(4000)
    expect(statusStore.useThreadStatusStore.getState().userSentSeqByThread['task-1']).toBe(1)
  })

  it('purges status, interactions, and handoffs on thread deletion, agent archive, and project archive', () => {
    const store = statusStore.useThreadStatusStore.getState()
    store.registerThreads([
      makeThread({ id: 'task-1', projectId: 'p1' }),
      makeThread({ id: 'dm-1', projectId: 'p1', directAgentId: 'a1' }),
      makeThread({ id: 'task-2', projectId: 'p2' })
    ])
    interactionsStore.useThreadInteractionsStore.getState().addInteraction({
      requestId: 'r-task',
      kind: 'approval',
      threadId: 'task-1',
      messageId: 'm1',
      agentId: 'a1',
      title: 'Bash',
      action: 'Bash',
      options: [{ id: 'allow_once', label: 'Allow', kind: 'allow_once' }],
      createdAt: 1
    })
    interactionsStore.useThreadInteractionsStore.getState().addInteraction({
      requestId: 'r-dm',
      kind: 'approval',
      threadId: 'dm-1',
      messageId: 'm2',
      agentId: 'a1',
      title: 'Bash',
      action: 'Bash',
      options: [{ id: 'allow_once', label: 'Allow', kind: 'allow_once' }],
      createdAt: 2
    })

    store.removeThread('task-1')
    expect(statusStore.useThreadStatusStore.getState().byThreadId['task-1']).toBeUndefined()
    expect(
      interactionsStore.useThreadInteractionsStore.getState().interactionsByThread['task-1']
    ).toBeUndefined()

    store.handleAgentUpdated({ id: 'a1', archivedAt: 999 } as Agent, null)
    expect(statusStore.useThreadStatusStore.getState().byThreadId['dm-1']).toBeUndefined()
    expect(
      interactionsStore.useThreadInteractionsStore.getState().interactionsByThread['dm-1']
    ).toBeUndefined()

    store.removeProject('p2')
    expect(statusStore.useThreadStatusStore.getState().byThreadId['task-2']).toBeUndefined()
    expect(statusStore.useThreadStatusStore.getState().entriesByProject['p2']).toBeUndefined()
  })

  it('replays live thread_status_changed deltas recorded during an in-flight syncFromDaemon', async () => {
    const firstFetch = Promise.withResolvers<Response>()
    const secondFetch = Promise.withResolvers<Response>()
    let call = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        call += 1
        return call === 1 ? firstFetch.promise : secondFetch.promise
      })
    )

    try {
      const daemon = {
        host: '127.0.0.1',
        port: 1234,
        token: 'tok',
        pid: 1,
        startedAt: 1,
        appVersion: '0.14.1'
      }
      const store = statusStore.useThreadStatusStore.getState()
      const sync1 = store.syncFromDaemon(daemon)

      // While HTTP status-summary (which captured stale status: running) is in flight, WS marks DM idle.
      store.applyThreadStatusChanged('dm-1', 'idle', 'p1', 'a1')

      firstFetch.resolve(
        new Response(
          JSON.stringify({
            summaries: [
              {
                threadId: 'dm-1',
                projectId: 'p1',
                directAgentId: 'a1',
                status: 'running',
                recentCompletions: [],
                pendingConfirmHandoffIds: []
              }
            ],
            pendingInteractions: []
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      await sync1

      expect(statusStore.useThreadStatusStore.getState().byThreadId['dm-1']?.status).toBe('idle')

      // Superseded older sync must not overwrite a newer sync's result.
      call = 0
      const staleFetch = Promise.withResolvers<Response>()
      const newerFetch = Promise.withResolvers<Response>()
      vi.stubGlobal(
        'fetch',
        vi.fn(() => {
          call += 1
          return call === 1 ? staleFetch.promise : newerFetch.promise
        })
      )
      const oldSync = store.syncFromDaemon(daemon)
      const newSync = store.syncFromDaemon(daemon)
      newerFetch.resolve(
        new Response(
          JSON.stringify({
            summaries: [
              {
                threadId: 'dm-1',
                projectId: 'p1',
                directAgentId: 'a1',
                status: 'idle',
                recentCompletions: [],
                pendingConfirmHandoffIds: []
              }
            ],
            pendingInteractions: []
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      await newSync
      staleFetch.resolve(
        new Response(
          JSON.stringify({
            summaries: [
              {
                threadId: 'dm-1',
                projectId: 'p1',
                directAgentId: 'a1',
                status: 'running',
                recentCompletions: [],
                pendingConfirmHandoffIds: []
              }
            ],
            pendingInteractions: []
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      await oldSync

      expect(statusStore.useThreadStatusStore.getState().byThreadId['dm-1']?.status).toBe('idle')
    } finally {
      vi.unstubAllGlobals()
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => storageMap.set(key, value),
        removeItem: (key: string) => storageMap.delete(key)
      })
      vi.stubGlobal('document', {
        get visibilityState() {
          return docVisibility
        },
        hasFocus: () => docHasFocus
      })
    }
  })
})
