import { bindVerifiedAccount } from './connector-woo-auto-bind.js'
import type { BotCredentials, ConnectorProviderAdapter } from '@cowoo/connector'
import type {
  WooDirectOwner,
  ConnectorRegion,
  ConnectorBotScope,
  ConnectorBotSummary,
  ConnectorProviderId
} from '@cowoo/shared'
import {
  toBotSummary,
  type ConnectorBotRecord,
  type ConnectorRepository
} from './connector-repository.js'
import { ConnectorSecretStore, formatSecretHint } from './connector-secret-store.js'

export interface FinalizeBotCredentialsInput {
  readonly provider: ConnectorProviderId
  readonly scope: ConnectorBotScope
  readonly agentId: string | null
  readonly defaultProjectId: string | null
  readonly credentials: BotCredentials
  readonly scannerOpenId?: string
}

export function manualBotCredentials(input: {
  readonly provider: ConnectorProviderId
  readonly scope: ConnectorBotScope
  readonly agentId?: string | null
  readonly defaultProjectId?: string | null
  readonly appId: string
  readonly appSecret: string
  readonly domain?: ConnectorRegion
}): FinalizeBotCredentialsInput {
  return {
    provider: input.provider,
    scope: input.scope,
    agentId: input.agentId ?? null,
    defaultProjectId: input.defaultProjectId ?? null,
    credentials: {
      appId: input.appId.trim(),
      appSecret: input.appSecret.trim(),
      domain: input.domain ?? 'feishu'
    }
  }
}

export async function finalizeConnectorBotCredentials(
  input: FinalizeBotCredentialsInput,
  {
    wooBridge,
    adapter,
    connectorRepo,
    secretStore,
    connectStream,
    inviteAgentBot,
    broadcastOverview
  }: {
    readonly wooBridge?: import('./connector-woo-direct.js').WooDirectBridge
    readonly adapter: ConnectorProviderAdapter
    readonly connectorRepo: ConnectorRepository
    readonly secretStore: ConnectorSecretStore
    readonly connectStream: (botId: string) => Promise<void>
    readonly inviteAgentBot: (bot: ConnectorBotRecord) => Promise<void>
    readonly broadcastOverview: (provider: ConnectorProviderId) => void
  }
): Promise<ConnectorBotSummary> {
  const state = connectorRepo.ensureProvider(input.provider)
  const verification = await adapter.verifyAndEnforceBot(input.credentials, {
    includeOptionalMentionFreeScope: state.settings.mentionFreeGroupReplies
  })
  const secretCiphertext = await secretStore.encrypt(input.credentials.appSecret)
  const bot = connectorRepo.upsertBot({
    provider: input.provider,
    scope: input.scope,
    agentId: input.agentId,
    defaultProjectId: input.defaultProjectId,
    externalAppId: input.credentials.appId,
    botName: verification.botName,
    botOpenId: verification.botOpenId,
    domain: verification.domain,
    secretCiphertext,
    secretHint: formatSecretHint(input.credentials.appSecret),
    status: 'connecting',
    enabled: true,
    lastError: null,
    missingRequiredScopes: verification.missingRequiredScopes,
    missingOptionalScopes: verification.missingOptionalScopes
  })

  let scanner: Pick<WooDirectOwner, 'id' | 'idType'> | undefined
  if (input.scannerOpenId) {
    const resolved = await adapter.resolveUserIdentity(input.credentials, input.scannerOpenId)
    scanner = {
      id: resolved.unionId ?? input.scannerOpenId,
      idType: resolved.unionId ? 'union_id' : 'open_id'
    }
    // An Agent QR must not become a legacy Woo verification on restart.
    const previous = connectorRepo
      .ensureProvider(input.provider)
      .allowlist.find((e) => e.id === scanner?.id)
    connectorRepo.upsertAllowlistEntry(input.provider, {
      ...scanner,
      displayName: resolved.displayName,
      source: 'qr_scan',
      verifiedWooAppId:
        bot.scope === 'global'
          ? bot.externalAppId
          : (previous?.verifiedWooAppId ?? bot.externalAppId)
    })
  }

  await bindVerifiedAccount(connectorRepo, wooBridge, bot, scanner)
  await connectStream(bot.id)
  if (bot.scope === 'agent' && bot.agentId) {
    void inviteAgentBot(bot)
  }

  broadcastOverview(input.provider)
  return toBotSummary(
    connectorRepo.getBotById(bot.id) ?? bot,
    state.settings.mentionFreeGroupReplies
  )
}

export async function recheckConnectorBotCredentials(
  provider: ConnectorProviderId,
  botId: string,
  deps: {
    readonly adapter: ConnectorProviderAdapter
    readonly connectorRepo: ConnectorRepository
    readonly getCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
    readonly broadcastOverview: (provider: ConnectorProviderId) => void
  }
): Promise<ConnectorBotSummary> {
  const { connectorRepo, adapter } = deps
  const bot = connectorRepo.getBotById(botId)
  if (!bot || bot.provider !== provider) throw new Error('Connector bot not found')
  const credentials = await deps.getCredentials(bot)
  if (!credentials) throw new Error('Unable to decrypt bot credentials')

  const { settings } = connectorRepo.ensureProvider(provider)
  const verification = await adapter.verifyAndEnforceBot(credentials, {
    includeOptionalMentionFreeScope: settings.mentionFreeGroupReplies
  })
  const updated = connectorRepo.updateBotState(bot.id, {
    botName: verification.botName,
    botOpenId: verification.botOpenId,
    missingRequiredScopes: verification.missingRequiredScopes,
    missingOptionalScopes: verification.missingOptionalScopes,
    lastError: null
  })!
  deps.broadcastOverview(provider)
  return toBotSummary(updated, settings.mentionFreeGroupReplies)
}
