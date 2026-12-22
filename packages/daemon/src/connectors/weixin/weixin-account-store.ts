import type { WeixinConnectionStatus } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'

export const WEIXIN_ACCOUNT_ID = 'default'
export const WEIXIN_OUTBOUND_QUOTA_LIMIT = 8
export const WEIXIN_PROVIDER = 'weixin'

export interface WeixinAccountRecord {
  readonly id: string
  readonly enabled: boolean
  readonly ilinkBotId: string
  readonly ownerUserId: string
  readonly baseUrl: string
  readonly cdnBaseUrl: string
  readonly tokenCiphertext: string
  readonly tokenHint: string
  readonly recentTokensCiphertext: string
  readonly getUpdatesBuf: string
  readonly status: WeixinConnectionStatus
  readonly pausedUntil: number | null
  readonly lastError: string | null
  readonly defaultProjectId: string | null
  readonly defaultAgentId: string | null
  readonly createdAt: number
  readonly updatedAt: number
}

interface AccountRow {
  id: string
  enabled: number
  ilink_bot_id: string
  owner_user_id: string
  base_url: string
  cdn_base_url: string
  token_ciphertext: string
  token_hint: string
  recent_tokens_ciphertext: string
  get_updates_buf: string
  status: string
  paused_until: number | null
  last_error: string | null
  default_project_id: string | null
  default_agent_id: string | null
  created_at: number
  updated_at: number
}

function rowToAccount(row: AccountRow): WeixinAccountRecord {
  return {
    id: row.id,
    enabled: row.enabled !== 0,
    ilinkBotId: row.ilink_bot_id,
    ownerUserId: row.owner_user_id,
    baseUrl: row.base_url,
    cdnBaseUrl: row.cdn_base_url,
    tokenCiphertext: row.token_ciphertext,
    tokenHint: row.token_hint,
    recentTokensCiphertext: row.recent_tokens_ciphertext,
    getUpdatesBuf: row.get_updates_buf,
    status: row.status as WeixinConnectionStatus,
    pausedUntil: row.paused_until,
    lastError: row.last_error,
    defaultProjectId: row.default_project_id,
    defaultAgentId: row.default_agent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class WeixinAccountStore {
  constructor(private readonly db: DatabaseSync) {}

  getAccount(): WeixinAccountRecord | null {
    const row = this.db
      .prepare('SELECT * FROM weixin_connector_account WHERE id = ?')
      .get(WEIXIN_ACCOUNT_ID) as AccountRow | undefined
    return row ? rowToAccount(row) : null
  }

  upsertAccount(input: {
    readonly enabled?: boolean
    readonly ilinkBotId: string
    readonly ownerUserId: string
    readonly baseUrl: string
    readonly cdnBaseUrl: string
    readonly tokenCiphertext: string
    readonly tokenHint: string
    readonly recentTokensCiphertext: string
    readonly getUpdatesBuf?: string
    readonly status: WeixinConnectionStatus
    readonly pausedUntil?: number | null
    readonly lastError?: string | null
    readonly defaultProjectId?: string | null
    readonly defaultAgentId?: string | null
    readonly now?: number
  }): WeixinAccountRecord {
    const now = input.now ?? Date.now()
    const existing = this.getAccount()
    this.db
      .prepare(
        `INSERT INTO weixin_connector_account (
          id, enabled, ilink_bot_id, owner_user_id, base_url, cdn_base_url,
          token_ciphertext, token_hint, recent_tokens_ciphertext, get_updates_buf,
          status, paused_until, last_error, default_project_id, default_agent_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          enabled = excluded.enabled,
          ilink_bot_id = excluded.ilink_bot_id,
          owner_user_id = excluded.owner_user_id,
          base_url = excluded.base_url,
          cdn_base_url = excluded.cdn_base_url,
          token_ciphertext = excluded.token_ciphertext,
          token_hint = excluded.token_hint,
          recent_tokens_ciphertext = excluded.recent_tokens_ciphertext,
          get_updates_buf = excluded.get_updates_buf,
          status = excluded.status,
          paused_until = excluded.paused_until,
          last_error = excluded.last_error,
          default_project_id = excluded.default_project_id,
          default_agent_id = excluded.default_agent_id,
          updated_at = excluded.updated_at`
      )
      .run(
        WEIXIN_ACCOUNT_ID,
        (input.enabled ?? existing?.enabled ?? true) ? 1 : 0,
        input.ilinkBotId,
        input.ownerUserId,
        input.baseUrl,
        input.cdnBaseUrl,
        input.tokenCiphertext,
        input.tokenHint,
        input.recentTokensCiphertext,
        input.getUpdatesBuf !== undefined ? input.getUpdatesBuf : (existing?.getUpdatesBuf ?? ''),
        input.status,
        input.pausedUntil ?? null,
        input.lastError ?? null,
        input.defaultProjectId !== undefined
          ? input.defaultProjectId
          : (existing?.defaultProjectId ?? null),
        input.defaultAgentId !== undefined
          ? input.defaultAgentId
          : (existing?.defaultAgentId ?? null),
        existing?.createdAt ?? now,
        now
      )
    return this.getAccount()!
  }

  updateAccountStatus(
    status: WeixinConnectionStatus,
    patch: {
      readonly lastError?: string | null
      readonly pausedUntil?: number | null
      readonly now?: number
    } = {}
  ): WeixinAccountRecord | null {
    const existing = this.getAccount()
    if (!existing) return null
    this.db
      .prepare(
        `UPDATE weixin_connector_account
         SET status = ?, last_error = ?, paused_until = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        status,
        patch.lastError !== undefined ? patch.lastError : existing.lastError,
        patch.pausedUntil !== undefined ? patch.pausedUntil : existing.pausedUntil,
        patch.now ?? Date.now(),
        WEIXIN_ACCOUNT_ID
      )
    return this.getAccount()
  }

  updateAccountCursor(getUpdatesBuf: string, now = Date.now()): void {
    if (!getUpdatesBuf) return
    this.db
      .prepare(
        'UPDATE weixin_connector_account SET get_updates_buf = ?, updated_at = ? WHERE id = ?'
      )
      .run(getUpdatesBuf, now, WEIXIN_ACCOUNT_ID)
  }

  updateAccountSettings(
    patch: {
      readonly enabled?: boolean
      readonly defaultProjectId?: string | null
      readonly defaultAgentId?: string | null
    },
    now = Date.now()
  ): WeixinAccountRecord | null {
    const existing = this.getAccount()
    if (!existing) return null
    this.db
      .prepare(
        `UPDATE weixin_connector_account
         SET enabled = ?, default_project_id = ?, default_agent_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        (patch.enabled !== undefined ? patch.enabled : existing.enabled) ? 1 : 0,
        patch.defaultProjectId !== undefined ? patch.defaultProjectId : existing.defaultProjectId,
        patch.defaultAgentId !== undefined ? patch.defaultAgentId : existing.defaultAgentId,
        now,
        WEIXIN_ACCOUNT_ID
      )
    return this.getAccount()
  }

  deleteAccountAndSessions(): void {
    this.db.prepare('DELETE FROM weixin_connector_sessions').run()
    this.db.prepare('DELETE FROM weixin_connector_account WHERE id = ?').run(WEIXIN_ACCOUNT_ID)
  }
}
