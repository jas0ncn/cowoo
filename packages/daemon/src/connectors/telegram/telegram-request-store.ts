import type {
  TelegramFullAccessRequest,
  TelegramIssue,
  TelegramPerson,
  TelegramPosition
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from '../../db/row-mappers.js'
import { telegramRequestKey } from './telegram-position.js'

export interface TelegramRequest {
  id: string
  projectId: string
  agentId: string
  agentName: string
  threadId: string | null
  text: string
  source: TelegramPosition
  requester: TelegramPerson
  botGeneration: number
  ownerRevision: number
  groupBotGeneration: number | null
  grantId: string | null
  owner: boolean
  ownerElevationPending: boolean
  createdAt: number
  quotedMessageId: string | null
  state: 'waiting' | 'queued' | 'submitted' | 'cancelled' | 'finished'
  approvalStatus: TelegramFullAccessRequest['status'] | null
  approvalExpiresAt: number | null
  approvalIssue: TelegramIssue | null
  responseMessageId: string | null
}

interface RequestRow {
  id: string
  project_id: string
  agent_id: string
  agent_name: string
  thread_id: string | null
  text: string
  source_json: string
  requester_json: string
  bot_generation: number
  owner_revision: number
  group_bot_generation: number | null
  grant_id: string | null
  owner: number
  owner_elevation_pending: number
  created_at: number
  quoted_message_id: string | null
  state: TelegramRequest['state']
  approval_status: TelegramRequest['approvalStatus']
  approval_expires_at: number | null
  approval_issue_json: string | null
  response_message_id: string | null
}

function readRequest(row: RequestRow): TelegramRequest {
  return {
    id: row.id,
    projectId: row.project_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    threadId: row.thread_id,
    text: row.text,
    source: JSON.parse(row.source_json) as TelegramPosition,
    requester: JSON.parse(row.requester_json) as TelegramPerson,
    botGeneration: row.bot_generation,
    ownerRevision: row.owner_revision,
    groupBotGeneration: row.group_bot_generation,
    grantId: row.grant_id,
    owner: Boolean(row.owner),
    ownerElevationPending: Boolean(row.owner_elevation_pending),
    createdAt: row.created_at,
    quotedMessageId: row.quoted_message_id,
    state: row.state,
    approvalStatus: row.approval_status,
    approvalExpiresAt: row.approval_expires_at,
    approvalIssue: row.approval_issue_json
      ? (JSON.parse(row.approval_issue_json) as TelegramIssue)
      : null,
    responseMessageId: row.response_message_id
  }
}

export class TelegramRequestStore {
  constructor(readonly db: DatabaseSync) {}

  get(id: string): TelegramRequest | null {
    const row = this.db.prepare('SELECT * FROM telegram_requests WHERE id = ?').get(id) as
      | RequestRow
      | undefined
    return row ? readRequest(row) : null
  }

  byPosition(source: TelegramPosition): TelegramRequest | null {
    const row = this.db
      .prepare('SELECT * FROM telegram_requests WHERE request_key = ?')
      .get(telegramRequestKey(source)) as RequestRow | undefined
    return row ? readRequest(row) : null
  }

  insert(request: TelegramRequest): boolean {
    return Boolean(
      this.db
        .prepare(`INSERT OR IGNORE INTO telegram_requests
      (id, request_key, project_id, agent_id, agent_name, thread_id, text, source_json, requester_json,
       bot_generation, owner_revision, group_bot_generation, grant_id, owner, created_at, quoted_message_id,
       state, approval_status, approval_expires_at, approval_issue_json, owner_elevation_pending)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          request.id,
          telegramRequestKey(request.source),
          request.projectId,
          request.agentId,
          request.agentName,
          request.threadId,
          request.text,
          JSON.stringify(request.source),
          JSON.stringify(request.requester),
          request.botGeneration,
          request.ownerRevision,
          request.groupBotGeneration,
          request.grantId,
          Number(request.owner),
          request.createdAt,
          request.quotedMessageId,
          request.state,
          request.approvalStatus,
          request.approvalExpiresAt,
          request.approvalIssue && JSON.stringify(request.approvalIssue),
          Number(request.ownerElevationPending)
        ).changes
    )
  }

  queued(): TelegramRequest[] {
    return (
      this.db
        .prepare("SELECT * FROM telegram_requests WHERE state = 'queued' ORDER BY rowid LIMIT 256")
        .all() as unknown as RequestRow[]
    ).map(readRequest)
  }

  setThread(id: string, threadId: string): void {
    this.db.prepare('UPDATE telegram_requests SET thread_id = ? WHERE id = ?').run(threadId, id)
  }

  markSubmitted(id: string, responseMessageId: string | null): void {
    const result = this.db
      .prepare(`UPDATE telegram_requests SET state = 'submitted', response_message_id = ?
      WHERE id = ? AND state = 'queued'`)
      .run(responseMessageId, id)
    if (!result.changes) throw new Error('The Telegram request was already submitted or cancelled.')
  }

  consumeOwnerElevation(id: string, messageId: string): boolean {
    return withTransaction(this.db, () => {
      const result = this.db
        .prepare(`UPDATE telegram_requests SET owner_elevation_pending = 0
        WHERE id = ? AND state = 'submitted' AND owner = 1 AND owner_elevation_pending = 1
        AND approval_status IS NULL`)
        .run(id)
      if (!result.changes) return false
      this.db
        .prepare('INSERT INTO telegram_owner_turn_grants (message_id, request_id) VALUES (?, ?)')
        .run(messageId, id)
      return true
    })
  }

  consumeOwnerHandoffElevation(
    requestId: string,
    messageId: string,
    handoffId: string,
    publicationId: string
  ): boolean {
    // Follow the publishing turn instead of the publication's optional reply reference.
    const result = this.db
      .prepare(`INSERT INTO telegram_owner_turn_grants (message_id, request_id, handoff_id)
      SELECT child.id, root_grant.request_id, handoff.id
      FROM messages child
      JOIN handoff_events handoff ON handoff.id = child.relay_id AND handoff.thread_id = child.thread_id
        AND handoff.source_message_id = child.reply_to_message_id AND handoff.to_agent_id = child.sender_agent_id
      JOIN messages publication ON publication.id = handoff.source_message_id
        AND publication.thread_id = child.thread_id AND publication.sender_agent_id = handoff.from_agent_id
      JOIN messages parent ON parent.id = publication.turn_id
        AND parent.thread_id = child.thread_id AND parent.sender_agent_id = handoff.from_agent_id
      JOIN telegram_owner_turn_grants parent_grant ON parent_grant.message_id = parent.id
      JOIN telegram_owner_turn_grants root_grant ON root_grant.request_id = parent_grant.request_id
        AND root_grant.handoff_id IS NULL
      JOIN messages root_turn ON root_turn.id = root_grant.message_id AND root_turn.thread_id = child.thread_id
      JOIN messages root_message ON root_message.id = root_grant.request_id
        AND root_message.thread_id = child.thread_id AND root_message.sender_type = 'user'
      WHERE root_grant.request_id = $requestId AND child.id = $messageId
        AND handoff.id = $handoffId AND publication.id = $publicationId
        AND handoff.status = 'dispatched' AND child.turn_anchor = 1 AND child.status = 'streaming'
        AND parent_grant.can_delegate = 1 AND parent.status IN ('streaming', 'done')
        AND root_grant.can_delegate = 1 AND root_turn.status IN ('streaming', 'done')
        AND NOT EXISTS (
          SELECT 1 FROM messages newer
          WHERE newer.thread_id = root_message.thread_id AND newer.sender_type = 'user'
            AND newer.rowid > root_message.rowid
        )
      ON CONFLICT DO NOTHING`)
      .run({ requestId, messageId, handoffId, publicationId })
    return Boolean(result.changes)
  }

  revokeOwnerDelegation(messageId: string): void {
    this.db
      .prepare('UPDATE telegram_owner_turn_grants SET can_delegate = 0 WHERE message_id = ?')
      .run(messageId)
  }

  finish(id: string, responseMessageId: string | null): void {
    this.db
      .prepare(`UPDATE telegram_requests SET state = 'finished', response_message_id = ?
      WHERE id = ? AND state = 'submitted'`)
      .run(responseMessageId, id)
  }

  finishedTurns(): { id: string; responseId: string | null; status: string }[] {
    const rows = this.db
      .prepare(`SELECT r.id, COALESCE(r.response_message_id, w.response_message_id) AS response_id,
      COALESCE(m.status, CASE WHEN w.state = 'finished' THEN 'aborted' ELSE 'missing' END) AS status
      FROM telegram_requests r
      LEFT JOIN woo_turns w ON w.request_message_id = r.id AND w.source_message_id IS NULL
      LEFT JOIN messages m ON m.id = COALESCE(r.response_message_id, w.response_message_id)
      WHERE r.state = 'submitted' AND (m.status <> 'streaming' OR w.state = 'finished'
        OR (r.response_message_id IS NOT NULL AND m.id IS NULL))
        AND (w.id IS NULL OR w.state = 'finished') ORDER BY r.rowid LIMIT 256`)
      .all() as {
      id: string
      response_id: string | null
      status: string
    }[]
    return rows.map(({ id, response_id, status }) => ({ id, responseId: response_id, status }))
  }

  cancel(request: TelegramRequest, issue?: TelegramIssue): void {
    if (request.approvalStatus === 'approved' || request.approvalStatus === 'pending') {
      this.setApproval(
        request.id,
        issue?.code === 'approval_expired' ? 'expired' : 'invalidated',
        'cancelled',
        issue
      )
    } else {
      this.db
        .prepare("UPDATE telegram_requests SET state = 'cancelled' WHERE id = ?")
        .run(request.id)
    }
  }

  setApproval(
    id: string,
    approvalStatus: NonNullable<TelegramRequest['approvalStatus']>,
    state: TelegramRequest['state'],
    issue?: TelegramIssue
  ): void {
    this.db
      .prepare(
        `UPDATE telegram_requests SET approval_status = ?, state = ?, approval_issue_json = ? WHERE id = ?`
      )
      .run(approvalStatus, state, issue ? JSON.stringify(issue) : null, id)
  }

  expire(now: number): boolean {
    return Boolean(
      this.db
        .prepare(`UPDATE telegram_requests SET approval_status = 'expired', state = 'cancelled', approval_issue_json = ?
      WHERE approval_status IN ('pending', 'approved') AND approval_expires_at <= ?`)
        .run(
          JSON.stringify({
            code: 'approval_expired',
            message: 'The single-turn approval expired. Send a new task in Telegram.'
          }),
          now
        ).changes
    )
  }

  approvals(): TelegramFullAccessRequest[] {
    const rows = this.db
      .prepare(`SELECT * FROM telegram_requests WHERE approval_status IS NOT NULL
      ORDER BY approval_status IN ('pending', 'approved') DESC, rowid DESC LIMIT 100`)
      .all() as unknown as RequestRow[]
    return rows.map((row) => {
      const request = readRequest(row)
      return {
        id: request.id,
        requester: request.requester,
        source: request.source,
        projectId: request.projectId,
        threadId: request.threadId,
        agentId: request.agentId,
        agentName: request.agentName,
        task: request.text,
        status: request.approvalStatus!,
        createdAt: request.createdAt,
        expiresAt: request.approvalExpiresAt!,
        issue: request.approvalIssue
      }
    })
  }

  quotedReply(
    source: TelegramPosition,
    botId: string,
    externalMessageId: string
  ): { threadId: string; messageId: string } | null {
    const row = this.db
      .prepare(`SELECT s.thread_id, s.cowoo_message_id, r.source_json FROM telegram_sent_messages s
      JOIN telegram_requests r ON r.id = s.request_id
      WHERE s.chat_id = ? AND s.sending_bot_id = ? AND s.external_message_id = ?`)
      .get(source.chatId, botId, externalMessageId) as
      | { thread_id: string; cowoo_message_id: string; source_json: string }
      | undefined
    if (!row) return null
    const original = JSON.parse(row.source_json) as TelegramPosition
    if (
      original.bindingId !== source.bindingId ||
      original.bindingRevision !== source.bindingRevision ||
      original.topic !== source.topic ||
      (source.topic === 'topic' && original.messageThreadId !== source.messageThreadId)
    )
      return null
    return { threadId: row.thread_id, messageId: row.cowoo_message_id }
  }
}
