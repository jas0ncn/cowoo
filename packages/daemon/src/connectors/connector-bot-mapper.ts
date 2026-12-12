import {
  buildFeishuBatchImportJson,
  buildFeishuOpenPlatformUrl,
  buildFeishuGroupHistoryBatchImportJson,
  FEISHU_GROUP_HISTORY_SCOPE,
  FEISHU_REQUIRED_TENANT_SCOPES
} from '@cowoo/connector'
import {
  ConnectorBindingWarningSchema,
  type ConnectorBindingWarning,
  type ConnectorBotScope,
  type ConnectorBotStatus,
  type ConnectorBotSummary,
  type ConnectorChannelBinding,
  type ConnectorChannelScope,
  type ConnectorChannelStatus,
  type ConnectorProviderId,
  type ConnectorRegion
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

const FEISHU_REQUIRED_SCOPE_SET = new Set<string>(FEISHU_REQUIRED_TENANT_SCOPES)

export function toBotSummary(
  bot: ConnectorBotRecord,
  includeOptionalMentionFreeScope: boolean
): ConnectorBotSummary {
  // Drop retired required scopes (e.g. im:chat, im:chat:readonly) persisted by earlier versions.
  const missingRequiredScopes =
    bot.provider === 'feishu'
      ? bot.missingRequiredScopes.filter((scope) => FEISHU_REQUIRED_SCOPE_SET.has(scope))
      : [...bot.missingRequiredScopes]
  const repairScopes = [...missingRequiredScopes]
  if (
    includeOptionalMentionFreeScope &&
    bot.missingOptionalScopes.includes('im:message.group_msg')
  ) {
    repairScopes.push('im:message.group_msg')
  }
  const groupHistoryGranted = !bot.missingOptionalScopes.includes(FEISHU_GROUP_HISTORY_SCOPE)
  return {
    id: bot.id,
    groupHistoryGranted,
    groupHistoryBatchImportJson: groupHistoryGranted
      ? null
      : buildFeishuGroupHistoryBatchImportJson(),
    provider: bot.provider,
    scope: bot.scope,
    agentId: bot.agentId,
    defaultProjectId: bot.defaultProjectId,
    externalAppId: bot.externalAppId,
    botName: bot.botName,
    botOpenId: bot.botOpenId,
    domain: bot.domain,
    hasSecret: bot.secretCiphertext.length > 0,
    secretHint: bot.secretHint,
    status: bot.status,
    enabled: bot.enabled,
    lastError: bot.lastError,
    missingRequiredScopes,
    missingOptionalScopes: [...bot.missingOptionalScopes],
    batchImportJson: repairScopes.length > 0 ? buildFeishuBatchImportJson(repairScopes) : null,
    openPlatformUrl: buildFeishuOpenPlatformUrl(bot.externalAppId, bot.domain),
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt
  }
}

export interface ConnectorChannelBindingRecord extends ConnectorChannelBinding {
  readonly pauseNotifiedAt: number | null
}

export interface ConnectorChannelBindingRow {
  id: string
  provider: ConnectorProviderId
  scope: ConnectorChannelScope
  project_id: string
  thread_id: string | null
  external_chat_id: string
  chat_mode: 'thread' | 'chat'
  group_name: string
  creating_bot_id: string
  status: ConnectorChannelStatus
  pause_notified_at: number | null
  warning_json: string | null
  created_at: number
  updated_at: number
}

export interface ConnectorThreadLinkRecord {
  readonly provider: ConnectorProviderId
  readonly externalChatId: string
  readonly externalThreadKey: string
  readonly threadId: string
  readonly rootMessageId: string
  readonly lastAddressedAgentId: string | null
  readonly createdAt: number
  readonly updatedAt: number
}

export interface ConnectorThreadLinkRow {
  provider: ConnectorProviderId
  external_chat_id: string
  external_thread_key: string
  thread_id: string
  root_message_id: string
  last_addressed_agent_id: string | null
  created_at: number
  updated_at: number
}

export function rowToBinding(row: ConnectorChannelBindingRow): ConnectorChannelBindingRecord {
  let warning: ConnectorBindingWarning | null = null
  if (row.warning_json) {
    try {
      const parsed = ConnectorBindingWarningSchema.safeParse(JSON.parse(row.warning_json))
      warning = parsed.success ? parsed.data : null
    } catch {
      warning = null
    }
  }
  return {
    id: row.id,
    provider: row.provider,
    scope: row.scope,
    projectId: row.project_id,
    threadId: row.thread_id,
    externalChatId: row.external_chat_id,
    chatMode: row.chat_mode,
    groupName: row.group_name,
    creatingBotId: row.creating_bot_id,
    status: row.status,
    pauseNotifiedAt: row.pause_notified_at,
    warning,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function toPublicBinding(record: ConnectorChannelBindingRecord): ConnectorChannelBinding {
  const { pauseNotifiedAt: _ignored, ...pub } = record
  return pub
}

export function rowToThreadLink(row: ConnectorThreadLinkRow): ConnectorThreadLinkRecord {
  return {
    provider: row.provider,
    externalChatId: row.external_chat_id,
    externalThreadKey: row.external_thread_key,
    threadId: row.thread_id,
    rootMessageId: row.root_message_id,
    lastAddressedAgentId: row.last_addressed_agent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}
