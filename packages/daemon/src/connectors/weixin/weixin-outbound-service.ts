import {
  WEIXIN_MESSAGE_STATE,
  WEIXIN_MESSAGE_TYPE,
  WEIXIN_TYPING_STATUS,
  chunkWeixinText,
  filterWeixinMarkdown,
  isWeixinContextExpiredError,
  isWeixinStaleTokenError,
  type WeixinHttpClient
} from '@cowoo/connector'
import {
  writeDiagnosticLog,
  type DaemonWsEvent,
  type HandoffEvent,
  type Message,
  type PendingAskUserInteraction,
  type PendingInteraction
} from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import type { ProjectRepository } from '../../db/project-repository.js'
import {
  decorateWeixinAgentReply,
  formatWeixinApprovalPrompt,
  formatWeixinAskUserQuestion,
  formatWeixinHandoffGuardPrompt,
  truncateWeixinDesktopPrompt
} from './weixin-outbound-format.js'
import { WEIXIN_OUTBOUND_QUOTA_LIMIT, type WeixinRepository } from './weixin-repository.js'
import { WeixinTypingController } from './weixin-typing-controller.js'

export { formatWeixinAskUserQuestion }

const CONTEXT_TOKEN_TTL_MS = 24 * 60 * 60_000

interface ActiveTurnTrack {
  readonly messageId: string
  readonly threadId: string
  readonly agentId: string
  readonly desktopPrefix: string | null
  usedByPublication: boolean
  delivered: boolean
}

export interface WeixinOutboundServiceDeps {
  readonly repository: ProjectRepository
  readonly weixinRepo: WeixinRepository
  readonly client: WeixinHttpClient
  readonly getBotToken: () => Promise<string | null>
  readonly onStaleToken: () => Promise<void> | void
  readonly broadcastOverview: () => void
  readonly onInteractionRequested?: (interaction: PendingInteraction) => void
  readonly onInteractionResolved?: (requestId: string) => void
  readonly now?: () => number
}

export class WeixinOutboundService {
  private readonly activeTurns = new Map<string, ActiveTurnTrack>()
  private readonly desktopPromptByThread = new Map<string, string>()
  private readonly typing: WeixinTypingController
  private sendChain: Promise<void> = Promise.resolve()

