import type { DaemonWsEvent } from '@cowoo/shared'
export function collectPublishedTurns(events: readonly DaemonWsEvent[]) {
  const publishedTurnIds = new Set<string>()
  for (const event of events) {
    if (
      (event.kind === 'message_created' || event.kind === 'message_updated') &&
      event.message.turnId
    ) {
      publishedTurnIds.add(event.message.turnId)
    }
  }
  return publishedTurnIds
}
