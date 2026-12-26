import { WeixinHttpClient, WeixinLongPoller, resolveWeixinEnvConfig } from '@cowoo/connector'
import {
  writeDiagnosticLog,
  type DaemonWsEvent,
  type WeixinConnectorOverview,
  type WeixinQrSession
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../../db/project-repository.js'
import type { ThreadTurnRunner } from '../../coordinator/turns/thread-turn-runner.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { ConnectorSecretStore } from '../connector-secret-store.js'
import { WeixinInboundHandler } from './weixin-inbound-handler.js'
import { WeixinOutboundService } from './weixin-outbound-service.js'
import { WeixinQrSessionManager } from './weixin-qr-session-manager.js'
import { WeixinRepository } from './weixin-repository.js'

export const WEIXIN_STALE_TOKEN_PAUSE_MS = 60 * 60_000

export interface WeixinConnectorManagerDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly turnRunner: Pick<
    ThreadTurnRunner,
    | 'sendUserMessage'
    | 'abortThread'
    | 'hasActiveTurnsInThread'
    | 'listThreadInteractions'
    | 'listThreadHandoffs'
    | 'respondToInteraction'
    | 'approveHandoff'
    | 'cancelHandoff'
  >
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly secretStore?: ConnectorSecretStore
  readonly client?: WeixinHttpClient
  readonly fetchImpl?: typeof fetch
  readonly now?: () => number
  readonly staleTokenPauseMs?: number
}

const MAX_TIMEOUT_MS = 2_147_483_647

export class WeixinConnectorManager {
  readonly weixinRepo: WeixinRepository
  readonly secretStore: ConnectorSecretStore
  readonly client: WeixinHttpClient
  readonly qrSessions: WeixinQrSessionManager
  readonly outbound: WeixinOutboundService
  readonly inbound: WeixinInboundHandler

