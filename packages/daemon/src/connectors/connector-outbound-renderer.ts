import {
  buildFeishuInteractiveCard,
  fitFeishuCardContent,
  isCardWithinPatchAge,
  truncateDesktopPromptQuote,
  type BotCredentials,
  type ConnectorProviderAdapter
} from '@cowoo/connector'
import type { ConnectorProviderId, DaemonWsEvent, Message, PendingInteraction } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import {
  dispatchHandoffNotification,
  dispatchInteractionPrompt,
  resolveOutboundDestination,
  resolveOutboundSpeaker,
  type OutboundDispatchDeps,
  type ResolvedOutboundDestination
} from './connector-outbound-dispatch.js'
import {
  formatFinalCardMarkdown,
  listModifiedFilesForMessage,
  slugifyAttachmentName,
  summarizeAgentStage
} from './connector-outbound-helpers.js'
import type { ConnectorBotRecord, ConnectorRepository } from './connector-repository.js'

const PATCH_THROTTLE_MS = 1_500

interface ActiveCardState {
  readonly messageId: string
  readonly threadId: string
  readonly agentId: string
  readonly bot: ConnectorBotRecord
  readonly credentials: BotCredentials
  readonly destination: ResolvedOutboundDestination
  readonly desktopQuote?: string
  readonly speakerFallbackName?: string
  readonly createdAt: number
  externalMessageId: string | null
  readonly createPromise: Promise<string | null>
  stageLabel: string
  editedFilesCount: number
  lastPatchedAt: number
  pendingTimer: ReturnType<typeof setTimeout> | null
  finalized: boolean
}

export interface ConnectorOutboundRendererDeps {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | null
  readonly getBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
  readonly onInteractionRequested?: (interaction: PendingInteraction) => void
  readonly onInteractionResolved?: (requestId: string) => void
  readonly throttleMs?: number
  readonly now?: () => number
}

export class ConnectorOutboundRenderer {
  private readonly activeCards = new Map<string, ActiveCardState>()
  private readonly desktopQuotes = new Map<string, string>()
  private readonly chatBotMembershipCache = new Map<string, Set<string>>()
  private readonly throttleMs: number
  private readonly dispatchDeps: OutboundDispatchDeps

