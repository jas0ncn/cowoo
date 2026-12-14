import {
  CHIEF_AGENT_ID,
  type PrivateExchangeState,
  type PrivateInquiryRecord,
  type PrivateInquiryRecordEntry,
  type PrivateInquirySummary
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { PrivateInquiryError } from './private-inquiry-error.js'

/** User/Chief-only chronological record; other viewers are rejected. */
export function readPrivateInquiryRecord(
  db: DatabaseSync,
  coordinationId: string,
  viewer: 'user' | 'chief'
): PrivateInquiryRecord {
  if (viewer !== 'user' && viewer !== 'chief') {
    throw new PrivateInquiryError('forbidden', 'Record is visible to the user and Chief only')
  }
  const coordination = db
    .prepare('SELECT state FROM chief_private_coordinations WHERE id = ?')
    .get(coordinationId) as { state: PrivateInquiryRecord['state'] } | undefined
  if (!coordination) throw new PrivateInquiryError('not_found', 'Unknown coordination')
  const rows = db
    .prepare(
      `SELECT m.id AS message_id, m.sender_agent_id, m.target_agent_id, m.content, m.created_at,
                m.reply_to_message_id, s.project_id, s.recipient_agent_id, s.thread_id,
                e.id AS exchange_id, e.state, e.source_thread_ids_json, e.reply_message_id, e.reason, e.request_message_id
         FROM chief_private_sessions s
         JOIN messages m ON m.thread_id = s.thread_id
         JOIN chief_private_exchanges e ON e.request_message_id = m.id OR e.reply_message_id = m.id
         WHERE s.coordination_id = ? ORDER BY m.created_at, m.rowid`
    )
    .all(coordinationId) as unknown as Array<{
    message_id: string
    sender_agent_id: string
    target_agent_id: string | null
    content: string
    created_at: number
    project_id: string
    recipient_agent_id: string
    exchange_id: string
    state: PrivateExchangeState
    source_thread_ids_json: string
    reply_message_id: string | null
    reason: string | null
    request_message_id: string
  }>
  const names = new Map(
    (db.prepare('SELECT id, name FROM agents').all() as { id: string; name: string }[]).map((a) => [
      a.id,
      a.name
    ])
  )
  const nameOf = (id: string) => names.get(id) ?? id
  const entries: PrivateInquiryRecordEntry[] = rows.map((r) => ({
    messageId: r.message_id,
    exchangeId: r.exchange_id,
    projectId: r.project_id,
    senderAgentId: r.sender_agent_id,
    recipientAgentId: r.sender_agent_id === CHIEF_AGENT_ID ? r.recipient_agent_id : CHIEF_AGENT_ID,
    senderName: nameOf(r.sender_agent_id),
    recipientName: nameOf(
      r.sender_agent_id === CHIEF_AGENT_ID ? r.recipient_agent_id : CHIEF_AGENT_ID
    ),
    content: r.content,
    sourceThreadIds: JSON.parse(r.source_thread_ids_json) as string[],
    scope: 'chief_only',
    ...(r.reason && r.message_id === r.request_message_id ? { reason: r.reason } : {}),
    exchangeState: r.state,
    late: r.state === 'cancelled' && r.reply_message_id === r.message_id,
    createdAt: r.created_at
  }))
  return { coordinationId, state: coordination.state, entries }
}

/** Newest first; for the user's verification-record list. */
export function listPrivateInquiries(db: DatabaseSync): PrivateInquirySummary[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.state, c.request_message_id, c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM chief_private_exchanges e JOIN chief_private_sessions s ON s.thread_id = e.thread_id
          WHERE s.coordination_id = c.id) AS n
       FROM chief_private_coordinations c ORDER BY c.updated_at DESC LIMIT 100`
    )
    .all() as unknown as Array<{
    id: string
    state: PrivateInquirySummary['state']
    request_message_id: string | null
    created_at: number
    updated_at: number
    n: number
  }>
  return rows.map((r) => ({
    coordinationId: r.id,
    state: r.state,
    requestMessageId: r.request_message_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    exchangeCount: r.n
  }))
}
