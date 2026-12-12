import { randomUUID } from 'node:crypto'
import type { BotCredentials, ConnectorProviderAdapter } from '@cowoo/connector'
import type {
  ConnectorAuthSession,
  ConnectorBotScope,
  ConnectorBotSummary,
  ConnectorPairingSession,
  ConnectorProviderId,
  ConnectorRegion,
  DaemonWsEvent
} from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { ConnectorPairingManager } from './connector-pairing-manager.js'
import type { ConnectorRepository } from './connector-repository.js'
import { redactConnectorSecrets } from './connector-secret-store.js'

const MCP_AUTH_TIMEOUT_MS = 10 * 60_000

export interface ActiveQrAuthSession {
  session: ConnectorAuthSession
  abortController: AbortController
  expiryTimer: ReturnType<typeof setTimeout> | null
  mcpInteractionRequestId: string | null
  readonly waiters: Array<(result: McpBotAuthResult) => void>
}

export interface McpBotAuthResult {
  readonly ok: boolean
  readonly cancelled?: boolean
  readonly bot?: ConnectorBotSummary
  readonly error?: string
}

export interface ConnectorAuthSessionManagerDeps {
  readonly repository: ProjectRepository
  readonly connectorRepo: ConnectorRepository
  readonly turnRunner: Pick<
    ThreadTurnRunner,
    | 'registerConnectorAuthInteraction'
    | 'updateConnectorAuthInteraction'
    | 'resolveConnectorAuthInteraction'
  >
  readonly getAdapter: (provider: ConnectorProviderId) => ConnectorProviderAdapter
  readonly finalizeBotCredentials: (input: {
    readonly provider: ConnectorProviderId
    readonly scope: ConnectorBotScope
    readonly agentId: string | null
    readonly defaultProjectId: string | null
    readonly credentials: BotCredentials
    readonly scannerOpenId?: string
  }) => Promise<ConnectorBotSummary>
  readonly broadcast: (event: DaemonWsEvent) => void
}

export class ConnectorAuthSessionManager {
  private readonly authSessions = new Map<string, ActiveQrAuthSession>()
  private readonly pairing: ConnectorPairingManager

  constructor(private readonly deps: ConnectorAuthSessionManagerDeps) {
    this.pairing = new ConnectorPairingManager(deps.broadcast)
  }

  dispose(): void {
    for (const active of this.authSessions.values()) {
      this.cleanupSessionTimers(active)
      active.abortController.abort(new Error('Daemon shutting down'))
      this.resolveWaiters(active, { ok: false, cancelled: true })
    }
    this.authSessions.clear()
    this.pairing.dispose()
  }

  getAuthSession(sessionId: string): ConnectorAuthSession | null {
    return this.authSessions.get(sessionId)?.session ?? null
  }

  startQrAuthSession(input: {
    readonly provider: ConnectorProviderId
    readonly scope: ConnectorBotScope
    readonly agentId?: string | null
    readonly defaultProjectId?: string | null
    readonly existingAppId?: string | null
    readonly sessionId?: string
  }): ConnectorAuthSession {
    const sessionId = input.sessionId ?? randomUUID()
    const existing = this.authSessions.get(sessionId)
    if (existing) {
      this.cleanupSessionTimers(existing)
      existing.abortController.abort(new Error('QR session refreshed'))
    }

    const abortController = new AbortController()
    const session: ConnectorAuthSession = {
      sessionId,
      provider: input.provider,
      scope: input.scope,
      agentId: input.agentId ?? null,
      defaultProjectId: input.defaultProjectId ?? null,
      existingAppId: input.existingAppId ?? null,
      status: 'initializing',
      qrUrl: null,
      expiresAt: null,
      bot: null,
      errorMessage: null
    }

    const active: ActiveQrAuthSession = {
      session,
      abortController,
      expiryTimer: null,
      mcpInteractionRequestId: existing?.mcpInteractionRequestId ?? null,
      waiters: existing?.waiters ?? []
    }
    this.authSessions.set(sessionId, active)
    this.emitSessionUpdate(active)

    void this.runQrFlow(active)
    return active.session
  }

  refreshQrAuthSession(sessionId: string): ConnectorAuthSession {
    const existing = this.authSessions.get(sessionId)
    if (!existing) throw new Error(`Auth session not found: ${sessionId}`)
    return this.startQrAuthSession({
      provider: existing.session.provider,
      scope: existing.session.scope,
      agentId: existing.session.agentId,
      defaultProjectId: existing.session.defaultProjectId,
      existingAppId: existing.session.existingAppId,
      sessionId
    })
  }

