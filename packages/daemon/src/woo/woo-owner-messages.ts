import { broadcastWooUpdate } from './woo-attention.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  WOO_AGENT_ID,
  WOO_THREAD_ID,
  type WooSession,
  type WooSettings,
  type Message,
  type MessageOrigin,
  type SendWooMessageInput
} from '@cowoo/shared'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { validateMessageQuote } from '../chat/messages/validate-message-quote.js'
import { getThreadById } from '../chat/threads/thread-listing-sql.js'
import { TelegramRequestStore } from '../connectors/telegram/telegram-request-store.js'
import { withTransaction } from '../db/row-mappers.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { getWooWorkReplacement } from './woo-work-goals.js'
import { resolveThreadAttachmentPath } from '../workspace/thread-attachments.js'

export function readWooSession(db: DatabaseSync): WooSession {
  const thread = getThreadById(db, WOO_THREAD_ID)!
  const completion = db
    .prepare(`SELECT max(completed_at) AS at FROM messages
    WHERE thread_id = ? AND sender_type = 'agent' AND turn_anchor = 0 AND status IN ('done', 'error')`)
    .get(WOO_THREAD_ID)
  return {
    agentId: WOO_AGENT_ID,
    threadId: WOO_THREAD_ID,
    status: thread.status,
    lastCompletedAt: typeof completion?.at === 'number' ? completion.at : undefined
  }
}

export function recordWooOwnerRequest(
  db: DatabaseSync,
  paths: CowooPaths,
  hasEngine: () => boolean,
  input: SendWooMessageInput,
  origin?: MessageOrigin,
  replyToMessageId?: string
) {
  const telegramRequest =
    origin?.provider === 'telegram' &&
    origin.telegram?.chatType === 'private' &&
    origin.telegram.bindingId === null &&
    origin.externalMessageId
      ? (db
          .prepare(`SELECT id FROM telegram_requests WHERE request_key = ? AND owner = 1 AND state = 'queued'
        AND thread_id = ? AND agent_id = ?`)
          .get(origin.externalMessageId, WOO_THREAD_ID, WOO_AGENT_ID) as { id: string } | undefined)
      : undefined
  if (
    origin &&
    (!(telegramRequest || (origin.provider === 'feishu' && origin.wooDirectOwner)) ||
      origin.senderTrustTier !== 'owner' ||
      !origin.externalChatId ||
      !origin.externalMessageId ||
      origin.nativeGroupBotId)
  ) {
    throw new Error('Woo only accepts verified Owner direct messages.')
  }
  for (const attachment of input.attachments ?? []) {
    resolveThreadAttachmentPath(paths, WOO_THREAD_ID, attachment.id)
  }
  if (!hasEngine()) throw new Error('Select an engine in Woo settings.')
  const quote = input.quote && validateMessageQuote(db, WOO_THREAD_ID, input.quote)
  const message = createUserMessage(
    WOO_THREAD_ID,
    WOO_AGENT_ID,
    input.content,
    Date.now(),
    input.attachments,
    [],
    [],
    origin
  )
  if (telegramRequest) message.id = telegramRequest.id
  if (quote) message.quote = quote
  const replyTo = quote?.sourceMessageId ?? replyToMessageId
  if (replyTo) {
    if (
      !db
        .prepare(`SELECT 1 FROM messages WHERE id = ? AND thread_id = ?
      AND status = 'done' AND sender_type IN ('agent', 'user') AND turn_anchor = 0`)
        .get(replyTo, WOO_THREAD_ID)
    )
      throw new Error('Invalid Woo reply reference.')
    message.replyToMessageId = replyTo
  }
  const created = withTransaction(db, () => {
    if (
      origin &&
      db
        .prepare(`SELECT 1 FROM messages WHERE thread_id = ?
      AND json_extract(origin_json, '$.provider') = ?
      AND json_extract(origin_json, '$.externalMessageId') = ?`)
        .get(WOO_THREAD_ID, origin.provider, origin.externalMessageId ?? null)
    )
      return false
    insertMessageRow(db, message)
    db.prepare(
      `INSERT INTO woo_turns (id, request_message_id, reasoning_json) VALUES (?, ?, ?)`
    ).run(randomUUID(), message.id, input.reasoning ? JSON.stringify(input.reasoning) : null)
    if (telegramRequest) new TelegramRequestStore(db).markSubmitted(telegramRequest.id, null)
    return true
  })
  if (!created) return null
  return message
}

export function storeWooPatrolUpdate(db: DatabaseSync, content: string, id: string): Message {
  const now = Date.now()
  const message: Message = {
    id,
    threadId: WOO_THREAD_ID,
    senderType: 'agent',
    senderAgentId: WOO_AGENT_ID,
    targetAgentId: null,
    content,
    steps: [],
    status: 'done',
    usage: null,
    createdAt: now,
    completedAt: now
  }
  insertMessageRow(db, message)
  return message
}

export function storeWooReportUpdate(db: DatabaseSync, responseMessageId: string, content: string) {
  return withTransaction(db, () => {
    const report = db
      .prepare(`SELECT turn.request_message_id, turn.owner_update_message_id
      FROM woo_turns turn JOIN messages source ON source.id = turn.source_message_id
      WHERE turn.response_message_id = ? AND turn.state = 'running'
      AND (EXISTS (SELECT 1 FROM woo_report_sources permission
        WHERE permission.request_message_id = turn.request_message_id
        AND permission.source_thread_id = turn.source_thread_id AND permission.agent_id = source.sender_agent_id)
        OR EXISTS (SELECT 1 FROM woo_private_exchanges e
          JOIN woo_private_sessions s ON s.thread_id = e.thread_id
          JOIN woo_private_coordinations c ON c.id = s.coordination_id
          WHERE e.reply_message_id = turn.source_message_id AND e.state = 'answered'
            AND c.state = 'active' AND c.confidential = 0))`)
      .get(responseMessageId)
    if (
      !report ||
      typeof report.request_message_id !== 'string' ||
      getWooWorkReplacement(db, report.request_message_id)
    ) {
      throw new Error('This report is no longer authorized.')
    }
    if (typeof report.owner_update_message_id === 'string') {
      return { id: report.owner_update_message_id }
    }
    const now = Date.now()
    const message: Message = {
      id: randomUUID(),
      threadId: WOO_THREAD_ID,
      senderType: 'agent',
      senderAgentId: WOO_AGENT_ID,
      targetAgentId: null,
      content,
      steps: [],
      status: 'done',
      usage: null,
      createdAt: now,
      completedAt: now,
      replyToMessageId: report.request_message_id
    }
    insertMessageRow(db, message)
    db.prepare(
      'UPDATE woo_turns SET owner_update_message_id = ? WHERE response_message_id = ?'
    ).run(message.id, responseMessageId)
    return { id: message.id, message }
  })
}

export function isWooInternalResponse(db: DatabaseSync, messageId: string): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM messages
    WHERE id = ? AND thread_id = ? AND turn_anchor = 1`)
      .get(messageId, WOO_THREAD_ID)
  )
}

export function publishPatrolUpdate(
  db: DatabaseSync,
  id: string,
  content: string,
  broadcast: (e: import('@cowoo/shared').DaemonWsEvent) => void,
  initiative?: WooSettings['initiative']
) {
  if (db.prepare('SELECT 1 FROM messages WHERE id=? AND thread_id=?').get(id, WOO_THREAD_ID))
    return id
  const message = storeWooPatrolUpdate(db, content, id)
  broadcastWooUpdate(db, message, broadcast, initiative)
  return message.id
}
