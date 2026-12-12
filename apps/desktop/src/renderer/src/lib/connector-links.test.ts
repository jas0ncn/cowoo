import type { ConnectorBotSummary } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  buildConnectorBindingUrl,
  buildConnectorBotChatUrl,
  resolveConnectorBindingDomain,
  resolveFeishuChiefMentionName
} from './connector-links'

function makeBot(overrides: Partial<ConnectorBotSummary> = {}): ConnectorBotSummary {
  return {
    id: 'bot_default',
    provider: 'feishu',
    scope: 'global',
    agentId: null,
    defaultProjectId: null,
    externalAppId: 'cli_default',
    botName: 'Cowoo Bot',
    botOpenId: null,
    domain: 'feishu',
    hasSecret: true,
    secretHint: '****',
    status: 'connected',
    enabled: true,
    lastError: null,
    missingRequiredScopes: [],
    missingOptionalScopes: [],
    batchImportJson: null,
    groupHistoryGranted: true,
    groupHistoryBatchImportJson: null,
    openPlatformUrl: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('connector-links', () => {
  it('builds Feishu CN and Lark Global group chat AppLinks from creatingBotId or defaultBot domain', () => {
    const overview = {
      defaultBot: makeBot({ id: 'bot_cn', domain: 'feishu' }),
      agentBots: [makeBot({ id: 'bot_lark', scope: 'agent', agentId: 'a1', domain: 'lark' })]
    }

    expect(
      buildConnectorBindingUrl(overview, {
        provider: 'feishu',
        externalChatId: 'oc_group_123',
        creatingBotId: 'bot_cn'
      })
    ).toBe('https://applink.feishu.cn/client/chat/open?openChatId=oc_group_123')

    expect(
      buildConnectorBindingUrl(overview, {
        provider: 'feishu',
        externalChatId: 'oc_group/special',
        creatingBotId: 'bot_lark'
      })
    ).toBe('https://applink.larksuite.com/client/chat/open?openChatId=oc_group%2Fspecial')

    expect(
      resolveConnectorBindingDomain(
        { defaultBot: makeBot({ id: 'bot_lark_def', domain: 'lark' }), agentBots: [] },
        { creatingBotId: 'missing_bot' }
      )
    ).toBe('lark')
  })

  it('defaults to feishu.cn when overview is unavailable and returns null for empty chat IDs', () => {
    expect(
      buildConnectorBindingUrl(undefined, {
        provider: 'feishu',
        externalChatId: 'oc_1',
        creatingBotId: 'bot_x'
      })
    ).toBe('https://applink.feishu.cn/client/chat/open?openChatId=oc_1')

    expect(
      buildConnectorBindingUrl(undefined, {
        provider: 'feishu',
        externalChatId: '   ',
        creatingBotId: 'bot_x'
      })
    ).toBeNull()
  })

  it('uses a connected Chief Bot display name and otherwise keeps the localized role', () => {
    const role = 'Localized Chief Bot'
    expect(resolveFeishuChiefMentionName(makeBot({ botName: ' Cowoo Bot ' }), role)).toBe(
      'Cowoo Bot'
    )
    expect(resolveFeishuChiefMentionName(makeBot({ botName: '  ' }), role)).toBe(role)
    expect(resolveFeishuChiefMentionName(makeBot({ status: 'error' }), role)).toBe(role)
    expect(resolveFeishuChiefMentionName(null, role)).toBe(role)
  })

  it('builds 1:1 bot AppLink only when botOpenId is present', () => {
    expect(buildConnectorBotChatUrl('feishu', makeBot({ botOpenId: 'ou_bot_123' }))).toBe(
      'https://applink.feishu.cn/client/chat/open?openId=ou_bot_123'
    )

    expect(
      buildConnectorBotChatUrl('feishu', makeBot({ domain: 'lark', botOpenId: 'ou_lark_bot' }))
    ).toBe('https://applink.larksuite.com/client/chat/open?openId=ou_lark_bot')

    expect(buildConnectorBotChatUrl('feishu', makeBot())).toBeNull()
    expect(buildConnectorBotChatUrl('feishu', { domain: 'feishu', botOpenId: '' })).toBeNull()
  })
})
