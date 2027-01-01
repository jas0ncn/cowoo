import type { Agent } from '@cowoo/shared'
import { UiLanguageSchema, type UiLanguage } from '@cowoo/shared'
import { create } from 'zustand'
import { EMPTY_TABS, isRightSidebarVisible, saveRightSidebar } from './right-sidebar-session'
import { useSidebarKey } from './sidebar-context'
import { createSidebarTabs, type SidebarTabsState } from './sidebar-tabs'
import { setRendererUiLanguage } from '@/i18n/renderer-i18n'

export type SettingsFocusTarget = 'screenSnapShortcut' | 'wooFeishu'
export type ConnectorSettingsChannel = 'feishu' | 'weixin' | 'telegram'

export type TelegramSettingsTarget =
  | { readonly kind: 'woo' }
  | { readonly kind: 'agent'; readonly agentId: string }
  | { readonly kind: 'project'; readonly projectId: string }

export type SettingsSectionId =
  | 'appearance'
  | 'notifications'
  | 'privacy'
  | 'engines'
  | 'woo'
  | 'agentAccounts'
  | 'skills'
  | 'growth'
  | 'externalSessions'
  | 'archivedProjects'
  | 'archivedAgents'
  | 'browser'
  | 'connectors'
  | 'screenSnap'
  | 'about'

export type ProjectEditorTarget =
  | { readonly mode: 'create' }
  | { readonly mode: 'edit'; readonly projectId: string }

export interface AgentConnectorTarget {
  readonly projectId: string | null
  readonly agentId: string
  readonly agent?: Agent
}

export type WorkspaceView = 'chat'
export type SidebarTab = 'projects' | 'external'

export interface UiShellState extends SidebarTabsState {
  workspaceView: WorkspaceView
  setWorkspaceView(view: WorkspaceView): void
  sidebarTab: SidebarTab
  setSidebarTab(tab: SidebarTab): void
  sidebarOpen: boolean
  compactSidebar: boolean
  setCompactSidebar(enabled: boolean): void
  welcomeOpen: boolean
  welcomeTour: boolean
  openWooSetup(): void
  openWelcome(): void
  dismissWelcome(): void
  settingsSection: SettingsSectionId
  selectSettingsSection(section: SettingsSectionId, focusTarget?: SettingsFocusTarget | null): void
  settingsOpen: boolean
  language: UiLanguage
  projectEditor: ProjectEditorTarget | null

  setSidebarOpen(open: boolean): void
  toggleSidebar(): void
  settingsFocusTarget: SettingsFocusTarget | null
  clearSettingsFocusTarget(): void
  telegramSettingsTarget: TelegramSettingsTarget | null
  openTelegramSettings(target: TelegramSettingsTarget): void
  connectorChannel: ConnectorSettingsChannel
  selectConnectorChannel(channel: ConnectorSettingsChannel): void
  openSettings(section?: SettingsSectionId): void
  closeSettings(): void
  setLanguage(next: UiLanguage): Promise<void>
  openCreateProject(): void
  openEditProject(projectId: string): void
  closeProjectEditor(): void
  projectConnectorId: string | null
  openProjectConnector(projectId: string): void
  closeProjectConnector(): void
  agentCreationProjectId: string | null
  openCreateAgent(projectId: string): void
  closeAgentCreation(): void
  inspectAgent(ref: { projectId: string; agentId: string }): void
  agentConnector: AgentConnectorTarget | null
  openAgentConnector(projectId: string | null, agentId: string, agent?: Agent): void
  closeAgentConnector(): void
  domainMapProjectId: string | null
  openDomainMap(projectId: string): void
  closeDomainMap(): void
}

const LANGUAGE_STORAGE_KEY = 'cowoo.ui.language'
const COMPACT_SIDEBAR_STORAGE_KEY = 'cowoo.ui.compactSidebar'
const CONNECTOR_CHANNEL_STORAGE_KEY = 'cowoo.ui.connectorChannel'

