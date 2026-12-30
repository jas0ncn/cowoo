import {
  formatFeishuInboundMessageText,
  type NormalizedInboundMention,
  type NormalizedInboundMessage
} from '@cowoo/connector'
import {
  normalizeAgentNameKey,
  agentMentionPattern,
  displayStructuredAgentMentions,
  formatStructuredAgentMention,
  type Agent
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import { resolveGroupContinuation } from './connector-message-routing.js'
import type {
  ConnectorBotRecord,
  ConnectorChannelBindingRecord,
  ConnectorRepository
} from './connector-repository.js'

const LEADING_STRUCTURED_MENTIONS_PATTERN = /^(?:<mention>@[^<>\r\n]+<\/?mention>\s*)+/
const TRAILING_STRUCTURED_MENTIONS_PATTERN = /(?:\s*<mention>@[^<>\r\n]+<\/?mention>)+$/

export function stripLeadingStructuredMentions(text: string): string {
  return text.trimStart().replace(LEADING_STRUCTURED_MENTIONS_PATTERN, '').trimStart()
}

export function normalizeAskUserReplyText(text: string): string {
  const edgeStripped = stripLeadingStructuredMentions(text)
    .trimEnd()
    .replace(TRAILING_STRUCTURED_MENTIONS_PATTERN, '')
    .trim()
  return displayStructuredAgentMentions(edgeStripped).trim()
}

interface ConnectorBotLookup {
  readonly byAppId: ReadonlyMap<string, ConnectorBotRecord>
  readonly byOpenId: ReadonlyMap<string, ConnectorBotRecord>
  /** Maps lowercased botName to the bot only when unique across all bots of the provider. */
  readonly uniqueByLowerName: ReadonlyMap<string, ConnectorBotRecord | null>
}

export function buildConnectorBotLookup(
  allBots: readonly ConnectorBotRecord[]
): ConnectorBotLookup {
  const byAppId = new Map<string, ConnectorBotRecord>()
  const byOpenId = new Map<string, ConnectorBotRecord>()
  const uniqueByLowerName = new Map<string, ConnectorBotRecord | null>()
  for (const bot of allBots) {
    if (bot.externalAppId) byAppId.set(bot.externalAppId, bot)
    if (bot.botOpenId) byOpenId.set(bot.botOpenId, bot)
    const lowerName = normalizeAgentNameKey(bot.botName?.trim() ?? '')
    if (lowerName) {
      uniqueByLowerName.set(lowerName, uniqueByLowerName.has(lowerName) ? null : bot)
    }
  }
  return { byAppId, byOpenId, uniqueByLowerName }
}

export function resolveConnectorMentionBot(
  mention: Pick<NormalizedInboundMention, 'appId' | 'openId' | 'mentionedType' | 'name'>,
  lookup: ConnectorBotLookup
): ConnectorBotRecord | null {
  if (mention.appId) {
    return lookup.byAppId.get(mention.appId) ?? null
  }
  if (mention.mentionedType === 'user') return null
  if (mention.openId) {
    const byOpen = lookup.byOpenId.get(mention.openId)
    if (byOpen) return byOpen
  }
  if (mention.mentionedType === 'bot' && mention.name?.trim()) {
    return lookup.uniqueByLowerName.get(normalizeAgentNameKey(mention.name.trim())) ?? null
  }
  return null
}

export function normalizeBoundGroupInboundMessage(input: {
  readonly message: NormalizedInboundMessage
  readonly projectAgents: readonly Agent[]
  readonly allBots: readonly ConnectorBotRecord[]
}): NormalizedInboundMessage {
  if (input.message.provider !== 'feishu') return input.message
  if (
    input.message.mentions.length === 0 &&
    !(input.message.messageType === 'post' && input.message.rawContent)
  ) {
    return input.message
  }
  const activeById = new Map(input.projectAgents.map((agent) => [agent.id, agent]))
  const lookup = buildConnectorBotLookup(input.allBots)
  const stripOpenIds = new Set<string>()
  const replaceByOpenId = new Map<string, string>()
  const stripKeys = new Set<string>()
  const replaceByKey = new Map<string, string>()

  for (const bot of input.allBots) {
    if (!bot.botOpenId) continue
    if (bot.scope === 'global') {
      stripOpenIds.add(bot.botOpenId)
      continue
    }
    if (bot.agentId) {
      const activeAgent = activeById.get(bot.agentId)
      if (activeAgent) {
        replaceByOpenId.set(bot.botOpenId, formatStructuredAgentMention(activeAgent.name))
      }
    }
  }

  for (const mention of input.message.mentions) {
    const bot = resolveConnectorMentionBot(mention, lookup)
    if (!bot) continue
    if (bot.scope === 'global') {
      if (mention.openId) stripOpenIds.add(mention.openId)
      if (mention.key) stripKeys.add(mention.key)
      continue
    }
    if (bot.agentId) {
      const activeAgent = activeById.get(bot.agentId)
      if (activeAgent) {
        const formatted = formatStructuredAgentMention(activeAgent.name)
        if (mention.openId) replaceByOpenId.set(mention.openId, formatted)
        if (mention.key) replaceByKey.set(mention.key, formatted)
      }
    }
  }

  const text = formatFeishuInboundMessageText(input.message, {
    stripOpenIds,
    replaceByOpenId,
    stripKeys,
    replaceByKey
  })
  return text === input.message.text ? input.message : { ...input.message, text }
}

export interface MentionResolutionResult {
  readonly targetAgents: Agent[]
  readonly blockedNotice?: { readonly bot: ConnectorBotRecord | null; readonly message: string }
}

export function resolveMentionedAgents(input: {
  readonly message: NormalizedInboundMessage
  readonly projectAgents: readonly Agent[]
  readonly allBots: readonly ConnectorBotRecord[]
  readonly lookupAgentById: (agentId: string) => Agent | null
}): MentionResolutionResult {
  const activeById = new Map(input.projectAgents.map((a) => [a.id, a]))
  const activeByLowerName = new Map(
    input.projectAgents.map((a) => [normalizeAgentNameKey(a.name), a])
  )
  const lookup = buildConnectorBotLookup(input.allBots)

  const matched = new Map<string, Agent>()
  const globalBotMentionNames = new Set<string>()

  for (const mention of input.message.mentions) {
    const bot = resolveConnectorMentionBot(mention, lookup)
    if (bot?.scope === 'global') {
      for (const name of [mention.name, bot.botName]) {
        if (name) globalBotMentionNames.add(normalizeAgentNameKey(name.trim()))
      }
      continue
    }
    if (bot?.agentId) {
      const activeAgent = activeById.get(bot.agentId)
      if (activeAgent) {
        matched.set(activeAgent.id, activeAgent)
        continue
      }
      const anyAgent = input.lookupAgentById(bot.agentId)
      if (anyAgent?.archivedAt != null) {
        return {
          targetAgents: [],
          blockedNotice: {
            bot,
            message: `Agent **@${anyAgent.name}** is archived in Cowoo and cannot respond here.`
          }
        }
      }
      return {
        targetAgents: [],
        blockedNotice: {
          bot,
          message: `Bot **${bot.botName || bot.externalAppId}** belongs to another Cowoo project and is not in this project's active roster.`
        }
      }
    }

    if (mention.name) {
      const byName = activeByLowerName.get(normalizeAgentNameKey(mention.name.trim()))
      if (byName) matched.set(byName.id, byName)
    }
  }

  // Match typed aliases before Feishu placeholders are replaced with display names.
  const pattern = agentMentionPattern(input.projectAgents.map((a) => a.name))
  if (pattern)
    for (const match of input.message.rawText.matchAll(pattern)) {
      const key = normalizeAgentNameKey(match[1]!)
      const agent = activeByLowerName.get(key)
      if (agent && !globalBotMentionNames.has(key)) matched.set(agent.id, agent)
    }
  return { targetAgents: [...matched.values()] }
}

export function selectInboundTargetAgents(input: {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly message: NormalizedInboundMessage
  readonly projectId: string
  readonly threadId: string
  readonly binding: ConnectorChannelBindingRecord | null
  readonly directAgent?: Agent
  readonly lastAddressedAgentId?: string | null
}): MentionResolutionResult & { readonly promptGuidance?: string } {
  const { repository, connectorRepo, projectId, directAgent, message } = input
  const project = repository.getProjectById(projectId)
  const projectAgents = project ? repository.listProjectAgents(projectId) : []
  if (!project || projectAgents.length === 0) return { targetAgents: [] }
  if (directAgent) return { targetAgents: [directAgent] }
  const resolution = resolveMentionedAgents({
    message,
    projectAgents,
    allBots: connectorRepo.listBots(message.provider),
    lookupAgentById: (id) => repository.getAgentById(id)
  })
  if (resolution.blockedNotice || resolution.targetAgents.length > 0) return resolution
  const fallback = resolveGroupContinuation({ ...input, project, projectAgents })
  return fallback
    ? { targetAgents: [fallback.agent], promptGuidance: fallback.promptGuidance }
    : resolution
}
