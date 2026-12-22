import type { DatabaseSync } from 'node:sqlite'
import { WEIXIN_PROVIDER } from './weixin-account-store.js'

export interface WeixinSessionRecord {
  readonly botId: string
  readonly userId: string
  readonly activeProjectId: string | null
  readonly activeThreadId: string | null
  readonly activeAgentId: string | null
  readonly contextToken: string | null
  readonly contextTokenUpdatedAt: number | null
  readonly consecutiveOutboundCount: number
  readonly contextWindowExpired: boolean
  readonly typingTicket: string | null
  readonly typingTicketUpdatedAt: number | null
  readonly updatedAt: number
}

interface SessionRow {
  bot_id: string
  user_id: string
  active_project_id: string | null
  active_thread_id: string | null
  active_agent_id: string | null
  context_token: string | null
  context_token_updated_at: number | null
  consecutive_outbound_count: number
  context_window_expired: number
  typing_ticket: string | null
  typing_ticket_updated_at: number | null
  updated_at: number
}

function rowToSession(row: SessionRow): WeixinSessionRecord {
  return {
    botId: row.bot_id,
    userId: row.user_id,
    activeProjectId: row.active_project_id,
    activeThreadId: row.active_thread_id,
    activeAgentId: row.active_agent_id,
    contextToken: row.context_token,
    contextTokenUpdatedAt: row.context_token_updated_at,
    consecutiveOutboundCount: row.consecutive_outbound_count,
    contextWindowExpired: row.context_window_expired !== 0,
    typingTicket: row.typing_ticket,
    typingTicketUpdatedAt: row.typing_ticket_updated_at,
    updatedAt: row.updated_at
  }
}

export class WeixinSessionStore {
  constructor(private readonly db: DatabaseSync) {}

  getSession(botId: string, userId: string): WeixinSessionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM weixin_connector_sessions WHERE bot_id = ? AND user_id = ?')
      .get(botId, userId) as SessionRow | undefined
    return row ? rowToSession(row) : null
  }

  ensureSession(botId: string, userId: string, now = Date.now()): WeixinSessionRecord {
    const existing = this.getSession(botId, userId)
    if (existing) return existing
    this.db
      .prepare(
        'INSERT INTO weixin_connector_sessions (bot_id, user_id, updated_at) VALUES (?, ?, ?)'
      )
      .run(botId, userId, now)
    return this.getSession(botId, userId)!
  }

  updateSessionContextFromInbound(
    botId: string,
    userId: string,
    contextToken: string | null,
    now = Date.now()
  ): WeixinSessionRecord {
    const current = this.ensureSession(botId, userId, now)
    const nextToken =
      contextToken && contextToken.trim() ? contextToken.trim() : current.contextToken
    const nextTokenAt = contextToken && contextToken.trim() ? now : current.contextTokenUpdatedAt
    this.db
      .prepare(
        `UPDATE weixin_connector_sessions
         SET context_token = ?, context_token_updated_at = ?,
             consecutive_outbound_count = 0, context_window_expired = 0, updated_at = ?
         WHERE bot_id = ? AND user_id = ?`
      )
      .run(nextToken, nextTokenAt, now, botId, userId)
    return this.getSession(botId, userId)!
  }

  updateSessionPointer(
    botId: string,
    userId: string,
    patch: {
      readonly activeProjectId?: string | null
      readonly activeThreadId?: string | null
      readonly activeAgentId?: string | null
    },
    now = Date.now()
  ): WeixinSessionRecord {
    const current = this.ensureSession(botId, userId, now)
    this.db
      .prepare(
        `UPDATE weixin_connector_sessions
         SET active_project_id = ?, active_thread_id = ?, active_agent_id = ?, updated_at = ?
         WHERE bot_id = ? AND user_id = ?`
      )
      .run(
        patch.activeProjectId !== undefined ? patch.activeProjectId : current.activeProjectId,
        patch.activeThreadId !== undefined ? patch.activeThreadId : current.activeThreadId,
        patch.activeAgentId !== undefined ? patch.activeAgentId : current.activeAgentId,
        now,
        botId,
        userId
      )
    return this.getSession(botId, userId)!
  }

  incrementConsecutiveOutbound(
    botId: string,
    userId: string,
    now = Date.now()
  ): WeixinSessionRecord {
    this.ensureSession(botId, userId, now)
    this.db
      .prepare(
        `UPDATE weixin_connector_sessions
         SET consecutive_outbound_count = consecutive_outbound_count + 1, updated_at = ?
         WHERE bot_id = ? AND user_id = ?`
      )
      .run(now, botId, userId)
    return this.getSession(botId, userId)!
  }

  markContextWindowExpired(botId: string, userId: string, now = Date.now()): WeixinSessionRecord {
    this.ensureSession(botId, userId, now)
    this.db
      .prepare(
        `UPDATE weixin_connector_sessions
         SET context_window_expired = 1, updated_at = ?
         WHERE bot_id = ? AND user_id = ?`
      )
      .run(now, botId, userId)
    return this.getSession(botId, userId)!
  }

  updateTypingTicket(botId: string, userId: string, typingTicket: string, now = Date.now()): void {
    this.ensureSession(botId, userId, now)
    this.db
      .prepare(
        `UPDATE weixin_connector_sessions
         SET typing_ticket = ?, typing_ticket_updated_at = ?, updated_at = ?
         WHERE bot_id = ? AND user_id = ?`
      )
      .run(typingTicket, now, now, botId, userId)
  }

  tryRecordInboundDedup(externalMessageId: string, now = Date.now()): boolean {
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO connector_inbound_dedup (provider, external_message_id, received_at)
         VALUES (?, ?, ?)`
      )
      .run(WEIXIN_PROVIDER, externalMessageId, now)
    return Number(res.changes) > 0
  }

  recordOutboundMessage(input: {
    readonly externalMessageId: string
    readonly cowooMessageId?: string | null
    readonly threadId: string
    readonly botId: string
    readonly now?: number
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO connector_outbound_messages
         (provider, external_message_id, cowoo_message_id, thread_id, bot_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        WEIXIN_PROVIDER,
        input.externalMessageId,
        input.cowooMessageId ?? null,
        input.threadId,
        input.botId,
        input.now ?? Date.now()
      )
  }

  lookupQuotedMessagePreview(svrId: string): string | null {
    const trimmed = svrId.trim()
    if (!trimmed) return null

    const outRow = this.db
      .prepare(
        `SELECT m.content FROM connector_outbound_messages o
         JOIN messages m ON m.id = o.cowoo_message_id
         WHERE o.provider = ? AND o.external_message_id = ? LIMIT 1`
      )
      .get(WEIXIN_PROVIDER, trimmed) as { content?: string } | undefined
    if (outRow?.content?.trim()) return outRow.content.trim().slice(0, 280)

    const inRow = this.db
      .prepare(
        `SELECT content FROM messages
         WHERE origin_json IS NOT NULL
           AND json_extract(origin_json, '$.provider') = ?
           AND json_extract(origin_json, '$.externalMessageId') = ? LIMIT 1`
      )
      .get(WEIXIN_PROVIDER, trimmed) as { content?: string } | undefined
    return inRow?.content?.trim() ? inRow.content.trim().slice(0, 280) : null
  }
}
