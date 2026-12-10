import { useCallback } from 'react'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { useUiShellStore } from '@/state/ui-shell-store'
import { toolTabId, type WorkspaceAgentTab } from '@/state/workspace-tool-tabs'
import { AgentProfileForm } from './AgentProfileForm'

export function AgentProfileTab({ tab, scope }: { tab: WorkspaceAgentTab; scope: string }) {
  const id = toolTabId(tab)
  const close = useLatestCallback(() => useUiShellStore.getState().closeTool(id, scope))
  const onBusyChange = useCallback(
    (busy: boolean) => useUiShellStore.getState().setAgentTabBusy(id, scope, busy),
    [id, scope]
  )
  const onDirtyChange = useCallback(
    (dirty: boolean) => useUiShellStore.getState().setAgentTabDirty(id, scope, dirty),
    [id, scope]
  )
  return (
    <AgentProfileForm
      projectId={tab.projectId}
      agentId={tab.agentId}
      close={close}
      onBusyChange={onBusyChange}
      onDirtyChange={onDirtyChange}
    />
  )
}
