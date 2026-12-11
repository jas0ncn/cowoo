import type {
  Agent,
  DaemonRuntimeInfo,
  HandoffEvent,
  Message,
  Thread,
  ThreadStatus,
  ThreadStatusSummariesResponse,
  ThreadStatusSummary
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useThreadHandoffsStore } from './thread-handoffs-store'
import { useThreadInteractionsStore } from './thread-interactions-store'
import {
  getMinReadWatermark,
  isThreadActivelyViewedAndFocused,
  isThreadSettledAtBottom,
  markThreadReadUpTo
} from './thread-read-state'
import {
  mergeThreadCompletions,
  rebuildEntriesByProject,
  reduceHandoffUpdated,
  reduceHydrateSummaries,
  reduceRegisterThreads,
  reduceRemoveAgent,
  reduceRemoveThread,
  reduceThreadStatusChanged,
  type ThreadStatusData
} from './thread-status-reducer'
import {
  beginStatusSync,
  cancelStatusSync,
  hydrateSummariesForSync,
  recordStatusSyncDelta,
  reduceRemoveProject
} from './thread-status-sync-buffer'
import { setUserMessageSentListener, useThreadMessagesStore } from './thread-messages-store'
import { isSilentCompletedTurn } from './thread-message-order'
import { useWorkspaceStore } from './workspace-store'

interface ThreadStatusState extends ThreadStatusData {
  userSentSeqByThread: Record<string, number>

  hydrateSummaries(summaries: readonly ThreadStatusSummary[]): void
  syncFromDaemon(daemon: DaemonRuntimeInfo): Promise<void>
  registerThreads(threads: readonly Thread[]): void
  applyThreadStatusChanged(
    threadId: string,
    status: ThreadStatus,
    projectId?: string,
    directAgentId?: string
  ): void
  recordMessageUpdate(message: Message, hasPublications?: boolean): void
  recordUserMessageSent(threadId: string, createdAt: number): void
  applyHandoffUpdated(handoff: HandoffEvent): void
  removeThread(threadId: string): void
  removeProject(projectId: string): void
  removeAgent(agentId: string): void
  handleAgentUpdated(agent: Agent, daemon: DaemonRuntimeInfo | null): void
}

function findThreadInWorkspace(threadId: string): Thread | null {
  const { threadsByProject } = useWorkspaceStore.getState()
  for (const list of Object.values(threadsByProject)) {
    const match = list.find((item) => item.id === threadId)
    if (match) return match
  }
  return null
}