  private poller: WeixinLongPoller | null = null
  private pollerGeneration = 0
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(private readonly deps: WeixinConnectorManagerDeps) {
    this.weixinRepo = new WeixinRepository(deps.db)
    this.secretStore = deps.secretStore ?? ConnectorSecretStore.forCowooHome(deps.paths.rootDir)
    this.client = deps.client ?? new WeixinHttpClient({ fetchImpl: deps.fetchImpl })

    this.outbound = new WeixinOutboundService({
      repository: deps.repository,
      weixinRepo: this.weixinRepo,
      client: this.client,
      getBotToken: () => this.decryptActiveToken(),
      onStaleToken: () => this.triggerStaleTokenPause(),
      broadcastOverview: () => this.broadcastOverview(),
      onInteractionRequested: (interaction) => {
        if (interaction.kind === 'ask_user') {
          this.inbound.ensureAskUserCursor(interaction.requestId)
        }
      },
      onInteractionResolved: (requestId) => this.inbound.clearAskUserCursor(requestId),
      now: deps.now
    })

    this.inbound = new WeixinInboundHandler({
      paths: deps.paths,
      repository: deps.repository,
      weixinRepo: this.weixinRepo,
      turnRunner: deps.turnRunner,
      outbound: this.outbound,
      broadcast: deps.broadcast,
      broadcastOverview: () => this.broadcastOverview(),
      fetchImpl: deps.fetchImpl,
      now: deps.now
    })

    this.qrSessions = new WeixinQrSessionManager({
      weixinRepo: this.weixinRepo,
      secretStore: this.secretStore,
      client: this.client,
      broadcast: deps.broadcast,
      onAccountActivated: async () => {
        this.broadcastOverview()
        await this.startPollerIfEligible()
      },
      now: deps.now
    })
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  getOverview(): WeixinConnectorOverview {
    return this.weixinRepo.buildOverview(this.deps.repository, this.now())
  }

  getQrSession(): WeixinQrSession | null {
    return this.qrSessions.getActiveSession()
  }

  broadcastOverview(): WeixinConnectorOverview {
    const overview = this.getOverview()
    this.deps.broadcast({ kind: 'weixin_connector_updated', overview })
    return overview
  }

  start(): void {
    if (this.disposed) return
    const account = this.weixinRepo.getAccount()
    if (!account) return
    const now = this.now()
    if (account.pausedUntil !== null && account.pausedUntil > now) {
      if (account.status !== 'paused_reauth') {
        this.weixinRepo.updateAccountStatus('paused_reauth', { now })
        this.broadcastOverview()
      }
      if (account.enabled) {
        this.scheduleCooldownRecovery(account.pausedUntil)
      }
      return
    }
    if (account.enabled) {
      void this.startPollerIfEligible()
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.clearCooldownTimer()
    this.qrSessions.dispose()
    this.outbound.dispose()
    this.inbound.dispose()
    await this.stopPoller()
  }

  handleDaemonEvent(event: DaemonWsEvent): void {
    if (this.disposed) return
    this.outbound.handleDaemonEvent(event)
  }

  async startQrSession(): Promise<WeixinQrSession> {
    return this.qrSessions.startSession()
  }

  submitQrVerifyCode(sessionId: string, verifyCode: string): WeixinQrSession {
    return this.qrSessions.submitVerifyCode(sessionId, verifyCode)
  }

  refreshQrSession(sessionId: string): WeixinQrSession {
    return this.qrSessions.refreshSession(sessionId)
  }

  cancelQrSession(sessionId: string): boolean {
    return this.qrSessions.cancelSession(sessionId)
  }

  async updateSettings(patch: {
    readonly enabled?: boolean
    readonly defaultProjectId?: string | null
    readonly defaultAgentId?: string | null
  }): Promise<WeixinConnectorOverview> {
    const existing = this.weixinRepo.getAccount()
    if (!existing) {
      throw new Error('WeChat connector is not connected')
    }

    let nextProjectId = patch.defaultProjectId
    let nextAgentId = patch.defaultAgentId

    if (nextProjectId !== undefined && nextProjectId !== null) {
      const project = this.deps.repository.getProjectById(nextProjectId)
      if (!project) {
        throw new Error('Selected default project does not exist')
      }
      if (nextAgentId === undefined) {
        // Auto-default to project manager when switching default project without explicit agent.
        nextAgentId = project.managerAgentId ?? null
      }
    } else if (nextProjectId === null && nextAgentId === undefined) {
      nextAgentId = null
    }

    if (nextAgentId !== undefined && nextAgentId !== null) {
      const targetProjectId =
        nextProjectId !== undefined ? nextProjectId : existing.defaultProjectId
      if (!targetProjectId) {
        nextAgentId = null
      } else {
        const agents = this.deps.repository.listProjectAgents(targetProjectId)
        if (!agents.some((a) => a.id === nextAgentId)) {
          throw new Error('Selected default agent does not belong to the default project')
        }
      }
    }

    const updated = this.weixinRepo.updateAccountSettings(
      {
        enabled: patch.enabled,
        defaultProjectId: nextProjectId,
        defaultAgentId: nextAgentId
      },
      this.now()
    )

    if (patch.enabled === false) {
      this.clearCooldownTimer()
      await this.stopPoller()
      if (updated && updated.status !== 'paused_reauth') {
        this.weixinRepo.updateAccountStatus('disconnected', { lastError: null, now: this.now() })
      }
    } else if (patch.enabled === true && updated) {
      const now = this.now()
      if (updated.pausedUntil !== null && updated.pausedUntil > now) {
        this.scheduleCooldownRecovery(updated.pausedUntil)
      } else {
        await this.startPollerIfEligible()
      }
    }

    return this.broadcastOverview()
  }

  async disconnect(): Promise<WeixinConnectorOverview> {
    this.clearCooldownTimer()
    this.qrSessions.dispose()
    await this.stopPoller()
    this.outbound.dispose()
    this.inbound.dispose()
    this.weixinRepo.deleteAccountAndSessions()
    return this.broadcastOverview()
  }

  async triggerStaleTokenPause(): Promise<void> {
    const account = this.weixinRepo.getAccount()
    if (!account) return
    const now = this.now()
    const pausedUntil = now + (this.deps.staleTokenPauseMs ?? WEIXIN_STALE_TOKEN_PAUSE_MS)
    this.weixinRepo.updateAccountStatus('paused_reauth', {
      pausedUntil,
      lastError: 'WeChat session expired (-14). Paused for 1 hour to protect your account.',
      now
    })
    writeDiagnosticLog(console.warn, 'weixin-connector', 'stale_token_paused', {
      botId: account.ilinkBotId,
      pausedUntil
    })
    await this.stopPoller({ skipNotifyStop: true })
    if (!this.disposed && account.enabled) {
      this.scheduleCooldownRecovery(pausedUntil)
    }
    this.broadcastOverview()
  }

  private async decryptActiveToken(): Promise<string | null> {
    const account = this.weixinRepo.getAccount()
    if (!account) return null
    try {
      return await this.secretStore.decrypt(account.tokenCiphertext)
    } catch (error) {
      writeDiagnosticLog(console.warn, 'weixin-connector', 'token_decrypt_failed', {
        error: error instanceof Error ? error.message : String(error)
      })
      return null
    }
  }

  private clearCooldownTimer(): void {
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer)
      this.cooldownTimer = null
    }
  }

