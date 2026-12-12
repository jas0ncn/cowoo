import type { InboundDispatchBatch } from './connector-forward-buffer.js'
import type { NormalizedInboundMessage } from '@cowoo/connector'
import type {
  ConnectorProviderId,
  NativeGroupAccessDecision,
  NativeGroupAccessRequest,
  NativeGroupGrant
} from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from '../db/row-mappers.js'

export function nativeGroupSender(msg: NormalizedInboundMessage) {
  if (msg.senderUnionId) return { id: msg.senderUnionId, type: 'union_id' as const }
  if (msg.senderOpenId) return { id: msg.senderOpenId, type: 'open_id' as const }
  return undefined
}

const REQUEST_FIELDS = `r.id, r.provider, r.bot_id AS botId, r.agent_id AS agentId,
  a.name AS agentName, r.external_chat_id AS externalChatId, r.chat_name AS chatName,
  r.external_thread_key AS externalThreadKey, r.sender_id AS senderId,
  r.sender_id_type AS senderIdType, r.sender_display_name AS senderDisplayName,
  r.message_preview AS messagePreview, r.created_at AS createdAt, r.expires_at AS expiresAt`

const PENDING_REQUESTS = `
  FROM connector_native_access_requests r
  JOIN agents a ON a.id = r.agent_id AND a.archived_at IS NULL
  JOIN connector_bots b ON b.id = r.bot_id AND b.enabled = 1
  WHERE r.provider = ? AND r.status = 'pending' AND r.expires_at > ?
`
const ACTIVE_GRANTS = `FROM connector_native_group_grants
  WHERE provider = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`

export class ConnectorNativeGroupAccessStore {
  constructor(private readonly db: DatabaseSync) {}

  hasGrant(msg: NormalizedInboundMessage, now: number): boolean {
    return Boolean(
      this.db
        .prepare(`
      SELECT 1 ${ACTIVE_GRANTS} AND external_chat_id = ?
      AND (scope = 'group' OR (subject_id_type = 'union_id' AND subject_id = ?)
        OR (subject_id_type = 'open_id' AND subject_id = ?)) LIMIT 1
    `)
        .get(msg.provider, now, msg.chatId, msg.senderUnionId ?? null, msg.senderOpenId ?? null)
    )
  }

  listGrants(provider: ConnectorProviderId, now: number): NativeGroupGrant[] {
    return this.db
      .prepare(`
      SELECT id, provider, external_chat_id AS externalChatId, chat_name AS chatName,
        scope, subject_id AS subjectId, subject_id_type AS subjectIdType,
        subject_display_name AS subjectDisplayName, granted_at AS grantedAt, expires_at AS expiresAt
      ${ACTIVE_GRANTS} ORDER BY granted_at DESC, rowid DESC
    `)
      .all(provider, now) as unknown as NativeGroupGrant[]
  }

  listRequests(provider: ConnectorProviderId, now: number): NativeGroupAccessRequest[] {
    return this.db
      .prepare(`
      SELECT ${REQUEST_FIELDS} ${PENDING_REQUESTS} ORDER BY r.created_at DESC, r.rowid DESC
    `)
      .all(provider, now) as unknown as NativeGroupAccessRequest[]
  }

  buffer(
    input: Omit<NativeGroupAccessRequest, 'id' | 'expiresAt' | 'messagePreview'>,
    batch: InboundDispatchBatch
  ): NativeGroupAccessRequest | undefined {
    const request: NativeGroupAccessRequest = {
      ...input,
      id: randomUUID(),
      expiresAt: input.createdAt + 10 * 60_000,
      messagePreview: batch.primaryMessage.text.slice(0, 400) || 'Feishu attachment'
    }
    return withTransaction(this.db, () => {
      this.db
        .prepare(`
        UPDATE connector_native_access_requests SET status = 'expired', message_json = '{}'
        WHERE provider = ? AND external_chat_id = ? AND sender_id_type = ? AND sender_id = ?
          AND status = 'pending' AND expires_at <= ?
      `)
        .run(
          request.provider,
          request.externalChatId,
          request.senderIdType,
          request.senderId,
          request.createdAt
        )
      const result = this.db
        .prepare(`
        INSERT INTO connector_native_access_requests (
          id, provider, bot_id, agent_id, external_chat_id, chat_name, external_thread_key,
          sender_id, sender_id_type, sender_display_name, message_json, message_preview,
          status, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        ON CONFLICT(provider, external_chat_id, sender_id_type, sender_id)
          WHERE status = 'pending' DO NOTHING
      `)
        .run(
          request.id,
          request.provider,
          request.botId,
          request.agentId,
          request.externalChatId,
          request.chatName,
          request.externalThreadKey,
          request.senderId,
          request.senderIdType,
          request.senderDisplayName,
          JSON.stringify(batch),
          request.messagePreview,
          request.createdAt,
          request.expiresAt
        )
      return result.changes === 1 ? request : undefined
    })
  }

  decide(
    provider: ConnectorProviderId,
    id: string,
    decision: NativeGroupAccessDecision,
    now: number
  ) {
    return withTransaction(this.db, () => {
      const request = this.db
        .prepare(`
        SELECT ${REQUEST_FIELDS}, r.message_json AS payload ${PENDING_REQUESTS} AND r.id = ?
      `)
        .get(provider, now, id) as (NativeGroupAccessRequest & { payload: string }) | undefined
      if (!request) return undefined
      this.db
        .prepare(`
        UPDATE connector_native_access_requests SET status = ?, message_json = '{}' WHERE id = ?
      `)
        .run(decision === 'deny' ? 'denied' : 'approved', id)
      if (decision === 'allow_24h' || decision === 'allow_group') {
        const person = decision === 'allow_24h'
        this.db
          .prepare(`
          INSERT INTO connector_native_group_grants (
            id, provider, external_chat_id, chat_name, scope, subject_id, subject_id_type,
            subject_display_name, granted_at, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
          .run(
            randomUUID(),
            provider,
            request.externalChatId,
            request.chatName,
            person ? 'user_24h' : 'group',
            person ? request.senderId : null,
            person ? request.senderIdType : null,
            person ? request.senderDisplayName : null,
            now,
            person ? now + 24 * 60 * 60_000 : null
          )
      }
      return {
        batch: decision === 'deny' ? null : (JSON.parse(request.payload) as InboundDispatchBatch)
      }
    })
  }

  revoke(provider: ConnectorProviderId, id: string, now: number): boolean {
    return (
      this.db
        .prepare(`
      UPDATE connector_native_group_grants SET revoked_at = ?
      WHERE provider = ? AND id = ? AND revoked_at IS NULL
    `)
        .run(now, provider, id).changes === 1
    )
  }
}
