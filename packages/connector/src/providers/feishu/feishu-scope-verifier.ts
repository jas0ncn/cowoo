import type {
  BotCredentials,
  BotVerificationResult,
  ConnectorBotIdentity
} from '../../connector-provider-adapter.js'
import { assertFeishuOk, type FeishuApiTransport } from './feishu-http-client.js'
import {
  buildFeishuBatchImportJson,
  buildFeishuOpenPlatformUrl,
  FEISHU_OPTIONAL_TENANT_SCOPES,
  FEISHU_REQUIRED_TENANT_SCOPES,
  isFeishuTenantScopeSatisfied
} from './feishu-scopes.js'

interface BotInfoPayload {
  readonly app_name?: string
  readonly open_id?: string
}

interface ApplicationScopeItem {
  readonly scope_name?: string
  readonly grant_status?: number
  readonly scope_type?: string
}

interface ApplicationScopesData {
  readonly scopes?: readonly ApplicationScopeItem[]
}

interface ApplicationDetailData {
  readonly app?: {
    readonly app_name?: string
    readonly event?: {
      readonly subscription_type?: string
    }
  }
}

interface ContactUserData {
  readonly user?: {
    readonly union_id?: string
    readonly name?: string
    readonly en_name?: string
  }
}

export async function fetchFeishuBotIdentity(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  signal?: AbortSignal
): Promise<ConnectorBotIdentity> {
  const response = await transport.requestJson<{ readonly bot?: BotInfoPayload }>(credentials, {
    method: 'GET',
    path: '/open-apis/bot/v3/info',
    ...(signal ? { signal } : {})
  })
  assertFeishuOk(response, 'Feishu bot/v3/info failed')
  const bot = response.bot ?? response.data?.bot
  return {
    botName: typeof bot?.app_name === 'string' ? bot.app_name.trim() || null : null,
    botOpenId: typeof bot?.open_id === 'string' ? bot.open_id.trim() || null : null
  }
}

export async function verifyAndEnforceFeishuBot(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  options: { readonly includeOptionalMentionFreeScope: boolean }
): Promise<BotVerificationResult> {
  const botInfo = await fetchFeishuBotIdentity(transport, credentials)

  let grantedTenantScopes = new Set<string>()
  let missingRequiredScopes: string[] = []
  let missingOptionalScopes: string[] = []

  try {
    const scopesResp = await transport.requestJson<ApplicationScopesData>(credentials, {
      method: 'GET',
      path: '/open-apis/application/v6/scopes'
    })
    const scopesData = assertFeishuOk(scopesResp, 'Feishu application/v6/scopes failed')
    grantedTenantScopes = new Set(
      (scopesData.scopes ?? [])
        .filter(
          (item) => item.grant_status === 1 && (!item.scope_type || item.scope_type === 'tenant')
        )
        .map((item) => item.scope_name ?? '')
        .filter(Boolean)
    )
    missingRequiredScopes = FEISHU_REQUIRED_TENANT_SCOPES.filter(
      (scope) => !isFeishuTenantScopeSatisfied(scope, grantedTenantScopes)
    )
    missingOptionalScopes = FEISHU_OPTIONAL_TENANT_SCOPES.filter(
      (scope) => !grantedTenantScopes.has(scope)
    )
  } catch {
    // Keep verification resilient when tenant restricts application/v6/scopes readback.
    missingRequiredScopes = []
    missingOptionalScopes = []
  }

  let subscriptionType: string | null = null
  let websocketEnforced = false
  let fallbackAppName: string | undefined

  try {
    const appResp = await transport.requestJson<ApplicationDetailData>(credentials, {
      method: 'GET',
      path: `/open-apis/application/v6/applications/${encodeURIComponent(credentials.appId)}`,
      query: { lang: 'en_us' }
    })
    const appData = assertFeishuOk(appResp, 'Feishu application/v6/applications read failed')
    fallbackAppName = appData.app?.app_name
    subscriptionType = appData.app?.event?.subscription_type ?? null

    if (subscriptionType !== 'websocket') {
      const patchResp = await transport.requestJson(credentials, {
        method: 'PATCH',
        path: `/open-apis/application/v7/applications/${encodeURIComponent(credentials.appId)}/config`,
        body: {
          event: {
            subscription_type: 'websocket'
          }
        }
      })
      if (patchResp.code === undefined || patchResp.code === 0) {
        websocketEnforced = true
        const reread = await transport.requestJson<ApplicationDetailData>(credentials, {
          method: 'GET',
          path: `/open-apis/application/v6/applications/${encodeURIComponent(credentials.appId)}`,
          query: { lang: 'en_us' }
        })
        if (reread.code === undefined || reread.code === 0) {
          subscriptionType = reread.data?.app?.event?.subscription_type ?? 'websocket'
        } else {
          subscriptionType = 'websocket'
        }
      }
    }
  } catch {
    // Best-effort readback; WS connection itself still surfaces event delivery readiness.
  }

  const repairScopes = [...missingRequiredScopes]
  if (
    options.includeOptionalMentionFreeScope &&
    missingOptionalScopes.includes('im:message.group_msg')
  ) {
    repairScopes.push('im:message.group_msg')
  }

  return {
    botName: botInfo.botName || fallbackAppName?.trim() || credentials.appId,
    botOpenId: botInfo.botOpenId,
    domain: credentials.domain,
    subscriptionType,
    websocketEnforced,
    missingRequiredScopes,
    missingOptionalScopes,
    batchImportJson: repairScopes.length > 0 ? buildFeishuBatchImportJson(repairScopes) : null,
    openPlatformUrl: buildFeishuOpenPlatformUrl(credentials.appId, credentials.domain)
  }
}

export async function resolveFeishuUserIdentityDetailed(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  openId: string
): Promise<{
  readonly unionId: string | null
  readonly displayName?: string
  readonly errorCode?: number
}> {
  try {
    const resp = await transport.requestJson<ContactUserData>(credentials, {
      method: 'GET',
      path: `/open-apis/contact/v3/users/${encodeURIComponent(openId)}`,
      query: { user_id_type: 'open_id' }
    })
    if (resp.code !== undefined && resp.code !== 0) {
      return { unionId: null, errorCode: resp.code }
    }
    return {
      unionId: resp.data?.user?.union_id ?? null,
      displayName: resp.data?.user?.name || resp.data?.user?.en_name
    }
  } catch {
    return { unionId: null }
  }
}

export async function resolveFeishuUserIdentity(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  openId: string
): Promise<{ readonly unionId: string | null; readonly displayName?: string }> {
  const result = await resolveFeishuUserIdentityDetailed(transport, credentials, openId)
  return {
    unionId: result.unionId,
    ...(result.displayName ? { displayName: result.displayName } : {})
  }
}
