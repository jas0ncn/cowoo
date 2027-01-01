import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  Agent,
  DiscussionNotice,
  DiscussionParticipant,
  HandoffEvent,
  Message,
  ThreadDiscussion
} from '@cowoo/shared'
import { insertAgentPublication } from '../../chat/messages/agent-publication.js'
import { insertMessageRow } from '../../chat/messages/thread-message-store.js'
import {
  pinTelegramDiscussionRequest,
  queueTelegramDiscussionSummary
} from '../../connectors/telegram/telegram-completion-queue.js'
import { withTransaction } from '../../db/row-mappers.js'
import { getActiveDiscussion, getDiscussionById } from './discussion-queries.js'

export {
  getActiveDiscussion,
  getDiscussionById,
  listDiscussionMessages,
  listThreadDiscussions,
  rowToDiscussionMessage,
  type DiscussionMessageRow
} from './discussion-queries.js'
export {
  evaluateDiscussionPeerGuard,
  MAX_DISCUSSION_P2P_MESSAGES,
  recordPeerMessage
} from './discussion-peer-guard.js'

export const MAX_DISCUSSION_HEARTBEATS = 5
export const DISCUSSION_HEARTBEAT_DELAY_MS = 20_000

export function appendMissingParticipants(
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

function insertDiscussionNoticeMessage(
  db: DatabaseSync,
  threadId: string,
  discussionNotice: DiscussionNotice,
  now: number
): Message {
  const message: Message = {
    id: randomUUID(),
    threadId,
    senderType: 'system',
    senderAgentId: null,
    targetAgentId: null,
    content: '',
    discussionNotice,
    steps: [],
    status: 'done',
    usage: null,
    createdAt: now,
    completedAt: now
  }
  insertMessageRow(db, message)
  db.prepare('UPDATE messages SET discussion_notice_json = ? WHERE id = ?').run(
    JSON.stringify(discussionNotice),
    message.id
  )
  return message
}

export function createOrJoinDiscussion(
  db: DatabaseSync,
  input: {
    readonly threadId: string
    readonly initiatorAgentId: string
    readonly initiatorAgentName?: string | null
    readonly topic: string
    readonly participantAgentIds: readonly string[]
    readonly anchorMessageId?: string | null
    readonly now?: number
  }
): {
  readonly created: boolean
  readonly discussion: ThreadDiscussion
  readonly noticeMessage?: Message
} {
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
    pinTelegramDiscussionRequest(db, id, input.threadId, input.anchorMessageId ?? null)
    const noticeMessage = insertDiscussionNoticeMessage(
      db,
      input.threadId,
      {
        kind: 'opened',
        discussionId: id,
        topic: input.topic,
        agentId: input.initiatorAgentId,
        agentName: input.initiatorAgentName ?? null
      },
      now
    )
    return { created: true, discussion: getDiscussionById(db, id)!, noticeMessage }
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
  readonly noticeMessage?: Message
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
      return { closed: true as const, alreadyClosed: true, discussion: existing }
    }

    const updated = getDiscussionById(db, input.discussionId)!
    const agentName = input.roster.find((agent) => agent.id === input.agentId)?.name ?? null
    const noticeMessage = insertDiscussionNoticeMessage(
      db,
      input.threadId,
      {
        kind: 'closed',
        discussionId: input.discussionId,
        topic: updated.topic,
        agentId: input.agentId,
        agentName
      },
      now
    )

    const publication = insertAgentPublication(
      db,
      {
        threadId: input.threadId,
        turnId: input.turnId,
        agentId: input.agentId,
        text: input.summary,
        now: now + 1,
        invocationId: input.invocationId
      },
      input.roster
    )

    db.prepare('UPDATE thread_discussions SET summary_message_id = ? WHERE id = ?').run(
      publication.message.id,
      input.discussionId
    )
    cancelPendingDeliveries(db, input.discussionId)
    queueTelegramDiscussionSummary(db, input.discussionId, publication.message.id)

    return {
      closed: true as const,
      alreadyClosed: false,
      discussion: getDiscussionById(db, input.discussionId)!,
      noticeMessage,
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
           guard_approved_at = ?,
           heartbeat_count = 0,
           updated_at = ?
       WHERE id = ?`
    ).run(now, now, discussionId)

    return getDiscussionById(db, discussionId)
  })
}

export function forceCloseDiscussion(
  db: DatabaseSync,
  discussionId: string,
  now = Date.now()
): { readonly discussion: ThreadDiscussion; readonly noticeMessage: Message } | null {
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
    cancelPendingDeliveries(db, discussionId)
    const discussion = getDiscussionById(db, discussionId)!
    const noticeMessage = insertDiscussionNoticeMessage(
      db,
      discussion.threadId,
      {
        kind: 'closed',
        discussionId: discussion.id,
        topic: discussion.topic,
        agentId: null,
        agentName: null
      },
      now
    )
    return { discussion, noticeMessage }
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

function cancelPendingDeliveries(db: DatabaseSync, discussionId: string) {
  db.prepare(`UPDATE discussion_messages SET delivery_status = 'cancelled'
     WHERE discussion_id = ? AND delivery_status IN ('queued', 'pending_confirm')`).run(
    discussionId
  )
}
