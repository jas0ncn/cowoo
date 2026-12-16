import type { Message, Thread } from '@cowoo/shared'
import type { Virtualizer } from '@tanstack/react-virtual'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Minimal faithful React hook runner for testing useState/useEffect/useLayoutEffect lifecycles in Node.
interface HookEffect {
  deps: readonly unknown[] | undefined
  cleanup: (() => void) | void
  fn: () => (() => void) | void
}
interface HookHarness {
  slots: unknown[]
  effects: Map<number, HookEffect>
  pendingEffects: Array<{ index: number; fn: () => (() => void) | void }>
  cursor: number
  needsRerender: boolean
  renderFn: (() => void) | null
}

const harness: HookHarness = {
  slots: [],
  effects: new Map(),
  pendingEffects: [],
  cursor: 0,
  needsRerender: false,
  renderFn: null
}

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined) {
  if (!prev || !next || prev.length !== next.length) return true
  return prev.some((item, i) => !Object.is(item, next[i]))
}

function scheduleEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
  const index = harness.cursor++
  const prev = harness.effects.get(index)
  if (!prev || depsChanged(prev.deps, deps)) {
    harness.pendingEffects.push({ index, fn })
    harness.effects.set(index, { deps, cleanup: prev?.cleanup, fn })
  }
}

function flushRender() {
  if (!harness.renderFn) return
  let passes = 0
  do {
    harness.needsRerender = false
    harness.cursor = 0
    harness.pendingEffects = []
    harness.renderFn()
    const toRun = harness.pendingEffects
    harness.pendingEffects = []
    for (const item of toRun) {
      const record = harness.effects.get(item.index)
      if (record?.cleanup) record.cleanup()
      const nextCleanup = item.fn()
      if (record) record.cleanup = nextCleanup
    }
    passes += 1
  } while (harness.needsRerender && passes < 10)
}

function unmountHarness() {
  for (const record of harness.effects.values()) {
    if (record.cleanup) record.cleanup()
  }
  harness.slots = []
  harness.effects.clear()
  harness.pendingEffects = []
  harness.cursor = 0
  harness.needsRerender = false
  harness.renderFn = null
}

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: <T>(initial: T | (() => T)) => {
      const index = harness.cursor++
      if (!(index in harness.slots)) {
        harness.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = harness.slots[index] as T
        const value = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
        if (!Object.is(prev, value)) {
          harness.slots[index] = value
          harness.needsRerender = true
        }
      }
      return [harness.slots[index] as T, setState] as const
    },
    useRef: <T>(initial: T) => {
      const index = harness.cursor++
      if (!(index in harness.slots)) harness.slots[index] = { current: initial }
      return harness.slots[index] as { current: T }
    },
    useCallback: <T>(fn: T, deps: readonly unknown[]) => {
      const index = harness.cursor++
      const prev = harness.slots[index] as { fn: T; deps: readonly unknown[] } | undefined
      if (!prev || depsChanged(prev.deps, deps)) {
        harness.slots[index] = { fn, deps }
      }
      return (harness.slots[index] as { fn: T }).fn
    },
    useEffect: scheduleEffect,
    useLayoutEffect: scheduleEffect,
    useSyncExternalStore: <T>(_sub: () => () => void, getSnapshot: () => T) => getSnapshot()
  }
})

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>()
  const { createStore } = await import('zustand/vanilla')
  const wrapStore = (initializer: unknown) => {
    const api = createStore(initializer as never)
    const useBound = (selector?: (state: unknown) => unknown) =>
      selector ? selector(api.getState()) : api.getState()
    return Object.assign(useBound, api)
  }
  const create = (initializer?: unknown) =>
    initializer === undefined ? wrapStore : wrapStore(initializer)
  return { ...actual, create }
})

const storageMap = new Map<string, string>()
const windowListeners = new Map<string, Set<() => void>>()
const docListeners = new Map<string, Set<() => void>>()
let rafIdSeq = 0
const rafQueue = new Map<number, FrameRequestCallback>()
let docVisibility: DocumentVisibilityState = 'visible'
let docHasFocus = true

function flushAnimationFrames() {
  let guard = 0
  while (rafQueue.size > 0 && guard < 10) {
    const entries = [...rafQueue.entries()]
    rafQueue.clear()
    for (const [, cb] of entries) cb(16)
    flushRender()
    guard += 1
  }
}

