import type { StateCreator } from 'zustand'
import { deleteFileTabViewState } from '@/components/files/file-tab-view-state'
import type { UiShellState } from './ui-shell-store'
import { currentSidebarKey } from './sidebar-context'
import {
  EMPTY_TABS,
  isRightSidebarVisible,
  restoreRightSidebar,
  sidebarKey,
  type SidebarDrawer,
  type SidebarSession
} from './right-sidebar-session'
import {
  closeToolTab,
  openToolTab,
  toolTabId,
  type WorkspaceBrowserTab,
  type WorkspaceFileTab,
  type WorkspaceToolTab
} from './workspace-tool-tabs'

export interface SidebarTabsState {
  sessions: Record<string, SidebarSession>
  rightSidebarOpen: boolean
  setSidebarDrawer(drawer: SidebarDrawer): void
  toggleRightSidebar(): void
  openBrowserTab(url: string, scope?: string): string
  updateBrowserTab(
    id: string,
    patch: Partial<Pick<WorkspaceBrowserTab, 'url' | 'title' | 'faviconUrl'>>
  ): void
  updateFileTab(
    id: string,
    patch: Pick<WorkspaceFileTab, 'workspacePath' | 'dirty' | 'pinned' | 'revisionTarget'>,
    scope?: string
  ): void
  pinGitDiffTab(id: string): void
  openTool(tab: WorkspaceToolTab, scope?: string): void
  selectToolTab(id: string): void
  closeTool(id: string, scope?: string): void
  setAgentTabBusy(id: string, scope: string, busy: boolean): void
  setAgentTabDirty(id: string, scope: string, dirty: boolean): void
  removeSidebarSessions(projectId: string, threadId?: string): void
  promoteDirectSidebar(projectId: string, agentId: string, threadId: string): void
}

export function browserTabOwner(sessions: SidebarTabsState['sessions'], tabId: string) {
  return Object.keys(sessions).find((key) =>
    sessions[key]!.toolTabs.some((t) => t.kind === 'browser' && t.tabId === tabId)
  )
}

export function countDirtyFileTabsForThread(
  sessions: SidebarTabsState['sessions'],
  projectId: string,
  threadId: string
): number {
  let count = 0
  for (const session of Object.values(sessions)) {
    for (const tab of session.toolTabs) {
      if (
        tab.kind === 'file' &&
        tab.projectId === projectId &&
        tab.threadId === threadId &&
        tab.dirty === true
      ) {
        count += 1
      }
    }
  }
  return count
}

const drawerTool = 'drawer'

