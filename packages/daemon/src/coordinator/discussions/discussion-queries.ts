import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  DiscussionDeliveryStatus,
  DiscussionMessage,
  DiscussionParticipant,
  DiscussionStatus,
  ThreadDiscussion
} from '@cowoo/shared'

export interface ThreadDiscussionRow {
  id: string
  thread_id: string
  topic: string
  initiator_agent_id: string
  status: DiscussionStatus
  participants_json: string
  anchor_message_id: string | null
  summary_message_id: string | null
  closed_by_agent_id: string | null
  message_count: number
  heartbeat_count: number
  waiting_for_human: number
  guard_reason: string | null
  created_at: number
  updated_at: number
  closed_at: number | null
}

export interface DiscussionMessageRow {
  id: string
  discussion_id: string
  thread_id: string
  from_agent_id: string
  to_agent_id: string
  pair_key: string
  content: string
  delivery_status: DiscussionDeliveryStatus
  invocation_id: string | null
  created_at: number
  dispatched_at: number | null
  sequence?: number
}

export function rowToThreadDiscussion(row: ThreadDiscussionRow): ThreadDiscussion {
  return {
    id: row.id,
    threadId: row.thread_id,
    topic: row.topic,
    initiatorAgentId: row.initiator_agent_id,
    status: row.status,
    participants: JSON.parse(row.participants_json) as DiscussionParticipant[],
    anchorMessageId: row.anchor_message_id,
    summaryMessageId: row.summary_message_id,
    closedByAgentId: row.closed_by_agent_id,
    messageCount: row.message_count,
    heartbeatCount: row.heartbeat_count,
    waitingForHuman: row.waiting_for_human === 1,
    guardReason: row.guard_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at
  }
}

export function rowToDiscussionMessage(row: DiscussionMessageRow): DiscussionMessage {
  return {
    id: row.id,
    discussionId: row.discussion_id,
    threadId: row.thread_id,
    fromAgentId: row.from_agent_id,
    toAgentId: row.to_agent_id,
    content: row.content,
    deliveryStatus: row.delivery_status,
    createdAt: row.created_at,
    dispatchedAt: row.dispatched_at
  }
}

export function getActiveDiscussion(db: DatabaseSync, threadId: string): ThreadDiscussion | null {
  const row = db
    .prepare(
      `SELECT * FROM thread_discussions
       WHERE thread_id = ? AND status IN ('open', 'paused_guard')
       LIMIT 1`
    )
    .get(threadId) as ThreadDiscussionRow | undefined
  return row ? rowToThreadDiscussion(row) : null
}

export function getDiscussionById(db: DatabaseSync, discussionId: string): ThreadDiscussion | null {
  const row = db.prepare('SELECT * FROM thread_discussions WHERE id = ?').get(discussionId) as
    | ThreadDiscussionRow
    | undefined
  return row ? rowToThreadDiscussion(row) : null
}

export function listThreadDiscussions(db: DatabaseSync, threadId: string): ThreadDiscussion[] {
  const rows = db
    .prepare(
      'SELECT * FROM thread_discussions WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC'
    )
    .all(threadId) as unknown as ThreadDiscussionRow[]
  return rows.map(rowToThreadDiscussion)
}

export function listDiscussionMessages(
  db: DatabaseSync,
  discussionId: string,
  options?: { readonly before?: string; readonly limit?: number }
): {
  readonly messages: DiscussionMessage[]
  readonly hasMore: boolean
  readonly nextBefore?: string
} {
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 40)
  const scope = createHash('sha256').update(discussionId).digest('base64url').slice(0, 16)
  const cursor = options?.before?.match(/^([\w-]{16}):(\d+):(\d+)$/)
  if (options?.before !== undefined && cursor?.[1] !== scope) {
    throw new Error('Invalid discussion history cursor.')
  }

  const rows = db
    .prepare(
      `SELECT *, rowid AS sequence FROM discussion_messages
       WHERE discussion_id = ? AND (created_at, rowid) < (?, ?)
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`
    )
    .all(
      discussionId,
      cursor ? Number(cursor[2]) : Number.MAX_SAFE_INTEGER,
      cursor ? Number(cursor[3]) : Number.MAX_SAFE_INTEGER,
      limit + 1
    ) as unknown as (DiscussionMessageRow & { sequence: number })[]

  const hasMore = rows.length > limit
  const page = rows.slice(0, limit)
  const oldest = page.at(-1)
  return {
    messages: page.toReversed().map(rowToDiscussionMessage),
    hasMore,
    ...(hasMore && oldest ? { nextBefore: `${scope}:${oldest.created_at}:${oldest.sequence}` } : {})
  }
}
