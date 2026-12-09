import { randomUUID } from 'node:crypto'
import type {
  Agent,
  DiffQuoteReference,
  Message,
  MessageAttachment,
  ThreadMessageCursor,
  ThreadMessagesPage,
  TransportKind
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { rowToMessage, type MessageRow } from '../db/row-mappers.js'
import type { SessionHandle } from '@cowoo/agent-engine'

export function createUserMessage(
  threadId: string,
  targetAgentId: string,
  content: string,
  now: number = Date.now(),
  attachments: readonly MessageAttachment[] = [],
  diffReferences: readonly DiffQuoteReference[] = [],
  recipientAgentIds: readonly string[] = []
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
  createdAt: number = Date.now()
): Message {
  return {
    id: randomUUID(),
    threadId,
    senderType: 'agent',
    turnAnchor: true,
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
    .prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC LIMIT ?')
    .all(threadId, limit) as unknown as MessageRow[]
  return rows.map(rowToMessage)
}

export function listThreadMessagePage(
  db: DatabaseSync,
  threadId: string,
  [createdAt, rowId]: ThreadMessageCursor = [0, 0]
): ThreadMessagesPage {
  const pageSize = 100
  const rows = db
    .prepare(
      `SELECT *, rowid AS message_rowid FROM messages
     WHERE thread_id = ? AND (created_at, rowid) > (?, ?)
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

export function reconcileOrphanedStreamingMessages(db: DatabaseSync): void {
  db.prepare(
    `UPDATE messages
     SET status = 'aborted', completed_at = COALESCE(completed_at, ?)
     WHERE status = 'streaming'`
  ).run(Date.now())
  db.exec('UPDATE messages SET turn_pending = 0 WHERE turn_pending = 1')
  db.prepare("UPDATE threads SET status = 'idle' WHERE status = 'running'").run()
}

export function insertMessageRow(db: DatabaseSync, message: Message, relayId?: string): void {
  db.prepare(
    `INSERT INTO messages
      (id, thread_id, sender_type, sender_agent_id, target_agent_id, recipient_agent_ids_json, content, attachments_json, diff_refs_json, steps_json, status, usage_json, created_at, completed_at, turn_anchor, turn_id, relay_id, turn_model, turn_pending)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
    JSON.stringify(message.steps),
    message.status,
    message.usage ? JSON.stringify(message.usage) : null,
    message.createdAt,
    message.completedAt,
    Number(Boolean(message.turnAnchor)),
    message.turnId ?? null,
    relayId ?? null,
    message.turnModel ?? null,
    Number(Boolean(message.turnPending))
  )
}

export function updateMessageRow(db: DatabaseSync, message: Message): void {
  db.prepare(
    `UPDATE messages
     SET content = ?, steps_json = ?, status = ?, usage_json = ?, completed_at = ?, activity_json = ?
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

export function loadAgentSessionHandle(
  db: DatabaseSync,
  threadId: string,
  agent: Agent
): SessionHandle | undefined {
  const row = db
    .prepare(
      `SELECT transport, engine, native_session_id
       FROM thread_agent_sessions
       WHERE thread_id = ? AND agent_id = ?`
    )
    .get(threadId, agent.id) as
    | { transport: TransportKind; engine: Agent['engine']; native_session_id: string }
    | undefined
  if (!row || row.transport !== agent.transport || row.engine !== agent.engine) {
    return undefined
  }
  return {
    transport: row.transport,
    engine: row.engine,
    nativeSessionId: row.native_session_id
  }
}

export function saveAgentSessionHandle(
  db: DatabaseSync,
  threadId: string,
  agent: Agent,
  nativeSessionId: string
): void {
  const now = Date.now()
  db.prepare(
    `INSERT INTO thread_agent_sessions (thread_id, agent_id, transport, engine, native_session_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id, agent_id) DO UPDATE SET
       transport = excluded.transport,
       engine = excluded.engine,
       native_session_id = excluded.native_session_id,
       updated_at = excluded.updated_at`
  ).run(threadId, agent.id, agent.transport, agent.engine, nativeSessionId, now)
  if (agent.engine === 'pi') {
    db.prepare('DELETE FROM pi_history_anchors WHERE thread_id = ? AND agent_id = ?').run(
      threadId,
      agent.id
    )
  }

  db.prepare(
    `INSERT OR IGNORE INTO owned_native_sessions (engine, native_session_id, created_at)
     VALUES (?, ?, ?)`
  ).run(agent.engine, nativeSessionId, now)
}