function restoreConnectorChannel(): ConnectorSettingsChannel {
  const channel = localStorage.getItem(CONNECTOR_CHANNEL_STORAGE_KEY)
  return channel === 'weixin' || channel === 'telegram' ? channel : 'feishu'
}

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

  welcomeOpen: false,
  welcomeTour: false,
  openWooSetup: () => set({ welcomeOpen: true, welcomeTour: false }),
  openWelcome: () => set({ welcomeOpen: true, welcomeTour: true }),
  dismissWelcome: () => {
    localStorage.setItem('cowoo.welcome.seen', 'true')
    set({ welcomeOpen: false, welcomeTour: false })
  },
  settingsSection: 'appearance',
  selectSettingsSection: (settingsSection, settingsFocusTarget = null) =>
    set({ settingsSection, settingsFocusTarget, telegramSettingsTarget: null }),
  settingsOpen: false,
  language: UiLanguageSchema.catch('system').parse(localStorage.getItem(LANGUAGE_STORAGE_KEY)),
  projectEditor: null,

  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  settingsFocusTarget: null,
  clearSettingsFocusTarget: () => set({ settingsFocusTarget: null }),
  telegramSettingsTarget: null,
  openTelegramSettings: (telegramSettingsTarget) =>
    set({ settingsOpen: true, settingsSection: 'connectors', telegramSettingsTarget }),
  connectorChannel: restoreConnectorChannel(),
  selectConnectorChannel: (connectorChannel) => {
    set({ connectorChannel, telegramSettingsTarget: null })
    localStorage.setItem(CONNECTOR_CHANNEL_STORAGE_KEY, connectorChannel)
  },
  openSettings: (settingsSection = 'appearance') =>
    set({
      settingsOpen: true,
      settingsSection,
      telegramSettingsTarget: null,
      settingsFocusTarget: settingsSection === 'screenSnap' ? 'screenSnapShortcut' : null
    }),
  closeSettings: () =>
    set({ settingsOpen: false, settingsFocusTarget: null, telegramSettingsTarget: null }),
  async setLanguage(next) {
    set({ language: next })
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next)
    await setRendererUiLanguage(next)
  },
  openCreateProject: () => set({ projectEditor: { mode: 'create' } }),
  openEditProject: (projectId) => set({ projectEditor: { mode: 'edit', projectId } }),
  closeProjectEditor: () => set({ projectEditor: null }),
  projectConnectorId: null,
  openProjectConnector: (projectConnectorId) => set({ projectConnectorId }),
  closeProjectConnector: () => set({ projectConnectorId: null }),
  agentCreationProjectId: null,
  openCreateAgent: (projectId) => set({ agentCreationProjectId: projectId }),
  closeAgentCreation: () => set({ agentCreationProjectId: null }),
  inspectAgent: (ref) => get().openTool({ kind: 'agent', ...ref }),
  agentConnector: null,
  openAgentConnector: (projectId, agentId, agent) =>
    set({ agentConnector: { projectId, agentId, agent } }),
  closeAgentConnector: () => set({ agentConnector: null }),
  domainMapProjectId: null,
  openDomainMap: (domainMapProjectId) => set({ domainMapProjectId }),
  closeDomainMap: () => set({ domainMapProjectId: null })
}))

export function useCurrentSidebarTabs() {
  const key = useSidebarKey()
  return useUiShellStore((s) => s.sessions[key] ?? EMPTY_TABS)
}

export function useRightSidebarVisible() {
  const scope = useSidebarKey()
  return useUiShellStore((s) => isRightSidebarVisible(s.rightSidebarOpen, s.sessions[scope]))
}

useUiShellStore.subscribe((state, previous) => {
  if (
    state.rightSidebarOpen !== previous.rightSidebarOpen ||
    state.sessions !== previous.sessions
  ) {
    saveRightSidebar(localStorage, state)
  }
})
