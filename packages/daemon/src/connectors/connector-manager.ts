import { prepareChiefGroup } from './connector-chief-group.js'
import type { ChiefGroupRoute } from '../chief/chief-group-route.js'
import {
  ConnectorNativeGroupService,
  removeNativeGroupAttachments
} from './connector-native-group-service.js'
import {
  finalizeConnectorBotCredentials,
  recheckConnectorBotCredentials,
  type FinalizeBotCredentialsInput
} from './connector-credential-finalization.js'
import {
  FeishuConnectorProvider,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type ConnectorSetupGuide
} from '@cowoo/connector'
import type {
  ConnectorAllowlistEntry,
  ConnectorAuthSession,
  ConnectorBotScope,
  ConnectorBotSummary,
  ConnectorChannelBinding,
  ConnectorPairingSession,
  ConnectorProviderId,
  ConnectorProviderSettings,
  ConnectorProviderOverview,
  ConnectorRegion,
  DaemonWsEvent
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorAuthSessionManager, type McpBotAuthResult } from './connector-auth-sessions.js'
import {
  ConnectorChannelService,
  type ProjectDeletionConnectorSnapshot,
  type ThreadDeletionConnectorSnapshot
} from './connector-channel-service.js'
import { ConnectorInboundRouter } from './connector-inbound-router.js'
import { ConnectorOutboundRenderer } from './connector-outbound-renderer.js'
import {
  ConnectorRepository,
  toBotSummary,
  type ConnectorBotRecord
} from './connector-repository.js'
import { ConnectorSecretStore } from './connector-secret-store.js'
import { ConnectorBotIdentityRefresh } from './connector-bot-identity-refresh.js'
import { ConnectorStreamPool } from './connector-stream-pool.js'
import { ConnectorChiefDirect, type ChiefDirectBridge } from './connector-chief-direct.js'

const HYGIENE_INTERVAL_MS = 24 * 60 * 60_000

export interface ConnectorManagerDeps {
  readonly chiefDirect?: ChiefDirectBridge
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly turnRunner: ThreadTurnRunner
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly secretStore?: ConnectorSecretStore
  readonly providers?: readonly ConnectorProviderAdapter[]
}

