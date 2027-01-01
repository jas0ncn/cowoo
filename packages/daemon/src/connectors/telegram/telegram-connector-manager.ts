import { TelegramClient } from '@cowoo/connector'
import {
  diagnosticErrorCode,
  type Agent,
  type AgentPermissionMode,
  type DaemonWsEvent,
  type TelegramGroupBinding,
  type TelegramConnectorOverview
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ThreadTurnRequest } from '../../coordinator/turns/thread-turn-input.js'
import type { ThreadTurnRunner } from '../../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import type { WooSessionService } from '../../woo/woo-session.js'
import type { ConnectorSecretStore } from '../connector-secret-store.js'
import { TelegramBotRegistry, type TelegramTransport } from './telegram-bot-registry.js'
import { TelegramBotStore, publicTelegramBot } from './telegram-bot-store.js'
import { TelegramInboundHandler } from './telegram-inbound-handler.js'
import { TelegramRequestPolicy } from './telegram-request-policy.js'
import { TelegramGroupControls } from './telegram-group-controls.js'
import { TelegramGroupStore, isTelegramGroupThread } from './telegram-group-store.js'
import { TelegramPairingService } from './telegram-pairing-service.js'
import { TelegramOutbox } from './telegram-outbox.js'
import { TelegramRequestRouter } from './telegram-request-router.js'
import { TelegramRequestStore } from './telegram-request-store.js'
import { TelegramTopicBinding } from './telegram-topic-binding.js'

export interface TelegramConnectorOptions {
  readonly client?: TelegramTransport
  readonly now?: () => number
}

interface TelegramConnectorDeps extends TelegramConnectorOptions {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly turnRunner: ThreadTurnRunner
  readonly woo: Pick<WooSessionService, 'send'>
  readonly engineEnabled: (engine: Agent['engine']) => boolean
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly secretStore: ConnectorSecretStore
  readonly log?: DaemonLogWriter
}

export class TelegramConnectorManager {
  readonly bots: TelegramBotStore
  readonly groups: TelegramGroupStore
  readonly requests: TelegramRequestStore
  readonly registry: TelegramBotRegistry
  readonly pairing: TelegramPairingService
  private readonly inbound: TelegramInboundHandler
  readonly controls: TelegramGroupControls
  readonly router: TelegramRequestRouter
  readonly outbox: TelegramOutbox
  private readonly now: () => number
  private timer: ReturnType<typeof setInterval> | null = null
  private queued = false
  private disposed = false

  constructor(private readonly deps: TelegramConnectorDeps) {
    this.now = deps.now ?? Date.now
    const client = deps.client ?? new TelegramClient()
    this.bots = new TelegramBotStore(deps.db)
    this.groups = new TelegramGroupStore(deps.db)
    this.requests = new TelegramRequestStore(deps.db)
    this.registry = new TelegramBotRegistry({
      ...deps,
      client,
      store: this.bots,
      now: this.now,
      changed: () => this.changed(),
      onUpdate: async (bot, update, signal) => {
        const handled = await this.inbound.receive(bot, update, signal)
        this.wake()
        return handled
      }
    })
    const shared = {
      ...deps,
      client,
      now: this.now,
      bots: this.bots,
      groups: this.groups,
      requests: this.requests,
      registry: this.registry,
      changed: () => this.changed()
    }
    this.controls = new TelegramGroupControls(shared)
    this.pairing = new TelegramPairingService(shared)
    const policy = new TelegramRequestPolicy({ ...shared, controls: this.controls })
    const notice: TelegramOutbox['notice'] = (bot, source, message, options) =>
      this.outbox.notice(bot, source, message, options)
    const topicBinding = new TelegramTopicBinding({ ...shared, controls: this.controls, notice })
    this.router = new TelegramRequestRouter({
      ...shared,
      controls: this.controls,
      policy,
      runner: deps.turnRunner,
      notice
    })
    this.inbound = new TelegramInboundHandler({
      ...shared,
      controls: this.controls,
      pairing: this.pairing,
      topicBinding,
      policy,
      router: this.router,
      notice
    })
    this.outbox = new TelegramOutbox({ ...shared, controls: this.controls, policy })
  }

