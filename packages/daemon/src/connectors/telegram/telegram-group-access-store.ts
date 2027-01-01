import type {
  TelegramGroupGrant,
  TelegramJoinRequest,
  TelegramPerson,
  TelegramPosition
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { telegramTopicKey } from './telegram-position.js'

interface JoinRequestRow {
  id: string
  binding_id: string
  requester_json: string
  source_json: string
  status: TelegramJoinRequest['status']
  created_at: number
}

function readJoin(row: JoinRequestRow): TelegramJoinRequest {
  return {
    id: row.id,
    bindingId: row.binding_id,
    requester: JSON.parse(row.requester_json) as TelegramPerson,
    source: JSON.parse(row.source_json) as TelegramPosition,
    status: row.status,
    createdAt: row.created_at
  }
}

function joinRequestKey(chatId: string, messageId: string): string {
  return JSON.stringify([chatId, messageId])
}

export class TelegramGroupAccessStore {
  constructor(private readonly db: DatabaseSync) {}

  hasGrant(bindingId: string, userId: string): boolean {
    return this.grantId(bindingId, userId) !== null
  }

  grantId(bindingId: string, userId: string): string | null {
    return (
      (
        this.db
          .prepare('SELECT grant_id FROM telegram_grants WHERE binding_id = ? AND user_id = ?')
          .get(bindingId, userId) as { grant_id: string } | undefined
      )?.grant_id ?? null
    )
  }

  grants(): TelegramGroupGrant[] {
    return (
      this.db
        .prepare(
          'SELECT binding_id, person_json, granted_at FROM telegram_grants ORDER BY granted_at DESC'
        )
        .all() as {
        binding_id: string
        person_json: string
        granted_at: number
      }[]
    ).map((row) => ({
      bindingId: row.binding_id,
      user: JSON.parse(row.person_json) as TelegramPerson,
      grantedAt: row.granted_at
    }))
  }

  joinRequests(): TelegramJoinRequest[] {
    return (
      this.db
        .prepare(`SELECT * FROM telegram_join_requests
      ORDER BY status = 'pending' DESC, rowid DESC LIMIT 100`)
        .all() as unknown as JoinRequestRow[]
    ).map(readJoin)
  }

  joinRequest(id: string): TelegramJoinRequest | null {
    const row = this.db.prepare('SELECT * FROM telegram_join_requests WHERE id = ?').get(id) as
      | JoinRequestRow
      | undefined
    return row ? readJoin(row) : null
  }

  pendingJoinForReply(source: TelegramPosition, replyMessageId: string): string | null {
    const row = this.db
      .prepare(`SELECT id, source_json FROM telegram_join_requests
      WHERE request_key = ? AND binding_id = ? AND status = 'pending'`)
      .get(joinRequestKey(source.chatId, replyMessageId), source.bindingId) as
      | Pick<JoinRequestRow, 'id' | 'source_json'>
      | undefined
    if (!row) return null
    const original = JSON.parse(row.source_json) as TelegramPosition
    if (
      original.bindingRevision !== source.bindingRevision ||
      original.botId !== source.botId ||
      telegramTopicKey(original) !== telegramTopicKey(source)
    )
      return null
    return row.id
  }

  isJoinSource(source: TelegramPosition): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM telegram_join_requests WHERE request_key = ?')
        .get(joinRequestKey(source.chatId, source.messageId))
    )
  }

  insertJoin(request: TelegramJoinRequest): boolean {
    if (
      this.hasGrant(request.bindingId, request.requester.userId) ||
      this.db
        .prepare(`SELECT 1 FROM telegram_join_requests
        WHERE binding_id = ? AND user_id = ? AND status = 'pending'`)
        .get(request.bindingId, request.requester.userId)
    )
      return false
    return Boolean(
      this.db
        .prepare(`INSERT OR IGNORE INTO telegram_join_requests
      (id, binding_id, user_id, request_key, requester_json, source_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          request.id,
          request.bindingId,
          request.requester.userId,
          joinRequestKey(request.source.chatId, request.source.messageId),
          JSON.stringify(request.requester),
          JSON.stringify(request.source),
          request.status,
          request.createdAt
        ).changes
    )
  }

  decideJoin(request: TelegramJoinRequest, approve: boolean, now: number): void {
    this.db
      .prepare('UPDATE telegram_join_requests SET status = ? WHERE id = ?')
      .run(approve ? 'approved' : 'denied', request.id)
    if (approve) {
      this.db
        .prepare(`INSERT INTO telegram_grants (binding_id, user_id, person_json, grant_id, granted_at)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (binding_id, user_id) DO UPDATE SET
        person_json = excluded.person_json, grant_id = excluded.grant_id, granted_at = excluded.granted_at`)
        .run(
          request.bindingId,
          request.requester.userId,
          JSON.stringify(request.requester),
          request.id,
          now
        )
    }
  }

  revoke(bindingId: string, userId: string): void {
    this.db
      .prepare('DELETE FROM telegram_grants WHERE binding_id = ? AND user_id = ?')
      .run(bindingId, userId)
    this.db
      .prepare(`UPDATE telegram_join_requests SET status = 'revoked'
      WHERE binding_id = ? AND user_id = ? AND status IN ('approved', 'pending')`)
      .run(bindingId, userId)
  }

  clearAccess(bindingId?: string): void {
    if (bindingId) {
      this.db.prepare('DELETE FROM telegram_grants WHERE binding_id = ?').run(bindingId)
      this.db.prepare('DELETE FROM telegram_join_requests WHERE binding_id = ?').run(bindingId)
    } else {
      this.db.exec('DELETE FROM telegram_grants; DELETE FROM telegram_join_requests;')
    }
  }
}