export class ConnectorManager {
  readonly nativeGroups: ConnectorNativeGroupService
  readonly connectorRepo: ConnectorRepository
  readonly secretStore: ConnectorSecretStore
  readonly inboundRouter: ConnectorInboundRouter
  readonly outboundRenderer: ConnectorOutboundRenderer
  private readonly authSessions: ConnectorAuthSessionManager
  private readonly channels: ConnectorChannelService
  private readonly botIdentityRefresh: ConnectorBotIdentityRefresh
  private readonly streamPool: ConnectorStreamPool
  readonly prepareChiefGroup: (route: ChiefGroupRoute) => ReturnType<typeof prepareChiefGroup>
  private readonly chiefDirect?: ConnectorChiefDirect
  private readonly providers = new Map<ConnectorProviderId, ConnectorProviderAdapter>()
  private hygieneTimer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: ConnectorManagerDeps) {
    this.connectorRepo = new ConnectorRepository(deps.db)
    this.secretStore = deps.secretStore ?? ConnectorSecretStore.forCowooHome(deps.paths.rootDir)
    for (const adapter of deps.providers ?? [new FeishuConnectorProvider()]) {
      this.providers.set(adapter.provider, adapter)
      this.connectorRepo.ensureProvider(adapter.provider)
    }

    this.authSessions = new ConnectorAuthSessionManager({
      repository: deps.repository,
      connectorRepo: this.connectorRepo,
      turnRunner: deps.turnRunner,
      getAdapter: (p) => this.requireAdapter(p),
      finalizeBotCredentials: (input) => this.finalizeBotCredentials(input),
      broadcast: deps.broadcast
    })

    const transport = {
      connectorRepo: this.connectorRepo,
      getAdapter: (p: ConnectorProviderId) => this.providers.get(p) ?? null,
      getBotCredentials: (bot: ConnectorBotRecord) => this.decryptBotCredentials(bot)
    }
    this.prepareChiefGroup = (route) => prepareChiefGroup(transport, route)
    const messageDeps = { ...deps, ...transport }
    if (deps.chiefDirect) this.chiefDirect = new ConnectorChiefDirect(messageDeps, deps.chiefDirect)
    this.inboundRouter = new ConnectorInboundRouter({
      ...messageDeps,
      chiefDirect: this.chiefDirect,
      getActiveTurnOrigin: (interaction) =>
        deps.turnRunner.getActiveTurn(
          interaction.threadId,
          interaction.agentId,
          interaction.messageId
        )?.origin,
      consumePairingCode: (p, code) => this.authSessions.consumePairingCode(p, code)
    })

    this.outboundRenderer = new ConnectorOutboundRenderer({
      ...messageDeps,
      onInteractionRequested: (interaction) => {
        if (interaction.kind === 'ask_user') {
          this.inboundRouter.ensureAskUserCursor(interaction.requestId)
        }
      },
      onInteractionResolved: (requestId) => this.inboundRouter.clearAskUserCursor(requestId)
    })

    this.streamPool = new ConnectorStreamPool({
      ...transport,
      decryptBotCredentials: transport.getBotCredentials,
      onMessage: (message) => this.inboundRouter.handleInboundMessage(message),
      broadcastOverview: (p) => void this.broadcastOverview(p)
    })

    this.botIdentityRefresh = new ConnectorBotIdentityRefresh({
      connectorRepo: this.connectorRepo,
      getAdapter: (provider) => this.providers.get(provider),
      getCredentials: (bot) => this.decryptBotCredentials(bot),
      onUpdated: (provider) => this.broadcastOverview(provider)
    })

    this.nativeGroups = new ConnectorNativeGroupService({
      ...messageDeps,
      identityCache: this.inboundRouter.identityCache,
      broadcastOverview: (p) => this.broadcastOverview(p),
      abortThread: (id) => deps.turnRunner.abortThread(id),
      disconnect: (id) => this.streamPool.disconnect(id),
      clearThread: (id) => this.outboundRenderer.clearThread(id),
      clearApproval: (id) => this.inboundRouter.nativeApprovals.clear(id)
    })
    this.channels = new ConnectorChannelService({
      ...messageDeps,
      listProviderIds: () => [...this.providers.keys()],
      requireAdapter: (p) => this.requireAdapter(p),
      decryptBotCredentials: transport.getBotCredentials,
      disconnectBotStream: (botId) => this.nativeGroups.stopBot(botId),
      invalidateChatMembership: (chatId) => this.outboundRenderer.invalidateChatMembership(chatId),
      clearThreadRenderer: (threadId) => this.outboundRenderer.clearThread(threadId),
      broadcastOverview: (p) => void this.broadcastOverview(p)
    })
  }

  replyToChiefDirectMessage = (requestMessageId: string, responseMessageId: string) =>
    this.chiefDirect?.reply(requestMessageId, responseMessageId) ?? Promise.resolve(false)

  start(): void {
    this.connectorRepo.pruneOldRecords()
    this.hygieneTimer = setInterval(() => this.connectorRepo.pruneOldRecords(), HYGIENE_INTERVAL_MS)
    this.hygieneTimer.unref?.()

    for (const provider of this.providers.keys()) {
      if (!this.connectorRepo.ensureProvider(provider).enabled) continue
      const bots = this.connectorRepo.listBots(provider)
      this.botIdentityRefresh.refresh(provider, bots)
      for (const bot of bots) if (bot.enabled) void this.streamPool.connect(bot.id)
    }
  }

  dispose(): void {
    if (this.hygieneTimer) {
      clearInterval(this.hygieneTimer)
      this.hygieneTimer = null
    }
    this.botIdentityRefresh.dispose()
    this.authSessions.dispose()
    this.inboundRouter.dispose()
    this.outboundRenderer.dispose()
    this.streamPool.closeAll()
  }

  handleDaemonEvent(event: DaemonWsEvent): void {
    if (event.kind === 'interaction_requested' && event.interaction.kind !== 'connector_auth') {
      void this.inboundRouter.nativeApprovals.request(event.interaction)
    }
    if (event.kind === 'interaction_resolved')
      this.inboundRouter.nativeApprovals.clear(event.requestId)
    this.outboundRenderer.handleDaemonEvent(event)
  }

  listProviders(refreshBotIdentity = false): ConnectorProviderOverview[] {
    return [...this.providers.keys()].map((provider) => {
      const overview = this.connectorRepo.getProviderOverview(provider)
      if (refreshBotIdentity && overview.enabled) {
        this.botIdentityRefresh.refresh(provider, this.connectorRepo.listBots(provider))
      }
      return overview
    })
  }

  getSetupGuide(
    provider: ConnectorProviderId,
    missingScopes?: readonly string[]
  ): ConnectorSetupGuide {
    return this.requireAdapter(provider).buildSetupGuide(missingScopes)
  }

  updateProviderSettings(
    provider: ConnectorProviderId,
    patch: Partial<ConnectorProviderSettings> & { readonly enabled?: boolean }
  ): ConnectorProviderOverview {
    this.requireAdapter(provider)
    this.connectorRepo.updateProviderSettings(provider, patch)
    for (const bot of this.connectorRepo.listBots(provider)) {
      if (patch.enabled === false) this.nativeGroups.stopBot(bot.id)
      else if (patch.enabled === true && bot.enabled) void this.streamPool.connect(bot.id)
    }
    return this.broadcastOverview(provider)
  }

  startQrAuthSession(
    input: Parameters<ConnectorAuthSessionManager['startQrAuthSession']>[0]
  ): ConnectorAuthSession {
    this.requireAdapter(input.provider)
    return this.authSessions.startQrAuthSession(input)
  }

  refreshQrAuthSession = (sessionId: string) => this.authSessions.refreshQrAuthSession(sessionId)
  cancelAuthSession = (sessionId: string) => this.authSessions.cancelAuthSession(sessionId)
  completeAuthSessionManually: ConnectorAuthSessionManager['completeAuthSessionManually'] = (
    ...args
  ) => this.authSessions.completeAuthSessionManually(...args)

  connectBotManually(input: {
    readonly provider: ConnectorProviderId
    readonly scope: ConnectorBotScope
    readonly agentId?: string | null
    readonly defaultProjectId?: string | null
    readonly appId: string
    readonly appSecret: string
    readonly domain?: ConnectorRegion
  }): Promise<ConnectorBotSummary> {
    this.requireAdapter(input.provider)
    return this.finalizeBotCredentials({
      provider: input.provider,
      scope: input.scope,
      agentId: input.agentId ?? null,
      defaultProjectId: input.defaultProjectId ?? null,
      credentials: {
        appId: input.appId.trim(),
        appSecret: input.appSecret.trim(),
        domain: input.domain ?? 'feishu'
      }
    })
  }

  startMcpBotAuth(
    input: Parameters<ConnectorAuthSessionManager['startMcpBotAuth']>[0]
  ): Promise<McpBotAuthResult> {
    this.requireAdapter(input.provider)
    return this.authSessions.startMcpBotAuth(input)
  }

  recheckBot(provider: ConnectorProviderId, botId: string): Promise<ConnectorBotSummary> {
    return recheckConnectorBotCredentials(provider, botId, {
      adapter: this.requireAdapter(provider),
      connectorRepo: this.connectorRepo,
      getCredentials: (bot) => this.decryptBotCredentials(bot),
      broadcastOverview: (id) => this.broadcastOverview(id)
    })
  }

  async updateBot(
    provider: ConnectorProviderId,
    botId: string,
    patch: { readonly enabled?: boolean; readonly defaultProjectId?: string | null }
  ): Promise<ConnectorBotSummary> {
    const bot = this.connectorRepo.getBotById(botId)
    if (!bot || bot.provider !== provider) throw new Error('Connector bot not found')
    const updated = this.connectorRepo.updateBotState(botId, patch)!
    if (patch.enabled === false) this.nativeGroups.stopBot(botId)
    else if (patch.enabled === true) void this.streamPool.connect(botId)
    this.broadcastOverview(provider)
    return toBotSummary(
      updated,
      this.connectorRepo.ensureProvider(provider).settings.mentionFreeGroupReplies
    )
  }

  deleteBot(provider: ConnectorProviderId, botId: string): boolean {
    const bot = this.connectorRepo.getBotById(botId)
    if (!bot || bot.provider !== provider) return false
    const nativeThreads = this.nativeGroups.stopBot(botId)
    const deleted = this.connectorRepo.deleteBot(botId)
    if (deleted) {
      void removeNativeGroupAttachments(this.deps.paths, nativeThreads)
      this.broadcastOverview(provider)
    }
    return deleted
  }

  startPairingSession(provider: ConnectorProviderId): ConnectorPairingSession {
    this.requireAdapter(provider)
    return this.authSessions.startPairingSession(provider)
  }

  addAllowlistEntry(
    provider: ConnectorProviderId,
    entry: Omit<ConnectorAllowlistEntry, 'addedAt' | 'source'>
  ): ConnectorProviderOverview {
    this.requireAdapter(provider)
    this.connectorRepo.upsertAllowlistEntry(provider, { ...entry, source: 'manual' })
    return this.broadcastOverview(provider)
  }

  removeAllowlistEntry(provider: ConnectorProviderId, entryId: string): ConnectorProviderOverview {
    this.requireAdapter(provider)
    this.connectorRepo.removeAllowlistEntry(provider, entryId)
    return this.broadcastOverview(provider)
  }

  connectProjectChannel = (p: ConnectorProviderId, projectId: string, groupName?: string) =>
    this.channels.connectProjectChannel(p, projectId, groupName)
  connectThreadChannel = (p: ConnectorProviderId, threadId: string, groupName?: string) =>
    this.channels.connectThreadChannel(p, threadId, groupName)
  updateBindingStatus = (id: string, action: 'pause' | 'resume'): ConnectorChannelBinding =>
    this.channels.updateBindingStatus(id, action)
  disconnectBinding = (id: string) => this.channels.disconnectBinding(id)
  onAgentArchived = (agentId: string) => this.channels.onAgentArchived(agentId)
  onAgentRestored(_agentId: string): void {}
  onProjectArchived = (projectId: string) => this.channels.onProjectArchived(projectId)
  captureProjectDeletionSnapshot = (id: string): ProjectDeletionConnectorSnapshot =>
    this.channels.captureProjectDeletionSnapshot(id)
  finalizeProjectDeleted = (snapshot: ProjectDeletionConnectorSnapshot) =>
    this.channels.finalizeProjectDeleted(snapshot)
  captureThreadDeletionSnapshot = (id: string): ThreadDeletionConnectorSnapshot =>
    this.channels.captureThreadDeletionSnapshot(id)
  finalizeThreadDeleted = (snapshot: ThreadDeletionConnectorSnapshot) =>
    this.channels.finalizeThreadDeleted(snapshot)
  onThreadRenamed = (threadId: string, newTitle: string) =>
    this.channels.onThreadRenamed(threadId, newTitle)

  private finalizeBotCredentials(input: FinalizeBotCredentialsInput): Promise<ConnectorBotSummary> {
    return finalizeConnectorBotCredentials(input, {
      adapter: this.requireAdapter(input.provider),
      connectorRepo: this.connectorRepo,
      secretStore: this.secretStore,
      connectStream: (botId) => this.streamPool.connect(botId),
      inviteAgentBot: (bot) => this.channels.autoInviteAgentBotToProjectChannels(bot),
      broadcastOverview: (provider) => this.broadcastOverview(provider)
    })
  }

  private async decryptBotCredentials(bot: ConnectorBotRecord): Promise<BotCredentials | null> {
    try {
      const appSecret = await this.secretStore.decrypt(bot.secretCiphertext)
      return { appId: bot.externalAppId, appSecret, domain: bot.domain }
    } catch {
      return null
    }
  }

  private requireAdapter(provider: ConnectorProviderId): ConnectorProviderAdapter {
    const adapter = this.providers.get(provider)
    if (!adapter) throw new Error(`Unsupported connector provider: ${provider}`)
    return adapter
  }

  broadcastOverview(provider: ConnectorProviderId): ConnectorProviderOverview {
    const overview = this.connectorRepo.getProviderOverview(provider)
    this.deps.broadcast({ kind: 'connector_updated', overview })
    return overview
  }
}
