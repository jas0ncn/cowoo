import { describe, expect, it, vi } from 'vitest'
import type { BotCredentials } from '../../connector-provider-adapter.js'
import type { FeishuApiTransport } from './feishu-http-client.js'
import { FEISHU_CHAT_GRANULAR_SCOPES, FEISHU_REQUIRED_TENANT_SCOPES } from './feishu-scopes.js'
import {
  fetchFeishuBotIdentity,
  resolveFeishuUserIdentity,
  verifyAndEnforceFeishuBot
} from './feishu-scope-verifier.js'

const CREDS: BotCredentials = {
  appId: 'cli_test_app_001',
  appSecret: 'sec_top_secret_1234',
  domain: 'feishu'
}

function createMockTransport(
  handler: (method: string, path: string, query?: unknown, body?: unknown) => unknown
): FeishuApiTransport {
  return {
    requestJson: vi.fn(async (_creds, opts) => {
      return handler(opts.method, opts.path, opts.query, opts.body) as never
    }),
    uploadFormData: vi.fn(async () => ({ code: 0, data: {} }) as never),
    downloadBinary: vi.fn(async () => ({ bytes: new Uint8Array() }))
  }
}

function createScopeMockTransport(granted: readonly string[]): FeishuApiTransport {
  return createMockTransport((_method, path) => {
    if (path === '/open-apis/bot/v3/info') {
      return { code: 0, bot: { app_name: 'Cowoo Bot', open_id: 'ou_bot_1' } }
    }
    if (path === '/open-apis/application/v6/scopes') {
      return {
        code: 0,
        data: {
          scopes: granted.map((scope) => ({
            scope_name: scope,
            scope_type: 'tenant',
            grant_status: 1
          }))
        }
      }
    }
    if (path.includes('/application/v6/applications/')) {
      return { code: 0, data: { app: { event: { subscription_type: 'websocket' } } } }
    }
    return { code: 0, data: {} }
  })
}

it('reads the bot identity with one GET and preserves missing fields', async () => {
  const transport = createMockTransport(() => ({
    code: 0,
    data: { bot: { app_name: ' Renamed Feishu Bot ' } }
  }))
  await expect(fetchFeishuBotIdentity(transport, CREDS)).resolves.toEqual({
    botName: 'Renamed Feishu Bot',
    botOpenId: null
  })
  expect(transport.requestJson).toHaveBeenCalledExactlyOnceWith(CREDS, {
    method: 'GET',
    path: '/open-apis/bot/v3/info'
  })
})

