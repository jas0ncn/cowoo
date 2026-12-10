import {
  buildFeishuInteractiveCard,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type MessageReactionState
} from '@cowoo/connector'
import type { ConnectorProviderId, DaemonWsEvent, PendingInteraction } from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import { formatAskUserQuestionCard } from './connector-inbound-helpers.js'
import type { ConnectorBotRecord, ConnectorRepository } from './connector-repository.js'

export interface ResolvedOutboundDestination {
  readonly provider: ConnectorProviderId
  readonly receiveIdType: 'chat_id' | 'union_id' | 'open_id'
  readonly receiveId: string
  readonly replyToMessageId?: string
  readonly replyInThread?: boolean
  readonly creatingBotId: string
  readonly chatIdForMembership?: string
}

const BOT_NOT_IN_CHAT_TTL_MS = 5 * 60_000

export interface OutboundDispatchDeps {
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | null
  readonly getBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
  readonly botNotInChatCache: Map<string, number>
  readonly now: () => number
}

export interface OutboundSpeakerFallback {
  readonly bot: ConnectorBotRecord
  readonly credentials: BotCredentials
  readonly speakerFallbackName: string
}

export interface ResolvedOutboundSpeaker {
  readonly bot: ConnectorBotRecord
  readonly credentials: BotCredentials
  readonly speakerFallbackName?: string
  readonly fallback?: OutboundSpeakerFallback
}

export function resolveOutboundDestination(
  deps: OutboundDispatchDeps,
  threadId: string
): ResolvedOutboundDestination | null {
  const thread = deps.repository.getThreadById(threadId)
  if (!thread) return null
  const provider: ConnectorProviderId = 'feishu'
  const providerState = deps.connectorRepo.ensureProvider(provider)
  if (!providerState.enabled) return null

  if (thread.directAgentId) {
    const agentBot = deps.connectorRepo.getAgentBot(provider, thread.directAgentId)
    if (!agentBot || !agentBot.enabled) return null
    const agent = deps.repository.getAgentById(thread.directAgentId)
    if (!agent) return null
    if (agent.scope === 'global' && agentBot.defaultProjectId !== thread.projectId) return null
    const owner =
      providerState.allowlist.find((e) => e.idType === 'union_id') ?? providerState.allowlist[0]
    if (!owner) return null
    return {
      provider,
      receiveIdType: owner.idType,
      receiveId: owner.id,
      creatingBotId: agentBot.id
    }
  }

  const threadBinding = deps.connectorRepo.getThreadBinding(provider, threadId)
  if (threadBinding && threadBinding.status === 'active') {
    return {
      provider,
      receiveIdType: 'chat_id',
      receiveId: threadBinding.externalChatId,
      creatingBotId: threadBinding.creatingBotId,
      chatIdForMembership: threadBinding.externalChatId
    }
  }

  const link = deps.connectorRepo.getThreadLinkByThreadId(provider, threadId)
  if (link) {
    const projectBinding = deps.connectorRepo.getProjectBinding(provider, thread.projectId)
    if (
      projectBinding &&
      projectBinding.status === 'active' &&
      link.externalChatId === projectBinding.externalChatId
    ) {
      return {
        provider,
        receiveIdType: 'chat_id',
        receiveId: projectBinding.externalChatId,
        replyToMessageId: link.rootMessageId,
        replyInThread: true,
        creatingBotId: projectBinding.creatingBotId,
        chatIdForMembership: projectBinding.externalChatId
      }
    }
  }

  return null
}

function notInChatKey(chatId: string, appId: string): string {
  return `${chatId}:${appId}`
}

function isBotMarkedNotInChat(deps: OutboundDispatchDeps, chatId: string, appId: string): boolean {
  const key = notInChatKey(chatId, appId)
  const expiresAt = deps.botNotInChatCache.get(key)
  if (expiresAt === undefined) return false
  if (expiresAt <= deps.now()) {
    deps.botNotInChatCache.delete(key)
    return false
  }
  return true
}

export function markBotNotInChat(deps: OutboundDispatchDeps, chatId: string, appId: string): void {
  deps.botNotInChatCache.set(notInChatKey(chatId, appId), deps.now() + BOT_NOT_IN_CHAT_TTL_MS)
}