  constructor(private readonly deps: WeixinOutboundServiceDeps) {
    this.typing = new WeixinTypingController({
      weixinRepo: deps.weixinRepo,
      client: deps.client,
      getBotToken: deps.getBotToken,
      onStaleToken: deps.onStaleToken,
      now: () => this.now()
    })
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  dispose(): void {
    this.activeTurns.clear()
    this.desktopPromptByThread.clear()
    this.typing.reset()
  }

  handleDaemonEvent(event: DaemonWsEvent): void {
    switch (event.kind) {
      case 'message_created':
        this.onMessageCreated(event.message)
        break
      case 'message_updated':
        this.onMessageUpdated(event.message)
        break
      case 'interaction_requested':
        if (event.interaction.kind !== 'connector_auth') {
          this.onInteractionRequested(event.interaction)
        }
        break
      case 'interaction_resolved':
        this.deps.onInteractionResolved?.(event.requestId)
        break
      case 'handoff_updated':
        if (event.handoff.status === 'pending_confirm') {
          this.onPendingHandoff(event.handoff)
        }
        break
    }
  }

  private getActiveThreadId(): string | null {
    const account = this.deps.weixinRepo.getAccount()
    if (!account || !account.enabled || account.status === 'paused_reauth') return null
    return (
      this.deps.weixinRepo.getSession(account.ilinkBotId, account.ownerUserId)?.activeThreadId ??
      null
    )
  }

  private onMessageCreated(message: Message): void {
    const activeThreadId = this.getActiveThreadId()
    if (!activeThreadId || message.threadId !== activeThreadId) return

    if (message.senderType === 'user') {
      if (!message.origin?.provider) {
        const preview = truncateWeixinDesktopPrompt(message.content)
        if (preview) this.desktopPromptByThread.set(message.threadId, preview)
      } else {
        this.desktopPromptByThread.delete(message.threadId)
      }
      return
    }

    if (message.senderType === 'agent' && message.status === 'streaming' && message.senderAgentId) {
      const desktopPrefix = this.desktopPromptByThread.get(message.threadId) ?? null
      if (desktopPrefix) this.desktopPromptByThread.delete(message.threadId)
      this.activeTurns.set(message.id, {
        messageId: message.id,
        threadId: message.threadId,
        agentId: message.senderAgentId,
        desktopPrefix,
        usedByPublication: false,
        delivered: false
      })
      void this.typing.sendStatus(WEIXIN_TYPING_STATUS.TYPING)
      return
    }

    if (
      message.senderType === 'agent' &&
      message.status === 'done' &&
      !message.turnAnchor &&
      message.senderAgentId &&
      message.content.trim()
    ) {
      const parentTurn = message.turnId ? this.activeTurns.get(message.turnId) : undefined
      let desktopPrefix: string | null = null
      if (parentTurn) {
        parentTurn.usedByPublication = true
        desktopPrefix = parentTurn.desktopPrefix
      } else {
        desktopPrefix = this.desktopPromptByThread.get(message.threadId) ?? null
        this.desktopPromptByThread.delete(message.threadId)
      }
      const body = decorateWeixinAgentReply(message, desktopPrefix)
      this.enqueueSend(() =>
        this.deliverText(body, { threadId: message.threadId, cowooMessageId: message.id })
      )
    }
  }

  private onMessageUpdated(message: Message): void {
    const turn = this.activeTurns.get(message.id)
    if (!turn || message.status === 'streaming') return

    this.activeTurns.delete(message.id)
    void this.typing.sendStatus(WEIXIN_TYPING_STATUS.CANCEL)

    const activeThreadId = this.getActiveThreadId()
    if (!activeThreadId || message.threadId !== activeThreadId) return

    if (message.status === 'done') {
      if (!turn.usedByPublication && !turn.delivered && message.content.trim()) {
        turn.delivered = true
        const body = decorateWeixinAgentReply(message, turn.desktopPrefix)
        this.enqueueSend(() =>
          this.deliverText(body, { threadId: message.threadId, cowooMessageId: message.id })
        )
      }
      return
    }

    const agentName = this.deps.repository.getAgentById(turn.agentId)?.name ?? 'Agent'
    if (message.status === 'error') {
      const detail = message.content.trim() || 'Turn failed.'
      this.enqueueSend(() =>
        this.deliverText(`[Error · @${agentName}]\n${detail}`, {
          threadId: message.threadId,
          cowooMessageId: message.id
        })
      )
      return
    }

    if (message.status === 'aborted' && !turn.usedByPublication && !turn.delivered) {
      this.enqueueSend(() =>
        this.deliverText(`[Stopped · @${agentName}] Turn stopped.`, {
          threadId: message.threadId,
          cowooMessageId: message.id
        })
      )
    }
  }

  private onInteractionRequested(interaction: PendingInteraction): void {
    const activeThreadId = this.getActiveThreadId()
    if (!activeThreadId || interaction.threadId !== activeThreadId) return

    this.deps.onInteractionRequested?.(interaction)
    const agentName = this.deps.repository.getAgentById(interaction.agentId)?.name ?? 'Agent'

    if (interaction.kind === 'approval') {
      const text = formatWeixinApprovalPrompt(interaction, agentName)
      this.enqueueSend(() => this.deliverText(text, { threadId: interaction.threadId }))
      return
    }

    if (interaction.kind === 'ask_user') {
      const first = (interaction as PendingAskUserInteraction).questions[0]
      if (!first) return
      const text = formatWeixinAskUserQuestion(first, 0, interaction.questions.length, agentName)
      this.enqueueSend(() => this.deliverText(text, { threadId: interaction.threadId }))
    }
  }

  private onPendingHandoff(handoff: HandoffEvent): void {
    const activeThreadId = this.getActiveThreadId()
    if (!activeThreadId || handoff.threadId !== activeThreadId) return
    const fromName = this.deps.repository.getAgentById(handoff.fromAgentId)?.name ?? 'Agent'
    const toName = this.deps.repository.getAgentById(handoff.toAgentId)?.name ?? 'Agent'
    const text = formatWeixinHandoffGuardPrompt(handoff, fromName, toName)
    this.enqueueSend(() => this.deliverText(text, { threadId: handoff.threadId }))
  }

  async sendDirectReply(text: string, threadId?: string | null): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      this.enqueueSend(async () => {
        resolve(await this.deliverText(text, { threadId: threadId ?? undefined }))
      })
    })
  }

  private enqueueSend(task: () => Promise<unknown>): void {
    this.sendChain = this.sendChain.then(() =>
      task().then(
        () => undefined,
        () => undefined
      )
    )
  }

  private async deliverText(
    rawText: string,
    meta: { readonly threadId?: string; readonly cowooMessageId?: string } = {}
  ): Promise<boolean> {
    const account = this.deps.weixinRepo.getAccount()
    if (!account || !account.enabled) return false
    const now = this.now()
    if (
      account.status === 'paused_reauth' ||
      (account.pausedUntil !== null && account.pausedUntil > now)
    ) {
      return false
    }

    const session = this.deps.weixinRepo.getSession(account.ilinkBotId, account.ownerUserId)
    if (!session?.contextToken || !session.contextTokenUpdatedAt || session.contextWindowExpired) {
      return false
    }
    if (now - session.contextTokenUpdatedAt >= CONTEXT_TOKEN_TTL_MS) {
      this.deps.weixinRepo.markContextWindowExpired(account.ilinkBotId, account.ownerUserId, now)
      this.deps.broadcastOverview()
      return false
    }
    if (session.consecutiveOutboundCount >= WEIXIN_OUTBOUND_QUOTA_LIMIT) return false

    const botToken = await this.deps.getBotToken()
    if (!botToken) return false

    const chunks = chunkWeixinText(filterWeixinMarkdown(rawText))
    if (chunks.length === 0) return false

    let sentAny = false
    let currentCount = session.consecutiveOutboundCount

    for (const chunk of chunks) {
      if (currentCount >= WEIXIN_OUTBOUND_QUOTA_LIMIT) break
      try {
        const res = await this.deps.client.sendMessage({
          baseUrl: account.baseUrl,
          botToken,
          request: {
            msg: {
              from_user_id: '',
              to_user_id: account.ownerUserId,
              client_id: `cowoo-${randomUUID()}`,
              message_type: WEIXIN_MESSAGE_TYPE.BOT,
              message_state: WEIXIN_MESSAGE_STATE.FINISH,
              context_token: session.contextToken,
              item_list: [{ type: 1, text_item: { text: chunk } }]
            }
          }
        })
        sentAny = true
        currentCount += 1
        this.deps.weixinRepo.incrementConsecutiveOutbound(
          account.ilinkBotId,
          account.ownerUserId,
          this.now()
        )
        const externalMsgId = res.message_id ?? res.msg_id
        if (externalMsgId && meta.threadId) {
          this.deps.weixinRepo.recordOutboundMessage({
            externalMessageId: externalMsgId,
            cowooMessageId: meta.cowooMessageId ?? null,
            threadId: meta.threadId,
            botId: account.ilinkBotId,
            now: this.now()
          })
        }
        if (currentCount >= WEIXIN_OUTBOUND_QUOTA_LIMIT) this.deps.broadcastOverview()
      } catch (error) {
        if (isWeixinStaleTokenError(error)) {
          await this.deps.onStaleToken()
          return sentAny
        }
        if (isWeixinContextExpiredError(error)) {
          this.deps.weixinRepo.markContextWindowExpired(
            account.ilinkBotId,
            account.ownerUserId,
            this.now()
          )
          this.deps.broadcastOverview()
          writeDiagnosticLog(console.warn, 'weixin-outbound', 'context_window_expired', {
            botId: account.ilinkBotId
          })
          return sentAny
        }
        writeDiagnosticLog(console.warn, 'weixin-outbound', 'send_message_failed', {
          error: error instanceof Error ? error.message : String(error)
        })
        return sentAny
      }
    }

    return sentAny
  }
}
