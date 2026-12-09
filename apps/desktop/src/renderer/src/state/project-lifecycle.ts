import type { Project } from '@cowoo/shared'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from './workspace-store'
import { useDirectThreadStatusStore } from './direct-thread-status-store'
import { useUiShellStore } from './ui-shell-store'

export async function changeProjectLifecycle(id: string, action: 'archive' | 'restore' | 'delete') {
  const { daemon } = useWorkspaceStore.getState()
  if (!daemon) throw new Error('Daemon unavailable')
  const path = `/api/projects/${id}`
  const { project } = await daemonFetch<{ project: Project }>(
    daemon,
    action === 'delete' ? path : `${path}/${action}`,
    { method: action === 'delete' ? 'DELETE' : 'POST' }
  )
  if (action === 'restore') {
    useWorkspaceStore.setState((s) => ({
      projects: [project, ...s.projects.filter((p) => p.id !== id)]
    }))
    void useDirectThreadStatusStore.getState().syncFromDaemon(daemon)
    return
  }
  useDirectThreadStatusStore.getState().removeProject(id)
  useUiShellStore.getState().removeSidebarSessions(id)
  useWorkspaceStore.setState((s) => {
    const projects = s.projects.filter((p) => p.id !== id)
    const expandedProjectIds = new Set(s.expandedProjectIds)
    expandedProjectIds.delete(id)
    const expandedThreadListProjectIds = new Set(s.expandedThreadListProjectIds)
    if (action === 'delete') expandedThreadListProjectIds.delete(id)
    const agentsByProject = { ...s.agentsByProject }
    const threadsByProject = { ...s.threadsByProject }
    delete agentsByProject[id]
    delete threadsByProject[id]
    return {
      projects,
      expandedProjectIds,
      expandedThreadListProjectIds,
      agentsByProject,
      threadsByProject,
      ...(s.activeProjectId === id && {
        activeProjectId: null,
        activeThreadId: null,
        pendingDirectAgentId: null
      })
    }
  })
}
