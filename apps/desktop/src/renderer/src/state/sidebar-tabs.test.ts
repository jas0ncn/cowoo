import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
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
  const direct = ui.openBrowserTab('https://direct.example')
  ui.promoteDirectSidebar('project', 'agent', 'a')
  expect(shell.getState().sessions[a]?.activeToolTab).toBe(`browser/${direct}`)
  expect(shell.getState().sessions[context.key]).toBeUndefined()
  ui.openBrowserTab('https://other.example', sidebarKey('other', 'c'))
  ui.removeSidebarSessions('project')
  expect(Object.keys(shell.getState().sessions)).toEqual([sidebarKey('other', 'c')])
  expect(closeTab).toHaveBeenCalledExactlyOnceWith(direct)
})
