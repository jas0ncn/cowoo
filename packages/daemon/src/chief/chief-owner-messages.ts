import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  CHIEF_AGENT_ID,
  CHIEF_THREAD_ID,
  type ChiefSession,
  type Message,
  type MessageOrigin,
  type SendChiefMessageInput
} from '@cowoo/shared'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { validateMessageQuote } from '../chat/messages/validate-message-quote.js'
import { getThreadById } from '../chat/threads/thread-listing-sql.js'
import { withTransaction } from '../db/row-mappers.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { getChiefWorkReplacement } from './chief-work-goals.js'
import { resolveThreadAttachmentPath } from '../workspace/thread-attachments.js'

export function readChiefSession(db: DatabaseSync): ChiefSession {
  const thread = getThreadById(db, CHIEF_THREAD_ID)!
  const completion = db
    .prepare(`SELECT max(completed_at) AS at FROM messages
    WHERE thread_id = ? AND sender_type = 'agent' AND turn_anchor = 0 AND status IN ('done', 'error')`)
    .get(CHIEF_THREAD_ID)
  return {
    agentId: CHIEF_AGENT_ID,
    threadId: CHIEF_THREAD_ID,
    status: thread.status,
    lastCompletedAt: typeof completion?.at === 'number' ? completion.at : undefined
  }
}

export function recordChiefOwnerRequest(
  db: DatabaseSync,
  paths: CowooPaths,
  hasEngine: () => boolean,
  input: SendChiefMessageInput,
  origin?: MessageOrigin,
  replyToMessageId?: string
) {
  if (
    origin &&
    (!origin.chiefDirectOwner ||
      origin.senderTrustTier !== 'owner' ||
      !origin.externalChatId ||
      !origin.externalMessageId ||
      origin.nativeGroupBotId)
  ) {
    throw new Error('Chief only accepts verified Owner direct messages.')
  }
  for (const attachment of input.attachments ?? []) {
    resolveThreadAttachmentPath(paths, CHIEF_THREAD_ID, attachment.id)
  }
  if (!hasEngine()) throw new Error('Select an engine in Chief settings.')
  const quote = input.quote && validateMessageQuote(db, CHIEF_THREAD_ID, input.quote)
  const message = createUserMessage(
    CHIEF_THREAD_ID,
    CHIEF_AGENT_ID,
    input.content,
    Date.now(),
    input.attachments,
    [],
    [],
    origin
  )
  if (quote) message.quote = quote
  const replyTo = quote?.sourceMessageId ?? replyToMessageId
  if (replyTo) {
    if (
      !db
        .prepare(`SELECT 1 FROM messages WHERE id = ? AND thread_id = ?
      AND status = 'done' AND sender_type IN ('agent', 'user') AND turn_anchor = 0`)
        .get(replyTo, CHIEF_THREAD_ID)
    )
      throw new Error('Invalid Chief reply reference.')
    message.replyToMessageId = replyTo
  }
  const created = withTransaction(db, () => {
    if (
      origin &&
      db
        .prepare(`SELECT 1 FROM messages WHERE thread_id = ?
      AND json_extract(origin_json, '$.provider') = ?
      AND json_extract(origin_json, '$.externalMessageId') = ?`)
        .get(CHIEF_THREAD_ID, origin.provider, origin.externalMessageId ?? null)
    )
      return false
    insertMessageRow(db, message)
    db.prepare(
      `INSERT INTO chief_turns (id, request_message_id, reasoning_json) VALUES (?, ?, ?)`
    ).run(randomUUID(), message.id, input.reasoning ? JSON.stringify(input.reasoning) : null)
    return true
  })
  if (!created) return null
  return message
}

export function storeChiefPatrolUpdate(db: DatabaseSync, content: string): Message {
  const now = Date.now()
  const message: Message = {
    id: randomUUID(),
    threadId: CHIEF_THREAD_ID,
    senderType: 'agent',
    senderAgentId: CHIEF_AGENT_ID,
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

export function storeChiefReportUpdate(
  db: DatabaseSync,
  responseMessageId: string,
  content: string
) {
  return withTransaction(db, () => {
    const report = db
      .prepare(`SELECT turn.request_message_id, turn.owner_update_message_id
      FROM chief_turns turn JOIN messages source ON source.id = turn.source_message_id
      WHERE turn.response_message_id = ? AND turn.state = 'running'
      AND (EXISTS (SELECT 1 FROM chief_report_sources permission
        WHERE permission.request_message_id = turn.request_message_id
        AND permission.source_thread_id = turn.source_thread_id AND permission.agent_id = source.sender_agent_id)
        OR EXISTS (SELECT 1 FROM chief_private_exchanges e
          JOIN chief_private_sessions s ON s.thread_id = e.thread_id
          JOIN chief_private_coordinations c ON c.id = s.coordination_id
          WHERE e.reply_message_id = turn.source_message_id AND e.state = 'answered'
            AND c.state = 'active' AND c.confidential = 0))`)
      .get(responseMessageId)
    if (
      !report ||
      typeof report.request_message_id !== 'string' ||
      getChiefWorkReplacement(db, report.request_message_id)
    ) {
      throw new Error('This report is no longer authorized.')
    }
    if (typeof report.owner_update_message_id === 'string') {
      return { id: report.owner_update_message_id }
    }
    const now = Date.now()
    const message: Message = {
      id: randomUUID(),
      threadId: CHIEF_THREAD_ID,
      senderType: 'agent',
      senderAgentId: CHIEF_AGENT_ID,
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
      'UPDATE chief_turns SET owner_update_message_id = ? WHERE response_message_id = ?'
    ).run(message.id, responseMessageId)
    return { id: message.id, message }
  })
}

export function isChiefInternalResponse(db: DatabaseSync, messageId: string): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM messages
    WHERE id = ? AND thread_id = ? AND turn_anchor = 1`)
      .get(messageId, CHIEF_THREAD_ID)
  )
}
