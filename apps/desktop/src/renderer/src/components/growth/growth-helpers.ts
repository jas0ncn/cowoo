import type {
  Agent,
  AgentGrowthEventKind,
  DaemonRuntimeInfo,
  Project,
  ProjectDomainMapFreshness
} from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function findAgentById(
  agentsByProject: Record<string, readonly Agent[]>,
  agentId: string
): Agent | null {
  for (const agents of Object.values(agentsByProject)) {
    const match = agents.find((agent) => agent.id === agentId)
    if (match) return match
  }
  return null
}

export function findLeadAgent(
  agentsByProject: Record<string, readonly Agent[]>,
  projects: readonly Project[],
  projectId: string
): Agent | null {
  const project = projects.find((item) => item.id === projectId)
  const agents = agentsByProject[projectId] ?? []
  if (project?.managerAgentId) {
    const manager = agents.find((agent) => agent.id === project.managerAgentId)
    if (manager) return manager
  }
  return agents.find((agent) => agent.scope === 'builtin') ?? agents[0] ?? null
}

export async function triggerLeadLearn(
  daemon: DaemonRuntimeInfo,
  projectId: string
): Promise<boolean> {
  const workspace = useWorkspaceStore.getState()
  const lead = findLeadAgent(workspace.agentsByProject, workspace.projects, projectId)
  if (!lead) return false
  const thread = await workspace.ensureDirectThread(projectId, lead.id)
  workspace.selectThread(projectId, thread.id)
  await useThreadMessagesStore
    .getState()
    .sendMessage(daemon, thread.id, lead.id, '/learn Refresh DOMAIN_MAP.md')
  return true
}

export function isDomainMapStale(freshness: ProjectDomainMapFreshness | null | undefined): boolean {
  if (!freshness) return false
  return freshness.isStale ?? (freshness.totalPaths >= 3 && freshness.staleRatio >= 0.3)
}

export function growthKindBadgeVariant(
  kind: AgentGrowthEventKind
): 'brand' | 'ready' | 'attention' | 'neutral' {
  switch (kind) {
    case 'distilled':
      return 'brand'
    case 'hot_path_update':
      return 'ready'
    case 'freshness_stale':
      return 'attention'
    case 'memory_gc':
    case 'reverted':
      return 'neutral'
  }
}

export function formatRelativeGrowthTime(timestamp: number, t: TFunction): string {
  const diffMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))
  if (diffMinutes < 1) return t('growth.timeJustNow', 'Just now')
  if (diffMinutes < 60)
    return t('growth.timeMinutesAgo', { count: diffMinutes, defaultValue: '{{count}}m ago' })
  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24)
    return t('growth.timeHoursAgo', { count: diffHours, defaultValue: '{{count}}h ago' })
  const diffDays = Math.floor(diffHours / 24)
  return t('growth.timeDaysAgo', { count: diffDays, defaultValue: '{{count}}d ago' })
}
