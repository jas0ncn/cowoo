import type { DaemonWsEvent } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'

export function isHiddenThread(db: DatabaseSync, threadId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM threads WHERE id = ? AND hidden = 1').get(threadId))
}

export function threadIdForConnectorEvent(event: DaemonWsEvent): string | undefined {
  if ('threadId' in event) return event.threadId ?? undefined
  switch (event.kind) {
    case 'thread_updated':
      return event.thread.id
    case 'message_created':
    case 'message_updated':
      return event.message.threadId
    case 'handoff_updated':
      return event.handoff.threadId
    case 'interaction_requested':
      return event.interaction.threadId
    case 'agent_growth_event_created':
    case 'agent_growth_event_updated':
      return event.event.threadId ?? undefined
    default:
      return undefined
  }
}
