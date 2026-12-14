import { CHIEF_THREAD_ID, type Message } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import {
  createStreamingAgentMessage,
  insertMessageRow
} from '../../chat/messages/thread-message-store.js'
import { discussionIdFromRelayId, withTransaction } from '../../db/row-mappers.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'

export function recordTurnMessage(
  db: DatabaseSync,
  request: Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number },
  daemonInstanceId: string,
  onPersist?: (messageId: string) => void
): Message {
  const agentMessage = createStreamingAgentMessage(
    request.thread.id,
    request.agent.id,
    request.createdAt,
    discussionIdFromRelayId(request.relayId)
  )
  if (request.thread.id === CHIEF_THREAD_ID) {
    agentMessage.turnAnchor = Boolean(request.chiefInternalReport)
    agentMessage.replyToMessageId = request.triggerMessageId
  }
  if (onPersist) {
    withTransaction(db, () => {
      insertMessageRow(db, agentMessage, request.relayId, daemonInstanceId)
      onPersist(agentMessage.id)
    })
  } else {
    insertMessageRow(db, agentMessage, request.relayId, daemonInstanceId)
  }
  return agentMessage
}
