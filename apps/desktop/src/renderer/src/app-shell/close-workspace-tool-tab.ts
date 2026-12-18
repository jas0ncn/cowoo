import { requestTopDialogClose } from '@/components/ui/dialog-dismissal'
import { rendererI18n } from '@/i18n/renderer-i18n'
import { EMPTY_TABS, isRightSidebarVisible, sidebarDrawer } from '@/state/right-sidebar-session'
import { currentSidebarKey } from '@/state/sidebar-context'
import { useUiShellStore, type UiShellState } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { toolTabId, type WorkspaceToolTab } from '@/state/workspace-tool-tabs'

export interface CloseActiveTabPayload {
  readonly triggeredAt?: number
}

export interface CloseWorkspaceToolTabOptions {
  readonly scope?: string
  readonly translate: (key: string) => string
  readonly confirm?: (message: string) => boolean
  readonly now?: () => number
}

let lastConfirmCompletedAt = 0

export function resetCloseWorkspaceToolTabState(): void {
  lastConfirmCompletedAt = 0
}

export function formatCloseTabShortcut(platform?: string): '⌘W' | 'Ctrl+W' {
  const resolved = platform ?? window.cowooDesktop?.platform
  if (resolved) return resolved === 'darwin' ? '⌘W' : 'Ctrl+W'
  return typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac') ? '⌘W' : 'Ctrl+W'
}

// Keep lower layers protected while a store-driven dialog is mounting.
function hasPendingDialog(shell: UiShellState): boolean {
  return (
    shell.welcomeOpen ||
    shell.projectEditor !== null ||
    shell.projectConnectorId !== null ||
    shell.agentCreationProjectId !== null ||
    shell.agentConnector !== null ||
    shell.domainMapProjectId !== null
  )
}

export function closeWorkspaceToolTab(
  tab: WorkspaceToolTab,
  options: CloseWorkspaceToolTabOptions
): boolean {
  if (tab.kind === 'agent' && tab.busy) return false
  const confirmMessage =
    tab.kind === 'file' && tab.dirty
      ? options.translate('files.discard')
      : tab.kind === 'agent' && tab.dirty
        ? options.translate('agent.discardOnClose')
        : null
  if (confirmMessage) {
    const confirmFn = options.confirm ?? ((message: string) => window.confirm(message))
    const now = options.now ?? (() => Date.now())
    let accepted = false
    try {
      accepted = confirmFn(confirmMessage)
    } finally {
      // Drop shortcut IPCs queued while a synchronous confirm dialog blocked the renderer loop.
      lastConfirmCompletedAt = Math.max(lastConfirmCompletedAt, now())
    }
    if (!accepted) return false
  }
  useUiShellStore.getState().closeTool(toolTabId(tab), options.scope)
  return true
}

export function closeWorkspaceLayer(
  payload?: CloseActiveTabPayload,
  options?: {
    readonly confirm?: (message: string) => boolean
    readonly now?: () => number
  }
): boolean {
  if (payload?.triggeredAt !== undefined && payload.triggeredAt <= lastConfirmCompletedAt) {
    return false
  }
  if (requestTopDialogClose()) return true
  const shell = useUiShellStore.getState()
  if (shell.settingsOpen) {
    shell.closeSettings()
    return true
  }
  if (!useWorkspaceStore.getState().bootstrapped || hasPendingDialog(shell)) return false

  const scope = currentSidebarKey()
  const session = shell.sessions[scope] ?? EMPTY_TABS
  if (!isRightSidebarVisible(shell.rightSidebarOpen, session)) return false
  // The effective pin can differ from the saved preference when the sidebar is narrow.
  if (
    sidebarDrawer(session) &&
    document.querySelector('#workspace-right-sidebar nav[data-open="true"][data-pinned="false"]')
  ) {
    shell.setSidebarDrawer(null)
    return true
  }
  if (session.activeToolTab === 'home') return false

  const activeTab = session.toolTabs.find((tab) => toolTabId(tab) === session.activeToolTab)
  if (!activeTab) return false

  return closeWorkspaceToolTab(activeTab, {
    scope,
    translate: (key) => rendererI18n.t(key),
    confirm: options?.confirm,
    now: options?.now
  })
}
