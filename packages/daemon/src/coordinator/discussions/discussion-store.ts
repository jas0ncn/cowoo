import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  buildAgentPairKey,
  HANDOFF_RATE_LIMIT_WINDOWS,
  type Agent,
  type DiscussionDeliveryStatus,
  type DiscussionMessage,
  type DiscussionParticipant,
  type DiscussionStatus,
  type HandoffEvent,
  type Message,
  type ThreadDiscussion
} from '@cowoo/shared'
import { insertAgentPublication } from '../../chat/messages/agent-publication.js'
import { withTransaction } from '../../db/row-mappers.js'

export const MAX_DISCUSSION_P2P_MESSAGES = 30
export const MAX_DISCUSSION_HEARTBEATS = 3
export const DISCUSSION_HEARTBEAT_DELAY_MS = 20_000

interface ThreadDiscussionRow {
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

interface DiscussionMessageRow {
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

function rowToThreadDiscussion(row: ThreadDiscussionRow): ThreadDiscussion {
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

function rowToDiscussionMessage(row: DiscussionMessageRow): DiscussionMessage {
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

function appendMissingParticipants(
  participants: DiscussionParticipant[],
  agentIds: readonly string[],
  now: number,
  initiatorAgentId?: string
): { readonly updated: DiscussionParticipant[]; readonly changed: boolean } {
  const existing = new Set(participants.map((item) => item.agentId))
  const next = [...participants]
  let changed = false
  for (const agentId of agentIds) {
    if (existing.has(agentId)) continue
    existing.add(agentId)
    next.push({
      agentId,
      joinedAt: now,
      role: agentId === initiatorAgentId ? 'initiator' : 'member'
    })
    changed = true
  }
  return { updated: next, changed }
}

export function createOrJoinDiscussion(
  db: DatabaseSync,
  input: {
    readonly threadId: string
    readonly initiatorAgentId: string
    readonly topic: string
    readonly participantAgentIds: readonly string[]
    readonly anchorMessageId?: string | null
    readonly now?: number
  }
): { readonly created: boolean; readonly discussion: ThreadDiscussion } {
  const now = input.now ?? Date.now()
  return withTransaction(db, () => {
    const existing = getActiveDiscussion(db, input.threadId)
    if (existing) {
      const { updated, changed } = appendMissingParticipants(
        existing.participants,
        [input.initiatorAgentId, ...input.participantAgentIds],
        now
      )
      if (!changed) return { created: false, discussion: existing }
      db.prepare(
        'UPDATE thread_discussions SET participants_json = ?, updated_at = ? WHERE id = ?'
      ).run(JSON.stringify(updated), now, existing.id)
      return { created: false, discussion: getDiscussionById(db, existing.id)! }
    }

    const { updated: participants } = appendMissingParticipants(
      [],
      [input.initiatorAgentId, ...input.participantAgentIds],
      now,
      input.initiatorAgentId
    )
    const id = randomUUID()
    db.prepare(
      `INSERT INTO thread_discussions (
        id, thread_id, topic, initiator_agent_id, status, participants_json,
        anchor_message_id, summary_message_id, closed_by_agent_id,
        message_count, heartbeat_count, waiting_for_human, guard_reason,
        created_at, updated_at, closed_at
      ) VALUES (?, ?, ?, ?, 'open', ?, ?, NULL, NULL, 0, 0, 0, NULL, ?, ?, NULL)`
    ).run(
      id,
      input.threadId,
      input.topic,
      input.initiatorAgentId,
      JSON.stringify(participants),
      input.anchorMessageId ?? null,
      now,
      now
    )
    return { created: true, discussion: getDiscussionById(db, id)! }
  })
}

export function evaluateDiscussionPeerGuard(
  db: DatabaseSync,
  input: {
    readonly discussionId: string
    readonly threadId: string
    readonly fromAgentId: string
    readonly toAgentId: string
    readonly nowMs?: number
    readonly maxMessages?: number
  }
): { readonly allowed: boolean; readonly reason?: string } {
  const maxMessages = input.maxMessages ?? MAX_DISCUSSION_P2P_MESSAGES
  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS count FROM discussion_messages
       WHERE discussion_id = ? AND delivery_status <> 'cancelled'`
    )
    .get(input.discussionId) as { count: number }

  if (totalRow.count >= maxMessages) {
    return {
      allowed: false,
      reason: `Discussion peer messages reached ${totalRow.count}/${maxMessages} limit.`
    }
  }

  const nowMs = input.nowMs ?? Date.now()
  const pairKey = buildAgentPairKey(input.fromAgentId, input.toAgentId)
  const lastHumanRow = db
    .prepare(
      `SELECT MAX(created_at) AS last_user_at
       FROM messages
       WHERE thread_id = ? AND sender_type = 'user'`
    )
    .get(input.threadId) as { last_user_at: number | null } | undefined
  const baselineMs = lastHumanRow?.last_user_at ?? 0

  for (const rule of HANDOFF_RATE_LIMIT_WINDOWS) {
    const windowFloorMs = Math.max(baselineMs, nowMs - rule.windowMs)
    const handoffCount = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM handoff_events
         WHERE thread_id = ?
           AND pair_key = ?
           AND status = 'dispatched'
           AND COALESCE(dispatched_at, created_at) > ?
           AND COALESCE(dispatched_at, created_at) <= ?`
      )
      .get(input.threadId, pairKey, windowFloorMs, nowMs) as { count: number }

    const peerCount = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM discussion_messages
         WHERE thread_id = ?
           AND pair_key = ?
           AND delivery_status = 'dispatched'
           AND COALESCE(dispatched_at, created_at) > ?
           AND COALESCE(dispatched_at, created_at) <= ?`
      )
      .get(input.threadId, pairKey, windowFloorMs, nowMs) as { count: number }

    const combined = handoffCount.count + peerCount.count
    if (combined >= rule.maxConsecutive) {
      return {
        allowed: false,
        reason: `Consecutive exchanges between ${pairKey} reached ${combined}/${rule.maxConsecutive} within ${rule.label}`
      }
    }
  }

  return { allowed: true }
}

export function recordPeerMessage(
  db: DatabaseSync,
  input: {
    readonly discussionId: string
    readonly threadId: string
    readonly fromAgentId: string
    readonly toAgentId: string
    readonly content: string
    readonly invocationId?: string
    readonly now?: number
    readonly maxMessages?: number
  }
): {
  readonly discussion: ThreadDiscussion
  readonly message: DiscussionMessage
  readonly guarded: boolean
  readonly guardReason?: string
  readonly duplicate: boolean
} {
  const now = input.now ?? Date.now()
  return withTransaction(db, () => {
    const discussion = getDiscussionById(db, input.discussionId)
    if (!discussion || discussion.threadId !== input.threadId) {
      throw new Error('Discussion not found in this thread.')
    }
    if (discussion.status === 'closed') {
      throw new Error('Discussion is already closed.')
    }
    if (discussion.status === 'paused_guard') {
      throw new Error(
        discussion.guardReason ?? 'Discussion is paused by guardrail awaiting human confirmation.'
      )
    }

    if (input.invocationId) {
      const existingMsg = db
        .prepare(
          'SELECT * FROM discussion_messages WHERE discussion_id = ? AND invocation_id = ? LIMIT 1'
        )
        .get(input.discussionId, input.invocationId) as DiscussionMessageRow | undefined
      if (existingMsg) {
        return {
          discussion,
          message: rowToDiscussionMessage(existingMsg),
          guarded: existingMsg.delivery_status === 'pending_confirm',
          ...(discussion.guardReason ? { guardReason: discussion.guardReason } : {}),
          duplicate: true
        }
      }
    }

    const { updated: participants, changed: participantsChanged } = appendMissingParticipants(
      discussion.participants,
      [input.fromAgentId, input.toAgentId],
      now
    )

    const guard = evaluateDiscussionPeerGuard(db, {
      discussionId: input.discussionId,
      threadId: input.threadId,
      fromAgentId: input.fromAgentId,
      toAgentId: input.toAgentId,
      nowMs: now,
      maxMessages: input.maxMessages
    })

    const messageId = randomUUID()
    const pairKey = buildAgentPairKey(input.fromAgentId, input.toAgentId)
    const deliveryStatus: DiscussionDeliveryStatus = guard.allowed ? 'queued' : 'pending_confirm'

    db.prepare(
      `INSERT INTO discussion_messages (
        id, discussion_id, thread_id, from_agent_id, to_agent_id, pair_key,
        content, delivery_status, invocation_id, created_at, dispatched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      messageId,
      input.discussionId,
      input.threadId,
      input.fromAgentId,
      input.toAgentId,
      pairKey,
      input.content,
      deliveryStatus,
      input.invocationId ?? null,
      now
    )

    if (guard.allowed) {
      db.prepare(
        `UPDATE thread_discussions
         SET participants_json = ?,
             message_count = message_count + 1,
             waiting_for_human = 0,
             heartbeat_count = 0,
             updated_at = ?
         WHERE id = ?`
      ).run(
        participantsChanged
          ? JSON.stringify(participants)
          : JSON.stringify(discussion.participants),
        now,
        input.discussionId
      )
    } else {
      db.prepare(
        `UPDATE thread_discussions
         SET participants_json = ?,
             status = 'paused_guard',
             guard_reason = ?,
             message_count = message_count + 1,
             waiting_for_human = 0,
             updated_at = ?
         WHERE id = ?`
      ).run(
        participantsChanged
          ? JSON.stringify(participants)
          : JSON.stringify(discussion.participants),
        guard.reason ?? 'Discussion guardrail triggered. Approve to continue.',
        now,
        input.discussionId
      )
    }

    const updatedDiscussion = getDiscussionById(db, input.discussionId)!
    const msgRow = db
      .prepare('SELECT * FROM discussion_messages WHERE id = ?')
      .get(messageId) as unknown as DiscussionMessageRow

    return {
      discussion: updatedDiscussion,
      message: rowToDiscussionMessage(msgRow),
      guarded: !guard.allowed,
      ...(guard.reason ? { guardReason: guard.reason } : {}),
      duplicate: false
    }
  })
}

export function closeDiscussionAtomically(
  db: DatabaseSync,
  input: {
    readonly discussionId: string
    readonly threadId: string
    readonly turnId: string
    readonly agentId: string
    readonly summary: string
    readonly roster: readonly Pick<Agent, 'id' | 'name'>[]
    readonly now?: number
    readonly invocationId?: string
  }
): {
  readonly closed: true
  readonly alreadyClosed: boolean
  readonly discussion: ThreadDiscussion
  readonly summaryMessage?: Message
  readonly delivery?: HandoffEvent | null
} {
  const now = input.now ?? Date.now()
  return withTransaction(db, () => {
    const result = db
      .prepare(
        `UPDATE thread_discussions
         SET status = 'closed',
             closed_by_agent_id = ?,
             closed_at = ?,
             updated_at = ?,
             waiting_for_human = 0,
             guard_reason = NULL
         WHERE id = ? AND thread_id = ? AND status IN ('open', 'paused_guard')`
      )
      .run(input.agentId, now, now, input.discussionId, input.threadId)

    if (result.changes === 0) {
      const existing = getDiscussionById(db, input.discussionId)
      if (!existing || existing.threadId !== input.threadId) {
        throw new Error('Discussion not found in this thread.')
      }
      return {
        closed: true as const,
        alreadyClosed: true,
        discussion: existing
      }
    }

    const publication = insertAgentPublication(
      db,
      {
        threadId: input.threadId,
        turnId: input.turnId,
        agentId: input.agentId,
        text: input.summary,
        now,
        invocationId: input.invocationId
      },
      input.roster
    )

    db.prepare('UPDATE thread_discussions SET summary_message_id = ? WHERE id = ?').run(
      publication.message.id,
      input.discussionId
    )
    db.prepare('DELETE FROM discussion_messages WHERE discussion_id = ?').run(input.discussionId)

    return {
      closed: true as const,
      alreadyClosed: false,
      discussion: getDiscussionById(db, input.discussionId)!,
      summaryMessage: publication.message,
      delivery: publication.delivery
    }
  })
}

export function approvePausedDiscussion(
  db: DatabaseSync,
  discussionId: string,
  now = Date.now()
): ThreadDiscussion | null {
  return withTransaction(db, () => {
    const existing = getDiscussionById(db, discussionId)
    if (!existing || existing.status !== 'paused_guard') return null

    db.prepare(
      `UPDATE discussion_messages
       SET delivery_status = 'queued'
       WHERE discussion_id = ? AND delivery_status = 'pending_confirm'`
    ).run(discussionId)

    db.prepare(
      `UPDATE thread_discussions
       SET status = 'open',
           guard_reason = NULL,
           heartbeat_count = 0,
           updated_at = ?
       WHERE id = ?`
    ).run(now, discussionId)

    return getDiscussionById(db, discussionId)
  })
}

export function forceCloseDiscussion(
  db: DatabaseSync,
  discussionId: string,
  now = Date.now()
): ThreadDiscussion | null {
  return withTransaction(db, () => {
    const result = db
      .prepare(
        `UPDATE thread_discussions
         SET status = 'closed',
             closed_at = ?,
             updated_at = ?,
             waiting_for_human = 0,
             guard_reason = NULL
         WHERE id = ? AND status IN ('open', 'paused_guard')`
      )
      .run(now, now, discussionId)
    if (result.changes === 0) return null
    db.prepare('DELETE FROM discussion_messages WHERE discussion_id = ?').run(discussionId)
    return getDiscussionById(db, discussionId)
  })
}

export function setDiscussionWaitingForHuman(
  db: DatabaseSync,
  threadId: string,
  waiting: boolean,
  now = Date.now()
): ThreadDiscussion | null {
  return withTransaction(db, () => {
    const active = getActiveDiscussion(db, threadId)
    if (!active) return null
    const nextWaiting = waiting ? 1 : 0
    if (active.waitingForHuman === waiting && (!waiting ? active.heartbeatCount === 0 : true)) {
      return null
    }
    db.prepare(
      `UPDATE thread_discussions
       SET waiting_for_human = ?,
           heartbeat_count = CASE WHEN ? = 0 THEN 0 ELSE heartbeat_count END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextWaiting, nextWaiting, now, active.id)
    return getDiscussionById(db, active.id)
  })
}

export function incrementDiscussionHeartbeat(
  db: DatabaseSync,
  discussionId: string,
  now = Date.now()
): ThreadDiscussion | null {
  db.prepare(
    `UPDATE thread_discussions
     SET heartbeat_count = heartbeat_count + 1,
         updated_at = ?
     WHERE id = ? AND status = 'open'`
  ).run(now, discussionId)
  return getDiscussionById(db, discussionId)
}
