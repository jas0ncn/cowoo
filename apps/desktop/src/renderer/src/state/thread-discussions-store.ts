import {
  resumeCached,
  appendPeerMessage,
  mergePage,
  clearPages,
  cancelCached,
  emptyPages,
  type DiscussionPages
} from './discussion-pages'
import type {
  DaemonRuntimeInfo,
  DiscussionPage,
  DaemonWsEvent,
  DiscussionMessage,
  ThreadDiscussion
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '../lib/daemon-client'

export const EMPTY_DISCUSSIONS: readonly ThreadDiscussion[] = []
export const EMPTY_PEEK_MESSAGES: readonly DiscussionMessage[] = []

function upsertDiscussion(
  list: ThreadDiscussion[] | undefined,
  incoming: ThreadDiscussion
): ThreadDiscussion[] {
  const current = list ?? []
  const index = current.findIndex((item) => item.id === incoming.id)
  if (index === -1) return [...current, incoming]
  if (
    current[index]!.updatedAt > incoming.updatedAt ||
    (current[index]!.status === 'closed' && incoming.status !== 'closed')
  )
    return current
  return current.map((item, idx) => (idx === index ? incoming : item))
}

interface ThreadDiscussionsState extends DiscussionPages {
  discussionsByThread: Record<string, ThreadDiscussion[]>
  busyDiscussionId: string | null

  loadDiscussions(daemon: DaemonRuntimeInfo, threadId: string): Promise<void>
  loadPeekMessages(
    daemon: DaemonRuntimeInfo,
    threadId: string,
    discussionId: string,
    options?: { before?: string; limit?: number }
  ): Promise<void>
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

export const useThreadDiscussionsStore = create<ThreadDiscussionsState>((set, get) => ({
  ...emptyPages,
  discussionsByThread: {},
  busyDiscussionId: null,

  async loadDiscussions(daemon, threadId) {
    const res = await daemonFetch<{ discussions: ThreadDiscussion[] }>(
      daemon,
      `/api/threads/${threadId}/discussions`
    )
    set((state) => ({
      discussionsByThread: {
        ...state.discussionsByThread,
        [threadId]: (state.discussionsByThread[threadId] ?? []).reduce(
          upsertDiscussion,
          res.discussions
        )
      }
    }))
  },

  async loadPeekMessages(daemon, threadId, id, options = {}) {
    const key = options.before ? 'peekLoadingMoreByDiscussion' : 'peekLoadingByDiscussion'
    const state = get()
    if (state.peekLoadingByDiscussion[id] || state.peekLoadingMoreByDiscussion[id]) return
    set({ [key]: { ...state[key], [id]: true } })
    try {
      const query = new URLSearchParams({ limit: String(options.limit ?? 100) })
      if (options.before) query.set('before', options.before)
      const page = await daemonFetch<DiscussionPage>(
        daemon,
        `/api/threads/${threadId}/discussions/${id}/messages?${query}`
      )
      set((current) =>
        current[key][id] ? mergePage(current, threadId, id, page, Boolean(options.before)) : current
      )
    } finally {
      set((current) => (current[key][id] ? { [key]: { ...current[key], [id]: false } } : current))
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
      get().applyDiscussionUpsert(res.discussion)
      set({ busyDiscussionId: null })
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
      get().applyDiscussionClosed(res.discussion)
      set({ busyDiscussionId: null })
    } catch {
      set({ busyDiscussionId: null })
    }
  },

  applyDiscussionUpsert(discussion) {
    set((state) => ({
      ...resumeCached(state, discussion),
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
      return appendPeerMessage(state, discussionId, message)
    })
  },
  applyDiscussionClosed(discussion) {
    set((state) => ({
      discussionsByThread: {
        ...state.discussionsByThread,
        [discussion.threadId]: upsertDiscussion(
          state.discussionsByThread[discussion.threadId],
          discussion
        )
      },
      ...cancelCached(state, discussion.id)
    }))
  },
  clearThread(threadId) {
    set((state) => {
      const removed = state.discussionsByThread[threadId]
      if (!removed) return state
      const discussionsByThread = { ...state.discussionsByThread }
      delete discussionsByThread[threadId]
      return {
        discussionsByThread,
        ...clearPages(
          state,
          removed.map((d) => d.id)
        )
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
