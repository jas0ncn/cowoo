import type {
  Agent,
  DaemonRuntimeInfo,
  DirectThreadSummariesResponse,
  DirectThreadSummary,
  Message,
  Thread,
  ThreadStatus
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import {
  countGroupLoading,
  countGroupUnread,
  countUnreadCompletions,
  directStatusKey,
  EMPTY_DIRECT_ENTRIES,
  formatUnreadCount,
  mergeDirectCompletions,
  rebuildEntriesByProject,
  reduceHydrateSummaries,
  reduceRegisterDirectThreads,
  reduceRemoveAgent,
  resolveDirectBubbleMode,
  type DirectBubbleMode,
  type DirectThreadEntry,
  type DirectThreadStatusData
} from './direct-thread-status-reducer'
import {
  getMinReadWatermark,
  isThreadActivelyViewedAndFocused,
  markThreadReadUpTo,
  readWatermark,
  useReadThrough,
  useThreadReadWatermark
} from './thread-read-state'

export {
  countGroupLoading,
  countGroupUnread,
  countUnreadCompletions,
  directStatusKey,
  EMPTY_DIRECT_ENTRIES,
  formatUnreadCount,
  resolveDirectBubbleMode
}
export type { DirectBubbleMode, DirectThreadEntry }

interface DirectThreadStatusState extends DirectThreadStatusData {
  hydrateSummaries(summaries: readonly DirectThreadSummary[]): void
  syncFromDaemon(daemon: DaemonRuntimeInfo): Promise<void>
  registerDirectThreads(threads: readonly Thread[]): void
  applyThreadStatusChanged(
    threadId: string,
    status: ThreadStatus,
    projectId?: string,
    directAgentId?: string
  ): void
  recordDirectMessageUpdate(message: Message): void
  removeProject(projectId: string): void
  removeAgent(agentId: string): void
  handleAgentUpdated(agent: Agent, daemon: DaemonRuntimeInfo | null): void
}

export const useDirectThreadStatusStore = create<DirectThreadStatusState>((set, get) => ({
  byKey: {},
  keyByThreadId: {},
  entriesByProject: {},

  hydrateSummaries(summaries) {
    set((state) => reduceHydrateSummaries(state, summaries))
  },

  async syncFromDaemon(daemon) {
    try {
      const since = getMinReadWatermark()
      const res = await daemonFetch<DirectThreadSummariesResponse>(
        daemon,
        `/api/direct-threads/summary?since=${since}`
      )
      get().hydrateSummaries(res.summaries)
    } catch {
      // Non-fatal; live WS events or next reconnect will reconcile status.
    }
  },

  registerDirectThreads(threads) {
    set((state) => reduceRegisterDirectThreads(state, threads))
  },

  applyThreadStatusChanged(threadId, status, projectId, directAgentId) {
    set((state) => {
      const key =
        projectId && directAgentId
          ? directStatusKey(projectId, directAgentId)
          : state.keyByThreadId[threadId]
      if (!key) return state
      const prev = state.byKey[key]
      if (prev && prev.threadId === threadId && prev.status === status) return state
      const targetProjectId = projectId ?? prev?.projectId
      const targetAgentId = directAgentId ?? prev?.agentId
      if (!targetProjectId || !targetAgentId) return state
      const byKey = {
        ...state.byKey,
        [key]: {
          threadId,
          projectId: targetProjectId,
          agentId: targetAgentId,
          status,
          recentCompletions: prev?.threadId === threadId ? prev.recentCompletions : []
        }
      }
      const keyByThreadId = { ...state.keyByThreadId, [threadId]: key }
      if (prev && prev.threadId !== threadId) delete keyByThreadId[prev.threadId]
      return {
        byKey,
        keyByThreadId,
        entriesByProject: rebuildEntriesByProject(byKey, state.entriesByProject, [targetProjectId])
      }
    })
  },

  recordDirectMessageUpdate(message) {
    if (message.senderType !== 'agent') return
    const state = get()
    const key = state.keyByThreadId[message.threadId]
    if (!key) return
    const prev = state.byKey[key]
    if (!prev) return

    if (message.status === 'streaming') {
      if (!prev.recentCompletions.some((item) => item.id === message.id)) return
      const recentCompletions = prev.recentCompletions.filter((item) => item.id !== message.id)
      const byKey = { ...state.byKey, [key]: { ...prev, recentCompletions } }
      set({
        byKey,
        entriesByProject: rebuildEntriesByProject(byKey, state.entriesByProject, [prev.projectId])
      })
      return
    }

    if ((message.status !== 'done' && message.status !== 'error') || message.completedAt == null)
      return

    // Advance watermark synchronously before committing completion so focused views never flash unread.
    if (isThreadActivelyViewedAndFocused(message.threadId)) {
      markThreadReadUpTo(message.threadId, message.completedAt)
    }

    const recentCompletions = mergeDirectCompletions(prev.recentCompletions, [
      { id: message.id, completedAt: message.completedAt }
    ])
    if (recentCompletions === prev.recentCompletions) return
    const byKey = { ...state.byKey, [key]: { ...prev, recentCompletions } }
    set({
      byKey,
      entriesByProject: rebuildEntriesByProject(byKey, state.entriesByProject, [prev.projectId])
    })
  },

  removeProject(projectId) {
    set((state) => {
      if (!state.entriesByProject[projectId]) return state
      const byKey = { ...state.byKey }
      const keyByThreadId = { ...state.keyByThreadId }
      for (const entry of state.entriesByProject[projectId]!) {
        delete byKey[directStatusKey(entry.projectId, entry.agentId)]
        delete keyByThreadId[entry.threadId]
      }
      const entriesByProject = { ...state.entriesByProject }
      delete entriesByProject[projectId]
      return { byKey, keyByThreadId, entriesByProject }
    })
  },

  removeAgent(agentId) {
    set((state) => reduceRemoveAgent(state, agentId))
  },

  handleAgentUpdated(agent, daemon) {
    if (agent.archivedAt != null) {
      get().removeAgent(agent.id)
    } else if (daemon) {
      void get().syncFromDaemon(daemon)
    }
  }
}))

export function useDirectAgentStatus(projectId: string, agentId: string) {
  const key = directStatusKey(projectId, agentId)
  const entry = useDirectThreadStatusStore((s) => s.byKey[key])
  const watermark = useThreadReadWatermark(entry?.threadId ?? null)
  const loading = entry?.status === 'running'
  const unreadCount = entry ? countUnreadCompletions(entry.recentCompletions, watermark) : 0
  return { mode: resolveDirectBubbleMode(loading, unreadCount), loading, unreadCount }
}

export function useDirectGroupStatus(projectId: string, agentIds: ReadonlySet<string> | null) {
  const entries = useDirectThreadStatusStore(
    (s) => s.entriesByProject[projectId] ?? EMPTY_DIRECT_ENTRIES
  )
  const loadingCount = countGroupLoading(entries, agentIds)
  const unreadCount = useReadThrough((readState) =>
    countGroupUnread(entries, agentIds, (threadId) => readWatermark(readState, threadId))
  )
  return {
    mode: resolveDirectBubbleMode(loadingCount > 0, unreadCount),
    loadingCount,
    unreadCount
  }
}
