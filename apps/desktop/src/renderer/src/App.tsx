import { AgentConnectorDialog } from '@/components/agents/AgentConnectorDialog'
import { WelcomeGuide } from '@/components/welcome/WelcomeGuide'
import { Activity, useEffect } from 'react'
import { DaemonSyncBridge } from '@/app-shell/DaemonSyncBridge'
import { useDesktopMenuEvents } from '@/app-shell/use-desktop-menu-events'
import { useDocumentTheme } from '@/app-shell/use-document-theme'
import { FileManagerErrorToast } from '@/components/files/FileManagerErrorToast'
import { GrowthOverlays } from '@/components/growth/GrowthOverlays'
import { ThreadArchiveToast } from '@/components/sidebar/ThreadArchiveToast'
import { AppUpdateDialog } from '@/components/settings/AppUpdateDialog'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { AppStatusBar } from '@/components/status-bar/AppStatusBar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { WorkspacePage } from '@/pages/WorkspacePage'
import { useUiShellStore } from '@/state/ui-shell-store'

function useRootFileDropGuard(): void {
  useEffect(() => {
    const block = (event: DragEvent) => {
      const types = event.dataTransfer?.types
      if (!types || !Array.from(types).includes('Files')) return
      if (event.defaultPrevented) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', block)
    window.addEventListener('drop', block)
    return () => {
      window.removeEventListener('dragover', block)
      window.removeEventListener('drop', block)
    }
  }, [])
}

export function App() {
  const settingsOpen = useUiShellStore((s) => s.settingsOpen)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const toggleSidebar = useUiShellStore((s) => s.toggleSidebar)
  const appearance = useDocumentTheme()
  useRootFileDropGuard()

  useDesktopMenuEvents({
    onOpenSettings: openSettings,
    onToggleSidebar: toggleSidebar
  })

  return (
    <TooltipProvider>
      <DaemonSyncBridge />
      <WelcomeGuide />
      <AppUpdateDialog />
      <FileManagerErrorToast />
      <ThreadArchiveToast />
      <GrowthOverlays />
      <div className="flex h-screen w-screen flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-hidden">
          <Activity mode={settingsOpen ? 'hidden' : 'visible'}>
            <WorkspacePage />
          </Activity>
          <Activity mode={settingsOpen ? 'visible' : 'hidden'}>
            <SettingsPage appearance={appearance} />
          </Activity>
          <AgentConnectorDialog />
        </div>
        <AppStatusBar />
      </div>
    </TooltipProvider>
  )
}
