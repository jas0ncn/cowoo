import type {
  BotCredentials,
  ConnectorProviderAdapter,
  NormalizedInboundMessage
} from '@cowoo/connector'
import {
  isThreadArchived,
  type Agent,
  type ConnectorProviderId,
  type DaemonWsEvent,
  type Thread
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  computeInboundAnchorKey,
  ConnectorForwardBuffer,
  mergeBatchMentions,
  type InboundDispatchBatch
} from './connector-forward-buffer.js'
import { ConnectorIdentityCache } from './connector-identity-cache.js'
import { enrichAndDownloadInboundMessage } from './connector-inbound-enrichment.js'
import {
  authorizeInboundSender,
  buildMidThreadContextHints,
  parseConnectorSlashCommand,
  resolveDirectMessageRoute,
  resolveOrCreateGroupThread,
  selectInboundTargetAgents
} from './connector-inbound-helpers.js'
import {
  ensureAskUserCursor,
  sendConnectorReplyNotice,
  tryHandleInboundBlockingInteraction,
  tryHandleInboundPairingCode,
  tryHandleInboundSlashCommand,
  type AskUserCursor
} from './connector-inbound-interactions.js'
import type {
  ConnectorBotRecord,
  ConnectorChannelBindingRecord,
  ConnectorRepository
} from './connector-repository.js'

const STALE_MESSAGE_CUTOFF_MS = 5 * 60_000

export type { AskUserCursor }

export interface ConnectorInboundRouterDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly turnRunner: Pick<
    ThreadTurnRunner,
    | 'sendUserMessage'
    | 'abortThread'
    | 'listThreadInteractions'
    | 'listThreadHandoffs'
    | 'respondToInteraction'
    | 'approveHandoff'
    | 'cancelHandoff'
    | 'hasActiveTurnsInThread'
  >
  readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter | null
  readonly getBotCredentials: (bot: ConnectorBotRecord) => Promise<BotCredentials | null>
  readonly consumePairingCode: (provider: ConnectorProviderId, code: string) => boolean
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly now?: () => number
  readonly forwardBufferOptions?: {
    readonly mergeForwardWaitMs?: number
    readonly mediaSeedWaitMs?: number
  }
}

export class ConnectorInboundRouter {
  readonly askUserCursors = new Map<string, AskUserCursor>()
  readonly identityCache = new ConnectorIdentityCache()
  private readonly anchorQueues = new Map<string, Promise<void>>()
  private readonly forwardBuffer: ConnectorForwardBuffer

  constructor(private readonly deps: ConnectorInboundRouterDeps) {
    this.forwardBuffer = new ConnectorForwardBuffer({
      mergeForwardWaitMs: deps.forwardBufferOptions?.mergeForwardWaitMs,
      mediaSeedWaitMs: deps.forwardBufferOptions?.mediaSeedWaitMs,
      onFlush: (anchorKey, batch) => {
        void this.enqueueForAnchor(anchorKey, () => this.dispatchBatch(batch))
      }
    })
  }

  dispose(): void {
    this.forwardBuffer.dispose()
  }

  clearAskUserCursor(requestId: string): void {
    this.askUserCursors.delete(requestId)
  }

  ensureAskUserCursor(requestId: string): AskUserCursor {
    return ensureAskUserCursor(this.askUserCursors, requestId)
  }

  private now = (): number => this.deps.now?.() ?? Date.now()

  private replyNotice = (
    bot: ConnectorBotRecord,
    msg: NormalizedInboundMessage,
    markdown: string,
    replyInThread = false
  ): Promise<void> => sendConnectorReplyNotice(this.deps, bot, msg, markdown, replyInThread)

  private async notifyIfPaused(
    bot: ConnectorBotRecord,
    binding: ConnectorChannelBindingRecord,
    msg: NormalizedInboundMessage,
    slashCommand?: string
  ): Promise<boolean> {
    if (binding.status !== 'paused' || slashCommand === 'status') return false
    if (binding.pauseNotifiedAt == null) {
      this.deps.connectorRepo.markBindingPauseNotified(binding.id, this.now())
      await this.replyNotice(bot, msg, 'Sync is paused in Cowoo.', binding.scope === 'project')
    }
    return true
  }