describe('feishu-scope-verifier', () => {
  it('detects missing required vs optional scopes and patches v7 config when subscription_type is not websocket', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    let appReadCount = 0

    const transport = createMockTransport((method, path, _query, body) => {
      calls.push({ method, path, body })
      if (path === '/open-apis/bot/v3/info') {
        return { code: 0, bot: { app_name: 'Cowoo Bot', open_id: 'ou_bot_1' } }
      }
      if (path === '/open-apis/application/v6/scopes') {
        return {
          code: 0,
          data: {
            scopes: FEISHU_REQUIRED_TENANT_SCOPES.filter(
              (scope) => scope !== 'im:chat:create' && scope !== 'im:resource'
            ).map((scope) => ({
              scope_name: scope,
              scope_type: 'tenant',
              grant_status: 1
            }))
          }
        }
      }
      if (path === '/open-apis/application/v6/applications/cli_test_app_001') {
        appReadCount += 1
        return {
          code: 0,
          data: {
            app: {
              app_name: 'Cowoo Bot',
              event: {
                subscription_type: appReadCount === 1 ? 'webhook' : 'websocket'
              }
            }
          }
        }
      }
      if (
        method === 'PATCH' &&
        path === '/open-apis/application/v7/applications/cli_test_app_001/config'
      ) {
        return { code: 0, data: {} }
      }
      return { code: 0, data: {} }
    })

    const result = await verifyAndEnforceFeishuBot(transport, CREDS, {
      includeOptionalMentionFreeScope: false
    })

    expect(result.botName).toBe('Cowoo Bot')
    expect(result.botOpenId).toBe('ou_bot_1')
    expect(result.websocketEnforced).toBe(true)
    expect(result.subscriptionType).toBe('websocket')
    expect(result.missingRequiredScopes).toEqual(['im:chat:create', 'im:resource'])
    expect(result.missingOptionalScopes).toEqual([
      'im:message.group_msg',
      'contact:user.base:readonly'
    ])
    expect(result.batchImportJson).not.toBeNull()
    expect(JSON.parse(result.batchImportJson!)).toEqual({
      scopes: {
        tenant: ['im:chat:create', 'im:resource'],
        user: []
      }
    })
    expect(result.openPlatformUrl).toBe('https://open.feishu.cn/app/cli_test_app_001/auth')

    const patchCall = calls.find((c) => c.method === 'PATCH')
    expect(patchCall).toEqual({
      method: 'PATCH',
      path: '/open-apis/application/v7/applications/cli_test_app_001/config',
      body: { event: { subscription_type: 'websocket' } }
    })
  })

  it('skips v7 PATCH when subscription_type is already websocket and includes optional scope in batch JSON when requested', async () => {
    const calls: string[] = []
    const transport = createMockTransport((method, path) => {
      calls.push(`${method} ${path}`)
      if (path === '/open-apis/bot/v3/info') {
        return { code: 0, bot: { app_name: 'Lark Bot', open_id: 'ou_lark_bot' } }
      }
      if (path === '/open-apis/application/v6/scopes') {
        return {
          code: 0,
          data: {
            scopes: FEISHU_REQUIRED_TENANT_SCOPES.map((scope) => ({
              scope_name: scope,
              scope_type: 'tenant',
              grant_status: 1
            }))
          }
        }
      }
      if (path.includes('/application/v6/applications/')) {
        return {
          code: 0,
          data: { app: { event: { subscription_type: 'websocket' } } }
        }
      }
      return { code: 0, data: {} }
    })

    const result = await verifyAndEnforceFeishuBot(
      transport,
      { ...CREDS, domain: 'lark' },
      { includeOptionalMentionFreeScope: true }
    )

    expect(result.websocketEnforced).toBe(false)
    expect(result.missingRequiredScopes).toEqual([])
    expect(result.openPlatformUrl).toBe('https://open.larksuite.com/app/cli_test_app_001/auth')
    expect(JSON.parse(result.batchImportJson!)).toEqual({
      scopes: {
        tenant: ['im:message.group_msg'],
        user: []
      }
    })
    expect(calls.some((line) => line.startsWith('PATCH '))).toBe(false)
  })

  it('does not require im:chat:readonly, treats broad im:chat as satisfying granular chat scopes, and reports missing granular scopes otherwise', async () => {
    expect(FEISHU_REQUIRED_TENANT_SCOPES).not.toContain('im:chat:readonly')
    const nonChatRequired = FEISHU_REQUIRED_TENANT_SCOPES.filter(
      (scope) => !(FEISHU_CHAT_GRANULAR_SCOPES as readonly string[]).includes(scope)
    )

    // Broad im:chat satisfies the granular chat scopes without false positives.
    const withBroad = await verifyAndEnforceFeishuBot(
      createScopeMockTransport([...nonChatRequired, 'im:chat']),
      CREDS,
      { includeOptionalMentionFreeScope: false }
    )
    expect(withBroad.missingRequiredScopes).toEqual([])
    expect(withBroad.batchImportJson).toBeNull()

    // Missing one granular scope without broad im:chat reports only that granular scope.
    const withPartialGranular = await verifyAndEnforceFeishuBot(
      createScopeMockTransport([...nonChatRequired, 'im:chat:update']),
      CREDS,
      { includeOptionalMentionFreeScope: false }
    )
    expect(withPartialGranular.missingRequiredScopes).toEqual(['im:chat.members:write_only'])
  })

  it('returns null unionId gracefully when contact:user.base:readonly is not granted', async () => {
    const transport = createMockTransport(() => ({ code: 99991672, msg: 'no permission' }))
    const resolved = await resolveFeishuUserIdentity(transport, CREDS, 'ou_user_1')
    expect(resolved).toEqual({ unionId: null })
  })
})
