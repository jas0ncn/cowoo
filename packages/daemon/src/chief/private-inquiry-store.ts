import { randomUUID } from 'node:crypto'
import { CHIEF_AGENT_ID, type Message, type PrivateExchangeState } from '@cowoo/shared'
import { insertMessageRow } from '../chat/messages/thread-message-store.js'
import { PrivateInquiryError } from './private-inquiry-error.js'
import { withTransaction } from '../db/row-mappers.js'
import {
  EXCHANGE_SQL,
  PrivateInquiryLookups,
  deriveCoordinationId,
  toView,
  type ExchangeRow,
  type ExchangeView
} from './private-inquiry-lookups.js'
export { deriveCoordinationId, type ExchangeView }

export { PrivateInquiryError }

export interface RecoveryPlan {
  readonly requeued: number
  readonly sessionThreadIds: string[]
}

export interface AskInput {
  /** Stable origin: the delegation message id or the patrol event that surfaced the issue. */
  readonly originKey?: string
  /** Chief-thread message that started the matter; replies are queued back against it. */
  readonly requestMessageId?: string
  /** Continue an existing coordination (follow-up on another day); must be active. */
  readonly coordinationId?: string
  readonly projectId: string
  readonly recipientAgentId: string
  readonly content: string
  /** Project threads the recipient may read (read-only) to verify the answer. */
  readonly sourceThreadIds?: readonly string[]
  /** Why this matter could not stay in its original thread (shown in the record). */
  readonly reason?: string
  /** Same key => same exchange; protects against repeated sends after restarts. */
  readonly idempotencyKey: string
}

function newMessage(
  partial: Partial<Message> & Pick<Message, 'threadId' | 'senderType' | 'content'>
): Message {
  const now = Date.now()
  return {
    id: randomUUID(),
    senderAgentId: null,
    targetAgentId: null,
    steps: [],
    status: 'done',
    usage: null,
    createdAt: now,
    completedAt: now,
    ...partial
  }
}

/**
 * Chief private-inquiry lifecycle. Pure SQLite state: engine dispatch, notification and any
 * delivery to Chief are done by callers using the returned views.
 */