export const useThreadStatusStore = create<ThreadStatusState>((set, get) => ({
  byThreadId: {},
  directKeyToThreadId: {},
  entriesByProject: {},
  userSentSeqByThread: {},

  hydrateSummaries(summaries) {
    set((state) => reduceHydrateSummaries(state, summaries))
  },

  async syncFromDaemon(daemon) {
    const statusSyncToken = beginStatusSync()
    const interactionsStore = useThreadInteractionsStore.getState()
    const syncToken = interactionsStore.beginSync()
    try {
      const since = getMinReadWatermark()
      const res = await daemonFetch<ThreadStatusSummariesResponse>(
        daemon,
        `/api/threads/status-summary?since=${since}`
      )
      set((state) => hydrateSummariesForSync(state, res.summaries, statusSyncToken) ?? state)
      useThreadInteractionsStore.getState().hydrateAll(res.pendingInteractions, syncToken)
    } catch {
      cancelStatusSync(statusSyncToken)
      useThreadInteractionsStore.getState().cancelSync(syncToken)
    }
  },

  registerThreads(threads) {
    set((state) => reduceRegisterThreads(state, threads))
  },

  applyThreadStatusChanged(threadId, status, projectId, directAgentId) {
    recordStatusSyncDelta({ kind: 'status', threadId, status, projectId, directAgentId })
    set((state) => reduceThreadStatusChanged(state, threadId, status, projectId, directAgentId))
  },

  recordMessageUpdate(message, hasPublications = false) {
    if (message.senderType !== 'agent' || message.turnId) return
    let state = get()
    let prev = state.byThreadId[message.threadId]
    if (!prev) {
      const thread = findThreadInWorkspace(message.threadId)
      if (!thread) return
      get().registerThreads([thread])
      state = get()
      prev = state.byThreadId[message.threadId]
      if (!prev) return
    }

    if (message.status === 'streaming') {
      if (!prev.recentCompletions.some((item) => item.id === message.id)) return
      const recentCompletions = prev.recentCompletions.filter((item) => item.id !== message.id)
      const byThreadId = { ...state.byThreadId, [message.threadId]: { ...prev, recentCompletions } }
      set({
        byThreadId,
        entriesByProject: rebuildEntriesByProject(byThreadId, state.entriesByProject, [
          prev.projectId
        ])
      })
      return
    }

    if ((message.status !== 'done' && message.status !== 'error') || message.completedAt == null) {
      return
    }

    if (isSilentCompletedTurn(message) && !hasPublications) {
      const hasCachedPub = (
        useThreadMessagesStore.getState().messagesByThread[message.threadId] ?? []
      ).some((item) => item.turnId === message.id)
      const hasPendingHandoff = (
        useThreadHandoffsStore.getState().handoffsByThread[message.threadId] ?? []
      ).some((item) => item.sourceMessageId === message.id && item.status === 'pending_confirm')
      if (!hasCachedPub && !hasPendingHandoff) return
    }

    // Advance watermark synchronously before storing completion ONLY when focused and settled at bottom.
    if (
      isThreadActivelyViewedAndFocused(message.threadId) &&
      isThreadSettledAtBottom(message.threadId)
    ) {
      markThreadReadUpTo(message.threadId, message.completedAt, null)
    }

    const recentCompletions = mergeThreadCompletions(prev.recentCompletions, [
      { id: message.id, completedAt: message.completedAt }
    ])
    if (recentCompletions === prev.recentCompletions) return
    const byThreadId = { ...state.byThreadId, [message.threadId]: { ...prev, recentCompletions } }
    set({
      byThreadId,
      entriesByProject: rebuildEntriesByProject(byThreadId, state.entriesByProject, [
        prev.projectId
      ])
    })
  },

  recordUserMessageSent(threadId, createdAt) {
    if (!threadId) return
    const entry = get().byThreadId[threadId]
    const latestCompletedAt = entry?.recentCompletions[0]?.completedAt ?? 0
    const watermarkTarget = Math.max(createdAt, latestCompletedAt)
    if (watermarkTarget > 0) markThreadReadUpTo(threadId, watermarkTarget, null)
    set((state) => ({
      userSentSeqByThread: {
        ...state.userSentSeqByThread,
        [threadId]: (state.userSentSeqByThread[threadId] ?? 0) + 1
      }
    }))
  },

  applyHandoffUpdated(handoff) {
    recordStatusSyncDelta({ kind: 'handoff', handoff })
    set((state) => reduceHandoffUpdated(state, handoff))
  },

  removeThread(threadId) {
    recordStatusSyncDelta({ kind: 'remove_thread', threadId })
    set((state) => reduceRemoveThread(state, threadId))
    useThreadInteractionsStore.getState().clearThread(threadId)
    useThreadHandoffsStore.getState().clearThread(threadId)
  },

  removeProject(projectId) {
    recordStatusSyncDelta({ kind: 'remove_project', projectId })
    const statusThreadIds = (get().entriesByProject[projectId] ?? []).map((e) => e.threadId)
    const workspaceThreadIds = (useWorkspaceStore.getState().threadsByProject[projectId] ?? []).map(
      (t) => t.id
    )
    const allThreadIds = [...new Set([...statusThreadIds, ...workspaceThreadIds])]
    set((state) => reduceRemoveProject(state, projectId))
    useThreadInteractionsStore.getState().clearThreads(allThreadIds)
    useThreadHandoffsStore.getState().clearThreads(allThreadIds)
  },

  removeAgent(agentId) {
    recordStatusSyncDelta({ kind: 'remove_agent', agentId })
    const { next, removedThreadIds } = reduceRemoveAgent(get(), agentId)
    if (removedThreadIds.length === 0) return
    set(next)
    useThreadInteractionsStore.getState().clearThreads(removedThreadIds)
    useThreadHandoffsStore.getState().clearThreads(removedThreadIds)
  },

  handleAgentUpdated(agent, daemon) {
    if (agent.archivedAt != null) {
      get().removeAgent(agent.id)
    } else if (daemon) {
      void get().syncFromDaemon(daemon)
    }
  }
}))

setUserMessageSentListener((threadId, createdAt) => {
  useThreadStatusStore.getState().recordUserMessageSent(threadId, createdAt)
})
