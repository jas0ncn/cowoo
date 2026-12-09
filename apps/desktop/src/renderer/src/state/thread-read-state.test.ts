import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const storageMap = new Map<string, string>()
let docVisibility: DocumentVisibilityState = 'visible'
let docHasFocus = true

type ReadStateModule = typeof import('./thread-read-state')
type WorkspaceModule = typeof import('./workspace-store')
type UiShellModule = typeof import('./ui-shell-store')
type ExternalSessionsModule = typeof import('./external-sessions-store')

let readState: ReadStateModule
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
  readState = await import('./thread-read-state')
  ;({ useWorkspaceStore } = await import('./workspace-store'))
  ;({ useUiShellStore } = await import('./ui-shell-store'))
  ;({ useExternalSessionsStore } = await import('./external-sessions-store'))
})

beforeEach(() => {
  docVisibility = 'visible'
  docHasFocus = true
  storageMap.clear()
  readState.useReadThrough.setState({ [readState.BASELINE_KEY]: 1000 }, true)
  readState.setActiveThreadBottomState(null, false, false)
  useWorkspaceStore.setState({ activeThreadId: 't1', activeProjectId: 'p1' })
  useUiShellStore.setState({ workspaceView: 'chat', settingsOpen: false })
  useExternalSessionsStore.setState({ activeExternalSession: null })
})

describe('thread-read-state', () => {
  it('supports backward-compatible numeric values and composite (at, id) cursors', () => {
    const state = {
      [readState.BASELINE_KEY]: 1000,
      'legacy-thread': 2000,
      'composite-thread': { at: 2000, id: 'm-b' }
    }
    expect(readState.readCursor(state, 'legacy-thread')).toEqual({ at: 2000, id: null })
    expect(readState.readCursor(state, 'composite-thread')).toEqual({ at: 2000, id: 'm-b' })
    expect(readState.readCursor(state, 'unseen-thread')).toEqual({ at: 1000, id: null })

    // Same-ms completion comparison: id === null covers all ids at timestamp T.
    expect(
      readState.isCompletionUnread({ id: 'm-a', completedAt: 2000 }, { at: 2000, id: null })
    ).toBe(false)
    expect(
      readState.isCompletionUnread({ id: 'm-a', completedAt: 2000 }, { at: 2000, id: 'm-b' })
    ).toBe(false)
    expect(
      readState.isCompletionUnread({ id: 'm-b', completedAt: 2000 }, { at: 2000, id: 'm-b' })
    ).toBe(false)
    expect(
      readState.isCompletionUnread({ id: 'm-c', completedAt: 2000 }, { at: 2000, id: 'm-b' })
    ).toBe(true)
    expect(
      readState.isCompletionUnread({ id: 'm-a', completedAt: 2001 }, { at: 2000, id: 'm-z' })
    ).toBe(true)
  })

  it('advances cursors monotonically and computes minimum watermark across numeric and composite entries', () => {
    readState.markThreadReadUpTo('t1', 2000, 'm-a')
    expect(readState.readCursor(readState.useReadThrough.getState(), 't1')).toEqual({
      at: 2000,
      id: 'm-a'
    })

    // Cannot move backward to earlier timestamp or smaller same-ms id.
    readState.markThreadReadUpTo('t1', 1500, 'm-z')
    readState.markThreadReadUpTo('t1', 2000, 'm-0')
    expect(readState.readCursor(readState.useReadThrough.getState(), 't1')).toEqual({
      at: 2000,
      id: 'm-a'
    })

    // Can advance to later id at same ms, then to inclusive (id: null) at same ms.
    readState.markThreadReadUpTo('t1', 2000, 'm-c')
    expect(readState.readCursor(readState.useReadThrough.getState(), 't1')).toEqual({
      at: 2000,
      id: 'm-c'
    })
    readState.markThreadReadUpTo('t1', 2000, null)
    expect(readState.useReadThrough.getState()['t1']).toBe(2000)

    readState.useReadThrough.setState(
      { [readState.BASELINE_KEY]: 1000, t1: { at: 750, id: 'm-1' }, t2: 2000 },
      true
    )
    expect(readState.getMinReadWatermark()).toBe(750)
  })

  it('enforces all 5 focus guard conditions and active-thread bottom settled state', () => {
    expect(readState.isThreadActivelyViewedAndFocused('t1')).toBe(true)

    useWorkspaceStore.setState({ activeThreadId: 't2' })
    expect(readState.isThreadActivelyViewedAndFocused('t1')).toBe(false)
    useWorkspaceStore.setState({ activeThreadId: 't1' })

    useUiShellStore.setState({ workspaceView: 'automations' })
    expect(readState.isThreadActivelyViewedAndFocused('t1')).toBe(false)
    useUiShellStore.setState({ workspaceView: 'chat' })

    useUiShellStore.setState({ settingsOpen: true })
    expect(readState.isThreadActivelyViewedAndFocused('t1')).toBe(false)
    useUiShellStore.setState({ settingsOpen: false })

    useExternalSessionsStore.setState({ activeExternalSession: { sessionKey: 'codex:1' } as never })
    expect(readState.isThreadActivelyViewedAndFocused('t1')).toBe(false)
    useExternalSessionsStore.setState({ activeExternalSession: null })

    docHasFocus = false
    expect(readState.isThreadActivelyViewedAndFocused('t1')).toBe(false)
    docHasFocus = true

    docVisibility = 'hidden'
    expect(readState.isThreadActivelyViewedAndFocused('t1')).toBe(false)
    docVisibility = 'visible'

    expect(readState.isThreadSettledAtBottom('t1')).toBe(false)
    readState.setActiveThreadBottomState('t1', true, false)
    expect(readState.isThreadSettledAtBottom('t1')).toBe(false)
    readState.setActiveThreadBottomState('t1', false, true)
    expect(readState.isThreadSettledAtBottom('t1')).toBe(false)
    readState.setActiveThreadBottomState('t1', true, true)
    expect(readState.isThreadSettledAtBottom('t1')).toBe(true)
    expect(readState.isThreadSettledAtBottom('t2')).toBe(false)
  })
})
