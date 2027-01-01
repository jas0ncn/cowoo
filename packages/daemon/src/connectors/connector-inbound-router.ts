import { dispatchDirectMessage } from './connector-direct-message-dispatch.js'
import { ConnectorNativeGroupApprovals } from './connector-native-group-approvals.js'
import type {
  BotCredentials,
  ConnectorProviderAdapter,
  NormalizedInboundMessage
} from '@cowoo/connector'
import {
  type ConnectorProviderId,
  type DaemonWsEvent,
  type NativeGroupAccessDecision,
  type MessageOrigin
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  computeInboundAnchorKey,
  ConnectorForwardBuffer,
  type ConnectorForwardBufferOptions,
  type InboundDispatchBatch
} from './connector-forward-buffer.js'
import { ConnectorIdentityCache } from './connector-identity-cache.js'
import { createInboundTurnDispatcher } from './connector-inbound-turn-dispatch.js'
import {
  authorizeInboundSender,
  parseConnectorSlashCommand,
  prepareBoundGroupInboundMessage,
  resolveOrCreateGroupThread
} from './connector-inbound-helpers.js'
import {
  ensureAskUserCursor,
  sendConnectorReplyNotice,
  tryHandleInboundPairingCode,
  type AskUserCursor
} from './connector-inbound-interactions.js'
import type {
  ConnectorBotRecord,
  ConnectorChannelBindingRecord,
  ConnectorRepository
} from './connector-repository.js'

import { ConnectorNativeGroupRouter } from './connector-native-group-router.js'
import type { ConnectorWooDirect } from './connector-woo-direct.js'
import { nativeGroupThreadKey } from './connector-native-group-repository.js'

function nativeAnchor(msg: NormalizedInboundMessage): string {
  return `native:${JSON.stringify([msg.provider, msg.receivingBotId, msg.chatId, nativeGroupThreadKey(msg)])}`
}

const STALE_MESSAGE_CUTOFF_MS = 5 * 60_000

export type { AskUserCursor }

export interface ConnectorInboundRouterDeps {
  readonly wooBridge?: import('./connector-woo-direct.js').WooDirectBridge
  readonly wooDirect?: ConnectorWooDirect
  readonly getActiveTurnOrigin?: (interaction: {
    readonly threadId: string
    readonly agentId: string
    readonly messageId: string
  }) => MessageOrigin | undefined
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
  readonly forwardBufferOptions?: Omit<ConnectorForwardBufferOptions, 'onFlush'>
}

export class ConnectorInboundRouter {
  readonly nativeApprovals: ConnectorNativeGroupApprovals
  readonly askUserCursors = new Map<string, AskUserCursor>()
  readonly identityCache = new ConnectorIdentityCache()
  private readonly anchorQueues = new Map<string, Promise<void>>()
  private readonly routeToThread: ReturnType<typeof createInboundTurnDispatcher>
  private readonly nativeGroups: ConnectorNativeGroupRouter
  private readonly forwardBuffer: ConnectorForwardBuffer

