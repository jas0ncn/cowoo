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
  buildMidThreadContextHints,
  downloadInboundAttachments,
  parseConnectorSlashCommand,
  resolveMentionedAgents,
  resolveOrCreateGroupThread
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
}

export class ConnectorInboundRouter {
  readonly askUserCursors = new Map<string, AskUserCursor>()

  constructor(private readonly deps: ConnectorInboundRouterDeps) {}

  clearAskUserCursor(requestId: string): void {
    this.askUserCursors.delete(requestId)
  }

  ensureAskUserCursor(requestId: string): AskUserCursor {
    return ensureAskUserCursor(this.askUserCursors, requestId)
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  private replyNotice(
    bot: ConnectorBotRecord,
    msg: NormalizedInboundMessage,
    markdown: string,
    replyInThread = false
  ): Promise<void> {
    return sendConnectorReplyNotice(this.deps, bot, msg, markdown, replyInThread)
  }

  async handleInboundMessage(msg: NormalizedInboundMessage): Promise<void> {
    const now = this.now()
    const repo = this.deps.connectorRepo

    if (!repo.tryRecordInboundDedup(msg.provider, msg.messageId, now)) return
    if (msg.senderType === 'bot' || repo.hasOutboundMessage(msg.provider, msg.messageId)) return
    if (now - msg.createTimeMs > STALE_MESSAGE_CUTOFF_MS) return

    const receivingBot = repo.getBotById(msg.receivingBotId)
    if (!receivingBot || !receivingBot.enabled) return

    if (msg.senderUnionId && msg.senderOpenId) {
      if (repo.upgradeAllowlistOpenIdToUnionId(msg.provider, msg.senderOpenId, msg.senderUnionId)) {
        this.deps.broadcast({
          kind: 'connector_updated',
          overview: repo.getProviderOverview(msg.provider)
        })
      }
    }

    const paired = await tryHandleInboundPairingCode({
      connectorRepo: repo,
      consumePairingCode: this.deps.consumePairingCode,
      broadcast: this.deps.broadcast,
      replyNotice: this.replyNotice.bind(this),
      receivingBot,
      msg
    })
    if (paired) return

    const providerState = repo.ensureProvider(msg.provider)
    if (!providerState.enabled || providerState.allowlist.length === 0) return
    const isAuthorized = providerState.allowlist.some(
      (entry) =>
        (entry.idType === 'union_id' && msg.senderUnionId === entry.id) ||
        (entry.idType === 'open_id' && msg.senderOpenId === entry.id)
    )
    if (!isAuthorized) return

    if (msg.chatType === 'p2p') {
      await this.handleDirectMessage(receivingBot, msg)
      return
    }

    const binding = repo.getBindingByChatId(msg.provider, msg.chatId)
    if (!binding) return
    await this.handleGroupMessage(receivingBot, binding, msg)
  }

  private async handleDirectMessage(
    receivingBot: ConnectorBotRecord,
    msg: NormalizedInboundMessage
  ): Promise<void> {
    if (receivingBot.scope === 'global' || !receivingBot.agentId) {
      const bindings = this.deps.connectorRepo.listBindings(msg.provider)
      const list =
        bindings.length > 0
          ? bindings.map((b) => `- **${b.groupName}** (${b.status})`).join('\n')
          : '_No synced groups yet._'
      await this.replyNotice(
        receivingBot,
        msg,
        `**Cowoo Default Bot**\nConnected channels:\n${list}\n\nSend messages inside a synced group or DM a dedicated Agent Bot.`
      )
      return
    }

    const agent = this.deps.repository.getAgentById(receivingBot.agentId)
    if (!agent || agent.archivedAt != null) {
      await this.replyNotice(receivingBot, msg, 'This agent is archived or unavailable in Cowoo.')
      return
    }

    const projectId = agent.scope === 'global' ? receivingBot.defaultProjectId : agent.projectId
    if (!projectId) {
      await this.replyNotice(
        receivingBot,
        msg,
        'Please choose a **Default Direct-Chat Project** for this Global Agent in Cowoo before messaging here.'
      )
      return
    }

    const thread = this.deps.repository.getOrCreateDirectThread(projectId, agent.id)
    if (!thread) return
    await this.routeToThread({
      bot: receivingBot,
      msg,
      projectId,
      thread,
      binding: null,
      replyInThread: false,
      directAgent: agent
    })
  }

  private async handleGroupMessage(
    receivingBot: ConnectorBotRecord,
    binding: ConnectorChannelBindingRecord,
    msg: NormalizedInboundMessage
  ): Promise<void> {
    const slash = parseConnectorSlashCommand(msg.text)
    const replyInThread = binding.scope === 'project'

    if (binding.status === 'paused' && slash?.command !== 'status') {
      if (binding.pauseNotifiedAt == null) {
        this.deps.connectorRepo.markBindingPauseNotified(binding.id, this.now())
        await this.replyNotice(receivingBot, msg, 'Sync is paused in Cowoo.', replyInThread)
      }
      return
    }

    const resolved = resolveOrCreateGroupThread({
      repository: this.deps.repository,
      connectorRepo: this.deps.connectorRepo,
      broadcast: this.deps.broadcast,
      binding,
      msg,
      isStatusOnly: slash?.command === 'status'
    })
    if (!resolved.thread) {
      if (slash?.command === 'status' && binding.scope === 'project') {
        await this.replyNotice(
          receivingBot,
          msg,
          `**${binding.groupName}** · Status: \`${binding.status}\``,
          true
        )
      }
      return
    }
    await this.routeToThread({
      bot: receivingBot,
      msg,
      projectId: binding.projectId,
      thread: resolved.thread,
      binding,
      replyInThread,
      lastAddressedAgentId: resolved.lastAddressedAgentId
    })
  }

  private async routeToThread(ctx: {
    readonly bot: ConnectorBotRecord
    readonly msg: NormalizedInboundMessage
    readonly projectId: string
    readonly thread: Thread
    readonly binding: ConnectorChannelBindingRecord | null
    readonly replyInThread: boolean
    readonly directAgent?: Agent
    readonly lastAddressedAgentId?: string | null
  }): Promise<void> {
    const { bot, msg, projectId, thread, binding, replyInThread } = ctx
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

    const intercepted = await tryHandleInboundBlockingInteraction(
      {
        askUserCursors: this.askUserCursors,
        turnRunner: this.deps.turnRunner,
        replyNotice: this.replyNotice.bind(this)
      },
      bot,
      msg,
      thread,
      slash,
      replyInThread
    )
    if (intercepted) return

    if (
      slash &&
      (await tryHandleInboundSlashCommand(
        {
          repository: this.deps.repository,
          turnRunner: this.deps.turnRunner,
          replyNotice: this.replyNotice.bind(this)
        },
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
    if (!project) return
    const projectAgents = this.deps.repository.listProjectAgents(projectId)
    if (projectAgents.length === 0) return

    let targetAgents: Agent[]
    if (ctx.directAgent) {
      targetAgents = [ctx.directAgent]
    } else {
      const resolution = resolveMentionedAgents({
        message: msg,
        projectAgents,
        allBots: this.deps.connectorRepo.listBots(msg.provider),
        lookupAgentById: (id) => this.deps.repository.getAgentById(id)
      })
      if (resolution.blockedNotice) {
        await this.replyNotice(
          resolution.blockedNotice.bot ?? bot,
          msg,
          resolution.blockedNotice.message,
          replyInThread
        )
        return
      }
      const fallbackId = ctx.lastAddressedAgentId ?? project.managerAgentId ?? projectAgents[0]!.id
      targetAgents =
        resolution.targetAgents.length > 0
          ? resolution.targetAgents
          : [
              projectAgents.find((a) => a.id === fallbackId) ??
                projectAgents.find((a) => a.id === project.managerAgentId) ??
                projectAgents[0]!
            ]
    }

    const contextHintByAgentId = buildMidThreadContextHints(
      this.deps.db,
      thread.id,
      Boolean(thread.directAgentId),
      targetAgents
    )

    let savedAttachments: Awaited<ReturnType<typeof downloadInboundAttachments>>['saved'] = []
    if (msg.attachments.length > 0) {
      const adapter = this.deps.getAdapter(bot.provider)
      const creds = await this.deps.getBotCredentials(bot)
      if (adapter && creds) {
        const downloaded = await downloadInboundAttachments({
          adapter,
          credentials: creds,
          paths: this.deps.paths,
          threadId: thread.id,
          messageId: msg.messageId,
          attachments: msg.attachments
        })
        savedAttachments = downloaded.saved
        if (downloaded.skippedNotes.length > 0) {
          await this.replyNotice(bot, msg, downloaded.skippedNotes.join('\n'), replyInThread)
        }
      }
    }

    const content = msg.text.trim()
    if (!content && savedAttachments.length === 0) return

    this.deps.turnRunner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: targetAgents[0]!.id,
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
      this.deps.connectorRepo.updateThreadLinkLastAgent(
        msg.provider,
        thread.id,
        targetAgents[0]!.id
      )
    }
  }
}
