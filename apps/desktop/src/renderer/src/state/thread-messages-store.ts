import {
  CHIEF_THREAD_ID,
  type DaemonRuntimeInfo,
  type DaemonWsEvent,
  type Message,
  type MessageAttachment,
  type QueuedTurnItem,
  type SendMessageInput
} from '@cowoo/shared'
import { create } from 'zustand'
import { conversationApiPath, daemonFetch } from '../lib/daemon-client'
import { applyDaemonMessageEvents } from './thread-message-events'
import {
  loadThreadMessagePages,
  retainThreadHistory,
  type ThreadMessageHistory
} from './thread-message-history'
import {
  mergeLoadedMessages,
  ThreadLoadTracker,
  upsertMessageByFreshness
} from './thread-message-merge'

import { notifyUserMessageSent } from './thread-message-send-listener'
export { setUserMessageSentListener } from './thread-message-send-listener'

export const EMPTY_MESSAGES: readonly Message[] = []
export const EMPTY_QUEUE: readonly QueuedTurnItem[] = []

const loadTracker = new ThreadLoadTracker()
const queueSeqByThread = new Map<string, number>()

interface ThreadMessagesState extends ThreadMessageHistory {
  queueByThread: Record<string, QueuedTurnItem[]>
  sendingByThread: Record<string, boolean>
  abortingByThread: Record<string, boolean>
  errorByThread: Record<string, string | null>

  retainHistory(threadId: string): string | undefined
  loadMessages(daemon: DaemonRuntimeInfo, threadId: string): Promise<boolean>
  loadQueue(daemon: DaemonRuntimeInfo, threadId: string): Promise<void>
  sendMessage(
    daemon: DaemonRuntimeInfo,
    threadId: string,
    targetAgentId: string,
    content: string,
    reasoningByAgentId?: SendMessageInput['reasoningByAgentId'],
    attachments?: readonly MessageAttachment[],
    targetAgentIds?: readonly string[],
    diffReferences?: Readonly<SendMessageInput['diffReferences']>,
    quote?: Message['quote'],
    screenContext?: Message['screenContext'],
    signal?: AbortSignal
  ): Promise<string | null>
  steerQueuedTurn(daemon: DaemonRuntimeInfo, threadId: string, queueId: string): Promise<boolean>
  removeQueuedTurn(daemon: DaemonRuntimeInfo, threadId: string, queueId: string): Promise<void>
  abortThread(daemon: DaemonRuntimeInfo, threadId: string): Promise<void>
  applyDaemonEventsBatch(events: readonly DaemonWsEvent[]): void
}

