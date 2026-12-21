import {
  applyUnifiedAgentEventToMessage,
  applyLiveTurnEvent,
  type DaemonWsEvent,
  type Message,
  type QueuedTurnItem
} from '@cowoo/shared'
import type { ThreadMessageHistory } from './thread-message-history'
import type { ThreadLoadTracker } from './thread-message-merge'
import { isSilentCompletedTurn, reuseMessageOrder } from './thread-message-order'
import { useTraceFoldStore } from './trace-fold-state'

export interface MessageEventsSlice extends ThreadMessageHistory {
  readonly queueByThread: Record<string, QueuedTurnItem[]>
}

export function applyDaemonMessageEvents<T extends MessageEventsSlice>(
  state: T,
  events: readonly DaemonWsEvent[],
  loadTracker: ThreadLoadTracker,
  queueSeqByThread: Map<string, number>
): Partial<MessageEventsSlice> | T {
  const updates = new Map<
    string,
    { messages: Message[]; positions: Map<string, number>; orderChanged: boolean }
  >()
  let queues: Record<string, QueuedTurnItem[]> | undefined

  for (const event of events) {
    if (event.kind === 'thread_queue_updated') {
      queueSeqByThread.set(event.threadId, (queueSeqByThread.get(event.threadId) ?? 0) + 1)
      queues ??= { ...state.queueByThread }
      queues[event.threadId] = event.queue
      continue
    }

    if (
      event.kind !== 'message_created' &&
      event.kind !== 'message_updated' &&
      event.kind !== 'agent_event'
    )
      continue

    const threadId = event.kind === 'agent_event' ? event.threadId : event.message.threadId
    const id = event.kind === 'agent_event' ? event.messageId : event.message.id
    let batch = updates.get(threadId)
    const cached = state.recentThreadIds.includes(threadId)
    const list =
      batch?.messages ?? state.messagesByThread[threadId] ?? state.streamingByThread[threadId]
    const index =
      batch?.positions.get(id) ?? list?.findLastIndex((message) => message.id === id) ?? -1

    if (event.kind === 'agent_event') {
      loadTracker.recordAgentEvent(event, index >= 0)
      if (index < 0) continue
      if (list?.[index]?.turnAnchor && list[index]?.status !== 'streaming') continue
    } else {
      // A delayed creation frame must not reopen a turn or mark a settled publication pending.
      if (
        event.kind === 'message_created' &&
        index >= 0 &&
        (event.message.status === 'streaming' || event.message.turnPending)
      )
        continue
      loadTracker.recordAuthoritative(threadId, id)
      if (event.kind === 'message_updated' && !event.message.steps.length)
        useTraceFoldStore.getState().clearTrace(id)
      if (!cached && index < 0 && event.message.status !== 'streaming') continue
    }

    if (!batch) {
      batch = { messages: list?.slice() ?? [], positions: new Map(), orderChanged: false }
      updates.set(threadId, batch)
    }

    const position = index < 0 ? batch.messages.length : index
    const previous = batch.messages[position]
    const message =
      event.kind === 'agent_event'
        ? previous!.turnAnchor
          ? applyLiveTurnEvent(previous!, event.event)
          : applyUnifiedAgentEventToMessage(previous!, event.event)
        : event.message
    batch.orderChanged ||=
      previous?.status !== message.status ||
      previous?.completedAt !== message.completedAt ||
      previous?.createdAt !== message.createdAt ||
      previous?.agentSwitchNotice !== message.agentSwitchNotice ||
      isSilentCompletedTurn(previous) !== isSilentCompletedTurn(message)
    batch.messages[position] = message
    batch.positions.set(id, position)
  }

  if (!updates.size && !queues) return state
  const changes: Partial<MessageEventsSlice> = queues ? { queueByThread: queues } : {}
  if (!updates.size) return changes

  let messagesByThread: Record<string, Message[]> | undefined
  let streamingByThread: Record<string, Message[]> | undefined
  for (const [id, batch] of updates) {
    if (state.recentThreadIds.includes(id)) {
      const previous = state.messagesByThread[id]
      if (previous && !batch.orderChanged) reuseMessageOrder(previous, batch.messages)
      messagesByThread ??= { ...state.messagesByThread }
      messagesByThread[id] = batch.messages
      if (state.streamingByThread[id]) {
        streamingByThread ??= { ...state.streamingByThread }
        delete streamingByThread[id]
      }
    } else {
      // Only active replies need their deltas until the daemon saves the final message.
      const streaming = batch.messages.filter((message) => message.status === 'streaming')
      streamingByThread ??= { ...state.streamingByThread }
      if (streaming.length) streamingByThread[id] = streaming
      else delete streamingByThread[id]
    }
  }

  return {
    ...changes,
    ...(messagesByThread && { messagesByThread }),
    ...(streamingByThread && { streamingByThread })
  }
}
