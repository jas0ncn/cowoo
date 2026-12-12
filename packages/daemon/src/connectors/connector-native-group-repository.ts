import type { NormalizedInboundMessage } from '@cowoo/connector'
import type { ConnectorProviderId, MessageOrigin } from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { insertThreadRow } from '../chat/threads/thread-create-store.js'
import { withTransaction } from '../db/row-mappers.js'

export type NativeGroupTrustTier = NonNullable<MessageOrigin['senderTrustTier']>

export interface NativeGroupSession {
  readonly provider: ConnectorProviderId
  readonly bot_id: string
  readonly agent_id: string
  readonly project_id: string
  readonly external_chat_id: string
  readonly external_thread_key: string
  readonly trust_tier: NativeGroupTrustTier
  readonly chat_mode: 'chat' | 'thread'
  readonly chat_name: string
  readonly thread_id: string
}

export function nativeGroupThreadKey(msg: NormalizedInboundMessage): string {
  return msg.threadId?.trim() || 'chat'
}

export class ConnectorNativeGroupRepository {
  constructor(private readonly db: DatabaseSync) {}

  getSessionByThreadId(threadId: string): NativeGroupSession | undefined {
    return this.db
      .prepare('SELECT * FROM connector_native_sessions WHERE thread_id = ?')
      .get(threadId) as NativeGroupSession | undefined
  }

  listSessions(msg: NormalizedInboundMessage): NativeGroupSession[] {
    return this.db
      .prepare(`
        SELECT * FROM connector_native_sessions
        WHERE provider = ? AND bot_id = ? AND external_chat_id = ? AND external_thread_key = ?
      `)
      .all(
        msg.provider,
        msg.receivingBotId,
        msg.chatId,
        nativeGroupThreadKey(msg)
      ) as unknown as NativeGroupSession[]
  }

  findSession(
    msg: NormalizedInboundMessage,
    trustTier: NativeGroupTrustTier
  ): NativeGroupSession | undefined {
    return this.listSessions(msg).find((session) => session.trust_tier === trustTier)
  }

  clearSessions(sessions: readonly NativeGroupSession[]): void {
    withTransaction(this.db, () => {
      const handles = this.db.prepare(
        'DELETE FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
      )
      const anchors = this.db.prepare(
        'DELETE FROM session_history_anchors WHERE thread_id = ? AND agent_id = ?'
      )
      for (const session of sessions) {
        handles.run(session.thread_id, session.agent_id)
        anchors.run(session.thread_id, session.agent_id)
      }
    })
  }

  resolveSession(
    msg: NormalizedInboundMessage,
    projectId: string,
    agentId: string,
    now: number,
    trustTier: NativeGroupTrustTier,
    chatName = msg.chatId
  ): string {
    return withTransaction(this.db, () => {
      const existing = this.findSession(msg, trustTier)
      if (existing?.project_id === projectId && existing.agent_id === agentId) {
        this.db
          .prepare(
            'UPDATE connector_native_sessions SET last_active_at = ?, chat_name = ? WHERE thread_id = ?'
          )
          .run(now, chatName, existing.thread_id)
        return existing.thread_id
      }
      if (existing) this.db.prepare('DELETE FROM threads WHERE id = ?').run(existing.thread_id)
      const thread = insertThreadRow(this.db, { projectId, title: 'Feishu Group' }, 'local')
      this.db.prepare('UPDATE threads SET hidden = 1 WHERE id = ?').run(thread.id)
      const key = nativeGroupThreadKey(msg)
      this.db
        .prepare(`
        INSERT INTO connector_native_sessions (
          id, provider, bot_id, agent_id, project_id, external_chat_id, external_thread_key,
          trust_tier, chat_mode, chat_name, thread_id, last_active_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
        .run(
          randomUUID(),
          msg.provider,
          msg.receivingBotId,
          agentId,
          projectId,
          msg.chatId,
          key,
          trustTier,
          key === 'chat' ? 'chat' : 'thread',
          chatName,
          thread.id,
          now,
          now,
          now
        )
      return thread.id
    })
  }

  tryRecordDedup(msg: NormalizedInboundMessage, now: number): boolean {
    return (
      this.db
        .prepare(`
      INSERT OR IGNORE INTO connector_native_bot_dedup
        (provider, bot_id, external_message_id, received_at) VALUES (?, ?, ?, ?)
    `)
        .run(msg.provider, msg.receivingBotId, msg.messageId, now).changes === 1
    )
  }

  listBotThreadIds(botId: string): string[] {
    const rows = this.db
      .prepare('SELECT thread_id FROM connector_native_sessions WHERE bot_id = ?')
      .all(botId) as { thread_id: string }[]
    return rows.map(({ thread_id }) => thread_id)
  }

  expireBotRequests(botId: string): void {
    this.db
      .prepare(`
      UPDATE connector_native_access_requests SET status = 'expired', message_json = '{}'
      WHERE bot_id = ? AND status = 'pending'
    `)
      .run(botId)
  }

  prune(now: number): void {
    this.db
      .prepare('DELETE FROM connector_native_bot_dedup WHERE received_at < ?')
      .run(now - 7 * 24 * 60 * 60_000)
    this.db
      .prepare(
        "UPDATE connector_native_access_requests SET status = 'expired', message_json = '{}' WHERE status = 'pending' AND expires_at <= ?"
      )
      .run(now)
    this.db
      .prepare(`DELETE FROM connector_native_access_requests
      WHERE status != 'pending' AND created_at < ?`)
      .run(now - 7 * 24 * 60 * 60_000)
    this.db
      .prepare(`DELETE FROM connector_native_group_grants
      WHERE revoked_at IS NOT NULL OR (expires_at IS NOT NULL AND expires_at <= ?)
        OR NOT EXISTS (SELECT 1 FROM connector_bots b
          WHERE b.provider = connector_native_group_grants.provider AND b.scope = 'agent')`)
      .run(now)
  }
}
