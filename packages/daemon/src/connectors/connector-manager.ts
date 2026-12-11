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
import { ConnectorSecretStore, formatSecretHint } from './connector-secret-store.js'
import { ConnectorStreamPool } from './connector-stream-pool.js'

const HYGIENE_INTERVAL_MS = 24 * 60 * 60_000

export interface ConnectorManagerDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly turnRunner: ThreadTurnRunner
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly secretStore?: ConnectorSecretStore
  readonly providers?: readonly ConnectorProviderAdapter[]
}

export class ConnectorManager {
  readonly connectorRepo: ConnectorRepository
  readonly secretStore: ConnectorSecretStore
  readonly inboundRouter: ConnectorInboundRouter
  readonly outboundRenderer: ConnectorOutboundRenderer
  private readonly authSessions: ConnectorAuthSessionManager
  private readonly channels: ConnectorChannelService
  private readonly streamPool: ConnectorStreamPool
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

    this.inboundRouter = new ConnectorInboundRouter({
      db: deps.db,
      paths: deps.paths,
      repository: deps.repository,
      connectorRepo: this.connectorRepo,
      turnRunner: deps.turnRunner,
      getAdapter: (p) => this.providers.get(p) ?? null,
      getBotCredentials: (bot) => this.decryptBotCredentials(bot),
      consumePairingCode: (p, code) => this.authSessions.consumePairingCode(p, code),
      broadcast: deps.broadcast
    })

    this.outboundRenderer = new ConnectorOutboundRenderer({
      db: deps.db,
      repository: deps.repository,
      connectorRepo: this.connectorRepo,
      getAdapter: (p) => this.providers.get(p) ?? null,
      getBotCredentials: (bot) => this.decryptBotCredentials(bot),
      onInteractionRequested: (interaction) => {
        if (interaction.kind === 'ask_user') {
          this.inboundRouter.ensureAskUserCursor(interaction.requestId)
        }
      },
      onInteractionResolved: (requestId) => this.inboundRouter.clearAskUserCursor(requestId)
    })

    this.streamPool = new ConnectorStreamPool({
      connectorRepo: this.connectorRepo,
      getAdapter: (p) => this.providers.get(p) ?? null,
      decryptBotCredentials: (bot) => this.decryptBotCredentials(bot),
      onMessage: (message) => this.inboundRouter.handleInboundMessage(message),
      broadcastOverview: (p) => void this.broadcastOverview(p)
    })

