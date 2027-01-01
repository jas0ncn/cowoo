import {
  MessageOriginSchema,
  WOO_AGENT_ID,
  type DaemonWsEvent,
  type MessageOrigin
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ThreadTurnRequest } from '../../coordinator/turns/thread-turn-input.js'
import { threadIdForConnectorEvent } from '../connector-native-group-visibility.js'
import { isTelegramGroupThread } from './telegram-group-store.js'

export function telegramOriginForMessage(
  db: DatabaseSync,
  messageId: string
): MessageOrigin | undefined {
  const row = db
    .prepare(`WITH RECURSIVE ancestry(id, depth) AS (
      VALUES (?, 0) UNION ALL
      SELECT COALESCE(m.turn_id, grant.request_id, dispatch.request_id, m.reply_to_message_id),
        ancestry.depth + 1
      FROM ancestry JOIN messages m ON m.id = ancestry.id
      LEFT JOIN telegram_owner_turn_grants grant ON grant.message_id = m.id
      LEFT JOIN woo_work_operations dispatch ON m.sender_agent_id = ? AND dispatch.kind = 'dispatch'
        AND json_extract(dispatch.result_json, '$.messageId') = m.id
      WHERE ancestry.depth < 32 AND m.sender_type = 'agent'
        AND COALESCE(m.turn_id, grant.request_id, dispatch.request_id, m.reply_to_message_id) IS NOT NULL
    ) SELECT origin_json FROM ancestry JOIN messages m ON m.id = ancestry.id
    WHERE m.sender_type = 'user' AND json_extract(origin_json, '$.provider') = 'telegram' LIMIT 1`)
    .get(messageId, WOO_AGENT_ID) as { origin_json: string } | undefined
  return row ? MessageOriginSchema.safeParse(JSON.parse(row.origin_json)).data : undefined
}

export function withTelegramRelayOrigin(
  db: DatabaseSync,
  request: ThreadTurnRequest
): ThreadTurnRequest {
  if (request.origin || !request.relayId || !request.triggerMessageId) return request
  const origin = telegramOriginForMessage(db, request.triggerMessageId)
  return origin ? { ...request, origin } : request
}

export function excludeFromLegacyConnectors(db: DatabaseSync, event: DaemonWsEvent): boolean {
  let messageId: string
  switch (event.kind) {
    case 'message_created':
    case 'message_updated':
      if (event.message.origin?.provider === 'telegram') return true
      messageId = event.message.id
      break
    case 'handoff_updated':
      messageId = event.handoff.sourceMessageId
      break
    case 'interaction_requested':
      messageId = event.interaction.messageId
      break
    default:
      return false
  }
  const threadId = threadIdForConnectorEvent(event)
  if (threadId && isTelegramGroupThread(db, threadId)) return true
  return Boolean(telegramOriginForMessage(db, messageId))
}
