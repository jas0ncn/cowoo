import type { DaemonRuntimeInfo, DaemonWsEvent } from '@cowoo/shared'
import { triggerLeadLearn } from '@/components/growth/growth-helpers'
import { getProjectDomainMap, listGrowthEvents } from '@/services/daemon-growth-client'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function refreshDomainMapViaLearn(projectId: string): void {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) return
  if (useUiShellStore.getState().settingsOpen) {
    useUiShellStore.getState().closeSettings()
  }
  void triggerLeadLearn(daemon, projectId)
}

export async function hydrateProjectFreshness(
  daemon: DaemonRuntimeInfo,
  projectId: string
): Promise<void> {
  const response = await getProjectDomainMap(daemon, projectId)
  if (response.freshness) {
    useGrowthEventsStore.getState().setProjectFreshness(projectId, response.freshness)
  }
}

export async function hydrateGrowthEvents(daemon: DaemonRuntimeInfo): Promise<void> {
  try {
    const { events, unreadCount } = await listGrowthEvents(daemon)
    useGrowthEventsStore.getState().hydrate(events, unreadCount)
  } catch {
    // Non-fatal: growth events will sync on reconnect or subsequent WS updates.
  }
}

export function applyGrowthDaemonEvent(
  event: DaemonWsEvent,
  daemon: DaemonRuntimeInfo | null
): boolean {
  if (event.kind === 'daemon_ready') {
    if (daemon) {
      void hydrateGrowthEvents(daemon)
      const projectId = useWorkspaceStore.getState().activeProjectId
      if (projectId) void hydrateProjectFreshness(daemon, projectId).catch(() => undefined)
    }
    return false
  }
  if (event.kind === 'agent_growth_event_created') {
    useGrowthEventsStore.getState().pushEvent(event.event)
    return true
  }
  if (event.kind === 'agent_growth_event_updated') {
    useGrowthEventsStore.getState().updateEvent(event.event)
    return true
  }
  if (event.kind === 'project_freshness_updated') {
    useGrowthEventsStore.getState().setProjectFreshness(event.projectId, event.freshness)
    return true
  }
  return false
}
