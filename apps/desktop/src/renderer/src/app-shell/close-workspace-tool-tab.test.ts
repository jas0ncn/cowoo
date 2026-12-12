import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isRightSidebarVisible, sidebarKey } from '@/state/right-sidebar-session'
import { toolTabId } from '@/state/workspace-tool-tabs'

const context = vi.hoisted(() => ({ key: '' }))
vi.mock('@/state/sidebar-context', () => ({ currentSidebarKey: () => context.key }))
vi.mock('@/i18n/renderer-i18n', () => ({
  rendererI18n: { t: (key: string) => key },
  setRendererUiLanguage: vi.fn()
}))

const scopeA = sidebarKey('project', 'thread-a')
const scopeB = sidebarKey('project', 'thread-b')

let useUiShellStore: typeof import('@/state/ui-shell-store').useUiShellStore
let useWorkspaceStore: typeof import('@/state/workspace-store').useWorkspaceStore
let mod: typeof import('./close-workspace-tool-tab')
const closeBrowserTab = vi.fn()

beforeEach(async () => {
  const storage = new Map<string, string>()
  const localStorageMock = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  }
  vi.stubGlobal('localStorage', localStorageMock)
  vi.stubGlobal('window', {
    localStorage: localStorageMock,
    cowooDesktop: { platform: 'darwin', browser: { closeTab: closeBrowserTab } },
    confirm: vi.fn(() => true)
  })
  closeBrowserTab.mockClear()
  context.key = scopeA

  useUiShellStore = (await import('@/state/ui-shell-store')).useUiShellStore
  useWorkspaceStore = (await import('@/state/workspace-store')).useWorkspaceStore
  mod = await import('./close-workspace-tool-tab')

  mod.resetCloseWorkspaceToolTabState()
  useWorkspaceStore.setState({ bootstrapped: true })
  useUiShellStore.setState({
    sessions: {},
    rightSidebarOpen: true,
    settingsOpen: false,
    welcomeOpen: false,
    projectEditor: null,
    projectConnectorId: null,
    agentCreationProjectId: null,
    agentConnector: null,
    domainMapProjectId: null
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('closeActiveWorkspaceToolTab', () => {
  it('closes the active tab, selects adjacent tabs, and returns to home on the last tab', () => {
    const ui = useUiShellStore.getState()
    const file1 = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-a',
      path: 'a.ts',
      pinned: true
    } as const
    const file2 = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-a',
      path: 'b.ts',
      pinned: true
    } as const
    const file3 = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-a',
      path: 'c.ts',
      pinned: true
    } as const
    ui.openTool(file1)
    ui.openTool(file2)
    ui.openTool(file3)
    ui.selectToolTab(toolTabId(file2))

    // Middle tab closes -> selects right neighbor (file3).
    expect(mod.closeActiveWorkspaceToolTab()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.activeToolTab).toBe(toolTabId(file3))

    // Rightmost tab closes -> selects left neighbor (file1).
    expect(mod.closeActiveWorkspaceToolTab()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.activeToolTab).toBe(toolTabId(file1))

    // Last tab closes -> returns to home while permanent right sidebar stays open.
    expect(mod.closeActiveWorkspaceToolTab()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.activeToolTab).toBe('home')
    expect(useUiShellStore.getState().rightSidebarOpen).toBe(true)

    // Subsequent press on Home is a safe no-op (D1 Option A).
    expect(mod.closeActiveWorkspaceToolTab()).toBe(false)
  })

  it('auto-collapses a temporarily revealed right sidebar after closing its last temporary tab', () => {
    const ui = useUiShellStore.getState()
    ui.toggleRightSidebar()
    const file = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-a',
      path: 'temp.ts'
    } as const
    ui.openTool(file)
    expect(isRightSidebarVisible(false, useUiShellStore.getState().sessions[scopeA])).toBe(true)

    expect(mod.closeActiveWorkspaceToolTab()).toBe(true)
    expect(isRightSidebarVisible(false, useUiShellStore.getState().sessions[scopeA])).toBe(false)
    expect(mod.closeActiveWorkspaceToolTab()).toBe(false)
  })

  it('acts as a safe no-op when right sidebar is collapsed even if hidden tabs exist', () => {
    const ui = useUiShellStore.getState()
    ui.openBrowserTab('https://example.com')
    ui.toggleRightSidebar()
    expect(isRightSidebarVisible(false, useUiShellStore.getState().sessions[scopeA])).toBe(false)

    expect(mod.closeActiveWorkspaceToolTab()).toBe(false)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)
    expect(closeBrowserTab).not.toHaveBeenCalled()
  })

  it('isolates closing strictly to the active thread scope', () => {
    const ui = useUiShellStore.getState()
    const tabA = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-a',
      path: 'a.ts',
      pinned: true
    } as const
    const tabB = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-b',
      path: 'b.ts',
      pinned: true
    } as const
    ui.openTool(tabA, scopeA)
    context.key = scopeB
    ui.openTool(tabB, scopeB)

    expect(mod.closeActiveWorkspaceToolTab()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeB]?.toolTabs).toHaveLength(0)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)
  })

  it('guards dirty file and agent tabs with confirm and drops IPC queued during confirm', () => {
    const ui = useUiShellStore.getState()
    const file = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-a',
      path: 'dirty.ts'
    } as const
    ui.openTool(file)
    ui.updateFileTab(toolTabId(file), { dirty: true }, scopeA)

    const cancelConfirm = vi.fn(() => false)
    expect(
      mod.closeActiveWorkspaceToolTab(
        { triggeredAt: 100 },
        { confirm: cancelConfirm, now: () => 250 }
      )
    ).toBe(false)
    expect(cancelConfirm).toHaveBeenCalledWith('files.discard')
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)

    // Queued shortcut dispatched while confirm was open (triggeredAt <= 250) is dropped.
    const nextConfirm = vi.fn(() => true)
    expect(
      mod.closeActiveWorkspaceToolTab(
        { triggeredAt: 200 },
        { confirm: nextConfirm, now: () => 300 }
      )
    ).toBe(false)
    expect(nextConfirm).not.toHaveBeenCalled()

    // A fresh shortcut after confirm finished (triggeredAt > 250) proceeds and closes the tab.
    expect(
      mod.closeActiveWorkspaceToolTab(
        { triggeredAt: 260 },
        { confirm: nextConfirm, now: () => 350 }
      )
    ).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(0)

    // Dirty agent tab prompts with agent.discardOnClose.
    const agent = { kind: 'agent', projectId: 'project', agentId: 'agent-1' } as const
    ui.openTool(agent, scopeA)
    ui.setAgentTabDirty(toolTabId(agent), scopeA, true)
    const agentConfirm = vi.fn(() => true)
    expect(
      mod.closeActiveWorkspaceToolTab(
        { triggeredAt: 400 },
        { confirm: agentConfirm, now: () => 450 }
      )
    ).toBe(true)
    expect(agentConfirm).toHaveBeenCalledWith('agent.discardOnClose')
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(0)
  })

  it('blocks closing a busy agent tab without calling closeTool', () => {
    const ui = useUiShellStore.getState()
    const agent = { kind: 'agent', projectId: 'project', agentId: 'agent-1' } as const
    ui.openTool(agent, scopeA)
    ui.setAgentTabBusy(toolTabId(agent), scopeA, true)

    expect(mod.closeActiveWorkspaceToolTab()).toBe(false)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)
  })

  it('suppresses shortcut while overlays or modal dialogs are active', () => {
    const ui = useUiShellStore.getState()
    const file = {
      kind: 'file',
      projectId: 'project',
      threadId: 'thread-a',
      path: 'doc.md'
    } as const
    ui.openTool(file)

    useWorkspaceStore.setState({ bootstrapped: false })
    expect(mod.closeActiveWorkspaceToolTab()).toBe(false)
    useWorkspaceStore.setState({ bootstrapped: true })

    const blockingPatches = [
      { settingsOpen: true },
      { welcomeOpen: true },
      { projectEditor: { mode: 'create' } as const },
      { projectConnectorId: 'proj-1' },
      { agentCreationProjectId: 'proj-1' },
      { agentConnector: { projectId: 'proj-1', agentId: 'agent-1' } },
      { domainMapProjectId: 'proj-1' }
    ]

    for (const patch of blockingPatches) {
      useUiShellStore.setState(patch)
      expect(mod.closeActiveWorkspaceToolTab()).toBe(false)
      useUiShellStore.setState({
        settingsOpen: false,
        welcomeOpen: false,
        projectEditor: null,
        projectConnectorId: null,
        agentCreationProjectId: null,
        agentConnector: null,
        domainMapProjectId: null
      })
    }

    const dialogDoc = {
      querySelector: vi.fn((selector: string) =>
        selector.includes('[role="dialog"]') ? ({} as Element) : null
      )
    }
    expect(mod.closeActiveWorkspaceToolTab(undefined, { doc: dialogDoc })).toBe(false)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)

    const emptyDoc = { querySelector: vi.fn(() => null) }
    expect(mod.closeActiveWorkspaceToolTab(undefined, { doc: emptyDoc })).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(0)
  })
})

describe('formatCloseTabShortcut', () => {
  it('formats platform-specific shortcut labels', () => {
    expect(mod.formatCloseTabShortcut('darwin')).toBe('⌘W')
    expect(mod.formatCloseTabShortcut('win32')).toBe('Ctrl+W')
    expect(mod.formatCloseTabShortcut('linux')).toBe('Ctrl+W')
  })
})
