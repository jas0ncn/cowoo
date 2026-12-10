import type {
  AgentAssetRevision,
  AgentGrowthEvent,
  DaemonRuntimeInfo,
  DistillThreadInput,
  GrowthSettings,
  ProjectDomainMapFreshness,
  ProjectDomainMapResponse,
  RevertGrowthEventInput,
  RevertGrowthEventResult,
  SystemAgentSession,
  UpdateGrowthSettingsInput,
  UpdateProjectDomainMapInput
} from '@cowoo/shared'
import { DaemonRequestError, daemonFetch } from '@/lib/daemon-client'
import { buildGrowthQuery } from './daemon-growth-skills-client'

export * from './daemon-growth-skills-client'

export interface DistillThreadResult {
  readonly ok?: boolean
  readonly skipped?: boolean
  readonly sessionId?: string
  readonly event?: AgentGrowthEvent | null
}

export interface ListGrowthEventsQuery {
  readonly agentId?: string
  readonly projectId?: string
  readonly limit?: number
  readonly offset?: number
}

export interface ListGrowthEventsResult {
  readonly events: AgentGrowthEvent[]
  readonly unreadCount: number
}

export interface ListSystemAgentSessionsQuery {
  readonly agentId?: string
  readonly limit?: number
  readonly offset?: number
}

export function getProjectDomainMap(
  daemon: DaemonRuntimeInfo,
  projectId: string
): Promise<ProjectDomainMapResponse> {
  return daemonFetch<ProjectDomainMapResponse>(
    daemon,
    `/api/projects/${encodeURIComponent(projectId)}/domain-map`
  )
}

export function saveProjectDomainMap(
  daemon: DaemonRuntimeInfo,
  projectId: string,
  input: UpdateProjectDomainMapInput
): Promise<ProjectDomainMapResponse> {
  return daemonFetch<ProjectDomainMapResponse>(
    daemon,
    `/api/projects/${encodeURIComponent(projectId)}/domain-map`,
    { method: 'PUT', body: JSON.stringify(input) }
  )
}

export async function checkProjectDomainMapFreshness(
  daemon: DaemonRuntimeInfo,
  projectId: string
): Promise<ProjectDomainMapFreshness> {
  const res = await daemonFetch<
    ProjectDomainMapFreshness | { freshness: ProjectDomainMapFreshness }
  >(daemon, `/api/projects/${encodeURIComponent(projectId)}/domain-map/check-freshness`, {
    method: 'POST'
  })
  return 'freshness' in res ? res.freshness : res
}

export function distillThread(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  input: DistillThreadInput = {}
): Promise<DistillThreadResult> {
  return daemonFetch<DistillThreadResult>(
    daemon,
    `/api/threads/${encodeURIComponent(threadId)}/distill`,
    { method: 'POST', body: JSON.stringify(input) }
  )
}

export async function listGrowthEvents(
  daemon: DaemonRuntimeInfo,
  query: ListGrowthEventsQuery = {}
): Promise<ListGrowthEventsResult> {
  const qs = buildGrowthQuery({
    agentId: query.agentId,
    projectId: query.projectId,
    limit: query.limit,
    offset: query.offset
  })
  const res = await daemonFetch<
    AgentGrowthEvent[] | { events: AgentGrowthEvent[]; unreadCount?: number }
  >(daemon, `/api/growth-events${qs}`)
  const events = Array.isArray(res) ? res : res.events
  const unreadCount =
    !Array.isArray(res) && typeof res.unreadCount === 'number'
      ? res.unreadCount
      : events.filter((event) => event.readAt === null).length
  return { events, unreadCount }
}

export async function getGrowthEventRevisions(
  daemon: DaemonRuntimeInfo,
  eventId: string
): Promise<AgentAssetRevision[]> {
  const res = await daemonFetch<AgentAssetRevision[] | { revisions: AgentAssetRevision[] }>(
    daemon,
    `/api/growth-events/${encodeURIComponent(eventId)}/revisions`
  )
  return Array.isArray(res) ? res : res.revisions
}

export async function markGrowthEventRead(
  daemon: DaemonRuntimeInfo,
  eventId: string
): Promise<AgentGrowthEvent | null> {
  const res = await daemonFetch<{ event?: AgentGrowthEvent; ok?: boolean }>(
    daemon,
    `/api/growth-events/${encodeURIComponent(eventId)}/read`,
    { method: 'POST' }
  )
  return res.event ?? null
}

export function markAllGrowthEventsRead(
  daemon: DaemonRuntimeInfo
): Promise<{ ok?: boolean; updatedCount?: number }> {
  return daemonFetch<{ ok?: boolean; updatedCount?: number }>(
    daemon,
    '/api/growth-events/read-all',
    { method: 'POST' }
  )
}

export async function revertGrowthEvent(
  daemon: DaemonRuntimeInfo,
  eventId: string,
  input: RevertGrowthEventInput = {}
): Promise<RevertGrowthEventResult> {
  try {
    return await daemonFetch<RevertGrowthEventResult>(
      daemon,
      `/api/growth-events/${encodeURIComponent(eventId)}/revert`,
      { method: 'POST', body: JSON.stringify(input) }
    )
  } catch (error) {
    if (error instanceof DaemonRequestError && error.status === 409) {
      const detail = error.message.replace(/^Daemon 409:\s*/, '')
      const parsed = JSON.parse(detail) as Partial<RevertGrowthEventResult>
      if (parsed.status === 'conflict' || parsed.status === 'already_reverted') {
        return parsed as RevertGrowthEventResult
      }
    }
    throw error
  }
}

export async function getGrowthSettings(daemon: DaemonRuntimeInfo): Promise<GrowthSettings> {
  const res = await daemonFetch<GrowthSettings | { settings: GrowthSettings }>(
    daemon,
    '/api/settings/growth'
  )
  return 'settings' in res ? res.settings : res
}

export async function updateGrowthSettings(
  daemon: DaemonRuntimeInfo,
  input: UpdateGrowthSettingsInput
): Promise<GrowthSettings> {
  const res = await daemonFetch<GrowthSettings | { settings: GrowthSettings }>(
    daemon,
    '/api/settings/growth',
    { method: 'PUT', body: JSON.stringify(input) }
  )
  return 'settings' in res ? res.settings : res
}

export async function listSystemAgentSessions(
  daemon: DaemonRuntimeInfo,
  query: ListSystemAgentSessionsQuery = {}
): Promise<SystemAgentSession[]> {
  const qs = buildGrowthQuery({
    agentId: query.agentId,
    limit: query.limit,
    offset: query.offset
  })
  const res = await daemonFetch<SystemAgentSession[] | { sessions: SystemAgentSession[] }>(
    daemon,
    `/api/system-sessions${qs}`
  )
  return Array.isArray(res) ? res : res.sessions
}
