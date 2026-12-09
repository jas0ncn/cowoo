import { useExternalSessionsStore } from './external-sessions-store'
import { useWorkspaceStore } from './workspace-store'
import type { WorkspaceState } from './workspace-state'
import { sidebarKey } from './right-sidebar-session'

export { parseSidebarScope, type ParsedSidebarScope } from './right-sidebar-session'

function workspaceKey(s: WorkspaceState) {
  return s.pendingDirectAgentId && !s.activeThreadId
    ? JSON.stringify([s.activeProjectId, null, 'direct', s.pendingDirectAgentId])
    : sidebarKey(s.activeProjectId, s.activeThreadId)
}

function externalKey(session: { source: string; sessionId: string } | null) {
  return session && JSON.stringify([null, null, session.source, session.sessionId])
}

export function currentSidebarKey() {
  return (
    externalKey(useExternalSessionsStore.getState().activeExternalSession) ??
    workspaceKey(useWorkspaceStore.getState())
  )
}

export function useSidebarKey() {
  const local = useWorkspaceStore(workspaceKey)
  const external = useExternalSessionsStore((s) => externalKey(s.activeExternalSession))
  return external ?? local
}