export const useThreadMessagesStore = create<ThreadMessagesState>((set, get) => ({
  recentThreadIds: [],
  messagesByThread: {},
  streamingByThread: {},
  queueByThread: {},
  loadingByThread: {},
  sendingByThread: {},
  abortingByThread: {},
  errorByThread: {},

  retainHistory(threadId) {
    const { changes, evicted } = retainThreadHistory(get(), threadId)
    if (evicted) loadTracker.evict(evicted)
    set(changes)
    return evicted
  },

  async loadMessages(daemon, threadId) {
    get().retainHistory(threadId)
    const tracker = loadTracker.begin(threadId)

    if (!get().messagesByThread[threadId])
      set((state) => ({ loadingByThread: { ...state.loadingByThread, [threadId]: true } }))

    try {
      const messages = await loadThreadMessagePages(daemon, threadId, tracker.controller.signal)

      if (!loadTracker.finish(threadId, tracker)) return false

      set((state) => {
        const { [threadId]: streaming, ...streamingByThread } = state.streamingByThread
        const local = state.messagesByThread[threadId] ?? streaming

        return {
          messagesByThread: {
            ...state.messagesByThread,
            [threadId]: mergeLoadedMessages(local, messages, tracker)
          },
          streamingByThread,
          loadingByThread: { ...state.loadingByThread, [threadId]: false }
        }
      })
      return true
    } catch (error) {
      if (!loadTracker.finish(threadId, tracker)) return false

      set((state) => ({
        loadingByThread: { ...state.loadingByThread, [threadId]: false },
        errorByThread: {
          ...state.errorByThread,
          [threadId]: error instanceof Error ? error.message : String(error)
        }
      }))
      return false
    }
  },

  async loadQueue(daemon, threadId) {
    const seq = (queueSeqByThread.get(threadId) ?? 0) + 1
    queueSeqByThread.set(threadId, seq)

    try {
      const res = await daemonFetch<{ queue: QueuedTurnItem[] }>(
        daemon,
        `/api/threads/${threadId}/queue`
      )
      if (queueSeqByThread.get(threadId) !== seq) return

      set((state) => ({
        queueByThread: { ...state.queueByThread, [threadId]: res.queue }
      }))
    } catch {
      /* Ignore transient queue fetch errors. */
    }
  },

  async sendMessage(
    daemon,
    threadId,
    targetAgentId,
    content,
    reasoningByAgentId,
    attachments,
    targetAgentIds,
    diffReferences,
    quote,
    screenContext,
    signal
  ) {
    set((state) => ({
      sendingByThread: { ...state.sendingByThread, [threadId]: true },
      errorByThread: { ...state.errorByThread, [threadId]: null }
    }))

    const chief = threadId === CHIEF_THREAD_ID
    try {
      const res = await daemonFetch<{
        userMessage: Message | null
        agentMessage?: Message | null
        agentMessages?: Message[]
        queuedItems?: QueuedTurnItem[]
      }>(daemon, `${conversationApiPath(threadId)}/messages`, {
        method: 'POST',
        signal,
        body: JSON.stringify({
          targetAgentId: chief ? undefined : targetAgentId,
          targetAgentIds: !chief && targetAgentIds?.length ? targetAgentIds : undefined,
          reasoningByAgentId: chief ? undefined : reasoningByAgentId,
          diffReferences: !chief && diffReferences?.length ? diffReferences : undefined,
          content,
          ...(attachments && attachments.length > 0 ? { attachments } : {}),
          quote,
          screenContext: chief ? undefined : screenContext
        })
      })

      set((state) => {
        const sendingByThread = { ...state.sendingByThread, [threadId]: false }
        if (!state.recentThreadIds.includes(threadId)) return { sendingByThread }

        const { [threadId]: streaming, ...streamingByThread } = state.streamingByThread
        let nextList = state.messagesByThread[threadId] ?? streaming ?? []

        if (res.userMessage) {
          loadTracker.recordAuthoritative(threadId, res.userMessage.id)
          nextList = upsertMessageByFreshness(nextList, res.userMessage, false)
        }

        for (const msg of res.agentMessages ?? (res.agentMessage ? [res.agentMessage] : [])) {
          loadTracker.recordAuthoritative(threadId, msg.id)
          nextList = upsertMessageByFreshness(nextList, msg, false)
        }

        return {
          messagesByThread: { ...state.messagesByThread, [threadId]: nextList },
          streamingByThread,
          sendingByThread
        }
      })
      if (res.userMessage || res.queuedItems?.length)
        notifyUserMessageSent(threadId, res.userMessage?.createdAt ?? Date.now())
      return res.userMessage?.id ?? res.queuedItems?.[0]?.id ?? null
    } catch (error) {
      set((state) => ({
        sendingByThread: { ...state.sendingByThread, [threadId]: false },
        errorByThread: {
          ...state.errorByThread,
          [threadId]: error instanceof Error ? error.message : String(error)
        }
      }))
      return null
    }
  },

  async steerQueuedTurn(daemon, threadId, queueId) {
    const result = await daemonFetch<{ steered: boolean }>(
      daemon,
      `/api/threads/${threadId}/queue/${queueId}/steer`,
      { method: 'POST' }
    )
    return result.steered
  },

  async removeQueuedTurn(daemon, threadId, queueId) {
    await daemonFetch(daemon, `/api/threads/${threadId}/queue/${queueId}`, {
      method: 'DELETE'
    })
  },

  async abortThread(daemon, threadId) {
    if (!threadId || get().abortingByThread[threadId]) return
    set((s) => ({ abortingByThread: { ...s.abortingByThread, [threadId]: true } }))
    try {
      await daemonFetch<{ aborted: boolean }>(daemon, `${conversationApiPath(threadId)}/abort`, {
        method: 'POST'
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      set((s) => ({ errorByThread: { ...s.errorByThread, [threadId]: message } }))
    } finally {
      set((s) => ({ abortingByThread: { ...s.abortingByThread, [threadId]: false } }))
    }
  },

  applyDaemonEventsBatch(events) {
    if (events.length)
      set((state) => applyDaemonMessageEvents(state, events, loadTracker, queueSeqByThread))
  }
}))
