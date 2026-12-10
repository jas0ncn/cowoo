import { AgentConnectorDialog } from '@/components/agents/AgentConnectorDialog'
import { AgentCreationDialog } from '@/components/agents/AgentCreationDialog'
import { AutomationsWorkspace } from '@/components/automations/AutomationsWorkspace'
import { AppLoadingScreen } from '@/app-shell/AppLoadingScreen'
import { ProjectConnectorDialog } from '@/components/projects/ProjectConnectorDialog'
import { ProjectEditorDialog } from '@/components/projects/ProjectEditorDialog'
import { WorkspaceSidebar } from '@/components/sidebar/WorkspaceSidebar'
import { WorkspaceRightSidebar } from '@/app-shell/WorkspaceRightSidebar'
import { ThreadWorkspace } from '@/components/thread/ThreadWorkspace'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function WorkspacePage() {
  const bootstrapped = useWorkspaceStore((s) => s.bootstrapped)
  const sidebarOpen = useUiShellStore((s) => s.sidebarOpen)
  const workspaceView = useUiShellStore((s) => s.workspaceView)

  if (!bootstrapped) {
    return <AppLoadingScreen />
  }

  return (
    <div className="flex h-full w-full overflow-hidden text-foreground">
      <WorkspaceSidebar open={sidebarOpen} />
      {workspaceView === 'automations' ? <AutomationsWorkspace /> : <ThreadWorkspace />}
      <WorkspaceRightSidebar />
      <ProjectEditorDialog />
      <ProjectConnectorDialog />
      <AgentCreationDialog />
      <AgentConnectorDialog />
    </div>
  )
}