  private enqueueForAnchor(anchorKey: string, task: () => Promise<void>): Promise<void> {
    const next = (this.anchorQueues.get(anchorKey) ?? Promise.resolve())
      .catch(() => undefined)
      .then(task)
    this.anchorQueues.set(anchorKey, next)
    void next.finally(() => {
      if (this.anchorQueues.get(anchorKey) === next) this.anchorQueues.delete(anchorKey)
    })
    return next
  }

  handleInboundMessage(msg: NormalizedInboundMessage): Promise<void> {
    return this.enqueueForAnchor(computeInboundAnchorKey(msg), () =>
      this.processInboundMessage(msg)
    )
  }

  private async processInboundMessage(msg: NormalizedInboundMessage): Promise<void> {
    const now = this.now()
    const repo = this.deps.connectorRepo
    if (!repo.tryRecordInboundDedup(msg.provider, msg.messageId, now)) return
    if (msg.senderType === 'bot' || repo.hasOutboundMessage(msg.provider, msg.messageId)) return
    if (now - msg.createTimeMs > STALE_MESSAGE_CUTOFF_MS) return

    const receivingBot = repo.getBotById(msg.receivingBotId)
    if (!receivingBot || !receivingBot.enabled) return

    const paired = await tryHandleInboundPairingCode({
      connectorRepo: repo,
      consumePairingCode: this.deps.consumePairingCode,
      broadcast: this.deps.broadcast,
      replyNotice: this.replyNotice.bind(this),
      receivingBot,
      msg
    })
    if (paired) return

    const providerState = authorizeInboundSender({
      connectorRepo: repo,
      broadcast: this.deps.broadcast,
      msg
    })
    if (!providerState) return

    this.identityCache.learnFromInboundMessage(
      receivingBot.externalAppId,
      msg,
      providerState.allowlist
    )

    const binding =
      msg.chatType === 'group' ? repo.getBindingByChatId(msg.provider, msg.chatId) : null
    if (msg.chatType === 'group' && !binding) return

    const slash = parseConnectorSlashCommand(msg.text)
    if (binding && (await this.notifyIfPaused(receivingBot, binding, msg, slash?.command))) return

    const dispatches = this.forwardBuffer.ingest(msg, {
      isSlashCommand: slash !== null,
      isTopicGroup: binding?.scope === 'project'
    })
    for (const batch of dispatches) {
      await this.dispatchBatch(batch)
    }
  }

  private async dispatchBatch(batch: InboundDispatchBatch): Promise<void> {
    const repo = this.deps.connectorRepo
    const msg = batch.primaryMessage
    const bot = repo.getBotById(msg.receivingBotId)
    if (!bot || !bot.enabled) return
    if (msg.chatType === 'p2p') {
      const dm = resolveDirectMessageRoute({
        repository: this.deps.repository,
        connectorRepo: repo,
        bot,
        provider: msg.provider
      })
      if (!dm.ok) {
        if (dm.notice) await this.replyNotice(bot, msg, dm.notice)
        return
      }
      await this.routeToThread(bot, batch, dm.projectId, dm.thread, null, false, dm.agent)
      return
    }
    const binding = repo.getBindingByChatId(msg.provider, msg.chatId)
    if (!binding) return
    const slash = parseConnectorSlashCommand(msg.text)
    const replyInThread = binding.scope === 'project'
    if (await this.notifyIfPaused(bot, binding, msg, slash?.command)) return
    const resolved = resolveOrCreateGroupThread({
      repository: this.deps.repository,
      connectorRepo: repo,
      broadcast: this.deps.broadcast,
      binding,
      msg,
      isStatusOnly: slash?.command === 'status'
    })
    if (!resolved.thread) {
      if (slash?.command === 'status' && binding.scope === 'project') {
        await this.replyNotice(
          bot,
          msg,
          `**${binding.groupName}** · Status: \`${binding.status}\``,
          true
        )
      }
      return
    }
    await this.routeToThread(
      bot,
      batch,
      binding.projectId,
      resolved.thread,
      binding,
      replyInThread,
      undefined,
      resolved.lastAddressedAgentId
    )
  }

