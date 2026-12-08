import type { DaemonRuntimeInfo, ExternalSessionGroupKey } from '@cowoo/shared'
import {
  fetchExternalGroupSessions,
  fetchExternalSessions,
  fetchGroupedExternalSessions,
  mergeExternalSessionsPage,
  mergeGroupedExternalSessionsPage,
  replaceGroupSessionsInGroupedResponse,
  type ActiveExternalSession,
  type ExternalSessionFilter
} from './external-sessions-client'
import type { ExternalSessionsListSlice } from './external-sessions-list-slice'
import { useWorkspaceStore } from './workspace-store'

const PAGE_SIZE = 30
const LIST_FRESH_MS = 10_000
const GROUP_PAGE = 20

let listRequestSeq = 0
let listRequest = { key: '', freshUntil: 0 }

export function readWorkspaceProjectOrder(): string | undefined {
  const projects = useWorkspaceStore.getState().projects
  return projects.length ? projects.map((p) => p.id).join(',') : undefined
}

type Host = ExternalSessionsListSlice & {
  activeExternalSession: ActiveExternalSession | null
}
type SetFn = (partial: Partial<Host> | ((state: Host) => Partial<Host>)) => void
type GetFn = () => Host

export function createExternalSessionsListLoaders(set: SetFn, get: GetFn) {
  return {
    async loadExternalSessions(
      daemon: DaemonRuntimeInfo,
      options: {
        readonly group?: ExternalSessionFilter
        readonly query?: string
        readonly refresh?: boolean
        readonly reuse?: boolean
        readonly silent?: boolean
      } = {}
    ) {
      const filter = options.group ?? get().selectedGroup
      const query = options.query ?? get().externalQuery
      const viewMode = get().viewMode
      const key = JSON.stringify([
        daemon.pid,
        daemon.startedAt,
        daemon.port,
        viewMode,
        filter,
        query
      ])
      if (
        options.reuse &&
        key === listRequest.key &&
        (get().externalLoading || listRequest.freshUntil > Date.now())
      )
        return
      const seq = ++listRequestSeq
      listRequest = { key, freshUntil: 0 }
      const hasCache =
        viewMode === 'by_project' ? get().groupedSessions != null : get().externalSessions != null
      set({
        externalLoading: !options.silent && !hasCache,
        externalRefreshing: Boolean(options.silent || hasCache)
      })
      const projectOrder = readWorkspaceProjectOrder()
      const group = filter === 'all' ? undefined : filter
      try {
        if (viewMode === 'by_project') {
          await loadGrouped(set, get, seq, daemon, group, query, projectOrder, options.refresh)
          return
        }
        const data = await fetchExternalSessions(daemon, {
          group,
          query,
          limit: PAGE_SIZE,
          refresh: options.refresh,
          projectOrder
        })
        if (seq !== listRequestSeq) return
        if (data.sessions.length) listRequest.freshUntil = Date.now() + LIST_FRESH_MS
        const responseGroups = data.groups.map((g) => g.group)
        const prev = get().availableGroups
        const updateGroups =
          (filter === 'all' && !query.trim()) || (prev.length === 0 && responseGroups.length > 0)
        set({
          externalSessions: data,
          externalLoading: false,
          externalRefreshing: false,
          ...(updateGroups ? { availableGroups: responseGroups } : {})
        })
      } catch {
        if (seq === listRequestSeq) set({ externalLoading: false, externalRefreshing: false })
      }
    },

    async loadMoreExternalSessions(daemon: DaemonRuntimeInfo) {
      const current = get().externalSessions
      if (!current?.hasMore) return
      const seq = listRequestSeq
      const filter = get().selectedGroup
      try {
        const data = await fetchExternalSessions(daemon, {
          group: filter === 'all' ? undefined : filter,
          query: get().externalQuery,
          limit: PAGE_SIZE,
          offset: current.sessions.length,
          projectOrder: readWorkspaceProjectOrder()
        })
        if (seq !== listRequestSeq) return
        const latest = get().externalSessions
        if (latest) set({ externalSessions: mergeExternalSessionsPage(latest, data) })
      } catch {
        // Ignore pagination errors.
      }
    },

    async loadMoreProjectGroups(daemon: DaemonRuntimeInfo) {
      const current = get().groupedSessions
      if (!current?.hasMoreGroups || get().loadingMoreGroups) return
      const seq = listRequestSeq
      set({ loadingMoreGroups: true })
      try {
        const filter = get().selectedGroup
        const data = await fetchGroupedExternalSessions(daemon, {
          group: filter === 'all' ? undefined : filter,
          query: get().externalQuery,
          groupLimit: GROUP_PAGE,
          groupOffset: current.groups.length,
          projectOrder: readWorkspaceProjectOrder()
        })
        if (seq !== listRequestSeq) return
        const latest = get().groupedSessions
        set({
          loadingMoreGroups: false,
          ...(latest
            ? { groupedSessions: mergeGroupedExternalSessionsPage(latest, data) }
            : {})
        })
      } catch {
        if (seq === listRequestSeq) set({ loadingMoreGroups: false })
      }
    },

    async expandGroupAllSessions(daemon: DaemonRuntimeInfo, groupId: string) {
      const searching = get().externalQuery.trim().length > 0
      const next = new Set(
        searching ? get().searchExpandedAllGroupIds : get().expandedAllGroupIds
      )
      next.add(groupId)
      set(searching ? { searchExpandedAllGroupIds: next } : { expandedAllGroupIds: next })
      const grouped = get().groupedSessions
      const target =
        grouped?.groups.find((g) => g.id === groupId) ??
        (grouped?.ungrouped?.id === groupId ? grouped.ungrouped : null)
      if (!target?.hasMore) return
      const seq = listRequestSeq
      set({ loadingGroupIds: new Set([...get().loadingGroupIds, groupId]) })
      try {
        const filter = get().selectedGroup
        const data = await fetchExternalGroupSessions(daemon, {
          groupId,
          group: filter === 'all' ? undefined : filter,
          query: get().externalQuery,
          projectOrder: readWorkspaceProjectOrder()
        })
        if (seq !== listRequestSeq) return
        const latest = get().groupedSessions
        const loading = new Set(get().loadingGroupIds)
        loading.delete(groupId)
        set({
          loadingGroupIds: loading,
          ...(latest
            ? { groupedSessions: replaceGroupSessionsInGroupedResponse(latest, data) }
            : {})
        })
      } catch {
        if (seq !== listRequestSeq) return
        const loading = new Set(get().loadingGroupIds)
        loading.delete(groupId)
        set({ loadingGroupIds: loading })
      }
    }
  }
}

async function loadGrouped(
  set: SetFn,
  get: GetFn,
  seq: number,
  daemon: DaemonRuntimeInfo,
  group: ExternalSessionGroupKey | undefined,
  query: string,
  projectOrder: string | undefined,
  refresh?: boolean
) {
  const current = get().groupedSessions
  const expand =
    query.trim().length > 0 ? get().searchExpandedAllGroupIds : get().expandedAllGroupIds
  const active = get().activeExternalSession
  const data = await fetchGroupedExternalSessions(daemon, {
    group,
    query,
    groupLimit: Math.min(100, Math.max(GROUP_PAGE, current?.groups.length ?? 0)),
    expandGroupId: [...expand],
    activeSessionKey: active ? `${active.source}:${active.sessionId}` : undefined,
    projectOrder,
    refresh
  })
  if (seq !== listRequestSeq) return
  if (data.groups.length || data.ungrouped) listRequest.freshUntil = Date.now() + LIST_FRESH_MS
  set({
    groupedSessions: data,
    externalLoading: false,
    externalRefreshing: false,
    availableGroups: data.availableSourceGroups
  })
}

export function resetExternalListRequestStateForTests(): void {
  listRequestSeq = 0
  listRequest = { key: '', freshUntil: 0 }
}