export async function resolveOutboundSpeaker(
  deps: OutboundDispatchDeps,
  destination: ResolvedOutboundDestination,
  agentId: string
): Promise<ResolvedOutboundSpeaker | null> {
  const adapter = deps.getAdapter(destination.provider)
  const creatingBot = deps.connectorRepo.getBotById(destination.creatingBotId)
  if (!adapter || !creatingBot) return null

  const agent = deps.repository.getAgentById(agentId)
  const agentBot = deps.connectorRepo.getAgentBot(destination.provider, agentId)
  const fallbackName = agent?.name ?? 'Agent'

  if (agentBot && agentBot.enabled && agentBot.status === 'connected') {
    const blockedByCache =
      destination.chatIdForMembership &&
      agentBot.id !== creatingBot.id &&
      isBotMarkedNotInChat(deps, destination.chatIdForMembership, agentBot.externalAppId)
    if (!blockedByCache) {
      const creds = await deps.getBotCredentials(agentBot)
      if (creds) {
        let fallback: OutboundSpeakerFallback | undefined
        if (destination.chatIdForMembership && agentBot.id !== creatingBot.id) {
          const fallbackCreds = await deps.getBotCredentials(creatingBot)
          if (fallbackCreds) {
            fallback = {
              bot: creatingBot,
              credentials: fallbackCreds,
              speakerFallbackName: fallbackName
            }
          }
        }
        return { bot: agentBot, credentials: creds, fallback }
      }
    }
  }

  const fallbackCreds = await deps.getBotCredentials(creatingBot)
  if (!fallbackCreds) return null
  return {
    bot: creatingBot,
    credentials: fallbackCreds,
    speakerFallbackName: agentBot?.id === creatingBot.id ? undefined : fallbackName
  }
}

export async function dispatchHandoffNotification(
  deps: OutboundDispatchDeps,
  handoff: Extract<DaemonWsEvent, { kind: 'handoff_updated' }>['handoff']
): Promise<void> {
  if (handoff.status !== 'queued' && handoff.status !== 'pending_confirm') return
  const destination = resolveOutboundDestination(deps, handoff.threadId)
  if (!destination) return
  const adapter = deps.getAdapter(destination.provider)
  const bot = deps.connectorRepo.getBotById(destination.creatingBotId)
  if (!adapter || !bot) return
  const creds = await deps.getBotCredentials(bot)
  if (!creds) return

  const fromName = deps.repository.getAgentById(handoff.fromAgentId)?.name ?? 'Agent'
  const toName = deps.repository.getAgentById(handoff.toAgentId)?.name ?? 'Agent'
  const markdown =
    handoff.status === 'pending_confirm'
      ? `⏸️ **Handoff Guard**: @${fromName} → @${toName}: ${handoff.title}\n\nReply \`/allow\` to continue or \`/deny\` to cancel.`
      : `🔄 **@${fromName} → @${toName}**: ${handoff.title}`

  try {
    const sent = await adapter.sendCard(creds, {
      receiveIdType: destination.receiveIdType,
      receiveId: destination.receiveId,
      cardJson: buildFeishuInteractiveCard({ markdown }),
      replyToMessageId: destination.replyToMessageId,
      replyInThread: destination.replyInThread
    })
    deps.connectorRepo.recordOutboundMessage({
      provider: destination.provider,
      externalMessageId: sent.externalMessageId,
      cowooMessageId: null,
      threadId: handoff.threadId,
      botId: bot.id
    })
  } catch {
    // Best-effort handoff notification.
  }
}

export async function dispatchInteractionPrompt(
  deps: OutboundDispatchDeps,
  interaction: Exclude<PendingInteraction, { kind: 'connector_auth' }>
): Promise<void> {
  const destination = resolveOutboundDestination(deps, interaction.threadId)
  if (!destination) return
  const adapter = deps.getAdapter(destination.provider)
  const bot = deps.connectorRepo.getBotById(destination.creatingBotId)
  if (!adapter || !bot) return
  const creds = await deps.getBotCredentials(bot)
  if (!creds) return

  const agentName = deps.repository.getAgentById(interaction.agentId)?.name ?? 'Agent'
  let markdown: string
  if (interaction.kind === 'approval') {
    const hasSession = interaction.options.some((opt) => opt.kind === 'allow_session')
    const replyHint = hasSession
      ? 'Reply `/allow`, `/allow-session`, or `/deny`.'
      : 'Reply `/allow` or `/deny`.'
    markdown = `🛡️ **Permission requested by @${agentName}**\n${interaction.title}\n\n_${replyHint}_`
  } else {
    const firstQuestion = interaction.questions[0]
    if (!firstQuestion) return
    markdown = formatAskUserQuestionCard(firstQuestion, 0, interaction.questions.length)
  }

  try {
    const sent = await adapter.sendCard(creds, {
      receiveIdType: destination.receiveIdType,
      receiveId: destination.receiveId,
      cardJson: buildFeishuInteractiveCard({ markdown }),
      replyToMessageId: destination.replyToMessageId,
      replyInThread: destination.replyInThread
    })
    deps.connectorRepo.recordOutboundMessage({
      provider: destination.provider,
      externalMessageId: sent.externalMessageId,
      cowooMessageId: null,
      threadId: interaction.threadId,
      botId: bot.id
    })
  } catch {
    // Best-effort interaction sync.
  }
}