export const createSidebarTabs: StateCreator<UiShellState, [], [], SidebarTabsState> = (
  set,
  get
) => {
  function change(
    scope: string,
    update: (tabs: SidebarSession) => SidebarSession,
    reveal?: string
  ) {
    set((s) => {
      const previous = s.sessions[scope] ?? EMPTY_TABS
      const updated = update(previous)
      if (previous === updated) return s
      const next = { ...previous, ...updated }
      let revealedTools = previous.revealedTools?.filter((id) =>
        id === drawerTool ? next.drawer : next.toolTabs.some((tab) => toolTabId(tab) === id)
      )
      if (reveal && !s.rightSidebarOpen && scope === currentSidebarKey()) {
        revealedTools ??= []
        if (!revealedTools.includes(reveal)) revealedTools.push(reveal)
      }
      return { sessions: { ...s.sessions, [scope]: { ...next, revealedTools } } }
    })
  }
  function patch(scope: string, id: string, values: Partial<WorkspaceToolTab>) {
    change(scope, (s) => {
      const tab = s.toolTabs.find((t) => toolTabId(t) === id)
      if (!tab || Object.entries(values).every(([k, v]) => Reflect.get(tab, k) === v)) return s
      return {
        ...s,
        toolTabs: s.toolTabs.map((t) => (t === tab ? Object.assign({}, t, values) : t))
      }
    })
  }
  return {
    ...restoreRightSidebar(localStorage),
    setSidebarDrawer: (drawer) =>
      change(currentSidebarKey(), (s) => ({ ...s, drawer }), drawer ? drawerTool : undefined),
    toggleRightSidebar: () =>
      set((s) => {
        if (!isRightSidebarVisible(s.rightSidebarOpen, s.sessions[currentSidebarKey()])) {
          return { rightSidebarOpen: true }
        }
        const sessions = { ...s.sessions }
        for (const [scope, session] of Object.entries(sessions)) {
          if (session.revealedTools?.length)
            sessions[scope] = { ...session, revealedTools: undefined }
        }
        return { rightSidebarOpen: false, sessions }
      }),
    openBrowserTab(url, scope = currentSidebarKey()) {
      const tabId = crypto.randomUUID()
      get().openTool({ kind: 'browser', tabId, url }, scope)
      return tabId
    },
    updateBrowserTab(id, values) {
      const scope = browserTabOwner(get().sessions, id)
      if (scope) patch(scope, `browser/${id}`, values)
    },
    updateFileTab: (id, values, scope = currentSidebarKey()) =>
      patch(scope, id, { ...values, ...(values.dirty && { pinned: true }) }),
    pinGitDiffTab: (id) => patch(currentSidebarKey(), id, { pinned: true }),
    openTool: (
      tab,
      scope = 'threadId' in tab && tab.threadId
        ? sidebarKey(tab.projectId, tab.threadId)
        : currentSidebarKey()
    ) => change(scope, (s) => openToolTab(s, tab), toolTabId(tab)),
    selectToolTab: (id) =>
      change(currentSidebarKey(), (s) =>
        id === 'home' || s.toolTabs.some((t) => toolTabId(t) === id)
          ? { ...s, activeToolTab: id }
          : s
      ),
    setAgentTabBusy: (id, scope, busy) => patch(scope, id, { busy }),
    setAgentTabDirty: (id, scope, dirty) => patch(scope, id, { dirty }),
    closeTool: (id, scope = currentSidebarKey()) =>
      change(scope, (s) => {
        const tab = s.toolTabs.find((t) => toolTabId(t) === id)
        if (!tab) return s
        if (tab.kind === 'browser') void window.cowooDesktop?.browser?.closeTab(tab.tabId)
        if (tab.kind === 'file') deleteFileTabViewState(id)
        return closeToolTab(s, id)
      }),
    removeSidebarSessions(projectId, threadId) {
      const sessions = { ...get().sessions }
      for (const [key, session] of Object.entries(sessions)) {
        const [project, thread] = JSON.parse(key)
        if (project !== projectId || (threadId !== undefined && thread !== threadId)) continue
        for (const tab of session.toolTabs) {
          if (tab.kind === 'browser') void window.cowooDesktop?.browser?.closeTab(tab.tabId)
          if (tab.kind === 'file') deleteFileTabViewState(toolTabId(tab))
        }
        delete sessions[key]
      }
      set({ sessions })
    },
    promoteDirectSidebar(projectId, agentId, threadId) {
      const key = JSON.stringify([projectId, null, 'direct', agentId])
      const sessions = { ...get().sessions }
      const pending = sessions[key]
      if (!pending) return
      const target = sidebarKey(projectId, threadId)
      const existing = sessions[target] ?? EMPTY_TABS
      sessions[target] = {
        ...pending,
        mountKey: key,
        revealedTools: [
          ...(existing.revealedTools ?? []).filter((id) => id !== drawerTool),
          ...(pending.revealedTools ?? [])
        ],
        toolTabs: [
          ...existing.toolTabs,
          ...pending.toolTabs.filter(
            (t) => !existing.toolTabs.some((e) => toolTabId(t) === toolTabId(e))
          )
        ]
      }
      delete sessions[key]
      set({ sessions })
    }
  }
}
