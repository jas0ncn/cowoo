import type {
  BotCredentials,
  ConnectorProviderAdapter,
  NormalizedInboundMention,
  NormalizedInboundMessage,
  ResolvedMessageMention
} from '@cowoo/connector'
import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import type { ConnectorIdentityCache } from './connector-identity-cache.js'
import {
  buildConnectorBotLookup,
  normalizeBoundGroupInboundMessage
} from './connector-inbound-mentions.js'
import type { ConnectorBotRecord, ConnectorChannelBindingRecord } from './connector-repository.js'

function isRemoteBotMention(remote: ResolvedMessageMention): boolean {
  return Boolean(remote.id && (remote.idType === 'app_id' || remote.id.startsWith('cli_')))
}

function matchRemoteMentionAppIds(
  localMentions: readonly NormalizedInboundMention[],
  remoteMentions: readonly ResolvedMessageMention[]
): Map<number, string | null> {
  const resolved = new Map<number, string | null>()
  const consumedRemote = new Set<number>()

  for (let i = 0; i < localMentions.length; i += 1) {
    const local = localMentions[i]!
    const remoteIdx = remoteMentions.findIndex(
      (remote, idx) => !consumedRemote.has(idx) && remote.key && remote.key === local.key
    )
    if (remoteIdx === -1) continue
    consumedRemote.add(remoteIdx)
    const remote = remoteMentions[remoteIdx]!
    resolved.set(i, isRemoteBotMention(remote) ? remote.id! : null)
  }

  // Fallback matching for post at-nodes harvested when event.mentions was omitted.
  for (let i = 0; i < localMentions.length; i += 1) {
    if (resolved.has(i)) continue
    const local = localMentions[i]!
    if (!local.openId) continue
    const bySameOpenId = remoteMentions.findIndex(
      (remote, idx) => !consumedRemote.has(idx) && remote.id === local.openId
    )
    if (bySameOpenId !== -1) {
      consumedRemote.add(bySameOpenId)
      const remote = remoteMentions[bySameOpenId]!
      resolved.set(i, isRemoteBotMention(remote) ? remote.id! : null)
      continue
    }
    const lowerName = local.name?.trim().toLowerCase()
    if (!lowerName) continue
    const matchingBotIndices: number[] = []
    for (let idx = 0; idx < remoteMentions.length; idx += 1) {
      if (consumedRemote.has(idx)) continue
      const remote = remoteMentions[idx]!
      if (isRemoteBotMention(remote) && remote.name?.trim().toLowerCase() === lowerName) {
        matchingBotIndices.push(idx)
      }
    }
    if (matchingBotIndices.length === 1) {
      const idx = matchingBotIndices[0]!
      consumedRemote.add(idx)
      resolved.set(i, remoteMentions[idx]!.id!)
    }
  }

  return resolved
}

export async function enrichCrossAppBotMentions(input: {
  readonly message: NormalizedInboundMessage
  readonly receivingBot: ConnectorBotRecord
  readonly allBots: readonly ConnectorBotRecord[]
  readonly identityCache: ConnectorIdentityCache
  readonly adapter: ConnectorProviderAdapter | null
  readonly getBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
}): Promise<NormalizedInboundMessage> {
  const { message, receivingBot, allBots, identityCache, adapter, getBotCredentials } = input
  if (message.provider !== 'feishu' || message.mentions.length === 0) return message
  const lookup = buildConnectorBotLookup(allBots)
  const appId = receivingBot.externalAppId
  let changed = false
  let needsRemoteLookup = false

  const enriched = message.mentions.map((mention) => {
    if (mention.appId || mention.mentionedType === 'user') return mention
    if (mention.openId) {
      if (receivingBot.botOpenId && mention.openId === receivingBot.botOpenId) {
        changed = true
        return { ...mention, appId: receivingBot.externalAppId }
      }
      const directBot = lookup.byOpenId.get(mention.openId)
      if (directBot) {
        changed = true
        return { ...mention, appId: directBot.externalAppId }
      }
      const cached = identityCache.getMentionAppId(appId, mention.openId)
      if (cached !== undefined) {
        changed = true
        return cached
          ? { ...mention, appId: cached }
          : { ...mention, mentionedType: 'user' as const }
      }
      if (allBots.length > 1) needsRemoteLookup = true
    }
    return mention
  })

  if (needsRemoteLookup && adapter?.resolveMessageMentions) {
    try {
      const credentials = await getBotCredentials(receivingBot)
      if (credentials) {
        const remoteMentions = await adapter.resolveMessageMentions(credentials, message.messageId)
        const matched = matchRemoteMentionAppIds(enriched, remoteMentions)
        for (const [index, resolvedAppId] of matched) {
          const mention = enriched[index]!
          if (mention.openId) {
            identityCache.learnMentionAppId(appId, mention.openId, resolvedAppId)
          }
          if (resolvedAppId && mention.appId !== resolvedAppId) {
            enriched[index] = { ...mention, appId: resolvedAppId }
            changed = true
          } else if (resolvedAppId === null && mention.mentionedType !== 'user') {
            enriched[index] = { ...mention, mentionedType: 'user' }
            changed = true
          }
        }
      }
    } catch {
      // Fall back to mentionedType='bot' unique-name resolution when API lookup fails.
    }
  }

  return changed ? { ...message, mentions: enriched } : message
}

export async function prepareBoundGroupInboundMessage(
  deps: Pick<
    ConnectorInboundRouterDeps,
    'repository' | 'connectorRepo' | 'getAdapter' | 'getBotCredentials'
  >,
  identityCache: ConnectorIdentityCache,
  receivingBot: ConnectorBotRecord,
  binding: ConnectorChannelBindingRecord,
  message: NormalizedInboundMessage
): Promise<NormalizedInboundMessage> {
  const allBots = deps.connectorRepo.listBots(message.provider)
  const enriched = await enrichCrossAppBotMentions({
    message,
    receivingBot,
    allBots,
    identityCache,
    adapter: deps.getAdapter(message.provider),
    getBotCredentials: deps.getBotCredentials
  })
  return normalizeBoundGroupInboundMessage({
    message: enriched,
    projectAgents: deps.repository.listProjectAgents(binding.projectId),
    allBots
  })
}