  cancelAuthSession(sessionId: string): boolean {
    const active = this.authSessions.get(sessionId)
    if (!active) return false
    this.cleanupSessionTimers(active)
    active.abortController.abort(new Error('Cancelled by user'))
    active.session = { ...active.session, status: 'cancelled' }
    this.emitSessionUpdate(active)
    if (active.mcpInteractionRequestId) {
      this.deps.turnRunner.resolveConnectorAuthInteraction(active.mcpInteractionRequestId)
      active.mcpInteractionRequestId = null
    }
    this.resolveWaiters(active, { ok: false, cancelled: true })
    this.authSessions.delete(sessionId)
    return true
  }

  async completeAuthSessionManually(
    sessionId: string,
    input: {
      readonly appId: string
      readonly appSecret: string
      readonly domain?: ConnectorRegion
    }
  ): Promise<ConnectorBotSummary> {
    const active = this.authSessions.get(sessionId)
    if (!active) throw new Error(`Auth session not found: ${sessionId}`)
    this.cleanupSessionTimers(active)
    active.abortController.abort(new Error('Completed via local manual credentials'))
    active.session = { ...active.session, status: 'verifying', errorMessage: null }
    this.emitSessionUpdate(active)

    try {
      const bot = await this.deps.finalizeBotCredentials({
        provider: active.session.provider,
        scope: active.session.scope,
        agentId: active.session.agentId,
        defaultProjectId: active.session.defaultProjectId,
        credentials: {
          appId: input.appId.trim(),
          appSecret: input.appSecret.trim(),
          domain: input.domain ?? 'feishu'
        }
      })
      active.session = { ...active.session, status: 'completed', bot, errorMessage: null }
      this.emitSessionUpdate(active)
      if (active.mcpInteractionRequestId) {
        this.deps.turnRunner.resolveConnectorAuthInteraction(active.mcpInteractionRequestId)
        active.mcpInteractionRequestId = null
      }
      this.resolveWaiters(active, { ok: true, bot })
      this.authSessions.delete(sessionId)
      return bot
    } catch (error) {
      const safeError = String(
        redactConnectorSecrets(error instanceof Error ? error.message : String(error))
      )
      active.session = { ...active.session, status: 'error', errorMessage: safeError }
      this.emitSessionUpdate(active)
      throw new Error(safeError, { cause: error })
    }
  }

  startMcpBotAuth(input: {
    readonly threadId: string
    readonly messageId: string
    readonly callerAgentId: string
    readonly provider: ConnectorProviderId
    readonly scope: ConnectorBotScope
    readonly targetAgentId: string | null
    readonly targetAgentName: string | null
    readonly defaultProjectId: string | null
    readonly existingAppId?: string | null
  }): Promise<McpBotAuthResult> {
    const session = this.startQrAuthSession({
      provider: input.provider,
      scope: input.scope,
      agentId: input.targetAgentId,
      defaultProjectId: input.defaultProjectId,
      existingAppId: input.existingAppId ?? null
    })
    const active = this.authSessions.get(session.sessionId)!
    const timeoutController = new AbortController()
    const timeoutId = setTimeout(() => {
      timeoutController.abort(new Error('Authorization timed out'))
      this.cancelAuthSession(session.sessionId)
    }, MCP_AUTH_TIMEOUT_MS)
    timeoutId.unref?.()

    const { requestId } = this.deps.turnRunner.registerConnectorAuthInteraction(
      {
        threadId: input.threadId,
        messageId: input.messageId,
        agentId: input.callerAgentId,
        provider: input.provider,
        scope: input.scope,
        targetAgentId: input.targetAgentId,
        targetAgentName: input.targetAgentName,
        defaultProjectId: input.defaultProjectId,
        sessionId: session.sessionId,
        status: active.session.status,
        qrUrl: active.session.qrUrl,
        expiresAt: active.session.expiresAt,
        errorMessage: active.session.errorMessage,
        signal: timeoutController.signal
      },
      () => {
        clearTimeout(timeoutId)
        this.cancelAuthSession(session.sessionId)
      }
    )

    active.mcpInteractionRequestId = requestId
    return new Promise<McpBotAuthResult>((resolve) => {
      active.waiters.push((result) => {
        clearTimeout(timeoutId)
        resolve(result)
      })
    })
  }

  startPairingSession(provider: ConnectorProviderId): ConnectorPairingSession {
    return this.pairing.start(provider)
  }

