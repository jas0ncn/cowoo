import { WOO_THREAD_ID } from '@cowoo/shared'
import { WooWorkspace } from '@/components/woo/WooWorkspace'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { AgentCreationDialog } from '@/components/agents/AgentCreationDialog'
import { AppLoadingScreen } from '@/app-shell/AppLoadingScreen'
import { ProjectConnectorDialog } from '@/components/projects/ProjectConnectorDialog'
import { ProjectEditorDialog } from '@/components/projects/ProjectEditorDialog'
import { AppStatusBar } from '@/components/status-bar/AppStatusBar'
import { WorkspaceSidebar } from '@/components/sidebar/WorkspaceSidebar'
import { WorkspaceRightSidebar } from '@/app-shell/WorkspaceRightSidebar'
import { ThreadWorkspace } from '@/components/thread/ThreadWorkspace'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function WorkspacePage() {
  const bootstrapped = useWorkspaceStore((s) => s.bootstrapped)
  const sidebarOpen = useUiShellStore((s) => s.sidebarOpen)
  const wooSelected = useWorkspaceStore((s) => s.activeThreadId === WOO_THREAD_ID)
  const externalSelected = useExternalSessionsStore((s) => Boolean(s.activeExternalSession))
  const showWoo = wooSelected && !externalSelected

  if (!bootstrapped) {
    return <AppLoadingScreen />
  }

  return (
    <div className="flex h-full w-full text-foreground">
      <WorkspaceSidebar open={sidebarOpen} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="@container/desk relative flex min-h-0 flex-1">
          {showWoo ? (
            <WooWorkspace />
          ) : (
            <>
              <ThreadWorkspace />
              <WorkspaceRightSidebar />
            </>
          )}
        </div>
        <AppStatusBar />
      </div>
      <ProjectEditorDialog />
      <ProjectConnectorDialog />
      <AgentCreationDialog />
    </div>
  )
}
