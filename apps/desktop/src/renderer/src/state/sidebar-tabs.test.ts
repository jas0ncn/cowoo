import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  isRightSidebarVisible,
  restoreRightSidebar,
  saveRightSidebar,
  sidebarDrawer,
  sidebarKey
} from './right-sidebar-session'
import { toolTabId } from './workspace-tool-tabs'

const context = vi.hoisted(() => ({ key: '' }))
vi.mock('./sidebar-context', () => ({ currentSidebarKey: () => context.key }))
vi.mock('@/i18n/renderer-i18n', () => ({ setRendererUiLanguage: vi.fn() }))
const a = sidebarKey('project', 'a')
const b = sidebarKey('project', 'b')
const file = { kind: 'file', projectId: 'project', threadId: 'a', path: 'note.md' } as const
let shell: typeof import('./ui-shell-store').useUiShellStore
const closeTab = vi.fn()
beforeEach(async () => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value)
  })
  vi.stubGlobal('window', { cowooDesktop: { browser: { closeTab } } })
  context.key = a
  closeTab.mockClear()
  shell = (await import('./ui-shell-store')).useUiShellStore
  shell.setState({ sessions: {}, rightSidebarOpen: true })
})
afterEach(() => vi.unstubAllGlobals())

it('keeps previews, selections and background browser updates with their owner', () => {
  const ui = shell.getState()
  ui.openTool(file)
  ui.updateFileTab(toolTabId(file), { dirty: true }, a)
  const browser = ui.openBrowserTab('https://example.com')
  context.key = b
  ui.openTool({ ...file, threadId: 'b' })
  ui.openTool({ ...file, threadId: 'b', path: 'second.md' })
  ui.toggleRightSidebar()
  ui.updateBrowserTab(browser, { title: 'Background update' })
  ui.openBrowserTab('https://background.example', a)
  const { sessions, rightSidebarOpen } = shell.getState()
  expect(rightSidebarOpen).toBe(false)
  expect(sessions[a]?.toolTabs[0]).toMatchObject({ dirty: true, pinned: true })
  expect(sessions[a]?.toolTabs[1]).toMatchObject({ title: 'Background update' })
  expect(sessions[b]?.toolTabs).toEqual([{ ...file, threadId: 'b', path: 'second.md' }])
  const restored = restoreRightSidebar(localStorage)
  expect(restored.sessions[a]?.activeToolTab).toBe(sessions[a]?.activeToolTab)
  expect(restored.sessions[b]).toEqual(sessions[b])
  expect(restored.sessions[a]?.toolTabs[0]).not.toHaveProperty('dirty')
})

it('temporarily reveals file previews even when the session already has other tabs', () => {
  const ui = shell.getState()
  ui.openBrowserTab('https://example.com')
  ui.toggleRightSidebar()
  ui.openTool(file)
  const replacement = { ...file, path: 'replacement.md' }
  ui.openTool(replacement)
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(true)
  expect(isRightSidebarVisible(false, shell.getState().sessions[b])).toBe(false)
  expect(restoreRightSidebar(localStorage).rightSidebarOpen).toBe(false)
  ui.closeTool(toolTabId(replacement))
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(false)
  expect(shell.getState().sessions[a]?.toolTabs).toHaveLength(1)
  ui.toggleRightSidebar()
  expect(restoreRightSidebar(localStorage).rightSidebarOpen).toBe(true)
  ui.openTool(file)
  ui.closeTool(toolTabId(file))
  expect(
    isRightSidebarVisible(shell.getState().rightSidebarOpen, shell.getState().sessions[a])
  ).toBe(true)
})

