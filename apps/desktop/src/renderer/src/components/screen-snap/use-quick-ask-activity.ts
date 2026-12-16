import { useEffect } from 'react'
import {
  deriveScreenSnapReplyStatus,
  type ScreenSnapBridge,
  type ScreenSnapRecentSession
} from '@cowoo/shared'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { isCompletionUnread, readCursor, useReadThrough } from '@/state/thread-read-state'

export function useQuickAskActivity(api: ScreenSnapBridge | undefined) {
  useEffect(() => {
    if (!api) return
    let sessions: ScreenSnapRecentSession[] = []
    let last = ''
    let queued = false
    let disposed = false
    const observedRunning = new Map<string, number | undefined>()
    const publish = () => {
      queued = false
      if (disposed) return
      const statuses = useThreadStatusStore.getState().byThreadId
      const { messagesByThread, streamingByThread } = useThreadMessagesStore.getState()
      const { handoffsByThread } = useThreadHandoffsStore.getState()
      const { interactionsByThread } = useThreadInteractionsStore.getState()
      const watermarks = useReadThrough.getState()
      const activity = sessions.flatMap((session) => {
        const { threadId, startedAt } = session
        const entry = statuses[threadId]
        const messages = messagesByThread[threadId] ?? []
        const completions = entry?.recentCompletions ?? []
        const waiting = Boolean(
          interactionsByThread[threadId]?.length ||
          handoffsByThread[threadId]?.some(({ status }) => status === 'pending_confirm')
        )
        const statusWorking = entry?.status === 'running'
        const working =
          statusWorking ||
          Boolean(streamingByThread[threadId]?.length) ||
          messages.some((message) => message.status === 'streaming')
        if (working) observedRunning.set(threadId, startedAt)
        if (
          !working &&
          !waiting &&
          session.status === 'working' &&
          startedAt &&
          !(observedRunning.has(threadId) && observedRunning.get(threadId) === startedAt) &&
          !completions.some(({ completedAt }) => completedAt >= startedAt) &&
          Date.now() - startedAt < 10_000
        )
          return []
        const cursor = readCursor(watermarks, threadId)
        const unreadCount = completions.filter((completion) =>
          isCompletionUnread(completion, cursor)
        ).length
        const previewText = messages
          .findLast(
            (message) =>
              message.senderType === 'agent' &&
              message.status === 'done' &&
              (!startedAt || (message.completedAt ?? 0) >= startedAt)
          )
          ?.content.trim()
          .replace(/\s+/g, ' ')
          .slice(0, 120)
        return [
          {
            threadId,
            status: deriveScreenSnapReplyStatus(waiting, working, unreadCount),
            unreadCount,
            previewText
          }
        ]
      })
      const serialized = JSON.stringify(activity)
      if (serialized === last) return
      last = serialized
      if (activity.length)
        void api.syncRecentActivity(activity).catch(() => {
          last = ''
        })
    }
    const schedule = () => {
      if (queued) return
      queued = true
      queueMicrotask(publish)
    }
    const receive = (next: { recentSessions: ScreenSnapRecentSession[] }) => {
      if (JSON.stringify(sessions) === JSON.stringify(next.recentSessions)) return
      sessions = next.recentSessions
      for (const id of observedRunning.keys()) {
        if (!sessions.some(({ threadId }) => threadId === id)) observedRunning.delete(id)
      }
      schedule()
    }
    const offState = api.onState(receive)
    void api
      .getState()
      .then((next) => {
        if (!disposed && !sessions.length) receive(next)
      })
      .catch(() => {})
    const unsubscribe = [
      useThreadStatusStore.subscribe(schedule),
      useThreadMessagesStore.subscribe(schedule),
      useThreadHandoffsStore.subscribe(schedule),
      useThreadInteractionsStore.subscribe(schedule),
      useReadThrough.subscribe(schedule)
    ]
    const timer = setInterval(() => {
      if (sessions.some(({ status }) => status === 'working')) schedule()
    }, 2000)
    return () => {
      disposed = true
      clearInterval(timer)
      offState()
      for (const off of unsubscribe) off()
    }
  }, [api])
}
