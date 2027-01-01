import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  ConnectorAllowlistEntrySchema,
  ConnectorProviderSettingsSchema,
  type ConnectorAllowlistEntry,
  type ConnectorBotScope,
  type ConnectorBotStatus,
  type ConnectorProviderId,
  type ConnectorProviderSettings,
  type ConnectorRegion
} from '@cowoo/shared'
import {
  parseJsonArray,
  rowToBotRecord,
  toBotSummary,
  type ConnectorBotRecord,
  type ConnectorBotRow,
  type ConnectorProviderRow
} from './connector-bot-mapper.js'

export { toBotSummary, type ConnectorBotRecord }

export class ConnectorBotRepository {
  constructor(private readonly db: DatabaseSync) {}

  ensureProvider(provider: ConnectorProviderId): {
    readonly enabled: boolean
    readonly allowlist: ConnectorAllowlistEntry[]
    readonly settings: ConnectorProviderSettings
  } {
    const existing = this.db
      .prepare('SELECT * FROM connector_providers WHERE provider = ?')
      .get(provider) as ConnectorProviderRow | undefined

    if (!existing) {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO connector_providers (provider, enabled, allowlist_json, settings_json, updated_at)
           VALUES (?, 1, '[]', '{}', ?)`
        )
        .run(provider, Date.now())
      return { enabled: true, allowlist: [], settings: ConnectorProviderSettingsSchema.parse({}) }
    }

    let settings = ConnectorProviderSettingsSchema.parse({})
    try {
      const parsed = ConnectorProviderSettingsSchema.safeParse(JSON.parse(existing.settings_json))
      if (parsed.success) settings = parsed.data
    } catch {
      // Keep default settings if stored JSON is malformed.
    }

    return {
      enabled: existing.enabled === 1,
      allowlist: parseJsonArray(existing.allowlist_json, ConnectorAllowlistEntrySchema),
      settings
    }
  }

  updateProviderSettings(
    provider: ConnectorProviderId,
    patch: Partial<ConnectorProviderSettings> & { readonly enabled?: boolean }
  ): void {
    const current = this.ensureProvider(provider)
    const nextEnabled = patch.enabled ?? current.enabled
    const nextSettings: ConnectorProviderSettings = {
      ...current.settings,
      autoReplyForwardedMessages:
        patch.autoReplyForwardedMessages ?? current.settings.autoReplyForwardedMessages,
      nativeGroupAccessPolicy:
        patch.nativeGroupAccessPolicy ?? current.settings.nativeGroupAccessPolicy,
      ...(patch.mentionFreeGroupReplies !== undefined
        ? { mentionFreeGroupReplies: patch.mentionFreeGroupReplies }
        : {})
    }
    this.db
      .prepare(
        'UPDATE connector_providers SET enabled = ?, settings_json = ?, updated_at = ? WHERE provider = ?'
      )
      .run(nextEnabled ? 1 : 0, JSON.stringify(nextSettings), Date.now(), provider)
  }

  saveAllowlist(provider: ConnectorProviderId, entries: readonly ConnectorAllowlistEntry[]): void {
    this.ensureProvider(provider)
    this.db
      .prepare(
        'UPDATE connector_providers SET allowlist_json = ?, updated_at = ? WHERE provider = ?'
      )
      .run(JSON.stringify(entries), Date.now(), provider)
  }

  upsertAllowlistEntry(
    provider: ConnectorProviderId,
    entry: Omit<ConnectorAllowlistEntry, 'addedAt'> & { readonly addedAt?: number }
  ): ConnectorAllowlistEntry[] {
    const { allowlist } = this.ensureProvider(provider)
    const idx = allowlist.findIndex((item) => item.id === entry.id)
    const previous = allowlist[idx]
    const verifiedWooAppId =
      entry.source === 'manual' ? undefined : (entry.verifiedWooAppId ?? previous?.verifiedWooAppId)
    const nextEntry: ConnectorAllowlistEntry = {
      id: entry.id,
      idType: entry.idType,
      ...(entry.displayName ? { displayName: entry.displayName } : {}),
      source: entry.source,
      verifiedWooAppId,
      addedAt: entry.addedAt ?? Date.now()
    }
    const next = [...allowlist]
    if (idx >= 0) {
      next[idx] = {
        ...next[idx]!,
        ...nextEntry,
        displayName: nextEntry.displayName ?? next[idx]!.displayName
      }
    } else {
      next.push(nextEntry)
    }
    this.saveAllowlist(provider, next)
    return next
  }

  upgradeAllowlistOpenIdToUnionId(
    provider: ConnectorProviderId,
    openId: string,
    unionId: string
  ): boolean {
    const { allowlist } = this.ensureProvider(provider)
    const idx = allowlist.findIndex((item) => item.idType === 'open_id' && item.id === openId)
    if (idx < 0) return false
    const unionIdx = allowlist.findIndex(
      (item) => item.idType === 'union_id' && item.id === unionId
    )
    const next = [...allowlist]
    const openEntry = next[idx]!
    const unionEntry = next[unionIdx]
    if (unionEntry) {
      const wooAppId = this.getGlobalBot(provider)?.externalAppId
      if (
        wooAppId &&
        openEntry.verifiedWooAppId === wooAppId &&
        unionEntry.verifiedWooAppId !== wooAppId
      ) {
        next[unionIdx] = { ...unionEntry, source: openEntry.source, verifiedWooAppId: wooAppId }
      }
      next.splice(idx, 1)
    } else {
      next[idx] = { ...openEntry, id: unionId, idType: 'union_id' }
    }
    this.saveAllowlist(provider, next)
    return true
  }

  removeAllowlistEntry(provider: ConnectorProviderId, entryId: string): boolean {
    const { allowlist } = this.ensureProvider(provider)
    const next = allowlist.filter((item) => item.id !== entryId)
    if (next.length === allowlist.length) return false
    this.saveAllowlist(provider, next)
    return true
  }

  getBotById(botId: string): ConnectorBotRecord | null {
    const row = this.db.prepare('SELECT * FROM connector_bots WHERE id = ?').get(botId) as
      | ConnectorBotRow
      | undefined
    return row ? rowToBotRecord(row) : null
  }

  getGlobalBot(provider: ConnectorProviderId): ConnectorBotRecord | null {
    const row = this.db
      .prepare("SELECT * FROM connector_bots WHERE provider = ? AND scope = 'global'")
      .get(provider) as ConnectorBotRow | undefined
    return row ? rowToBotRecord(row) : null
  }

  getAgentBot(provider: ConnectorProviderId, agentId: string): ConnectorBotRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM connector_bots WHERE provider = ? AND scope = 'agent' AND agent_id = ?"
      )
      .get(provider, agentId) as ConnectorBotRow | undefined
    return row ? rowToBotRecord(row) : null
  }

  listBots(provider?: ConnectorProviderId): ConnectorBotRecord[] {
    const rows = (provider
      ? this.db
          .prepare('SELECT * FROM connector_bots WHERE provider = ? ORDER BY created_at ASC')
          .all(provider)
      : this.db
          .prepare('SELECT * FROM connector_bots ORDER BY created_at ASC')
          .all()) as unknown as ConnectorBotRow[]
    return rows.map(rowToBotRecord)
  }

  upsertBot(input: {
    readonly provider: ConnectorProviderId
    readonly scope: ConnectorBotScope
    readonly agentId: string | null
    readonly defaultProjectId: string | null
    readonly externalAppId: string
    readonly botName: string
    readonly botOpenId: string | null
    readonly domain: ConnectorRegion
    readonly secretCiphertext: string
    readonly secretHint: string
    readonly status: ConnectorBotStatus
    readonly enabled: boolean
    readonly lastError: string | null
    readonly missingRequiredScopes: readonly string[]
    readonly missingOptionalScopes: readonly string[]
  }): ConnectorBotRecord {
    const now = Date.now()
    const existing =
      input.scope === 'global'
        ? this.getGlobalBot(input.provider)
        : input.agentId
          ? this.getAgentBot(input.provider, input.agentId)
          : null
    if (existing) {
      this.db
        .prepare(
          `UPDATE connector_bots
           SET default_project_id = ?, external_app_id = ?, bot_name = ?, bot_open_id = ?,
               domain = ?, secret_ciphertext = ?, secret_hint = ?, status = ?, enabled = ?,
               last_error = ?, missing_scopes_json = ?, optional_missing_scopes_json = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.defaultProjectId,
          input.externalAppId,
          input.botName,
          input.botOpenId,
          input.domain,
          input.secretCiphertext,
          input.secretHint,
          input.status,
          input.enabled ? 1 : 0,
          input.lastError,
          JSON.stringify(input.missingRequiredScopes),
          JSON.stringify(input.missingOptionalScopes),
          now,
          existing.id
        )
      return this.getBotById(existing.id)!
    }

    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO connector_bots
          (id, provider, scope, agent_id, default_project_id, external_app_id, bot_name, bot_open_id,
           domain, secret_ciphertext, secret_hint, status, enabled, last_error, missing_scopes_json,
           optional_missing_scopes_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.provider,
        input.scope,
        input.agentId,
        input.defaultProjectId,
        input.externalAppId,
        input.botName,
        input.botOpenId,
        input.domain,
        input.secretCiphertext,
        input.secretHint,
        input.status,
        input.enabled ? 1 : 0,
        input.lastError,
        JSON.stringify(input.missingRequiredScopes),
        JSON.stringify(input.missingOptionalScopes),
        now,
        now
      )
    return this.getBotById(id)!
  }

  updateBotState(
    botId: string,
    patch: {
      readonly status?: ConnectorBotStatus
      readonly enabled?: boolean
      readonly defaultProjectId?: string | null
      readonly botName?: string
      readonly botOpenId?: string | null
      readonly lastError?: string | null
      readonly missingRequiredScopes?: readonly string[]
      readonly missingOptionalScopes?: readonly string[]
    }
  ): ConnectorBotRecord | null {
    const current = this.getBotById(botId)
    if (!current) return null
    this.db
      .prepare(
        `UPDATE connector_bots
         SET status = ?, enabled = ?, default_project_id = ?, bot_name = ?, bot_open_id = ?,
             last_error = ?, missing_scopes_json = ?, optional_missing_scopes_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? current.status,
        (patch.enabled ?? current.enabled) ? 1 : 0,
        patch.defaultProjectId !== undefined ? patch.defaultProjectId : current.defaultProjectId,
        patch.botName ?? current.botName,
        patch.botOpenId !== undefined ? patch.botOpenId : current.botOpenId,
        patch.lastError !== undefined ? patch.lastError : current.lastError,
        JSON.stringify(patch.missingRequiredScopes ?? current.missingRequiredScopes),
        JSON.stringify(patch.missingOptionalScopes ?? current.missingOptionalScopes),
        Date.now(),
        botId
      )
    return this.getBotById(botId)
  }

  deleteBot(botId: string): boolean {
    return Number(this.db.prepare('DELETE FROM connector_bots WHERE id = ?').run(botId).changes) > 0
  }
}
