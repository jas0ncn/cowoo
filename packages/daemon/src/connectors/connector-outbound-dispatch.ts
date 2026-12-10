import {
  buildFeishuInteractiveCard,
  fitFeishuCardContent,
  isCardWithinPatchAge,
  type BotCredentials,
  type ConnectorProviderAdapter
} from '@cowoo/connector'
import type { ConnectorProviderId, DaemonWsEvent, Message, PendingInteraction } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import { formatAskUserQuestionCard } from './connector-inbound-helpers.js'
import {
  formatFinalCardMarkdown,
  listModifiedFilesForMessage,
  slugifyAttachmentName
} from './connector-outbound-helpers.js'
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

export interface OutboundDispatchDeps {
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | null
  readonly getBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
  readonly chatBotMembershipCache: Map<string, Set<string>>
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

async function isBotInChat(
  deps: OutboundDispatchDeps,
  adapter: ConnectorProviderAdapter,
  creatingBot: ConnectorBotRecord,
  chatId: string,
  targetAppId: string
): Promise<boolean> {
  let cached = deps.chatBotMembershipCache.get(chatId)
  if (!cached) {
    const creds = await deps.getBotCredentials(creatingBot)
    if (!creds) return false
    try {
      cached = new Set(await adapter.listChannelBots(creds, chatId))
      deps.chatBotMembershipCache.set(chatId, cached)
    } catch {
      return false
    }
  }
  return cached.has(targetAppId)
}

export async function resolveOutboundSpeaker(
  deps: OutboundDispatchDeps,
  destination: ResolvedOutboundDestination,
  agentId: string
): Promise<{
  readonly bot: ConnectorBotRecord
  readonly credentials: BotCredentials
  readonly speakerFallbackName?: string
} | null> {
  const adapter = deps.getAdapter(destination.provider)
  const creatingBot = deps.connectorRepo.getBotById(destination.creatingBotId)
  if (!adapter || !creatingBot) return null

  const agent = deps.repository.getAgentById(agentId)
  const agentBot = deps.connectorRepo.getAgentBot(destination.provider, agentId)

  if (agentBot && agentBot.enabled && agentBot.status === 'connected') {
    const canSpeakDirectly =
      !destination.chatIdForMembership ||
      agentBot.id === creatingBot.id ||
      (await isBotInChat(
        deps,
        adapter,
        creatingBot,
        destination.chatIdForMembership,
        agentBot.externalAppId
      ))
    if (canSpeakDirectly) {
      const creds = await deps.getBotCredentials(agentBot)
      if (creds) return { bot: agentBot, credentials: creds }
    }
  }

  const fallbackCreds = await deps.getBotCredentials(creatingBot)
  if (!fallbackCreds) return null
  return {
    bot: creatingBot,
    credentials: fallbackCreds,
    speakerFallbackName: agentBot?.id === creatingBot.id ? undefined : (agent?.name ?? 'Agent')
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

export async function deliverFinalFeishuCard(
  deps: OutboundDispatchDeps & { readonly db: DatabaseSync; readonly now: () => number },
  target: {
    readonly threadId: string
    readonly bot: ConnectorBotRecord
    readonly credentials: BotCredentials
    readonly destination: ResolvedOutboundDestination
    readonly desktopQuote?: string
    readonly speakerFallbackName?: string
    readonly createdAt: number
    readonly externalMessageId: string | null
  },
  message: Message
): Promise<void> {
  const adapter = deps.getAdapter(target.destination.provider)
  if (!adapter) return

  const modifiedFiles = listModifiedFilesForMessage(deps.db, message.id)
  const finalStatus = message.status === 'streaming' ? 'done' : message.status
  const markdown = formatFinalCardMarkdown(message.content, finalStatus, modifiedFiles)
  const fitted = fitFeishuCardContent({
    markdown,
    desktopQuote: target.desktopQuote,
    speakerFallbackName: target.speakerFallbackName
  })

  try {
    if (target.externalMessageId && isCardWithinPatchAge(target.createdAt, deps.now())) {
      await adapter.patchCard(target.credentials, target.externalMessageId, fitted.cardJson)
    } else {
      const sent = await adapter.sendCard(target.credentials, {
        receiveIdType: target.destination.receiveIdType,
        receiveId: target.destination.receiveId,
        cardJson: fitted.cardJson,
        replyToMessageId: target.destination.replyToMessageId,
        replyInThread: target.destination.replyInThread
      })
      deps.connectorRepo.recordOutboundMessage({
        provider: target.destination.provider,
        externalMessageId: sent.externalMessageId,
        cowooMessageId: message.id,
        threadId: target.threadId,
        botId: target.bot.id
      })
    }

    if (fitted.truncated && fitted.overflowMarkdown) {
      const thread = deps.repository.getThreadById(target.threadId)
      const fileName = slugifyAttachmentName(thread?.title ?? 'response', message.id)
      const uploaded = await adapter.uploadFile(target.credentials, {
        fileName,
        bytes: Buffer.from(fitted.overflowMarkdown, 'utf8')
      })
      const sentFile = await adapter.sendFileMessage(target.credentials, {
        receiveIdType: target.destination.receiveIdType,
        receiveId: target.destination.receiveId,
        fileKey: uploaded.fileKey,
        replyToMessageId: target.destination.replyToMessageId,
        replyInThread: target.destination.replyInThread
      })
      deps.connectorRepo.recordOutboundMessage({
        provider: target.destination.provider,
        externalMessageId: sentFile.externalMessageId,
        cowooMessageId: message.id,
        threadId: target.threadId,
        botId: target.bot.id
      })
    }
  } catch {
    // Never crash daemon broadcast loop on remote delivery failure.
  }
}
