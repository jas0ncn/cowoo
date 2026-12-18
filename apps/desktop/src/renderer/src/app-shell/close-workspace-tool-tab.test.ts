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

function fileTab(path: string, threadId = 'thread-a') {
  return { kind: 'file', projectId: 'project', threadId, path, pinned: true } as const
}

beforeEach(async () => {
  const localStorageMock = { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() }
  vi.stubGlobal('localStorage', localStorageMock)
  vi.stubGlobal('document', { querySelectorAll: () => [], querySelector: () => null })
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

describe('closeWorkspaceLayer', () => {
  it('closes the active tab, selects adjacent tabs, and returns to home on the last tab', () => {
    const ui = useUiShellStore.getState()
    const file1 = fileTab('a.ts')
    const file2 = fileTab('b.ts')
    const file3 = fileTab('c.ts')
    ui.openTool(file1)
    ui.openTool(file2)
    ui.openTool(file3)
    ui.selectToolTab(toolTabId(file2))

    // Middle tab closes -> selects right neighbor (file3).
    expect(mod.closeWorkspaceLayer()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.activeToolTab).toBe(toolTabId(file3))

    // Rightmost tab closes -> selects left neighbor (file1).
    expect(mod.closeWorkspaceLayer()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.activeToolTab).toBe(toolTabId(file1))

    // Last tab closes -> returns to home while permanent right sidebar stays open.
    expect(mod.closeWorkspaceLayer()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.activeToolTab).toBe('home')
    expect(useUiShellStore.getState().rightSidebarOpen).toBe(true)

    // Subsequent press on Home is a safe no-op (D1 Option A).
    expect(mod.closeWorkspaceLayer()).toBe(false)
  })

  it('auto-collapses a temporarily revealed right sidebar after closing its last temporary tab', () => {
    const ui = useUiShellStore.getState()
    ui.toggleRightSidebar()
    ui.openTool(fileTab('temp.ts'))
    expect(isRightSidebarVisible(false, useUiShellStore.getState().sessions[scopeA])).toBe(true)

    expect(mod.closeWorkspaceLayer()).toBe(true)
    expect(isRightSidebarVisible(false, useUiShellStore.getState().sessions[scopeA])).toBe(false)
    expect(mod.closeWorkspaceLayer()).toBe(false)
  })

  it('acts as a safe no-op when right sidebar is collapsed even if hidden tabs exist', () => {
    const ui = useUiShellStore.getState()
    ui.openBrowserTab('https://example.com')
    ui.toggleRightSidebar()
    expect(isRightSidebarVisible(false, useUiShellStore.getState().sessions[scopeA])).toBe(false)

    expect(mod.closeWorkspaceLayer()).toBe(false)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)
    expect(closeBrowserTab).not.toHaveBeenCalled()
  })

  it('isolates closing strictly to the active thread scope', () => {
    const ui = useUiShellStore.getState()
    ui.openTool(fileTab('a.ts'), scopeA)
    context.key = scopeB
    ui.openTool(fileTab('b.ts', 'thread-b'), scopeB)

    expect(mod.closeWorkspaceLayer()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeB]?.toolTabs).toHaveLength(0)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)
  })

  it('guards dirty file and agent tabs with confirm and drops IPC queued during confirm', () => {
    const ui = useUiShellStore.getState()
    const file = fileTab('dirty.ts')
    ui.openTool(file)
    ui.updateFileTab(toolTabId(file), { dirty: true }, scopeA)

    const cancelConfirm = vi.fn(() => false)
    expect(
      mod.closeWorkspaceLayer({ triggeredAt: 100 }, { confirm: cancelConfirm, now: () => 250 })
    ).toBe(false)
    expect(cancelConfirm).toHaveBeenCalledWith('files.discard')
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)

    // Queued shortcut dispatched while confirm was open (triggeredAt <= 250) is dropped.
    const nextConfirm = vi.fn(() => true)
    expect(
      mod.closeWorkspaceLayer({ triggeredAt: 200 }, { confirm: nextConfirm, now: () => 300 })
    ).toBe(false)
    expect(nextConfirm).not.toHaveBeenCalled()
    ui.openSettings()
    expect(mod.closeWorkspaceLayer({ triggeredAt: 250 })).toBe(false)
    expect(useUiShellStore.getState().settingsOpen).toBe(true)
    ui.closeSettings()

    // A fresh shortcut after confirm finished (triggeredAt > 250) proceeds and closes the tab.
    expect(
      mod.closeWorkspaceLayer({ triggeredAt: 260 }, { confirm: nextConfirm, now: () => 350 })
    ).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(0)

    // Dirty agent tab prompts with agent.discardOnClose.
    const agent = { kind: 'agent', projectId: 'project', agentId: 'agent-1' } as const
    ui.openTool(agent, scopeA)
    ui.setAgentTabDirty(toolTabId(agent), scopeA, true)
    const agentConfirm = vi.fn(() => true)
    expect(
      mod.closeWorkspaceLayer({ triggeredAt: 400 }, { confirm: agentConfirm, now: () => 450 })
    ).toBe(true)
    expect(agentConfirm).toHaveBeenCalledWith('agent.discardOnClose')
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(0)
  })

  it('blocks closing a busy agent tab without calling closeTool', () => {
    const ui = useUiShellStore.getState()
    const agent = { kind: 'agent', projectId: 'project', agentId: 'agent-1' } as const
    ui.openTool(agent, scopeA)
    ui.setAgentTabBusy(toolTabId(agent), scopeA, true)

    expect(mod.closeWorkspaceLayer()).toBe(false)
    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)
  })

  it.each(['files', 'artifacts', 'changes'] as const)(
    'dismisses only the dialog, settings, floating %s drawer and browser tab in order',
    (drawer) => {
      const ui = useUiShellStore.getState()
      const session = () => useUiShellStore.getState().sessions[scopeA]
      ui.openBrowserTab('https://example.com')
      ui.setSidebarDrawer(drawer)
      ui.openSettings()
      const click = vi.fn()
      const dialogs = [
        {
          checkVisibility: () => true,
          getAttribute: () => 'open',
          querySelector: () => ({ click })
        }
      ]
      vi.stubGlobal('document', {
        querySelectorAll: () => dialogs,
        querySelector: (selector: string) =>
          selector.includes('[data-open="true"][data-pinned="false"]') ? {} : null
      })
      mod.closeWorkspaceLayer()
      expect(click).toHaveBeenCalledOnce()
      expect(useUiShellStore.getState().settingsOpen).toBe(true)
      dialogs.pop()
      mod.closeWorkspaceLayer()
      expect(useUiShellStore.getState().settingsOpen).toBe(false)
      expect(session()?.drawer).toBe(drawer)
      mod.closeWorkspaceLayer()
      expect(session()?.drawer).toBeNull()
      expect(closeBrowserTab).not.toHaveBeenCalled()
      mod.closeWorkspaceLayer()
      expect(closeBrowserTab).toHaveBeenCalledOnce()
      expect(mod.closeWorkspaceLayer()).toBe(false)
    }
  )

  it('keeps a docked drawer open when closing the tab', () => {
    const ui = useUiShellStore.getState()
    ui.openTool(fileTab('readme.md'))
    ui.setSidebarDrawer('changes')
    expect(mod.closeWorkspaceLayer()).toBe(true)
    expect(useUiShellStore.getState().sessions[scopeA]).toMatchObject({
      drawer: 'changes',
      activeToolTab: 'home'
    })
    expect(mod.closeWorkspaceLayer()).toBe(false)
  })

  it('protects tabs during startup and while store-driven dialogs are mounting', () => {
    const ui = useUiShellStore.getState()
    ui.openTool(fileTab('doc.md'))

    useWorkspaceStore.setState({ bootstrapped: false })
    expect(mod.closeWorkspaceLayer()).toBe(false)
    useWorkspaceStore.setState({ bootstrapped: true })

    const initial = useUiShellStore.getState()
    const blockingPatches = [
      { welcomeOpen: true },
      { projectEditor: { mode: 'create' } as const },
      { projectConnectorId: 'proj-1' },
      { agentCreationProjectId: 'proj-1' },
      { agentConnector: { projectId: 'proj-1', agentId: 'agent-1' } },
      { domainMapProjectId: 'proj-1' }
    ]

    for (const patch of blockingPatches) {
      useUiShellStore.setState(patch)
      expect(mod.closeWorkspaceLayer()).toBe(false)
      useUiShellStore.setState(initial)
    }

    expect(useUiShellStore.getState().sessions[scopeA]?.toolTabs).toHaveLength(1)
    expect(mod.closeWorkspaceLayer()).toBe(true)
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
