import { UiLanguageSchema, type UiLanguage } from '@cowoo/shared'
import { create } from 'zustand'
import { EMPTY_TABS, saveRightSidebar } from './right-sidebar-session'
import { useSidebarKey } from './sidebar-context'
import { createSidebarTabs, type SidebarTabsState } from './sidebar-tabs'
import { setRendererUiLanguage } from '@/i18n/renderer-i18n'

export type SettingsSectionId =
  | 'appearance'
  | 'chat'
  | 'notifications'
  | 'privacy'
  | 'engines'
  | 'agentAccounts'
  | 'skills'
  | 'externalSessions'
  | 'archivedProjects'
  | 'archivedAgents'
  | 'browser'
  | 'connectors'
  | 'about'

export type ProjectEditorTarget =
  | { readonly mode: 'create' }
  | { readonly mode: 'edit'; readonly projectId: string }

export interface AgentEditorTarget {
  projectId: string
  agentId?: string
}

export type WorkspaceView = 'chat' | 'automations'
export type SidebarTab = 'projects' | 'external'
export type ComposerDispatchMode = 'assignee' | 'mention'

export interface UiShellState extends SidebarTabsState {
  workspaceView: WorkspaceView
  setWorkspaceView(view: WorkspaceView): void
  sidebarTab: SidebarTab
  setSidebarTab(tab: SidebarTab): void
  sidebarOpen: boolean
  compactSidebar: boolean
  setCompactSidebar(enabled: boolean): void
  composerDispatchMode: ComposerDispatchMode
  setComposerDispatchMode(mode: ComposerDispatchMode): void
  welcomeOpen: boolean
  openWelcome(): void
  dismissWelcome(): void
  settingsSection: SettingsSectionId
  selectSettingsSection(section: SettingsSectionId): void
  settingsOpen: boolean
  language: UiLanguage
  projectEditor: ProjectEditorTarget | null

  setSidebarOpen(open: boolean): void
  toggleSidebar(): void
  openSettings(section?: SettingsSectionId): void
  closeSettings(): void
  setLanguage(next: UiLanguage): Promise<void>
  openCreateProject(): void
  openEditProject(projectId: string): void
  closeProjectEditor(): void
  openCreateAgent(projectId: string): void
  agentEditor: AgentEditorTarget | null
  inspectAgent(ref: Required<AgentEditorTarget>): void
  closeAgentEditor(): void
}

const LANGUAGE_STORAGE_KEY = 'cowoo.ui.language'
const COMPACT_SIDEBAR_STORAGE_KEY = 'cowoo.ui.compactSidebar'
const COMPOSER_DISPATCH_MODE_STORAGE_KEY = 'cowoo.ui.composerDispatchMode'

export const useUiShellStore = create<UiShellState>((set, get, store) => ({
  ...createSidebarTabs(set, get, store),
  workspaceView: 'chat',
  setWorkspaceView: (workspaceView) => set({ workspaceView }),
  sidebarTab: 'projects',
  setSidebarTab: (sidebarTab) => set({ sidebarTab }),
  sidebarOpen: true,
  compactSidebar: localStorage.getItem(COMPACT_SIDEBAR_STORAGE_KEY) === 'true',
  setCompactSidebar: (compactSidebar) => {
    localStorage.setItem(COMPACT_SIDEBAR_STORAGE_KEY, String(compactSidebar))
    set({ compactSidebar })
  },
  composerDispatchMode:
    localStorage.getItem(COMPOSER_DISPATCH_MODE_STORAGE_KEY) === 'mention' ? 'mention' : 'assignee',
  setComposerDispatchMode: (composerDispatchMode) => {
    localStorage.setItem(COMPOSER_DISPATCH_MODE_STORAGE_KEY, composerDispatchMode)
    set({ composerDispatchMode })
  },
  welcomeOpen: localStorage.getItem('cowoo.welcome.seen') !== 'true',
  openWelcome: () => set({ welcomeOpen: true }),
  dismissWelcome: () => {
    localStorage.setItem('cowoo.welcome.seen', 'true')
    set({ welcomeOpen: false })
  },
  settingsSection: 'appearance',
  selectSettingsSection: (settingsSection) => set({ settingsSection }),
  settingsOpen: false,
  language: UiLanguageSchema.catch('system').parse(localStorage.getItem(LANGUAGE_STORAGE_KEY)),
  projectEditor: null,

  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  openSettings: (settingsSection = 'appearance') => set({ settingsOpen: true, settingsSection }),
  closeSettings: () => set({ settingsOpen: false }),
  async setLanguage(next) {
    set({ language: next })
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next)
    await setRendererUiLanguage(next)
  },
  openCreateProject: () => set({ projectEditor: { mode: 'create' } }),
  openEditProject: (projectId) => set({ projectEditor: { mode: 'edit', projectId } }),
  closeProjectEditor: () => set({ projectEditor: null }),
  agentEditor: null,
  openCreateAgent: (projectId) => set({ agentEditor: { projectId } }),
  inspectAgent: (ref) => set({ agentEditor: ref }),
  closeAgentEditor: () => set({ agentEditor: null })
}))

export function useCurrentSidebarTabs() {
  const key = useSidebarKey()
  return useUiShellStore((s) => s.sessions[key] ?? EMPTY_TABS)
}

useUiShellStore.subscribe((state, previous) => {
  if (
    state.rightSidebarOpen !== previous.rightSidebarOpen ||
    state.sessions !== previous.sessions
  ) {
    saveRightSidebar(localStorage, state)
  }
})
