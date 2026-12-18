import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  buildAgentPairKey,
  type DiscussionDeliveryStatus,
  type DiscussionMessage,
  type ThreadDiscussion
} from '@cowoo/shared'
import { withTransaction } from '../../db/row-mappers.js'
import {
  appendMissingParticipants,
  getDiscussionById,
  rowToDiscussionMessage,
  type DiscussionMessageRow
} from './discussion-store.js'

export const MAX_DISCUSSION_P2P_MESSAGES = 100

export const DISCUSSION_RATE_LIMIT_WINDOWS = [
  { label: '1m', windowMs: 60_000, maxConsecutive: 10 },
  { label: '10m', windowMs: 10 * 60_000, maxConsecutive: 20 },
  { label: '1h', windowMs: 60 * 60_000, maxConsecutive: 60 }
] as const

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
  const approvedRow = db
    .prepare('SELECT guard_approved_at FROM thread_discussions WHERE id = ?')
    .get(input.discussionId) as { guard_approved_at: number | null } | undefined
  const approvedAt = approvedRow?.guard_approved_at ?? null
  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS count FROM discussion_messages
       WHERE discussion_id = ? AND delivery_status <> 'cancelled'
         AND (? IS NULL OR created_at > ?)`
    )
    .get(input.discussionId, approvedAt, approvedAt) as { count: number }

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
  const baselineMs = Math.max(lastHumanRow?.last_user_at ?? 0, approvedAt ?? 0)

  for (const rule of DISCUSSION_RATE_LIMIT_WINDOWS) {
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

    const participantsJson = participantsChanged
      ? JSON.stringify(participants)
      : JSON.stringify(discussion.participants)

    if (guard.allowed) {
      db.prepare(
        `UPDATE thread_discussions
         SET participants_json = ?,
             message_count = message_count + 1,
             waiting_for_human = 0,
             heartbeat_count = 0,
             updated_at = ?
         WHERE id = ?`
      ).run(participantsJson, now, input.discussionId)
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
        participantsJson,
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
