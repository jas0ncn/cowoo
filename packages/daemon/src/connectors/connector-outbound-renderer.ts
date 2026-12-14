import { dispatchHandoffNotification } from './connector-handoff-notification.js'
import {
  truncateDesktopPromptQuote,
  type BotCredentials,
  type ConnectorProviderAdapter
} from '@cowoo/connector'
import {
  CHIEF_AGENT_ID,
  type ConnectorProviderId,
  type DaemonWsEvent,
  type Message,
  type PendingInteraction
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import {
  dispatchInteractionPrompt,
  resolveOutboundDestination,
  resolveOutboundSpeaker,
  type OutboundDispatchDeps
} from './connector-outbound-dispatch.js'
import {
  deliverFinalFeishuCard,
  OutboundReactionTracker,
  type ResolvedTurnSpeaker
} from './connector-outbound-helpers.js'
import type { ConnectorBotRecord, ConnectorRepository } from './connector-repository.js'

interface ActiveTurnState {
  readonly messageId: string
  readonly threadId: string
  readonly agentId: string
  readonly readyPromise: Promise<ResolvedTurnSpeaker | null>
  readonly sourceExternalMessageId?: string
  desktopQuote?: string
  readonly createdAt: number
  usedByPublication: boolean
  deliveredReply: boolean
  finalized: boolean
  pendingDelivery: Promise<void>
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
  private readonly activeTurns = new Map<string, ActiveTurnState>()
  private readonly desktopQuotes = new Map<string, string>()
  private readonly pendingSourceMessages = new Map<string, string>()
  private readonly reactions = new OutboundReactionTracker()
  private readonly botNotInChatCache = new Map<string, number>()
  private readonly dispatchDeps: OutboundDispatchDeps

  constructor(private readonly deps: ConnectorOutboundRendererDeps) {
    this.dispatchDeps = {
      repository: deps.repository,
      connectorRepo: deps.connectorRepo,
      getAdapter: deps.getAdapter,
      getBotCredentials: deps.getBotCredentials,
      botNotInChatCache: this.botNotInChatCache,
      now: () => this.now()
    }
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  invalidateChatMembership(chatId: string): void {
    const prefix = `${chatId}:`
    for (const key of this.botNotInChatCache.keys()) {
      if (key.startsWith(prefix)) this.botNotInChatCache.delete(key)
    }
  }

  clearThread(threadId: string): void {
    for (const [messageId, turn] of this.activeTurns.entries()) {
      if (turn.threadId === threadId) {
        turn.finalized = true
        this.activeTurns.delete(messageId)
        this.deps.connectorRepo.nativeStatusCards.delete(messageId)
        if (turn.sourceExternalMessageId) {
          void this.finishTurnReaction(turn, 'aborted')
        }
      }
    }
  }

  dispose(): void {
    for (const turn of this.activeTurns.values()) turn.finalized = true
    this.activeTurns.clear()
    this.desktopQuotes.clear()
    this.pendingSourceMessages.clear()
    this.reactions.clear()
    this.botNotInChatCache.clear()
  }

  handleDaemonEvent(event: DaemonWsEvent): void {
    switch (event.kind) {
      case 'message_created':
        this.onMessageCreated(event.message)
        break
      case 'message_updated':
        this.onMessageUpdated(event.message)
        break
      case 'handoff_updated':
        if (event.handoff.fromAgentId !== CHIEF_AGENT_ID)
          void dispatchHandoffNotification(this.dispatchDeps, event.handoff)
        break
      case 'interaction_requested':
        if (
          event.interaction.kind !== 'connector_auth' &&
          !this.isChiefRelayMessage(event.interaction.messageId)
        ) {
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
      const targets = message.recipientAgentIds?.length
        ? message.recipientAgentIds
        : message.targetAgentId
          ? [message.targetAgentId]
          : []
      if (message.origin?.externalMessageId) {
        for (const agentId of targets) {
          const key = `${message.threadId}:${agentId}`
          this.pendingSourceMessages.set(key, message.origin.externalMessageId)
          this.desktopQuotes.delete(key)
        }
      } else {
        const summary = truncateDesktopPromptQuote(message.content)
        for (const agentId of targets) {
          const key = `${message.threadId}:${agentId}`
          this.pendingSourceMessages.delete(key)
          if (summary) this.desktopQuotes.set(key, summary)
        }
      }
      return
    }

    // Chief's approved card has its own sender and durable delivery state.
    if (message.senderAgentId === CHIEF_AGENT_ID || this.isChiefRelayMessage(message.id)) return

    if (message.senderType === 'agent' && message.status === 'streaming' && message.senderAgentId) {
      this.startTurnTracking(message)
      return
    }

    if (
      message.senderType === 'agent' &&
      message.status === 'done' &&
      !message.turnAnchor &&
      message.senderAgentId &&
      message.content.trim()
    ) {
      void this.handleAgentPublication(message)
    }
  }

  private isChiefRelayMessage(messageId: string): boolean {
    return Boolean(
      this.deps.db
        .prepare(`SELECT 1 FROM messages m
      JOIN handoff_events h ON h.id = COALESCE(m.relay_id,
        (SELECT relay_id FROM messages WHERE id = m.turn_id))
      WHERE m.id = ? AND h.from_agent_id = ?`)
        .get(messageId, CHIEF_AGENT_ID)
    )
  }

  private startTurnTracking(message: Message): void {
    if (!message.senderAgentId) return
    const key = `${message.threadId}:${message.senderAgentId}`
    const sourceExternalMessageId = this.pendingSourceMessages.get(key)
    if (sourceExternalMessageId) this.pendingSourceMessages.delete(key)
    const desktopQuote = this.desktopQuotes.get(key)
    if (desktopQuote) this.desktopQuotes.delete(key)

    const readyPromise = this.resolveTurnSpeaker(
      message.threadId,
      message.senderAgentId,
      sourceExternalMessageId
    ).then((resolved) => {
      if (!resolved || !sourceExternalMessageId) return resolved
      this.reactions.attachLoading(this.dispatchDeps, message.id, sourceExternalMessageId, resolved)
      return resolved
    })

    const turn: ActiveTurnState = {
      messageId: message.id,
      threadId: message.threadId,
      agentId: message.senderAgentId,
      readyPromise,
      sourceExternalMessageId,
      desktopQuote,
      createdAt: this.now(),
      usedByPublication: false,
      deliveredReply: false,
      finalized: false,
      pendingDelivery: Promise.resolve()
    }
    this.activeTurns.set(message.id, turn)
  }

  private async resolveTurnSpeaker(
    threadId: string,
    agentId: string,
    sourceExternalMessageId?: string
  ): Promise<ResolvedTurnSpeaker | null> {
    const destination = resolveOutboundDestination(this.dispatchDeps, threadId)
    if (!destination) return null
    const speaker = await resolveOutboundSpeaker(this.dispatchDeps, destination, agentId)
    if (!speaker) return null
    if (destination.nativeGroup && !sourceExternalMessageId) return null
    return {
      destination: destination.nativeGroup
        ? { ...destination, replyToMessageId: sourceExternalMessageId }
        : destination,
      ...speaker
    }
  }

  private async deliverReply(
    resolved: ResolvedTurnSpeaker,
    threadId: string,
    createdAt: number,
    message: Message,
    desktopQuote?: string
  ): Promise<boolean> {
    if (
      resolved.destination.nativeGroup &&
      !resolveOutboundDestination(this.dispatchDeps, threadId)?.nativeGroup
    )
      return false
    const cardId = message.turnId ?? message.id
    const statusCard = this.deps.connectorRepo.nativeStatusCards.get(cardId)
    this.deps.connectorRepo.nativeStatusCards.delete(cardId)
    return deliverFinalFeishuCard(
      { ...this.dispatchDeps, db: this.deps.db },
      {
        threadId,
        bot: resolved.bot,
        credentials: resolved.credentials,
        destination: resolved.destination,
        desktopQuote,
        speakerFallbackName: resolved.speakerFallbackName,
        fallback: resolved.fallback,
        createdAt,
        externalMessageId: (await statusCard) ?? null
      },
      message
    )
  }

  private async handleAgentPublication(message: Message): Promise<void> {
    if (!message.senderAgentId) return
    const turn = message.turnId ? this.activeTurns.get(message.turnId) : undefined
    if (turn) {
      turn.usedByPublication = true
      const quote = turn.desktopQuote
      turn.desktopQuote = undefined
      const task = (async () => {
        const resolved = await turn.readyPromise
        if (!resolved) return
        if (await this.deliverReply(resolved, turn.threadId, turn.createdAt, message, quote)) {
          turn.deliveredReply = true
        }
      })()
      turn.pendingDelivery = turn.pendingDelivery.then(() => task)
      await task
      return
    }

    const resolved = await this.resolveTurnSpeaker(message.threadId, message.senderAgentId)
    if (resolved) await this.deliverReply(resolved, message.threadId, this.now(), message)
  }

  private onMessageUpdated(message: Message): void {
    if (message.senderType !== 'agent' || message.status === 'streaming') return
    const turn = this.activeTurns.get(message.id)
    if (!turn) return
    turn.finalized = true
    this.activeTurns.delete(message.id)
    void this.finalizeTurn(turn, message)
  }

  private async finalizeTurn(turn: ActiveTurnState, message: Message): Promise<void> {
    await turn.pendingDelivery
    const resolved = await turn.readyPromise
    if (resolved) {
      const shouldSendDirect =
        this.deps.connectorRepo.nativeStatusCards.has(turn.messageId) ||
        (!turn.usedByPublication &&
          ((message.status === 'done' && Boolean(message.content.trim())) ||
            message.status === 'error')) ||
        (turn.usedByPublication && message.status === 'error')
      if (
        shouldSendDirect &&
        (await this.deliverReply(
          resolved,
          turn.threadId,
          turn.createdAt,
          message,
          turn.desktopQuote
        ))
      ) {
        turn.deliveredReply = true
      }
    }
    this.deps.connectorRepo.nativeStatusCards.delete(turn.messageId)
    if (turn.sourceExternalMessageId) {
      await this.finishTurnReaction(turn, message.status === 'streaming' ? 'done' : message.status)
    }
  }

  private finishTurnReaction(
    turn: ActiveTurnState,
    status: 'done' | 'aborted' | 'error'
  ): Promise<void> {
    if (!turn.sourceExternalMessageId) return Promise.resolve()
    return this.reactions.finishTurn(this.dispatchDeps, {
      turnMessageId: turn.messageId,
      externalMessageId: turn.sourceExternalMessageId,
      deliveredReply: turn.deliveredReply,
      status
    })
  }
}
