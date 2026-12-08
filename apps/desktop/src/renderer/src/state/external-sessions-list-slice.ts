import type {
  DaemonRuntimeInfo,
  ExternalSessionGroupKey,
  ExternalSessionsGroupedResponse,
  ExternalSessionsListResponse,
  ExternalSessionViewMode
} from '@cowoo/shared'
import type { StateCreator } from 'zustand'
import type { ActiveExternalSession, ExternalSessionFilter } from './external-sessions-client'
import {
  createExternalSessionsListLoaders,
  readWorkspaceProjectOrder,
  resetExternalListRequestStateForTests
} from './external-sessions-list-loaders'
import {
  readPersistedGroupExpanded,
  readViewMode,
  resolveGroupExpanded,
  seedDefaultGroupExpanded,
  writePersistedGroupExpanded,
  writeViewMode
} from './external-sessions-prefs'

export { readWorkspaceProjectOrder, resetExternalListRequestStateForTests }

export interface ExternalSessionsListSlice {
  viewMode: ExternalSessionViewMode
  groupedSessions: ExternalSessionsGroupedResponse | null
  externalSessions: ExternalSessionsListResponse | null
  externalLoading: boolean
  externalRefreshing: boolean
  loadingMoreGroups: boolean
  loadingGroupIds: ReadonlySet<string>
  persistedGroupExpanded: Record<string, boolean> | null
  searchGroupOverrides: Record<string, boolean>
  expandedAllGroupIds: ReadonlySet<string>
  searchExpandedAllGroupIds: ReadonlySet<string>
  externalQuery: string
  selectedGroup: ExternalSessionFilter
  availableGroups: readonly ExternalSessionGroupKey[]
  setSelectedGroup(group: ExternalSessionFilter): void
  setExternalQuery(query: string): void
  setViewMode(mode: ExternalSessionViewMode): void
  loadExternalSessions(
    daemon: DaemonRuntimeInfo,
    options?: {
      readonly group?: ExternalSessionFilter
      readonly query?: string
      readonly refresh?: boolean
      readonly reuse?: boolean
      readonly silent?: boolean
    }
  ): Promise<void>
  loadMoreExternalSessions(daemon: DaemonRuntimeInfo): Promise<void>
  loadMoreProjectGroups(daemon: DaemonRuntimeInfo): Promise<void>
  toggleProjectGroup(groupId: string, groupIndex: number): void
  expandGroupAllSessions(daemon: DaemonRuntimeInfo, groupId: string): Promise<void>
  collapseGroupAllSessions(groupId: string): void
  resetExternalFilters(): void
  ensureActiveGroupExpanded(groupId: string): void
}

type HostStore = ExternalSessionsListSlice & {
  activeExternalSession: ActiveExternalSession | null
}

function seedOrClonePersisted(state: ExternalSessionsListSlice): Record<string, boolean> {
  if (state.persistedGroupExpanded) return { ...state.persistedGroupExpanded }
  return seedDefaultGroupExpanded(
    state.groupedSessions?.groups.map((g) => g.id) ?? [],
    state.groupedSessions?.ungrouped != null
  )
}

export const createExternalSessionsListSlice: StateCreator<
  HostStore,
  [],
  [],
  ExternalSessionsListSlice
> = (set, get) => {
  const loaders = createExternalSessionsListLoaders(set, get)
  return {
    viewMode: readViewMode(),
    groupedSessions: null,
    externalSessions: null,
    externalLoading: false,
    externalRefreshing: false,
    loadingMoreGroups: false,
    loadingGroupIds: new Set(),
    persistedGroupExpanded: readPersistedGroupExpanded(),
    searchGroupOverrides: {},
    expandedAllGroupIds: new Set(),
    searchExpandedAllGroupIds: new Set(),
    externalQuery: '',
    selectedGroup: 'all',
    availableGroups: [],
    ...loaders,

    setSelectedGroup: (selectedGroup) => set({ selectedGroup }),
    setExternalQuery: (externalQuery) => {
      const clearing = !externalQuery.trim() && get().externalQuery.trim()
      set({
        externalQuery,
        ...(clearing ? { searchGroupOverrides: {}, searchExpandedAllGroupIds: new Set() } : {})
      })
    },
    setViewMode: (viewMode) => {
      writeViewMode(viewMode)
      set({ viewMode })
    },

    toggleProjectGroup(groupId, groupIndex) {
      const state = get()
      const searching = state.externalQuery.trim().length > 0
      const expanded = resolveGroupExpanded({
        groupId,
        groupIndex,
        regularGroupCount: state.groupedSessions?.groups.length ?? 0,
        hasUngrouped: state.groupedSessions?.ungrouped != null,
        isSearching: searching,
        persisted: state.persistedGroupExpanded,
        searchOverrides: state.searchGroupOverrides
      })
      if (searching) {
        set({ searchGroupOverrides: { ...state.searchGroupOverrides, [groupId]: !expanded } })
        return
      }
    const next = { ...seedOrClonePersisted(state), [groupId]: !expanded }
    writePersistedGroupExpanded(next, groupId)
    set({ persistedGroupExpanded: next })
  },

    collapseGroupAllSessions(groupId) {
      const searching = get().externalQuery.trim().length > 0
      const next = new Set(
        searching ? get().searchExpandedAllGroupIds : get().expandedAllGroupIds
      )
      next.delete(groupId)
      set(searching ? { searchExpandedAllGroupIds: next } : { expandedAllGroupIds: next })
    },

    resetExternalFilters() {
      set({
        externalQuery: '',
        selectedGroup: 'all',
        searchGroupOverrides: {},
        searchExpandedAllGroupIds: new Set()
      })
    },

    ensureActiveGroupExpanded(groupId) {
      const state = get()
      if (state.externalQuery.trim()) {
        if (state.searchGroupOverrides[groupId] === false) {
          set({ searchGroupOverrides: { ...state.searchGroupOverrides, [groupId]: true } })
        }
        return
      }
      const index = state.groupedSessions?.groups.findIndex((g) => g.id === groupId) ?? -1
      if (
        resolveGroupExpanded({
          groupId,
          groupIndex: index,
          regularGroupCount: state.groupedSessions?.groups.length ?? 0,
          hasUngrouped: state.groupedSessions?.ungrouped != null,
          isSearching: false,
          persisted: state.persistedGroupExpanded,
          searchOverrides: state.searchGroupOverrides
        })
      )
        return
    const next = { ...seedOrClonePersisted(state), [groupId]: true }
    writePersistedGroupExpanded(next, groupId)
    set({ persistedGroupExpanded: next })
  }
}
}