it('combines temporary drawers and agent tabs without restoring the editor on restart', () => {
  const ui = shell.getState()
  const ref = { projectId: 'project', agentId: 'agent' }
  const editor = toolTabId({ kind: 'agent', ...ref })
  ui.toggleRightSidebar()
  ui.setSidebarDrawer('changes')
  ui.inspectAgent(ref)
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(true)
  expect(shell.getState().sessions[a]?.activeToolTab).toBe(editor)
  expect(restoreRightSidebar(localStorage)).toEqual({
    rightSidebarOpen: false,
    sessions: { [a]: { activeToolTab: 'home', toolTabs: [] } }
  })
  ui.setAgentTabBusy(editor, a, true)
  ui.inspectAgent(ref)
  expect(shell.getState().sessions[a]?.toolTabs).toEqual([{ kind: 'agent', ...ref, busy: true }])
  ui.setSidebarDrawer(null)
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(true)
  context.key = b
  ui.inspectAgent(ref)
  ui.closeTool(editor, a)
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(false)
  expect(isRightSidebarVisible(false, shell.getState().sessions[b])).toBe(true)
  ui.toggleRightSidebar()
  expect(isRightSidebarVisible(false, shell.getState().sessions[b])).toBe(false)
  expect(shell.getState().sessions[b]?.activeToolTab).toBe(editor)
})

it('shows a drawer only when the session explicitly opened it, ignoring pinned preferences', () => {
  localStorage.setItem('cowoo.changesDrawer.pinned', 'true')
  localStorage.setItem('cowoo.fileTree.pinned', 'true')
  expect(sidebarDrawer({ activeToolTab: 'home', toolTabs: [] })).toBeNull()
  expect(sidebarDrawer({ activeToolTab: 'home', toolTabs: [], drawer: 'changes' })).toBe('changes')
  expect(sidebarDrawer({ activeToolTab: 'home', toolTabs: [], drawer: null })).toBeNull()
})

it('migrates legacy tabs by workspace and keeps unowned browser tabs in the no-project view', () => {
  const diff = {
    kind: 'git-diff',
    projectId: 'project',
    threadId: 'b',
    repoId: 'repo',
    repoName: 'repo',
    path: 'a.ts',
    section: 'staged'
  } as const
  const browser = { kind: 'browser', tabId: 'legacy', url: 'https://example.com' }
  localStorage.setItem(
    'cowoo.rightSidebar',
    JSON.stringify({
      toolTabs: [file, diff, browser],
      activeToolTab: toolTabId(diff),
      rightSidebarOpen: false
    })
  )
  const restored = restoreRightSidebar(localStorage)
  expect(restored.sessions[a]?.toolTabs).toEqual([file])
  expect(restored.sessions[b]).toEqual({ toolTabs: [diff], activeToolTab: toolTabId(diff) })
  expect(restored.sessions[sidebarKey(null, null)]?.toolTabs).toEqual([browser])
  saveRightSidebar(localStorage, restored)
  expect(restoreRightSidebar(localStorage)).toEqual(restored)
})

it('moves pending direct tabs to their thread and closes native views on project removal', () => {
  const ui = shell.getState()
  context.key = JSON.stringify(['project', null, 'direct', 'agent'])
  ui.toggleRightSidebar()
  const direct = ui.openBrowserTab('https://direct.example')
  ui.promoteDirectSidebar('project', 'agent', 'a')
  expect(shell.getState().sessions[a]?.activeToolTab).toBe(`browser/${direct}`)
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(true)
  expect(shell.getState().sessions[context.key]).toBeUndefined()
  const other = sidebarKey('other', 'c')
  ui.openBrowserTab('https://other.example', other)
  expect(isRightSidebarVisible(false, shell.getState().sessions[other])).toBe(false)
  ui.removeSidebarSessions('project')
  expect(Object.keys(shell.getState().sessions)).toEqual([other])
  expect(closeTab).toHaveBeenCalledExactlyOnceWith(direct)
})

it('collapses a temporary discussion workspace after the final tab closes', () => {
  shell.setState({ rightSidebarOpen: false })
  const ui = shell.getState()
  const tab = {
    kind: 'discussion',
    projectId: 'project',
    threadId: 'a',
    discussionId: 'd'
  } as const
  const other = { ...tab, discussionId: 'e' }
  ui.openTool(tab)
  ui.openTool(other)
  ui.closeTool(toolTabId(tab))
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(true)
  ui.closeTool(toolTabId(other))
  expect(isRightSidebarVisible(false, shell.getState().sessions[a])).toBe(false)
})
