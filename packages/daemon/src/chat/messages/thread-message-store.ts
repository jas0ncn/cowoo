import { randomUUID } from 'node:crypto'
import type {
  ArtifactSelectionRef,
  DiffQuoteReference,
  Message,
  MessageAttachment,
  MessageOrigin,
  ThreadMessageCursor,
  ThreadMessagesPage
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { rowToMessage, type MessageRow } from '../../db/row-mappers.js'

export function createUserMessage(
  threadId: string,
  targetAgentId: string,
  content: string,
  now: number = Date.now(),
  attachments: readonly MessageAttachment[] = [],
  diffReferences: readonly DiffQuoteReference[] = [],
  recipientAgentIds: readonly string[] = [],
  origin?: MessageOrigin,
  artifactSelections: readonly ArtifactSelectionRef[] = []
): Message {
  return {
    id: randomUUID(),
    threadId,
    senderType: 'user',
    senderAgentId: null,
    targetAgentId,
    ...(recipientAgentIds.length > 0 ? { recipientAgentIds: [...recipientAgentIds] } : {}),
    content,
    attachments: [...attachments],
    ...(diffReferences.length > 0 ? { diffReferences: [...diffReferences] } : {}),
    ...(artifactSelections.length > 0 ? { artifactSelections: [...artifactSelections] } : {}),
    ...(origin ? { origin } : {}),
    steps: [],
    status: 'done',
    usage: null,
    createdAt: now,
    completedAt: now
  }
}

export function createStreamingAgentMessage(
  threadId: string,
  agentId: string,
  createdAt: number = Date.now(),
  discussionId?: string,
  replyToMessageId?: string
): Message {
  return {
    id: randomUUID(),
    threadId,
    senderType: 'agent',
    turnAnchor: true,
    ...(discussionId && { discussionId }),
    ...(replyToMessageId && { replyToMessageId }),
    senderAgentId: agentId,
    targetAgentId: null,
    content: '',
    attachments: [],
    steps: [],
    status: 'streaming',
    usage: null,
    createdAt,
    completedAt: null
  }
}

export function listThreadMessagesFromDb(
  db: DatabaseSync,
  threadId: string,
  limit = -1
): Message[] {
  const rows = db
    .prepare(
      'SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?'
    )
    .all(threadId, limit) as unknown as MessageRow[]
  return rows.map(rowToMessage)
}

export function listThreadMessagePage(
  db: DatabaseSync,
  threadId: string,
  [createdAt, rowId]: ThreadMessageCursor = [0, 0],
  excludeTurnAnchors = false
): ThreadMessagesPage {
  const pageSize = 100
  const rows = db
    .prepare(
      `SELECT *, rowid AS message_rowid FROM messages
     WHERE thread_id = ? AND (created_at, rowid) > (?, ?)
       ${excludeTurnAnchors ? 'AND turn_anchor = 0' : ''}
     ORDER BY created_at, rowid LIMIT ?`
    )
    .all(threadId, createdAt, rowId, pageSize + 1) as unknown as Array<
    MessageRow & { message_rowid: number }
  >
  const hasMore = rows.length > pageSize
  if (hasMore) rows.pop()
  const last = rows.at(-1)
  return {
    messages: rows.map(rowToMessage),
    nextCursor: hasMore && last ? `${last.created_at}:${last.message_rowid}` : null
  }
}

export function insertMessageRow(
  db: DatabaseSync,
  message: Message,
  relayId?: string,
  streamingOwnerId?: string
): void {
  db.prepare(
    `INSERT INTO messages
      (id, thread_id, sender_type, sender_agent_id, target_agent_id, recipient_agent_ids_json, content, attachments_json, diff_refs_json, origin_json, steps_json, status, usage_json, created_at, completed_at, turn_anchor, turn_id, relay_id, turn_model, turn_pending, steer_status, reply_to_message_id, quote_json, streaming_owner_id, streaming_owner_pid, screen_context_json, artifact_selections_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    message.id,
    message.threadId,
    message.senderType,
    message.senderAgentId,
    message.targetAgentId,
    JSON.stringify(message.recipientAgentIds ?? []),
    message.content,
    JSON.stringify(message.attachments ?? []),
    message.diffReferences?.length ? JSON.stringify(message.diffReferences) : null,
    message.origin ? JSON.stringify(message.origin) : null,
    JSON.stringify(message.steps),
    message.status,
    message.usage ? JSON.stringify(message.usage) : null,
    message.createdAt,
    message.completedAt,
    Number(Boolean(message.turnAnchor)),
    message.turnId ?? null,
    relayId ?? null,
    message.turnModel ?? null,
    Number(Boolean(message.turnPending)),
    message.steerStatus ?? null,
    message.replyToMessageId ?? null,
    message.quote ? JSON.stringify(message.quote) : null,
    streamingOwnerId ?? null,
    streamingOwnerId ? process.pid : null,
    message.screenContext ? JSON.stringify(message.screenContext) : null,
    message.artifactSelections?.length ? JSON.stringify(message.artifactSelections) : null
  )
}

export function updateMessageRow(db: DatabaseSync, message: Message): void {
  db.prepare(
    `UPDATE messages
     SET content = ?, steps_json = ?, status = ?, usage_json = ?, completed_at = ?, activity_json = ?,
         streaming_owner_id = NULL, streaming_owner_pid = NULL
     WHERE id = ?`
  ).run(
    message.content,
    JSON.stringify(message.steps),
    message.status,
    message.usage ? JSON.stringify(message.usage) : null,
    message.completedAt,
    message.activity ? JSON.stringify(message.activity) : null,
    message.id
  )
}