type AnchorModule = typeof import('./use-timeline-scroll-anchor')
type TrackerModule = typeof import('./use-timeline-read-tracker')
type ReadStateModule = typeof import('@/state/thread-read-state')
type StatusStoreModule = typeof import('@/state/thread-status-store')
type StatusSelectorsModule = typeof import('@/state/thread-status-selectors')
type WorkspaceModule = typeof import('@/state/workspace-store')
type UiShellModule = typeof import('@/state/ui-shell-store')
type ExternalSessionsModule = typeof import('@/state/external-sessions-store')

let anchorMod: AnchorModule
let trackerMod: TrackerModule
let readState: ReadStateModule
let statusStore: StatusStoreModule
let selectors: StatusSelectorsModule
let useWorkspaceStore: WorkspaceModule['useWorkspaceStore']
let useUiShellStore: UiShellModule['useUiShellStore']
let useExternalSessionsStore: ExternalSessionsModule['useExternalSessionsStore']

beforeAll(async () => {
  const localStorageStub = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => storageMap.set(key, value),
    removeItem: (key: string) => storageMap.delete(key)
  }
  vi.stubGlobal('localStorage', localStorageStub)
  vi.stubGlobal('window', {
    localStorage: localStorageStub,
    addEventListener: (type: string, fn: () => void) => {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener: (type: string, fn: () => void) => windowListeners.get(type)?.delete(fn),
    matchMedia: () => ({ matches: false })
  })
  vi.stubGlobal('document', {
    get visibilityState() {
      return docVisibility
    },
    hasFocus: () => docHasFocus,
    addEventListener: (type: string, fn: () => void) => {
      const set = docListeners.get(type) ?? new Set()
      set.add(fn)
      docListeners.set(type, set)
    },
    removeEventListener: (type: string, fn: () => void) => docListeners.get(type)?.delete(fn)
  })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = ++rafIdSeq
    rafQueue.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    rafQueue.delete(id)
  })

  anchorMod = await import('./use-timeline-scroll-anchor')
  trackerMod = await import('./use-timeline-read-tracker')
  readState = await import('@/state/thread-read-state')
  statusStore = await import('@/state/thread-status-store')
  selectors = await import('@/state/thread-status-selectors')
  ;({ useWorkspaceStore } = await import('@/state/workspace-store'))
  ;({ useUiShellStore } = await import('@/state/ui-shell-store'))
  ;({ useExternalSessionsStore } = await import('@/state/external-sessions-store'))
})

beforeEach(() => {
  docVisibility = 'visible'
  docHasFocus = true
  storageMap.clear()
  rafQueue.clear()
  windowListeners.clear()
  docListeners.clear()
  readState.useReadThrough.setState({ [readState.BASELINE_KEY]: 1000 }, true)
  readState.setActiveThreadBottomState(null, false, false)
  statusStore.useThreadStatusStore.setState({
    byThreadId: {},
    directKeyToThreadId: {},
    entriesByProject: {},
    userSentSeqByThread: {}
  })
  useWorkspaceStore.setState({ activeProjectId: 'p1', activeThreadId: 't-1' })
  useUiShellStore.setState({ workspaceView: 'chat', settingsOpen: false })
  useExternalSessionsStore.setState({ activeExternalSession: null })
})

afterEach(() => {
  unmountHarness()
})

function makeThread(id: string): Thread {
  return {
    id,
    projectId: 'p1',
    title: 'Responsibilities',
    pinned: false,
    workspaceMode: 'local',
    worktrees: [],
    status: 'idle',
    createdAt: 1,
    updatedAt: 1
  }
}

function makeAgentMsg(id: string, threadId: string, completedAt: number): Message {
  return {
    id,
    threadId,
    senderType: 'agent',
    senderAgentId: 'lead',
    targetAgentId: null,
    content: 'Reply',
    steps: [],
    status: 'done',
    usage: null,
    createdAt: completedAt - 10,
    completedAt
  }
}

function makeFakeScrollElement(params: {
  scrollHeight: number
  clientHeight: number
  scrollTop?: number
  nodes?: Array<{ index: number; bottom: number; height?: number }>
}) {
  const el = {
    scrollHeight: params.scrollHeight,
    clientHeight: params.clientHeight,
    scrollTop: params.scrollTop ?? 0,
    getBoundingClientRect: () => ({
      top: 0,
      bottom: params.clientHeight,
      height: params.clientHeight
    }),
    querySelectorAll: () =>
      (params.nodes ?? []).map((item) => ({
        getAttribute: (name: string) =>
          name === 'data-index' ? String(item.index) : name === 'data-timeline-row' ? 'true' : null,
        getBoundingClientRect: () => ({
          bottom: item.bottom,
          height: item.height ?? 100
        })
      })),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    scrollTo: vi.fn()
  }
  return el as unknown as HTMLDivElement & { scrollTop: number }
}