  overview(): TelegramConnectorOverview {
    const { person: owner } = this.bots.owner()
    return {
      provider: 'telegram',
      revision: this.bots.revision(),
      bots: this.bots.list().map((bot) => {
        const summary = publicTelegramBot(bot)
        if (bot.role !== 'woo') return summary
        return { ...summary, privateChatEnabled: owner !== null && this.registry.isUsable(bot) }
      }),
      owner,
      pairing: this.pairing.pairing(),
      bindings: this.overviewBindings(),
      threadLinks: this.groups.threadLinks(),
      bindingRequests: this.groups.bindingRequests.list(),
      joinRequests: this.groups.access.joinRequests(),
      grants: this.groups.access.grants(),
      fullAccessRequests: this.requests.approvals()
    }
  }

  private overviewBindings(): TelegramGroupBinding[] {
    const { groups } = this
    const bindings = groups
      .list()
      .filter(
        (group) =>
          group.positionKey ||
          group.chat.is_forum ||
          groups.forPosition(group.chat.id, 'chat')?.id === group.id
      )
    return bindings.map((group) => {
      const handler = this.controls.groupAgent(group)
      const chatTitle = group.chat.title || group.chat.id
      const topicTitle =
        group.positionKey === 'general'
          ? 'General'
          : group.positionKey.startsWith('topic:')
            ? (groups.topic(group, group.positionKey)?.title ??
              `Topic ${group.positionKey.slice(6)}`)
            : null
      return {
        id: group.id,
        chatId: group.chat.id,
        title: topicTitle ? `${chatTitle} / ${topicTitle}` : chatTitle,
        chatType: group.chat.type,
        isForum: Boolean(group.chat.is_forum),
        projectId: group.projectId,
        revision: group.revision,
        fallbackAgentId: group.fallbackAgentId,
        effectiveAgentId: handler.agent?.id ?? null,
        needsFallbackAgent: handler.needsFallbackAgent,
        bots: groups.bots(group.id),
        issue: group.issue
      }
    })
  }

  start(): void {
    this.outbox.recover()
    this.changed()
    this.registry.start()
    this.timer = setInterval(() => this.wake(), 1000)
    this.timer.unref()
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    await Promise.all([this.registry.dispose(), this.outbox.dispose()])
  }

  wake(): void {
    if (this.disposed || this.queued) return
    this.queued = true
    setImmediate(() => {
      this.queued = false
      if (this.disposed) return
      try {
        const expiredPairing = this.pairing.expire()
        const expiredBindings = this.groups.bindingRequests.expire(this.now())
        const expiredApprovals = this.requests.expire(this.now())
        if (expiredPairing || expiredBindings || expiredApprovals) this.changed()
        this.router.drain()
        this.outbox.drain()
      } catch (error) {
        this.deps.log?.({ event: 'connector_event_failed', code: diagnosticErrorCode(error) })
      }
    })
  }

  authorizeTurn(request: ThreadTurnRequest): AgentPermissionMode {
    return this.router.authorizeTurn(request)
  }

  handleDaemonEvent(event: DaemonWsEvent): void {
    if (this.disposed) return
    if (event.kind === 'thread_updated' && isTelegramGroupThread(this.deps.db, event.thread.id)) {
      this.changed()
    } else if (event.kind === 'thread_deleted') {
      if (this.groups.list().some(({ projectId }) => projectId === event.projectId)) this.changed()
    } else if (event.kind === 'agent_updated' || event.kind === 'project_agents_reordered') {
      if (this.groups.list().length || this.bots.list().length) this.changed()
    }
  }

  private changed(): void {
    if (this.disposed) return
    this.bots.bumpRevision()
    this.deps.broadcast({ kind: 'telegram_connector_updated', overview: this.overview() })
    this.wake()
  }
}