export class PrivateInquiryStore extends PrivateInquiryLookups {
  ask(input: AskInput): ExchangeView {
    return withTransaction(this.db, () => {
      const coordinationId =
        input.coordinationId ??
        (input.originKey ? deriveCoordinationId(input.originKey) : undefined)
      if (!coordinationId) throw new PrivateInquiryError('not_found', 'Missing coordination origin')
      const now = Date.now()
      const coordination = this.db
        .prepare('SELECT confidential, state FROM chief_private_coordinations WHERE id = ?')
        .get(coordinationId) as { confidential: number; state: string } | undefined
      if (coordination?.confidential) {
        throw new PrivateInquiryError('confidential', 'Confidential matters are only for the user')
      }
      if (!coordination && input.coordinationId) {
        throw new PrivateInquiryError('not_found', 'Unknown coordination')
      }
      if (coordination && coordination.state !== 'active') {
        throw new PrivateInquiryError('coordination_inactive', 'Coordination is no longer active')
      }
      this.assertRecipient(input.projectId, input.recipientAgentId)
      this.assertSourceThreads(input.projectId, input.sourceThreadIds ?? [])
      const existing = this.db
        .prepare(`${EXCHANGE_SQL} WHERE e.idempotency_key = ?`)
        .get(input.idempotencyKey) as ExchangeRow | undefined
      if (existing) {
        if (
          existing.coordination_id !== coordinationId ||
          existing.project_id !== input.projectId ||
          existing.recipient_agent_id !== input.recipientAgentId
        ) {
          throw new PrivateInquiryError(
            'bad_state',
            'Idempotency key belongs to a different inquiry'
          )
        }
        return toView(existing)
      }
      if (!coordination) {
        this.db
          .prepare(
            `INSERT INTO chief_private_coordinations (id, request_message_id, created_at, updated_at) VALUES (?, ?, ?, ?)`
          )
          .run(coordinationId, input.requestMessageId ?? null, now, now)
      }
      const session = this.ensureSession(
        coordinationId,
        input.projectId,
        input.recipientAgentId,
        input.sourceThreadIds ?? [],
        now
      )
      const threadId = session.threadId
      const message = newMessage({
        threadId,
        senderType: 'agent',
        senderAgentId: CHIEF_AGENT_ID,
        targetAgentId: input.recipientAgentId,
        recipientAgentIds: [input.recipientAgentId],
        content: input.content,
        createdAt: now,
        completedAt: now
      })
      insertMessageRow(this.db, message)
      const id = randomUUID()
      this.db
        .prepare(
          `INSERT INTO chief_private_exchanges
           (id, idempotency_key, thread_id, request_message_id, source_thread_ids_json, reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.idempotencyKey,
          threadId,
          message.id,
          JSON.stringify(input.sourceThreadIds ?? []),
          input.reason ?? null,
          now,
          now
        )
      return { ...this.requireView(id), reusedSession: session.reused }
    })
  }

  markConfidential(originKey: string): void {
    const id = deriveCoordinationId(originKey)
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO chief_private_coordinations (id, confidential, created_at, updated_at)
         VALUES (?, 1, ?, ?) ON CONFLICT(id) DO UPDATE SET confidential = 1, updated_at = excluded.updated_at`
      )
      .run(id, now, now)
  }

  /** Serial per session: null while another exchange is in flight. */
  claimNext(threadId: string): ExchangeView | null {
    return withTransaction(this.db, () => {
      const busy = this.db
        .prepare(
          `SELECT 1 FROM chief_private_exchanges WHERE thread_id = ? AND state = 'dispatched'`
        )
        .get(threadId)
      if (busy) return null
      const row = this.db
        .prepare(
          `${EXCHANGE_SQL} JOIN chief_private_coordinations c ON c.id = s.coordination_id
           WHERE e.thread_id = ? AND e.state = 'queued' AND c.state = 'active' AND c.confidential = 0
           ORDER BY e.created_at, e.rowid LIMIT 1`
        )
        .get(threadId) as ExchangeRow | undefined
      if (!row) return null
      this.setState(row.id, 'dispatched', { attempt: true })
      return this.requireView(row.id)
    })
  }

  /** Records the recipient's answer. Returns deliver=false for stale replies after cancellation. */
  recordReply(
    exchangeId: string,
    replierAgentId: string,
    content: string
  ): { readonly deliver: boolean; readonly replyMessageId: string } {
    return withTransaction(this.db, () => {
      const row = this.requireRow(exchangeId)
      if (replierAgentId !== row.recipient_agent_id) {
        throw new PrivateInquiryError('forbidden', 'Only the recipient can answer')
      }
      if (row.state === 'answered') throw new PrivateInquiryError('bad_state', 'Already answered')
      const coordination = this.db
        .prepare('SELECT state, confidential FROM chief_private_coordinations WHERE id = ?')
        .get(row.coordination_id) as { state: string; confidential: number }
      const live =
        coordination.state === 'active' && !coordination.confidential && row.state === 'dispatched'
      const reply = newMessage({
        threadId: row.thread_id,
        senderType: 'agent',
        senderAgentId: replierAgentId,
        replyToMessageId: row.request_message_id,
        content
      })
      insertMessageRow(this.db, reply)
      this.db
        .prepare(
          `UPDATE chief_private_exchanges SET reply_message_id = ?, state = ?, updated_at = ? WHERE id = ?`
        )
        .run(reply.id, live ? 'answered' : 'cancelled', Date.now(), exchangeId)
      return { deliver: live, replyMessageId: reply.id }
    })
  }

  markReplyDelivered(exchangeId: string): void {
    this.db
      .prepare(
        `UPDATE chief_private_exchanges SET reply_delivered = 1, updated_at = ? WHERE id = ?`
      )
      .run(Date.now(), exchangeId)
  }

  fail(exchangeId: string, error: string): void {
    const res = this.db
      .prepare(
        `UPDATE chief_private_exchanges SET last_error = ?, updated_at = ?,
           state = CASE WHEN (SELECT c.state FROM chief_private_coordinations c
             JOIN chief_private_sessions s ON s.coordination_id = c.id
             WHERE s.thread_id = chief_private_exchanges.thread_id) = 'active' THEN 'failed' ELSE 'cancelled' END
         WHERE id = ? AND state IN ('queued', 'dispatched')`
      )
      .run(error.slice(0, 500), Date.now(), exchangeId)
    if (res.changes === 0) throw new PrivateInquiryError('bad_state', 'Exchange is not in flight')
  }

  /** Retry re-queues only failed exchanges of a still-active coordination. */
  retry(exchangeId: string): ExchangeView {
    return withTransaction(this.db, () => {
      const row = this.requireRow(exchangeId)
      const coordination = this.db
        .prepare('SELECT state, confidential FROM chief_private_coordinations WHERE id = ?')
        .get(row.coordination_id) as { state: string; confidential: number }
      if (coordination.confidential) {
        throw new PrivateInquiryError('confidential', 'Confidential matters are only for the user')
      }
      if (coordination.state !== 'active') {
        throw new PrivateInquiryError('coordination_inactive', 'Coordination is no longer active')
      }
      if (row.state !== 'failed')
        throw new PrivateInquiryError('bad_state', 'Only failed exchanges retry')
      this.setState(exchangeId, 'queued')
      return this.requireView(exchangeId)
    })
  }

  /** User cancel, redirect or revoked permission. Queued work is dropped; late replies are kept but never delivered. */
  endCoordination(originKey: string, state: 'cancelled' | 'superseded' | 'closed'): void {
    this.endCoordinationById(deriveCoordinationId(originKey), state)
  }

  endCoordinationById(id: string, state: 'cancelled' | 'superseded' | 'closed'): void {
    withTransaction(this.db, () => {
      const now = Date.now()
      this.db
        .prepare(
          `INSERT INTO chief_private_coordinations (id, state, created_at, updated_at)
           VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state,
           updated_at = excluded.updated_at WHERE chief_private_coordinations.state = 'active'`
        )
        .run(id, state, now, now)
      this.db
        .prepare(
          `UPDATE chief_private_exchanges SET state = 'cancelled', updated_at = ?
           WHERE state IN ('queued', 'dispatched', 'failed') AND thread_id IN
             (SELECT thread_id FROM chief_private_sessions WHERE coordination_id = ?)`
        )
        .run(now, id)
      // Release resume handles; the message record stays for the user.
      this.db
        .prepare(
          `DELETE FROM thread_agent_sessions WHERE thread_id IN
             (SELECT thread_id FROM chief_private_sessions WHERE coordination_id = ?)`
        )
        .run(id)
    })
  }

  /**
   * After a daemon restart nothing is really in flight. Read-only questions are safe to ask
   * again, but only for coordinations that are still active.
   */
  recover(): RecoveryPlan {
    const res = this.db
      .prepare(
        `UPDATE chief_private_exchanges SET state = CASE WHEN EXISTS (
             SELECT 1 FROM chief_private_sessions s JOIN chief_private_coordinations c ON c.id = s.coordination_id
             WHERE s.thread_id = chief_private_exchanges.thread_id AND c.state = 'active')
           THEN 'queued' ELSE 'cancelled' END, updated_at = ?
         WHERE state = 'dispatched'`
      )
      .run(Date.now())
    const rows = this.db
      .prepare(`SELECT DISTINCT thread_id FROM chief_private_exchanges WHERE state = 'queued'`)
      .all() as { thread_id: string }[]
    return { requeued: Number(res.changes), sessionThreadIds: rows.map((r) => r.thread_id) }
  }

  private requireRow(id: string): ExchangeRow {
    const row = this.db.prepare(`${EXCHANGE_SQL} WHERE e.id = ?`).get(id) as ExchangeRow | undefined
    if (!row) throw new PrivateInquiryError('not_found', 'Unknown exchange')
    return row
  }

  private requireView(id: string): ExchangeView {
    return toView(this.requireRow(id))
  }

  private setState(
    id: string,
    state: PrivateExchangeState,
    opts: { attempt?: boolean } = {}
  ): void {
    this.db
      .prepare(
        `UPDATE chief_private_exchanges SET state = ?, attempts = attempts + ?, updated_at = ? WHERE id = ?`
      )
      .run(state, opts.attempt ? 1 : 0, Date.now(), id)
  }

  private ensureSession(
    coordinationId: string,
    projectId: string,
    recipientAgentId: string,
    allowed: readonly string[],
    now: number
  ): { threadId: string; reused: boolean } {
    const found = this.db
      .prepare(
        `SELECT thread_id, allowed_thread_ids_json FROM chief_private_sessions
         WHERE coordination_id = ? AND project_id = ? AND recipient_agent_id = ?`
      )
      .get(coordinationId, projectId, recipientAgentId) as
      | { thread_id: string; allowed_thread_ids_json: string }
      | undefined
    if (found) {
      const merged = [
        ...new Set([...(JSON.parse(found.allowed_thread_ids_json) as string[]), ...allowed])
      ]
      this.db
        .prepare(
          'UPDATE chief_private_sessions SET allowed_thread_ids_json = ? WHERE thread_id = ?'
        )
        .run(JSON.stringify(merged), found.thread_id)
      return { threadId: found.thread_id, reused: true }
    }
    const threadId = randomUUID()
    this.db
      .prepare(
        `INSERT INTO threads (id, project_id, title, direct_agent_id, hidden, status, created_at, updated_at)
         VALUES (?, ?, 'Private inquiry', NULL, 1, 'idle', ?, ?)`
      )
      .run(threadId, projectId, now, now)
    this.db
      .prepare(
        `INSERT INTO chief_private_sessions
         (thread_id, coordination_id, project_id, recipient_agent_id, allowed_thread_ids_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(threadId, coordinationId, projectId, recipientAgentId, JSON.stringify(allowed), now)
    return { threadId, reused: false }
  }
}
