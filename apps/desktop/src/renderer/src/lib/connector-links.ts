import type {
  ConnectorBotSummary,
  ConnectorChannelBinding,
  ConnectorProviderId,
  ConnectorProviderOverview,
  ConnectorRegion
} from '@cowoo/shared'

export type ConnectorBotLinkTarget = Pick<ConnectorBotSummary, 'domain' | 'botOpenId'>

export function resolveFeishuChiefMentionName(
  chief: ConnectorBotSummary | null | undefined,
  fallback: string
): string {
  return (chief?.status === 'connected' && chief.botName.trim()) || fallback
}

function feishuAppLinkHost(domain: ConnectorRegion | undefined): string {
  return domain === 'lark' ? 'applink.larksuite.com' : 'applink.feishu.cn'
}

export function resolveConnectorBindingDomain(
  overview: Pick<ConnectorProviderOverview, 'defaultBot' | 'agentBots'> | undefined,
  binding: Pick<ConnectorChannelBinding, 'creatingBotId'>
): ConnectorRegion | undefined {
  if (!overview) return undefined
  if (overview.defaultBot?.id === binding.creatingBotId) {
    return overview.defaultBot.domain
  }
  const creatingAgentBot = overview.agentBots.find((bot) => bot.id === binding.creatingBotId)
  return creatingAgentBot?.domain ?? overview.defaultBot?.domain
}

const PROVIDER_CHAT_LINK_BUILDERS: Partial<
  Record<
    ConnectorProviderId,
    (
      binding: Pick<ConnectorChannelBinding, 'externalChatId'>,
      domain?: ConnectorRegion
    ) => string | null
  >
> = {
  feishu: (binding, domain) => {
    const chatId = binding.externalChatId.trim()
    if (!chatId) return null
    return `https://${feishuAppLinkHost(domain)}/client/chat/open?openChatId=${encodeURIComponent(chatId)}`
  }
}

const PROVIDER_BOT_CHAT_LINK_BUILDERS: Partial<
  Record<ConnectorProviderId, (bot: ConnectorBotLinkTarget) => string | null>
> = {
  feishu: (bot) => {
    const openId = bot.botOpenId?.trim()
    if (!openId) return null
    return `https://${feishuAppLinkHost(bot.domain)}/client/chat/open?openId=${encodeURIComponent(openId)}`
  }
}

export function buildConnectorBindingUrl(
  overview: Pick<ConnectorProviderOverview, 'defaultBot' | 'agentBots'> | undefined,
  binding: Pick<ConnectorChannelBinding, 'provider' | 'externalChatId' | 'creatingBotId'>
): string | null {
  const builder = PROVIDER_CHAT_LINK_BUILDERS[binding.provider]
  if (!builder) return null
  return builder(binding, resolveConnectorBindingDomain(overview, binding))
}

export function buildConnectorBotChatUrl(
  provider: ConnectorProviderId,
  bot: ConnectorBotLinkTarget
): string | null {
  const builder = PROVIDER_BOT_CHAT_LINK_BUILDERS[provider]
  return builder ? builder(bot) : null
}

export function openConnectorExternalUrl(url: string): void {
  if (window.cowooDesktop?.openExternalUrl) {
    void window.cowooDesktop.openExternalUrl(url)
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}
