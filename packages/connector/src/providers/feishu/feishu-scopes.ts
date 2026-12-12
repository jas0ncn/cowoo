import type { ConnectorRegion } from '@cowoo/shared'
import type { ConnectorSetupGuide } from '../../connector-provider-adapter.js'

export const FEISHU_CHAT_GRANULAR_SCOPES = ['im:chat:update', 'im:chat.members:write_only'] as const

export const FEISHU_REQUIRED_TENANT_SCOPES = [
  'im:message',
  'im:message:send_as_bot',
  'im:message.p2p_msg:readonly',
  'im:message.group_at_msg:readonly',
  'im:message:readonly',
  'im:message:update',
  ...FEISHU_CHAT_GRANULAR_SCOPES,
  'im:chat:create',
  'im:resource'
] as const

const FEISHU_CHAT_GRANULAR_SCOPE_SET = new Set<string>(FEISHU_CHAT_GRANULAR_SCOPES)

/** Treat broad legacy `im:chat` as satisfying the two granular chat scopes during readback. */
export function isFeishuTenantScopeSatisfied(
  requiredScope: string,
  grantedScopes: ReadonlySet<string>
): boolean {
  if (grantedScopes.has(requiredScope)) return true
  return FEISHU_CHAT_GRANULAR_SCOPE_SET.has(requiredScope) && grantedScopes.has('im:chat')
}

export const FEISHU_GROUP_HISTORY_SCOPE = 'im:message.group_msg'

export const FEISHU_OPTIONAL_TENANT_SCOPES = [
  FEISHU_GROUP_HISTORY_SCOPE,
  'contact:user.base:readonly'
] as const

export const FEISHU_SUBSCRIBED_EVENTS = ['im.message.receive_v1'] as const

export function feishuApiBaseUrl(domain: ConnectorRegion): string {
  return domain === 'lark' ? 'https://open.larksuite.com' : 'https://open.feishu.cn'
}

export function buildFeishuOpenPlatformUrl(
  appId: string | null,
  domain: ConnectorRegion = 'feishu'
): string {
  const base = feishuApiBaseUrl(domain)
  return appId ? `${base}/app/${encodeURIComponent(appId)}/auth` : `${base}/app`
}

export function buildFeishuBatchImportJson(scopes: readonly string[]): string {
  return JSON.stringify(
    {
      scopes: {
        tenant: [...new Set(scopes)],
        user: []
      }
    },
    null,
    2
  )
}

export function buildFeishuRequestedScopes(): string[] {
  return [...FEISHU_REQUIRED_TENANT_SCOPES, ...FEISHU_OPTIONAL_TENANT_SCOPES]
}

export function buildFeishuGroupHistoryBatchImportJson(): string {
  return buildFeishuBatchImportJson([FEISHU_GROUP_HISTORY_SCOPE])
}

export function buildFeishuSetupGuide(
  missingScopes?: readonly string[],
  appId: string | null = null,
  domain: ConnectorRegion = 'feishu'
): ConnectorSetupGuide {
  const normalizedMissing = missingScopes ? [...new Set(missingScopes)] : []
  const targetScopes =
    normalizedMissing.length > 0 ? normalizedMissing : [...FEISHU_REQUIRED_TENANT_SCOPES]
  return {
    provider: 'feishu',
    title: 'Feishu / Lark Connector Setup',
    summary:
      'Connect Cowoo to Feishu or Lark using one-scan QR registration (recommended) or manual App ID & App Secret credentials.',
    requiredScopes: [...FEISHU_REQUIRED_TENANT_SCOPES],
    optionalScopes: [...FEISHU_OPTIONAL_TENANT_SCOPES],
    missingScopes: normalizedMissing,
    batchImportJson: buildFeishuBatchImportJson(targetScopes),
    openPlatformUrl: buildFeishuOpenPlatformUrl(appId, domain),
    steps: [
      'Open Settings > Integrations > Connectors > Feishu / Lark and click Connect with Feishu QR (or ask an agent to run configure_connector_bot).',
      'Scan the QR code in Feishu / Lark mobile to create or select the app, enable Bot capability, and pair your account automatically.',
      'If any required permissions are missing after readback, copy the Batch Import JSON, import it on the Open Platform permissions page, publish a new version, and click Re-check.'
    ]
  }
}
