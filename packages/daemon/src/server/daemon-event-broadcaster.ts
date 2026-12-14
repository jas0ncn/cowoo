import { diagnosticErrorCode, CHIEF_THREAD_ID, type DaemonWsEvent } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { WebSocket } from 'ws'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import {
  isHiddenThread,
  threadIdForConnectorEvent
} from '../connectors/connector-native-group-visibility.js'
import type { DaemonLogWriter } from './daemon-log.js'
import { describeOperationalEvent } from './daemon-operational-events.js'
import { broadcastDaemonEvent } from './daemon-ws-upgrade.js'

export function createDaemonEventBroadcaster({
  db,
  clients,
  log,
  getConnectorManager,
  isChiefInternalResponse
}: {
  readonly db: DatabaseSync
  readonly clients: Set<WebSocket>
  readonly log?: DaemonLogWriter
  readonly getConnectorManager: () => ConnectorManager | null
  readonly isChiefInternalResponse: (messageId: string) => boolean
}) {
  const hiddenThreadIds = new Map<string, true>()

  return (event: DaemonWsEvent): void => {
    if (log) {
      const diagnostic = describeOperationalEvent(event)
      if (diagnostic) log(diagnostic)
    }
    const threadId = threadIdForConnectorEvent(event)
    if (threadId === CHIEF_THREAD_ID) {
      if (event.kind === 'message_created' || event.kind === 'message_updated') {
        if (event.message.turnAnchor) return
      }
      if (event.kind === 'agent_event' && isChiefInternalResponse(event.messageId)) return
      broadcastDaemonEvent(clients, event)
      return
    }
    const connectorManager = getConnectorManager()
    try {
      connectorManager?.handleDaemonEvent(event)
    } catch (error) {
      log?.({ event: 'connector_event_failed', code: diagnosticErrorCode(error) })
    }
    if (threadId && (hiddenThreadIds.has(threadId) || isHiddenThread(db, threadId))) {
      if (hiddenThreadIds.size >= 4_096)
        hiddenThreadIds.delete(hiddenThreadIds.keys().next().value!)
      hiddenThreadIds.set(threadId, true)
      return
    }
    broadcastDaemonEvent(clients, event)
    if (event.kind === 'thread_updated' && !event.thread.directAgentId) {
      void connectorManager?.onThreadRenamed(event.thread.id, event.thread.title)
    }
  }
}
