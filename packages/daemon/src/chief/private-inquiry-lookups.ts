import { createHash } from 'node:crypto'
import { CHIEF_AGENT_ID } from '@cowoo/shared'
import type { PrivateExchangeState, PrivateInquiryRecord } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { PrivateInquiryError } from './private-inquiry-error.js'
import { listPrivateInquiries, readPrivateInquiryRecord } from './private-inquiry-record.js'

export interface ExchangeView {
  readonly id: string
  readonly coordinationId: string
  readonly threadId: string
  readonly projectId: string
  readonly recipientAgentId: string
  readonly requestMessageId: string
  readonly state: PrivateExchangeState
  readonly attempts: number
  /** Set only by ask(): true when a follow-up reused the existing recipient session. */
  readonly reusedSession?: boolean
}

export function deriveCoordinationId(originKey: string): string {
  return `coord:${createHash('sha256').update(originKey).digest('hex').slice(0, 24)}`
}

export interface ExchangeRow {
  id: string
  thread_id: string
  request_message_id: string
  state: PrivateExchangeState
  attempts: number
  coordination_id: string
  project_id: string
  recipient_agent_id: string
}

export const EXCHANGE_SQL = `SELECT e.id, e.thread_id, e.request_message_id, e.state, e.attempts,
  s.coordination_id, s.project_id, s.recipient_agent_id
  FROM chief_private_exchanges e JOIN chief_private_sessions s ON s.thread_id = e.thread_id`

export function toView(row: ExchangeRow): ExchangeView {
  return {
    id: row.id,
    coordinationId: row.coordination_id,
    threadId: row.thread_id,
    projectId: row.project_id,
    recipientAgentId: row.recipient_agent_id,
    requestMessageId: row.request_message_id,
    state: row.state,
    attempts: row.attempts
  }
}

/** Read-only queries over private inquiry state. */
export class PrivateInquiryLookups {
  constructor(protected readonly db: DatabaseSync) {}

  requestMessageIdOf(coordinationId: string): string | null {
    const row = this.db
      .prepare('SELECT request_message_id FROM chief_private_coordinations WHERE id = ?')
      .get(coordinationId) as { request_message_id: string | null } | undefined
    return row?.request_message_id ?? null
  }

  replyMessageIdOf(exchangeId: string): string | null {
    const row = this.db
      .prepare('SELECT reply_message_id FROM chief_private_exchanges WHERE id = ?')
      .get(exchangeId) as { reply_message_id: string | null } | undefined
    return row?.reply_message_id ?? null
  }

  /** The in-flight exchange of a session, if any. */
  dispatchedExchange(threadId: string): ExchangeView | null {
    const row = this.db
      .prepare(`${EXCHANGE_SQL} WHERE e.thread_id = ? AND e.state = 'dispatched'`)
      .get(threadId) as ExchangeRow | undefined
    return row ? toView(row) : null
  }

  sessionInfo(
    threadId: string
  ): { projectId: string; recipientAgentId: string; coordinationId: string } | null {
    const row = this.db
      .prepare(
        'SELECT project_id, recipient_agent_id, coordination_id FROM chief_private_sessions WHERE thread_id = ?'
      )
      .get(threadId) as
      | { project_id: string; recipient_agent_id: string; coordination_id: string }
      | undefined
    return row
      ? {
          projectId: row.project_id,
          recipientAgentId: row.recipient_agent_id,
          coordinationId: row.coordination_id
        }
      : null
  }

  /** Request text and allowed threads for building the recipient prompt. */
  requestFor(exchangeId: string): { content: string; sourceThreadIds: string[] } {
    const row = this.db
      .prepare(`SELECT m.content, e.source_thread_ids_json FROM chief_private_exchanges e
        JOIN messages m ON m.id = e.request_message_id WHERE e.id = ?`)
      .get(exchangeId) as { content: string; source_thread_ids_json: string } | undefined
    if (!row) throw new PrivateInquiryError('not_found', 'Unknown exchange')
    return {
      content: row.content,
      sourceThreadIds: JSON.parse(row.source_thread_ids_json) as string[]
    }
  }

