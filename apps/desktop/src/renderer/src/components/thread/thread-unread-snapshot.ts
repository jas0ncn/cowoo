import type { Message } from '@cowoo/shared'
import { isCompletionUnread, type ReadCursor } from '@/state/thread-read-cursor'

export interface EntryUnreadSnapshot {
  readonly firstUnreadMessageId: string
  readonly initialUnreadCount: number
  readonly entryCursor: ReadCursor
}

export type TimelineJumpMode = 'hidden' | 'jump_to_unread' | 'unread_to_bottom' | 'scroll_to_bottom'

export function isTerminalAgentMessage(
  message: Message
): message is Message & { readonly completedAt: number } {
  return (
    message.senderType === 'agent' &&
    !message.turnId &&
    (message.status === 'done' || message.status === 'error') &&
    message.completedAt != null
  )
}

export function computeEntryUnreadSnapshot(
  messages: readonly Message[],
  cursor: ReadCursor
): EntryUnreadSnapshot | null {
  let firstUnreadMessageId: string | null = null
  let initialUnreadCount = 0
  for (const message of messages) {
    if (!isTerminalAgentMessage(message)) continue
    if (!isCompletionUnread({ id: message.id, completedAt: message.completedAt }, cursor)) continue
    if (firstUnreadMessageId === null) firstUnreadMessageId = message.id
    initialUnreadCount += 1
  }
  if (firstUnreadMessageId === null || initialUnreadCount === 0) return null
  return {
    firstUnreadMessageId,
    initialUnreadCount,
    entryCursor: cursor
  }
}

export function findFirstLiveUnreadMessageId(
  messages: readonly Message[],
  cursor: ReadCursor
): string | null {
  for (const message of messages) {
    if (!isTerminalAgentMessage(message)) continue
    if (isCompletionUnread({ id: message.id, completedAt: message.completedAt }, cursor)) {
      return message.id
    }
  }
  return null
}

export function getLatestTerminalCompletedAt(messages: readonly Message[]): number {
  let latest = 0
  for (const message of messages) {
    if (isTerminalAgentMessage(message) && message.completedAt > latest) {
      latest = message.completedAt
    }
  }
  return latest
}

export function resolveTimelineJumpState(params: {
  readonly liveUnreadCount: number
  readonly awayFromBottom: boolean
  readonly targetStart: number | null
  readonly scrollTop: number
  readonly clientHeight: number
}): TimelineJumpMode {
  const { liveUnreadCount, awayFromBottom, targetStart, scrollTop, clientHeight } = params
  if (liveUnreadCount > 0 && targetStart !== null && targetStart > scrollTop + clientHeight * 0.5) {
    return 'jump_to_unread'
  }
  if (liveUnreadCount > 0 && awayFromBottom) return 'unread_to_bottom'
  if (liveUnreadCount === 0 && awayFromBottom) return 'scroll_to_bottom'
  return 'hidden'
}
