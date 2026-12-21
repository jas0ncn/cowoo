import {
  WeixinQrLoginRunner,
  resolveWeixinEnvConfig,
  type WeixinConfirmedCredentials,
  type WeixinHttpClient
} from '@cowoo/connector'
import type { DaemonWsEvent, WeixinQrSession } from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import { formatSecretHint, type ConnectorSecretStore } from '../connector-secret-store.js'
import type { WeixinRepository } from './weixin-repository.js'

const MAX_RECENT_TOKENS = 10

export interface WeixinQrSessionManagerDeps {
  readonly weixinRepo: WeixinRepository
  readonly secretStore: ConnectorSecretStore
  readonly client: WeixinHttpClient
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly onAccountActivated: () => Promise<void> | void
  readonly now?: () => number
}

export class WeixinQrSessionManager {
  private activeRunner: WeixinQrLoginRunner | null = null
  private activeSessionId: string | null = null

  constructor(private readonly deps: WeixinQrSessionManagerDeps) {}

  getActiveSession(): WeixinQrSession | null {
    if (!this.activeRunner) return null
    const snapshot = this.activeRunner.getSnapshot()
    if (
      snapshot.status === 'cancelled' ||
      snapshot.status === 'confirmed' ||
      snapshot.status === 'binded_redirect'
    ) {
      return null
    }
    return snapshot
  }

  private async loadRecentTokens(): Promise<string[]> {
    const account = this.deps.weixinRepo.getAccount()
    if (!account?.recentTokensCiphertext) return []
    try {
      const plaintext = await this.deps.secretStore.decrypt(account.recentTokensCiphertext)
      const parsed = JSON.parse(plaintext) as unknown
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      }
    } catch {
      // Ignore unreadable history and start fresh.
    }
    return []
  }

  async startSession(): Promise<WeixinQrSession> {
    if (this.activeRunner) {
      this.activeRunner.cancel()
      this.activeRunner = null
      this.activeSessionId = null
    }

    const sessionId = randomUUID()
    const recentTokens = await this.loadRecentTokens()
    const runner = new WeixinQrLoginRunner({
      sessionId,
      client: this.deps.client,
      localTokenList: recentTokens,
      now: this.deps.now,
      onStateChange: (session) => {
        if (this.activeSessionId !== sessionId) return
        this.deps.broadcast({ kind: 'weixin_qr_session_updated', session })
        if (
          session.status === 'confirmed' ||
          session.status === 'binded_redirect' ||
          session.status === 'cancelled'
        ) {
          this.activeRunner = null
          this.activeSessionId = null
        }
      },
      onConfirmed: async (creds) => {
        await this.persistConfirmedAccount(creds, recentTokens)
      },
      onBindedRedirect: async () => {
        await this.activateExistingAccount()
      }
    })

    this.activeRunner = runner
    this.activeSessionId = sessionId
    const initial = runner.getSnapshot()
    this.deps.broadcast({ kind: 'weixin_qr_session_updated', session: initial })
    runner.start()
    return runner.getSnapshot()
  }

  submitVerifyCode(sessionId: string, verifyCode: string): WeixinQrSession {
    if (!this.activeRunner || this.activeSessionId !== sessionId) {
      throw new Error('QR login session not found')
    }
    return this.activeRunner.submitVerifyCode(verifyCode)
  }

  refreshSession(sessionId: string): WeixinQrSession {
    if (!this.activeRunner || this.activeSessionId !== sessionId) {
      throw new Error('QR login session not found')
    }
    return this.activeRunner.manualRefresh()
  }

  cancelSession(sessionId: string): boolean {
    if (!this.activeRunner || this.activeSessionId !== sessionId) {
      return false
    }
    const runner = this.activeRunner
    runner.cancel()
    this.activeRunner = null
    this.activeSessionId = null
    return true
  }

  dispose(): void {
    if (this.activeRunner) {
      this.activeRunner.cancel()
      this.activeRunner = null
      this.activeSessionId = null
    }
  }

  private async persistConfirmedAccount(
    creds: WeixinConfirmedCredentials,
    previousTokens: readonly string[]
  ): Promise<void> {
    const now = this.deps.now ? this.deps.now() : Date.now()
    const envConfig = resolveWeixinEnvConfig()
    const tokenCiphertext = await this.deps.secretStore.encrypt(creds.botToken)
    const tokenHint = formatSecretHint(creds.botToken)
    const updatedTokens = [
      creds.botToken,
      ...previousTokens.filter((t) => t !== creds.botToken)
    ].slice(0, MAX_RECENT_TOKENS)
    const recentTokensCiphertext = await this.deps.secretStore.encrypt(
      JSON.stringify(updatedTokens)
    )

    const existing = this.deps.weixinRepo.getAccount()
    const sameBot = existing?.ilinkBotId === creds.ilinkBotId

    this.deps.weixinRepo.upsertAccount({
      enabled: true,
      ilinkBotId: creds.ilinkBotId,
      ownerUserId: creds.ownerUserId,
      baseUrl: creds.baseUrl,
      cdnBaseUrl: envConfig.cdnBaseUrl,
      tokenCiphertext,
      tokenHint,
      recentTokensCiphertext,
      getUpdatesBuf: sameBot ? existing.getUpdatesBuf : '',
      status: 'connecting',
      pausedUntil: null,
      lastError: null,
      now
    })
    this.deps.weixinRepo.ensureSession(creds.ilinkBotId, creds.ownerUserId, now)
    await this.deps.onAccountActivated()
  }

  private async activateExistingAccount(): Promise<void> {
    const existing = this.deps.weixinRepo.getAccount()
    if (!existing) {
      throw new Error('No existing local WeChat credentials to reuse for binded_redirect')
    }
    const now = this.deps.now ? this.deps.now() : Date.now()
    this.deps.weixinRepo.updateAccountSettings({ enabled: true }, now)
    this.deps.weixinRepo.updateAccountStatus('connecting', {
      pausedUntil: null,
      lastError: null,
      now
    })
    await this.deps.onAccountActivated()
  }
}
