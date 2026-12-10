import { buildFeishuBatchImportJson, buildFeishuOpenPlatformUrl } from '@cowoo/connector'
import type {
  ConnectorBotScope,
  ConnectorBotStatus,
  ConnectorBotSummary,
  ConnectorProviderId,
  ConnectorRegion
} from '@cowoo/shared'
import type { z } from 'zod'

export interface ConnectorProviderRow {
  provider: ConnectorProviderId
  enabled: number
  allowlist_json: string
  settings_json: string
  updated_at: number
}

export interface ConnectorBotRecord {
  readonly id: string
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
  readonly missingRequiredScopes: string[]
  readonly missingOptionalScopes: string[]
  readonly createdAt: number
  readonly updatedAt: number
}

export interface ConnectorBotRow {
  id: string
  provider: ConnectorProviderId
  scope: ConnectorBotScope
  agent_id: string | null
  default_project_id: string | null
  external_app_id: string
  bot_name: string
  bot_open_id: string | null
  domain: ConnectorRegion
  secret_ciphertext: string
  secret_hint: string
  status: ConnectorBotStatus
  enabled: number
  last_error: string | null
  missing_scopes_json: string
  optional_missing_scopes_json: string
  created_at: number
  updated_at: number
}

export function parseJsonArray<T>(raw: string, schema: z.ZodType<T>): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((item) => schema.safeParse(item))
      .filter((res): res is { success: true; data: T } => res.success)
      .map((res) => res.data)
  } catch {
    return []
  }
}

export function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function rowToBotRecord(row: ConnectorBotRow): ConnectorBotRecord {
  return {
    id: row.id,
    provider: row.provider,
    scope: row.scope,
    agentId: row.agent_id,
    defaultProjectId: row.default_project_id,
    externalAppId: row.external_app_id,
    botName: row.bot_name,
    botOpenId: row.bot_open_id,
    domain: row.domain,
    secretCiphertext: row.secret_ciphertext,
    secretHint: row.secret_hint,
    status: row.status,
    enabled: row.enabled === 1,
    lastError: row.last_error,
    missingRequiredScopes: parseStringArray(row.missing_scopes_json),
    missingOptionalScopes: parseStringArray(row.optional_missing_scopes_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function toBotSummary(
  bot: ConnectorBotRecord,
  includeOptionalMentionFreeScope: boolean
): ConnectorBotSummary {
  const repairScopes = [...bot.missingRequiredScopes]
  if (
    includeOptionalMentionFreeScope &&
    bot.missingOptionalScopes.includes('im:message.group_msg')
  ) {
    repairScopes.push('im:message.group_msg')
  }
  return {
    id: bot.id,
    provider: bot.provider,
    scope: bot.scope,
    agentId: bot.agentId,
    defaultProjectId: bot.defaultProjectId,
    externalAppId: bot.externalAppId,
    botName: bot.botName,
    domain: bot.domain,
    hasSecret: bot.secretCiphertext.length > 0,
    secretHint: bot.secretHint,
    status: bot.status,
    enabled: bot.enabled,
    lastError: bot.lastError,
    missingRequiredScopes: [...bot.missingRequiredScopes],
    missingOptionalScopes: [...bot.missingOptionalScopes],
    batchImportJson: repairScopes.length > 0 ? buildFeishuBatchImportJson(repairScopes) : null,
    openPlatformUrl: buildFeishuOpenPlatformUrl(bot.externalAppId, bot.domain),
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt
  }
}