  consumePairingCode(provider: ConnectorProviderId, code: string): boolean {
    return this.pairing.consume(provider, code)
  }

  private async runQrFlow(active: ActiveQrAuthSession): Promise<void> {
    const { session, abortController } = active
    const adapter = this.deps.getAdapter(session.provider)
    const providerState = this.deps.connectorRepo.ensureProvider(session.provider)

    let appName = session.scope === 'global' ? 'Cowoo Chief' : 'Cowoo Bot'
    let appDescription =
      session.scope === 'global'
        ? 'Cowoo Chief Bot — system entry point for synced Feishu channels'
        : 'Cowoo local AI workspace connector'
    if (session.scope === 'global' && session.existingAppId) {
      const existingBot = this.deps.connectorRepo.getGlobalBot(session.provider)
      if (existingBot?.externalAppId === session.existingAppId)
        appName = existingBot.botName || appName
    }
    if (session.scope === 'agent' && session.agentId) {
      const agent = this.deps.repository.getAgentById(session.agentId)
      if (agent) {
        appName = `Cowoo ${agent.name}`
        appDescription = `Cowoo agent bot for ${agent.name}`
      }
    }

    const createOnly = session.scope === 'agent' && !session.existingAppId

    try {
      const reg = await adapter.startQrRegistration({
        appName,
        appDescription,
        existingAppId: session.existingAppId ?? undefined,
        createOnly,
        includeOptionalMentionFreeScope: providerState.settings.mentionFreeGroupReplies,
        signal: abortController.signal,
        onQrReady: ({ url, expiresAt }) => {
          if (abortController.signal.aborted) return
          active.session = {
            ...active.session,
            status: 'waiting_for_scan',
            qrUrl: url,
            expiresAt,
            errorMessage: null
          }
          this.cleanupSessionTimers(active)
          const ttlMs = Math.max(1_000, expiresAt - Date.now())
          active.expiryTimer = setTimeout(() => {
            if (!abortController.signal.aborted && active.session.status === 'waiting_for_scan') {
              active.session = { ...active.session, status: 'expired' }
              this.emitSessionUpdate(active)
            }
          }, ttlMs)
          active.expiryTimer.unref?.()
          this.emitSessionUpdate(active)
        }
      })

      if (abortController.signal.aborted) return

      this.cleanupSessionTimers(active)
      active.session = { ...active.session, status: 'verifying', errorMessage: null }
      this.emitSessionUpdate(active)

      const bot = await this.deps.finalizeBotCredentials({
        provider: session.provider,
        scope: session.scope,
        agentId: session.agentId,
        defaultProjectId: session.defaultProjectId,
        credentials: {
          appId: reg.appId,
          appSecret: reg.appSecret,
          domain: reg.domain
        },
        scannerOpenId: reg.scannerOpenId
      })

      if (abortController.signal.aborted) return

      active.session = { ...active.session, status: 'completed', bot, errorMessage: null }
      this.emitSessionUpdate(active)
      if (active.mcpInteractionRequestId) {
        this.deps.turnRunner.resolveConnectorAuthInteraction(active.mcpInteractionRequestId)
        active.mcpInteractionRequestId = null
      }
      this.resolveWaiters(active, { ok: true, bot })
      this.authSessions.delete(session.sessionId)
    } catch (error) {
      if (abortController.signal.aborted) return
      this.cleanupSessionTimers(active)
      const message = error instanceof Error ? error.message : String(error)
      active.session = {
        ...active.session,
        status: message.toLowerCase().includes('expire') ? 'expired' : 'error',
        errorMessage: message
      }
      this.emitSessionUpdate(active)
    }
  }

  private emitSessionUpdate(active: ActiveQrAuthSession): void {
    this.deps.broadcast({ kind: 'connector_auth_session_updated', session: active.session })
    if (active.mcpInteractionRequestId) {
      this.deps.turnRunner.updateConnectorAuthInteraction(active.mcpInteractionRequestId, {
        status: active.session.status,
        qrUrl: active.session.qrUrl,
        expiresAt: active.session.expiresAt,
        errorMessage: active.session.errorMessage
      })
    }
  }

  private cleanupSessionTimers(active: ActiveQrAuthSession): void {
    if (active.expiryTimer) {
      clearTimeout(active.expiryTimer)
      active.expiryTimer = null
    }
  }

  private resolveWaiters(active: ActiveQrAuthSession, result: McpBotAuthResult): void {
    const pending = active.waiters.splice(0, active.waiters.length)
    for (const resolve of pending) resolve(result)
  }
}
