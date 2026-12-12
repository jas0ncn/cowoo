import { useEffect } from 'react'

import type { CloseActiveTabPayload } from './close-workspace-tool-tab'
import type { SettingsSectionId } from '@/state/ui-shell-store'

interface DesktopMenuEventHandlers {
  onOpenSettings(section?: SettingsSectionId): void
  onToggleSidebar(): void
  onCloseActiveTab(payload?: CloseActiveTabPayload): void
}

export function useDesktopMenuEvents(handlers: DesktopMenuEventHandlers): void {
  const { onOpenSettings, onToggleSidebar, onCloseActiveTab } = handlers

  useEffect(() => {
    const bridge = window.cowooDesktop
    if (!bridge) {
      return
    }
    const offSettings = bridge.onOpenSettings((section) =>
      onOpenSettings(section as SettingsSectionId | undefined)
    )
    const offSidebar = bridge.onToggleSidebar(onToggleSidebar)
    const offCloseActiveTab = bridge.onCloseActiveTab(onCloseActiveTab)
    return () => {
      offSettings()
      offSidebar()
      offCloseActiveTab()
    }
  }, [onOpenSettings, onToggleSidebar, onCloseActiveTab])
}
