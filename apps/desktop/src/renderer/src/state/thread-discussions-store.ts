import type {
  DaemonRuntimeInfo,
  DaemonWsEvent,
  DiscussionMessage,
  ThreadDiscussion
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '../lib/daemon-client'

export const EMPTY_DISCUSSIONS: readonly ThreadDiscussion[] = []
export const EMPTY_PEEK_MESSAGES: readonly DiscussionMessage[] = []

function upsertDiscussion(
  list: readonly ThreadDiscussion[] | undefined,
  incoming: ThreadDiscussion
): ThreadDiscussion[] {
  const current = list ?? []
  const index = current.findIndex((item) => item.id === incoming.id)
  if (index === -1) return [...current, incoming]
  return current.map((item, idx) => (idx === index ? incoming : item))
}

interface ThreadDiscussionsState {
  discussionsByThread: Record<string, ThreadDiscussion[]>
  peekMessagesByDiscussion: Record<string, DiscussionMessage[]>
  peekLoadingByDiscussion: Record<string, boolean>
  busyDiscussionId: string | null

  loadDiscussions(daemon: DaemonRuntimeInfo, threadId: string): Promise<void>
  loadPeekMessages(daemon: DaemonRuntimeInfo, threadId: string, discussionId: string): Promise<void>
  approveDiscussion(
    daemon: DaemonRuntimeInfo,
    threadId: string,
    discussionId: string
  ): Promise<void>
  requestCloseDiscussion(
    daemon: DaemonRuntimeInfo,
    threadId: string,
    discussionId: string
  ): Promise<void>
  forceCloseDiscussion(
    daemon: DaemonRuntimeInfo,
    threadId: string,
    discussionId: string
  ): Promise<void>
  applyDiscussionUpsert(discussion: ThreadDiscussion): void
  applyDiscussionMessageAdded(discussionId: string, message: DiscussionMessage): void
  applyDiscussionClosed(discussion: ThreadDiscussion): void
  clearThread(threadId: string): void
}

export const useThreadDiscussionsStore = create<ThreadDiscussionsState>((set) => ({
  discussionsByThread: {},
  peekMessagesByDiscussion: {},
  peekLoadingByDiscussion: {},
  busyDiscussionId: null,

  async loadDiscussions(daemon, threadId) {
    const res = await daemonFetch<{ discussions: ThreadDiscussion[] }>(
      daemon,
      `/api/threads/${threadId}/discussions`
    )
    set((state) => ({
      discussionsByThread: {
        ...state.discussionsByThread,
        [threadId]: res.discussions
      }
    }))
  },

  async loadPeekMessages(daemon, threadId, discussionId) {
    set((state) => ({
      peekLoadingByDiscussion: { ...state.peekLoadingByDiscussion, [discussionId]: true }
    }))
    try {
      const res = await daemonFetch<{ messages: DiscussionMessage[] }>(
        daemon,
        `/api/threads/${threadId}/discussions/${discussionId}/messages`
      )
      set((state) => ({
        peekMessagesByDiscussion: {
          ...state.peekMessagesByDiscussion,
          [discussionId]: res.messages
        },
        peekLoadingByDiscussion: { ...state.peekLoadingByDiscussion, [discussionId]: false }
      }))
    } catch (error) {
      set((state) => ({
        peekLoadingByDiscussion: { ...state.peekLoadingByDiscussion, [discussionId]: false }
      }))
      throw error
    }
  },

  async approveDiscussion(daemon, threadId, discussionId) {
    set({ busyDiscussionId: discussionId })
    try {
      const res = await daemonFetch<{ discussion: ThreadDiscussion }>(
        daemon,
        `/api/threads/${threadId}/discussions/${discussionId}/approve`,
        { method: 'POST' }
      )
      set((state) => ({
        busyDiscussionId: null,
        discussionsByThread: {
          ...state.discussionsByThread,
          [threadId]: upsertDiscussion(state.discussionsByThread[threadId], res.discussion)
        }
      }))
    } catch {
      set({ busyDiscussionId: null })
    }
  },

  async requestCloseDiscussion(daemon, threadId, discussionId) {
    set({ busyDiscussionId: discussionId })
    try {
      await daemonFetch<{ ok: boolean; discussion: ThreadDiscussion }>(
        daemon,
        `/api/threads/${threadId}/discussions/${discussionId}/request-close`,
        { method: 'POST' }
      )
    } finally {
      set({ busyDiscussionId: null })
    }
  },

  async forceCloseDiscussion(daemon, threadId, discussionId) {
    set({ busyDiscussionId: discussionId })
    try {
      const res = await daemonFetch<{ discussion: ThreadDiscussion }>(
        daemon,
        `/api/threads/${threadId}/discussions/${discussionId}/force-close`,
        { method: 'POST' }
      )
      set((state) => {
        const nextPeek = { ...state.peekMessagesByDiscussion }
        const nextLoading = { ...state.peekLoadingByDiscussion }
        delete nextPeek[discussionId]
        delete nextLoading[discussionId]
        return {
          busyDiscussionId: null,
          discussionsByThread: {
            ...state.discussionsByThread,
            [threadId]: upsertDiscussion(state.discussionsByThread[threadId], res.discussion)
          },
          peekMessagesByDiscussion: nextPeek,
          peekLoadingByDiscussion: nextLoading
        }
      })
    } catch {
      set({ busyDiscussionId: null })
    }
  },

  applyDiscussionUpsert(discussion) {
    set((state) => ({
      discussionsByThread: {
        ...state.discussionsByThread,
        [discussion.threadId]: upsertDiscussion(
          state.discussionsByThread[discussion.threadId],
          discussion
        )
      }
    }))
  },

  applyDiscussionMessageAdded(discussionId, message) {
    set((state) => {
      const existing = state.peekMessagesByDiscussion[discussionId]
      if (!existing) return state
      if (existing.some((item) => item.id === message.id)) return state
      return {
        peekMessagesByDiscussion: {
          ...state.peekMessagesByDiscussion,
          [discussionId]: [...existing, message]
        }
      }
    })
  },

  applyDiscussionClosed(discussion) {
    set((state) => {
      const nextPeek = { ...state.peekMessagesByDiscussion }
      const nextLoading = { ...state.peekLoadingByDiscussion }
      delete nextPeek[discussion.id]
      delete nextLoading[discussion.id]
      return {
        discussionsByThread: {
          ...state.discussionsByThread,
          [discussion.threadId]: upsertDiscussion(
            state.discussionsByThread[discussion.threadId],
            discussion
          )
        },
        peekMessagesByDiscussion: nextPeek,
        peekLoadingByDiscussion: nextLoading
      }
    })
  },

  clearThread(threadId) {
    set((state) => {
      const removed = state.discussionsByThread[threadId]
      if (!removed) return state
      const discussionsByThread = { ...state.discussionsByThread }
      delete discussionsByThread[threadId]
      const nextPeek = { ...state.peekMessagesByDiscussion }
      const nextLoading = { ...state.peekLoadingByDiscussion }
      for (const item of removed) {
        delete nextPeek[item.id]
        delete nextLoading[item.id]
      }
      return {
        discussionsByThread,
        peekMessagesByDiscussion: nextPeek,
        peekLoadingByDiscussion: nextLoading
      }
    })
  }
}))

export function applyDiscussionDaemonEvent(event: DaemonWsEvent): void {
  const store = useThreadDiscussionsStore.getState()
  if (event.kind === 'discussion_started' || event.kind === 'discussion_updated') {
    store.applyDiscussionUpsert(event.discussion)
  } else if (event.kind === 'discussion_message_added') {
    store.applyDiscussionMessageAdded(event.discussionId, event.message)
  } else if (event.kind === 'discussion_closed') {
    store.applyDiscussionClosed(event.discussion)
  }
}