  /** Reply still allowed to reach Chief: exchange answered and coordination active. */
  deliverableReply(threadId: string, messageId: string) {
    return (
      (this.db
        .prepare(`SELECT m.content, s.coordination_id AS coordinationId, s.project_id AS projectId,
            s.recipient_agent_id AS recipientAgentId, e.id AS exchangeId
          FROM chief_private_exchanges e
          JOIN chief_private_sessions s ON s.thread_id = e.thread_id
          JOIN chief_private_coordinations c ON c.id = s.coordination_id
          JOIN messages m ON m.id = e.reply_message_id
          WHERE e.thread_id = ? AND e.reply_message_id = ? AND e.state = 'answered'
            AND c.state = 'active' AND c.confidential = 0`)
        .get(threadId, messageId) as
        | {
            content: string
            coordinationId: string
            projectId: string
            recipientAgentId: string
            exchangeId: string
          }
        | undefined) ?? null
    )
  }

  /** A session is private when registered here; callers use this to exclude it from search/export. */
  isPrivateThread(threadId: string): boolean {
    return Boolean(
      this.db.prepare('SELECT 1 FROM chief_private_sessions WHERE thread_id = ?').get(threadId)
    )
  }

  /** Read-only check for recipients verifying facts: only whitelisted threads of their own project. */
  canRecipientRead(callerThreadId: string, callerAgentId: string, targetThreadId: string): boolean {
    const session = this.db
      .prepare(
        `SELECT s.allowed_thread_ids_json
         FROM chief_private_sessions s JOIN chief_private_coordinations c ON c.id = s.coordination_id
         JOIN threads t ON t.project_id = s.project_id AND t.id = ? AND t.hidden = 0
           AND t.direct_agent_id IS NULL
         WHERE s.thread_id = ? AND s.recipient_agent_id = ? AND c.state = 'active'
           AND c.confidential = 0`
      )
      .get(targetThreadId, callerThreadId, callerAgentId) as
      | { allowed_thread_ids_json: string }
      | undefined
    return Boolean(
      session && (JSON.parse(session.allowed_thread_ids_json) as string[]).includes(targetThreadId)
    )
  }

  /** User/Chief-only chronological record; other viewers are rejected. */
  readRecord(coordinationId: string, viewer: 'user' | 'chief'): PrivateInquiryRecord {
    return readPrivateInquiryRecord(this.db, coordinationId, viewer)
  }

  /** Newest first; for the user's verification-record list. */
  listCoordinations() {
    return listPrivateInquiries(this.db)
  }

  /** Answered replies not yet handed to Chief (e.g. daemon restarted before the internal event). */
  listUndeliveredReplies(): ExchangeView[] {
    const rows = this.db
      .prepare(
        `${EXCHANGE_SQL} JOIN chief_private_coordinations c ON c.id = s.coordination_id
         WHERE e.state = 'answered' AND e.reply_delivered = 0 AND c.state = 'active'
           AND c.confidential = 0 ORDER BY e.updated_at`
      )
      .all() as unknown as ExchangeRow[]
    return rows.map(toView)
  }

  /** Session threads of a coordination, so callers can abort running recipient turns. */
  listSessionThreads(coordinationId: string): string[] {
    return (
      this.db
        .prepare('SELECT thread_id FROM chief_private_sessions WHERE coordination_id = ?')
        .all(coordinationId) as { thread_id: string }[]
    ).map((r) => r.thread_id)
  }

  protected assertRecipient(projectId: string, agentId: string): void {
    const ok = this.db
      .prepare(
        `SELECT 1 FROM agents a WHERE a.id = ? AND a.archived_at IS NULL AND a.id != ? AND (
           a.project_id = ? OR EXISTS (SELECT 1 FROM project_global_agents g WHERE g.agent_id = a.id AND g.project_id = ?))`
      )
      .get(agentId, CHIEF_AGENT_ID, projectId, projectId)
    if (!ok) throw new PrivateInquiryError('recipient_invalid', 'Recipient is not on the project')
  }

  protected assertSourceThreads(projectId: string, threadIds: readonly string[]): void {
    for (const id of threadIds) {
      const ok = this.db
        .prepare(`SELECT 1 FROM threads WHERE id = ? AND project_id = ?
          AND hidden = 0 AND direct_agent_id IS NULL`)
        .get(id, projectId)
      if (!ok) throw new PrivateInquiryError('forbidden', 'Source thread is outside the project')
    }
  }
}