  constructor(private readonly deps: ConnectorOutboundRendererDeps) {
    this.throttleMs = deps.throttleMs ?? PATCH_THROTTLE_MS
    this.dispatchDeps = {
      repository: deps.repository,
      connectorRepo: deps.connectorRepo,
      getAdapter: deps.getAdapter,
      getBotCredentials: deps.getBotCredentials,
      chatBotMembershipCache: this.chatBotMembershipCache
    }
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  invalidateChatMembership(chatId: string): void {
    this.chatBotMembershipCache.delete(chatId)
  }

  clearThread(threadId: string): void {
    for (const [messageId, card] of this.activeCards.entries()) {
      if (card.threadId === threadId) {
        if (card.pendingTimer) clearTimeout(card.pendingTimer)
        card.finalized = true
        this.activeCards.delete(messageId)
      }
    }
  }

  dispose(): void {
    for (const card of this.activeCards.values()) {
      if (card.pendingTimer) clearTimeout(card.pendingTimer)
      card.finalized = true
    }
    this.activeCards.clear()
    this.desktopQuotes.clear()
    this.chatBotMembershipCache.clear()
  }

  handleDaemonEvent(event: DaemonWsEvent): void {
    switch (event.kind) {
      case 'message_created':
        this.onMessageCreated(event.message)
        break
      case 'agent_event':
        this.onAgentEvent(event.messageId, event.event)
        break
      case 'message_updated':
        this.onMessageUpdated(event.message)
        break
      case 'handoff_updated':
        void dispatchHandoffNotification(this.dispatchDeps, event.handoff)
        break
      case 'interaction_requested':
        if (event.interaction.kind !== 'connector_auth') {
          this.deps.onInteractionRequested?.(event.interaction)
          void dispatchInteractionPrompt(this.dispatchDeps, event.interaction)
        }
        break
      case 'interaction_resolved':
        this.deps.onInteractionResolved?.(event.requestId)
        break
    }
  }

  private onMessageCreated(message: Message): void {
    if (message.senderType === 'user') {
      if (!message.origin) {
        const summary = truncateDesktopPromptQuote(message.content)
        if (summary) {
          const targets = message.recipientAgentIds?.length
            ? message.recipientAgentIds
            : message.targetAgentId
              ? [message.targetAgentId]
              : []
          for (const agentId of targets) {
            this.desktopQuotes.set(`${message.threadId}:${agentId}`, summary)
          }
        }
      }
      return
    }

    if (message.senderType === 'agent' && message.status === 'streaming' && message.senderAgentId) {
      void this.startStreamingCard(message)
    }
  }

  private async startStreamingCard(message: Message): Promise<void> {
    if (!message.senderAgentId) return
    const destination = resolveOutboundDestination(this.dispatchDeps, message.threadId)
    if (!destination) return

    const speaker = await resolveOutboundSpeaker(
      this.dispatchDeps,
      destination,
      message.senderAgentId
    )
    const adapter = this.deps.getAdapter(destination.provider)
    if (!speaker || !adapter) return

    const quoteKey = `${message.threadId}:${message.senderAgentId}`
    const desktopQuote = this.desktopQuotes.get(quoteKey)
    if (desktopQuote) this.desktopQuotes.delete(quoteKey)

    const initialCard = buildFeishuInteractiveCard({
      markdown: '_Thinking…_',
      desktopQuote,
      speakerFallbackName: speaker.speakerFallbackName
    })

    const createPromise = adapter
      .sendCard(speaker.credentials, {
        receiveIdType: destination.receiveIdType,
        receiveId: destination.receiveId,
        cardJson: initialCard,
        replyToMessageId: destination.replyToMessageId,
        replyInThread: destination.replyInThread
      })
      .then((sent) => {
        this.deps.connectorRepo.recordOutboundMessage({
          provider: destination.provider,
          externalMessageId: sent.externalMessageId,
          cowooMessageId: message.id,
          threadId: message.threadId,
          botId: speaker.bot.id
        })
        return sent.externalMessageId
      })
      .catch(() => null)

    const state: ActiveCardState = {
      messageId: message.id,
      threadId: message.threadId,
      agentId: message.senderAgentId,
      bot: speaker.bot,
      credentials: speaker.credentials,
      destination,
      desktopQuote,
      speakerFallbackName: speaker.speakerFallbackName,
      createdAt: this.now(),
      externalMessageId: null,
      createPromise,
      stageLabel: 'Thinking…',
      editedFilesCount: 0,
      lastPatchedAt: this.now(),
      pendingTimer: null,
      finalized: false
    }

    this.activeCards.set(message.id, state)
    state.externalMessageId = await createPromise
  }

  private onAgentEvent(
    messageId: string,
    event: Extract<DaemonWsEvent, { kind: 'agent_event' }>['event']
  ): void {
    const state = this.activeCards.get(messageId)
    if (!state || state.finalized) return
    const nextStage = summarizeAgentStage(event, state.editedFilesCount)
    if (!nextStage) return
    state.editedFilesCount = nextStage.editedFilesCount
    if (nextStage.label === state.stageLabel) return
    state.stageLabel = nextStage.label
    this.scheduleStagePatch(state)
  }

  private scheduleStagePatch(state: ActiveCardState): void {
    if (state.pendingTimer || state.finalized) return
    const delay = Math.max(0, this.throttleMs - (this.now() - state.lastPatchedAt))
    state.pendingTimer = setTimeout(() => {
      state.pendingTimer = null
      if (!state.finalized) void this.flushStagePatch(state)
    }, delay)
  }

  private async flushStagePatch(state: ActiveCardState): Promise<void> {
    const externalMessageId = state.externalMessageId ?? (await state.createPromise)
    if (!externalMessageId || state.finalized) return
    if (!isCardWithinPatchAge(state.createdAt, this.now())) return
    const adapter = this.deps.getAdapter(state.destination.provider)
    if (!adapter) return
    const cardJson = buildFeishuInteractiveCard({
      markdown: `_${state.stageLabel}_`,
      desktopQuote: state.desktopQuote,
      speakerFallbackName: state.speakerFallbackName
    })
    try {
      await adapter.patchCard(state.credentials, externalMessageId, cardJson)
      state.lastPatchedAt = this.now()
    } catch {
      // Ignore transient patch errors; final message_updated reconciles.
    }
  }

  private onMessageUpdated(message: Message): void {
    if (message.senderType !== 'agent' || message.status === 'streaming') return
    const state = this.activeCards.get(message.id)
    if (!state) return
    if (state.pendingTimer) {
      clearTimeout(state.pendingTimer)
      state.pendingTimer = null
    }
    state.finalized = true
    this.activeCards.delete(message.id)
    void this.finalizeCard(state, message)
  }

  private async finalizeCard(state: ActiveCardState, message: Message): Promise<void> {
    const externalMessageId = state.externalMessageId ?? (await state.createPromise)
    const adapter = this.deps.getAdapter(state.destination.provider)
    if (!adapter) return

    const modifiedFiles = listModifiedFilesForMessage(this.deps.db, message.id)
    const finalStatus = message.status === 'streaming' ? 'done' : message.status
    const markdown = formatFinalCardMarkdown(message.content, finalStatus, modifiedFiles)
    const fitted = fitFeishuCardContent({
      markdown,
      desktopQuote: state.desktopQuote,
      speakerFallbackName: state.speakerFallbackName
    })

    try {
      if (externalMessageId && isCardWithinPatchAge(state.createdAt, this.now())) {
        await adapter.patchCard(state.credentials, externalMessageId, fitted.cardJson)
      } else {
        const sent = await adapter.sendCard(state.credentials, {
          receiveIdType: state.destination.receiveIdType,
          receiveId: state.destination.receiveId,
          cardJson: fitted.cardJson,
          replyToMessageId: state.destination.replyToMessageId,
          replyInThread: state.destination.replyInThread
        })
        this.deps.connectorRepo.recordOutboundMessage({
          provider: state.destination.provider,
          externalMessageId: sent.externalMessageId,
          cowooMessageId: message.id,
          threadId: state.threadId,
          botId: state.bot.id
        })
      }

      if (fitted.truncated && fitted.overflowMarkdown) {
        const thread = this.deps.repository.getThreadById(state.threadId)
        const fileName = slugifyAttachmentName(thread?.title ?? 'response', message.id)
        const uploaded = await adapter.uploadFile(state.credentials, {
          fileName,
          bytes: Buffer.from(fitted.overflowMarkdown, 'utf8')
        })
        const sentFile = await adapter.sendFileMessage(state.credentials, {
          receiveIdType: state.destination.receiveIdType,
          receiveId: state.destination.receiveId,
          fileKey: uploaded.fileKey,
          replyToMessageId: state.destination.replyToMessageId,
          replyInThread: state.destination.replyInThread
        })
        this.deps.connectorRepo.recordOutboundMessage({
          provider: state.destination.provider,
          externalMessageId: sentFile.externalMessageId,
          cowooMessageId: message.id,
          threadId: state.threadId,
          botId: state.bot.id
        })
      }
    } catch {
      // Never crash daemon broadcast loop on remote delivery failure.
    }
  }
}