  constructor(private readonly deps: ConnectorInboundRouterDeps) {
    this.nativeApprovals = new ConnectorNativeGroupApprovals(deps)
    this.routeToThread = createInboundTurnDispatcher(
      deps,
      this.askUserCursors,
      this.identityCache,
      this.now,
      this.replyNotice
    )
    this.nativeGroups = new ConnectorNativeGroupRouter(deps)
    this.forwardBuffer = new ConnectorForwardBuffer({
      ...deps.forwardBufferOptions,
      onFlush: (anchorKey, batch) => {
        void this.enqueueForAnchor(anchorKey, () =>
          this.dispatchBatch(batch, anchorKey.startsWith('native:'))
        )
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
    const cleanup = () => {
      if (this.anchorQueues.get(anchorKey) === next) this.anchorQueues.delete(anchorKey)
    }
    void next.then(cleanup, cleanup)
    return next
  }

  handleInboundMessage(msg: NormalizedInboundMessage): Promise<void> {
    const binding =
      msg.chatType === 'group' &&
      this.deps.connectorRepo.getBindingByChatId(msg.provider, msg.chatId)
    const key =
      msg.chatType === 'group' && !binding ? nativeAnchor(msg) : computeInboundAnchorKey(msg)
    return this.enqueueForAnchor(key, () => this.processInboundMessage(msg))
  }

  private async processInboundMessage(msg: NormalizedInboundMessage): Promise<void> {
    const now = this.now()
    const { deps, identityCache } = this
    const { connectorRepo: repo, wooDirect: direct } = deps
    const binding =
      msg.chatType === 'group' ? repo.getBindingByChatId(msg.provider, msg.chatId) : null
    const native = msg.chatType === 'group' && !binding
    if (!native && !repo.tryRecordInboundDedup(msg.provider, msg.messageId, now)) return
    if (
      msg.senderType === 'bot' ||
      msg.senderType === 'app' ||
      repo.hasOutboundMessage(msg.provider, msg.messageId)
    )
      return
    if (now - msg.createTimeMs > STALE_MESSAGE_CUTOFF_MS) return

    const receivingBot = repo.getBotById(msg.receivingBotId)
    if (!receivingBot || !receivingBot.enabled || receivingBot.provider !== msg.provider) return

    if (
      native &&
      (!this.nativeGroups.isAddressed(receivingBot, msg) || !repo.native.tryRecordDedup(msg, now))
    )
      return

    const paired =
      !native &&
      (await tryHandleInboundPairingCode({
        connectorRepo: repo,
        consumePairingCode: deps.consumePairingCode,
        wooBridge: deps.wooBridge,
        broadcast: deps.broadcast,
        replyNotice: this.replyNotice.bind(this),
        receivingBot,
        msg
      }))
    if (paired) return

    const wooDirect = msg.chatType === 'p2p' && receivingBot.scope === 'global' ? direct : undefined
    const wooOwner = wooDirect?.matchSender(receivingBot, msg)
    const providerState = authorizeInboundSender({
      connectorRepo: repo,
      broadcast: deps.broadcast,
      msg,
      preserveOpenId: wooOwner?.idType === 'open_id'
    })
    if (!providerState && !native) {
      await wooDirect?.guide(receivingBot, msg)
      return
    }
    if (wooDirect && !wooOwner) {
      if (!(await this.handleOwnerDmCommand(receivingBot, msg))) {
        await wooDirect.guide(receivingBot, msg)
      }
      return
    }

    const allowlist = providerState?.allowlist ?? []
    identityCache.learnFromInboundMessage(receivingBot.externalAppId, msg, allowlist)

    if (binding) {
      msg = await prepareBoundGroupInboundMessage(deps, identityCache, receivingBot, binding, msg)
    }

    const dispatches = this.forwardBuffer.ingest(msg, {
      isSlashCommand: parseConnectorSlashCommand(msg.text) !== null,
      isTopicGroup:
        binding?.scope === 'project' || (native && nativeGroupThreadKey(msg) !== 'chat'),
      ...(native && { nativeGroupKey: nativeAnchor(msg) })
    })
    for (const batch of dispatches) {
      await this.dispatchBatch(batch, native)
    }
  }

  private async handleOwnerDmCommand(bot: ConnectorBotRecord, msg: NormalizedInboundMessage) {
    return (
      (await this.nativeApprovals.tryHandleOwnerDm(bot, msg)) ||
      (await this.nativeGroups.auth.handleAccessCommand(
        bot,
        msg,
        this.decideNativeAccess.bind(this)
      ))
    )
  }

  async decideNativeAccess(
    provider: ConnectorProviderId,
    id: string,
    decision: NativeGroupAccessDecision
  ): Promise<boolean> {
    const result = this.nativeGroups.auth.decide(provider, id, decision)
    if (!result) return false
    this.nativeGroups.auth.publishOverview(provider)
    const batch = result.batch
    if (batch) {
      await this.enqueueForAnchor(nativeAnchor(batch.primaryMessage), () =>
        this.dispatchBatch(batch, true, true)
      )
    }
    return true
  }

  private async dispatchBatch(
    batch: InboundDispatchBatch,
    native: boolean,
    approvedOnce = false
  ): Promise<void> {
    const repo = this.deps.connectorRepo
    const msg = batch.primaryMessage
    if (
      !batch.mergedWithFollowup &&
      msg.messageType === 'merge_forward' &&
      repo.ensureProvider(msg.provider).settings.autoReplyForwardedMessages === false
    )
      return
    const bot = repo.getBotById(msg.receivingBotId)
    if (!bot || !bot.enabled) return
    if (msg.chatType === 'p2p') {
      await dispatchDirectMessage({
        ...this.deps,
        bot,
        batch,
        handleOwnerDmCommand: () => this.handleOwnerDmCommand(bot, msg),
        routeToThread: this.routeToThread
      })
      return
    }
    const binding = repo.getBindingByChatId(msg.provider, msg.chatId)
    if (native) {
      if (binding || !this.nativeGroups.isAddressed(bot, msg)) return
      const owner = Boolean(
        authorizeInboundSender({ connectorRepo: repo, broadcast: this.deps.broadcast, msg })
      )
      const senderDisplayName = (
        (msg.senderOpenId && this.identityCache.getName(bot.externalAppId, msg.senderOpenId)) ||
        (msg.senderUnionId && this.identityCache.getName(bot.externalAppId, msg.senderUnionId)) ||
        'Feishu member'
      ).slice(0, 120)
      const route = await this.nativeGroups.resolveThread(
        bot,
        batch,
        this.now(),
        owner,
        senderDisplayName,
        approvedOnce
      )
      if (!route) return
      const nativeOrigin = {
        nativeGroupBotId: bot.id,
        senderDisplayName,
        senderTrustTier: owner ? 'owner' : 'collaborator'
      } as const
      const run = () =>
        this.routeToThread(
          bot,
          batch,
          route.thread.projectId,
          route.thread,
          null,
          nativeGroupThreadKey(msg) !== 'chat',
          route.agent,
          undefined,
          { native: nativeOrigin, approvedOnce }
        )
      if (owner) await run()
      else await this.nativeGroups.auth.runCollaborator(msg, route.thread.id, this.now(), run)
      return
    }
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
      resolved.lastAddressedAgentId,
      { isNewTopicThread: resolved.isNewThread }
    )
  }
}