  private async routeToThread(
    bot: ConnectorBotRecord,
    batch: InboundDispatchBatch,
    projectId: string,
    thread: Thread,
    binding: ConnectorChannelBindingRecord | null,
    replyInThread: boolean,
    directAgent?: Agent,
    lastAddressedAgentId?: string | null
  ): Promise<void> {
    const msg = mergeBatchMentions(batch)
    const slash = parseConnectorSlashCommand(msg.text)
    if (isThreadArchived(thread) && slash?.command !== 'status') {
      await this.replyNotice(
        bot,
        msg,
        'This thread is archived in Cowoo. Unarchive it on Cowoo Desktop to continue.',
        replyInThread
      )
      return
    }
    const reply = this.replyNotice.bind(this)
    if (
      await tryHandleInboundBlockingInteraction(
        {
          askUserCursors: this.askUserCursors,
          turnRunner: this.deps.turnRunner,
          replyNotice: reply
        },
        bot,
        msg,
        thread,
        slash,
        replyInThread
      )
    ) {
      return
    }
    if (
      slash &&
      (await tryHandleInboundSlashCommand(
        { repository: this.deps.repository, turnRunner: this.deps.turnRunner, replyNotice: reply },
        slash,
        bot,
        msg,
        projectId,
        thread,
        binding,
        replyInThread
      ))
    ) {
      return
    }
    const project = this.deps.repository.getProjectById(projectId)
    const projectAgents = project ? this.deps.repository.listProjectAgents(projectId) : []
    if (!project || projectAgents.length === 0) return

    const targetResolution = selectInboundTargetAgents({
      message: msg,
      projectAgents,
      managerAgentId: project.managerAgentId,
      directAgent,
      lastAddressedAgentId,
      allBots: this.deps.connectorRepo.listBots(msg.provider),
      lookupAgentById: (id) => this.deps.repository.getAgentById(id)
    })
    if (targetResolution.blockedNotice) {
      await this.replyNotice(
        targetResolution.blockedNotice.bot ?? bot,
        msg,
        targetResolution.blockedNotice.message,
        replyInThread
      )
      return
    }
    const targetAgents = targetResolution.targetAgents

    const contextHintByAgentId = buildMidThreadContextHints(
      this.deps.db,
      thread.id,
      Boolean(thread.directAgentId),
      targetAgents
    )
    const adapter = this.deps.getAdapter(bot.provider)
    const credentials = adapter ? await this.deps.getBotCredentials(bot) : null
    const { content, savedAttachments, skippedNotes } = await enrichAndDownloadInboundMessage({
      db: this.deps.db,
      paths: this.deps.paths,
      adapter,
      credentials,
      threadId: thread.id,
      binding,
      msg,
      seedMessages: batch.seedMessages,
      mergedWithFollowup: batch.mergedWithFollowup,
      appId: bot.externalAppId,
      identityCache: this.identityCache,
      allowlist: this.deps.connectorRepo.ensureProvider(msg.provider).allowlist,
      now: this.now()
    })
    const targetId = targetAgents[0]!.id
    if (skippedNotes.length > 0)
      await this.replyNotice(bot, msg, skippedNotes.join('\n'), replyInThread)
    if (!content && savedAttachments.length === 0) return

    this.deps.turnRunner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: targetId,
      targetAgentIds: targetAgents.map((a) => a.id),
      content,
      ...(savedAttachments.length > 0 ? { attachments: savedAttachments } : {}),
      origin: {
        provider: msg.provider,
        externalMessageId: msg.messageId,
        externalChatId: msg.chatId
      },
      ...(contextHintByAgentId.size > 0
        ? { connectorContextHintByAgentId: contextHintByAgentId }
        : {})
    })
    if (binding?.scope === 'project') {
      this.deps.connectorRepo.updateThreadLinkLastAgent(msg.provider, thread.id, targetId)
    }
  }
}
