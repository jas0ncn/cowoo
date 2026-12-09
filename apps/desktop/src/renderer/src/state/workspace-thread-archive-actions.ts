import { isThreadArchived, type ArchiveThreadResponse, type Thread } from '@cowoo/shared'
import type { StateCreator } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { seedThreadActivity } from './thread-activity-store'
import { useThreadArchiveToastStore } from './thread-archive-toast-store'
import { nextActiveThreadAfterArchive } from './thread-focus-target'
import { markThreadReadUpTo } from './thread-read-state'
import { useThreadStatusStore } from './thread-status-store'
import type { WorkspaceState } from './workspace-state'
import { upsertById } from './workspace-store-helpers'

type ThreadArchiveActions = Pick<
  WorkspaceState,
  | 'toggleProjectThreadList'
  | 'toggleProjectArchivedList'
  | 'expandProjectArchivedList'
  | 'archiveThread'
  | 'unarchiveThread'
>

export const createThreadArchiveActions: StateCreator<
  WorkspaceState,
  [],
  [],
  ThreadArchiveActions
> = (set, get) => ({
  toggleProjectThreadList(projectId) {
    set((state) => {
      const expandedThreadListProjectIds = new Set(state.expandedThreadListProjectIds)
      if (!expandedThreadListProjectIds.delete(projectId))
        expandedThreadListProjectIds.add(projectId)
      return { expandedThreadListProjectIds }
    })
  },

  toggleProjectArchivedList(projectId) {
    set((state) => {
      const expandedArchivedProjectIds = new Set(state.expandedArchivedProjectIds)
      if (!expandedArchivedProjectIds.delete(projectId)) expandedArchivedProjectIds.add(projectId)
      return { expandedArchivedProjectIds }
    })
  },

  expandProjectArchivedList(projectId) {
    set((state) => ({
      expandedProjectIds: new Set([...state.expandedProjectIds, projectId]),
      expandedArchivedProjectIds: new Set([...state.expandedArchivedProjectIds, projectId])
    }))
  },

  async archiveThread(thread) {
    const daemon = get().daemon
    if (!daemon) throw new Error('Daemon unavailable')
    // Snapshot pre-archive order so an early WebSocket thread_updated does not shift focus math.
    const preArchiveThreads = get().threadsByProject[thread.projectId] ?? []
    const { thread: archived, previousPinned } = await daemonFetch<ArchiveThreadResponse>(
      daemon,
      `/api/threads/${thread.id}/archive`,
      { method: 'POST' }
    )
    if (archived.activity) seedThreadActivity([archived])
    const liveCompletion =
      useThreadStatusStore.getState().byThreadId[thread.id]?.recentCompletions[0]?.completedAt ?? 0
    markThreadReadUpTo(thread.id, Math.max(Date.now(), thread.lastCompletedAt ?? 0, liveCompletion))
    useThreadStatusStore.getState().removeThread(thread.id)
    const wasActive = get().activeThreadId === thread.id
    set((state) => {
      const current = state.threadsByProject[thread.projectId] ?? []
      const updated = upsertById(current, archived, true)
      let nextActiveThreadId = state.activeThreadId
      if (state.activeThreadId === thread.id) {
        const candidate = nextActiveThreadAfterArchive(
          preArchiveThreads,
          thread.id,
          state.activeThreadId
        )
        const candidateStillActive =
          candidate != null &&
          updated.some((t) => t.id === candidate && !t.directAgentId && !isThreadArchived(t))
        nextActiveThreadId = candidateStillActive
          ? candidate
          : nextActiveThreadAfterArchive(updated, thread.id, state.activeThreadId)
      }
      return {
        threadsByProject: { ...state.threadsByProject, [thread.projectId]: updated },
        activeThreadId: nextActiveThreadId
      }
    })
    useThreadArchiveToastStore.getState().showArchived({
      projectId: archived.projectId,
      threadId: archived.id,
      title: archived.title,
      previousPinned,
      wasActive
    })
    return archived
  },

  async unarchiveThread(thread, options) {
    const daemon = get().daemon
    if (!daemon) throw new Error('Daemon unavailable')
    const { thread: restored } = await daemonFetch<{ thread: Thread }>(
      daemon,
      `/api/threads/${thread.id}/unarchive`,
      {
        method: 'POST',
        body: JSON.stringify({ restorePinned: Boolean(options?.restorePinned) })
      }
    )
    get().upsertThread(restored)
    useThreadArchiveToastStore.getState().dismissIfThread(thread.id)
    if (options?.select) {
      get().selectThread(restored.projectId, restored.id)
    }
    return restored
  }
})