function makeFakeVirtualizer(scrollEl: { scrollTop: number }, starts: number[], totalSize: number) {
  const scrollToOffset = vi.fn((offset: number) => {
    scrollEl.scrollTop = offset
  })
  const scrollToIndex = vi.fn()
  const scrollToEnd = vi.fn(() => {
    scrollEl.scrollTop = Math.max(0, totalSize)
  })
  return {
    virtualizer: {
      measurementsCache: starts.map((start) => ({ start })),
      getOffsetForIndex: (index: number) =>
        starts[index] !== undefined ? ([starts[index]!, 'start'] as const) : undefined,
      getTotalSize: () => totalSize,
      scrollToOffset,
      scrollToIndex,
      scrollToEnd
    } as unknown as Virtualizer<HTMLDivElement, HTMLDivElement>,
    scrollToOffset,
    scrollToIndex,
    scrollToEnd
  }
}

function liveUnreadFor(threadId: string) {
  const entry = statusStore.useThreadStatusStore.getState().byThreadId[threadId]
  return entry
    ? selectors.countUnreadCompletions(
        entry.recentCompletions,
        readState.readCursor(readState.useReadThrough.getState(), threadId)
      )
    : 0
}

describe('P2 entry settle + under-1-screen auto-clear regression', () => {
  it('settles P2 after setEntrySnapshot re-render and auto-clears under-1-screen unread without scrolling', () => {
    const threadId = 't-1'
    const msg = makeAgentMsg('m-lead', threadId, 2000)
    statusStore.useThreadStatusStore.getState().registerThreads([makeThread(threadId)])
    statusStore.useThreadStatusStore.getState().recordMessageUpdate(msg)
    expect(liveUnreadFor(threadId)).toBe(1)

    const scrollEl = makeFakeScrollElement({
      scrollHeight: 420,
      clientHeight: 720,
      nodes: [{ index: 0, bottom: 380 }]
    })
    const { virtualizer } = makeFakeVirtualizer(scrollEl, [20], 420)
    const scrollRef = { current: scrollEl }
    const contentRef = { current: null }
    const onAutoFollowChange = vi.fn()
    let latestAnchor!: ReturnType<AnchorModule['useTimelineScrollAnchor']>
    const rows = [[{ id: msg.id }]]

    harness.renderFn = () => {
      latestAnchor = anchorMod.useTimelineScrollAnchor({
        threadId,
        messages: [msg],
        rows,
        historyReady: true,
        scrollRef,
        contentRef,
        virtualizer,
        onAutoFollowChange
      })
      trackerMod.useTimelineReadTracker({
        threadId,
        messages: [msg],
        rows,
        settled: latestAnchor.settled,
        scrollRef
      })
    }

    flushRender()
    // Re-render triggered by setEntrySnapshot must NOT cancel the P2 settle rAF.
    expect(latestAnchor.entrySnapshot).toEqual({
      firstUnreadMessageId: 'm-lead',
      initialUnreadCount: 1,
      entryCursor: { at: 1000, id: null }
    })

    flushAnimationFrames()

    expect(latestAnchor.settled).toBe(true)
    expect(readState.isThreadSettledAtBottom(threadId)).toBe(true)
    // Badge clears automatically to 0 without any manual scroll, while divider snapshot stays intact (AC-08).
    expect(liveUnreadFor(threadId)).toBe(0)
    expect(latestAnchor.entrySnapshot?.initialUnreadCount).toBe(1)

    // Subsequent arriving replies while resting at bottom also clear synchronously with zero stuck badges.
    const reply2 = makeAgentMsg('m-qa', threadId, 3000)
    statusStore.useThreadStatusStore.getState().recordMessageUpdate(reply2)
    expect(liveUnreadFor(threadId)).toBe(0)
  })

  it('pins over-1-screen P2 at 20px top gap via scrollToOffset and only marks read once DOM bottom enters viewport', () => {
    const threadId = 't-tall'
    useWorkspaceStore.setState({ activeThreadId: threadId })
    const m1 = makeAgentMsg('m1', threadId, 2000)
    const m2 = makeAgentMsg('m2', threadId, 3000)
    const m3 = makeAgentMsg('m3', threadId, 4000)
    statusStore.useThreadStatusStore.getState().registerThreads([makeThread(threadId)])
    for (const msg of [m1, m2, m3]) {
      statusStore.useThreadStatusStore.getState().recordMessageUpdate(msg)
    }

    const nodes = [
      { index: 1, bottom: 850, height: 800 },
      { index: 2, bottom: 1350, height: 500 }
    ]
    const scrollEl = makeFakeScrollElement({ scrollHeight: 2000, clientHeight: 600, nodes })
    const { virtualizer, scrollToOffset, scrollToIndex } = makeFakeVirtualizer(
      scrollEl,
      [20, 400, 1200, 1700],
      2000
    )
    const scrollRef = { current: scrollEl }
    const contentRef = { current: null }
    let latestAnchor!: ReturnType<AnchorModule['useTimelineScrollAnchor']>
    let latestTracker!: ReturnType<TrackerModule['useTimelineReadTracker']>

    const messages = [makeAgentMsg('old', threadId, 500), m1, m2, m3]
    const rows = messages.map((m) => [{ id: m.id }])
    harness.renderFn = () => {
      latestAnchor = anchorMod.useTimelineScrollAnchor({
        threadId,
        messages,
        rows,
        historyReady: true,
        scrollRef,
        contentRef,
        virtualizer,
        onAutoFollowChange: vi.fn()
      })
      latestTracker = trackerMod.useTimelineReadTracker({
        threadId,
        messages,
        rows,
        settled: latestAnchor.settled,
        scrollRef
      })
    }

    flushRender()
    flushAnimationFrames()

    expect(latestAnchor.settled).toBe(true)
    expect(scrollToIndex).not.toHaveBeenCalled()
    expect(scrollToOffset).toHaveBeenCalledWith(380, { align: 'start', behavior: 'instant' })
    expect(readState.isThreadSettledAtBottom(threadId)).toBe(false)
    // m1 is taller than viewport (bottom 850 > 600), so all 3 remain unread.
    expect(liveUnreadFor(threadId)).toBe(3)

    // The bottom edge is inside the scroller but still behind the composer.
    Object.assign(scrollEl, {
      parentElement: { clientHeight: 480, getBoundingClientRect: () => ({ bottom: 480 }) }
    })
    scrollEl.scrollTop = 650
    nodes[0]!.bottom = 590
    latestTracker.onScrollReadCheck()
    flushAnimationFrames()
    expect(liveUnreadFor(threadId)).toBe(3)

    scrollEl.scrollTop = 770
    nodes[0]!.bottom = 470
    latestTracker.onScrollReadCheck()
    flushAnimationFrames()
    expect(liveUnreadFor(threadId)).toBe(2)
  })

  it('defers under-1-screen auto-clear while window is unfocused and clears immediately on focus', () => {
    docHasFocus = false
    const threadId = 't-blur'
    useWorkspaceStore.setState({ activeThreadId: threadId })
    const msg = makeAgentMsg('m-1', threadId, 2000)
    statusStore.useThreadStatusStore.getState().registerThreads([makeThread(threadId)])
    statusStore.useThreadStatusStore.getState().recordMessageUpdate(msg)

    const scrollEl = makeFakeScrollElement({
      scrollHeight: 300,
      clientHeight: 700,
      nodes: [{ index: 0, bottom: 260 }]
    })
    const { virtualizer } = makeFakeVirtualizer(scrollEl, [20], 300)
    const scrollRef = { current: scrollEl }
    const rows = [[{ id: msg.id }]]
    let settled = false

    harness.renderFn = () => {
      const anchor = anchorMod.useTimelineScrollAnchor({
        threadId,
        messages: [msg],
        rows,
        historyReady: true,
        scrollRef,
        contentRef: { current: null },
        virtualizer,
        onAutoFollowChange: vi.fn()
      })
      settled = anchor.settled
      trackerMod.useTimelineReadTracker({
        threadId,
        messages: [msg],
        rows,
        settled,
        scrollRef
      })
    }

    flushRender()
    flushAnimationFrames()
    expect(settled).toBe(true)
    expect(liveUnreadFor(threadId)).toBe(1)

    // Regain focus -> auto-clears without requiring any scroll.
    docHasFocus = true
    for (const fn of windowListeners.get('focus') ?? []) fn()
    flushAnimationFrames()
    expect(liveUnreadFor(threadId)).toBe(0)
  })

  it('tracks grouped [turnAnchor, publication] rows as 1 unread message and clears cleanly when read', () => {
    const threadId = 't-grouped-turn'
    useWorkspaceStore.setState({ activeThreadId: threadId })

    const anchor: Message = {
      ...makeAgentMsg('res-turn', threadId, 2050),
      turnAnchor: true,
      content: '',
      activity: {
        explored: 3,
        edits: 0,
        commands: 1,
        memoryUpdated: false,
        memoryFailed: false,
        other: 1
      }
    }
    const pub: Message = {
      ...makeAgentMsg('res-pub', threadId, 2045),
      turnId: 'res-turn',
      content: 'Research summary'
    }

    statusStore.useThreadStatusStore.getState().registerThreads([makeThread(threadId)])
    statusStore.useThreadStatusStore.getState().recordMessageUpdate(anchor, true)
    statusStore.useThreadStatusStore.getState().recordMessageUpdate(pub)
    expect(liveUnreadFor(threadId)).toBe(1)

    const nodes = [{ index: 0, bottom: 750 }]
    const scrollEl = makeFakeScrollElement({
      scrollHeight: 1000,
      clientHeight: 500,
      nodes
    })
    const { virtualizer } = makeFakeVirtualizer(scrollEl, [20], 1000)
    const scrollRef = { current: scrollEl }
    const visibleMessages = [anchor, pub]
    const rows = [[{ id: anchor.id }, { id: pub.id }]]
    let latestAnchor!: ReturnType<typeof anchorMod.useTimelineScrollAnchor>
    let latestTracker!: ReturnType<typeof trackerMod.useTimelineReadTracker>

    harness.renderFn = () => {
      latestAnchor = anchorMod.useTimelineScrollAnchor({
        threadId,
        messages: visibleMessages,
        rows,
        historyReady: true,
        scrollRef,
        contentRef: { current: null },
        virtualizer,
        onAutoFollowChange: vi.fn()
      })
      latestTracker = trackerMod.useTimelineReadTracker({
        threadId,
        messages: visibleMessages,
        rows,
        settled: latestAnchor.settled,
        scrollRef
      })
    }

    flushRender()
    flushAnimationFrames()

    expect(latestAnchor.entrySnapshot).toEqual({
      firstUnreadMessageId: 'res-turn',
      initialUnreadCount: 1,
      entryCursor: { at: 1000, id: null }
    })
    expect(liveUnreadFor(threadId)).toBe(1)

    // Scroll until the grouped row's bottom enters the viewport -> unread clears from 1 to 0.
    scrollEl.scrollTop = 300
    nodes[0]!.bottom = 480
    latestTracker.onScrollReadCheck()
    flushAnimationFrames()
    expect(liveUnreadFor(threadId)).toBe(0)
  })
})

