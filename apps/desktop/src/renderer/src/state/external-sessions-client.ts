import type {
  DaemonRuntimeInfo,
  ExternalSessionAccessPolicy,
  ExternalSessionGroupKey,
  ExternalSessionGroupSessionsResponse,
  ExternalSessionsGroupedResponse,
  ExternalSessionSettingsResponse,
  ExternalSessionsListResponse,
  ExternalSessionSourceKind,
  SessionTranscriptPage,
  UpdateExternalSessionSettingsInput
} from '@cowoo/shared'
import { daemonFetch } from '@/lib/daemon-client'

export {
  readBoolFlag,
  writeBoolFlag,
  readBoolRecord,
  writeBoolRecord
} from './external-sessions-prefs'

export interface ActiveExternalSession {
  readonly source: ExternalSessionSourceKind
  readonly sessionId: string
  readonly title: string
}

export type ExternalSessionFilter = 'all' | ExternalSessionGroupKey

export function mergeExternalSessionsPage(
  current: ExternalSessionsListResponse,
  incoming: ExternalSessionsListResponse
): ExternalSessionsListResponse {
  const seen = new Set(current.sessions.map((item) => item.sessionKey))
  const sessions = [
    ...current.sessions,
    ...incoming.sessions.filter((item) => !seen.has(item.sessionKey))
  ]
  return {
    ...current,
    total: incoming.total,
    hasMore: incoming.hasMore,
    sessions
  }
}

export function mergeGroupedExternalSessionsPage(
  current: ExternalSessionsGroupedResponse,
  incoming: ExternalSessionsGroupedResponse
): ExternalSessionsGroupedResponse {
  const seen = new Set(current.groups.map((group) => group.id))
  const groups = [
    ...current.groups,
    ...incoming.groups.filter((group) => !seen.has(group.id))
  ]
  return {
    ...incoming,
    groups,
    ungrouped: incoming.ungrouped ?? current.ungrouped,
    availableSourceGroups:
      incoming.availableSourceGroups.length > 0
        ? incoming.availableSourceGroups
        : current.availableSourceGroups
  }
}

export function replaceGroupSessionsInGroupedResponse(
  current: ExternalSessionsGroupedResponse,
  payload: ExternalSessionGroupSessionsResponse
): ExternalSessionsGroupedResponse {
  const patch = {
    sessions: payload.sessions,
    total: payload.total,
    hasMore: payload.hasMore
  }
  if (current.ungrouped?.id === payload.groupId) {
    return { ...current, ungrouped: { ...current.ungrouped, ...patch } }
  }
  return {
    ...current,
    groups: current.groups.map((group) =>
      group.id === payload.groupId ? { ...group, ...patch } : group
    )
  }
}

export function fetchExternalSessions(
  daemon: DaemonRuntimeInfo,
  options: {
    group?: ExternalSessionGroupKey
    query?: string
    limit?: number
    offset?: number
    refresh?: boolean
    projectOrder?: string
  }
) {
  const params = new URLSearchParams({ limit: String(options.limit ?? 20) })
  if (options.group) params.set('group', options.group)
  if (options.query?.trim()) params.set('q', options.query.trim())
  if (options.offset) params.set('offset', String(options.offset))
  if (options.refresh) params.set('refresh', '1')
  if (options.projectOrder) params.set('projectOrder', options.projectOrder)
  return daemonFetch<ExternalSessionsListResponse>(daemon, `/api/sessions/external?${params}`)
}

export function fetchGroupedExternalSessions(
  daemon: DaemonRuntimeInfo,
  options: {
    group?: ExternalSessionGroupKey
    query?: string
    groupLimit?: number
    groupOffset?: number
    sessionsPerGroup?: number
    expandGroupId?: readonly string[]
    activeSessionKey?: string
    projectOrder?: string
    refresh?: boolean
  }
) {
  const params = new URLSearchParams()
  if (options.group) params.set('group', options.group)
  if (options.query?.trim()) params.set('q', options.query.trim())
  if (options.groupLimit !== undefined) params.set('groupLimit', String(options.groupLimit))
  if (options.groupOffset) params.set('groupOffset', String(options.groupOffset))
  if (options.sessionsPerGroup !== undefined) {
    params.set('sessionsPerGroup', String(options.sessionsPerGroup))
  }
  for (const id of options.expandGroupId ?? []) params.append('expandGroupId', id)
  if (options.activeSessionKey) params.set('activeSessionKey', options.activeSessionKey)
  if (options.projectOrder) params.set('projectOrder', options.projectOrder)
  if (options.refresh) params.set('refresh', '1')
  const query = params.toString()
  return daemonFetch<ExternalSessionsGroupedResponse>(
    daemon,
    `/api/sessions/external/grouped${query ? `?${query}` : ''}`
  )
}

export function fetchExternalGroupSessions(
  daemon: DaemonRuntimeInfo,
  options: {
    groupId: string
    group?: ExternalSessionGroupKey
    query?: string
    limit?: number
    offset?: number
    projectOrder?: string
  }
) {
  const params = new URLSearchParams({ groupId: options.groupId })
  if (options.group) params.set('group', options.group)
  if (options.query?.trim()) params.set('q', options.query.trim())
  if (options.limit !== undefined) params.set('limit', String(options.limit))
  if (options.offset) params.set('offset', String(options.offset))
  if (options.projectOrder) params.set('projectOrder', options.projectOrder)
  return daemonFetch<ExternalSessionGroupSessionsResponse>(
    daemon,
    `/api/sessions/external/group-sessions?${params}`
  )
}

export function fetchExternalTranscript(
  daemon: DaemonRuntimeInfo,
  source: ExternalSessionSourceKind,
  sessionId: string,
  options: { beforeTurn?: number; limit?: number } = {}
) {
  const params = new URLSearchParams({ limit: String(options.limit ?? 30) })
  if (options.beforeTurn !== undefined) params.set('beforeTurn', String(options.beforeTurn))
  return daemonFetch<SessionTranscriptPage>(
    daemon,
    `/api/sessions/${encodeURIComponent(source)}/${encodeURIComponent(sessionId)}?${params}`
  )
}

export function setExternalSessionWatch(
  daemon: DaemonRuntimeInfo,
  source: ExternalSessionSourceKind,
  sessionId: string,
  active: boolean
): void {
  void daemonFetch(
    daemon,
    `/api/sessions/${encodeURIComponent(source)}/${encodeURIComponent(sessionId)}/watch`,
    { method: active ? 'POST' : 'DELETE' }
  ).catch(() => undefined)
}

let settingsRequest: Promise<unknown> = Promise.resolve()

export function enqueueExternalSessionSettingsRequest<T>(request: () => Promise<T>) {
  const next = settingsRequest.then(request, request)
  settingsRequest = next
  return next
}

export function fetchExternalSessionSettings(daemon: DaemonRuntimeInfo) {
  return daemonFetch<ExternalSessionSettingsResponse>(daemon, '/api/settings/external-sessions')
}

export function patchExternalSessionSettings(
  daemon: DaemonRuntimeInfo,
  patch: UpdateExternalSessionSettingsInput
) {
  const path = patch.enabledGroups
    ? '/api/settings/external-sessions'
    : '/api/settings/external-sessions?includeSources=false'
  return daemonFetch<
    Pick<ExternalSessionSettingsResponse, 'settings'> &
      Partial<Pick<ExternalSessionSettingsResponse, 'sources'>>
  >(daemon, path, {
    method: 'PATCH',
    body: JSON.stringify(patch)
  })
}

export type { ExternalSessionAccessPolicy }