  private scheduleCooldownRecovery(pausedUntil: number): void {
    this.clearCooldownTimer()
    if (this.disposed) return
    const delayMs = Math.min(Math.max(0, pausedUntil - this.now()), MAX_TIMEOUT_MS)
    this.cooldownTimer = setTimeout(() => {
      this.cooldownTimer = null
      if (this.disposed) return
      void this.startPollerIfEligible()
    }, delayMs)
    this.cooldownTimer.unref?.()
  }

  private async stopActivePoller(options?: { readonly skipNotifyStop?: boolean }): Promise<void> {
    const active = this.poller
    this.poller = null
    if (active) await active.stop(options)
  }

  private async stopPoller(options?: { readonly skipNotifyStop?: boolean }): Promise<void> {
    this.pollerGeneration += 1
    await this.stopActivePoller(options)
  }

  private async startPollerIfEligible(): Promise<void> {
    const generation = ++this.pollerGeneration
    if (this.disposed) return
    this.clearCooldownTimer()
    await this.stopActivePoller()
    if (this.disposed || this.pollerGeneration !== generation) return

    const account = this.weixinRepo.getAccount()
    if (!account || !account.enabled) return

    const now = this.now()
    if (account.pausedUntil !== null && account.pausedUntil > now) {
      this.weixinRepo.updateAccountStatus('paused_reauth', { now })
      this.scheduleCooldownRecovery(account.pausedUntil)
      this.broadcastOverview()
      return
    }
    if (account.status === 'paused_reauth') {
      this.weixinRepo.updateAccountStatus('reconnecting', {
        pausedUntil: null,
        lastError: null,
        now
      })
    }

    const botToken = await this.decryptActiveToken()
    if (this.disposed || this.pollerGeneration !== generation) return
    const latest = this.weixinRepo.getAccount()
    if (!latest || !latest.enabled || latest.status === 'paused_reauth') return
    if (!botToken) {
      this.weixinRepo.updateAccountStatus('error', {
        lastError: 'Unable to decrypt saved WeChat credentials. Please reconnect.',
        now: this.now()
      })
      this.broadcastOverview()
      return
    }

    const envConfig = resolveWeixinEnvConfig()
    const poller = new WeixinLongPoller({
      client: this.client,
      baseUrl: latest.baseUrl,
      botToken,
      initialCursor: latest.getUpdatesBuf,
      pollTimeoutMs: envConfig.pollTimeoutMs,
      retryDelayMs: envConfig.retryDelayMs,
      onMessage: (msg) => this.inbound.handleMessage(msg),
      onCursor: (cursor) => {
        this.weixinRepo.updateAccountCursor(cursor, this.now())
      },
      onStatusChange: (status, errMsg) => {
        if (this.poller !== poller) return
        const current = this.weixinRepo.getAccount()
        if (!current || current.status === 'paused_reauth') return
        this.weixinRepo.updateAccountStatus(status, {
          lastError: errMsg ?? null,
          now: this.now()
        })
        this.broadcastOverview()
      },
      onStaleToken: () => this.triggerStaleTokenPause(),
      onWarning: (event, error) => {
        writeDiagnosticLog(console.warn, 'weixin-poller', event, {
          error: error instanceof Error ? error.message : String(error)
        })
      }
    })

    this.poller = poller
    poller.start()
  }
}