export async function sendCardWithSpeakerFallback(
  deps: OutboundDispatchDeps,
  input: {
    readonly threadId: string
    readonly cowooMessageId: string
    readonly destination: ResolvedOutboundDestination
    readonly bot: ConnectorBotRecord
    readonly credentials: BotCredentials
    readonly fallback?: OutboundSpeakerFallback
    readonly buildCard: (speakerFallbackName?: string) => string
    readonly speakerFallbackName?: string
  }
): Promise<{
  readonly externalMessageId: string
  readonly bot: ConnectorBotRecord
  readonly credentials: BotCredentials
  readonly speakerFallbackName?: string
} | null> {
  const adapter = deps.getAdapter(input.destination.provider)
  if (!adapter) return null
  const attempt = async (
    bot: ConnectorBotRecord,
    credentials: BotCredentials,
    speakerFallbackName?: string
  ) => {
    const sent = await adapter.sendCard(credentials, {
      receiveIdType: input.destination.receiveIdType,
      receiveId: input.destination.receiveId,
      cardJson: input.buildCard(speakerFallbackName),
      replyToMessageId: input.destination.replyToMessageId,
      replyInThread: input.destination.replyInThread
    })
    deps.connectorRepo.recordOutboundMessage({
      provider: input.destination.provider,
      externalMessageId: sent.externalMessageId,
      cowooMessageId: input.cowooMessageId,
      threadId: input.threadId,
      botId: bot.id
    })
    return { externalMessageId: sent.externalMessageId, bot, credentials, speakerFallbackName }
  }
  try {
    return await attempt(input.bot, input.credentials, input.speakerFallbackName)
  } catch {
    if (!input.fallback) return null
    if (input.destination.chatIdForMembership) {
      markBotNotInChat(deps, input.destination.chatIdForMembership, input.bot.externalAppId)
    }
    try {
      return await attempt(
        input.fallback.bot,
        input.fallback.credentials,
        input.fallback.speakerFallbackName
      )
    } catch {
      return null
    }
  }
}

export async function addMessageReactionWithFallback(
  deps: OutboundDispatchDeps,
  input: {
    readonly destination: ResolvedOutboundDestination
    readonly bot: ConnectorBotRecord
    readonly credentials: BotCredentials
    readonly fallback?: OutboundSpeakerFallback
    readonly externalMessageId: string
    readonly state: MessageReactionState
  }
): Promise<{ readonly credentials: BotCredentials; readonly reactionId: string | null } | null> {
  const adapter = deps.getAdapter(input.destination.provider)
  if (!adapter?.addMessageReaction) return null
  try {
    const res = await adapter.addMessageReaction(
      input.credentials,
      input.externalMessageId,
      input.state
    )
    return { credentials: input.credentials, reactionId: res.reactionId }
  } catch {
    if (!input.fallback) return null
    if (input.destination.chatIdForMembership) {
      markBotNotInChat(deps, input.destination.chatIdForMembership, input.bot.externalAppId)
    }
    try {
      const res = await adapter.addMessageReaction(
        input.fallback.credentials,
        input.externalMessageId,
        input.state
      )
      return { credentials: input.fallback.credentials, reactionId: res.reactionId }
    } catch {
      return null
    }
  }
}

export async function removeMessageReactionBestEffort(
  deps: OutboundDispatchDeps,
  provider: ConnectorProviderId,
  credentials: BotCredentials,
  externalMessageId: string,
  reactionId: string
): Promise<void> {
  const adapter = deps.getAdapter(provider)
  if (!adapter?.removeMessageReaction) return
  try {
    await adapter.removeMessageReaction(credentials, externalMessageId, reactionId)
  } catch {
    // Best-effort reaction cleanup.
  }
}