it('navigates a silent screen question to the latest message without advancing unread progress', async () => {
  const { useComposerDiffRefsStore } = await import('@/state/composer-diff-refs')
  const threadId = 't-1'
  const msg = makeAgentMsg('reply-1', threadId, 2000)
  docHasFocus = false
  statusStore.useThreadStatusStore.getState().registerThreads([makeThread(threadId)])
  statusStore.useThreadStatusStore.getState().recordMessageUpdate(msg)
  const scrollEl = makeFakeScrollElement({ scrollHeight: 1400, clientHeight: 600 })
  const { virtualizer, scrollToEnd } = makeFakeVirtualizer(scrollEl, [0], 1400)
  const scrollRef = { current: scrollEl }
  const rows = [[{ id: msg.id }]]
  const messages = [msg]
  const onAutoFollowChange = vi.fn()
  useComposerDiffRefsStore.getState().jumpToLatest(threadId)
  harness.renderFn = () => {
    const anchor = anchorMod.useTimelineScrollAnchor({
      threadId,
      messages,
      rows,
      historyReady: true,
      scrollRef,
      contentRef: { current: null },
      virtualizer,
      onAutoFollowChange
    })
    trackerMod.useTimelineReadTracker({
      threadId,
      messages,
      rows,
      settled: anchor.settled,
      scrollRef
    })
  }
  flushRender()
  flushAnimationFrames()
  expect(useComposerDiffRefsStore.getState().pendingMessageJump).toBeNull()
  expect(scrollToEnd).toHaveBeenCalledExactlyOnceWith({ behavior: 'instant' })
  expect(liveUnreadFor(threadId)).toBe(1)
})