    this.channels = new ConnectorChannelService({
      repository: deps.repository,
      connectorRepo: this.connectorRepo,
      listProviderIds: () => [...this.providers.keys()],
      getAdapter: (p) => this.providers.get(p) ?? null,
      requireAdapter: (p) => this.requireAdapter(p),
      decryptBotCredentials: (bot) => this.decryptBotCredentials(bot),
      disconnectBotStream: (botId) => this.streamPool.disconnect(botId),
      invalidateChatMembership: (chatId) => this.outboundRenderer.invalidateChatMembership(chatId),
      clearThreadRenderer: (threadId) => this.outboundRenderer.clearThread(threadId),
      broadcastOverview: (p) => void this.broadcastOverview(p)
    })
  }

  start(): void {
    this.connectorRepo.pruneOldRecords()
    this.hygieneTimer = setInterval(() => this.connectorRepo.pruneOldRecords(), HYGIENE_INTERVAL_MS)
    this.hygieneTimer.unref?.()

    for (const provider of this.providers.keys()) {
      if (!this.connectorRepo.ensureProvider(provider).enabled) continue
      for (const bot of this.connectorRepo.listBots(provider)) {
        if (bot.enabled) void this.streamPool.connect(bot.id)
      }
    }
  }

  dispose(): void {
    if (this.hygieneTimer) {
      clearInterval(this.hygieneTimer)
      this.hygieneTimer = null
    }
    this.authSessions.dispose()
    this.inboundRouter.dispose()
    this.outboundRenderer.dispose()
    this.streamPool.closeAll()
  }

  handleDaemonEvent(event: DaemonWsEvent): void {
    this.outboundRenderer.handleDaemonEvent(event)
  }

  listProviders(): ConnectorProviderOverview[] {
    return [...this.providers.keys()].map((p) => this.connectorRepo.getProviderOverview(p))
  }

  getSetupGuide(
    provider: ConnectorProviderId,
    missingScopes?: readonly string[]
  ): ConnectorSetupGuide {
    return this.requireAdapter(provider).buildSetupGuide(missingScopes)
  }

  updateProviderSettings(
    provider: ConnectorProviderId,
    patch: { readonly enabled?: boolean; readonly mentionFreeGroupReplies?: boolean }
  ): ConnectorProviderOverview {
    this.requireAdapter(provider)
    this.connectorRepo.updateProviderSettings(provider, patch)
    for (const bot of this.connectorRepo.listBots(provider)) {
      if (patch.enabled === false) this.streamPool.disconnect(bot.id)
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

  async recheckBot(provider: ConnectorProviderId, botId: string): Promise<ConnectorBotSummary> {
    const adapter = this.requireAdapter(provider)
    const bot = this.connectorRepo.getBotById(botId)
    if (!bot || bot.provider !== provider) throw new Error('Connector bot not found')
    const creds = await this.decryptBotCredentials(bot)
    if (!creds) throw new Error('Unable to decrypt bot credentials')

    const state = this.connectorRepo.ensureProvider(provider)
    const verification = await adapter.verifyAndEnforceBot(creds, {
      includeOptionalMentionFreeScope: state.settings.mentionFreeGroupReplies
    })

    const updated = this.connectorRepo.updateBotState(bot.id, {
      botName: verification.botName,
      botOpenId: verification.botOpenId,
      missingRequiredScopes: verification.missingRequiredScopes,
      missingOptionalScopes: verification.missingOptionalScopes,
      lastError: null
    })!
    this.broadcastOverview(provider)
    return toBotSummary(updated, state.settings.mentionFreeGroupReplies)
  }

  async updateBot(
    provider: ConnectorProviderId,
    botId: string,
    patch: { readonly enabled?: boolean; readonly defaultProjectId?: string | null }
  ): Promise<ConnectorBotSummary> {
    const bot = this.connectorRepo.getBotById(botId)
    if (!bot || bot.provider !== provider) throw new Error('Connector bot not found')
    const updated = this.connectorRepo.updateBotState(botId, patch)!
    if (patch.enabled === false) this.streamPool.disconnect(botId)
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
    this.streamPool.disconnect(botId)
    const deleted = this.connectorRepo.deleteBot(botId)
    if (deleted) this.broadcastOverview(provider)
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

  private async finalizeBotCredentials(input: {
    readonly provider: ConnectorProviderId
    readonly scope: ConnectorBotScope
    readonly agentId: string | null
    readonly defaultProjectId: string | null
    readonly credentials: BotCredentials
    readonly scannerOpenId?: string
  }): Promise<ConnectorBotSummary> {
    const adapter = this.requireAdapter(input.provider)
    const state = this.connectorRepo.ensureProvider(input.provider)
    const verification = await adapter.verifyAndEnforceBot(input.credentials, {
      includeOptionalMentionFreeScope: state.settings.mentionFreeGroupReplies
    })
    const secretCiphertext = await this.secretStore.encrypt(input.credentials.appSecret)
    const bot = this.connectorRepo.upsertBot({
      provider: input.provider,
      scope: input.scope,
      agentId: input.agentId,
      defaultProjectId: input.defaultProjectId,
      externalAppId: input.credentials.appId,
      botName: verification.botName,
      botOpenId: verification.botOpenId,
      domain: verification.domain,
      secretCiphertext,
      secretHint: formatSecretHint(input.credentials.appSecret),
      status: 'connecting',
      enabled: true,
      lastError: null,
      missingRequiredScopes: verification.missingRequiredScopes,
      missingOptionalScopes: verification.missingOptionalScopes
    })

    if (input.scannerOpenId) {
      const resolved = await adapter.resolveUserIdentity(input.credentials, input.scannerOpenId)
      this.connectorRepo.upsertAllowlistEntry(input.provider, {
        id: resolved.unionId ?? input.scannerOpenId,
        idType: resolved.unionId ? 'union_id' : 'open_id',
        displayName: resolved.displayName,
        source: 'qr_scan'
      })
    }

    await this.streamPool.connect(bot.id)
    if (bot.scope === 'agent' && bot.agentId) {
      void this.channels.autoInviteAgentBotToProjectChannels(bot)
    }

    this.broadcastOverview(input.provider)
    return toBotSummary(
      this.connectorRepo.getBotById(bot.id) ?? bot,
      state.settings.mentionFreeGroupReplies
    )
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

  private broadcastOverview(provider: ConnectorProviderId): ConnectorProviderOverview {
    const overview = this.connectorRepo.getProviderOverview(provider)
    this.deps.broadcast({ kind: 'connector_updated', overview })
    return overview
  }
}
