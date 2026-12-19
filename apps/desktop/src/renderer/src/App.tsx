import { WooOnboarding } from '@/components/chief/onboarding/WooOnboarding'
import { AgentConnectorDialog } from '@/components/agents/AgentConnectorDialog'
import { ScreenSnapSpotlightDialog } from '@/components/welcome/ScreenSnapSpotlightDialog'
import { isScreenSnapGuideSupported } from '@/components/welcome/screen-snap-guide-support'
import { WelcomeGuide } from '@/components/welcome/WelcomeGuide'
import { Activity, lazy, Suspense, useEffect, useState } from 'react'
import { DaemonSyncBridge } from '@/app-shell/DaemonSyncBridge'
import { closeWorkspaceLayer } from '@/app-shell/close-workspace-tool-tab'
import { useDesktopMenuEvents } from '@/app-shell/use-desktop-menu-events'
import { useDocumentTheme } from '@/app-shell/use-document-theme'
import { FileManagerErrorToast } from '@/components/files/FileManagerErrorToast'
import { GrowthOverlays } from '@/components/growth/GrowthOverlays'
import { ThreadArchiveToast } from '@/components/sidebar/ThreadArchiveToast'
import { AppUpdateDialog } from '@/components/settings/AppUpdateDialog'
import { ReleaseNotesDialog } from '@/components/settings/ReleaseNotesDialog'
import { ReleaseNotesStartupGate } from '@/components/settings/ReleaseNotesStartupGate'
import { TooltipProvider } from '@/components/ui/tooltip'
import { WorkspacePage } from '@/pages/WorkspacePage'
import { useUiShellStore } from '@/state/ui-shell-store'

const SettingsPage = lazy(async () => ({
  default: (await import('@/components/settings/SettingsPage')).SettingsPage
}))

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
  const [settingsVisited, setSettingsVisited] = useState(false)
  if (settingsOpen && !settingsVisited) setSettingsVisited(true)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const toggleSidebar = useUiShellStore((s) => s.toggleSidebar)
  const appearance = useDocumentTheme()
  useRootFileDropGuard()

  useDesktopMenuEvents({
    onOpenSettings: openSettings,
    onToggleSidebar: toggleSidebar,
    onCloseActiveTab: closeWorkspaceLayer
  })

  return (
    <TooltipProvider>
      <DaemonSyncBridge />
      <WelcomeGuide />
      {isScreenSnapGuideSupported() && <ScreenSnapSpotlightDialog />}
      <AppUpdateDialog />
      <ReleaseNotesStartupGate />
      <ReleaseNotesDialog />
      <FileManagerErrorToast />
      <ThreadArchiveToast />
      <GrowthOverlays />
      <div className="h-screen w-screen overflow-hidden bg-sidebar">
        <WooOnboarding>
          <Activity mode={settingsOpen ? 'hidden' : 'visible'}>
            <WorkspacePage />
          </Activity>
        </WooOnboarding>
        {settingsVisited && (
          <Activity mode={settingsOpen ? 'visible' : 'hidden'}>
            <Suspense fallback={null}>
              <SettingsPage appearance={appearance} />
            </Suspense>
          </Activity>
        )}
        <AgentConnectorDialog />
      </div>
    </TooltipProvider>
  )
}
